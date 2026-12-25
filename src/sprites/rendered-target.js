const MathUtil = require('../util/math-util');
const StringUtil = require('../util/string-util');
const Cast = require('../util/cast');
const Clone = require('../util/clone');
const {cameraStill, turnOf} = require('../util/pos-math');

const __xy = [0, 0];
const Target = require('../engine/target');
const StageLayering = require('../engine/stage-layering');
const SpriteTree = require('../engine/sprite-tree');

/**
 * Rendered target: instance of a sprite (clone), or the stage.
 */
class RenderedTarget extends Target {
    /**
     * @param {!Sprite} sprite Reference to the parent sprite.
     * @param {Runtime} runtime Reference to the runtime.
     * @constructor
     */
    constructor (sprite, runtime) {
        super(runtime, sprite.blocks);

        /**
         * Reference to the sprite that this is a render of.
         * @type {!Sprite}
         */
        this.sprite = sprite;
        /**
         * Reference to the global renderer for this VM, if one exists.
         * @type {?RenderWebGL}
         */
        this.renderer = null;
        if (this.runtime) {
            this.renderer = this.runtime.renderer;
        }
        /**
         * ID of the drawable for this rendered target,
         * returned by the renderer, if rendered.
         * @type {?Number}
         */
        this.drawableID = null;

        /**
         * Drag state of this rendered target. If true, x/y position can't be
         * changed by blocks.
         * @type {boolean}
         */
        this.dragging = false;

        /**
         * Map of current graphic effect values.
         * @type {!Object.<string, number>}
         */
        this.effects = {
            color: 0,
            fisheye: 0,
            whirl: 0,
            pixelate: 0,
            mosaic: 0,
            brightness: 0,
            ghost: 0,
            red: 0,
            green: 0,
            blue: 0,
            opaque: 0,
            saturation: 0,
            repeat_x: 0,
            repeat_y: 0,
            // we add 1 since 0x000000 = 0, effects set to 0 will not even be enabled in the shader 
            // (so we can never tint to black if we didnt add 1)
            tintColor: 0xffffff + 1,
            // underscores because of how the set effect and get effect blocks handle the effect name
            horizontal_shear: 0,
            vertical_shear: 0
        };

        /**
         * Whether this represents an "original" non-clone rendered-target for a sprite,
         * i.e., created by the editor and not clone blocks.
         * @type {boolean}
         */
        this.isOriginal = true;

        /**
         * Whether this rendered target represents the Scratch stage.
         * @type {boolean}
         */
        this.isStage = false;

        /**
         * Whether this rendered target has been disposed.
         * @type {boolean}
         */
        this.isDisposed = false;

        /**
         * Scratch X coordinate. Currently should range from -240 to 240.
         * @type {Number}
         */
        this.x = 0;

        /**
         * Scratch Y coordinate. Currently should range from -180 to 180.
         * @type {number}
         */
        this.y = 0;

        /**
         * the transform for this sprite.
         * @type {Array}
         */
        this.transform = [0, 0];

        /**
         * Scratch direction. Currently should range from -179 to 180.
         * @type {number}
         */
        this.direction = 90;

        /**
         * Whether the rendered target is draggable on the stage
         * @type {boolean}
         */
        this.draggable = false;

        /**
         * Whether the rendered target is currently visible.
         * @type {boolean}
         */
        this.visible = true;

        /**
         * Size of rendered target as a percent of costume size.
         * @type {number}
         */
        this.size = 100;

        /**
         * The stretch percent on each axis
         * @type {array}
         */
        this.stretch = [100, 100];

        /**
         * Desktop fork (section 464): the sprite tree (engine/sprite-tree.js): the parent, the children and the
         * local position, direction and size in the parent's frame ({x, y, direction, size}, only with a parent).
         * @type {?RenderedTarget}
         */
        this.pmParent = null;
        /** @type {?Array.<RenderedTarget>} */
        this.pmChildren = null;
        /** @type {?object} */
        this.pmLocal = null;

        /**
         * Currently selected costume index.
         * @type {number}
         */
        this.currentCostume = 0;

        /**
         * Current rotation style.
         * @type {!string}
         */
        this.rotationStyle = RenderedTarget.ROTATION_STYLE_ALL_AROUND;

        /**
         * Loudness for sound playback for this target, as a percentage.
         * @type {number}
         */
        this.volume = 100;

        /**
         * The transparency of the video (used by extensions with camera input).
         * This property is global to the project and stored in the stage.
         * @type {number}
         */
        this.videoTransparency = 50;

        /**
         * The state of the video input (used by extensions with camera input).
         * This property is global to the project and stored in the stage.
         *
         * Defaults to ON. This setting does not turn the video by itself. A
         * video extension once loaded will set the video device to this
         * setting. Set to ON when a video extension is added in the editor the
         * video will start ON. If the extension is loaded as part of loading a
         * saved project the extension will see the value set when the stage
         * was loaded from the saved values including the video state.
         *
         * @type {string}
         */
        this.videoState = RenderedTarget.VIDEO_STATE.ON;

        /**
         * The language to use for speech synthesis, in the text2speech extension.
         * It is initialized to null so that on extension load, we can check for
         * this and try setting it using the editor locale.
         * @type {string}
         */
        this.textToSpeechLanguage = null;

        // Node-style event emitters have non-zero performance overhead compared to function calls, so we
        // replace some very high frequency events with these specific methods that are overridden elsewhere.
        this.onTargetMoved = null;
        this.onTargetVisualChange = null;

        /**
         * Desktop fork (section 427): fixed to the screen (an interface sprite): its x, y, size and direction are
         * screen coordinates and the camera does not move it. The stage's own: pmBackdropFixed.
         * @type {boolean}
         */
        this.pmFixed = false;

        /**
         * Desktop fork (section 427): the stage only: the backdrop stays on the screen (true, the default) or is
         * part of the world, at its middle.
         * @type {boolean}
         */
        this.pmBackdropFixed = true;

        /**
         * Desktop fork (section 373): the "hitbox off" block was used (see setHitboxOff).
         * @type {boolean}
         */
        this.pmHitboxOff = false;
    }
    /**
     * Create a drawable with the this.renderer.
     * @param {boolean} layerGroup The layer group this drawable should be added to
     */
    initDrawable (layerGroup) {
        if (this.renderer) {
            this.drawableID = this.renderer.createDrawable(layerGroup);
            // Section 430: a sprite's or the stage's drawable touches by a box when it wears a picture that is not a
            // costume (other drawables without a costume touch nothing)
            if (this.renderer.pmMarkSpriteDrawable) this.renderer.pmMarkSpriteDrawable(this.drawableID);
        }
        if (this.sprite && this.sprite.clearTouchingCandidates) this.sprite.clearTouchingCandidates();
        // If we're a clone, start the hats.
        if (!this.isOriginal) {
            this.runtime.startHats(
                'control_start_as_clone', null, this
            );
        }
    }

    get audioPlayer () {
        /* eslint-disable no-console */
        console.warn('get audioPlayer deprecated, please update to use .sprite.soundBank methods');
        console.warn(new Error('stack for debug').stack);
        /* eslint-enable no-console */
        const bank = this.sprite.soundBank;
        const audioPlayerProxy = {
            playSound: soundId => bank.play(this, soundId)
        };

        Object.defineProperty(this, 'audioPlayer', {
            configurable: false,
            enumerable: true,
            writable: false,
            value: audioPlayerProxy
        });

        return audioPlayerProxy;
    }

    /**
     * Initialize the audio player for this sprite or clone.
     */
    initAudio () {
    }

    /**
     * Rotation style for "all around"/spinning.
     * @type {string}
     */
    static get ROTATION_STYLE_ALL_AROUND () {
        return 'all around';
    }

    /**
     * pm: Rotation style for "look at"/flipping & spinning.
     * @type {string}
     */
    static get ROTATION_STYLE_LOOK_AT () {
        return 'look at';
    }

    /**
     * Rotation style for "left-right"/flipping.
     * @type {string}
     */
    static get ROTATION_STYLE_LEFT_RIGHT () {
        return 'left-right';
    }

    /**
     * pm: Rotation style for "up-down"/flipping.
     * @type {string}
     */
    static get ROTATION_STYLE_UP_DOWN () {
        return 'up-down';
    }

    /**
     * Rotation style for "no rotation."
     * @type {string}
     */
    static get ROTATION_STYLE_NONE () {
        return "don't rotate";
    }

    /**
     * Available states for video input.
     * @enum {string}
     */
    static get VIDEO_STATE () {
        return {
            OFF: 'off',
            ON: 'on',
            ON_FLIPPED: 'on-flipped'
        };
    }

    emitVisualChange () {
        if (this.onTargetVisualChange) {
            this.onTargetVisualChange(this);
        }
    }

    /**
     * Desktop fork (section 427): fix this sprite to the screen, or put it back in the world (the stage: its
     * backdrop). Its x and y stay the same numbers.
     * @param {boolean} fixed - fixed to the screen
     */
    pmSetFixed (fixed) {
        fixed = !!fixed;
        if (this.isStage) this.pmBackdropFixed = fixed;
        else this.pmFixed = fixed;
        if (this.renderer) this.renderer.pmSetDrawableFixed(this.drawableID, fixed);
        this.runtime.requestRedraw();
    }

    /**
     * @returns {Array<number>} the position the renderer gets (section 345: a scaled backdrop is centred on the stage)
     */
    _pmRenderedPosition () {
        const fit = this.isStage ? this._pmFit : null;
        return fit ? [this.x + fit[2], this.y + fit[3]] : [this.x, this.y];
    }

    /**
     * Section 427: move a sprite back onto the screen, by its hitbox's box there, after the camera ("bounce off camera
     * edge"). Section 509: an axis on which it is larger than the screen is left alone.
     */
    pmKeepOnScreen () {
        const bounds = this.pmEdgeBounds();
        if (bounds === null) return;
        const halfWidth = this.runtime.stageWidth / 2;
        const halfHeight = this.runtime.stageHeight / 2;
        let dx = 0;
        let dy = 0;
        if (bounds.right - bounds.left <= 2 * halfWidth) {
            if (bounds.left < -halfWidth) dx = -halfWidth - bounds.left;
            else if (bounds.right > halfWidth) dx = halfWidth - bounds.right;
        }
        if (bounds.top - bounds.bottom <= 2 * halfHeight) {
            if (bounds.top > halfHeight) dy = halfHeight - bounds.top;
            else if (bounds.bottom < -halfHeight) dy = -halfHeight - bounds.bottom;
        }
        this.pmMoveOnScreen(dx, dy);
    }

    /**
     * Section 509: move a sprite by a distance on the screen, turned and scaled back into its own coordinates.
     * @param {number} dx - to the right on the screen
     * @param {number} dy - up on the screen
     */
    pmMoveOnScreen (dx, dy) {
        // not finite: the sprite is infinitely far away
        if ((dx === 0 && dy === 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
        const camera = this.runtime.pmCamera;
        if (!this.pmFixed && !cameraStill(camera)) {
            const [cos, sin, scale] = turnOf(camera);
            const wx = ((dx * cos) + (dy * sin)) / scale;
            const wy = ((dy * cos) - (dx * sin)) / scale;
            dx = wx;
            dy = wy;
        }
        this.setXY(this.x + dx, this.y + dy);
    }

    /**
     * Desktop fork (section 345): work out how the stage's current backdrop is fitted to the stage (its pmFit:
     * 'stretch', 'cover', or none = its own size; pmFitWhole: by whole numbers, section 356). Kept in _pmFit = [scaleX, scaleY, offsetX, offsetY],
     * read when the stage's scale and position go to the renderer. Run only when the backdrop, its mode, its image
     * or the stage size changes. Also marks the backdrop's skin as a backdrop (its scaling filter, Render).
     * @returns {boolean} whether _pmFit changed
     */
    _pmUpdateStageFit () {
        let sx = 1;
        let sy = 1;
        let ox = 0;
        let oy = 0;
        const costume = this.sprite.costumes[this.currentCostume];
        const info = costume && this.renderer && this.renderer.pmUseAsBackdrop ?
            this.renderer.pmUseAsBackdrop(costume.skinId) : null;
        if (info && costume.pmFit && info[0] > 0 && info[1] > 0) {
            const [w, h, centerX, centerY] = info;
            [sx, sy] = this.renderer.pmFitScale(costume.pmFit, costume.pmFitWhole === true, w, h,
                this.runtime.stageWidth, this.runtime.stageHeight);
            ox = (centerX - (w / 2)) * sx;
            oy = ((h / 2) - centerY) * sy;
        }
        const fit = this._pmFit || (this._pmFit = [1, 1, 0, 0]);
        if (fit[0] === sx && fit[1] === sy && fit[2] === ox && fit[3] === oy) return false;
        fit[0] = sx;
        fit[1] = sy;
        fit[2] = ox;
        fit[3] = oy;
        return true;
    }

    /** Desktop fork (section 345): fit the stage's backdrop again (new mode, image or stage size). */
    pmRefreshStageFit () {
        if (this.isStage && this.renderer) this.updateAllDrawableProperties();
    }

    /**
     * Set the X and Y coordinates.
     * @param {!number} x New X coordinate, in Scratch coordinates.
     * @param {!number} y New Y coordinate, in Scratch coordinates.
     * @param {?boolean} force Force setting X/Y, in case of dragging
     */
    setXY (x, y, force) { // used by compiler
        if (this.isStage) return;
        if (this.dragging && !force) return;
        const oldX = this.x;
        const oldY = this.y;
        if (this.renderer) {
            // Desktop fork (section 169): one array reused for every move; the renderer only reads it.
            // Section 427: no fencing; the camera is the renderer's.
            __xy[0] = x;
            __xy[1] = y;
            this.x = x;
            this.y = y;

            this.renderer.updateDrawablePosition(this.drawableID, __xy);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        } else {
            this.x = x;
            this.y = y;
        }
        if (this.onTargetMoved) {
            this.onTargetMoved(this, oldX, oldY, force);
        }
        if (this.pmParent !== null || this.pmChildren !== null) SpriteTree.changed(this, 'xy');
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Get the rendered direction and scale, after applying rotation style.
     * @return {object<string, number>} Direction and scale to render.
     */
    _getRenderedDirectionAndScale () {
        // Default: no changes to `this.direction` or `this.scale`.
        let finalDirection = this.direction;
        let finalScale = [this.size, this.size];
        if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_NONE) {
            // Force rendered direction to be 90.
            finalDirection = 90;
        } else if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_LEFT_RIGHT) {
            // Force rendered direction to be 90, and flip drawable if needed.
            finalDirection = 90;
            const scaleFlip = (this.direction < 0) ? -1 : 1;
            finalScale = [scaleFlip * this.size, this.size];
        } else if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_UP_DOWN) {
            // pm: Force rendered direction to be 90, and flip drawable if needed.
            finalDirection = 90;
            const scaleFlip = ((this.direction > 90) || (this.direction < -90)) ? -1 : 1;
            finalScale = [this.size, scaleFlip * this.size];
        } else if (this.rotationStyle === RenderedTarget.ROTATION_STYLE_LOOK_AT) {
            // pm: Flip drawable if we are looking left.
            const scaleFlip = (this.direction < 0) ? -1 : 1;
            finalScale = [this.size, scaleFlip * this.size];
        }
        finalScale[0] *= this.stretch[0] / 100;
        finalScale[1] *= this.stretch[1] / 100;
        if (this.isStage && this._pmFit) { // section 345
            finalScale[0] *= this._pmFit[0];
            finalScale[1] *= this._pmFit[1];
        }
        return {direction: finalDirection, scale: finalScale, stretch: this.stretch};
    }

    /**
     * set the stretch of this sprite
     * @param {number} x the stretch percentage on the x axis
     * @param {number} y the stretch percentage on the y axis
     */
    setStretch (x, y) {
        if (this.isStage) {
            return;
        }

        this.stretch = [x, y];
        if (this.renderer) {
            const {direction: renderedDirection, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, renderedDirection, scale, this.transform);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        if (this.pmChildren !== null) SpriteTree.changed(this, 'frame');
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set the direction.
     * @param {!number} direction New direction.
     */
    setDirection (direction) { // used by compiler
        if (this.isStage) {
            return;
        }
        if (!isFinite(direction)) {
            return;
        }
        // Keep direction between -179 and +180.
        this.direction = this.runtime.runtimeOptions.disableDirectionClamping
            ? direction
            : MathUtil.wrapClamp(direction, -179, 180);
        if (this.renderer) {
            const {direction: renderedDirection, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, renderedDirection, scale, this.transform);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        if (this.pmParent !== null || this.pmChildren !== null) SpriteTree.changed(this, 'direction');
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set draggability; i.e., whether it's able to be dragged in the player
     * @param {!boolean} draggable True if should be draggable.
     */
    setDraggable (draggable) {
        if (this.isStage) return;
        this.draggable = !!draggable;
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set visibility; i.e., whether it's shown or hidden.
     * @param {!boolean} visible True if should be shown.
     */
    setVisible (visible) { // used by compiler
        if (this.isStage) {
            return;
        }
        this.visible = !!visible;
        if (this.renderer) {
            this.renderer.updateDrawableVisible(this.drawableID, this.visible);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set size, as a percentage of the costume size.
     * @param {!number} size Size of rendered target, as % of costume size.
     */
    setSize (size) { // used by compiler
        if (this.isStage) {
            return;
        }
        if (this.renderer) {
            this.size = Math.max(0, size);
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale, this.transform);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        } else {
            // tw: setSize should update size even without a renderer
            // needed by tw-change-size-does-not-use-rounded-size.sb3 test
            this.size = size;
        }
        if (this.pmParent !== null || this.pmChildren !== null) SpriteTree.changed(this, 'size');
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Set a particular graphic effect value.
     * @param {!string} effectName Name of effect (see `RenderedTarget.prototype.effects`).
     * @param {!number} value Numerical magnitude of effect.
     */
    setEffect (effectName, value) { // used by compiler
        if (!this.effects.hasOwnProperty(effectName)) return;
        this.effects[effectName] = value;
        if (this.renderer) {
            this.renderer.updateDrawableEffect(this.drawableID, effectName, value);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * Clear all graphic effects on this rendered target.
     */
    clearEffects () { // used by compiler
        for (const effectName in this.effects) {
            if (!this.effects.hasOwnProperty(effectName)) continue;
            this.effects[effectName] = 0;
        }
        if (this.renderer) {
            for (const effectName in this.effects) {
                if (!this.effects.hasOwnProperty(effectName)) continue;
                this.renderer.updateDrawableEffect(this.drawableID, effectName, 0);
            }
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }

    /**
     * Set the current costume.
     * @param {number} index New index of costume.
     */
    setCostume (index) {
        // Keep the costume index within possible values.
        index = Math.round(index);
        if (index === Infinity || index === -Infinity || !index) {
            index = 0;
        }

        const costumeBefore = this.currentCostume;
        this.currentCostume = MathUtil.wrapClamp(
            index, 0, this.sprite.costumes.length - 1
        );
        if (this.renderer) {
            const costume = this.sprite.costumes[this.currentCostume];
            this.renderer.updateDrawableSkinId(this.drawableID, costume.skinId);
            if (this.isStage && this._pmUpdateStageFit()) { // section 345: the new backdrop fits differently
                const {direction, scale} = this._getRenderedDirectionAndScale();
                this.renderer.updateDrawablePosition(this.drawableID, this._pmRenderedPosition());
                this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale, this.transform);
            }

            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this.runtime.requestTargetsUpdate(this);
        // PMDESKTOP_HOOKS (section 119): only a real change counts
        const hooks = this.runtime.pmCostumeChangedHooks;
        if (this.currentCostume !== costumeBefore && hooks.length > 0) {
            for (let i = 0; i < hooks.length; i++) hooks[i](this);
        }
    }

    /**
     * Add a costume, taking care to avoid duplicate names.
     * @param {!object} costumeObject Object representing the costume.
     * @param {?int} index Index at which to add costume
     */
    addCostume (costumeObject, index) {
        if (typeof index === 'number' && !isNaN(index)) {
            this.sprite.addCostumeAt(costumeObject, index);
        } else {
            this.sprite.addCostumeAt(costumeObject, this.sprite.costumes.length);
        }
    }

    /**
     * Rename a costume, taking care to avoid duplicate names.
     * @param {int} costumeIndex - the index of the costume to be renamed.
     * @param {string} newName - the desired new name of the costume (will be modified if already in use).
     */
    renameCostume (costumeIndex, newName) {
        const usedNames = this.sprite.costumes
            .filter((costume, index) => costumeIndex !== index)
            .map(costume => costume.name);
        const oldName = this.getCostumes()[costumeIndex].name;
        const newUnusedName = StringUtil.unusedName(newName, usedNames);
        this.getCostumes()[costumeIndex].name = newUnusedName;

        if (this.isStage) {
            // Since this is a backdrop, go through all targets and
            // update any blocks referencing the old backdrop name
            const targets = this.runtime.targets;
            for (let i = 0; i < targets.length; i++) {
                const currTarget = targets[i];
                currTarget.blocks.updateAssetName(oldName, newUnusedName, 'backdrop');
            }
        } else {
            this.blocks.updateAssetName(oldName, newUnusedName, 'costume');
        }

    }

    /**
     * Delete a costume by index.
     * @param {number} index Costume index to be deleted
     * @return {?object} The costume that was deleted or null
     * if the index was out of bounds of the costumes list or
     * this target only has one costume.
     */
    deleteCostume (index) {
        const originalCostumeCount = this.sprite.costumes.length;
        if (originalCostumeCount === 1) return null;

        if (index < 0 || index >= originalCostumeCount) {
            return null;
        }

        const deletedCostume = this.sprite.deleteCostumeAt(index);

        if (index === this.currentCostume && index === originalCostumeCount - 1) {
            this.setCostume(index - 1);
        } else if (index < this.currentCostume) {
            this.setCostume(this.currentCostume - 1);
        } else {
            this.setCostume(this.currentCostume);
        }

        this.runtime.requestTargetsUpdate(this);
        return deletedCostume;
    }

    /**
     * Add a sound, taking care to avoid duplicate names.
     * @param {!object} soundObject Object representing the sound.
     * @param {?int} index Index at which to add costume
     */
    addSound (soundObject, index) {
        const usedNames = this.sprite.sounds.map(sound => sound.name);
        soundObject.name = StringUtil.unusedName(soundObject.name, usedNames);
        if (typeof index === 'number' && !isNaN(index)) {
            this.sprite.sounds.splice(index, 0, soundObject);
        } else {
            this.sprite.sounds.push(soundObject);
        }
    }

    /**
     * Rename a sound, taking care to avoid duplicate names.
     * @param {int} soundIndex - the index of the sound to be renamed.
     * @param {string} newName - the desired new name of the sound (will be modified if already in use).
     */
    renameSound (soundIndex, newName) {
        const usedNames = this.sprite.sounds
            .filter((sound, index) => soundIndex !== index)
            .map(sound => sound.name);
        const oldName = this.sprite.sounds[soundIndex].name;
        const newUnusedName = StringUtil.unusedName(newName, usedNames);
        this.sprite.sounds[soundIndex].name = newUnusedName;
        this.blocks.updateAssetName(oldName, newUnusedName, 'sound');
    }

    /**
     * Delete a sound by index.
     * @param {number} index Sound index to be deleted
     * @return {object} The deleted sound object, or null if no sound was deleted.
     */
    deleteSound (index) {
        // Make sure the sound index is not out of bounds
        if (index < 0 || index >= this.sprite.sounds.length) {
            return null;
        }
        // Delete the sound at the given index
        const deletedSound = this.sprite.sounds.splice(index, 1)[0];
        this.runtime.requestTargetsUpdate(this);
        return deletedSound;
    }

    /**
     * Update the rotation style.
     * @param {!string} rotationStyle New rotation style.
     */
    setRotationStyle (rotationStyle) { // used by compiler
        if (rotationStyle === RenderedTarget.ROTATION_STYLE_NONE) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_NONE;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_ALL_AROUND) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_ALL_AROUND;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_LEFT_RIGHT) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_LEFT_RIGHT;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_UP_DOWN) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_UP_DOWN;
        } else if (rotationStyle === RenderedTarget.ROTATION_STYLE_LOOK_AT) {
            this.rotationStyle = RenderedTarget.ROTATION_STYLE_LOOK_AT;
        }
        if (this.renderer) {
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale, this.transform);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        if (this.pmChildren !== null) SpriteTree.changed(this, 'frame');
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Get a costume index of this rendered target, by name of the costume.
     * @param {?string} costumeName Name of a costume.
     * @return {number} Index of the named costume, or -1 if not present.
     */
    getCostumeIndexByName (costumeName) {
        const costumes = this.getCostumes();
        for (let i = 0; i < costumes.length; i++) {
            if (costumes[i].name === costumeName) {
                return i;
            }
        }
        return -1;
    }

    /**
     * Get a costume of this rendered target by id.
     * @return {object} current costume
     */
    getCurrentCostume () {
        return this.getCostumes()[this.currentCostume];
    }

    /**
     * Get full costume list
     * @return {object[]} list of costumes
     */
    getCostumes () { // used by compiler
        return this.sprite.costumes;
    }

    /**
     * Reorder costume list by moving costume at costumeIndex to newIndex.
     * @param {!number} costumeIndex Index of the costume to move.
     * @param {!number} newIndex New index for that costume.
     * @returns {boolean} If a change occurred (i.e. if the indices do not match)
     */
    reorderCostume (costumeIndex, newIndex) {
        newIndex = MathUtil.clamp(newIndex, 0, this.sprite.costumes.length - 1);
        costumeIndex = MathUtil.clamp(costumeIndex, 0, this.sprite.costumes.length - 1);

        if (newIndex === costumeIndex) return false;

        const currentCostume = this.getCurrentCostume();
        const costume = this.sprite.costumes[costumeIndex];

        // Use the sprite method for deleting costumes because setCostume is handled manually
        this.sprite.deleteCostumeAt(costumeIndex);

        this.addCostume(costume, newIndex);
        this.currentCostume = this.getCostumeIndexByName(currentCostume.name);
        return true;
    }

    /**
     * Reorder sound list by moving sound at soundIndex to newIndex.
     * @param {!number} soundIndex Index of the sound to move.
     * @param {!number} newIndex New index for that sound.
     * @returns {boolean} If a change occurred (i.e. if the indices do not match)
     */
    reorderSound (soundIndex, newIndex) {
        newIndex = MathUtil.clamp(newIndex, 0, this.sprite.sounds.length - 1);
        soundIndex = MathUtil.clamp(soundIndex, 0, this.sprite.sounds.length - 1);

        if (newIndex === soundIndex) return false;

        const sound = this.sprite.sounds[soundIndex];
        this.deleteSound(soundIndex);
        this.addSound(sound, newIndex);
        return true;
    }

    /**
     * Get full sound list
     * @return {object[]} list of sounds
     */
    getSounds () {
        return this.sprite.sounds;
    }
    getSoundIndexByName (soundName) {
        const sounds = this.getSounds();
        for (let i = 0; i < sounds.length; i++) {
            if (sounds[i].name === soundName) {
                return i;
            }
        }
        // if there is no sound by that name, return -1
        return -1;
    }

    /**
     * Update all drawable properties for this rendered target.
     * Use when a batch has changed, e.g., when the drawable is first created.
     */
    updateAllDrawableProperties () {
        if (this.renderer) {
            if (this.isStage) this._pmUpdateStageFit(); // section 345
            const {direction, scale} = this._getRenderedDirectionAndScale();
            this.renderer.updateDrawablePosition(this.drawableID, this._pmRenderedPosition());
            this.renderer.updateDrawableDirectionScale(this.drawableID, direction, scale, this.transform);
            // section 427
            this.renderer.pmSetDrawableFixed(this.drawableID, this.isStage ? this.pmBackdropFixed : this.pmFixed);
            this.renderer.updateDrawableVisible(this.drawableID, this.visible);

            const costume = this.getCostumes()[this.currentCostume];
            this.renderer.updateDrawableSkinId(this.drawableID, costume.skinId);
            this.renderer.pmSetHitboxOff(this.drawableID, this.pmHitboxOff); // section 373

            for (const effectName in this.effects) {
                if (!this.effects.hasOwnProperty(effectName)) continue;
                this.renderer.updateDrawableEffect(this.drawableID, effectName, this.effects[effectName]);
            }

            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Return the human-readable name for this rendered target, e.g., the sprite's name.
     * @override
     * @returns {string} Human-readable name.
     */
    getName () {
        return this.sprite.name;
    }

    /**
     * Return whether this rendered target is a sprite (not a clone, not the stage).
     * @return {boolean} True if not a clone and not the stage.
     */
    isSprite () {
        return !this.isStage && this.isOriginal;
    }

    /**
     * Return the rendered target's tight bounding box.
     * Includes top, left, bottom, right attributes in Scratch coordinates.
     * @return {?object} Tight bounding box, or null.
     */
    getBounds () {
        if (this.renderer) {
            return this.runtime.renderer.getBounds(this.drawableID);
        }
        return null;
    }

    /**
     * Return whether this target is touching the mouse, an edge, or a sprite.
     * @param {string} requestedObject an id for mouse or edge, or a sprite name.
     * @param {boolean?} unoriginalOnly if true, will use isTouchingSpriteUnoriginals when checking sprites.
     * @return {boolean} True if the sprite is touching the object.
     */
    isTouchingObject (requestedObject, unoriginalOnly) { // used by compiler
        if (requestedObject === '_mouse_') {
            if (!this.runtime.ioDevices.mouse) return false;
            const mouseX = this.runtime.ioDevices.mouse.getClientX();
            const mouseY = this.runtime.ioDevices.mouse.getClientY();
            return this.isTouchingPoint(mouseX, mouseY);
        } else if (requestedObject === '_edge_') {
            return this.isTouchingEdge();
        }

        if (unoriginalOnly) {
            return this.isTouchingSpriteUnoriginals(requestedObject);
        } else {
            return this.isTouchingSprite(requestedObject);
        }
    }

    /**
     * Return whether touching a point.
     * @param {number} x X coordinate of test point.
     * @param {number} y Y coordinate of test point.
     * @return {boolean} True iff the rendered target is touching the point.
     */
    isTouchingPoint (x, y) {
        if (this.renderer) {
            return this.renderer.drawableTouching(this.drawableID, x, y);
        }
        return false;
    }

    /**
     * Return whether touching a stage edge.
     * @return {boolean} True iff the rendered target is touching the stage edge.
     */
    isTouchingEdge () {
        return this.pmEdgeBounds() !== null;
    }

    /**
     * Section 509: the hitbox's box on the screen when it reaches past an edge of it, for "touching edge" and "bounce
     * off camera edge".
     * @return {?Rectangle} the box; null when it touches no edge
     */
    pmEdgeBounds () {
        if (!this.renderer) return null;
        const halfWidth = this.runtime.stageWidth / 2;
        const halfHeight = this.runtime.stageHeight / 2;
        // Desktop fork (section 172): far from every edge the exact hitbox is not needed
        if (this.renderer.pmIsWellInside(this.drawableID, halfWidth, halfHeight)) return null;
        // Desktop fork (section 373): the hitbox's box; none (hitbox off) touches nothing
        // Section 427: on the screen, after the camera
        const bounds = this.renderer.pmScreenBounds(this.drawableID, true);
        if (bounds && (bounds.left < -halfWidth || bounds.right > halfWidth ||
            bounds.top > halfHeight || bounds.bottom < -halfHeight)) return bounds;
        return null;
    }

    /**
     * Return whether touching any of a named sprite's clones.
     * @param {string} spriteName Name of the sprite.
     * @return {boolean} True if touching a clone of the sprite.
     */
    isTouchingSprite (spriteName) {
        spriteName = Cast.toString(spriteName);
        const firstClone = this.runtime.getSpriteTargetByName(spriteName);
        if (!firstClone || !this.renderer) {
            return false;
        }
        // Filter out dragging targets. This means a sprite that is being dragged
        // can detect other sprites using touching <sprite>, but cannot be detected
        // by other sprites while it is being dragged. This matches Scratch 2.0 behavior.
        const drawableCandidates = firstClone.sprite.getTouchingCandidates(false);
        return this.renderer.isTouchingDrawables(
            this.drawableID, drawableCandidates);
    }

    /**
     * Return whether touching a target.
     * @param {string} targetId ID of the target
     * @return {boolean} True if touching the target
     */
    isTouchingTarget (targetId) {
        targetId = Cast.toString(targetId);
        const target = this.runtime.getTargetById(targetId);
        if (!target || !this.renderer || target.dragging) {
            return false;
        }
        return this.renderer.isTouchingDrawables(
            this.drawableID, [target.drawableID]);
    }

    /**
     * Return whether touching any of a named sprite's unoriginal clones.
     * @param {string} spriteName Name of the sprite.
     * @return {boolean} True if touching a clone of the sprite with isOriginal set to false.
     */
    isTouchingSpriteUnoriginals (spriteName) {
        spriteName = Cast.toString(spriteName);
        const firstClone = this.runtime.getSpriteTargetByName(spriteName);
        if (!firstClone || !this.renderer) {
            return false;
        }
        // Filter out dragging targets. This means a sprite that is being dragged
        // can detect other sprites using touching <sprite>, but cannot be detected
        // by other sprites while it is being dragged. This matches Scratch 2.0 behavior.
        const drawableCandidates = firstClone.sprite.getTouchingCandidates(true);
        return this.renderer.isTouchingDrawables(
            this.drawableID, drawableCandidates);
    }

    /**
     * Return whether touching any of a named sprite's clones.
     * @param {string} spriteName Name of the sprite.
     * @return {boolean} True iff touching a clone of the sprite.
     */
    spriteTouchingPoint (spriteName) {
        spriteName = Cast.toString(spriteName);
        const firstClone = this.runtime.getSpriteTargetByName(spriteName);
        if (!firstClone || !this.renderer) {
            return null;
        }
        // Filter out dragging targets. This means a sprite that is being dragged
        // can detect other sprites using touching <sprite>, but cannot be detected
        // by other sprites while it is being dragged. This matches Scratch 2.0 behavior.
        const drawableCandidates = firstClone.sprite.clones.filter(clone => !clone.dragging)
            .map(clone => clone.drawableID);
        return this.renderer.getTouchingDrawablesPoint(
            this.drawableID, drawableCandidates);
    }

    getLayerOrder () {
        if (this.renderer) {
            return this.renderer.getDrawableOrder(this.drawableID);
        }
        return null;
    }

    /**
     * Move to the front layer.
     */
    goToFront () { // This should only ever be used for sprites // used by compiler
        if (this.renderer) {
            // Let the renderer re-order the sprite based on its knowledge
            // of what layers are present
            this.renderer.setDrawableOrder(this.drawableID, Infinity, StageLayering.SPRITE_LAYER);
        }

        // section 357: the sprite tiles show the layer
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Move to the back layer.
     */
    goToBack () { // This should only ever be used for sprites // used by compiler
        if (this.renderer) {
            // Let the renderer re-order the sprite based on its knowledge
            // of what layers are present
            this.renderer.setDrawableOrder(this.drawableID, -Infinity, StageLayering.SPRITE_LAYER, false);
        }

        // section 357: the sprite tiles show the layer
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Move forward a number of layers.
     * @param {number} nLayers How many layers to go forward.
     */
    goForwardLayers (nLayers) { // used by compiler
        if (this.renderer) {
            this.renderer.setDrawableOrder(this.drawableID, nLayers, StageLayering.SPRITE_LAYER, true);
        }

        // section 357: the sprite tiles show the layer
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Move backward a number of layers.
     * @param {number} nLayers How many layers to go backward.
     */
    goBackwardLayers (nLayers) { // used by compiler
        if (this.renderer) {
            this.renderer.setDrawableOrder(this.drawableID, -nLayers, StageLayering.SPRITE_LAYER, true);
        }

        // section 357: the sprite tiles show the layer
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Move behind some other rendered target.
     * @param {!RenderedTarget} other Other rendered target to move behind.
     */
    goBehindOther (other) {
        if (this.renderer) {
            const otherLayer = this.renderer.setDrawableOrder(
                other.drawableID, 0, StageLayering.SPRITE_LAYER, true);
            this.renderer.setDrawableOrder(this.drawableID, otherLayer, StageLayering.SPRITE_LAYER);
        }

        // section 357: the sprite tiles show the layer
        this.runtime.requestTargetsUpdate(this);
    }

    /**
     * Make a clone, copying any run-time properties.
     * @return {?RenderedTarget} New clone; null for the stage.
     */
    makeClone () {
        if (this.isStage) return null;
        this.runtime.changeCloneCounter(1);
        const newClone = this.sprite.createClone();
        // Copy all properties.
        newClone.x = this.x;
        newClone.y = this.y;
        newClone.direction = this.direction;
        newClone.draggable = this.draggable;
        newClone.visible = this.visible;
        newClone.size = this.size;
        newClone.stretch = this.stretch;
        newClone.currentCostume = this.currentCostume;
        newClone.rotationStyle = this.rotationStyle;
        newClone.effects = Clone.flat(this.effects);
        newClone.variables = this.duplicateVariables();
        newClone.pmFixed = this.pmFixed; // section 427
        newClone.pmHitboxOff = this.pmHitboxOff; // section 373
        newClone._edgeActivatedHatValues = Clone.simple(this._edgeActivatedHatValues);
        newClone.initDrawable(StageLayering.SPRITE_LAYER);
        newClone.updateAllDrawableProperties();
        if (this.pmParent !== null) SpriteTree.cloned(newClone, this); // section 464
        const hooks = this.runtime.pmCloneCreatedHooks;
        for (let i = 0; i < hooks.length; i++) hooks[i](newClone, this);
        return newClone;
    }

    /**
     * Make a duplicate using a duplicate sprite.
     * @return {RenderedTarget} New clone.
     */
    duplicate () {
        return this.sprite.duplicate().then(newSprite => {
            const newTarget = newSprite.createClone();
            // Copy all properties.
            // @todo refactor with clone methods
            newTarget.x = (Math.random() - 0.5) * 400 / 2;
            newTarget.y = (Math.random() - 0.5) * 300 / 2;
            newTarget.direction = this.direction;
            newTarget.draggable = this.draggable;
            newTarget.visible = this.visible;
            newTarget.size = this.size;
            newTarget.stretch = this.stretch;
            newTarget.currentCostume = this.currentCostume;
            newTarget.rotationStyle = this.rotationStyle;
            newTarget.effects = JSON.parse(JSON.stringify(this.effects));
            newTarget.variables = this.duplicateVariables(newTarget.blocks);
            newTarget.pmFixed = this.pmFixed; // section 427
            newTarget.updateAllDrawableProperties();
            return newTarget;
        });
    }

    /**
     * Called when the project receives a "green flag."
     * For a rendered target, this clears graphic effects.
     */
    onGreenFlag () {
        this.clearEffects();
        this.setHitboxOff(false); // section 373
    }

    /**
     * Desktop fork (section 373): the "hitbox on / off" block. With it off the sprite touches nothing (sprites, mouse,
     * edge) and nothing touches it; back on at the green flag and the stop sign, like graphic effects.
     * @param {boolean} off - true: off
     */
    setHitboxOff (off) {
        this.pmHitboxOff = !!off;
        if (this.renderer) this.renderer.pmSetHitboxOff(this.drawableID, this.pmHitboxOff);
    }

    /**
     * Called when the project receives a "stop all"
     * Stop all sounds and clear graphic effects.
     */
    onStopAll () {
        this.clearEffects();
        this.setHitboxOff(false); // section 373
    }

    /**
     * Post/edit sprite info.
     * @param {object} data An object with sprite info data to set.
     */
    postSpriteInfo (data) {
        const force = data.hasOwnProperty('force') ? data.force : null;
        const isXChanged = data.hasOwnProperty('x');
        const isYChanged = data.hasOwnProperty('y');
        if (isXChanged || isYChanged) {
            this.setXY(isXChanged ? data.x : this.x, isYChanged ? data.y : this.y, force);
        }
        if (data.hasOwnProperty('direction')) {
            this.setDirection(data.direction);
        }
        if (data.hasOwnProperty('draggable')) {
            this.setDraggable(data.draggable);
        }
        if (data.hasOwnProperty('rotationStyle')) {
            this.setRotationStyle(data.rotationStyle);
        }
        if (data.hasOwnProperty('visible')) {
            this.setVisible(data.visible);
        }
        if (data.hasOwnProperty('size')) {
            this.setSize(data.size);
        }
    }

    /**
     * Put the sprite into the drag state. While in effect, setXY must be forced
     */
    /**
     * Drag state of this rendered target. If true, x/y position can't be changed by blocks.
     * @type {boolean}
     */
    get dragging () {
        return this._dragging;
    }

    set dragging (dragging) {
        if (this._dragging !== dragging) {
            this._dragging = dragging;
            // dragged clones are left out of touching queries
            if (this.sprite && this.sprite.clearTouchingCandidates) this.sprite.clearTouchingCandidates();
        }
    }

    startDrag () {
        this.dragging = true;
    }

    /**
     * Remove the sprite from the drag state.
     */
    stopDrag () {
        this.dragging = false;
    }


    /**
     * Serialize sprite info, used when emitting events about the sprite
     * @returns {object} Sprite data as a simple object
     */
    toJSON () {
        const costumes = this.getCostumes();
        return {
            id: this.id,
            name: this.getName(),
            isStage: this.isStage,
            isDisposed: this.isDisposed,
            x: this.x,
            y: this.y,
            size: this.size,
            direction: this.direction,
            draggable: this.draggable,
            currentCostume: this.currentCostume,
            costume: costumes[this.currentCostume],
            costumeCount: costumes.length,
            visible: this.visible,
            rotationStyle: this.rotationStyle,
            comments: this.comments,
            blocks: this.blocks._blocks,
            variables: this.variables,
            costumes: costumes,
            sounds: this.getSounds(),
            textToSpeechLanguage: this.textToSpeechLanguage,
            volume: this.volume,
            videoTransparency: this.videoTransparency,
            videoState: this.videoState,
            extensionStorage: this.extensionStorage
        };
    }

    /**
     * Dispose, destroying any run-time properties.
     */
    dispose () {
        if (!this.isOriginal) {
            this.runtime.changeCloneCounter(-1);
        }
        this.isDisposed = true;
        SpriteTree.disposed(this); // section 464
        this.runtime.stopForTarget(this);
        this.runtime.removeExecutable(this);
        this.sprite.removeClone(this);
        if (this.renderer && this.drawableID !== null) {
            this.renderer.destroyDrawable(this.drawableID, this.isStage ?
                StageLayering.BACKGROUND_LAYER :
                StageLayering.SPRITE_LAYER);
            if (this.visible) {
                this.emitVisualChange();
                this.runtime.requestRedraw();
            }
        }
    }

    toString() { return this.getName(); }
}

module.exports = RenderedTarget;
