const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');

const BlockType = require('./block-type');
const SecurityManager = require('./tw-security-manager');
const Cast = require('../util/cast');

const AddonSwitches = require('./extension-addon-switchers');

const getExtensionIdForOpcode = require('./extension-id-for-opcode'); // Desktop fork (section 306)

// The one list of every extension the app has (Desktop fork: users cannot load others). To add one: its code in
// src/extensions, a line here (its ID), and in the GUI an entry in src/lib/libraries/extensions/index.jsx with a
// picture images/<ID>. Nothing here is loaded at startup.
const defaultBuiltinExtensions = {
    // Written as a class (runtime => extension), part of the main build
    pen: () => require('../extensions/scratch3_pen'),
    pmMotionExpansion: () => require('../extensions/pm_motionExpansion'),
    pmOperatorsExpansion: () => require('../extensions/pm_operatorsExpansion'),
    pmSensingExpansion: () => require('../extensions/pm_sensingExpansion'),
    pmControlsExpansion: () => require('../extensions/pm_controlsExpansion'),
    pmEventsExpansion: () => require('../extensions/pm_eventsExpansion'),
    jgPrism: () => require('../extensions/jg_prism'),
    jgTween: () => require('../extensions/jg_tween'),
    jgTailgating: () => require('../extensions/jg_tailgating'),
    jwProto: () => require('../extensions/jw_proto'),
    pmCamera: () => require('../extensions/pm_camera'),
    pmTilemap: () => require('../extensions/pm_tilemap'),
    pmRays: () => require('../extensions/pm_rays'),
    pmInputMap: () => require('../extensions/pm_inputMap'),
    pmAnimation: () => require('../extensions/pm_animation'),
    pmSpriteTree: () => require('../extensions/pm_sprite_tree'),
    pmPathfinding: () => require('../extensions/pm_pathfinding'),

    // Written against the Scratch object (extension-support/scratch-api-extension.js): each is a chunk of its own
    // ("ext-<ID>", also what the packager puts into a game), fetched only when it is loaded (see _startExtension)
    beatSync: () => import(/* webpackChunkName: "ext-beatSync" */ '../extensions/beatSync'),
    Bitwise: () => import(/* webpackChunkName: "ext-Bitwise" */ '../extensions/Bitwise'),
    clipboard: () => import(/* webpackChunkName: "ext-clipboard" */ '../extensions/clipboard'),
    cloudlink: () => import(/* webpackChunkName: "ext-cloudlink" */ '../extensions/cloudlink'),
    cst1229zip: () => import(/* webpackChunkName: "ext-cst1229zip" */ '../extensions/cst1229zip'),
    cubesterWindowControls: () => import(/* webpackChunkName: "ext-cubesterWindowControls" */ '../extensions/cubesterWindowControls'),
    DICandSPmonitorsPlus: () => import(/* webpackChunkName: "ext-DICandSPmonitorsPlus" */ '../extensions/DICandSPmonitorsPlus'),
    embintranslation: () => import(/* webpackChunkName: "ext-embintranslation" */ '../extensions/embintranslation'),
    Encoding: () => import(/* webpackChunkName: "ext-Encoding" */ '../extensions/Encoding'),
    filesExpanded: () => import(/* webpackChunkName: "ext-filesExpanded" */ '../extensions/filesExpanded'),
    g1nxIrisText: () => import(/* webpackChunkName: "ext-g1nxIrisText" */ '../extensions/g1nxIrisText'),
    g1nxLighting: () => import(/* webpackChunkName: "ext-g1nxLighting" */ '../extensions/g1nxLighting'),
    gaimeriCryptoExtension: () => import(/* webpackChunkName: "ext-gaimeriCryptoExtension" */ '../extensions/gaimeriCryptoExtension'),
    gaimeriDeviceMotionExtension: () => import(/* webpackChunkName: "ext-gaimeriDeviceMotionExtension" */ '../extensions/gaimeriDeviceMotionExtension'),
    Gamepad: () => import(/* webpackChunkName: "ext-Gamepad" */ '../extensions/Gamepad'),
    googleAuth: () => import(/* webpackChunkName: "ext-googleAuth" */ '../extensions/googleAuth'),
    gsaWebsocket: () => import(/* webpackChunkName: "ext-gsaWebsocket" */ '../extensions/gsaWebsocket'),
    HyperSense2SP: () => import(/* webpackChunkName: "ext-HyperSense2SP" */ '../extensions/HyperSense2SP'),
    lmsclonesplus: () => import(/* webpackChunkName: "ext-lmsclonesplus" */ '../extensions/lmsclonesplus'),
    lmsLooksPlus: () => import(/* webpackChunkName: "ext-lmsLooksPlus" */ '../extensions/lmsLooksPlus'),
    lmsSoundExpanded: () => import(/* webpackChunkName: "ext-lmsSoundExpanded" */ '../extensions/lmsSoundExpanded'),
    lmsVideo: () => import(/* webpackChunkName: "ext-lmsVideo" */ '../extensions/lmsVideo'),
    localstorage: () => import(/* webpackChunkName: "ext-localstorage" */ '../extensions/localstorage'),
    midi: () => import(/* webpackChunkName: "ext-midi" */ '../extensions/midi'),
    mobilekeyboard0419: () => import(/* webpackChunkName: "ext-mobilekeyboard0419" */ '../extensions/mobilekeyboard0419'),
    MouseCursor: () => import(/* webpackChunkName: "ext-MouseCursor" */ '../extensions/MouseCursor'),
    navigatorinfo: () => import(/* webpackChunkName: "ext-navigatorinfo" */ '../extensions/navigatorinfo'),
    nonameawagraph: () => import(/* webpackChunkName: "ext-nonameawagraph" */ '../extensions/nonameawagraph'),
    numberUtilities: () => import(/* webpackChunkName: "ext-numberUtilities" */ '../extensions/numberUtilities'),
    ObscurasMIDITools: () => import(/* webpackChunkName: "ext-ObscurasMIDITools" */ '../extensions/ObscurasMIDITools'),
    obviousAlexCMath3d: () => import(/* webpackChunkName: "ext-obviousAlexCMath3d" */ '../extensions/obviousAlexCMath3d'),
    obviousalexsensing: () => import(/* webpackChunkName: "ext-obviousalexsensing" */ '../extensions/obviousalexsensing'),
    P7BoxPhys: () => import(/* webpackChunkName: "ext-P7BoxPhys" */ '../extensions/P7BoxPhys'),
    penP: () => import(/* webpackChunkName: "ext-penP" */ '../extensions/penP'),
    pmTextToSpeech: () => import(/* webpackChunkName: "ext-pmTextToSpeech" */ '../extensions/pmTextToSpeech'),
    pooiod7Dictation: () => import(/* webpackChunkName: "ext-pooiod7Dictation" */ '../extensions/pooiod7Dictation'),
    qxsckbignumber: () => import(/* webpackChunkName: "ext-qxsckbignumber" */ '../extensions/qxsckbignumber'),
    randomutils: () => import(/* webpackChunkName: "ext-randomutils" */ '../extensions/randomutils'),
    runtimeoptions: () => import(/* webpackChunkName: "ext-runtimeoptions" */ '../extensions/runtimeoptions'),
    SharkPoolSharktilities: () => import(/* webpackChunkName: "ext-SharkPoolSharktilities" */ '../extensions/SharkPoolSharktilities'),
    shovelColorPicker: () => import(/* webpackChunkName: "ext-shovelColorPicker" */ '../extensions/shovelColorPicker'),
    ShovelUtils: () => import(/* webpackChunkName: "ext-ShovelUtils" */ '../extensions/ShovelUtils'),
    SPadvControl: () => import(/* webpackChunkName: "ext-SPadvControl" */ '../extensions/SPadvControl'),
    SPASfontManager: () => import(/* webpackChunkName: "ext-SPASfontManager" */ '../extensions/SPASfontManager'),
    SPcolorMaster: () => import(/* webpackChunkName: "ext-SPcolorMaster" */ '../extensions/SPcolorMaster'),
    SPgeolocation: () => import(/* webpackChunkName: "ext-SPgeolocation" */ '../extensions/SPgeolocation'),
    SPgifManager: () => import(/* webpackChunkName: "ext-SPgifManager" */ '../extensions/SPgifManager'),
    SPlayering: () => import(/* webpackChunkName: "ext-SPlayering" */ '../extensions/SPlayering'),
    SPmbpCST: () => import(/* webpackChunkName: "ext-SPmbpCST" */ '../extensions/SPmbpCST'),
    SPpartEngine: () => import(/* webpackChunkName: "ext-SPpartEngine" */ '../extensions/SPpartEngine'),
    SPpenPapers: () => import(/* webpackChunkName: "ext-SPpenPapers" */ '../extensions/SPpenPapers'),
    SPpopups: () => import(/* webpackChunkName: "ext-SPpopups" */ '../extensions/SPpopups'),
    SPqrCodes: () => import(/* webpackChunkName: "ext-SPqrCodes" */ '../extensions/SPqrCodes'),
    SPrecording2: () => import(/* webpackChunkName: "ext-SPrecording2" */ '../extensions/SPrecording2'),
    SPscenes: () => import(/* webpackChunkName: "ext-SPscenes" */ '../extensions/SPscenes'),
    SPsoundWaves: () => import(/* webpackChunkName: "ext-SPsoundWaves" */ '../extensions/SPsoundWaves'),
    SPtempVars: () => import(/* webpackChunkName: "ext-SPtempVars" */ '../extensions/SPtempVars'),
    SPtimeCalc: () => import(/* webpackChunkName: "ext-SPtimeCalc" */ '../extensions/SPtimeCalc'),
    SPturboSkins: () => import(/* webpackChunkName: "ext-SPturboSkins" */ '../extensions/SPturboSkins'),
    steamworks: () => import(/* webpackChunkName: "ext-steamworks" */ '../extensions/steamworks'),
    steve0greatnesstimers: () => import(/* webpackChunkName: "ext-steve0greatnesstimers" */ '../extensions/steve0greatnesstimers'),
    theshovelcanvaseffects: () => import(/* webpackChunkName: "ext-theshovelcanvaseffects" */ '../extensions/theshovelcanvaseffects'),
    toastnotifs: () => import(/* webpackChunkName: "ext-toastnotifs" */ '../extensions/toastnotifs'),
    truefantomnetwork: () => import(/* webpackChunkName: "ext-truefantomnetwork" */ '../extensions/truefantomnetwork'),
    videoSensing: () => import(/* webpackChunkName: "ext-videoSensing" */ '../extensions/videoSensing'),
    webrtc: () => import(/* webpackChunkName: "ext-webrtc" */ '../extensions/webrtc'),
    xeltallivclipblend: () => import(/* webpackChunkName: "ext-xeltallivclipblend" */ '../extensions/xeltallivclipblend'),
    xeltallivSimple3D: () => import(/* webpackChunkName: "ext-xeltallivSimple3D" */ '../extensions/xeltallivSimple3D')
};
const coreExtensionList = Object.getOwnPropertyNames(defaultBuiltinExtensions);

/**
 * @typedef {object} ArgumentInfo - Information about an extension block argument
 * @property {ArgumentType} type - the type of value this argument can take
 * @property {*|undefined} default - the default value of this argument (default: blank)
 */

/**
 * @typedef {object} ConvertedBlockInfo - Raw extension block data paired with processed data ready for scratch-blocks
 * @property {ExtensionBlockMetadata} info - the raw block info
 * @property {object} json - the scratch-blocks JSON definition for this block
 * @property {string} xml - the scratch-blocks XML definition for this block
 */

/**
 * @typedef {object} CategoryInfo - Information about a block category
 * @property {string} id - the unique ID of this category
 * @property {string} name - the human-readable name of this category
 * @property {string} color1 - the primary color for this category, in '#rrggbb' format
 * @property {string} color2 - the secondary color for this category, in '#rrggbb' format
 * @property {string} color3 - the tertiary color for this category, in '#rrggbb' format
 * @property {Array.<ConvertedBlockInfo>} blocks - the blocks, separators, etc. in this category
 * @property {Array.<object>} menus - the menus provided by this category
 */

// Desktop fork (section 142): extensions are plain objects kept here and called directly. The message
// system for extensions in workers (src/dispatch, "extension_<n>_<id>" service names) is gone: every
// extension is built in and runs on the page.
class ExtensionManager {
    constructor(vm) {
        /**
         * Set by the editor: extension id => name to show instead of the extension's own name, or a falsy
         * value to keep it.
         * @type {?function}
         */
        this.categoryNameOf = null;

        /**
         * Map of loaded extension IDs to extension objects.
         * @type {Map.<string, object>}
         * @private
         */
        this._loadedExtensions = new Map();

        /**
         * Responsible for determining security policies related to custom extensions.
         */
        this.securityManager = new SecurityManager();

        /**
         * @type {VirtualMachine}
         */
        this.vm = vm;

        /**
         * Keep a reference to the runtime so we can construct internal extension objects.
         * TODO: remove this in favor of extensions accessing the runtime as a service.
         * @type {Runtime}
         */
        this.runtime = vm.runtime;

        this.builtinExtensions = Object.assign({}, defaultBuiltinExtensions);
        // Desktop fork: extensions whose chunk or registration is still awaited (ID => promise)
        this._extensionLoads = new Map();
    }

    getCoreExtensionList() {
        return coreExtensionList;
    }
    getBuiltInExtensionsList() {
        return this.builtinExtensions;
    }

    getAddonBlockSwitches() {
        return AddonSwitches(this.vm);
    }

    /**
     * Check whether an extension is registered or is in the process of loading. This is intended to control loading or
     * adding extensions so it may return `true` before the extension is ready to be used. Use the promise returned by
     * `loadExtension` if you need to wait until the extension is truly ready.
     * @param {string} extensionID - the ID of the extension.
     * @returns {boolean} - true if loaded, false otherwise.
     */
    isExtensionLoaded(extensionID) {
        return this._loadedExtensions.has(extensionID);
    }

    /**
     * Determine whether an extension with a given ID is built in to the VM, such as pen.
     * Note that "core extensions" like motion will return false here.
     * @param {string} extensionId The extension id to check
     * @returns {boolean} If the extension id is internal
     */
    isBuiltinExtension(extensionId) {
        return Object.prototype.hasOwnProperty.call(this.builtinExtensions, extensionId);
    }

    /**
     * Synchronously load an internal extension (core or non-core) by ID. This call will
     * fail if the provided id is not does not match an internal extension.
     * @param {string} extensionId - the ID of an internal extension
     */
    loadExtensionIdSync(extensionId) {
        if (!this.isBuiltinExtension(extensionId)) {
            log.warn(`Could not find extension ${extensionId} in the built in extensions.`);
            return;
        }

        /** @TODO dupe handling for non-builtin extensions. See commit 670e51d33580e8a2e852b3b038bb3afc282f81b9 */
        if (this.isExtensionLoaded(extensionId)) {
            const message = `Rejecting attempt to load a second extension with ID ${extensionId}`;
            log.warn(message);
            return;
        }

        // Desktop fork: added now, or when its chunk is there and it registers (see _startExtension)
        const loading = this._startExtension(extensionId);
        if (loading) loading.catch(e => log.error(`Failed to load ${extensionId}`, e));
    }

    _addBuiltinExtensionInstance(extensionId, extensionInstance) {
        this._registerInternalExtension(extensionInstance);
        // devs are stupid so uh
        // get the ACTUAL id of the ext so that saving/loading doesnt error
        const realId = extensionInstance.getInfo().id;
        this._loadedExtensions.set(extensionId, extensionInstance);
        this.runtime.compilerRegisterExtension(realId, extensionInstance);
    }

    // Desktop fork: starts an extension that is not loaded yet. One written as a class is added at once
    // (nothing is returned). One in its own chunk of the build ("ext-<ID>", import() in the list above,
    // made with scratch-api-extension.js) is fetched the first time it is loaded (a packaged game holds the
    // chunks of its project's extensions) and added once it registers, which most do while their code runs
    // and some only after loading their bundled libraries (Box2D): returns a promise for that.
    // `after` (section 486): a promise to wait for before its code runs; the chunk is fetched meanwhile.
    // `load` (section 488): the project load that needs it: once a newer load replaced that one, an extension whose code
    // has not run yet is given up, so the newer project never waits behind another project's extension that hangs.
    _startExtension(extensionId, after, load) {
        if (this._extensionLoads.has(extensionId)) return this._extensionLoads.get(extensionId);
        const extension = this.builtinExtensions[extensionId]();
        if (typeof extension.then !== 'function') {
            this._addBuiltinExtensionInstance(extensionId, new extension(this.runtime));
            return;
        }
        let started = false;
        let givenUp = false;
        const loading = Promise.all([extension, after && after.catch(() => {})])
            .then(([module]) => {
                if (givenUp) throw new Error(`${extensionId} is no longer needed`);
                started = true;
                return (module.default || module).start(this.runtime).registered;
            })
            .then(extensionObject => {
                this._extensionLoads.delete(extensionId);
                if (!this.isExtensionLoaded(extensionId)) {
                    this._addBuiltinExtensionInstance(extensionId, extensionObject);
                }
            }, error => {
                if (!givenUp) this._extensionLoads.delete(extensionId);
                throw error;
            });
        this._extensionLoads.set(extensionId, loading);
        if (load) {
            load.onCancel(() => {
                if (started || this._extensionLoads.get(extensionId) !== loading) return;
                givenUp = true;
                this._extensionLoads.delete(extensionId);
            });
        }
        return loading;
    }

    addBuiltinExtension (extensionId, extensionClass) {
        this.builtinExtensions[extensionId] = () => extensionClass;
    }

    /**
     * Load an extension by its ID (Desktop fork: only the extensions in the list above exist).
     * @param {string} extensionId - the ID of the extension
     * @param {Promise=} after - start it only once this promise has settled (section 486)
     * @param {ProjectLoad=} load - the project load that needs it (section 488)
     * @returns {Promise} resolved once the extension is loaded and initialized or rejected on failure
     */
    async loadExtension(extensionId, after, load) {
        if (!this.isBuiltinExtension(extensionId)) throw new Error(`Unknown extension: ${extensionId}`);
        if (!this.isExtensionLoaded(extensionId)) await this._startExtension(extensionId, after, load);
        return [extensionId];
    }

    /**
     * Regenerate blockinfo for all (or one) loaded dynamic extensions
     * @param {string} [extension] optional extension id
     * @returns {Promise} resolved once all the extensions have been reinitialized
     */
    refreshDynamicCategorys(extension) {
        const refresh_service = extensionObject =>
            new Promise(resolve => resolve(extensionObject.getInfo()))
                .then(info => {
                    info = this._prepareExtensionInfo(extensionObject, info);
                    if (!info.isDynamic) return;
                    this._callRuntime('_refreshExtensionPrimitives', info);
                })
                .catch(e => {
                    log.error(`Failed to refresh built-in extension primitives: ${e}`);
                })

        if (!this._loadedExtensions) return Promise.reject('_loadedExtensions is not readable yet');
        if (!extension) {
            const all_services = Array.from(this._loadedExtensions.values()).map(refresh_service);
            return Promise.all(all_services);
        }
        if (!this._loadedExtensions.has(extension)) {
            return Promise.reject(new Error(`Unknown extension: ${extension}`));
        }

        return refresh_service(this._loadedExtensions.get(extension));
    }

    /**
     * Regenerate blockinfo for all (or one) loaded extensions
     * @param {string} [extension] optional extension id
     * @returns {Promise} resolved once all the extensions have been reinitialized
     */
    refreshBlocks(extension) {
        const refresh_service = extensionObject =>
            new Promise(resolve => resolve(extensionObject.getInfo()))
                .then(info => {
                    info = this._prepareExtensionInfo(extensionObject, info);
                    this._callRuntime('_refreshExtensionPrimitives', info);
                })
                .catch(e => {
                    log.error(`Failed to refresh built-in extension primitives: ${e}`);
                });

        if (!extension) {
            const all_services = Array.from(this._loadedExtensions.values()).map(refresh_service);
            return Promise.all(all_services);
        }
        if (!this._loadedExtensions.has(extension)) {
            return Promise.reject(new Error(`Unknown extension: ${extension}`));
        }

        return refresh_service(this._loadedExtensions.get(extension));
    }

    // Desktop fork (section 142): calls an extension's dispose() and logs what it throws, as the old message
    // system did.
    _disposeExtension(extensionObject) {
        if (!extensionObject || typeof extensionObject.dispose !== 'function') return;
        try {
            extensionObject.dispose();
        } catch (e) {
            log.error('Extension dispose failed', e);
        }
    }

    // Desktop fork (section 142): calls a runtime method and logs what it throws (the old message system
    // turned it into a rejected promise that nothing waited for).
    _callRuntime(method, ...args) {
        try {
            this.runtime[method](...args);
        } catch (e) {
            log.error(`Runtime ${method} failed:`, e);
        }
    }

    prepareSwap(id) {
        this._disposeExtension(this._loadedExtensions.get(id));
        delete this.runtime[`ext_${id}`];

        this._loadedExtensions.delete(id);
    }
    removeExtension(id) {
        this._disposeExtension(this._loadedExtensions.get(id));
        delete this.runtime[`ext_${id}`];

        this._loadedExtensions.delete(id);
        this._callRuntime('_removeExtensionPrimitive', id);
        this.refreshBlocks();
    }
    getExtensionIdFromOpcode(opcode) {
        return getExtensionIdForOpcode(opcode);
    }
    findUsedExtensions() {
        const results = [];
        for (const target of this.runtime.targets) {
            for (const blockId in target.blocks._blocks) {
                const block = target.blocks.getBlock(blockId);
                const ext = this.getExtensionIdFromOpcode(block.opcode);
                results.push(ext);
            }
        }
        return results;
    }
    removeUnusedExtensions() {
        const all = [...this._loadedExtensions.keys()];
        const used = this.findUsedExtensions();
        const unused = all.filter(ext => !used.includes(ext));
        for (const toRemove of unused)
            this.removeExtension(toRemove);
    }

    /**
     * Register an extension object's blocks with the VM.
     * @param {object} extensionObject - the extension object to register
     * @returns {object} The extension object (what _loadedExtensions keeps)
     */
    _registerInternalExtension(extensionObject) {
        this._registerExtensionInfo(extensionObject, extensionObject.getInfo());
        return extensionObject;
    }

    /**
     * Sanitize extension info then register its primitives with the VM.
     * @param {object} extensionObject - the extension object
     * @param {ExtensionInfo} extensionInfo - the extension's metadata
     * @private
     */
    _registerExtensionInfo(extensionObject, extensionInfo) {
        extensionInfo = this._prepareExtensionInfo(extensionObject, extensionInfo);
        this._callRuntime('_registerExtensionPrimitives', extensionInfo);
    }

    /**
     * Apply minor cleanup and defaults for optional extension fields.
     * TODO: make the ID unique in cases where two copies of the same extension are loaded.
     * @param {object} extensionObject - the extension object
     * @param {ExtensionInfo} extensionInfo - the extension info to be sanitized
     * @returns {ExtensionInfo} - a new extension info object with cleaned-up values
     * @private
     */
    _prepareExtensionInfo(extensionObject, extensionInfo) {
        extensionInfo = Object.assign({}, extensionInfo);
        if (!/^[a-z0-9]+$/i.test(extensionInfo.id)) {
            throw new Error('Invalid extension id');
        }
        extensionInfo.name = extensionInfo.name || extensionInfo.id;
        // a name given by the editor for this extension replaces its own
        if (this.categoryNameOf) {
            const name = this.categoryNameOf(extensionInfo.id);
            if (name) extensionInfo.name = name;
        }
        extensionInfo.blocks = extensionInfo.blocks || [];
        extensionInfo.targetTypes = extensionInfo.targetTypes || [];
        extensionInfo.menus = extensionInfo.menus || {};
        extensionInfo.menus = this._prepareMenuInfo(extensionObject, extensionInfo.menus);
        extensionInfo.blocks = extensionInfo.blocks.reduce((results, blockInfo) => {
            try {
                let result;
                switch (blockInfo) {
                case '---': // separator
                    result = '---';
                    break;
                default: // an ExtensionBlockMetadata object
                    result = this._prepareBlockInfo(extensionObject, blockInfo, extensionInfo.menus);
                    break;
                }
                results.push(result);
            } catch (e) {
                // TODO: more meaningful error reporting
                log.error(`Error processing block: ${e.message}, Block:\n${JSON.stringify(blockInfo)}`, e);
            }
            return results;
        }, []);
        return extensionInfo;
    }

    /**
     * Prepare extension menus. e.g. setup binding for dynamic menu functions.
     * @param {object} extensionObject - the extension object
     * @param {Array.<MenuInfo>} menus - the menu defined by the extension.
     * @returns {Array.<MenuInfo>} - a menuInfo object with all preprocessing done.
     * @private
     */
    _prepareMenuInfo(extensionObject, menus) {
        const menuNames = Object.getOwnPropertyNames(menus);
        for (let i = 0; i < menuNames.length; i++) {
            const menuName = menuNames[i];
            let menuInfo = menus[menuName];

            // If the menu description is in short form (items only) then normalize it to general form: an object with
            // its items listed in an `items` property.
            if (!menuInfo.items && (typeof menuInfo.variableType !== 'string')) {
                menuInfo = {
                    items: menuInfo
                };
                menus[menuName] = menuInfo;
            }
            // If `items` is a string, it should be the name of a function in the extension object. Calling the
            // function should return an array of items to populate the menu when it is opened.
            if (typeof menuInfo.items === 'string') {
                const menuItemFunctionName = menuInfo.items;
                // Bind the function here so we can pass a simple item generation function to Scratch Blocks later.
                menuInfo.items = this._getExtensionMenuItems.bind(this, extensionObject, menuItemFunctionName);
            }
        }
        return menus;
    }

    /**
     * Fetch the items for a particular extension menu, providing the target ID for context.
     * @param {object} extensionObject - the extension object providing the menu.
     * @param {string} menuItemFunctionName - the name of the menu function to call.
     * @returns {Array} menu items ready for scratch-blocks.
     * @private
     */
    _getExtensionMenuItems(extensionObject, menuItemFunctionName, field) {
        // Fetch the items appropriate for the target currently being edited. This assumes that menus only
        // collect items when opened by the user while editing a particular target.
        const editingTarget = this.runtime.getEditingTarget() || this.runtime.getTargetForStage();
        const editingTargetID = editingTarget ? editingTarget.id : null;
        const extensionMessageContext = this.runtime.makeMessageContextForTarget(editingTarget);

        // PenguinMod Desktop: the values of the other menus of the block this menu sits in ({ARG: value}),
        // when scratch-blocks says which field asks (so one menu can depend on another)
        const blockArgs = {};
        const menuBlock = field && field.sourceBlock_;
        const parent = menuBlock && menuBlock.getParent && menuBlock.getParent();
        if (parent && parent.inputList) {
            for (const input of parent.inputList) {
                const shadow = input.connection && input.connection.targetBlock();
                const shadowField = shadow && shadow.isShadow() && shadow.inputList[0] && shadow.inputList[0].fieldRow[0];
                if (shadowField && shadowField.getValue) blockArgs[input.name] = shadowField.getValue();
            }
        }

        const menuFunc = extensionObject[menuItemFunctionName];
        const menuItems = menuFunc.call(extensionObject, editingTargetID, blockArgs).map(
            item => {
                item = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof item) {
                case 'object':
                    if (Array.isArray(item)) return item.slice(0, 2);
                    // section 525: `hint` is what an empty menu says; shown emphasized, its value is its text
                    if (item.hint) return [item.hint, item.value ?? item.hint, 'emphasized'];
                    return [
                        maybeFormatMessage(item.text, extensionMessageContext),
                        item.value
                    ].concat(item.disabled ? ['disabled'] : []);
                case 'string':
                    return [item, item];
                default:
                    return item;
                }
            });

        if (!menuItems || menuItems.length < 1) {
            throw new Error(`Extension menu returned no items: ${menuItemFunctionName}`);
        }
        return menuItems;
    }

    _normalize(thing, to) {
        switch (to) {
        case 'string': return Cast.toString(thing);
        case 'bigint':
        case 'number': return Cast.toNumber(thing);
        case 'boolean': return Cast.toBoolean(thing);
        case 'function': return new Function(thing);
        default: return Cast.toString(thing);
        }
    }

    /**
     * Apply defaults for optional block fields.
     * @param {object} extensionObject - the extension object
     * @param {ExtensionBlockMetadata} blockInfo - the block info from the extension
     * @param {object.<ExtensionMenuMetadata>} menus The menus from the extension
     * @returns {ExtensionBlockMetadata} - a new block info object which has values for all relevant optional fields.
     * @private
     */
    _prepareBlockInfo(extensionObject, blockInfo, menus) {
        if (blockInfo.blockType === BlockType.XML) {
            blockInfo = Object.assign({}, blockInfo);
            blockInfo.xml = String(blockInfo.xml) || '';
            return blockInfo;
        }

        blockInfo = Object.assign({}, {
            blockType: BlockType.COMMAND,
            terminal: false,
            blockAllThreads: false,
            arguments: {}
        }, blockInfo);
        blockInfo.text = blockInfo.text || blockInfo.opcode;

        switch (blockInfo.blockType) {
        case BlockType.EVENT:
            if (blockInfo.func) {
                log.warn(`Ignoring function "${blockInfo.func}" for event block ${blockInfo.opcode}`);
            }
            break;
        case BlockType.BUTTON:
            if (!blockInfo.opcode && !blockInfo.func) {
                throw new Error(`Missing opcode or func for button: ${blockInfo.text}`);
            }

            if (blockInfo.func && !blockInfo.opcode) {
                blockInfo.opcode = blockInfo.func;
            }
            const funcName = blockInfo.opcode;
            // a promise, as from the old message system
            const callBlockFunc = (...args) => new Promise(resolve => resolve(extensionObject[funcName](...args)));

            blockInfo.func = callBlockFunc;
            break;
        case BlockType.LABEL:
            break;
        default: {
            if (!blockInfo.opcode) {
                throw new Error('Missing opcode for block');
            }

            const funcName = blockInfo.func || blockInfo.opcode;

            const getBlockInfo = blockInfo.isDynamic ?
                args => args && args.mutation && args.mutation.blockInfo :
                () => blockInfo;
            if (!extensionObject[funcName]) {
                // The function might show up later as a dynamic property of the extension object
                log.warn(`Could not find extension block function called ${funcName}`);
            }
            const callBlockFunc = (args, util, realBlockInfo) =>
                extensionObject[funcName](args, util, realBlockInfo);

            const normal = {
                'angle': "number",
                'Boolean': "boolean",
                'color': "string",
                'number': "number",
                'string': "string",
                'note': "number",
                'image': "string",
                // normalization exceptions
                'list': "exception",
                'broadcast': "exception"
            };
            // Desktop fork (roadmap step 4): the arguments this wrapper converts, with the type each is converted to
            // (the same rules as below).
            const argumentTypes = realBlockInfo => {
                const types = [];
                for (const arg in realBlockInfo.arguments) {
                    const expected = normal[realBlockInfo.arguments[arg].type];
                    if (realBlockInfo.arguments[arg].exemptFromNormalization === true) continue;
                    if (expected === 'exception') continue;
                    if (!expected) continue;
                    if (typeof menus[realBlockInfo.arguments[arg].menu]?.variableType === 'string') continue;
                    types.push([arg, expected]);
                }
                return types;
            };
            blockInfo.func = (args, util, visualReport) => {
                const realBlockInfo = getBlockInfo(args);
                for (const arg in realBlockInfo.arguments) {
                    const expected = normal[realBlockInfo.arguments[arg].type];
                    if (realBlockInfo.arguments[arg].exemptFromNormalization === true) continue;
                    if (expected === 'exception') continue;
                    if (!expected) continue;
                    // stupidly long check but :Trollhands
                    // if this argument is for a variable dropdown, do not type cast it
                    // as variable dropdowns report an object and not something we can or should cast
                    if (typeof menus[realBlockInfo.arguments[arg].menu]?.variableType === 'string') continue;
                    if (!(typeof args[arg] === expected)) args[arg] = this._normalize(args[arg], expected);
                }
                // TODO: filter args using the keys of realBlockInfo.arguments? maybe only if sandboxed?
                const returnValue = callBlockFunc(args, util, realBlockInfo);
                const isCustomAPI = (returnValue?.value ?? false) && (returnValue?.constructor?.name !== "Object");
                //if (!visualReport && isCustomAPI && realBlockInfo.exemptFromNormalization !== true) return returnValue.value;
                return returnValue;
            };
            // Desktop fork (roadmap step 4): what the compiler needs to call a pure block's function without this
            // wrapper (src/compiler/jsgen.js descendPureExtensionBlock): the call itself, the arguments the wrapper
            // would convert, and the conversion. Not for dynamic blocks (their info comes with each call).
            if (!blockInfo.isDynamic) {
                let types = null;
                blockInfo.func.pmDirect = {
                    call: (args, util) => callBlockFunc(args, util, blockInfo),
                    argumentTypes: () => types || (types = argumentTypes(blockInfo)),
                    normalize: (value, type) => (typeof value === type ? value : this._normalize(value, type)),
                    // Desktop fork (section 160): what `call` calls, so that jsgen.js can call the block's method
                    // at the block's own place in the compiled script
                    object: extensionObject,
                    funcName,
                    blockInfo
                };
            }
            break;
        }
        }

        return blockInfo;
    }
}

module.exports = ExtensionManager;
