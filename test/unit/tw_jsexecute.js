const {test} = require('tap');
const jsexecute = require('../../src/compiler/jsexecute');
const Cast = require('../../src/util/cast');
const {parse} = require('@babel/parser');
const {stringify} = require('@turbowarp/json');

const evaluateRuntimeFunction = functionName => jsexecute.scopedEval(functionName);

// Desktop fork (section 515): every name the helpers declare
const parseHelpers = source => parse(source, {
    sourceType: 'script', allowReturnOutsideFunction: true, attachComment: false
}).program.body;
const names = parseHelpers(jsexecute.allHelpers())
    .filter(statement => statement.type === 'VariableDeclaration')
    .flatMap(statement => statement.declarations)
    .flatMap(({id}) => (id.properties ? id.properties.map(property => property.value.name) : id.name));

test('every helper can be used alone', t => {
    t.ok(names.length > 100);
    for (const name of names) {
        t.doesNotThrow(() => evaluateRuntimeFunction(name), name);
    }
    t.end();
});

test('all helpers can be used together', t => {
    jsexecute.scopedEval(names.join(';'));
    t.end();
});

// Desktop fork (section 515)
test('helpers without comments are the same code', t => {
    const tree = source => JSON.stringify(parseHelpers(source), (key, value) => (
        ['start', 'end', 'loc', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(key) ?
            void 0 : value
    ));
    const full = jsexecute.allHelpers();
    const short = jsexecute.helpersFor(full.match(/[\w$]+/g));
    t.equal(tree(short), tree(full));
    t.ok(short.length < full.length);
    t.end();
});

test('scripts get only the helpers they use', t => {
    t.equal(jsexecute.helpersFor(['target', 'runtime', 'toString']), '');
    t.notMatch(jsexecute.helpersFor(['isStuck']), 'compareEqual');
    t.match(jsexecute.helpersFor(['listContains']), 'const compareEqualSlow = ');
    t.match(jsexecute.helpersFor(['finishExtensionCall']), 'let extensionCallState');
    t.end();
});

test('comparison functions are equivalent to Cast.compare', t => {
    const VALUES = [
        0,
        -0,
        1,
        '0',
        '',
        '.',
        true,
        false,
        'true',
        'false',
        'true ',
        'apple',
        'Apple',
        'Apple ',
        ' 123',
        ' 123.0',
        '+123.5',
        123,
        0.23,
        '0.23',
        '.23',
        '-.23',
        '0.0',
        NaN,
        'NaN',
        Infinity,
        -Infinity,
        'Infinity',
        '-Infinity',
        '\t',
        '\r\n\u00a0'
    ];
    const compareEqual = evaluateRuntimeFunction('compareEqual');
    const compareGreaterThan = evaluateRuntimeFunction('compareGreaterThan');
    const compareLessThan = evaluateRuntimeFunction('compareLessThan');
    for (const a of VALUES) {
        for (const b of VALUES) {
            // Because there are so many tests, calling t.ok() each time is actually quite slow,
            // so only call into tap when something failed.
            const cast = Cast.compare(a, b);
            if (compareEqual(a, b) !== (cast === 0)) {
                t.fail(`${stringify(a)} should be === ${stringify(b)}`);
            }
            if (compareGreaterThan(a, b) !== (cast > 0)) {
                t.fail(`${stringify(a)} should be > ${stringify(b)}`);
            }
            if (compareLessThan(a, b) !== (cast < 0)) {
                t.fail(`${stringify(a)} should be < ${stringify(b)}`);
            }
        }
    }
    t.end();
});
