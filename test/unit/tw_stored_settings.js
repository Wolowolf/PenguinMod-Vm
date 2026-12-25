const {test} = require('tap');
const path = require('path');
const {readFileToBuffer} = require('../fixtures/readProjectFile');
const makeTestStorage = require('../fixtures/make-test-storage');
const VirtualMachine = require('../../src/virtual-machine');

const makeVM = () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    return vm;
};
const project = readFileToBuffer(path.resolve(__dirname, '../fixtures/tw-stored-settings/no-comment.sb3'));

test('saves and loads settings', async t => {
    const vm = makeVM();
    await vm.loadProject(project);
    t.equal(JSON.parse(vm.toJSON()).settings, undefined, 'defaults are not stored');
    vm.setFramerate(45);
    vm.setTurboMode(true);
    vm.setInterpolation(true);
    vm.setRuntimeOptions({disableOffscreenRendering: false, disableDirectionClamping: true});
    vm.setCompilerOptions({warpTimer: false});
    vm.setStageSize(100, 101);
    const saved = vm.toJSON();
    t.same(JSON.parse(saved).settings, {
        framerate: 45,
        interpolation: true,
        turbo: true,
        width: 100,
        height: 101,
        runtimeOptions: {disableOffscreenRendering: false, disableDirectionClamping: true},
        compilerOptions: {warpTimer: false}
    });

    const other = makeVM();
    let turboEvents = 0;
    other.on('TURBO_MODE_ON', () => turboEvents++);
    await other.loadProject(saved);
    t.same(other.runtime.getChangedSettings(), JSON.parse(saved).settings);
    t.equal(turboEvents, 1);

    await other.loadProject(project);
    t.same(other.runtime.getChangedSettings(), {}, 'the next project does not keep them');
    t.end();
});

test('ignores settings it cannot use', async t => {
    const vm = makeVM();
    await vm.loadProject(project);
    const json = JSON.parse(vm.toJSON());
    for (const settings of [null, 5, 'x', [], {framerate: 'a', width: {}, runtimeOptions: 3, compilerOptions: null, turbo: 1}]) {
        await vm.loadProject(JSON.stringify(Object.assign({}, json, {settings})));
        t.same(vm.runtime.getChangedSettings(), {});
    }
    t.end();
});
