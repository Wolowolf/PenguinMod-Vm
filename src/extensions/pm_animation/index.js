// Desktop fork (section 463): Animation, the way game engines animate sprites. A sprite (or the stage) has named
// animations, each a list of its own costumes (frames) with a speed in frames per second and a mode: loop, once or
// ping-pong; a frame can be shown for more than one frame's time. Each sprite and clone plays one animation at a time:
// play, play and wait, stop, go to a frame, a speed in percent (negative plays backwards), and a hat when an animation
// played once is finished. Animations are made by blocks or in the costume editor (a sprite sheet cut into costumes,
// a GIF's frames: the GUI's lib/pm-animation-import.js calls define), and saved with the sprite.
// Replaces SharkPool's Animations (its keyframes: Tween does them), Spritesheeter (sheets are cut in the costume
// editor, also from its XML) and GIF Manager's frame reading (GIFs are imported in the costume editor).
// Frames are kept as the costume objects, so renaming or moving a costume keeps its animations; a deleted costume
// leaves them (sprites/sprite.js deleteCostumeAt). Playing advances once per frame before the scripts run, by the
// frame's measured time (runtime.pmDeltaTime, section 371), and stands still while the project timer is paused.
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const BlockShape = require('../../extension-support/block-shape');
const Cast = require('../../util/cast');

const ID = 'pmAnimation';
const MODES = ['loop', 'once', 'ping-pong'];
const DEFAULT_FPS = 12;
const MAX_FPS = 1000;
/** The shortest a frame can be shown, in the animation's frames. */
const MIN_LENGTH = 0.01;
/** Frames one animation may move on in one engine frame (a long pause, a huge speed). */
const MAX_STEPS = 10000;

/**
 * @param {object} sprite - a sprite (shared by its clones)
 * @returns {Map.<string, object>} its animations by name: {fps, mode, frames: [{costume, length}]}
 */
const animationsOf = sprite => sprite.pmAnimations || (sprite.pmAnimations = new Map());

const number = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
};

class Animation {
    constructor (runtime) {
        this.runtime = runtime;
        /** Each target's player: {target, name, anim, index, time, dir, speed, playing, ended, finished, id} */
        this._players = new Map();
        this._playing = new Set();
        /** Players whose animation finished in this frame (their "finished" is cleared at the next one). */
        this._finished = [];

        runtime.on('BEFORE_EXECUTE', () => this._frame());
        runtime.on('targetWasCreated', (clone, source) => this._copyPlayer(clone, source));
        runtime.on('targetWasRemoved', target => this._forget(target));
        runtime.on('PROJECT_STOP_ALL', () => this._stopAll());
        runtime.on('RUNTIME_DISPOSED', () => {
            this._players.clear();
            this._playing.clear();
            this._finished.length = 0;
        });
        runtime.pmRegisterState(ID, {
            save: () => this._saveState(),
            restore: state => this._restoreState(state),
            notRestored: ['threads waiting in "play animation and wait" (they wait for the restored player)']
        });
    }

    getInfo () {
        const name = {type: ArgumentType.STRING, menu: 'animations', defaultValue: 'walk'};
        const frame = {type: ArgumentType.NUMBER, defaultValue: 1};
        return {
            id: ID,
            name: 'Animation',
            color1: '#C9549E',
            color2: '#B4468B',
            color3: '#9C3A78',
            blocks: [
                {
                    opcode: 'play',
                    blockType: BlockType.COMMAND,
                    text: 'play animation [NAME]',
                    arguments: {NAME: name}
                },
                {
                    opcode: 'playAndWait',
                    blockType: BlockType.COMMAND,
                    text: 'play animation [NAME] and wait',
                    arguments: {NAME: name}
                },
                {
                    opcode: 'stop',
                    blockType: BlockType.COMMAND,
                    text: 'stop animation'
                },
                {
                    opcode: 'whenFinished',
                    blockType: BlockType.HAT,
                    text: 'when animation [NAME] finished',
                    isEdgeActivated: false,
                    arguments: {NAME: name}
                },
                '---',
                {
                    opcode: 'setFrame',
                    blockType: BlockType.COMMAND,
                    text: 'set animation frame to [FRAME]',
                    arguments: {FRAME: frame}
                },
                {
                    opcode: 'setSpeed',
                    blockType: BlockType.COMMAND,
                    text: 'set animation speed to [SPEED] %',
                    arguments: {SPEED: {type: ArgumentType.NUMBER, defaultValue: 100}}
                },
                {
                    opcode: 'currentAnimation',
                    blockType: BlockType.REPORTER,
                    text: 'current animation'
                },
                {
                    opcode: 'currentFrame',
                    blockType: BlockType.REPORTER,
                    text: 'animation frame'
                },
                {
                    opcode: 'currentSpeed',
                    blockType: BlockType.REPORTER,
                    text: 'animation speed'
                },
                {
                    opcode: 'isPlaying',
                    blockType: BlockType.BOOLEAN,
                    text: 'animation playing?'
                },
                {blockType: BlockType.LABEL, text: 'Animations'},
                {
                    opcode: 'create',
                    blockType: BlockType.COMMAND,
                    text: 'create animation named [NAME] from costume [FROM] to [TO]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: 'walk'},
                        FROM: {type: ArgumentType.COSTUME},
                        TO: {type: ArgumentType.COSTUME}
                    }
                },
                {
                    opcode: 'addCostume',
                    blockType: BlockType.COMMAND,
                    text: 'add costume [COSTUME] to animation [NAME]',
                    arguments: {COSTUME: {type: ArgumentType.COSTUME}, NAME: name}
                },
                {
                    opcode: 'removeFrame',
                    blockType: BlockType.COMMAND,
                    text: 'remove frame [FRAME] from animation [NAME]',
                    arguments: {FRAME: frame, NAME: name}
                },
                {
                    opcode: 'setFps',
                    blockType: BlockType.COMMAND,
                    text: 'set fps of animation [NAME] to [FPS]',
                    arguments: {NAME: name, FPS: {type: ArgumentType.NUMBER, defaultValue: DEFAULT_FPS}}
                },
                {
                    opcode: 'setMode',
                    blockType: BlockType.COMMAND,
                    text: 'set animation [NAME] to [MODE]',
                    arguments: {NAME: name, MODE: {type: ArgumentType.STRING, menu: 'modes', defaultValue: 'loop'}}
                },
                {
                    opcode: 'setFrameLength',
                    blockType: BlockType.COMMAND,
                    text: 'set length of frame [FRAME] of animation [NAME] to [LENGTH] frames',
                    arguments: {FRAME: frame, NAME: name, LENGTH: {type: ArgumentType.NUMBER, defaultValue: 2}}
                },
                {
                    opcode: 'deleteAnimation',
                    blockType: BlockType.COMMAND,
                    text: 'delete animation [NAME]',
                    arguments: {NAME: name}
                },
                '---',
                {
                    opcode: 'property',
                    blockType: BlockType.REPORTER,
                    text: '[PROPERTY] of animation [NAME]',
                    arguments: {
                        PROPERTY: {type: ArgumentType.STRING, menu: 'properties', defaultValue: 'fps'},
                        NAME: name
                    }
                },
                {
                    opcode: 'frameCostume',
                    blockType: BlockType.REPORTER,
                    text: 'costume of frame [FRAME] of animation [NAME]',
                    arguments: {FRAME: frame, NAME: name}
                },
                {
                    opcode: 'allAnimations',
                    blockType: BlockType.REPORTER,
                    blockShape: BlockShape.SQUARE, // always a JSON list
                    text: 'all animations'
                },
                {
                    opcode: 'exists',
                    blockType: BlockType.BOOLEAN,
                    text: 'animation [NAME] exists?',
                    arguments: {NAME: name}
                }
            ],
            menus: {
                animations: {acceptReporters: true, items: 'getAnimationsMenu'},
                modes: {acceptReporters: true, items: MODES},
                properties: {
                    acceptReporters: false,
                    items: [
                        {text: 'fps', value: 'fps'},
                        {text: 'mode', value: 'mode'},
                        {text: 'number of frames', value: 'frames'},
                        {text: 'length (seconds)', value: 'seconds'}
                    ]
                }
            }
        };
    }

    getAnimationsMenu () {
        const target = this.runtime.getEditingTarget();
        const names = target && target.sprite.pmAnimations ? Array.from(target.sprite.pmAnimations.keys()) : [];
        return names.length ? names : ['walk'];
    }

    // --- for the editor (GUI lib/pm-animation-import.js) and the blocks ---

    /**
     * Makes or replaces an animation of a sprite.
     * @param {object} sprite - the sprite (target.sprite)
     * @param {string} name - its name
     * @param {Array.<object>} costumes - the sprite's costumes, in frame order
     * @param {object} [options] - fps, mode, lengths (one per frame, in frames)
     * @returns {object} the animation
     */
    define (sprite, name, costumes, options = {}) {
        const lengths = options.lengths || [];
        const anim = {
            fps: Math.min(MAX_FPS, Math.max(0, number(options.fps, DEFAULT_FPS))),
            mode: MODES.includes(options.mode) ? options.mode : 'loop',
            frames: costumes.map((costume, i) => ({costume, length: Math.max(MIN_LENGTH, number(lengths[i], 1))}))
        };
        animationsOf(sprite).set(name, anim);
        return anim;
    }

    // --- playing ---

    _player (target) {
        let player = this._players.get(target);
        if (!player) {
            player = {target,
                name: '',
                anim: null,
                index: 0,
                time: 0,
                dir: 1,
                speed: 1,
                playing: false,
                ended: false,
                finished: '',
                id: 0};
            this._players.set(target, player);
        }
        return player;
    }

    /**
     * The player's animation as it is now (redefined: the new one; deleted or empty: stops).
     * @param {object} player the target's player
     * @returns {?object} the animation, or null when there is none to play
     */
    _current (player) {
        if (!player.anim) return null;
        const map = player.target.sprite.pmAnimations;
        const anim = map && map.get(player.name);
        if (!anim || !anim.frames.length) {
            this._halt(player);
            player.anim = null;
            return null;
        }
        if (anim !== player.anim) player.anim = anim;
        if (player.index >= anim.frames.length) player.index = anim.frames.length - 1;
        return anim;
    }

    _halt (player) {
        player.playing = false;
        this._playing.delete(player);
    }

    _show (player) {
        const anim = player.anim;
        const target = player.target;
        const costume = anim.frames[player.index].costume;
        const costumes = target.getCostumes();
        if (costumes[target.currentCostume] === costume) return;
        // (a deleted costume has already left the animations: Sprite.deleteCostumeAt)
        const index = costumes.indexOf(costume);
        if (index !== -1) target.setCostume(index);
    }

    _play (target, name) {
        const map = target.sprite.pmAnimations;
        const anim = map && map.get(name);
        if (!anim || !anim.frames.length) return null;
        const player = this._player(target);
        if (player.anim === anim && player.name === name && !player.ended) {
            if (!player.playing) {
                player.playing = true;
                this._playing.add(player);
            }
            return player;
        }
        player.anim = anim;
        player.name = name;
        player.index = anim.fps * player.speed < 0 ? anim.frames.length - 1 : 0;
        player.time = 0;
        player.dir = 1;
        player.ended = false;
        player.playing = true;
        player.id++;
        this._playing.add(player);
        this._show(player);
        return player;
    }

    _frame () {
        for (const player of this._finished) player.finished = '';
        this._finished.length = 0;
        if (!this._playing.size || this.runtime.ioDevices.clock._paused) return;
        const dt = this.runtime.pmDeltaTime;
        if (!(dt > 0)) return;
        for (const player of this._playing) this._advance(player, dt);
    }

    _advance (player, dt) {
        const anim = this._current(player);
        if (!anim) return;
        const rate = anim.fps * player.speed;
        if (!(rate !== 0) || !Number.isFinite(rate)) return;
        const sign = rate > 0 ? 1 : -1;
        player.time += dt * Math.abs(rate);
        let steps = 0;
        while (player.time >= anim.frames[player.index].length) {
            player.time -= anim.frames[player.index].length;
            if (!this._step(player, anim, sign)) break;
            if (++steps > MAX_STEPS) {
                player.time = 0;
                break;
            }
        }
        if (player.anim === anim && anim.frames.length) this._show(player);
    }

    /**
     * One frame on.
     * @param {object} player the target's player
     * @param {object} anim its animation
     * @param {number} sign 1 forwards, -1 backwards
     * @returns {boolean} false when an animation played once has ended
     */
    _step (player, anim, sign) {
        const count = anim.frames.length;
        const move = player.dir * sign;
        const next = player.index + move;
        if (next >= 0 && next < count) {
            player.index = next;
            return true;
        }
        if (anim.mode === 'loop') {
            player.index = move > 0 ? 0 : count - 1;
            return true;
        }
        if (anim.mode === 'ping-pong') {
            if (count > 1) {
                player.dir = -player.dir;
                player.index -= move;
            }
            return true;
        }
        player.time = 0;
        player.ended = true;
        player.finished = player.name;
        this._finished.push(player);
        this._halt(player);
        this.runtime.startHats(`${ID}_whenFinished`, null, player.target);
        return false;
    }

    _stopAll () {
        for (const player of this._playing) player.playing = false;
        this._playing.clear();
    }

    _copyPlayer (clone, source) {
        const from = source && this._players.get(source);
        if (!from) return;
        const player = Object.assign({}, from, {target: clone, finished: ''});
        this._players.set(clone, player);
        if (player.playing) this._playing.add(player);
    }

    _forget (target) {
        const player = this._players.get(target);
        if (!player) return;
        this._playing.delete(player);
        this._players.delete(target);
    }

    // --- blocks: playing ---

    play (args, util) {
        this._play(util.target, Cast.toString(args.NAME));
    }

    playAndWait (args, util) {
        const frame = util.stackFrame;
        if (!frame.pmPlayer) {
            const player = this._play(util.target, Cast.toString(args.NAME));
            if (!player) return;
            frame.pmPlayer = player;
            frame.pmId = player.id;
            util.yield();
            return;
        }
        const player = frame.pmPlayer;
        if (player.playing && player.id === frame.pmId) util.yield();
    }

    stop (args, util) {
        const player = this._players.get(util.target);
        if (player) this._halt(player);
    }

    whenFinished (args, util) {
        const player = this._players.get(util.target);
        return !!player && player.finished !== '' && player.finished === Cast.toString(args.NAME);
    }

    setFrame (args, util) {
        const player = this._players.get(util.target);
        const anim = player && this._current(player);
        if (!anim) return;
        const index = Math.round(Cast.toNumber(args.FRAME)) - 1;
        player.index = Math.min(anim.frames.length - 1, Math.max(0, index));
        player.time = 0;
        player.ended = false;
        this._show(player);
    }

    setSpeed (args, util) {
        const speed = Cast.toNumber(args.SPEED) / 100;
        this._player(util.target).speed = Number.isFinite(speed) ? speed : 1;
    }

    currentAnimation (args, util) {
        const player = this._players.get(util.target);
        return player && this._current(player) ? player.name : '';
    }

    currentFrame (args, util) {
        const player = this._players.get(util.target);
        return player && this._current(player) ? player.index + 1 : 0;
    }

    currentSpeed (args, util) {
        const player = this._players.get(util.target);
        return player ? player.speed * 100 : 100;
    }

    isPlaying (args, util) {
        const player = this._players.get(util.target);
        return !!player && player.playing && !!this._current(player);
    }

    // --- blocks: animations ---

    _get (util, name) {
        const map = util.target.sprite.pmAnimations;
        return (map && map.get(Cast.toString(name))) || null;
    }

    /**
     * A costume by name, else by number (as "switch costume to").
     * @param {Target} target the sprite's target
     * @param {*} value the costume name or number
     * @returns {number} its index, -1 when there is none
     */
    _costumeIndex (target, value) {
        const count = target.getCostumes().length;
        if (typeof value !== 'number') {
            const text = Cast.toString(value);
            const index = target.getCostumeIndexByName(text);
            if (index !== -1) return index;
            if (text.trim() === '' || isNaN(text)) return -1;
        }
        const index = Math.round(Cast.toNumber(value)) - 1;
        return index >= 0 && index < count ? index : -1;
    }

    create (args, util) {
        const target = util.target;
        const from = this._costumeIndex(target, args.FROM);
        const to = this._costumeIndex(target, args.TO);
        if (from === -1 || to === -1) return;
        const costumes = target.getCostumes();
        const frames = [];
        const step = from <= to ? 1 : -1;
        for (let i = from; ; i += step) {
            frames.push(costumes[i]);
            if (i === to) break;
        }
        this.define(target.sprite, Cast.toString(args.NAME), frames);
    }

    addCostume (args, util) {
        const target = util.target;
        const index = this._costumeIndex(target, args.COSTUME);
        if (index === -1) return;
        const costume = target.getCostumes()[index];
        const anim = this._get(util, args.NAME) || this.define(target.sprite, Cast.toString(args.NAME), []);
        anim.frames.push({costume, length: 1});
    }

    removeFrame (args, util) {
        const anim = this._get(util, args.NAME);
        if (!anim) return;
        const index = Math.round(Cast.toNumber(args.FRAME)) - 1;
        if (index >= 0 && index < anim.frames.length) anim.frames.splice(index, 1);
    }

    setFps (args, util) {
        const anim = this._get(util, args.NAME);
        if (anim) anim.fps = Math.min(MAX_FPS, Math.max(0, Cast.toNumber(args.FPS)));
    }

    setMode (args, util) {
        const anim = this._get(util, args.NAME);
        const mode = Cast.toString(args.MODE).toLowerCase();
        if (anim && MODES.includes(mode)) anim.mode = mode;
    }

    setFrameLength (args, util) {
        const anim = this._get(util, args.NAME);
        if (!anim) return;
        const index = Math.round(Cast.toNumber(args.FRAME)) - 1;
        if (index < 0 || index >= anim.frames.length) return;
        anim.frames[index].length = Math.max(MIN_LENGTH, number(Cast.toNumber(args.LENGTH), 1));
    }

    deleteAnimation (args, util) {
        const map = util.target.sprite.pmAnimations;
        if (map) map.delete(Cast.toString(args.NAME));
    }

    property (args, util) {
        const anim = this._get(util, args.NAME);
        switch (args.PROPERTY) {
        case 'mode': return anim ? anim.mode : '';
        case 'frames': return anim ? anim.frames.length : 0;
        case 'seconds': {
            if (!anim || !(anim.fps > 0)) return 0;
            return anim.frames.reduce((sum, item) => sum + item.length, 0) / anim.fps;
        }
        default: return anim ? anim.fps : 0;
        }
    }

    frameCostume (args, util) {
        const anim = this._get(util, args.NAME);
        const index = Math.round(Cast.toNumber(args.FRAME)) - 1;
        const item = anim && anim.frames[index];
        return item ? item.costume.name : '';
    }

    allAnimations (args, util) {
        const map = util.target.sprite.pmAnimations;
        return JSON.stringify(map ? Array.from(map.keys()) : []);
    }

    exists (args, util) {
        return !!this._get(util, args.NAME);
    }

    // --- saving (with the sprite) and the engine's snapshots ---

    /**
     * The sprite's animations as plain data, frames by costume name.
     * @param {Sprite} sprite the sprite
     * @returns {Array} [{name, fps, mode, frames: [[costume name, length]]}]
     */
    _plain (sprite) {
        const costumes = sprite.costumes;
        return Array.from(animationsOf(sprite), ([name, anim]) => ({
            name,
            fps: anim.fps,
            mode: anim.mode,
            frames: anim.frames
                .filter(item => costumes.includes(item.costume))
                .map(item => [item.costume.name, item.length])
        }));
    }

    _load (sprite, list) {
        const map = new Map();
        sprite.pmAnimations = map;
        if (Array.isArray(list)) {
            for (const saved of list) {
                if (!saved || typeof saved.name !== 'string' || !Array.isArray(saved.frames)) continue;
                const costumes = [];
                const lengths = [];
                for (const item of saved.frames) {
                    if (!Array.isArray(item)) continue;
                    const costume = sprite.costumes.find(each => each.name === String(item[0]));
                    if (!costume) continue;
                    costumes.push(costume);
                    lengths.push(item[1]);
                }
                this.define(sprite, saved.name, costumes, {fps: saved.fps, mode: saved.mode, lengths});
            }
        }
    }

    // (sb3.js passes the target's toJSON(): the sprite is found by its id)
    serializeForTarget (target) {
        const live = this.runtime.getTargetById(target.id);
        if (!live || !live.sprite.pmAnimations || !live.sprite.pmAnimations.size) return;
        return {animations: this._plain(live.sprite)};
    }

    // a sprite file's data is also handed over as the project's: nothing to do with it (else the engine would keep it
    // in runtime.extensionStorage and save it with the project)
    deserialize () {}

    deserializeForTarget (data, target) {
        if (data) this._load(target.sprite, data.animations);
    }

    _saveState () {
        const sprites = {};
        const players = {};
        for (const target of this.runtime.targets) {
            if (target.isOriginal && target.sprite.pmAnimations) sprites[target.id] = this._plain(target.sprite);
        }
        for (const [target, player] of this._players) {
            const {name, index, time, dir, speed, playing, ended, id} = player;
            players[target.id] = {name, index, time, dir, speed, playing, ended, id, has: !!player.anim};
        }
        return {sprites, players};
    }

    _restoreState (state) {
        for (const id in state.sprites) {
            const target = this.runtime.getTargetById(id);
            if (target) this._load(target.sprite, state.sprites[id]);
        }
        this._players.clear();
        this._playing.clear();
        this._finished.length = 0;
        for (const id in state.players) {
            const target = this.runtime.getTargetById(id);
            if (!target) continue;
            const saved = state.players[id];
            const player = this._player(target);
            Object.assign(player, saved, {finished: ''});
            const map = target.sprite.pmAnimations;
            player.anim = (saved.has && map && map.get(saved.name)) || null;
            delete player.has;
            if (player.anim && player.playing) this._playing.add(player);
            else player.playing = false;
        }
    }
}

module.exports = Animation;
