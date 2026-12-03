/**
 * Desktop fork (sections 361, 366): a sprite can be muted from its tile in the editor (its clones too, they share its
 * sounds), and the editor is told when a sprite has a sound playing and when a block stops one of its sounds. A muted
 * sound still plays, silently, so its timing ("play until done", "is sound playing") stays the same, and it still
 * counts as playing. Covers the sprite's own sounds (Sound blocks and the extensions that play them through its sound
 * bank), Music notes and drums, and the extensions with their own audio that send it through the sprite's channel
 * (channel(); section 366: Sound Waves, Tune Shark V3). Not saved with the project; nothing mutes a sprite in a
 * packaged game.
 * Events: PM_SPRITE_SOUND (original sprite id, on) when the sprite starts or stops having a sound playing;
 * PM_SPRITE_SOUND_STOPPED (original sprite id) when a stop block (inside forced()) stops one of its playing sounds.
 */

class SpriteSound {
    constructor (runtime) {
        this.runtime = runtime;
        /** More than 0 while a block that stops sounds runs (forced()). */
        this.forcing = 0;
    }

    /**
     * Follow a sprite's sound bank (call again when the sprite gets another bank). Each sound's effect chain starts
     * with a gain node that scratch-audio never changes: muting sets it to 0. The players are followed through their
     * own 'play' and 'stop' events, so sounds decoded late (src/engine/lazy-sounds.js) are covered too.
     * @param {Sprite} sprite - a sprite with its sound bank
     */
    attach (sprite) {
        const bank = sprite.soundBank;
        if (!bank || bank.pmSpriteSound) return;
        bank.pmSpriteSound = true;
        const update = () => this._update(sprite);
        const follow = player => {
            if (!player || player.pmSpriteSound) return;
            player.pmSpriteSound = true;
            player.on('play', () => {
                // play() has just connected the player to its chain; nothing is heard before this task ends
                const effects = bank.soundEffects.get(player.id);
                if (effects) effects.inputNode.gain.value = sprite.pmMuted ? 0 : 1;
                update();
            });
            player.on('stop', () => {
                // a player only sends 'stop' while it plays
                if (this.forcing) this._stopped(sprite);
                // 'stop' is also sent while a playing sound restarts: count after it settles
                Promise.resolve().then(update);
            });
        };
        for (const soundId in bank.soundPlayers) follow(bank.soundPlayers[soundId]);
        const {addSoundPlayer} = bank;
        bank.addSoundPlayer = function (player) {
            follow(player);
            return addSoundPlayer.call(this, player);
        };
    }

    /**
     * Run a block that stops sounds: the playing sounds it stops make their sprites' tiles flash.
     * @param {function} fn - the block's work
     * @returns {*} what fn returns
     */
    forced (fn) {
        this.forcing++;
        try {
            return fn();
        } finally {
            this.forcing--;
        }
    }

    /**
     * One more sound of the sprite plays outside its bank, until the returned function is called.
     * @param {Sprite} sprite - the sprite that plays it
     * @returns {function} end(): the sound is over (called inside forced(): a block stopped it); later calls do nothing
     */
    start (sprite) {
        sprite.pmExtraSounds = (sprite.pmExtraSounds || 0) + 1;
        this._update(sprite);
        let ended = false;
        return () => {
            if (ended) return;
            ended = true;
            sprite.pmExtraSounds--;
            if (this.forcing) this._stopped(sprite);
            this._update(sprite);
        };
    }

    /**
     * A Music note or drum counts as the sprite's sound until the player's next 'stop'.
     * @param {Sprite} sprite - the sprite that plays it
     * @param {SoundPlayer} player - its player, already playing
     * @returns {number} the gain to play it at: 0 when the sprite is muted, else 1
     */
    track (sprite, player) {
        player.once('stop', this.start(sprite));
        return sprite.pmMuted ? 0 : 1;
    }

    /**
     * The sprite's own gain node in front of an extension's output: an extension connects a sound there instead of
     * to its output, and muting the sprite sets it to 0. One per sprite and output, made when first needed.
     * @param {Sprite} sprite - the sprite that plays the sound
     * @param {AudioNode} destination - where the extension's sounds go otherwise
     * @returns {GainNode} the node to connect the sound to
     */
    channel (sprite, destination) {
        if (!sprite.pmChannels) sprite.pmChannels = new Map();
        let node = sprite.pmChannels.get(destination);
        if (!node) {
            node = destination.context.createGain();
            node.gain.value = sprite.pmMuted ? 0 : 1;
            node.connect(destination);
            sprite.pmChannels.set(destination, node);
        }
        return node;
    }

    /**
     * @param {string} id - an original target's id
     * @returns {boolean} whether its sprite is muted
     */
    isMuted (id) {
        const target = this.runtime.getTargetById(id);
        return !!(target && target.sprite.pmMuted);
    }

    /**
     * Mute or unmute a sprite and its clones, sounds already playing included.
     * @param {string} id - an original target's id
     * @param {boolean} muted - whether it is muted from now on
     */
    setMuted (id, muted) {
        const target = this.runtime.getTargetById(id);
        if (!target || !target.sprite) return;
        const sprite = target.sprite;
        sprite.pmMuted = !!muted;
        const gain = sprite.pmMuted ? 0 : 1;
        const bank = sprite.soundBank;
        if (bank) bank.soundEffects.forEach(effects => {
            effects.inputNode.gain.value = gain;
        });
        if (sprite.pmChannels) sprite.pmChannels.forEach(node => {
            node.gain.value = gain;
        });
    }

    _originalId (sprite) {
        const original = sprite.clones.find(t => t.isOriginal);
        return original ? original.id : null;
    }

    _stopped (sprite) {
        const id = this._originalId(sprite);
        if (id) this.runtime.emit('PM_SPRITE_SOUND_STOPPED', id);
    }

    _update (sprite) {
        const bank = sprite.soundBank;
        let on = sprite.pmExtraSounds > 0;
        if (!on && bank) {
            for (const soundId in bank.soundPlayers) {
                if (bank.soundPlayers[soundId].isPlaying) {
                    on = true;
                    break;
                }
            }
        }
        if (on === !!sprite.pmSounding) return;
        sprite.pmSounding = on;
        const id = this._originalId(sprite);
        if (id) this.runtime.emit('PM_SPRITE_SOUND', id, on);
    }
}

module.exports = SpriteSound;
