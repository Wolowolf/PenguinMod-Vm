// Desktop fork (section 421): Pathfinding. A* over a grid of cells kept in typed arrays, with a binary heap, so games
// need no A* written in blocks. One grid per project (made by scripts, not saved); the last path each sprite found is
// kept per sprite until its next search. A grid can be made from a tile map of the Tilemaps extension (section 419):
// its cells are then numbered like the map's columns and rows.
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const Cast = require('../../util/cast');

/** Most cells a grid may have (as many as the Tilemaps extension reads at once). */
const MAX_CELLS = 1 << 22;
/** Highest cost of one cell. */
const MAX_COST = 1e6;
const SQRT2 = Math.SQRT2;
const OCTILE = SQRT2 - 2;
const NO_PATH = {found: false, xs: null, ys: null, cost: 0};

/**
 * @param {*} value - a block input
 * @returns {number} it as a whole cell number, NaN when it is not a finite number
 */
const cellNumber = value => {
    const number = Math.floor(Cast.toNumber(value));
    return Number.isFinite(number) ? number : NaN;
};

/**
 * @param {string} text - "all", or tile numbers and ranges: "1, 4, 7-9"
 * @returns {?function(int): boolean} which tile numbers block (null = all)
 */
const tileFilter = text => {
    const trimmed = text.trim().toLowerCase();
    if (trimmed === '' || trimmed === 'all') return null;
    const singles = new Set();
    const ranges = [];
    for (const part of trimmed.split(/[\s,;]+/)) {
        const range = /^(\d+)-(\d+)$/.exec(part);
        if (range) {
            ranges.push([Number(range[1]), Number(range[2])]);
        } else if (/^\d+$/.test(part)) {
            singles.add(Number(part));
        }
    }
    return tile => {
        if (singles.has(tile)) return true;
        for (const [low, high] of ranges) {
            if (tile >= low && tile <= high) return true;
        }
        return false;
    };
};

class Pathfinding {
    constructor (runtime) {
        this.runtime = runtime;
        this._setGrid(0, 0, 0, 0);
        /** target -> its last search: {found, xs, ys, cost} */
        this.results = new WeakMap();
        runtime.on('RUNTIME_DISPOSED', () => {
            this._setGrid(0, 0, 0, 0);
            this.results = new WeakMap();
        });
    }

    getInfo () {
        const number = value => ({type: ArgumentType.NUMBER, defaultValue: value});
        const cell = {X: number('0'), Y: number('0')};
        return {
            id: 'pmPathfinding',
            name: 'Pathfinding',
            color1: '#3E8F3A',
            blocks: [
                {
                    opcode: 'makeGrid',
                    blockType: BlockType.COMMAND,
                    text: 'make grid width [WIDTH] height [HEIGHT]',
                    arguments: {WIDTH: number('20'), HEIGHT: number('15')}
                },
                {
                    opcode: 'makeGridFromMap',
                    blockType: BlockType.COMMAND,
                    text: 'make grid from tile map [MAP] blocking tiles [TILES]',
                    arguments: {
                        MAP: {type: ArgumentType.STRING, defaultValue: 'map'},
                        TILES: {type: ArgumentType.STRING, defaultValue: 'all'}
                    }
                },
                {
                    opcode: 'setBlocked',
                    blockType: BlockType.COMMAND,
                    text: 'set cell x [X] y [Y] to [STATE]',
                    arguments: {...cell, STATE: {type: ArgumentType.STRING, menu: 'states', defaultValue: 'blocked'}}
                },
                {
                    opcode: 'setCost',
                    blockType: BlockType.COMMAND,
                    text: 'set cost of cell x [X] y [Y] to [COST]',
                    arguments: {...cell, COST: number('2')}
                },
                {
                    opcode: 'isBlocked',
                    blockType: BlockType.BOOLEAN,
                    text: 'cell x [X] y [Y] blocked?',
                    arguments: cell
                },
                {
                    opcode: 'costOf',
                    blockType: BlockType.REPORTER,
                    text: 'cost of cell x [X] y [Y]',
                    arguments: cell
                },
                {
                    opcode: 'gridProperty',
                    blockType: BlockType.REPORTER,
                    text: 'grid [PROPERTY]',
                    arguments: {PROPERTY: {type: ArgumentType.STRING, menu: 'properties', defaultValue: 'width'}}
                },
                '---',
                {
                    opcode: 'findPath',
                    blockType: BlockType.COMMAND,
                    text: 'find path from x [X1] y [Y1] to x [X2] y [Y2] in [DIRECTIONS] directions',
                    arguments: {
                        X1: number('0'),
                        Y1: number('0'),
                        X2: number('10'),
                        Y2: number('10'),
                        DIRECTIONS: {type: ArgumentType.STRING, menu: 'directions', defaultValue: '8'}
                    }
                },
                {
                    opcode: 'pathFound',
                    blockType: BlockType.BOOLEAN,
                    text: 'path found?'
                },
                {
                    opcode: 'pathLength',
                    blockType: BlockType.REPORTER,
                    text: 'path length'
                },
                {
                    opcode: 'pathCost',
                    blockType: BlockType.REPORTER,
                    text: 'path cost'
                },
                {
                    opcode: 'pathPoint',
                    blockType: BlockType.REPORTER,
                    text: '[AXIS] of path point [N]',
                    arguments: {
                        AXIS: {type: ArgumentType.STRING, menu: 'axes', defaultValue: 'x'},
                        N: number('1')
                    }
                }
            ],
            menus: {
                states: {acceptReporters: false, items: ['blocked', 'free']},
                properties: {acceptReporters: false, items: ['width', 'height', 'left', 'top']},
                directions: {acceptReporters: true, items: ['4', '8']},
                axes: {acceptReporters: false, items: ['x', 'y']}
            }
        };
    }

    // ---- the grid

    /**
     * Makes a new grid, all cells free with cost 1.
     * @param {int} width - columns
     * @param {int} height - rows
     * @param {int} left - x of the first column
     * @param {int} top - y of the first row
     */
    _setGrid (width, height, left, top) {
        this.width = width;
        this.height = height;
        this.left = left;
        this.top = top;
        const size = width * height;
        /** 1 where a cell is blocked */
        this.blocked = new Uint8Array(size);
        /** each cell's cost, null while every cell costs 1 */
        this.costs = null;
        // search buffers, made at the first search of this grid
        this._g = null;
    }

    /**
     * @param {*} x - a cell's x
     * @param {*} y - a cell's y
     * @returns {int} its index, -1 outside the grid
     */
    _index (x, y) {
        const column = cellNumber(x) - this.left;
        const row = cellNumber(y) - this.top;
        if (!(column >= 0 && column < this.width && row >= 0 && row < this.height)) return -1;
        return (row * this.width) + column;
    }

    makeGrid (args) {
        const width = cellNumber(args.WIDTH);
        const height = cellNumber(args.HEIGHT);
        if (!(width >= 0 && height >= 0) || width * height > MAX_CELLS) return;
        this._setGrid(width, height, 0, 0);
    }

    makeGridFromMap (args) {
        const tilemaps = this.runtime.ext_pmTilemap;
        const map = tilemaps && tilemaps.maps ? tilemaps.maps.get(Cast.toString(args.MAP)) : null;
        const area = map ? map.layer.usedArea() : null;
        if (!area) {
            this._setGrid(0, 0, 0, 0);
            return;
        }
        const width = area.right - area.left + 1;
        const height = area.bottom - area.top + 1;
        if (width * height > MAX_CELLS) return;
        this._setGrid(width, height, area.left, area.top);
        const blocks = tileFilter(Cast.toString(args.TILES));
        const layer = map.layer;
        const blocked = this.blocked;
        let i = 0;
        for (let row = area.top; row <= area.bottom; row++) {
            for (let column = area.left; column <= area.right; column++) {
                const tile = layer.tileAt(column, row) & 0xffff;
                if (tile !== 0 && (blocks === null || blocks(tile))) blocked[i] = 1;
                i++;
            }
        }
    }

    setBlocked (args) {
        const i = this._index(args.X, args.Y);
        if (i !== -1) this.blocked[i] = Cast.toString(args.STATE) === 'free' ? 0 : 1;
    }

    setCost (args) {
        const i = this._index(args.X, args.Y);
        if (i === -1) return;
        let cost = Cast.toNumber(args.COST);
        cost = cost >= 1 ? Math.min(cost, MAX_COST) : 1;
        if (!this.costs) {
            if (cost === 1) return;
            this.costs = new Float64Array(this.blocked.length).fill(1);
        }
        this.costs[i] = cost;
    }

    isBlocked (args) {
        const i = this._index(args.X, args.Y);
        return i === -1 || this.blocked[i] === 1;
    }

    costOf (args) {
        const i = this._index(args.X, args.Y);
        if (i === -1) return '';
        return this.costs ? this.costs[i] : 1;
    }

    gridProperty (args) {
        switch (Cast.toString(args.PROPERTY)) {
        case 'width': return this.width;
        case 'height': return this.height;
        case 'left': return this.left;
        case 'top': return this.top;
        }
        return '';
    }

    // ---- the search

    /**
     * A* from one cell to another. Each step costs the cost of the cell it enters, times √2 for a diagonal one; a
     * diagonal step needs both cells beside it free (no cutting corners).
     * @param {int} start - start cell index
     * @param {int} goal - goal cell index
     * @param {boolean} diagonal - 8 directions instead of 4
     * @returns {object} {found, xs, ys, cost}
     */
    _search (start, goal, diagonal) {
        const width = this.width;
        const height = this.height;
        const size = width * height;
        const blocked = this.blocked;
        const costs = this.costs;
        if (blocked[goal] === 1) return NO_PATH;
        if (!this._g) {
            this._g = new Float64Array(size);
            this._f = new Float64Array(size);
            this._parent = new Int32Array(size);
            this._heap = new Int32Array(size);
            this._heapPos = new Int32Array(size);
            // 2 * search number: seen (open), + 1: closed
            this._state = new Uint32Array(size);
            this._searchNumber = 0;
        }
        if (this._searchNumber >= 0x7ffffffe) {
            this._state.fill(0);
            this._searchNumber = 0;
        }
        const search = ++this._searchNumber;
        const open = search * 2;
        const closed = open + 1;
        const g = this._g;
        const f = this._f;
        const parent = this._parent;
        const heap = this._heap;
        const heapPos = this._heapPos;
        const state = this._state;
        const goalColumn = goal % width;
        const goalRow = (goal - goalColumn) / width;
        const heuristic = (column, row) => {
            const dx = Math.abs(column - goalColumn);
            const dy = Math.abs(row - goalRow);
            return diagonal ? dx + dy + (OCTILE * Math.min(dx, dy)) : dx + dy;
        };
        // a node comes first when its f is lower, or on equal f when its g is higher (nearer the goal)
        const before = (a, b) => f[a] < f[b] || (f[a] === f[b] && g[a] > g[b]);
        let count = 0;
        const up = node => {
            let at = heapPos[node];
            while (at > 0) {
                const above = (at - 1) >> 1;
                const other = heap[above];
                if (!before(node, other)) break;
                heap[at] = other;
                heapPos[other] = at;
                at = above;
            }
            heap[at] = node;
            heapPos[node] = at;
        };

        const startColumn = start % width;
        g[start] = 0;
        f[start] = heuristic(startColumn, (start - startColumn) / width);
        parent[start] = -1;
        state[start] = open;
        heapPos[start] = count++;
        up(start);
        let found = false;
        while (count > 0) {
            const node = heap[0];
            // take the top off the heap
            count--;
            if (count > 0) {
                const last = heap[count];
                let at = 0;
                for (;;) {
                    const left = (at * 2) + 1;
                    if (left >= count) break;
                    const right = left + 1;
                    const child = right < count && before(heap[right], heap[left]) ? right : left;
                    const other = heap[child];
                    if (!before(other, last)) break;
                    heap[at] = other;
                    heapPos[other] = at;
                    at = child;
                }
                heap[at] = last;
                heapPos[last] = at;
            }
            if (node === goal) {
                found = true;
                break;
            }
            state[node] = closed;
            const column = node % width;
            const row = (node - column) / width;
            const base = g[node];
            for (let direction = 0; direction < (diagonal ? 8 : 4); direction++) {
                let dx;
                let dy;
                switch (direction) {
                case 0: dx = 1; dy = 0; break;
                case 1: dx = -1; dy = 0; break;
                case 2: dx = 0; dy = 1; break;
                case 3: dx = 0; dy = -1; break;
                case 4: dx = 1; dy = 1; break;
                case 5: dx = -1; dy = 1; break;
                case 6: dx = 1; dy = -1; break;
                default: dx = -1; dy = -1; break;
                }
                const nextColumn = column + dx;
                const nextRow = row + dy;
                if (nextColumn < 0 || nextColumn >= width || nextRow < 0 || nextRow >= height) continue;
                const next = node + (dy * width) + dx;
                if (blocked[next] === 1 || state[next] === closed) continue;
                let step = costs ? costs[next] : 1;
                if (direction >= 4) {
                    if (blocked[node + dx] === 1 || blocked[node + (dy * width)] === 1) continue;
                    step *= SQRT2;
                }
                const nextG = base + step;
                if (state[next] === open) {
                    if (nextG >= g[next]) continue;
                    f[next] = f[next] - g[next] + nextG;
                } else {
                    state[next] = open;
                    f[next] = nextG + heuristic(nextColumn, nextRow);
                    heapPos[next] = count++;
                }
                g[next] = nextG;
                parent[next] = node;
                up(next);
            }
        }
        if (!found) return NO_PATH;
        let length = 0;
        for (let node = goal; node !== -1; node = parent[node]) length++;
        const xs = new Int32Array(length);
        const ys = new Int32Array(length);
        let at = length;
        for (let node = goal; node !== -1; node = parent[node]) {
            at--;
            const column = node % width;
            xs[at] = column + this.left;
            ys[at] = ((node - column) / width) + this.top;
        }
        return {found: true, xs, ys, cost: g[goal]};
    }

    findPath (args, util) {
        const start = this._index(args.X1, args.Y1);
        const goal = this._index(args.X2, args.Y2);
        const diagonal = Cast.toNumber(args.DIRECTIONS) === 8;
        const result = start === -1 || goal === -1 ? NO_PATH : this._search(start, goal, diagonal);
        this.results.set(util.target, result);
    }

    pathFound (args, util) {
        const result = this.results.get(util.target);
        return result ? result.found : false;
    }

    pathLength (args, util) {
        const result = this.results.get(util.target);
        return result && result.found ? result.xs.length : 0;
    }

    pathCost (args, util) {
        const result = this.results.get(util.target);
        return result && result.found ? Math.round(result.cost * 1e10) / 1e10 : 0;
    }

    pathPoint (args, util) {
        const result = this.results.get(util.target);
        const n = cellNumber(args.N) - 1;
        if (!result || !result.found || !(n >= 0 && n < result.xs.length)) return '';
        return Cast.toString(args.AXIS) === 'y' ? result.ys[n] : result.xs[n];
    }
}

module.exports = Pathfinding;
