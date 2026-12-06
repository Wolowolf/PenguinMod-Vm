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
 *                                                      block id (`${id}\u0000value` for a pmReportValue thread)
 *        vars: [[id, name, type], ...]                 variables compiling created (irgen makes a missing one)
 *        scan: {names, allCostumes, allBackdrops,      what lazy-costumes.js, lazy-sounds.js, the gamepad and
 *               keys, broadcasts}                      emitWorkspaceUpdate read from the blocks (block-scan.js)}},
 *    monitors: {<monitor id>: code}}                   monitor threads (runtime.monitorBlocks)
 *   code: {start: <source index>, procs: [[variant, <source index>], ...], yields, hat} or {failed: <message>}
 *
 * Adding code for other keys (a branch or an input that an extension runs as its own thread): compile it with
 * compileKey(runtime, container, target, topBlockId, options) and put the result in that target's `codes` under the
 * thread's cache key; nothing else needs to change.
 */

/** Opcodes whose block functions read blocks while the project runs: a project that uses one keeps its blocks. */
const BLOCK_READER_OPCODES = {
    // start a branch of the block as a new thread
    pmControlsExpansion_asNewBroadcast: 'Controls Expansion "as new broadcast"',
    pmControlsExpansion_asNewBroadcastArgs: 'Controls Expansion "as new broadcast with data"',
    // read the hat's input block / the next block of a hat
    pmEventsExpansion_whenMsgReceived: 'Events Expansion "when I receive (reporter)"',
    pmEventsExpansion_forceRunEvent: 'Events Expansion "force run"',
    // the camera's face detector starts only when a scan of the blocks finds one of these
    videoSensing_goToPart: 'face sensing',
    videoSensing_pointInFaceTiltDirection: 'face sensing',
    videoSensing_setSizeToFaceSize: 'face sensing',
    videoSensing_whenTilted: 'face sensing',
    videoSensing_whenSpriteTouchesPart: 'face sensing',
    videoSensing_whenFaceDetected: 'face sensing',
    videoSensing_faceIsDetected: 'face sensing',
    videoSensing_faceTilt: 'face sensing',
    videoSensing_faceSize: 'face sensing'
};
/** Extensions any of whose blocks reads blocks (or whose credits scan them): a project using one keeps its blocks. */
const BLOCK_READER_EXTENSIONS = {
    SPadvControl: 'Extra Controls',
    SPmbpCST: 'My Blocks Plus',
    pooiod7Dictation: 'Dictation (credits)',
    pmTextToSpeech: 'Text to Speech (credits)'
};

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * Why this project needs its blocks while it runs (empty: it does not).
 * @param {Runtime} runtime The runtime with the project loaded.
 * @returns {Array<string>} One line per reason.
 */
const findBlockReaders = runtime => {
    const reasons = new Set();
    for (const target of runtime.targets) {
        if (!target.isOriginal) continue;
        const blocks = target.blocks._blocks;
        for (const id in blocks) {
            const opcode = blocks[id].opcode;
            if (typeof opcode !== 'string') continue;
            if (hasOwn(BLOCK_READER_OPCODES, opcode)) reasons.add(BLOCK_READER_OPCODES[opcode]);
            const extension = opcode.slice(0, opcode.indexOf('_'));
            if (hasOwn(BLOCK_READER_EXTENSIONS, extension)) reasons.add(BLOCK_READER_EXTENSIONS[extension]);
        }
    }
    return Array.from(reasons);
};

/**
 * Compiles one thread's code (as Thread.tryCompile does when it starts) and returns it as table data.
 * @param {Runtime} runtime The runtime.
 * @param {Blocks} container The block container holding the top block.
 * @param {Target} target The target the thread would run on.
 * @param {string} topBlockId The thread's top block.
 * @param {object} options updateMonitor / pmReportValue, as set on the thread.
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
    thread.tryCompile();
    // Desktop fork (section 171): it never runs, so it must not count as running on the target
    thread.target = null;
    const cached = container.getCachedCompileResult(options.pmReportValue ? `${topBlockId}\u0000value` : topBlockId);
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
 * @returns {object} {readers: [...]} when the project needs its blocks, otherwise the table.
 */
const makeCompiledTable = (runtime, options = {}) => {
    const readers = findBlockReaders(runtime);
    if (readers.length) return {readers};

    const JSGenerator = require('./jsgen');
    const BlocksRuntimeCache = require('../engine/blocks-runtime-cache');
    const edgeHats = require('../engine/edge-hats');
    const LazyCostumes = require('../engine/lazy-costumes');
    const LazySounds = require('../engine/lazy-sounds');
    const {usedKeys, broadcastIds} = require('../engine/block-scan');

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
    const varsBefore = new Map(originals.map(target => [target, new Set(Object.keys(target.variables))]));
    // names a block can name a costume, backdrop or sound by (what the lazy loaders compare)
    const assetNames = new Set();
    for (const target of originals) {
        for (const costume of target.getCostumes()) assetNames.add(costume.name);
        for (const sound of target.getSounds()) assetNames.add(sound.name);
    }

    const table = {v: 1, sources, targets: {}, monitors: {}};
    JSGenerator.pmKeepSource = true;
    try {
        // compiled fresh, with the source kept
        for (const target of originals) target.blocks.resetCache();
        runtime.monitorBlocks.resetCache();

        for (const target of originals) {
            const blocks = target.blocks;
            const hats = [];
            const codes = {};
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
                hats.push({id, opcode: block.opcode, fields: script.fieldsOfInputs, plan});
                codes[id] = compileKey(runtime, blocks, target, id, {}, addSource);
            }
            const scan = LazyCostumes.scanBlocks(target);
            const names = Array.from(LazySounds.fieldValues(blocks)).filter(name => assetNames.has(name));
            table.targets[target.id] = {
                hats,
                codes,
                vars: [],
                scan: {names, allCostumes: scan.allCostumes, allBackdrops: scan.allBackdrops, keys: usedKeys(blocks),
                    broadcasts: broadcastIds(blocks)}
            };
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
    constructor (linker, entry) {
        this.linker = linker;
        this.hats = entry.hats || [];
        this.codes = entry.codes || {};
        this.scan = entry.scan || {names: [], allCostumes: false, allBackdrops: false, keys: [], broadcasts: []};
        this._results = new Map();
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
        target.blocks.pmInstallTable(new CompiledTable(linker, entry));
    }
    runtime.monitorBlocks.pmInstallTable(new CompiledTable(linker, {codes: table.monitors}));
};

module.exports = {
    BLOCK_READER_OPCODES,
    BLOCK_READER_EXTENSIONS,
    findBlockReaders,
    compileKey,
    makeCompiledTable,
    installCompiledTable
};
