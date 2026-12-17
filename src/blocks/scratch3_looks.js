const Cast = require('../util/cast');
const Color = require('../util/color');
const getMonitorIdForBlockWithArgs = require('../util/get-monitor-id');
const MathUtil = require('../util/math-util');
// Desktop fork (section 292): what most Looks blocks do is in shared/looks.js, used by the compiler too
const SharedBlocks = require('./shared');

class Scratch3LooksBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;
        // Desktop fork (section 292)
        this._shared = SharedBlocks.interpreterBlocks(runtime);
    }

    /**
     * Limit for ghost effect
     * @const {object}
     */
    static get EFFECT_GHOST_LIMIT (){
        return {min: 0, max: 100};
    }

    /**
     * Limit for brightness effect
     * @const {object}
     */
    static get EFFECT_BRIGHTNESS_LIMIT (){
        return {min: -100, max: 100};
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        const primitives = {
            looks_switchbackdroptoandwait: this.switchBackdropAndWait,
            looks_getinputofcostume: this.getCostumeValue,
            looks_tintColor: this.getTintColor,
            looks_setTintColor: this.setTintColor
        };
        for (const opcode of Object.keys(this._shared)) {
            if (opcode.startsWith('looks_')) primitives[opcode] = this._shared[opcode];
        }
        return primitives;
    }

    getMonitored () {
        return {
            looks_size: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_size`
            },
            looks_stretchGetX: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_stretchGetX`
            },
            looks_stretchGetY: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_stretchGetY`
            },
            looks_getEffectValue: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_getEffectValue`, fields)
            },
            looks_tintColor: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_tintColor`
            },
            looks_getSpriteVisible: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_getSpriteVisible`
            },
            looks_layersGetLayer: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_layersGetLayer`
            },
            looks_costumenumbername: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_costumenumbername`, fields)
            },
            looks_backdropnumbername: {
                getId: (_, fields) => getMonitorIdForBlockWithArgs('backdropnumbername', fields)
            }
        };
    }

    getTintColor (_, util) {
        const effects = util.target.effects;
        if (typeof effects.tintColor !== 'number') return '#ffffff';
        return Color.decimalToHex(effects.tintColor - 1);
    }
    setTintColor (args, util) { // used by compiler
        const rgb = Cast.toRgbColorObject(args.color);
        const decimal = Color.rgbToDecimal(rgb);
        util.target.setEffect("tintColor", decimal + 1);
    }

    /**
     * Utility function to set the costume of a target.
     * Matches the behavior of Scratch 2.0 for different types of arguments.
     * @param {!Target} target Target to set costume to.
     * @param {Any} requestedCostume Costume requested, e.g., 0, 'name', etc.
     * @param {boolean=} optZeroIndex Set to zero-index the requestedCostume.
     * @return {Array.<!Thread>} Any threads started by this switch.
     */
    _setCostume (target, requestedCostume, optZeroIndex) { // used by compiler
        if (typeof requestedCostume === 'number') {
            // Numbers should be treated as costume indices, always
            target.setCostume(optZeroIndex ? requestedCostume : requestedCostume - 1);
        } else {
            // Strings should be treated as costume names, where possible
            const costumeIndex = target.getCostumeIndexByName(requestedCostume.toString());

            if (costumeIndex !== -1) {
                target.setCostume(costumeIndex);
            } else if (requestedCostume === 'next costume') {
                target.setCostume(target.currentCostume + 1);
            } else if (requestedCostume === 'previous costume') {
                target.setCostume(target.currentCostume - 1);
            // Try to cast the string to a number (and treat it as a costume index)
            // Pure whitespace should not be treated as a number
            // Note: isNaN will cast the string to a number before checking if it's NaN
            } else if (requestedCostume === 'random costume') {
                // Desktop fork (section 155): the runtime's random numbers, here and below
                let randomIndex = MathUtil.inclusiveRandIntWithout(
                    0,
                    target.sprite.costumes_.length - 1,
                    target.currentCostume,
                    this.runtime
                )
                if (randomIndex >= target.sprite.costumes_.length) {
                    randomIndex = 0;
                    // This really only accounts for if there's only 1
                    // costume.
                }
                target.setCostume(randomIndex);
            } else if (!(isNaN(requestedCostume) || Cast.isWhiteSpace(requestedCostume))) {
                target.setCostume(optZeroIndex ? Number(requestedCostume) : Number(requestedCostume) - 1);
            }
        }

        // Per 2.0, 'switch costume' can't start threads even in the Stage.
        return [];
    }

    costumeValueToDefaultNone (value) {
        switch (value) {
            case 'width':
            case 'height':
            case 'rotation center x':
            case 'rotation center y':
                return 0;
            default:
                return '';
        }
    }
    getCostumeValue (args, util) {
        let costumeIndex = 0;
        const target = util.target
        const requestedCostume = args.COSTUME;
        const requestedValue = Cast.toString(args.INPUT);
        if (typeof requestedCostume === 'number') {
            // Numbers should be treated as costume indices, always
            costumeIndex = (requestedCostume === 0) ? 0 : requestedCostume - 1;
        } else {
            let noun = target.isStage ? "backdrop" : "costume";
            switch (Cast.toString(requestedCostume)) {
                case "next " + noun:
                    costumeIndex = target.currentCostume + 1;
                    if (costumeIndex >= target.sprite.costumes_.length) {
                        costumeIndex = 0
                        // loop around to front
                    }
                    break;
                case "previous " + noun:
                    costumeIndex = target.currentCostume - 1;
                    if (costumeIndex < 0) {
                        costumeIndex = target.sprite.costumes_.length - 1;
                        // Loop around to back
                    }
                    break;
                case "random " + noun:
                    costumeIndex = MathUtil.inclusiveRandIntWithout(
                        0,
                        target.sprite.costumes_.length - 1,
                        target.currentCostume,
                        this.runtime
                    )
                    if (costumeIndex >= target.sprite.costumes_.length) {
                        costumeIndex = 0;
                        // This really only accounts for if there's only 1
                        // costume.
                    }
                    break;
                default:
                    costumeIndex = target.getCostumeIndexByName(Cast.toString(requestedCostume));
            }
        }
        if (costumeIndex < 0) return this.costumeValueToDefaultNone(requestedValue);
        if (!target.sprite) return this.costumeValueToDefaultNone(requestedValue);
        if (!target.sprite.costumes_) return this.costumeValueToDefaultNone(requestedValue);
        const costume = target.sprite.costumes_[costumeIndex];
        if (!costume) return this.costumeValueToDefaultNone(requestedValue);
        switch (requestedValue) {
            case 'width':
                return costume.size[0];
            case 'height':
                return costume.size[1];
            case 'rotation center x':
                return costume.rotationCenterX;
            case 'rotation center y':
                return costume.rotationCenterY;
            case 'drawing mode':
                return ((costume.dataFormat === "svg") ? "Vector" : "Bitmap");
            // Desktop fork (section 460): svg, png or jpg (from the removed Looks+ costume attribute block)
            case 'file format':
                return costume.dataFormat;
            default:
                return '';
        }
    }

    /**
     * Utility function to set the backdrop of a target.
     * Matches the behavior of Scratch 2.0 for different types of arguments.
     * @param {!Target} stage Target to set backdrop to.
     * @param {Any} requestedBackdrop Backdrop requested, e.g., 0, 'name', etc.
     * @param {boolean=} optZeroIndex Set to zero-index the requestedBackdrop.
     * @return {Array.<!Thread>} Any threads started by this switch.
     */
    _setBackdrop (stage, requestedBackdrop, optZeroIndex) { // used by compiler
        if (typeof requestedBackdrop === 'number') {
            // Numbers should be treated as backdrop indices, always
            stage.setCostume(optZeroIndex ? requestedBackdrop : requestedBackdrop - 1);
        } else {
            // Strings should be treated as backdrop names where possible
            const costumeIndex = stage.getCostumeIndexByName(requestedBackdrop.toString());

            if (costumeIndex !== -1) {
                stage.setCostume(costumeIndex);
            } else if (requestedBackdrop === 'next backdrop') {
                stage.setCostume(stage.currentCostume + 1);
            } else if (requestedBackdrop === 'previous backdrop') {
                stage.setCostume(stage.currentCostume - 1);
            } else if (requestedBackdrop === 'random backdrop') {
                const numCostumes = stage.getCostumes().length;
                if (numCostumes > 1) {
                    // Don't pick the current backdrop, so that the block
                    // will always have an observable effect.
                    const lowerBound = 0;
                    const upperBound = numCostumes - 1;
                    const costumeToExclude = stage.currentCostume;

                    const nextCostume = MathUtil.inclusiveRandIntWithout(
                        lowerBound, upperBound, costumeToExclude, this.runtime);

                    stage.setCostume(nextCostume);
                }
            // Try to cast the string to a number (and treat it as a costume index)
            // Pure whitespace should not be treated as a number
            // Note: isNaN will cast the string to a number before checking if it's NaN
            } else if (!(isNaN(requestedBackdrop) || Cast.isWhiteSpace(requestedBackdrop))) {
                stage.setCostume(optZeroIndex ? Number(requestedBackdrop) : Number(requestedBackdrop) - 1);
            }
        }

        const newName = stage.getCostumes()[stage.currentCostume].name;
        return this.runtime.startHats('event_whenbackdropswitchesto', {
            BACKDROP: newName
        });
    }

    switchBackdropAndWait (args, util) {
        // Have we run before, starting threads?
        if (!util.stackFrame.startedThreads) {
            // No - switch the backdrop.
            util.stackFrame.startedThreads = (
                this._setBackdrop(
                    this.runtime.getTargetForStage(),
                    args.BACKDROP
                )
            );
            if (util.stackFrame.startedThreads.length === 0) {
                // Nothing was started.
                return;
            }
        }
        // We've run before; check if the wait is still going on.
        const instance = this;
        // Scratch 2 considers threads to be waiting if they are still in
        // runtime.threads. Threads that have run all their blocks, or are
        // marked done but still in runtime.threads are still considered to
        // be waiting.
        const waiting = util.stackFrame.startedThreads
            .some(thread => instance.runtime.threads.indexOf(thread) !== -1);
        if (waiting) {
            // If all threads are waiting for the next tick or later yield
            // for a tick as well. Otherwise yield until the next loop of
            // the threads.
            if (
                util.stackFrame.startedThreads
                    .every(thread => instance.runtime.isWaitingThread(thread))
            ) {
                util.yieldTick();
            } else {
                util.yield();
            }
        }
    }

    clampEffect (effect, value) { // used by compiler
        let clampedValue = value;
        switch (effect) {
        case 'ghost':
            clampedValue = MathUtil.clamp(value,
                Scratch3LooksBlocks.EFFECT_GHOST_LIMIT.min,
                Scratch3LooksBlocks.EFFECT_GHOST_LIMIT.max);
            break;
        case 'brightness':
            clampedValue = MathUtil.clamp(value,
                Scratch3LooksBlocks.EFFECT_BRIGHTNESS_LIMIT.min,
                Scratch3LooksBlocks.EFFECT_BRIGHTNESS_LIMIT.max);
            break;
        }
        return clampedValue;
    }

}

module.exports = Scratch3LooksBlocks;
