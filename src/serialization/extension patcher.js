class extensionsPatch {
    /**
     * constructor
     * @param {Runtime} runtime runtime
     */
    constructor (runtime) {
        this.runtime = runtime;
        this.extensions = {};
    }

    /**
     * runs the patch for an extension
     * @param {string} id the extension to patch
     * @param {object} extensions the extensions object
     * @param {Blocks} object all of the blocks
     */
    runExtensionPatch (id, extensions, object) {
        this.extensions[id](extensions, object, this.runtime);
    }

    /**
     * registers extension patches to the patcher
     * @param {object} list a list of patches to register
     */
    registerExtensions (list) {
        this.extensions = Object.assign(this.extensions, list);
    }

    /**
     * gets if a patch exists for an extension
     * @param {string} id the extension id to check
     * @returns {boolean} if the given extension exists
     */
    patchExists (id) {
        return !!this.extensions[id];
    }
}

module.exports = extensionsPatch;
