/**
 * @fileoverview
 * Desktop fork (section 404): exported games carry compiled scripts instead of blocks (section 503: every export,
 * not only protected ones, and the game leaves out the compiler: parts.js).
 *
 * makeCompiledTable(runtime) (make-compiled-table.js) is run by the packager on the loaded project at export (packager.js compileScripts):
 * it compiles every hat script and every monitor with the game's own settings and returns plain data. Each script's
 * code is the factory source JSGenerator writes and evaluates (jsexecute.scopedEval): it refers to variables, lists
 * and broadcasts by id and to block functions through runtime.getOpcodeFunction / the extension objects, and links
 * to the runtime when a thread starts, exactly as a freshly compiled script does. installCompiledTable gives the
 * table to the block containers of the loaded game (Blocks.pmInstallTable): startHats finds the hats there
 * (BlocksRuntimeCache.getScripts) and Thread.tryCompile takes the code there (Blocks.getCachedCompileResult), so the
 * game never compiles a script and carries no blocks.
 *
 * Table (plain JSON, in project.json as `pmCompiled`):
 *   {v: 1,
 *    sources: [factory source, ...]                    shared by every code entry below
 *    targets: {<target id>: {
 *        hats: [{id, opcode, fields, plan}, ...]       every hat script, in the target's script order;
 *                                                      fields: what startHats matches (RuntimeScriptCache
 *                                                      fieldsOfInputs), plan: the edge-hat plan (sections 63,
 *                                                      127, 128; false: checked every time)
 *        codes: {<key>: code}                          compiled code, by Thread.tryCompile's cache key: the top
 *                                                      block id (`${id}\u0000value` for a pmReportValue thread,
 *                                                      `${id}\u0000click` for a clicked one, section 405)
 *        vars: [[id, name, type], ...]                 variables compiling created (irgen makes a missing one)
 *        scan: {names, allCostumes, allBackdrops,      what lazy-costumes.js, lazy-sounds.js, the gamepad,
 *               keys, broadcasts, face}                emitWorkspaceUpdate and face sensing read from the blocks
 *                                                      (block-scan.js)
 *        links: {<block id>: [next, {<input>: id}]}    section 405: what block functions read of their own block
 *                                                      while running (RUNTIME_READS), served by Blocks.getBlock
 *                                                      when the block is missing (_getForeignBlock)}},
 *    monitors: {<monitor id>: code},                   monitor threads (runtime.monitorBlocks)
 *    empty: code}                                      section 503: the script of a block that does not exist
 *   code: {start: <source index>, procs: [[variant, <source index>], ...], yields, hat, vars?} or {failed: <message>}
 *   (vars, section 405: [[id, name, type]] made in the target when the code is first linked)
 *   hat entries of Events Expansion "when I receive (reporter)" also carry msg (block-scan.js hatMessage).
 *
 * Adding code for other keys (a branch or an input that an extension runs as its own thread): compile it with
 * compileKey(runtime, container, target, topBlockId, options) and put the result in that target's `codes` under the
 * thread's cache key; nothing else needs to change.
 */

const log = require('../util/log');

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * The code of one loaded table, evaluated the first time a script needs it (shared by every container).
 */
class Linker {
    constructor (table) {
        this.sources = table.sources;
        this.factories = new Array(table.sources.length);
        this.empty = table.empty;
        // keys asked for that the table has no code for (tests read it: every script must be in the table)
        this.missed = new Set();
    }

    /**
     * Section 503: a thread without code, as one started at a block that does not exist (an empty branch).
     * @param {string} key The thread's cache key.
     * @returns {object} The empty script's code.
     */
    noCode (key) {
        // no block at all (null, or a click on none) is ordinary
        if (key && !/^(null|undefined)?(\u0000|$)/.test(key) && !this.missed.has(key)) {
            this.missed.add(key);
            log.warn('no compiled script for block', key);
        }
        return this.empty;
    }

    factory (index) {
        let factory = this.factories[index];
        if (!factory) {
            factory = this.factories[index] = require('./jsexecute').scopedEval(this.sources[index]);
        }
        return factory;
    }
}

/**
 * One block container's part of the table (Blocks.pmInstallTable).
 */
class CompiledTable {
    constructor (linker, entry, target) {
        this.linker = linker;
        // section 405: the target the entry is for (null: monitors)
        this.target = target || null;
        this.hats = entry.hats || [];
        this.codes = entry.codes || {};
        this.scan = entry.scan || {
            names: [],
            allCostumes: false,
            allBackdrops: false,
            keys: [],
            broadcasts: [],
            face: false
        };
        this.links = entry.links || {};
        this._results = new Map();
        this._links = new Map();
        this._hatsById = null;
    }

    /**
     * Section 405: what the table keeps of a block that block functions read while running.
     * @param {string} id The block's id.
     * @returns {?object} {id, next, inputs: {<name>: {name, block}}} (no opcode, no fields), or undefined.
     */
    link (id) {
        let block = this._links.get(id);
        if (block) return block;
        if (!hasOwn(this.links, id)) return;
        const [next, ids] = this.links[id];
        const inputs = {};
        for (const name in ids) inputs[name] = {name, block: ids[name]};
        block = {id, next, inputs};
        this._links.set(id, block);
        return block;
    }

    /**
     * Section 405: the message of an Events Expansion "when I receive (reporter)" hat (block-scan.js hatMessage).
     * @param {string} id The hat's id.
     * @returns {?object} {name} or {reporter}, or null.
     */
    hatMessage (id) {
        if (!this._hatsById) this._hatsById = new Map(this.hats.map(hat => [hat.id, hat]));
        const hat = this._hatsById.get(id);
        return (hat && hat.msg) || null;
    }

    /**
     * @param {string} key Thread.tryCompile's cache key.
     * @returns {object} What Blocks.getCachedCompileResult gives ({success, value}); the empty script when the table
     *     has no code for it (section 503: there are no blocks to compile it from).
     */
    result (key) {
        let result = this._results.get(key);
        if (typeof result !== 'undefined') return result;
        const code = hasOwn(this.codes, key) ? this.codes[key] : this.linker.noCode(key);
        if (code.failed) {
            result = {success: false, value: new Error(code.failed)};
        } else {
            // section 405: variables compiling this code made in the target (code compiled against another sprite)
            if (code.vars && this.target) {
                for (const [id, name, type] of code.vars) {
                    for (const target of this.target.sprite ? this.target.sprite.clones : [this.target]) {
                        if (!hasOwn(target.variables, id)) target.createVariable(id, name, type);
                    }
                }
            }
            const procedures = {};
            const procedureCodes = [];
            for (const [variant, index] of code.procs) {
                procedures[variant] = this.linker.factory(index);
                procedureCodes.push(variant);
            }
            result = {success: true, value: {
                startingFunction: this.linker.factory(code.start),
                procedures,
                procedureCodes,
                yields: code.yields,
                executableHat: code.hat
            }};
        }
        this._results.set(key, result);
        return result;
    }
}

/**
 * Gives a loaded project's table to its block containers (sb3.js deserialize, whole projects only). Without a
 * table, any table left from the last project is removed.
 * @param {Runtime} runtime The runtime.
 * @param {?object} table project.json's pmCompiled.
 * @param {Array<Target>} targets The project's targets.
 * @param {function} jsonIdOf A target's id in project.json (what the table is keyed by).
 */
const installCompiledTable = (runtime, table, targets, jsonIdOf) => {
    if (!table || table.v !== 1) {
        runtime.monitorBlocks.pmInstallTable(null);
        return;
    }
    const linker = new Linker(table);
    for (const target of targets) {
        const id = jsonIdOf(target);
        const entry = typeof id === 'string' && hasOwn(table.targets, id) ? table.targets[id] : null;
        if (!entry) continue;
        for (const [varId, name, type] of entry.vars || []) target.createVariable(varId, name, type);
        target.blocks.pmInstallTable(new CompiledTable(linker, entry, target));
    }
    runtime.monitorBlocks.pmInstallTable(new CompiledTable(linker, {codes: table.monitors}));
};

module.exports = {
    installCompiledTable
};
