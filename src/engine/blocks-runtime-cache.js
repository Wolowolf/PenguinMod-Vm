/**
 * @fileoverview
 * The BlocksRuntimeCache caches data about the top block of scripts so that
 * Runtime can iterate a targeted opcode and iterate the returned set faster.
 * Many top blocks need to match fields as well as opcode, since that matching
 * compares strings in uppercase we can go ahead and uppercase the cached value
 * so we don't need to in the future.
 */

/**
 * A set of cached data about the top block of a script.
 * @param {Blocks} container - Container holding the block and related data
 * @param {string} blockId - Id for whose block data is cached in this instance
 * @param {object} [hat] - Desktop fork (section 404): the hat's entry in a compiled table (no blocks)
 */
class RuntimeScriptCache {
    constructor (container, blockId, hat) {
        /**
         * Container with block data for blockId.
         * @type {Blocks}
         */
        this.container = container;

        /**
         * ID for block this instance caches.
         * @type {string}
         */
        this.blockId = blockId;

        /**
         * PMDESKTOP_EDGEHATS (section 63): what this edge-activated hat's condition reads (edge-hats.js), set on
         * the first check. Declared here so every cache entry keeps the same shape.
         * @type {object|boolean|undefined}
         */
        this.edgeHatPlan = undefined;

        if (hat) {
            this.edgeHatPlan = hat.plan;
            this.fieldsOfInputs = hat.fields;
            return;
        }

        const block = container.getBlock(blockId);
        const fields = container.getFields(block);

        /**
         * Formatted fields or fields of input blocks ready for comparison in
         * runtime.
         *
         * This is a clone of parts of the targeted blocks. Changes to these
         * clones are limited to copies under RuntimeScriptCache and will not
         * appear in the original blocks in their container. This copy is
         * modified changing the case of strings to uppercase. These uppercase
         * values will be compared later by the VM.
         * @type {object}
         */
        this.fieldsOfInputs = Object.assign({}, fields);
        if (Object.keys(fields).length === 0) {
            const inputs = container.getInputs(block);
            for (const input in inputs) {
                if (!inputs.hasOwnProperty(input)) continue;
                const id = inputs[input].block;
                const inputBlock = container.getBlock(id);
                const inputFields = container.getFields(inputBlock);
                Object.assign(this.fieldsOfInputs, inputFields);
            }
        }
        for (const key in this.fieldsOfInputs) {
            const field = this.fieldsOfInputs[key] = Object.assign({}, this.fieldsOfInputs[key]);
            if (field.value.toUpperCase) {
                field.value = field.value.toUpperCase();
            }
        }
    }
}

/**
 * Get an array of scripts from a block container prefiltered to match opcode.
 * @param {Blocks} container - Container of blocks
 * @param {string} opcode - Opcode to filter top blocks by
 */
exports.getScripts = function () {
    throw new Error('blocks.js has not initialized BlocksRuntimeCache');
};

/**
 * Exposed RuntimeScriptCache class used by integration in blocks.js.
 * @private
 */
exports._RuntimeScriptCache = RuntimeScriptCache;

require('./blocks');

// Projects can make message names up while they run: past this many, the remembered names start anew.
const MAX_REMEMBERED_MESSAGES = 200;

/**
 * Desktop fork (section 528): the "when I receive" scripts of a message, remembered per name as it is sent, so that
 * sending neither changes its case nor compares it with every hat. Kept in the container's cache, so it goes away
 * whenever its blocks change. Not in blocks.js: Map is Immutable's there.
 * @param {Blocks} blocks - Container of blocks
 * @param {string} message - The message's name, in any case
 * @returns {Array.<RuntimeScriptCache>} - The matching scripts, in script order (not to be changed)
 */
exports.getBroadcastScripts = function (blocks, message) {
    let broadcasts = blocks._cache.broadcasts;
    if (!broadcasts) {
        broadcasts = blocks._cache.broadcasts = {
            scripts: exports.getScripts(blocks, 'event_whenbroadcastreceived'),
            byMessage: new Map()
        };
    }
    const {scripts, byMessage} = broadcasts;
    if (scripts.length === 0) return scripts;
    let matching = byMessage.get(message);
    if (!matching) {
        const name = message.toUpperCase();
        matching = scripts.filter(script => script.fieldsOfInputs.BROADCAST_OPTION.value === name);
        if (byMessage.size >= MAX_REMEMBERED_MESSAGES) byMessage.clear();
        byMessage.set(message, matching);
    }
    return matching;
};
