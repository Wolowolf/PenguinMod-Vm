/**
 * Desktop fork (section 361): a sprite can be muted from its tile in the editor (its clones too, they share its
 * sounds), and the editor is told when a sprite has a sound playing. A muted sound still plays, silently, so its
 * timing ("play until done", "is sound playing") stays the same, and it still counts as playing. Covers the sprite's
 * own sounds (Sound blocks and the extensions that play them through its sound bank) and Music notes and drums.
 * Not saved with the project; nothing mutes a sprite in a packaged game.
 */

class SpriteSound {
    constructor (runtime) {
        this.runtime = runtime;
    }

    /**
     * Follow a sprite's sound bank (call again when the sprite gets another bank). Each sound's effect chain starts
     * with a gain node that scratch-audio never changes: muting sets it to 0. The players are followed through their
     * own 'play' and 'stop' events, so sounds decoded late (src/engine/lazy-sounds.js) are covered too.
     * @param {Sprite} sprite - a sprite with its sound bank
     */
    attach (sprite) {
        const bank = sprite.soundBank;
        if (!bank || bank.pmSpriteSound) return;
        bank.pmSpriteSound = true;
        const update = () => this._update(sprite);
        const follow = player => {
            if (!player || player.pmSpriteSound) return;
            player.pmSpriteSound = true;
            player.on('play', () => {
                // play() has just connected the player to its chain; nothing is heard before this task ends
                const effects = bank.soundEffects.get(player.id);
                if (effects) effects.inputNode.gain.value = sprite.pmMuted ? 0 : 1;
                update();
            });
            // 'stop' is also sent while a playing sound restarts: count after it settles
            player.on('stop', () => Promise.resolve().then(update));
        };
        for (const soundId in bank.soundPlayers) follow(bank.soundPlayers[soundId]);
        const {addSoundPlayer} = bank;
        bank.addSoundPlayer = function (player) {
            follow(player);
            return addSoundPlayer.call(this, player);
        };
    }

    /**
     * A sound played outside the sprite's bank (Music) counts as the sprite's until the player's next 'stop'.
     * @param {Sprite} sprite - the sprite that plays it
     * @param {SoundPlayer} player - its player, already playing
     * @returns {number} the gain to play it at: 0 when the sprite is muted, else 1
     */
    track (sprite, player) {
        sprite.pmExtraSounds = (sprite.pmExtraSounds || 0) + 1;
        player.once('stop', () => {
            sprite.pmExtraSounds--;
            this._update(sprite);
        });
        this._update(sprite);
        return sprite.pmMuted ? 0 : 1;
    }

    /**
     * @param {string} id - an original target's id
     * @returns {boolean} whether its sprite is muted
     */
    isMuted (id) {
        const target = this.runtime.getTargetById(id);
        return !!(target && target.sprite.pmMuted);
    }

    /**
     * Mute or unmute a sprite and its clones, sounds already playing included.
     * @param {string} id - an original target's id
     * @param {boolean} muted - whether it is muted from now on
     */
    setMuted (id, muted) {
        const target = this.runtime.getTargetById(id);
        if (!target || !target.sprite) return;
        const sprite = target.sprite;
        sprite.pmMuted = !!muted;
        const bank = sprite.soundBank;
        if (bank) bank.soundEffects.forEach(effects => {
            effects.inputNode.gain.value = sprite.pmMuted ? 0 : 1;
        });
    }

    _update (sprite) {
        const bank = sprite.soundBank;
        let on = sprite.pmExtraSounds > 0;
        if (!on && bank) {
            for (const soundId in bank.soundPlayers) {
                if (bank.soundPlayers[soundId].isPlaying) {
                    on = true;
                    break;
                }
            }
        }
        if (on === !!sprite.pmSounding) return;
        sprite.pmSounding = on;
        const original = sprite.clones.find(t => t.isOriginal);
        if (original) this.runtime.emit('PM_SPRITE_SOUND', original.id, on);
    }
}

module.exports = SpriteSound;
