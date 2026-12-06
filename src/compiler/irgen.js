const Cast = require('../util/cast');
const StringUtil = require('../util/string-util');
const BlockType = require('../extension-support/block-type');
const Sequencer = require('../engine/sequencer');
const BlockUtility = require('../engine/block-utility');
const Variable = require('../engine/variable');
const Color = require('../util/color');
const log = require('../util/log');
const Clone = require('../util/clone');
const {IntermediateScript, IntermediateRepresentation} = require('./intermediate');
// Desktop fork (section 291)
const SharedBlocks = require('../blocks/shared');
const compatBlocks = require('./compat-blocks');
// Desktop fork (section 274)
const ExpandableBlocks = require('../util/expandable-blocks');
// Desktop fork (roadmap step 4): extension reporters and Booleans whose answer depends only on their inputs and
// which change nothing (from block-inventory.json: "pure", no compiler code of their own), with their answer type.
const pureExtensionBlocks = require('../extension-support/pure-blocks.json');
// Desktop fork (section 132): extension blocks whose code was read and that never wait, yield, change a thread's
// status or read stack frames (block-inventory.json: "direct"), so their direct call needs no check after it.
const plainExtensionBlocks = new Set(require('../extension-support/direct-blocks.json'));
// Desktop fork (section 247): of those, the blocks that change no variable and start or stop no script
// (block-inventory.json: "direct", "writes" has none of variables, threads, script, events, blocks, project), so the
// compiler keeps what it knows about the variables' types across them.
const keepTypesExtensionBlocks = new Set(require('../extension-support/keep-types-blocks.json'));
// Desktop fork (section 140): Operators, Motion and Sensing Expansion blocks compiled to inline code
// (descendExpansionInlineInput / Stack).
const EXPANSION_INLINE_INPUTS = new Set([
    'pmOperatorsExpansion_isNumberMultipleOf', 'pmOperatorsExpansion_isInteger', 'pmOperatorsExpansion_isPrime',
    'pmOperatorsExpansion_isEven', 'pmOperatorsExpansion_betweenNumbers', 'pmOperatorsExpansion_partOfRatio',
    'pmOperatorsExpansion_simplifyRatio', 'pmOperatorsExpansion_pi', 'pmOperatorsExpansion_euler',
    'pmOperatorsExpansion_infinity', 'pmOperatorsExpansion_truncateNumber',
    'pmOperatorsExpansion_textAfter', 'pmOperatorsExpansion_textBefore', 'pmOperatorsExpansion_exactlyEqual',
    'pmMotionExpansion_rotationStyle', 'pmMotionExpansion_directionto', 'pmMotionExpansion_distanceto',
    'pmMotionExpansion_spritewh', 'pmSensingExpansion_packaged', 'pmSensingExpansion_spriteName',
    'pmSensingExpansion_currentMillisecond', 'pmSensingExpansion_maxSpriteLayers', 'pmSensingExpansion_currentKeyPressed',
    'pmSensingExpansion_getLastKeyPressed', 'pmSensingExpansion_amountOfTimeKeyHasBeenHeld',
    'pmSensingExpansion_getButtonIsDown'
]);
const EXPANSION_INLINE_STACKS = new Set([
    'pmMotionExpansion_fence', 'pmMotionExpansion_steptowards', 'pmMotionExpansion_tweentowards'
]);
// Desktop fork (section 149): the list and JSON blocks of Variables & Lists (from TurboWarp's "Variable and list" and
// List Tools; extension merges) compiled to inline code (descendDataInlineInput / Stack).
const DATA_INLINE_INPUTS = new Set([
    'DICandSPmonitorsPlus_seriVarsToJson', 'DICandSPmonitorsPlus_getValueOfList', 'DICandSPmonitorsPlus_seriListsToJson',
    'DICandSPmonitorsPlus_getIndexesOfList', 'DICandSPmonitorsPlus_length', 'DICandSPmonitorsPlus_listContains',
    'DICandSPmonitorsPlus_getListJoin', 'DICandSPmonitorsPlus_timesItemAppears', 'DICandSPmonitorsPlus_itemIndex', 'DICandSPmonitorsPlus_orderIs'
]);
const DATA_INLINE_STACKS = new Set([
    'DICandSPmonitorsPlus_clearList', 'DICandSPmonitorsPlus_deleteOfList', 'DICandSPmonitorsPlus_addValueInList', 'DICandSPmonitorsPlus_replaceOfList', 'DICandSPmonitorsPlus_copyList',
    'DICandSPmonitorsPlus_deleteItems', 'DICandSPmonitorsPlus_deleteAllOfItem', 'DICandSPmonitorsPlus_replaceAllOfItem', 'DICandSPmonitorsPlus_repeatList',
    'DICandSPmonitorsPlus_orderList', 'DICandSPmonitorsPlus_joinLists'
]);
// Desktop fork (section 195): blocks that search by a name fixed in the block, compiled to inline code
// (descendNameSearchInline).
const NAME_SEARCH_INLINE = new Set([
    'DICandSPmonitorsPlus_reportVal', 'DICandSPmonitorsPlus_exists', 'pmEventsExpansion_isBroadcastReceived'
]);
// Desktop fork (section 196): more blocks that search by a fixed name (descendSearchParseInline).
const SEARCH_PARSE_INLINE_INPUTS = new Set([
    'DICandSPmonitorsPlus_isShowing', 'DICandSPmonitorsPlus_sliderMinMaxOfVarible', 'DICandSPmonitorsPlus_isButtonPressed',
    'steve0greatnesstimers_getter', 'steve0greatnesstimers_elapsed', 'steve0greatnesstimers_is_paused'
]);
const SEARCH_PARSE_INLINE_STACKS = new Set([
    'DICandSPmonitorsPlus_setString', 'DICandSPmonitorsPlus_swapVars',
    'steve0greatnesstimers_add', 'steve0greatnesstimers_pause', 'steve0greatnesstimers_unpause',
    'steve0greatnesstimers_toggle', 'steve0greatnesstimers_restart', 'steve0greatnesstimers_stop'
]);
// Desktop fork (section 198): Clones+'s variable blocks, compiled to inline code (descendClonesVarInline).
const CLONES_VAR_INLINE_INPUTS = new Set([
    'lmsclonesplus_getVariableOfMainSprite', 'lmsclonesplus_getVariableOfClone', 'lmsclonesplus_cloneExists'
]);
const CLONES_VAR_INLINE_STACKS = new Set([
    'lmsclonesplus_setVariableOfMainSprite', 'lmsclonesplus_setVariableOfClone'
]);
// Desktop fork (section 196): inputs a block parses as JSON on every call; fixed text is parsed once (fixedJsonInputs).
// 'keys': Keys+ takes the array itself. 'flat': only an array without arrays or objects in it.
const FIXED_JSON_INPUTS = {
    enderKeysPlusV2_isKeysPressed: {inputs: ['keys'], form: 'keys'},
    enderKeysPlusV2_timeKeysPressed: {inputs: ['keys'], form: 'keys'},
    enderKeysPlusV2_isKeysHit: {inputs: ['keys'], form: 'keys'},
    embintranslation_get_translation_with_data: {inputs: ['data'], form: 'flat'},
    SharkPoolSharktilities_shuffleArray: {inputs: ['WORDS'], form: 'flat'}
};
for (const [inputs, names] of [
    [['a', 'b'], ['addV3', 'subV3', 'mulV3', 'divV3', 'dotProductOfV3', 'crossProductOfV3', 'distanceV3', 'angleV3', 'rotateAroundPointV3',
        'addV2', 'subV2', 'mulV2', 'divV2', 'dotProductOfV2', 'crossProductOfV2', 'distanceV2', 'angleV2', 'rotateAroundPointV2', 'project2DFromPos']],
    [['a'], ['magnitudeV3', 'magnitudeSqV3', 'normalizeV3', 'rotateAroundCenterV3', 'magnitudeV2', 'magnitudeSqV2', 'normalizeV2', 'rotateAroundCenterV2',
        'project2DFromCam', 'project2DBehindCam', 'cam3DsetPosition', 'cam3DchangePosition', 'cam3DsetRotation', 'cam3DchangeRotation',
        'spr3DsetPosition', 'spr3DsetPositionComponent', 'spr3DchangePosition']],
    [['vector'], ['getAxisOfV3', 'getAxisOfV2']],
    [['len', 'dir'], ['projectV3', 'projectV2']],
    [['source', 'normal'], ['reflectionV3', 'reflectionV2']]
]) {
    for (const name of names) FIXED_JSON_INPUTS[`obviousAlexCMath3d_${name}`] = {inputs, form: 'flat'};
}
// Desktop fork (section 152): Extra Controls branch and loop blocks compiled to inline code (jsexecute.js
// pmBranchInline_<opcode>): the inputs they are given, in the order of the block's text, and whether they can loop.
const BRANCH_INLINE = {
    SPadvControl_ifPart: {inputs: ['CON', 'ID'], loop: false},
    SPadvControl_elsePart: {inputs: ['ID'], loop: false},
    SPadvControl_waitChanged: {inputs: ['THING'], loop: true},
    SPadvControl_repeatForUntil: {inputs: ['NUM', 'CON'], loop: true},
    SPadvControl_repeatSecUntil: {inputs: ['NUM', 'CON'], loop: true},
    SPadvControl_spayedCondition: {inputs: ['CON1', 'CON2'], loop: true}
};

/**
 * @fileoverview Generate intermediate representations from Scratch blocks.
 */

const SCALAR_TYPE = '';
const LIST_TYPE = 'list';

/**
 * @typedef {Object.<string, *>} Node
 * @property {string} kind
 */

/**
 * Create a variable codegen object.
 * @param {'target'|'stage'} scope The scope of this variable -- which object owns it.
 * @param {!Variable} varObj The Scratch Variable
 * @returns {*} A variable codegen object.
 */
const createVariableData = (scope, varObj) => ({
    scope,
    id: varObj.id,
    name: varObj.name,
    isCloud: varObj.isCloud,
    // PMDESKTOP_LISTLOOKUP (section 62): a list variable with the engine's own item storage
    isList: varObj._lookup !== undefined
});

/**
 * @param {string} code The proccode
 * @param {boolean} warp If this is a warping proccode
 * @returns {string} A variant string
 */
const generateProcedureVariant = (code, warp) => {
    if (warp) {
        return `W${code}`;
    }
    return `Z${code}`;
};

/**
 * @param {string} variant Variant generated by generateProcedureVariant()
 * @returns {string} original procedure code
 */
const parseProcedureCode = variant => variant.substring(1);

/**
 * @param {string} variant Variant generated by generateProcedureVariant()
 * @returns {boolean} true if warp enabled
 */
const parseIsWarp = variant => variant.charAt(0) === 'W';

class ScriptTreeGenerator {
    constructor (thread) {
        /** @private */
        this.thread = thread;
        /** @private */
        this.target = thread.target;
        /** @private */
        this.blocks = thread.blockContainer;
        /** @private */
        this.runtime = this.target.runtime;
        /** @private */
        this.stage = this.runtime.getTargetForStage();
        /** @private */
        this.util = new BlockUtility(this.runtime.sequencer, this.thread);

        /**
         * This script's intermediate representation.
         */
        this.script = new IntermediateScript();
        this.script.warpTimer = this.target.runtime.compilerOptions.warpTimer;
        this.script.isOptimized = this.target.runtime.runtimeOptions.dangerousOptimizations;
        this.script.optimizationUtil = this.target.runtime.optimizationUtil;

        /**
         * Cache of variable ID to variable data object.
         * @type {Object.<string, object>}
         * @private
         */
        this.variableCache = {};

        this.usesTimer = false;

        this.debug = this.runtime.debug;
    }

    static addCompilerInfo(ir = {}, compilerInfo = {}) {
        ir = {...ir} //clone
        if (ir.compilerInfo) {
            ir.compilerInfo = {...ir.compilerInfo, ...compilerInfo}
        } else {
            ir.compilerInfo = compilerInfo
        }
        return ir
    }

    setProcedureVariant (procedureVariant) {
        const procedureCode = parseProcedureCode(procedureVariant);

        this.script.procedureVariant = procedureVariant;
        this.script.procedureCode = procedureCode;
        this.script.isProcedure = true;
        this.script.yields = false;

        const paramNamesIdsAndDefaults = this.blocks.getProcedureParamNamesIdsAndDefaults(procedureCode);
        if (paramNamesIdsAndDefaults === null) {
            throw new Error(`IR: cannot find procedure: ${procedureVariant}`);
        }

        const [paramNames, _paramIds, _paramDefaults] = paramNamesIdsAndDefaults;
        this.script.arguments = paramNames;
    }

    enableWarp () {
        this.script.isWarp = true;
    }

    getBlockById (blockId) {
        // Flyout blocks are stored in a special container.
        return this.blocks.getBlock(blockId) || this.blocks.runtime.flyoutBlocks.getBlock(blockId);
    }

    getBlockInfo (fullOpcode) {
        const [category, opcode] = StringUtil.splitFirst(fullOpcode, '_');
        if (!category || !opcode) {
            return null;
        }
        const categoryInfo = this.runtime._blockInfo.find(ci => ci.id === category);
        if (!categoryInfo) {
            return null;
        }
        const blockInfo = categoryInfo.blocks.find(b => b.info.opcode === opcode);
        if (!blockInfo) {
            return null;
        }
        return blockInfo;
    }

    /**
     * Descend into a child input of a block. (eg. the input STRING of "length of ( )")
     * @param {*} parentBlock The parent Scratch block that contains the input.
     * @param {string} inputName The name of the input to descend into.
     * @private
     * @returns {Node} Compiled input node for this input.
     */
    descendInputOfBlock (parentBlock, inputName) {
        const input = parentBlock.inputs[inputName];
        if (!input) {
            // log.warn(`IR: ${parentBlock.opcode}: missing input ${inputName}`, parentBlock);
            return {
                kind: 'constant',
                value: null
            };
        }
        const inputId = input.block;
        const block = this.getBlockById(inputId);
        if (!block) {
            log.warn(`IR: ${parentBlock.opcode}: could not find input ${inputName} with ID ${inputId}`);
            return {
                kind: 'constant',
                value: null
            };
        }

        return this.descendInput(block);
    }

    /**
     * Descend into an input. (eg. "length of ( )")
     * @param {*} block The parent Scratch block input.
     * @private
     * @returns {Node} Compiled input node for this input.
     */
    descendInput (block) {
        // check if we have extension ir for this opcode
        const extensionId = String(block.opcode).split('_')[0];
        const blockId = String(block.opcode).replace(extensionId + '_', '');
        if (IRGenerator.hasExtensionIr(extensionId) && IRGenerator.getExtensionIr(extensionId)[blockId]) {
            // this is an extension block that wants to be compiled
            const irFunc = IRGenerator.getExtensionIr(extensionId)[blockId];
            let irData = null;
            // make sure irFunc isnt broken
            try {
                irData = irFunc(this, block);
            } catch (err) {
                log.warn(extensionId + '_' + blockId, 'failed to create IR data;', err);
            }
            if (irData) {
                // check if it is this type, we dont want to descend a stack as an input
                if (irData.kind === 'input') {
                    // set proper kind
                    irData.kind = extensionId + '.' + blockId;
                    return irData;
                }
            }
        }

        switch (block.opcode) {
        case 'colour_picker':
            return {
                kind: 'constant',
                value: block.fields.COLOUR.value
            };
        case 'math_angle':
        case 'math_integer':
        case 'math_number':
        case 'math_positive_number':
        case 'math_whole_number':
            return {
                kind: 'constant',
                value: block.fields.NUM.value
            };
        case 'text':
            return {
                kind: 'constant',
                value: block.fields.TEXT.value
            };
        case 'checkbox':
            return {
                kind: 'constant',
                value: block.fields.CHECKBOX.value == "TRUE"
            };

        case 'argument_reporter_string_number': {
            // Desktop fork (section 237): a name saved as a number is text, as the interpreter's lookup sees it
            const name = String(block.fields.VALUE.value);
            // lastIndexOf because multiple parameters with the same name will use the value of the last definition
            const index = this.script.arguments.lastIndexOf(name);
            if (index === -1) {
                return {
                    kind: 'constant',
                    value: 0
                };
            }
            return {
                kind: 'args.stringNumber',
                index: index
            };
        }
        case 'argument_reporter_boolean': {
            // see argument_reporter_string_number above
            // Desktop fork (section 237): a name saved as a number is text, as the interpreter's lookup sees it
            const name = String(block.fields.VALUE.value);
            const index = this.script.arguments.lastIndexOf(name);
            if (index === -1) {
                const nameCheck = name.toLowerCase();
                const bool = nameCheck === 'is compiled?' || nameCheck === 'is penguinmod?' ||
                    nameCheck === 'is penguinmod or turbowarp?';
                // 'is turbowarp?' will return false since this is penguinmod, duh
                return {
                    kind: 'constant',
                    value: bool
                };
            }
            return {
                kind: 'args.boolean',
                index: index
            };
        }

        case 'control_error':
            return {
                kind: 'control.error'
            };
        case 'control_is_clone':
            return {
                kind: 'control.isclone'
            };
        case 'control_from_to_index':
            return {
                kind: 'control.fromToIndex'
            };

        case 'data_variable':
            return {
                kind: 'var.get',
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE)
            };
        case 'data_itemoflist':
            return {
                kind: 'list.get',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                index: this.descendInputOfBlock(block, 'INDEX')
            };
        case 'data_lengthoflist':
            return {
                kind: 'list.length',
                list: this.descendVariable(block, 'LIST', LIST_TYPE)
            };
        case 'data_listcontainsitem':
            return {
                kind: 'list.contains',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                item: this.descendInputOfBlock(block, 'ITEM')
            };
            case 'data_itemnumoflist':
                return {
                    kind: 'list.indexOf',
                    list: this.descendVariable(block, 'LIST', LIST_TYPE),
                    item: this.descendInputOfBlock(block, 'ITEM')
                };
            case 'data_amountinlist':
                return {
                    kind: 'list.amountOf',
                    list: this.descendVariable(block, 'LIST', LIST_TYPE),
                    value: this.descendInputOfBlock(block, 'VALUE')
                };
        case 'data_listcontents':
            return {
                kind: 'list.contents',
                list: this.descendVariable(block, 'LIST', LIST_TYPE)
            };
        case 'data_filterlistitem':
            return {
                kind: 'list.filteritem'
            };
        case 'data_filterlistindex':
            return {
                kind: 'list.filterindex'
            };

        case 'event_broadcast_menu': {
            const broadcastOption = block.fields.BROADCAST_OPTION;
            const broadcastVariable = this.target.lookupBroadcastMsg(broadcastOption.id, broadcastOption.value);
            // TODO: empty string probably isn't the correct fallback
            const broadcastName = broadcastVariable ? broadcastVariable.name : '';
            return {
                kind: 'constant',
                value: broadcastName
            };
        }

        case 'pmEventsExpansion_broadcastFunction':
            this.script.yields = true;
            return {
                kind: 'pmEventsExpansion.broadcastFunction',
                broadcast: this.descendInputOfBlock(block, 'BROADCAST')
            };
        case 'pmEventsExpansion_broadcastFunctionArgs':
            this.script.yields = true;
            return {
                kind: 'pmEventsExpansion.broadcastFunctionArgs',
                broadcast: this.descendInputOfBlock(block, 'BROADCAST'),
                args: this.descendInputOfBlock(block, 'ARGS')
            };
        
        case 'looks_backdropnumbername':
            if (block.fields.NUMBER_NAME.value === 'number') {
                return {
                    kind: 'looks.backdropNumber'
                };
            }
            return {
                kind: 'looks.backdropName'
            };
        case 'looks_costumenumbername':
            if (block.fields.NUMBER_NAME.value === 'number') {
                return {
                    kind: 'looks.costumeNumber'
                };
            }
            return {
                kind: 'looks.costumeName'
            };
        case 'looks_size':
            return {
                kind: 'looks.size'
            };
        case 'looks_tintColor':
            return {
                kind: 'looks.tintColor'
            };
        case 'motion_direction':
            return {
                kind: 'motion.direction'
            };
        case 'motion_xposition':
            return {
                kind: 'motion.x'
            };
        case 'motion_yposition':
            return {
                kind: 'motion.y'
            };

        case 'operator_add':
            return {
                kind: 'op.add',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_and':
            return {
                kind: 'op.and',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        case 'operator_contains':
            return {
                kind: 'op.contains',
                string: this.descendInputOfBlock(block, 'STRING1'),
                contains: this.descendInputOfBlock(block, 'STRING2')
            };
        case 'operator_divide':
            return {
                kind: 'op.divide',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_power':
            return {
                kind: 'op.power',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_expandableMath':
            // Desktop fork (section 274): built from the single blocks' nodes
            return this.descendExpandableMath(block);
        case 'control_expandableIfReturn': {
            // Desktop fork (section 281): nested single "if then else" reporters, the last "else" innermost; inputs
            // as the single block's (descendCoreInput)
            let node = this.descendCoreInput(block, 'ELSE');
            for (let i = ExpandableBlocks.readIfReturnPairs(block.mutation); i >= 1; i--) {
                node = {
                    kind: 'control.ifReturn',
                    condition: this.descendCoreInput(block, `BOOL${i}`),
                    yes: this.descendCoreInput(block, `TEXT${i}`),
                    no: node
                };
            }
            return node;
        }
        case 'operator_equals':
            return {
                kind: 'op.equals',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        // Desktop fork (section 275)
        case 'operator_strictEquals':
            return {
                kind: 'op.strictEquals',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        case 'operator_gt':
            return {
                kind: 'op.greater',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        case 'operator_join':
            return {
                kind: 'op.join',
                left: this.descendInputOfBlock(block, 'STRING1'),
                right: this.descendInputOfBlock(block, 'STRING2')
            };
        case "operators_expandablejoininputs":
        case "operator_expandablejoininputs":
            // Desktop fork (section 274): built from the single blocks' nodes
            return this.descendExpandableJoin(block);
        case 'operator_length':
            return {
                kind: 'op.length',
                string: this.descendInputOfBlock(block, 'STRING')
            };
        case 'operator_letter_of':
            return {
                kind: 'op.letterOf',
                letter: this.descendInputOfBlock(block, 'LETTER'),
                string: this.descendInputOfBlock(block, 'STRING')
            };
        case 'operator_lt':
            return {
                kind: 'op.less',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        case 'operator_mathop': {
            const value = this.descendInputOfBlock(block, 'NUM');
            const operator = block.fields.OPERATOR.value.toLowerCase();
            switch (operator) {
            case 'abs': return {
                kind: 'op.abs',
                value
            };
            case 'floor': return {
                kind: 'op.floor',
                value
            };
            case 'ceiling': return {
                kind: 'op.ceiling',
                value
            };
            case 'sign': return {
                kind: 'op.sign',
                value
            };
            case 'sqrt': return {
                kind: 'op.sqrt',
                value
            };
            case 'sin': return {
                kind: 'op.sin',
                value
            };
            case 'cos': return {
                kind: 'op.cos',
                value
            };
            case 'tan': return {
                kind: 'op.tan',
                value
            };
            case 'asin': return {
                kind: 'op.asin',
                value
            };
            case 'acos': return {
                kind: 'op.acos',
                value
            };
            case 'atan': return {
                kind: 'op.atan',
                value
            };
            case 'ln': return {
                kind: 'op.ln',
                value
            };
            case 'log': return {
                kind: 'op.log',
                value
            };
            case 'log2': return {
                kind: 'op.log2',
                value
            };
            case 'e ^': return {
                kind: 'op.e^',
                value
            };
            case '10 ^': return {
                kind: 'op.10^',
                value
            };
            default: return {
                kind: 'constant',
                value: 0
            };
            }
        }
        case 'operator_mod':
            return {
                kind: 'op.mod',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_multiply':
            return {
                kind: 'op.multiply',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_not':
            return {
                kind: 'op.not',
                operand: this.descendInputOfBlock(block, 'OPERAND')
            };
        case 'operator_or':
            return {
                kind: 'op.or',
                left: this.descendInputOfBlock(block, 'OPERAND1'),
                right: this.descendInputOfBlock(block, 'OPERAND2')
            };
        case 'operator_random': {
            const from = this.descendInputOfBlock(block, 'FROM');
            const to = this.descendInputOfBlock(block, 'TO');
            // If both values are known at compile time, we can do some optimizations.
            // TODO: move optimizations to jsgen?
            if (from.kind === 'constant' && to.kind === 'constant') {
                const sFrom = from.value;
                const sTo = to.value;
                const nFrom = Cast.toNumber(sFrom);
                const nTo = Cast.toNumber(sTo);
                // If both numbers are the same, random is unnecessary.
                // todo: this probably never happens so consider removing
                if (nFrom === nTo) {
                    return {
                        kind: 'constant',
                        value: nFrom
                    };
                }
                // If both are ints, hint this to the compiler
                if (Cast.isInt(sFrom) && Cast.isInt(sTo)) {
                    return {
                        kind: 'op.random',
                        low: nFrom <= nTo ? from : to,
                        high: nFrom <= nTo ? to : from,
                        useInts: true,
                        useFloats: false
                    };
                }
                // Otherwise hint that these are floats
                return {
                    kind: 'op.random',
                    low: nFrom <= nTo ? from : to,
                    high: nFrom <= nTo ? to : from,
                    useInts: false,
                    useFloats: true
                };
            } else if (from.kind === 'constant') {
                // If only one value is known at compile-time, we can still attempt some optimizations.
                if (!Cast.isInt(Cast.toNumber(from.value))) {
                    return {
                        kind: 'op.random',
                        low: from,
                        high: to,
                        useInts: false,
                        useFloats: true
                    };
                }
            } else if (to.kind === 'constant') {
                if (!Cast.isInt(Cast.toNumber(to.value))) {
                    return {
                        kind: 'op.random',
                        low: from,
                        high: to,
                        useInts: false,
                        useFloats: true
                    };
                }
            }
            // No optimizations possible
            return {
                kind: 'op.random',
                low: from,
                high: to,
                useInts: false,
                useFloats: false
            };
        }
        case 'operator_round':
            return {
                kind: 'op.round',
                value: this.descendInputOfBlock(block, 'NUM')
            };
        case 'operator_subtract':
            return {
                kind: 'op.subtract',
                left: this.descendInputOfBlock(block, 'NUM1'),
                right: this.descendInputOfBlock(block, 'NUM2')
            };
        case 'operator_expandableBool':
            // Desktop fork (section 274): built from the single blocks' nodes
            return this.descendExpandableBool(block);
        case 'operator_expandableCompare':
            return this.descendExpandableCompare(block);

        case 'sensing_answer':
            return {
                kind: 'sensing.answer'
            };
        case 'sensing_current':
            switch (block.fields.CURRENTMENU.value.toLowerCase()) {
            case 'year':
                return {
                    kind: 'sensing.year'
                };
            case 'month':
                return {
                    kind: 'sensing.month'
                };
            case 'date':
                return {
                    kind: 'sensing.date'
                };
            case 'dayofweek':
                return {
                    kind: 'sensing.dayofweek'
                };
            case 'hour':
                return {
                    kind: 'sensing.hour'
                };
            case 'minute':
                return {
                    kind: 'sensing.minute'
                };
            case 'second':
                return {
                    kind: 'sensing.second'
                };
            case 'timestamp':
                return {
                    kind: 'sensing.timestamp'
                };
            }

            return {
                kind: 'constant',
                value: 0
            };
        case 'sensing_distanceto':
            return {
                kind: 'sensing.distance',
                target: this.descendInputOfBlock(block, 'DISTANCETOMENU')
            };
        case 'sensing_keypressed':
            return {
                kind: 'keyboard.pressed',
                key: this.descendInputOfBlock(block, 'KEY_OPTION')
            };
        case 'sensing_mousedown':
            return {
                kind: 'mouse.down'
            };
        case 'sensing_mousex':
            return {
                kind: 'mouse.x'
            };
        case 'sensing_mousey':
            return {
                kind: 'mouse.y'
            };
        case 'sensing_of':
            return {
                kind: 'sensing.of',
                property: block.fields.PROPERTY.value,
                object: this.descendInputOfBlock(block, 'OBJECT')
            };
        case 'sensing_timer':
            this.usesTimer = true;
            return {
                kind: 'timer.get'
            };
        // Desktop fork (section 371)
        case 'sensing_deltatime':
            return {
                kind: 'sensing.deltatime'
            };
        case 'sensing_fps':
            return {
                kind: 'sensing.fps'
            };
        case 'sensing_touchingobject':
            return {
                kind: 'sensing.touching',
                object: this.descendInputOfBlock(block, 'TOUCHINGOBJECTMENU')
            };
        case 'operator_trueBoolean':
            return {
                kind: 'op.true'
            };
        case 'operator_falseBoolean':
            return {
                kind: 'op.false'
            };
        case 'operator_randomBoolean':
            return {
                kind: 'op.randbool'
            };

        case 'sound_sounds_menu':
            return {
                kind: 'constant',
                value: block.fields.SOUND_MENU.value
            };

        // used by the stacked version of this block to run as an input block 
        // despite there being a stacked version
        case 'procedures_call_return':
        case 'procedures_call': {
            // setting of yields will be handled later in the analysis phase
    
            const procedureCode = block.mutation.proccode;
            if (procedureCode === 'tw:debugger;') {
                return {
                    kind: 'tw.debugger'
                };
            }
            const paramNamesIdsAndDefaults = this.blocks.getProcedureParamNamesIdsAndDefaults(procedureCode);
            if (paramNamesIdsAndDefaults === null) {
                return {
                    kind: 'noop'
                };
            }
    
            const [paramNames, paramIds, paramDefaults] = paramNamesIdsAndDefaults;
    
            const addonBlock = this.runtime.getAddonBlock(procedureCode);
            if (addonBlock) {
                this.script.yields = true;
                const args = {};
                for (let i = 0; i < paramIds.length; i++) {
                    let value;
                    if (block.inputs[paramIds[i]] && block.inputs[paramIds[i]].block) {
                        value = this.descendInputOfBlock(block, paramIds[i]);
                    } else {
                        value = {
                            kind: 'constant',
                            value: paramDefaults[i]
                        };
                    }
                    args[paramNames[i]] = value;
                }
                return {
                    kind: 'addons.call',
                    code: procedureCode,
                    arguments: args,
                    blockId: block.id
                };
            }
    
            const definitionId = this.blocks.getProcedureDefinition(procedureCode);
            const definitionBlock = this.blocks.getBlock(definitionId);
            if (!definitionBlock) {
                return {
                    kind: 'noop'
                };
            }
            const innerDefinition = this.blocks.getBlock(definitionBlock.inputs.custom_block.block);
    
            let isWarp = this.script.isWarp;
            if (!isWarp) {
                if (innerDefinition && innerDefinition.mutation) {
                    const warp = innerDefinition.mutation.warp;
                    if (typeof warp === 'boolean') {
                        isWarp = warp;
                    } else if (typeof warp === 'string') {
                        isWarp = JSON.parse(warp);
                    }
                }
            }
    
            const variant = generateProcedureVariant(procedureCode, isWarp);
    
            if (!this.script.dependedProcedures.includes(variant)) {
                this.script.dependedProcedures.push(variant);
            }
    
            // Non-warp direct recursion yields.
            if (!this.script.isWarp) {
                if (procedureCode === this.script.procedureCode) {
                    this.script.yields = true;
                }
            }
    
            const args = [];
            for (let i = 0; i < paramIds.length; i++) {
                let value;
                if (block.inputs[paramIds[i]] && block.inputs[paramIds[i]].block) {
                    if (paramIds[i].startsWith("SUBSTACK")) {
                        value = this.descendSubstack(block, paramIds[i])
                    } else {
                        value = this.descendInputOfBlock(block, paramIds[i]);
                    }
                } else {
                    value = {
                        kind: 'constant',
                        value: paramDefaults[i]
                    };
                }
                args.push(value);
            }
    
            return {
                kind: 'procedures.call',
                code: procedureCode,
                variant,
                returns: true,
                arguments: args,
                type: JSON.parse(block.mutation.opType || '"string"')
            };
        }

        default: {
            const opcodeFunction = this.runtime.getOpcodeFunction(block.opcode);
            if (opcodeFunction) {
                // Desktop fork (section 138)
                const core = this.descendCoreInlineInput(block);
                if (core) return core;
                // Desktop fork (section 140)
                const expansion = this.descendExpansionInlineInput(block);
                if (expansion) return expansion;
                // Desktop fork (section 149)
                const data = this.descendDataInline(block, DATA_INLINE_INPUTS);
                if (data) return data;
                // Desktop fork (section 195)
                const nameSearch = this.descendNameSearchInline(block);
                if (nameSearch) return nameSearch;
                // Desktop fork (section 196)
                const searchParse = this.descendSearchParseInline(block, SEARCH_PARSE_INLINE_INPUTS);
                if (searchParse) return searchParse;
                // Desktop fork (section 198)
                const clonesVar = this.descendClonesVarInline(block, CLONES_VAR_INLINE_INPUTS);
                if (clonesVar) return clonesVar;
                // It might be a non-compiled primitive from a standard category
                if (compatBlocks.outputBlocks.includes(block.opcode)) {
                    return this.descendCompatLayer(block);
                }
                // It might be an extension block.
                const blockInfo = this.getBlockInfo(block.opcode);
                if (blockInfo) {
                    const type = blockInfo.info.blockType;
                    const args = this.descendCompatLayer(block);
                    args.block = block;
                    if (block.mutation) args.mutation = block.mutation;
                    if (type === BlockType.REPORTER || type === BlockType.BOOLEAN) {
                        return args;
                    }
                }
            }

            // Desktop fork (section 401): a block with a function but no compiler code calls its function, as the
            // interpreter did when the script fell back to it
            if (opcodeFunction) return this.descendCompatLayer(block);

            // It might be a menu.
            const inputs = Object.keys(block.inputs);
            const fields = Object.keys(block.fields);
            if (inputs.length === 0 && fields.length === 1) {
                return {
                    kind: 'constant',
                    value: block.fields[fields[0]].value
                };
            }

            // Desktop fork (section 401): an unknown or removed reporter is empty text (the script still compiles)
            log.warn(`IR: Unknown input: ${block.opcode}`, block);
            return {
                kind: 'constant',
                value: '',
                pmUnknown: true
            };
        }
        }
    }

    /**
     * PMDESKTOP_HOOKS (section 121): the usual IR of a stacked procedures_call, for runtime.pmProcedureCallIrHooks
     * (skips the hooks for this block only, so calls inside its inputs still reach them).
     * @param {*} block A procedures_call block (may be a changed copy).
     * @returns {Node} Compiled node for this block.
     */
    descendDefaultProcedureCall (block) {
        this._pmDefaultProcedureCall = block;
        return this.descendStackedBlock(block);
    }

    /**
     * Descend into a stacked block. (eg. "move ( ) steps")
     * @param {*} block The Scratch block to parse.
     * @private
     * @returns {Node} Compiled node for this block.
     */
    descendStackedBlock (block) {
        // check if we have extension ir for this opcode
        const extensionId = String(block.opcode).split('_')[0];
        const blockId = String(block.opcode).replace(extensionId + '_', '');
        if (IRGenerator.hasExtensionIr(extensionId) && IRGenerator.getExtensionIr(extensionId)[blockId]) {
            // this is an extension block that wants to be compiled
            const irFunc = IRGenerator.getExtensionIr(extensionId)[blockId];
            let irData = null;
            // make sure irFunc isnt broken
            try {
                irData = irFunc(this, block);
            } catch (err) {
                log.warn(extensionId + '_' + blockId, 'failed to create IR data;', err);
            }
            if (irData) {
                // check if it is this type, we dont want to descend an input as a stack
                if (irData.kind === 'stack') {
                    // set proper kind
                    irData.kind = extensionId + '.' + blockId;
                    return irData;
                }
            }
        }

        switch (block.opcode) {
        case 'your_mom':
            return {
                kind: 'your mom'
            };

        case 'argument_reporter_command': {
            // Desktop fork (section 237): a name saved as a number is text, as the interpreter's lookup sees it
            const name = String(block.fields.VALUE.value);
            const index = this.script.arguments.lastIndexOf(name);
            this.script.yields = true;
            return {
                kind: 'args.command',
                index: index
            };
        }

        case 'control_switch':
            return {
                kind: 'control.switch',
                test: this.descendInputOfBlock(block, 'CONDITION'),
                conditions: this.descendSubstack(block, 'SUBSTACK'),
                default: []
            };
        case 'control_switch_default':
            return {
                kind: 'control.switch',
                test: this.descendInputOfBlock(block, 'CONDITION'),
                conditions: this.descendSubstack(block, 'SUBSTACK1'),
                default: this.descendSubstack(block, 'SUBSTACK2')
            };
        case 'control_case_next':
            return {
                kind: 'control.case',
                condition: this.descendInputOfBlock(block, 'CONDITION'),
                code: this.descendSubstack(block, 'SUBSTACK'),
                runsNext: true
            };
        case 'control_case':
            return {
                kind: 'control.case',
                condition: this.descendInputOfBlock(block, 'CONDITION'),
                code: this.descendSubstack(block, 'SUBSTACK'),
                runsNext: false
            };
        case 'control_expandableSwitch':
            // Desktop fork (section 279): the single check / is / otherwise blocks' nodes
            return this.descendExpandableSwitch(block);
        case 'control_exitCase':
            return {
                kind: 'control.exitCase'
            };
        case 'control_exitLoop':
            return {
                kind: 'control.exitLoop',
                id: block.id
            };
        case 'control_continueLoop':
            return {
                kind: 'control.continueLoop',
                id: block.id
            };
        case 'control_all_at_once':
            // In Scratch 3, this block behaves like "if 1 = 1"
            // WE ARE IN PM NOW IT BEHAVES PROPERLY LESS GO
            return {
                kind: 'control.allAtOnce',
                condition: {
                    kind: 'constant',
                    value: true
                },
                code: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_create_clone_of':
            return {
                kind: 'control.createClone',
                target: this.descendInputOfBlock(block, 'CLONE_OPTION')
            };
        case 'control_delete_this_clone':
            // Desktop fork (section 253): no pause; in a custom block the script is left by a throw (JSGenerator.retire)
            if (this.runtime.pmNoPlainScripts) this.script.yields = true;
            return {
                kind: 'control.deleteClone'
            };
        case 'control_forever':
            this.analyzeLoop();
            return {
                kind: 'control.while',
                condition: {
                    kind: 'constant',
                    value: true
                },
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_for_each':
            this.analyzeLoop();
            return {
                kind: 'control.for',
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE),
                count: this.descendInputOfBlock(block, 'VALUE'),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_if':
            return {
                kind: 'control.if',
                condition: this.descendInputOfBlock(block, 'CONDITION'),
                whenTrue: this.descendSubstack(block, 'SUBSTACK'),
                whenFalse: []
            };
        case 'control_if_else':
            return {
                kind: 'control.if',
                condition: this.descendInputOfBlock(block, 'CONDITION'),
                whenTrue: this.descendSubstack(block, 'SUBSTACK'),
                whenFalse: this.descendSubstack(block, 'SUBSTACK2')
            };
        case 'control_expandableIf':
            // Desktop fork (section 274): nested if / else blocks
            return this.descendExpandableIf(block);
        case 'control_try_catch':
            return {
                kind: 'control.trycatch',
                try: this.descendSubstack(block, 'SUBSTACK'),
                catch: this.descendSubstack(block, 'SUBSTACK2')
            };
        case 'control_throw_error':
            return {
                kind: 'control.throwError',
                error: this.descendInputOfBlock(block, 'ERROR'),
                // Desktop fork (section 365): the editor puts the error's comment on this block
                id: block.id,
            };
        case 'control_repeat':
            this.analyzeLoop();
            return {
                kind: 'control.repeat',
                times: this.descendInputOfBlock(block, 'TIMES'),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_repeatForSeconds':
            this.analyzeLoop();
            return {
                kind: 'control.repeatForSeconds',
                times: this.descendInputOfBlock(block, 'TIMES'),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_repeat_until': {
            this.analyzeLoop();
            // Dirty hack: automatically enable warp timer for this block if it uses timer
            // This fixes project that do things like "repeat until timer > 0.5"
            this.usesTimer = false;
            const condition = this.descendInputOfBlock(block, 'CONDITION');
            const needsWarpTimer = this.usesTimer;
            if (needsWarpTimer) {
                this.script.yields = true;
            }
            return {
                kind: 'control.while',
                condition: {
                    kind: 'op.not',
                    operand: condition
                },
                do: this.descendSubstack(block, 'SUBSTACK'),
                warpTimer: needsWarpTimer
            };
        }
        case 'control_stop': {
            const level = block.fields.STOP_OPTION.value;
            if (level === 'all') {
                // Desktop fork (section 253): no pause, as "delete this clone" above
                if (this.runtime.pmNoPlainScripts) this.script.yields = true;
                return {
                    kind: 'control.stopAll'
                };
            } else if (level === 'other scripts in sprite' || level === 'other scripts in stage') {
                return {
                    kind: 'control.stopOthers'
                };
            } else if (level === 'this script') {
                return {
                    kind: 'control.stopScript'
                };
            }
            return {
                kind: 'noop'
            };
        }
        case 'control_wait':
            this.script.yields = true;
            return {
                kind: 'control.wait',
                seconds: this.descendInputOfBlock(block, 'DURATION')
            };
        case 'control_waittick':
            this.script.yields = true;
            return {
                kind: 'control.waitTick'
            };
        case 'control_wait_until':
            this.script.yields = true;
            return {
                kind: 'control.waitUntil',
                condition: this.descendInputOfBlock(block, 'CONDITION')
            };
        case 'control_waitsecondsoruntil':
            this.script.yields = true;
            return {
                kind: 'control.waitOrUntil',
                seconds: this.descendInputOfBlock(block, 'DURATION'),
                condition: this.descendInputOfBlock(block, 'CONDITION')
            };
        case 'control_while':
            this.analyzeLoop();
            return {
                kind: 'control.while',
                condition: this.descendInputOfBlock(block, 'CONDITION'),
                do: this.descendSubstack(block, 'SUBSTACK'),
                // We should consider analyzing this like we do for control_repeat_until
                warpTimer: false
            };
        case 'control_run_as_sprite':
            return {
                kind: 'control.runAsSprite',
                sprite: this.descendInputOfBlock(block, 'RUN_AS_OPTION'),
                substack: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'control_from_to':
            this.analyzeLoop();
            return {
                kind: 'control.fromTo',
                from: this.descendInputOfBlock(block, 'FROM'),
                to: this.descendInputOfBlock(block, 'TO'),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'data_addtolist':
            return {
                kind: 'list.add',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                item: this.descendInputOfBlock(block, 'ITEM')
            };
        case 'data_changevariableby': {
            const variable = this.descendVariable(block, 'VARIABLE', SCALAR_TYPE);
            return {
                kind: 'var.set',
                variable,
                value: {
                    kind: 'op.add',
                    left: {
                        kind: 'var.get',
                        variable
                    },
                    right: this.descendInputOfBlock(block, 'VALUE')
                }
            };
        }
        case 'data_deletealloflist':
            return {
                kind: 'list.deleteAll',
                list: this.descendVariable(block, 'LIST', LIST_TYPE)
            };
        case 'data_listforeachnum':
            this.analyzeLoop();
            return {
                kind: 'list.forEach',
                num: true,
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'data_listforeachitem':
            this.analyzeLoop();
            return {
                kind: 'list.forEach',
                num: false,
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE),
                do: this.descendSubstack(block, 'SUBSTACK')
            };
        case 'data_deleteoflist': {
            const index = this.descendInputOfBlock(block, 'INDEX');
            if (index.kind === 'constant' && index.value === 'all') {
                return {
                    kind: 'list.deleteAll',
                    list: this.descendVariable(block, 'LIST', LIST_TYPE)
                };
            }
            return {
                kind: 'list.delete',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                index: index
            };
        }
        case 'data_shiftlist': {
            return {
                kind: 'list.shift',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                index: this.descendInputOfBlock(block, 'INDEX')
            };
        }
        case 'data_hidelist':
            return {
                kind: 'list.hide',
                list: this.descendVariable(block, 'LIST', LIST_TYPE)
            };
        case 'data_hidevariable':
            return {
                kind: 'var.hide',
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE)
            };
        case 'data_insertatlist':
            return {
                kind: 'list.insert',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                index: this.descendInputOfBlock(block, 'INDEX'),
                item: this.descendInputOfBlock(block, 'ITEM')
            };
        case 'data_replaceitemoflist':
            return {
                kind: 'list.replace',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                index: this.descendInputOfBlock(block, 'INDEX'),
                item: this.descendInputOfBlock(block, 'ITEM')
            };
        case 'data_setvariableto':
            return {
                kind: 'var.set',
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE),
                value: this.descendInputOfBlock(block, 'VALUE')
            };
        case 'data_showlist':
            return {
                kind: 'list.show',
                list: this.descendVariable(block, 'LIST', LIST_TYPE)
            };
        case 'data_showvariable':
            return {
                kind: 'var.show',
                variable: this.descendVariable(block, 'VARIABLE', SCALAR_TYPE)
            };
        case 'data_filterlist':
            return {
                kind: 'list.filter',
                list: this.descendVariable(block, 'LIST', LIST_TYPE),
                bool: this.descendInputOfBlock(block, 'BOOL')
            };

        case 'event_broadcast':
            return {
                kind: 'event.broadcast',
                broadcast: this.descendInputOfBlock(block, 'BROADCAST_INPUT')
            };
        case 'event_broadcastandwait':
            this.script.yields = true;
            return {
                kind: 'event.broadcastAndWait',
                broadcast: this.descendInputOfBlock(block, 'BROADCAST_INPUT')
            };

        case 'looks_changeeffectby':
            return {
                kind: 'looks.changeEffect',
                effect: block.fields.EFFECT.value.toLowerCase(),
                value: this.descendInputOfBlock(block, 'CHANGE')
            };
        case 'looks_changesizeby':
            return {
                kind: 'looks.changeSize',
                size: this.descendInputOfBlock(block, 'CHANGE')
            };
        case 'looks_cleargraphiceffects':
            return {
                kind: 'looks.clearEffects'
            };
        case 'looks_goforwardbackwardlayers':
            if (block.fields.FORWARD_BACKWARD.value === 'forward') {
                return {
                    kind: 'looks.forwardLayers',
                    layers: this.descendInputOfBlock(block, 'NUM')
                };
            }
            return {
                kind: 'looks.backwardLayers',
                layers: this.descendInputOfBlock(block, 'NUM')
            };
        case 'looks_goTargetLayer':
            if (block.fields.FORWARD_BACKWARD.value === 'infront') {
                return {
                    kind: 'looks.targetFront',
                    layers: this.descendInputOfBlock(block, 'VISIBLE_OPTION')
                };
            }
            return {
                kind: 'looks.targetBack',
                layers: this.descendInputOfBlock(block, 'VISIBLE_OPTION')
            };
        case 'looks_gotofrontback':
            if (block.fields.FRONT_BACK.value === 'front') {
                return {
                    kind: 'looks.goToFront'
                };
            }
            return {
                kind: 'looks.goToBack'
            };
        case 'looks_hide':
            return {
                kind: 'looks.hide'
            };
        case 'looks_nextbackdrop':
            return {
                kind: 'looks.nextBackdrop'
            };
        case 'looks_nextcostume':
            return {
                kind: 'looks.nextCostume'
            };
        case 'looks_seteffectto':
            return {
                kind: 'looks.setEffect',
                effect: block.fields.EFFECT.value.toLowerCase(),
                value: this.descendInputOfBlock(block, 'VALUE')
            };
        case 'looks_setsizeto':
            return {
                kind: 'looks.setSize',
                size: this.descendInputOfBlock(block, 'SIZE')
            };
        case "looks_setFont": 
            return {
                kind: 'looks.setFont',
                font: this.descendInputOfBlock(block, 'font'),
                size: this.descendInputOfBlock(block, 'size')
            };
        case "looks_setColor": 
            return {
                kind: 'looks.setColor',
                prop: block.fields.prop.value,
                color: this.descendInputOfBlock(block, 'color')
            };
        case "looks_setTintColor":
            return {
                kind: 'looks.setTintColor',
                color: this.descendInputOfBlock(block, 'color')
            };
        case "looks_setShape": 
            return {
                kind: 'looks.setShape',
                prop: block.fields.prop.value,
                value: this.descendInputOfBlock(block, 'color')
            };
        case 'looks_show':
            return {
                kind: 'looks.show'
            };
        case 'looks_switchbackdropto':
            return {
                kind: 'looks.switchBackdrop',
                backdrop: this.descendInputOfBlock(block, 'BACKDROP')
            };
        case 'looks_switchcostumeto':
            return {
                kind: 'looks.switchCostume',
                costume: this.descendInputOfBlock(block, 'COSTUME')
            };

        case 'motion_changexby':
            return {
                kind: 'motion.changeX',
                dx: this.descendInputOfBlock(block, 'DX')
            };
        case 'motion_changeyby':
            return {
                kind: 'motion.changeY',
                dy: this.descendInputOfBlock(block, 'DY')
            };
        case 'motion_gotoxy':
            return {
                kind: 'motion.setXY',
                x: this.descendInputOfBlock(block, 'X'),
                y: this.descendInputOfBlock(block, 'Y')
            };
        case 'motion_ifonedgebounce':
            return {
                kind: 'motion.ifOnEdgeBounce'
            };
        case 'motion_movesteps':
            return {
                kind: 'motion.step',
                steps: this.descendInputOfBlock(block, 'STEPS')
            };
        case 'motion_pointindirection':
            return {
                kind: 'motion.setDirection',
                direction: this.descendInputOfBlock(block, 'DIRECTION')
            };
        case 'motion_setrotationstyle':
            return {
                kind: 'motion.setRotationStyle',
                style: block.fields.STYLE.value
            };
        case 'motion_setx':
            return {
                kind: 'motion.setX',
                x: this.descendInputOfBlock(block, 'X')
            };
        case 'motion_sety':
            return {
                kind: 'motion.setY',
                y: this.descendInputOfBlock(block, 'Y')
            };
        case 'motion_turnleft':
            return {
                kind: 'motion.setDirection',
                direction: {
                    kind: 'op.subtract',
                    left: {
                        kind: 'motion.direction'
                    },
                    right: this.descendInputOfBlock(block, 'DEGREES')
                }
            };
        case 'motion_turnright':
            return {
                kind: 'motion.setDirection',
                direction: {
                    kind: 'op.add',
                    left: {
                        kind: 'motion.direction'
                    },
                    right: this.descendInputOfBlock(block, 'DEGREES')
                }
            };

        case 'pen_clear':
            return {
                kind: 'pen.clear'
            };
        case 'pen_changePenColorParamBy':
            return {
                kind: 'pen.changeParam',
                param: {kind: 'constant', value: block.fields.COLOR_PARAM ? block.fields.COLOR_PARAM.value : ''}, // Desktop fork (section 265): a fixed menu (field)
                value: this.descendInputOfBlock(block, 'VALUE')
            };
        case 'pen_penDown':
            return {
                kind: 'pen.down'
            };
        case 'pen_penUp':
            return {
                kind: 'pen.up'
            };
        case 'pen_setPenColorParamTo':
            return {
                kind: 'pen.setParam',
                param: {kind: 'constant', value: block.fields.COLOR_PARAM ? block.fields.COLOR_PARAM.value : ''}, // Desktop fork (section 265): a fixed menu (field)
                value: this.descendInputOfBlock(block, 'VALUE')
            };
        case 'pen_setPenColorToColor':
            return {
                kind: 'pen.setColor',
                color: this.descendInputOfBlock(block, 'COLOR')
            };
        case 'pen_setPenSizeTo':
            return {
                kind: 'pen.setSize',
                size: this.descendInputOfBlock(block, 'SIZE')
            };
        case 'pen_changePenSizeBy':
            return {
                kind: 'pen.changeSize',
                size: this.descendInputOfBlock(block, 'SIZE')
            };
        case 'pen_stamp':
            return {
                kind: 'pen.stamp'
            };
        case 'procedures_return': {
            const topBlock = this.getBlockById(this.thread.topBlock);
            return {
                kind: 'procedures.return',
                return: this.descendInputOfBlock(block, 'return'),
                isDefineClicked: topBlock && this.thread.topBlock === this.script.topBlockId && (topBlock.opcode === "procedures_return" || topBlock.opcode.startsWith("procedures_definition"))
            };
        }
        case 'procedures_set': 
            return {
                kind: 'procedures.set',
                param: this.descendInputOfBlock(block, "PARAM"),
                val: this.descendInputOfBlock(block, "VALUE")
            };
        case 'procedures_call': {
            // PMDESKTOP_HOOKS (section 121): an extension may compile the call itself
            const callHooks = this.runtime.pmProcedureCallIrHooks;
            if (callHooks.length && block !== this._pmDefaultProcedureCall) {
                for (let i = 0; i < callHooks.length; i++) {
                    const node = callHooks[i](this, block);
                    if (node) return node;
                }
            }
            this._pmDefaultProcedureCall = null;
            // setting of yields will be handled later in the analysis phase
            // patches output previewing
            if (block.mutation.returns === 'true') {
                const Block = Clone.simple(block);
                Block.opcode = 'procedures_call_return';
                return this.descendStackedBlock(Block);
            }

            const procedureCode = block.mutation.proccode;
            if (procedureCode === 'tw:debugger;') {
                return {
                    kind: 'tw.debugger'
                };
            }
            const paramNamesIdsAndDefaults = this.blocks.getProcedureParamNamesIdsAndDefaults(procedureCode);
            if (paramNamesIdsAndDefaults === null) {
                return {
                    kind: 'noop'
                };
            }

            const [paramNames, paramIds, paramDefaults] = paramNamesIdsAndDefaults;

            const addonBlock = this.runtime.getAddonBlock(procedureCode);
            if (addonBlock) {
                this.script.yields = true;
                const args = {};
                for (let i = 0; i < paramIds.length; i++) {
                    let value;
                    if (block.inputs[paramIds[i]] && block.inputs[paramIds[i]].block) {
                        value = this.descendInputOfBlock(block, paramIds[i]);
                    } else {
                        value = {
                            kind: 'constant',
                            value: paramDefaults[i]
                        };
                    }
                    args[paramNames[i]] = value;
                }
                return {
                    kind: 'addons.call',
                    code: procedureCode,
                    arguments: args,
                    blockId: block.id
                };
            }

            const definitionId = this.blocks.getProcedureDefinition(procedureCode);
            const definitionBlock = this.blocks.getBlock(definitionId);
            if (!definitionBlock) {
                return {
                    kind: 'noop'
                };
            }
            const innerDefinition = this.blocks.getBlock(definitionBlock.inputs.custom_block.block);

            let isWarp = this.script.isWarp;
            if (!isWarp) {
                if (innerDefinition && innerDefinition.mutation) {
                    const warp = innerDefinition.mutation.warp;
                    if (typeof warp === 'boolean') {
                        isWarp = warp;
                    } else if (typeof warp === 'string') {
                        isWarp = JSON.parse(warp);
                    }
                }
            }

            const variant = generateProcedureVariant(procedureCode, isWarp);

            if (!this.script.dependedProcedures.includes(variant)) {
                this.script.dependedProcedures.push(variant);
            }

            // Non-warp direct recursion yields.
            if (!this.script.isWarp) {
                if (procedureCode === this.script.procedureCode) {
                    this.script.yields = true;
                }
            }

            const args = [];
            for (let i = 0; i < paramIds.length; i++) {
                let value;
                if (block.inputs[paramIds[i]] && block.inputs[paramIds[i]].block) {
                    if (paramIds[i].startsWith("SUBSTACK")) {
                        value = this.descendSubstack(block, paramIds[i])
                    } else {
                        value = this.descendInputOfBlock(block, paramIds[i]);
                    }
                } else {
                    value = {
                        kind: 'constant',
                        value: paramDefaults[i]
                    };
                }
                args.push(value);
            }

            return {
                kind: 'procedures.call',
                code: procedureCode,
                variant,
                returns: false,
                arguments: args,
                type: JSON.parse(block.mutation.optype || '"statement"')
            };
        }

        case 'sensing_set_of':
            return {
                kind: 'sensing.set.of',
                property: block.fields.PROPERTY.value,
                object: this.descendInputOfBlock(block, 'OBJECT'),
                value: this.descendInputOfBlock(block, 'VALUE')
            };
        case 'sensing_resettimer':
            return {
                kind: 'timer.reset'
            };

            /*
            can someone set up the jsgen for these, i dont want to rn
            case "sensing_regextest":
                return {
                    kind: "sensing.regextest",
                    regex: this.descendInputOfBlock(block, 'reg'),
                    text: this.descendInputOfBlock(block, 'text')
                }
            case "sensing_thing_is_number":
                return {
                    kind: "sensing.thing.is.number",
                    text: this.descendInputOfBlock(block, 'TEXT1')
                }
            case "sensing_mobile":
                return {
                    kind: "sensing.mobile",
                }
            case "sensing_thing_is_text":
                return {
                    kind: "sensing.thing.is.text",
                    text: this.descendInputOfBlock(block, 'TEXT1')
                }
            case "sensing_getspritewithattrib":
                return {
                    kind: "sensing.getspritewithattrib",
                    variable: this.descendInputOfBlock(block, 'var'),
                    value: this.descendInputOfBlock(block, 'val')
                }

            case "operator_regexmatch":
                return {
                    kind: "operator.regexmatch",
                    regex: this.descendInputOfBlock(block, 'reg'),
                    text: this.descendInputOfBlock(block, 'text')
                }
            case "operator_replaceAll":
                return {
                    kind: "operator.replaceAll",
                    text: this.descendInputOfBlock(block, 'term'),
                    with: this.descendInputOfBlock(block, 'res'),
                    in: this.descendInputOfBlock(block, 'text')
                }
            case "operator_getLettersFromIndexToIndexInTextFixed":
            case "operator_getLettersFromIndexToIndexInText":
                return {
                    kind: "operator.getLettersFromIndexToIndexInText",
                    from: this.descendInputOfBlock(block, 'INDEX1'),
                    to: this.descendInputOfBlock(block, 'INDEX2'),
                    ammount: this.descendInputOfBlock(block, 'TEXT')
                }
            case "operator_readLineInMultilineText":
                return {
                    kind: "operator.readLineInMultilineText",
                    line: this.descendInputOfBlock(block, 'LINE'),
                    text: this.descendInputOfBlock(block, 'TEXT')
                }
            case "operator_newLine":
                return {
                    kind: "operator.newLine",
                }
            case "operator_stringify":
                return {
                    kind: "operator.stringify",
                    pass: this.descendInputOfBlock(block, 'ONE')
                }
            case "operator_lerpFunc":
                return {
                    kind: "operator.lerpFunc",
                    from: this.descendInputOfBlock(block, 'ONE'),
                    to: this.descendInputOfBlock(block, 'TWO'),
                    ammount: this.descendInputOfBlock(block, 'AMOUNT')
                }
            case "operator_advMath":
                return {
                    kind: "operator.advMath",
                    num1: this.descendInputOfBlock(block, 'ONE'),
                    num2: this.descendInputOfBlock(block, 'TWO'),
                    op: block.fields.OPTION.value
                }
            case "operator_constrainnumber":
                return {
                    kind: "operator.constrainnumber",
                    number: this.descendInputOfBlock(block, 'inp'),
                    min: this.descendInputOfBlock(block, 'min'),
                    max: this.descendInputOfBlock(block, 'max')
                }
            case "operator_trueBoolean":
                return {
                    kind: "operator.trueBoolean",
                }
            case "operator_falseBoolean":
                return {
                    kind: "operator.falseBoolean",
                }
            case "operator_randomBoolean":
                return {
                    kind: "operator.randomBoolean",
                }
            case "operator_indexOfTextInText":
                return {
                    kind: "operator.indexOfTextInText",
                    check: this.descendInputOfBlock(block, 'TEXT1'),
                    text: this.descendInputOfBlock(block, 'TEXT2')
                }

            case "event_whenanything":
                return {
                    kind: "event.whenanything",
                }
            case "event_always":
                return {
                    kind: "event.always",
                    event: this.descendInputOfBlock(block, 'ANYTHING')
                }

            case "control_backToGreenFlag":
                return {
                    kind: "control.backToGreenFlag",
                }
            case "control_if_return_else_return":
                return {
                    kind: "control.if.return.else.return",
                    if: this.descendInputOfBlock(block, 'boolean'),
                    true: this.descendInputOfBlock(block, 'TEXT1'),
                    false: this.descendInputOfBlock(block, 'TEXT2'),
                }
            all the names so you dont have to get them 
            sensing.regextest
            sensing.thing.is.number
            sensing.mobile
            sensing.thing.is.text
            sensing.getspritewithattrib

            operator.regexmatch
            operator.replaceAll
            operator.getLettersFromIndexToIndexInText
            operator.readLineInMultilineText
            operator.newLine
            operator.stringify
            operator.lerpFunc
            operator.advMath
            operator.constrainnumber
            operator.trueBoolean
            operator.falseBoolean
            operator.randomBoolean
            operator.indexOfTextInText

            event.whenanything
            event.always

            control.backToGreenFlag
            control.if.return.else.return
            */

        default: {
            const opcodeFunction = this.runtime.getOpcodeFunction(block.opcode);
            if (opcodeFunction) {
                // Desktop fork (section 138)
                const core = this.descendCoreInlineStack(block);
                if (core) return core;
                // Desktop fork (section 140)
                const expansion = this.descendExpansionInlineStack(block);
                if (expansion) return expansion;
                // Desktop fork (section 149)
                const data = this.descendDataInline(block, DATA_INLINE_STACKS);
                if (data) return data;
                // Desktop fork (section 196)
                const searchParse = this.descendSearchParseInline(block, SEARCH_PARSE_INLINE_STACKS);
                if (searchParse) return searchParse;
                // Desktop fork (section 198)
                const clonesVar = this.descendClonesVarInline(block, CLONES_VAR_INLINE_STACKS);
                if (clonesVar) return clonesVar;
                // It might be a non-compiled primitive from a standard category
                if (compatBlocks.statementBlocks.includes(block.opcode)) {
                    return this.descendCompatLayer(block);
                }
                // It might be an extension block.
                const blockInfo = this.getBlockInfo(block.opcode);
                if (blockInfo) {
                    const type = blockInfo.info.blockType;
                    const args = this.descendCompatLayer(block, blockInfo.info);
                    args.block = block;
                    if (block.mutation) args.mutation = block.mutation;
                    if (type === BlockType.COMMAND || type === BlockType.CONDITIONAL || type === BlockType.LOOP) {
                        return args;
                    }
                }
            }

            // When this thread was triggered by a stack click, attempt to compile as an input.
            // TODO: perhaps this should be moved to generate()?
            if (this.thread.stackClick) {
                try {
                    const inputNode = this.descendInput(block);
                    // (section 401: an unknown block clicked shows no value; it does nothing below)
                    if (inputNode.pmUnknown) throw new Error('unknown');
                    return {
                        kind: 'visualReport',
                        input: inputNode
                    };
                } catch (e) {
                    // Ignore
                }
            }

            // Desktop fork (section 401): a block with a function but no compiler code calls its function, as the
            // interpreter did when the script fell back to it; an unknown or removed block does nothing
            if (opcodeFunction) return this.descendCompatLayer(block);
            log.warn(`IR: Unknown stacked block: ${block.opcode}`, block);
            return {
                kind: 'noop'
            };
        }
        }
    }

    /**
     * Descend into a stack of blocks (eg. the blocks contained within an "if" block)
     * @param {*} parentBlock The parent Scratch block that contains the stack to parse.
     * @param {*} substackName The name of the stack to descend into.
     * @private
     * @returns {Node[]} List of stacked block nodes.
     */
    descendSubstack (parentBlock, substackName) {
        const input = parentBlock.inputs[substackName];
        if (!input) {
            return [];
        }
        const stackId = input.block;
        return this.walkStack(stackId);
    }

    /**
     * Descend into and walk the siblings of a stack.
     * @param {string} startingBlockId The ID of the first block of a stack.
     * @private
     * @returns {Node[]} List of stacked block nodes.
     */
    walkStack (startingBlockId) {
        const result = [];
        let blockId = startingBlockId;

        while (blockId !== null) {
            const block = this.getBlockById(blockId);
            if (!block) {
                break;
            }

            const node = this.descendStackedBlock(block);
            result.push(node);

            blockId = block.next;
        }

        return result;
    }

    /**
     * Descend into a variable.
     * @param {*} block The block that has the variable.
     * @param {string} fieldName The name of the field that the variable is stored in.
     * @param {''|'list'} type Variable type, '' for scalar and 'list' for list.
     * @private
     * @returns {*} A parsed variable object.
     */
    descendVariable (block, fieldName, type) {
        const variable = block.fields[fieldName];
        const id = variable.id;

        if (this.variableCache.hasOwnProperty(id)) {
            return this.variableCache[id];
        }

        const data = this._descendVariable(id, variable.value, type);
        this.variableCache[id] = data;
        return data;
    }

    /**
     * @param {string} id The ID of the variable.
     * @param {string} name The name of the variable.
     * @param {''|'list'} type The variable type.
     * @private
     * @returns {*} A parsed variable object.
     */
    _descendVariable (id, name, type) {
        const target = this.target;
        const stage = this.stage;

        // Look for by ID in target...
        if (target.variables.hasOwnProperty(id)) {
            return createVariableData('target', target.variables[id]);
        }

        // Look for by ID in stage...
        if (!target.isStage) {
            if (stage && stage.variables.hasOwnProperty(id)) {
                return createVariableData('stage', stage.variables[id]);
            }
        }

        // Look for by name and type in target...
        for (const varId in target.variables) {
            if (target.variables.hasOwnProperty(varId)) {
                const currVar = target.variables[varId];
                if (currVar.name === name && currVar.type === type) {
                    return createVariableData('target', currVar);
                }
            }
        }

        // Look for by name and type in stage...
        if (!target.isStage && stage) {
            for (const varId in stage.variables) {
                if (stage.variables.hasOwnProperty(varId)) {
                    const currVar = stage.variables[varId];
                    if (currVar.name === name && currVar.type === type) {
                        return createVariableData('stage', currVar);
                    }
                }
            }
        }

        // Create it locally...
        const newVariable = this.runtime.newVariableInstance(type, id, name, false);
        target.variables[id] = newVariable;
        // Desktop fork (section 149): (also for the clones below)
        this.runtime.pmVarNamesVersion++;

        if (target.sprite) {
            // Create the variable in all instances of this sprite.
            // This is necessary because the script cache is shared between clones.
            // sprite.clones has all instances of this sprite including the original and all clones
            for (const clone of target.sprite.clones) {
                if (!clone.variables.hasOwnProperty(id)) {
                    // Desktop fork (section 226): same class as the original's variable
                    clone.variables[id] = this.runtime.newVariableCopy(newVariable, type, id, name, false);
                }
            }
        }

        return createVariableData('target', newVariable);
    }

    /**
     * Desktop fork (section 274): the inputs of a modular operator block, NAME1 to NAMEn.
     * @param {Block} block The block.
     * @param {string} prefix The inputs' name without the number.
     * @returns {Array<Node>} The inputs' nodes, in order.
     */
    descendExpandableInputs (block, prefix) {
        const nodes = [];
        const count = ExpandableBlocks.readCount(block.mutation);
        for (let i = 1; i <= count; i++) nodes.push(this.descendInputOfBlock(block, prefix + i));
        return nodes;
    }

    /**
     * Desktop fork (section 274): the modular "+ - * / ^" block as nested add / subtract / multiply / divide / power
     * nodes, in the usual order of operations, so it is compiled exactly like the single blocks.
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableMath (block) {
        const operands = this.descendExpandableInputs(block, 'NUM');
        if (operands.length === 0) return {kind: 'constant', value: 0};
        // one input: its value as a number, like "( ) + 0"
        if (operands.length === 1) return {kind: 'op.add', left: operands[0], right: {kind: 'constant', value: 0}};
        const kinds = {
            '+': 'op.add', '-': 'op.subtract', '*': 'op.multiply', '/': 'op.divide', '%': 'op.mod', '^': 'op.power'
        };
        const operators = ExpandableBlocks.readOperators(block.mutation, operands.length, '+');
        return ExpandableBlocks.nestMath(operands, operators, (operator, left, right) => ({
            kind: kinds[operator], left, right
        }));
    }

    /**
     * Desktop fork (section 274): the modular join block as nested join nodes.
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableJoin (block) {
        const operands = this.descendExpandableInputs(block, 'INPUT');
        if (operands.length === 0) return {kind: 'constant', value: ''};
        let node = operands.length === 1 ?
            {kind: 'op.join', left: operands[0], right: {kind: 'constant', value: ''}} :
            operands[0];
        for (let i = 1; i < operands.length; i++) node = {kind: 'op.join', left: node, right: operands[i]};
        return node;
    }

    /**
     * Desktop fork (section 274): the modular and / or / xor / nand / nor / xnor block as nested nodes of the single
     * blocks (xor before and before or; the same negated operator throughout negates the whole chain once).
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableBool (block) {
        const operands = this.descendExpandableInputs(block, 'BOOL');
        if (operands.length === 0) return {kind: 'constant', value: false};
        if (operands.length === 1) return {kind: 'op.not', operand: {kind: 'op.not', operand: operands[0]}};
        const kinds = {a: 'op.and', o: 'op.or', x: 'op.xor', n: 'op.nand', N: 'op.nor', X: 'op.xnor'};
        const operators = ExpandableBlocks.readOperators(block.mutation, operands.length, 'a');
        return ExpandableBlocks.nestBool(operands, operators,
            (operator, left, right) => ({kind: kinds[operator], left, right}),
            operand => ({kind: 'op.not', operand}));
    }

    /**
     * Desktop fork (section 274): the modular comparison block ("a < b < c" is "a < b and b < c") with the single
     * comparison blocks' nodes (Scratch's comparison rules; "===" is the single "===" block, section 275).
     * An input between two comparisons is worked out for both, as before.
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableCompare (block) {
        const count = ExpandableBlocks.readCount(block.mutation);
        if (count < 2) return {kind: 'constant', value: true};
        const operators = ExpandableBlocks.readCompareOperators(block.mutation, count);
        const not = operand => ({kind: 'op.not', operand});
        let node = null;
        for (let i = 1; i < count; i++) {
            const left = this.descendInputOfBlock(block, 'INPUT' + i);
            const right = this.descendInputOfBlock(block, 'INPUT' + (i + 1));
            let compare;
            switch (operators[i - 1]) {
            case 'M': compare = not({kind: 'op.less', left, right}); break;
            case 'l': compare = {kind: 'op.less', left, right}; break;
            case 'L': compare = not({kind: 'op.greater', left, right}); break;
            case 'e': compare = {kind: 'op.equals', left, right}; break;
            case 'n': compare = not({kind: 'op.equals', left, right}); break;
            case 'E': compare = {kind: 'op.strictEquals', left, right}; break;
            default: compare = {kind: 'op.greater', left, right};
            }
            node = node ? {kind: 'op.and', left: node, right: compare} : compare;
        }
        return node;
    }

    /**
     * Desktop fork (section 274): the modular if / else if / else block as nested if-else nodes.
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableIf (block) {
        const branchCount = Math.max(1, Number(block.mutation && block.mutation.branches) || 1);
        const hasElse = block.mutation && block.mutation['ends-in-else'] === 'true' && branchCount > 1;
        const conditions = branchCount - (hasElse ? 1 : 0);
        let whenFalse = hasElse ? this.descendSubstack(block, 'SUBSTACK' + branchCount) : [];
        for (let i = conditions; i >= 1; i--) {
            whenFalse = [{
                kind: 'control.if',
                condition: this.descendInputOfBlock(block, 'BOOL' + i),
                whenTrue: this.descendSubstack(block, 'SUBSTACK' + i),
                whenFalse
            }];
        }
        return whenFalse[0];
    }

    /**
     * Desktop fork (section 279): the modular "check" block as the nodes of the single blocks: a "check" (with
     * "otherwise") holding one "is" per branch. A branch set to "is, also run next" keeps its blocks and goes on
     * into the branch below it.
     * @param {Block} block The block.
     * @returns {Node} The node.
     */
    descendExpandableSwitch (block) {
        const {cases, hasElse, runsNext} = ExpandableBlocks.readSwitch(block.mutation);
        const conditions = [];
        for (let i = 1; i <= cases; i++) {
            conditions.push({
                kind: 'control.case',
                condition: this.descendInputOfBlock(block, 'CASE' + i),
                code: this.descendSubstack(block, 'SUBSTACK' + i),
                runsNext: runsNext[i - 1]
            });
        }
        return {
            kind: 'control.switch',
            test: this.descendInputOfBlock(block, 'CONDITION'),
            conditions,
            default: hasElse ? this.descendSubstack(block, 'SUBSTACK' + (cases + 1)) : []
        };
    }

    /**
     * Desktop fork (section 138): an input of a core block compiled by descendCoreInlineInput / Stack. An empty or
     * missing input is undefined, the value the block's function gets from the interpreter and from the
     * compatibility layer (descendInputOfBlock's null would be turned into "null" by text blocks).
     * @param {Block} block The block.
     * @param {string} name The input's name.
     * @returns {Node} The input's node.
     */
    descendCoreInput (block, name) {
        const input = block.inputs[name];
        const inputBlock = input && input.block ? this.getBlockById(input.block) : null;
        if (!inputBlock) return {kind: 'constant', value: undefined};
        return this.descendInput(inputBlock);
    }

    /**
     * Desktop fork (section 138): core reporters and Booleans that have no compiler code of their own and never
     * wait, yield, start or stop scripts or need the page get their own nodes instead of the compatibility layer;
     * jsgen.js writes code that does exactly what the block's function (src/blocks) does with the values it gets.
     * Inputs are given in the order the block has them, which is the order they are worked out in.
     * Menu values the block's function does not know keep the compatibility layer (the answer is the same).
     * runtime.pmNoCoreInline = true puts all of them back on the compatibility layer (tests only).
     * @param {Block} block The block.
     * @returns {Node|null} The node, or null when the block keeps the compatibility layer.
     */
    descendCoreInlineInput (block) {
        if (this.runtime.pmNoCoreInline || !this.coreInputsInOrder(block, this.coreInlineInputNode)) return null;
        return this.coreInlineInputNode(block, name => this.descendCoreInput(block, name));
    }

    /**
     * Desktop fork (section 138): whether the compiled code works out the block's inputs in the order the
     * interpreter and the compatibility layer do (the order they are stored in, normally the block's own) and
     * no other input holds a block (they would work it out too). Matters only for inputs that change something
     * (pick random, custom reporters), but such a block keeps the compatibility layer in any case.
     * @param {Block} block The block.
     * @param {Function} makeNode coreInlineInputNode or coreInlineStackNode.
     * @returns {boolean} true if the inline code may be used.
     */
    coreInputsInOrder (block, makeNode) {
        const used = [];
        makeNode.call(this, block, name => {
            used.push(name);
            return {kind: 'constant', value: undefined};
        });
        let next = 0;
        for (const name of Object.keys(block.inputs)) {
            if (used.indexOf(name) === -1) {
                const input = block.inputs[name];
                if (input && input.block && input.block !== input.shadow) return false;
                continue;
            }
            while (next < used.length && !Object.prototype.hasOwnProperty.call(block.inputs, used[next])) next++;
            if (used[next] !== name) return false;
            next++;
        }
        return true;
    }

    /**
     * Desktop fork (section 138): the node of descendCoreInlineInput.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when the block keeps the compatibility layer.
     */
    coreInlineInputNode (block, input) {
        const field = name => (block.fields[name] ? block.fields[name].value : undefined);
        switch (block.opcode) {
        case 'operator_notequal':
            return {kind: 'op.not', operand: {kind: 'op.equals', left: input('OPERAND1'), right: input('OPERAND2')}};
        case 'operator_ltorequal':
            return {kind: 'op.not', operand: {kind: 'op.greater', left: input('OPERAND1'), right: input('OPERAND2')}};
        case 'operator_gtorequal':
            return {kind: 'op.not', operand: {kind: 'op.less', left: input('OPERAND1'), right: input('OPERAND2')}};
        case 'operator_nand':
        case 'operator_nor':
        case 'operator_xor':
        case 'operator_xnor':
            return {kind: `op.${block.opcode.slice(9)}`, left: input('OPERAND1'), right: input('OPERAND2')};
        case 'operator_constrainnumber':
            return {kind: 'op.constrain', value: input('inp'), min: input('min'), max: input('max')};
        case 'operator_lerpFunc':
            return {kind: 'op.lerp', from: input('ONE'), to: input('TWO'), amount: input('AMOUNT')};
        case 'operator_advMathExpanded': {
            const option = String(field('OPTION'));
            if (option !== 'root' && option !== 'log') return null;
            return {kind: 'op.advMath', option, one: input('ONE'), two: input('TWO'), three: input('THREE')};
        }
        // (section 291: their value from the shared definition)
        case 'operator_newLine':
        case 'operator_tabCharacter':
            return {kind: 'constant', value: SharedBlocks.value(block.opcode)};
        case 'operator_stringify':
            return {kind: 'op.stringify', value: input('ONE')};
        case 'operator_boolify':
            return {kind: 'op.boolify', value: input('ONE')};
        case 'operator_toUpperLowerCase': {
            const option = field('OPTION');
            if (option !== 'upper' && option !== 'lower') return null;
            return {kind: 'op.toCase', upper: option === 'upper', text: input('TEXT')};
        }
        case 'operator_character_to_code':
            return {kind: 'op.charToCode', value: input('ONE')};
        case 'operator_code_to_character':
            return {kind: 'op.codeToChar', value: input('ONE')};
        case 'operator_indexOfTextInText':
            return {kind: 'op.indexOfText', find: input('TEXT1'), text: input('TEXT2')};
        case 'operator_lastIndexOfTextInText':
            return {kind: 'op.lastIndexOfText', find: input('TEXT1'), text: input('TEXT2')};
        case 'operator_textStartsOrEndsWith':
            return {kind: 'op.startsOrEndsWith', starts: String(field('OPTION')) === 'starts', text: input('TEXT1'), part: input('TEXT2')};
        case 'operator_countAppearTimes':
            return {kind: 'op.countIn', find: input('TEXT1'), text: input('TEXT2')};
        case 'operator_textIncludesLetterFrom':
            return {kind: 'op.hasLetterFrom', text: input('TEXT1'), letters: input('TEXT2')};
        case 'operator_replaceAll':
            return {kind: 'op.replaceAll', text: input('text'), term: input('term'), res: input('res')};
        case 'operator_replaceFirst':
            return {kind: 'op.replaceFirst', text: input('text'), term: input('term'), res: input('res')};
        case 'operator_getLettersFromIndexToIndexInTextFixed':
            return {kind: 'op.lettersFromTo', from: input('INDEX1'), to: input('INDEX2'), text: input('TEXT')};
        case 'operator_readLineInMultilineText':
            return {kind: 'op.readLine', line: input('LINE'), text: input('TEXT')};
        case 'sensing_thing_is_number':
            return {kind: 'sensing.isNumber', value: input('TEXT1')};
        case 'sensing_thing_has_number':
            return {kind: 'sensing.hasNumber', value: input('TEXT1')};
        case 'sensing_thing_is_text':
            return {kind: 'sensing.isText', value: input('TEXT1')};
        case 'sensing_isUpperCase':
            return {kind: 'sensing.isUpperCase', text: input('text')};
        case 'sensing_directionTo':
            return {kind: 'sensing.directionTo', x2: input('x2'), y2: input('y2'), x1: input('x1'), y1: input('y1')};
        case 'sensing_distanceTo':
            return {kind: 'sensing.distanceTo', x1: input('x1'), y1: input('y1'), x2: input('x2'), y2: input('y2')};
        case 'looks_getSpriteVisible':
            return {kind: 'looks.visible'};
        case 'looks_getEffectValue':
            return {kind: 'looks.effectValue', effect: String(field('EFFECT')).toLowerCase()};
        case 'looks_layersGetLayer':
            return {kind: 'looks.layer'};
        case 'looks_stretchGetX':
            return {kind: 'looks.stretch', index: 0};
        case 'looks_stretchGetY':
            return {kind: 'looks.stretch', index: 1};
        case 'data_itemexistslist': {
            const list = this.descendVariable(block, 'LIST', LIST_TYPE);
            if (!list.isList) return null;
            return {kind: 'list.itemExists', index: input('INDEX'), list};
        }
        case 'data_listisempty': {
            const list = this.descendVariable(block, 'LIST', LIST_TYPE);
            if (!list.isList) return null;
            return {kind: 'list.isEmpty', list};
        }
        // Desktop fork (section 184): more blocks of the same kind, the ones used in busy loops
        case 'looks_getOtherSpriteVisible':
            return {kind: 'looks.otherVisible', option: input('VISIBLE_OPTION')};
        case 'sensing_mouseclicked':
            return {kind: 'sensing.mouseClicked'};
        case 'sensing_keyhit':
            return {kind: 'sensing.keyHit', key: input('KEY_OPTION')};
        case 'sensing_mousescrolling':
            // Desktop fork (section 265): SCROLL_OPTION is a fixed menu (a field)
            return {kind: 'sensing.scrolling', option: {kind: 'constant', value: field('SCROLL_OPTION')}};
        case 'sensing_fingerdown':
            return {kind: 'sensing.finger', opcode: 'sensing_fingerdown', finger: input('FINGER_OPTION')};
        case 'sensing_fingertapped':
            return {kind: 'sensing.finger', opcode: 'sensing_fingertapped', finger: input('FINGER_OPTION')};
        case 'sensing_fingerx':
            return {kind: 'sensing.finger', opcode: 'sensing_fingerx', finger: input('FINGER_OPTION')};
        case 'sensing_fingery':
            return {kind: 'sensing.finger', opcode: 'sensing_fingery', finger: input('FINGER_OPTION')};
        case 'sound_volume':
            return {kind: 'sound.volume'};
        case 'sound_isSoundPlaying':
            return {kind: 'sound.isPlaying', sound: input('SOUND_MENU')};
        case 'control_if_return_else_return':
            return {kind: 'control.ifReturn', condition: input('boolean'), yes: input('TEXT1'), no: input('TEXT2')};
        case 'data_listarray': {
            const list = this.descendVariable(block, 'LIST', LIST_TYPE);
            if (!list.isList) return null;
            return {kind: 'list.asArray', list};
        }
        // Desktop fork (section 185): the rest that qualify, their own function called directly
        case 'looks_sayWidth':
            return this.coreDirectCall('scratch3_looks', 'getBubbleWidth', input, []);
        case 'looks_sayHeight':
            return this.coreDirectCall('scratch3_looks', 'getBubbleHeight', input, []);
        case 'looks_getinputofcostume':
            // Desktop fork (section 265): INPUT is a fixed menu (a field)
            return this.coreDirectCall('scratch3_looks', 'getCostumeValue', input, ['COSTUME'], {INPUT: field('INPUT')});
        case 'sensing_getdragmode':
            return {kind: 'sensing.dragMode'};
        case 'sound_getEffectValue':
            if (!block.fields.EFFECT) return null;
            return this.coreDirectCall('scratch3_sound', 'getEffectValue', input, [], {EFFECT: field('EFFECT')});
        case 'sensing_objecttouchingobject':
            return this.coreDirectCall('scratch3_sensing', 'objectTouchingObject', input, ['FULLTOUCHINGOBJECTMENU', 'SPRITETOUCHINGOBJECTMENU']);
        case 'sensing_objecttouchingclonesprite':
            return this.coreDirectCall('scratch3_sensing', 'objectTouchingCloneOfSprite', input, ['FULLTOUCHINGOBJECTMENU', 'SPRITETOUCHINGOBJECTMENU']);
        // Desktop fork (section 373): hitboxes
        case 'sensing_touchingxy':
            return this.coreDirectCall('scratch3_sensing', 'touchingXY', input, ['X', 'Y']);
        case 'sensing_touchingrect':
            return this.coreDirectCall('scratch3_sensing', 'touchingRect', input, ['X1', 'Y1', 'X2', 'Y2']);
        case 'sensing_hitboxdistance':
            return this.coreDirectCall('scratch3_sensing', 'hitboxDistance', input, ['SPRITE'], {}, 'io');
        case 'sensing_hitboxside':
            return this.coreDirectCall('scratch3_sensing', 'hitboxSide', input, ['SPRITE'], {}, 'io');
        case 'sensing_getxyoftouchingsprite':
            if (!block.fields.XY) return null;
            return this.coreDirectCall('scratch3_sensing', 'getXYOfTouchingSprite', input, ['SPRITE'], {XY: field('XY')}, 'io');
        case 'sensing_getspritewithattrib':
            return this.coreDirectCall('scratch3_sensing', 'getspritewithattrib', input, ['var', 'val'], {}, 'runtime');
        }
        return null;
    }

    /**
     * Desktop fork (section 138): the commands of descendCoreInlineInput's kind.
     * @param {Block} block The block.
     * @returns {Node|null} The node, or null when the block keeps the compatibility layer.
     */
    descendCoreInlineStack (block) {
        if (this.runtime.pmNoCoreInline || !this.coreInputsInOrder(block, this.coreInlineStackNode)) return null;
        return this.coreInlineStackNode(block, name => this.descendCoreInput(block, name));
    }

    /**
     * Desktop fork (section 138): the node of descendCoreInlineStack.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when the block keeps the compatibility layer.
     */
    coreInlineStackNode (block, input) {
        switch (block.opcode) {
        case 'looks_setStretch':
            return {kind: 'looks.setStretch', x: input('X'), y: input('Y')};
        case 'looks_changeStretch':
            return {kind: 'looks.changeStretch', x: input('X'), y: input('Y')};
        case 'motion_changebyxy':
            return {kind: 'motion.changeXY', dx: input('DX'), dy: input('DY')};
        case 'motion_pointtowardsxy':
            return {kind: 'motion.pointTowardsXY', x: input('X'), y: input('Y')};
        case 'motion_turnrightaroundxy':
        case 'motion_turnleftaroundxy':
            return {kind: 'motion.turnAround', right: block.opcode === 'motion_turnrightaroundxy', degrees: input('DEGREES'), x: input('X'), y: input('Y')};
        case 'data_reverselist': {
            const list = this.descendVariable(block, 'LIST', LIST_TYPE);
            if (!list.isList) return null;
            return {kind: 'list.reverse', list};
        }
        // Desktop fork (section 184): more blocks of the same kind, the ones used in busy loops
        case 'motion_goto':
            return {kind: 'motion.goTo', to: input('TO')};
        case 'motion_pointtowards':
            return {kind: 'motion.pointTowards', towards: input('TOWARDS')};
        case 'motion_ifonxybounce':
            return {kind: 'motion.xyBounce', x: input('X'), y: input('Y')};
        case 'looks_layersSetLayer':
            return {kind: 'looks.setLayer', layer: input('NUM')};
        case 'looks_changeVisibilityOfSpriteShow':
        case 'looks_changeVisibilityOfSpriteHide':
            return {kind: 'looks.showOrHide', show: block.opcode === 'looks_changeVisibilityOfSpriteShow', option: input('VISIBLE_OPTION')};
        // Desktop fork (section 185): the rest that qualify, their own function called directly
        case 'looks_say':
            return this.coreDirectCall('scratch3_looks', 'say', input, ['MESSAGE']);
        case 'looks_think':
            return this.coreDirectCall('scratch3_looks', 'think', input, ['MESSAGE']);
        case 'looks_stoptalking':
            return this.coreDirectCall('scratch3_looks', 'stopTalking', input, []);
        case 'sensing_setdragmode':
            if (!block.fields.DRAG_MODE) return null;
            return {kind: 'sensing.setDragMode', draggable: block.fields.DRAG_MODE.value === 'draggable'};
        // Desktop fork (section 373): hitboxes
        case 'sensing_sethitbox':
            if (!block.fields.HITBOX) return null;
            return this.coreDirectCall('scratch3_sensing', 'setHitbox', input, [], {HITBOX: block.fields.HITBOX.value});
        case 'sensing_hitboxmoveout':
            return this.coreDirectCall('scratch3_sensing', 'hitboxMoveOut', input, ['SPRITE'], {}, 'io');
        case 'motion_ifonspritebounce':
            return this.coreDirectCall('scratch3_motion', 'ifOnSpriteBounce', input, ['SPRITE'], {}, 'io');
        case 'motion_move_sprite_to_scene_side':
            if (!block.fields.ALIGNMENT) return null;
            return this.coreDirectCall('scratch3_motion', 'moveToStageSide', input, [], {ALIGNMENT: block.fields.ALIGNMENT.value});
        case 'sound_play':
            return this.coreDirectCall('scratch3_sound', 'playSound', input, ['SOUND_MENU']);
        case 'sound_playallsounds':
            return this.coreDirectCall('scratch3_sound', 'playSoundAllLolOpAOIUHFoiubea87fge87iufwhef87wye87fn', input, []);
        case 'sound_play_at_seconds':
            return this.coreDirectCall('scratch3_sound', 'playAtSeconds', input, ['SOUND_MENU', 'VALUE']);
        case 'sound_stop':
            return this.coreDirectCall('scratch3_sound', 'stopSpecificSound', input, ['SOUND_MENU']);
        case 'sound_stopallsounds':
            return this.coreDirectCall('scratch3_sound', 'stopAllSounds', input, []);
        case 'sound_cleareffects':
            return this.coreDirectCall('scratch3_sound', 'clearEffects', input, []);
        // Desktop fork (section 188): these wait only with "misc limits", which runtime.js PM_ALWAYS_ON keeps off
        case 'sound_setvolumeto':
            return this.coreDirectCall('scratch3_sound', 'setVolume', input, ['VOLUME']);
        case 'sound_changevolumeby':
            return this.coreDirectCall('scratch3_sound', 'changeVolume', input, ['VOLUME']);
        case 'sound_seteffectto':
            if (!block.fields.EFFECT) return null;
            return this.coreDirectCall('scratch3_sound', 'setEffect', input, ['VALUE'], {EFFECT: block.fields.EFFECT.value});
        case 'sound_changeeffectby':
            if (!block.fields.EFFECT) return null;
            return this.coreDirectCall('scratch3_sound', 'changeEffect', input, ['VALUE'], {EFFECT: block.fields.EFFECT.value});
        case 'sound_set_stop_fadeout_to':
            return this.coreDirectCall('scratch3_sound', 'setStopFadeout', input, ['VALUE', 'SOUND_MENU']);
        case 'data_arraylist': {
            const list = this.descendVariable(block, 'LIST', LIST_TYPE);
            if (!list.isList) return null;
            const node = this.coreDirectCall('scratch3_data', 'data_arraylist', input, ['VALUE']);
            node.list = list;
            return node;
        }
        }
        return null;
    }

    /**
     * Desktop fork (section 185): a core block that never waits, starts or stops scripts or needs the page, its own
     * function called directly: no generator and no thread status checks. Exact by construction: the function
     * only reads the arguments and the util's fields given here (the block's function is checked to use no more).
     * @param {string} object The block package, as in runtime.ext_<object>.
     * @param {string} method The function's name in it.
     * @param {Function} input Gives the node of the input with this name.
     * @param {string[]} names The inputs, in the block's order.
     * @param {object} fields Fixed arguments (fields).
     * @param {string} util What the function reads from its util besides target: 'io' ioQuery, 'runtime' runtime.
     * @returns {Node} The node.
     */
    coreDirectCall (object, method, input, names, fields = {}, util = 'target') {
        return {kind: 'coreCall', object, method, args: names.map(name => [name, input(name)]), fields, util};
    }

    /**
     * Desktop fork (section 140): reporters and Booleans of PenguinMod's built-in Operators, Motion and Sensing
     * Expansion extensions that never wait, yield, start or stop scripts or need the page get their own nodes
     * instead of section 118's and 132's direct calls; jsgen.js writes code that does exactly what the extension's
     * function does with the arguments the extension manager's wrapper gives it (the wrapper's conversion and the
     * function's own written out). Inputs in the order of the block's text, checked like section 139
     * (coreInputsInOrder). Menu values the function does not know keep the direct call.
     * runtime.pmNoExpansionInline = true puts all of them back on the direct calls (tests only).
     * @param {Block} block The block.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendExpansionInlineInput (block) {
        if (this.runtime.pmNoExpansionInline || !EXPANSION_INLINE_INPUTS.has(block.opcode) ||
            !this.coreInputsInOrder(block, this.expansionInlineInputNode)) return null;
        return this.expansionInlineInputNode(block, name => this.descendCoreInput(block, name));
    }

    /**
     * Desktop fork (section 140): the node of descendExpansionInlineInput.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    expansionInlineInputNode (block, input) {
        switch (block.opcode) {
        case 'pmOperatorsExpansion_isNumberMultipleOf':
            return {kind: 'pmInline.isMultipleOf', num: input('NUM'), multiple: input('MULTIPLE')};
        case 'pmOperatorsExpansion_isInteger':
            return {kind: 'pmInline.isInteger', num: input('NUM')};
        case 'pmOperatorsExpansion_isPrime':
            return {kind: 'pmInline.isPrime', num: input('NUM')};
        case 'pmOperatorsExpansion_isEven':
            return {kind: 'pmInline.isEven', num: input('NUM')};
        case 'pmOperatorsExpansion_betweenNumbers':
            return {kind: 'pmInline.between', num: input('NUM'), min: input('MIN'), max: input('MAX')};
        case 'pmOperatorsExpansion_partOfRatio':
            // Desktop fork (section 265): PART is a fixed menu (a field), not an input
            return {kind: 'pmInline.partOfRatio', part: {kind: 'constant', value: block.fields.PART ? block.fields.PART.value : ''}, ratio: input('RATIO')};
        case 'pmOperatorsExpansion_simplifyRatio':
            return {kind: 'pmInline.simplifyRatio', ratio: input('RATIO')};
        case 'pmOperatorsExpansion_pi':
            return {kind: 'pmInline.number', opcode: block.opcode};
        case 'pmOperatorsExpansion_euler':
            return {kind: 'pmInline.number', opcode: block.opcode};
        case 'pmOperatorsExpansion_infinity':
            return {kind: 'pmInline.number', opcode: block.opcode};
        case 'pmOperatorsExpansion_truncateNumber':
            return {kind: 'pmInline.truncate', num: input('NUM')};
        case 'pmOperatorsExpansion_textAfter':
            return {kind: 'pmInline.textAfter', text: input('TEXT'), base: input('BASE')};
        case 'pmOperatorsExpansion_textBefore':
            return {kind: 'pmInline.textBefore', text: input('TEXT'), base: input('BASE')};
        case 'pmOperatorsExpansion_exactlyEqual':
            return {kind: 'pmInline.exactlyEqual', one: input('ONE'), two: input('TWO')};
        case 'pmMotionExpansion_rotationStyle':
            return {kind: 'pmInline.rotationStyle'};
        case 'pmMotionExpansion_directionto':
            return {kind: 'pmInline.directionTo', x: input('X'), y: input('Y')};
        case 'pmMotionExpansion_distanceto':
            return {kind: 'pmInline.distanceTo', x: input('X'), y: input('Y')};
        case 'pmMotionExpansion_spritewh': {
            // (only a fixed menu value it knows; anything else answers undefined, left to the direct call)
            // Desktop fork (section 265): WHAT is a fixed menu (a field), not an input
            const what = block.fields.WHAT ? block.fields.WHAT.value : null;
            if (['width', 'height', 'costume width', 'costume height'].indexOf(what) === -1) return null;
            return {kind: 'pmInline.spriteSize', what};
        }
        case 'pmSensingExpansion_packaged':
            return {kind: 'pmInline.packaged'};
        case 'pmSensingExpansion_spriteName':
            return {kind: 'pmInline.spriteName'};
        case 'pmSensingExpansion_currentMillisecond':
            return {kind: 'pmInline.currentMillisecond'};
        case 'pmSensingExpansion_maxSpriteLayers':
            return {kind: 'pmInline.maxSpriteLayers'};
        case 'pmSensingExpansion_currentKeyPressed':
            return {kind: 'pmInline.currentKey'};
        case 'pmSensingExpansion_getLastKeyPressed':
            return {kind: 'pmInline.lastKey'};
        case 'pmSensingExpansion_amountOfTimeKeyHasBeenHeld':
            return {kind: 'pmInline.keyHeld', key: input('KEY')};
        case 'pmSensingExpansion_getButtonIsDown':
            return {kind: 'pmInline.buttonDown', button: input('MOUSE_BUTTON')};
        }
        return null;
    }

    /**
     * Desktop fork (section 140): the commands of descendExpansionInlineInput's kind.
     * @param {Block} block The block.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendExpansionInlineStack (block) {
        if (this.runtime.pmNoExpansionInline || !EXPANSION_INLINE_STACKS.has(block.opcode) ||
            !this.coreInputsInOrder(block, this.expansionInlineStackNode)) return null;
        return this.expansionInlineStackNode(block, name => this.descendCoreInput(block, name));
    }

    /**
     * Desktop fork (section 140): the node of descendExpansionInlineStack.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node.
     */
    expansionInlineStackNode (block, input) {
        switch (block.opcode) {
        case 'pmMotionExpansion_fence':
            return {kind: 'pmInline.fence'};
        case 'pmMotionExpansion_steptowards':
            return {kind: 'pmInline.stepTowards', steps: input('STEPS'), x: input('X'), y: input('Y')};
        case 'pmMotionExpansion_tweentowards':
            return {kind: 'pmInline.tweenTowards', percent: input('PERCENT'), x: input('X'), y: input('Y')};
        }
        return null;
    }

    /**
     * Desktop fork (section 149): the list and JSON blocks of Variables & Lists (from TurboWarp's "Variable and list"
     * and List Tools; extension merges) get their own nodes instead of section 132's plain direct calls, like section 140; jsgen.js writes
     * code that does exactly what the extension's function does with the arguments the extension manager's wrapper
     * gives it, and finds the variable or list by its name once when the name is fixed in the block (blocks/shared/ext-lookups.js
     * pmdName, section 304). Inputs in the order of the block's text, checked like section 139 (coreInputsInOrder); only while
     * the extension is loaded (as the direct call). runtime.pmNoDataInline = true puts all of them back on the
     * direct calls (tests only).
     * @param {Block} block The block.
     * @param {Set} opcodes DATA_INLINE_INPUTS or DATA_INLINE_STACKS.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendDataInline (block, opcodes) {
        if (this.runtime.pmNoDataInline || !opcodes.has(block.opcode) ||
            !this.runtime.getOpcodeFunction(block.opcode) ||
            !this.coreInputsInOrder(block, this.dataInlineNode)) return null;
        return this.withOpcode(block, this.dataInlineNode(block, name => this.descendCoreInput(block, name)));
    }

    /**
     * Desktop fork (section 195): Variables Expanded "value of" and "exists", Events Expansion "is message received"
     * and Sensing+ list blocks search by name, or parse a menu's text, on every call. With the name fixed in the
     * block they get their own nodes and remember that (blocks/shared/ext-lookups.js pms…); any other name keeps the direct call.
     * runtime.pmNoNameSearchInline = true puts all of them back on the direct calls (tests only).
     * @param {Block} block The block.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendNameSearchInline (block) {
        if (this.runtime.pmNoNameSearchInline || !NAME_SEARCH_INLINE.has(block.opcode) ||
            !this.runtime.getOpcodeFunction(block.opcode) ||
            !this.coreInputsInOrder(block, this.nameSearchNode)) return null;
        return this.withOpcode(block, this.nameSearchNode(block, name => this.descendCoreInput(block, name)));
    }

    /**
     * Desktop fork (section 195): the node of descendNameSearchInline.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when the name is not fixed in the block.
     */
    nameSearchNode (block, input) {
        // (a menu without reporters is a field)
        const fixed = name => {
            if (block.fields[name]) return String(block.fields[name].value);
            const node = input(name);
            return node.kind === 'constant' ? String(node.value) : null;
        };
        switch (block.opcode) {
        case 'DICandSPmonitorsPlus_reportVal':
        case 'DICandSPmonitorsPlus_exists': {
            const name = fixed('VARIABLE');
            if (name === null) return null;
            return {kind: block.opcode === 'DICandSPmonitorsPlus_exists' ? 'search.varExists' : 'search.varValue', name};
        }
        case 'pmEventsExpansion_isBroadcastReceived': {
            const name = fixed('BROADCAST');
            // (an empty name logs an error on every call)
            if (name === null || name === '') return null;
            return {kind: 'search.broadcast', name};
        }
        }
        return null;
    }

    /**
     * Desktop fork (section 198): Clones+'s variable blocks do what the extension's functions do, without the call
     * (blocks/shared/ext-lookups.js pmc…). The variable IDs are fixed in the block (a menu without reporters); any other form keeps
     * the direct call. runtime.pmNoClonesVarInline = true puts all of them back on the direct calls (tests only).
     * @param {Block} block The block.
     * @param {Set} opcodes CLONES_VAR_INLINE_INPUTS or CLONES_VAR_INLINE_STACKS.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendClonesVarInline (block, opcodes) {
        if (this.runtime.pmNoClonesVarInline || !opcodes.has(block.opcode) ||
            !this.runtime.getOpcodeFunction(block.opcode) ||
            !this.coreInputsInOrder(block, this.clonesVarNode)) return null;
        const node = this.clonesVarNode(block, name => this.descendCoreInput(block, name));
        // Desktop fork (section 199): runtime.pmNoClonesVarRemember = true looks the variables up on every call (tests only)
        if (node) node.forget = !!this.runtime.pmNoClonesVarRemember;
        return this.withOpcode(block, node);
    }

    /**
     * Desktop fork (section 304): the node names its block's opcode (jsgen.js writes the shared definition's text,
     * src/blocks/shared/ext-lookups.js).
     * @param {Block} block The block.
     * @param {Node|null} node The node, or null.
     * @returns {Node|null} The node.
     */
    withOpcode (block, node) {
        if (node) node.opcode = block.opcode;
        return node;
    }

    /**
     * Desktop fork (section 198): the node of descendClonesVarInline.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when a variable ID is not fixed in the block.
     */
    clonesVarNode (block, input) {
        const fixed = name => {
            const field = block.fields[name];
            return field ? String(field.value) : null;
        };
        switch (block.opcode) {
        case 'lmsclonesplus_getVariableOfMainSprite': {
            const id = fixed('INPUT');
            return id === null ? null : {kind: 'clones.mainGet', id};
        }
        case 'lmsclonesplus_setVariableOfMainSprite': {
            const id = fixed('INPUTA');
            return id === null ? null : {kind: 'clones.mainSet', id, value: input('INPUTB')};
        }
        case 'lmsclonesplus_getVariableOfClone': {
            const id = fixed('INPUTA');
            const check = fixed('INPUTB');
            return id === null || check === null ? null : {kind: 'clones.get', id, check, expected: input('INPUTC')};
        }
        case 'lmsclonesplus_setVariableOfClone': {
            const id = fixed('INPUTA');
            const check = fixed('INPUTC');
            return id === null || check === null ? null : {kind: 'clones.set', id, check, value: input('INPUTB'), expected: input('INPUTD')};
        }
        case 'lmsclonesplus_cloneExists': {
            const check = fixed('INPUTA');
            return check === null ? null : {kind: 'clones.exists', check, expected: input('INPUTB')};
        }
        }
        return null;
    }

    /**
     * Desktop fork (section 196): more Variables Expanded blocks and Extra Timers remember their search
     * (blocks/shared/ext-lookups.js pms…); any other name, or a timer not given as a variable field, keeps the direct call.
     * runtime.pmNoSearchParseInline = true puts all of them back on the direct calls (tests only).
     * @param {Block} block The block.
     * @param {Set} opcodes SEARCH_PARSE_INLINE_INPUTS or SEARCH_PARSE_INLINE_STACKS.
     * @returns {Node|null} The node, or null when the block keeps the direct call.
     */
    descendSearchParseInline (block, opcodes) {
        if (this.runtime.pmNoSearchParseInline || !opcodes.has(block.opcode) ||
            !this.runtime.getOpcodeFunction(block.opcode) ||
            !this.coreInputsInOrder(block, this.searchParseNode)) return null;
        return this.withOpcode(block, this.searchParseNode(block, name => this.descendCoreInput(block, name)));
    }

    /**
     * Desktop fork (section 196): the node of descendSearchParseInline.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node, or null when the name is not fixed in the block.
     */
    searchParseNode (block, input) {
        const opcode = block.opcode;
        const fixed = name => {
            if (block.fields[name]) return String(block.fields[name].value);
            const node = input(name);
            return node.kind === 'constant' ? String(node.value) : null;
        };
        // (a field keeps its text, as the direct call passes it)
        const menu = name => (block.fields[name] ? {kind: 'constant', value: block.fields[name].value} : input(name));
        if (opcode.startsWith('steve0greatnesstimers_')) {
            const field = block.fields.TIMER;
            if (!field || typeof field.variableType !== 'string') return null;
            const timer = this.descendVariable(block, 'TIMER', field.variableType);
            const units = () => (block.fields.UNITS ? block.fields.UNITS.value : null);
            switch (opcode) {
            case 'steve0greatnesstimers_getter':
                return {kind: 'search.timerElapsed', timer, units: 0.001};
            case 'steve0greatnesstimers_elapsed':
                if (units() === null) return null;
                return {kind: 'search.timerElapsed', timer, units: Cast.toNumber(units())};
            case 'steve0greatnesstimers_is_paused':
                return {kind: 'search.timerPaused', timer};
            case 'steve0greatnesstimers_add':
                if (units() === null) return null;
                return {kind: 'search.timerAdd', timer, time: input('TIME'), units: Cast.toNumber(units())};
            default:
                return {kind: 'search.timerDo', timer, what: opcode.slice('steve0greatnesstimers_'.length)};
            }
        }
        if (opcode === 'DICandSPmonitorsPlus_swapVars') {
            const name1 = fixed('VAR1');
            const name2 = fixed('VAR2');
            if (name1 === null || name2 === null) return null;
            return {kind: 'search.varSwap', name1, name2};
        }
        switch (opcode) {
        case 'DICandSPmonitorsPlus_setString': {
            const valueName = 'STRING';
            const name = fixed('VARIABLE');
            const value = input(valueName);
            return name === null ? null : {kind: 'search.varSet', opcode, valueName, value, name};
        }
        case 'DICandSPmonitorsPlus_isShowing': {
            const name = fixed('VARIABLE');
            return name === null ? null : {kind: 'search.varShowing', name};
        }
        case 'DICandSPmonitorsPlus_sliderMinMaxOfVarible': {
            const which = menu('MINMAX');
            const name = fixed('VARIABLE');
            return name === null ? null : {kind: 'search.varSlider', opcode, which, name};
        }
        case 'DICandSPmonitorsPlus_isButtonPressed': {
            const name = fixed('VARIABLE');
            const type = menu('TYPE');
            return name === null ? null : {kind: 'search.varButton', opcode, type, name};
        }
        }
        return null;
    }

    /**
     * Desktop fork (section 196): text fixed in a block that parses it as JSON on every call is parsed here, and the
     * block gets the parsed value (the extensions take it, FIXED_JSON_INPUTS). Text that does not parse to the expected
     * form stays text, so what the block does with it does not change. A pure block whose inputs are all fixed is left
     * to constant folding. runtime.pmNoSearchParseInline = true: always the text (tests only).
     * @param {Block} block The block.
     * @param {object} inputs The block's input nodes, by name.
     * @param {*} pure Whether the block is called as a pure block.
     */
    fixedJsonInputs (block, inputs, pure) {
        const info = FIXED_JSON_INPUTS[block.opcode];
        if (pure && Object.values(inputs).every(node => node.kind === 'constant')) return;
        for (const name of info.inputs) {
            const node = inputs[name];
            if (!node || node.kind !== 'constant') continue;
            const text = String(node.value);
            let parsed;
            try {
                parsed = JSON.parse(info.form === 'keys' && !/^\[.*\]$/.test(text) ? `[${text}]` : text);
            } catch (e) {
                continue;
            }
            if (!parsed || typeof parsed !== 'object') continue;
            if (!Array.isArray(parsed)) continue;
            if (info.form === 'flat' && parsed.some(item => item && typeof item === 'object')) continue;
            inputs[name] = {kind: 'search.fixedJson', json: JSON.stringify(parsed), bare: info.form === 'keys'};
        }
    }

    /**
     * Desktop fork (section 149): the node of descendDataInline. `name`, `name1` and `name2` are the inputs that
     * give a variable's or list's name.
     * @param {Block} block The block.
     * @param {Function} input Gives the node of the input with this name.
     * @returns {Node|null} The node.
     */
    dataInlineNode (block, input) {
        // (a menu without reporters is a field; the wrapper turns a missing one into "undefined")
        const field = name => String(block.fields[name] ? block.fields[name].value : undefined);
        switch (block.opcode) {
        case 'DICandSPmonitorsPlus_seriVarsToJson':
            return {kind: 'qxsck.toJson', type: '', start: input('START')};
        case 'DICandSPmonitorsPlus_getValueOfList':
            return {kind: 'qxsck.itemOf', index: input('INDEX'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_seriListsToJson':
            return {kind: 'qxsck.toJson', type: 'list', start: input('START')};
        case 'DICandSPmonitorsPlus_clearList':
            return {kind: 'qxsck.clear', name: input('LIST')};
        case 'DICandSPmonitorsPlus_deleteOfList':
            return {kind: 'qxsck.deleteOf', index: input('INDEX'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_addValueInList':
            return {kind: 'qxsck.add', value: input('VALUE'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_replaceOfList':
            return {kind: 'qxsck.replace', index: input('INDEX'), name: input('LIST'), value: input('VALUE')};
        case 'DICandSPmonitorsPlus_getIndexesOfList':
            return {kind: 'qxsck.indexesOf', value: input('VALUE'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_length':
            return {kind: 'qxsck.length', name: input('LIST')};
        case 'DICandSPmonitorsPlus_listContains':
            return {kind: 'qxsck.contains', name: input('LIST'), value: input('VALUE')};
        case 'DICandSPmonitorsPlus_copyList':
            return {kind: 'qxsck.copy', name1: input('LIST1'), name2: input('LIST2')};
        case 'DICandSPmonitorsPlus_deleteItems':
            return {kind: 'lms.deleteItems', num1: input('NUM1'), num2: input('NUM2'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_deleteAllOfItem':
            return {kind: 'lms.deleteAll', item: input('ITEM'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_replaceAllOfItem':
            return {kind: 'lms.replaceAll', item1: input('ITEM1'), item2: input('ITEM2'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_repeatList':
            return {kind: 'lms.repeat', name1: input('LIST1'), num: input('NUM'), name2: input('LIST2')};
        case 'DICandSPmonitorsPlus_getListJoin':
            return {kind: 'lms.join', name: input('LIST'), string: input('STRING')};
        case 'DICandSPmonitorsPlus_timesItemAppears':
            return {kind: 'lms.timesAppears', item: input('ITEM'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_itemIndex':
            return {kind: 'lms.itemIndex', index: input('INDEX'), item: input('ITEM'), name: input('LIST')};
        case 'DICandSPmonitorsPlus_orderIs':
            return {kind: 'lms.orderIs', name: input('LIST'), order: field('ORDER')};
        case 'DICandSPmonitorsPlus_orderList':
            return {kind: 'lms.order', name: input('LIST'), order: field('ORDER')};
        case 'DICandSPmonitorsPlus_joinLists':
            return {kind: 'lms.concat', name1: input('LIST1'), name2: input('LIST2')};
        }
        return null;
    }

    /**
     * Descend into a block that uses the compatibility layer.
     * @param {Block} block The block to use the compatibility layer for.
     * @param {*} blockInfo An extensions block info text
     * @param {boolean} [isHatCheck] Desktop fork (section 348): the check of a hat that starts its script
     * @private
     * @returns {Node} The parsed node.
     */
    descendCompatLayer (block, blockInfo, isHatCheck) {
        if (!blockInfo) {
            blockInfo = this.getBlockInfo(block.opcode);
            blockInfo = blockInfo ? blockInfo.info : null;
        }
        // Desktop fork (roadmap step 4): a pure extension reporter or Boolean is called directly (jsgen.js
        // descendPureExtensionBlock), so it never waits and the script does not have to be able to pause for it.
        const pure = this.getPureExtensionAnswer(block.opcode, blockInfo);
        // Desktop fork (section 130): other extension commands, reporters and Booleans are called without the
        // compatibility layer too (jsgen.js generateDirectExtensionCall), but they can still wait.
        const direct = !pure && this.isDirectExtensionCall(block.opcode, blockInfo, isHatCheck);
        // Desktop fork (section 132): ...except the blocks known never to wait (plain call, no check); a hat's
        // check is always guarded (section 348)
        const plain = direct && !isHatCheck && plainExtensionBlocks.has(block.opcode) && !this.runtime.pmGuardedExtensionCalls;
        // Desktop fork (section 247): the variable types are kept after such a plain call (jsgen.js), and loops and
        // custom blocks containing it can still carry types (sections 242, 244). Switch (tests only):
        // runtime.pmNoKeepTypesAfterExtensions.
        const keepsTypes = plain && keepTypesExtensionBlocks.has(block.opcode) &&
            !this.runtime.pmNoKeepTypesAfterExtensions;
        const blockType = (blockInfo && blockInfo.blockType) || BlockType.COMMAND;
        // Desktop fork (section 152): branch and loop blocks without compiler code of their own
        const branchCall = this.getBranchCallKind(block, blockType);
        if (branchCall === 'inline') {
            if (BRANCH_INLINE[block.opcode].loop) this.analyzeLoop();
        } else if (!pure && !plain) {
            this.script.yields = true;
        }

        const inputs = {};
        for (const name of Object.keys(block.inputs)) {
            if (!name.startsWith('SUBSTACK')) {
                inputs[name] = this.descendInputOfBlock(block, name);
                if (blockInfo && blockInfo.arguments[name]) inputs[name].compilerInfo = ScriptTreeGenerator.addCompilerInfo(inputs[name], blockInfo.arguments[name].compilerInfo)
            }
        }

        // Desktop fork (section 196)
        if (FIXED_JSON_INPUTS[block.opcode] && (pure || direct) && !this.runtime.pmNoSearchParseInline) {
            this.fixedJsonInputs(block, inputs, pure);
        }

        const fields = {};
        const substacks = [];
        if (blockType === BlockType.CONDITIONAL || blockType === BlockType.LOOP) {
            for (let i in (blockInfo.branches || [])) {
                const inputName = i === "0" ? 'SUBSTACK' : `SUBSTACK${Number(i) + 1}`;
                substacks.push(this.descendSubstack(block, inputName));
            }
        }
        for (const name of Object.keys(block.fields)) {
            const type = block.fields[name].variableType;
            if (typeof type !== 'undefined') {
                const data = this.descendVariable(block, name, type);
                fields[name] = data;
                continue;
            }
            fields[name] = block.fields[name].value;
        }
        return {
            kind: 'compat',
            id: block.id,
            opcode: block.opcode,
            blockType,
            inputs,
            fields,
            substacks,
            compilerInfo: (blockInfo && blockInfo.compilerInfo) || {},
            pure,
            direct,
            plain,
            keepsTypes,
            branchCall,
            branchInputs: branchCall === 'inline' ? BRANCH_INLINE[block.opcode].inputs : null
        };
    }

    /**
     * Desktop fork (section 152): how an extension branch or loop block (CONDITIONAL, LOOP) without compiler code of
     * its own is called. 'direct': its function without the extension manager's wrapper and without the
     * compatibility layer's generator (jsexecute.js guardedExtensionCallBranch), which does exactly what
     * executeInCompatibilityLayer does, the generator only when the block waits or changes the script's status.
     * 'inline': BRANCH_INLINE's Extra Controls blocks, whose code (jsexecute.js pmBranchInline_<opcode>) does exactly
     * what the block's function does after the wrapper's conversion; only when the block's inputs are stored in
     * their usual order and no other input holds a block (they are worked out in that order). The generated loop
     * around the call is the same as before, so blocks in the branches behave as before (break, continue, the last
     * block in a loop). null: the compatibility layer (dynamic blocks, a block with no `pmDirect`).
     * `runtime.pmNoBranchInline = true` puts all of them back on the compatibility layer (tests only).
     * @param {Block} block The block.
     * @param {string} blockType Its block type.
     * @returns {string|null} 'inline', 'direct' or null.
     */
    getBranchCallKind (block, blockType) {
        if (blockType !== BlockType.CONDITIONAL && blockType !== BlockType.LOOP) return null;
        if (this.runtime.pmNoBranchInline) return null;
        const opcodeFunction = this.runtime.getOpcodeFunction(block.opcode);
        if (!opcodeFunction || !opcodeFunction.pmDirect) return null;
        const inline = BRANCH_INLINE[block.opcode];
        if (!inline) return 'direct';
        const stored = Object.keys(block.inputs).filter(name => !name.startsWith('SUBSTACK'));
        const expected = inline.inputs.filter(name => Object.prototype.hasOwnProperty.call(block.inputs, name));
        if (stored.length !== expected.length || stored.some((name, i) => name !== expected[i])) return 'direct';
        return 'inline';
    }

    /**
     * Desktop fork (section 130): whether an extension command, reporter or Boolean that is not pure is called
     * directly: its function without the extension manager's wrapper, followed by a check whose slow path does
     * exactly what the compatibility layer does when a block returns a promise or changes the script's status.
     * Not for dynamic blocks or extensions in a worker (no `pmDirect`), nor branches; section 348: a hat only as the
     * check that starts its script (isHatCheck), always guarded, never plain.
     * `runtime.pmNoDirectExtensionCalls = true` switches this off (tests only). Section 132: the blocks in
     * direct-blocks.json are called without the check (`plain`); `runtime.pmGuardedExtensionCalls = true` keeps the
     * check for them too (tests only).
     * @param {string} opcode The block's opcode.
     * @param {*} blockInfo The extension's block info, if any.
     * @param {boolean} [isHatCheck] The check of a hat (walkHat).
     * @returns {boolean} Whether it is called directly.
     */
    isDirectExtensionCall (opcode, blockInfo, isHatCheck) {
        if (!blockInfo || this.runtime.pmNoDirectExtensionCalls) return false;
        const blockType = blockInfo.blockType || BlockType.COMMAND;
        // Desktop fork (section 348): a hat's check (walkHat: "hat.edge", "hat.predicate") is a guarded call too,
        // with the same check and slow path as a Boolean's. Switch (tests only): runtime.pmNoDirectHats.
        if (isHatCheck) {
            if (this.runtime.pmNoDirectHats) return false;
        } else if (blockType !== BlockType.COMMAND && blockType !== BlockType.REPORTER && blockType !== BlockType.BOOLEAN) {
            return false;
        }
        const opcodeFunction = this.runtime.getOpcodeFunction(opcode);
        return !!(opcodeFunction && opcodeFunction.pmDirect);
    }

    /**
     * Desktop fork (roadmap step 4): whether a block is a pure extension reporter or Boolean that can be called
     * directly (pure-blocks.json, and its function can be called without the extension manager's wrapper).
     * `runtime.pmNoPureExtensionCalls = true` switches this off (tests only).
     * @param {string} opcode The block's opcode.
     * @param {*} blockInfo The extension's block info, if any.
     * @returns {string|null} The answer type from the inventory ("number", "boolean", "string", ...), or null.
     */
    getPureExtensionAnswer (opcode, blockInfo) {
        if (!blockInfo || !Object.prototype.hasOwnProperty.call(pureExtensionBlocks, opcode)) return null;
        if (blockInfo.blockType !== BlockType.REPORTER && blockInfo.blockType !== BlockType.BOOLEAN) return null;
        if (this.runtime.pmNoPureExtensionCalls) return null;
        const opcodeFunction = this.runtime.getOpcodeFunction(opcode);
        if (!opcodeFunction || !opcodeFunction.pmDirect) return null;
        return pureExtensionBlocks[opcode];
    }

    analyzeLoop () {
        if (!this.script.isWarp || this.script.warpTimer) {
            this.script.yields = true;
        }
    }

    readTopBlockComment (commentId) {
        const comment = this.target.comments[commentId];
        if (!comment) {
            // can't find the comment
            // this is safe to ignore
            return;
        }

        const text = comment.text;

        for (const line of text.split('\n')) {
            if (!/^tw\b/.test(line)) {
                continue;
            }

            const flags = line.split(' ');
            for (const flag of flags) {
                // Desktop fork (section 401): no "nocompile"; every script is compiled
                switch (flag) {
                case 'stuck':
                    this.script.warpTimer = true;
                    break;
                }
            }

            // Only the first 'tw' line is parsed.
            break;
        }
    }
    
    /**
     * @param {Block} hatBlock The block to start at
     * @returns {Node[]} An array of generated nodes
     */
    walkHat(hatBlock) {
        const nextBlock = hatBlock.next;
        const opcode = hatBlock.opcode;
        const hatInfo = this.runtime._hats[opcode];

        if (this.thread.stackClick) {
            // We still need to treat the hat as a normal block (so executableHat should be false) for
            // interpreter parity, but the reuslt is ignored.
            const opcodeFunction = this.runtime.getOpcodeFunction(opcode);
            if (opcodeFunction) {
                return [
                    this.descendCompatLayer(hatBlock),
                    ...this.walkStack(nextBlock)
                ];
            }
            return this.walkStack(nextBlock);
        }

        if (hatInfo.edgeActivated) {
            // Edge-activated HAT
            this.script.yields = true;
            this.script.executableHat = true;
            return [
                {
                    kind: 'hat.edge',
                    id: hatBlock.id,
                    condition: this.descendCoreHatCheck(hatBlock) || this.descendCompatLayer(hatBlock, null, true)
                },
                ...this.walkStack(nextBlock)
            ];
        }

        const opcodeFunction = this.runtime.getOpcodeFunction(opcode);
        if (opcodeFunction) {
            // Predicate-based HAT
            this.script.yields = true;
            this.script.executableHat = true;
            return [
                {
                    kind: 'hat.predicate',
                    condition: this.descendCompatLayer(hatBlock, null, true)
                },
                ...this.walkStack(nextBlock)
            ];
        }

        return this.walkStack(nextBlock);
    }

    /**
     * Desktop fork (section 349): the check of the two core hats that have one ("when <>", "when [timer] > ()") without
     * the compatibility layer. "when <>" is its input as a Boolean (its function is Cast.toBoolean of it);
     * "when [timer] > ()" calls its own function directly (section 185's coreCall, with ioQuery). Only when the block's
     * inputs are exactly the expected one (or none) and the menu is a field, so the same inputs are worked out as
     * before; otherwise null (the compatibility layer). runtime.pmNoCoreInline or runtime.pmNoDirectHats = true: null
     * (tests only).
     * @param {Block} hatBlock The hat block.
     * @returns {Node|null} The node of the check, or null.
     */
    descendCoreHatCheck (hatBlock) {
        if (this.runtime.pmNoCoreInline || this.runtime.pmNoDirectHats) return null;
        const names = Object.keys(hatBlock.inputs);
        const only = name => names.length === 0 || (names.length === 1 && names[0] === name);
        if (hatBlock.opcode === 'event_whenanything') {
            if (!only('ANYTHING') || Object.keys(hatBlock.fields).length) return null;
            return this.descendInputOfBlock(hatBlock, 'ANYTHING');
        }
        if (hatBlock.opcode === 'event_whengreaterthan') {
            const menu = hatBlock.fields.WHENGREATERTHANMENU;
            if (!only('VALUE') || Object.keys(hatBlock.fields).length !== 1 || !menu || typeof menu.value !== 'string') {
                return null;
            }
            return this.coreDirectCall('scratch3_event', 'hatGreaterThanPredicate',
                name => this.descendInputOfBlock(hatBlock, name), names, {WHENGREATERTHANMENU: menu.value}, 'io');
        }
        return null;
    }

    /**
     * @param {string} topBlockId The ID of the top block of the script.
     * @returns {IntermediateScript} The generated ir script for this hats blocks
     */
    generate (topBlockId) {
        this.blocks.populateProcedureCache();

        this.script.topBlockId = topBlockId;

        const topBlock = this.getBlockById(topBlockId);
        if (!topBlock) {
            if (this.script.isProcedure) {
                // Empty procedure
                return this.script;
            }
            // Desktop fork (section 401): a script whose top block is gone does nothing
            return this.script;
        }

        if (topBlock.comment) {
            this.readTopBlockComment(topBlock.comment);
        }

        // Desktop fork (section 401): a monitor's thread reports its block's value. Variable and list monitors call
        // their block's own function, as in the interpreter: a monitor of no sprite runs on the editing target, so the
        // variable is looked up (or made) on each run, and the list monitor's copy of the list comes from it.
        if (this.thread.updateMonitor) {
            const viaFunction = topBlock.opcode === 'data_variable' || topBlock.opcode === 'data_listcontents';
            this.script.stack = [{
                kind: 'monitor.report',
                targetId: topBlock.targetId || null,
                input: viaFunction ?
                    this.descendCompatLayer(topBlock) :
                    this.descendInput(topBlock)
            }];
            return this.script;
        }
        // Desktop fork (section 401): a thread that works out one reporter on its own (thread.pmReportValue, set by
        // the code that makes it) hands the value to thread.pushReportedValue, as the interpreter did
        if (this.thread.pmReportValue) {
            this.script.stack = [{
                kind: 'thread.report',
                input: this.descendInput(topBlock)
            }];
            return this.script;
        }

        // We do need to evaluate empty hats
        const hatInfo = this.runtime._hats[topBlock.opcode];
        const isHat = !!hatInfo;
        if (isHat) {
            this.script.stack = this.walkHat(topBlock);
        } else {
            // We don't evaluate the procedures_definition top block as it never does anything
            // We also don't want it to be treated like a hat block
            let entryBlock;
            if (
                topBlock.opcode === 'procedures_definition'
                || topBlock.opcode === 'procedures_definition_return'
            ) {
                entryBlock = topBlock.next;
            } else {
                entryBlock = topBlockId;
            }

            if (entryBlock) {
                this.script.stack = this.walkStack(entryBlock);
            }
        }

        if (this.debug) {
            log.info(`IR: ${this.target.getName()}: compiled ${this.script.procedureCode || 'script'}`, this.script.stack);
        }

        return this.script;
    }
}

class IRGenerator {
    constructor (thread) {
        this.thread = thread;
        this.blocks = thread.blockContainer;

        this.proceduresToCompile = new Map();
        this.compilingProcedures = new Map();
        /** @type {Object.<string, IntermediateScript>} */
        this.procedures = {};

        this.analyzedProcedures = [];
    }

    static _extensionIRInfo = {};
    static setExtensionIr(id, data) {
        IRGenerator._extensionIRInfo[id] = data;
    }
    static hasExtensionIr(id) {
        return Boolean(IRGenerator._extensionIRInfo[id]);
    }
    static getExtensionIr(id) {
        return IRGenerator._extensionIRInfo[id];
    }

    addProcedureDependencies (dependencies) {
        for (const procedureVariant of dependencies) {
            if (this.procedures.hasOwnProperty(procedureVariant)) {
                continue;
            }
            if (this.compilingProcedures.has(procedureVariant)) {
                continue;
            }
            if (this.proceduresToCompile.has(procedureVariant)) {
                continue;
            }
            const procedureCode = parseProcedureCode(procedureVariant);
            const definition = this.blocks.getProcedureDefinition(procedureCode);
            this.proceduresToCompile.set(procedureVariant, definition);
        }
    }

    /**
     * @param {ScriptTreeGenerator} generator The generator to run.
     * @param {string} topBlockId The ID of the top block in the stack.
     * @returns {IntermediateScript} Intermediate script.
     */
    generateScriptTree (generator, topBlockId) {
        const result = generator.generate(topBlockId);
        this.addProcedureDependencies(result.dependedProcedures);
        return result;
    }

    /**
     * Recursively analyze a script and its dependencies.
     * @param {IntermediateScript} script Intermediate script.
     * @returns {boolean} If changes have been made to the script
     */
    analyzeScript (script) {
        let madeChanges = false;
        for (const procedureCode of script.dependedProcedures) {
            const procedureData = this.procedures[procedureCode];

            // Analyze newly found procedures.
            if (!this.analyzedProcedures.includes(procedureCode)) {
                this.analyzedProcedures.push(procedureCode);
                if (this.analyzeScript(procedureData)) {
                    madeChanges = true;
                }
                this.analyzedProcedures.pop();
            }

            // If a procedure used by a script may yield, the script itself may yield.
            if (procedureData.yields && !script.yields) {
                script.yields = true;
                madeChanges = true;
            }
        }
        return madeChanges;
    }

    /**
     * @returns {IntermediateRepresentation} Intermediate representation.
     */
    generate () {
        const entry = this.generateScriptTree(new ScriptTreeGenerator(this.thread), this.thread.topBlock);

        // Compile any required procedures.
        // As procedures can depend on other procedures, this process may take several iterations.
        const procedureTreeCache = this.blocks._cache.compiledProcedures;
        while (this.proceduresToCompile.size > 0) {
            this.compilingProcedures = this.proceduresToCompile;
            this.proceduresToCompile = new Map();

            for (const [procedureVariant, definitionId] of this.compilingProcedures.entries()) {
                if (procedureTreeCache[procedureVariant]) {
                    const result = procedureTreeCache[procedureVariant];
                    this.procedures[procedureVariant] = result;
                    this.addProcedureDependencies(result.dependedProcedures);
                } else {
                    const isWarp = parseIsWarp(procedureVariant);
                    const generator = new ScriptTreeGenerator(this.thread);
                    generator.setProcedureVariant(procedureVariant);
                    if (isWarp) generator.enableWarp();
                    const compiledProcedure = this.generateScriptTree(generator, definitionId);
                    this.procedures[procedureVariant] = compiledProcedure;
                    procedureTreeCache[procedureVariant] = compiledProcedure;
                }
            }
        }

        // Analyze scripts until no changes are made.
        while (this.analyzeScript(entry));

        const ir = new IntermediateRepresentation();
        ir.entry = entry;
        ir.procedures = this.procedures;
        return ir;
    }
    
    static exports = {
        ScriptTreeGenerator
    }
}

module.exports = IRGenerator;
