// Desktop fork (section 419): Tilemaps. Grids of tiles cut from a costume, drawn by the renderer itself
// (scratch-render pm-tilemap.js): one draw per chunk of 32 x 32 tiles on screen, each tile looked up on the graphics
// card. Maps have no size (columns and rows may be negative), follow the camera, touch sprites by their pixels and are
// saved with the project.
// Section 424: animated tiles and parallax. An animated tile number shows the next tile numbers in turn: the renderer
// adds the current frame to it through a small table on the graphics card (one entry per tile number, written only
// when a frame changes), so no chunk is uploaded again. Frames follow the extension's own clock: the frame loop's
// time, stopped while the project is paused, the same compiled and interpreted. What is drawn and touched shows the
// frame; every block that reports a tile number (tile at, tile at a point, touching tile, rays, pathfinding) gives the
// number that was placed, so a script asks about "lava" once, whatever frame it shows. Parallax: a map following the
// camera moves by its scroll speed (100 % = with the camera, 0 % = fixed on screen); its origin in world coordinates
// is then x + (1 - speed) * camera x, which drawing, touching and the point <-> cell blocks all use.
// Section 427: one camera, the renderer's: a map that follows it is a world drawable; one that ignores it is fixed to
// the screen (RenderWebGL.pmSetDrawableFixed), its x and y screen coordinates.
// Section 426: maps made in Tiled (tiled.js): one tile layer and one tileset at a time replace a map's tiles, written
// chunk by chunk (TileLayer.putGrid); a "solid" tile property in the tileset sets which tiles are solid.
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const BlockShape = require('../../extension-support/block-shape');
const TargetType = require('../../extension-support/target-type');
const Cast = require('../../util/cast');
const StageLayering = require('../../engine/stage-layering');
const TileLayer = require('./tile-layer');
const Tiled = require('./tiled');
const {pushSide, moveByPush, bounceByPush} = require('../../util/pm-hitbox-push');

/** Most tiles one block changes or reads at once (fill, put, as text). */
const MAX_TILES = 1 << 22;
const DEFAULT_TILE = 16;
/** Most frames an animated tile shows. */
const MAX_FRAMES = 0xffff;
const PLACES = {
    back: StageLayering.TILEMAP_BACK_LAYER,
    front: StageLayering.TILEMAP_FRONT_LAYER,
    sprites: StageLayering.SPRITE_LAYER
};
// turn values: bit 4 swaps a tile's x and y, then 2 flips it upside down, then 1 flips it left-right
const TURNS = [
    ['normal', 0],
    ['turned 90° right', 6],
    ['turned 180°', 3],
    ['turned 90° left', 5],
    ['mirrored left-right', 1],
    ['mirrored upside down', 2],
    ['turned 90° right and mirrored', 4],
    ['turned 90° left and mirrored', 7]
];
const EFFECTS = {
    color: value => value,
    brightness: value => Math.min(Math.max(value, -100), 100),
    ghost: value => Math.min(Math.max(value, 0), 100)
};

const finite = value => {
    const number = Cast.toNumber(value);
    return Number.isFinite(number) ? number : null;
};

class Tilemaps {
    constructor (runtime) {
        this.runtime = runtime;
        /** name -> map */
        this.maps = new Map();
        runtime.on('RUNTIME_DISPOSED', () => this._deleteAll());
        runtime.on('PROJECT_LOADED', () => this._resolveAll());
        // a costume renamed, edited or deleted, a sprite renamed or deleted
        runtime.on('PROJECT_CHANGED', () => this._resolveAll());
        // section 427: only a map with parallax moves when the camera does
        runtime.on('CAMERA_CHANGED', () => {
            for (const map of this.maps.values()) {
                if (map.follow && map.scroll !== 100) this._applyTransform(map);
            }
        });
        /** The animation clock in seconds: the frame loop's time, not counted while the project is paused. */
        this.clock = 0;
        this._lastMSecs = null;
        /** Maps with animated tiles. */
        this._animated = new Set();
        runtime.on('RUNTIME_STEP_START', () => this._tick());
        /** Section 426: the last Tiled map text read and what it gave, so its blocks don't read it again. */
        this._tiledText = null;
        this._tiledMap = null;
    }

    getInfo () {
        const map = {type: ArgumentType.STRING, defaultValue: 'map'};
        const column = {type: ArgumentType.NUMBER, defaultValue: '0'};
        const row = {type: ArgumentType.NUMBER, defaultValue: '0'};
        const tile = {type: ArgumentType.NUMBER, defaultValue: '1'};
        const number = value => ({type: ArgumentType.NUMBER, defaultValue: value});
        const menu = (name, value) => ({type: ArgumentType.STRING, menu: name, defaultValue: value});
        return {
            id: 'pmTilemap',
            name: 'Tilemaps',
            color1: '#2E9E8F',
            blocks: [
                {
                    opcode: 'setTileset',
                    blockType: BlockType.COMMAND,
                    text: 'set tileset of [MAP] to [COSTUME] tiles [WIDTH] by [HEIGHT]',
                    arguments: {
                        MAP: map,
                        COSTUME: {type: ArgumentType.STRING, menu: 'costumes'},
                        WIDTH: number(String(DEFAULT_TILE)),
                        HEIGHT: number(String(DEFAULT_TILE))
                    }
                },
                {
                    opcode: 'setTilesetGaps',
                    blockType: BlockType.COMMAND,
                    text: 'set tileset of [MAP] gap between tiles [SPACING] border [MARGIN]',
                    arguments: {MAP: map, SPACING: number('0'), MARGIN: number('0')}
                },
                {
                    opcode: 'tilesetCount',
                    blockType: BlockType.REPORTER,
                    text: 'number of tiles in tileset of [MAP]',
                    arguments: {MAP: map}
                },
                '---',
                {
                    opcode: 'setTile',
                    blockType: BlockType.COMMAND,
                    text: 'set tile at column [COLUMN] row [ROW] of [MAP] to [TILE]',
                    arguments: {COLUMN: column, ROW: row, MAP: map, TILE: tile}
                },
                {
                    opcode: 'setTurn',
                    blockType: BlockType.COMMAND,
                    text: 'set turn of tile at column [COLUMN] row [ROW] of [MAP] to [TURN]',
                    arguments: {COLUMN: column, ROW: row, MAP: map, TURN: menu('turns', '6')}
                },
                {
                    opcode: 'fill',
                    blockType: BlockType.COMMAND,
                    text: 'fill columns [COLUMN1] to [COLUMN2] rows [ROW1] to [ROW2] of [MAP] with tile [TILE]',
                    arguments: {
                        COLUMN1: number('0'), COLUMN2: number('9'), ROW1: number('0'), ROW2: number('9'),
                        MAP: map, TILE: tile
                    }
                },
                {
                    opcode: 'putText',
                    blockType: BlockType.COMMAND,
                    text: 'put tiles [TEXT] into [MAP] at column [COLUMN] row [ROW]',
                    arguments: {
                        TEXT: {type: ArgumentType.STRING, defaultValue: '1,2,3;4,5,6'},
                        MAP: map, COLUMN: column, ROW: row
                    }
                },
                {
                    opcode: 'putList',
                    blockType: BlockType.COMMAND,
                    text: 'put tiles from list [LIST] into [MAP] at column [COLUMN] row [ROW]',
                    arguments: {
                        LIST: {type: ArgumentType.STRING, menu: 'lists'},
                        MAP: map, COLUMN: column, ROW: row
                    }
                },
                {
                    opcode: 'loadTiled',
                    blockType: BlockType.COMMAND,
                    text: 'load Tiled map [TEXT] layer [LAYER] tileset [TILESET] into [MAP] at column [COLUMN] row [ROW]',
                    arguments: {
                        TEXT: {type: ArgumentType.STRING, defaultValue: ''},
                        LAYER: {type: ArgumentType.STRING, defaultValue: '1'},
                        TILESET: {type: ArgumentType.STRING, defaultValue: '1'},
                        MAP: map, COLUMN: column, ROW: row
                    }
                },
                {
                    opcode: 'tiledInfo',
                    blockType: BlockType.REPORTER,
                    text: '[INFO] of Tiled map [TEXT]',
                    arguments: {INFO: menu('tiled', 'layer names'), TEXT: {type: ArgumentType.STRING, defaultValue: ''}}
                },
                {
                    opcode: 'clearTiles',
                    blockType: BlockType.COMMAND,
                    text: 'clear tiles of [MAP]',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'tileAt',
                    blockType: BlockType.REPORTER,
                    text: 'tile at column [COLUMN] row [ROW] of [MAP]',
                    arguments: {COLUMN: column, ROW: row, MAP: map}
                },
                {
                    opcode: 'turnAt',
                    blockType: BlockType.REPORTER,
                    text: 'turn of tile at column [COLUMN] row [ROW] of [MAP]',
                    arguments: {COLUMN: column, ROW: row, MAP: map}
                },
                {
                    opcode: 'tilesText',
                    blockType: BlockType.REPORTER,
                    text: 'tiles of [MAP] as text',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'usedArea',
                    blockType: BlockType.REPORTER,
                    text: '[EDGE] of tiles used in [MAP]',
                    arguments: {EDGE: menu('edges', 'left'), MAP: map}
                },
                '---',
                {
                    opcode: 'animateTile',
                    blockType: BlockType.COMMAND,
                    text: 'animate tile [TILE] of [MAP] through [FRAMES] frames every [SECONDS] seconds',
                    arguments: {TILE: tile, MAP: map, FRAMES: number('4'), SECONDS: number('0.2')}
                },
                {
                    opcode: 'stopAnimation',
                    blockType: BlockType.COMMAND,
                    text: 'stop animating tile [TILE] of [MAP]',
                    arguments: {TILE: tile, MAP: map}
                },
                '---',
                {
                    opcode: 'setPosition',
                    blockType: BlockType.COMMAND,
                    text: 'set position of [MAP] to x [X] y [Y]',
                    arguments: {MAP: map, X: number('-240'), Y: number('180')}
                },
                {
                    opcode: 'changePosition',
                    blockType: BlockType.COMMAND,
                    text: 'change position of [MAP] by x [X] y [Y]',
                    arguments: {MAP: map, X: number('10'), Y: number('0')}
                },
                {
                    opcode: 'setSize',
                    blockType: BlockType.COMMAND,
                    text: 'set size of [MAP] to [SIZE] %',
                    arguments: {MAP: map, SIZE: number('100')}
                },
                {
                    opcode: 'mapProperty',
                    blockType: BlockType.REPORTER,
                    text: '[PROPERTY] of tilemap [MAP]',
                    arguments: {PROPERTY: menu('properties', 'x'), MAP: map}
                },
                {
                    opcode: 'tileAtPoint',
                    blockType: BlockType.REPORTER,
                    text: 'tile at x [X] y [Y] of [MAP]',
                    arguments: {X: number('0'), Y: number('0'), MAP: map}
                },
                {
                    opcode: 'cellAtPoint',
                    blockType: BlockType.REPORTER,
                    text: '[CELL] at x [X] y [Y] of [MAP]',
                    arguments: {CELL: menu('cells', 'column'), X: number('0'), Y: number('0'), MAP: map}
                },
                {
                    opcode: 'pointOfCell',
                    blockType: BlockType.REPORTER,
                    text: '[AXIS] of column [COLUMN] row [ROW] of [MAP]',
                    arguments: {AXIS: menu('axes', 'x'), COLUMN: column, ROW: row, MAP: map}
                },
                '---',
                {
                    opcode: 'show',
                    blockType: BlockType.COMMAND,
                    text: 'show tilemap [MAP]',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'hide',
                    blockType: BlockType.COMMAND,
                    text: 'hide tilemap [MAP]',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'setPlace',
                    blockType: BlockType.COMMAND,
                    text: 'put [MAP] [PLACE]',
                    arguments: {MAP: map, PLACE: menu('places', 'back')}
                },
                {
                    opcode: 'setPlaceBySprite',
                    blockType: BlockType.COMMAND,
                    text: 'put [MAP] [SIDE] [SPRITE]',
                    arguments: {MAP: map, SIDE: menu('sides', 'behind'), SPRITE: {type: ArgumentType.STRING, menu: 'sprites'}}
                },
                {
                    opcode: 'setEffect',
                    blockType: BlockType.COMMAND,
                    text: 'set [EFFECT] effect of [MAP] to [VALUE]',
                    arguments: {EFFECT: menu('effects', 'ghost'), MAP: map, VALUE: number('50')}
                },
                {
                    opcode: 'changeEffect',
                    blockType: BlockType.COMMAND,
                    text: 'change [EFFECT] effect of [MAP] by [VALUE]',
                    arguments: {EFFECT: menu('effects', 'ghost'), MAP: map, VALUE: number('10')}
                },
                {
                    opcode: 'clearEffects',
                    blockType: BlockType.COMMAND,
                    text: 'clear effects of [MAP]',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'setDrawing',
                    blockType: BlockType.COMMAND,
                    text: 'set drawing of [MAP] to [STYLE]',
                    arguments: {MAP: map, STYLE: menu('styles', 'smooth')}
                },
                {
                    opcode: 'setCamera',
                    blockType: BlockType.COMMAND,
                    text: 'make [MAP] [FOLLOW] camera',
                    arguments: {MAP: map, FOLLOW: menu('follow', 'ignore')}
                },
                {
                    opcode: 'setScrollSpeed',
                    blockType: BlockType.COMMAND,
                    text: 'set camera scroll speed of [MAP] to [SPEED] %',
                    arguments: {MAP: map, SPEED: number('50')}
                },
                '---',
                {
                    opcode: 'touchingMap',
                    blockType: BlockType.BOOLEAN,
                    text: 'touching tilemap [MAP]',
                    arguments: {MAP: map},
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'touchingTile',
                    blockType: BlockType.BOOLEAN,
                    text: 'touching tile [TILE] of [MAP]',
                    arguments: {TILE: tile, MAP: map},
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'moveOut',
                    blockType: BlockType.COMMAND,
                    text: 'move out of tilemap [MAP]',
                    arguments: {MAP: map},
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'bounceOff',
                    blockType: BlockType.COMMAND,
                    text: 'bounce off tilemap [MAP]',
                    arguments: {MAP: map},
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'sideOf',
                    blockType: BlockType.REPORTER,
                    text: 'side of tilemap [MAP] touched',
                    blockShape: BlockShape.SQUARE,
                    arguments: {MAP: map},
                    filter: [TargetType.SPRITE]
                },
                {
                    opcode: 'setSolid',
                    blockType: BlockType.COMMAND,
                    text: 'make tile [TILE] of [MAP] [SOLID]',
                    arguments: {TILE: tile, MAP: map, SOLID: menu('solids', 'not solid')}
                },
                {
                    opcode: 'setAllSolid',
                    blockType: BlockType.COMMAND,
                    text: 'make all tiles of [MAP] [SOLID]',
                    arguments: {MAP: map, SOLID: menu('solids', 'solid')}
                },
                {
                    opcode: 'isSolid',
                    blockType: BlockType.BOOLEAN,
                    text: 'tile at column [COLUMN] row [ROW] of [MAP] solid',
                    arguments: {COLUMN: column, ROW: row, MAP: map}
                },
                '---',
                {
                    opcode: 'exists',
                    blockType: BlockType.BOOLEAN,
                    text: 'tilemap [MAP] exists',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'deleteMap',
                    blockType: BlockType.COMMAND,
                    text: 'delete tilemap [MAP]',
                    arguments: {MAP: map}
                },
                {
                    opcode: 'deleteAll',
                    blockType: BlockType.COMMAND,
                    text: 'delete all tilemaps'
                }
            ],
            menus: {
                costumes: {acceptReporters: true, items: 'getCostumeMenu'},
                lists: {acceptReporters: true, items: 'getListMenu'},
                sprites: {acceptReporters: true, items: 'getSpriteMenu'},
                turns: {acceptReporters: true, items: TURNS.map(([text, value]) => ({text, value: String(value)}))},
                edges: {acceptReporters: false, items: [
                    {text: 'left column', value: 'left'},
                    {text: 'top row', value: 'top'},
                    {text: 'right column', value: 'right'},
                    {text: 'bottom row', value: 'bottom'},
                    {text: 'width', value: 'width'},
                    {text: 'height', value: 'height'}
                ]},
                properties: {acceptReporters: false, items: ['x', 'y', 'size', 'scroll speed']},
                cells: {acceptReporters: false, items: ['column', 'row']},
                axes: {acceptReporters: false, items: ['x', 'y']},
                places: {acceptReporters: false, items: [
                    {text: 'behind all sprites', value: 'back'},
                    {text: 'in front of all sprites', value: 'front'}
                ]},
                sides: {acceptReporters: false, items: [
                    {text: 'behind', value: 'behind'},
                    {text: 'in front of', value: 'front'}
                ]},
                effects: {acceptReporters: false, items: ['color', 'brightness', 'ghost']},
                styles: {acceptReporters: false, items: ['pixelated', 'smooth']},
                follow: {acceptReporters: false, items: ['follow', 'ignore']},
                solids: {acceptReporters: true, items: ['solid', 'not solid']},
                tiled: {acceptReporters: false, items: [
                    'layer names', 'tileset names', 'width', 'height', 'tile width', 'tile height'
                ]}
            }
        };
    }

    getCostumeMenu () {
        const target = this.runtime.getEditingTarget();
        const names = target ? target.getCostumes().map(costume => costume.name) : [];
        return names.length ? names : [''];
    }

    getListMenu () {
        const target = this.runtime.getEditingTarget();
        const names = new Set();
        const stage = this.runtime.getTargetForStage();
        for (const owner of [target, stage]) {
            if (!owner) continue;
            for (const variable of Object.values(owner.variables)) {
                if (variable.type === 'list') names.add(variable.name);
            }
        }
        return names.size ? [...names].sort() : [''];
    }

    getSpriteMenu () {
        const names = this.runtime.targets
            .filter(target => target.isOriginal && !target.isStage)
            .map(target => target.getName());
        return names.length ? names : [''];
    }

    // ---- maps

    _map (name, make) {
        const key = Cast.toString(name);
        let map = this.maps.get(key) || null;
        if (!map && make) {
            map = {
                name: key, layer: new TileLayer(), x: -240, y: 180, size: 100, visible: true, place: 'back',
                smooth: false, follow: true, scroll: 100, effects: {color: 0, brightness: 0, ghost: 0},
                tileset: null, skinId: null, drawableID: null, tilesetSkinId: null, animations: new Map()
            };
            this.maps.set(key, map);
            this._makeDrawable(map);
        }
        return map;
    }

    _makeDrawable (map) {
        const renderer = this.runtime.renderer;
        if (!renderer || map.drawableID !== null) return;
        map.skinId = renderer.pmCreateTilemapSkin(map.layer);
        map.drawableID = renderer.createDrawable(PLACES[map.place]);
        renderer.markDrawableAsNoninteractive(map.drawableID);
        renderer.updateDrawableSkinId(map.drawableID, map.skinId);
        renderer.pmSetTilemapSmooth(map.skinId, map.smooth);
        renderer.updateDrawableVisible(map.drawableID, map.visible);
        for (const name of Object.keys(EFFECTS)) renderer.updateDrawableEffect(map.drawableID, name, map.effects[name]);
        map.tilesetSkinId = null;
        this._resolveTileset(map, true);
        this._applyTransform(map);
        // the next step gives the renderer every animated tile's frame
        for (const animation of map.animations.values()) animation.frame = -1;
    }

    _deleteMap (map) {
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null) {
            renderer.destroyDrawable(map.drawableID, PLACES[map.place]);
            renderer.destroySkin(map.skinId);
            this.runtime.requestRedraw();
        }
        map.drawableID = map.skinId = null;
        this.maps.delete(map.name);
        this._animated.delete(map);
    }

    _deleteAll () {
        for (const map of [...this.maps.values()]) this._deleteMap(map);
    }

    _applyTransform (map) {
        const renderer = this.runtime.renderer;
        if (!renderer || map.drawableID === null) return;
        renderer.pmSetDrawableFixed(map.drawableID, !map.follow);
        renderer.updateDrawablePosition(map.drawableID, this._origin(map));
        renderer.updateDrawableDirectionScale(map.drawableID, 90, [map.size, map.size]);
        this.runtime.requestRedraw();
    }

    /**
     * @param {object} map - a map
     * @returns {Array<number>} where its column 0, row 0 corner is (world coordinates as sprites use; screen ones for
     *     a map that ignores the camera): its position, moved with the camera by what its scroll speed leaves out
     */
    _origin (map) {
        if (!map.follow || map.scroll === 100) return [map.x, map.y];
        const camera = this.runtime.pmCamera;
        const rest = 1 - (map.scroll / 100);
        return [map.x + (rest * camera.x), map.y + (rest * camera.y)];
    }

    /**
     * Find the tileset's costume again (renamed, edited, deleted, or a project just loaded) and tell the renderer.
     * @param {object} map - a map
     * @param {boolean} [force] - tell the renderer even when nothing changed
     */
    _resolveTileset (map, force) {
        const tileset = map.tileset;
        let skinId = null;
        if (tileset) {
            let sprite = tileset.sprite;
            if (!sprite || !sprite.clones.length || !this.runtime.targets.includes(sprite.clones[0])) {
                const target = tileset.stage ? this.runtime.getTargetForStage() :
                    this.runtime.getSpriteTargetByName(tileset.spriteName);
                sprite = target ? target.sprite : null;
            }
            let costume = tileset.costume;
            if (sprite && (!costume || !sprite.costumes.includes(costume))) {
                costume = sprite.costumes.find(item => item.name === tileset.costumeName) || null;
            }
            tileset.sprite = sprite;
            tileset.costume = costume;
            if (sprite && !tileset.stage) tileset.spriteName = sprite.name;
            if (costume) {
                tileset.costumeName = costume.name;
                skinId = costume.skinId;
            }
        }
        const renderer = this.runtime.renderer;
        if (!renderer || map.skinId === null || (!force && skinId === map.tilesetSkinId)) return;
        map.tilesetSkinId = skinId;
        renderer.pmSetTilemapTileset(map.skinId, skinId, ...this._tileSize(map),
            tileset ? tileset.spacing : 0, tileset ? tileset.margin : 0);
        if (map.drawableID !== null) renderer.pmTilemapChanged(map.drawableID);
        this.runtime.requestRedraw();
    }

    _resolveAll () {
        for (const map of this.maps.values()) this._resolveTileset(map, false);
    }

    _tileSize (map) {
        return map.tileset ? [map.tileset.width, map.tileset.height] : [DEFAULT_TILE, DEFAULT_TILE];
    }

    /** Ends a change of a map's tiles. */
    _changed (map) {
        map.layer.commit();
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null) {
            renderer.pmTilemapChanged(map.drawableID);
            this.runtime.requestRedraw();
        }
    }

    _cell (value) {
        return Math.floor(Cast.toNumber(value));
    }

    _tileNumber (value) {
        const number = Math.round(Cast.toNumber(value));
        return number >= 0 && number <= 0xffff ? number : null;
    }

    _turn (value) {
        const text = Cast.toString(value).trim().toLowerCase();
        const named = TURNS.find(([name]) => name === text);
        if (named) return named[1];
        const number = Cast.toNumber(value);
        return Number.isInteger(number) && number >= 0 && number <= 7 ? number : 0;
    }

    /**
     * @param {object} map - a map
     * @param {Array<*>} rows - rows of tiles: "number" or "number:turn", separated by commas or spaces
     * @param {int} column - the first tile's column
     * @param {int} row - its row
     */
    _putRows (map, rows, column, row) {
        let left = MAX_TILES;
        for (let y = 0; y < rows.length && left > 0; y++) {
            const cells = Cast.toString(rows[y]).split(/[\s,]+/).filter(cell => cell !== '');
            for (let x = 0; x < cells.length && left > 0; x++, left--) {
                const [numberText, turnText] = cells[x].split(':');
                const number = this._tileNumber(numberText);
                if (number === null || !TileLayer.inRange(column + x, row + y)) continue;
                const turn = turnText === undefined ? 0 : this._turn(turnText);
                map.layer.setTile(column + x, row + y, number | (turn << 16));
            }
        }
        this._changed(map);
    }

    // ---- tileset

    setTileset (args, util) {
        const width = finite(args.WIDTH);
        const height = finite(args.HEIGHT);
        if (width === null || height === null || width <= 0 || height <= 0) return;
        const target = util.target;
        const costumes = target.getCostumes();
        const name = Cast.toString(args.COSTUME);
        let index = target.getCostumeIndexByName(name);
        if (index < 0) {
            const number = Cast.toNumber(args.COSTUME);
            if (Number.isInteger(number) && number >= 1 && number <= costumes.length) index = number - 1;
        }
        if (index < 0) return;
        const map = this._map(args.MAP, true);
        const costume = costumes[index];
        const old = map.tileset;
        map.tileset = {
            sprite: target.sprite, stage: target.isStage, spriteName: target.sprite.name, costume,
            costumeName: costume.name, width, height, spacing: old ? old.spacing : 0, margin: old ? old.margin : 0
        };
        this._resolveTileset(map, true);
    }

    setTilesetGaps (args) {
        const spacing = finite(args.SPACING);
        const margin = finite(args.MARGIN);
        const map = this._map(args.MAP, false);
        if (!map || !map.tileset || spacing === null || margin === null) return;
        map.tileset.spacing = Math.max(0, spacing);
        map.tileset.margin = Math.max(0, margin);
        this._resolveTileset(map, true);
    }

    tilesetCount (args) {
        const map = this._map(args.MAP, false);
        if (!map || !map.tileset || !map.tileset.costume) return 0;
        const tileset = map.tileset;
        // section 424: the size it is drawn at (a bitmap's costume.size counts its pixels: twice that at resolution 2)
        const costumeSize = tileset.costume.size;
        if (!costumeSize) return 0;
        const resolution = tileset.costume.bitmapResolution || 1;
        const size = [costumeSize[0] / resolution, costumeSize[1] / resolution];
        const columns = Math.floor((size[0] - (2 * tileset.margin) + tileset.spacing) / (tileset.width + tileset.spacing));
        const rows = Math.floor((size[1] - (2 * tileset.margin) + tileset.spacing) / (tileset.height + tileset.spacing));
        return Math.min(0xffff, Math.max(0, columns) * Math.max(0, rows));
    }

    // ---- tiles

    setTile (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const number = this._tileNumber(args.TILE);
        if (number === null || !TileLayer.inRange(column, row)) return;
        const map = this._map(args.MAP, number !== 0);
        if (!map) return;
        map.layer.setTile(column, row, number);
        this._changed(map);
    }

    setTurn (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const map = this._map(args.MAP, false);
        if (!map || !TileLayer.inRange(column, row)) return;
        const number = map.layer.tileAt(column, row) & 0xffff;
        if (number === 0) return;
        map.layer.setTile(column, row, number | (this._turn(args.TURN) << 16));
        this._changed(map);
    }

    fill (args) {
        let column1 = this._cell(args.COLUMN1);
        let column2 = this._cell(args.COLUMN2);
        let row1 = this._cell(args.ROW1);
        let row2 = this._cell(args.ROW2);
        const number = this._tileNumber(args.TILE);
        if (number === null || !TileLayer.inRange(column1, row1) || !TileLayer.inRange(column2, row2)) return;
        if (column1 > column2) [column1, column2] = [column2, column1];
        if (row1 > row2) [row1, row2] = [row2, row1];
        if ((column2 - column1 + 1) * (row2 - row1 + 1) > MAX_TILES) return;
        const map = this._map(args.MAP, number !== 0);
        if (!map) return;
        map.layer.fill(column1, row1, column2, row2, number);
        this._changed(map);
    }

    putText (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const rows = Cast.toString(args.TEXT).split(/\r\n|\r|\n|;|\|/);
        this._putRows(this._map(args.MAP, true), rows, column, row);
    }

    putList (args, util) {
        const list = util.target.lookupVariableByNameAndType(Cast.toString(args.LIST), 'list');
        if (!list) return;
        this._putRows(this._map(args.MAP, true), list.value, this._cell(args.COLUMN), this._cell(args.ROW));
    }

    // ---- maps made in Tiled (section 426)

    /**
     * @param {*} value - a Tiled map's JSON text
     * @returns {?object} the map read from it, null when it is not one
     */
    _tiled (value) {
        const text = Cast.toString(value);
        if (text !== this._tiledText) {
            this._tiledText = text;
            this._tiledMap = Tiled.parse(text);
        }
        return this._tiledMap;
    }

    loadTiled (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const tiled = this._tiled(args.TEXT);
        if (!tiled || !TileLayer.inRange(column, row)) return;
        const plan = Tiled.layerPlan(tiled, args.LAYER, args.TILESET, MAX_TILES);
        if (!plan) return;
        const ids = plan.parts.map(part => part.ids);
        if (!ids.some(item => typeof item.then === 'function')) return this._placeTiled(args.MAP, column, row, plan, ids);
        // compressed: the tiles are placed once every part is read (the script waits)
        return Promise.all(ids).then(read => this._placeTiled(args.MAP, column, row, plan, read));
    }

    /**
     * Replace a map's tiles with a Tiled layer's; nothing changes when a part is unreadable or out of range.
     * @param {*} name - the map's name
     * @param {int} column - where Tiled's column 0 goes
     * @param {int} row - where its row 0 goes
     * @param {object} plan - Tiled.layerPlan's answer
     * @param {Array<?Uint32Array>} ids - each part's global ids
     */
    _placeTiled (name, column, row, plan, ids) {
        const parts = plan.parts;
        for (let i = 0; i < parts.length; i++) {
            const {x, y, width, height} = parts[i];
            if (!ids[i] || !TileLayer.inRange(column + x, row + y) ||
                !TileLayer.inRange(column + x + width - 1, row + y + height - 1)) return;
        }
        const map = this._map(name, true);
        map.layer.clear();
        for (let i = 0; i < parts.length; i++) {
            const {x, y, width, height} = parts[i];
            map.layer.putGrid(column + x, row + y, width, height, Tiled.toValues(ids[i], plan.first, plan.last));
        }
        if (plan.solid) {
            map.layer.setAllSolid(false);
            for (const number of plan.solid) map.layer.setSolid(number, true);
        }
        this._changed(map);
    }

    tiledInfo (args) {
        const tiled = this._tiled(args.TEXT);
        if (!tiled) return '';
        const whole = value => (Number.isInteger(value) ? value : '');
        switch (Cast.toString(args.INFO)) {
        case 'layer names': return JSON.stringify(Tiled.tileLayers(tiled).map(layer => Cast.toString(layer.name)));
        case 'tileset names': return JSON.stringify(Tiled.tilesets(tiled).map(Tiled.tilesetName));
        case 'width': return whole(tiled.width);
        case 'height': return whole(tiled.height);
        case 'tile width': return whole(tiled.tilewidth);
        case 'tile height': return whole(tiled.tileheight);
        }
        return '';
    }

    clearTiles (args) {
        const map = this._map(args.MAP, false);
        if (!map) return;
        map.layer.clear();
        this._changed(map);
    }

    tileAt (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const map = this._map(args.MAP, false);
        if (!map || !TileLayer.inRange(column, row)) return 0;
        return map.layer.tileAt(column, row) & 0xffff;
    }

    turnAt (args) {
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        const map = this._map(args.MAP, false);
        if (!map || !TileLayer.inRange(column, row)) return 0;
        return map.layer.tileAt(column, row) >>> 16;
    }

    tilesText (args) {
        const map = this._map(args.MAP, false);
        const area = map ? map.layer.usedArea() : null;
        if (!area || (area.right - area.left + 1) * (area.bottom - area.top + 1) > MAX_TILES) return '';
        const lines = [];
        for (let row = area.top; row <= area.bottom; row++) {
            const cells = [];
            for (let column = area.left; column <= area.right; column++) {
                const value = map.layer.tileAt(column, row);
                const turn = value >>> 16;
                cells.push(turn ? `${value & 0xffff}:${turn}` : `${value & 0xffff}`);
            }
            lines.push(cells.join(','));
        }
        return lines.join('\n');
    }

    usedArea (args) {
        const map = this._map(args.MAP, false);
        const area = map ? map.layer.usedArea() : null;
        if (!area) return '';
        switch (Cast.toString(args.EDGE)) {
        case 'left': return area.left;
        case 'top': return area.top;
        case 'right': return area.right;
        case 'bottom': return area.bottom;
        case 'width': return area.right - area.left + 1;
        case 'height': return area.bottom - area.top + 1;
        }
        return '';
    }

    // ---- position

    setPosition (args) {
        const x = finite(args.X);
        const y = finite(args.Y);
        if (x === null || y === null) return;
        const map = this._map(args.MAP, true);
        map.x = x;
        map.y = y;
        this._applyTransform(map);
    }

    changePosition (args) {
        const x = finite(args.X);
        const y = finite(args.Y);
        if (x === null || y === null) return;
        const map = this._map(args.MAP, true);
        map.x += x;
        map.y += y;
        this._applyTransform(map);
    }

    setSize (args) {
        const size = finite(args.SIZE);
        if (size === null) return;
        const map = this._map(args.MAP, true);
        map.size = Math.max(0, size);
        this._applyTransform(map);
    }

    mapProperty (args) {
        const map = this._map(args.MAP, false);
        if (!map) return '';
        switch (Cast.toString(args.PROPERTY)) {
        case 'x': return map.x;
        case 'y': return map.y;
        case 'size': return map.size;
        case 'scroll speed': return map.scroll;
        }
        return '';
    }

    /**
     * @param {object} map - a map
     * @param {*} x - a stage x (as sprites use, before the camera)
     * @param {*} y - a stage y
     * @returns {?Array<int>} the column and row there; null at size 0
     */
    _cellAt (map, x, y) {
        const [width, height] = this._tileSize(map);
        const scale = map.size / 100;
        if (scale === 0) return null;
        const [left, top] = this._origin(map);
        const column = Math.floor((Cast.toNumber(x) - left) / (width * scale));
        const row = Math.floor((top - Cast.toNumber(y)) / (height * scale));
        return TileLayer.inRange(column, row) ? [column, row] : null;
    }

    tileAtPoint (args) {
        const map = this._map(args.MAP, false);
        const cell = map ? this._cellAt(map, args.X, args.Y) : null;
        return cell ? map.layer.tileAt(cell[0], cell[1]) & 0xffff : 0;
    }

    cellAtPoint (args) {
        const map = this._map(args.MAP, false);
        const cell = map ? this._cellAt(map, args.X, args.Y) : null;
        if (!cell) return '';
        return Cast.toString(args.CELL) === 'row' ? cell[1] : cell[0];
    }

    pointOfCell (args) {
        const map = this._map(args.MAP, false);
        if (!map) return '';
        const [width, height] = this._tileSize(map);
        const scale = map.size / 100;
        const [left, top] = this._origin(map);
        if (Cast.toString(args.AXIS) === 'y') return top - ((this._cell(args.ROW) + 0.5) * height * scale);
        return left + ((this._cell(args.COLUMN) + 0.5) * width * scale);
    }

    // ---- looks

    _setVisible (args, visible) {
        const map = this._map(args.MAP, true);
        map.visible = visible;
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null) {
            renderer.updateDrawableVisible(map.drawableID, visible);
            this.runtime.requestRedraw();
        }
    }

    show (args) {
        this._setVisible(args, true);
    }

    hide (args) {
        this._setVisible(args, false);
    }

    _moveTo (map, place) {
        const renderer = this.runtime.renderer;
        const from = PLACES[map.place];
        map.place = place;
        if (!renderer || map.drawableID === null) return;
        renderer.pmMoveDrawableToGroup(map.drawableID, from, PLACES[place]);
        this.runtime.requestRedraw();
    }

    setPlace (args) {
        const place = Cast.toString(args.PLACE);
        if (place !== 'back' && place !== 'front') return;
        this._moveTo(this._map(args.MAP, true), place);
    }

    setPlaceBySprite (args) {
        const other = this.runtime.getSpriteTargetByName(Cast.toString(args.SPRITE));
        if (!other) return;
        const map = this._map(args.MAP, true);
        // to the front of the sprites first, so taking it out moves no sprite
        this._moveTo(map, 'sprites');
        const renderer = this.runtime.renderer;
        if (!renderer || map.drawableID === null) return;
        const layer = StageLayering.SPRITE_LAYER;
        const index = renderer.getDrawableOrder(other.drawableID);
        renderer.setDrawableOrder(map.drawableID, Cast.toString(args.SIDE) === 'front' ? index + 1 : index, layer);
    }

    _setEffect (map, name, value) {
        map.effects[name] = EFFECTS[name](value);
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null) {
            renderer.updateDrawableEffect(map.drawableID, name, map.effects[name]);
            this.runtime.requestRedraw();
        }
    }

    setEffect (args) {
        const name = Cast.toString(args.EFFECT);
        const value = finite(args.VALUE);
        if (!Object.prototype.hasOwnProperty.call(EFFECTS, name) || value === null) return;
        this._setEffect(this._map(args.MAP, true), name, value);
    }

    changeEffect (args) {
        const name = Cast.toString(args.EFFECT);
        const value = finite(args.VALUE);
        if (!Object.prototype.hasOwnProperty.call(EFFECTS, name) || value === null) return;
        const map = this._map(args.MAP, true);
        this._setEffect(map, name, map.effects[name] + value);
    }

    clearEffects (args) {
        const map = this._map(args.MAP, false);
        if (!map) return;
        for (const name of Object.keys(EFFECTS)) this._setEffect(map, name, 0);
    }

    setDrawing (args) {
        const map = this._map(args.MAP, true);
        map.smooth = Cast.toString(args.STYLE) === 'smooth';
        const renderer = this.runtime.renderer;
        if (renderer && map.skinId !== null) {
            renderer.pmSetTilemapSmooth(map.skinId, map.smooth);
            this.runtime.requestRedraw();
        }
    }

    setCamera (args) {
        const map = this._map(args.MAP, true);
        map.follow = Cast.toString(args.FOLLOW) === 'follow';
        this._applyTransform(map);
    }

    setScrollSpeed (args) {
        const speed = finite(args.SPEED);
        if (speed === null) return;
        const map = this._map(args.MAP, true);
        map.scroll = speed;
        this._applyTransform(map);
    }

    // ---- animated tiles

    animateTile (args) {
        const number = this._tileNumber(args.TILE);
        const frames = Math.round(Cast.toNumber(args.FRAMES));
        const seconds = Cast.toNumber(args.SECONDS);
        if (!number || !(seconds > 0) || !Number.isFinite(seconds) || !(frames >= 1)) return;
        const map = this._map(args.MAP, true);
        if (frames === 1) {
            this._stopAnimation(map, number);
            return;
        }
        const count = Math.min(frames, MAX_FRAMES);
        const old = map.animations.get(number);
        // asked again (a loop, say): it carries on instead of starting over
        if (old && old.frames === count && old.seconds === seconds) return;
        map.animations.set(number, {frames: count, seconds, start: this.clock, frame: old ? old.frame : 0});
        this._animated.add(map);
        this._updateFrames(map);
    }

    stopAnimation (args) {
        const number = this._tileNumber(args.TILE);
        const map = this._map(args.MAP, false);
        if (map && number) this._stopAnimation(map, number);
    }

    _stopAnimation (map, number) {
        const animation = map.animations.get(number);
        if (!animation) return;
        map.animations.delete(number);
        if (map.animations.size === 0) this._animated.delete(map);
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null && animation.frame !== 0) {
            renderer.pmSetTileFrames(map.drawableID, [number, 0]);
            this.runtime.requestRedraw();
        }
    }

    /** Each frame: move the clock on and show the frames that changed. */
    _tick () {
        const now = this.runtime.currentMSecs;
        const last = this._lastMSecs;
        this._lastMSecs = now;
        if (this._animated.size === 0) return;
        if (last !== null && !this.runtime.paused && now > last) this.clock += (now - last) / 1000;
        for (const map of this._animated) this._updateFrames(map);
    }

    /**
     * Give the renderer the frames of a map's animated tiles that changed.
     * @param {object} map - a map with animated tiles
     */
    _updateFrames (map) {
        let changes = null;
        for (const [number, animation] of map.animations) {
            const frame = Math.floor((this.clock - animation.start) / animation.seconds) % animation.frames;
            if (frame === animation.frame) continue;
            animation.frame = frame;
            if (changes === null) changes = [];
            changes.push(number, frame);
        }
        const renderer = this.runtime.renderer;
        if (changes === null || !renderer || map.drawableID === null) return;
        renderer.pmSetTileFrames(map.drawableID, changes);
        this.runtime.requestRedraw();
    }

    // ---- touching

    touchingMap (args, util) {
        const map = this._map(args.MAP, false);
        const renderer = this.runtime.renderer;
        if (!map || !renderer || map.drawableID === null || util.target.isStage) return false;
        return renderer.isTouchingDrawables(util.target.drawableID, [map.drawableID]);
    }

    touchingTile (args, util) {
        const map = this._map(args.MAP, false);
        const renderer = this.runtime.renderer;
        const number = this._tileNumber(args.TILE);
        if (!map || !renderer || map.drawableID === null || util.target.isStage || !number) return false;
        return renderer.pmTilesTouched(util.target.drawableID, map.drawableID).includes(number);
    }

    // ---- solid tiles (section 425): touching the map, rays, "move out of" and Pathfinding see only these

    /**
     * @param {*} value - the menu's value: "not solid", "false" or 0 make tiles not solid, anything else solid
     * @returns {boolean} solid
     */
    _solidValue (value) {
        const text = Cast.toString(value).trim().toLowerCase();
        return !(text === 'not solid' || text === 'false' || text === '0' || text === 'no');
    }

    _solidChanged (map) {
        const renderer = this.runtime.renderer;
        if (renderer && map.drawableID !== null) renderer.pmTilemapChanged(map.drawableID);
    }

    setSolid (args) {
        const number = this._tileNumber(args.TILE);
        if (!number) return;
        const map = this._map(args.MAP, true);
        map.layer.setSolid(number, this._solidValue(args.SOLID));
        this._solidChanged(map);
    }

    setAllSolid (args) {
        const map = this._map(args.MAP, true);
        map.layer.setAllSolid(this._solidValue(args.SOLID));
        this._solidChanged(map);
    }

    isSolid (args) {
        const map = this._map(args.MAP, false);
        const column = this._cell(args.COLUMN);
        const row = this._cell(args.ROW);
        if (!map || !TileLayer.inRange(column, row)) return false;
        const number = map.layer.tileAt(column, row) & 0xffff;
        return number !== 0 && map.layer.isSolid(number);
    }

    _push (args, util) {
        const map = this._map(args.MAP, false);
        const renderer = this.runtime.renderer;
        if (!map || !renderer || map.drawableID === null || util.target.isStage) return null;
        return renderer.pmTilemapPush(util.target.drawableID, map.drawableID);
    }

    moveOut (args, util) {
        moveByPush(util.target, this._push(args, util));
    }

    bounceOff (args, util) { // section 509
        bounceByPush(util.target, () => this._push(args, util));
    }

    sideOf (args, util) {
        return pushSide(util.target, this._push(args, util));
    }

    // ---- maps

    exists (args) {
        return this.maps.has(Cast.toString(args.MAP));
    }

    deleteMap (args) {
        const map = this._map(args.MAP, false);
        if (map) this._deleteMap(map);
    }

    deleteAll () {
        this._deleteAll();
    }

    // ---- saved with the project

    serialize () {
        if (this.maps.size === 0) return;
        return {
            maps: [...this.maps.values()].map(map => ({
                name: map.name,
                x: map.x,
                y: map.y,
                size: map.size,
                visible: map.visible,
                place: map.place,
                smooth: map.smooth,
                follow: map.follow,
                scroll: map.scroll,
                animations: [...map.animations].map(([number, animation]) =>
                    [number, animation.frames, animation.seconds]),
                effects: map.effects,
                tileset: map.tileset ? {
                    stage: map.tileset.stage,
                    sprite: map.tileset.spriteName,
                    costume: map.tileset.costumeName,
                    width: map.tileset.width,
                    height: map.tileset.height,
                    spacing: map.tileset.spacing,
                    margin: map.tileset.margin
                } : null,
                solid: map.layer.solidRuns(),
                tiles: map.layer.toJSON()
            }))
        };
    }

    deserialize (data) {
        this._deleteAll();
        if (!data || !Array.isArray(data.maps)) return;
        const number = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
        for (const saved of data.maps) {
            if (!saved || typeof saved.name !== 'string' || this.maps.has(saved.name)) continue;
            const map = {
                name: saved.name, layer: new TileLayer(), skinId: null, drawableID: null, tilesetSkinId: null,
                x: number(saved.x, -240),
                y: number(saved.y, 180),
                size: Math.max(0, number(saved.size, 100)),
                visible: saved.visible !== false,
                place: Object.prototype.hasOwnProperty.call(PLACES, saved.place) ? saved.place : 'back',
                smooth: saved.smooth === true,
                follow: saved.follow !== false,
                scroll: number(saved.scroll, 100),
                effects: {color: 0, brightness: 0, ghost: 0},
                tileset: null,
                animations: new Map()
            };
            for (const item of Array.isArray(saved.animations) ? saved.animations : []) {
                if (!Array.isArray(item)) continue;
                const [tile, frames, seconds] = item.map(value => number(value, 0));
                if (Number.isInteger(tile) && tile >= 1 && tile <= 0xffff && Number.isInteger(frames) &&
                    frames >= 2 && frames <= MAX_FRAMES && seconds > 0) {
                    map.animations.set(tile, {frames, seconds, start: this.clock, frame: -1});
                }
            }
            if (map.animations.size) this._animated.add(map);
            for (const name of Object.keys(EFFECTS)) {
                map.effects[name] = EFFECTS[name](number(saved.effects && saved.effects[name], 0));
            }
            const tileset = saved.tileset;
            if (tileset && typeof tileset.costume === 'string' &&
                number(tileset.width, 0) > 0 && number(tileset.height, 0) > 0) {
                map.tileset = {
                    sprite: null, stage: tileset.stage === true, spriteName: String(tileset.sprite),
                    costume: null, costumeName: tileset.costume, width: tileset.width, height: tileset.height,
                    spacing: Math.max(0, number(tileset.spacing, 0)), margin: Math.max(0, number(tileset.margin, 0))
                };
            }
            map.layer.load(saved.tiles);
            map.layer.loadSolidRuns(saved.solid);
            this.maps.set(map.name, map);
            this._makeDrawable(map);
        }
    }

    // a sprite file carries the maps (serialize); importing one leaves the project's maps as they are
    deserializeForTarget () {}
}

module.exports = Tilemaps;
