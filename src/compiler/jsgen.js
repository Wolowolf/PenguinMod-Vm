const log = require('../util/log');
const setupStateBlocks = new Set(require('../extension-support/setup-state-blocks.json'));
const Cast = require('../util/cast');
const BlockType = require('../extension-support/block-type');
const VariablePool = require('./variable-pool');
const jsexecute = require('./jsexecute');
const environment = require('./environment');
const numberFacts = require('./number-facts');
const {LOOP_KINDS, STUCK_LIMIT, FIRST_LIMIT, isPlainObject, numberPauses, shortLoopCost} = require('./loop-pauses');
const {findQuickCalls} = require('./quick-calls');
// Desktop fork (section 291): what the Operators, Variables and Lists blocks do (src/blocks/shared)
const SharedBlocks = require('../blocks/shared');
const shared = SharedBlocks.inline;

// Imported for JSDoc types, not to actually use
// eslint-disable-next-line no-unused-vars
const {IntermediateScript, IntermediateRepresentation} = require('./intermediate');

/**
 * @fileoverview Convert intermediate representations to JavaScript functions.
 */

/* eslint-disable max-len */
/* eslint-disable prefer-template */

const sanitize = string => {
    if (typeof string !== 'string') {
        log.warn(`sanitize got unexpected type: ${typeof string}`);
        string = '' + string;
    }
    return JSON.stringify(string).slice(1, -1);
};

const TYPE_NUMBER = 1;
const TYPE_STRING = 2;
const TYPE_BOOLEAN = 3;
const TYPE_UNKNOWN = 4;
const TYPE_NUMBER_NAN = 5;


// Pen-related constants
const PEN_EXT = 'runtime.ext_pen';
const PEN_STATE = `${PEN_EXT}._getPenState(target)`;

// Math-related constants
// Desktop fork (section 243): no ready-made PI / 180 and 180 / PI. sin, cos, asin, acos and atan are written as the
// interpreter computes them, (Math.PI * x) / 180 and (y * 180) / Math.PI: multiplying by the ready-made quotient
// rounds differently in the last digit (asin, acos, atan showed it; sin and cos of huge numbers gave another answer).

/**
 * Variable pool used for factory function names.
 */
const factoryNameVariablePool = new VariablePool('factory');

/**
 * Variable pool used for generated functions (non-generator)
 */
const functionNameVariablePool = new VariablePool('fun');

/**
 * Variable pool used for generated generator functions.
 */
const generatorNameVariablePool = new VariablePool('gen');

/**
 * @typedef Input
 * @property {Function} asNumber Returns string
 * @property {Function} asNumberOrNaN Returns string
 * @property {Function} asString Returns string
 * @property {Function} asBoolean Returns string
 * @property {Function} asColor Returns string
 * @property {Function} asUnknown Returns string
 * @property {Function} asSafe Returns string
 * @property {Function} isAlwaysNumber Returns boolean
 * @property {Function} isAlwaysNumberOrNaN Returns boolean
 * @property {Function} isNeverNumber Returns boolean
 */

/**
 * @implements {Input}
 */
// Desktop fork (section 496): while a loop is written whose pauses are outside of its rounds
// (JSGenerator.descendPausingLoop), whether a comparison of texts was written, which counts as work by their length.
// Null otherwise.
let countedTexts = null;
const countedText = source => {
    if (countedTexts === null) return source;
    countedTexts = true;
    return `countText(${source})`;
};

// Desktop fork (section 499): in the quick form of such a loop, the JS that ends the work until the next look at the
// clock early. A value that turns out to be a very long text when it is made a number runs it: that takes long, and
// the work was measured by quick blocks. (An argument stays as
// it is: it was looked at before the loop. The check is written out and only touches variables of the function: as a call
// it would make every loop that reads lists slower.) Null otherwise.
let longTextFound = null;
const checkedText = source => {
    if (longTextFound === null || /^p\d+$/.test(source)) return source;
    return `(pmText = ${source}, typeof pmText === "string" && pmText.length > 1000 && (${longTextFound}), pmText)`;
};

// Desktop fork (section 238): a value as a number, NaN as 0. Upstream wrote `(+x || 0)`, which also turns -0 into 0
// (the interpreter's Cast.toNumber keeps -0, and 1 / -0 is -Infinity). pmNum is a local of the generated function
// (createScriptFactory); it is read at once after being set, so nested conversions can share it.
const pmNumberOf = source => `((pmNum = +${checkedText(source)}) === pmNum ? pmNum : 0)`;
const pmNumberOfNaN = source => `((pmNum = ${source}) === pmNum ? pmNum : 0)`;

// Desktop fork (section 246): what a number-typed input can be (number-facts.js), from its type when nothing finer
// was given. Null for the other types.
const defaultKinds = type => (type === TYPE_NUMBER ? numberFacts.NOT_NAN : type === TYPE_NUMBER_NAN ? numberFacts.ANY : null);

class TypedInput {
    /**
     * @param {string} source The JavaScript.
     * @param {number} type One of the TYPE_ constants.
     * @param {number} [kinds] Desktop fork (section 246): for the two number types, what the number can be
     * (number-facts.js). Only JSGenerator.numberInput passes it; TYPE_NUMBER must not include NaN.
     */
    constructor (source, type, kinds) {
        this.source = source;
        this.type = type;
        this.kinds = typeof kinds === 'number' ? kinds : defaultKinds(type);
    }

    asNumber () {
        if (this.type === TYPE_NUMBER) return this.source;
        if (this.type === TYPE_NUMBER_NAN) return pmNumberOfNaN(this.source);
        return pmNumberOf(this.source);
    }

    asNumberOrNaN () {
        if (this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN) return this.source;
        return `(+${checkedText(this.source)})`;
    }

    asString () {
        if (this.type === TYPE_STRING) return this.source;
        return `("" + ${this.source})`;
    }

    asBoolean () {
        if (this.type === TYPE_UNKNOWN) return `toBoolean(${this.source})`;
        if (this.type === TYPE_STRING) return `${this.source} === 'false' || ${this.source} === '0' ? false : true`;
        if (this.type === TYPE_NUMBER) return `${this.source} !== 0`;
        if (this.type === TYPE_NUMBER_NAN) return `(${this.source} || 0) !== 0`;

        return this.source;
    }

    asColor () {
        return this.asUnknown();
    }

    asUnknown () {
        return this.source;
    }

    asSafe () {
        return this.asUnknown();
    }

    isAlwaysNumber () {
        return this.type === TYPE_NUMBER;
    }

    isAlwaysNumberOrNaN () {
        return this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN;
    }

    isNeverNumber () {
        return false;
    }
}

/**
 * Desktop fork: the answer of a plain extension call (section 132), of unknown type. Most blocks used as a condition
 * answer exactly true or false, so its true/false test is written out for those two and calls toBoolean only for
 * anything else: in a long script the JS engine may stop inlining toBoolean. The same result for every value.
 * @implements {Input}
 */
class PlainAnswerInput extends TypedInput {
    constructor (source) {
        super(source, TYPE_UNKNOWN);
    }

    asBoolean () {
        return `((plainAnswer = ${this.source}) === true || (plainAnswer !== false && toBoolean(plainAnswer)))`;
    }
}

/**
 * @implements {Input}
 */
class ConstantInput {
    constructor (constantValue, safe) {
        this.constantValue = constantValue;
        this.safe = safe;
    }

    asNumber () {
        // Compute at compilation time
        const numberValue = +this.constantValue;
        if (numberValue) {
            // It's important that we use the number's stringified value and not the constant value
            // Using the constant value allows numbers such as "010" to be interpreted as 8 (or SyntaxError in strict mode) instead of 10.
            return numberValue.toString();
        }
        // numberValue is one of 0, -0, or NaN
        if (Object.is(numberValue, -0)) {
            return '-0';
        }
        return '0';
    }

    asNumberOrNaN () {
        return this.asNumber();
    }

    asString () {
        return `"${sanitize('' + this.constantValue)}"`;
    }

    asBoolean () {
        // Compute at compilation time
        return Cast.toBoolean(this.constantValue).toString();
    }

    asColor () {
        // Attempt to parse hex code at compilation time
        if (/^#[0-9a-f]{6,8}$/i.test(this.constantValue)) {
            const hex = this.constantValue.slice(1);
            return Number.parseInt(hex, 16).toString();
        }
        return this.asUnknown();
    }

    asUnknown () {
        // Attempt to convert strings to numbers if it is unlikely to break things
        if (typeof this.constantValue === 'number' || typeof this.constantValue === 'boolean') {
            // todo: handle NaN?
            return this.constantValue;
        }
        // handle bad nulls
        if (this.constantValue == null) {
            return 'null';
        }
        const numberValue = +this.constantValue;
        // Desktop fork (section 230): the text "NaN" stays text, as the interpreter keeps it (as the number NaN a
        // variable set to it held a number, which an extension's number input passed on as NaN instead of 0)
        if (numberValue.toString() === this.constantValue && !Number.isNaN(numberValue)) {
            return this.constantValue;
        }
        return this.asString();
    }

    asSafe () {
        if (this.safe) {
            return this.asUnknown();
        }
        return this.asString();
    }

    isAlwaysNumber () {
        const value = +this.constantValue;
        if (Number.isNaN(value)) {
            return false;
        }
        // Empty strings evaluate to 0 but should not be considered a number.
        if (value === 0) {
            return this.constantValue.toString().trim() !== '';
        }
        return true;
    }

    isAlwaysNumberOrNaN () {
        return this.isAlwaysNumber();
    }

    isNeverNumber () {
        return Number.isNaN(+this.constantValue);
    }
}

/**
 * @implements {Input}
 */
class VariableInput {
    constructor (source) {
        this.source = source;
        this.type = TYPE_UNKNOWN;
        /**
         * The value this variable was most recently set to, if any.
         * @type {Input}
         * @private
         */
        this._value = null;
        // Desktop fork (section 246): what the number can be while the type is one of the two number types
        this.kinds = null;
    }

    /**
     * @param {Input} input The input this variable was most recently set to.
     */
    setInput (input) {
        if (input instanceof VariableInput) {
            // When being set to another variable, extract the value it was set to.
            // Otherwise, you may end up with infinite recursion in analysis methods when a variable is set to itself.
            if (input._value) {
                input = input._value;
            } else {
                this.type = TYPE_UNKNOWN;
                this._value = null;
                this.kinds = null;
                return;
            }
        }
        this._value = input;
        if (input instanceof TypedInput) {
            this.type = input.type;
            this.kinds = input.kinds;
        } else {
            this.type = TYPE_UNKNOWN;
            this.kinds = null;
        }
    }

    asNumber () {
        if (this.type === TYPE_NUMBER) return this.source;
        if (this.type === TYPE_NUMBER_NAN) return pmNumberOfNaN(this.source);
        return pmNumberOf(this.source);
    }

    asNumberOrNaN () {
        if (this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN) return this.source;
        return `(+${checkedText(this.source)})`;
    }

    asString () {
        if (this.type === TYPE_STRING) return this.source;
        return `("" + ${this.source})`;
    }

    asBoolean () {
        if (this.type === TYPE_BOOLEAN) return this.source;
        return `toBoolean(${this.source})`;
    }

    asColor () {
        return this.asUnknown();
    }

    asUnknown () {
        return this.source;
    }

    asSafe () {
        return this.asUnknown();
    }

    isAlwaysNumber () {
        if (this._value) {
            return this._value.isAlwaysNumber();
        }
        return false;
    }

    isAlwaysNumberOrNaN () {
        if (this._value) {
            return this._value.isAlwaysNumberOrNaN();
        }
        return false;
    }

    isNeverNumber () {
        if (this._value) {
            return this._value.isNeverNumber();
        }
        return false;
    }
}

/**
 * Desktop fork (section 241): what is known about a variable's value at one point of a script, as a value a
 * VariableInput can be "set to": only the type and the three answers, no source.
 * @implements {Input}
 */
class KnownTypeInput extends TypedInput {
    constructor (known) {
        super('', known.type, known.kinds);
        this.known = known;
    }

    isAlwaysNumber () {
        return this.known.alwaysNumber;
    }

    isAlwaysNumberOrNaN () {
        return this.known.alwaysNumberOrNaN;
    }

    isNeverNumber () {
        return this.known.neverNumber;
    }
}

/**
 * Desktop fork (section 241): what holds for a variable whichever of two paths ran. Missing on one path = nothing
 * known there.
 * @param {object} a What is known on one path (JSGenerator.knownVariables).
 * @param {object} b What is known on the other.
 * @returns {object} What both agree on.
 */
const joinKnownVariables = (a, b) => {
    const isNumeric = type => type === TYPE_NUMBER || type === TYPE_NUMBER_NAN;
    const result = {};
    for (const id of Object.keys(a)) {
        if (!Object.prototype.hasOwnProperty.call(b, id)) continue;
        const x = a[id];
        const y = b[id];
        let type = TYPE_UNKNOWN;
        if (x.type === y.type) type = x.type;
        else if (isNumeric(x.type) && isNumeric(y.type)) type = TYPE_NUMBER_NAN;
        const known = {
            variable: x.variable,
            type,
            // (section 246) a number on both paths: it can be what it can be on either
            kinds: isNumeric(type) ? x.kinds | y.kinds : null,
            alwaysNumber: x.alwaysNumber && y.alwaysNumber,
            alwaysNumberOrNaN: x.alwaysNumberOrNaN && y.alwaysNumberOrNaN,
            neverNumber: x.neverNumber && y.neverNumber
        };
        if (type === TYPE_UNKNOWN && !known.alwaysNumber && !known.alwaysNumberOrNaN && !known.neverNumber) continue;
        result[id] = known;
    }
    return result;
};

/**
 * Desktop fork (section 246): what the value of a number-typed input can be (number-facts.js); null when the input
 * is not of a number type. The type wins where the two disagree (an extension may have changed `type` by hand).
 * @param {Input} input The input.
 * @returns {?number} Kinds.
 */
const kindsOf = input => {
    const type = input.type;
    if (type !== TYPE_NUMBER && type !== TYPE_NUMBER_NAN) return null;
    const kinds = typeof input.kinds === 'number' ? input.kinds : defaultKinds(type);
    if (type === TYPE_NUMBER) return kinds & numberFacts.NOT_NAN;
    return kinds & numberFacts.NAN ? kinds : numberFacts.ANY;
};

/**
 * Desktop fork (section 246): what asNumber() of an input can be. Never NaN (asNumber turns it into 0).
 * @param {Input} input The input.
 * @returns {number} Kinds.
 */
const numberKinds = input => {
    if (input instanceof ConstantInput) return numberFacts.kindOf(Number(input.asNumber()));
    if (input instanceof TypedInput || input instanceof VariableInput) {
        const kinds = kindsOf(input);
        if (kinds !== null) return numberFacts.withoutNaN(kinds);
    }
    return numberFacts.NOT_NAN;
};

/**
 * Desktop fork (section 242): one line of text per state of knownVariables(), the same for equal states.
 * @param {object} known What is known (JSGenerator.knownVariables).
 * @returns {string} The text.
 */
const knownVariablesKey = known => {
    let key = '';
    for (const id of Object.keys(known).sort()) {
        const k = known[id];
        key += `${JSON.stringify(id)}${k.type}${k.alwaysNumber ? 1 : 0}${k.alwaysNumberOrNaN ? 1 : 0}${k.neverNumber ? 1 : 0}k${k.kinds || 0}`;
    }
    return key;
};

// Desktop fork (section 242): the only block kinds a loop may contain (itself, its inputs, and everything inside it,
// at any depth) for variable types to flow through it (JSGenerator.descendLoopWithTypes). Every one of them is written
// by this file, in a way that either leaves the remembered variable types right or empties them. Never on the list:
// extension blocks of any kind ('compat', 'coreCall', 'addons.call', the extensions' own inline kinds), "exit loop",
// "continue loop" and "exit case" (they leave a round in the middle), and everything that waits.
const LOOP_TYPES_KINDS = new Set([
    // commands
    'control.if', 'control.repeat', 'control.while', 'control.for', 'control.stopScript',
    'procedures.call', 'procedures.return',
    'var.set', 'var.show', 'var.hide',
    'list.add', 'list.delete', 'list.deleteAll', 'list.insert', 'list.replace', 'list.show', 'list.hide',
    
    'motion.changeX', 'motion.changeY', 'motion.setX', 'motion.setY', 'motion.setXY', 'motion.step',
    'motion.setDirection', 'motion.setRotationStyle', 'motion.ifOnEdgeBounce',
    'looks.show', 'looks.hide', 'looks.setSize', 'looks.changeSize', 'looks.setEffect', 'looks.changeEffect',
    'looks.clearEffects', 'looks.switchCostume', 'looks.nextCostume', 'looks.goToFront', 'looks.goToBack',
    'looks.forwardLayers', 'looks.backwardLayers',
    'pen.clear', 'pen.down', 'pen.up', 'pen.stamp', 'pen.setColor', 'pen.setParam', 'pen.changeParam',
    'pen.setSize', 'pen.changeSize',
    'timer.reset', 'noop',
    // values
    'constant', 'var.get', 'args.boolean', 'args.stringNumber', 'timer.get',
    'sensing.deltatime', 'sensing.fps', // section 371
    'list.contains', 'list.contents', 'list.get', 'list.indexOf', 'list.length',
    'op.abs', 'op.acos', 'op.add', 'op.and', 'op.asin', 'op.atan', 'op.ceiling', 'op.contains', 'op.cos',
    'op.divide', 'op.power', 'op.equals', 'op.e^', 'op.floor', 'op.greater', 'op.join', 'op.length', 'op.less',
    'op.letterOf', 'op.ln', 'op.log', 'op.log2', 'op.mod', 'op.multiply', 'op.not', 'op.or', 'op.random',
    'op.round', 'op.sign', 'op.sin', 'op.sqrt', 'op.subtract', 'op.tan', 'op.10^', 'op.true', 'op.false',
    'op.strictEquals', // section 274
    'motion.x', 'motion.y', 'motion.direction',
    'looks.size', 'looks.costumeName', 'looks.costumeNumber', 'looks.backdropName', 'looks.backdropNumber',
    'mouse.down', 'mouse.x', 'mouse.y', 'keyboard.pressed',
    'sensing.answer', 'sensing.touching',
    'sensing.distance', 'sensing.of', 'sensing.year',
    'sensing.month', 'sensing.date', 'sensing.dayofweek', 'sensing.hour', 'sensing.minute', 'sensing.second'
]);

/**
 * Desktop fork (section 242): whether every block kind in this part of a script is in LOOP_TYPES_KINDS and written
 * by this file (not by code an extension registered for that kind).
 * @param {*} value A node, a list of nodes, or anything found inside a node.
 * @param {boolean} ownCalls False when an extension may write custom block calls itself (section 121).
 * @returns {boolean} True if so.
 */
const hasOnlyLoopTypesKinds = (value, ownCalls) => {
    if (value === null || typeof value !== 'object') return true;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            if (!hasOnlyLoopTypesKinds(value[i], ownCalls)) return false;
        }
        return true;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return true;
    const kind = value.kind;
    if (typeof kind === 'string') {
        if (!LOOP_TYPES_KINDS.has(kind)) return false;
        if (kind === 'procedures.call' && !ownCalls) return false;
        const dot = kind.indexOf('.');
        const extensionId = dot === -1 ? kind : kind.slice(0, dot);
        // eslint-disable-next-line no-use-before-define
        if (JSGenerator.hasExtensionJs(extensionId) &&
            // eslint-disable-next-line no-use-before-define
            JSGenerator.getExtensionJs(extensionId)[kind.replace(`${extensionId}.`, '')]) return false;
    }
    for (const key of Object.keys(value)) {
        if (!hasOnlyLoopTypesKinds(value[key], ownCalls)) return false;
    }
    return true;
};

// Desktop fork (section 245): the loops whose variables can be kept in JavaScript locals (JSGenerator.findLoopLocals),
// and the block kinds of LOOP_TYPES_KINDS such a loop must not contain: a custom block call runs code that reads the
// variables' objects, and "(variable) of (sprite)" can name one of this sprite's or the stage's variables.
const LOOP_LOCALS_NOT = new Set(['procedures.call', 'sensing.of']);
// A variable the loop sets to the result of one of these stays in its object. Such a value is a whole number. The
// JavaScript engine notes per variable object that it only ever held small whole numbers and then computes with it
// as an integer (list positions, counting); in a local it sees the result of Math.floor, which it treats as a
// fraction number, and converts it on every use. Measured on ScratchBench's app_raycast (the ray's map square,
// floor of the position, then stepped by 1): everything in locals 7% slower than no locals, with this rule 32% faster.
const LOOP_LOCALS_WHOLE = new Set(['op.floor', 'op.ceiling', 'op.round']);

/**
 * Desktop fork (section 496): whether a loop in this part of a script pauses although the warp timer is off ("repeat
 * until" with a condition that reads the timer): other scripts then run in it, which need the variables' objects.
 * @param {*} value A node, a list of nodes, or anything found inside a node.
 * @returns {boolean} True if so.
 */
const hasOwnPause = value => {
    if (value === null || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(hasOwnPause);
    return isPlainObject(value) && (value.warpTimer === true || Object.values(value).some(hasOwnPause));
};

/**
 * Desktop fork (section 245): the variables read or set in this part of a script, and the lists it names.
 * @param {*} value A node, a list of nodes, or anything found inside a node.
 * @param {Map<string, {variable: object, written: boolean, whole: boolean}>} variables Filled by variable ID (no
 * cloud variables, no lists). written: this part can set it; whole: it sets it to the result of LOOP_LOCALS_WHOLE.
 * @param {Set<string>} lists Filled with the IDs of what list blocks name as their list.
 * @returns {boolean} False if a block kind of LOOP_LOCALS_NOT is in it, or a variable without a usable ID.
 */
const collectLoopLocals = (value, variables, lists) => {
    if (value === null || typeof value !== 'object') return true;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            if (!collectLoopLocals(value[i], variables, lists)) return false;
        }
        return true;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return true;
    const kind = value.kind;
    if (typeof kind === 'string') {
        if (LOOP_LOCALS_NOT.has(kind)) return false;
        if (value.list && typeof value.list === 'object') lists.add(value.list.id);
        if (kind === 'var.get' || kind === 'var.set' || kind === 'control.for') {
            const variable = value.variable;
            if (!variable || typeof variable !== 'object' || typeof variable.id !== 'string') return false;
            // (a variable block naming a list keeps reading the list itself)
            if (!variable.isCloud && !variable.isList) {
                const old = variables.get(variable.id);
                const whole = kind === 'var.set' && value.value && typeof value.value === 'object' &&
                    LOOP_LOCALS_WHOLE.has(value.value.kind);
                variables.set(variable.id, {
                    variable,
                    written: (old && old.written) || kind !== 'var.get',
                    whole: (old && old.whole) || whole
                });
            }
        }
    }
    for (const key of Object.keys(value)) {
        if (!collectLoopLocals(value[key], variables, lists)) return false;
    }
    return true;
};

/**
 * Desktop fork (section 492): what the counter of "repeat" must be for another round. A count that cannot have a fraction
 * is above 0 exactly while it is at least 0.5, and the JS engine compares whole numbers faster than fractions. Other
 * counts keep "at least 0.5" (2.5 runs 3 times, 2.4 twice).
 * @param {Input} times The number of rounds.
 * @returns {string} The end of a JS comparison.
 */
const leastRounds = times => {
    const mayHaveFraction = numberKinds(times) & numberFacts.FRACT;
    return mayHaveFraction ? '>= 0.5' : '> 0';
};

/**
 * Desktop fork (section 496): of what is known about variables, that they are numbers and which kinds of numbers.
 * @param {object} known What is known (JSGenerator.knownVariables).
 * @returns {object} The same for the variables that are numbers.
 */
const numericVariables = known => {
    const result = {};
    for (const id of Object.keys(known)) {
        const {variable, type, kinds} = known[id];
        if ((type !== TYPE_NUMBER && type !== TYPE_NUMBER_NAN) || variable.isList) continue;
        const all = typeof kinds === 'number' ? kinds : defaultKinds(type);
        result[id] = {
            variable,
            type,
            kinds: type === TYPE_NUMBER ? all & numberFacts.NOT_NAN : all,
            alwaysNumber: type === TYPE_NUMBER,
            alwaysNumberOrNaN: true,
            neverNumber: false
        };
    }
    return result;
};

// Desktop fork (section 496): JS for an input of a comparison that converts texts to numbers and lower case.
const comparedText = input => {
    const source = input.asUnknown();
    return input instanceof ConstantInput || input.isAlwaysNumberOrNaN() ? source : countedText(source);
};

const getNamesOfCostumesAndSounds = runtime => {
    const result = new Set();
    for (const target of runtime.targets) {
        if (target.isOriginal) {
            const sprite = target.sprite;
            for (const costume of sprite.costumes) {
                result.add(costume.name);
            }
            for (const sound of sprite.sounds) {
                result.add(sound.name);
            }
        }
    }
    return result;
};

const isSafeConstantForEqualsOptimization = input => {
    const numberValue = +input.constantValue;
    // Do not optimize 0
    if (!numberValue) {
        return false;
    }
    // Do not optimize numbers when the original form does not match
    return numberValue.toString() === input.constantValue.toString();
};

/**
 * PMDESKTOP_FOLD (section 44): kinds of input that change nothing and always give the same answer for the same
 * inputs: only arithmetic, comparison, logic and text operations. Anything that reads or changes variables, lists,
 * the timer, random numbers, sprites, the stage or an extension is not in this list.
 */
const FOLDABLE_KINDS = new Set([
    'op.add', 'op.subtract', 'op.multiply', 'op.divide', 'op.mod', 'op.power',
    'op.abs', 'op.floor', 'op.ceiling', 'op.round', 'op.sqrt', 'op.sign',
    'op.sin', 'op.cos', 'op.tan', 'op.asin', 'op.acos', 'op.atan',
    'op.ln', 'op.log', 'op.log2', 'op.e^', 'op.10^',
    'op.equals', 'op.greater', 'op.less', 'op.and', 'op.or', 'op.not',
    'op.join', 'op.length', 'op.letterOf', 'op.contains',
    // the "===" block (sections 274, 275)
    'op.strictEquals',
    // the "Operators Expansion" extension's calculations (if-falsey/truthy, pitch, atan2); they are compiled by the
    // extension itself, only the answer is worked out here
    'pmOperatorsExpansion.orIfFalsey', 'pmOperatorsExpansion.ifIsTruthy', 'pmOperatorsExpansion.speedToPitch',
    'pmOperatorsExpansion.pitchToSpeed', 'pmOperatorsExpansion.atan2',
    // core blocks that used the compatibility layer (section 138); their helpers are in jsexecute.js PURE_HELPER_NAMES
    'op.nand', 'op.nor', 'op.xor', 'op.xnor', 'op.constrain', 'op.lerp', 'op.advMath', 'op.stringify', 'op.boolify',
    'op.toCase', 'op.charToCode', 'op.codeToChar', 'op.indexOfText', 'op.lastIndexOfText', 'op.startsOrEndsWith',
    'op.countIn', 'op.hasLetterFrom', 'op.replaceAll', 'op.replaceFirst', 'op.lettersFromTo', 'op.readLine',
    'sensing.isNumber', 'sensing.hasNumber', 'sensing.isText', 'sensing.isUpperCase', 'sensing.distanceTo',
    // Operators Expansion blocks compiled to inline code (section 140); helpers in PURE_HELPER_NAMES too
    'pmInline.isMultipleOf', 'pmInline.isInteger', 'pmInline.isPrime', 'pmInline.isEven', 'pmInline.between',
    'pmInline.partOfRatio', 'pmInline.simplifyRatio', 'pmInline.number', 'pmInline.truncate',
    'pmInline.textAfter', 'pmInline.textBefore', 'pmInline.exactlyEqual'
]);

/**
 * Desktop fork (roadmap step 4): JavaScript for a value known when the script is compiled (an argument of a pure
 * extension block), or null if it cannot be written as one.
 * @param {*} value The value.
 * @returns {string|null} The source.
 */
const knownValueSource = value => {
    if (typeof value === 'number') {
        if (Object.is(value, -0)) return '(-0)';
        return Number.isNaN(value) ? 'NaN' : `(${value})`;
    }
    if (typeof value === 'boolean') return `${value}`;
    if (typeof value === 'string') return `"${sanitize(value)}"`;
    if (value === undefined) return 'undefined';
    return null;
};

/**
 * Desktop fork (section 202): the arguments of a pure extension block for its inline code (section 294: its shared
 * definition, src/blocks/shared/ext-pure.js), each
 * as the block's function receives it after the extension manager's conversion (descendPureExtensionBlock's
 * `args`: [name, source, value known now]).
 */
class PureInlineArgs {
    constructor (args, inputs, types, typedVariables) {
        this.args = args;
        this.inputs = inputs;
        this.types = types;
        this.typedVariables = typedVariables;
    }
    fixed (name) {
        const arg = this.args.get(name);
        return arg.length > 2 ? {value: arg[2]} : null;
    }
    raw (name) {
        return `(${this.args.get(name)[1]})`;
    }
    // the compiled input, when the call passes it on unconverted because its type is known (as descendPureExtensionBlock)
    typedInput (name) {
        const input = this.inputs[name];
        if (!input || this.fixed(name)) return null;
        if (input instanceof TypedInput || (input instanceof VariableInput && this.typedVariables)) return input;
        return null;
    }
    // a number that is never NaN (`type`, not isAlwaysNumber: a variable set to the text " 7 " is "always a number"
    // for that, but holds text, and the direct call passes it on unconverted)
    knownNumber (name) {
        const fixed = this.fixed(name);
        if (fixed) return typeof fixed.value === 'number' && !Number.isNaN(fixed.value);
        const input = this.typedInput(name);
        return this.types.get(name) === 'number' && !!input && input.type === TYPE_NUMBER;
    }
    num (name) {
        const fixed = this.fixed(name);
        if (fixed) return knownValueSource(Cast.toNumber(fixed.value));
        if (this.knownNumber(name)) return this.raw(name);
        // (Cast.toNumber of the wrapper's number is Cast.toNumber of the input)
        const input = this.inputs[name];
        if (this.types.get(name) === 'number' && (input instanceof TypedInput || input instanceof VariableInput)) {
            return `coreNumber(${input.asSafe()})`;
        }
        return `coreNumber(${this.raw(name)})`;
    }
    str (name) {
        const fixed = this.fixed(name);
        if (fixed) return knownValueSource(String(fixed.value));
        if (this.types.get(name) === 'string') return this.raw(name);
        return `String(${this.raw(name)})`;
    }
    bool (name) {
        const fixed = this.fixed(name);
        if (fixed) return `${Cast.toBoolean(fixed.value)}`;
        if (this.types.get(name) === 'boolean') return this.raw(name);
        return `toBoolean(${this.raw(name)})`;
    }
    // for Cast.compare: a number turned into text by the wrapper compares like the number itself
    cmp (name) {
        const input = this.typedInput(name);
        if (this.types.get(name) === 'string' && input && (input.type === TYPE_NUMBER || input.type === TYPE_NUMBER_NAN)) return `(${input.asSafe()})`;
        return this.raw(name);
    }
}

/**
 * PMDESKTOP_FOLD (section 44): whether generated code is one unbroken term whose meaning cannot change with the
 * code around it: `(...)`, `name(...)`, `"text"`, any of those followed by `.name`, or `!` in front of one.
 * (Some generated code, e.g. "not" of a text, is not: it reads differently depending on what it is put into.
 * That code is never folded, so it stays exactly as it was.)
 * @param {string} source Generated JavaScript for one input.
 * @returns {boolean} true if the source is one unbroken term.
 */
const isUnbrokenTerm = source => {
    const length = source.length;
    let i = 0;
    while (source.charCodeAt(i) === 33) i++; // "!"
    const first = source[i];
    if (first === '"') {
        i = skipStringLiteral(source, i);
        if (i < 0) return false;
    } else {
        // optional name (Math.abs, mod, compareEqual …) then a bracket pair
        while (i < length && /[\w$.]/.test(source[i])) i++;
        if (source[i] !== '(') return false;
        let depth = 0;
        for (; i < length; i++) {
            const c = source[i];
            if (c === '"' || c === "'") {
                i = skipStringLiteral(source, i) - 1;
                if (i < 0) return false;
            } else if (c === '(') {
                depth++;
            } else if (c === ')') {
                depth--;
                if (depth === 0) break;
                if (depth < 0) return false;
            }
        }
        if (depth !== 0) return false;
        i++;
    }
    // only property reads such as .length may follow
    return i === length || /^(\.[A-Za-z_$][\w$]*)+$/.test(source.slice(i));
};

/**
 * @param {string} source JavaScript.
 * @param {number} start Index of the opening quote.
 * @returns {number} Index just after the closing quote, or -1.
 */
const skipStringLiteral = (source, start) => {
    const quote = source[start];
    for (let i = start + 1; i < source.length; i++) {
        const c = source[i];
        if (c === '\\') i++;
        else if (c === quote) return i + 1;
    }
    return -1;
};

// Desktop fork (section 211): loops that pause at the end of each round (yieldLoop), see pmYieldBeforeContinue
const PM_PAUSING_LOOPS = new Set(['control.for', 'control.repeat', 'control.repeatForSeconds', 'control.while',
    'control.fromTo']);

/**
 * A frame contains some information about the current substack being compiled.
 */
class Frame {
    constructor (isLoop, parentKind, overrideLoop = false) {
        /**
         * Whether the current stack runs in a loop (while, for)
         * @type {boolean}
         * @readonly
         */
        this.isLoop = isLoop;

        /**
         * Whether the current block is the last block in the stack.
         * @type {boolean}
         */
        this.isLastBlock = false;

        this.overrideLoop = overrideLoop

        /**
         * General important data that needs to be carried down from other threads.
         * @type {boolean}
         */
        this.importantData = {
            parents: [parentKind]
        };
        if (isLoop)
            this.importantData.containedByLoop = isLoop;

        /**
         * the block who created this frame
         * @type {string}
         * @readonly
         */
        this.parent = parentKind;
    }

    assignData(obj) {
        if (obj instanceof Frame) {
            obj = obj.importantData;
            obj.parents = obj.parents.concat(this.importantData.parents);
        }
        Object.assign(this.importantData, obj);
    }
}

/**
 * Desktop fork (section 183): the node kinds that cannot change what a plain call's setup wrote, cannot yield and
 * always work out all their inputs, in addition to pure and plain extension calls. Everything else ends a run of
 * plain calls. Table of who reads what the setup writes: docs/EXTENSION-INTEGRATION.md "Setup of plain calls".
 */
const KEEPS_PLAIN_SETUP = new Set([
    'constant', 'var.get', 'var.set', 'args.boolean', 'args.stringNumber', 'list.get', 'list.length', 'list.add',
    'control.if', 'motion.x', 'motion.y', 'op.add', 'op.subtract', 'op.multiply', 'op.divide', 'op.mod', 'op.equals',
    'op.less', 'op.greater', 'op.not', 'op.join', 'op.round', 'op.abs', 'op.floor', 'op.ceiling', 'op.sqrt', 'op.sin',
    'op.cos', 'op.tan', 'op.length', 'search.fixedJson'
]);
// Desktop fork (section 192): the same, added after reading their generated code and helpers. Left out on purpose:
// costumes and backdrops (a hook or the block starts hats).
const KEEPS_PLAIN_SETUP_MORE = new Set([
    'motion.setX', 'motion.setY', 'motion.setXY', 'motion.changeX', 'motion.changeY', 'motion.changeXY', 'motion.step',
    'motion.setDirection', 'motion.setRotationStyle', 'motion.ifOnEdgeBounce', 'motion.pointTowardsXY', 'motion.turnAround',
    'motion.goTo', 'motion.pointTowards', 'motion.direction',
    'looks.setSize', 'looks.changeSize', 'looks.setEffect', 'looks.changeEffect', 'looks.clearEffects', 'looks.hide',
    'looks.show', 'looks.showOrHide', 'looks.setStretch', 'looks.changeStretch', 'looks.size', 'looks.costumeNumber',
    'looks.backdropNumber', 'looks.costumeName', 'looks.backdropName',
    'pen.clear', 'pen.down', 'pen.up', 'pen.stamp', 'pen.setColor', 'pen.setParam', 'pen.changeParam', 'pen.setSize',
    'pen.changeSize',
    'list.delete', 'list.deleteAll', 'list.insert', 'list.replace', 'list.shift', 'list.reverse', 'list.contains',
    'list.indexOf', 'list.contents', 'list.amountOf', // (section 500: its input runs once, before it looks at the list)
    'op.true', 'op.false', 'op.and', 'op.or', 'op.nand', 'op.nor', 'op.xor', 'op.xnor', 'op.asin', 'op.acos', 'op.atan',
    'op.ln', 'op.log', 'op.log2', 'op.e^', 'op.10^', 'op.power', 'op.sign', 'op.contains', 'op.letterOf', 'op.random',
    'op.strictEquals', // section 274
    'mouse.x', 'mouse.y', 'mouse.down', 'keyboard.pressed', 'sensing.touching', 'timer.get',
    'sensing.deltatime', 'sensing.fps' // section 371
]);
// Desktop fork (section 500): the kinds of input that run no other script, call no extension and never pause.
const RUNS_NO_SCRIPT = new Set([...FOLDABLE_KINDS, ...LOOP_TYPES_KINDS, ...KEEPS_PLAIN_SETUP, ...KEEPS_PLAIN_SETUP_MORE, 'slot.get']);
RUNS_NO_SCRIPT.delete('procedures.call');
/**
 * Desktop fork (section 500): whether working out an input can run other code: a custom block, an extension block or,
 * during a pause, any other script. That code can give a list another array ("delete all" does), set a variable or move
 * the sprite (section 501), so a block that looks such a thing up itself must do so afterwards.
 * @param {*} value A node, a list of nodes, or anything found inside a node.
 * @returns {boolean} True if so, or if it is not known.
 */
const canRunCode = value => {
    if (value === null || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(canRunCode);
    if (!isPlainObject(value)) return false;
    if (typeof value.kind === 'string') {
        if (JSGenerator.hasExtensionJs(value.kind.split('.')[0])) return true;
        if (!RUNS_NO_SCRIPT.has(value.kind) && !(value.kind === 'compat' && value.pure)) return true;
    }
    return Object.values(value).some(canRunCode);
};
// Whether a plain call is somewhere in a node (a pure call does no setup).
const hasPlainCall = node => {
    if (Array.isArray(node)) return node.some(hasPlainCall);
    if (!node || typeof node !== 'object') return false;
    if (node.kind === 'compat' && !node.pure) return true;
    return Object.keys(node).some(key => key !== 'variable' && key !== 'list' && key !== 'compilerInfo' && hasPlainCall(node[key]));
};
// more: use KEEPS_PLAIN_SETUP_MORE too (off with the switch runtime.pmNoSetupKinds, tests only).
const keepsPlainSetup = (node, more) => {
    if (Array.isArray(node)) return node.every(item => keepsPlainSetup(item, more));
    if (!node || typeof node !== 'object') return true;
    if (typeof node.kind === 'string') {
        if (JSGenerator.hasExtensionJs(node.kind.split('.')[0])) return false;
        if (node.kind === 'compat') {
            if (node.substacks.length || !(node.pure || (node.plain && !setupStateBlocks.has(node.opcode)))) return false;
            return keepsPlainSetup(Object.values(node.inputs), more);
        }
        if (!KEEPS_PLAIN_SETUP.has(node.kind) && !(more && KEEPS_PLAIN_SETUP_MORE.has(node.kind))) return false;
        if (node.kind === 'var.set' && node.variable.isCloud) return false;
        // "and" / "or" may skip their second input: the setup done there may not have happened
        if ((node.kind === 'op.and' || node.kind === 'op.or') && hasPlainCall(node.right)) return false;
    }
    for (const key of Object.keys(node)) {
        if (key !== 'variable' && key !== 'list' && key !== 'compilerInfo' && !keepsPlainSetup(node[key], more)) return false;
    }
    return true;
};

/**
 * Desktop fork (section 493): JS for an input as lower-case text, for comparing; a fixed text is lowered now.
 * @param {Input} input The input.
 * @returns {string} The JS.
 */
const lowerCased = input => (input instanceof ConstantInput ?
    `"${sanitize(('' + input.constantValue).toLowerCase())}"` :
    `${countedText(input.asString())}.toLowerCase()`);

/**
 * @param {*} value A node, a list of nodes, or anything found inside a node.
 * @returns {boolean} Desktop fork (section 499): whether "return" or "stop this script" is in it.
 */
const hasReturn = value => {
    if (value === null || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(hasReturn);
    return isPlainObject(value) && (value.kind === 'procedures.return' || value.kind === 'control.stopScript' ||
        Object.values(value).some(hasReturn));
};

class JSGenerator {
    /**
     * @param {IntermediateScript} script The generated IR script
     * @param {IntermediateRepresentation} ir The IR generator
     * @param {Target} target The target to generate code for
     */
    constructor (script, ir, target) {
        this.script = script;
        this.ir = ir;
        this.target = target;
        this.source = '';

        /**
         * @type {Object.<string, VariableInput>}
         */
        this.variableInputs = {};

        this.isWarp = script.isWarp;
        this.isOptimized = script.isOptimized;
        this.optimizationUtil = script.optimizationUtil;
        this.isProcedure = script.isProcedure;
        // Desktop fork (section 489): whether the code being written is in a branch handed to a custom block, and in
        // one of a stacked call (procedureArguments); whether the script's function needs the "branchReturn" variable
        this.inBranchFunction = false;
        this.inCallBranch = false;
        this.usesBranchReturn = false;
        this.warpTimer = script.warpTimer;

        /**
         * Stack of frames, most recent is last item.
         * @type {Frame[]}
         */
        this.frames = [];

        /**
         * The current Frame.
         * @type {Frame}
         */
        this.currentFrame = null;

        this.namesOfCostumesAndSounds = getNamesOfCostumesAndSounds(target.runtime);

        this.localVariables = new VariablePool('a');
        this._setupVariablesPool = new VariablePool('b');
        this._setupVariables = {};

        this.descendedIntoModulo = false;
        this.isInHat = false;

        /**
         * Input nodes that were worked out at compile time (section 44).
         * @type {WeakSet<object>}
         */
        this.foldedNodes = new WeakSet();

        /**
         * Desktop fork (section 242): per loop node, what descendLoopWithTypes found for each state the loop was
         * entered with, and whether the loop qualifies.
         * @type {Map<object, {allowed: boolean, results: Map<string, {head: object, exit: object}>}>}
         */
        this.loopTypes = new Map();
        // How many trial writes of a loop round are running now (their code is thrown away).
        this.loopTypesTrials = 0;

        /**
         * Desktop fork (section 245): while a loop is written whose variables are kept in JavaScript locals
         * (descendLoopWithLocals): variable ID -> the local's name. Null outside such a loop.
         * @type {?Map<string, string>}
         */
        this.loopLocals = null;
        // The outermost such loop, and the code that writes the variables it sets back into their objects.
        this.loopLocalsLoop = null;
        this.loopLocalsStore = '';

        /**
         * Desktop fork (section 496): while a loop is written whose pauses are outside of its rounds
         * (descendPausingLoop). Null outside such a loop.
         * @type {?object}
         */
        this.pauseNest = null;
        // The generators that finish a round of such loops after a pause in it (writeFinishRound).
        this.finishRounds = [];

        /**
         * Desktop fork (section 499): while a custom block of quickCalls is written (writeResumable): "places" (see
         * quick-calls.js), "rest" whether it is the generator that goes on after a pause (otherwise the plain function),
         * "inputs" the slots' names, "nests" what the plain function's loops of descendPausingLoop were written with. Null outside such a custom block.
         * @type {?object}
         */
        this.resumable = null;
        // What is known about the value in each slot while one is written.
        this.slotInputs = [];
        // The plain function's code; empty when there is none.
        this.quickSource = '';

        this.debug = this.target.runtime.debug;
    }

    static exports = {
        TypedInput,
        ConstantInput,
        VariableInput,
        Frame,
        VariablePool,
        TYPE_NUMBER,
        TYPE_STRING,
        TYPE_BOOLEAN,
        TYPE_UNKNOWN,
        TYPE_NUMBER_NAN,
        PEN_EXT,
        PEN_STATE,
        factoryNameVariablePool,
        functionNameVariablePool,
        generatorNameVariablePool,
        sanitize,
    }

    static unstable_exports = JSGenerator.exports;

    static _extensionJSInfo = {};
    static setExtensionJs(id, data) {
        JSGenerator._extensionJSInfo[id] = data;
    }
    static hasExtensionJs(id) {
        return Boolean(JSGenerator._extensionJSInfo[id]);
    }
    static getExtensionJs(id) {
        return JSGenerator._extensionJSInfo[id];
    }

    static getExtensionImports() {
        // used so extensions have things like the Frame class
        return {
            Frame: Frame,
            TypedInput: TypedInput,
            VariableInput: VariableInput,
            ConstantInput: ConstantInput,
            VariablePool: VariablePool,

            TYPE_NUMBER: TYPE_NUMBER,
            TYPE_STRING: TYPE_STRING,
            TYPE_BOOLEAN: TYPE_BOOLEAN,
            TYPE_UNKNOWN: TYPE_UNKNOWN,
            TYPE_NUMBER_NAN: TYPE_NUMBER_NAN
        };
    }

    /**
     * Enter a new frame
     * @param {Frame} frame New frame.
     */
    pushFrame (frame) {
        this.frames.push(frame);
        this.currentFrame = frame;
    }

    /**
     * Exit the current frame
     */
    popFrame () {
        this.frames.pop();
        this.currentFrame = this.frames[this.frames.length - 1];
    }

    /**
     * @returns {boolean} true if the current block is the last command of a loop
     */
    isLastBlockInLoop () {
        for (let i = this.frames.length - 1; i >= 0; i--) {
            const frame = this.frames[i];
            if (frame.overrideLoop) {
                return false;
            }
            if (!frame.isLastBlock) {
                return false;
            }
            if (frame.isLoop) {
                return true;
            }
        }
        return false;
    }

    /**
     * PMDESKTOP_FOLD (section 44): compile an input; when it is a calculation whose inputs are all fixed values,
     * work out the answer now instead of every time the script runs.
     * @param {object} node Input node to compile.
     * @param {boolean} visualReport if this is being called to get visual reporter content
     * @returns {Input} Compiled input.
     */
    descendInput (node, visualReport = false) {
        const input = this.descendInputUnfolded(node, visualReport);
        if (!FOLDABLE_KINDS.has(node.kind) || !(input instanceof TypedInput)) return input;
        // (never when an extension has registered its own code for the "op" blocks: then the answer is not ours to know)
        if (this.target.runtime.pmNoConstantFolding || JSGenerator.hasExtensionJs('op') || !this.hasOnlyFixedInputs(node)) return input;
        return this.foldFixedInput(node, input);
    }

    /**
     * @param {object} node Input node of a foldable kind.
     * @returns {boolean} true if every input of the node is a fixed value (or a calculation folded to one).
     */
    hasOnlyFixedInputs (node) {
        for (const key in node) {
            if (key !== 'kind' && !this.isFixedValue(node[key])) return false;
        }
        return true;
    }

    /**
     * @param {*} value A field of an input node: plain data, a child node, or a list of those.
     * @returns {boolean} true if it is plain data or a fixed child node.
     */
    isFixedValue (value) {
        if (value === null || typeof value !== 'object') return true;
        if (Array.isArray(value)) {
            for (const item of value) {
                if (!this.isFixedValue(item)) return false;
            }
            return true;
        }
        if (typeof value.kind !== 'string') return false;
        if (value.kind === 'constant') {
            const type = typeof value.value;
            return type === 'string' || type === 'number' || type === 'boolean';
        }
        return value.kind === 'op.true' || value.kind === 'op.false' || this.foldedNodes.has(value);
    }

    /**
     * Work out the answer of a calculation whose inputs are all fixed values. The calculation is the code that
     * would have been written for it anyway, run with the same helper functions the compiled script gets, so the
     * answer is the one the script would have computed. Left unchanged when the answer is not an ordinary
     * number (NaN, infinity, -0), a string or a boolean, or when running it fails.
     * @param {object} node The input node.
     * @param {TypedInput} input The code written for the node.
     * @returns {Input} The answer as a fixed value, or `input`.
     */
    foldFixedInput (node, input) {
        // Only code that reads the same wherever it is put (see isUnbrokenTerm).
        if (!isUnbrokenTerm(input.source)) return input;
        let value;
        try {
            // (only the sin / cos tables are reachable from the expression, not the project)
            value = jsexecute.evalPure(input.source, this.pureRuntime || (this.pureRuntime = {optimizationUtil: this.target.runtime.optimizationUtil}));
        } catch (e) {
            return input;
        }
        // The answer keeps the type the code was written with, so the code around it is written as before.
        let source;
        switch (input.type) {
        case TYPE_NUMBER:
        case TYPE_NUMBER_NAN:
            if (typeof value !== 'number' || !Number.isFinite(value) || Object.is(value, -0)) return input;
            source = `(${value})`;
            break;
        case TYPE_BOOLEAN:
            if (typeof value !== 'boolean') return input;
            source = `(${value})`;
            break;
        case TYPE_STRING:
            if (typeof value !== 'string') return input;
            source = `("${sanitize(value)}")`;
            break;
        case TYPE_UNKNOWN:
            // (extension calculations whose answer can be any kind of value)
            if (typeof value === 'number') {
                if (!Number.isFinite(value) || Object.is(value, -0)) return input;
                source = `(${value})`;
            } else if (typeof value === 'boolean') {
                source = `(${value})`;
            } else if (typeof value === 'string') {
                source = `("${sanitize(value)}")`;
            } else {
                return input;
            }
            break;
        default:
            return input;
        }
        this.foldedNodes.add(node);
        // (section 246) a fixed number is exactly one kind
        if (typeof value === 'number' && (input.type === TYPE_NUMBER || input.type === TYPE_NUMBER_NAN)) {
            return this.numberInput(source, input.type, numberFacts.kindOf(value));
        }
        return new TypedInput(source, input.type);
    }

    /**
     * Desktop fork (section 246): a number-typed input with what the number can be (number-facts.js). When that
     * leaves out NaN the type is TYPE_NUMBER, so whatever uses the input writes no "NaN becomes 0" guard.
     * runtime.pmNoNumberFacts = true switches it off (tests only): the type is the one given, as before.
     * @param {string} source The JavaScript.
     * @param {number} type The type without the finer facts: TYPE_NUMBER or TYPE_NUMBER_NAN.
     * @param {number} kinds What the number can be.
     * @returns {TypedInput} The input.
     */
    numberInput (source, type, kinds) {
        if (this.target.runtime.pmNoNumberFacts) return new TypedInput(source, type);
        if (type === TYPE_NUMBER) kinds &= numberFacts.NOT_NAN;
        return new TypedInput(source, kinds & numberFacts.NAN ? TYPE_NUMBER_NAN : TYPE_NUMBER, kinds);
    }

    /**
     * Desktop fork (section 291): the JavaScript of one of the "(…) of" maths block's options (src/blocks/shared).
     * @param {string} option The option ("abs", "sin", …).
     * @param {string} value The number input's JavaScript.
     * @returns {string} The JavaScript.
     */
    mathop (option, value) {
        return shared('operator_mathop', {NUM: value}, option);
    }

    /**
     * Desktop fork (section 246): a calculation with one number input, written as before, with the kinds its rule
     * gives.
     * @param {object} valueNode The input's node.
     * @param {function(string): string} write The JavaScript from the input's JavaScript.
     * @param {number} type The type without the finer facts.
     * @param {function(number): number} rule Kinds of the input -> kinds of the result.
     * @returns {TypedInput} The input.
     */
    unaryNumber (valueNode, write, type, rule) {
        const value = this.descendInput(valueNode);
        return this.numberInput(write(value.asNumber()), type, rule(numberKinds(value)));
    }

    /**
     * Desktop fork (section 246): the same with two number inputs (left written before right is looked at, as
     * before).
     * @param {object} node The node (left, right).
     * @param {string} opcode The shared block (section 291) with inputs NUM1 and NUM2.
     * @param {function(number, number): number} rule Kinds of the inputs -> kinds of the result.
     * @returns {TypedInput} The input.
     */
    binaryNumber (node, opcode, rule) {
        const left = this.descendInput(node.left);
        const leftSource = left.asNumber();
        const leftKinds = numberKinds(left);
        const right = this.descendInput(node.right);
        return this.numberInput(shared(opcode, {NUM1: leftSource, NUM2: right.asNumber()}), TYPE_NUMBER_NAN,
            rule(leftKinds, numberKinds(right)));
    }

    /**
     * @param {object} node Input node to compile.
     * @param {boolean} visualReport if this is being called to get visual reporter content
     * @returns {Input} Compiled input.
     */
    descendInputUnfolded (node, visualReport = false) {
        // check if we have extension js for this kind
        const extensionId = String(node.kind).split('.')[0];
        const blockId = String(node.kind).replace(extensionId + '.', '');
        if (JSGenerator.hasExtensionJs(extensionId) && JSGenerator.getExtensionJs(extensionId)[blockId]) {
            // this is an extension block that wants to be compiled
            const imports = JSGenerator.getExtensionImports();
            const jsFunc = JSGenerator.getExtensionJs(extensionId)[blockId];
            // return the input
            let input = null;
            try {
                input = jsFunc(node, this, imports);
            } catch (err) {
                log.warn(extensionId + '_' + blockId, 'failed to compile JavaScript;', err);
            }
            // log.log(input);
            return input;
        }

        switch (node.kind) {
        case 'args.boolean':
            return new TypedInput(`toBoolean(p${node.index})`, TYPE_BOOLEAN);
        case 'args.stringNumber':
            return new TypedInput(`p${node.index}`, TYPE_UNKNOWN);

        case 'compat': {
            if (node.pure) return this.descendPureExtensionBlock(node);
            // Desktop fork (section 351): a small plain reporter with a shared definition (`plain`,
            // src/blocks/shared/ext-plain.js) is written inline, without its setup and call, when its inputs fit the
            // definition (checked before any input is worked out). Switch (tests only): runtime.pmNoPlainInline.
            if (node.direct && node.plain && !this.target.runtime.pmNoPlainInline && this.plainInlineFits(node)) {
                const inline = this.descendPureExtensionBlock(node, true);
                this.resetVariableInputs();
                return inline;
            }
            // Desktop fork (section 130); visualReport changes nothing for extension blocks (the wrapper ignores it)
            // Compatibility layer inputs never use flags.
            // log.log('compat')
            const call = node.direct ?
                this.generateDirectExtensionCall(node, false) :
                this.generateCompatibilityLayerCall(node, false, null, visualReport);
            // Desktop fork (section 151): the block may have set any variable
            this.resetVariableInputs();
            // Desktop fork: the true/false test of a plain call's answer. Switch (tests only): runtime.pmNoPlainAnswerTest.
            if (node.plain && !this.target.runtime.pmNoPlainAnswerTest) {
                this.usesPlainAnswer = true;
                return new PlainAnswerInput(`(${call})`);
            }
            return new TypedInput(`(${call})`, TYPE_UNKNOWN);
        }

        case 'constant':
            return this.safeConstantInput(node.value);
        case 'control.error':
            return new TypedInput(shared('control_error', {}), TYPE_STRING);
        case 'control.isclone':
            return new TypedInput('(!target.isOriginal)', TYPE_BOOLEAN);

        case 'keyboard.pressed':
            return new TypedInput(shared('sensing_keypressed', {KEY_OPTION: this.descendInput(node.key).asSafe()}), TYPE_BOOLEAN);

        case 'list.contains':
            return new TypedInput(shared('data_listcontainsitem', {LIST: this.referenceVariable(node.list), ITEM: this.descendInput(node.item).asUnknown()}), TYPE_BOOLEAN);
        case 'list.contents':
            // Desktop fork (section 187): as the block's function, single letters join without spaces
            return new TypedInput(shared('data_listcontents', {ITEMS: this.listItems(node.list)}), TYPE_STRING);
        case 'list.get': {
            const index = this.descendInput(node.index);
            if (canRunCode(node.index)) {
                return new TypedInput(`listGetAfter(${index.asUnknown()}, ${this.listItems(node.list)})`, TYPE_UNKNOWN);
            }
            if (environment.supportsNullishCoalescing) {
                if (index.isAlwaysNumberOrNaN()) {
                    return new TypedInput(`(${this.listItems(node.list)}[(${index.asNumber()} | 0) - 1] ?? "")`, TYPE_UNKNOWN);
                }
                if (index instanceof ConstantInput && index.constantValue === 'last') {
                    return new TypedInput(`(${this.listItems(node.list)}[${this.listItems(node.list)}.length - 1] ?? "")`, TYPE_UNKNOWN);
                }
            }
            // Desktop fork (section 187): no shortcut here, it gave "" for 1.5, "random" and "any"
            return new TypedInput(shared('data_itemoflist', {ITEMS: this.listItems(node.list), INDEX: index.asUnknown()}), TYPE_UNKNOWN);
        }
        case 'list.indexOf':
            return new TypedInput(shared('data_itemnumoflist', {LIST: this.referenceVariable(node.list), ITEM: this.descendInput(node.item).asUnknown()}), TYPE_NUMBER);
        case 'list.amountOf':
            // Desktop fork (section 482): Scratch's "=" like "item # of" and "contains" (before, == : case counted)
            // (section 500: the value is worked out once, before the list is looked at; before, again for each item)
            return new TypedInput(`listAmount(${this.descendInput(node.value).asUnknown()}, ${this.listItems(node.list)})`, TYPE_NUMBER);
        case 'list.length':
            return this.numberInput(shared('data_lengthoflist', {ITEMS: this.listItems(node.list)}), TYPE_NUMBER, numberFacts.ZERO | numberFacts.PINT);

        case 'list.filteritem':
            return new TypedInput('(thread._listFilterItem ?? [""])[(thread._listFilterItem ?? [""]).length - 1]', TYPE_UNKNOWN);
        case 'list.filterindex':
            return new TypedInput('(thread._listFilterIndex ?? [0])[(thread._listFilterIndex ?? [0]).length - 1]', TYPE_NUMBER);

        case 'looks.size':
            return new TypedInput(shared('looks_size', {}), TYPE_NUMBER);
        case 'looks.tintColor':
            return new TypedInput('runtime.ext_scratch3_looks.getTintColor(null, { target: target })', TYPE_NUMBER);
        case 'looks.backdropName':
            return new TypedInput(shared('looks_backdropnumbername', {}, null), TYPE_STRING);
        case 'looks.backdropNumber':
            return new TypedInput(shared('looks_backdropnumbername', {}, 'number'), TYPE_NUMBER);
        case 'looks.costumeName':
            return new TypedInput(shared('looks_costumenumbername', {}, null), TYPE_STRING);
        case 'looks.costumeNumber':
            return new TypedInput(shared('looks_costumenumbername', {}, 'number'), TYPE_NUMBER);

        case 'motion.direction':
            return new TypedInput(shared('motion_direction', {}), TYPE_NUMBER);

        // Desktop fork (section 186): rounded as the interpreter does, also with dangerous optimizations (always on here)
        case 'motion.x':
            return new TypedInput(shared('motion_xposition', {}), TYPE_NUMBER);
        case 'motion.y':
            return new TypedInput(shared('motion_yposition', {}), TYPE_NUMBER);

        case 'mouse.down':
            return new TypedInput(shared('sensing_mousedown', {}), TYPE_BOOLEAN);
        case 'mouse.x':
            return new TypedInput(shared('sensing_mousex', {}), TYPE_NUMBER);
        case 'mouse.y':
            return new TypedInput(shared('sensing_mousey', {}), TYPE_NUMBER);

        case 'op.true':
            return new TypedInput(shared('operator_trueBoolean', {}), TYPE_BOOLEAN);
        case 'op.false':
            return new TypedInput(shared('operator_falseBoolean', {}), TYPE_BOOLEAN);
        case 'op.randbool':
            // Desktop fork (section 155): random numbers and the clock come from the runtime (runtime.pmRandom,
            // runtime.pmDateNow) in every core block below too
            return new TypedInput(shared('operator_randomBoolean', {}), TYPE_BOOLEAN);

        case 'pmEventsExpansion.broadcastFunction':
            // we need to do function otherwise this block would be stupidly long
            const msgName = this.descendInput(node.broadcast).asString();
            let source = '(yield* (function*() {';
            source += `var broadcastVar = runtime.getTargetForStage().lookupBroadcastMsg("", ${msgName} );\n`;
            source += `if (broadcastVar) broadcastVar.isSent = true;\n`;
            const threads = this.localVariables.next();
            source += `var ${threads} = startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${msgName} });\n`;
            const threadVar = this.localVariables.next();
            source += `for (const ${threadVar} of ${threads}) { ${threadVar}.__evex_recievedDataa = '' };\n`;
            source += `yield* waitThreads(${threads});\n`;
            // wait an extra frame so the thread has the new value
            if (this.isWarp) {
                source += 'if (isStuck()) yield;\n';
            } else {
                source += 'yield;\n';
            }
            // Control may have been yielded to another script -- all bets are off.
            this.resetVariableInputs();
            // get value
            const value = this.localVariables.next();
            const thread = this.localVariables.next();
            source += `var ${value} = undefined;\n`;
            source += `for (var ${thread} of ${threads}) {`;
            // if not undefined, return value
            source += `if (typeof ${thread}.__evex_returnDataa !== 'undefined') {`;
            source += `return ${thread}.__evex_returnDataa;\n`;
            source += `}`;
            source += `}`;
            // no value, return empty value
            source += `return '';\n`;
            source += '})())';
            return new TypedInput(source, TYPE_STRING);
        case 'pmEventsExpansion.broadcastFunctionArgs': {
            // we need to do function otherwise this block would be stupidly long
            const msgName = this.descendInput(node.broadcast).asString();
            let source = '(yield* (function*() {';
            const threads = this.localVariables.next();
            source += `var broadcastVar = runtime.getTargetForStage().lookupBroadcastMsg("", ${msgName} );\n`;
            source += `if (broadcastVar) broadcastVar.isSent = true;\n`;
            source += `var ${threads} = startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${msgName} });\n`;
            const threadVar = this.localVariables.next();
            source += `for (const ${threadVar} of ${threads}) { ${threadVar}.__evex_recievedDataa = ${this.descendInput(node.args).asString()} };\n`;
            source += `yield* waitThreads(${threads});\n`;
            // wait an extra frame so the thread has the new value
            if (this.isWarp) {
                source += 'if (isStuck()) yield;\n';
            } else {
                source += 'yield;\n';
            }
            // Control may have been yielded to another script -- all bets are off.
            this.resetVariableInputs();
            // get value
            const value = this.localVariables.next();
            const thread = this.localVariables.next();
            source += `var ${value} = undefined;\n`;
            source += `for (var ${thread} of ${threads}) {`;
            // if not undefined, return value
            source += `if (typeof ${thread}.__evex_returnDataa !== 'undefined') {`;
            source += `return ${thread}.__evex_returnDataa;\n`;
            source += `}`;
            source += `}`;
            // no value, return empty value
            source += `return '';\n`;
            source += '})())';
            return new TypedInput(source, TYPE_STRING);
        }
        // Desktop fork (section 138): core blocks that used the compatibility layer (irgen.js
        // descendCoreInlineInput). Each does what the block's function in src/blocks does with the values the
        // interpreter gives it (Cast conversions written out exactly; helpers in jsexecute.js take the inputs in the
        // block's order, so they are worked out in the same order). Answer types only where they always hold.
        case 'op.nand':
            return new TypedInput(shared('operator_nand', {OPERAND1: this.exactBoolean(this.descendInput(node.left)), OPERAND2: this.exactBoolean(this.descendInput(node.right))}), TYPE_BOOLEAN);
        case 'op.nor':
            return new TypedInput(shared('operator_nor', {OPERAND1: this.exactBoolean(this.descendInput(node.left)), OPERAND2: this.exactBoolean(this.descendInput(node.right))}), TYPE_BOOLEAN);
        case 'op.xor':
            return new TypedInput(shared('operator_xor', {OPERAND1: this.exactBoolean(this.descendInput(node.left)), OPERAND2: this.exactBoolean(this.descendInput(node.right))}), TYPE_BOOLEAN);
        case 'op.xnor':
            return new TypedInput(shared('operator_xnor', {OPERAND1: this.exactBoolean(this.descendInput(node.left)), OPERAND2: this.exactBoolean(this.descendInput(node.right))}), TYPE_BOOLEAN);
        case 'op.constrain':
            return new TypedInput(shared('operator_constrainnumber', {inp: this.rawValue(this.descendInput(node.value)), min: this.rawValue(this.descendInput(node.min)), max: this.rawValue(this.descendInput(node.max))}), TYPE_NUMBER_NAN);
        case 'op.lerp':
            return new TypedInput(shared('operator_lerpFunc', {ONE: this.exactNumber(this.descendInput(node.from)), TWO: this.exactNumber(this.descendInput(node.to)), AMOUNT: this.exactNumber(this.descendInput(node.amount))}), TYPE_NUMBER_NAN);
        case 'op.advMath':
            return new TypedInput(shared('operator_advMathExpanded', {ONE: this.exactNumber(this.descendInput(node.one)), TWO: this.exactNumber(this.descendInput(node.two)), THREE: this.exactNumber(this.descendInput(node.three))}, node.option), TYPE_NUMBER_NAN);
        case 'op.stringify':
            return new TypedInput(shared('operator_stringify', {ONE: this.exactString(this.descendInput(node.value))}), TYPE_STRING);
        case 'op.boolify':
            return new TypedInput(shared('operator_boolify', {ONE: this.exactBoolean(this.descendInput(node.value))}), TYPE_BOOLEAN);
        case 'op.toCase':
            return new TypedInput(shared('operator_toUpperLowerCase', {TEXT: this.exactString(this.descendInput(node.text))}, node.upper ? 'upper' : 'lower'), TYPE_STRING);
        case 'op.charToCode':
            // ("" gives NaN, as the block's own check does)
            return new TypedInput(shared('operator_character_to_code', {ONE: this.exactString(this.descendInput(node.value))}), TYPE_NUMBER_NAN);
        case 'op.codeToChar':
            return new TypedInput(shared('operator_code_to_character', {ONE: this.exactNumber(this.descendInput(node.value))}), TYPE_STRING);
        case 'op.indexOfText':
            return new TypedInput(shared('operator_indexOfTextInText', {TEXT1: this.exactString(this.descendInput(node.find)), TEXT2: this.exactString(this.descendInput(node.text))}), TYPE_NUMBER);
        case 'op.lastIndexOfText':
            return new TypedInput(shared('operator_lastIndexOfTextInText', {TEXT1: this.exactString(this.descendInput(node.find)), TEXT2: this.exactString(this.descendInput(node.text))}), TYPE_NUMBER);
        case 'op.startsOrEndsWith':
            return new TypedInput(shared('operator_textStartsOrEndsWith', {TEXT1: this.exactString(this.descendInput(node.text)), TEXT2: this.exactString(this.descendInput(node.part))}, node.starts ? 'starts' : null), TYPE_BOOLEAN);
        case 'op.countIn':
            return new TypedInput(shared('operator_countAppearTimes', {TEXT1: this.exactString(this.descendInput(node.find)), TEXT2: this.exactString(this.descendInput(node.text))}), TYPE_NUMBER);
        case 'op.hasLetterFrom':
            return new TypedInput(shared('operator_textIncludesLetterFrom', {TEXT1: this.exactString(this.descendInput(node.text)), TEXT2: this.exactString(this.descendInput(node.letters))}), TYPE_BOOLEAN);
        case 'op.replaceAll':
        case 'op.replaceFirst':
            return new TypedInput(shared(node.kind === 'op.replaceAll' ? 'operator_replaceAll' : 'operator_replaceFirst', {text: this.exactString(this.descendInput(node.text)), term: this.rawValue(this.descendInput(node.term)), res: this.rawValue(this.descendInput(node.res))}), TYPE_STRING);
        case 'op.lettersFromTo':
            // (asNumber's 0 for -0 changes nothing: the block uses 1 for both)
            return new TypedInput(shared('operator_getLettersFromIndexToIndexInTextFixed', {INDEX1: this.descendInput(node.from).asNumber(), INDEX2: this.descendInput(node.to).asNumber(), TEXT: this.exactString(this.descendInput(node.text))}), TYPE_STRING);
        case 'op.readLine':
            return new TypedInput(shared('operator_readLineInMultilineText', {LINE: this.descendInput(node.line).asNumber(), TEXT: this.exactString(this.descendInput(node.text))}), TYPE_STRING);
        case 'sensing.isNumber':
            return new TypedInput(shared('sensing_thing_is_number', {TEXT1: this.rawValue(this.descendInput(node.value))}), TYPE_BOOLEAN);
        case 'sensing.hasNumber':
            return new TypedInput(shared('sensing_thing_has_number', {TEXT1: this.exactString(this.descendInput(node.value))}), TYPE_BOOLEAN);
        case 'sensing.isText':
            return new TypedInput(shared('sensing_thing_is_text', {TEXT1: this.rawValue(this.descendInput(node.value))}), TYPE_BOOLEAN);
        case 'sensing.isUpperCase':
            return new TypedInput(shared('sensing_isUpperCase', {text: this.rawValue(this.descendInput(node.text))}), TYPE_BOOLEAN);
        case 'sensing.directionTo':
            return new TypedInput(shared('sensing_directionTo', {x2: this.rawValue(this.descendInput(node.x2)), y2: this.rawValue(this.descendInput(node.y2)), x1: this.rawValue(this.descendInput(node.x1)), y1: this.rawValue(this.descendInput(node.y1))}), TYPE_NUMBER_NAN);
        case 'sensing.distanceTo':
            return new TypedInput(shared('sensing_distanceTo', {x1: this.rawValue(this.descendInput(node.x1)), y1: this.rawValue(this.descendInput(node.y1)), x2: this.rawValue(this.descendInput(node.x2)), y2: this.rawValue(this.descendInput(node.y2))}), TYPE_NUMBER_NAN);
        case 'looks.visible':
            return new TypedInput(shared('looks_getSpriteVisible', {}), TYPE_UNKNOWN);
        case 'looks.effectValue':
            return new TypedInput(shared('looks_getEffectValue', {EFFECT: `"${sanitize(node.effect)}"`}), TYPE_NUMBER);
        case 'looks.layer':
            return new TypedInput(shared('looks_layersGetLayer', {}), TYPE_UNKNOWN);
        case 'looks.stretch':
            return new TypedInput(shared(node.index ? 'looks_stretchGetY' : 'looks_stretchGetX', {}), TYPE_UNKNOWN);
        case 'list.itemExists':
            return new TypedInput(shared('data_itemexistslist', {INDEX: this.rawValue(this.descendInput(node.index)), ITEMS: this.listItems(node.list)}), TYPE_BOOLEAN);
        case 'list.isEmpty':
            return new TypedInput(shared('data_listisempty', {ITEMS: this.listItems(node.list)}), TYPE_BOOLEAN);
        // Desktop fork (section 184)
        case 'looks.otherVisible':
            return new TypedInput(shared('looks_getOtherSpriteVisible', {VISIBLE_OPTION: this.rawValue(this.descendInput(node.option))}), TYPE_UNKNOWN);
        case 'sensing.mouseClicked':
            return new TypedInput(shared('sensing_mouseclicked', {}), TYPE_BOOLEAN);
        case 'sensing.scrolling':
            return new TypedInput(shared('sensing_mousescrolling', {SCROLL_OPTION: this.rawValue(this.descendInput(node.option))}), TYPE_BOOLEAN);
        case 'sensing.finger':
            return new TypedInput(shared(node.opcode, {FINGER_OPTION: this.exactNumber(this.descendInput(node.finger))}), TYPE_UNKNOWN);
        case 'sound.volume':
            return new TypedInput(shared('sound_volume', {}), TYPE_UNKNOWN);
        case 'sound.isPlaying':
            return new TypedInput(`runtime.ext_scratch3_sound.isSoundPlaying({SOUND_MENU: ${this.rawValue(this.descendInput(node.sound))}}, {target})`, TYPE_UNKNOWN);
        case 'control.ifReturn':
            // Desktop fork (section 281): only the chosen value is worked out
            return new TypedInput(shared('control_if_return_else_return', {boolean: this.exactBoolean(this.descendInput(node.condition)), TEXT1: this.rawValue(this.descendInput(node.yes)), TEXT2: this.rawValue(this.descendInput(node.no))}), TYPE_UNKNOWN);
        case 'list.asArray':
            return new TypedInput(shared('data_listarray', {ITEMS: this.listItems(node.list)}), TYPE_STRING);
        // Desktop fork (section 185)
        case 'sensing.dragMode':
            return new TypedInput(shared('sensing_getdragmode', {}), TYPE_UNKNOWN);
        case 'coreCall': {
            const call = this.coreDirectCallSource(node);
            this.resetVariableInputs();
            return new TypedInput(call, TYPE_UNKNOWN);
        }

        // Desktop fork (section 140): Operators, Motion and Sensing Expansion blocks (irgen.js
        // descendExpansionInlineInput), converted as the extension manager's wrapper converts them (number arguments:
        // Cast.toNumber, text: String). Section 294: what they do is the shared definition
        // (src/blocks/shared/ext-expansions.js), which the extensions' methods call too. Text answers stay of unknown
        // type, as in section 118.
        case 'pmInline.isMultipleOf':
            return new TypedInput(shared('pmOperatorsExpansion_isNumberMultipleOf', {NUM: this.exactNumber(this.descendInput(node.num)), MULTIPLE: this.exactNumber(this.descendInput(node.multiple))}), TYPE_BOOLEAN);
        case 'pmInline.isInteger':
            return new TypedInput(shared('pmOperatorsExpansion_isInteger', {NUM: this.exactNumber(this.descendInput(node.num))}), TYPE_BOOLEAN);
        case 'pmInline.isPrime':
            return new TypedInput(shared('pmOperatorsExpansion_isPrime', {NUM: this.exactNumber(this.descendInput(node.num))}), TYPE_BOOLEAN);
        case 'pmInline.isEven':
            return new TypedInput(shared('pmOperatorsExpansion_isEven', {NUM: this.exactNumber(this.descendInput(node.num))}), TYPE_BOOLEAN);
        case 'pmInline.between':
            return new TypedInput(shared('pmOperatorsExpansion_betweenNumbers', {NUM: this.exactNumber(this.descendInput(node.num)), MIN: this.exactNumber(this.descendInput(node.min)), MAX: this.exactNumber(this.descendInput(node.max))}), TYPE_BOOLEAN);
        case 'pmInline.partOfRatio':
            return new TypedInput(shared('pmOperatorsExpansion_partOfRatio', {PART: this.exactString(this.descendInput(node.part)), RATIO: this.exactString(this.descendInput(node.ratio))}), TYPE_UNKNOWN);
        case 'pmInline.simplifyRatio':
            return new TypedInput(shared('pmOperatorsExpansion_simplifyRatio', {RATIO: this.exactString(this.descendInput(node.ratio))}), TYPE_UNKNOWN);
        case 'pmInline.number':
            return new TypedInput(shared(node.opcode, {}), TYPE_NUMBER);
        case 'pmInline.truncate':
            return new TypedInput(shared('pmOperatorsExpansion_truncateNumber', {NUM: this.exactNumber(this.descendInput(node.num))}), TYPE_NUMBER);
        case 'pmInline.textAfter':
            return new TypedInput(shared('pmOperatorsExpansion_textAfter', {TEXT: this.exactString(this.descendInput(node.text)), BASE: this.exactString(this.descendInput(node.base))}), TYPE_UNKNOWN);
        case 'pmInline.textBefore':
            return new TypedInput(shared('pmOperatorsExpansion_textBefore', {TEXT: this.exactString(this.descendInput(node.text)), BASE: this.exactString(this.descendInput(node.base))}), TYPE_UNKNOWN);
        case 'pmInline.exactlyEqual':
            return new TypedInput(shared('pmOperatorsExpansion_exactlyEqual', {ONE: this.exactString(this.descendInput(node.one)), TWO: this.exactString(this.descendInput(node.two))}), TYPE_BOOLEAN);
        case 'pmInline.rotationStyle':
            return new TypedInput(shared('pmMotionExpansion_rotationStyle', {}), TYPE_UNKNOWN);
        case 'pmInline.spriteSize':
            return new TypedInput(shared('pmMotionExpansion_spritewh', {}, SharedBlocks.option('pmMotionExpansion_spritewh', node.what)), TYPE_NUMBER_NAN);
        case 'pmInline.packaged':
            return new TypedInput(shared('pmSensingExpansion_packaged', {}), TYPE_UNKNOWN);
        case 'pmInline.spriteName':
            return new TypedInput(shared('pmSensingExpansion_spriteName', {}), TYPE_UNKNOWN);
        case 'pmInline.currentMillisecond':
            return new TypedInput(shared('pmSensingExpansion_currentMillisecond', {}), TYPE_NUMBER);
        case 'pmInline.maxSpriteLayers':
            return new TypedInput(shared('pmSensingExpansion_maxSpriteLayers', {}), TYPE_NUMBER);
        case 'pmInline.buttonDown':
            return new TypedInput(shared('pmSensingExpansion_getButtonIsDown', {MOUSE_BUTTON: this.exactNumber(this.descendInput(node.button))}), TYPE_BOOLEAN);

        // Desktop fork (section 195): blocks that search by a name fixed in the block (irgen.js
        // descendNameSearchInline). Section 304: the code of each is its shared definition
        // (src/blocks/shared/ext-lookups.js); the inputs and lookups are worked out in the order they were before.
        // Desktop fork (section 196)
        case 'search.fixedJson':
            // (TYPE_STRING: passed to the block as it is, not converted to text)
            return new TypedInput(this.evaluateOnce(`({pmFixedJson: JSON.parse("${sanitize(node.json)}")})`), TYPE_STRING);
        case 'search.varShowing':
            return new TypedInput(shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name})}), TYPE_BOOLEAN);
        case 'search.varSlider':
            return new TypedInput(shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name}), MINMAX: this.searchArgument(node.opcode, 'MINMAX', node.which)}), TYPE_UNKNOWN);
        case 'search.varButton':
            return new TypedInput(shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name}), TYPE: this.searchArgument(node.opcode, 'TYPE', node.type)}), TYPE_UNKNOWN);
        case 'search.timerElapsed':
            return new TypedInput(shared(node.opcode, {SITE: this.timerSite(node), UNITS: `${node.units}`}), TYPE_UNKNOWN);
        case 'search.timerPaused':
            return new TypedInput(shared(node.opcode, {SITE: this.timerSite(node)}), TYPE_BOOLEAN);
        // Desktop fork (section 198)
        case 'clones.mainGet':
            return new TypedInput(shared(node.opcode, {SITE: this.cloneSite(node, 'SITE', node.id)}), TYPE_UNKNOWN);
        case 'clones.get':
            return new TypedInput(shared(node.opcode, {CHECK: this.cloneSite(node, 'CHECK', node.check), INPUTC: this.exactString(this.descendInput(node.expected)), SITE: this.cloneSite(node, 'SITE', node.id)}), TYPE_UNKNOWN);
        case 'clones.exists':
            return new TypedInput(shared(node.opcode, {CHECK: this.cloneSite(node, 'CHECK', node.check), INPUTB: this.exactString(this.descendInput(node.expected))}), TYPE_BOOLEAN);
        case 'search.varValue':
        case 'search.varExists':
            return new TypedInput(shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name})}), node.kind === 'search.varExists' ? TYPE_BOOLEAN : TYPE_UNKNOWN);
        case 'search.broadcast':
            return new TypedInput(shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name})}), TYPE_BOOLEAN);

        // Desktop fork (section 149): the list and JSON blocks of Variables & Lists (irgen.js descendDataInline). Each
        // does what the extension's function does with the arguments the extension manager's wrapper gives it (section
        // 304: its shared definition; inputs in the block's order, the list found inside the helper after them, as the
        // function does). Text answers stay of unknown type, as in section 118.
        case 'qxsck.toJson':
            return new TypedInput(shared(node.opcode, {START: this.exactString(this.descendInput(node.start))}), TYPE_UNKNOWN);
        case 'qxsck.itemOf': {
            const index = this.exactString(this.descendInput(node.index));
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, INDEX: index, LIST: v.name}), TYPE_UNKNOWN);
        }
        case 'qxsck.indexesOf': {
            const value = this.exactString(this.descendInput(node.value));
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, VALUE: value, LIST: v.name}), TYPE_UNKNOWN);
        }
        case 'qxsck.length': {
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, LIST: v.name}), TYPE_NUMBER);
        }
        case 'qxsck.contains': {
            const v = this.dataName(node, node.name, 'SITE');
            const value = this.exactString(this.descendInput(node.value));
            return new TypedInput(shared(node.opcode, {SITE: v.site, LIST: v.name, VALUE: value}), TYPE_BOOLEAN);
        }
        case 'lms.join': {
            const v = this.dataName(node, node.name, 'SITE');
            const string = this.exactString(this.descendInput(node.string));
            return new TypedInput(shared(node.opcode, {SITE: v.site, LIST: v.name, STRING: string}), TYPE_UNKNOWN);
        }
        case 'lms.timesAppears': {
            const item = this.exactString(this.descendInput(node.item));
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, ITEM: item, LIST: v.name}), TYPE_NUMBER);
        }
        case 'lms.itemIndex': {
            const index = this.exactString(this.descendInput(node.index));
            const item = this.exactString(this.descendInput(node.item));
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, INDEX: index, ITEM: item, LIST: v.name}), TYPE_NUMBER);
        }
        case 'lms.orderIs': {
            const v = this.dataName(node, node.name, 'SITE');
            return new TypedInput(shared(node.opcode, {SITE: v.site, LIST: v.name, ORDER: `"${sanitize(node.order)}"`}), TYPE_BOOLEAN);
        }

        case 'op.abs':
            return this.unaryNumber(node.value, v => this.mathop('abs', v), TYPE_NUMBER, numberFacts.abs);
        case 'op.acos':
            // Needs to be marked as NaN because Math.acos(1.0001) === NaN
            return new TypedInput(this.mathop('acos', this.descendInput(node.value).asNumber()), TYPE_NUMBER_NAN);
        case 'op.add':
            // Can be NaN: Infinity + -Infinity (section 246: only when the inputs can be those)
            return this.binaryNumber(node, 'operator_add', numberFacts.add);
        case 'op.and':
            return new TypedInput(shared('operator_and', {OPERAND1: this.descendInput(node.left).asBoolean(), OPERAND2: this.descendInput(node.right).asBoolean()}), TYPE_BOOLEAN);
        case 'op.asin':
            // Needs to be marked as NaN because Math.asin(1.0001) === NaN
            return new TypedInput(this.mathop('asin', this.descendInput(node.value).asNumber()), TYPE_NUMBER_NAN);
        case 'op.atan':
            return new TypedInput(this.mathop('atan', this.descendInput(node.value).asNumber()), TYPE_NUMBER);
        case 'op.ceiling':
            return this.unaryNumber(node.value, v => this.mathop('ceiling', v), TYPE_NUMBER, numberFacts.ceiling);
        case 'op.contains':
            return new TypedInput(shared('operator_contains', {STRING1: this.descendInput(node.string).asString(), STRING2: this.descendInput(node.contains).asString()}), TYPE_BOOLEAN);
        case 'op.cos':
            // pm: optimizations allow us to use a premade list for sin values on integers
            if (this.isOptimized) {
                // Desktop fork (section 187): the input is worked out once
                return new TypedInput(`coreCos(runtime, ${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER_NAN);
            }
            return new TypedInput(this.mathop('cos', this.descendInput(node.value).asNumber()), TYPE_NUMBER_NAN);
        case 'op.divide':
            // Can be NaN: 0 / 0, Infinity / Infinity (section 246: only when the inputs can be those)
            return this.binaryNumber(node, 'operator_divide', numberFacts.divide);
        case 'op.power':
            // Needs to be marked as NaN because -1 ** 0.5 === NaN
            return new TypedInput(shared('operator_power', {NUM1: this.descendInput(node.left).asNumber(), NUM2: this.descendInput(node.right).asNumber()}), TYPE_NUMBER_NAN);
        case 'op.equals': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            // When both operands are known to never be numbers, only use string comparison to avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${lowerCased(left)} === ${lowerCased(right)})`, TYPE_BOOLEAN);
            }
            const leftAlwaysNumber = left.isAlwaysNumber();
            const rightAlwaysNumber = right.isAlwaysNumber();
            // When both operands are known to be numbers, we can use ===
            if (leftAlwaysNumber && rightAlwaysNumber) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // In certain conditions, we can use === when one of the operands is known to be a safe number.
            if (leftAlwaysNumber && left instanceof ConstantInput && isSafeConstantForEqualsOptimization(left)) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            if (rightAlwaysNumber && right instanceof ConstantInput && isSafeConstantForEqualsOptimization(right)) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(shared('operator_equals', {OPERAND1: comparedText(left), OPERAND2: comparedText(right)}), TYPE_BOOLEAN);
        }
        case 'op.e^':
            return new TypedInput(this.mathop('e ^', this.descendInput(node.value).asNumber()), TYPE_NUMBER);
        case 'op.floor':
            return this.unaryNumber(node.value, v => this.mathop('floor', v), TYPE_NUMBER, numberFacts.floor);
        case 'op.greater': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            // When the left operand is a number and the right operand is a number or NaN, we can use >
            if (left.isAlwaysNumber() && right.isAlwaysNumberOrNaN()) {
                return new TypedInput(`(${left.asNumber()} > ${right.asNumberOrNaN()})`, TYPE_BOOLEAN);
            }
            // When the left operand is a number or NaN and the right operand is a number, we can negate <=
            if (left.isAlwaysNumberOrNaN() && right.isAlwaysNumber()) {
                return new TypedInput(`!(${left.asNumberOrNaN()} <= ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${lowerCased(left)} > ${lowerCased(right)})`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(shared('operator_gt', {OPERAND1: comparedText(left), OPERAND2: comparedText(right)}), TYPE_BOOLEAN);
        }
        case 'op.join':
            return new TypedInput(shared('operator_join', {STRING1: this.descendInput(node.left).asString(), STRING2: this.descendInput(node.right).asString()}), TYPE_STRING);
        case 'op.length':
            return this.numberInput(shared('operator_length', {STRING: this.descendInput(node.string).asString()}), TYPE_NUMBER, numberFacts.ZERO | numberFacts.PINT);
        case 'op.less': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            // When the left operand is a number or NaN and the right operand is a number, we can use <
            if (left.isAlwaysNumberOrNaN() && right.isAlwaysNumber()) {
                return new TypedInput(`(${left.asNumberOrNaN()} < ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // When the left operand is a number and the right operand is a number or NaN, we can negate >=
            if (left.isAlwaysNumber() && right.isAlwaysNumberOrNaN()) {
                return new TypedInput(`!(${left.asNumber()} >= ${right.asNumberOrNaN()})`, TYPE_BOOLEAN);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${lowerCased(left)} < ${lowerCased(right)})`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(shared('operator_lt', {OPERAND1: comparedText(left), OPERAND2: comparedText(right)}), TYPE_BOOLEAN);
        }
        case 'op.letterOf':
            return new TypedInput(shared('operator_letter_of', {STRING: this.descendInput(node.string).asString(), LETTER: this.descendInput(node.letter).asNumber()}), TYPE_STRING);
        case 'op.ln':
            // Can be NaN: Math.log(-1) (section 246: only when the input can be below 0)
            return this.unaryNumber(node.value, v => this.mathop('ln', v), TYPE_NUMBER_NAN, numberFacts.log);
        case 'op.log':
            return this.unaryNumber(node.value, v => this.mathop('log', v), TYPE_NUMBER_NAN, numberFacts.log);
        case 'op.log2':
            return this.unaryNumber(node.value, v => this.mathop('log2', v), TYPE_NUMBER_NAN, numberFacts.log);
        case 'op.mod':
        {
            this.descendedIntoModulo = true;
            const left = this.descendInput(node.left).asNumber();
            const right = this.descendInput(node.right);
            // Desktop fork (section 234): a fixed, finite, non-zero modulus is worked out in place instead of calling
            // mod(), with mod()'s own steps (r = n % m, then r + m when r / m < 0), so every answer is identical:
            // -0, NaN, Infinity and tiny remainders included. Each place gets its own type feedback in the JS engine.
            // "r < 0 &&" (r > 0 for a negative modulus) only skips the division in the common case: r / m < 0 implies it.
            const m = right instanceof ConstantInput ? Number(right.asNumber()) : NaN;
            if (Number.isFinite(m) && m !== 0) {
                const ms = `(${m})`;
                return new TypedInput(`((modTemp = (${left}) % ${ms}) ${m > 0 ? '<' : '>'} 0 && modTemp / ${ms} < 0 ? modTemp + ${ms} : modTemp)`, TYPE_NUMBER_NAN);
            }
            // Needs to be marked as NaN because mod(0, 0) (and others) == NaN
            return new TypedInput(shared('operator_mod', {NUM1: left, NUM2: right.asNumber()}), TYPE_NUMBER_NAN);
        }
        case 'op.multiply':
            // Can be NaN: Infinity * 0 (section 246: only when the inputs can be those)
            return this.binaryNumber(node, 'operator_multiply', numberFacts.multiply);
        case 'op.not':
            return new TypedInput(shared('operator_not', {OPERAND: this.descendInput(node.operand).asBoolean()}), TYPE_BOOLEAN);
        case 'op.or':
            return new TypedInput(shared('operator_or', {OPERAND1: this.descendInput(node.left).asBoolean(), OPERAND2: this.descendInput(node.right).asBoolean()}), TYPE_BOOLEAN);
        case 'op.random':
            if (node.useInts) {
                // Both inputs are ints, so we know neither are NaN
                // (section 246: the text "Infinity" counts as an int there, and with an infinite bound the answer
                // can be NaN; without the finer facts the type is TYPE_NUMBER as before)
                const low = this.descendInput(node.low);
                const lowSource = low.asNumber();
                const high = this.descendInput(node.high);
                const source = `randomInt(runtime, ${lowSource}, ${high.asNumber()})`;
                if ((numberKinds(low) | numberKinds(high)) & numberFacts.INF && !this.target.runtime.pmNoNumberFacts) {
                    return new TypedInput(source, TYPE_NUMBER_NAN);
                }
                return new TypedInput(source, TYPE_NUMBER);
            }
            if (node.useFloats) {
                return new TypedInput(`randomFloat(runtime, ${this.descendInput(node.low).asNumber()}, ${this.descendInput(node.high).asNumber()})`, TYPE_NUMBER_NAN);
            }
            return new TypedInput(shared('operator_random', {FROM: this.descendInput(node.low).asUnknown(), TO: this.descendInput(node.high).asUnknown()}), TYPE_NUMBER_NAN);
        case 'op.round':
            return this.unaryNumber(node.value, v => shared('operator_round', {NUM: v}), TYPE_NUMBER, numberFacts.round);
        case 'op.sign':
            return this.unaryNumber(node.value, v => this.mathop('sign', v), TYPE_NUMBER, numberFacts.sign);
        case 'op.sin':
            // pm: optimizations allow us to use a premade list for sin values on integers
            if (this.isOptimized) {
                // Desktop fork (section 187): the input is worked out once
                return new TypedInput(`coreSin(runtime, ${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER_NAN);
            }
            return new TypedInput(this.mathop('sin', this.descendInput(node.value).asNumber()), TYPE_NUMBER_NAN);
        case 'op.sqrt':
            // Can be NaN: Math.sqrt(-1) (section 246: only when the input can be below 0)
            return this.unaryNumber(node.value, v => this.mathop('sqrt', v), TYPE_NUMBER_NAN, numberFacts.sqrt);
        case 'op.subtract':
            // Can be NaN: Infinity - Infinity (section 246: only when the inputs can be those)
            return this.binaryNumber(node, 'operator_subtract', numberFacts.subtract);
        case 'op.tan':
            // (section 246: the angle is reduced below 360 first, so only an infinite one gives NaN; sin and cos keep
            // their type: PI * a huge number is Infinity, whose sine is NaN)
            return this.unaryNumber(node.value, v => this.mathop('tan', v), TYPE_NUMBER_NAN, numberFacts.tan);
        case 'op.10^':
            return new TypedInput(this.mathop('10 ^', this.descendInput(node.value).asNumber()), TYPE_NUMBER);
        // Desktop fork (sections 274, 275): the "===" block and the modular comparison's "===": the values exactly as
        // the interpreter gives them to the block's function (a fixed "10" stays text)
        case 'op.strictEquals':
            return new TypedInput(shared('operator_strictEquals', {OPERAND1: this.rawValue(this.descendInput(node.left)), OPERAND2: this.rawValue(this.descendInput(node.right))}), TYPE_BOOLEAN);

        case 'sensing.answer':
            return new TypedInput(shared('sensing_answer', {}), TYPE_STRING);
        case 'sensing.date':
            return new TypedInput(shared('sensing_current', {}, 'date'), TYPE_NUMBER);
        case 'sensing.dayofweek':
            return new TypedInput(shared('sensing_current', {}, 'dayofweek'), TYPE_NUMBER);
        case 'sensing.distance':
            // TODO: on stages, this can be computed at compile time
            return new TypedInput(shared('sensing_distanceto', {DISTANCETOMENU: this.descendInput(node.target).asString()}), TYPE_NUMBER);
        case 'sensing.hour':
            return new TypedInput(shared('sensing_current', {}, 'hour'), TYPE_NUMBER);
        case 'sensing.minute':
            return new TypedInput(shared('sensing_current', {}, 'minute'), TYPE_NUMBER);
        case 'sensing.month':
            return new TypedInput(shared('sensing_current', {}, 'month'), TYPE_NUMBER);
        case 'sensing.of': {
            const object = this.descendInput(node.object).asString();
            const property = node.property;
            if (node.object.kind === 'constant') {
                const isStage = node.object.value === '_stage_';
                // Note that if target isn't a stage, we can't assume it exists
                const objectReference = isStage ? 'stage' : this.evaluateOnce(`runtime.getSpriteTargetByName(${object})`);
                if (property === 'volume') {
                    return new TypedInput(`(${objectReference} ? ${objectReference}.volume : 0)`, TYPE_NUMBER);
                }
                if (isStage) {
                    switch (property) {
                    case 'background #':
                        // fallthrough for scratch 1.0 compatibility
                    case 'backdrop #':
                        return new TypedInput(`(${objectReference}.currentCostume + 1)`, TYPE_NUMBER);
                    case 'backdrop name':
                        return new TypedInput(`${objectReference}.getCostumes()[${objectReference}.currentCostume].name`, TYPE_STRING);
                    }
                } else {
                    switch (property) {
                    case 'x position':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.x : 0)`, TYPE_NUMBER);
                    case 'y position':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.y : 0)`, TYPE_NUMBER);
                    case 'direction':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.direction : 0)`, TYPE_NUMBER);
                    case 'costume #':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.currentCostume + 1 : 0)`, TYPE_NUMBER);
                    case 'costume name':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.getCostumes()[${objectReference}.currentCostume].name : 0)`, TYPE_UNKNOWN);
                    case 'layer':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.getLayerOrder() : 0)`, TYPE_NUMBER);
                    case 'size':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.size : 0)`, TYPE_NUMBER);
                    }
                }
                const variableReference = this.evaluateOnce(`${objectReference} && ${objectReference}.lookupVariableByNameAndType("${sanitize(property)}", "", true)`);
                return new TypedInput(`(${variableReference} ? ${variableReference}.value : 0)`, TYPE_UNKNOWN);
            }
            return new TypedInput(`runtime.ext_scratch3_sensing.getAttributeOf({OBJECT: ${object}, PROPERTY: "${sanitize(property)}" })`, TYPE_UNKNOWN);
        }
        case 'sensing.second':
            return new TypedInput(shared('sensing_current', {}, 'second'), TYPE_NUMBER);
        case 'sensing.timestamp':
            return new TypedInput(shared('sensing_current', {}, 'timestamp'), TYPE_NUMBER);
        case 'sensing.touching':
            return new TypedInput(shared('sensing_touchingobject', {TOUCHINGOBJECTMENU: this.descendInput(node.object).asUnknown()}), TYPE_BOOLEAN);
        case 'sensing.year':
            return new TypedInput(shared('sensing_current', {}, 'year'), TYPE_NUMBER);

        case 'timer.get':
            return new TypedInput(shared('sensing_timer', {}), TYPE_NUMBER);
        // Desktop fork (section 371)
        case 'sensing.deltatime':
            return new TypedInput(shared('sensing_deltatime', {}), TYPE_NUMBER);
        case 'sensing.fps':
            return new TypedInput(shared('sensing_fps', {}), TYPE_NUMBER);

        case 'var.get':
            return this.descendVariable(node.variable);

        case 'procedures.call': {
            const procedureCode = node.code;
            const procedureVariant = node.variant;
            let source = '(';
            // Do not generate any code for empty procedures.
            const procedureData = this.ir.procedures[procedureVariant];
            if (procedureData.stack === null) return new TypedInput('""', TYPE_STRING);

            const yieldForRecursion = !this.isWarp && procedureCode === this.script.procedureCode;
            const yieldForHat = this.isInHat;
            if (yieldForRecursion || yieldForHat) {
                // Direct recursion yields.
                this.yieldNotWarp();
            }
            source += `${this.procedureCall(node, procedureData, true)})`;
            // (section 489) see procedureArguments: a branch may have ended the custom block
            if (this.isProcedure && this.hasBranches(node)) source = `branchValue${source}`;
            // Variable input types may have changes after a procedure call
            this.resetVariableInputs();
            return new TypedInput(source, TYPE_UNKNOWN);
        }

        case 'noop':
            console.warn('unexpected noop');
            return new TypedInput('""', TYPE_UNKNOWN);

        // Desktop fork (section 499): what was worked out before (quick-calls.js)
        case 'slot.get':
            return this.slotInputs[node.slot];

        case 'control.fromToIndex':
            return new TypedInput('(typeof _pmControlFromToIndex !== "undefined" ? _pmControlFromToIndex : 0)', TYPE_NUMBER)

        default:
            log.warn(`JS: Unknown input: ${node.kind}`, node);
            throw new Error(`JS: Unknown input: ${node.kind}`);
        }
    }

    /**
     * @param {*} node Stacked node to compile.
     */
    descendStackedBlock (node) {
        // Desktop fork (section 496): a loop that can pause gets its pauses outside of its rounds
        if (LOOP_KINDS.has(node.kind)) {
            if (this.pauseNest === null) {
                if (this.canPauseOutside(node)) {
                    this.descendPausingLoop(node);
                    return;
                }
            } else if (this.pauseNest.running === null && this.pauseNest.places.has(node)) {
                this.writePausingLoop(node, this.pauseNest.known.get(node) || {}, false);
                return;
            }
        }
        // Desktop fork (section 499)
        if (this.resumable !== null && this.pauseNest === null && this.writeResumable(node)) return;
        // Desktop fork (section 245): a loop that cannot pause keeps its variables in JavaScript locals
        if (this.loopLocals === null && LOOP_KINDS.has(node.kind)) {
            const variables = this.findLoopLocals(node);
            if (variables) {
                this.descendLoopWithLocals(node, variables);
                return;
            }
        }
        // check if we have extension js for this kind
        const extensionId = String(node.kind).split('.')[0];
        const blockId = String(node.kind).replace(extensionId + '.', '');
        if (JSGenerator.hasExtensionJs(extensionId) && JSGenerator.getExtensionJs(extensionId)[blockId]) {
            // this is an extension block that wants to be compiled
            const imports = JSGenerator.getExtensionImports();
            const jsFunc = JSGenerator.getExtensionJs(extensionId)[blockId];
            // add to source
            try {
                jsFunc(node, this, imports);
            } catch (err) {
                log.warn(extensionId + '_' + blockId, 'failed to compile JavaScript;', err);
            }
            return;
        }

        switch (node.kind) {
        case 'args.command':
            if (node.index !== -1) {
                let outputVariable = this.localVariables.next();
                this.source += `let ${outputVariable} = yield* (p${node.index} || function*(){})(thread, target, runtime, stage);\n`;
                this.source += `if (${outputVariable} !== undefined) { return ${outputVariable}; };\n`
            }
            break;

        case 'addons.call': {
            const inputs = this.descendInputRecord(node.arguments);
            const blockFunction = `runtime.getAddonBlock("${sanitize(node.code)}").callback`;
            const blockId = `"${sanitize(node.blockId)}"`;
            this.source += `yield* executeInCompatibilityLayer(${inputs}, ${blockFunction}, ${this.isWarp}, false, ${blockId});\n`;
            break;
        }
        case 'compat': {
            // If the last command in a loop returns a promise, immediately continue to the next iteration.
            // If you don't do this, the loop effectively yields twice per iteration and will run at half-speed.
            const isLastInLoop = this.isLastBlockInLoop();

            const blockType = node.blockType;
            if (node.direct) {
                // Desktop fork (section 130): an extension command called directly
                this.source += `${this.generateDirectExtensionCall(node, isLastInLoop, true)};\n`;
            } else if (blockType === BlockType.COMMAND || blockType === BlockType.HAT) {
                this.source += `${this.generateCompatibilityLayerCall(node, isLastInLoop)};\n`;
            } else if (blockType === BlockType.CONDITIONAL || blockType === BlockType.LOOP) {
                const branchVariable = this.localVariables.next();
                const label = "compatLoopLabel" + branchVariable;
                this.source += `const ${branchVariable} = createBranchInfo(${blockType === BlockType.LOOP});\n`;
                // Desktop fork (section 152): the block's own code or a direct call instead of the compatibility layer
                let call;
                if (node.branchCall === 'inline') {
                    call = this.generateBranchInline(node, branchVariable);
                } else if (node.branchCall === 'direct') {
                    const {object, directName} = this.generateDirectExtensionArguments(node);
                    if (this.target.runtime.pmNoCheapCall || this.target.runtime.pmNoCheapGuarded) {
                        call = `extensionAnswer = guardedExtensionCallBranch(${object}, ${directName}, ${this.isWarp}, "${sanitize(node.id)}", ${branchVariable}), extensionCallUnfinished ? (yield* finishExtensionCallBranch(${this.isWarp})) : extensionAnswer`;
                    } else {
                        // Desktop fork (section 191): the block's method is called here (generateGuardedCallHere)
                        const setup = `guardedExtensionCallBranchSetup(${object}, ${this.isWarp}, "${sanitize(node.id)}", ${branchVariable})`;
                        call = `${this.generateGuardedCallHere(node, directName, setup, branchVariable)} ? (yield* finishExtensionCallBranch(${this.isWarp})) : startedExtensionBranch(${branchVariable}, extensionAnswer)`;
                    }
                } else {
                    call = this.generateCompatibilityLayerCall(node, false, branchVariable);
                }
                this.source += `${label}: while (${branchVariable}.branch = +(${call})) {\n`;
                this.source += `switch (${branchVariable}.branch) {\n`;
                this.compatBranchInfo = { node, branchVar: branchVariable, label };
                for (let i = 0; i < node.substacks.length; i++) {
                    this.source += `case ${i + 1}: {\n`;
                    this.descendStack(node.substacks[i], new Frame(false));
                    this.source += `break;\n`;
                    this.source += `}\n`; // close case
                }
                this.source += '}\n'; // close switch
                // (the inline code never adds an end function)
                if (node.branchCall !== 'inline') {
                    this.source += `if (${branchVariable}.onEnd[0]) yield ${branchVariable}.onEnd.shift()(${branchVariable});\n`;
                }
                this.source += `if (!${branchVariable}.isLoop) break;\n`;
                this.yieldLoop();
                this.source += '}\n'; // close while
                this.compatBranchInfo = undefined;
            } else {
                throw new Error(`Unknown block type: ${blockType}`);
            }

            // (a plain call, section 132, never waits for a promise)
            if (isLastInLoop && !node.plain) {
                this.source += 'if (hasResumedFromPromise) {hasResumedFromPromise = false;continue;}\n';
            }
            // Desktop fork (section 151): the block may have set any variable
            this.resetVariableInputs();
            break;
        }
        case 'procedures.set':
            const val = this.descendInput(node.val);
            const i = node.param.index;
            if (i !== undefined) this.source += `p${i} = ${val.asSafe()};\n`;
            break;
        case 'control.createClone':
            this.source += shared('control_create_clone_of', {CLONE_OPTION: this.descendInput(node.target).asString()});
            break;
        case 'control.deleteClone':
            this.source += 'if (!target.isOriginal) {\n';
            this.source += '  runtime.disposeTarget(target);\n';
            this.source += '  runtime.stopForTarget(target);\n';
            this.retire();
            this.source += '}\n';
            break;
        case 'control.for': {
            const place = this.pausePlace(node);
            const index = place ? place.counter : this.localVariables.next();
            // (section 496: the outermost loop goes on where it was)
            if (!place) this.source += `var ${index} = 0; `;
            else if (this.pauseNest.running !== node) this.source += `${index} = 0; `;
            // (section 242: descendLoopWithTypes; without "head" as before)
            this.descendLoopWithTypes(node, head => {
                if (head) this.restoreKnownVariables(head);
                else this.resetVariableInputs();
                this.source += `while (${index} < ${this.descendInput(node.count).asNumber()}) { `;
                const exit = head ? this.knownVariables() : null;
                this.source += `${index}++; `;
                this.source += `${this.variableSource(node.variable)} = ${index};\n`;
                let start = null;
                if (head) {
                    // the loop writes its own variable: a number in every round
                    // (section 246: counted up from 1)
                    this.descendVariable(node.variable).setInput(this.numberInput(index, TYPE_NUMBER, numberFacts.PINT));
                    start = this.knownVariables();
                }
                const end = this.descendStack(node.do, new Frame(true, 'control.for'), start);
                this.storeLoopLocals(node);
                this.endLoopRound(place);
                this.source += '}\n';
                return {end, exit};
            });
            break;
        }
        case 'control.switch': {
            // Desktop fork (section 279): the switch has a label, so "stop checking" inside a loop in a branch
            // leaves the check (a plain "break" left that loop), and "escape loop" in a check in a loop leaves
            // the loop (a plain "break" left only the check): it sets a flag, leaves the outermost check since
            // the loop, and the loop is left right after that check.
            const label = this.localVariables.next();
            const outerLabel = this.pmSwitchLabel;
            const outerInfo = this.pmLoopSwitch;
            const info = outerInfo || {label, flag: null};
            this.pmSwitchLabel = label;
            this.pmLoopSwitch = info;
            this.source += `${label}: switch (${this.descendInput(node.test).asString()}) {\n`;
            this.descendStack(node.conditions, new Frame(false, 'control.switch'));
            // only add the else branch if it won't be empty
            // this makes scripts have a bit less useless noise in them
            if (node.default.length) {
                this.source += `default:\n`;
                // (section 279: "stop checking" also works in the "otherwise" branch)
                const frame = new Frame(false, 'control.switch');
                frame.assignData({
                    containedByCase: true
                });
                this.descendStack(node.default, frame);
            }
            this.source += `}\n`;
            this.pmSwitchLabel = outerLabel;
            this.pmLoopSwitch = outerInfo;
            if (!outerInfo && info.flag) this.source += `if (${info.flag}) { ${info.flag} = false; break; }\n`;
            break;
        }
        case 'control.case':
            if (this.currentFrame.parent !== 'control.switch') {
                this.source += `throw 'All "is" blocks must be inside of a "check" block.';\n`;
                break;
            }
            this.source += `case ${this.descendInput(node.condition).asString()}:\n`;
            // Desktop fork (section 279): a branch of the modular block that also runs the next one keeps its
            // blocks and has no "break" (the single "is, also run next" block has no blocks inside)
            if (!node.runsNext || node.code.length) {
                const frame = new Frame(false, 'control.case');
                frame.assignData({
                    containedByCase: true
                });
                this.descendStack(node.code, frame);
                if (!node.runsNext) this.source += `break ${this.pmSwitchLabel};\n`;
            }
            break;
        case 'control.allAtOnce': {
            const ooldWarp = this.isWarp;
            this.isWarp = true;
            this.descendStack(node.code, new Frame(false, 'control.allAtOnce'));
            this.isWarp = ooldWarp;
            break;
        }
        case 'control.exitCase':
            if (!this.currentFrame.importantData.containedByCase || !this.pmSwitchLabel) {
                this.source += `throw 'All "stop checking" blocks must be inside of an "is" or "otherwise" branch.';\n`;
                break;
            }
            this.source += `break ${this.pmSwitchLabel};\n`;
            break;
        case 'control.exitLoop': {
            const inLoop = this.currentFrame.importantData.containedByLoop;
            // Desktop fork (section 279): in a check inside the loop, see 'control.switch'
            const inSwitch = inLoop ? this.pmLoopSwitch : null;
            if (inSwitch) {
                if (!inSwitch.flag) inSwitch.flag = this.localVariables.next();
                this.source += `var ${inSwitch.flag} = true; break ${inSwitch.label};\n`;
            } else if (inLoop) this.source += `break;\n`;
            else {
                // this could be an uncompiled loop block
                if (this.compatBranchInfo) {
                    this.source += `break ${this.compatBranchInfo.label};\n`;
                } else {
                    this.source += `yield* executeInCompatibilityLayer({}, runtime.getOpcodeFunction("control_exitLoop"), false, false, "${node.id}", null);\n`;
                }
            }
            break;
        }
        case 'control.continueLoop': {
            const inLoop = this.currentFrame.importantData.containedByLoop;
            // Desktop fork (section 211): "continue loop" ends the round early, so it pauses where the loop pauses at
            // the end of each round (not in warp mode). Skipping that pause froze the app when it ran every round.
            if (inLoop) {
                this.pmYieldBeforeContinue();
                this.source += `continue;\n`;
            } else {
                // this could be an uncompiled loop block
                if (this.compatBranchInfo) {
                    this.source += `if (${this.compatBranchInfo.branchVar}.isLoop) {\n`;
                    this.yieldLoop();
                    this.source += `}\n`;
                    this.source += `continue ${this.compatBranchInfo.label};\n`;
                } else {
                    // Desktop fork (section 416): its own message (it used "escape loop"'s through control_exitLoop)
                    this.source += `throw 'All "continue loop" blocks must be inside of a looping block.';\n`;
                }
            }
            break;
        }
        case 'control.if': {
            const keeps = this.plainSetupStatementKeeps;
            const condition = this.descendInput(node.condition).asBoolean();
            // Desktop fork (section 496): finishing a round after a pause in one of the branches goes on in that branch
            const place = this.pauseNest !== null && this.pauseNest.running === null ? this.pauseNest.places.get(node) : null;
            // (section 499) and so does a custom block
            const entered = this.pauseNest === null && this.resumable !== null && this.resumable.rest ?
                this.resumable.places.get(node) : null;
            if (entered) this.source += `if (enter === 0 ? ${condition} : enter <= ${entered.trueLast}) {\n`;
            else this.source += place ?
                `if (resume === 0 ? ${condition} : resume <= ${place.trueLast}) {\n` : `if (${condition}) {\n`;
            // Desktop fork (section 241): each branch starts with what is known about the variables after the
            // condition, and after the "if" what both branches agree on is kept (no "else": the branch and the
            // state after the condition). Anything in a branch that makes the types unknown (a pause, a loop, a
            // custom block, ...) empties what is known there as it does anywhere else.
            // runtime.pmNoIfElseTypes = true switches it off (tests only): nothing known at both points, as before.
            const known = this.target.runtime.pmNoIfElseTypes ? null : this.knownVariables();
            // Desktop fork (section 183): the condition always runs; whichever branch runs (or none) leaves the setup
            // as the condition left it, when all of this "if" keeps it (keepsPlainSetup)
            const kept = keeps && (this.plainSetupKept || this.plainSetupDone);
            this.plainSetupKept = kept;
            this.plainSetupInherit = keeps;
            const knownTrue = this.descendStack(node.whenTrue, new Frame(false, 'control.if'), known);
            let knownFalse = known;
            // only add the else branch if it won't be empty
            // this makes scripts have a bit less useless noise in them
            if (node.whenFalse.length) {
                this.source += `} else {\n`;
                this.plainSetupKept = kept;
                this.plainSetupInherit = keeps;
                knownFalse = this.descendStack(node.whenFalse, new Frame(false, 'control.if'), known);
            }
            this.source += `}\n`;
            if (known) this.restoreKnownVariables(joinKnownVariables(knownTrue, knownFalse));
            this.plainSetupKept = kept;
            this.plainSetupDone = false;
            break;
        }
        case 'control.trycatch':
            this.source += `try {\n`;
            this.descendStack(node.try, new Frame(false, 'control.trycatch'));
            const error = this.localVariables.next();
            this.source += `} catch (${error}) {\n`;
            // Desktop fork (section 253): a custom block that ended the script (JSGenerator.retire) is not an error
            this.source += `if (${error} === globalState.pmRetired) throw ${error};\n`;
            this.source += `runtime.ext_scratch3_control._error = String(${error});\n`;
            // Desktop fork (section 360): an error inside a wait's condition leaves that wait
            this.source += 'thread.pmWait = false;\n';
            this.descendStack(node.catch, new Frame(false, 'control.trycatch'));
            this.source += `}\n`;
            break;
        case 'control.throwError': {
            const error = this.descendInput(node.error).asString();
            // Desktop fork (section 365): thread.stack[0] names the block an error comes from (an extension block's
            // call sets it too, CompatibilityLayerBlockUtility.init), set after the message, which may call one
            this.source += `{\nconst pmThrown = ${error};\nthread.stack[0] = "${sanitize(node.id)}";\nthrow pmThrown;\n}\n`;
            break;
        }
        case 'control.repeat': {
            const place = this.pausePlace(node);
            const i = place ? place.counter : this.localVariables.next();
            const times = this.descendInput(node.times);
            // (section 496: the outermost loop's number of rounds was worked out before this)
            const least = place && this.pauseNest.running === node ? place.least : leastRounds(times);
            // (section 496: the outermost loop goes on where it was)
            const start = place && this.pauseNest.running === node ? '' :
                `${place ? '' : 'var '}${i} = ${times.asNumber()}`;
            if (place && !place.inner) {
                this.writeBatches(node, place, start, least);
                break;
            }
            this.source += `for (${start}; ${i} ${least}; ${i}--) {\n`;
            // (section 242: descendLoopWithTypes; without "head" as before)
            this.descendLoopWithTypes(node, head => {
                const end = this.descendStack(node.do, new Frame(true, 'control.repeat'), head);
                this.storeLoopLocals(node);
                this.endLoopRound(place);
                this.source += `}\n`;
                return {end, exit: head};
            });
            break;
        }
        case 'control.repeatForSeconds': {
            const duration = this.localVariables.next();
            this.source += `thread.timer2 = timer();\n`;
            this.source += `var ${duration} = Math.max(0, 1000 * ${this.descendInput(node.times).asNumber()});\n`;
            this.requestRedraw();
            this.source += `while (thread.timer2.timeElapsed() < ${duration}) {\n`;
            this.descendStack(node.do, new Frame(true, 'control.repeatForSeconds'));
            this.yieldLoop();
            this.source += `}\n`;
            this.source += 'thread.timer2 = null;\n';
            break;
        }
        case 'control.stopAll':
            this.source += 'runtime.stopAll();\n';
            this.retire();
            break;
        case 'control.stopOthers':
            this.source += 'runtime.stopForTarget(target, thread);\n';
            break;
        case 'control.stopScript':
            // (section 245) the variables kept in locals go back first
            this.source += this.loopLocalsStore;
            this.storeStuckCounter();
            this.leaveScript('""');
            break;
        case 'control.wait': {
            const duration = this.localVariables.next();
            this.source += `thread.timer = timer();\n`;
            this.source += `var ${duration} = Math.max(0, 1000 * ${this.descendInput(node.seconds).asNumber()});\n`;
            this.requestRedraw();
            // Desktop fork (section 360): marked as waiting for the editor's activity display
            this.source += 'thread.pmWait = true;\n';
            // always yield at least once, even on 0 second durations
            this.yieldNotWarp();
            this.source += `while (thread.timer.timeElapsed() < ${duration}) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += '}\n';
            this.source += 'thread.timer = null;\n';
            this.source += 'thread.pmWait = false;\n';
            break;
        }
        case 'control.waitTick': {
            this.yieldNotWarp();
            break;
        }
        case 'control.waitUntil': {
            this.resetVariableInputs();
            // Desktop fork (section 360): marked as waiting for the editor's activity display
            this.source += 'thread.pmWait = true;\n';
            this.source += `while (!${this.descendInput(node.condition).asBoolean()}) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += `}\n`;
            this.source += 'thread.pmWait = false;\n';
            break;
        }
        case 'control.waitOrUntil': {
            const duration = this.localVariables.next();
            const condition = this.descendInput(node.condition).asBoolean();
            this.source += `thread.timer = timer();\n`;
            this.source += `var ${duration} = Math.max(0, 1000 * ${this.descendInput(node.seconds).asNumber()});\n`;
            this.requestRedraw();
            // Desktop fork (section 360): marked as waiting for the editor's activity display
            this.source += 'thread.pmWait = true;\n';
            // always yield at least once, even on 0 second durations
            this.yieldNotWarp();
            this.source += `while ((thread.timer.timeElapsed() < ${duration}) && (!(${condition}))) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += '}\n';
            this.source += 'thread.timer = null;\n';
            this.source += 'thread.pmWait = false;\n';
            break;
        }
        case 'control.while': {
            // (section 242: descendLoopWithTypes; without "head" as before)
            this.descendLoopWithTypes(node, head => {
                if (head) this.restoreKnownVariables(head);
                else this.resetVariableInputs();
                this.source += `while (${this.descendInput(node.condition).asBoolean()}) {\n`;
                // the condition runs before every round and once more when the loop ends
                const exit = head ? this.knownVariables() : null;
                const loopFrame = new Frame(true, 'control.while');
                // Desktop fork (section 211): how this loop pauses at the end of a round, for "continue loop"
                loopFrame.pmStuckCheck = !!node.warpTimer;
                const end = this.descendStack(node.do, loopFrame, exit);
                this.storeLoopLocals(node);
                if (node.warpTimer && this.pauseNest === null) {
                    this.yieldStuckOrNotWarp();
                } else {
                    this.endLoopRound(this.pausePlace(node));
                }
                this.source += `}\n`;
                return {end, exit};
            });
            break;
        }
        case 'control.fromTo': {
            this.resetVariableInputs();
            const from = this.localVariables.next();
            const to = this.localVariables.next();
            const index = this.localVariables.next();
            this.source += `var ${from} = ${this.descendInput(node.from).asNumber()};\n`;
            this.source += `var ${to} = ${this.descendInput(node.to).asNumber()};\n`;
            this.source += `for (var ${index} = ${from}; ${index} <= ${to}; ${index}++) {\n`;
            this.source += `let _pmControlFromToIndex = ${index};\n`;
            this.descendStack(node.do, new Frame(true, 'control.fromTo'));
            this.yieldLoop();
            this.source += '}\n';
            break;
        }
        case 'control.runAsSprite':
            const stage = 'runtime.getTargetForStage()';
            const sprite = this.descendInput(node.sprite).asString();
            const isStage = sprite === '"_stage_"';

            // save the original target
            const originalTarget = this.localVariables.next();
            this.source += `const ${originalTarget} = target;\n`;
            // pm: unknown behavior may appear so lets use try catch
            this.source += `try {\n`;
            // set target
            const evaluatedName = this.localVariables.next()
            this.source += `var ${evaluatedName} = ${sprite};\n`
            const targetSprite = isStage ? stage : `runtime.getSpriteTargetByName(${evaluatedName}) || runtime.getTargetById(${evaluatedName})`;
            this.source += `const target = (${targetSprite});\n`;
            // only run if target is found
            this.source += `if (target) {\n`;
            // set thread target (for compat blocks)
            this.source += `thread.target = target;\n`;
            // tell thread we are spoofing (for custom blocks)
            // we could already be spoofing tho so save that first
            const alreadySpoofing = this.localVariables.next();
            const alreadySpoofTarget = this.localVariables.next();
            this.source += `var ${alreadySpoofing} = thread.spoofing;\n`;
            this.source += `var ${alreadySpoofTarget} = thread.spoofTarget;\n`;

            this.source += `thread.spoofing = true;\n`;
            this.source += `thread.spoofTarget = target;\n`;

            // descendle stackle
            this.descendStack(node.substack, new Frame(false, 'control.runAsSprite'));

            // undo thread target & spoofing change
            this.source += `thread.target = ${originalTarget};\n`;
            this.source += `thread.spoofing = ${alreadySpoofing};\n`;
            this.source += `thread.spoofTarget = ${alreadySpoofTarget};\n`;

            this.source += `}\n`;
            // Desktop fork (section 253): a custom block that ended the script (JSGenerator.retire) is passed on
            // after the target is put back
            this.source += `} catch (e) {\nif (e !== globalState.pmRetired) console.log('as sprite function failed;', e);\n`;

            // same as last undo
            this.source += `thread.target = ${originalTarget};\n`;
            this.source += `thread.spoofing = ${alreadySpoofing};\n`;
            this.source += `thread.spoofTarget = ${alreadySpoofTarget};\n`;
            this.source += `if (e === globalState.pmRetired) throw e;\n`;

            this.source += `}\n`;
            break;
        case 'hat.edge':
            this.isInHat = true;
            this.source += '{\n';
            // For exact Scratch parity, evaluate the input before checking old edge state.
            // Can matter if the input is not instantly evaluated.
            this.source += `const resolvedValue = ${this.descendInput(node.condition).asBoolean()};\n`;
            this.source += `const id = "${sanitize(node.id)}";\n`;
            this.source += 'const hasOldEdgeValue = target.hasEdgeActivatedValue(id);\n';
            this.source += `const oldEdgeValue = target.updateEdgeActivatedValue(id, resolvedValue);\n`;
            this.source += `const edgeWasActivated = hasOldEdgeValue ? (!oldEdgeValue && resolvedValue) : resolvedValue;\n`;
            this.source += `if (!edgeWasActivated) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.source += '}\n';
            this.isInHat = false;
            break;
        case 'hat.predicate':
            this.isInHat = true;
            this.source += `if (!${this.descendInput(node.condition).asBoolean()}) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.isInHat = false;
            break;
        case 'event.broadcast': {
            const msgName = this.descendInput(node.broadcast).asString();
            this.source += `var broadcastVar = runtime.getTargetForStage().lookupBroadcastMsg("", ${msgName});\n`;
            this.source += `if (broadcastVar) broadcastVar.isSent = true;\n`;
            this.source += `startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${msgName} });\n`;
            this.resetVariableInputs();
            break;
        }
        case 'event.broadcastAndWait': {
            const msgName = this.descendInput(node.broadcast).asString();
            this.source += `var broadcastVar = runtime.getTargetForStage().lookupBroadcastMsg("", ${msgName});\n`;
            this.source += `if (broadcastVar) broadcastVar.isSent = true;\n`;
            // Desktop fork (section 360): marked as waiting for the editor's activity display
            this.source += 'thread.pmWait = true;\n';
            this.source += `yield* waitThreads(startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${msgName} }));\n`;
            this.source += 'thread.pmWait = false;\n';
            this.yielded();
            break;
        }
        case 'list.forEach': {
            const list = this.listItems(node.list);
            const set = this.descendVariable(node.variable);
            const to = node.num ? 'index + 1' : 'value';
            this.source +=
            `for (let index = 0; index < ${list}.length; index++) {` +
                `const value = ${list}[index];\n` +
                `${set.source} = ${to};\n`;
            this.descendStack(node.do, new Frame(true, 'list.forEach'));
            this.source += `};\n`;
            break;
        }
        case 'list.add': {
            const list = this.referenceVariable(node.list);
            const item = this.valueFirst(node.item, this.descendInput(node.item).asSafe());
            this.source += shared('data_addtolist', {ITEMS: this.listItems(node.list), ITEM: item, LIST: list});
            break;
        }
        case 'list.delete': {
            const list = this.referenceVariable(node.list);
            const index = this.descendInput(node.index);
            if (index instanceof ConstantInput) {
                if (index.constantValue === 'last') {
                    this.source += `${this.listItems(node.list)}.pop();\n`;
                    this.source += this.listChanged(node.list);
                    this.source += `${list}._monitorUpToDate = false;\n`;
                    break;
                }
                if (+index.constantValue === 1) {
                    this.source += `${this.listItems(node.list)}.shift();\n`;
                    this.source += this.listChanged(node.list);
                    this.source += `${list}._monitorUpToDate = false;\n`;
                    break;
                }
                // do not need a special case for all as that is handled in IR generation (list.deleteAll)
            }
            this.source += shared('data_deleteoflist', {LIST: list, INDEX: index.asUnknown()});
            break;
        }
        case 'list.deleteAll':
            this.source += this.listSetItems(node.list, '[]');
            break;
        case 'list.shift': {
            // Desktop fork (section 481): "delete first [N] items of [list]": nothing for 0, a negative number or
            // NaN (before, a negative number kept only the last items: slice(-n))
            const list = this.referenceVariable(node.list);
            const count = this.localVariables.next();
            this.source += `var ${count} = ${this.descendInput(node.index).asNumber()};\n`;
            this.source += `if (${count} > 0) {\n`;
            this.source += this.listSetItems(node.list, `${this.listItems(node.list)}.slice(${count})`);
            this.source += `${list}._monitorUpToDate = false;\n`;
            this.source += '}\n';
            break;
        }
        case 'list.hide':
            this.source += shared('data_hidelist', {ID: `"${sanitize(node.list.id)}"`});
            break;
        case 'list.insert': {
            const list = this.referenceVariable(node.list);
            const index = this.descendInput(node.index);
            if (index instanceof ConstantInput && +index.constantValue === 1) {
                const first = this.valueFirst(node.item, this.descendInput(node.item).asSafe());
                this.source += `${this.listItems(node.list)}.unshift(${first});\n`;
                this.source += this.listChanged(node.list);
                this.source += `${list}._monitorUpToDate = false;\n`;
                break;
            }
            this.source += shared('data_insertatlist', {LIST: list, INDEX: index.asUnknown(), ITEM: this.descendInput(node.item).asSafe()});
            break;
        }
        case 'list.replace':
            this.source += shared('data_replaceitemoflist', {LIST: this.referenceVariable(node.list), INDEX: this.descendInput(node.index).asUnknown(), ITEM: this.descendInput(node.item).asSafe()});
            break;
        case 'list.show':
            this.source += shared('data_showlist', {ID: `"${sanitize(node.list.id)}"`});
            break;

        case 'list.filter':
            const filterOutput = this.localVariables.next();
            this.source += `var ${filterOutput} = [];\n`
            const cloneList = this.localVariables.next();
            this.source += `var ${cloneList} = [...${this.listItems(node.list)}];\n`
            this.source += `thread._listFilterItem ??= [];\n`;
            this.source += `thread._listFilterIndex ??= [];\n`;
            this.source += `thread._listFilterItem.push("");\n`;
            this.source += `thread._listFilterIndex.push(0);\n`;
            let lastIndex = `thread._listFilterIndex[thread._listFilterIndex.length-1]`
            let lastItem = `thread._listFilterItem[thread._listFilterItem.length-1]`
            this.source += `for (${lastIndex} = 1; ${lastIndex} <= ${cloneList}.length; ${lastIndex}++) {\n`
            this.source += `    ${lastItem} = ${cloneList}[${lastIndex} - 1];\n`;
            this.source += `    if (${this.descendInput(node.bool).asBoolean()}) ${filterOutput}.push(${lastItem});\n`;
            this.source += `};\n`;
            this.source += this.listSetItems(node.list, filterOutput);
            this.source += `thread._listFilterItem.pop();\n`;
            this.source += `thread._listFilterIndex.pop();\n`;
            break;

        case 'looks.backwardLayers':
        case 'looks.forwardLayers':
            if (!this.target.isStage) {
                this.source += shared('looks_goforwardbackwardlayers', {NUM: this.descendInput(node.layers).asNumber()}, node.kind === 'looks.forwardLayers' ? 'forward' : null);
            }
            break;
        case 'looks.clearEffects':
            this.source += shared('looks_cleargraphiceffects', {});
            break;
        case 'looks.changeEffect':
            if (this.target.effects.hasOwnProperty(node.effect)) {
                this.source += shared('looks_changeeffectby', {CHANGE: this.descendInput(node.value).asNumber(), EFFECT: `"${sanitize(node.effect)}"`});
            }
            break;
        case 'looks.changeSize': {
            const size = this.valueFirst(node.size, this.descendInput(node.size).asNumber());
            this.source += shared('looks_changesizeby', {CHANGE: size});
            break;
        }
        case 'looks.goToBack':
        case 'looks.goToFront':
            if (!this.target.isStage) {
                this.source += shared('looks_gotofrontback', {}, node.kind === 'looks.goToFront' ? 'front' : null);
            }
            break;
        case 'looks.targetFront':
        case 'looks.targetBack':
            if (!this.target.isStage) {
                const VISIBLE_OPTION = this.descendInput(node.layers).asString();
                const other = this.localVariables.next();
                const otherLayer = this.localVariables.next();
                const myLayer = this.localVariables.next();
                this.source += shared('looks_goTargetLayer', {VISIBLE_OPTION, other, otherLayer, myLayer}, node.kind === 'looks.targetFront' ? 'infront' : null);
            }
            break;
        case 'looks.hide':
            this.source += shared('looks_hide', {});
            break;
        case 'looks.nextBackdrop':
            this.source += shared('looks_nextbackdrop', {});
            break;
        case 'looks.nextCostume':
            this.source += shared('looks_nextcostume', {});
            break;
        case 'looks.setEffect':
            if (this.target.effects.hasOwnProperty(node.effect)) {
                this.source += shared('looks_seteffectto', {VALUE: this.descendInput(node.value).asNumber(), EFFECT: `"${sanitize(node.effect)}"`});
            }
            break;
        case 'looks.setSize':
            this.source += shared('looks_setsizeto', {SIZE: this.descendInput(node.size).asNumber()});
            break;
        case 'looks.setTintColor':
            this.source += `runtime.ext_scratch3_looks.setTintColor({ color: ${this.descendInput(node.color).asColor()} }, { target: target });\n`;
            break;
        case 'looks.show':
            this.source += shared('looks_show', {});
            break;
        case 'looks.switchBackdrop':
            this.source += shared('looks_switchbackdropto', {BACKDROP: this.descendInput(node.backdrop).asSafe()});
            break;
        case 'looks.switchCostume':
            this.source += shared('looks_switchcostumeto', {COSTUME: this.descendInput(node.costume).asSafe()});
            break;

        // Desktop fork (section 138): core commands that used the compatibility layer (irgen.js
        // descendCoreInlineStack), written as their functions in src/blocks are: inputs first, in the block's order.
        case 'looks.setStretch':
            this.source += shared('looks_setStretch', {X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;
        case 'looks.changeStretch': {
            const x = this.localVariables.next();
            const y = this.localVariables.next();
            const stretch = this.localVariables.next();
            this.source += shared('looks_changeStretch', {x, y, stretch, X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;
        }
        case 'motion.changeXY': {
            const dx = this.localVariables.next();
            const dy = this.localVariables.next();
            this.source += shared('motion_changebyxy', {dx, dy, DX: this.exactNumber(this.descendInput(node.dx)), DY: this.exactNumber(this.descendInput(node.dy))});
            break;
        }
        case 'motion.pointTowardsXY': {
            const x = this.localVariables.next();
            const y = this.localVariables.next();
            this.source += shared('motion_pointtowardsxy', {x, y, X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;
        }
        case 'motion.turnAround':
            this.source += shared(node.right ? 'motion_turnrightaroundxy' : 'motion_turnleftaroundxy', {DEGREES: this.exactNumber(this.descendInput(node.degrees)), X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;
        case 'list.reverse': {
            const list = this.referenceVariable(node.list);
            this.source += shared('data_reverselist', {ITEMS: this.listItems(node.list), CHANGED: this.listChanged(node.list), LIST: list});
            break;
        }
        // Desktop fork (section 184)
        case 'motion.goTo':
            this.source += shared('motion_goto', {TO: this.rawValue(this.descendInput(node.to))});
            break;
        case 'motion.pointTowards':
            this.source += shared('motion_pointtowards', {TOWARDS: this.rawValue(this.descendInput(node.towards))});
            break;
        case 'motion.xyBounce':
            this.source += `runtime.ext_scratch3_motion.ifOnXYBounce({X: ${this.rawValue(this.descendInput(node.x))}, Y: ${this.rawValue(this.descendInput(node.y))}}, {target});\n`;
            break;
        case 'looks.setLayer':
            this.source += shared('looks_layersSetLayer', {NUM: this.exactNumber(this.descendInput(node.layer))});
            break;
        case 'looks.showOrHide':
            this.source += shared(node.show ? 'looks_changeVisibilityOfSpriteShow' : 'looks_changeVisibilityOfSpriteHide', {VISIBLE_OPTION: this.rawValue(this.descendInput(node.option))});
            break;
        // Desktop fork (section 185)
        case 'sensing.setDragMode':
            this.source += shared('sensing_setdragmode', {}, node.draggable ? 'draggable' : null);
            break;
        case 'coreCall':
            this.source += `${this.coreDirectCallSource(node)};\n`;
            this.resetVariableInputs();
            break;

        // Desktop fork (section 140): Operators, Motion and Sensing Expansion commands (irgen.js
        // descendExpansionInlineStack); section 294: from the shared definitions.
        case 'pmInline.stepTowards':
            this.source += shared('pmMotionExpansion_steptowards', {STEPS: this.exactNumber(this.descendInput(node.steps)), X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;
        case 'pmInline.tweenTowards':
            this.source += shared('pmMotionExpansion_tweentowards', {PERCENT: this.exactNumber(this.descendInput(node.percent)), X: this.exactNumber(this.descendInput(node.x)), Y: this.exactNumber(this.descendInput(node.y))});
            break;

        // Desktop fork (section 149): the list commands of Variables & Lists (irgen.js descendDataInline), as the
        // extension's functions are (section 304: their shared definitions, src/blocks/shared/ext-lookups.js).
        case 'qxsck.clear': {
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, LIST: v.name});
            break;
        }
        case 'qxsck.deleteOf': {
            const index = this.exactString(this.descendInput(node.index));
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, INDEX: index, LIST: v.name});
            break;
        }
        case 'qxsck.add': {
            const value = this.exactString(this.descendInput(node.value));
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, VALUE: value, LIST: v.name});
            break;
        }
        case 'qxsck.replace': {
            const index = this.exactString(this.descendInput(node.index));
            const v = this.dataName(node, node.name, 'SITE');
            const value = this.exactString(this.descendInput(node.value));
            this.source += shared(node.opcode, {SITE: v.site, INDEX: index, LIST: v.name, VALUE: value});
            break;
        }
        case 'qxsck.copy': {
            const v1 = this.dataName(node, node.name1, 'SITE1');
            const v2 = this.dataName(node, node.name2, 'SITE2');
            this.source += shared(node.opcode, {SITE1: v1.site, SITE2: v2.site, LIST1: v1.name, LIST2: v2.name});
            break;
        }
        case 'lms.deleteItems': {
            const num1 = this.exactNumber(this.descendInput(node.num1));
            const num2 = this.exactNumber(this.descendInput(node.num2));
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, NUM1: num1, NUM2: num2, LIST: v.name});
            break;
        }
        case 'lms.deleteAll': {
            const item = this.exactString(this.descendInput(node.item));
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, ITEM: item, LIST: v.name});
            break;
        }
        case 'lms.replaceAll': {
            const item1 = this.exactString(this.descendInput(node.item1));
            const item2 = this.exactString(this.descendInput(node.item2));
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, ITEM1: item1, ITEM2: item2, LIST: v.name});
            break;
        }
        case 'lms.repeat': {
            const v1 = this.dataName(node, node.name1, 'SITE1');
            const num = this.exactNumber(this.descendInput(node.num));
            const v2 = this.dataName(node, node.name2, 'SITE2');
            this.source += shared(node.opcode, {SITE1: v1.site, SITE2: v2.site, LIST1: v1.name, NUM: num, LIST2: v2.name});
            break;
        }
        case 'lms.order': {
            const v = this.dataName(node, node.name, 'SITE');
            this.source += shared(node.opcode, {SITE: v.site, LIST: v.name, ORDER: `"${sanitize(node.order)}"`});
            break;
        }
        case 'lms.concat': {
            const v1 = this.dataName(node, node.name1, 'SITE1');
            const v2 = this.dataName(node, node.name2, 'SITE2');
            this.source += shared(node.opcode, {SITE1: v1.site, SITE2: v2.site, LIST1: v1.name, LIST2: v2.name});
            break;
        }
        // Desktop fork (section 198)
        case 'clones.mainSet':
            this.source += shared(node.opcode, {SITE: this.cloneSite(node, 'SITE', node.id), INPUTB: this.exactString(this.descendInput(node.value))});
            break;
        case 'clones.set':
            this.source += shared(node.opcode, {EDIT: this.cloneSite(node, 'EDIT', node.id), INPUTB: this.exactString(this.descendInput(node.value)),
                CHECK: this.cloneSite(node, 'CHECK', node.check), INPUTD: this.exactString(this.descendInput(node.expected))});
            break;
        // Desktop fork (section 196)
        case 'search.varSet':
            this.source += shared(node.opcode, {SITE: this.sharedSite(node, 'SITE', {name: node.name}), STRING: this.searchArgument(node.opcode, node.valueName, node.value)});
            // Desktop fork (extension merges; section 151): the variable it set may hold another type now (as the merged
            // "Variable and list" set did)
            this.forgetVariablesNamed(node.name);
            break;
        case 'search.varSwap':
            this.source += shared(node.opcode, {SITE1: this.sharedSite(node, 'SITE1', {name: node.name1}), SITE2: this.sharedSite(node, 'SITE2', {name: node.name2})});
            this.forgetVariablesNamed(node.name1);
            this.forgetVariablesNamed(node.name2);
            break;
        case 'search.timerAdd':
            this.source += shared(node.opcode, {SITE: this.timerSite(node), TIME: this.exactNumber(this.descendInput(node.time)), UNITS: `${node.units}`});
            break;
        case 'search.timerDo':
            this.source += shared(node.opcode, {SITE: this.timerSite(node)});
            break;

        case 'motion.changeX': {
            const dx = this.valueFirst(node.dx, this.descendInput(node.dx).asNumber());
            this.source += shared('motion_changexby', {DX: dx});
            break;
        }
        case 'motion.changeY': {
            const dy = this.valueFirst(node.dy, this.descendInput(node.dy).asNumber());
            this.source += shared('motion_changeyby', {DY: dy});
            break;
        }
        case 'motion.ifOnEdgeBounce':
            this.source += `runtime.ext_scratch3_motion._ifOnEdgeBounce(target);\n`;
            break;
        case 'motion.setDirection':
            this.source += shared('motion_pointindirection', {DIRECTION: this.descendInput(node.direction).asNumber()});
            break;
        case 'motion.setRotationStyle':
            this.source += shared('motion_setrotationstyle', {STYLE: `"${sanitize(node.style)}"`});
            break;
        case 'motion.setX':
            this.descendedIntoModulo = false;
            this.source += shared('motion_setx', {X: this.descendInput(node.x).asNumber()});
            break;
        case 'motion.setY': {
            this.descendedIntoModulo = false;
            const y = this.valueFirst(node.y, this.descendInput(node.y).asNumber());
            this.source += shared('motion_sety', {Y: y});
            break;
        }
        case 'motion.setXY':
            this.descendedIntoModulo = false;
            this.source += shared('motion_gotoxy', {X: this.descendInput(node.x).asNumber(), Y: this.descendInput(node.y).asNumber()});
            break;
        case 'motion.step':
            this.source += `runtime.ext_scratch3_motion._moveSteps(${this.descendInput(node.steps).asNumber()}, target);\n`;
            break;

        case 'noop':
            console.warn('unexpected noop');
            break;

        case 'pen.clear':
            this.source += `${PEN_EXT}.clear();\n`;
            break;
        case 'pen.down':
            this.source += `${PEN_EXT}._penDown(target);\n`;
            break;
        case 'pen.changeParam':
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInput(node.param).asString()}, ${this.descendInput(node.value).asNumber()}, ${PEN_STATE}, true);\n`;
            break;
        case 'pen.changeSize':
            this.source += `${PEN_EXT}._changePenSizeBy(${this.descendInput(node.size).asNumber()}, target);\n`;
            break;
        case 'pen.setColor':
            this.source += `${PEN_EXT}._setPenColorToColor(${this.descendInput(node.color).asColor()}, target);\n`;
            break;
        case 'pen.setParam':
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInput(node.param).asString()}, ${this.descendInput(node.value).asNumber()}, ${PEN_STATE}, false);\n`;
            break;
        case 'pen.setSize':
            this.source += `${PEN_EXT}._setPenSizeTo(${this.descendInput(node.size).asNumber()}, target);\n`;
            break;
        case 'pen.stamp':
            this.source += `${PEN_EXT}._stamp(target);\n`;
            break;
        case 'pen.up':
            this.source += `${PEN_EXT}._penUp(target);\n`;
            break;

        case 'procedures.return':
            // (section 245) the variables kept in locals go back first (working out the value changes none)
            this.source += this.loopLocalsStore;
            this.storeStuckCounter();
            // Desktop fork (section 489): outside a custom block nothing uses the value, "return" is "stop this script"
            // (the script was left without its end, so it counted as running forever)
            if (this.isProcedure) {
                // a recursive reporter in the value does not pause (its pause would be written before this block)
                const source = this.source;
                const value = this.descendInput(node.return).asUnknown();
                this.source = source;
                this.leaveScript(value);
            } else {
                this.leaveScript(null);
            }
            break;
        case 'procedures.call': {
            // PMDESKTOP_HOOKS (section 121): an extension may write the call itself
            const callHooks = this.target.runtime.pmProcedureCallJsHooks;
            if (callHooks.length && callHooks.some(hook => hook(this, node))) break;
            const procedureCode = node.code;
            const procedureVariant = node.variant;
            // Do not generate any code for empty procedures.
            const procedureData = this.ir.procedures[procedureVariant];
            if (procedureData.stack === null) {
                break;
            }
            if (!this.isWarp && procedureCode === this.script.procedureCode) {
                // Direct recursion yields.
                this.yieldNotWarp();
            }
            const leavesFromBranch = this.isProcedure && this.hasBranches(node);
            const outputVariable = leavesFromBranch ? this.localVariables.next() : null;
            if (leavesFromBranch) this.source += `let ${outputVariable} = `;
            this.source += `${this.procedureCall(node, procedureData, false)};\n`;
            if (leavesFromBranch) {
                // Desktop fork (section 489): only a "return" or "stop this script" in one of the branches ends this
                // custom block too (it was any answer of the called block except 0, "" and false)
                this.usesBranchReturn = true;
                this.source += `if (branchReturn) return branchReturn${this.inCallBranch ? '' : '.value'};\n`;
                this.source += `if (${outputVariable} instanceof globalState.PmBranchReturn) return ${outputVariable};\n`;
            }

            if (node.type === 'hat') {
                throw new Error('Custom hat blocks are not supported');
            }
            // Variable input types may have changes after a procedure call
            this.resetVariableInputs();
            break;
        }

        case 'timer.reset':
            this.source += shared('sensing_resettimer', {});
            break;

        case 'tw.debugger':
            this.source += 'debugger;\n';
            break;

        case 'var.hide':
            this.source += shared('data_hidevariable', {ID: `"${sanitize(node.variable.id)}"`});
            break;
        case 'var.set': {
            const variable = this.descendVariable(node.variable);
            const value = this.descendInput(node.value);
            variable.setInput(value);
            // Desktop fork (section 240): a fixed value written into the script as a number literal (not NaN, not
            // text in quotes) makes the variable hold a number until the next pause, loop or other script may change
            // it (the same resets as any typed value). runtime.pmNoLiteralNumberType = true switches it off (tests only).
            if (value instanceof ConstantInput && !this.target.runtime.pmNoLiteralNumberType &&
                /^-?(\d+\.?\d*(e[+-]?\d+)?|Infinity)$/.test(String(value.asSafe()))) {
                variable.type = TYPE_NUMBER;
                // (section 246) and which kind of number
                if (!this.target.runtime.pmNoNumberFacts) variable.kinds = numberFacts.kindOf(Number(value.asSafe()));
            }
            this.source += `${variable.source} = ${value.asSafe()};\n`;
            if (node.variable.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.variable.name)}", ${variable.source});\n`;
            }
            break;
        }
        case 'var.show':
            this.source += shared('data_showvariable', {ID: `"${sanitize(node.variable.id)}"`});
            break;

        case 'monitor.report': {
            // Desktop fork (section 401): a compiled monitor thread (what the interpreter's handleReport did for it)
            const value = this.localVariables.next();
            const targetId = node.targetId === null ? 'null' : `"${sanitize(node.targetId)}"`;
            this.source += `const ${value} = ${this.descendInput(node.input, true).asUnknown()};\n`;
            this.source += `if (${value} !== undefined) runtime.pmReportMonitor("${sanitize(this.script.topBlockId)}", ${targetId}, ${value});\n`;
            break;
        }
        case 'thread.report': {
            // Desktop fork (section 401): see IRGenerator.generate (thread.pmReportValue)
            const value = this.localVariables.next();
            this.source += `const ${value} = ${this.descendInput(node.input).asUnknown()};\n`;
            this.source += `thread.pushReportedValue(${value});\n`;
            break;
        }
        case 'visualReport': {
            const value = this.localVariables.next();
            this.source += `const ${value} = ${this.descendInput(node.input, true).asUnknown()};\n`;
            // blocks like legacy no-ops can return a literal `undefined`
            this.source += `if (${value} !== undefined) runtime.visualReport("${sanitize(this.script.topBlockId)}", ${value});\n`;
            break;
        }
        case 'sensing.set.of': {
            const object = this.descendInput(node.object);
            const value = this.descendInput(node.value);
            const property = node.property;
            const isStage = node.object.value === '_stage_';
            const objectReference = this.localVariables.next();
            this.source += `var ${objectReference} = ${isStage ? 'stage' : `runtime.getSpriteTargetByName(${object.asString()})`};\n`;

            this.source += `if (${objectReference})`;

            switch (property) {
            case 'volume':
                this.source += `runtime.ext_scratch3_sound._updateVolume(${value.asNumber()}, ${objectReference});\n`;
                break;
            case 'x position':
                // comment
                this.source += `${objectReference}.setXY(${value.asNumber()}, ${objectReference}.y);\n`;
                break;
            case 'y position':
                this.source += `${objectReference}.setXY(${objectReference}.x, ${value.asNumber()});\n`;
                break;
            case 'direction':
                this.source += `${objectReference}.setDirection(${value.asNumber()});\n`;
                break;
            case 'costume':
                const costume = value.type === TYPE_NUMBER
                    ? value.asNumber()
                    : value.asString();
                this.source += `runtime.ext_scratch3_looks._setCostume(${objectReference}, ${costume});\n`;
                break;
            case 'backdrop':
                const backdrop = value.type === TYPE_NUMBER
                    ? value.asNumber()
                    : value.asString();
                this.source += `runtime.ext_scratch3_looks._setBackdrop(${objectReference}, ${backdrop});\n`;
                break;
            case 'size':
                this.source += `${objectReference}.setSize(${value.asNumber()});\n`;
                break;
            // Desktop fork (section 460): the same layer number as "set layer to", for another sprite
            case 'layer':
                this.source += `if (!${objectReference}.isStage) ${objectReference}.goForwardLayers(${value.asNumber()} - ${objectReference}.getLayerOrder());\n`;
                break;
            default:
                const variableReference = this.localVariables.next();
                this.source += `{\nconst ${variableReference} = ${objectReference} ? ${objectReference}.lookupVariableByNameAndType("${sanitize(property)}", "", true) : "";\n`;
                this.source += `if (${variableReference}) `;
                this.source += `${variableReference}.value = ${value.asUnknown()};\n}\n`;
                // Desktop fork (section 151): it may have set one of this script's variables
                this.forgetVariablesNamed(property);
                break;
            }
            break;
        }

        default:
            log.warn(`JS: Unknown stacked block: ${node.kind}`, node);
            throw new Error(`JS: Unknown stacked block: ${node.kind}`);
        }
    }

    /**
     * Compile a Record of input objects into a safe JS string.
     * @param {Record<string, unknown>} inputs The record to decend
     * @returns {string} The stringified result
     */
    descendInputRecord (inputs) {
        let result = '{';
        for (const name of Object.keys(inputs)) {
            const node = inputs[name];
            result += `"${sanitize(name)}":${this.descendInput(node).asSafe()},`;
        }
        result += '}';
        return result;
    }

    resetVariableInputs () {
        this.variableInputs = {};
    }

    /**
     * Desktop fork (section 241): what is known now about the variables of this script, as plain data that stays
     * as it is when the variables are set later. Variables nothing is known about are left out.
     * @returns {object} Variable ID -> {variable, type, alwaysNumber, alwaysNumberOrNaN, neverNumber}.
     */
    knownVariables () {
        const result = {};
        for (const id of Object.keys(this.variableInputs)) {
            const input = this.variableInputs[id];
            const known = {
                variable: input.variable,
                type: input.type,
                kinds: kindsOf(input),
                alwaysNumber: input.isAlwaysNumber(),
                alwaysNumberOrNaN: input.isAlwaysNumberOrNaN(),
                neverNumber: input.isNeverNumber()
            };
            if (known.type === TYPE_UNKNOWN && !known.alwaysNumber && !known.alwaysNumberOrNaN &&
                !known.neverNumber) continue;
            result[id] = known;
        }
        return result;
    }

    /**
     * Desktop fork (section 241): start again from what knownVariables() or joinKnownVariables() gave.
     * @param {object} knownVariables What is known.
     */
    restoreKnownVariables (knownVariables) {
        this.variableInputs = {};
        for (const id of Object.keys(knownVariables)) {
            const known = knownVariables[id];
            const input = new VariableInput(this.variableSource(known.variable));
            input.variable = known.variable;
            input.setInput(new KnownTypeInput(known));
            this.variableInputs[id] = input;
        }
    }

    /**
     * Desktop fork (section 242): variable types flow through a loop that cannot pause ("repeat", "repeat until" /
     * "while", "for each", inside "run without screen refresh" with the warp timer off) and contains only block
     * kinds of LOOP_TYPES_KINDS. What is known where a round starts ("head") must hold on entry and after any
     * number of rounds: it is found by writing a round as a trial, starting from what is known on entry, keeping
     * only what is still true at the round's end, and repeating until nothing changes (at most 6 times, else
     * nothing is known). The trials' code and everything else they changed in this generator is thrown away. The
     * result is remembered per loop and entry state, and inside a trial of an outer loop a remembered loop is not
     * written again at all, so nested loops do not multiply the work.
     * runtime.pmNoLoopTypes = true switches it off (tests only): nothing is known in and after the loop, as before.
     * @param {object} node The loop's node.
     * @param {function(?object): {end: ?object, exit: ?object}} writeRound Writes the loop from where a round
     * starts to the loop's end. With "head" (knownVariables) it starts from that and returns what is known at the
     * round's end and where the loop ends; with null it writes the loop as before.
     */
    descendLoopWithTypes (node, writeRound) {
        let info = this.loopTypes.get(node);
        if (!info) {
            const runtime = this.target.runtime;
            info = {
                // (section 496: also a loop whose pauses are outside of its rounds)
                allowed: !runtime.pmNoLoopTypes && (this.pauseNest !== null || (!this.warpTimer && !node.warpTimer)) &&
                    hasOnlyLoopTypesKinds(node, !runtime.pmProcedureCallJsHooks.length),
                results: new Map()
            };
            this.loopTypes.set(node, info);
        }
        if (!info.allowed || !this.isWarp) {
            writeRound(null);
            return;
        }
        const key = knownVariablesKey(this.knownVariables());
        let result = info.results.get(key);
        if (!result) {
            let head = this.knownVariables();
            let exit = null;
            let stable = false;
            // (section 246: the finer number facts can take more trials to settle, e.g. 0, then 0 or a whole number,
            // then also Infinity. From the fourth trial on they are given up for this loop's start (the type alone
            // stays, which is what the six trials were for), so a loop never ends up knowing less than before.)
            for (let i = 0; i < 9 && !stable; i++) {
                if (i >= 3) {
                    for (const id of Object.keys(head)) {
                        if (head[id].kinds !== null) head[id] = Object.assign({}, head[id], {kinds: defaultKinds(head[id].type)});
                    }
                }
                const saved = this.saveForTrial();
                this.loopTypesTrials++;
                let round;
                try {
                    round = writeRound(head);
                } finally {
                    this.loopTypesTrials--;
                    this.restoreAfterTrial(saved);
                }
                const joined = joinKnownVariables(head, round.end);
                stable = knownVariablesKey(joined) === knownVariablesKey(head);
                head = joined;
                exit = round.exit;
            }
            if (!stable) {
                head = {};
                exit = null;
            }
            result = {head, exit};
            info.results.set(key, result);
        }
        if (this.loopTypesTrials && result.exit) {
            // inside an outer loop's trial: only what is known after this loop matters
            this.restoreKnownVariables(result.exit);
            return;
        }
        // (section 496: what must hold when this loop goes on after a pause)
        if (this.pausePlace(node)) this.pauseNest.known.set(node, result.head);
        result.exit = writeRound(result.head).exit;
        this.restoreKnownVariables(result.exit);
    }

    /**
     * Desktop fork (section 245): where a variable's value is read and written: its JavaScript local inside a loop
     * that keeps it in one (descendLoopWithLocals), otherwise the variable's object.
     * @param {object} variable The variable.
     * @returns {string} The JavaScript.
     */
    variableSource (variable) {
        const local = this.loopLocals && this.loopLocals.get(variable.id);
        return local || `${this.referenceVariable(variable)}.value`;
    }

    /**
     * Desktop fork (section 245): the variables a loop can keep in JavaScript locals, or null when it cannot. A
     * variable is an object, so compiled code reads and writes a property on every use; a local can stay in a
     * processor register. Nothing may be able to see the variable while its newest value is only in the local, so
     * the loop must be one that cannot pause in a round (the same test as descendLoopWithTypes: inside "run without
     * screen refresh", warp timer off or the pauses outside of the rounds (section 496), only block kinds of
     * LOOP_TYPES_KINDS, none written by an extension) and must not
     * contain LOOP_LOCALS_NOT. Staying in their objects: cloud variables (setting one tells the server), a variable
     * that a list block in the loop names as its list (broken projects), and a variable the loop sets to the result
     * of LOOP_LOCALS_WHOLE (see there).
     * runtime.pmNoLoopLocals = true switches it off (tests only).
     * @param {object} node The loop's node.
     * @returns {?Map<string, {variable: object, written: boolean, whole: boolean}>} By variable ID; written: the
     * loop can set it.
     */
    findLoopLocals (node) {
        const runtime = this.target.runtime;
        if (runtime.pmNoLoopLocals || !this.isWarp) return null;
        if (this.pauseNest === null && (this.warpTimer || hasOwnPause(node))) return null;
        if (!hasOnlyLoopTypesKinds(node, false)) return null;
        const variables = new Map();
        const lists = new Set();
        if (!collectLoopLocals(node, variables, lists)) return null;
        for (const id of lists) variables.delete(id);
        for (const [id, info] of variables) {
            if (info.whole) variables.delete(id);
        }
        return variables.size ? variables : null;
    }

    /**
     * Desktop fork (section 245): write a loop with its variables in JavaScript locals: read from the variables'
     * objects before the loop, and the ones the loop can set written back at the end of every round of this
     * (the outermost) loop and before "stop this script" / "return" in it. Not once after the loop: the JavaScript
     * engine optimises a long loop while it runs, and code after it that has never run would make it throw the
     * optimised code away on leaving (MistWarp 3d898e6c).
     * @param {object} node The loop's node.
     * @param {Map<string, {variable: object, written: boolean}>} variables From findLoopLocals.
     */
    descendLoopWithLocals (node, variables) {
        const known = this.knownVariables();
        this.loopLocals = new Map();
        this.loopLocalsLoop = node;
        this.loopLocalsStore = '';
        this.source += '{\n';
        for (const [id, info] of variables) {
            const reference = this.referenceVariable(info.variable);
            const local = this.localVariables.next();
            this.loopLocals.set(id, local);
            // (section 496: "+" tells the JavaScript engine that a number stays one, also after a pause)
            const number = this.pauseNest !== null && known[id] &&
                (known[id].type === TYPE_NUMBER || known[id].type === TYPE_NUMBER_NAN);
            this.source += `let ${local} = ${number ? '+' : ''}${reference}.value;\n`;
            if (info.written) this.loopLocalsStore += `${reference}.value = ${local};\n`;
        }
        try {
            // what is known about the variables stays; their values are now read from the locals
            this.restoreKnownVariables(known);
            this.descendStackedBlock(node);
            if (this.pausePlace(node)) this.source += this.loopLocalsStore;
        } finally {
            const after = this.knownVariables();
            this.loopLocals = null;
            this.loopLocalsLoop = null;
            this.loopLocalsStore = '';
            // and from the objects again
            this.restoreKnownVariables(after);
        }
        this.source += '}\n';
    }

    /**
     * Desktop fork (section 245): at the end of a round of the outermost loop that keeps variables in locals.
     * @param {object} node The loop whose round ends here.
     */
    storeLoopLocals (node) {
        // (section 496: a loop with its pauses outside does it before a pause and after the loop)
        if (node === this.loopLocalsLoop && !this.pausePlace(node)) this.source += this.loopLocalsStore;
    }

    /**
     * Desktop fork (section 496): whether this loop's pauses can be written outside of its rounds
     * (descendPausingLoop): the warp timer is on, everything in the loop is of LOOP_TYPES_KINDS, and the custom blocks
     * it calls never pause. runtime.pmNoPauseOutside = true switches it off (tests only).
     * @param {object} node The loop's node.
     * @returns {boolean} True if so.
     */
    canPauseOutside (node) {
        const runtime = this.target.runtime;
        if (!this.isWarp || !this.warpTimer || this.inBranchFunction || runtime.pmNoPauseOutside ||
            !hasOnlyLoopTypesKinds(node, !runtime.pmProcedureCallJsHooks.length)) return false;
        const search = value => {
            if (value === null || typeof value !== 'object') return true;
            if (Array.isArray(value)) return value.every(search);
            if (!isPlainObject(value)) return true;
            if (value.kind === 'procedures.call' &&
                (this.hasBranches(value) || this.ir.procedures[value.variant].yields)) return false;
            return Object.keys(value).every(key => search(value[key]));
        };
        return search(node);
    }

    /**
     * Desktop fork (section 496): write a loop, and the loops in it, with the pauses of the warp timer outside of their
     * rounds. A "yield" in a loop costs far more than the pause itself: the JavaScript engine then cannot keep
     * variables in registers from one round to the next. So the loops are written as with the warp timer off (types
     * flow through, variables in locals), and only count their rounds. When enough work ran, all of them are left: the
     * variables are stored, "resume" says which loop it was, and the clock is read. After a pause, or when it is not
     * time for one yet, a generator of its own (writeFinishRound) finishes the outermost loop's round from there, and
     * the quick form goes on with the next round. A loop in that generator is written the same way, so a long inner
     * loop is quick again too.
     * @param {object} node The outermost loop.
     */
    descendPausingLoop (node) {
        this.pmMarkYields('Script yielded but is not marked as yielding.');
        if (this.loopTypesTrials) {
            // in a trial of a loop around it only what is known after it matters: nothing
            this.resetVariableInputs();
            return;
        }
        const cost = shortLoopCost(node, {limit: this.target.runtime.pmStuckLimit || STUCK_LIMIT});
        // (1: it has no rounds)
        if (cost !== null && cost > 1 && !hasReturn(node)) {
            this.writeShortLoop(node, cost);
            return;
        }
        const known = this.knownVariables();
        const {source} = this;
        const generators = this.finishRounds.length;
        // (section 499: the generator of a custom block writes the loops its plain function has already)
        const earlier = this.resumable === null || !this.resumable.rest ? null : this.resumable.nests.get(node);
        let texts = earlier ? earlier.texts : false;
        const write = () => {
            this.source = source;
            this.finishRounds.length = generators;
            this.restoreKnownVariables(known);
            countedTexts = false;
            this.writePauseNest(node, texts);
        };
        try {
            write();
            // texts are compared: long ones have to count
            if (countedTexts && !texts) {
                texts = true;
                write();
            }
        } finally {
            this.pauseNest = null;
            countedTexts = null;
            longTextFound = null;
        }
    }

    /**
     * Desktop fork (section 499): write a loop that is sure to be over soon (shortLoopCost) as with the warp timer off.
     * Its work is counted, and the pause, when it is time for one, is after its last round.
     * @param {object} node The loop.
     * @param {number} cost What it counts.
     */
    writeShortLoop (node, cost) {
        const limit = this.target.runtime.pmStuckLimit || STUCK_LIMIT;
        const place = this.resumable === null ? null : this.resumable.places.get(node);
        const slow = `slow${this.finishRounds.length}`;
        this.finishRounds.push(`let ${slow} = true;\n`);
        if (place && this.resumable.rest) this.source += `if (enter === ${place.point}) {\nenter = 0;\nyield;\n} else {\n`;
        const texts = this.mayBeTexts(node, numericVariables(this.knownVariables())).map(value => `isLongText(${value})`);
        this.pauseNest = {limit, places: new Map(), running: node, known: new Map(), short: true};
        countedTexts = false;
        try {
            this.descendStackedBlock(node);
        } finally {
            this.pauseNest = null;
            countedTexts = null;
        }
        // (as in writePausingLoop, the clock is read after less work at first and while the work takes long)
        this.source += `if ((stuckCounter += ${[slow, ...texts].join(' || ')} ? ${cost * (STUCK_LIMIT / FIRST_LIMIT)} : ${cost}) >= ${limit}) {\n`;
        this.source += `stuckCounter = 0;\n${slow} = isSlow(${slow});\nif (stuckRead > 500) `;
        this.source += place && !this.resumable.rest ? `return pauseHere(${this.restCall(place.point)});\n}\n` : 'yield;\n}\n';
        if (place && this.resumable.rest) this.source += '}\n';
        this.resetVariableInputs();
        this.plainSetupKept = false;
    }

    /**
     * Desktop fork (section 496): see descendPausingLoop.
     * @param {object} node The outermost loop.
     * @param {boolean} texts Whether texts are compared in it, which count by their length (countText).
     */
    writePauseNest (node, texts) {
        const earlier = this.resumable === null || !this.resumable.rest ? null : this.resumable.nests.get(node);
        const nest = this.pauseNest = earlier ? Object.assign({}, earlier) : {
            // (runtime.pmStuckLimit: tests only)
            limit: this.target.runtime.pmStuckLimit || STUCK_LIMIT,
            // see numberPauses
            last: 0,
            places: new Map(),
            quick: true,
            // the name of the variable that says whether work in it turned out to take long
            slow: '',
            texts,
            // the loop whose quick form is being written; null while the rest of a round is
            running: null,
            // whether the generator that finishes a round is being written (writeFinishRound)
            finishing: false,
            // per loop: what its quick form takes for granted about variables where a round starts
            known: new Map(),
            // (section 499) the quick form of the outermost loop, and what it takes for granted
            loop: null,
            assumed: null
        };
        if (!earlier) numberPauses(node, nest, true);
        // (other nests read the clock in the loop)
        if (nest.quick) {
            nest.slow = `slow${this.finishRounds.length}`;
            this.finishRounds.push(`let ${nest.slow} = true;\n`);
        }
        let counters = '';
        for (const [loop, place] of nest.places) {
            if (loop.kind !== 'control.repeat' && loop.kind !== 'control.for') continue;
            if (!earlier) place.counter = this.localVariables.next();
            counters += `, ${place.counter} = 0`;
        }
        // (section 499) the plain function of a custom block hands a pause over to its generator, which goes on here
        nest.place = this.resumable === null ? null : this.resumable.places.get(node);
        nest.plain = nest.place !== null && !this.resumable.rest;
        if (nest.plain) this.resumable.nests.set(node, nest);
        this.source += `{\nlet resume = 0${nest.plain ? '' : nest.place ? ', entered = false' : ', resumed = false'}${counters};\n`;
        // only what is known about variables of this loop: a pause may change any other
        const variables = new Set();
        const search = value => {
            if (value === null || typeof value !== 'object') return;
            if (value.variable && typeof value.variable.id === 'string') variables.add(value.variable.id);
            if (Array.isArray(value) || isPlainObject(value)) Object.values(value).forEach(search);
        };
        search(node);
        let known = this.knownVariables();
        for (const id of Object.keys(known)) {
            if (!variables.has(id)) delete known[id];
        }
        nest.knownBefore = known;
        // (section 499) the generator knows less here, as it can start anywhere: it takes for granted what holds in the
        // plain function, and asks whether it is so
        if (earlier && !nest.plain) known = nest.assumed;
        this.writePausingLoop(node, known, true);
        this.source += '}\n';
    }

    /**
     * Desktop fork (section 496): write one loop of such a nest, see descendPausingLoop.
     * @param {object} node The loop's node.
     * @param {object} assumed What is known about variables where it starts (knownVariables). For an inner loop, what
     * its quick form in the loop around it took for granted: here the code asks whether it is so.
     * @param {boolean} outermost Whether it is the outermost loop.
     */
    writePausingLoop (node, assumed, outermost) {
        const nest = this.pauseNest;
        const place = nest.places.get(node);
        const {counter, point} = place;
        const isRepeat = node.kind === 'control.repeat';
        const {source} = this;
        const take = write => {
            this.source = '';
            this.resetVariableInputs();
            this.plainSetupKept = false;
            write();
            return this.source;
        };

        let start = '';
        // what is known before the outermost loop holds for its number of rounds
        if (outermost) this.restoreKnownVariables(nest.knownBefore);
        else this.resetVariableInputs();
        if (isRepeat) {
            const times = this.descendInput(node.times);
            place.least = leastRounds(times);
            start = `${counter} = ${times.asNumber()};\n`;
        } else if (node.kind === 'control.for') {
            start = `${counter} = 0;\n`;
        }
        // after a pause at the end of a round (writeBatches has counted the round already)
        const next = isRepeat && place.inner ? `${counter}--;\n` : '';

        // the quick form; again when less than assumed holds in every round
        let known = numericVariables(assumed);
        const quickForm = () => take(() => {
            nest.running = node;
            // (up to the end of the round; the tests with small limits compare every pause with other code)
            if (nest.quick && nest.limit > 200) longTextFound = `rounds = ${nest.limit - 1}`;
            this.restoreKnownVariables(known);
            this.descendStackedBlock(node);
            longTextFound = null;
            nest.running = null;
        });
        let loop = '';
        if (outermost && nest.loop !== null) {
            loop = nest.loop;
        } else {
            loop = quickForm();
            const head = numericVariables(nest.known.get(node) || {});
            if (knownVariablesKey(head) !== knownVariablesKey(known)) {
                known = head;
                loop = quickForm();
            }
        }
        if (outermost && nest.plain) Object.assign(nest, {loop, assumed: known});
        // whether the quick form can go on: another script may have changed a variable
        const checks = Object.values(known)
            .map(({variable, kinds}) => `isKind(${this.referenceVariable(variable)}.value, ${kinds})`)
            .join(' && ');

        // with a long text in a variable or argument, the clock is read about as often as when every round took long
        const texts = this.mayBeTexts(node, known)
            .map(value => `isLongText(${value})`)
            .join(' || ');

        let code = '';
        const {place: outerPlace, plain} = nest;
        // everything that says where the nest is: it is handed over at a pause (section 499)
        const state = outermost && outerPlace ? `[${['resume',
            ...[...nest.places.values()].map(other => other.counter).filter(Boolean)].join(', ')}]` : '';
        if (outermost && outerPlace && !plain) {
            code += `if (enter === ${outerPlace.point}) {\nenter = 0;\nentered = true;\n${state} = nest;\n}`;
            code += start ? ` else {\n${start}}\n` : '\n';
        } else if (outermost) code += start;
        else code += `${start && `if (resume === 0) {\n${start}} else `}if (resume === ${point}) {\nresume = 0;\n${next}}\n`;
        code += `loop${point}: while (true) {\n`;
        if (place.inner && !outermost) code += 'if (resume === 0) {\n';
        const enters = outermost && outerPlace && !plain;
        if (checks && !plain) code += `if (${outermost ? `${enters ? 'entered' : '!resumed'} || (` : ''}${checks}${outermost ? ')' : ''}) {\n`;
        if (enters) code += 'if (entered) entered = false;\nelse {\n';
        // not much work until the first reads of the clock, and as long as it turns out to take long
        const careful = [nest.slow, texts].filter(Boolean).join(' || ');
        if (careful && nest.limit > FIRST_LIMIT) {
            const start = nest.limit - FIRST_LIMIT;
            code += `if (stuckCounter < ${start} && (${careful})) stuckCounter = ${start};\n`;
        }
        // (section 499: long texts compared before can have counted more than the limit)
        code += `round${point}: {\nlet rounds = ${nest.texts ? '0' : `Math.min(stuckCounter, ${nest.limit - 1})`};\n`;
        code += `${loop}${this.stuckCounterStore()}break loop${point};\n}\n`;
        const look = nest.quick ? `${nest.slow} = isSlow(${nest.slow});\n` : '';
        if (plain) {
            // (without a pause it goes on here when that is at the end of a round of this loop)
            const leave = `return pauseHere(${this.restCall(outerPlace.point, state)});\n`;
            if (nest.quick) {
                code += `${look}if (stuckRead > 500${place.inner ? ` || resume !== ${point}` : ''}) ${leave}resume = 0;\n${next}`;
            } else code += leave;
            this.source = `${source}${code}}\n`;
            this.resetVariableInputs();
            this.plainSetupKept = false;
            return;
        }
        code += look;
        if (enters) code += '}\n';
        code += nest.quick ? 'if (stuckRead > 500) yield;\n' : 'yield;\n';
        if (outermost && checks && !enters) code += 'resumed = true;\n';
        const hasRest = place.inner || checks !== '';
        const goOn = `resume = 0;\n${next}${hasRest ? 'continue;\n' : ''}`;
        code += place.inner ? `if (resume === ${point}) {\n${goOn}}\n` : goOn;
        if (checks) {
            // a round without the quick form
            code += `} else {\n${take(() => {
                if (isRepeat) {
                    this.source += `if (!(${counter} ${place.least})) break;\n`;
                } else if (node.kind === 'control.while') {
                    this.source += `if (!${this.descendInput(node.condition).asBoolean()}) break;\n`;
                } else {
                    this.source += `if (!(${counter} < ${this.descendInput(node.count).asNumber()})) break;\n${counter}++;\n`;
                    this.source += `${this.referenceVariable(node.variable)}.value = ${counter};\n`;
                }
            })}}\n`;
        }
        if (place.inner && !outermost) code += '}\n';
        if (hasRest) {
            const call = this.writeFinishRound(node, place, take);
            // (it answers something only when "return" or "stop this script" ended the script)
            code += `const ended = ${call};\nif (ended !== undefined) return ended${outermost ? '[0]' : ''};\nresume = 0;\n`;
            code += `if ((stuckCounter += ${place.cost}) >= ${nest.limit}) {\nstuckCounter = 0;\nif (isLate()) yield;\n}\n`;
            if (isRepeat) code += `${counter}--;\n`;
        }
        code += '}\n';
        this.source = source + code;
        this.resetVariableInputs();
        this.plainSetupKept = false;
    }

    /**
     * Desktop fork (section 499): the custom blocks of this script that are written as a plain function and a generator
     * that goes on after a pause (quick-calls.js): the warp timer is on, and everything in them is of LOOP_TYPES_KINDS.
     * A call of the plain function costs far less than one of a generator. When it has to pause, it answers
     * "unfinished", and so does every such custom block that called it, each after making its generator, which is told
     * where to go on and with which values. The script's generator runs all these (finishCalls), the last called first.
     * runtime.pmNoQuickCalls = true switches it off (tests only).
     * @returns {Map<string, object>} See findQuickCalls.
     */
    quickCalls () {
        if (!this.ir.pmQuickCalls) {
            const runtime = this.target.runtime;
            const ownCalls = !runtime.pmProcedureCallJsHooks.length;
            this.ir.pmQuickCalls = runtime.pmNoQuickCalls || runtime.pmNoPauseOutside ? new Map() :
                findQuickCalls(this.ir.procedures, script => hasOnlyLoopTypesKinds(script.stack, ownCalls) &&
                    !this.hasBranchesInside(script.stack));
        }
        return this.ir.pmQuickCalls;
    }

    /**
     * @param {*} value Anything found inside a node.
     * @returns {boolean} true if a custom block call in it hands over a branch.
     */
    hasBranchesInside (value) {
        if (value === null || typeof value !== 'object') return false;
        if (Array.isArray(value)) return value.some(item => this.hasBranchesInside(item));
        if (!isPlainObject(value)) return false;
        if (value.kind === 'procedures.call' && this.hasBranches(value)) return true;
        return Object.values(value).some(item => this.hasBranchesInside(item));
    }

    /**
     * Desktop fork (section 499): the call that makes the generator that goes on after a pause.
     * @param {number} point Where.
     * @param {string} [state] For a loop written by descendPausingLoop: where it is.
     * @returns {string} The JavaScript.
     */
    restCall (point, state) {
        const values = ['target', point, ...this.script.arguments.map((name, i) => `p${i}`), ...this.resumable.inputs];
        if (state) values.push(state);
        return `rest(${values.join(', ')})`;
    }

    /**
     * Desktop fork (section 499): write a statement of a custom block that is written as a plain function and as the
     * generator that goes on after a pause in it (quickCalls). "enter" is where the generator has to go on (0 when it is
     * there): everything before is skipped.
     * @param {object} node The statement.
     * @returns {boolean} false when it is written as in any other script.
     */
    writeResumable (node) {
        const {places, rest, inputs} = this.resumable;
        const place = places.get(node);
        const slot = typeof node.slot === 'number' ? inputs[node.slot] : null;
        switch (node.kind) {
        case 'slot.set': {
            const from = this.descendInput(node.value);
            let input = new VariableInput(slot);
            let value;
            if (node.as === 'n') {
                value = from.asNumber();
                input = new TypedInput(slot, TYPE_NUMBER, numberKinds(from) & numberFacts.NOT_NAN);
            } else if (node.as === 's') {
                value = from.asString();
                input = new TypedInput(slot, TYPE_STRING);
            } else if (node.as === 'b') {
                value = from.asBoolean();
                input = new TypedInput(slot, TYPE_BOOLEAN);
            } else {
                value = from.asUnknown();
                input.setInput(new KnownTypeInput({
                    type: from.type,
                    kinds: kindsOf(from),
                    alwaysNumber: from.isAlwaysNumber(),
                    alwaysNumberOrNaN: from.isAlwaysNumberOrNaN(),
                    neverNumber: from.isNeverNumber()
                }));
            }
            this.source += `${slot} = ${value};\n`;
            this.slotInputs[node.slot] = input;
            return true;
        }
        case 'slot.if':
            this.source += `if (${rest ? 'enter !== 0 || ' : ''}${node.not ? '!' : ''}${slot}) {\n`;
            this.descendStack(node.do, new Frame(false));
            this.source += '}\n';
            return true;
        case 'slot.call': {
            const call = this.quickCall(node.call, this.ir.procedures[node.call.variant], false);
            const unfinished = slot ? `(${slot} = ${call}) === unfinished` : `${call} === unfinished`;
            const answer = slot ? `${slot} = ` : '';
            if (rest) {
                this.source += `if (enter === ${place.point}) {\nenter = 0;\n${slot ? `${answer}answer;\n` : ''}`;
                this.source += `} else if (${unfinished}) ${answer}yield unfinished;\n`;
            } else {
                this.source += `if (${unfinished}) return pauseMore(${this.restCall(place.point)});\n`;
            }
            if (slot) this.slotInputs[node.slot] = new TypedInput(slot, TYPE_UNKNOWN);
            this.resetVariableInputs();
            return true;
        }
        }
        if (!place || place.nest || !LOOP_KINDS.has(node.kind)) return false;

        // a loop with a call in it that can pause
        const isRepeat = node.kind === 'control.repeat';
        const pause = rest ? 'yield;\n' : `return pauseHere(${this.restCall(place.point)});\n`;
        // a few rounds are counted together after the last one (the calls in them can pause by themselves)
        const times = isRepeat && node.times.kind === 'constant' ? Math.max(0, Math.round(Number(node.times.value)) || 0) : Infinity;
        const few = times <= (this.target.runtime.pmStuckLimit || STUCK_LIMIT) / 1000 && !hasReturn(node.do);
        let start = '';
        let least = '';
        if (isRepeat) {
            const count = this.descendInput(node.times);
            least = leastRounds(count);
            start = `${slot} = ${count.asNumber()};\n`;
        } else if (slot) start = `${slot} = 0;\n`;
        if (rest) {
            if (start) this.source += `if (enter === 0) {\n${start}} else `;
            this.source += `if (enter === ${place.point}) {\nyield;\nenter = 0;\n${isRepeat ? `${slot}--;\n` : ''}}\n`;
        } else this.source += start;
        this.resetVariableInputs();
        if (isRepeat) {
            this.source += `for (; ${slot} ${least}; ${slot}--) {\n`;
        } else {
            const isWhile = node.kind === 'control.while';
            this.source += 'while (true) {\n';
            if (rest) this.source += `if (enter <= ${place.headLast}) {\n`;
            this.descendStack(node.before, new Frame(false));
            this.source += `if (!${isWhile ? this.descendInput(node.condition).asBoolean() :
                `(${slot} < ${this.descendInput(node.count).asNumber()})`}) break;\n`;
            if (!isWhile) this.source += `${slot}++;\n${this.referenceVariable(node.variable)}.value = ${slot};\n`;
            if (rest) this.source += '}\n';
        }
        this.descendStack(node.do, new Frame(true, node.kind));
        this.source += few ? `}\nif (isStuckAfter(${times})) ${pause}` : `if (isStuck()) ${pause}}\n`;
        this.resetVariableInputs();
        return true;
    }

    /**
     * Desktop fork (section 499): in the generator that goes on after a pause, write what skips the statements before
     * the one to go on in. Statements in a row in which no pause can happen are skipped together.
     * @param {object[]} nodes The statements one after another.
     * @param {number} i The one that is written next.
     * @param {number} last The last one a pause can happen in.
     */
    skipBeforeEnter (nodes, i, last) {
        const {places} = this.resumable;
        const place = places.get(nodes[i]);
        const inRow = i > 0 && !places.has(nodes[i - 1]);
        if (place && inRow) this.source += '}\n';
        if (!place && inRow) return;
        // what a skipped block found out does not hold
        this.resetVariableInputs();
        this.plainSetupKept = false;
        if (!place) this.source += 'if (enter === 0) {\n';
        else if (i < last) this.source += `if (enter <= ${place.last}) {\n`;
    }

    /**
     * Desktop fork (section 496): the variables and arguments a loop reads that are not known to be numbers.
     * @param {object} node The loop's node.
     * @param {object} known What is known about variables (knownVariables).
     * @returns {string[]} Their JavaScript.
     */
    mayBeTexts (node, known) {
        const result = new Set();
        const search = value => {
            if (value === null || typeof value !== 'object') return;
            if (value.kind === 'args.stringNumber') result.add(`p${value.index}`);
            if (value.kind === 'var.get' && !value.variable.isList && !known[value.variable.id]) {
                result.add(`${this.referenceVariable(value.variable)}.value`);
            }
            if (Array.isArray(value) || isPlainObject(value)) Object.values(value).forEach(search);
        };
        search(node);
        return [...result];
    }

    /**
     * Desktop fork (section 496): write the generator that runs one round of a loop, from the loop in it whose number
     * is "resume" on (0: the whole round), pausing where needed.
     * @param {object} node The loop's node.
     * @param {object} place Its entry in pauseNest.places.
     * @param {function(function()): string} take Answers what a function writes.
     * @returns {string} The JavaScript of the call.
     */
    writeFinishRound (node, place, take) {
        const index = this.finishRounds.push('') - 1;
        const {finishing} = this.pauseNest;
        this.pauseNest.finishing = true;
        const round = take(() => this.descendStack(node.do, new Frame(true, node.kind)));
        this.pauseNest.finishing = finishing;
        const inputs = ['target', 'resume'];
        for (const other of this.pauseNest.places.values()) {
            if (other.counter && other.point > place.point && other.point <= place.last) inputs.push(other.counter);
        }
        for (let i = 0; i < this.script.arguments.length; i++) inputs.push(`p${i}`);
        const call = `finishRound${index}(${inputs.join(', ')})`;
        const code = `const finishRound${index} = function* (${inputs.join(', ')}) {\n`;
        // (as in createScriptFactory)
        this.finishRounds[index] = `${code}${this.functionStart(round)}${round}};\n`;
        return `yield* ${call}`;
    }

    /**
     * Desktop fork (section 496): in writeFinishRound, skip what ran before the pause: a block before the loop to go on
     * in (its number is "resume"), or a loop or "if" that is over.
     * @param {object[]} nodes The blocks one after another.
     * @param {number} i The block that is written next.
     * @returns {boolean} True if a "}" must follow it.
     */
    skipBeforeResume (nodes, i) {
        const {places} = this.pauseNest;
        const place = places.get(nodes[i]);
        const later = nodes.some((node, j) => j > i && places.has(node));
        // what a skipped block found out does not hold
        this.resetVariableInputs();
        this.plainSetupKept = false;
        if (later) this.source += place ? `if (resume <= ${place.last}) {\n` : 'if (resume === 0) {\n';
        return later;
    }

    /**
     * @param {object} node A loop's node.
     * @returns {?object} Desktop fork (section 496): its entry in pauseNest.places while a quick form is written, null
     * when there is none.
     */
    pausePlace (node) {
        if (this.pauseNest === null || this.pauseNest.running === null) return null;
        return this.pauseNest.places.get(node) || null;
    }

    /**
     * @returns {string} Desktop fork (section 496): JS that puts the work a quick form counted back into the script's
     * counter. When texts are compared, countText adds to that one in the meantime.
     */
    stuckCounterStore () {
        return this.pauseNest.texts ? 'stuckCounter = stuckCounter + rounds | 0;\n' : 'stuckCounter = rounds;\n';
    }

    // Before a quick form is left by "return" or "stop this script" (section 496).
    storeStuckCounter () {
        const nest = this.pauseNest;
        if (nest === null || nest.running === null || nest.short) return;
        if (nest.batch) {
            // (section 499) the rounds of writeBatches that ran since the last count: a custom block that always ends in
            // the middle of them (a search) has to come to a pause too
            const {batch, cost} = nest.batch;
            this.source += `rounds = rounds + (${batch} - round) * ${cost} | 0;\n`;
        }
        this.source += this.stuckCounterStore();
    }

    /**
     * Desktop fork (section 496): the end of a loop's round.
     * @param {?object} place See pausePlace.
     */
    endLoopRound (place) {
        if (place) this.leaveWhenLate(place, null);
        // (any other loop in such a nest is over soon, shortLoopCost)
        else if (this.pauseNest === null) this.yieldLoop();
    }

    /**
     * Desktop fork (section 496): in a quick form, count one or more rounds, and leave it when enough work ran. The
     * clock is not read here: a call in a loop makes everything around it slower. Only when a round can take long it
     * is: there the clock is read too often for finishing the round in writeFinishRound's generator each time.
     * @param {object} place The loop's entry in pauseNest.places.
     * @param {?string} count The variable with the number of rounds; null for one round.
     */
    leaveWhenLate (place, count) {
        const {quick, texts, limit, running, places} = this.pauseNest;
        const cost = count ? `${count} * ${place.cost}` : place.cost;
        this.source += `if ((rounds = rounds + ${cost} | 0)${texts ? ' + stuckCounter' : ''} >= ${limit}) {\n`;
        if (!quick) this.source += `rounds = 0;\n${texts ? 'stuckCounter = 0;\n' : ''}if (isLate()) {\n`;
        this.source += `${this.loopLocalsStore}stuckCounter = 0;\nresume = ${place.point};\nbreak round${places.get(running).point};\n}\n`;
        if (!quick) this.source += '}\n';
    }

    /**
     * Desktop fork (section 496): write a "repeat" with no other pausing loop in it: as many rounds at once as may run
     * until the clock is due, so its rounds do not count themselves.
     * @param {object} node The loop's node.
     * @param {object} place Its entry in pauseNest.places.
     * @param {string} start JS that sets its counter; empty when it goes on where it was.
     * @param {string} least What the counter must be for another round.
     */
    writeBatches (node, place, start, least) {
        const {limit, texts} = this.pauseNest;
        const {counter, cost} = place;
        const batch = this.localVariables.next();
        // (a count with a fraction runs its last round at 0.5 or more)
        const left = least === '> 0' ? counter : `Math.floor(${counter} + 0.5)`;
        const budget = `${limit} - rounds${texts ? ' - stuckCounter' : ''}`;
        const most = `${left} * ${cost} < ${budget} ? ${left} : Math.ceil((${budget}) / ${cost})`;
        if (start) this.source += `${start};\n`;
        this.source += `while (${counter} ${least}) {\n`;
        // (comparing long texts counts too, which is only looked at after the batch)
        this.source += `let ${batch} = ${texts ? `Math.max(1, Math.min(100, ${most}))` : most};\n`;
        this.source += `for (let round = ${batch}; round > 0; round--) {\n`;
        this.descendLoopWithTypes(node, head => {
            this.pauseNest.batch = {batch, cost};
            const outside = longTextFound;
            if (outside) longTextFound = `${batch} -= round - 1, round = 1, ${outside}`;
            const end = this.descendStack(node.do, new Frame(true, node.kind), head);
            longTextFound = outside;
            this.pauseNest.batch = null;
            this.source += `}\n${counter} -= ${batch};\n`;
            this.leaveWhenLate(place, batch);
            this.source += '}\n';
            return {end, exit: head};
        });
    }

    /**
     * Desktop fork (section 242): everything a trial write may change in this generator (descendLoopWithTypes).
     * @returns {object} For restoreAfterTrial.
     */
    saveForTrial () {
        const plain = {};
        for (const key of Object.keys(this)) {
            const value = this[key];
            if (value === null || typeof value !== 'object') plain[key] = value;
        }
        return {
            plain,
            variableInputs: this.variableInputs,
            frames: this.frames.slice(),
            setupVariables: Object.assign({}, this._setupVariables),
            localCount: this.localVariables.count,
            setupCount: this._setupVariablesPool.count
        };
    }

    /**
     * Desktop fork (section 242): put back what saveForTrial() saved.
     * @param {object} saved From saveForTrial.
     */
    restoreAfterTrial (saved) {
        for (const key of Object.keys(this)) {
            const value = this[key];
            if ((value === null || typeof value !== 'object') &&
                !Object.prototype.hasOwnProperty.call(saved.plain, key)) delete this[key];
        }
        Object.assign(this, saved.plain);
        this.variableInputs = saved.variableInputs;
        this.frames = saved.frames;
        this.currentFrame = saved.frames.length ? saved.frames[saved.frames.length - 1] : null;
        this._setupVariables = saved.setupVariables;
        this.localVariables.count = saved.localCount;
        this._setupVariablesPool.count = saved.setupCount;
    }

    /**
     * @param {Array} nodes The stack's blocks.
     * @param {Frame} frame Its frame.
     * @param {object} [known] Desktop fork (section 241): what is known about the variables where this stack starts
     * (knownVariables); only the branches of a plain "if" get it. Without it nothing is known, as before.
     * @returns {object|null} With "known": what is known where the stack ends. Otherwise null.
     */
    descendStack (nodes, frame, known) {
        // Entering a stack -- all bets are off (except in the branches of a plain "if", section 241).
        if (known) this.restoreKnownVariables(known);
        else this.resetVariableInputs();
        frame.assignData(this.currentFrame);
        this.pushFrame(frame);
        // Desktop fork (section 279): the checks around a loop are not between the loop and its "escape loop"
        const pmLoopSwitch = this.pmLoopSwitch;
        if (frame.isLoop) this.pmLoopSwitch = null;

        // Desktop fork (section 183): a run of statements that keep a plain call's setup needs it only once
        // (keepsPlainSetup): plainSetupKept says the setup of this thread is in place when the statement starts.
        // Anything else may yield or run other code, so it ends the run, as does entering or leaving a stack (only
        // an "if" that keeps the setup hands it to its branches).
        const inherit = this.plainSetupInherit;
        this.plainSetupInherit = false;
        if (!inherit) this.plainSetupKept = false;

        // (section 499) the last statement in which a custom block can go on after a pause
        let lastEnter = -1;
        if (this.resumable !== null && this.resumable.rest && this.pauseNest === null) {
            nodes.forEach((node, i) => {
                if (this.resumable.places.has(node)) lastEnter = i;
            });
        }

        for (let i = 0; i < nodes.length; i++) {
            frame.isLastBlock = i === nodes.length - 1;
            const keeps = keepsPlainSetup(nodes[i], !this.target.runtime.pmNoSetupKinds);
            if (!keeps) this.plainSetupKept = false;
            this.plainSetupDone = false;
            this.plainSetupStatementKeeps = keeps;
            // (section 496) finishing a round after a pause
            const skippable = this.pauseNest !== null && this.pauseNest.running === null && this.skipBeforeResume(nodes, i);
            if (i <= lastEnter) this.skipBeforeEnter(nodes, i, lastEnter);
            this.descendStackedBlock(nodes[i]);
            if (skippable || (i < lastEnter && this.resumable.places.has(nodes[i]))) this.source += '}\n';
            this.plainSetupKept = keeps && (this.plainSetupKept || this.plainSetupDone);
        }

        if (!inherit) this.plainSetupKept = false;

        // Leaving a stack -- any assumptions made in the current stack do not apply outside of it
        // (a plain "if" puts back what both of its branches agree on, section 241)
        const knownAtEnd = known ? this.knownVariables() : null;
        this.resetVariableInputs();
        this.popFrame();
        this.pmLoopSwitch = pmLoopSwitch;
        return knownAtEnd;
    }

    descendVariable (variable) {
        if (this.variableInputs.hasOwnProperty(variable.id)) {
            return this.variableInputs[variable.id];
        }
        const input = new VariableInput(this.variableSource(variable));
        // (sections 241, 242) which variable this is, for knownVariables()
        input.variable = variable;
        this.variableInputs[variable.id] = input;
        return input;
    }

    referenceVariable (variable) {
        if (variable.scope === 'target') {
            return this.evaluateOnce(`target.variables["${sanitize(variable.id)}"]`);
        }
        return this.evaluateOnce(`stage.variables["${sanitize(variable.id)}"]`);
    }

    // PMDESKTOP_LISTLOOKUP (section 62): a list's items without marking them as seen by outside code
    // (engine/list-lookup.js). isList is false when a list block points at another kind of variable
    // (broken projects); that keeps the code from before.
    listItems (list) {
        return `${this.referenceVariable(list)}.${list.isList ? '_value' : 'value'}`;
    }

    /**
     * Desktop fork (section 500): an input's value for a block that looks something up itself before it uses the value:
     * a list's array, the sprite's position or size (section 501). When working the input out can run code that changes
     * that, it is done first, in a statement of its own.
     * (Call it before the `this.source +=` of the block itself.)
     * @param {object} node The input.
     * @param {string} value The JS that works it out.
     * @returns {string} The JS.
     */
    valueFirst (node, value) {
        if (!canRunCode(node)) return value;
        const first = this.localVariables.next();
        this.source += `var ${first} = ${value};\n`;
        return first;
    }

    // After changing a list's array in place in any way other than adding at the end.
    listChanged (list) {
        return list.isList ? `${this.referenceVariable(list)}._lookup = null;\n` : '';
    }

    // Puts a new array made by the script into a list.
    listSetItems (list, array) {
        const reference = this.referenceVariable(list);
        if (!list.isList) return `${reference}.value = ${array};\n`;
        return `${reference}._value = ${array};\n${reference}._exposed = false;\n${reference}._lookup = null;\n`;
    }

    evaluateOnce (source) {
        if (this._setupVariables.hasOwnProperty(source)) {
            return this._setupVariables[source];
        }
        const variable = this._setupVariablesPool.next();
        this._setupVariables[source] = variable;
        return variable;
    }

    retire () {
        // After running retire() (sets thread status and cleans up some unused data), we need to return to the event loop.
        // When in a procedure, return will only send us back to the previous procedure, so instead we yield back to the sequencer.
        // Outside of a procedure, return will correctly bring us back to the sequencer.
        // Desktop fork (section 253): a custom block no longer pauses for that (it had to be a generator just for
        // it): it throws a fixed value that passes through every caller and is taken by the top-level script's own
        // catch (createScriptFactory); the "try" block and "as sprite" pass it on.
        // runtime.pmNoPlainScripts = true switches section 253 off (tests only): the pause as before, and every
        // top-level script a generator (compile).
        // (section 489) so does a branch handed to a custom block: a return there only leaves the branch's function
        // (section 496: and a return in the generator that finishes a round only that generator)
        if (this.isProcedure && this.script.yields && this.target.runtime.pmNoPlainScripts) {
            this.source += 'retire(); yield;\n';
        } else if (this.isProcedure || this.inBranchFunction || (this.pauseNest !== null && this.pauseNest.finishing)) {
            this.source += 'retire(); throw globalState.pmRetired;\n';
        } else {
            this.source += 'retire(); return;\n';
        }
    }

    /**
     * Desktop fork (section 489): write the end of this script ("return", "stop this script"): a custom block answers
     * the value, any other script is over. In a branch handed to a stacked custom block call (procedureArguments) the
     * value is noted in "branchReturn", which ends the called block, and this custom block right after that call.
     * @param {string|null} value The JS of the value a custom block answers.
     */
    leaveScript (value) {
        if (!this.isProcedure) {
            this.retire();
        } else if (this.inCallBranch) {
            this.usesBranchReturn = true;
            this.source += `return (branchReturn = new globalState.PmBranchReturn(${value}));\n`;
        } else if (this.pauseNest !== null && this.pauseNest.finishing) {
            // (section 496) in the generator that finishes a round: its caller ends the script
            // (section 499: also from the quick form of a loop in it)
            this.source += `return [${value}];\n`;
        } else {
            this.source += `return ${value};\n`;
        }
    }

    /**
     * The JS of a custom block call, shared by the stacked call and the reporter.
     * @param {object} node The call.
     * @param {object} procedureData The called custom block.
     * @param {boolean} isReporter Whether the call is a reporter.
     * @returns {string} The call.
     */
    procedureCall (node, procedureData, isReporter) {
        const {variant} = node;
        if (!procedureData.yields) {
            return `${this.procedureCallee(variant)}(${this.procedureArguments(node, procedureData, isReporter)})`;
        }
        this.pmMarkYields('Script uses yielding procedure but is not marked as yielding.');
        // Desktop fork (section 499): a plain function that says when it has to pause
        if (this.quickCalls().has(variant)) {
            const call = this.quickCall(node, procedureData, isReporter);
            if (!isReporter) return `if (${call} === unfinished) yield* finishCalls()`;
            this.usesCallAnswer = true;
            return `(callAnswer = ${call}) === unfinished ? yield* finishCalls() : callAnswer`;
        }
        return `yield* ${this.procedureCallee(variant)}(${this.procedureArguments(node, procedureData, isReporter)})`;
    }

    // The call of a custom block's plain function (section 499).
    quickCall (node, procedureData, isReporter) {
        const {variant} = node;
        const callee = this.resumable !== null && variant === this.script.procedureVariant ?
            this.ownScriptName() : `thread.procedures["quick ${sanitize(variant)}"]`;
        return `${callee}(${this.procedureArguments(node, procedureData, isReporter)})`;
    }

    /**
     * @param {object} node A custom block call.
     * @returns {boolean} true if it hands over a branch.
     */
    hasBranches (node) {
        return node.arguments.some(input => input instanceof Array);
    }

    /**
     * The JS of the inputs of a custom block call, shared by the stacked call and the reporter (section 489). A branch
     * becomes a function. What "return" does in it: in a stacked call it ends this script too (leaveScript); in a
     * reporter, whose call is in the middle of a statement, it ends the called block and is its answer, so there the
     * branch notes the returns of calls in it in a "branchReturn" of its own.
     * @param {object} node The call.
     * @param {object} procedureData The called custom block.
     * @param {boolean} isReporter Whether the call is a reporter.
     * @returns {string} The inputs, separated by commas.
     */
    procedureArguments (node, procedureData, isReporter) {
        if (!procedureData.arguments.length) return '';
        return node.arguments.map(input => {
            if (!(input instanceof Array)) return this.descendInput(input).asSafe();
            const {source, isWarp, inBranchFunction, inCallBranch} = this;
            this.source = '';
            this.isWarp = procedureData.isWarp;
            this.inBranchFunction = true;
            this.inCallBranch = !isReporter;
            this.descendStack(input, new Frame(false, undefined, true));
            const own = isReporter && this.source.includes('branchReturn') ? 'let branchReturn;\n' : '';
            const branch = `function*(thread, target, runtime, stage) {${own}${this.source}}`;
            Object.assign(this, {source, isWarp, inBranchFunction, inCallBranch});
            return branch;
        }).join(',');
    }

    /**
     * Desktop fork (section 211): before "continue loop", write the pause the innermost loop makes at the end of each
     * round, if it makes one (list "for each" loops don't).
     */
    pmYieldBeforeContinue () {
        for (let i = this.frames.length - 1; i >= 0; i--) {
            const frame = this.frames[i];
            if (!frame.isLoop) continue;
            if (frame.pmStuckCheck) this.yieldStuckOrNotWarp();
            else if (PM_PAUSING_LOOPS.has(frame.parent)) this.yieldLoop();
            return;
        }
    }

    yieldLoop () {
        if (this.warpTimer) {
            this.yieldStuckOrNotWarp();
        } else {
            this.yieldNotWarp();
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled.
     */
    yieldNotWarp () {
        if (!this.isWarp) {
            this.source += 'yield;\n';
            this.yielded();
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled or if the script seems to be stuck.
     */
    yieldStuckOrNotWarp () {
        if (this.isWarp) {
            this.source += 'if (isStuck()) yield;\n';
        } else {
            this.source += 'yield;\n';
        }
        this.yielded();
    }

    yielded () {
        this.pmMarkYields('Script yielded but is not marked as yielding.');
        // Control may have been yielded to another script -- all bets are off.
        this.resetVariableInputs();
    }

    /**
     * Desktop fork (section 253): this script's code pauses here. A top-level script becomes a generator by that; a
     * custom block cannot change any more (its callers are written for a plain function), so there it is an error
     * as before.
     * @param {string} message The error for a custom block.
     */
    pmMarkYields (message) {
        if (this.script.yields) return;
        if (this.isProcedure) throw new Error(message);
        this.script.yields = true;
    }

    /**
     * Write JS to request a redraw.
     */
    requestRedraw () {
        this.source += 'runtime.requestRedraw();\n';
    }

    safeConstantInput (value) {
        const unsafe = typeof value === 'string' && this.namesOfCostumesAndSounds.has(value);
        return new ConstantInput(value, !unsafe);
    }

    /**
     * Desktop fork (section 149): the input giving a list's name for a data block compiled to inline code, and the
     * site that finds that list as the extension does (section 304: the definition's, src/blocks/shared/ext-lookups.js):
     * for a name fixed in the block one that looks once and again only for another sprite or after a variable was
     * added, deleted or renamed; for any other name the plain one, which looks on every call.
     * @param {object} node The block's node (its opcode).
     * @param {*} input The input's node.
     * @param {string} site The site's name in the definition.
     * @returns {{site: string, name: string}} The site's JS and the name's JS (converted as String does).
     */
    dataName (node, input, site) {
        const compiled = this.descendInput(input);
        const fixed = compiled instanceof ConstantInput;
        return {site: this.sharedSite(node, site, fixed ? {name: compiled.constantValue} : {}, !fixed), name: this.exactString(compiled)};
    }

    /**
     * Desktop fork (section 151): forget the remembered types of this script's variables with this name (a block
     * set a variable found by name), or of all of them when the name is not known now.
     * @param {string|null} name The variable's name.
     */
    forgetVariablesNamed (name) {
        if (name === null) {
            this.resetVariableInputs();
            return;
        }
        const stage = this.target.runtime.getTargetForStage();
        for (const id of Object.keys(this.variableInputs)) {
            const variable = this.target.variables[id] || (stage && stage.variables[id]);
            if (!variable || variable.name === name) delete this.variableInputs[id];
        }
    }

    /**
     * Desktop fork (section 138): JS for an input converted exactly as Cast.toNumber does (asNumber turns -0
     * into 0). Fixed values are converted now.
     * @param {Input} input The compiled input.
     * @returns {string} The JS.
     */
    exactNumber (input) {
        if (input instanceof ConstantInput) return knownValueSource(Cast.toNumber(input.constantValue));
        if (input.type === TYPE_NUMBER) return input.source;
        if (input.type === TYPE_BOOLEAN) return `(+(${input.source}))`;
        return `coreNumber(${input.asUnknown()})`;
    }

    /**
     * Desktop fork (section 138): JS for an input converted exactly as Cast.toString (String) does ("" + value
     * can differ for objects).
     * @param {Input} input The compiled input.
     * @returns {string} The JS.
     */
    exactString (input) {
        if (input instanceof ConstantInput) return `"${sanitize(String(input.constantValue))}"`;
        if (input.type === TYPE_STRING) return input.source;
        if (input.type === TYPE_NUMBER || input.type === TYPE_NUMBER_NAN || input.type === TYPE_BOOLEAN) return `("" + (${input.source}))`;
        return `String(${input.asUnknown()})`;
    }

    /**
     * Desktop fork (section 138): JS for an input converted exactly as Cast.toBoolean does (asBoolean of a text
     * differs for "" and "FALSE").
     * @param {Input} input The compiled input.
     * @returns {string} The JS.
     */
    exactBoolean (input) {
        if (input instanceof ConstantInput) return `${Cast.toBoolean(input.constantValue)}`;
        if (input.type === TYPE_BOOLEAN) return `(${input.source})`;
        if (input.type === TYPE_NUMBER) return `(${input.source} !== 0)`;
        if (input.type === TYPE_NUMBER_NAN) return `(!!(${input.source}))`;
        return `toBoolean(${input.asUnknown()})`;
    }

    /**
     * Desktop fork (section 185): JS of irgen.js coreDirectCall's node, inputs worked out in the block's order.
     * @param {Node} node The node.
     * @returns {string} The JS.
     */
    coreDirectCallSource (node) {
        const args = node.args.map(([name, input]) => `${JSON.stringify(name)}: ${this.rawValue(this.descendInput(input))}`);
        for (const name of Object.keys(node.fields)) args.push(`${JSON.stringify(name)}: "${sanitize(String(node.fields[name]))}"`);
        if (node.list) args.push(`LIST: {id: "${sanitize(node.list.id)}", name: "${sanitize(node.list.name)}"}`);
        const util = node.util === 'io' ? 'coreIoUtil(runtime, target)' : node.util === 'runtime' ? '{target, runtime}' : '{target}';
        return `runtime.ext_${node.object}.${node.method}({${args.join(', ')}}, ${util})`;
    }

    /**
     * Desktop fork (section 138): JS for an input's value as the block's function gets it from the interpreter
     * (a fixed value keeps its type: asUnknown would make "10" a number and undefined null).
     * @param {Input} input The compiled input.
     * @returns {string} The JS.
     */
    rawValue (input) {
        if (input instanceof ConstantInput) {
            const source = knownValueSource(input.constantValue);
            if (source !== null) return source;
        }
        return input.asUnknown();
    }

    /**
     * Desktop fork (roadmap step 4): a pure extension reporter or Boolean (irgen.js getPureExtensionAnswer) is
     * called directly instead of through the compatibility layer: no generator, no thread status checks and not
     * through the extension manager's wrapper, which only converts the arguments; that conversion is written into
     * the call (left out where the input's type already matches, done now for fixed values). The arguments object
     * holds the same values in the same order as the wrapper would pass on. When every input is a fixed value the
     * block runs once now and its answer replaces the call (like section 44). Its answer type lets the code around
     * it skip conversions (numbers may be NaN; text answers stay of unknown type, since the compiler's true/false
     * test for known text differs from Scratch's for "" and "FALSE").
     * @param {*} node The "compat" node, with `pure` set to the answer type from the inventory.
     * @returns {Input} The compiled call or its answer.
     */
    descendPureExtensionBlock (node, plainInline) {
        const opcode = node.opcode;
        const direct = this.target.runtime.getOpcodeFunction(opcode).pmDirect;
        const directName = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}").pmDirect`);
        const type = node.pure === 'number' ? TYPE_NUMBER_NAN : node.pure === 'boolean' ? TYPE_BOOLEAN : TYPE_UNKNOWN;
        const types = new Map(direct.argumentTypes());
        // (section 351: a plain block's answer depends on the project, never folded)
        let fixed = !plainInline && !this.target.runtime.pmNoConstantFolding;
        // [name, source, value known now]
        const args = [];
        const addKnown = (name, value) => {
            const expected = types.get(name);
            if (expected) value = direct.normalize(value, expected);
            const source = knownValueSource(value);
            if (source === null) {
                fixed = false;
                args.push([name, `${directName}.normalize(${JSON.stringify(value)}, "${expected}")`]);
                return;
            }
            args.push([name, source, value]);
        };
        // (section 202) the compiled inputs, for inline code
        const inputs = {};
        for (const inputName of Object.keys(node.inputs)) {
            const inputNode = node.inputs[inputName];
            const input = this.descendInput(inputNode);
            inputs[inputName] = input;
            const source = input.asSafe();
            if (input instanceof ConstantInput || this.foldedNodes.has(inputNode)) {
                // a fixed value: known now, so it is converted now
                let value;
                if (input instanceof ConstantInput) {
                    // (section 151) as the interpreter passes it: typed text stays text ("9", not 9)
                    value = input.constantValue;
                } else {
                    try {
                        value = jsexecute.evalPure(source, this.pureRuntime || (this.pureRuntime = {optimizationUtil: this.target.runtime.optimizationUtil}));
                    } catch (e) {
                        value = null;
                    }
                }
                if (value !== null && typeof value !== 'object') {
                    addKnown(inputName, value);
                    continue;
                }
            }
            fixed = false;
            const expected = types.get(inputName);
            // Desktop fork: also a variable whose type is known from its last "set". Switch (tests only): runtime.pmNoTypedVariableArguments.
            // (section 203) a number by its `type`, not isAlwaysNumberOrNaN: a variable set to text that reads as a number
            // (" 7 ", "1e3") is "always a number" for that, but holds the text, which the wrapper would convert
            if (!expected || ((input instanceof TypedInput || (input instanceof VariableInput && !this.target.runtime.pmNoTypedVariableArguments)) && (
                (expected === 'number' && (input.type === TYPE_NUMBER || input.type === TYPE_NUMBER_NAN)) ||
                (expected === 'boolean' && input.type === TYPE_BOOLEAN) ||
                (expected === 'string' && input.type === TYPE_STRING)))) {
                args.push([inputName, source]);
            } else {
                args.push([inputName, `${directName}.normalize(${source}, "${expected}")`]);
            }
        }
        for (const fieldName of Object.keys(node.fields)) {
            const field = node.fields[fieldName];
            if (typeof field === 'string') {
                addKnown(fieldName, field);
            } else {
                // (as the compatibility layer passes it)
                fixed = false;
                args.push([fieldName, JSON.stringify(field)]);
            }
        }
        // (the compatibility layer always passes "mutation", undefined when the block has none)
        args.push(['mutation', `${JSON.stringify(node.mutation)}`, node.mutation]);
        // arguments the block declares but has no input for: the wrapper converts undefined
        for (const [name] of types) {
            if (!args.some(arg => arg[0] === name)) addKnown(name, undefined);
        }

        if (fixed) {
            const folded = this.foldPureExtensionBlock(direct, args, type);
            if (folded) {
                this.foldedNodes.add(node);
                return folded;
            }
        }

        // Desktop fork (section 202): small blocks become inline code (section 294: their shared definitions with
        // `pure`, src/blocks/shared/ext-pure.js); the direct call below stays for the rest. Switch (tests only):
        // runtime.pmNoPureInline.
        if (plainInline) {
            // (section 351: plainInlineFits made sure the code can be written)
            const inline = this.pureInlineCode(opcode, node, args, inputs, types);
            if (!inline) throw new Error(`plain inline failed: ${opcode}`);
            return inline;
        }
        if (!this.target.runtime.pmNoPureInline && Object.prototype.hasOwnProperty.call(SharedBlocks.blocks, opcode) &&
            SharedBlocks.blocks[opcode].pure) {
            const inline = this.pureInlineCode(opcode, node, args, inputs, types);
            if (inline) return inline;
        }

        let object = '{';
        for (const [name, source] of args) object += `"${sanitize(name)}":${source},`;
        object += '}';
        if (this.target.runtime.pmNoCheapCall) {
            return new TypedInput(`${directName}.call(${object}, globalState.blockUtility)`, type);
        }
        // Desktop fork (section 189): the block's method is called here, as in section 160's plain calls, so that the
        // JS engine sees one known function at each call; the same object, method, `this` and arguments as
        // pmDirect.call, the method looked up after the arguments were worked out. Switch (tests only):
        // runtime.pmNoCheapCall.
        const objectName = this.evaluateOnce(`${directName}.object`);
        const infoName = this.evaluateOnce(`${directName}.blockInfo`);
        this.usesExtensionInputs = true;
        return new TypedInput(`(extensionInputs = ${object}, ` +
            `${objectName}[${JSON.stringify(direct.funcName)}](extensionInputs, globalState.blockUtility, ${infoName}))`, type);
    }

    /**
     * Desktop fork (section 304): one of a lookup block's sites (src/blocks/shared/ext-lookups.js), made once in the
     * compiled script's setup with the values fixed in the block.
     * @param {object} node The block's node (its opcode).
     * @param {string} name The site's name in the definition.
     * @param {object} values The values by the site's $value names.
     * @param {boolean} [plain] Make the site that looks on every call.
     * @returns {string} The JS.
     */
    sharedSite (node, name, values, plain) {
        const literals = {};
        for (const key of Object.keys(values)) literals[key] = `"${sanitize(String(values[key]))}"`;
        return this.evaluateOnce(SharedBlocks.site(node.opcode, name, literals, !!plain));
    }

    /**
     * Desktop fork (section 199): the site that remembers a target's (or each clone's) variable for this ID;
     * runtime.pmNoClonesVarRemember (node.forget) looks on every call.
     * @param {object} node A clones.* node.
     * @param {string} name The site's name in the definition.
     * @param {string} id The variable ID.
     * @returns {string} The JS.
     */
    cloneSite (node, name, id) {
        return this.sharedSite(node, name, {id}, node.forget);
    }

    /**
     * Desktop fork (section 196): the site that remembers a timer.
     * @param {object} node A search.timer* node.
     * @returns {string} The JS.
     */
    timerSite (node) {
        return this.sharedSite(node, 'SITE', {id: node.timer.id, name: node.timer.name});
    }

    /**
     * Desktop fork (section 196): an input as the block's wrapper would convert it.
     * @param {string} opcode The block.
     * @param {string} name The argument's name.
     * @param {*} node The input's node.
     * @returns {string} The JS.
     */
    searchArgument (opcode, name, node) {
        const direct = this.target.runtime.getOpcodeFunction(opcode).pmDirect;
        const expected = new Map(direct.argumentTypes()).get(name);
        const source = this.descendInput(node).asUnknown();
        if (!expected) return source;
        const directName = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}").pmDirect`);
        return `${directName}.normalize(${source}, "${expected}")`;
    }

    /**
     * Desktop fork (section 202): the inline code of a small pure extension block, or null to keep the direct call:
     * when an input is stored out of the order of the block's text (the direct call works inputs out in the order
     * they are stored; that matters for inputs that change something, e.g. pick random), when the block has an input
     * or field the definition does not know, or when a menu's value has no option of its own. Section 294: the code
     * is the block's shared definition (src/blocks/shared/ext-pure.js) with each input as PureInlineArgs gives it by
     * its kind.
     * @param {string} opcode The block's opcode.
     * @param {*} node The "compat" node.
     * @param {Array} args [name, source, value known now] of every argument, as for the direct call.
     * @param {object} inputs The compiled inputs by name.
     * @param {Map} types The type the extension manager converts each argument to.
     * @returns {TypedInput|null} The answer.
     */
    pureInlineCode (opcode, node, args, inputs, types) {
        const definition = SharedBlocks.blocks[opcode];
        const kinds = (definition.inputs || '').split(' ').filter(Boolean).map(entry => entry.split(':'));
        const order = definition.order ? definition.order.split(' ') : kinds.map(([name]) => name);
        let next = 0;
        for (const name of Object.keys(node.inputs)) {
            const at = order.indexOf(name);
            if (at < next) return null;
            next = at + 1;
        }
        for (const name of Object.keys(node.fields)) {
            if (order.indexOf(name) === -1) return null;
        }
        const byName = new Map();
        for (const arg of args) byName.set(arg[0], arg);
        for (const name of order) {
            if (!byName.has(name)) return null;
        }
        const typedVariables = !this.target.runtime.pmNoTypedVariableArguments;
        const a = new PureInlineArgs(byName, inputs, types, typedVariables);
        let option;
        if (definition.menu) {
            const values = [];
            for (const name of definition.menu.split(' ')) {
                const fixed = a.fixed(name);
                if (!fixed) return null;
                values.push(fixed.value);
            }
            option = SharedBlocks.option(opcode, values.length === 1 ? values[0] : values);
            if (option === null) return null;
        }
        const values = {};
        const convert = {r: 'raw', n: 'num', s: 'str', b: 'bool', c: 'cmp'};
        for (const [name, kind] of kinds) values[name] = a[convert[kind]](name);
        const type = {int: TYPE_NUMBER, number: TYPE_NUMBER_NAN, boolean: TYPE_BOOLEAN}[definition.pure || definition.plain] || TYPE_UNKNOWN;
        return new TypedInput(`(${shared(opcode, values, option)})`, type);
    }

    /**
     * Desktop fork (section 351): whether a plain reporter can be written inline from its shared definition
     * (`plain`, src/blocks/shared/ext-plain.js) before any of its inputs is worked out: the same checks as
     * pureInlineCode (inputs stored in the order of the block's text, no unknown input or field, every name of the
     * definition given), and no menu (those definitions have none).
     * @param {*} node The "compat" node.
     * @returns {boolean} Whether descendPureExtensionBlock(node, true) writes the inline code.
     */
    plainInlineFits (node) {
        if (!Object.prototype.hasOwnProperty.call(SharedBlocks.blocks, node.opcode)) return false;
        const definition = SharedBlocks.blocks[node.opcode];
        if (!definition.plain || definition.menu) return false;
        const order = (definition.inputs || '').split(' ').filter(Boolean).map(entry => entry.split(':')[0]);
        let next = 0;
        for (const name of Object.keys(node.inputs)) {
            const at = order.indexOf(name);
            if (at < next) return false;
            next = at + 1;
        }
        for (const name of Object.keys(node.fields)) {
            if (order.indexOf(name) === -1) return false;
        }
        const direct = this.target.runtime.getOpcodeFunction(node.opcode).pmDirect;
        const declared = new Map(direct.argumentTypes());
        return order.every(name => Object.prototype.hasOwnProperty.call(node.inputs, name) ||
            Object.prototype.hasOwnProperty.call(node.fields, name) || declared.has(name));
    }

    /**
     * Desktop fork (roadmap step 4): run a pure extension block whose arguments are all known now and give its
     * answer as a fixed value; null when the answer is not an ordinary number (NaN, infinity, -0), a string or a
     * boolean of the recorded type, or when running it fails: then the block is called as usual.
     * @param {*} direct The block function's `pmDirect`.
     * @param {Array} args [name, source, value] of every argument.
     * @param {number} type The answer type.
     * @returns {Input|null} The answer, or null.
     */
    foldPureExtensionBlock (direct, args, type) {
        const object = {};
        for (const [name, , value] of args) {
            object[name] = (typeof value === 'object' && value !== null) ? JSON.parse(JSON.stringify(value)) : value;
        }
        let value;
        try {
            value = direct.call(object, jsexecute.globalState.blockUtility);
        } catch (e) {
            return null;
        }
        if (typeof value === 'number') {
            if (!Number.isFinite(value) || Object.is(value, -0) || type === TYPE_BOOLEAN) return null;
            return new TypedInput(`(${value})`, type);
        }
        if (typeof value === 'boolean') {
            if (type === TYPE_NUMBER_NAN) return null;
            return new TypedInput(`(${value})`, type);
        }
        if (typeof value === 'string') {
            if (type !== TYPE_UNKNOWN) return null;
            return new TypedInput(`("${sanitize(value)}")`, type);
        }
        return null;
    }

    /**
     * Desktop fork (section 130): call an extension command, reporter or Boolean that is not pure (irgen.js
     * isDirectExtensionCall) without the compatibility layer's generator and without the extension manager's
     * wrapper. The arguments object holds the same values in the same order as the wrapper would pass on (its
     * conversions written into the call as in descendPureExtensionBlock, nothing folded); guardedExtensionCall in
     * jsexecute.js resets the stack frame and the block utility exactly as the compatibility layer does, calls the
     * block and checks whether it returned a promise or changed the script's status; only then the compiled code
     * continues with finishExtensionCall, which finishes the way the compatibility layer would (wait, yield, call
     * the block again).
     * @param {*} node The "compat" node, with `direct` set.
     * @param {boolean} setFlags Whether a wait sets hasResumedFromPromise (last block in a loop).
     * @param {boolean} [isStatement] A command (statement) or an input (expression).
     * @returns {string} The JS of the call.
     */
    generateDirectExtensionCall (node, setFlags, isStatement) {
        const {object, directName} = this.generateDirectExtensionArguments(node);
        const call = `${object}, ${directName}, ${this.isWarp}, "${sanitize(node.id)}"`;
        // Desktop fork (section 132): a block known never to wait (direct-blocks.json) is called without the check
        if (node.plain) {
            const runtime = this.target.runtime;
            if (runtime.pmNoCheapCall) return `directExtensionCall(${call})`;
            // Desktop fork (section 160): the block's method is called here, at the block's own place, instead of
            // through the shared directExtensionCall and pmDirect.call, so that the JS engine sees one known function
            // at each call (it can inline it and leave out the arguments object); the same object, method, `this`
            // and arguments as pmDirect.call, the method looked up when the block runs, after its setup (the same
            // as directExtensionCall's, done after the arguments were worked out). Switch (tests only):
            // runtime.pmNoCheapCall.
            const direct = runtime.getOpcodeFunction(node.opcode).pmDirect;
            const objectName = this.evaluateOnce(`${directName}.object`);
            const infoName = this.evaluateOnce(`${directName}.blockInfo`);
            this.usesExtensionInputs = true;
            // Desktop fork (section 183): a plain call right after another one in the same run (descendStack)
            // finds the setup already done and only names its block. Switch (tests only): runtime.pmNoCheapSetup.
            let setup = 'directExtensionSetup';
            if (this.plainSetupKept && !runtime.pmNoCheapSetup) {
                setup = runtime.pmSetupAudit ? 'directExtensionSetupAudit' : 'directExtensionSetupKept';
            } else {
                this.plainSetupDone = true;
            }
            return `(extensionInputs = ${setup}(${object}, ${this.isWarp}, "${sanitize(node.id)}"), ` +
                `${objectName}[${JSON.stringify(direct.funcName)}](extensionInputs, globalState.blockUtility, ${infoName}))`;
        }
        const runtime = this.target.runtime;
        if (runtime.pmNoCheapCall || runtime.pmNoCheapGuarded) {
            if (isStatement) {
                return `guardedExtensionCall(${call});\nif (extensionCallUnfinished) yield* finishExtensionCall(${this.isWarp}, ${setFlags})`;
            }
            return `extensionAnswer = guardedExtensionCall(${call}), extensionCallUnfinished ? (yield* finishExtensionCall(${this.isWarp}, ${setFlags})) : extensionAnswer`;
        }
        // Desktop fork (section 191): the block's method is called here (generateGuardedCallHere)
        this.usesExtensionFrame = true;
        const setup = `guardedExtensionCallSetup(${object}, extensionFrame = {}, ${this.isWarp}, "${sanitize(node.id)}")`;
        const check = this.generateGuardedCallHere(node, directName, setup, 'extensionFrame');
        if (isStatement) {
            return `if (${check}) yield* finishExtensionCall(${this.isWarp}, ${setFlags})`;
        }
        return `${check} ? (yield* finishExtensionCall(${this.isWarp}, ${setFlags})) : extensionAnswer`;
    }

    /**
     * Desktop fork (section 191): a guarded or branch call (sections 130, 152) calls the block's method at the block's
     * own place, as section 160's plain calls do, so that the JS engine sees one known function at each call; the same
     * object, method, `this` and arguments as pmDirect.call, the method looked up after the arguments and the setup.
     * The answer goes to extensionAnswer; the check says whether the block is unfinished, and hands finishExtensionCall
     * what it needs (it calls pmDirect, so the same method again). The arguments and the stack frame are held in this
     * function: starting a hat can run another script during the call. Switch (tests only): runtime.pmNoCheapGuarded
     * (these calls only) or runtime.pmNoCheapCall.
     * @param {*} node The "compat" node.
     * @param {string} directName The variable holding `pmDirect`.
     * @param {string} setup The JS of the setup, which answers the arguments object.
     * @param {string} frame The JS of what finishExtensionCall takes as its stack frame or branch info.
     * @returns {string} The JS of the call and check, in parentheses; true when the block is unfinished.
     */
    generateGuardedCallHere (node, directName, setup, frame) {
        const direct = this.target.runtime.getOpcodeFunction(node.opcode).pmDirect;
        const objectName = this.evaluateOnce(`${directName}.object`);
        const infoName = this.evaluateOnce(`${directName}.blockInfo`);
        this.usesExtensionInputs = true;
        return `(extensionInputs = ${setup}, ` +
            `extensionAnswer = ${objectName}[${JSON.stringify(direct.funcName)}](extensionInputs, globalState.blockUtility, ${infoName}), ` +
            `guardedExtensionCallCheck(thread, extensionInputs, ${directName}, "${sanitize(node.id)}", ${frame}, extensionAnswer))`;
    }

    /**
     * Desktop fork (section 130): the arguments object of a direct extension call, converted as the extension
     * manager's wrapper would (section 152: also for branch and loop blocks), and the variable holding `pmDirect`.
     * @param {*} node The "compat" node.
     * @returns {{object: string, directName: string}} The JS of the object and the variable's name.
     */
    generateDirectExtensionArguments (node) {
        const opcode = node.opcode;
        const direct = this.target.runtime.getOpcodeFunction(opcode).pmDirect;
        const directName = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}").pmDirect`);
        const types = new Map(direct.argumentTypes());
        const names = new Set();
        let object = '{';
        const add = (name, source) => {
            names.add(name);
            object += `"${sanitize(name)}":${source},`;
        };
        const convert = (name, source) => {
            const expected = types.get(name);
            return expected ? `${directName}.normalize(${source}, "${expected}")` : source;
        };
        const addKnown = (name, value) => {
            const expected = types.get(name);
            if (expected) value = direct.normalize(value, expected);
            const source = knownValueSource(value);
            add(name, source === null ? convert(name, JSON.stringify(value)) : source);
        };
        for (const inputName of Object.keys(node.inputs)) {
            const input = this.descendInput(node.inputs[inputName]);
            if (input instanceof ConstantInput) {
                // (section 151) a fixed value as the interpreter passes it (typed text stays text), converted now
                addKnown(inputName, input.constantValue);
                continue;
            }
            const expected = types.get(inputName);
            // Desktop fork: also a variable whose type is known from its last "set". Switch (tests only): runtime.pmNoTypedVariableArguments.
            // (section 203) a number by its `type`, not isAlwaysNumberOrNaN: a variable set to text that reads as a number
            // (" 7 ", "1e3") is "always a number" for that, but holds the text, which the wrapper would convert
            if (!expected || ((input instanceof TypedInput || (input instanceof VariableInput && !this.target.runtime.pmNoTypedVariableArguments)) && (
                (expected === 'number' && (input.type === TYPE_NUMBER || input.type === TYPE_NUMBER_NAN)) ||
                (expected === 'boolean' && input.type === TYPE_BOOLEAN) ||
                (expected === 'string' && input.type === TYPE_STRING)))) {
                add(inputName, input.asSafe());
            } else {
                add(inputName, convert(inputName, input.asSafe()));
            }
        }
        for (const fieldName of Object.keys(node.fields)) {
            const field = node.fields[fieldName];
            if (typeof field === 'string') addKnown(fieldName, field);
            else add(fieldName, convert(fieldName, JSON.stringify(field)));
        }
        // (the compatibility layer always passes "mutation", undefined when the block has none)
        add('mutation', `${JSON.stringify(node.mutation)}`);
        // arguments the block declares but has no input for: the wrapper converts undefined
        for (const [name] of types) {
            if (!names.has(name)) addKnown(name, undefined);
        }
        object += '}';
        return {object, directName};
    }

    /**
     * Desktop fork (section 152): the call of an Extra Controls branch or loop block's inline code (irgen.js
     * BRANCH_INLINE), which answers the branch to run as the compatibility layer would. Inputs as the compatibility
     * layer passes them (fixed text stays text), in the block's order; a missing one is undefined.
     * @param {*} node The "compat" node, with `branchCall` 'inline'.
     * @param {string} branchVariable The branch info's variable.
     * @returns {string} The JS of the call.
     */
    generateBranchInline (node, branchVariable) {
        const name = node.opcode.slice('SPadvControl_'.length);
        const args = [branchVariable];
        for (const inputName of node.branchInputs) {
            if (!Object.prototype.hasOwnProperty.call(node.inputs, inputName)) {
                args.push('undefined');
                continue;
            }
            const input = this.descendInput(node.inputs[inputName]);
            args.push(input instanceof ConstantInput && typeof input.constantValue === 'string' ?
                input.asString() :
                input.asSafe());
        }
        // (the branch IDs are kept by the extension, read after the inputs as the block does)
        if (name === 'ifPart' || name === 'elsePart') args.push('runtime.ext_SPadvControl');
        return `pmBranchInline_${name}(${args.join(', ')})`;
    }

    /**
     * Generate a call into the compatibility layer.
     * @param {*} node The "compat" kind node to generate from.
     * @param {boolean} setFlags Whether flags should be set describing how this function was processed.
     * @param {string|null} [frameName] Name of the stack frame variable, if any
     * @param {boolean} visualReport if this is being called to get visual reporter content
     * @returns {string} The JS of the call.
     */
    generateCompatibilityLayerCall (node, setFlags, frameName = null, visualReport) {
        const opcode = node.opcode;

        let result = 'yield* executeInCompatibilityLayer({';

        for (const inputName of Object.keys(node.inputs)) {
            const input = node.inputs[inputName];
            if (inputName.startsWith('substack')) {
                result += `"${sanitize(inputName.toLowerCase())}":(function* () {\n`;
                this.descendStack(input, new Frame(true, opcode));
                result += '}),';
                continue;
            }
            const descended = this.descendInput(input);
            // Desktop fork (section 151): typed text stays text, as the interpreter passes it ("9", not 9)
            const compiledInput = descended instanceof ConstantInput && typeof descended.constantValue === 'string' ?
                descended.asString() :
                descended.asSafe();
            result += `"${sanitize(inputName)}":${compiledInput},`;
        }
        for (const fieldName of Object.keys(node.fields)) {
            const field = node.fields[fieldName];
            if (typeof field !== 'string') {
                result += `"${sanitize(fieldName)}":${JSON.stringify(field)},`;
                continue;
            }
            result += `"${sanitize(fieldName)}":"${sanitize(field)}",`;
        }
        result += `"mutation":${JSON.stringify(node.mutation)},`;
        const opcodeFunction = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}")`);
        result += `}, ${opcodeFunction}, ${this.isWarp}, ${setFlags}, "${sanitize(node.id)}", ${frameName}, ${visualReport})`;

        return result;
    }

    getScriptFactoryName () {
        return factoryNameVariablePool.next();
    }

    /**
     * Desktop fork (section 248): what a compiled custom block call calls. A custom block calling itself (same
     * variant) calls its own function by name, which is the function thread.procedures holds for it in this
     * thread; other calls look it up in thread.procedures as before. Off with runtime.pmNoSelfCallByName.
     * @param {string} variant The called custom block's variant.
     * @returns {string} JS for the function to call.
     */
    procedureCallee (variant) {
        if (this.isProcedure && variant === this.script.procedureVariant && !this.target.runtime.pmNoSelfCallByName) {
            return this.ownScriptName();
        }
        return `thread.procedures["${sanitize(variant)}"]`;
    }

    /**
     * Desktop fork (section 248): this script's function name, chosen once (procedureCallee uses it before the
     * function is written).
     * @returns {string} The name.
     */
    ownScriptName () {
        if (!this._ownScriptName) this._ownScriptName = this.getScriptName(this.script.yields && !this.quickSource);
        return this._ownScriptName;
    }

    getScriptName (yields) {
        let name = yields ? generatorNameVariablePool.next() : functionNameVariablePool.next();
        if (this.isProcedure) {
            const simplifiedProcedureCode = this.script.procedureCode
                .replace(/%[\w]/g, '') // remove arguments
                .replace(/[^a-zA-Z0-9]/g, '_') // remove unsafe
                .substring(0, 20); // keep length reasonable
            name += `_${simplifiedProcedureCode}`;
        }
        return name;
    }

    /**
     * Generate the JS to pass into eval() based on the current state of the compiler.
     * @returns {string} JS to pass into eval()
     */
    createScriptFactory () {
        let script = '';

        // Setup the factory
        script += `(function ${this.getScriptFactoryName()}(thread) { `;
        script += 'let __target = thread.target; ';
        script += 'let target = __target; ';
        script += 'const runtime = __target.runtime; ';
        script += 'const stage = runtime.getTargetForStage();\n';
        // Desktop fork (section 238): the number conversion's local, here only for a setup value that converts
        if (Object.keys(this._setupVariables).some(value => value.includes('(pmNum = '))) script += 'let pmNum;\n';
        for (const varValue of Object.keys(this._setupVariables)) {
            const varName = this._setupVariables[varValue];
            script += `const ${varName} = ${varValue};\n`;
        }

        script += this.finishRounds.join('');

        if (this.quickSource) return `${script}${this.writeQuickCall()}}; })`;

        // Generated script
        script += 'return ';
        if (this.script.yields) {
            script += `function* `;
        } else {
            script += `function `;
        }
        script += this.ownScriptName();
        script += ' (';
        if (this.script.arguments.length) {
            const args = [];
            for (let i = 0; i < this.script.arguments.length; i++) {
                args.push(`p${i}`);
            }
            script += args.join(',');
        }
        script += ') {\n';

        // pm: check if we are spoofing the target
        // ex: as (Sprite) {} block needs to replace the target
        // with a different one

        // create new var with target so we can define target as the current one
        script += `let target = __target;\n`;
        script += this.functionStart(this.source);
        if (this.usesCallAnswer) script += 'let callAnswer;\n';
        // Desktop fork (section 160): a plain extension call's arguments object, held in this function
        if (this.usesExtensionInputs) script += 'let extensionInputs;\n';
        if (this.usesExtensionFrame) script += 'let extensionFrame;\n';
        if (this.usesPlainAnswer) script += 'let plainAnswer;\n';
        if (this.usesBranchReturn) script += 'let branchReturn;\n';
        script += `if (thread.spoofing) {\n`;
        script += `target = thread.spoofTarget;\n`;
        script += `};\n`;

        if (!this.isProcedure) {
            script += 'try {\n';
        }

        script += this.source;

        if (!this.isProcedure) {
            script += '} catch (err) {';
            // Desktop fork (section 253): a custom block ended the script (JSGenerator.retire): it is retired already
            script += 'if (err === globalState.pmRetired) return;\n';
            script += `console.log("${sanitize(script)}");\n`;
            script += 'console.error(err);';
            script += `runtime.emit("BLOCK_STACK_ERROR", {`;
            script += `id:"${sanitize(this.script.topBlockId)}",`;
            script += `value:String(err),`;
            // Desktop fork (section 365): the block it most likely came from (the "throw error" block or the last
            // extension block this script called) and whether a clone ran it, for the editor's error comment
            script += `block:thread.stack[0],clone:!thread.target.isOriginal`;
            script += `});\n`;
            script += '}\n';
            script += 'retire();\n';
        }

        script += '}; })';
        return script;
    }

    /**
     * @param {string} source A function's body.
     * @returns {string} The locals its calculations need.
     */
    functionStart (source) {
        let result = '';
        // (section 234) the remainder of an in-place "mod" with a fixed modulus
        if (source.includes('modTemp')) result += 'let modTemp;\n';
        // (section 238) the number conversion's local
        if (source.includes('(pmNum = ')) result += 'let pmNum;\n';
        // (section 499) checkedText's local
        if (source.includes('(pmText = ')) result += 'let pmText;\n';
        return result;
    }

    /**
     * Desktop fork (section 499): the functions of a custom block of quickCalls, in its factory: the plain one, the
     * generator that goes on after a pause, and one for code that can only call a generator (extensions).
     * @returns {string} The JavaScript, without the end of the last function.
     */
    writeQuickCall () {
        const args = this.script.arguments.map((name, i) => `p${i}`);
        const {inputs} = this.resumable;
        const name = this.ownScriptName();
        let script = `const rest = function* (${['target', 'enter', ...args, ...inputs, 'nest'].join(', ')}) {\n`;
        if (this.source.includes('= answer;')) script += 'const answer = globalState.callAnswer;\n';
        script += `${this.functionStart(this.source)}${this.source}};\n`;
        script += `const ${name} = function (${args.join(', ')}) {\nlet target = __target;\n`;
        script += this.functionStart(this.quickSource);
        if (inputs.length) script += `let ${inputs.join(', ')};\n`;
        script += `if (thread.spoofing) target = thread.spoofTarget;\n${this.quickSource}};\n`;
        script += `thread.procedures["quick ${sanitize(this.script.procedureVariant)}"] = ${name};\n`;
        script += `return function* ${this.getScriptName(true)} (${args.join(', ')}) {\n`;
        script += `const answer = ${name}(${args.join(', ')});\nreturn answer === unfinished ? yield* finishCalls() : answer;\n`;
        return script;
    }

    /**
     * Compile this script.
     * @returns {Function} The factory function for the script.
     */
    compile () {
        const quickCall = this.isProcedure && this.script.yields && this.quickCalls().get(this.script.procedureVariant);
        if (quickCall) {
            // Desktop fork (section 499): a plain function, and the generator that goes on after a pause in it
            const inputs = [];
            for (let i = 0; i < quickCall.slots; i++) inputs.push(`s${i}`);
            this.resumable = {places: quickCall.places, rest: false, inputs, nests: new Map()};
            this.quickSource = ' ';
            this.descendStack(quickCall.stack, new Frame(false));
            this.quickSource = `${this.source}return "";\n`;
            this.source = '';
            this.resumable.rest = true;
            this.descendStack(quickCall.stack, new Frame(false));
        } else if (this.script.stack) {
            this.descendStack(this.script.stack, new Frame(false));
        }
        // Desktop fork (section 489): a custom block that ends without "return" answers empty text, not undefined
        if (this.isProcedure) this.source += 'return "";\n';

        // Desktop fork (section 253): a top-level script is a generator when the IR generator saw a block that pauses
        // or waits, or when the code written for it pauses (a "yield" anywhere in it, also one an extension's
        // compiler code wrote, or inside text: then a generator is merely not needed). Otherwise it is a plain
        // function, which Thread.tryCompile() runs without a generator object.
        if (!this.isProcedure && !this.script.yields &&
            (this.target.runtime.pmNoPlainScripts || /\byield\b/.test(this.source))) {
            this.script.yields = true;
        }

        const factory = this.createScriptFactory();
        const fn = jsexecute.scopedEval(factory);
        // Desktop fork (section 404): compiled-table.js keeps the source of every script it compiles
        if (JSGenerator.pmKeepSource) fn.pmSource = factory;

        if (this.debug) {
            log.info(`JS: ${this.target.getName()}: compiled ${this.script.procedureCode || 'script'}`, factory);
        }

        if (JSGenerator.testingApparatus) {
            JSGenerator.testingApparatus.report(this, factory);
        }

        return fn;
    }
}

// Test hook used by automated snapshot testing.
JSGenerator.testingApparatus = null;
// Desktop fork (section 404): set by compiled-table.js while it compiles a project for export
JSGenerator.pmKeepSource = false;

// (irgen.js puts the parts of "change by" and "turn" in order with it, section 501)
JSGenerator.canRunCode = canRunCode;

module.exports = JSGenerator;
