const test = require('tap').test;
const MouseWheel = require('../../src/io/mouseWheel');
const Runtime = require('../../src/engine/runtime');

test('spec', t => {
    const rt = new Runtime();
    const mw = new MouseWheel(rt);

    t.type(mw, 'object');
    t.type(mw.postData, 'function');
    t.end();
});

test('blocks activated by scrolling', t => {
    let _queueHatsArgs;
    const rt = {
        on: () => {},
        queueHats: (...args) => {
            _queueHatsArgs = args;
        }
    };
    const mw = new MouseWheel(rt);

    _queueHatsArgs = null;
    mw.postData({
        deltaY: -1
    });
    t.strictEquals(_queueHatsArgs[0], 'event_whenmousescrolled');
    t.strictEquals(_queueHatsArgs[1].KEY_OPTION, 'up');

    _queueHatsArgs = null;
    mw.postData({
        deltaY: +1
    });
    t.strictEquals(_queueHatsArgs[0], 'event_whenmousescrolled');
    t.strictEquals(_queueHatsArgs[1].KEY_OPTION, 'down');

    _queueHatsArgs = null;
    mw.postData({
        deltaY: 0
    });
    t.strictEquals(_queueHatsArgs, null);

    t.end();
});
