const Cast = require('../util/cast');

/**
 * Names used internally for keys used in scratch, also known as "scratch keys".
 * @enum {string}
 */
const KEY_NAME = {
    SPACE: 'space',
    LEFT: 'left arrow',
    UP: 'up arrow',
    RIGHT: 'right arrow',
    DOWN: 'down arrow',
    ENTER: 'enter',
    // tw: extra keys
    BACKSPACE: 'backspace',
    DELETE: 'delete',
    SHIFT: 'shift',
    // Desktop fork (section 469): each shift on its own, alt, tab and the function keys
    LEFT_SHIFT: 'left shift',
    RIGHT_SHIFT: 'right shift',
    ALT: 'alt',
    TAB: 'tab',
    CAPS_LOCK: 'caps lock',
    SCROLL_LOCK: 'scroll lock',
    CONTROL: 'control',
    ESCAPE: 'escape',
    INSERT: 'insert',
    HOME: 'home',
    END: 'end',
    PAGE_UP: 'page up',
    PAGE_DOWN: 'page down'
};
for (let n = 1; n <= 12; n++) KEY_NAME[`F${n}`] = `f${n}`;

/**
 * Desktop fork (section 469): the keyboard event's key name of each named Scratch key, the name it is pressed with
 * (left and right shift also give their event code, the side of the key). Older key names a browser may still give
 * ("Left", "Up", ...) come after, so the first name of each key is the one simulated presses use.
 * @type {Array<Array<string>>} [event key, Scratch key, event code]
 */
const EVENT_KEYS = [
    [' ', KEY_NAME.SPACE], ['ArrowLeft', KEY_NAME.LEFT], ['ArrowUp', KEY_NAME.UP], ['ArrowRight', KEY_NAME.RIGHT],
    ['ArrowDown', KEY_NAME.DOWN], ['Enter', KEY_NAME.ENTER],
    // tw: extra keys
    ['Backspace', KEY_NAME.BACKSPACE], ['Delete', KEY_NAME.DELETE], ['Shift', KEY_NAME.SHIFT],
    ['Shift', KEY_NAME.LEFT_SHIFT, 'ShiftLeft'], ['Shift', KEY_NAME.RIGHT_SHIFT, 'ShiftRight'],
    ['Alt', KEY_NAME.ALT], ['Tab', KEY_NAME.TAB], ['CapsLock', KEY_NAME.CAPS_LOCK],
    ['ScrollLock', KEY_NAME.SCROLL_LOCK], ['Control', KEY_NAME.CONTROL], ['Escape', KEY_NAME.ESCAPE],
    ['Insert', KEY_NAME.INSERT], ['Home', KEY_NAME.HOME], ['End', KEY_NAME.END], ['PageUp', KEY_NAME.PAGE_UP],
    ['PageDown', KEY_NAME.PAGE_DOWN],
    ['Left', KEY_NAME.LEFT], ['Up', KEY_NAME.UP], ['Right', KEY_NAME.RIGHT], ['Down', KEY_NAME.DOWN]
];
for (let n = 1; n <= 12; n++) EVENT_KEYS.push([`F${n}`, KEY_NAME[`F${n}`]]);
/** Event key name -> Scratch key (only keys without a side). */
const FROM_EVENT_KEY = new Map();
/** Event code -> the Scratch key of that side ("ShiftLeft" -> "left shift"). */
const SIDE_OF_CODE = new Map();
/** Scratch key -> {key, code} of the event that presses it. */
const TO_EVENT = new Map();
for (const [key, name, code] of EVENT_KEYS) {
    if (code) SIDE_OF_CODE.set(code, name);
    else if (!FROM_EVENT_KEY.has(key)) FROM_EVENT_KEY.set(key, name);
    if (!TO_EVENT.has(name)) TO_EVENT.set(name, code ? {key, code} : {key});
}

/**
 * An set of the names of scratch keys.
 * @type {Set<string>}
 */
const KEY_NAME_SET = new Set(Object.values(KEY_NAME));

class Keyboard {
    constructor (runtime) {
        /**
         * List of currently pressed scratch keys.
         * A scratch key is:
         * A key you can press on a keyboard, excluding modifier keys.
         * An uppercase string of length one;
         *     except for special key names for arrow keys and space (e.g. 'left arrow').
         * Can be a non-english unicode letter like: æ ø ש נ 手 廿.
         * @type{Array.<string>}
         */
        this._keysPressed = [];
        /**
         * Reference to the owning Runtime.
         * Can be used, for example, to activate hats.
         * @type{!Runtime}
         */
        this.runtime = runtime;
        this._numeralKeyCodesToStringKey = new Map();
    }

    /**
     * Convert from a keyboard event key name to a Scratch key name.
     * @param  {string} keyString the input key string.
     * @return {string} the corresponding Scratch key, or an empty string.
     */
    _keyStringToScratchKey (keyString) {
        keyString = Cast.toString(keyString);
        // Convert space, arrows and the other named keys to their Scratch key names.
        const named = FROM_EVENT_KEY.get(keyString);
        if (named) return named;
        // Ignore modifier keys
        if (keyString.length > 1) {
            return '';
        }
        // tw: toUpperCase() happens later. We need to track key case.
        return keyString;
    }

    /**
     * Convert from a block argument to a Scratch key name.
     * @param  {string} keyArg the input arg.
     * @return {string} the corresponding Scratch key.
     */
    _keyArgToScratchKey (keyArg) {
        // If a number was dropped in, try to convert from ASCII to Scratch key.
        if (typeof keyArg === 'number') {
            // Check for the ASCII range containing numbers, some punctuation,
            // and uppercase letters.
            if (keyArg >= 48 && keyArg <= 90) {
                return String.fromCharCode(keyArg);
            }
            switch (keyArg) {
            case 32: return KEY_NAME.SPACE;
            case 37: return KEY_NAME.LEFT;
            case 38: return KEY_NAME.UP;
            case 39: return KEY_NAME.RIGHT;
            case 40: return KEY_NAME.DOWN;
            }
        }

        keyArg = Cast.toString(keyArg);

        // If the arg matches a special key name, return it.
        // No special keys have a name that is only 1 character long, so we can avoid the lookup
        // entirely in the most common case.
        if (keyArg.length > 1 && KEY_NAME_SET.has(keyArg)) {
            return keyArg;
        }

        // Use only the first character.
        if (keyArg.length > 1) {
            keyArg = keyArg[0];
        }

        // Check for the space character.
        if (keyArg === ' ') {
            return KEY_NAME.SPACE;
        }
        // tw: support Scratch 2 hacked blocks
        // There are more hacked blocks but most of them get mangled by Scratch 2 -> Scratch 3 conversion
        if (keyArg === '\r') {
            // this probably belongs upstream
            return KEY_NAME.ENTER;
        }
        if (keyArg === '\u001b') {
            return KEY_NAME.ESCAPE;
        }

        return keyArg.toUpperCase();
    }

    /**
     * The Scratch key a keyboard event's key name stands for, as the pressed keys keep it.
     * Desktop fork (section 462): its own function, shared with the Input Map extension.
     * @param  {string} keyString the event's key name.
     * @return {string} the key (a single letter upper case), or an empty string for keys Scratch ignores.
     */
    scratchKeyOf (keyString) {
        // tw: convert single letter keys to uppercase because of changes in _keyStringToScratchKey
        const scratchKeyCased = this._keyStringToScratchKey(keyString);
        return scratchKeyCased.length === 1 ? scratchKeyCased.toUpperCase() : scratchKeyCased;
    }

    /**
     * Keyboard DOM event handler.
     * @param  {object} data Data from DOM event.
     */
    postData (data) {
        if (!data.key) return;
        const scratchKey = this.scratchKeyOf(data.key);
        if (scratchKey === '') return;
        // Desktop fork (section 469): a shift also counts as its side ("left shift"), and "shift" stays down
        // while the other shift is. A shift let go with no shift held any more (shiftKey false) lets go of both
        // sides: Windows may send no key up for the first of two held shifts.
        if (scratchKey === KEY_NAME.SHIFT) {
            const side = SIDE_OF_CODE.get(data.code);
            if (side) this._setKey(side, data.isDown);
            if (!data.isDown) {
                if (data.shiftKey === false) {
                    this._setKey(KEY_NAME.LEFT_SHIFT, false);
                    this._setKey(KEY_NAME.RIGHT_SHIFT, false);
                } else if (this._keysPressed.indexOf(KEY_NAME.LEFT_SHIFT) > -1 ||
                    this._keysPressed.indexOf(KEY_NAME.RIGHT_SHIFT) > -1) return;
            }
        }
        this._setKey(scratchKey, data.isDown);
        // Fix for https://github.com/LLK/scratch-vm/issues/2271
        if (data.hasOwnProperty('keyCode')) {
            const keyCode = data.keyCode;
            if (this._numeralKeyCodesToStringKey.has(keyCode)) {
                const lastKeyOfSameCode = this._numeralKeyCodesToStringKey.get(keyCode);
                if (lastKeyOfSameCode !== scratchKey) {
                    const indexToUnpress = this._keysPressed.indexOf(lastKeyOfSameCode);
                    if (indexToUnpress !== -1) {
                        this._keysPressed.splice(indexToUnpress, 1);
                    }
                }
            }
            this._numeralKeyCodesToStringKey.set(keyCode, scratchKey);
        }
    }

    /**
     * Press or let go of one Scratch key.
     * @param {string} scratchKey the key.
     * @param {boolean} isDown whether it went down.
     */
    _setKey (scratchKey, isDown) {
        const index = this._keysPressed.indexOf(scratchKey);
        if (isDown) {
            this.runtime.emit('KEY_PRESSED', scratchKey);
            // If not already present, add to the list.
            if (index < 0) {
                // pm: key isnt present? we hit it for the first time (Desktop fork (section 462): the Input Map
                // extension counts it as down for the next frame even if it is let go before)
                this.runtime.emit('KEY_HIT', scratchKey);
                this._keysPressed.push(scratchKey);
            }
        } else if (index > -1) {
            // If already present, remove from the list.
            this._keysPressed.splice(index, 1);
        }
    }

    /**
     * Desktop fork (section 469): let go of every key, when the page loses the focus (its key ups go elsewhere, e.g.
     * after alt + tab).
     */
    releaseAll () {
        this._keysPressed.length = 0;
    }

    /**
     * Get key down state for a specified key.
     * @param  {Any} keyArg key argument.
     * @return {boolean} Is the specified key down?
     */
    getKeyIsDown (keyArg) {
        if (keyArg === 'any') {
            return this._keysPressed.length > 0;
        }
        const scratchKey = this._keyArgToScratchKey(keyArg);
        return this._keysPressed.indexOf(scratchKey) > -1;
    }
    // pm: why dont we expose all keys?
    getAllKeysPressed () {
        return this._keysPressed;
    }
}

/**
 * Desktop fork (section 462): the names of the keys that are not one character ("space", "up arrow", ...), for
 * the Input Map extension's key menu and its check of key names.
 * @type {Array<string>}
 */
Keyboard.KEY_NAMES = Object.values(KEY_NAME);

/**
 * Desktop fork (section 469): the keyboard event that presses a Scratch key, for simulated presses.
 * @param {string} scratchKey a key name ("left shift", "f5") or a single character.
 * @returns {{key: string, code: (string|undefined)}} the event's key name (and the side's code for a shift side).
 */
Keyboard.eventOf = scratchKey => TO_EVENT.get(scratchKey) || {key: scratchKey};

module.exports = Keyboard;
