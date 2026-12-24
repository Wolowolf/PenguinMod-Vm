/**
 * @fileoverview
 * Desktop fork (section 503): the one door to the parts of the engine that only turn blocks into scripts: the
 * compiler, the compiled table's maker and the reader of a project file's blocks. An exported game carries its
 * scripts compiled (compiled-table.js) and has no blocks, so it leaves these parts out: the packager's build puts
 * src/scaffolding/compiler-parts.js in this file's place, where each of them is undefined unless that game needs
 * them. Everything outside these parts must reach them through here (a direct require would put them back into
 * every game) and do without them when they are missing.
 */
module.exports = {
    get compile () {
        return require('./compile');
    },
    get IRGenerator () {
        return require('./irgen');
    },
    get JSGenerator () {
        return require('./jsgen');
    },
    get makeCompiledTable () {
        return require('./make-compiled-table');
    },
    get loadBlocks () {
        return require('../serialization/load-blocks');
    }
};
