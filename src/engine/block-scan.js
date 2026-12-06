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

module.exports = {usedKeys, broadcastIds};
