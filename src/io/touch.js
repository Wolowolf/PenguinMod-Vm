const MathUtil = require('../util/math-util');
const {cameraStill, screenToWorld} = require('../util/pos-math');

const roundToThreeDecimals = number => Math.round(number * 1000) / 1000;

class Touch {
    constructor (runtime) {
        // Desktop fork (section 459): 10 fingers (Sensing+'s finger menu offers 10), each touch in the lowest free slot
        // (_nativeToSlot), so finger 1 is always the first finger down: browsers number touches their own way (Safari's
        // and Chrome on Windows' numbers only ever go up). _lastClientX / _lastClientY: where the finger was before its
        // last move, for Sensing+'s "finger speed".
        this.fingers = Array.from(Array(10).keys()).map(() => {
            return {
                _clientX: 0,
                _clientY: 0,
                _lastClientX: 0,
                _lastClientY: 0,
                _scratchX: 0,
                _scratchY: 0,
                _isDown: false,

                // pm: keep track of taps
                _isTapped: false,
                _tapOnStep: -1
            }
        });

        /**
         * Reference to the owning Runtime.
         * Can be used, for example, to activate hats.
         * @type{!Runtime}
         */
        this.runtime = runtime;

        /**
         * Desktop fork (section 459): the browser's number of each touch that is down → its finger slot.
         * @type {Map<number, number>}
         */
        this._nativeToSlot = new Map();
        
        // after processing all blocks, we can check if this step is after the one we tapped on
        this.runtime.on("RUNTIME_STEP_END", () => {
            for (const finger of this.fingers) {
                if (this.runtime.frameLoop._stepCounter > finger._tapOnStep) {
                    finger._isTapped = false;
                }
            }
        });
    }

    /**
     * Touch DOM event handler.
     * @param  {object} data Data from DOM event.
     */
    postData (data) {
        data.changedTouches.forEach(touch => {
            // Desktop fork (section 459): a new touch takes the lowest free slot (none left: ignored); a lifted one frees it
            let slot = this._nativeToSlot.get(touch.identifier);
            if (data.isDown === true && typeof slot === 'undefined') {
                slot = this.fingers.findIndex(f => !f._isDown);
                if (slot === -1) return;
                this._nativeToSlot.set(touch.identifier, slot);
            }
            if (typeof slot === 'undefined') return;
            if (data.isDown === false) this._nativeToSlot.delete(touch.identifier);
            const finger = this.fingers[slot];
            if (data.isDown === true) {
                finger._lastClientX = touch.x;
                finger._lastClientY = touch.y;
            } else {
                finger._lastClientX = finger._clientX;
                finger._lastClientY = finger._clientY;
            }
            if (typeof touch.x === 'number') {
                finger._clientX = touch.x;
                finger._scratchX = MathUtil.clamp(
                    this.runtime.stageWidth * ((touch.x / data.canvasWidth) - 0.5),
                    -(this.runtime.stageWidth / 2),
                    (this.runtime.stageWidth / 2)
                );
            }
            if (typeof touch.y === 'number') {
                finger._clientY = touch.y;
                finger._scratchY = MathUtil.clamp(
                    -this.runtime.stageHeight * ((touch.y / data.canvasHeight) - 0.5),
                    -(this.runtime.stageHeight / 2),
                    (this.runtime.stageHeight / 2)
                );
            }
            if (typeof data.isDown !== "undefined") {
                finger._isDown = data.isDown;
            }
            if (data.isDown === true) {
                finger._isTapped = true;
                finger._tapOnStep = this.runtime.frameLoop._stepCounter;
            }
        })
    }

    /**
     * Get the X position of the finger in client coordinates.
     * @param {number} finger The finger index that we are getting
     * @return {number} Non-clamped X position of the finger cursor.
     */
    getClientX (finger) {
        const f = this.fingers[finger];
        if (!f) return 0;
        return f._clientX;
    }

    /**
     * Get the Y position of the finger in client coordinates.
     * @param {number} finger The finger index that we are getting
     * @return {number} Non-clamped Y position of the finger cursor.
     */
    getClientY (finger) {
        const f = this.fingers[finger];
        if (!f) return 0;
        return f._clientY;
    }

    /**
     * Get the X position of the finger in scratch coordinates.
     * Section 427: in the world, through the camera; on the screen for a sprite fixed to the screen.
     * @param {number} finger The finger index that we are getting
     * @param {?Target} target - the sprite asking; none: the world
     * @return {number} Clamped and integer rounded X position of the finger cursor.
     */
    getScratchX (finger, target) {
        const f = this.fingers[finger];
        if (!f) return 0;
        const x = this._pmPoint(f, target)[0];
        if (this.runtime.runtimeOptions.miscLimits) {
            return Math.round(x);
        }
        return roundToThreeDecimals(x);
    }

    /**
     * Section 427: a finger's point in the asker's coordinates.
     * @param {object} f - the finger
     * @param {?Target} target - the sprite asking; none: the world
     * @returns {Array<number>} the point
     */
    _pmPoint (f, target) {
        const camera = this.runtime.pmCamera;
        if ((target && target.pmFixed) || cameraStill(camera)) return [f._scratchX, f._scratchY];
        return screenToWorld(camera, f._scratchX, f._scratchY);
    }

    /**
     * Get the Y position of the finger in scratch coordinates.
     * @param {number} finger The finger index that we are getting
     * @param {?Target} target - the sprite asking; none: the world
     * @return {number} Clamped and integer rounded Y position of the finger cursor.
     */
    getScratchY (finger, target) {
        const f = this.fingers[finger];
        if (!f) return 0;
        const y = this._pmPoint(f, target)[1];
        if (this.runtime.runtimeOptions.miscLimits) {
            return Math.round(y);
        }
        return roundToThreeDecimals(y);
    }

    /**
     * Get the down state of the finger.
     * @param {number} finger The finger index that we are getting
     * @return {boolean} Is the finger down?
     */
    getIsDown (finger) {
        const f = this.fingers[finger];
        if (!f) return false;
        return f._isDown;
    }

    /**
     * Desktop fork (section 459): how many fingers are down (Sensing+'s "# of fingers down").
     * @return {number} the count
     */
    getDownCount () {
        let count = 0;
        for (const f of this.fingers) if (f._isDown) count++;
        return count;
    }

    /**
     * Desktop fork (section 459): how far the finger moved, in stage pixels on the screen, between its last two
     * positions; it then counts as still until it moves again (Sensing+'s "finger speed").
     * @param {number} finger The finger index that we are getting
     * @return {number} the distance; 0 for a finger that is not down
     */
    getSpeed (finger) {
        const f = this.fingers[finger];
        if (!f || !f._isDown) return 0;
        const speed = Math.sqrt(Math.pow(f._clientX - f._lastClientX, 2) + Math.pow(f._clientY - f._lastClientY, 2));
        f._lastClientX = f._clientX;
        f._lastClientY = f._clientY;
        return speed;
    }

    /**
     * Desktop fork (section 462): whether the finger is down on the sprite (its drawn shape, at the finger's place on
     * the screen). Sensing+ and the Input Map extension use it.
     * @param {number} finger The finger index that we are getting
     * @param {!RenderedTarget} target The sprite or clone.
     * @return {boolean} Is the finger down on it?
     */
    getIsOn (finger, target) {
        const f = this.fingers[finger];
        return !!f && f._isDown && target.isTouchingPoint(f._clientX, f._clientY);
    }

    /**
     * Desktop fork (section 462): the first finger that is down on the sprite.
     * @param {!RenderedTarget} target The sprite or clone.
     * @return {number} Its index, -1 for none.
     */
    getFingerOn (target) {
        for (let i = 0; i < this.fingers.length; i++) {
            if (this.getIsOn(i, target)) return i;
        }
        return -1;
    }

    /**
     * pm: Get if the finger was pressed down on this tick.
     * @param {number} finger The finger index that we are getting
     * @return {boolean} Is the finger tapping?
     */
    getIsTapped (finger) {
        const f = this.fingers[finger];
        if (!f) return false;
        return f._isTapped;
    }
}

module.exports = Touch;
