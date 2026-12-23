// Desktop fork (section 496): when a loop in "run without screen refresh" code pauses because it runs too long (the
// warp timer). Reading the clock costs about as much as twenty quick blocks, so it is read after a fixed amount of
// work, counted in "blocks": each quick block of a round counts 1, a round with a block that can take long counts as
// much as a hundredth of the limit. So at most 100 such rounds, or about a millisecond of quick ones, run between two
// reads. A loop of quick blocks starts with less, and goes back to that when they take longer than they should (very
// long texts).

// The loops that jsgen.js can write with their pauses outside of their rounds (JSGenerator.descendPausingLoop).
const LOOP_KINDS = new Set(['control.repeat', 'control.while', 'control.for']);

// How much work runs between two reads of the clock.
const STUCK_LIMIT = 100000;
// The same where it is not known yet that the work takes no longer than usual (JSGenerator.writePausingLoop).
const FIRST_LIMIT = 1000;
// Reads of the clock per STUCK_LIMIT rounds that can take long.
const SLOW_ROUNDS = 100;

// Blocks that are quick unless a text is very long (jsexecute.js: countText, isLongText), and what they count when it
// is not 1 (inserting and deleting move the items after the position, joining makes a text of a number).
const QUICK_KINDS = new Set(['control.if', 'control.stopScript', 'var.set', 'var.get', 'constant', 'args.boolean',
    'args.stringNumber', 'noop', 'timer.get', 'list.get', 'list.length', 'list.replace', 'list.add', 'list.deleteAll',
    'list.insert', 'list.delete', 'op.and', 'op.or', 'op.not', 'op.true', 'op.false', 'op.join', 'op.letterOf',
    'op.length', 'op.abs', 'op.acos', 'op.add', 'op.asin', 'op.atan', 'op.ceiling', 'op.cos', 'op.divide', 'op.power',
    'op.e^', 'op.floor', 'op.ln', 'op.log', 'op.log2', 'op.mod', 'op.multiply', 'op.random', 'op.round', 'op.sign',
    'op.sin', 'op.sqrt', 'op.subtract', 'op.tan', 'op.10^', 'op.equals', 'op.greater', 'op.less']);
const COSTS = {'list.insert': 500, 'list.delete': 500, 'op.join': 10, 'op.letterOf': 5, 'op.length': 5};

const isPlainObject = value => {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

/**
 * What a round of a loop counts, without the loops in it that count their own rounds.
 * @param {*} value Anything found inside a node.
 * @param {object} nest See numberPauses.
 * @returns {number} The cost; Infinity when a block can take long.
 */
const costOf = (value, nest) => {
    if (value === null || typeof value !== 'object') return 0;
    if (Array.isArray(value)) return value.reduce((sum, item) => sum + costOf(item, nest), 0);
    if (!isPlainObject(value)) return 0;
    const kind = value.kind;
    let cost = 0;
    if (typeof kind === 'string') {
        if (LOOP_KINDS.has(kind)) {
            // eslint-disable-next-line no-use-before-define
            const short = shortLoopCost(value, nest);
            if (short !== null) return short;
        } else if (!QUICK_KINDS.has(kind) || (kind === 'var.get' && value.variable.isList)) return Infinity;
        cost = COSTS[kind] || 1;
    }
    for (const key of Object.keys(value)) {
        if (key !== 'do' || !LOOP_KINDS.has(kind)) cost += costOf(value[key], nest);
    }
    return cost;
};

/**
 * What a loop counts that is sure to end soon ("repeat" with a fixed, small number of quick rounds): it needs no pause
 * of its own when it is in a loop that has one.
 * @param {object} node The loop.
 * @param {object} nest See numberPauses.
 * @returns {?number} The cost of all its rounds; null when it is not such a loop.
 */
const shortLoopCost = (node, nest) => {
    if (node.kind !== 'control.repeat' || node.times.kind !== 'constant') return null;
    const rounds = Math.max(0, Math.round(Number(node.times.value)) || 0);
    if (rounds > nest.limit / SLOW_ROUNDS) return null;
    // a longer loop in it counts for itself, so this one has to be able to pause too
    if (node.do.some(function hasLongLoop (value) {
        if (value === null || typeof value !== 'object') return false;
        if (Array.isArray(value)) return value.some(hasLongLoop);
        if (LOOP_KINDS.has(value.kind) && shortLoopCost(value, nest) === null) return true;
        return isPlainObject(value) && Object.values(value).some(hasLongLoop);
    })) return null;
    const cost = 1 + (rounds * (1 + costOf(node.do, nest)));
    return cost <= nest.limit / SLOW_ROUNDS ? cost : null;
};

/**
 * Number the loops of a loop nest that can pause, outer before inner, so that the loops in any part of the nest have
 * consecutive numbers.
 * @param {object} node The outermost loop, or a block in it.
 * @param {object} nest See JSGenerator.descendPausingLoop: limit is read, "last" is the last number
 * given (0 before the first), "places" gets an entry for each loop and "if" that a pause can happen in, "quick" becomes
 * false when a round can take long.
 * @param {boolean} outermost Whether node is the outermost loop.
 * @returns {boolean} Whether a pause can happen in it.
 */
const numberPauses = (node, nest, outermost) => {
    const place = {
        // the numbers of the loops in this block, and for "if" the last one in its first branch
        first: nest.last + 1,
        last: 0,
        trueLast: 0,
        // for a loop: its own number, whether another loop in it can pause, what a round counts, the name of the
        // variable that counts its rounds, and what it must be for another one
        point: 0,
        inner: false,
        cost: 0,
        counter: null,
        least: ''
    };
    let canPause = false;
    const number = nodes => {
        let any = false;
        for (const child of nodes) any = numberPauses(child, nest, false) || any;
        return any;
    };
    if (LOOP_KINDS.has(node.kind)) {
        if (!outermost && shortLoopCost(node, nest) !== null) return false;
        place.point = ++nest.last;
        place.inner = number(node.do);
        canPause = true;
        // (the number of rounds of "repeat" is worked out once, "while" and "for each" look at theirs every round)
        const cost = 1 + costOf([node.do, node.condition, node.count], nest);
        if (cost === Infinity) nest.quick = false;
        place.cost = Math.max(1, Math.min(cost, Math.floor(nest.limit / SLOW_ROUNDS)));
    } else if (node.kind === 'control.if') {
        canPause = number(node.whenTrue);
        place.trueLast = nest.last;
        canPause = number(node.whenFalse) || canPause;
    }
    place.last = nest.last;
    if (canPause) nest.places.set(node, place);
    return canPause;
};

module.exports = {
    LOOP_KINDS,
    STUCK_LIMIT,
    FIRST_LIMIT,
    SLOW_ROUNDS,
    isPlainObject,
    shortLoopCost,
    numberPauses
};
