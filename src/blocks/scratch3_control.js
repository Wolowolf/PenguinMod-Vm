const Cast = require('../util/cast');
const SharedBlocks = require('./shared');

class Scratch3ControlBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;
        // Desktop fork (section 293)
        this._shared = SharedBlocks.interpreterBlocks(runtime);

        /**
         * The "error" block value.
         * @type {string}
         */
        this._error = ''; // used by compiler
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        // Desktop fork (section 402): only the blocks compiled scripts call through the compatibility layer; the others
        // are compiled inline (irgen.js) and their functions only served the interpreter
        const primitives = {
            control_stop_sprite: this.stopSprite,
            control_delete_clones_of: this.deleteClonesOf,
            control_backToGreenFlag: this.backToGreenFlag,
            control_exitLoop: this.exitLoop
        };
        // Desktop fork (section 293): the others from their shared definitions (src/blocks/shared/control.js)
        for (const opcode of Object.keys(this._shared)) {
            if (opcode.startsWith('control_')) primitives[opcode] = this._shared[opcode];
        }
        return primitives;
    }

    backToGreenFlag(_, util) {
        const thisThread = util.thread.topBlock;
        this.runtime.emit("PROJECT_START_BEFORE_RESET");
        this.runtime.threads
            .filter(thread => thread.topBlock !== thisThread)
            .forEach(thread => thread.stopThisScript());
        // green flag behaviour
        this.runtime.emit("PROJECT_START");
        this.runtime.updateCurrentMSecs();
        this.runtime.ioDevices.clock.resetProjectTimer();
        this.runtime.targets.forEach(target => target.clearEdgeActivatedValues());
        for (let i = this.runtime.targets.length - 1; i >= 0; i--) {
            const thisTarget = this.runtime.targets[i];
            thisTarget.onGreenFlag();
            if (!thisTarget.isOriginal) {
                this.runtime.disposeTarget(thisTarget);
                this.runtime.stopForTarget(thisTarget);
            }
        }
        this.runtime.startHats("event_whenflagclicked");
    }

    getHats () {
        return {
            control_start_as_clone: {
                restartExistingThreads: false
            }
        };
    }

    stopSprite (args, util) {
        const option = args.STOP_OPTION;
        // Set target
        let target;
        if (option === '_myself_') {
            target = util.target;
        } else if (option === '_stage_') {
            target = this.runtime.getTargetForStage();
        } else {
            target = this.runtime.getSpriteTargetByName(option);
        }
        if (!target) return;
        this.runtime.stopForTarget(target);
    }

    _createClone (cloneOption, target) { // used by compiler
        // Set clone target
        let cloneTarget;
        if (cloneOption === '_myself_') {
            cloneTarget = target;
        } else {
            cloneTarget = this.runtime.getSpriteTargetByName(cloneOption);
        }

        // If clone target is not found, return
        if (!cloneTarget) return;

        // Create clone
        const newClone = cloneTarget.makeClone();
        if (newClone) {
            this.runtime.addTarget(newClone, cloneTarget);

            // Place behind the original target.
            newClone.goBehindOther(cloneTarget);
        }
    }

    deleteClonesOf (args, util) {
        const cloneOption = Cast.toString(args.CLONE_OPTION);
        // Set clone target
        let cloneTarget;
        if (cloneOption === '_myself_') {
            cloneTarget = util.target;
        } else {
            cloneTarget = this.runtime.getSpriteTargetByName(cloneOption);
        }

        // If clone target is not found, return
        if (!cloneTarget) return;
        const sprite = cloneTarget.sprite;
        if (!sprite) return;
        if (!sprite.clones) return;
        const cloneList = [].concat(sprite.clones);
        cloneList.forEach(clone => {
            if (clone.isOriginal) return;
            if (clone.isStage) return;
            this.runtime.disposeTarget(clone);
            this.runtime.stopForTarget(clone);
        })
    }

    /**
     * Compiled scripts call this for an "escape loop" that is not inside a loop (jsgen.js control.exitLoop;
     * "continue loop" throws its own message there, section 416). Desktop fork (section 402): it fails with the message the interpreter's
     * search for the loop around it gave there.
     */
    exitLoop () {
        throw 'All "escape loop" blocks must be inside of a looping block.';
    }
}

module.exports = Scratch3ControlBlocks;
