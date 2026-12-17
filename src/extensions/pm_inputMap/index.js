// Desktop fork (section 462): Input Map, the way game engines handle input. A project names actions ("jump") and
// binds inputs to each: keys, key combinations ("control + s"), mouse buttons, gamepad buttons and stick directions,
// a finger down anywhere or on a sprite (on-screen buttons for phones). Its blocks ask the action, not the input:
// pressed, just pressed, just released, seconds held, and a hat for pressed / released. Built from Keys+ V2's
// keybinds (an action is a Keys+ "event", each bound input one of its "triggers"); it replaces Keys+ V2, the core
// "when key pressed" / "when key hit" hats and "key hit?", Events Expansion's key hats, Sensing Expansion's key
// reporters and Hyper Sense's key blocking. Keys+ V2's simulated key presses and mouse clicks are kept here.
// Every input is read from the engine's own devices (keyboard, mouse, touch) or the gamepads, once per frame before
// the scripts run, so what the packager's touch controls, its gamepad option or the simulated presses post counts
// too, in the editor and in packaged games on every system.
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const BlockShape = require('../../extension-support/block-shape');
const Cast = require('../../util/cast');
const Keyboard = require('../../io/keyboard');

const ID = 'pmInputMap';

/** The key names of the menu (letters and digits are bound by themselves, any other one character too). */
const KEYS = ['space', 'up arrow', 'down arrow', 'left arrow', 'right arrow', 'enter', 'any key']
    .concat(Keyboard.KEY_NAMES.filter(name => !['space', 'up arrow', 'down arrow', 'left arrow', 'right arrow',
        'enter'].includes(name)))
    .concat('abcdefghijklmnopqrstuvwxyz0123456789'.split(''));
/** Mouse button names, by the button's number. */
const MOUSE = ['left', 'middle', 'right', 'back', 'forward'];
/** Gamepad buttons of the standard layout, by the button's number. */
const PAD = ['a', 'b', 'x', 'y', 'left bumper', 'right bumper', 'left trigger', 'right trigger', 'select', 'start',
    'left stick', 'right stick', 'd-pad up', 'd-pad down', 'd-pad left', 'd-pad right', 'home'];
/** Stick directions: axis number and the side of it. */
const STICKS = {
    'left stick up': [1, -1], 'left stick down': [1, 1], 'left stick left': [0, -1], 'left stick right': [0, 1],
    'right stick up': [3, -1], 'right stick down': [3, 1], 'right stick left': [2, -1], 'right stick right': [2, 1]
};
/** How far a stick or an analog button must go to count as pressed. */
const PRESSED = 0.5;
/** What the page calls a key of the simulated presses (others: the key itself). */
const PAGE_KEYS = {
    'space': ' ', 'up arrow': 'ArrowUp', 'down arrow': 'ArrowDown', 'left arrow': 'ArrowLeft',
    'right arrow': 'ArrowRight', 'enter': 'Enter', 'backspace': 'Backspace', 'delete': 'Delete', 'shift': 'Shift',
    'caps lock': 'CapsLock', 'scroll lock': 'ScrollLock', 'control': 'Control', 'escape': 'Escape',
    'insert': 'Insert', 'home': 'Home', 'end': 'End', 'page up': 'PageUp', 'page down': 'PageDown'
};
const SINGLE_NAMES = new Set(Keyboard.KEY_NAMES);
const FINGER_ON = 'finger on ';

/**
 * @param {string} name - one input of a binding ("a", "mouse left", "gamepad left stick up", "finger on Button")
 * @returns {?object} what to check for it; null for a name that is no input
 */
const parsePart = name => {
    if (name.length === 1) return {kind: 'key', key: name.toUpperCase()};
    if (name === 'any key') return {kind: 'anyKey'};
    if (SINGLE_NAMES.has(name)) return {kind: 'key', key: name};
    if (name.startsWith('mouse ')) {
        const button = MOUSE.indexOf(name.slice(6));
        return button === -1 ? null : {kind: 'mouse', button};
    }
    if (name.startsWith('gamepad ')) {
        const rest = name.slice(8);
        if (Object.prototype.hasOwnProperty.call(STICKS, rest)) {
            return {kind: 'stick', axis: STICKS[rest][0], side: STICKS[rest][1]};
        }
        const button = PAD.indexOf(rest);
        return button === -1 ? null : {kind: 'pad', button};
    }
    if (name === 'finger down') return {kind: 'finger'};
    if (name.startsWith(FINGER_ON) && name.length > FINGER_ON.length) {
        return {kind: 'fingerOn', sprite: name.slice(FINGER_ON.length)};
    }
    return null;
};

/**
 * @param {string} text - a binding: one input, or several that must all be down joined by "+" ("control + s",
 *     "shift++" for shift and the + key)
 * @returns {?Array<object>} its parts; null if one is no input
 */
const parseBinding = text => {
    const tokens = text.split(/\s*\+\s*/);
    const names = [];
    for (let i = 0; i < tokens.length; i++) {
        // two empty pieces in a row are the + key itself
        if (tokens[i] === '' && tokens[i + 1] === '') {
            names.push('+');
            i++;
        } else {
            names.push(tokens[i]);
        }
    }
    const parts = names.map(parsePart);
    return parts.every(part => part) ? parts : null;
};

class InputMap {
    constructor (runtime) {
        this.runtime = runtime;
        /** action name -> {bindings: Map<text, parts>, held, justPressed, justReleased, since} */
        this._actions = new Map();
        /** Keys that went down since the last frame (a tap shorter than a frame still counts for one frame). */
        this._tapped = new Set();
        /** Upper-case or named keys bound to an action: their page default is prevented. */
        this._boundKeys = new Set();
        /** What the bindings need read: the right mouse button, the gamepads. */
        this._needsRight = false;
        this._needsPads = false;
        /** "last input pressed": asked at least once, the inputs down last frame, the answer. */
        this._lastWanted = false;
        this._lastDown = new Set();
        this._last = '';
        this._simulatedX = 0;
        this._simulatedY = 0;

        runtime.on('KEY_HIT', key => this._tapped.add(key));
        runtime.on('BEFORE_EXECUTE', () => this._frame());
        runtime.on('RUNTIME_DISPOSED', () => {
            this._actions.clear();
            this._changed();
            this._last = '';
            this._lastDown.clear();
        });
        if (runtime.pmPage) {
            runtime.pmPage.addEventListener('window', 'keydown', event => this._preventDefault(event));
        }
    }

    getInfo () {
        const action = {type: ArgumentType.STRING, defaultValue: 'jump'};
        const wait = {type: ArgumentType.STRING, menu: 'waitMode', defaultValue: 'without waiting'};
        return {
            id: ID,
            name: 'Input Map',
            color1: '#5F6FC4',
            color2: '#4F5DAD',
            color3: '#3F4B94',
            blocks: [
                {
                    opcode: 'whenAction',
                    blockType: BlockType.HAT,
                    text: 'when action [ACTION] [EVENT]',
                    isEdgeActivated: false,
                    arguments: {
                        ACTION: action,
                        EVENT: {type: ArgumentType.STRING, menu: 'events', defaultValue: 'pressed'}
                    }
                },
                '---',
                {
                    opcode: 'actionPressed',
                    blockType: BlockType.BOOLEAN,
                    text: 'action [ACTION] pressed?',
                    arguments: {ACTION: action}
                },
                {
                    opcode: 'actionJustPressed',
                    blockType: BlockType.BOOLEAN,
                    text: 'action [ACTION] just pressed?',
                    arguments: {ACTION: action}
                },
                {
                    opcode: 'actionJustReleased',
                    blockType: BlockType.BOOLEAN,
                    text: 'action [ACTION] just released?',
                    arguments: {ACTION: action}
                },
                {
                    opcode: 'actionSeconds',
                    blockType: BlockType.REPORTER,
                    text: 'seconds action [ACTION] held',
                    arguments: {ACTION: action}
                },
                '---',
                {
                    opcode: 'bind',
                    blockType: BlockType.COMMAND,
                    text: 'bind [INPUT] to action [ACTION]',
                    arguments: {
                        INPUT: {type: ArgumentType.STRING, menu: 'inputs', defaultValue: 'space'},
                        ACTION: action
                    }
                },
                {
                    opcode: 'unbind',
                    blockType: BlockType.COMMAND,
                    text: 'unbind [INPUT] from action [ACTION]',
                    arguments: {
                        INPUT: {type: ArgumentType.STRING, menu: 'inputs', defaultValue: 'space'},
                        ACTION: action
                    }
                },
                {
                    opcode: 'deleteAction',
                    blockType: BlockType.COMMAND,
                    text: 'delete action [ACTION]',
                    arguments: {ACTION: action}
                },
                {
                    opcode: 'deleteAllActions',
                    blockType: BlockType.COMMAND,
                    text: 'delete all actions'
                },
                '---',
                {
                    opcode: 'inputsOf',
                    blockType: BlockType.REPORTER,
                    blockShape: BlockShape.SQUARE, // always a JSON list
                    text: 'inputs of action [ACTION]',
                    disableMonitor: true,
                    arguments: {ACTION: action}
                },
                {
                    opcode: 'allActions',
                    blockType: BlockType.REPORTER,
                    blockShape: BlockShape.SQUARE, // always a JSON list
                    text: 'all actions'
                },
                {
                    opcode: 'lastInput',
                    blockType: BlockType.REPORTER,
                    text: 'last input pressed'
                },
                '---',
                {
                    opcode: 'getMap',
                    blockType: BlockType.REPORTER,
                    blockShape: BlockShape.SQUARE, // always a JSON object
                    text: 'input map'
                },
                {
                    opcode: 'setMap',
                    blockType: BlockType.COMMAND,
                    text: 'set input map to [MAP]',
                    arguments: {
                        MAP: {type: ArgumentType.STRING, defaultValue: '{"jump": ["space", "gamepad a"]}'}
                    }
                },
                '---',
                {
                    opcode: 'pressKey',
                    blockType: BlockType.COMMAND,
                    text: 'press key [KEY] for [SECONDS] seconds and [AND_WAIT]',
                    arguments: {
                        KEY: {type: ArgumentType.STRING, menu: 'keys', defaultValue: 'space'},
                        SECONDS: {type: ArgumentType.NUMBER, defaultValue: 0.1},
                        AND_WAIT: wait
                    }
                },
                {
                    opcode: 'clickMouse',
                    blockType: BlockType.COMMAND,
                    text: 'click [BUTTON] mouse button at x: [X] y: [Y] for [SECONDS] seconds and [AND_WAIT]',
                    arguments: {
                        BUTTON: {type: ArgumentType.STRING, menu: 'mouseButtons', defaultValue: '0'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        SECONDS: {type: ArgumentType.NUMBER, defaultValue: 0.1},
                        AND_WAIT: wait
                    }
                },
                {
                    opcode: 'moveMouse',
                    blockType: BlockType.COMMAND,
                    text: 'move mouse to x: [X] y: [Y]',
                    arguments: {
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }
                }
            ],
            menus: {
                events: {acceptReporters: false, items: ['pressed', 'released']},
                inputs: {acceptReporters: true, items: 'getInputsMenu'},
                keys: {acceptReporters: true, items: KEYS.filter(key => key !== 'any key')},
                mouseButtons: {
                    acceptReporters: false,
                    items: MOUSE.slice(0, 3).map((text, value) => ({text, value: String(value)}))
                },
                waitMode: {
                    acceptReporters: false,
                    items: [{text: 'continue', value: 'without waiting'}, {text: 'wait', value: 'and wait'}]
                }
            }
        };
    }

    getInputsMenu () {
        return KEYS
            .concat(MOUSE.map(name => `mouse ${name}`))
            .concat(PAD.map(name => `gamepad ${name}`))
            .concat(Object.keys(STICKS).map(name => `gamepad ${name}`))
            .concat(['finger down'])
            .concat(this.runtime.getSpriteNames().map(name => FINGER_ON + name));
    }

    // The bindings changed: what they need read again.
    _changed () {
        this._boundKeys.clear();
        this._needsRight = false;
        this._needsPads = false;
        for (const state of this._actions.values()) {
            for (const parts of state.bindings.values()) {
                for (const part of parts) {
                    if (part.kind === 'key') this._boundKeys.add(part.key);
                    else if (part.kind === 'mouse' && part.button === 2) this._needsRight = true;
                    else if (part.kind === 'pad' || part.kind === 'stick') this._needsPads = true;
                }
            }
        }
    }

    // A bound key does not do its page default (scrolling, browser shortcuts) while nothing else has the focus.
    _preventDefault (event) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.target !== document && event.target !== document.body) return;
        const key = this.runtime.ioDevices.keyboard.scratchKeyOf(event.key);
        if (key && this._boundKeys.has(key)) event.preventDefault();
    }

    _pads () {
        if (typeof navigator === 'undefined' || !navigator.getGamepads) return [];
        try {
            return Array.from(navigator.getGamepads()).filter(pad => pad && pad.connected);
        } catch (e) {
            // a page that embeds the game may forbid gamepads (permissions policy): no gamepads then
            return [];
        }
    }

    // Whether the input is down this frame.
    _isDown (part, keys, pads) {
        const {mouse, touch} = this.runtime.ioDevices;
        switch (part.kind) {
        case 'key': return keys.has(part.key);
        case 'anyKey': return keys.size > 0;
        case 'mouse': return mouse.getButtonIsDown(part.button);
        case 'pad': return pads.some(pad => {
            const button = pad.buttons[part.button];
            return !!button && (button.pressed || button.value >= PRESSED);
        });
        case 'stick': return pads.some(pad => (pad.axes[part.axis] || 0) * part.side >= PRESSED);
        case 'finger': return touch.getDownCount() > 0;
        case 'fingerOn': {
            if (touch.getDownCount() === 0) return false;
            const sprite = this.runtime.getSpriteTargetByName(part.sprite);
            if (!sprite) return false;
            return sprite.sprite.clones.some(clone => clone.visible && touch.getFingerOn(clone) !== -1);
        }
        }
        return false;
    }

    // Once per frame, before the scripts: the state of every action, and the hats of those that changed.
    _frame () {
        if (this._actions.size === 0 && !this._lastWanted) {
            this._tapped.clear();
            return;
        }
        const keys = new Set(this.runtime.ioDevices.keyboard.getAllKeysPressed());
        for (const key of this._tapped) keys.add(key);
        this._tapped.clear();
        const pads = this._needsPads || this._lastWanted ? this._pads() : [];
        const now = this.runtime.pmDateNow();
        let pressed = false;
        let released = false;
        for (const state of this._actions.values()) {
            let held = false;
            for (const parts of state.bindings.values()) {
                if (parts.every(part => this._isDown(part, keys, pads))) {
                    held = true;
                    break;
                }
            }
            state.justPressed = held && !state.held;
            state.justReleased = !held && state.held;
            if (state.justPressed) {
                state.since = now;
                pressed = true;
            }
            if (state.justReleased) released = true;
            state.held = held;
        }
        if (this._lastWanted) this._findLast(keys, pads);
        if (pressed) this.runtime.startHats(`${ID}_whenAction`, {EVENT: 'pressed'});
        if (released) this.runtime.startHats(`${ID}_whenAction`, {EVENT: 'released'});
    }

    // "last input pressed": the name of an input that went down since the last frame.
    _findLast (keys, pads) {
        const down = new Set();
        for (const key of keys) down.add(key.length === 1 ? key.toLowerCase() : key);
        const mouse = this.runtime.ioDevices.mouse;
        for (let button = 0; button < MOUSE.length; button++) {
            if (mouse.getButtonIsDown(button)) down.add(`mouse ${MOUSE[button]}`);
        }
        for (const pad of pads) {
            PAD.forEach((name, i) => {
                if (this._isDown({kind: 'pad', button: i}, keys, [pad])) down.add(`gamepad ${name}`);
            });
            for (const name in STICKS) {
                if ((pad.axes[STICKS[name][0]] || 0) * STICKS[name][1] >= PRESSED) down.add(`gamepad ${name}`);
            }
        }
        if (this.runtime.ioDevices.touch.getDownCount() > 0) down.add('finger down');
        for (const name of down) {
            if (!this._lastDown.has(name)) this._last = name;
        }
        this._lastDown = down;
    }

    _state (args) {
        return this._actions.get(Cast.toString(args.ACTION));
    }

    whenAction (args) {
        const state = this._state(args);
        if (!state) return false;
        return args.EVENT === 'released' ? state.justReleased : state.justPressed;
    }

    actionPressed (args) {
        const state = this._state(args);
        return !!state && state.held;
    }

    actionJustPressed (args) {
        const state = this._state(args);
        return !!state && state.justPressed;
    }

    actionJustReleased (args) {
        const state = this._state(args);
        return !!state && state.justReleased;
    }

    actionSeconds (args) {
        const state = this._state(args);
        if (!state || !state.held) return 0;
        return (this.runtime.pmDateNow() - state.since) / 1000;
    }

    bind (args) {
        const text = Cast.toString(args.INPUT).trim();
        const parts = parseBinding(text);
        if (!parts) return;
        const name = Cast.toString(args.ACTION);
        let state = this._actions.get(name);
        if (!state) {
            state = {bindings: new Map(), held: false, justPressed: false, justReleased: false, since: 0};
            this._actions.set(name, state);
        }
        state.bindings.set(text, parts);
        this._changed();
    }

    unbind (args) {
        const state = this._state(args);
        if (!state) return;
        state.bindings.delete(Cast.toString(args.INPUT).trim());
        this._changed();
    }

    deleteAction (args) {
        this._actions.delete(Cast.toString(args.ACTION));
        this._changed();
    }

    deleteAllActions () {
        this._actions.clear();
        this._changed();
    }

    inputsOf (args) {
        const state = this._state(args);
        return JSON.stringify(state ? Array.from(state.bindings.keys()) : []);
    }

    allActions () {
        return JSON.stringify(Array.from(this._actions.keys()));
    }

    lastInput () {
        if (!this._lastWanted) {
            this._lastWanted = true;
            // asking the right button tells the stage to keep its own menu away
            this.runtime.ioDevices.mouse.getButtonIsDown(2);
        }
        return this._last;
    }

    getMap () {
        const map = {};
        for (const [name, state] of this._actions) map[name] = Array.from(state.bindings.keys());
        return JSON.stringify(map);
    }

    // The whole map at once, e.g. one saved with "input map": {"action": ["input", ...], ...}. Text that is not such
    // an object changes nothing; inputs that are not inputs are left out.
    setMap (args) {
        let map;
        try {
            map = JSON.parse(Cast.toString(args.MAP));
        } catch (e) {
            return;
        }
        if (!map || typeof map !== 'object' || Array.isArray(map)) return;
        this._actions.clear();
        for (const name of Object.keys(map)) {
            const inputs = Array.isArray(map[name]) ? map[name] : [map[name]];
            for (const input of inputs) this.bind({INPUT: input, ACTION: name});
            if (!this._actions.has(name)) {
                this._actions.set(name, {bindings: new Map(), held: false, justPressed: false, justReleased: false,
                    since: 0});
            }
        }
        this._changed();
    }

    // Runs callback after the given seconds; with "and wait" the block waits until then.
    _later (seconds, andWait, callback) {
        const ms = Cast.toNumber(seconds) * 1000;
        if (Cast.toString(andWait) === 'and wait') {
            return new Promise(resolve => {
                this.runtime.pmSetTimeout(() => {
                    callback();
                    resolve();
                }, ms);
            });
        }
        this.runtime.pmSetTimeout(callback, ms);
        // no Promise at all, otherwise the block waits for 1 frame
    }

    pressKey (args) {
        const name = Cast.toString(args.KEY);
        const key = Object.prototype.hasOwnProperty.call(PAGE_KEYS, name) ? PAGE_KEYS[name] : name;
        const keyboard = this.runtime.ioDevices.keyboard;
        keyboard.postData({key, isDown: true});
        return this._later(args.SECONDS, args.AND_WAIT, () => keyboard.postData({key, isDown: false}));
    }

    // The mouse at the simulated place, given in the stage's own size so it lands exactly there.
    _postMouse (data) {
        const {stageWidth, stageHeight} = this.runtime;
        this.runtime.ioDevices.mouse.postData(Object.assign({
            canvasWidth: stageWidth,
            canvasHeight: stageHeight,
            x: this._simulatedX + (stageWidth / 2),
            y: (stageHeight / 2) - this._simulatedY
        }, data));
    }

    clickMouse (args) {
        const button = Cast.toNumber(args.BUTTON);
        this._simulatedX = Cast.toNumber(args.X);
        this._simulatedY = Cast.toNumber(args.Y);
        this._postMouse({isDown: true, button});
        return this._later(args.SECONDS, args.AND_WAIT, () => this._postMouse({isDown: false, button}));
    }

    moveMouse (args) {
        this._simulatedX = Cast.toNumber(args.X);
        this._simulatedY = Cast.toNumber(args.Y);
        this._postMouse({});
    }
}

module.exports = InputMap;
