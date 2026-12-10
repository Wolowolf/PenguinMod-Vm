// Desktop fork (section 420): Rays. A ray cast by the renderer (RenderWebGL.pmRaycast): where it first meets a
// sprite's hitbox (exact against its boxes, circles, pills and polygons, sections 373-388) or a solid tile (section
// 425) of a tile map (section 419), so raycaster and shooter games need no loop stepping a point forward. Same rules as
// touching: hidden sprites, sprites with their hitbox off and the sprite casting it are never hit.
// Section 424: the ray is given in stage coordinates (as sprites use) and cast where things are drawn, through the
// camera of the target casting it, so it meets sprites and tile maps (parallax included) where they show.
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const Cast = require('../../util/cast');
const {translateForCamera} = require('../../util/pos-math');

const ANY = '_any_';
const SPRITES = '_sprites_';
const MAPS = '_maps_';
const PROPERTIES = ['distance', 'x', 'y', 'surface direction', 'sprite', 'tile map', 'tile', 'column', 'row'];

/** Exact directions for multiples of 90° (Scratch directions: 0 up, 90 right). */
const SIN = [0, 1, 0, -1];
const COS = [1, 0, -1, 0];

/**
 * @param {number} value - a number that may be off by rounding
 * @returns {number} it, rounded to 10 decimals (no -0)
 */
const tidy = value => (Math.round(value * 1e10) / 1e10) + 0;

class Rays {
    constructor (runtime) {
        this.runtime = runtime;
        /** target -> the last ray it cast: {hit, distance, x, y, direction, sprite, map, tile, column, row} */
        this.results = new WeakMap();
    }

    getInfo () {
        const number = value => ({type: ArgumentType.NUMBER, defaultValue: value});
        const ray = {
            X: number('0'),
            Y: number('0'),
            DIRECTION: {type: ArgumentType.ANGLE, defaultValue: '90'},
            LENGTH: number('300'),
            TARGET: {type: ArgumentType.STRING, menu: 'targets', defaultValue: ANY}
        };
        return {
            id: 'pmRays',
            name: 'Rays',
            color1: '#D9653B',
            blocks: [
                {
                    opcode: 'castRay',
                    blockType: BlockType.COMMAND,
                    text: 'cast ray from x [X] y [Y] direction [DIRECTION] length [LENGTH] at [TARGET]',
                    arguments: ray
                },
                {
                    opcode: 'rayDistance',
                    blockType: BlockType.REPORTER,
                    text: 'distance of ray from x [X] y [Y] direction [DIRECTION] length [LENGTH] at [TARGET]',
                    arguments: ray
                },
                '---',
                {
                    opcode: 'rayHit',
                    blockType: BlockType.BOOLEAN,
                    text: 'ray hit something?'
                },
                {
                    opcode: 'rayResult',
                    blockType: BlockType.REPORTER,
                    text: 'ray [PROPERTY]',
                    arguments: {
                        PROPERTY: {type: ArgumentType.STRING, menu: 'properties', defaultValue: 'distance'}
                    }
                }
            ],
            menus: {
                targets: {acceptReporters: true, items: 'getTargetMenu'},
                properties: {acceptReporters: false, items: PROPERTIES}
            }
        };
    }

    getTargetMenu () {
        const items = [
            {text: 'anything', value: ANY},
            {text: 'any sprite', value: SPRITES},
            {text: 'any tile map', value: MAPS}
        ];
        for (const target of this.runtime.targets) {
            if (target.isOriginal && !target.isStage) items.push(target.getName());
        }
        return items;
    }

    /**
     * @returns {Array<int>} the drawables of the Tilemaps extension's maps, when it is loaded
     */
    _mapDrawables () {
        const tilemaps = this.runtime.ext_pmTilemap;
        const ids = [];
        if (tilemaps && tilemaps.maps) {
            for (const map of tilemaps.maps.values()) {
                if (map.drawableID !== null) ids.push(map.drawableID);
            }
        }
        return ids;
    }

    /**
     * @param {int} drawableID - a tile map's drawable
     * @returns {string} the map's name
     */
    _mapName (drawableID) {
        const tilemaps = this.runtime.ext_pmTilemap;
        if (tilemaps && tilemaps.maps) {
            for (const map of tilemaps.maps.values()) {
                if (map.drawableID === drawableID) return map.name;
            }
        }
        return '';
    }

    /**
     * Cast a ray and keep what it found for the target that cast it.
     * @param {object} args - X, Y, DIRECTION, LENGTH, TARGET
     * @param {object} util - the block utility
     * @returns {object} the result kept
     */
    _cast (args, util) {
        const x = Cast.toNumber(args.X);
        const y = Cast.toNumber(args.Y);
        const direction = Cast.toNumber(args.DIRECTION);
        const length = Math.max(0, Cast.toNumber(args.LENGTH));
        let dx;
        let dy;
        if (direction % 90 === 0) {
            const quarter = (((direction / 90) % 4) + 4) % 4;
            dx = SIN[quarter];
            dy = COS[quarter];
        } else {
            const radians = direction * Math.PI / 180;
            dx = Math.sin(radians);
            dy = Math.cos(radians);
        }
        const result = {
            hit: false,
            distance: length,
            x: x + (dx * length),
            y: y + (dy * length),
            direction: '',
            sprite: '',
            map: '',
            tile: '',
            column: '',
            row: ''
        };
        if (!Number.isFinite(result.x)) result.x = '';
        if (!Number.isFinite(result.y)) result.y = '';
        const renderer = this.runtime.renderer;
        const target = util.target;
        const menu = Cast.toString(args.TARGET);
        let candidates = null;
        let maps = null;
        if (menu === ANY || menu === MAPS) maps = this._mapDrawables();
        if (menu !== ANY && menu !== SPRITES) {
            candidates = [];
            if (menu !== MAPS) {
                const sprite = this.runtime.getSpriteTargetByName(menu);
                if (sprite) candidates = sprite.sprite.getTouchingCandidates(false);
            }
        }
        // through the camera: start, direction and length where things are drawn (scale 0 or less: none)
        const camera = target.cameraBound ? this.runtime.getCamera(target.cameraBound) : null;
        const moved = camera !== null && camera.scale > 0 &&
            (camera.pos[0] !== 0 || camera.pos[1] !== 0 || camera.dir !== 0 || camera.scale !== 1);
        let rx = x;
        let ry = y;
        let rdx = dx;
        let rdy = dy;
        let sin = 0;
        let cos = 1;
        if (moved) {
            [rx, ry] = translateForCamera(this.runtime, target.cameraBound, x, y);
            const radians = camera.dir * Math.PI / 180;
            sin = Math.sin(radians);
            cos = Math.cos(radians);
            rdx = (dx * cos) - (dy * sin);
            rdy = (dx * sin) + (dy * cos);
        }
        const found = renderer ? renderer.pmRaycast(
            rx, ry, rdx, rdy, moved ? length * camera.scale : length, candidates,
            target.isStage ? -1 : target.drawableID, maps
        ) : null;
        if (found) {
            result.hit = true;
            result.distance = found.distance;
            result.x = found.x;
            result.y = found.y;
            if (moved) {
                // back to stage coordinates
                result.distance = found.distance / camera.scale;
                result.x = x + (dx * result.distance);
                result.y = y + (dy * result.distance);
                const nx = (found.nx * cos) + (found.ny * sin);
                found.ny = (found.ny * cos) - (found.nx * sin);
                found.nx = nx;
            }
            const degrees = Math.atan2(found.nx, found.ny) * 180 / Math.PI;
            result.direction = tidy(degrees <= -180 ? degrees + 360 : degrees);
            if (found.mapID === -1) {
                const hitTarget = this.runtime.getTargetByDrawableId(found.drawableID);
                result.sprite = hitTarget ? hitTarget.getName() : '';
            } else {
                result.map = this._mapName(found.mapID);
                result.tile = found.tile;
                result.column = found.column;
                result.row = found.row;
            }
        }
        this.results.set(target, result);
        return result;
    }

    castRay (args, util) {
        this._cast(args, util);
    }

    rayDistance (args, util) {
        return this._cast(args, util).distance;
    }

    rayHit (args, util) {
        const result = this.results.get(util.target);
        return result ? result.hit : false;
    }

    rayResult (args, util) {
        const result = this.results.get(util.target);
        if (!result) return '';
        switch (Cast.toString(args.PROPERTY)) {
        case 'distance': return result.distance;
        case 'x': return result.x;
        case 'y': return result.y;
        case 'surface direction': return result.direction;
        case 'sprite': return result.sprite;
        case 'tile map': return result.map;
        case 'tile': return result.tile;
        case 'column': return result.column;
        case 'row': return result.row;
        default: return '';
        }
    }
}

module.exports = Rays;
