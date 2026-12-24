const EventEmitter = require('events');
const {OrderedMap, Map: ImmutableMap} = require('immutable');
const ExtendedJSON = require('@turbowarp/json');

const ArgumentType = require('../extension-support/argument-type');
const Blocks = require('./blocks');
const BlocksRuntimeCache = require('./blocks-runtime-cache');
const BlockType = require('../extension-support/block-type');
const BlockShape = require('../extension-support/block-shape');
// Desktop fork: only the shapes scratch-blocks still draws; anything else keeps the block's default shape.
const KNOWN_SHAPES = new Set(Object.values(BlockShape));
const Profiler = require('./profiler');
const Sequencer = require('./sequencer');
const compilerExecute = require('../compiler/jsexecute');
const compilerParts = require('../compiler/parts');
const ScratchBlocksConstants = require('./scratch-blocks-constants');
const TargetType = require('../extension-support/target-type');
const Thread = require('./thread');
const pmFindFromEnds = require('../util/pm-find-from-ends');
const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');
const StageLayering = require('./stage-layering');
const Variable = require('./variable');
// PMDESKTOP_LISTLOOKUP (section 62)
const listLookup = require('./list-lookup');
const xmlEscape = require('../util/xml-escape');
const FontManager = require('./tw-font-manager');
const { validateJSON } = require('../util/json-block-utilities');
const Color = require('../util/color');
const TabManager = require('../extension-support/pm-tab-manager');
const ModalManager = require('../extension-support/pm-modal-manager');
const MathUtil = require('../util/math-util');
const {screenToTarget} = require('../util/pos-math');
const Cast = require('../util/cast');
const ExtensionStorage = require('../util/deprecated-extension-storage.js');

// Virtual I/O devices.
const Clock = require('../io/clock');
const Cloud = require('../io/cloud');
const Keyboard = require('../io/keyboard');
const Mouse = require('../io/mouse');
const MouseWheel = require('../io/mouseWheel');
const Video = require('../io/video');
const Touch = require('../io/touch');

const StringUtil = require('../util/string-util');
const uid = require('../util/uid');

const coreVariableTypes = [
    Variable.SCALAR_TYPE,
    Variable.LIST_TYPE,
    Variable.BROADCAST_MESSAGE_TYPE
];
const defaultBlockPackages = {
    scratch3_control: require('../blocks/scratch3_control'),
    scratch3_event: require('../blocks/scratch3_event'),
    scratch3_looks: require('../blocks/scratch3_looks'),
    scratch3_motion: require('../blocks/scratch3_motion'),
    scratch3_operators: require('../blocks/scratch3_operators'),
    scratch3_sound: require('../blocks/scratch3_sound'),
    scratch3_sensing: require('../blocks/scratch3_sensing'),
    scratch3_data: require('../blocks/scratch3_data')
    // Desktop fork (section 402): scratch3_procedures only served the interpreter; the compiler builds custom blocks
};

// PMDESKTOP_STAGE_PATCH: options that are always on (section 21)
const PM_ALWAYS_ON = {maxClones: Infinity, miscLimits: false, dangerousOptimizations: true};
const FrameLoop = require('./tw-frame-loop');
// PMDESKTOP_EDGEHATS (section 63)
const edgeHats = require('./edge-hats');
const PageDoor = require('./page-door');
const LazySounds = require('./lazy-sounds');
const SpriteSound = require('./sprite-sound');
const LazyCostumes = require('./lazy-costumes');
const MemoryBudget = require('./memory-budget');
const {setupInitialState} = require('./pm-interpolate');

const defaultExtensionColors = ['#0FBD8C', '#0DA57A', '#0B8E69'];

const COMMENT_CONFIG_MAGIC = ' // _twconfig_';

/**
 * Information used for converting Scratch argument types into scratch-blocks data.
 * @type {object.<ArgumentType, {shadowType: string, fieldType: string}>}
 */
const ArgumentTypeMap = (() => {
    const map = {};
    map[ArgumentType.ANGLE] = {
        shadow: {
            type: 'math_angle',
            // We specify fieldNames here so that we can pick
            // create and populate a field with the defaultValue
            // specified in the extension.
            // When the `fieldName` property is not specified,
            // the <field></field> will be left out of the XML and
            // the scratch-blocks defaults for that field will be
            // used instead (e.g. default of 0 for number fields)
            fieldName: 'NUM'
        }
    };
    map[ArgumentType.COLOR] = {
        shadow: {
            type: 'colour_picker',
            fieldName: 'COLOUR'
        }
    };
    map[ArgumentType.NUMBER] = {
        shadow: {
            type: 'math_number',
            fieldName: 'NUM'
        }
    };
    map[ArgumentType.STRING] = {
        shadow: {
            type: 'text',
            fieldName: 'TEXT'
        }
    };
    map[ArgumentType.BOOLEAN] = {
        check: 'Boolean',
        shadow: {
            type: 'checkbox',
            fieldName: 'CHECKBOX'
        }
    };
    map[ArgumentType.NOTE] = {
        shadow: {
            type: 'note',
            fieldName: 'NOTE'
        }
    };
    map[ArgumentType.IMAGE] = {
        // Inline images are weird because they're not actually "arguments".
        // They are more analagous to the label on a block.
        fieldType: 'field_image'
    };
    map[ArgumentType.CUSTOM] = {
        fieldType: 'field_customInput'
    };
    map[ArgumentType.COSTUME] = {
        shadow: {
            type: 'looks_costume',
            fieldName: 'COSTUME'
        }
    };
    map[ArgumentType.SOUND] = {
        shadow: {
            type: 'sound_sounds_menu',
            fieldName: 'SOUND_MENU'
        }
    };
    // VARIABLE, LIST and BROADCAST are actually fields
    // they'll be handled similarly to IMAGE
    map[ArgumentType.VARIABLE] = {
        fieldType: "field_variable",
        fieldName: "VARIABLE"
    };
    map[ArgumentType.LIST] = {
        fieldType: "field_variable",
        fieldName: "LIST",
        variableType: 'list'
    };
    map[ArgumentType.BROADCAST] = {
        fieldType: "field_variable",
        fieldName: "BROADCAST",
        variableType: 'broadcast_msg'
    };
    map[ArgumentType.SEPERATOR] = {
        fieldType: 'field_vertical_separator'
    };

    return map;
})();

/**
 * A pair of functions used to manage the cloud variable limit,
 * to be used when adding (or attempting to add) or removing a cloud variable.
 * @typedef {object} CloudDataManager
 * @property {function} canAddCloudVariable A function to call to check that
 * a cloud variable can be added.
 * @property {function} addCloudVariable A function to call to track a new
 * cloud variable on the runtime.
 * @property {function} removeCloudVariable A function to call when
 * removing an existing cloud variable.
 * @property {function} hasCloudVariables A function to call to check that
 * the runtime has any cloud variables.
 * @property {function} getNumberOfCloudVariables A function that returns the
 * number of cloud variables in the project.
 */

/**
 * Creates and manages cloud variable limit in a project,
 * and returns two functions to be used to add a new
 * cloud variable (while checking that it can be added)
 * and remove an existing cloud variable.
 * These are to be called whenever attempting to create or delete
 * a cloud variable.
 * @param {object} cloudOptions The options to pass to the cloud variable handler
 * @param {number} cloudOptions.limit Maximum number of cloud variables
 * @return {CloudDataManager} The functions to be used when adding or removing a
 * cloud variable.
 */
const cloudDataManager = cloudOptions => {
    let count = 0;

    const canAddCloudVariable = () => count < cloudOptions.limit;

    const addCloudVariable = () => {
        count++;
    };

    const removeCloudVariable = () => {
        count--;
    };

    const hasCloudVariables = () => count > 0;

    const getNumberOfCloudVariables = () => count;

    return {
        canAddCloudVariable,
        addCloudVariable,
        removeCloudVariable,
        hasCloudVariables,
        getNumberOfCloudVariables
    };
};

/**
 * Numeric ID for Runtime._step in Profiler instances.
 * @type {number}
 */
let stepProfilerId = -1;

/**
 * Numeric ID for Sequencer.stepThreads in Profiler instances.
 * @type {number}
 */
let stepThreadsProfilerId = -1;

/**
 * Numeric ID for RenderWebGL.draw in Profiler instances.
 * @type {number}
 */
let rendererDrawProfilerId = -1;

/**
 * Manages targets, scripts, and the sequencer.
 * @constructor
 */
// Desktop fork (section 181): the scripts that have these hat fields; shared when none has, as that is the usual answer.
const PM_NO_SCRIPTS = Object.freeze([]);
const pmMatchingScripts = (scripts, matchFields) => {
    if (!matchFields || scripts.length === 0) return scripts;
    let matching = PM_NO_SCRIPTS;
    nextScript: for (let i = 0; i < scripts.length; i++) {
        const hatFields = scripts[i].fieldsOfInputs;
        for (const matchField in matchFields) {
            if (hatFields[matchField].value !== matchFields[matchField]) continue nextScript;
        }
        if (matching === PM_NO_SCRIPTS) matching = [];
        matching.push(scripts[i]);
    }
    return matching;
};


class Runtime extends EventEmitter {
    constructor () {
        super();

        /**
         * Target management and storage.
         * @type {Array.<!Target>}
         */
        this.targets = [];

        /**
         * Targets in reverse order of execution: the last one runs its scripts first, the stage is at 0 and runs
         * last. Desktop fork (section 485): an order of its own, not the layer order. A clone runs right after
         * the target it was made from; getRunOrder / setRunOrder read and set the order of the sprites.
         * @type {Array.<!Target>}
         */
        this.executableTargets = [];

        /**
         * A list of threads that are currently running in the VM.
         * Threads are added when execution starts and pruned when execution ends.
         * @type {Array.<Thread>}
         */
        this.threads = [];

        this.threadMap = new Map();
        // Desktop fork (section 255): set by every engine write to threadMap, so _pmCleanThreads knows it must rebuild
        // it; the map's size at the last rebuild catches writes from outside the engine that set no flag.
        this._pmThreadMapChanged = false;
        this._pmThreadMapSize = 0;
        // Desktop fork (section 181): where _restartThread last found its thread
        this._pmRestartIndex = -1;
        // Desktop fork (section 486): hats asked for between two frames (queueHats), started by the next _step
        this._pmQueuedHats = [];
        // PMDESKTOP (section 168): what updateThreadMap last read from each thread (null ids = not in the map)
        this._pmMapThreads = [];
        this._pmMapTargetIds = [];
        this._pmMapTopBlocks = [];

        /** @type {!Sequencer} */
        this.sequencer = new Sequencer(this);

        /**
         * Storage container for flyout blocks.
         * These will execute on `_editingTarget.`
         * @type {!Blocks}
         */
        this.flyoutBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Storage container for monitor blocks.
         * These will execute on a target maybe
         * @type {!Blocks}
         */
        this.monitorBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Currently known editing target for the VM.
         * @type {?Target}
         */
        this._editingTarget = null;

        /**
         * Map to look up a block primitive's implementation function by its opcode.
         * This is a two-step lookup: package name first, then primitive name.
         * @type {Object.<string, Function>}
         */
        this._primitives = {};

        /**
         * Map to look up all block information by extended opcode.
         * @type {Array.<CategoryInfo>}
         * @private
         */
        this._blockInfo = [];

        /**
         * Map to look up hat blocks' metadata.
         * Keys are opcode for hat, values are metadata objects.
         * @type {Object.<string, Object>}
         */
        this._hats = {};

        /**
         * A list of script block IDs that were glowing during the previous frame.
         * @type {!Array.<!string>}
         */
        // Desktop fork (section 360): glowing scripts of the editing target -> 1 running / 2 waiting
        this._scriptGlowsPreviousFrame = new Map();
        this._pmGlowStates = new Map();
        // Desktop fork (section 360): original sprite id -> bits 1 running / 2 waiting, sent as PM_SPRITE_ACTIVITY
        this._pmActivityPrev = new Map();
        this._pmActivityNow = new Map();
        // Desktop fork (section 362): a clone was made or deleted since the last PM_CLONE_COUNT
        this._pmClonesChanged = false;

        /**
         * Number of non-monitor threads running during the previous frame.
         * @type {number}
         */
        this._nonMonitorThreadCount = 0;

        /**
         * PMDESKTOP_EDGEHATS (section 63): edge-activated hat checks skipped in this frame (see edge-hats.js).
         * Counted as threads for the project's running state, like the threads those checks used to start.
         * @type {number}
         */
        this._skippedEdgeHatChecks = 0;

        /**
         * PMDESKTOP_EDGEHATS (section 127): how often each signal was given (pmEdgeHatsChanged). An extension hat
         * with `pmEdgeHat: {signals: [...]}` in its block info is checked again only when one of its signals was
         * given since its last check, or when what its inputs read changed (edge-hats.js).
         * @type {Object.<string, number>}
         */
        this._pmEdgeSignals = Object.create(null);

        /**
         * PMDESKTOP_EDGEHATS (section 127), tests only: true checks every edge-activated hat every frame.
         * @type {boolean}
         */
        this.pmEveryFrameHats = false;

        /**
         * Desktop fork (section 158): the hidden state that extensions and the engine keep for themselves
         * (pmRegisterState).
         * @type {Map.<string, {save: Function, restore: Function, notRestored: (Array.<string>|undefined)}>}
         */
        this._pmStates = new Map();

        /**
         * Desktop fork (section 159): the one door through which extensions reach the page (dialogs, storage, page
         * events; src/engine/page-door.js).
         * @type {PageDoor}
         */
        this.pmPage = new PageDoor();

        /**
         * Desktop fork (section 162): sounds are decoded the first time they are needed (src/engine/lazy-sounds.js).
         * @type {LazySounds}
         */
        this.pmSounds = new LazySounds(this);
        // Desktop fork (section 361): mute a sprite from its tile, and tell the editor while it plays a sound
        this.pmSpriteSound = new SpriteSound(this);
        // Desktop fork (section 164): costumes' skins are made when first needed
        this.pmCostumes = new LazyCostumes(this);
        // Desktop fork (section 165): frees sounds and skins not used for a while when there are too many
        this.pmMemory = new MemoryBudget(this);

        /**
         * PMDESKTOP_HOOKS (section 119): hooks for extensions, used instead of replacing engine functions
         * (docs/EXTENSION-ROADMAP.md step 5). Broadcasts and other started hats: the HATS_STARTED event.
         * pmRestartThreadHooks: (thread) => a thread to use instead of restarting it, or nothing.
         * pmCostumeChangedHooks: (target) after its costume really changed. pmTargetDragHooks: (target, 'drag' | 'drop').
         * pmVisualReportHooks: (value) => the value shown in the editor's value bubble.
         * pmSpriteLookupById: getSpriteTargetByName also accepts target IDs.
         * pmCloneCreatedHooks (section 120): (clone, original) at the end of makeClone, when the clone's drawable
         * exists (the targetWasCreated event comes before it).
         * Section 121 (blocks.js, compiler): pmForeignBlockHooks: (blocks, id) => a block of another container, asked
         * only when `blocks` has no block with that ID (getBlock, getNextBlock, getBranch).
         * Section 405: pmLookUpBlocksInOtherSprites() adds the one such hook that looks in the other sprites.
         * pmForeignProcedureHooks: (blocks, proccode) => the Blocks that define it, asked only when `blocks` has no
         * definition (getProcedureDefinition, getProcedureParamNamesIdsAndDefaults; the answer is cached).
         * pmBlockInputsHooks: (blocks, block, inputs) while a block's input list is made for the cache; may delete entries.
         * pmResetCacheHooks: (blocks) at the start of Blocks.resetCache, before the caches are emptied.
         * pmProcedureCallIrHooks: (generator, block) => the IR node of a stacked procedures_call, or nothing;
         * generator.descendDefaultProcedureCall(block) gives the usual one.
         * pmProcedureCallJsHooks: (compiler, node) => true when it wrote the JavaScript of a procedures.call node.
         * pmVisualReportCaptureHooks: (blockId, value) => true when the hook takes the value (no value bubble).
         */
        this.pmRestartThreadHooks = [];
        this.pmCostumeChangedHooks = [];
        this.pmTargetDragHooks = [];
        this.pmVisualReportHooks = [];
        this.pmSpriteLookupById = false;
        this.pmCloneCreatedHooks = [];
        this.pmForeignBlockHooks = [];
        this.pmForeignProcedureHooks = [];
        this.pmBlockInputsHooks = [];
        this.pmResetCacheHooks = [];
        this.pmProcedureCallIrHooks = [];
        this.pmProcedureCallJsHooks = [];
        this.pmVisualReportCaptureHooks = [];

        /**
         * All threads that finished running and were removed from this.threads
         * by behaviour in Sequencer.stepThreads.
         * @type {Array<Thread>}
         */
        this._lastStepDoneThreads = null;

        /**
         * pm: The current tab manager for this runtime.
         */
        this.tabManager = new TabManager(this);

        /**
         * pm: The current modal manager for this runtime.
         */
        this.modalManager = new ModalManager(this);

        /**
         * Currently known number of clones, used to enforce clone limit.
         * @type {number}
         */
        this._cloneCounter = 0;

        /**
         * Flag to emit a targets update at the end of a step. When target data
         * changes, this flag is set to true.
         * @type {boolean}
         */
        this._refreshTargets = false;

        /**
         * Map to look up all monitor block information by opcode.
         * @type {object}
         * @private
         */
        this.monitorBlockInfo = {};

        /**
         * Ordered map of all monitors, which are MonitorReporter objects.
         */
        this._monitorState = OrderedMap({});

        /**
         * Monitor state from last tick
         */
        this._prevMonitorState = OrderedMap({});

        /**
         * Desktop fork (section 423): monitor ID -> function the monitor's display registered; pmReportMonitor calls
         * it with each changed value (the editor's monitors and a packaged game's monitors set their text directly).
         * @type {Map<string, function(*)>}
         */
        this.pmMonitorValueListeners = new Map();
        /** Desktop fork (section 423): true = monitor values go through MONITORS_UPDATE as before (tests only). */
        this.pmNoMonitorDirect = false;

        /**
         * Whether the project is in "turbo mode."
         * @type {Boolean}
         */
        this.turboMode = false;

        /**
         * tw: Responsible for managing the VM's many timers.
         */
        this.frameLoop = new FrameLoop(this);

        /**
         * Current length of a step.
         * Changes as mode switches, and used by the sequencer to calculate
         * WORK_TIME.
         * @type {!number}
         */
        this.currentStepTime = 1000 / 30;

        // Set an intial value for this.currentMSecs
        this.updateCurrentMSecs();

        /**
         * Whether any primitive has requested a redraw.
         * Affects whether `Sequencer.stepThreads` will yield
         * after stepping each thread.
         * Reset on every frame.
         * @type {boolean}
         */
        this.redrawRequested = false;

        // Register all given block packages.
        this._registerBlockPackages();

        // Register and initialize "IO devices", containers for processing
        // I/O related data.
        /** @type {Object.<string, Object>} */
        this.ioDevices = {
            clock: new Clock(this),
            cloud: new Cloud(this),
            keyboard: new Keyboard(this),
            mouse: new Mouse(this),
            mouseWheel: new MouseWheel(this),
            video: new Video(this),
            touch: new Touch(this)
        };

        // Desktop fork (section 158): the project timer
        this.pmRegisterState('clock', {
            save: () => this.ioDevices.clock.pmSaveState(),
            restore: (state, time) => this.ioDevices.clock.pmRestoreState(state, time)
        });

        /**
         * A list of extensions, used to manage hardware connection.
         */
        this.peripheralExtensions = {};

        /**
         * A runtime profiler that records timed events for later playback to
         * diagnose Scratch performance.
         * @type {Profiler}
         */
        this.profiler = null;

        this.cloudOptions = {
            limit: 10
        };

        const newCloudDataManager = cloudDataManager(this.cloudOptions);

        /**
         * Check wether the runtime has any cloud data.
         * @type {function}
         * @return {boolean} Whether or not the runtime currently has any
         * cloud variables.
         */
        this.hasCloudData = newCloudDataManager.hasCloudVariables;

        /**
         * A function which checks whether a new cloud variable can be added
         * to the runtime.
         * @type {function}
         * @return {boolean} Whether or not a new cloud variable can be added
         * to the runtime.
         */
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;

        /**
         * A function which returns the number of cloud variables in the runtime.
         * @returns {number}
         */
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;

        /**
         * A function that tracks a new cloud variable in the runtime,
         * updating the cloud variable limit. Calling this function will
         * emit a cloud data update event if this is the first cloud variable
         * being added.
         * @type {function}
         */
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);

        /**
         * A function which updates the runtime's cloud variable limit
         * when removing a cloud variable and emits a cloud update event
         * if the last of the cloud variables is being removed.
         * @type {function}
         */
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);

        /**
         * A string representing the origin of the current project from outside of the
         * Scratch community, such as CSFirst.
         * @type {?string}
         */
        this.origin = null;

        /**
         * Desktop fork (section 352): custom colours of sprite folders (folder name -> "#rrggbb"),
         * saved in the project; set by the sprite folders addon.
         * @type {Object.<string, string>}
         */
        this.folderColors = Object.create(null);

        this._stageTarget = null;

        this.addonBlocks = {};

        this.stageWidth = Runtime.STAGE_WIDTH;
        this.stageHeight = Runtime.STAGE_HEIGHT;

        this.runtimeOptions = {
            maxClones: Runtime.MAX_CLONES,
            miscLimits: true,
            dangerousOptimizations: false,
            disableOffscreenRendering: false,
            disableDirectionClamping: false
        };

        this.compilerOptions = {
            warpTimer: false
        };

        this.optimizationUtil = {
            sin: new Array(360),
            cos: new Array(360)
        };
        for (let i = 0; i < 360; i++) {
            this.optimizationUtil.sin[i] = Math.round(Math.sin((Math.PI * i) / 180) * 1e10) / 1e10;
            this.optimizationUtil.cos[i] = Math.round(Math.cos((Math.PI * i) / 180) * 1e10) / 1e10;
        }

        this.debug = false;

        this._defaultStoredSettings = this._generateAllProjectOptions();
        // PMDESKTOP_STAGE_PATCH (section 21): saved settings are compared with Scratch's defaults, except that
        // disabled off-screen rendering is the default here (so turning it off is what gets saved).
        this._defaultStoredSettings.runtimeOptions = Object.assign({}, this._defaultStoredSettings.runtimeOptions, {disableOffscreenRendering: true});
        this.runtimeOptions = Object.assign({}, this.runtimeOptions, {disableOffscreenRendering: true}, PM_ALWAYS_ON);
        this.compilerOptions = Object.assign({}, this.compilerOptions, {warpTimer: true});
        // Desktop fork (section 418): the warp timer is saved with the project; on is the default (not saved).
        this._defaultStoredSettings.compilerOptions = {warpTimer: true};

        /**
         * TW: We support a "packaged runtime" mode. This can be used when:
         *  - there will never be an editor attached such as scratch-gui or scratch-blocks
         *  - the project will never be exported with saveProjectSb3()
         *  - original costume and sound data is not needed
         * In this mode, the runtime is able to discard large amounts of data and avoid some processing
         * to make projects load faster and use less memory.
         * This is not designed to protect projects from copying as someone can still copy the data that
         * gets fed into the runtime in the first place.
         * This mode is used by the PenguinMod Packager and the TurboWarp Packager.
         */
        this.isPackaged = false;

        /**
         * PM: Legacy option. Use vm.securityManager for permission managing.
         * In the packager, the legacy Project Permission Manager can be enabled.
         * This option is used by the PenguinMod Packager.
         */
        this.isProjectPermissionManagerDisabled = true;

        /**
         * PM: Determines whether or not the project is running from a packager output.
         * Note that this is not the same as Runtime.isPackaged,
         * the packager will literally set this value to `true` when packaging regardless of settings.
         */
        this.isPackagedProject = false;

        /**
         * Contains information about the external communication methods that the scripts inside the project
         * can use to send data from inside the project to an external server.
         * Do not update this directly. Use Runtime.setExternalCommunicationMethod() instead.
         */
        this.externalCommunicationMethods = {
            cloudVariables: false,
            customExtensions: false
        };
        this.on(Runtime.HAS_CLOUD_DATA_UPDATE, enabled => {
            this.setExternalCommunicationMethod('cloudVariables', enabled);
        });

        // pm: remove listener warning
        this.setMaxListeners(50);

        /**
         * If set to true, features such as reading colors from the user's webcam will be disabled
         * when the project has access to any external communication method to protect user privacy.
         * Requires TurboWarp/scratch-render.
         * Do not update this directly. Use Runtime.setEnforcePrivacy() instead.
         */
        this.enforcePrivacy = true;

        /**
         * Internal map of opaque identifiers to the callback to run that function.
         * @type {Map<string, function>}
         */
        this.extensionButtons = new Map();

        /**
         * Contains the audio context and gain node for each extension that registers them.
         * Used to make sure the extensions respect addons or the pause button.
         * @type {Map<string, {audioContext: AudioContext, gainNode: GainNode}>}
         */
        this._extensionAudioObjects = new Map();

        /**
         * Responsible for managing custom fonts.
         */
        this.fontManager = new FontManager(this);

        /**
         * Desktop fork (section 427): the one camera: the world point at the middle of the stage, the zoom in % and
         * a direction like a sprite's. Change it only through pmSetCamera. util/pos-math.js has its maths.
         * @type {{x: number, y: number, zoom: number, direction: number}}
         */
        this.pmCamera = {x: 0, y: 0, zoom: 100, direction: 90};

        // list of variable types declared by extensions
        this._extensionVariables = {};

        /**
         * An object to contain runtime variables from the
         * LilyMakesThings Thread Variables extension
         * @type {Object}
         */
        this.variables = Object.create(null);

        /**
         * Desktop fork (section 149): goes up whenever a variable or list is added to a target, deleted or renamed,
         * so the compiler's lookups of a variable by a fixed name (blocks/shared/ext-lookups.js sites, section 304) know they must look again.
         * @type {number}
         */
        this.pmVarNamesVersion = 0;

        /**
         * Part of a recreation of the TurboWarp extensionStorage
         * API. The only real reason this is here is to make sure
         * that extensions that only implement TurboWarp's store
         * method don't break in PenguinMod.
         * @type {Object<string, Object>}
         */
        this.extensionStorage = ExtensionStorage();
    }

    /**
     * Desktop fork (section 285): a modular block's `tail` text ("'s [CS]") as [text before it, argument name]
     * pairs, one per argument.
     * @param {string|undefined} tail the tail text
     * @returns {Array<Array<string>>} the pairs
     */
    static _modularTail (tail) {
        if (typeof tail !== 'string') return [];
        const pairs = [];
        const pattern = /([^[]*)\[(.+?)]/g;
        let match;
        while ((match = pattern.exec(tail))) pairs.push([match[1].trim(), match[2]]);
        return pairs;
    }

    /**
     * Width of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_WIDTH () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 480;
    }

    /**
     * Height of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_HEIGHT () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 360;
    }

    /**
     * Event name for glowing a script.
     * @const {string}
     */
    static get SCRIPT_GLOW_ON () {
        return 'SCRIPT_GLOW_ON';
    }

    /**
     * Event name for unglowing a script.
     * @const {string}
     */
    static get SCRIPT_GLOW_OFF () {
        return 'SCRIPT_GLOW_OFF';
    }

    /**
     * Event name for glowing a block.
     * @const {string}
     */
    static get BLOCK_GLOW_ON () {
        return 'BLOCK_GLOW_ON';
    }

    /**
     * Event name for unglowing a block.
     * @const {string}
     */
    static get BLOCK_GLOW_OFF () {
        return 'BLOCK_GLOW_OFF';
    }

    /**
     * Event name for a cloud data update
     * to this project.
     * @const {string}
     */
    static get HAS_CLOUD_DATA_UPDATE () {
        return 'HAS_CLOUD_DATA_UPDATE';
    }

    /**
     * Event name for turning on turbo mode.
     * @const {string}
     */
    static get TURBO_MODE_ON () {
        return 'TURBO_MODE_ON';
    }

    /**
     * Event name for turning off turbo mode.
     * @const {string}
     */
    static get TURBO_MODE_OFF () {
        return 'TURBO_MODE_OFF';
    }

    /**
     * Event name for runtime options changing.
     * @const {string}
     */
    static get RUNTIME_OPTIONS_CHANGED () {
        return 'RUNTIME_OPTIONS_CHANGED';
    }

    /**
     * Event name for compiler options changing.
     * @const {string}
     */
    static get COMPILER_OPTIONS_CHANGED () {
        return 'COMPILER_OPTIONS_CHANGED';
    }

    /**
     * Event name for framerate changing.
     * @const {string}
     */
    static get FRAMERATE_CHANGED () {
        return 'FRAMERATE_CHANGED';
    }

    static get INTERPOLATION_CHANGED () {
        return 'INTERPOLATION_CHANGED';
    }

    /**
     * Event called before any block is executed.
     */
    static get BEFORE_EXECUTE () {
        return 'BEFORE_EXECUTE';
    }

    /**
     * Event called after every block in the project has been executed.
     */
    static get AFTER_EXECUTE () {
        return 'AFTER_EXECUTE';
    }

    /**
     * Event name for stage size changing.
     * @const {string}
     */
    static get STAGE_SIZE_CHANGED () {
        return 'STAGE_SIZE_CHANGED';
    }

    /**
     * Event name when the mouse is scrolled
     * @const {string}
     */
    static get MOUSE_SCROLLED () {
        return 'MOUSE_SCROLLED';
    }

    /**
     * Event name for compiler errors.
     * @const {string}
     */
    static get COMPILE_ERROR () {
        return 'COMPILE_ERROR';
    }

    /**
     * Event name when the project is started (threads may not necessarily be
     * running).
     * @const {string}
     */
    static get PROJECT_START () {
        return 'PROJECT_START';
    }

    /**
     * Event name when the project is started (but before it runs stopAll)
     * @const {string}
     */
    static get PROJECT_START_BEFORE_RESET () {
        return 'PROJECT_START_BEFORE_RESET';
    }

    /**
     * Event name when threads start running.
     * Used by the UI to indicate running status.
     * @const {string}
     */
    static get PROJECT_RUN_START () {
        return 'PROJECT_RUN_START';
    }

    /**
     * Event name when threads stop running
     * Used by the UI to indicate not-running status.
     * @const {string}
     */
    static get PROJECT_RUN_STOP () {
        return 'PROJECT_RUN_STOP';
    }

    /**
     * Event name for project being stopped or restarted by the user.
     * Used by blocks that need to reset state.
     * @const {string}
     */
    static get PROJECT_STOP_ALL () {
        return 'PROJECT_STOP_ALL';
    }

    /**
     * Event name for target being stopped by a stop for target call.
     * Used by blocks that need to stop individual targets.
     * @const {string}
     */
    static get STOP_FOR_TARGET () {
        return 'STOP_FOR_TARGET';
    }

    /**
     * Event name for visual value report.
     * @const {string}
     */
    static get VISUAL_REPORT () {
        return 'VISUAL_REPORT';
    }

    /**
     * Event name for when a block errors.
     * @const {string}
     */
    static get BLOCK_STACK_ERROR () {
        return 'BLOCK_STACK_ERROR';
    }

    /**
     * Event name for project loaded report.
     * @const {string}
     */
    static get PROJECT_LOADED () {
        return 'PROJECT_LOADED';
    }

    /**
     * Event name for report that a change was made that can be saved
     * @const {string}
     */
    static get PROJECT_CHANGED () {
        return 'PROJECT_CHANGED';
    }

    /**
     * Event name for report that a change was made to an extension in the toolbox.
     * @const {string}
     */
    static get TOOLBOX_EXTENSIONS_NEED_UPDATE () {
        return 'TOOLBOX_EXTENSIONS_NEED_UPDATE';
    }

    /**
     * Event name for targets update report.
     * @const {string}
     */
    static get TARGETS_UPDATE () {
        return 'TARGETS_UPDATE';
    }

    /**
     * Event name for monitors update.
     * @const {string}
     */
    static get MONITORS_UPDATE () {
        return 'MONITORS_UPDATE';
    }

    /**
     * Event name for block drag update.
     * @const {string}
     */
    static get BLOCK_DRAG_UPDATE () {
        return 'BLOCK_DRAG_UPDATE';
    }

    /**
     * Event name for block drag end.
     * @const {string}
     */
    static get BLOCK_DRAG_END () {
        return 'BLOCK_DRAG_END';
    }

    /**
     * Event name for reporting that an extension was added.
     * @const {string}
     */
    static get EXTENSION_ADDED () {
        return 'EXTENSION_ADDED';
    }

    /**
     * Event name for reporting that an extension was removed
     * @const {string}
     */
    static get EXTENSION_REMOVED () {
        return 'EXTENSION_REMOVED';
    }

    /**
     * Event name for reporting that an extension as asked for a custom field to be added
     * @const {string}
     */
    static get EXTENSION_FIELD_ADDED () {
        return 'EXTENSION_FIELD_ADDED';
    }

    /**
     * Event name for updating the available set of peripheral devices.
     * This causes the peripheral connection modal to update a list of
     * available peripherals.
     * @const {string}
     */
    static get PERIPHERAL_LIST_UPDATE () {
        return 'PERIPHERAL_LIST_UPDATE';
    }

    /**
     * Event name for when the user picks a bluetooth device to connect to
     * via Companion Device Manager (CDM)
     * @const {string}
     */
    static get USER_PICKED_PERIPHERAL () {
        return 'USER_PICKED_PERIPHERAL';
    }

    /**
     * Event name for reporting that a peripheral has connected.
     * This causes the status button in the blocks menu to indicate 'connected'.
     * @const {string}
     */
    static get PERIPHERAL_CONNECTED () {
        return 'PERIPHERAL_CONNECTED';
    }

    /**
     * Event name for reporting that a peripheral has been intentionally disconnected.
     * This causes the status button in the blocks menu to indicate 'disconnected'.
     * @const {string}
     */
    static get PERIPHERAL_DISCONNECTED () {
        return 'PERIPHERAL_DISCONNECTED';
    }

    /**
     * Event name for reporting that a peripheral has encountered a request error.
     * This causes the peripheral connection modal to switch to an error state.
     * @const {string}
     */
    static get PERIPHERAL_REQUEST_ERROR () {
        return 'PERIPHERAL_REQUEST_ERROR';
    }

    /**
     * Event name for reporting that a peripheral connection has been lost.
     * This causes a 'peripheral connection lost' error alert to display.
     * @const {string}
     */
    static get PERIPHERAL_CONNECTION_LOST_ERROR () {
        return 'PERIPHERAL_CONNECTION_LOST_ERROR';
    }

    /**
     * Event name for reporting that a peripheral has not been discovered.
     * This causes the peripheral connection modal to show a timeout state.
     * @const {string}
     */
    static get PERIPHERAL_SCAN_TIMEOUT () {
        return 'PERIPHERAL_SCAN_TIMEOUT';
    }

    /**
     * Event name to indicate that the microphone is being used to stream audio.
     * @const {string}
     */
    static get MIC_LISTENING () {
        return 'MIC_LISTENING';
    }

    /**
     * Event name for reporting that blocksInfo was updated.
     * @const {string}
     */
    static get BLOCKSINFO_UPDATE () {
        return 'BLOCKSINFO_UPDATE';
    }

    /**
     * Event name when the runtime tick loop has been started.
     * @const {string}
     */
    static get RUNTIME_STARTED () {
        return 'RUNTIME_STARTED';
    }

    /**
     * Event name when the runtime tick loop has been stopped.
     * @const {string}
     */
    static get RUNTIME_STOPPED () {
        return 'RUNTIME_STOPPED';
    }

    /**
     * Event name when the runtime is paused temporarily.
     * @const {string}
     */
    static get RUNTIME_PAUSED () {
        return 'RUNTIME_PAUSED';
    }

    /**
     * Event name when the runtime is about to be paused temporarily.
     * Fires before runtime.paused = true.
     * @const {string}
     */
    static get RUNTIME_PRE_PAUSED () {
        return 'RUNTIME_PRE_PAUSED';
    }

    /**
     * Event name when the runtime is unpaused.
     * @const {string}
     */
    static get RUNTIME_UNPAUSED () {
        return 'RUNTIME_UNPAUSED';
    }

    /**
     * Event name when the runtime dispose has been called.
     * @const {string}
     */
    static get RUNTIME_DISPOSED () {
        return 'RUNTIME_DISPOSED';
    }

    /**
     * Event name when _step() has been called.
     * @const {string}
     */
    static get RUNTIME_STEP_START () {
        return 'RUNTIME_STEP_START';
    }

    /**
     * Event name when _step() has finished all processing within the function.
     * @const {string}
     */
    static get RUNTIME_STEP_END () {
        return 'RUNTIME_STEP_END';
    }

    /**
     * Event name when an editor tab is created.
     * @const {string}
     */
    static get EDITOR_TABS_NEW () {
        return 'EDITOR_TABS_NEW';
    }

    /**
     * Event name when editor tabs need to be updated.
     * @const {string}
     */
    static get EDITOR_TABS_UPDATE () {
        return 'EDITOR_TABS_UPDATE';
    }

    /**
     * Event name for reporting that a block was updated and needs to be rerendered.
     * @const {string}
     */
    static get BLOCKS_NEED_UPDATE () {
        return 'BLOCKS_NEED_UPDATE';
    }

    /**
     * Event name for camera movements.
     * @const {string}
     */
    static get CAMERA_CHANGED () {
        return 'CAMERA_CHANGED';
    }

   /**
    * Event name for the starting of hats.
    * @const {string}
    */

    static get HATS_STARTED () {
        return 'HATS_STARTED'
    }

    /**
     * Event name for thread initialization.
     * @const {string}
     */
    static get THREAD_STARTED () {
        return 'THREAD_STARTED'
    }

    /**
     * Event name for thread finishing.
     * @const {string}
     */
    static get THREAD_FINISHED () {
        return 'THREAD_FINISHED'
    }

    /**
     * Event name for before the sequencer executes a tick.
     * @const {string}
     */
    static get BEFORE_TICK () {
        return 'BEFORE_TICK'
    }

    /**
     * Event name for after the sequencer executes a tick.
     * @const {string}
     */
    static get AFTER_TICK () {
        return 'AFTER_TICK'
    }

    /**
     * Event name for before the sequencer considers a thread to be stepped.
     * @const {string}
     */
    static get BEFORE_THREAD_CONSIDERED () {
        return 'BEFORE_THREAD_CONSIDERED'
    }

    /**
     * Event name for after the sequencer considers a thread to be stepped.
     * @const {string}
     */
    static get AFTER_THREAD_CONSIDERED () {
        return 'AFTER_THREAD_CONSIDERED'
    }

    /**
     * Event name for before the sequencer steps a thread.
     * @const {string}
     */
    static get BEFORE_THREAD_STEP () {
        return 'BEFORE_THREAD_STEP'
    }

    /**
     * Event name for after the sequencer steps a thread.
     * @const {string}
     */
    static get AFTER_THREAD_STEP () {
        return 'AFTER_THREAD_STEP'
    }

    /**
     * Event name for sprite renaming.
     * @const {string}
     */
    static get SPRITE_RENAMED () {
        return 'SPRITE_RENAMED'
    }

    /**
     * Event name for costume renaming.
     * @const {string}
     */
    static get COSTUME_RENAMED () {
        return 'COSTUME_RENAMED'
    }

    /**
     * Event name for sound renaming.
     * @const {string}
     */
    static get SOUND_RENAMED () {
        return 'SOUND_RENAMED'
    }

    /**
     * How rapidly we try to step threads by default, in ms.
     */
    static get THREAD_STEP_INTERVAL () {
        // tw: not used, only exists for compatibility
        return 1000 / 60;
    }

    /**
     * In compatibility mode, how rapidly we try to step threads, in ms.
     */
    static get THREAD_STEP_INTERVAL_COMPATIBILITY () {
        // tw: not used, only exists for compatibility
        return 1000 / 30;
    }

    /**
     * How many clones can be created at a time.
     * @const {number}
     */
    static get MAX_CLONES () {
        // tw: clone limit is set per-runtime in runtimeOptions, this is only the initial value
        return 300;
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    // Helper function for initializing the addCloudVariable function
    _initializeAddCloudVariable (newCloudDataManager) {
        // The addCloudVariable function
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.addCloudVariable();
            if (!hadCloudVarsBefore && this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, true);
            }
        });
    }

    // Helper function for initializing the removeCloudVariable function
    _initializeRemoveCloudVariable (newCloudDataManager) {
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.removeCloudVariable();
            if (hadCloudVarsBefore && !this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
            }
        });
    }

    /**
     * Register default block packages with this runtime.
     * @todo Prefix opcodes with package name.
     * @private
     */
    _registerBlockPackages () {
        for (const packageName in defaultBlockPackages) {
            if (defaultBlockPackages.hasOwnProperty(packageName)) {
                // @todo pass a different runtime depending on package privilege?
                const packageObject = new (defaultBlockPackages[packageName])(this);
                // Collect primitives from package.
                if (packageObject.getPrimitives) {
                    const packagePrimitives = packageObject.getPrimitives();
                    for (const op in packagePrimitives) {
                        if (packagePrimitives.hasOwnProperty(op)) {
                            this._primitives[op] =
                                packagePrimitives[op].bind(packageObject);
                        }
                    }
                }
                // Collect hat metadata from package.
                if (packageObject.getHats) {
                    const packageHats = packageObject.getHats();
                    for (const hatName in packageHats) {
                        if (packageHats.hasOwnProperty(hatName)) {
                            this._hats[hatName] = packageHats[hatName];
                        }
                    }
                }
                // Collect monitored from package.
                if (packageObject.getMonitored) {
                    this.monitorBlockInfo = Object.assign({}, this.monitorBlockInfo, packageObject.getMonitored());
                }

                this.compilerRegisterExtension(packageName, packageObject);
            }
        }
    }

    compilerRegisterExtension (name, extensionObject) {
        this[`ext_${name}`] = extensionObject;
    }
    registerCompiledExtensionBlocks (extensionId, information) {
        if (!information) return;
        if (!information.ir) return;
        if (!information.js) return;

        // Used for extension's compiled blocks.
        // Asking for the generators here avoids circular dependency issues
        // (section 503: a game whose scripts came compiled has none)
        const {JSGenerator, IRGenerator} = compilerParts;
        if (!IRGenerator) return;

        IRGenerator.setExtensionIr(extensionId, information.ir);
        JSGenerator.setExtensionJs(extensionId, information.js);
    }

    /**
     * Allows AudioContexts and GainNodes from an extension to respect addons and runtime pausing by default.
     * If audioContext is not supplied, recording addon + pause button will not work with the extension this way.
     * If gainNode is not supplied, recording addon + volume slider will not work with the extension this way.
     * @param {string} extensionId The extension's ID. May be used internally in the future, or by other extensions.
     * @param {AudioContext} audioContext The AudioContext being used in the extension.
     * @param {GainNode} gainNode The GainNode that is connected to the AudioContext. All other nodes in the extension should be connected to this GainNode, and this GainNode should be connected to the destination of the AudioContext.
     */
    registerExtensionAudioContext(extensionId, audioContext, gainNode) {
        if (typeof extensionId !== "string") throw new TypeError('Extension ID must be string');
        if (!extensionId) throw new Error('No extension ID specified'); // empty string

        const obj = {};
        if (audioContext) {
            obj.audioContext = audioContext;
        }
        if (gainNode) {
            obj.gainNode = gainNode;
        }
        this._extensionAudioObjects.set(extensionId, obj);
    }

    getMonitorState () {
        return this._monitorState;
    }

    /**
     * Generate an extension-specific menu ID.
     * @param {string} menuName - the name of the menu.
     * @param {string} extensionId - the ID of the extension hosting the menu.
     * @returns {string} - the constructed ID.
     * @private
     */
    _makeExtensionMenuId (menuName, extensionId) {
        return `${extensionId}_menu_${menuName}`;
    }

    /**
     * Create a context ("args") object for use with `formatMessage` on messages which might be target-specific.
     * @param {Target} [target] - the target to use as context. If a target is not provided, default to the current
     * editing target or the stage.
     */
    makeMessageContextForTarget (target) {
        const context = {};
        target = target || this.getEditingTarget() || this.getTargetForStage();
        if (target) {
            context.targetType = (target.isStage ? TargetType.STAGE : TargetType.SPRITE);
        }
    }

    /**
     * Register the primitives provided by an extension.
     * @param {ExtensionMetadata} extensionInfo - information about the extension (id, blocks, etc.)
     * @private
     */
    _registerExtensionPrimitives (extensionInfo) {
        const categoryInfo = {
            id: extensionInfo.id,
            name: maybeFormatMessage(extensionInfo.name),
            showStatusButton: extensionInfo.showStatusButton,
            menuIconURI: extensionInfo.menuIconURI
        };

        if (extensionInfo.color1) {
            const color1 = Color.hexToRgb(extensionInfo.color1);
            categoryInfo.color1 = extensionInfo.color1;
            categoryInfo.color2 = extensionInfo.color2;
            if (!extensionInfo.color2) {
                const mixed = Color.mixRgb(color1, Color.RGB_BLACK, 0.1);
                categoryInfo.color2 = Color.rgbToHex(mixed);
            }
            categoryInfo.color3 = extensionInfo.color3;
            if (!extensionInfo.color3) {
                const mixed = Color.mixRgb(color1, Color.RGB_BLACK, 0.2);
                categoryInfo.color3 = Color.rgbToHex(mixed);
            }
        } else {
            categoryInfo.color1 = defaultExtensionColors[0];
            categoryInfo.color2 = defaultExtensionColors[1];
            categoryInfo.color3 = defaultExtensionColors[2];
        }

        // undefined will default to the regular text color
        categoryInfo.blockText = extensionInfo.blockText;

        if (extensionInfo.isDynamic) {
            categoryInfo.isDynamic = extensionInfo.isDynamic;
            categoryInfo.orderBlocks = extensionInfo.orderBlocks;
        }

        categoryInfo.tbShow = extensionInfo.tbShow || false

        this._blockInfo.push(categoryInfo);

        this._fillExtensionCategory(categoryInfo, extensionInfo);

        for (const fieldTypeName in categoryInfo.customFieldTypes) {
            if (extensionInfo.customFieldTypes.hasOwnProperty(fieldTypeName)) {
                const fieldTypeInfo = categoryInfo.customFieldTypes[fieldTypeName];

                // Emit events for custom field types from extension
                this.emit(Runtime.EXTENSION_FIELD_ADDED, {
                    name: `field_${fieldTypeInfo.extendedName}`,
                    implementation: fieldTypeInfo.fieldImplementation
                });
            }
        }

        this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
    }

    /**
     * Reregister the primitives for an extension
     * @param  {ExtensionMetadata} extensionInfo - new info (results of running getInfo) for an extension
     * @private
     */
    _refreshExtensionPrimitives (extensionInfo) {
        const categoryInfo = this._blockInfo.find(info => info.id === extensionInfo.id);
        if (categoryInfo) {
            categoryInfo.name = maybeFormatMessage(extensionInfo.name);
            this._fillExtensionCategory(categoryInfo, extensionInfo);

            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        }
    }

    _removeExtensionPrimitive(extensionId) {
        const extIdx = this._blockInfo.findIndex(ext => ext.id === extensionId);
        const info = this._blockInfo[extIdx];
        this._blockInfo.splice(extIdx, 1);
        this.emit(Runtime.EXTENSION_REMOVED, extensionId);
        // cleanup blocks
        for (const target of this.targets) {
            for (const blockId in target.blocks._blocks) {
                const {opcode} = target.blocks.getBlock(blockId);
                if (info.blocks.find(block => block.json?.type === opcode)) {
                    target.blocks.deleteBlock(blockId, true);
                }
            }
        }
        this.emit(Runtime.BLOCKS_NEED_UPDATE);
    }

    /**
     * Read extension information, convert menus, blocks and custom field types
     * and store the results in the provided category object.
     * @param {CategoryInfo} categoryInfo - the category to be filled
     * @param {ExtensionMetadata} extensionInfo - the extension metadata to read
     * @private
     */
    _fillExtensionCategory (categoryInfo, extensionInfo) {
        categoryInfo.blocks = [];
        categoryInfo.customFieldTypes = {};
        categoryInfo.menus = [];
        categoryInfo.menuInfo = {};

        for (const menuName in extensionInfo.menus) {
            if (extensionInfo.menus.hasOwnProperty(menuName)) {
                const menuInfo = extensionInfo.menus[menuName];
                const convertedMenu = this._buildMenuForScratchBlocks(menuName, menuInfo, categoryInfo);
                categoryInfo.menus.push(convertedMenu);
                categoryInfo.menuInfo[menuName] = menuInfo;
            }
        }
        for (const fieldTypeName in extensionInfo.customFieldTypes) {
            if (extensionInfo.customFieldTypes.hasOwnProperty(fieldTypeName)) {
                const fieldType = extensionInfo.customFieldTypes[fieldTypeName];
                const fieldTypeInfo = this._buildCustomFieldInfo(
                    fieldTypeName,
                    fieldType,
                    extensionInfo.id,
                    categoryInfo
                );

                categoryInfo.customFieldTypes[fieldTypeName] = fieldTypeInfo;
            }
        }

        if (extensionInfo.docsURI) {
            const xml = '<button ' +
                `text="${xmlEscape(maybeFormatMessage({
                    id: 'tw.blocks.openDocs',
                    default: 'Open Documentation',
                    description: 'Button that opens site with more documentation about an extension'
                }))}" ` +
                'callbackKey="OPEN_EXTENSION_DOCS" ' +
                `callbackData="${xmlEscape(extensionInfo.docsURI)}"></button>`;
            const block = {
                info: {},
                xml
            };
            categoryInfo.blocks.push(block);
        }

        for (const blockInfo of extensionInfo.blocks) {
            try {
                const convertedBlock = this._convertForScratchBlocks(blockInfo, categoryInfo);
                categoryInfo.blocks.push(convertedBlock);
                if (convertedBlock.json) {
                    const opcode = convertedBlock.json.type;
                    if (blockInfo.blockType !== BlockType.EVENT && blockInfo.blockType !== BlockType.BUTTON) {
                        this._primitives[opcode] = convertedBlock.info.func;
                    }
                    if (blockInfo.blockType === BlockType.EVENT || blockInfo.blockType === BlockType.HAT) {
                        this._hats[opcode] = {
                            edgeActivated: blockInfo.isEdgeActivated,
                            restartExistingThreads: blockInfo.shouldRestartExistingThreads,
                            // PMDESKTOP_EDGEHATS (section 127): when the hat's answer can change (edge-hats.js);
                            // section 128: also on hats that are not edge-activated ("while ...", "when ... changed")
                            pmEdgeHat: blockInfo.pmEdgeHat || null
                        };
                    }
                }
            } catch (e) {
                log.error('Error parsing block: ', {block: blockInfo, error: e});
            }
        }
    }

    /**
     * Convert the given extension menu items into the scratch-blocks style of list of pairs.
     * If the menu is dynamic (e.g. the passed in argument is a function), return the input unmodified.
     * @param {object} menuItems - an array of menu items or a function to retrieve such an array
     * @returns {object} - an array of 2 element arrays or the original input function
     * @private
     */
    _convertMenuItems (menuItems) {
        if (Array.isArray(menuItems)) {
            const extensionMessageContext = this.makeMessageContextForTarget();
            return menuItems.map(item => {
                const formattedItem = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof formattedItem) {
                case 'string':
                    return [formattedItem, formattedItem];
                case 'object':
                    if (Array.isArray(item)) return item.slice(0, 2);
                    return [maybeFormatMessage(item.text, extensionMessageContext), item.value];
                default:
                    throw new Error(`Can't interpret menu item: ${JSON.stringify(item)}`);
                }
            });
        }
        return menuItems;
    }

    /**
     * Build the scratch-blocks JSON for a menu. Note that scratch-blocks treats menus as a special kind of block.
     * @param {string} menuName - the name of the menu
     * @param {object} menuInfo - a description of this menu and its items
     * @property {*} items - an array of menu items or a function to retrieve such an array
     * @property {boolean} [acceptReporters] - if true, allow dropping reporters onto this menu
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {object} - a JSON-esque object ready for scratch-blocks' consumption
     * @private
     */
    _buildMenuForScratchBlocks (menuName, menuInfo, categoryInfo) {
        const menuId = this._makeExtensionMenuId(menuName, categoryInfo.id);
        const menuItems = this._convertMenuItems(menuInfo.items);
        return {
            json: {
                message0: '%1',
                type: menuId,
                inputsInline: true,
                output: 'String',
                colour: menuInfo.isTypeable
                    ? '#FFFFFF'
                    : categoryInfo.color1,
                colourSecondary: menuInfo.isTypeable
                    ? '#FFFFFF'
                    : categoryInfo.color2,
                colourTertiary: menuInfo.isTypeable
                    ? '#FFFFFF'
                    : categoryInfo.color3,
                outputShape: menuInfo.acceptReporters || menuInfo.isTypeable ?
                    ScratchBlocksConstants.OUTPUT_SHAPE_ROUND : ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE,
                args0: [
                    (typeof menuInfo.variableType !== 'undefined' ?
                        {
                            type: 'field_variable',
                            name: menuName,
                            variableTypes: [menuInfo.variableType === 'scalar'
                                ? Variable.SCALAR_TYPE
                                : menuInfo.variableType],
                            variable: menuInfo.defaultName
                        } : (menuInfo.isTypeable ?
                            {
                                type: 'field_input',
                                numeric: !!menuInfo.isNumeric,
                                name: menuName,
                                options: menuItems
                            } : {
                                type: 'field_dropdown',
                                name: menuName,
                                options: menuItems
                            }))
                ]
            }
        };
    }

    _buildCustomFieldInfo (fieldName, fieldInfo, extensionId, categoryInfo) {
        const extendedName = `${extensionId}_${fieldName}`;
        return {
            fieldName: fieldName,
            extendedName: extendedName,
            argumentTypeInfo: {
                shadow: {
                    type: extendedName,
                    fieldName: `field_${extendedName}`
                }
            },
            scratchBlocksDefinition: this._buildCustomFieldTypeForScratchBlocks(
                extendedName,
                fieldInfo.output,
                fieldInfo.outputShape,
                categoryInfo
            ),
            fieldImplementation: fieldInfo.implementation
        };
    }

    /**
     * Build the scratch-blocks JSON needed for a fieldType.
     * Custom field types need to be namespaced to the extension so that extensions can't interfere with each other
     * @param  {string} fieldName - The name of the field
     * @param {string} output - The output of the field
     * @param {number} outputShape - Shape of the field (from ScratchBlocksConstants)
     * @param {object} categoryInfo - The category the field belongs to (Used to set its colors)
     * @returns {object} - Object to be inserted into scratch-blocks
     */
    _buildCustomFieldTypeForScratchBlocks (fieldName, output, outputShape, categoryInfo) {
        return {
            json: {
                type: fieldName,
                message0: '%1',
                inputsInline: true,
                output: output,
                colour: categoryInfo.color1,
                colourSecondary: categoryInfo.color2,
                colourTertiary: categoryInfo.color3,
                outputShape: outputShape,
                args0: [
                    {
                        name: `field_${fieldName}`,
                        type: `field_${fieldName}`
                    }
                ]
            }
        };
    }

    /**
     * Convert ExtensionBlockMetadata into data ready for scratch-blocks.
     * @param {ExtensionBlockMetadata} blockInfo - the block info to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertForScratchBlocks (blockInfo, categoryInfo) {
        if (blockInfo === '---') {
            return this._convertSeparatorForScratchBlocks(blockInfo);
        }

        if (blockInfo.blockType === BlockType.LABEL)
            return this._convertLabelForScratchBlocks(blockInfo);

        if (blockInfo.blockType === BlockType.BUTTON) {
            return this._convertButtonForScratchBlocks(blockInfo);
        }

        if (blockInfo.blockType === BlockType.XML) {
            return this._convertXmlForScratchBlocks(blockInfo);
        }

        return this._convertBlockForScratchBlocks(blockInfo, categoryInfo);
    }

    /**
     * Convert ExtensionBlockMetadata into scratch-blocks JSON & XML, and generate a proxy function.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertBlockForScratchBlocks (blockInfo, categoryInfo) {
        const extendedOpcode = `${categoryInfo.id}_${blockInfo.opcode}`;

        // Desktop fork (section 278): a modular block (blockInfo.modular without `locked`) declares no text or
        // arguments: its first two inputs are made here, so that the flyout block gets them with their shadows.
        // Desktop fork (section 285): `colour_picker` inputs; `pair` (input name prefixes, e.g. ['x', 'y']): each
        // slot is a point of two inputs (x1, y1, x2, y2, …), the palette block starts with `min` points; `tail`
        // (text like "'s [CS]"): the block's own declared arguments after the slots; `values`: default values of the
        // palette inputs in order; `branches`: a C block whose slots are branches (SUBSTACK, SUBSTACK2, …).
        const modular = blockInfo.modular;
        const modularTail = modular ? Runtime._modularTail(modular.tail) : [];
        if (modular && modular.locked === undefined) {
            const type = modular.shadow === 'math_number' ? ArgumentType.NUMBER :
                (modular.shadow === 'text' ? ArgumentType.STRING :
                    (modular.shadow === 'colour_picker' ? ArgumentType.COLOR : ArgumentType.BOOLEAN));
            const own = blockInfo.arguments || {};
            blockInfo.arguments = {};
            const names = [];
            if (!modular.branches) {
                const parts = Array.isArray(modular.pair) ? modular.pair : [modular.prefix];
                const slots = Array.isArray(modular.pair) ? Math.max(2, Math.floor(Number(modular.min)) || 2) : 2;
                for (let i = 1; i <= slots; i++) parts.forEach(part => names.push(part + i));
            }
            names.forEach((name, k) => {
                const value = Array.isArray(modular.values) && modular.values.length > 0 ?
                    modular.values[k % modular.values.length] : '';
                blockInfo.arguments[name] = {type, defaultValue: value};
                // Desktop fork (section 281): inputs passed on as they are (like the single's)
                if (modular.exemptFromNormalization) blockInfo.arguments[name].exemptFromNormalization = true;
            });
            modularTail.forEach(([, name]) => {
                if (own[name]) blockInfo.arguments[name] = own[name];
                names.push(name);
            });
            blockInfo.text = modular.branches ? (modular.label || ' ') : names.map(name => `[${name}]`).join(' ');
        }

        const blockJSON = {
            type: extendedOpcode,
            inputsInline: true,
            category: categoryInfo.name,
            extensions: blockInfo.extensions ?? [],
            colour: blockInfo.color1 ?? categoryInfo.color1,
            colourSecondary: blockInfo.color2 ?? categoryInfo.color2,
            colourTertiary: blockInfo.color3 ?? categoryInfo.color3,
            blockText: blockInfo.blockText ?? categoryInfo.blockText,
            canDragDuplicate: blockInfo.canDragDuplicate === true
        };
        const context = {
            // TODO: store this somewhere so that we can map args appropriately after translation.
            // This maps an arg name to its relative position in the original (usually English) block text.
            // When displaying a block in another language we'll need to run a `replace` action similar to the one
            // below, but each `[ARG]` will need to be replaced with the number in this map.
            argsMap: {},
            blockJSON,
            categoryInfo,
            blockInfo,
            inputList: []
        };

        // Desktop fork (section 417): extension blocks carry no icon (blockIconURI removed); the category
        // button keeps its menuIconURI.

        // Desktop fork: every extension stack block uses the plain notch (custom notches removed, section 314)
        const notchAccepts = 'normal';

        switch (blockInfo.blockType) {
        case BlockType.COMMAND:
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.previousStatement = notchAccepts; // null = available connection; undefined = hat
            if (!blockInfo.isTerminal) {
                blockJSON.nextStatement = notchAccepts; // null = available connection; undefined = terminal
            }
            break;
        case BlockType.REPORTER:
            blockJSON.output = blockInfo.allowDropAnywhere ? null : 'String'; // TODO: distinguish number & string here?
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_ROUND;
            break;
        case BlockType.BOOLEAN:
            blockJSON.output = 'Boolean';
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_HEXAGONAL;
            break;
        case BlockType.HAT:
        case BlockType.EVENT:
            if (!blockInfo.hasOwnProperty('isEdgeActivated')) {
                // if absent, this property defaults to true
                blockInfo.isEdgeActivated = true;
            }
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.nextStatement = notchAccepts; // null = available connection; undefined = terminal
            break;
        case BlockType.CONDITIONAL:
        case BlockType.LOOP:
            blockInfo.branchCount = blockInfo.branchCount ?? 1;
            blockJSON.outputShape = ScratchBlocksConstants.OUTPUT_SHAPE_SQUARE;
            blockJSON.previousStatement = notchAccepts; // null = available connection; undefined = hat
            if (!blockInfo.isTerminal) {
                blockJSON.nextStatement = notchAccepts; // null = available connection; undefined = terminal
            }
            break;
        }

        blockInfo.branches = blockInfo.branches || Array(Math.max(blockInfo.branchCount || 0, 0)).fill({})

        const blockText = Array.isArray(blockInfo.text) ? blockInfo.text : [blockInfo.text];
        let inTextNum = 0; // text for the next block "arm" is blockText[inTextNum]
        let inBranchNum = 0; // how many branches have we placed into the JSON so far?
        let outLineNum = 0; // used for scratch-blocks `message${outLineNum}` and `args${outLineNum}`
        const convertPlaceholders = this._convertPlaceholders.bind(this, context);
        const extensionMessageContext = this.makeMessageContextForTarget();

        // alternate between a block "arm" with text on it and an open slot for a substack
        while (inTextNum < blockText.length || inBranchNum < blockInfo.branches.length) {
            if (inTextNum < blockText.length) {
                context.outLineNum = outLineNum;
                const lineText = maybeFormatMessage(blockText[inTextNum], extensionMessageContext);
                const convertedText = lineText.replace(/\[(.+?)]/g, convertPlaceholders);
                if (blockJSON[`message${outLineNum}`]) {
                    blockJSON[`message${outLineNum}`] += convertedText;
                } else {
                    blockJSON[`message${outLineNum}`] = convertedText;
                }
                ++inTextNum;
                ++outLineNum;
            }
            if (inBranchNum < blockInfo.branches.length) {
                blockJSON[`message${outLineNum}`] = '%1';
                blockJSON[`args${outLineNum}`] = [{
                    type: 'input_statement',
                    name: `SUBSTACK${inBranchNum > 0 ? inBranchNum + 1 : ''}`,
                    check: 'normal'
                }];
                ++inBranchNum;
                ++outLineNum;
            }
        }

        if (blockInfo.blockType === BlockType.REPORTER || blockInfo.blockType === BlockType.BOOLEAN) {
            if (!blockInfo.disableMonitor && context.inputList.length === 0) {
                blockJSON.checkboxInFlyout = true;
            }
        }
        if ((blockInfo.blockType === BlockType.LOOP || ('branchIndicator' in blockInfo || 'branchIconURI' in blockInfo)) && blockInfo.branchIndicator !== "") {
            // Add icon to the bottom right of a loop block
            blockJSON[`lastDummyAlign${outLineNum}`] = 'RIGHT';
            blockJSON[`message${outLineNum}`] = '%1';
            blockJSON[`args${outLineNum}`] = [{
                type: 'field_image',
                src: blockInfo.branchIndicator ?? blockInfo.branchIconURI ?? './static/blocks-media/repeat.svg',
                width: blockInfo.branchIndicatorWidth ?? 24,
                height: blockInfo.branchIndicatorHeight ?? 24,
                alt: '*', // TODO remove this since we don't use collapsed blocks in scratch
            }];
            ++outLineNum;
        }

        if (Array.isArray(blockInfo.alignments)) {
            let idx = 0;
            // i love for (const of)
            for (const alignment of blockInfo.alignments) {
                if (typeof alignment === "string") {
                    blockJSON[`lastDummyAlign${idx}`] = alignment.toUpperCase();
                }
                idx++;
            }
        }

        const blockShape = blockInfo.blockShape;
        if (KNOWN_SHAPES.has(blockShape)) blockJSON.outputShape = blockShape;
        if (blockInfo.forceOutputType) {
            blockJSON.output = blockInfo.forceOutputType;
        }

        const mutationHandler = blockInfo.mutations;
        if (
            typeof mutationHandler === 'object' &&
            typeof mutationHandler.serialize === 'function' &&
            typeof mutationHandler.deserialize === 'function'
        ) {
            blockJSON.mutations = {
                serialize: mutationHandler.serialize,
                deserialize: mutationHandler.deserialize,
                init: typeof mutationHandler.init === 'function' ? mutationHandler.init : undefined
            };
        }

        // Desktop fork (section 278): modular blocks and their single blocks are made by scratch-blocks' shared maker
        // (Blockly.scratchBlocksUtils.modularBlock, section 277) instead of from message0 / args0: `modular` holds
        // its settings; the GUI (containers/blocks.jsx) calls it. The base JSON is this block's JSON without its
        // texts and inputs (the maker adds those).
        let modularMutation = '';
        if (modular) {
            const base = {};
            for (const key of Object.keys(blockJSON)) {
                if (!/^(type|mutations|checkboxInFlyout|(message|args|lastDummyAlign)\d+)$/.test(key)) {
                    base[key] = blockJSON[key];
                }
            }
            const symbols = Array.isArray(modular.symbols) && modular.symbols.length > 0 ? modular.symbols : null;
            const plain = modular.shadow === 'math_number' || modular.shadow === 'text' ||
                modular.shadow === 'colour_picker';
            const settings = {
                json: base,
                prefix: modular.prefix,
                symbols,
                shadow: modular.shadow,
                check: modular.check || (plain ? null : 'Boolean'),
                min: Math.max(1, Math.floor(Number(modular.min)) || 2),
                label: modular.label,
                sep: modular.sep
            };
            // Desktop fork (section 285): the settings for points, tail inputs, shadow values and branches
            if (Array.isArray(modular.pair)) settings.pair = modular.pair;
            if (modularTail.length > 0) settings.tail = modularTail;
            if (Array.isArray(modular.values) && modular.values.length > 0) settings.values = modular.values;
            settings.field = {math_number: 'NUM', text: 'TEXT', colour_picker: 'COLOUR'}[modular.shadow];
            if (modular.branches) settings.branches = true;
            // Desktop fork (section 324): the slot inputs' shape (BlockShape), like an argument's shape
            if (modular.shape) settings.shape = modular.shape;
            if (modular.locked === undefined) {
                const menu = symbols ? ` menuvalues="${xmlEscape.escapeAttribute(String(symbols[0][1]))}"` : '';
                const count = settings.pair ? Math.max(2, settings.min) : 2;
                modularMutation = `<mutation inputcount="${count}"${menu}/>`;
            } else {
                // a single block keeps its own two inputs, in the order of its text
                const text = String(maybeFormatMessage(blockText[0], extensionMessageContext));
                settings.names = [...text.matchAll(/\[(.+?)]/g)].map(match => match[1]);
                // Desktop fork (section 281): `locked: true` keeps the symbol menu, as the argument with a menu
                if (modular.locked === true) {
                    settings.menu = settings.names.find(name => blockInfo.arguments[name] && blockInfo.arguments[name].menu);
                    settings.names = settings.names.filter(name => name !== settings.menu);
                }
                // Desktop fork (section 285): a single of points has as many points as its text (without the tail)
                if (settings.pair) {
                    settings.names = settings.names.filter(name => !modularTail.some(([, tail]) => tail === name));
                    settings.count = Math.floor(settings.names.length / settings.pair.length);
                }
            }
            blockJSON.modular = {settings, lock: modular.locked};
        }

        const mutation = blockInfo.isDynamic
            ? `<mutation blockInfo="${xmlEscape.escapeAttribute(JSON.stringify(blockInfo))}"/>`
            : modularMutation;
        const inputs = context.inputList.join('');
        const blockId = blockInfo.isSpriteSpecific ? `id="${xmlEscape.escapeAttribute(this.vm.editingTarget.id + '_' + extendedOpcode)}"` : '';
        const blockXML = `<block type="${xmlEscape.escapeAttribute(extendedOpcode)}" ${blockId}>${mutation}${inputs}</block>`;

        return {
            info: context.blockInfo,
            json: context.blockJSON,
            xml: blockXML
        };
    }

    /**
     * Generate a separator between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertSeparatorForScratchBlocks (blockInfo) {
        return {
            info: blockInfo,
            xml: '<sep gap="36"/>'
        };
    }

    /**
     * Generate generate the xml for a toolbox lable.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertLabelForScratchBlocks (blockInfo) {
        const text = xmlEscape.escapeAttribute(blockInfo.text);
        return {
            info: blockInfo,
            xml: `<label text="${text}"></label>`
        };
    }

    /**
     * Convert a button for scratch-blocks. A button has no opcode but specifies a callback name in the `func` field.
     * @param {ExtensionBlockMetadata} buttonInfo - the button to convert
     * @property {string} func - the callback name
     * @param {CategoryInfo} categoryInfo - the category for this button
     * @returns {ConvertedBlockInfo} - the converted & original button information
     * @private
     */
    _convertButtonForScratchBlocks (buttonInfo) {
        const extensionMessageContext = this.makeMessageContextForTarget();
        const buttonText = xmlEscape.escapeAttribute(maybeFormatMessage(buttonInfo.text, extensionMessageContext));
        const callback = xmlEscape.escapeAttribute(buttonInfo.opcode
            ? buttonInfo.opcode
            : buttonInfo.func);

        return {
            info: buttonInfo,
            xml: `<button text="${buttonText}" callbackKey="${callback}"></button>`
        };
    }

    _convertXmlForScratchBlocks (xmlInfo) {
        return {
            info: xmlInfo,
            xml: xmlInfo.xml
        };
    }

    /**
     * Helper for _convertPlaceholdes which handles inline images which are a specialized case of block "arguments".
     * @param {object} argInfo Metadata about the inline image as specified by the extension
     * @return {object} JSON blob for a scratch-blocks image field.
     * @private
     */
    _constructInlineImageJson (argInfo) {
        if (!argInfo.dataURI) {
            log.warn('Missing data URI in extension block with argument type IMAGE');
        }
        return {
            type: 'field_image',
            src: argInfo.dataURI || '',
            // TODO these probably shouldn't be hardcoded...?
            width: argInfo.width ?? 24,
            height: argInfo.height ?? 24
        };
    }

    /**
     * Helper for _convertPlaceholdes which handles variable dropdowns
     * which are a specialized case of block "arguments".
     * @param {object} argInfo Metadata about the variable dropdown
     * @param {string} placeholder The placeholder name value
     * @return {object} JSON blob for a scratch-blocks variable field.
     * @private
     */
    _constructVariableDropdown(argInfo, placeholder) {
        // console.log(argInfo, placeholder);
        const isList = argInfo.type === 'list';
        const isBroadcast = argInfo.type === 'broadcast';
        return {
            type: 'field_variable',
            name: placeholder,
            variableTypes: isList ? ['list'] : (isBroadcast ? ['broadcast_msg'] : ['']),
            variable: isBroadcast ? 'message1' : null
        };
    }

    /**
     * Helper for _convertForScratchBlocks which handles linearization of argument placeholders. Called as a callback
     * from string#replace. In addition to the return value the JSON and XML items in the context will be filled.
     * @param {object} context - information shared with _convertForScratchBlocks about the block, etc.
     * @param {string} match - the overall string matched by the placeholder regex, including brackets: '[FOO]'.
     * @param {string} placeholder - the name of the placeholder being matched: 'FOO'.
     * @return {string} scratch-blocks placeholder for the argument: '%1'.
     * @private
     */
    _convertPlaceholders (context, match, placeholder) {
        // Determine whether the argument type is one of the known standard field types
        const argInfo = context.blockInfo.arguments[placeholder] || {};
        let argTypeInfo = ArgumentTypeMap[argInfo.type] || {};

        // Field type not a standard field type, see if extension has registered custom field type
        if (!ArgumentTypeMap[argInfo.type] && context.categoryInfo.customFieldTypes[argInfo.type]) {
            argTypeInfo = context.categoryInfo.customFieldTypes[argInfo.type].argumentTypeInfo;
        }

        // Start to construct the scratch-blocks style JSON defining how the block should be
        // laid out
        let argJSON;

        // Most field types are inputs (slots on the block that can have other blocks plugged into them)
        // check if this is not one of those cases. E.g. an inline image on a block.
        if (argTypeInfo.fieldType === 'field_image') {
            argJSON = this._constructInlineImageJson(argInfo);
        } else if (argTypeInfo.fieldType === 'field_variable') {
            argJSON = this._constructVariableDropdown(argInfo, placeholder);
        } else if (argTypeInfo.fieldType === 'field_vertical_separator') {
            argJSON = {
                type: 'field_vertical_separator',
            };
        } else if (argTypeInfo.fieldType === 'field_customInput') {
            argJSON = {
                type: 'field_customInput',
                name: placeholder,
                id: argInfo.id,
                value: argInfo.defaultValue
            };
        } else {
            // Construct input value

            // Layout a block argument (e.g. an input slot on the block)
            argJSON = {
                type: 'input_value',
                name: placeholder
            };

            const defaultValue =
                typeof argInfo.defaultValue === 'undefined' ? '' :
                    xmlEscape.escapeAttribute(maybeFormatMessage(
                        argInfo.defaultValue, this.makeMessageContextForTarget()).toString());

            if (argTypeInfo.check || argInfo.check) {
                // Right now the only type of 'check' we have specifies that the
                // input slot on the block accepts Boolean reporters, so it should be
                // shaped like a hexagon
                argJSON.check = argInfo.check || argTypeInfo.check;
            }
            const argShape = argTypeInfo.shape || argInfo.shape;
            if (KNOWN_SHAPES.has(argShape)) argJSON.shape = argShape;

            let valueName;
            let shadowType;
            let blockType;
            let fieldName;
            let variableID;
            let variableName;
            let variableType;
            if (argInfo.menu) {
                const menuInfo = context.categoryInfo.menuInfo[argInfo.menu];
                if (menuInfo.acceptReporters || menuInfo.isTypeable) {
                    valueName = placeholder;
                    shadowType = this._makeExtensionMenuId(argInfo.menu, context.categoryInfo.id);
                    fieldName = argInfo.menu;
                } else if (typeof menuInfo.variableType !== 'undefined') {
                    const args = Object.keys(context.blockInfo.arguments);
                    const blockText = context.blockInfo.text.toString();
                    const isVariableGetter = args.length === 1 && blockText.length === args[0].length + 2;
                    if (isVariableGetter) {
                        context.blockJSON.extensions ??= [];
                        context.blockJSON.extensions.push('contextMenu_getVariableBlockAnyType');
                    }
                    argJSON.type = isVariableGetter
                        ? 'field_variable_getter'
                        : 'field_variable';
                    argJSON.variableTypes = [menuInfo.variableType === 'scalar'
                        ? Variable.SCALAR_TYPE
                        : menuInfo.variableType];
                    argJSON.variableType = argJSON.variableTypes[0];
                    argJSON.variable = menuInfo.defaultName;
                    valueName = null;
                    shadowType = null;
                    fieldName = placeholder;
                    variableType = menuInfo.variableType === 'scalar'
                        ? Variable.SCALAR_TYPE
                        : menuInfo.variableType
                    const defaultVar = argInfo.defaultValue ?? [];
                    variableID = defaultVar[0];
                    variableName = defaultVar[1];
                } else {
                    argJSON.type = 'field_dropdown';
                    argJSON.options = this._convertMenuItems(menuInfo.items);
                    valueName = null;
                    shadowType = null;
                    fieldName = placeholder;
                }
            } else {
                valueName = placeholder;
                shadowType = (argTypeInfo.shadow && argTypeInfo.shadow.type) || null;
                fieldName = (argTypeInfo.shadow && argTypeInfo.shadow.fieldName) || null;
            }
            // TODO: Allow fillIn to work with non-shadow.
            if (argInfo.fillIn || argInfo.fillInGlobal/* && argInfo.fillInShadow*/) {
                shadowType = argInfo.fillInGlobal || `${context.categoryInfo.id}_${argInfo.fillIn}`;
            }/* else if (argInfo.fillIn) {
                blockType = `${context.categoryInfo.id}_${argInfo.fillIn}`;
            }*/

            // <value> is the ScratchBlocks name for a block input.
            if (valueName) {
                context.inputList.push(`<value name="${xmlEscape.escapeAttribute(placeholder)}">`);
            }

            // The <shadow> is a placeholder for a reporter and is visible when there's no reporter in this input.
            // Boolean inputs don't need to specify a shadow in the XML.
            if (shadowType) {
                context.inputList.push(`<shadow type="${xmlEscape.escapeAttribute(shadowType)}">`);
            }

            // TODO: This doesnt seem to work properly with fillIn. Default to shadow for now.
            if (blockType) {
                context.inputList.push(`<block type="${xmlEscape.escapeAttribute(blockType)}">`);
            }

            // A <field> displays a dynamic value: a user-editable text field, a drop-down menu, etc.
            // Leave out the field if defaultValue or fieldName are not specified
            if (fieldName && !variableID) {
                if ((defaultValue) || ((argInfo.type === "string") && (!argInfo.menu))) {
                    context.inputList.push(`<field name="${fieldName}">${defaultValue}</field>`);
                }
            }

            if (variableID) {
                // eslint-disable-next-line max-len
                context.inputList.push(`<field name="${fieldName}" id="${variableID}" variableType="${variableType}">${variableName}</field>`);
            }

            if (blockType) {
                context.inputList.push('</block>');
            }

            if (shadowType) {
                context.inputList.push('</shadow>');
            }

            if (valueName) {
                context.inputList.push('</value>');
            }
        }

        const argsName = `args${context.outLineNum}`;
        const blockArgs = (context.blockJSON[argsName] = context.blockJSON[argsName] || []);
        if (argJSON) blockArgs.push(argJSON);
        const argNum = blockArgs.length;
        context.argsMap[placeholder] = argNum;

        return `%${argNum}`;
    }

    /**
     * @returns {Array.<object>} scratch-blocks XML for each category of extension blocks, in category order.
     * @param {?Target} [target] - the active editing target (optional)
     * @property {string} id - the category / extension ID
     * @property {string} xml - the XML text for this category, starting with `<category>` and ending with `</category>`
     */
    getBlocksXML (target) {
        return this._blockInfo.map(categoryInfo => {
            const {name, color1, color2} = categoryInfo;
            let orderBlocks = categoryInfo.orderBlocks;
            // Filter out blocks that aren't supposed to be shown on this target, as determined by the block info's
            // `hideFromPalette` and `filter` properties.
            const paletteBlocks = categoryInfo.blocks.filter(block => {
                let blockFilterIncludesTarget = true;
                // If an editing target is not passed, include all blocks
                // If the block info doesn't include a `filter` property, always include it
                if (target && block.info.filter) {
                    blockFilterIncludesTarget = block.info.filter.includes(
                        target.isStage ? TargetType.STAGE : TargetType.SPRITE
                    );
                }
                // If the block info's `hideFromPalette` is true, then filter out this block
                return blockFilterIncludesTarget && !block.info.hideFromPalette;
            });

            orderBlocks = orderBlocks
                ? orderBlocks
                : blocks => blocks;

            const colorXML = `colour="${xmlEscape(color1)}" secondaryColour="${xmlEscape(color2)}"`;

            // Use a menu icon if there is one. If there's no icon, the category menu will show its default
            // colored circle.
            const menuIconURI = categoryInfo.menuIconURI || '';
            const menuIconXML = menuIconURI ?
                `iconURI="${xmlEscape(menuIconURI)}"` : '';

            let statusButtonXML = '';
            if (categoryInfo.showStatusButton) {
                statusButtonXML = 'showStatusButton="true"';
            }

            let xml = `<category name="${xmlEscape.escapeAttribute(name)}"`;
            xml += ` id="${xmlEscape.escapeAttribute(categoryInfo.id)}"`;
            xml += ` options="extensionControls"`;
            xml += ` ${statusButtonXML}`;
            xml += ` ${colorXML}`;
            xml += ` ${menuIconXML}>`;
            xml += orderBlocks(paletteBlocks.map(block => block.xml)).join('');
            xml += '</category>';

            return {
                id: categoryInfo.id,
                xml
            };
        });
    }

    /**
     * @returns {Array.<string>} - an array containing the scratch-blocks JSON information for each dynamic block.
     */
    getBlocksJSON () {
        return this._blockInfo.reduce(
            (result, categoryInfo) => result.concat(categoryInfo.blocks.map(blockInfo => blockInfo.json)), []);
    }

    /**
     * Register an extension that communications with a hardware peripheral by id,
     * to have access to it and its peripheral functions in the future.
     * @param {string} extensionId - the id of the extension.
     * @param {object} extension - the extension to register.
     */
    registerPeripheralExtension (extensionId, extension) {
        this.peripheralExtensions[extensionId] = extension;
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    scanForPeripheral (extensionId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].scan();
        }
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension.
     * @param {number} peripheralId - the id of the peripheral.
     */
    connectPeripheral (extensionId, peripheralId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].connect(peripheralId);
        }
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].disconnect();
        }
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @return {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId) {
        let isConnected = false;
        if (this.peripheralExtensions[extensionId]) {
            isConnected = this.peripheralExtensions[extensionId].isConnected();
        }
        return isConnected;
    }

    /**
     * Emit an event to indicate that the microphone is being used to stream audio.
     * @param {boolean} listening - true if the microphone is currently listening.
     */
    emitMicListening (listening) {
        this.emit(Runtime.MIC_LISTENING, listening);
    }

    /**
     * Retrieve the function associated with the given opcode.
     * @param {!string} opcode The opcode to look up.
     * @return {Function} The function which implements the opcode.
     */
    getOpcodeFunction (opcode) {
        return this._primitives[opcode];
    }

    /**
     * Return whether an opcode represents a hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a hat.
     */
    getIsHat (opcode) {
        return this._hats.hasOwnProperty(opcode);
    }

    /**
     * Return whether an opcode represents an edge-activated hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a edge-activated hat.
     */
    getIsEdgeActivatedHat (opcode) {
        return this._hats.hasOwnProperty(opcode) &&
            this._hats[opcode].edgeActivated;
    }


    /**
     * Attach the audio engine
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine) {
        this.audioEngine = audioEngine;
    }

    /**
     * Attach the renderer
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer) {
        this.renderer = renderer;
        this.renderer.setLayerGroupOrdering(StageLayering.LAYER_GROUPS);
        this._pmSendCamera(); // section 427
        // Desktop fork (section 457): the renderer draws off-screen drawables unless the option turns that off
        this.renderer.renderOffscreen = !this.runtimeOptions.disableOffscreenRendering;
        this.updatePrivacy();
    }

    /**
     * Register a variable type
     * @param {string} type the type name of this variable
     * @param {ObjectConstructor} varClass the class to handle the data this variable contains
     */
    registerVariable (type, varClass) {
        this._extensionVariables[type] = varClass;
    }

    /**
     * Remove a variable type
     * @param {string} type the type name of this variable
     */
    unregisterVariable (type) {
        const variable = this._extensionVariables[type];
        if (!variable) throw new Error(`can not remove a variable type that does not exist. removing ${type}`);
        delete this._extensionVariables[type];
    }

    /**
     * Desktop fork (section 226): a copy of a variable for a clone or duplicate of its sprite; a core variable
     * keeps the original's class (Variable.createSibling), other types are made as by newVariableInstance.
     * @param {Variable|object} original the variable being copied
     * @param {string} type variable type
     * @param  {...any} args the arguments to pass down to the variable
     * @returns {Variable|InstanceType} the new variable instance
     */
    newVariableCopy (original, type, ...args) {
        if (coreVariableTypes.includes(type)) {
            args.splice(2, 0, type);
            return Variable.createSibling(original, ...args);
        }
        return this.newVariableInstance(type, ...args);
    }

    /**
     * create a new variable instance
     * @param {string} type variable type
     * @param  {...any} args the arguments to pass down to the variable
     * @returns {Variable|InstanceType} the new variable instance
     */
    newVariableInstance (type, ...args) {
        if (coreVariableTypes.includes(type)) {
            args.splice(2, 0, type);
            // Desktop fork (section 226): a class of its own per variable (Variable.create)
            return Variable.create(...args);
        }
        const variable = this._extensionVariables[type];
        // return a fake variable, this is because of loading variables from the sb3 parser
        if (!variable) return {
            type,
            value: args,
            mustRecreate: true
        };
        return new variable(this, ...args);
    }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter) {
        this.v2BitmapAdapter = bitmapAdapter;
    }

    /**
     * Attach the storage module
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage) {
        this.storage = storage;

        if (this.isPackaged) {
            // In packaged runtime mode, generating real asset IDs is a waste of time.
            // We do still want to preserve every asset having a unique ID.
            const originalCreateAsset = storage.createAsset;
            let assetIdCounter = 0;
            // eslint-disable-next-line no-unused-vars
            storage.createAsset = function packagedCreateAsset (assetType, dataFormat, data, assetId, generateId) {
                if (!assetId) {
                    assetId = (++assetIdCounter).toString();
                }
                return originalCreateAsset.call(
                    this,
                    assetType,
                    dataFormat,
                    data,
                    assetId,
                    // Never generate real asset ID
                    false
                );
            };
        }
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    /**
     * Create a thread and push it to the list of threads.
     * @param {!string} id ID of block that starts the stack.
     * @param {!Target} target Target to run thread on.
     * @param {?object} opts optional arguments
     * @param {?boolean} opts.stackClick true if the script was activated by clicking on the stack
     * @param {?boolean} opts.updateMonitor true if the script should update a monitor value
     * @param {?Target} opts.targetBlockLocation where the blocks are located
     * @return {!Thread} The newly created thread.
     */
    _pushThread (id, target, opts) {
        const thread = new Thread(id);
        thread.target = target;
        thread.stackClick = Boolean(opts && opts.stackClick);
        thread.updateMonitor = Boolean(opts && opts.updateMonitor);
        thread.blockContainer = thread.updateMonitor ?
            this.monitorBlocks :
            ((opts && opts.targetBlockLocation) || target.blocks);

        thread.pushStack(id);
        this.threads.push(thread);
        if (!thread.stackClick && !thread.updateMonitor) {
            this.threadMap.set(thread.getId(), thread);
            this._pmThreadMapChanged = true;
        }

        // tw: compile new threads (Desktop fork, section 401: monitor threads too; section 402: there is no interpreter)
        thread.tryCompile();

        // Desktop fork (section 181): emit makes an array even with no listener.
        if (this._events.THREAD_STARTED) this.emit(Runtime.THREAD_STARTED, thread);
        return thread;
    }

    /**
     * Stop a thread: stop running it immediately, and remove it from the thread list later.
     * @param {!Thread} thread Thread object to remove from actives
     */
    _stopThread (thread) {
        // Mark the thread for later removal
        thread.isKilled = true;
        // Inform sequencer to stop executing that thread.
        this.sequencer.retireThread(thread);
    }

    /**
     * Restart a thread in place, maintaining its position in the list of threads.
     * This is used by `startHats` to and is necessary to ensure 2.0-like execution order.
     * Test project: https://scratch.mit.edu/projects/130183108/
     * @param {!Thread} thread Thread object to restart.
     * @return {Thread} The restarted thread.
     */
    _restartThread (thread) {
        // PMDESKTOP_HOOKS (section 119)
        for (let i = 0; i < this.pmRestartThreadHooks.length; i++) {
            const replacement = this.pmRestartThreadHooks[i](thread);
            if (replacement) return replacement;
        }
        const newThread = new Thread(thread.topBlock);
        newThread.target = thread.target;
        newThread.stackClick = thread.stackClick;
        newThread.updateMonitor = thread.updateMonitor;
        newThread.blockContainer = thread.blockContainer;
        newThread.pushStack(thread.topBlock);
        // Desktop fork (section 402): every thread runs compiled
        newThread.tryCompile();
        if (!newThread.stackClick && !newThread.updateMonitor) {
            this.threadMap.set(newThread.getId(), newThread);
            this._pmThreadMapChanged = true;
        }
        // Desktop fork (section 181): hats restart their threads in list order, so usually it is the next one;
        // searching from the start for each of thousands of clones costs more than all the rest.
        let i = this._pmRestartIndex + 1;
        if (this.threads[i] !== thread) i = this.threads.indexOf(thread);
        this._pmRestartIndex = i;
        if (i > -1) {
            this.threads[i] = newThread;
            thread.pmLeaveTarget();
            return newThread;
        }
        newThread.pmLeaveTarget();
        this.threads.push(thread);
        thread.pmRejoinTarget();
        return thread;
    }

    emitCompileError (target, error) {
        this.emit(Runtime.COMPILE_ERROR, target, error);
    }

    /**
     * Return whether a thread is currently active/running.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is active/running.
     */
    isActiveThread (thread) {
        return (
            (
                thread.stack.length > 0 &&
                thread.status !== Thread.STATUS_DONE) &&
            this.threads.indexOf(thread) > -1);
    }

    /**
     * Return whether a thread is waiting for more information or done.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is waiting
     */
    isWaitingThread (thread) {
        return (
            thread.status === Thread.STATUS_PROMISE_WAIT ||
            thread.status === Thread.STATUS_YIELD_TICK ||
            !this.isActiveThread(thread)
        );
    }

    /**
     * Toggle a script.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?object} opts optional arguments to toggle script
     * @param {?string} opts.target target ID for target to run script on. If not supplied, uses editing target.
     * @param {?boolean} opts.stackClick true if the user activated the stack by clicking, false if not. This
     *     determines whether we show a visual report when turning on the script.
     */
    toggleScript (topBlockId, opts) {
        opts = Object.assign({
            target: this._editingTarget,
            stackClick: false
        }, opts);
        // Remove any existing thread.
        for (let i = 0; i < this.threads.length; i++) {
            // Toggling a script that's already running turns it off
            if (this.threads[i].topBlock === topBlockId && this.threads[i].status !== Thread.STATUS_DONE) {
                const blockContainer = opts.target.blocks;
                const opcode = blockContainer.getOpcode(blockContainer.getBlock(topBlockId));

                if (this.getIsEdgeActivatedHat(opcode) && this.threads[i].stackClick !== opts.stackClick) {
                    // Allow edge activated hat thread stack click to coexist with
                    // edge activated hat thread that runs every frame
                    continue;
                }
                this._stopThread(this.threads[i]);
                return;
            }
        }
        // Otherwise add it.
        this._pushThread(topBlockId, opts.target, opts);
    }

    /**
     * Enqueue a script that when finished will update the monitor for the block.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?Target} optTarget target Target to run script on. If not supplied, uses editing target.
     */
    addMonitorScript (topBlockId, optTarget) {
        if (!optTarget) optTarget = this._editingTarget;
        if (!optTarget) return; // PMDESKTOP_STAGE_PATCH: no sprite yet, try again next frame (section 17)
        for (let i = 0; i < this.threads.length; i++) {
            // Don't re-add the script if it's already running
            if (this.threads[i].topBlock === topBlockId && this.threads[i].status !== Thread.STATUS_DONE &&
                    this.threads[i].updateMonitor) {
                return;
            }
        }
        // Otherwise add it.
        this._pushThread(topBlockId, optTarget, {updateMonitor: true});
    }

    /**
     * Run a function `f` for all scripts in a workspace.
     * `f` will be called with two parameters:
     *  - the top block ID of the script.
     *  - the target that owns the script.
     * @param {!Function} f Function to call for each script.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     */
    allScriptsDo (f, optTarget) {
        let targets = this.executableTargets;
        if (optTarget) {
            targets = [optTarget];
        }
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = target.blocks.getScripts();
            for (let j = 0; j < scripts.length; j++) {
                const topBlockId = scripts[j];
                f(topBlockId, target);
            }
        }
    }

    allScriptsByOpcodeDo (opcode, f, optTarget) {
        let targets = this.executableTargets;
        if (optTarget) {
            targets = [optTarget];
        }
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = BlocksRuntimeCache.getScripts(target.blocks, opcode);
            for (let j = 0; j < scripts.length; j++) {
                f(scripts[j], target);
            }
        }
    }

    /**
     * PMDESKTOP_EDGEHATS (section 127): the answer of the hats that listed this signal in `pmEdgeHat.signals` may
     * have changed: they are checked again in the next frame. Extensions call it whenever what their hats read
     * changes (or every frame while it can change all the time); the keyboard gives 'keyboard'.
     * @param {string} name The signal.
     */
    pmEdgeHatsChanged (name) {
        this._pmEdgeSignals[name] = (this._pmEdgeSignals[name] || 0) + 1;
    }

    // Desktop fork (section 154): the one source of random numbers and the one clock of the shipped extensions
    // (docs/EXTENSION-INTEGRATION.md "Engine contacts") and, since section 155, of the built-in blocks, so a
    // deterministic mode, replays or rewind need to change only these. Each returns exactly what the browser
    // call it stands for returns.

    /**
     * @returns {number} A random number from 0 up to (not including) 1, like Math.random().
     */
    pmRandom () {
        return Math.random();
    }

    /**
     * Wall-clock time: `new Date()` without arguments is `new Date(runtime.pmDateNow())`.
     * @returns {number} Milliseconds since 1970, like Date.now().
     */
    pmDateNow () {
        return Date.now();
    }

    /**
     * The monotonic clock, for measuring time between two moments.
     * @returns {number} Milliseconds since the page started, like performance.now().
     */
    pmPerfNow () {
        return performance.now();
    }

    // Desktop fork (section 156): the timers of the shipped extensions and the built-in blocks, the same way. Each
    // calls the browser function it stands for with the same arguments and returns what it returns; a timer started
    // here is stopped here.

    /**
     * @param {Function} callback Called once after the delay.
     * @param {number} [delay] Milliseconds.
     * @param {...*} args Passed to the callback.
     * @returns {*} The timer's ID, like setTimeout().
     */
    pmSetTimeout (callback, delay, ...args) {
        return setTimeout(callback, delay, ...args);
    }

    /**
     * @param {*} id An ID from pmSetTimeout, like clearTimeout().
     */
    pmClearTimeout (id) {
        clearTimeout(id);
    }

    /**
     * @param {Function} callback Called every delay.
     * @param {number} [delay] Milliseconds.
     * @param {...*} args Passed to the callback.
     * @returns {*} The timer's ID, like setInterval().
     */
    pmSetInterval (callback, delay, ...args) {
        return setInterval(callback, delay, ...args);
    }

    /**
     * @param {*} id An ID from pmSetInterval, like clearInterval().
     */
    pmClearInterval (id) {
        clearInterval(id);
    }

    /**
     * @param {Function} callback Called before the next repaint with its time, like requestAnimationFrame().
     * @returns {number} The request's ID.
     */
    pmRequestAnimationFrame (callback) {
        return requestAnimationFrame(callback);
    }

    /**
     * @param {number} id An ID from pmRequestAnimationFrame, like cancelAnimationFrame().
     */
    pmCancelAnimationFrame (id) {
        cancelAnimationFrame(id);
    }

    // Desktop fork (section 158): saving and restoring the hidden state of extensions and the engine (state that is
    // not in sprites, variables or lists: timers, animations, physics, ...), for a later rewind, save-state or undo
    // while running. Nothing calls these during normal running. A snapshot is plain data (structuredClone), shares no
    // objects with the live state, and can be restored any number of times. What cannot be copied (GPU objects,
    // sprites, audio, page elements) is rebuilt or looked up from the saved data by restore; what cannot be rebuilt
    // (running threads and their waits, open connections, sounds playing) is left as it is and named in notRestored.

    /**
     * @param {string} id The extension's ID (or an engine part's name).
     * @param {object} handlers save() returns the state as plain data (it may share objects with the live state:
     *     the engine copies it); restore(state, time) puts a copy of it back. time.dateShift / time.perfShift: how far
     *     pmDateNow() / pmPerfNow() moved since the save, to add to saved clock readings, so that durations continue
     *     as if no time had passed. notRestored: optional list of what restore leaves as it is.
     */
    pmRegisterState (id, handlers) {
        this._pmStates.set(id, handlers);
    }

    /**
     * @returns {object} A snapshot of every registered state.
     */
    pmSaveStates () {
        const states = {};
        for (const [id, handlers] of this._pmStates) states[id] = handlers.save();
        // one copy of everything: objects shared between states stay shared in the snapshot
        // eslint-disable-next-line no-undef
        return structuredClone({dateNow: this.pmDateNow(), perfNow: this.pmPerfNow(), states});
    }

    /**
     * Puts back every registered state that the snapshot has (others are left as they are).
     * @param {object} snapshot From pmSaveStates.
     */
    pmRestoreStates (snapshot) {
        const copy = structuredClone(snapshot); // eslint-disable-line no-undef
        const time = {dateShift: this.pmDateNow() - copy.dateNow, perfShift: this.pmPerfNow() - copy.perfNow};
        for (const [id, handlers] of this._pmStates) {
            if (Object.prototype.hasOwnProperty.call(copy.states, id)) handlers.restore(copy.states[id], time);
        }
    }

    /**
     * @returns {object} For each registered state's ID, the list of what restore leaves as it is.
     */
    pmStateInfo () {
        const info = {};
        for (const [id, handlers] of this._pmStates) info[id] = (handlers.notRestored || []).slice();
        return info;
    }

    /**
     * Start all relevant hats.
     * @param {!string} requestedHatOpcode Opcode of hats to start.
     * @param {object=} optMatchFields Optionally, fields to match on the hat.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startHats (requestedHatOpcode, optMatchFields, optTarget) {
        if (!this._hats.hasOwnProperty(requestedHatOpcode)) {
            // No known hat with this opcode.
            return;
        }
        const instance = this;
        const newThreads = [];
        // Look up metadata for the relevant hat.
        const hatMeta = instance._hats[requestedHatOpcode];

        for (const opts in optMatchFields) {
            if (!optMatchFields.hasOwnProperty(opts)) continue;
            optMatchFields[opts] = Cast.toString(optMatchFields[opts]).toUpperCase();
        }


        // PMDESKTOP_EDGEHATS (section 63): hats whose answer cannot have changed since their last check are
        // skipped (edge-hats.js). A skipped hat would not have started either way: its script is already
        // running, or its check would give the same answer as last time.
        // Section 127: also the extension hats that say when their answer can change (hatMeta.pmEdgeHat).
        // Section 128 (roadmap step 6b): extension hats that are not edge-activated but have pmEdgeHat ("level"
        // hats, whose script runs every time the answer is true) are skipped while their last check answered
        // false and nothing they read changed, also when started with match fields (those are compared first).
        const levelHats = !hatMeta.edgeActivated && !!hatMeta.pmEdgeHat;
        const skipUnchanged = !this.paused && !this.pmEveryFrameHats && (levelHats || (
            hatMeta.edgeActivated && !optMatchFields &&
            (requestedHatOpcode === 'event_whenanything' || requestedHatOpcode === 'event_whengreaterthan' ||
                !!hatMeta.pmEdgeHat)));
        const levelThreads = levelHats ? [] : null;

        const startScript = (script, target) => {
            const topBlockId = script.blockId;

            const edgePlan = skipUnchanged ? edgeHats.getPlan(script, hatMeta) : false;
            if (edgePlan && edgeHats.isUnchanged(edgePlan, target, topBlockId, this)) {
                this._skippedEdgeHatChecks++;
                return;
            }

            if (hatMeta.restartExistingThreads) {
                // If `restartExistingThreads` is true, we should stop
                // any existing threads starting with the top block.
                const existingThread = this.threadMap.get(Thread.getIdFromTargetAndBlock(target, topBlockId));
                if (existingThread) {
                    newThreads.push(this._restartThread(existingThread));
                    return;
                }
            } else {
                // If `restartExistingThreads` is false, we should
                // give up if any threads with the top block are running.
                // Desktop fork (section 171): the target's own threads, not all threads. Threads this call starts
                // have other top blocks, as each script comes here once.
                const targetThreads = target._pmThreads;
                if (targetThreads) {
                    for (let j = 0; j < targetThreads.length; j++) {
                        if (targetThreads[j].topBlock === topBlockId &&
                            // stack click threads and hat threads can coexist
                            !targetThreads[j].stackClick &&
                            targetThreads[j].status !== Thread.STATUS_DONE) {
                            // Some thread is already running.
                            return;
                        }
                    }
                }
            }
            // Start the thread with this top block.
            if (edgePlan) edgeHats.remember(edgePlan, target, topBlockId, this);
            const thread = this._pushThread(topBlockId, target);
            newThreads.push(thread);
            if (edgePlan && levelThreads) levelThreads.push(thread);
        };

        // Consider all scripts, looking for hats with opcode `requestedHatOpcode`.
        // Match any requested fields.
        // For example: ensures that broadcasts match.
        // This needs to happen before the block is evaluated
        // (i.e., before the predicate can be run) because "broadcast and wait"
        // needs to have a precise collection of started threads.
        // Desktop fork (section 181): clones share their blocks, so this is worked out once for all of them.
        const targets = optTarget ? [optTarget] : this.executableTargets;
        let lastBlocks = null;
        let matching = PM_NO_SCRIPTS;
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            if (target.blocks !== lastBlocks) {
                lastBlocks = target.blocks;
                matching = pmMatchingScripts(BlocksRuntimeCache.getScripts(lastBlocks, requestedHatOpcode), optMatchFields);
            }
            for (let j = 0; j < matching.length; j++) {
                startScript(matching[j], target);
            }
        }
        // For compatibility with Scratch 2, edge triggered hats need to be processed before
        // threads are stepped. See ScratchRuntime.as for original implementation
        // Desktop fork (section 252): a plain loop; HATS_STARTED below is emitted only when it has a listener.
        for (let i = 0; i < newThreads.length; i++) {
            const thread = newThreads[i];
            // just incase, pause any new threads that appear while we are paused
            if (this.paused) thread.pause();
            // Desktop fork (section 402): a script the compiler could not compile ends at its first step
            if (thread.isCompiled && thread.executableHat) {
                // It is quite likely that we are currently executing a block, so make sure
                // that we leave the compiler's state intact at the end.
                compilerExecute.saveGlobalState();
                compilerExecute(thread);
                compilerExecute.restoreGlobalState();
            }
            // Desktop fork (section 360): a script whose hat answered no did not run (no activity shown for it)
            if (thread.status === Thread.STATUS_DONE) thread.pmHatFailed = true;
        }
        // Section 128: a level hat whose check did not answer false at once (its script runs, or the check waits)
        // must be checked again next time.
        if (levelThreads) {
            for (const thread of levelThreads) {
                if (thread.status !== Thread.STATUS_DONE) edgeHats.forget(thread.target, thread.topBlock);
            }
        }
        if (this._events.HATS_STARTED) this.emit(Runtime.HATS_STARTED, requestedHatOpcode, optMatchFields, optTarget, newThreads);
        return newThreads;
    }


    /**
     * Desktop fork (section 486): start hats at the beginning of the next frame, just before the edge-activated hats
     * are checked. For input that arrives at any moment between two frames (clicks, scrolling): its scripts always
     * start in the same phase of the frame. The same request twice before that frame starts its scripts once.
     * @param {!string} opcode Opcode of the hats to start.
     * @param {object=} matchFields Optionally, fields to match on the hat.
     * @param {Target=} target Optionally, a target to restrict to.
     */
    queueHats (opcode, matchFields, target) {
        const key = matchFields ? JSON.stringify(matchFields) : '';
        const queue = this._pmQueuedHats;
        for (let i = 0; i < queue.length; i++) {
            if (queue[i].opcode === opcode && queue[i].target === target && queue[i].key === key) return;
        }
        queue.push({opcode, matchFields, target, key});
    }

    /**
     * Desktop fork (section 486): start the queued hats (called by _step), in the run order however the requests
     * arrived. A script that was still running restarts at its old place, as with any hat.
     */
    _pmStartQueuedHats () {
        const queue = this._pmQueuedHats;
        this._pmQueuedHats = [];
        const from = this.threads.length;
        for (let i = 0; i < queue.length; i++) {
            const {opcode, matchFields, target} = queue[i];
            // deleted since then
            if (target && !this.executableTargets.includes(target)) continue;
            this.startHats(opcode, matchFields, target);
        }
        this._pmSortStarted(from);
    }

    /**
     * Desktop fork (section 498): start the edge-activated hats whose answer became true (called by _step). Scripts of
     * different hat blocks that start in the same frame run in the run order, not hat block after hat block.
     */
    _pmStartEdgeHats () {
        const threads = this.threads;
        const from = threads.length;
        let types = 0;
        for (const hatType in this._hats) {
            if (!this._hats.hasOwnProperty(hatType) || !this._hats[hatType].edgeActivated) continue;
            let i = threads.length;
            this.startHats(hatType);
            // a hat that answered no has already ended
            while (i < threads.length && threads[i].status === Thread.STATUS_DONE) i++;
            if (i < threads.length) types++;
        }
        // the scripts of one hat block already are in the run order
        if (types > 1) this._pmSortStarted(from);
    }

    /**
     * Desktop fork (sections 486, 498): put the scripts started since `from` into the run order: the order of the
     * sprites (section 485), then of the scripts in the sprite (section 468), also across different hat blocks.
     * @param {number} from length of `threads` before they were started
     */
    _pmSortStarted (from) {
        const threads = this.threads;
        const started = [];
        for (let i = from; i < threads.length; i++) {
            const thread = threads[i];
            if (thread.status !== Thread.STATUS_DONE) started.push({thread, index: i, target: 0, script: 0});
        }
        if (started.length < 2) return;
        const slots = started.map(entry => entry.index);
        const places = new Map();
        const targets = this.executableTargets;
        for (let i = 0; i < targets.length; i++) places.set(targets[i], targets.length - i);
        for (const entry of started) {
            entry.target = places.get(entry.thread.target) || 0;
            entry.script = entry.thread.blockContainer.getScriptPlace(entry.thread.topBlock);
        }
        started.sort((a, b) => (a.target - b.target) || (a.script - b.script));
        for (let i = 0; i < started.length; i++) threads[slots[i]] = started[i].thread;
    }

    /**
     * Dispose all targets. Return to clean state.
     */
    dispose () {
        this.stopAll();
        // Deleting each target's variable's monitors.
        this.targets.forEach(target => {
            if (target.isOriginal) target.deleteMonitors();
        });

        // Desktop fork (section 167): their costumes' skins are destroyed below
        const disposedSprites = this.targets.filter(target => target.isOriginal && target.getCostumes);
        this.targets.slice().map(this.disposeTarget, this);
        // tw: explicitly emit a MONITORS_UPDATE instead of relying on implicit behavior of _step()
        const emptyMonitorState = OrderedMap({});
        if (!emptyMonitorState.equals(this._monitorState)) {
            this._monitorState = emptyMonitorState;
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
        }
        this.emit(Runtime.RUNTIME_DISPOSED);
        this.pmSetCamera({x: 0, y: 0, zoom: 100, direction: 90}); // section 427: a new project starts unmoved
        this.pmCostumes.destroySkins(disposedSprites);
        this.ioDevices.clock.resetProjectTimer();
        this.fontManager.clear();
        // @todo clear out extensions? turboMode? etc.

        // *********** Cloud *******************

        // If the runtime currently has cloud data,
        // emit a has cloud data update event resetting
        // it to false
        if (this.hasCloudData()) {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
        }

        this.ioDevices.cloud.clear();

        // Reset runtime cloud data info
        const newCloudDataManager = cloudDataManager(this.cloudOptions);
        this.hasCloudData = newCloudDataManager.hasCloudVariables;
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);
    }

    /**
     * Add a target to the runtime. This tracks the sprite pane
     * ordering of the target.
     * @param {Target} target target to add
     * @param {Target=} after for a clone: the target it was made from (it runs right after it, section 485)
     */
    addTarget (target, after) {
        for (const varId in target.variables) {
            const variable = target.variables[varId];
            if (variable.mustRecreate) {
                // variable must be fully created now as we couldnt earlier
                const newVar = this.newVariableInstance(variable.type, ...variable.value);
                // variable type doesnt exist, remove variable entirely
                // Desktop fork (section 149)
                this.pmVarNamesVersion++;
                if (newVar.mustRecreate) {
                    delete target.variables[varId];
                    continue;
                }
                target.variables[varId] = newVar;
            }
        }
        this.targets.push(target);
        // Desktop fork (section 485): a clone runs right after its maker, a new sprite after all others, the stage last
        let place = after ? pmFindFromEnds(this.executableTargets, after) : -1;
        if (place === -1) {
            const first = this.executableTargets[0];
            place = !target.isStage && first && first.isStage ? 1 : 0;
        }
        this.executableTargets.splice(place, 0, target);
        if (target.isStage && !this._stageTarget) {
            this._stageTarget = target;
        }
    }

    /**
     * Desktop fork (section 485): the sprites (no clones, no stage) in the order their scripts run.
     * @returns {Array.<Target>} the sprite that runs first is first
     */
    getRunOrder () {
        return this.executableTargets.filter(target => !target.isStage && target.isOriginal).reverse();
    }

    /**
     * Desktop fork (section 485): set the order the sprites run their scripts in. A sprite's clones move with it;
     * sprites not listed run after the listed ones, in the order they had; the stage stays last.
     * @param {Array.<Target>} sprites the sprites, the one to run first is first
     */
    setRunOrder (sprites) {
        const groups = new Map(sprites.map(target => [target.sprite, []]));
        const stage = [];
        for (let i = this.executableTargets.length - 1; i >= 0; i--) {
            const target = this.executableTargets[i];
            if (target.isStage) {
                stage.push(target);
            } else if (groups.has(target.sprite)) {
                groups.get(target.sprite).push(target);
            } else {
                groups.set(target.sprite, [target]);
            }
        }
        this.executableTargets = [...groups.values(), stage].flat().reverse();
    }

    /**
     * Remove a target from the execution set.
     * @param {Target} executableTarget target to remove
     */
    removeExecutable (executableTarget) {
        const oldIndex = pmFindFromEnds(this.executableTargets, executableTarget);
        if (oldIndex > -1) {
            pmFindFromEnds.pmRemoveAt(this.executableTargets, oldIndex);
        }
    }

    /**
     * Dispose of a target.
     * @param {!Target} disposingTarget Target to dispose of.
     */
    disposeTarget (disposingTarget) {
        // Desktop fork (section 171): removed in place, no new list for every deleted clone
        const index = pmFindFromEnds(this.targets, disposingTarget);
        if (index !== -1) {
            // Allow target to do dispose actions.
            disposingTarget.dispose();
            // Remove from list of targets.
            const stillAt = this.targets[index] === disposingTarget ? index : pmFindFromEnds(this.targets, disposingTarget);
            if (stillAt !== -1) pmFindFromEnds.pmRemoveAt(this.targets, stillAt);
        }
        if (this._stageTarget === disposingTarget) {
            this._stageTarget = null;
        }
    }

    /**
     * Stop any threads acting on the target.
     * @param {!Target} target Target to stop threads for.
     * @param {Thread=} optThreadException Optional thread to skip.
     */
    stopForTarget (target, optThreadException) {
        // Emit stop event to allow blocks to clean up any state.
        this.emit(Runtime.STOP_FOR_TARGET, target, optThreadException);

        // Stop any threads on the target.
        // Desktop fork (section 171): the target's own list, not all threads
        const threads = target._pmThreads;
        if (!threads) return;
        for (let i = 0; i < threads.length; i++) {
            if (threads[i] !== optThreadException) {
                this._stopThread(threads[i]);
            }
        }
    }

    /**
     * Start all threads that start with the green flag.
     */
    greenFlag() {
        this.emit(Runtime.PROJECT_START_BEFORE_RESET);
        this.stopAll();
        this.emit(Runtime.PROJECT_START);
        this.updateCurrentMSecs();
        this.ioDevices.clock.resetProjectTimer();
        this.targets.forEach(target => target.clearEdgeActivatedValues());
        // Inform all targets of the green flag.
        for (let i = 0; i < this.targets.length; i++) {
            this.targets[i].onGreenFlag();
        }
        this.startHats('event_whenflagclicked');
    }

    /**
     * Pause running scripts
     */
    pause() {
        if (this.paused) return;
        this.emit(Runtime.RUNTIME_PRE_PAUSED);
        this.paused = true;
        // pause all audio contexts (that includes exts with their own AC or gain node)
        this.audioEngine.audioContext.suspend();
        for (const audioData of this._extensionAudioObjects.values()) {
            if (audioData.audioContext) {
                audioData.audioContext.suspend();
            }
        }

        this.ioDevices.clock.pause();
        for (const thread of this.threads) {
            thread.pause();
        }
        this.emit(Runtime.RUNTIME_PAUSED);
    }

    /**
     * Unpause running scripts
     */
    play() {
        if (!this.paused) return;
        this.paused = false;
        // resume all audio contexts (that includes exts with their own AC or gain node)
        this.audioEngine.audioContext.resume();
        for (const audioData of this._extensionAudioObjects.values()) {
            if (audioData.audioContext) {
                audioData.audioContext.resume();
            }
        }

        this.ioDevices.clock.resume();
        for (const thread of this.threads) {
            thread.play();
        }
        this.emit(Runtime.RUNTIME_UNPAUSED);
    }

    /**
     * Stop "everything."
     */
    stopAll () {
        // unpause everything before we destroy all the threads
        this.play();
        // Emit stop event to allow blocks to clean up any state.
        this.emit(Runtime.PROJECT_STOP_ALL);
        // clear runtime variables
        this.variables = Object.create(null);

        // Dispose all clones.
        const newTargets = [];
        for (let i = 0; i < this.targets.length; i++) {
            this.targets[i].onStopAll();
            if (this.targets[i].hasOwnProperty('isOriginal') &&
                !this.targets[i].isOriginal) {
                this.targets[i].dispose();
            } else {
                newTargets.push(this.targets[i]);
            }
        }
        this.targets = newTargets;
        // Dispose of the active thread.
        if (this.sequencer.activeThread !== null) {
            this._stopThread(this.sequencer.activeThread);
        }
        // Remove all remaining threads from executing in the next tick.
        this.threads.forEach(v => {
            if (v.status !== Thread.STATUS_DONE && this._events.THREAD_FINISHED) this.emit(Runtime.THREAD_FINISHED, v);
            v.pmLeaveTarget();
        });
        this.threads = [];
        this._pmQueuedHats = []; // section 486
        this.threadMap.clear();
        this._pmThreadMapChanged = true;
    }

    updateThreadMap () {
        this.threadMap.clear();
        const threads = this.threads;
        const mapThreads = this._pmMapThreads;
        const targetIds = this._pmMapTargetIds;
        const topBlocks = this._pmMapTopBlocks;
        mapThreads.length = targetIds.length = topBlocks.length = threads.length;
        for (let i = 0; i < threads.length; i++) {
            const thread = threads[i];
            mapThreads[i] = thread;
            if (!thread.stackClick && !thread.updateMonitor) {
                this.threadMap.set(thread.getId(), thread);
                targetIds[i] = thread.target.id;
                topBlocks[i] = thread.topBlock;
            } else {
                targetIds[i] = null;
                topBlocks[i] = null;
            }
        }
        this._pmThreadMapChanged = false;
        this._pmThreadMapSize = this.threadMap.size;
    }

    /**
     * PMDESKTOP (section 168): removes stopped threads and brings the thread map up to date, like filtering the list
     * and calling updateThreadMap, but only does that work when a thread stopped, the list or a thread's
     * target, top block or kind changed, or someone wrote to the map (section 255: a flag, or a changed size).
     */
    _pmCleanThreads () {
        const threads = this.threads;
        const mapThreads = this._pmMapThreads;
        const targetIds = this._pmMapTargetIds;
        const topBlocks = this._pmMapTopBlocks;
        let same = !this._pmThreadMapChanged && this.threadMap.size === this._pmThreadMapSize &&
            threads.length === mapThreads.length;
        let killed = false;
        for (let i = 0; i < threads.length; i++) {
            const thread = threads[i];
            if (thread.isKilled) {
                killed = true;
                break;
            }
            if (same) {
                if (thread.stackClick || thread.updateMonitor) {
                    same = thread === mapThreads[i] && targetIds[i] === null;
                } else {
                    same = thread === mapThreads[i] && thread.target.id === targetIds[i] && thread.topBlock === topBlocks[i];
                }
            }
        }
        if (killed) {
            this.threads = threads.filter(thread => {
                if (!thread.isKilled) return true;
                thread.pmLeaveTarget();
                return false;
            });
        }
        if (killed || !same) this.updateThreadMap();
    }

    /**
     * Repeatedly run `sequencer.stepThreads` and filter out
     * inactive threads after each iteration.
     */
    _step () {
        // Desktop fork (section 177): before anything can read a sprite's drawable
        if (this.interpolationEnabled) setupInitialState(this);
        // pm: RUNTIME_STEP_START runs before BEFORE_EXECUTE
        // this runs before any processing of this new step
        this.frameLoop._stepCounter++;
        this.pmMemory.tick();
        this.emit(Runtime.RUNTIME_STEP_START);

        if (this.profiler !== null) {
            if (stepProfilerId === -1) {
                stepProfilerId = this.profiler.idByName('Runtime._step');
            }
            this.profiler.start(stepProfilerId);
        }

        // Clean up threads that were told to stop during or since the last step
        this._pmCleanThreads();

        // Desktop fork (section 486): scripts of clicks and scrolling since the last frame
        if (this._pmQueuedHats.length > 0) this._pmStartQueuedHats();

        // Find all edge-activated hats, and add them to threads to be evaluated.
        this._skippedEdgeHatChecks = 0;
        this._pmStartEdgeHats();
        this.redrawRequested = false;
        this._pushMonitors();
        if (this.profiler !== null) {
            if (stepThreadsProfilerId === -1) {
                stepThreadsProfilerId = this.profiler.idByName('Sequencer.stepThreads');
            }
            this.profiler.start(stepThreadsProfilerId);
        }
        this.emit(Runtime.BEFORE_EXECUTE);
        const doneThreads = this.sequencer.stepThreads();
        if (this.profiler !== null) {
            this.profiler.stop();
        }
        this.emit(Runtime.AFTER_EXECUTE);
        this._updateGlows(doneThreads);
        // Desktop fork (section 360): only while the editor listens (packaged games never do)
        if (this._events.PM_SPRITE_ACTIVITY) this._pmUpdateActivity(doneThreads);
        // Desktop fork (section 362): the sprite tiles' clone counters, at most once per frame
        if (this._pmClonesChanged && this._events.PM_CLONE_COUNT) {
            this._pmClonesChanged = false;
            this.emit('PM_CLONE_COUNT');
        }
        // Add done threads so that even if a thread finishes within 1 frame, the green
        // flag will still indicate that a script ran.
        this._emitProjectRunStatus(
            this.threads.length + doneThreads.length + this._skippedEdgeHatChecks -
                // Desktop fork (section 173): counted list by list, not by copying every thread each frame
                this._getMonitorThreadCount(this.threads) - this._getMonitorThreadCount(doneThreads));
        // Store threads that completed this iteration for testing and other
        // internal purposes.
        this._lastStepDoneThreads = doneThreads;
        if (this.renderer && !this.frameLoop.takeDraw()) {
            this._pmDraw();
        }

        if (this._refreshTargets) {
            this.emit(Runtime.TARGETS_UPDATE, false /* Don't emit project changed */);
            this._refreshTargets = false;
        }

        let forceUpd = false;
        // if a custom type set _monitorUpToDate to false on an existing instance, we need to report that update to the gui
        if (this._monitorState.some(item =>
            typeof item.get('value') === 'object' &&
            '_monitorUpToDate' in item.get('value') &&
            !item.get('value')._monitorUpToDate
        )) {
            const old = this._monitorState;
            // make a new instance so redux detects this as different later on
            this._monitorState = this._monitorState.toOrderedMap();
            if (!(old !== this._monitorState)) // why wont redux just accept the fucking value
                throw new Error('Expected OrderedMap.toOrderedMap() to produce a truly unique value');
            forceUpd = true;
        }
        if (!this._prevMonitorState.equals(this._monitorState) || forceUpd) {
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
            this._prevMonitorState = this._monitorState;
        }

        if (this.profiler !== null) {
            this.profiler.stop();
            this.profiler.reportFrames();
        }

        // pm: RUNTIME_STEP_END runs after AFTER_EXECUTE
        this.emit(Runtime.RUNTIME_STEP_END);
    }

    _pmDraw () {
        // @todo: Only render when this.redrawRequested or clones rendered.
        if (this.profiler !== null) {
            if (rendererDrawProfilerId === -1) {
                rendererDrawProfilerId = this.profiler.idByName('RenderWebGL.draw');
            }
            this.profiler.start(rendererDrawProfilerId);
        }
        // tw: do not draw if document is hidden
        if (!document.hidden) {
            this.renderer.draw();
        }
        if (this.profiler !== null) {
            this.profiler.stop();
        }
    }

    /**
     * Get the number of threads in the given array that are monitor threads (threads
     * that update monitor values, and don't count as running a script).
     * @param {!Array.<Thread>} threads The set of threads to look through.
     * @return {number} The number of monitor threads in threads.
     */
    _getMonitorThreadCount (threads) {
        let count = 0;
        threads.forEach(thread => {
            if (thread.updateMonitor) count++;
        });
        return count;
    }

    /**
     * Queue monitor blocks to sequencer to be run.
     */
    _pushMonitors () {
        this.monitorBlocks.runAllMonitored(this);
    }

    /**
     * Set the current editing target known by the runtime.
     * @param {!Target} editingTarget New editing target.
     */
    setEditingTarget (editingTarget) {
        const oldEditingTarget = this._editingTarget;
        this._editingTarget = editingTarget;
        // Script glows must be cleared.
        this._scriptGlowsPreviousFrame.clear();
        this._updateGlows();

        if (oldEditingTarget !== this._editingTarget) {
            this.requestToolboxExtensionsUpdate();
        }
    }

    /**
     * Set whether we are in 30 TPS compatibility mode.
     * @param {boolean} compatibilityModeOn True iff in compatibility mode.
     */
    setCompatibilityMode (compatibilityModeOn) {
        // tw: "compatibility mode" is replaced with a generic framerate setter,
        // but this method is kept for compatibility
        if (compatibilityModeOn) {
            this.setFramerate(30);
        } else {
            this.setFramerate(60);
        }
    }

    /**
     * tw: Change runtime target frames per second
     * @param {number} framerate Target frames per second
     */
    setFramerate (framerate) {
        // Setting framerate to anything greater than this is unnecessary and can break the sequencer
        // Additionally, the JS spec says intervals can't run more than once every 4ms (250/s) anyways
        if (framerate > 250) framerate = 250;
        // Convert negative framerates to 1FPS
        // Note that 0 is a special value which means "matching device screen refresh rate"
        if (framerate < 0) framerate = 1;
        this.frameLoop.setFramerate(framerate);
        this.emit(Runtime.FRAMERATE_CHANGED, framerate);
    }

    // Desktop fork (section 177): "Smooth movement", see pm-interpolate.js
    setInterpolation (enabled) {
        enabled = !!enabled;
        if (enabled === !!this.interpolationEnabled) return;
        this.interpolationEnabled = enabled;
        if (!enabled) {
            for (const target of this.targets) {
                if (target.pmInterpolation) target.updateAllDrawableProperties();
                target.pmInterpolation = null;
            }
        }
        this.emit(Runtime.INTERPOLATION_CHANGED, enabled);
    }

    /**
     * tw: Update runtime options
     * @param {*} runtimeOptions New options
     */
    setRuntimeOptions (runtimeOptions) {
        this.runtimeOptions = Object.assign({}, this.runtimeOptions, runtimeOptions, PM_ALWAYS_ON);
        this.emit(Runtime.RUNTIME_OPTIONS_CHANGED, this.runtimeOptions);
        if (this.renderer) {
            // if these miss match then update (do full rerender as the state drastically changes output)
            if (this.runtimeOptions.disableOffscreenRendering === this.renderer.renderOffscreen) {
                this.renderer.setRenderOffscreen(!this.runtimeOptions.disableOffscreenRendering);
            }
        }
    }

    /**
     * tw: Update compiler options
     * @param {*} compilerOptions New options
     */
    setCompilerOptions (compilerOptions) {
        this.compilerOptions = Object.assign({}, this.compilerOptions, compilerOptions);
        this.resetAllCaches();
        this.emit(Runtime.COMPILER_OPTIONS_CHANGED, this.compilerOptions);
    }

    /**
     * Change width and height of stage. This will also inform the renderer of the new stage size.
     * @param {number} width New stage width
     * @param {number} height New stage height
     */
    setStageSize (width, height) {
        width = Math.round(Math.max(1, width));
        height = Math.round(Math.max(1, height));
        if (this.stageWidth !== width || this.stageHeight !== height) {
            const deltaX = width - this.stageWidth;
            const deltaY = height - this.stageHeight;
            // Preserve monitor location relative to the center of the stage
            if (this._monitorState.size > 0) {
                const offsetX = deltaX / 2;
                const offsetY = deltaY / 2;
                for (const monitor of this._monitorState.valueSeq()) {
                    const newMonitor = monitor
                        .set('x', monitor.get('x') + offsetX)
                        .set('y', monitor.get('y') + offsetY);
                    this.requestUpdateMonitor(newMonitor);
                }
                this.emit(Runtime.MONITORS_UPDATE, this._monitorState);
            }

            this.stageWidth = width;
            this.stageHeight = height;
            if (this.renderer) {
                this.renderer.setStageSize(
                    -width / 2,
                    width / 2,
                    -height / 2,
                    height / 2
                );
            }
            const stage = this.getTargetForStage();
            if (stage) stage.pmRefreshStageFit(); // section 345: fitted backdrops follow the stage size
            this.emit(Runtime.STAGE_SIZE_CHANGED, width, height);
        }
    }

    // eslint-disable-next-line no-unused-vars
    setInEditor (inEditor) {
        // no-op
    }

    /**
     * TW: Enable "packaged runtime" mode. This is a one-way operation.
     */
    convertToPackagedRuntime () {
        if (this.storage) {
            throw new Error('convertToPackagedRuntime must be called before attachStorage');
        }

        this.isPackaged = true;
    }

    /**
     * tw: Reset the cache of all block containers.
     */
    resetAllCaches () {
        for (const target of this.targets) {
            if (target.isOriginal) {
                target.blocks.resetCache();
            }
        }
        this.flyoutBlocks.resetCache();
        this.monitorBlocks.resetCache();
    }

    /**
     * Add an "addon block"
     * @param {object} options Options object
     * @param {string} options.procedureCode The ID of the block
     * @param {function} options.callback The callback, called with (args, BlockUtility). May return a promise.
     * @param {string[]} options.arguments Names of the arguments accepted
     * @param {boolean} [hidden] True to not include this block in the block palette
     */
    addAddonBlock (options) {
        const procedureCode = options.procedureCode;
        const names = options.arguments;
        const ids = options.arguments.map((_, i) => `arg${i}`);
        const defaults = options.arguments.map(() => '');
        this.addonBlocks[procedureCode] = {
            namesIdsDefaults: [names, ids, defaults],
            ...options
        };

        if (!options.hidden) {
            const ID = 'a-b';
            let blockInfo = this._blockInfo.find(i => i.id === ID);
            if (!blockInfo) {
                // eslint-disable-next-line max-len
                const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><path d="M14.92 1.053A13.835 13.835 0 0 0 1.052 14.919v18.162a13.835 13.835 0 0 0 13.866 13.866h18.162a13.835 13.835 0 0 0 13.866-13.866V14.919A13.835 13.835 0 0 0 33.081 1.053zm16.6 12.746L41.72 24 31.52 34.201l-3.276-3.275L35.17 24l-6.926-6.926Zm-15.116.073 3.278 3.278L12.83 24l6.926 6.926L16.48 34.2 6.28 24Z" style="fill:#29beb8;fill-opacity:1;stroke:none;stroke-width:1.51371;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1"/></svg>';
                blockInfo = {
                    id: ID,
                    name: 'Addons',
                    color1: '#29beb8',
                    color2: '#3aa8a4',
                    color3: '#3aa8a4',
                    menuIconURI: `data:image/svg+xml;,${encodeURIComponent(ICON)}`,
                    blocks: [],
                    customFieldTypes: {},
                    menus: []
                };
                this._blockInfo.unshift(blockInfo);
            }
            blockInfo.blocks.push({
                info: {},
                xml:
                   '<block type="procedures_call" gap="16"><mutation generateshadows="true" warp="false"' +
                    ` proccode="${xmlEscape(procedureCode)}"` +
                    ` argumentnames="${xmlEscape(JSON.stringify(names))}"` +
                    ` argumentids="${xmlEscape(JSON.stringify(ids))}"` +
                    ` argumentdefaults="${xmlEscape(JSON.stringify(defaults))}"` +
                    '></mutation></block>'
            });
        }

        this.resetAllCaches();
    }

    getAddonBlock (procedureCode) {
        if (Object.prototype.hasOwnProperty.call(this.addonBlocks, procedureCode)) {
            return this.addonBlocks[procedureCode];
        }
        return null;
    }

    findProjectOptionsComment () {
        const target = this.getTargetForStage();
        const comments = target.comments;
        for (const comment of Object.values(comments)) {
            if (comment.text.includes(COMMENT_CONFIG_MAGIC)) {
                return comment;
            }
        }
        return null;
    }

    parseProjectOptions (optComment) {
        const comment = optComment ?? this.findProjectOptionsComment();
        // Desktop fork (section 418): a project without a stored warp timer gets the default (on); a packaged game
        // keeps its packager setting.
        this._pmSetStoredWarpTimer(true);
        if (!comment) return;
        const lineWithMagic = comment.text.split('\n').find(i => i.endsWith(COMMENT_CONFIG_MAGIC));
        if (!lineWithMagic) {
            log.warn('Config comment does not contain valid line');
            return;
        }

        const jsonText = lineWithMagic.slice(0, lineWithMagic.length - COMMENT_CONFIG_MAGIC.length);
        let parsed;
        try {
            parsed = ExtendedJSON.parse(jsonText);
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('Invalid object');
            }
        } catch (e) {
            log.warn('Config comment has invalid JSON', e);
            return;
        }

        if (typeof parsed.framerate === 'number') {
            this.setFramerate(parsed.framerate);
        }
        this.setInterpolation(parsed.interpolation);
        if (parsed.turbo) {
            this.turboMode = true;
            this.emit(Runtime.TURBO_MODE_ON);
        }
        if (parsed.runtimeOptions) {
            this.setRuntimeOptions(parsed.runtimeOptions);
        }
        if (parsed.compilerOptions && typeof parsed.compilerOptions.warpTimer === 'boolean') {
            this._pmSetStoredWarpTimer(parsed.compilerOptions.warpTimer);
        }
        if (typeof parsed.hq === 'boolean' && this.renderer) {
            this.renderer.setUseHighQualityRender(parsed.hq);
        }
        const storedWidth = +parsed.width || this.stageWidth;
        const storedHeight = +parsed.height || this.stageHeight;
        if (storedWidth !== this.stageWidth || storedHeight !== this.stageHeight) {
            this.setStageSize(storedWidth, storedHeight);
        }
    }

    /**
     * Desktop fork (section 418): applies a project's warp timer setting, except in a packaged game, and only when
     * it changes (changing it clears every compiled script).
     * @param {boolean} warpTimer The setting.
     */
    _pmSetStoredWarpTimer (warpTimer) {
        if (this.isPackagedProject || this.compilerOptions.warpTimer === warpTimer) return;
        this.setCompilerOptions({warpTimer});
    }

    _generateAllProjectOptions () {
        return {
            framerate: this.frameLoop.framerate,
            interpolation: !!this.interpolationEnabled,
            runtimeOptions: this.runtimeOptions,
            compilerOptions: {warpTimer: !!this.compilerOptions.warpTimer},
            turbo: this.turboMode,
            hq: this.renderer ? this.renderer.useHighQualityRender : true,
            width: this.stageWidth,
            height: this.stageHeight
        };
    }

    generateDifferingProjectOptions () {
        const difference = (oldObject, newObject) => {
            const result = {};
            for (const key of Object.keys(newObject)) {
                const newValue = newObject[key];
                const oldValue = oldObject[key];
                if (typeof newValue === 'object' && newValue) {
                    const valueDiffering = difference(oldValue, newValue);
                    if (Object.keys(valueDiffering).length > 0) {
                        result[key] = valueDiffering;
                    }
                } else if (newValue !== oldValue) {
                    result[key] = newValue;
                }
            }
            return result;
        };
        return difference(this._defaultStoredSettings, this._generateAllProjectOptions());
    }

    storeProjectOptions (pmOnlyIfChanged) {
        const options = this.generateDifferingProjectOptions();
        // TODO: translate
        const text = `Configuration for https://penguinmod.com/\nYou can move, resize, and minimize this comment, but don't edit it by hand. This comment can be deleted to remove the stored settings.\n${ExtendedJSON.stringify(options)}${COMMENT_CONFIG_MAGIC}`;
        const existingComment = this.findProjectOptionsComment();
        if (pmOnlyIfChanged && (existingComment ? existingComment.text === text : Object.keys(options).length === 0)) return;
        if (existingComment) {
            existingComment.text = text;
        } else {
            const target = this.getTargetForStage();
            // TODO: smarter position logic
            target.createComment(uid(), null, text, 50, 50, 350, 170, false);
        }
        this.emitProjectChanged();
    }

    /**
     * Desktop fork (section 404): compiles every hat script and monitor of the loaded project and returns them as
     * plain data, for an exported game, which has no blocks (compiler/compiled-table.js).
     * @param {object} [options] See makeCompiledTable.
     * @returns {object} The table.
     */
    pmMakeCompiledTable (options) {
        return compilerParts.makeCompiledTable(this, options);
    }

    /**
     * Desktop fork (section 404): gives these targets their part of a compiled table, as loading a protected export
     * does (tests: the targets keep their blocks until they are given empty containers).
     * @param {object} table The table (plain data).
     * @param {Array<Target>} targets The targets.
     * @param {function} jsonIdOf A target's key in the table.
     */
    pmInstallCompiledTable (table, targets, jsonIdOf) {
        require('../compiler/compiled-table').installCompiledTable(this, table, targets, jsonIdOf);
    }

    /**
     * Desktop fork (section 405): a block missing in a container is looked up in the other original sprites (Extra
     * Controls and My Blocks Plus run blocks of one sprite in another; one hook for both, added once).
     */
    pmLookUpBlocksInOtherSprites () {
        if (!this.pmForeignBlockHooks.includes(Blocks.pmOtherSpriteBlock)) {
            this.pmForeignBlockHooks.push(Blocks.pmOtherSpriteBlock);
        }
    }

    /**
     * Eagerly (re)compile all scripts within this project.
     */
    precompile () {
        this.allScriptsDo((topBlockId, target) => {
            const topBlock = target.blocks.getBlock(topBlockId);
            if (this.getIsHat(topBlock.opcode)) {
                const thread = new Thread(topBlockId);
                thread.target = target;
                thread.blockContainer = target.blocks;
                thread.tryCompile();
                // Desktop fork (section 171): it never runs, so it must not count as running on the target
                thread.target = null;
            }
        });
    }

    enableDebug () {
        this.resetAllCaches();
        this.debug = true;
    }

    /**
     * Emit glows/glow clears for scripts after a single tick.
     * Looks at `this.threads` and notices which have turned on/off new glows.
     * @param {Array.<Thread>=} optExtraThreads Optional list of inactive threads.
     */
    _updateGlows (optExtraThreads) {
        // Desktop fork (section 173): both lists are walked as they are, not copied every frame
        const threads = this.threads;
        const numThreads = threads.length;
        const numSearched = numThreads + (optExtraThreads ? optExtraThreads.length : 0);
        // Desktop fork (section 360): each glowing script's state, 1 running or 2 waiting (running wins when it has
        // several threads). A script that ran and ended within this frame counts as running (its hat did not answer
        // no), so the editor can show it for a moment; before, it never glowed.
        const states = this._pmGlowStates;
        states.clear();
        for (let i = 0; i < numSearched; i++) {
            const done = i >= numThreads;
            const thread = done ? optExtraThreads[i - numThreads] : threads[i];
            const target = thread.target;
            if (target === this._editingTarget && (thread.requestScriptGlowInFrame || thread.stackClick ||
                (done && !thread.pmHatFailed && !thread.updateMonitor && !thread.blockContainer.forceNoGlow))) {
                const blockForThread = thread.blockGlowInFrame || thread.topBlock;
                let script = target.blocks.getTopLevelScript(blockForThread);
                if (!script) {
                    // Attempt to find in flyout blocks.
                    script = this.flyoutBlocks.getTopLevelScript(
                        blockForThread
                    );
                }
                if (script && states.get(script) !== 1) {
                    states.set(script, done ? 1 : this._pmThreadActivity(thread));
                }
            }
        }
        // Compare to previous frame: changes only.
        const previous = this._scriptGlowsPreviousFrame;
        for (const script of previous.keys()) {
            if (!states.has(script)) this.glowScript(script, false);
        }
        for (const [script, state] of states) {
            if (previous.get(script) !== state) this.glowScript(script, true, state === 2);
        }
        this._scriptGlowsPreviousFrame = states;
        this._pmGlowStates = previous;
    }

    /**
     * Desktop fork (section 360): whether a thread is doing work or waiting, for the editor's activity display.
     * Waiting: a wait, wait until, wait or until, broadcast and wait (thread.pmWait), a block that waits for a promise
     * (ask and wait, play sound until done, ...), a one-frame pause (yieldTick) or a paused project.
     * @param {!Thread} thread A thread of runtime.threads.
     * @return {number} 1 running, 2 waiting.
     */
    _pmThreadActivity (thread) {
        const status = thread.status;
        if (thread.pmWait || status === Thread.STATUS_PROMISE_WAIT || status === Thread.STATUS_YIELD_TICK ||
            status === Thread.STATUS_PAUSED) return 2;
        return 1;
    }

    /**
     * Desktop fork (section 360): what each sprite's scripts (its clones' included) do this frame, as bits per original
     * sprite id (1 running, 2 waiting, both possible; the stage too). Emits PM_SPRITE_ACTIVITY with the ids whose bits
     * changed ({id: bits}, 0 = nothing runs). A script that ran and ended within this frame counts as running; hats
     * that answered no and monitor updates do not count.
     * @param {Array.<Thread>} doneThreads Threads that ended in this frame.
     */
    _pmUpdateActivity (doneThreads) {
        const now = this._pmActivityNow;
        now.clear();
        const threads = this.threads;
        const numThreads = threads.length;
        const numSearched = numThreads + doneThreads.length;
        for (let i = 0; i < numSearched; i++) {
            const done = i >= numThreads;
            const thread = done ? doneThreads[i - numThreads] : threads[i];
            const target = thread.target;
            if (thread.pmHatFailed || thread.updateMonitor || !target || !target.sprite) continue;
            const id = target.isOriginal ? target.id : target.sprite.clones[0].id;
            const bit = (done || thread.status === Thread.STATUS_DONE) ? 1 : this._pmThreadActivity(thread);
            now.set(id, (now.get(id) | 0) | bit);
        }
        const previous = this._pmActivityPrev;
        let changes = null;
        for (const [id, bits] of now) {
            if (previous.get(id) !== bits) (changes || (changes = {}))[id] = bits;
        }
        for (const id of previous.keys()) {
            if (!now.has(id)) (changes || (changes = {}))[id] = 0;
        }
        this._pmActivityPrev = now;
        this._pmActivityNow = previous;
        if (changes) this.emit('PM_SPRITE_ACTIVITY', changes);
    }

    /**
     * Emit run start/stop after each tick. Emits when `this.threads.length` goes
     * between non-zero and zero
     *
     * @param {number} nonMonitorThreadCount The new nonMonitorThreadCount
     */
    _emitProjectRunStatus (nonMonitorThreadCount) {
        if (this._nonMonitorThreadCount === 0 && nonMonitorThreadCount > 0) {
            this.emit(Runtime.PROJECT_RUN_START);
        }
        if (this._nonMonitorThreadCount > 0 && nonMonitorThreadCount === 0) {
            this.emit(Runtime.PROJECT_RUN_STOP);
        }
        this._nonMonitorThreadCount = nonMonitorThreadCount;
    }

    /**
     * "Quiet" a script's glow: stop the VM from generating glow/unglow events
     * about that script. Use when a script has just been deleted, but we may
     * still be tracking glow data about it.
     * @param {!string} scriptBlockId Id of top-level block in script to quiet.
     */
    quietGlow (scriptBlockId) {
        this._scriptGlowsPreviousFrame.delete(scriptBlockId);
    }

    /**
     * Emit feedback for block glowing (used in the sequencer).
     * @param {?string} blockId ID for the block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowBlock (blockId, isGlowing) {
        if (isGlowing) {
            this.emit(Runtime.BLOCK_GLOW_ON, {id: blockId});
        } else {
            this.emit(Runtime.BLOCK_GLOW_OFF, {id: blockId});
        }
    }

    /**
     * Emit feedback for script glowing.
     * @param {?string} topBlockId ID for the top block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowScript (topBlockId, isGlowing, wait) {
        if (isGlowing) {
            // Desktop fork (section 360): wait = the script is waiting (sent again when that changes)
            this.emit(Runtime.SCRIPT_GLOW_ON, {id: topBlockId, wait: !!wait});
        } else {
            this.emit(Runtime.SCRIPT_GLOW_OFF, {id: topBlockId});
        }
    }

    /**
     * Emit whether blocks are being dragged over gui
     * @param {boolean} areBlocksOverGui True if blocks are dragged out of blocks workspace, false otherwise
     */
    emitBlockDragUpdate (areBlocksOverGui) {
        this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
    }

    /**
     * Emit event to indicate that the block drag has ended with the blocks outside the blocks workspace
     * @param {Array.<object>} blocks The set of blocks dragged to the GUI
     * @param {string} topBlockId The original id of the top block being dragged
     */
    emitBlockEndDrag (blocks, topBlockId) {
        this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId);
    }

    /**
     * Emit value for reporter to show in the blocks.
     * @param {string} blockId ID for the block.
     * @param {string} value Value to show associated with the block.
     */
    visualReport (blockId, value) {
        // PMDESKTOP_HOOKS (sections 119, 121)
        for (let i = 0; i < this.pmVisualReportCaptureHooks.length; i++) {
            if (this.pmVisualReportCaptureHooks[i](blockId, value)) return;
        }
        for (let i = 0; i < this.pmVisualReportHooks.length; i++) value = this.pmVisualReportHooks[i](value);
        this.emit(Runtime.VISUAL_REPORT, {id: blockId, value});
    }

    /**
     * Desktop fork (section 401): the value a compiled monitor thread reports, as the interpreter's handleReport
     * passed it on: nothing when the monitor's sprite no longer exists.
     * @param {string} blockId The monitor's block ID.
     * @param {?string} targetId The monitor's sprite, null for a monitor of no sprite.
     * @param {*} value The monitored block's value.
     */
    pmReportMonitor (blockId, targetId, value) {
        let spriteName = null;
        if (targetId) {
            const target = this.getTargetById(targetId);
            if (!target) return;
            spriteName = target.getName();
        }
        // Desktop fork (section 423): a value that changed goes straight to the monitor's own update function
        // (pmMonitorValueListeners) instead of a whole MONITORS_UPDATE: the state keeps the value (saving, extensions,
        // later full updates), and the last emitted state takes it too while nothing else changed, so _step does not
        // emit for it. A changed sprite name or a null value take the general path, as before (and every value
        // with runtime.pmNoMonitorDirect = true, the earlier path, for tests).
        const record = this._monitorState.get(blockId);
        if (record === undefined || value === null || this.pmNoMonitorDirect ||
            (spriteName !== null && record.get('spriteName') !== spriteName)) {
            this.requestUpdateMonitor(ImmutableMap({id: blockId, spriteName, value}));
            return;
        }
        const old = record.get('value');
        if (old === value || (old !== old && value !== value)) return; // eslint-disable-line no-self-compare
        const emitted = this._prevMonitorState === this._monitorState;
        this._monitorState = this._monitorState.set(blockId, record.set('value', value));
        if (emitted) this._prevMonitorState = this._monitorState;
        const listener = this.pmMonitorValueListeners.get(blockId);
        if (listener !== undefined) listener(value);
    }

    /**
     * Add a monitor to the state. If the monitor already exists in the state,
     * updates those properties that are defined in the given monitor record.
     * @param {!MonitorRecord} monitor Monitor to add.
     */
    requestAddMonitor (monitor) {
        const id = monitor.get('id');
        if (!this.requestUpdateMonitor(monitor)) { // update monitor if it exists in the state
            // if the monitor did not exist in the state, add it
            this._monitorState = this._monitorState.set(id, monitor);
        }
    }

    /**
     * Update a monitor in the state and report success/failure of update.
     * @param {!Map} monitor Monitor values to update. Values on the monitor with overwrite
     *     values on the old monitor with the same ID. If a value isn't defined on the new monitor,
     *     the old monitor will keep its old value.
     * @return {boolean} true if monitor exists in the state and was updated, false if it did not exist.
     */
    requestUpdateMonitor (monitor) {
        const id = monitor.get('id');
        if (this._monitorState.has(id)) {
            this._monitorState =
                // Use mergeWith here to prevent undefined values from overwriting existing ones
                this._monitorState.set(id, this._monitorState.get(id).mergeWith((prev, next) => {
                    if (typeof next === 'undefined' || next === null) {
                        return prev;
                    }
                    return next;
                }, monitor));
            return true;
        }
        return false;
    }

    /**
     * Removes a monitor from the state. Does nothing if the monitor already does
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to remove.
     */
    requestRemoveMonitor (monitorId) {
        this._monitorState = this._monitorState.delete(monitorId);
    }

    /**
     * Hides a monitor and returns success/failure of action.
     * @param {!string} monitorId ID of the monitor to hide.
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestHideMonitor (monitorId) {
        return this.requestUpdateMonitor(new Map([
            ['id', monitorId],
            ['visible', false]
        ]));
    }

    /**
     * Shows a monitor and returns success/failure of action.
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to show.
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestShowMonitor (monitorId) {
        return this.requestUpdateMonitor(new Map([
            ['id', monitorId],
            ['visible', true]
        ]));
    }

    /**
     * Removes all monitors with the given target ID from the state. Does nothing if
     * the monitor already does not exist in the state.
     * @param {!string} targetId Remove all monitors with given target ID.
     */
    requestRemoveMonitorByTargetId (targetId) {
        this._monitorState = this._monitorState.filterNot(value => value.targetId === targetId);
    }

    /**
     * Get a target by its id.
     * @param {string} targetId Id of target to find.
     * @return {?Target} The target, if found.
     */
    getTargetById (targetId) {
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.id === targetId) {
                return target;
            }
        }
    }

    /**
     * Get the first original (non-clone-block-created) sprite given a name.
     * @param {string} spriteName Name of sprite to look for.
     * @return {?Target} Target representing a sprite of the given name.
     */
    getSpriteTargetByName (spriteName) {
        // Only names that look like JSON are parsed: validateJSON throws and catches an error for every other name,
        // which made this lookup (used by touching, distance to, of, go to, ...) slow when many clones call it.
        if (typeof spriteName === 'string' && spriteName.startsWith('{')) {
            const json = validateJSON(spriteName);
            if (json.id) return this.getTargetById(json.id);
        }
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.isStage) {
                continue;
            }
            if (target.sprite && target.sprite.name === spriteName) {
                return target;
            }
        }
        // PMDESKTOP_HOOKS (sections 119, 373): clone IDs from Clones+'s "ID of clone" (Lazy Collisions' before)
        if (this.pmSpriteLookupById) return this.getTargetById(spriteName);
    }

    /**
     * Desktop fork (section 299): shared by the extensions' sprite menus.
     * Names of the original sprites (no clones), in target order.
     * @param {boolean} [withStage] Also include the stage's name (where the stage is: first).
     * @return {Array.<string>} The names.
     */
    getSpriteNames (withStage) {
        const names = [];
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (!target.isOriginal || (target.isStage && !withStage)) continue;
            names.push(target.getName());
        }
        return names;
    }

    /**
     * Desktop fork (section 299): an extension's sprite menu: the given items (myself, stage, all, ...), then one
     * {text, value} item per original sprite, named like the sprite; [""] when that is empty.
     * @param {Array} [before] Items before the sprites.
     * @return {Array} The menu items.
     */
    getSpriteMenu (before) {
        const items = before ? before.slice() : [];
        const names = this.getSpriteNames();
        for (let i = 0; i < names.length; i++) items.push({text: names[i], value: names[i]});
        return items.length > 0 ? items : [''];
    }

    /**
     * Desktop fork (section 306): the names of the lists in the editor's workspace (Variables Expanded, Pen+);
     * [""] when there are none or there is no editor (packaged games).
     * @return {Array.<string>} The names.
     */
    getWorkspaceListNames () {
        const lists =
            typeof Blockly === 'undefined' ?
                [] :
                Blockly.getMainWorkspace()
                    .getVariableMap()
                    .getVariablesOfType('list')
                    .map(model => model.name);
        return lists.length > 0 ? lists : [''];
    }

    /**
     * Desktop fork (section 299): the target a sprite menu's value stands for, shared by the extensions.
     * @param {*} value The menu value: "_myself_", "_stage_" or a sprite name.
     * @param {?Target} [myself] Returned for "_myself_"; leave it out where "_myself_" is looked up as a sprite name.
     * @param {boolean} [withStage] Whether "_stage_" is the stage (otherwise it is looked up as a sprite name).
     * @return {?Target} The target, if found.
     */
    getTargetFromMenu (value, myself, withStage) {
        if (myself && value === '_myself_') return myself;
        if (withStage && value === '_stage_') return this.getTargetForStage();
        return this.getSpriteTargetByName(value);
    }

    /**
     * Get a target by its drawable id.
     * @param {number} drawableID drawable id of target to find
     * @return {?Target} The target, if found
     */
    getTargetByDrawableId (drawableID) {
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.drawableID === drawableID) return target;
        }
    }

    /**
     * Update the clone counter to track how many clones are created.
     * @param {number} changeAmount How many clones have been created/destroyed.
     */
    changeCloneCounter (changeAmount) {
        this._cloneCounter += changeAmount;
        this._pmClonesChanged = true;
    }

    /**
     * Return whether there are clones available.
     * @return {boolean} True until the number of clones hits runtimeOptions.maxClones
     */
    clonesAvailable () {
        return this._cloneCounter < this.runtimeOptions.maxClones;
    }

    /**
     * Report that the project has loaded in the Virtual Machine.
     */
    emitProjectLoaded () {
        this.emit(Runtime.PROJECT_LOADED);
    }

    /**
     * Report that the project has changed in a way that would affect serialization
     */
    emitProjectChanged () {
        this.emit(Runtime.PROJECT_CHANGED);
    }

    /**
     * Report that a new target has been created, possibly by cloning an existing target.
     * @param {Target} newTarget - the newly created target.
     * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
     * @fires Runtime#targetWasCreated
     */
    fireTargetWasCreated (newTarget, sourceTarget) {
        this.emit('targetWasCreated', newTarget, sourceTarget);
    }

    /**
     * Report that a clone target is being removed.
     * @param {Target} target - the target being removed
     * @fires Runtime#targetWasRemoved
     */
    fireTargetWasRemoved (target) {
        this.emit('targetWasRemoved', target);
    }

    /**
     * Get the branch for a particular C-shaped block, and it's target.
     * @param {?string} id ID for block to get the branch for.
     * @param {?string} branchId Which branch to select (e.g. for if-else).
     * @return {?string} ID of block in the branch.
     */
    getBranchAndTarget (id, branchId) {
        for (const target of this.targets) {
            const result = target.blocks.getBranch(id, branchId);
            if (result) {
                return [result, target];
            }
        }
        return null;
    }

    /**
     * Desktop fork (section 427): move the camera. Numbers that are not finite are left as they were; the zoom is
     * kept between 1 and 10000 %, the direction between -179 and 180 like a sprite's. Moves no sprite: the renderer
     * puts the camera in front of the stage's projection; sprites fixed to the screen follow there.
     * @param {object} change - any of x, y, zoom, direction
     */
    pmSetCamera (change) {
        const camera = this.pmCamera;
        const finite = value => typeof value === 'number' && Number.isFinite(value);
        const x = finite(change.x) ? change.x : camera.x;
        const y = finite(change.y) ? change.y : camera.y;
        const zoom = finite(change.zoom) ? Math.min(10000, Math.max(1, change.zoom)) : camera.zoom;
        const direction = finite(change.direction) ? MathUtil.wrapClamp(change.direction, -179, 180) : camera.direction;
        if (x === camera.x && y === camera.y && zoom === camera.zoom && direction === camera.direction) return;
        camera.x = x;
        camera.y = y;
        camera.zoom = zoom;
        camera.direction = direction;
        this._pmSendCamera();
        this.emit(Runtime.CAMERA_CHANGED, camera);
        this.requestRedraw();
    }

    /**
     * Section 427: a point on the screen (stage coordinates as seen) in a target's coordinates: the world, or the
     * screen for a sprite fixed to it. For dragging (editor, packaged games) and "random position".
     * @param {?Target} target - the target; none: the world
     * @param {number} x - screen x
     * @param {number} y - screen y
     * @returns {Array<number>} the point
     */
    pmScreenToTarget (target, x, y) {
        return screenToTarget(this, target, x, y);
    }

    /**
     * Section 427: give the renderer the camera.
     */
    _pmSendCamera () {
        if (!this.renderer || !this.renderer.pmSetCamera) return;
        const {x, y, zoom, direction} = this.pmCamera;
        this.renderer.pmSetCamera(x, y, zoom, direction);
    }

    /**
     * Get a target representing the Scratch stage, if one exists.
     * @return {?Target} The target, if found.
     */
    getTargetForStage () {
        if (this._stageTarget) {
            return this._stageTarget;
        }
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.isStage) {
                this._stageTarget = target;
                return target;
            }
        }
    }

    /**
     * Get the editing target.
     * @return {?Target} The editing target.
     */
    getEditingTarget () {
        return this._editingTarget;
    }

    getAllVarNamesOfType (varType) {
        let varNames = [];
        for (const target of this.targets) {
            const targetVarNames = target.getAllVariableNamesInScopeByType(varType, true);
            varNames = varNames.concat(targetVarNames);
        }
        return varNames;
    }

    /**
     * Get the label or label function for an opcode
     * @param {string} extendedOpcode - the opcode you want a label for
     * @return {object} - object with label and category
     * @property {string} category - the category for this opcode
     * @property {Function} [labelFn] - function to generate the label for this opcode
     * @property {string} [label] - the label for this opcode if `labelFn` is absent
     */
    getLabelForOpcode (extendedOpcode) {
        const [category, opcode] = StringUtil.splitFirst(extendedOpcode, '_');
        if (!(category && opcode)) return;

        const categoryInfo = this._blockInfo.find(ci => ci.id === category);
        if (!categoryInfo) return;

        const block = categoryInfo.blocks.find(b => b.info.opcode === opcode);
        if (!block) return;

        const categoryInstance = this[`ext_${category}`];
        let labelFn = block.info.labelFn ? categoryInstance[block.info.labelFn] : undefined;

        // TODO: we may want to format the label in a locale-specific way.
        return {
            category: block.info.color1 ?? categoryInfo.color1 ?? "extension",
            label: block.info.label ?? `${categoryInfo.name}: ${block.info.text}`,
            labelFn,
        };
    }

    /**
     * Create a new global variable avoiding conflicts with other variable names.
     * @param {string} variableName The desired variable name for the new global variable.
     * This can be turned into a fresh name as necessary.
     * @param {string} optVarId An optional ID to use for the variable. A new one will be generated
     * if a falsey value for this parameter is provided.
     * @param {string} optVarType The type of the variable to create. Defaults to Variable.SCALAR_TYPE.
     * @return {Variable} The new variable that was created.
     */
    createNewGlobalVariable (variableName, optVarId, optVarType) {
        const varType = (typeof optVarType === 'string') ? optVarType : Variable.SCALAR_TYPE;
        const allVariableNames = this.getAllVarNamesOfType(varType);
        const newName = StringUtil.unusedName(variableName, allVariableNames);

        const variable = this.newVariableInstance(varType, optVarId || uid(), newName);
        const stage = this.getTargetForStage();
        stage.variables[variable.id] = variable;
        // Desktop fork (section 149)
        this.pmVarNamesVersion++;
        return variable;
    }

    /**
     * Tell the runtime to request a redraw.
     * Use after a clone/sprite has completed some visible operation on the stage.
     */
    requestRedraw () {
        this.redrawRequested = true;
    }

    /**
     * Emit a targets update at the end of the step if the provided target is
     * the original sprite
     * @param {!Target} target Target requesting the targets update
     */
    requestTargetsUpdate (target) {
        if (!target.isOriginal) return;
        this._refreshTargets = true;
    }

    /**
     * Emit an event that indicates that the blocks on the workspace need updating.
     */
    requestBlocksUpdate () {
        this.emit(Runtime.BLOCKS_NEED_UPDATE);
    }

    /**
     * Emit an event that indicates that the toolbox extension blocks need updating.
     */
    requestToolboxExtensionsUpdate () {
        this.emit(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE);
    }

    /**
     * Set up timers to repeatedly step in a browser.
     */
    start () {
        // Do not start if we are already running
        if (this.frameLoop.running) return;
        this.frameLoop.start();
        this.emit(Runtime.RUNTIME_STARTED);
    }

    /**
     * tw: Stop the tick loop
     * Note: This only stops the loop. It will not stop any threads the next time the VM starts
     */
    stop () {
        if (!this.frameLoop.running) {
            return;
        }
        this.frameLoop.stop();
        this.emit(Runtime.RUNTIME_STOPPED);
    }

    /**
     * Turn on profiling.
     * @param {Profiler/FrameCallback} onFrame A callback handle passed a
     * profiling frame when the profiler reports its collected data.
     */
    enableProfiling (onFrame) {
        if (Profiler.available()) {
            this.profiler = new Profiler(onFrame);
        }
    }

    /**
     * Turn off profiling.
     */
    disableProfiling () {
        this.profiler = null;
    }

    /**
     * Update a millisecond timestamp value that is saved on the Runtime.
     * This value is helpful in certain instances for compatibility with Scratch 2,
     * which sometimes uses a `currentMSecs` timestamp value in Interpreter.as
     */
    updateCurrentMSecs () {
        // Desktop fork (section 155): the shared clock; the project timer and the waits of
        // "wait" and so on read currentMSecs
        this.currentMSecs = this.pmDateNow();
    }

    updatePrivacy () {
        const enforceRestrictions = (
            this.enforcePrivacy &&
            Object.values(this.externalCommunicationMethods).some(i => i)
        );
        if (this.renderer && this.renderer.setPrivateSkinAccess) {
            this.renderer.setPrivateSkinAccess(!enforceRestrictions);
        }
    }

    /**
     * @param {boolean} enabled True if restrictions should be enforced to protect user privacy.
     */
    setEnforcePrivacy (enabled) {
        this.enforcePrivacy = enabled;
        this.updatePrivacy();
    }

    /**
     * @param {string} method Name of the method in Runtime.externalCommunicationMethods
     * @param {boolean} enabled True if the feature is enabled.
     */
    setExternalCommunicationMethod (method, enabled) {
        if (!Object.prototype.hasOwnProperty.call(this.externalCommunicationMethods, method)) {
            throw new Error(`Unknown method: ${method}`);
        }
        this.externalCommunicationMethods[method] = enabled;
        this.updatePrivacy();
    }
}

/**
 * Event fired after a new target has been created, possibly by cloning an existing target.
 *
 * @event Runtime#targetWasCreated
 * @param {Target} newTarget - the newly created target.
 * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
 */

module.exports = Runtime;
