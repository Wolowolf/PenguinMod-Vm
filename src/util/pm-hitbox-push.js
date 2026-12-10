// Desktop fork (sections 373, 425): what a hitbox push (RenderWebGL.pmHitboxPush, pmTilemapPush) means for a sprite.
// The renderer works after the camera (pos-math.js translateForCamera: moved, turned by its direction, scaled), so a
// move of a camera-bound sprite is turned back and unscaled before it is added to the sprite's own x and y.

/**
 * @param {RenderedTarget} target - the sprite
 * @param {object} push - {x, y, firstX, firstY} in renderer coordinates
 * @returns {object} the same in the sprite's coordinates
 */
const toSprite = (target, push) => {
    if (!target.cameraBound) return push;
    const {scale, dir} = target.runtime.getCamera(target.cameraBound);
    if (scale === 1 && dir === 0) return push;
    const radians = (-dir / 180) * Math.PI;
    const sin = Math.sin(radians) / scale;
    const cos = Math.cos(radians) / scale;
    return {
        x: (push.x * cos) - (push.y * sin),
        y: (push.x * sin) + (push.y * cos),
        firstX: (push.firstX * cos) - (push.firstY * sin),
        firstY: (push.firstX * sin) + (push.firstY * cos)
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
