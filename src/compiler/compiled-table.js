/**
 * @fileoverview
 * Desktop fork (section 404): protected exports carry compiled scripts instead of blocks.
 *
 * makeCompiledTable(runtime) is run by the packager on the loaded project at export (packager.js compileScripts):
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
 *    monitors: {<monitor id>: code}}                   monitor threads (runtime.monitorBlocks)
 *   code: {start: <source index>, procs: [[variant, <source index>], ...], yields, hat, vars?} or {failed: <message>}
 *   (vars, section 405: [[id, name, type]] made in the target when the code is first linked)
 *   hat entries of Events Expansion "when I receive (reporter)" also carry msg (block-scan.js hatMessage).
 *
 * Adding code for other keys (a branch or an input that an extension runs as its own thread): compile it with
 * compileKey(runtime, container, target, topBlockId, options) and put the result in that target's `codes` under the
 * thread's cache key; nothing else needs to change.
 */

/**
 * Section 405: block functions that read their own block while the project runs (the engine checked every
 * extension: these are all). For each such block the table keeps its next block and input ids (links) and the code
 * of every thread it starts; in the editor they read the blocks themselves, so nothing changes there.
 *   branches: starts its branches (SUBSTACK, SUBSTACK2, ...) as threads of their own, by the branch's first block
 *   id: only uses its own id
 *   inSprite: runs its THING input as a clicked reporter on any target (Extra Controls "get in sprite")
 *   forceRun: starts the next block of any hat (Events Expansion "force run")
 * Events Expansion "when I receive (reporter)" (hat entries' msg) and the face blocks (scan.face) are kept too.
 */
const RUNTIME_READS = {
    pmControlsExpansion_asNewBroadcast: 'branches',
    pmControlsExpansion_asNewBroadcastArgs: 'branches',
    SPadvControl_newThreadAdv: 'branches',
    SPadvControl_simuRun: 'branches',
    SPadvControl_simuRunModular: 'branches',
    SPadvControl_doThenWhile: 'branches',
    SPadvControl_runInSprite: 'branches',
    SPadvControl_asClone: 'branches',
    SPadvControl_asParent: 'branches',
    SPadvControl_defineFunc: 'branches',
    SPadvControl_loopInd: 'id',
    SPadvControl_loopTimer: 'id',
    SPadvControl_getInSprite: 'inSprite',
    pmEventsExpansion_forceRunEvent: 'forceRun'
};
/**
 * Blocks that run their branch with another sprite as the thread's target: a Controls Expansion "as new broadcast"
 * in there finds its block through that sprite (runtime.pmLookUpBlocksInOtherSprites) and starts its branch there,
 * compiled against it.
 */
const OTHER_SPRITE = new Set(['SPadvControl_runInSprite', 'SPadvControl_asClone']);
const NEW_BROADCAST = new Set(['pmControlsExpansion_asNewBroadcast', 'pmControlsExpansion_asNewBroadcastArgs']);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * The ids in a block's inputs.
 * @param {object} block The block.
 * @returns {object} {<input name>: <block id or null>}.
 */
const inputIds = block => {
    const ids = {};
    for (const name in block.inputs) ids[name] = block.inputs[name].block;
    return ids;
};

/**
 * Compiles one thread's code (as Thread.tryCompile does when it starts) and returns it as table data.
 * @param {Runtime} runtime The runtime.
 * @param {Blocks} container The block container holding the top block.
 * @param {Target} target The target the thread would run on.
 * @param {string} topBlockId The thread's top block.
 * @param {object} options updateMonitor / pmReportValue / stackClick, as set on the thread.
 * @param {function} addSource Gives the index of a factory source in the table.
 * @returns {object} The code entry.
 */
const compileKey = (runtime, container, target, topBlockId, options, addSource) => {
    const Thread = require('../engine/thread');
    const thread = new Thread(topBlockId);
    thread.target = target;
    thread.blockContainer = container;
    if (options.updateMonitor) thread.updateMonitor = true;
    if (options.pmReportValue) thread.pmReportValue = true;
    thread.pushStack(topBlockId);
    let cached;
    if (options.stackClick) {
        // section 405: a clicked thread is never cached; compiled as Thread.tryCompile does for one
        thread.stackClick = true;
        try {
            cached = {success: true, value: require('./compile')(thread)};
        } catch (error) {
            cached = {success: false, value: error};
        }
    } else {
        thread.tryCompile();
        cached = container.getCachedCompileResult(options.pmReportValue ? `${topBlockId}\u0000value` : topBlockId);
    }
    // Desktop fork (section 171): it never runs, so it must not count as running on the target
    thread.target = null;
    if (!cached || !cached.success) return {failed: String(cached ? cached.value : 'not compiled')};
    const result = cached.value;
    return {
        start: addSource(result.startingFunction),
        procs: result.procedureCodes.map(variant => [variant, addSource(result.procedures[variant])]),
        yields: !!result.yields,
        hat: !!result.executableHat
    };
};

/**
 * Compiles every hat script and monitor of the loaded project (packager, at export).
 * @param {Runtime} runtime The runtime with the project loaded and not started.
 * @param {object} [options] allScripts: also the code of scripts without a hat (tests start them by their id).
 * @returns {object} The table.
 */
const makeCompiledTable = (runtime, options = {}) => {
    const JSGenerator = require('./jsgen');
    const BlocksRuntimeCache = require('../engine/blocks-runtime-cache');
    const edgeHats = require('../engine/edge-hats');
    const LazyCostumes = require('../engine/lazy-costumes');
    const LazySounds = require('../engine/lazy-sounds');
    const {usedKeys, broadcastIds, usesFaceBlocks, hatMessage} = require('../engine/block-scan');

    const sources = [];
    const sourceIndex = new Map();
    const addSource = fn => {
        const source = fn && fn.pmSource;
        if (typeof source !== 'string') throw new Error('compiled script without its source');
        let index = sourceIndex.get(source);
        if (typeof index === 'undefined') {
            index = sources.length;
            sources.push(source);
            sourceIndex.set(source, index);
        }
        return index;
    };

    const originals = runtime.targets.filter(target => target.isOriginal);
    // section 405: each target's code entries (another target can add to them before its own turn)
    const codesByTarget = new Map(originals.map(target => [target, {}]));
    const codesOf = target => codesByTarget.get(target);
    const foreign = [];
    const addCode = (codes, key, make) => {
        if (!hasOwn(codes, key)) codes[key] = make();
    };
    const varsBefore = new Map(originals.map(target => [target, new Set(Object.keys(target.variables))]));
    // names a block can name a costume, backdrop or sound by (what the lazy loaders compare)
    const assetNames = new Set();
    for (const target of originals) {
        for (const costume of target.getCostumes()) assetNames.add(costume.name);
        for (const sound of target.getSounds()) assetNames.add(sound.name);
    }

    const table = {v: 1, sources, targets: {}, monitors: {}};
    // section 405: the blocks read while running (RUNTIME_READS), by target
    const reads = new Map(originals.map(target => [target, []]));
    let forceRun = false;
    let otherSprite = false;
    for (const target of originals) {
        const blocks = target.blocks._blocks;
        for (const id in blocks) {
            const opcode = blocks[id].opcode;
            if (!hasOwn(RUNTIME_READS, opcode)) continue;
            reads.get(target).push(blocks[id]);
            if (RUNTIME_READS[opcode] === 'forceRun') forceRun = true;
            if (OTHER_SPRITE.has(opcode)) otherSprite = true;
        }
    }
    JSGenerator.pmKeepSource = true;
    try {
        // compiled fresh, with the source kept
        for (const target of originals) target.blocks.resetCache();
        runtime.monitorBlocks.resetCache();

        for (const target of originals) {
            const blocks = target.blocks;
            const hats = [];
            const codes = codesOf(target);
            const links = {};
            for (const id of blocks.getScripts().slice()) {
                const block = blocks.getBlock(id);
                if (!block) continue;
                if (!runtime.getIsHat(block.opcode)) {
                    if (options.allScripts) codes[id] = compileKey(runtime, blocks, target, id, {}, addSource);
                    continue;
                }
                const hatMeta = runtime._hats[block.opcode];
                const script = new BlocksRuntimeCache._RuntimeScriptCache(blocks, id);
                let plan = false;
                if (hatMeta && (hatMeta.edgeActivated || hatMeta.pmEdgeHat)) {
                    plan = edgeHats.getPlan(script, hatMeta);
                    // JSON has no Infinity: such a hat is checked every time
                    if (plan && !Number.isFinite(plan.value)) plan = false;
                }
                const hat = {id, opcode: block.opcode, fields: script.fieldsOfInputs, plan};
                hats.push(hat);
                codes[id] = compileKey(runtime, blocks, target, id, {}, addSource);
                if (block.opcode === 'pmEventsExpansion_whenMsgReceived') {
                    // section 405: the message it waits for; a reporter runs as a value thread
                    hat.msg = hatMessage(blocks, id);
                    if (hat.msg && hat.msg.reporter) {
                        addCode(codes, `${hat.msg.reporter}\u0000value`, () =>
                            compileKey(runtime, blocks, target, hat.msg.reporter, {pmReportValue: true}, addSource));
                    }
                }
                if (forceRun) {
                    // section 405: "force run" starts the next block of any hat
                    links[id] = [block.next, {}];
                    if (block.next) {
                        const next = block.next;
                        addCode(codes, next, () => compileKey(runtime, blocks, target, next, {}, addSource));
                    }
                }
            }
            for (const read of reads.get(target)) {
                const kind = RUNTIME_READS[read.opcode];
                if (kind === 'forceRun') continue;
                const ids = inputIds(read);
                links[read.id] = [read.next, ids];
                if (kind === 'branches') {
                    for (const name in ids) {
                        const branch = ids[name];
                        if (!name.startsWith('SUBSTACK') || !branch) continue;
                        addCode(codes, branch, () => compileKey(runtime, blocks, target, branch, {}, addSource));
                        if (!otherSprite || !NEW_BROADCAST.has(read.opcode)) continue;
                        for (const other of originals) {
                            if (other === target) continue;
                            foreign.push([other, branch,
                                () => compileKey(runtime, other.blocks, other, branch, {}, addSource)]);
                        }
                    }
                } else if (kind === 'inSprite' && ids.THING) {
                    // the reporter, compiled against each target it can run on (its variables are looked up there)
                    links[ids.THING] = [null, {}];
                    for (const other of originals) {
                        const make = () => compileKey(runtime, blocks, other, ids.THING, {stackClick: true}, addSource);
                        if (other === target) addCode(codes, `${ids.THING}\u0000click`, make);
                        else foreign.push([other, `${ids.THING}\u0000click`, make]);
                    }
                }
            }
            const scan = LazyCostumes.scanBlocks(target);
            const names = Array.from(LazySounds.fieldValues(blocks)).filter(name => assetNames.has(name));
            table.targets[target.id] = {
                hats,
                codes,
                vars: [],
                scan: {
                    names,
                    allCostumes: scan.allCostumes,
                    allBackdrops: scan.allBackdrops,
                    keys: usedKeys(blocks),
                    broadcasts: broadcastIds(blocks),
                    face: usesFaceBlocks(blocks)
                },
                links
            };
        }

        // section 405: code compiled against another sprite than the one whose blocks it is, last and one at a time:
        // compiling creates a variable the sprite lacks in it (irgen _descendVariable); that must not change how the
        // others compile, so it is removed again and the code entry makes it when the game first links it
        // (CompiledTable.result), as compiling it there would
        for (const [other, key, make] of foreign) {
            const codes = codesOf(other);
            if (hasOwn(codes, key)) continue;
            const before = new Set(Object.keys(other.variables));
            const code = make();
            const made = [];
            for (const id of Object.keys(other.variables)) {
                if (before.has(id)) continue;
                const variable = other.variables[id];
                made.push([id, variable.name, variable.type]);
                delete other.variables[id];
                runtime.pmVarNamesVersion++;
            }
            if (made.length) code.vars = made;
            codes[key] = code;
        }

        const monitorBlocks = runtime.monitorBlocks;
        for (const id of Object.keys(monitorBlocks._blocks)) {
            const block = monitorBlocks._blocks[id];
            // only the project's monitors (the editor's palette adds one per reporter with a checkbox; a game has only
            // those made from the project's monitor list, which "show variable" can show)
            if (!block.topLevel || !runtime._monitorState.has(id)) continue;
            const target = (block.targetId && runtime.getTargetById(block.targetId)) || runtime.getEditingTarget() ||
                runtime.getTargetForStage();
            if (!target) continue;
            table.monitors[id] = compileKey(runtime, monitorBlocks, target, id, {updateMonitor: true}, addSource);
        }
    } finally {
        JSGenerator.pmKeepSource = false;
    }

    for (const target of originals) {
        const before = varsBefore.get(target);
        for (const id of Object.keys(target.variables)) {
            if (before.has(id)) continue;
            const variable = target.variables[id];
            table.targets[target.id].vars.push([id, variable.name, variable.type]);
        }
    }
    return table;
};

/**
 * The code of one loaded table, evaluated the first time a script needs it (shared by every container).
 */
class Linker {
    constructor (sources) {
        this.sources = sources;
        this.factories = new Array(sources.length);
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
     * @returns {?object} What Blocks.getCachedCompileResult gives ({success, value}), or null if the table has no
     *     code for it (the thread is then compiled from its blocks; with none it is an empty script).
     */
    result (key) {
        let result = this._results.get(key);
        if (typeof result !== 'undefined') return result;
        if (!hasOwn(this.codes, key)) return null;
        const code = this.codes[key];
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
    const linker = new Linker(table.sources);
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
    RUNTIME_READS,
    compileKey,
    makeCompiledTable,
    installCompiledTable
};
