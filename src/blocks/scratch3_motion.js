const Cast = require('../util/cast');
const MathUtil = require('../util/math-util');
// Desktop fork (section 292): what most Motion blocks do is in shared/motion.js, used by the compiler too
const SharedBlocks = require('./shared');
const {hitboxOthers, mirrorDirection, bounceByPush} = require('../util/pm-hitbox-push');

class Scratch3MotionBlocks {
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
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        const primitives = {
            motion_movesteps: this.moveSteps,
            motion_turnright: this.turnRight,
            motion_turnleft: this.turnLeft,
            motion_ifonedgebounce: this.bounceOffEdge,
            motion_ifonxybounce: this.bounceOffXY,
            motion_ifonspritebounce: this.bounceOffSprite,
            motion_move_sprite_to_scene_side: this.moveToCameraSide,
        };
        for (const opcode of Object.keys(this._shared)) {
            if (opcode.startsWith('motion_')) primitives[opcode] = this._shared[opcode];
        }
        return primitives;
    }

    /**
     * Section 509: "move to camera [side]": the sprite's hitbox (its outline while the hitbox is off) against that side
     * or corner of what the camera shows, the middle of the other axis.
     */
    moveToCameraSide (args, util) {
        const target = util.target;
        const renderer = this.runtime.renderer;
        if (!renderer || target.isStage) return;
        const side = Cast.toString(args.ALIGNMENT);
        const x = (side.endsWith('right') - side.endsWith('left')) * this.runtime.stageWidth / 2;
        const y = (side.startsWith('top') - side.startsWith('bottom')) * this.runtime.stageHeight / 2;
        const [ownX, ownY] = this.runtime.pmScreenToTarget(target, x, y);
        target.setXY(ownX, ownY);
        if (x === 0 && y === 0) return;
        const bounds = renderer.pmScreenBounds(target.drawableID, true) ||
            renderer.pmScreenBounds(target.drawableID, false);
        target.pmMoveOnScreen(
            x === 0 ? 0 : x - (x < 0 ? bounds.left : bounds.right),
            y === 0 ? 0 : y - (y < 0 ? bounds.bottom : bounds.top)
        );
    }

    getMonitored () {
        return {
            motion_xposition: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_xposition`
            },
            motion_yposition: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_yposition`
            },
            motion_direction: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_direction`
            }
        };
    }

    moveSteps (args, util) {
        const steps = Cast.toNumber(args.STEPS);
        this._moveSteps(steps, util.target);
    }
    _moveSteps (steps, target) { // used by compiler
        const radians = MathUtil.degToRad(90 - target.direction);
        const dx = steps * Math.cos(radians);
        const dy = steps * Math.sin(radians);
        target.setXY(target.x + dx, target.y + dy);
    }

    turnRight (args, util) {
        const degrees = Cast.toNumber(args.DEGREES);
        util.target.setDirection(util.target.direction + degrees);
    }

    turnLeft (args, util) {
        const degrees = Cast.toNumber(args.DEGREES);
        util.target.setDirection(util.target.direction - degrees);
    }

    pointTowards (args, util) { // called by Hyper Sense V2
        this._shared.motion_pointtowards(args, util);
    }

    // Section 509: the bounce blocks: move the hitbox out and mirror the direction on the side it touched
    bounceOffEdge (args, util) {
        this._bounceOffEdge(util.target);
    }
    _bounceOffEdge (target) { // used by compiler
        // Section 427: the edges of what the camera shows, on the screen; the same test as "touching edge"
        const bounds = target.pmEdgeBounds();
        if (bounds === null) return;
        const halfWidth = this.runtime.stageWidth / 2;
        const halfHeight = this.runtime.stageHeight / 2;
        // the sprite's direction as it shows on the screen is its own minus the camera's turn
        const turn = target.pmFixed ? 0 : this.runtime.pmCamera.direction - 90;
        // a sprite wider or higher than the screen can't be brought inside, so it passes those two edges
        if (bounds.right - bounds.left <= 2 * halfWidth) {
            if (bounds.left < -halfWidth) mirrorDirection(target, 90 + turn);
            else if (bounds.right > halfWidth) mirrorDirection(target, turn - 90);
        }
        if (bounds.top - bounds.bottom <= 2 * halfHeight) {
            if (bounds.bottom < -halfHeight) mirrorDirection(target, turn);
            else if (bounds.top > halfHeight) mirrorDirection(target, 180 + turn);
        }
        target.pmKeepOnScreen();
    }

    bounceOffXY (args, util) {
        this._bounceOff(util.target, null, [Cast.toNumber(args.X), Cast.toNumber(args.Y)]);
    }

    bounceOffSprite (args, util) {
        const others = hitboxOthers(this.runtime, args.SPRITE, util);
        if (others) this._bounceOff(util.target, others.ids, others.point);
    }

    _bounceOff (target, ids, point) {
        const renderer = this.runtime.renderer;
        if (!renderer || target.isStage) return;
        bounceByPush(target, () => renderer.pmHitboxPush(target.drawableID, ids, point));
    }
}

module.exports = Scratch3MotionBlocks;
