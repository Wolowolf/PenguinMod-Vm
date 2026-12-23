// Desktop fork (section 499): custom blocks that run "without screen refresh" with the warp timer on and can pause
// are written twice: a plain function (quick to call), and a generator that goes on after a pause at any place where
// one can happen (JSGenerator.writeResumable). This file finds the custom blocks that can be written so, and prepares
// their blocks: every call of such a custom block becomes a statement of its own, with everything that was worked out
// before it in the same block kept in a variable of the function (a "slot"), and every place a pause can happen at
// gets a number.

const {LOOP_KINDS, isPlainObject} = require('./loop-pauses');

// The blocks a call may be an input of, with their inputs in the order they are worked out, and what each is worked out
// to: n number, s text, b true / false, r as it is. "items" is the list's array, which these blocks look up first.
const INPUTS = {
    'op.add': 'left:n right:n',
    'op.subtract': 'left:n right:n',
    'op.multiply': 'left:n right:n',
    'op.divide': 'left:n right:n',
    'op.mod': 'left:n right:n',
    'op.power': 'left:n right:n',
    'op.join': 'left:s right:s',
    'op.contains': 'string:s contains:s',
    'op.letterOf': 'string:s letter:n',
    'op.length': 'string:s',
    'op.equals': 'left:r right:r',
    'op.greater': 'left:r right:r',
    'op.less': 'left:r right:r',
    'op.not': 'operand:b',
    'op.random': 'low:r high:r',
    'list.get': 'items index:r',
    'list.contains': 'item:r',
    'list.indexOf': 'item:r',
    'var.set': 'value:r',
    'list.add': 'items item:r',
    'list.delete': 'index:r',
    'list.insert': 'index:r item:r',
    'list.replace': 'index:r item:r',
    'procedures.return': 'return:r'
};
for (const kind of ['abs', 'acos', 'asin', 'atan', 'ceiling', 'cos', 'e^', 'floor', 'ln', 'log', 'log2', 'round',
    'sign', 'sin', 'sqrt', 'tan', '10^']) INPUTS[`op.${kind}`] = 'value:n';

const NOT_POSSIBLE = {toString: () => 'a call where it cannot be taken out'};

class Preparation {
    /**
     * @param {function(object): boolean} canPause Whether a custom block call can pause.
     * @param {function(object): boolean} isEmpty Whether the called custom block has no blocks.
     */
    constructor (canPause, isEmpty) {
        this.canPause = canPause;
        this.isEmpty = isEmpty;
        this.withCalls = new Map();
        /**
         * For every block a pause can happen in or at: "first" and "last" of the numbers in it, "point" its own
         * number (a call: where it goes on with the call's answer; a loop: after a pause at the end of a round),
         * "headLast" the last number in a loop's condition or count, "trueLast" the last in the first branch of an
         * "if", "nest" for a loop without such calls (JSGenerator.descendPausingLoop).
         * @type {Map<object, object>}
         */
        this.places = new Map();
        this.points = 0;
        // slots are used again when a statement is over; a loop's counter keeps its slot until the loop ends
        this.nextSlot = 0;
        this.slots = 0;
    }

    slot () {
        const slot = this.nextSlot++;
        this.slots = Math.max(this.slots, this.nextSlot);
        return slot;
    }

    /**
     * @param {*} value Anything found inside a node.
     * @returns {boolean} true if a call that can pause is in it.
     */
    hasCall (value) {
        if (value === null || typeof value !== 'object') return false;
        if (Array.isArray(value)) return value.some(item => this.hasCall(item));
        if (!isPlainObject(value)) return false;
        let result = this.withCalls.get(value);
        if (typeof result === 'undefined') {
            // (the call of a custom block without blocks is not written, nor are its inputs)
            result = value.kind === 'procedures.call' && this.isEmpty(value) ? false :
                (value.kind === 'procedures.call' && this.canPause(value)) ||
                Object.values(value).some(item => this.hasCall(item));
            this.withCalls.set(value, result);
        }
        return result;
    }

    /**
     * @param {object[]} statements Where the statement goes.
     * @param {object} value The input to work out.
     * @param {string} as What it is worked out to (see INPUTS).
     * @returns {object} The input that reads it.
     */
    keep (statements, value, as) {
        const slot = this.slot();
        statements.push({kind: 'slot.set', slot, value, as});
        return {kind: 'slot.get', slot};
    }

    /**
     * Take the calls out of an input.
     * @param {object} node The input.
     * @param {object[]} statements Where the statements go that must run before.
     * @returns {object} The input without them.
     */
    takeCalls (node, statements) {
        if (!this.hasCall(node)) return node;
        if (node.kind === 'procedures.call') {
            const args = this.takeCallsOf(node.arguments, node.arguments.map(() => 'r'), statements);
            const call = Object.assign({}, node, {arguments: args});
            if (!this.canPause(node)) return call;
            const slot = this.slot();
            this.call(call, slot, statements);
            return {kind: 'slot.get', slot};
        }
        if (node.kind === 'op.and' || node.kind === 'op.or') {
            const left = this.keep(statements, this.takeCalls(node.left, statements), 'b');
            if (this.hasCall(node.right)) {
                const statement = {kind: 'slot.if', slot: left.slot, not: node.kind === 'op.or', do: []};
                const first = this.points + 1;
                const value = this.takeCalls(node.right, statement.do);
                statement.do.push({kind: 'slot.set', slot: left.slot, value, as: 'b'});
                this.places.set(statement, {first, last: this.points});
                statements.push(statement);
                return left;
            }
            return Object.assign({}, node, {left});
        }
        return this.takeCallsOfBlock(node, statements);
    }

    /**
     * @param {object} node A block of INPUTS.
     * @param {object[]} statements See takeCalls.
     * @returns {object} The block without the calls in its inputs.
     */
    takeCallsOfBlock (node, statements) {
        if (!Object.prototype.hasOwnProperty.call(INPUTS, node.kind)) throw NOT_POSSIBLE;
        const result = Object.assign({}, node);
        const inputs = INPUTS[node.kind].split(' ').map(input => input.split(':'));
        if (inputs[0][0] === 'items') {
            inputs.shift();
            result.items = this.keep(statements, node.list, 'items');
        } else if (node.kind === 'list.insert' && node.index.kind === 'constant') {
            // (at 1 it looks up the array first)
            result.items = this.keep(statements, node.list, 'items');
        }
        const values = this.takeCallsOf(inputs.map(([name]) => node[name]), inputs.map(input => input[1]), statements);
        inputs.forEach(([name], i) => {
            result[name] = values[i];
        });
        // (a call anywhere else in the block)
        if (this.hasCall(result)) throw NOT_POSSIBLE;
        return result;
    }

    /**
     * @param {object[]} inputs Inputs in the order they are worked out.
     * @param {string[]} as What each is worked out to.
     * @param {object[]} statements See takeCalls.
     * @returns {object[]} The inputs without calls; those before a call are worked out before it.
     */
    takeCallsOf (inputs, as, statements) {
        return inputs.map((input, i) => {
            const value = this.takeCalls(input, statements);
            const fixed = value.kind === 'constant' || value.kind === 'op.true' || value.kind === 'op.false' ||
                (value.kind === 'slot.get' && as[i] === 'r');
            const callLater = inputs.slice(i + 1).some(later => this.hasCall(later));
            return fixed || !callLater ? value : this.keep(statements, value, as[i]);
        });
    }

    call (node, slot, statements) {
        const statement = {kind: 'slot.call', slot, call: node};
        const point = ++this.points;
        this.places.set(statement, {first: point, last: point, point});
        statements.push(statement);
    }

    /**
     * @param {object[]} nodes Blocks one after another.
     * @returns {object[]} The same without calls in inputs.
     */
    stack (nodes) {
        const result = [];
        const slot = this.nextSlot;
        for (const node of nodes) {
            this.statement(node, result);
            this.nextSlot = slot;
        }
        return result;
    }

    statement (node, statements) {
        const first = this.points + 1;
        if (LOOP_KINDS.has(node.kind)) {
            if (this.hasCall(node)) this.loop(node, statements);
            else {
                const point = ++this.points;
                this.places.set(node, {first, last: point, point, nest: true});
                statements.push(node);
            }
        } else if (node.kind === 'control.if') {
            const condition = this.takeCalls(node.condition, statements);
            const before = this.points;
            const place = {first: before + 1, last: 0, trueLast: 0};
            const result = Object.assign({}, node, {condition, whenTrue: this.stack(node.whenTrue)});
            place.trueLast = this.points;
            result.whenFalse = this.stack(node.whenFalse);
            place.last = this.points;
            if (place.last > before) this.places.set(result, place);
            statements.push(result);
        } else if (!this.hasCall(node)) {
            statements.push(node);
        } else if (node.kind === 'procedures.call') {
            const args = this.takeCallsOf(node.arguments, node.arguments.map(() => 'r'), statements);
            const call = Object.assign({}, node, {arguments: args});
            if (this.canPause(node)) this.call(call, null, statements);
            else statements.push(call);
        } else {
            statements.push(this.takeCallsOfBlock(node, statements));
        }
    }

    // A loop with a call in it that can pause.
    loop (node, statements) {
        const result = Object.assign({}, node, {before: [], slot: null});
        if (node.kind === 'control.repeat') {
            result.times = this.takeCalls(node.times, statements);
            // (the inputs of "times" are over when the counter is set)
        }
        const place = {first: this.points + 1, last: 0, point: ++this.points, headLast: 0};
        if (node.kind !== 'control.while') result.slot = this.slot();
        if (node.kind === 'control.while') result.condition = this.takeCalls(node.condition, result.before);
        else if (node.kind === 'control.for') result.count = this.takeCalls(node.count, result.before);
        place.headLast = this.points;
        result.do = this.stack(node.do);
        place.last = this.points;
        this.places.set(result, place);
        statements.push(result);
    }
}

/**
 * The custom blocks of a script that can be written as a plain function and a generator that goes on after a pause.
 * @param {object} procedures Variant -> IntermediateScript: all custom blocks the script can call.
 * @param {function(object): boolean} fits Whether a custom block has only blocks for which it is possible.
 * @returns {Map<string, {stack: object[], places: Map<object, object>, slots: number}>} By variant, the prepared
 * blocks.
 */
const findQuickCalls = (procedures, fits) => {
    const result = new Map();
    const isEmpty = node => procedures[node.variant].stack === null;
    const canPause = node => !isEmpty(node) && procedures[node.variant].yields;
    for (const variant of Object.keys(procedures)) {
        const script = procedures[variant];
        if (!script.stack || !script.yields || !script.isWarp || !script.warpTimer || !fits(script)) continue;
        const preparation = new Preparation(canPause, isEmpty);
        try {
            const stack = preparation.stack(script.stack);
            result.set(variant, {stack, places: preparation.places, slots: preparation.slots});
        } catch (error) {
            if (error !== NOT_POSSIBLE) throw error;
        }
    }
    // not when it calls one that is not among them
    const callsOnlyThese = value => {
        if (value === null || typeof value !== 'object') return true;
        if (Array.isArray(value)) return value.every(callsOnlyThese);
        if (!isPlainObject(value)) return true;
        if (value.kind === 'procedures.call' && canPause(value) && !result.has(value.variant)) return false;
        return Object.values(value).every(callsOnlyThese);
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const variant of result.keys()) {
            if (callsOnlyThese(procedures[variant].stack)) continue;
            result.delete(variant);
            changed = true;
        }
    }
    return result;
};

module.exports = {findQuickCalls};
