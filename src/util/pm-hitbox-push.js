// Desktop fork (sections 373, 425): what a hitbox push (RenderWebGL.pmHitboxPush, pmTilemapPush) means for a sprite.
// Section 427: the renderer works in the world; a sprite fixed to the screen has screen coordinates, so its move is
// turned and scaled through the camera before it is added to its own x and y.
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

module.exports = {pushSide, moveByPush};
