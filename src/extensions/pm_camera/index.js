// Desktop fork (section 427): one real camera. Its x, y, zoom and direction are part of the renderer's projection
// (RenderWebGL.pmSetCamera: one matrix, no work per sprite); the runtime keeps them (runtime.pmCamera,
// runtime.pmSetCamera, util/pos-math.js). Sprites live in the world and go anywhere (no fencing); a sprite fixed to
// the screen (an interface sprite) keeps screen coordinates, and so does the backdrop unless it is made part of the
// world. The mouse, touching, "touching edge", "if on edge, bounce", say bubbles, dragging and the pen all follow
// the camera. The camera direction works like a sprite's: 90 is upright, turning right raises it.
// Replaces PenguinMod's camera extension (named cameras, sprites bound to one, moved one by one).
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const Cast = require('../../util/cast');
const MathUtil = require('../../util/math-util');

// eslint-disable-next-line no-undef
const pathToMedia = 'static/blocks-media'; // ScratchBlocks.mainWorkspace.options.pathToMedia

const number = defaultValue => ({type: ArgumentType.NUMBER, defaultValue});

class PenguinModCamera {
    constructor (runtime) {
        this.runtime = runtime;
    }

    getInfo () {
        return {
            id: 'pmCamera',
            name: 'Camera',
            color1: '#0586FF',
            blocks: [
                {
                    opcode: 'moveSteps',
                    blockType: BlockType.COMMAND,
                    text: 'move camera [STEPS] steps',
                    arguments: {STEPS: number('10')}
                },
                {
                    opcode: 'turnRight',
                    blockType: BlockType.COMMAND,
                    text: 'turn camera [DIRECTION] [DEGREES] degrees',
                    arguments: {
                        DIRECTION: {type: ArgumentType.IMAGE, dataURI: `${pathToMedia}/rotate-right.svg`},
                        DEGREES: number('15')
                    }
                },
                {
                    opcode: 'turnLeft',
                    blockType: BlockType.COMMAND,
                    text: 'turn camera [DIRECTION] [DEGREES] degrees',
                    arguments: {
                        DIRECTION: {type: ArgumentType.IMAGE, dataURI: `${pathToMedia}/rotate-left.svg`},
                        DEGREES: number('15')
                    }
                },
                {
                    opcode: 'gotoXY',
                    blockType: BlockType.COMMAND,
                    text: 'set camera x: [X] y: [Y]',
                    arguments: {X: number('0'), Y: number('0')}
                },
                {
                    opcode: 'changeXpos',
                    blockType: BlockType.COMMAND,
                    text: 'change camera x by [X]',
                    arguments: {X: number('10')}
                },
                {
                    opcode: 'setXpos',
                    blockType: BlockType.COMMAND,
                    text: 'set camera x to [X]',
                    arguments: {X: number('0')}
                },
                {
                    opcode: 'changeYpos',
                    blockType: BlockType.COMMAND,
                    text: 'change camera y by [Y]',
                    arguments: {Y: number('10')}
                },
                {
                    opcode: 'setYpos',
                    blockType: BlockType.COMMAND,
                    text: 'set camera y to [Y]',
                    arguments: {Y: number('0')}
                },
                '---',
                {
                    opcode: 'setSize',
                    blockType: BlockType.COMMAND,
                    text: 'set camera zoom to [ZOOM] %',
                    arguments: {ZOOM: number('100')}
                },
                {
                    opcode: 'changeSize',
                    blockType: BlockType.COMMAND,
                    text: 'change camera zoom by [ZOOM] %',
                    arguments: {ZOOM: number('10')}
                },
                {
                    opcode: 'pointTowards',
                    blockType: BlockType.COMMAND,
                    text: 'point camera in direction [DIRECTION]',
                    arguments: {DIRECTION: {type: ArgumentType.ANGLE, defaultValue: '90'}}
                },
                {
                    opcode: 'pointTowardsPoint',
                    blockType: BlockType.COMMAND,
                    text: 'point camera towards x: [X] y: [Y]',
                    arguments: {X: number('0'), Y: number('0')}
                },
                '---',
                {
                    opcode: 'xPosition',
                    blockType: BlockType.REPORTER,
                    text: 'camera x'
                },
                {
                    opcode: 'yPosition',
                    blockType: BlockType.REPORTER,
                    text: 'camera y'
                },
                {
                    opcode: 'getSize',
                    blockType: BlockType.REPORTER,
                    text: 'camera zoom'
                },
                {
                    opcode: 'direction',
                    blockType: BlockType.REPORTER,
                    text: 'camera direction'
                },
                '---',
                {
                    opcode: 'setFixed',
                    blockType: BlockType.COMMAND,
                    text: 'make [TARGET] [MODE]',
                    arguments: {
                        TARGET: {type: ArgumentType.STRING, menu: 'targets'},
                        MODE: {type: ArgumentType.STRING, menu: 'modes'}
                    }
                },
                {
                    opcode: 'isFixed',
                    blockType: BlockType.BOOLEAN,
                    text: '[TARGET] fixed to the screen?',
                    arguments: {TARGET: {type: ArgumentType.STRING, menu: 'targets'}}
                }
            ],
            menus: {
                targets: {
                    acceptReporters: false,
                    items: [{text: 'this sprite', value: 'myself'}, {text: 'backdrop', value: 'backdrop'}]
                },
                modes: {
                    acceptReporters: false,
                    items: [
                        {text: 'fixed to the screen', value: 'screen'},
                        {text: 'part of the world', value: 'world'}
                    ]
                }
            }
        };
    }

    _set (change) {
        this.runtime.pmSetCamera(change);
    }

    moveSteps (args) {
        const steps = Cast.toNumber(args.STEPS);
        const camera = this.runtime.pmCamera;
        const radians = MathUtil.degToRad(90 - camera.direction);
        this._set({x: camera.x + (steps * Math.cos(radians)), y: camera.y + (steps * Math.sin(radians))});
    }

    turnRight (args) {
        this._set({direction: this.runtime.pmCamera.direction + Cast.toNumber(args.DEGREES)});
    }

    turnLeft (args) {
        this._set({direction: this.runtime.pmCamera.direction - Cast.toNumber(args.DEGREES)});
    }

    gotoXY (args) {
        this._set({x: Cast.toNumber(args.X), y: Cast.toNumber(args.Y)});
    }

    changeXpos (args) {
        this._set({x: this.runtime.pmCamera.x + Cast.toNumber(args.X)});
    }

    setXpos (args) {
        this._set({x: Cast.toNumber(args.X)});
    }

    changeYpos (args) {
        this._set({y: this.runtime.pmCamera.y + Cast.toNumber(args.Y)});
    }

    setYpos (args) {
        this._set({y: Cast.toNumber(args.Y)});
    }

    setSize (args) {
        this._set({zoom: Cast.toNumber(args.ZOOM)});
    }

    changeSize (args) {
        this._set({zoom: this.runtime.pmCamera.zoom + Cast.toNumber(args.ZOOM)});
    }

    pointTowards (args) {
        this._set({direction: Cast.toNumber(args.DIRECTION)});
    }

    pointTowardsPoint (args) {
        const camera = this.runtime.pmCamera;
        const dx = Cast.toNumber(args.X) - camera.x;
        const dy = Cast.toNumber(args.Y) - camera.y;
        this._set({direction: 90 - MathUtil.radToDeg(Math.atan2(dy, dx))});
    }

    xPosition () {
        return this.runtime.pmCamera.x;
    }

    yPosition () {
        return this.runtime.pmCamera.y;
    }

    getSize () {
        return this.runtime.pmCamera.zoom;
    }

    direction () {
        return this.runtime.pmCamera.direction;
    }

    _target (menu, util) {
        return Cast.toString(menu) === 'backdrop' ? this.runtime.getTargetForStage() : util.target;
    }

    setFixed (args, util) {
        const target = this._target(args.TARGET, util);
        if (target) target.pmSetFixed(Cast.toString(args.MODE) !== 'world');
    }

    isFixed (args, util) {
        const target = this._target(args.TARGET, util);
        if (!target) return false;
        return target.isStage ? target.pmBackdropFixed : target.pmFixed;
    }
}

module.exports = PenguinModCamera;
