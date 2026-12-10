// Desktop fork (section 426): reading maps made in Tiled (the free map editor, mapeditor.org) in its JSON map format
// (".tmj", "JSON map" export). Tile layers (also inside groups), finite ("data") or infinite ("chunks"), CSV (a JSON
// array) or base64, uncompressed, zlib or gzip (through the platform's own DecompressionStream, so no library is
// bundled for it; the answer then comes a moment later); zstd is not supported. A tile's global id keeps Tiled's flip
// bits in its top bits; the id minus its tileset's first id, plus 1, is the Tilemaps extension's tile number.
const Cast = require('../../util/cast');

const FLIP_H = 0x80000000;
const FLIP_V = 0x40000000;
const FLIP_D = 0x20000000;
/** Bit 28 is Tiled's 120° turn of hexagonal maps: ignored. */
const ID_MASK = 0x0fffffff;
/** Groups inside groups deeper than this are not searched. */
const MAX_DEPTH = 64;

/**
 * Tiled swaps x and y (its "diagonal" flip) before flipping; the renderer looks a tile's pixels up with x and y
 * swapped first and flips after, the reverse direction, so with a swap Tiled's two flips trade places.
 * @param {int} gid - a global tile id with its flip bits
 * @returns {int} the extension's turn bits (4 swaps x and y, then 2 flips upside down, then 1 flips left-right)
 */
const turnOf = gid => {
    if (gid & FLIP_D) return 4 | ((gid & FLIP_V) ? 1 : 0) | ((gid & FLIP_H) ? 2 : 0);
    return ((gid & FLIP_H) ? 1 : 0) | ((gid & FLIP_V) ? 2 : 0);
};

/**
 * @param {string} text - the map's JSON text
 * @returns {?object} the map, null when it is not a Tiled map (no "layers" list)
 */
const parse = text => {
    let json = null;
    try {
        json = JSON.parse(text);
    } catch (e) {
        return null;
    }
    return json && typeof json === 'object' && Array.isArray(json.layers) ? json : null;
};

/**
 * @param {object} map - a parsed map
 * @returns {Array<object>} its tile layers in Tiled's order (top of its list first), those in groups included
 */
const tileLayers = map => {
    const out = [];
    const walk = (layers, depth) => {
        if (!Array.isArray(layers) || depth > MAX_DEPTH) return;
        for (const layer of layers) {
            if (!layer || typeof layer !== 'object') continue;
            if (layer.type === 'tilelayer') out.push(layer);
            else if (layer.type === 'group') walk(layer.layers, depth + 1);
        }
    };
    walk(map.layers, 0);
    return out;
};

/**
 * @param {object} tileset - a tileset entry
 * @returns {string} its name; an external one ("source") the file's name without folders and extension
 */
const tilesetName = tileset => {
    if (typeof tileset.name === 'string') return tileset.name;
    const source = typeof tileset.source === 'string' ? tileset.source : '';
    return source.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
};

/**
 * @param {object} map - a parsed map
 * @returns {Array<object>} its tilesets with a valid first id, in the map's order
 */
const tilesets = map => (Array.isArray(map.tilesets) ? map.tilesets : [])
    .filter(tileset => tileset && typeof tileset === 'object' && Number.isInteger(tileset.firstgid) &&
        tileset.firstgid >= 1 && tileset.firstgid <= ID_MASK);

/**
 * @param {Array<object>} items - layers or tilesets
 * @param {*} value - a name, or a number counted from 1
 * @param {Function} nameOf - an item's name
 * @returns {?object} the item with that name, else the one at that number
 */
const pick = (items, value, nameOf) => {
    const text = Cast.toString(value);
    const named = items.find(item => nameOf(item) === text);
    if (named) return named;
    const number = Cast.toNumber(text);
    return text.trim() !== '' && Number.isInteger(number) && number >= 1 && number <= items.length ?
        items[number - 1] : null;
};

/**
 * @param {Uint8Array} bytes - 4 bytes per tile, little-endian
 * @param {int} count - tiles expected
 * @returns {?Uint32Array} the global ids, null when the length is wrong
 */
const idsFromBytes = (bytes, count) => {
    if (bytes.length !== count * 4) return null;
    const ids = new Uint32Array(count);
    for (let i = 0, j = 0; i < count; i++, j += 4) {
        ids[i] = (bytes[j] | (bytes[j + 1] << 8) | (bytes[j + 2] << 16) | (bytes[j + 3] << 24)) >>> 0;
    }
    return ids;
};

/**
 * @param {*} data - a layer's or chunk's "data"
 * @param {*} encoding - the layer's "encoding"
 * @param {*} compression - the layer's "compression"
 * @param {int} count - tiles expected
 * @returns {?(Uint32Array|Promise<?Uint32Array>)} the global ids (a promise when compressed), null when unreadable
 */
const decode = (data, encoding, compression, count) => {
    if (Array.isArray(data)) {
        if (data.length !== count) return null;
        // numbers as Tiled writes them (up to 2^32 - 1); anything else counts as an empty tile
        const ids = new Uint32Array(count);
        for (let i = 0; i < count; i++) {
            const value = data[i];
            if (typeof value === 'number') ids[i] = value;
        }
        return ids;
    }
    if (typeof data !== 'string' || encoding !== 'base64') return null;
    let bytes;
    try {
        const binary = atob(data.trim());
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch (e) {
        return null;
    }
    if (!compression) return idsFromBytes(bytes, count);
    const format = {zlib: 'deflate', gzip: 'gzip'}[compression];
    if (!format || typeof DecompressionStream === 'undefined') return null;
    try {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
        return new Response(stream).arrayBuffer()
            .then(buffer => idsFromBytes(new Uint8Array(buffer), count), () => null);
    } catch (e) {
        return null;
    }
};

/**
 * @param {object} tileset - a tileset entry
 * @returns {?Array<int>} the tile numbers whose "solid" property is true; null when no tile has that property
 */
const solidTiles = tileset => {
    if (!Array.isArray(tileset.tiles)) return null;
    let found = false;
    const solid = [];
    for (const tile of tileset.tiles) {
        if (!tile || !Array.isArray(tile.properties) || !Number.isInteger(tile.id)) continue;
        const property = tile.properties.find(item => item && typeof item.name === 'string' &&
            item.name.toLowerCase() === 'solid');
        if (!property) continue;
        found = true;
        if ((property.value === true || property.value === 'true') && tile.id >= 0 && tile.id < 0xffff) {
            solid.push(tile.id + 1);
        }
    }
    return found ? solid : null;
};

/**
 * Everything needed to load one tile layer, its tiles not yet turned into tile values.
 * @param {object} map - a parsed map
 * @param {*} layerValue - the layer's name or number
 * @param {*} tilesetValue - the tileset's name or number
 * @param {int} maxTiles - most tiles allowed
 * @returns {?{parts: Array<object>, first: int, last: int, solid: ?Array<int>}} the layer's rectangles
 *     ({x, y, width, height, ids}: ids a Uint32Array or a promise of one, null when unreadable), the tileset's
 *     first and last global id, its solid tiles; null when the layer, the tileset or a rectangle is not usable
 */
const layerPlan = (map, layerValue, tilesetValue, maxTiles) => {
    const layer = pick(tileLayers(map), layerValue, item => Cast.toString(item.name));
    const sets = tilesets(map);
    const tileset = pick(sets, tilesetValue, tilesetName);
    if (!layer || !tileset) return null;
    const next = sets.map(item => item.firstgid).filter(gid => gid > tileset.firstgid);
    const last = Math.min(tileset.firstgid + 0xfffe, next.length ? Math.min(...next) - 1 : ID_MASK);
    const offsetX = Number.isInteger(layer.x) ? layer.x : 0;
    const offsetY = Number.isInteger(layer.y) ? layer.y : 0;
    const sources = Array.isArray(layer.chunks) ? layer.chunks : [layer];
    const parts = [];
    let total = 0;
    for (const source of sources) {
        if (!source || typeof source !== 'object') return null;
        const {width, height} = source;
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return null;
        total += width * height;
        if (total > maxTiles) return null;
        const isChunk = source !== layer;
        const x = (isChunk ? source.x : 0) + offsetX;
        const y = (isChunk ? source.y : 0) + offsetY;
        if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
        const ids = decode(source.data, layer.encoding, layer.compression, width * height);
        if (ids === null) return null;
        parts.push({x, y, width, height, ids});
    }
    return {parts, first: tileset.firstgid, last, solid: solidTiles(tileset)};
};

/**
 * Turn global ids into tile values in place: tiles of other tilesets become empty.
 * @param {Uint32Array} ids - global ids with flip bits
 * @param {int} first - the tileset's first global id
 * @param {int} last - its last
 * @returns {Uint32Array} the same array, now tile values (number | turn << 16)
 */
const toValues = (ids, first, last) => {
    for (let i = 0; i < ids.length; i++) {
        const gid = ids[i];
        const id = gid & ID_MASK;
        ids[i] = id < first || id > last ? 0 : (id - first + 1) | (turnOf(gid) << 16);
    }
    return ids;
};

module.exports = {parse, tileLayers, tilesets, tilesetName, layerPlan, toValues, turnOf};
