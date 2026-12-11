// Desktop fork (section 419): the tiles of one tilemap of the Tilemaps extension, in chunks of CHUNK x CHUNK tiles
// kept only where tiles were set, so a map has no size and may use negative columns and rows. Each chunk's data is the
// texture the renderer draws it with (scratch-render pm-tilemap.js reads this object, see the top of that file):
// per tile R, G = tile number (1..65535, 0 = empty), B = turn bits (4 swaps x and y, 2 flips upside down,
// 1 flips left-right), A = 255 when set. A tile value is number | turn << 16.
const CHUNK = 32;
const SHIFT = 5;
/** Columns and rows are whole numbers below this in size. */
const LIMIT = 1 << 24;
const KEY_OFFSET = 1 << 20;
const KEY_SPAN = 1 << 21;

const chunkKey = (cx, cy) => ((cy + KEY_OFFSET) * KEY_SPAN) + cx + KEY_OFFSET;

class TileLayer {
    constructor () {
        this.chunkSize = CHUNK;
        /** key -> {key, cx, cy, data, count, version} */
        this.chunks = new Map();
        /** The chunk rectangle {x0, y0, x1, y1} of all chunks with tiles, or null. */
        this.bounds = null;
        /** Changes whenever chunks are added or removed. */
        this.serial = 0;
        this._chunksChanged = false;
        /** Section 425: which tile numbers are solid, 1 each (index = tile number); null while all are. */
        this.solid = null;
        /** Section 433: changes whenever which tile numbers are solid changes (the renderer's joined tile shapes). */
        this.solidVersion = 0;
    }

    /**
     * Section 433: the chunk at chunk coordinates, for the renderer (read only).
     * @param {int} cx - chunk column
     * @param {int} cy - chunk row
     * @returns {?object} the chunk, undefined when it has no tiles
     */
    chunkAt (cx, cy) {
        return this.chunks.get(chunkKey(cx, cy));
    }

    /**
     * Section 425: touching the map, rays, "move out of" and Pathfinding see only solid tiles.
     * @param {int} number - a tile number (1..65535)
     * @returns {boolean} whether tiles with that number are solid
     */
    isSolid (number) {
        return this.solid === null || this.solid[number] === 1;
    }

    /**
     * @param {int} number - a tile number (1..65535)
     * @param {boolean} solid - solid or not
     */
    setSolid (number, solid) {
        if (this.isSolid(number) === solid) return;
        if (this.solid === null) this.solid = new Uint8Array(0x10000).fill(1);
        this.solid[number] = solid ? 1 : 0;
        this.solidVersion++;
    }

    /**
     * @param {boolean} solid - make every tile number solid, or none
     */
    setAllSolid (solid) {
        this.solid = solid ? null : new Uint8Array(0x10000);
        this.solidVersion++;
    }

    /**
     * @returns {?Array<Array<int>>} the solid tile numbers as [first, last] runs; null while all are solid
     */
    solidRuns () {
        if (this.solid === null) return null;
        const runs = [];
        for (let n = 1; n <= 0xffff; n++) {
            if (this.solid[n] !== 1) continue;
            const start = n;
            while (n < 0xffff && this.solid[n + 1] === 1) n++;
            runs.push([start, n]);
        }
        return runs;
    }

    /**
     * @param {?Array<Array<int>>} runs - as solidRuns gives them
     */
    loadSolidRuns (runs) {
        this.solidVersion++;
        if (!Array.isArray(runs)) {
            this.solid = null;
            return;
        }
        this.solid = new Uint8Array(0x10000);
        for (const run of runs) {
            if (!Array.isArray(run)) continue;
            const first = Math.max(1, Math.floor(Number(run[0])));
            const last = Math.min(0xffff, Math.floor(Number(run[1])));
            if (first <= last) this.solid.fill(1, first, last + 1);
        }
    }

    /**
     * @param {number} column - a column
     * @param {number} row - a row
     * @returns {boolean} whether it can hold a tile (whole numbers within LIMIT)
     */
    static inRange (column, row) {
        return Number.isInteger(column) && Number.isInteger(row) &&
            column > -LIMIT && column < LIMIT && row > -LIMIT && row < LIMIT;
    }

    _chunk (cx, cy, make) {
        const key = chunkKey(cx, cy);
        let chunk = this.chunks.get(key);
        if (!chunk && make) {
            chunk = {key, cx, cy, data: new Uint8Array(CHUNK * CHUNK * 4), count: 0, version: 0};
            this.chunks.set(key, chunk);
            this._chunksChanged = true;
        }
        return chunk;
    }

    /**
     * @param {int} column - a column (inRange)
     * @param {int} row - a row (inRange)
     * @returns {int} the tile there: number | turn << 16, 0 when empty
     */
    tileAt (column, row) {
        const chunk = this.chunks.get(chunkKey(column >> SHIFT, row >> SHIFT));
        if (!chunk) return 0;
        const i = (((row & (CHUNK - 1)) * CHUNK) + (column & (CHUNK - 1))) * 4;
        const data = chunk.data;
        return data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
    }

    /**
     * @param {int} column - a column (inRange)
     * @param {int} row - a row (inRange)
     * @param {int} value - number | turn << 16 (number 0: empty, turn ignored)
     */
    setTile (column, row, value) {
        const chunk = this._chunk(column >> SHIFT, row >> SHIFT, value !== 0);
        if (chunk) this._write(chunk, (((row & (CHUNK - 1)) * CHUNK) + (column & (CHUNK - 1))) * 4, value);
    }

    _write (chunk, i, value) {
        const data = chunk.data;
        const id = value & 0xffff;
        const was = data[i] !== 0 || data[i + 1] !== 0;
        const turn = id === 0 ? 0 : (value >>> 16) & 7;
        if (data[i] === (id & 0xff) && data[i + 1] === (id >> 8) && data[i + 2] === turn) return;
        data[i] = id & 0xff;
        data[i + 1] = id >> 8;
        data[i + 2] = turn;
        data[i + 3] = id === 0 ? 0 : 255;
        chunk.version++;
        if (was !== (id !== 0)) {
            chunk.count += id === 0 ? -1 : 1;
            if (chunk.count === 0 || (chunk.count === 1 && id !== 0)) this._chunksChanged = true;
        }
    }

    /**
     * Calls visit once per chunk over a rectangle of tiles (inclusive, inRange corners) with the part of the chunk
     * inside it: visit(chunk, top, bottom, left, right) in the chunk's own rows and columns (0..CHUNK - 1).
     * @param {int} column1 - left column
     * @param {int} row1 - top row
     * @param {int} column2 - right column
     * @param {int} row2 - bottom row
     * @param {boolean} make - make missing chunks (otherwise they are skipped)
     * @param {Function} visit - called for each chunk
     */
    _eachChunk (column1, row1, column2, row2, make, visit) {
        for (let cy = row1 >> SHIFT; cy <= row2 >> SHIFT; cy++) {
            for (let cx = column1 >> SHIFT; cx <= column2 >> SHIFT; cx++) {
                const chunk = this._chunk(cx, cy, make);
                if (!chunk) continue;
                visit(chunk,
                    Math.max(row1, cy * CHUNK) - (cy * CHUNK), Math.min(row2, (cy * CHUNK) + CHUNK - 1) - (cy * CHUNK),
                    Math.max(column1, cx * CHUNK) - (cx * CHUNK),
                    Math.min(column2, (cx * CHUNK) + CHUNK - 1) - (cx * CHUNK));
            }
        }
    }

    /**
     * Set every tile of a rectangle (inclusive, inRange corners).
     * @param {int} column1 - left column
     * @param {int} row1 - top row
     * @param {int} column2 - right column
     * @param {int} row2 - bottom row
     * @param {int} value - number | turn << 16
     */
    fill (column1, row1, column2, row2, value) {
        this._eachChunk(column1, row1, column2, row2, value !== 0, (chunk, top, bottom, left, right) => {
            for (let y = top; y <= bottom; y++) {
                for (let x = left; x <= right; x++) this._write(chunk, ((y * CHUNK) + x) * 4, value);
            }
        });
    }

    /**
     * Section 426: set a rectangle of tiles from an array, row by row (one chunk lookup per chunk, not per tile).
     * @param {int} column - its left column (it and its right column inRange)
     * @param {int} row - its top row (it and its bottom row inRange)
     * @param {int} width - columns, at least 1
     * @param {int} height - rows, at least 1
     * @param {Uint32Array} values - width * height tile values (number | turn << 16, 0 = empty)
     */
    putGrid (column, row, width, height, values) {
        this._eachChunk(column, row, column + width - 1, row + height - 1, true, (chunk, top, bottom, left, right) => {
            const dx = (chunk.cx * CHUNK) - column;
            const dy = (chunk.cy * CHUNK) - row;
            for (let y = top; y <= bottom; y++) {
                const start = ((y + dy) * width) + dx;
                for (let x = left; x <= right; x++) this._write(chunk, ((y * CHUNK) + x) * 4, values[start + x]);
            }
        });
    }

    clear () {
        if (this.chunks.size === 0) return;
        this.chunks = new Map();
        this._chunksChanged = true;
    }

    /**
     * Ends a change: drops chunks left empty and works the bounds out again.
     * @returns {boolean} whether the chunks changed
     */
    commit () {
        if (!this._chunksChanged) return false;
        this._chunksChanged = false;
        let bounds = null;
        for (const [key, chunk] of this.chunks) {
            if (chunk.count === 0) {
                this.chunks.delete(key);
                continue;
            }
            if (bounds === null) {
                bounds = {x0: chunk.cx, y0: chunk.cy, x1: chunk.cx, y1: chunk.cy};
            } else {
                bounds.x0 = Math.min(bounds.x0, chunk.cx);
                bounds.y0 = Math.min(bounds.y0, chunk.cy);
                bounds.x1 = Math.max(bounds.x1, chunk.cx);
                bounds.y1 = Math.max(bounds.y1, chunk.cy);
            }
        }
        this.bounds = bounds;
        this.serial++;
        return true;
    }

    /**
     * @returns {?{left: int, top: int, right: int, bottom: int}} the columns and rows that hold tiles (inclusive)
     */
    usedArea () {
        let area = null;
        for (const chunk of this.chunks.values()) {
            if (chunk.count === 0) continue;
            const data = chunk.data;
            for (let i = 3; i < data.length; i += 4) {
                if (data[i] === 0) continue;
                const tile = (i - 3) / 4;
                const column = (chunk.cx * CHUNK) + (tile & (CHUNK - 1));
                const row = (chunk.cy * CHUNK) + (tile >> SHIFT);
                if (area === null) {
                    area = {left: column, top: row, right: column, bottom: row};
                } else {
                    if (column < area.left) area.left = column;
                    if (column > area.right) area.right = column;
                    if (row < area.top) area.top = row;
                    if (row > area.bottom) area.bottom = row;
                }
            }
        }
        return area;
    }

    /**
     * @returns {object} chunk "cx,cy" -> its tiles in rows, run-length coded: "value" or "value*count", comma separated
     */
    toJSON () {
        const chunks = {};
        for (const chunk of this.chunks.values()) {
            if (chunk.count === 0) continue;
            const data = chunk.data;
            const runs = [];
            let last = -1;
            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
                const value = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
                if (value === last) {
                    count++;
                    continue;
                }
                if (count) runs.push(count > 1 ? `${last}*${count}` : `${last}`);
                last = value;
                count = 1;
            }
            runs.push(count > 1 ? `${last}*${count}` : `${last}`);
            chunks[`${chunk.cx},${chunk.cy}`] = runs.join(',');
        }
        return chunks;
    }

    /**
     * @param {object} chunks - what toJSON gave
     */
    load (chunks) {
        this.clear();
        if (!chunks || typeof chunks !== 'object') return;
        for (const [name, text] of Object.entries(chunks)) {
            const [cx, cy] = name.split(',').map(Number);
            if (typeof text !== 'string' || !TileLayer.inRange(cx * CHUNK, cy * CHUNK)) continue;
            const chunk = this._chunk(cx, cy, true);
            let tile = 0;
            for (const run of text.split(',')) {
                const [value, times] = run.split('*').map(Number);
                const count = times === undefined ? 1 : times;
                for (let n = 0; n < count && tile < CHUNK * CHUNK; n++, tile++) {
                    this._write(chunk, tile * 4, (value >>> 0) & 0x7ffff);
                }
            }
        }
        this.commit();
    }
}

module.exports = TileLayer;
