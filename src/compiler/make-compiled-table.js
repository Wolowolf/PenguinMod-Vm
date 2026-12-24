/**
 * @fileoverview
 * Desktop fork (section 404, a file of its own since section 503): makes the compiled table of a loaded project, at
 * export. compiled-table.js explains the format and is the part the exported game uses.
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

    const table = {v: 1, sources, targets: {}, monitors: {}, empty: null};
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

        // section 503: what a thread started at a block that does not exist runs (compiled as a clicked one, so it
        // is not remembered under the id '')
        const stage = runtime.getTargetForStage();
        table.empty = compileKey(runtime, stage.blocks, stage, '', {stackClick: true}, addSource);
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

module.exports = makeCompiledTable;
