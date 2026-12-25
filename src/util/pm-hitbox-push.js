// Desktop fork (sections 373, 425): what a hitbox push (RenderWebGL.pmHitboxPush, pmTilemapPush) means for a sprite.
// Section 427: the renderer works in the world; a sprite fixed to the screen has screen coordinates, so its move is
// turned and scaled through the camera before it is added to its own x and y.
// Section 509: bouncing: the same push gives the surface the sprite's direction is mirrored on.
const Cast = require('./cast');
const MathUtil = require('./math-util');
const {cameraStill, turnOf} = require('./pos-math');

/**
 * @param {RenderedTarget} target - the sprite
 * @param {object} push - {x, y, firstX, firstY} in renderer (world) coordinates
 * @returns {object} the same in the sprite's coordinates
 */
const toSprite = (target, push) => {
    const camera = target.runtime.pmCamera;
    if (!target.pmFixed || cameraStill(camera)) return push;
    const [cos, sin, scale] = turnOf(camera);
    return {
        x: scale * ((push.x * cos) - (push.y * sin)),
        y: scale * ((push.x * sin) + (push.y * cos)),
        firstX: scale * ((push.firstX * cos) - (push.firstY * sin)),
        firstY: scale * ((push.firstX * sin) + (push.firstY * cos))
    };
};

/**
 * @param {RenderedTarget} target - the sprite
 * @param {?object} push - the push, null when not touching
 * @returns {string} the side of the other that the sprite is on (the way its deepest overlap pushes it out): top,
 *     bottom, left, right, or '' when not touching
 */
const pushSide = (target, push) => {
    if (!push) return '';
    const {firstX, firstY} = toSprite(target, push);
    if (Math.abs(firstY) >= Math.abs(firstX)) return firstY > 0 ? 'top' : 'bottom';
    return firstX > 0 ? 'right' : 'left';
};

/**
 * @param {RenderedTarget} target - the sprite
 * @param {?object} push - the push, null when not touching: then nothing moves
 */
const moveByPush = (target, push) => {
    if (!push) return;
    const {x, y} = toSprite(target, push);
    target.setXY(target.x + x, target.y + y);
};

/**
 * Section 373: what the hitbox blocks compare with: the clones of a sprite (not being dragged), or the mouse as a
 * point. Shared by Sensing and Motion since section 509.
 * @param {Runtime} runtime - the runtime
 * @param {*} menu - the sprite's name or _mouse_
 * @param {object} util - the util (ioQuery for the mouse)
 * @returns {?object} {ids, point}; null for a sprite that does not exist
 */
const hitboxOthers = (runtime, menu, util) => {
    if (menu === '_mouse_') {
        return {ids: null, point: [util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY')]};
    }
    const sprite = runtime.getSpriteTargetByName(Cast.toString(menu));
    if (!sprite) return null;
    const ids = [];
    const clones = sprite.sprite.clones;
    for (let i = 0; i < clones.length; i++) if (!clones[i].dragging) ids.push(clones[i].drawableID);
    return {ids, point: null};
};

/**
 * Section 509: mirror a sprite's direction on a surface. A sprite that already moves away from it or along it keeps
 * its direction, so a bounce repeated before the sprite got clear does not send it back in.
 * @param {RenderedTarget} target - the sprite
 * @param {number} normal - the direction straight away from the surface, in degrees like a sprite's
 * @returns {boolean} whether the direction changed
 */
const mirrorDirection = (target, normal) => {
    // 1e-9: rounding of a direction exactly along the surface
    if (!(Math.cos(MathUtil.degToRad(target.direction - normal)) < -1e-9)) return false;
    target.setDirection((2 * normal) + 180 - target.direction);
    return true;
};

/**
 * Section 509: "bounce off": move the sprite out and mirror its direction on the surface its deepest overlap was on.
 * @param {RenderedTarget} target - the sprite
 * @param {function(): ?object} getPush - works out the push where the sprite is now
 */
const bounceByPush = (target, getPush) => {
    const push = getPush();
    if (!push) return;
    moveByPush(target, push);
    const {firstX, firstY} = toSprite(target, push);
    if (mirrorDirection(target, 90 - MathUtil.radToDeg(Math.atan2(firstY, firstX)))) {
        // the costume turned with the direction, so a corner of it can reach in again
        moveByPush(target, getPush());
    }
};

module.exports = {pushSide, moveByPush, hitboxOthers, mirrorDirection, bounceByPush};
