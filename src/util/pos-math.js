/* eslint-disable no-mixed-operators */
// Desktop fork (section 427): the camera's maths for the VM (the renderer has its own matrices, RenderWebGL
// _pmUpdateView: the two forks share no code). runtime.pmCamera = {x, y, zoom, direction}: the world point at the
// middle of the stage, the zoom in % and a direction like a sprite's (90 = upright). Sprites live in the world;
// a sprite fixed to the screen (target.pmFixed) lives on the screen. "screen" here means stage
// coordinates as the player sees them (the mouse's own, -240..240 on a 480 x 360 stage).

/**
 * @param {object} camera - runtime.pmCamera
 * @returns {Array<number>} [cos, sin, scale] of the camera's turn and zoom; exact at multiples of 90
 */
const turnOf = camera => {
    const turn = (((camera.direction - 90) % 360) + 360) % 360;
    const radians = turn * Math.PI / 180;
    const cos = turn === 0 ? 1 : turn === 90 ? 0 : turn === 180 ? -1 : turn === 270 ? 0 : Math.cos(radians);
    const sin = turn === 0 ? 0 : turn === 90 ? 1 : turn === 180 ? 0 : turn === 270 ? -1 : Math.sin(radians);
    return [cos, sin, camera.zoom / 100];
};

/**
 * @param {object} camera - runtime.pmCamera
 * @returns {boolean} the camera is where it starts (then world and screen are the same)
 */
const cameraStill = camera => camera.x === 0 && camera.y === 0 && camera.zoom === 100 && camera.direction === 90;

/**
 * @param {object} camera - runtime.pmCamera
 * @param {number} x - world x
 * @param {number} y - world y
 * @returns {Array<number>} the screen point
 */
const worldToScreen = (camera, x, y) => {
    if (cameraStill(camera)) return [x, y];
    const [cos, sin, scale] = turnOf(camera);
    const dx = x - camera.x;
    const dy = y - camera.y;
    return [scale * (dx * cos - dy * sin), scale * (dx * sin + dy * cos)];
};

/**
 * @param {object} camera - runtime.pmCamera
 * @param {number} x - screen x
 * @param {number} y - screen y
 * @returns {Array<number>} the world point
 */
const screenToWorld = (camera, x, y) => {
    if (cameraStill(camera)) return [x, y];
    const [cos, sin, scale] = turnOf(camera);
    return [camera.x + (x * cos + y * sin) / scale, camera.y + (y * cos - x * sin) / scale];
};

/**
 * A screen point in a target's own coordinates: the world, or the screen itself for a sprite fixed to the screen
 * (mouse, dragging, "random position").
 * @param {Runtime} runtime - the runtime
 * @param {?RenderedTarget} target - the target, or null for the world
 * @param {number} x - screen x
 * @param {number} y - screen y
 * @returns {Array<number>} the point
 */
const screenToTarget = (runtime, target, x, y) => {
    if (target && target.pmFixed) return [x, y];
    return screenToWorld(runtime.pmCamera, x, y);
};

/**
 * The other way round: a target's own point on the screen (bubbles, overlays).
 * @param {Runtime} runtime - the runtime
 * @param {?RenderedTarget} target - the target, or null for the world
 * @param {number} x - its x
 * @param {number} y - its y
 * @returns {Array<number>} the screen point
 */
const targetToScreen = (runtime, target, x, y) => {
    if (target && target.pmFixed) return [x, y];
    return worldToScreen(runtime.pmCamera, x, y);
};

/**
 * A target's own point in the world (where the renderer works): only a sprite fixed to the screen differs.
 * @param {RenderedTarget} target - the target
 * @param {number} x - its x
 * @param {number} y - its y
 * @returns {Array<number>} the world point
 */
const targetToWorld = (target, x, y) => {
    if (!target.pmFixed) return [x, y];
    return screenToWorld(target.runtime.pmCamera, x, y);
};

/**
 * The other way round.
 * @param {RenderedTarget} target - the target
 * @param {number} x - world x
 * @param {number} y - world y
 * @returns {Array<number>} the target's point
 */
const worldToTarget = (target, x, y) => {
    if (!target.pmFixed) return [x, y];
    return worldToScreen(target.runtime.pmCamera, x, y);
};

module.exports = {
    turnOf,
    cameraStill,
    worldToScreen,
    screenToWorld,
    screenToTarget,
    targetToScreen,
    targetToWorld,
    worldToTarget
};
