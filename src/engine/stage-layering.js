class StageLayering {
    static get BACKGROUND_LAYER () {
        return 'background';
    }

    static get VIDEO_LAYER () {
        return 'video';
    }

    static get PEN_LAYER () {
        return 'pen';
    }

    static get SPRITE_LAYER () {
        return 'sprite';
    }

    // Desktop fork (section 419): tilemaps behind all sprites and in front of all of them
    static get TILEMAP_BACK_LAYER () {
        return 'tilemapBack';
    }

    static get TILEMAP_FRONT_LAYER () {
        return 'tilemapFront';
    }

    // Order of layer groups relative to each other,
    static get LAYER_GROUPS () {
        return [
            StageLayering.BACKGROUND_LAYER,
            StageLayering.VIDEO_LAYER,
            StageLayering.PEN_LAYER,
            StageLayering.TILEMAP_BACK_LAYER,
            StageLayering.SPRITE_LAYER,
            StageLayering.TILEMAP_FRONT_LAYER
        ];
    }

    // Order of layer groups relative to each other,
    static get LAYER_GROUPS_PEN () {
        return [
            StageLayering.BACKGROUND_LAYER,
            StageLayering.VIDEO_LAYER,
            StageLayering.TILEMAP_BACK_LAYER,
            StageLayering.SPRITE_LAYER,
            StageLayering.TILEMAP_FRONT_LAYER,
            StageLayering.PEN_LAYER
        ];
    }
}

module.exports = StageLayering;
