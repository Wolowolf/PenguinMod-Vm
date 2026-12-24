/**
 * Desktop fork (section 503): turns the blocks of one sprite or the stage in a project file into its scripts (moved
 * here from sb3.js). Reached through compiler/parts.js: a game whose scripts came compiled does not carry this file.
 */
const Variable = require('../engine/variable');
const log = require('../util/log');
const uid = require('../util/uid');
const getExtensionIdForOpcode = require('../extension-support/extension-id-for-opcode');
const OldExtensions = require('./extension patcher');
const {
    INPUT_SAME_BLOCK_SHADOW,
    INPUT_BLOCK_NO_SHADOW,
    MATH_NUM_PRIMITIVE,
    POSITIVE_NUM_PRIMITIVE,
    WHOLE_NUM_PRIMITIVE,
    INTEGER_NUM_PRIMITIVE,
    ANGLE_NUM_PRIMITIVE,
    COLOR_PICKER_PRIMITIVE,
    TEXT_PRIMITIVE,
    BROADCAST_PRIMITIVE,
    VAR_PRIMITIVE,
    LIST_PRIMITIVE,
    LONE_FIELD
} = require('./sb3-constants');

const hasOwnProperty = Object.prototype.hasOwnProperty;

// the list of blocks and there replacements for jwUnite
const uniteReplacments = {
    'jwUnite_always': 'event_always',
    'jwUnite_whenanything': 'event_whenanything',
    'jwUnite_getspritewithattrib': 'sensing_getspritewithattrib',
    'jwUnite_backToGreenFlag': 'control_backToGreenFlag',
    'jwUnite_trueBoolean': 'operator_trueBoolean',
    'jwUnite_falseBoolean': 'operator_falseBoolean',
    'jwUnite_randomBoolean': 'operator_randomBoolean',
    'jwUnite_mobile': 'sensing_mobile',
    'jwUnite_thing_is_text': 'sensing_thing_is_text',
    'jwUnite_thing_is_number': 'sensing_thing_is_number',
    'jwUnite_if_return_else_return': 'control_if_return_else_return',
    'jwUnite_indexOfTextInText': 'operator_indexOfTextInText',
    'jwUnite_replaceAll': 'operator_replaceAll',
    'jwUnite_readLineInMultilineText': 'operator_readLineInMultilineText',
    'jwUnite_newLine': 'operator_newLine',
    'jwUnite_stringify': 'operator_stringify',
    'jwUnite_lerpFunc': 'operator_lerpFunc',
    'jwUnite_constrainnumber': 'operator_constrainnumber'
};

// extensions to be patched by the extension patcher
const ExtensionPatches = {
    // maybe this patch should be moved outside of something called **Extension**Patches but i dont know
    "operators": (_, object) => { // fix expandable join using the wrong prefix
        let blocks = object.blocks;
        const blockIDs = Object.keys(blocks);

        for (let block, idx = 0; idx < blockIDs.length; idx++) {
            block = blocks[blockIDs[idx]];
            if (typeof block !== 'object' || Array.isArray(block)) continue;
            
            if (block.opcode === "operators_expandablejoininputs") {
                block.opcode = "operator_expandablejoininputs";
            }
            blocks[blockIDs[idx]] = block;
        }
        object.blocks = blocks;
    },
    "jwUnite": (extensions, object, runtime) => {
        extensions.extensionIDs.delete("jwUnite");
        let blocks = object.blocks;
        const blockIDs = Object.keys(blocks);

        for (let block, idx = 0; idx < blockIDs.length; idx++) {
            block = blocks[blockIDs[idx]];
            if (typeof block !== 'object' || Array.isArray(block)) continue;
            // handle all 1:1 blocks
            if (uniteReplacments[block.opcode]) {
                block.opcode = uniteReplacments[block.opcode];
            }
            blocks[blockIDs[idx]] = block;
        }
        object.blocks = blocks;
    },
};

/**
 * Deserialize a block input descriptors. This is either a
 * block id or a serialized primitive, e.g. an array
 * (see serializePrimitiveBlock function).
 * @param {string | array} inputDescOrId The block input descriptor to be serialized.
 * @param {string} parentId The id of the parent block for this input block.
 * @param {boolean} isShadow Whether or not this input block is a shadow.
 * @param {object} blocks The entire blocks object currently in the process of getting serialized.
 * @return {object} The deserialized input descriptor.
 */
const deserializeInputDesc = function (inputDescOrId, parentId, isShadow, blocks) {
    if (!Array.isArray(inputDescOrId)) return inputDescOrId;
    const primitiveObj = Object.create(null);
    const newId = uid();
    primitiveObj.id = newId;
    primitiveObj.next = null;
    primitiveObj.parent = parentId;
    primitiveObj.shadow = isShadow;
    primitiveObj.inputs = Object.create(null);
    // need a reference to parent id
    switch (inputDescOrId[0]) {
    case MATH_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case POSITIVE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_positive_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case WHOLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_whole_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case INTEGER_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_integer';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case ANGLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_angle';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case COLOR_PICKER_PRIMITIVE: {
        primitiveObj.opcode = 'colour_picker';
        primitiveObj.fields = {
            COLOUR: {
                name: 'COLOUR',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case TEXT_PRIMITIVE: {
        primitiveObj.opcode = 'text';
        primitiveObj.fields = {
            TEXT: {
                name: 'TEXT',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case BROADCAST_PRIMITIVE: {
        primitiveObj.opcode = 'event_broadcast_menu';
        primitiveObj.fields = {
            BROADCAST_OPTION: {
                name: 'BROADCAST_OPTION',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.BROADCAST_MESSAGE_TYPE
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case VAR_PRIMITIVE: {
        primitiveObj.opcode = 'data_variable';
        primitiveObj.fields = {
            VARIABLE: {
                name: 'VARIABLE',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.SCALAR_TYPE
            }
        };
        if (inputDescOrId.length > 3) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        break;
    }
    case LIST_PRIMITIVE: {
        primitiveObj.opcode = 'data_listcontents';
        primitiveObj.fields = {
            LIST: {
                name: 'LIST',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.LIST_TYPE
            }
        };
        if (inputDescOrId.length > 3) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        break;
    }
    case LONE_FIELD: {
        primitiveObj.opcode = inputDescOrId[1];
        primitiveObj.fields = {
            [inputDescOrId[2]]: inputDescOrId[3]
        };
        if (inputDescOrId.length > 4) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[4];
            primitiveObj.y = inputDescOrId[5];
        }
        break;
    }
    default: {
        log.error(`Found unknown primitive type during deserialization: ${JSON.stringify(inputDescOrId)}`);
        return null;
    }
    }
    blocks[newId] = primitiveObj;
    return newId;
};

/**
 * Deserialize the given block inputs.
 * @param {object} inputs The inputs to deserialize.
 * @param {string} parentId The block id of the parent block
 * @param {object} blocks The object representing the entire set of blocks currently
 * in the process of getting deserialized.
 * @return {object} The deserialized and uncompressed inputs.
 */
const deserializeInputs = function (inputs, parentId, blocks) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj = {};
    for (const inputName in inputs) {
        if (!hasOwnProperty.call(inputs, inputName)) continue;
        const inputDescArr = inputs[inputName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(inputDescArr)) continue;
        let block = null;
        let shadow = null;
        const blockShadowInfo = inputDescArr[0];
        if (blockShadowInfo === INPUT_SAME_BLOCK_SHADOW) {
            // block and shadow are the same id, and only one is provided
            block = shadow = deserializeInputDesc(inputDescArr[1], parentId, true, blocks);
        } else if (blockShadowInfo === INPUT_BLOCK_NO_SHADOW) {
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks);
        } else { // assume INPUT_DIFF_BLOCK_SHADOW
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks);
            shadow = deserializeInputDesc(inputDescArr[2], parentId, true, blocks);
        }
        obj[inputName] = {
            name: inputName,
            block: block,
            shadow: shadow
        };
    }
    return obj;
};

/**
 * Deserialize the given block fields.
 * @param {object} fields The fields to be deserialized
 * @return {object} The deserialized and uncompressed block fields.
 */
const deserializeFields = function (fields) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj = {};
    for (const fieldName in fields) {
        if (!hasOwnProperty.call(fields, fieldName)) continue;
        const fieldDescArr = fields[fieldName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(fieldDescArr)) continue;
        obj[fieldName] = {
            name: fieldName,
            value: fieldDescArr[0]
        };
        if (fieldDescArr.length > 1) {
            obj[fieldName].id = fieldDescArr[1];
        }
        if (fieldDescArr.length > 2) {
            obj[fieldName].variableType = fieldDescArr[2];
        }
        // "old" compat code :bleh:
        if (fieldName === 'BROADCAST_OPTION') {
            obj[fieldName].variableType = Variable.BROADCAST_MESSAGE_TYPE;
        } else if (fieldName === 'VARIABLE') {
            obj[fieldName].variableType = Variable.SCALAR_TYPE;
        } else if (fieldName === 'LIST') {
            obj[fieldName].variableType = Variable.LIST_TYPE;
        }
    }
    return obj;
};

/**
 * Covnert serialized INPUT and FIELD primitives back to hydrated block templates.
 * Should be able to deserialize a format that has already been deserialized.  The only
 * "east" path to adding new targets/code requires going through deserialize, so it should
 * work with pre-parsed deserialized blocks.
 *
 * @param {object} blocks Serialized SB3 "blocks" property of a target. Will be mutated.
 * @return {object} input is modified and returned
 */
const deserializeBlocks = function (blocks) {
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) {
            continue;
        }
        const block = blocks[blockId];
        if (Array.isArray(block)) {
            // this is one of the primitives
            // delete the old entry in object.blocks and replace it with the
            // deserialized object
            delete blocks[blockId];
            deserializeInputDesc(block, null, false, blocks);
            continue;
        }
        block.id = blockId; // add id back to block since it wasn't serialized
        block.inputs = deserializeInputs(block.inputs, blockId, blocks);
        block.fields = deserializeFields(block.fields);
    }
    return blocks;
};

/**
 * Convert a Procedure Block to a PenguinMod-acceptable format (TurboWarp compatibility)
 * @param {!object} blockJSON - blockJSON for a block
 * @param {!object} blocks - all blocks in the sprite container
 */
const convertProcedureCompat = function (blockJSON, blocks) {
  if (blockJSON.opcode === 'procedures_return') {
      blockJSON.inputs.return = blockJSON.inputs.VALUE;
      blockJSON.inputs.return.name = "return";
      delete blockJSON.inputs.VALUE;

      // climb stack tree to change the procedure to returnable
      let thisBlock = blockJSON;
      let parent = thisBlock.parent;
      while (parent !== null) {
          if (parent) {
              thisBlock = blocks._blocks[parent];
              parent = thisBlock?.parent ?? null;
          }
      }
      if (thisBlock && thisBlock.opcode === 'procedures_definition') {
          thisBlock.opcode = 'procedures_definition_return';
          const proto = blocks._blocks[thisBlock.inputs.custom_block.block];
          proto.mutation.returns = 'true';
      }
  } else if (blockJSON.opcode === 'procedures_call') {
      const defineId = blocks.getProcedureDefinition(blockJSON.mutation.proccode);
      if (defineId) {
          const protoId = blocks._blocks[defineId].inputs.custom_block.block;
          if (blocks._blocks[protoId].mutation.returns === 'true') {
              blockJSON.mutation.returns = 'true';
          }
      }

      // check if we're not in a reporter slot
      const parent = blocks._blocks[blockJSON.parent];
      if (parent) {
          if (parent.next === blockJSON.id) blockJSON.mutation.returns = 'false';
          else {
              // we could be in a branch
              for (const input of Object.values(parent.inputs)) {
                  if (input.block === blockJSON.id && input.name.startsWith('SUBSTACK')) {
                      blockJSON.mutation.returns = 'false';
                      break;
                  }
              }
          }
      }
  }
};

/**
 * Better Comments (SharkPool's SPcomments extension) is part of the editor now. Its "place me in
 * project to save" block (TurboWarp copies) is taken out of the scripts before they are loaded.
 * @param {object} blocks The raw blocks of one sprite or the stage from the project file.
 */
const removeBetterCommentsBlocks = function (blocks) {
    for (const id of Object.keys(blocks)) {
        const block = blocks[id];
        if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
        if (typeof block.opcode !== 'string' || !block.opcode.startsWith('SPcomments_')) continue;
        const parent = block.parent && blocks[block.parent];
        const next = block.next && blocks[block.next];
        if (parent && parent.next === id) parent.next = block.next || null;
        if (next) {
            next.parent = parent ? block.parent : null;
            if (!parent) {
                next.topLevel = true;
                next.x = block.x;
                next.y = block.y;
            }
        }
        delete blocks[id];
    }
};

/**
 * @param {object} object The sprite or stage from project.json; its blocks are changed.
 * @param {Blocks} blocks The block container to fill.
 * @param {Runtime} runtime The runtime.
 * @param {ImportedExtensionsInfo} extensions The extension info being collected for this project.
 * @param {boolean} fromSingleSprite Whether it is a sprite added to the open project.
 */
const loadBlocks = function (object, blocks, runtime, extensions, fromSingleSprite) {
    const patcher = new OldExtensions(runtime);
    patcher.registerExtensions(ExtensionPatches);
    removeBetterCommentsBlocks(object.blocks);
    // register and patch extensions
    for (const blockId in object.blocks) {
        if (!object.blocks.hasOwnProperty(blockId)) continue;
        const blockJSON = object.blocks[blockId];
        // this is a internal constant and cant be patched
        if (typeof blockJSON !== 'object' || Array.isArray(blockJSON)) continue;
        const extensionID = getExtensionIdForOpcode(blockJSON.opcode);
        const isPatched = patcher.patchExists(extensionID);
        if (isPatched) {
            patcher.runExtensionPatch(extensionID, extensions, object);
        }
    }

    deserializeBlocks(object.blocks);
    // Take a second pass to create objects and add extensions
    const _converterCache = [];
    for (const blockId in object.blocks) {
        if (!object.blocks.hasOwnProperty(blockId)) continue;
        const blockJSON = object.blocks[blockId];

        // special imports
        if (fromSingleSprite && runtime._stageTarget) {
            const stage = runtime._stageTarget;

            if (blockJSON.opcode === 'event_broadcast_menu') {
                // add missing broadcasts
                const msgInfo = blockJSON.fields.BROADCAST_OPTION;
                if (!stage.lookupBroadcastMsg('', msgInfo.value)) {
                    stage.createVariable(msgInfo.id, msgInfo.value, 'broadcast_msg', false);
                } 
            }
        }

        // flag for conversion
        if (runtime.origin === 'TurboWarp') {
            if (blockJSON.opcode === 'procedures_call' || blockJSON.opcode === 'procedures_return') {
                _converterCache.push(blockJSON);
            }
        }
        blocks.createBlock(blockJSON);
    }

    // convert TurboWarp custom reporters to PenguinMod's format
    if (runtime.origin === 'TurboWarp') for (const block of _converterCache) convertProcedureCompat(block, blocks);
};

module.exports = loadBlocks;
