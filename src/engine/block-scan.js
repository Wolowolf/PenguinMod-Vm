/**
 * Desktop fork (section 404): what the engine reads from a block container's blocks besides running them. A
 * container loaded from a compiled table (compiler/compiled-table.js) has no blocks: the table keeps these answers
 * (its `scan`).
 */

/**
 * The key names its key blocks choose ("when key pressed", "key pressed?" with its own menu), for the gamepad's
 * default keys (web-shared/gamepad-controls.js).
 * @param {Blocks} blocks The block container.
 * @returns {Array<string>} The keys as the blocks name them ("space", "a", ...).
 */
const usedKeys = blocks => {
    if (blocks._pmTable) return blocks._pmTable.scan.keys;
    const keys = [];
    for (const id in blocks._blocks) {
        const block = blocks._blocks[id];
        if (block.opcode !== 'event_whenkeypressed' && block.opcode !== 'event_whenkeyhit' &&
            block.opcode !== 'sensing_keyoptions') continue;
        // For blocks like "key (my variable) pressed?", the sensing_keyoptions still exists but has a null parent.
        if (block.opcode === 'sensing_keyoptions' && !block.parent) continue;
        keys.push(block.fields.KEY_OPTION.value);
    }
    return keys;
};

/**
 * The broadcast messages its blocks choose in a menu: the others are deleted when the workspace is updated
 * (virtual-machine.js emitWorkspaceUpdate).
 * @param {Blocks} blocks The block container.
 * @returns {Array<string>} Their variable ids.
 */
const broadcastIds = blocks => {
    if (blocks._pmTable) return blocks._pmTable.scan.broadcasts;
    const ids = [];
    for (const id in blocks._blocks) {
        const field = blocks._blocks[id].fields.BROADCAST_OPTION;
        if (field) ids.push(field.id);
    }
    return ids;
};

/**
 * Section 405: the camera's face blocks (turbowarp_gallery/lab/face-sensing.js loads its face detector only for a
 * project that has one of them).
 */
const FACE_OPCODES = new Set([
    'videoSensing_goToPart',
    'videoSensing_pointInFaceTiltDirection',
    'videoSensing_setSizeToFaceSize',
    'videoSensing_whenTilted',
    'videoSensing_whenSpriteTouchesPart',
    'videoSensing_whenFaceDetected',
    'videoSensing_faceIsDetected',
    'videoSensing_faceTilt',
    'videoSensing_faceSize'
]);

/**
 * Section 405: whether the container has a face block.
 * @param {Blocks} blocks The block container.
 * @returns {boolean} True if it has one.
 */
const usesFaceBlocks = blocks => {
    if (blocks._pmTable) return blocks._pmTable.scan.face === true;
    for (const id in blocks._blocks) {
        if (FACE_OPCODES.has(blocks._blocks[id].opcode)) return true;
    }
    return false;
};

/**
 * Section 405: the message an Events Expansion "when I receive (reporter)" hat waits for (its MSG input).
 * @param {Blocks} blocks The block container.
 * @param {string} hatId The hat's id.
 * @returns {?object} {name} for a typed or chosen message (as the block holds it), {reporter: <block id>} for a
 *     reporter, which must run to give the message; null when the hat has no input.
 */
const hatMessage = (blocks, hatId) => {
    if (blocks._pmTable) return blocks._pmTable.hatMessage(hatId);
    const hat = blocks.getBlock(hatId);
    const input = hat && hat.inputs.MSG && blocks.getBlock(hat.inputs.MSG.block);
    if (!input) return null;
    if (input.opcode === 'text') return {name: input.fields.TEXT.value};
    if (input.opcode === 'event_broadcast_menu') return {name: input.fields.BROADCAST_OPTION.value};
    return {reporter: input.id};
};

module.exports = {usedKeys, broadcastIds, usesFaceBlocks, hatMessage};
