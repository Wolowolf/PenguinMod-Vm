// Desktop fork (section 462): an extension palette laid out by a template (`orderBlocks` of a dynamic extension).
// `%opcode>` in the template marks where the block with that opcode goes; places of blocks the palette leaves out
// (hidden, or filtered for this sprite or the stage) stay empty. Numbered places shifted whenever a block was added,
// removed, hidden or filtered (Events Expansion showed some blocks twice and others never).
/**
 * @param {string} template The palette XML with %opcode> places.
 * @param {string} id The extension's ID.
 * @param {Array<string>} extensionBlocks The XML of each block the palette shows.
 * @returns {string} The palette XML.
 */
const placeBlocks = (template, id, extensionBlocks) => {
    let xml = template;
    const type = new RegExp(`type="${id}_([A-Za-z0-9_]+)"`);
    for (const block of extensionBlocks) {
        const match = type.exec(block);
        if (match) xml = xml.replace(`%${match[1]}>`, () => block);
    }
    return xml.replace(/%[A-Za-z0-9_]+>/g, '');
};

module.exports = placeBlocks;
