// Desktop fork (section 464): a parent-child tree of sprites, as in game engines. A child keeps a local position,
// direction and size in its parent's frame: the parent's position, the way the parent is drawn (its rotation after
// its rotation style, its flips) and its size and stretch. Whenever a parent moves, turns, resizes, stretches or
// changes rotation style, the engine places its children again at once (and theirs); whenever a child moves, turns or
// resizes itself, its local values follow, so every block, extension and the renderer keep seeing where sprites
// really are (x position, go to, distance, touching, dragging). A sprite without a parent: local = its own values.
// Local direction 90 = the parent's direction; local size 100 = the parent's size; local x/y are in the parent's
// units (scaled by its size). A clone keeps its parent (the clone joins it with the same local values); a parent's
// clone gets no children. A deleted sprite or clone frees its children where they are.
// The setters in sprites/rendered-target.js call changed() only when a target has a parent or children.
const MathUtil = require('../util/math-util');
const {turnOf} = require('../util/pos-math');

const RAD = Math.PI / 180;

/** More than 0 while the engine places children: their setters then neither recompute local values nor go on. */
let placing = 0;

const sign = n => {
    if (n < 0) return -1;
    return 1;
};

/**
 * The parent's frame: how a point given in its local units lands on the stage.
 * @param {RenderedTarget} parent the parent
 * @returns {object} {x, y, cos, sin, sx, sy}: position, rotation (clockwise) and scales with flips
 */
const frameOf = parent => {
    const {direction, scale} = parent._getRenderedDirectionAndScale();
    const [cos, sin] = turnOf({direction, zoom: 100}); // exact at multiples of 90
    return {x: parent.x, y: parent.y, cos, sin, sx: scale[0] / 100, sy: scale[1] / 100};
};

/**
 * @param {number} x vector x
 * @param {number} y vector y (up)
 * @returns {number} its direction in Scratch degrees
 */
const directionOf = (x, y) => MathUtil.tidy(Math.atan2(x, y) / RAD);

/**
 * Puts the child where its local values say, then its own children.
 * @param {RenderedTarget} child a child
 * @param {object} frame its parent's frame (frameOf)
 */
const place = (child, frame) => {
    const local = child.pmLocal;
    const px = local.x * frame.sx;
    const py = local.y * frame.sy;
    const d = local.direction * RAD;
    const vx = Math.sin(d) * sign(frame.sx);
    const vy = Math.cos(d) * sign(frame.sy);
    const size = local.size * child.pmParent.size / 100;
    const direction = directionOf((vx * frame.cos) + (vy * frame.sin), (-vx * frame.sin) + (vy * frame.cos));
    const x = MathUtil.tidy(frame.x + (px * frame.cos) + (py * frame.sin));
    const y = MathUtil.tidy(frame.y - (px * frame.sin) + (py * frame.cos));
    placing++;
    try {
        if (child.size !== size) child.setSize(size);
        if (child.direction !== direction) child.setDirection(direction);
        if (child.x !== x || child.y !== y) child.setXY(x, y);
    } finally {
        placing--;
    }
    // eslint-disable-next-line no-use-before-define
    if (child.pmChildren !== null) placeChildren(child);
};

/**
 * Places every child of a parent again.
 * @param {RenderedTarget} parent a parent
 */
const placeChildren = parent => {
    const frame = frameOf(parent);
    const children = parent.pmChildren;
    for (let i = 0; i < children.length; i++) place(children[i], frame);
};

/**
 * Sets the child's local values from where it is now (the parts in `parts`: 'xy', 'direction', 'size').
 * @param {RenderedTarget} child a child
 * @param {string} [part] only this part; all of them when left out
 */
const measure = (child, part) => {
    const parent = child.pmParent;
    const local = child.pmLocal;
    const frame = frameOf(parent);
    if (!part || part === 'xy') {
        const dx = child.x - frame.x;
        const dy = child.y - frame.y;
        const px = (dx * frame.cos) - (dy * frame.sin);
        const py = (dx * frame.sin) + (dy * frame.cos);
        // a scale of 0 (size or stretch 0) loses the offset: the old one is kept
        if (frame.sx !== 0) local.x = MathUtil.tidy(px / frame.sx);
        if (frame.sy !== 0) local.y = MathUtil.tidy(py / frame.sy);
    }
    if (!part || part === 'direction') {
        const d = child.direction * RAD;
        const wx = Math.sin(d);
        const wy = Math.cos(d);
        local.direction = directionOf(
            ((wx * frame.cos) - (wy * frame.sin)) * sign(frame.sx),
            ((wx * frame.sin) + (wy * frame.cos)) * sign(frame.sy)
        );
    }
    if ((!part || part === 'size') && parent.size !== 0) local.size = MathUtil.tidy(child.size * 100 / parent.size);
};

/**
 * Called by a target's setter after it changed, when it has a parent or children.
 * @param {RenderedTarget} target the target
 * @param {string} part 'xy', 'direction', 'size' or 'frame' (stretch, rotation style: only its children move)
 */
const changed = (target, part) => {
    if (placing > 0) return;
    if (target.pmParent !== null && part !== 'frame') measure(target, part);
    if (target.pmChildren !== null) placeChildren(target);
};

const detach = child => {
    const parent = child.pmParent;
    if (parent === null) return;
    const children = parent.pmChildren;
    const index = children.indexOf(child);
    if (index !== -1) children.splice(index, 1);
    if (children.length === 0) parent.pmChildren = null;
    child.pmParent = null;
    child.pmLocal = null;
};

const join = (child, parent, local) => {
    child.pmParent = parent;
    child.pmLocal = local;
    if (parent.pmChildren === null) parent.pmChildren = [child];
    else parent.pmChildren.push(child);
};

/**
 * Whether `parent` may become the parent of `child` (both sprites, not the same, no loop).
 * @param {RenderedTarget} child the child
 * @param {RenderedTarget} parent the parent
 * @returns {boolean} true if allowed
 */
const canAttach = (child, parent) => {
    if (!child || !parent || child.isStage || parent.isStage || child.isDisposed || parent.isDisposed) return false;
    for (let up = parent; up !== null; up = up.pmParent) {
        if (up === child) return false;
    }
    return true;
};

/**
 * Makes `parent` the child's parent; the child stays where it is (its local values are measured).
 * @param {RenderedTarget} child the child
 * @param {RenderedTarget} parent the parent
 * @returns {boolean} false if not allowed (a loop, the stage, itself)
 */
const attach = (child, parent) => {
    if (!canAttach(child, parent)) return false;
    if (child.pmParent === parent) return true;
    detach(child);
    join(child, parent, {x: 0, y: 0, direction: 90, size: 100});
    measure(child);
    return true;
};

/**
 * A new clone joins its source's parent with the same local values.
 * @param {RenderedTarget} clone the new clone
 * @param {RenderedTarget} source what it was cloned from
 */
const cloned = (clone, source) => {
    if (source.pmParent !== null) join(clone, source.pmParent, Object.assign({}, source.pmLocal));
};

/**
 * A target that goes away leaves its parent; its children stay where they are, without a parent.
 * @param {RenderedTarget} target the target
 */
const disposed = target => {
    detach(target);
    const children = target.pmChildren;
    if (children === null) return;
    target.pmChildren = null;
    for (let i = 0; i < children.length; i++) {
        children[i].pmParent = null;
        children[i].pmLocal = null;
    }
};

const LOCAL_PARTS = ['x', 'y', 'direction', 'size'];

/**
 * @param {RenderedTarget} target a sprite
 * @param {string} part x, y, direction or size
 * @returns {number} its local value (its own value without a parent)
 */
const getLocal = (target, part) => {
    if (target.pmLocal !== null) return target.pmLocal[part];
    return target[part];
};

/**
 * Sets a local value and places the sprite (and its children) by it; without a parent it is the sprite's own value.
 * @param {RenderedTarget} target a sprite
 * @param {string} part x, y, direction or size
 * @param {number} value the value
 */
const setLocal = (target, part, value) => {
    if (!Number.isFinite(value) || target.isStage) return;
    if (target.pmParent === null) {
        if (part === 'x') target.setXY(value, target.y);
        else if (part === 'y') target.setXY(target.x, value);
        else if (part === 'direction') target.setDirection(value);
        else if (part === 'size') target.setSize(value);
        return;
    }
    if (part === 'direction') value = MathUtil.wrapClamp(value, -179, 180);
    else if (part === 'size') value = Math.max(0, value);
    target.pmLocal[part] = value;
    place(target, frameOf(target.pmParent));
};

module.exports = {LOCAL_PARTS, changed, attach, detach, canAttach, join, cloned, disposed, getLocal, setLocal};
