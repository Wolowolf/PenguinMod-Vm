const fs = require('fs');
const path = require('path');
const {test} = require('tap');
// the extension manager needs the page's XML parser when it is loaded
global.DOMParser = global.DOMParser || class {
    parseFromString () {
        return {};
    }
};
const ExtensionManager = require('../../src/extension-support/extension-manager');
const VM = require('../../src/virtual-machine');

const extension = id => ({getInfo: () => ({id, name: id, blocks: []})});

test('isBuiltinExtension', t => {
    const manager = new ExtensionManager(new VM());
    t.equal(manager.isBuiltinExtension('pen'), true);
    t.equal(manager.isBuiltinExtension('lksdfjlskdf'), false);
    t.end();
});

test('loadExtension: unknown IDs and addresses are refused', async t => {
    const manager = new VM().extensionManager;
    for (const id of ['', 'lksdfjlskdf', 'toString', 'https://example.com/a.js', 'data:application/javascript;,']) {
        await t.rejects(manager.loadExtension(id), `refuses "${id}"`);
    }
    t.end();
});

test('loadExtension: a chunk is fetched once, also for simultaneous calls, and again after a failure', async t => {
    const manager = new VM().extensionManager;
    let fetched = 0;
    let fail = true;
    manager.builtinExtensions.late = () => {
        fetched++;
        if (fail) return Promise.reject(new Error('no chunk'));
        return Promise.resolve({start: () => ({registered: Promise.resolve(extension('late'))})});
    };
    await t.rejects(manager.loadExtension('late'));
    t.equal(manager.isExtensionLoaded('late'), false);
    fail = false;
    const both = await Promise.all([manager.loadExtension('late'), manager.loadExtension('late')]);
    t.same(both, [['late'], ['late']]);
    t.equal(manager.isExtensionLoaded('late'), true);
    await manager.loadExtension('late');
    t.equal(fetched, 2);
    t.end();
});

test('every file the list names exists, and a chunk is named after its extension', t => {
    const file = path.join(__dirname, '../../src/extension-support/extension-manager.js');
    const lines = fs.readFileSync(file, 'utf8').matchAll(
        /^ {4}(\w+): \(\) => (?:require|import)\((?:\/\* webpackChunkName: "ext-(\w+)" \*\/ )?'(\.\.\/extensions\/[^']+)'\)/gm);
    const manager = new ExtensionManager(new VM());
    const ids = [];
    for (const [, id, chunk, source] of lines) {
        ids.push(id);
        t.ok(require.resolve(path.join(path.dirname(file), source)), id);
        if (chunk) t.equal(chunk, id);
    }
    t.same(ids, Object.keys(manager.getBuiltInExtensionsList()));
    t.end();
});
