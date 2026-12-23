// Section 486: hats queued between two frames start at the beginning of the next one, in the run order.
// Section 498: edge-activated hats of different types that start in the same frame, in the run order too.
const test = require('tap').test;
const Runtime = require('../../src/engine/runtime');
const Blocks = require('../../src/engine/blocks');
const Thread = require('../../src/engine/thread');

Thread.prototype.tryCompile = () => {}; // only the order matters here

const hat = (id, opcode, y, priority, fields = {}) => ({
    id, opcode, inputs: {}, fields, next: null, parent: null, topLevel: true, shadow: false, x: 0, y, priority
});
const makeTarget = (rt, name, hats) => {
    const blocks = new Blocks(rt);
    for (const block of hats) blocks.createBlock(block);
    const target = {id: name, blocks, variables: {}, sprite: {name}, isStage: false, isOriginal: true};
    target.dispose = target.onStopAll = () => {};
    rt.addTarget(target);
    return target;
};
// hats started without compiling or running them
const setup = () => {
    const rt = new Runtime();
    rt._hats.this = rt._hats.named = {restartExistingThreads: true};
    rt._hats.scroll = {restartExistingThreads: false};
    rt.sequencer.stepThreads = () => [];
    rt._pushMonitors = () => {};
    const a = makeTarget(rt, 'A', [
        hat('a1', 'this', 500, 0), hat('a2', 'named', 0, 0), hat('a3', 'this', 900, -3), hat('a4', 'scroll', 100, 0)
    ]);
    const b = makeTarget(rt, 'B', [hat('b1', 'named', 0, -9), hat('b2', 'scroll', 50, 0)]);
    return {rt, a, b, order: () => rt.threads.map(thread => thread.topBlock).join(' ')};
};

test('queued hats start in the next frame, in the run order, whatever order they came in', t => {
    for (const reverse of [false, true]) {
        const {rt, a, order} = setup();
        const requests = [['this', null, a], ['named', null], ['scroll', null]];
        if (reverse) requests.reverse();
        for (const request of requests) rt.queueHats(...request);
        t.equal(rt.threads.length, 0);
        rt._step();
        t.equal(order(), 'a3 a2 a4 a1 b1 b2');
        rt._step();
        t.equal(order(), 'a3 a2 a4 a1 b1 b2');
    }
    t.end();
});

test('a running script restarts at its place, new ones come after it', t => {
    const {rt, a, order} = setup();
    rt.queueHats('this', null, a);
    rt._step();
    const first = rt.threads[1];
    rt.queueHats('named', null, a);
    rt.queueHats('this', null, a);
    rt._step();
    t.equal(order(), 'a3 a1 a2');
    t.not(rt.threads[1], first);
    t.end();
});

test('the same request twice, a deleted sprite, stop all', t => {
    const {rt, a, b, order} = setup();
    rt.removeAllListeners('PROJECT_STOP_ALL'); // the block packages need whole sprites
    for (let i = 0; i < 5; i++) rt.queueHats('scroll', {KEY_OPTION: 'up'});
    rt.queueHats('scroll', {KEY_OPTION: 'down'});
    t.equal(rt._pmQueuedHats.length, 2);
    rt.stopAll();
    rt._step();
    t.equal(order(), '');
    rt.queueHats('named', null, a);
    rt.queueHats('named', null, b);
    rt.disposeTarget(a);
    rt.removeExecutable(a);
    rt._step();
    t.equal(order(), 'b1');
    t.end();
});

test('an exported game without blocks: the order of its compiled table', t => {
    const {rt, a} = setup();
    a.blocks._pmTable = {hats: [{id: 'z'}, {id: 'm'}]};
    t.equal(a.blocks.getScriptPlace('m'), 1);
    t.equal(rt.targets[1].blocks.getScriptPlace('b2'), 1);
    t.end();
});

// edge-activated hats: `no` lists the scripts whose check answers no (their thread has ended when startHats returns)
const setupEdge = no => {
    const rt = new Runtime();
    rt._hats = {timer: {edgeActivated: true}, other: {}, anything: {edgeActivated: true}, plugin: {edgeActivated: true}};
    rt.sequencer.stepThreads = () => [];
    rt._pushMonitors = () => {};
    const startHats = rt.startHats;
    rt.startHats = function (...args) {
        const threads = startHats.apply(this, args);
        for (const thread of threads || []) if (no.includes(thread.topBlock)) thread.status = Thread.STATUS_DONE;
        return threads;
    };
    makeTarget(rt, 'A', [
        hat('a1', 'plugin', 0, 0), hat('a2', 'anything', 100, 0), hat('a3', 'timer', 200, 0), hat('a4', 'anything', 900, -1)
    ]);
    makeTarget(rt, 'B', [hat('b1', 'timer', 50, 0), hat('b2', 'plugin', 0, 0)]);
    return {rt, order: () => rt.threads.filter(x => x.status !== Thread.STATUS_DONE).map(x => x.topBlock).join(' ')};
};

test('edge-activated hats of different types start in the run order', t => {
    for (const [no, expected] of [
        [[], 'a4 a1 a2 a3 b2 b1'],
        [['a1', 'b1'], 'a4 a2 a3 b2'],
        [['a2', 'a4', 'a3', 'b1'], 'a1 b2'],
        [['a1', 'a2', 'a3', 'a4', 'b1', 'b2'], '']
    ]) {
        const {rt, order} = setupEdge(no);
        rt._step();
        t.equal(order(), expected);
        t.equal(rt.threads.length, 6);
        t.equal(new Set(rt.threads).size, 6);
    }
    t.end();
});

test('scripts that already run keep their place before new edge-activated ones', t => {
    const {rt, order} = setupEdge(['a1', 'a2', 'a4', 'b2', 'b1']);
    rt._step();
    t.equal(order(), 'a3');
    const running = rt.threads.find(x => x.topBlock === 'a3');
    rt.startHats = Runtime.prototype.startHats;
    rt._step();
    t.equal(order(), 'a3 a4 a1 a2 b2 b1');
    t.equal(rt.threads[0], running);
    t.end();
});
