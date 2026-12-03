const Cast = require('../util/cast');
const Timer = require('../util/timer');
const getMonitorIdForBlockWithArgs = require('../util/get-monitor-id');
const SharedBlocks = require('./shared');

class Scratch3SensingBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;
        // Desktop fork (section 293)
        this._shared = SharedBlocks.interpreterBlocks(runtime);

        /**
         * The "answer" block value.
         * @type {string}
         */
        this._answer = ''; // used by compiler

        /**
         * The timer utility.
         * @type {Timer}
         */
        this._timer = new Timer();

        /**
         * The stored microphone loudness measurement.
         * @type {number}
         */
        this._cachedLoudness = -1;

        /**
         * The time of the most recent microphone loudness measurement.
         * @type {number}
         */
        this._cachedLoudnessTimestamp = 0;

        /**
         * The list of loudness values to determine the average.
         * @type {!Array}
         */
        this._loudnessList = [];

        /**
         * The list of queued questions and respective `resolve` callbacks.
         * @type {!Array}
         */
        this._questionList = [];

        this.runtime.on('ANSWER', this._onAnswer.bind(this));
        this.runtime.on('PROJECT_START', this._resetAnswer.bind(this));
        this.runtime.on('PROJECT_STOP_ALL', this._clearAllQuestions.bind(this));
        this.runtime.on('STOP_FOR_TARGET', this._clearTargetQuestions.bind(this));
        this.runtime.on('RUNTIME_DISPOSED', this._resetAnswer.bind(this));

        // Desktop fork (section 371): "delta time" and "fps" (from TurboWarp's Delta Time, whose extension is removed):
        // the seconds between the last two frames (measured before each frame's scripts run; the first frame guesses
        // 1 / framerate) and the frames counted over the last second (section 259). Kept on the runtime, where the
        // shared definitions read them (src/blocks/shared/sensing.js).
        this.runtime.pmDeltaTime = 0;
        this.runtime.pmFps = this.runtime.frameLoop.framerate;
        this._previousFrameTime = 0;
        this._frameTimes = [];
        this.runtime.on('BEFORE_EXECUTE', this._measureDeltaTime.bind(this));
        this.runtime.on('RUNTIME_STEP_END', this._countFrames.bind(this));
    }

    // Desktop fork (section 371)
    // (first frame, or a clock that went back: a guess from the frame rate; 0 = the screen's rate, guessed 60)
    _measureDeltaTime () {
        const now = this.runtime.pmPerfNow();
        const framerate = this.runtime.frameLoop.framerate;
        this.runtime.pmDeltaTime = (this._previousFrameTime === 0 || now < this._previousFrameTime) ?
            1 / (framerate > 0 ? framerate : 60) :
            (now - this._previousFrameTime) / 1000;
        this._previousFrameTime = now;
    }

    // Desktop fork (section 371): based on https://www.growingwiththeweb.com/2017/12/fast-simple-js-fps-counter.html
    // (frame times later than now, from a clock that went back, are dropped too: else they would stay forever)
    _countFrames () {
        const now = this.runtime.pmPerfNow();
        const frameTimes = this._frameTimes;
        while (frameTimes.length > 0 && (frameTimes[0] <= now - 1000 || frameTimes[0] > now)) frameTimes.shift();
        frameTimes.push(now);
        this.runtime.pmFps = frameTimes.length;
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        const primitives = {
            sensing_objecttouchingobject: this.objectTouchingObject,
            sensing_objecttouchingclonesprite: this.objectTouchingCloneOfSprite,
            sensing_of: this.getAttributeOf,
            sensing_set_of: this.setAttributeOf,
            sensing_loudness: this.getLoudness,
            sensing_loud: this.isLoud,
            sensing_askandwait: this.askAndWait,
            sensing_mobile: this.mobile,
            sensing_getspritewithattrib: this.getspritewithattrib,
            sensing_setclipboard: this.setClipboard,
            sensing_getclipboard: this.getClipboard,
            sensing_getoperatingsystem: this.getOS,
            sensing_getxyoftouchingsprite: this.getXYOfTouchingSprite,
            // Desktop fork (section 373): hitboxes
            sensing_sethitbox: this.setHitbox,
            sensing_touchingxy: this.touchingXY,
            sensing_touchingrect: this.touchingRect,
            sensing_hitboxdistance: this.hitboxDistance,
            sensing_hitboxside: this.hitboxSide,
            sensing_hitboxmoveout: this.hitboxMoveOut
        };
        // Desktop fork (section 293): the others from their shared definitions (src/blocks/shared/sensing.js)
        for (const opcode of Object.keys(this._shared)) {
            if (opcode.startsWith('sensing_')) primitives[opcode] = this._shared[opcode];
        }
        return primitives;
    }

    getOS () {
        if (!('userAgent' in navigator)) return 'Unknown';
        const agent = navigator.userAgent;
        if (agent.includes('Windows')) {
            return 'Windows';
        }
        if (agent.includes('Android')) {
            return 'Android';
        }
        if (agent.includes('iPad') || agent.includes('iPod') || agent.includes('iPhone')) {
            return 'iOS';
        }
        if (agent.includes('Linux')) {
            return 'Linux';
        }
        if (agent.includes('CrOS')) {
            return 'ChromeOS';
        }
        if (agent.includes('Mac OS')) {
            return 'MacOS';
        }
        return 'Unknown';
    }

    setClipboard (args) {
        const text = Cast.toString(args.ITEM);
        if (!navigator) return;
        if (('clipboard' in navigator) && ('writeText' in navigator.clipboard)) {
            navigator.clipboard.writeText(text);
        }
    }
    getClipboard () {
        if (!navigator) return '';
        if (('clipboard' in navigator) && ('readText' in navigator.clipboard)) {
            return navigator.clipboard.readText();
        } else {
            return '';
        }
    }

    getspritewithattrib (args, util) {
        // strip out usless data
        const sprites = util.runtime.targets.map(x => ({
            id: x.id,
            name: x.sprite ? x.sprite.name : "Unknown",
            variables: Object.values(x.variables).reduce((obj, value) => {
                if (!value.name) return obj;
                obj[value.name] = String(value.value);
                return obj;
            }, {})
        }));
        // get the target with variable x set to y
        let res = "No sprites found";
        // Desktop fork (section 229): every target, the last one too (the loop stopped one early)
        for (const sprite of sprites) {
            if (sprite.variables[args.var] === args.val) {
                res = `{"id": "${sprite.id}", "name": "${sprite.name}"}`;
                break;
            }
        }

        return res;
    }

    // Desktop fork (section 270): "running on a phone?": a phone or tablet system (Android, iOS, iPadOS), not just a
    // touch screen (it was true on touch laptops)
    mobile () {
        if (typeof navigator === 'undefined') return false;
        if (navigator.userAgentData && navigator.userAgentData.mobile === true) return true;
        const agent = navigator.userAgent || '';
        if (/Android|iPhone|iPad|iPod|Mobile/i.test(agent)) return true;
        // iPadOS says it is a Mac; a Mac with a touch screen is an iPad
        return /Macintosh/.test(agent) && navigator.maxTouchPoints > 1;
    }

    getMonitored () {
        return {
            sensing_answer: {
                getId: () => 'answer'
            },
            sensing_mousedown: {
                getId: () => 'mousedown'
            },
            sensing_mouseclicked: {
                getId: () => 'mouseclicked'
            },
            sensing_mousex: {
                getId: () => 'mousex'
            },
            sensing_mousey: {
                getId: () => 'mousey'
            },
            sensing_getclipboard: {
                getId: () => 'getclipboard'
            },
            sensing_getdragmode: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_getdragmode`
            },
            sensing_loudness: {
                getId: () => 'loudness'
            },
            sensing_loud: {
                getId: () => 'loud'
            },
            sensing_timer: {
                getId: () => 'timer'
            },
            // Desktop fork (section 371)
            sensing_deltatime: {
                getId: () => 'deltatime'
            },
            sensing_fps: {
                getId: () => 'fps'
            },
            sensing_current: {
                // This is different from the default toolbox xml id in order to support
                // importing multiple monitors from the same opcode from sb2 files,
                // something that is not currently supported in scratch 3.
                getId: (_, fields) => getMonitorIdForBlockWithArgs('current', fields) // _${param}`
            },
        };
    }

    _onAnswer (answer) {
        this._answer = answer;
        const questionObj = this._questionList.shift();
        if (questionObj) {
            const [_question, resolve, target, wasVisible, wasStage] = questionObj;
            // If the target was visible when asked, hide the say bubble unless the target was the stage.
            if (wasVisible && !wasStage) {
                this.runtime.emit('SAY', target, 'say', '');
            }
            resolve();
            this._askNextQuestion();
        }
    }

    _resetAnswer () {
        this._answer = '';
    }

    _enqueueAsk (question, resolve, target, wasVisible, wasStage) {
        this._questionList.push([question, resolve, target, wasVisible, wasStage]);
    }

    _askNextQuestion () {
        if (this._questionList.length > 0) {
            const [question, _resolve, target, wasVisible, wasStage] = this._questionList[0];
            // If the target is visible, emit a blank question and use the
            // say event to trigger a bubble unless the target was the stage.
            if (wasVisible && !wasStage) {
                this.runtime.emit('SAY', target, 'say', question);
                this.runtime.emit('QUESTION', '');
            } else {
                this.runtime.emit('QUESTION', question);
            }
        }
    }

    _clearAllQuestions () {
        this._questionList = [];
        this.runtime.emit('QUESTION', null);
    }

    _clearTargetQuestions (stopTarget) {
        const currentlyAsking = this._questionList.length > 0 && this._questionList[0][2] === stopTarget;
        this._questionList = this._questionList.filter(question => (
            question[2] !== stopTarget
        ));

        if (currentlyAsking) {
            this.runtime.emit('SAY', stopTarget, 'say', '');
            if (this._questionList.length > 0) {
                this._askNextQuestion();
            } else {
                this.runtime.emit('QUESTION', null);
            }
        }
    }

    askAndWait (args, util) {
        const _target = util.target;
        return new Promise(resolve => {
            const isQuestionAsked = this._questionList.length > 0;
            this._enqueueAsk(String(args.QUESTION), resolve, _target, _target.visible, _target.isStage);
            if (!isQuestionAsked) {
                this._askNextQuestion();
            }
        });
    }

    objectTouchingObject (args, util) {
        const object1 = (args.FULLTOUCHINGOBJECTMENU) === "_myself_" ? util.target.getName() : args.FULLTOUCHINGOBJECTMENU;
        const object2 = args.SPRITETOUCHINGOBJECTMENU;
        if (object2 === "_myself_") {
            return util.target.isTouchingObject(object1);
        }
        const target = this.runtime.getSpriteTargetByName(object2);
        if (!target) return false;
        return target.isTouchingObject(object1);
    }
    objectTouchingCloneOfSprite (args, util) {
        const object1 = args.FULLTOUCHINGOBJECTMENU;
        let object2 = args.SPRITETOUCHINGOBJECTMENU;
        if (object2 === "_myself_") {
            object2 = util.target.getName();
        }
        if (object1 === "_myself_") {
            return util.target.isTouchingObject(object2, true);
        }

        const target = this.runtime.getSpriteTargetByName(object2);
        if (!target) return false;
        if (object1 === "_mouse_") {
            if (!this.runtime.ioDevices.mouse) return false;
            const mouseX = this.runtime.ioDevices.mouse.getClientX();
            const mouseY = this.runtime.ioDevices.mouse.getClientY();
            const clones = target.sprite.clones.filter(clone => !clone.isOriginal && clone.isTouchingPoint(mouseX, mouseY));
            return clones.length > 0;
        } else if (object1 === '_edge_') {
            const clones = target.sprite.clones.filter(clone => !clone.isOriginal && clone.isTouchingEdge());
            return clones.length > 0;
        }

        const originalSprite = this.runtime.getSpriteTargetByName(object1);
        if (!originalSprite) return false;
        return originalSprite.isTouchingObject(object2, true);
    }

    getXYOfTouchingSprite (args, util) {
        const object = args.SPRITE;
        if (object === '_mouse_') {
            // we can just return mouse pos
            // if mouse is touching us, the mouse size is practically 1x1 anyways
            const x = util.ioQuery('mouse', 'getScratchX');
            const y = util.ioQuery('mouse', 'getScratchY');
            if (args.XY === 'y') return y;
            return x;
        }
        const point = util.target.spriteTouchingPoint(object);
        if (!point) return '';
        if (args.XY === 'y') return point[1];
        return point[0];
    }

    /**
     * Desktop fork (section 373): what the hitbox blocks compare with: the clones of a sprite (not being dragged), or
     * the mouse as a point.
     * @param {*} menu - the sprite's name or _mouse_
     * @param {object} util - the util (ioQuery for the mouse)
     * @returns {?object} {ids, point}; null for a sprite that does not exist
     */
    _hitboxOthers (menu, util) {
        if (menu === '_mouse_') {
            return {ids: null, point: [util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY')]};
        }
        const sprite = this.runtime.getSpriteTargetByName(Cast.toString(menu));
        if (!sprite) return null;
        const ids = [];
        const clones = sprite.sprite.clones;
        for (let i = 0; i < clones.length; i++) if (!clones[i].dragging) ids.push(clones[i].drawableID);
        return {ids, point: null};
    }

    setHitbox (args, util) {
        if (util.target.isStage) return;
        util.target.setHitboxOff(Cast.toString(args.HITBOX).toLowerCase() === 'off');
    }

    touchingXY (args, util) {
        const renderer = this.runtime.renderer;
        if (!renderer || util.target.isStage) return false;
        const x = Cast.toNumber(args.X);
        const y = Cast.toNumber(args.Y);
        return renderer.pmHitboxTouchingRect(util.target.drawableID, x, x, y, y);
    }

    touchingRect (args, util) {
        const renderer = this.runtime.renderer;
        if (!renderer || util.target.isStage) return false;
        const x1 = Cast.toNumber(args.X1);
        const y1 = Cast.toNumber(args.Y1);
        const x2 = Cast.toNumber(args.X2);
        const y2 = Cast.toNumber(args.Y2);
        return renderer.pmHitboxTouchingRect(util.target.drawableID, Math.min(x1, x2), Math.max(x1, x2),
            Math.min(y1, y2), Math.max(y1, y2));
    }

    hitboxDistance (args, util) {
        const renderer = this.runtime.renderer;
        if (!renderer || util.target.isStage) return 10000;
        const others = this._hitboxOthers(args.SPRITE, util);
        if (!others) return 10000;
        const distance = renderer.pmHitboxDistance(util.target.drawableID, others.ids, others.point);
        return distance === Infinity ? 10000 : distance;
    }

    hitboxSide (args, util) {
        const renderer = this.runtime.renderer;
        if (!renderer || util.target.isStage) return '';
        const others = this._hitboxOthers(args.SPRITE, util);
        if (!others) return '';
        const push = renderer.pmHitboxPush(util.target.drawableID, others.ids, others.point);
        if (!push) return '';
        // The side of the other that this sprite is on: the way the deepest overlap pushes it out
        if (Math.abs(push.firstY) >= Math.abs(push.firstX)) return push.firstY > 0 ? 'top' : 'bottom';
        return push.firstX > 0 ? 'right' : 'left';
    }

    hitboxMoveOut (args, util) {
        const renderer = this.runtime.renderer;
        if (!renderer || util.target.isStage) return;
        const others = this._hitboxOthers(args.SPRITE, util);
        if (!others) return;
        const push = renderer.pmHitboxPush(util.target.drawableID, others.ids, others.point);
        if (push) util.target.setXY(util.target.x + push.x, util.target.y + push.y);
    }

    getTimer (args, util) { // called by Pen Plus
        return this._shared.sensing_timer(args, util);
    }

    getAnswer () { // called by Hyper Sense V2
        return this._shared.sensing_answer();
    }

    getLoudness () {
        if (typeof this.runtime.audioEngine === 'undefined') return -1;
        if (this.runtime.currentStepTime === null) return -1;

        // Only measure loudness once per step
        const timeSinceLoudness = this._timer.time() - this._cachedLoudnessTimestamp;
        if (timeSinceLoudness < this.runtime.currentStepTime) {
            return this._cachedLoudness;
        }

        this._cachedLoudnessTimestamp = this._timer.time();
        this._cachedLoudness = this.runtime.audioEngine.getLoudness();
        this.pushLoudness(this._cachedLoudness);
        return this._cachedLoudness;
    }

    isLoud () {
      this.pushLoudness();
      let sum = this._loudnessList.reduce((accumulator, currentValue) => accumulator + currentValue, 0);
      sum /= this._loudnessList.length;
      return this.getLoudness() > sum + 15;
    }
    pushLoudness (value) {
      if (this._loudnessList.length >= 30) this._loudnessList.shift(); // remove first item
      this._loudnessList.push(value ?? this.getLoudness());
    }

    /**
     * Desktop fork (section 151): "set [PROPERTY] of [OBJECT] to [VALUE]" was compiled only (jsgen.js
     * sensing.set.of) and did nothing in the interpreter; this does what the compiled code does.
     * @param {object} args The block's arguments.
     */
    setAttributeOf (args) {
        const target = args.OBJECT === '_stage_' ?
            this.runtime.getTargetForStage() :
            this.runtime.getSpriteTargetByName(Cast.toString(args.OBJECT));
        if (!target) return;
        const value = args.VALUE;
        switch (args.PROPERTY) {
        case 'volume':
            // (not waiting for the promise it may return, as the compiled code does not)
            this.runtime.ext_scratch3_sound._updateVolume(Cast.toNumber(value), target);
            break;
        case 'x position':
            target.setXY(Cast.toNumber(value), target.y);
            break;
        case 'y position':
            target.setXY(target.x, Cast.toNumber(value));
            break;
        case 'direction':
            target.setDirection(Cast.toNumber(value));
            break;
        case 'costume':
            this.runtime.ext_scratch3_looks._setCostume(target, typeof value === 'number' ? value : Cast.toString(value));
            break;
        case 'backdrop':
            this.runtime.ext_scratch3_looks._setBackdrop(target, typeof value === 'number' ? value : Cast.toString(value));
            break;
        case 'size':
            target.setSize(Cast.toNumber(value));
            break;
        default: {
            const variable = target.lookupVariableByNameAndType(args.PROPERTY, '', true);
            if (variable) variable.value = value;
            break;
        }
        }
    }

    getAttributeOf (args) {
        let attrTarget;

        if (args.OBJECT === '_stage_') {
            attrTarget = this.runtime.getTargetForStage();
        } else {
            args.OBJECT = Cast.toString(args.OBJECT);
            attrTarget = this.runtime.getSpriteTargetByName(args.OBJECT);
        }

        // attrTarget can be undefined if the target does not exist
        // (e.g. single sprite uploaded from larger project referencing
        // another sprite that wasn't uploaded)
        if (!attrTarget) return 0;

        // Generic attributes
        if (attrTarget.isStage) {
            switch (args.PROPERTY) {
            // Scratch 1.4 support
            case 'background #': return attrTarget.currentCostume + 1;

            case 'backdrop #': return attrTarget.currentCostume + 1;
            case 'backdrop name':
                return attrTarget.getCostumes()[attrTarget.currentCostume].name;
            case 'volume': return attrTarget.volume;
            }
        } else {
            switch (args.PROPERTY) {
            case 'x position': return attrTarget.x;
            case 'y position': return attrTarget.y;
            case 'direction': return attrTarget.direction;
            case 'costume #': return attrTarget.currentCostume + 1;
            case 'costume name':
                return attrTarget.getCostumes()[attrTarget.currentCostume].name;
            case 'layer': return attrTarget.getLayerOrder();
            case 'size': return attrTarget.size;
            case 'volume': return attrTarget.volume;
            }
        }

        // Target variables.
        const varName = args.PROPERTY;
        const variable = attrTarget.lookupVariableByNameAndType(varName, '', true);
        if (variable) {
            return variable.value;
        }

        // Otherwise, 0
        return 0;
    }

}

module.exports = Scratch3SensingBlocks;
