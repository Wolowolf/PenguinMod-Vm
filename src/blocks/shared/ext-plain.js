/**
 * Desktop fork (section 351): small plain extension reporters (direct-blocks.json) that read the project or the
 * runtime but change nothing, written once for the interpreter (the extensions' methods call these functions) and the
 * compiler (jsgen.js writes the text inline where the plain call was: descendPureExtensionBlock with plainInline, no
 * constant folding, since the answer depends on the project's state). Format: shared/index.js, plus:
 * - `plain`: the answer's type for the compiler, as `pure` in shared/ext-pure.js ('unknown' when not sure).
 * No menus (a block with a menu would need a fixed option); every input is used once, in the block's text order, so
 * inputs are worked out exactly as for the call. `runtime` is the runtime, `target` the sprite or stage running the
 * block (util.target in the interpreter). Helpers get the runtime as a parameter (compiled scripts' helpers cannot see
 * it), and another helper they use too: a compiled script gets only the helpers its text names. Chosen by the inline survey (Session 361/362, docs/EXTENSION-INTEGRATION.md "Inline survey").
 */
module.exports = {
    helpers: {
        // Looks+'s sprite lookup: the running sprite itself by its name, else the original sprite of that name
        pmpLooksTarget: `(runtime, target, name) => {
    const nameString = globalState.Cast.toString(name);
    if (target.getName() === nameString) return target;
    return runtime.getSpriteTargetByName(nameString);
}`,
        pmpLayerOf: `(pmpLooksTarget, runtime, target, name) => {
    const found = pmpLooksTarget(runtime, target, name);
    if (!found) return 0;
    return found.getLayerOrder();
}`,
        pmpEffectOf: `(pmpLooksTarget, runtime, target, effect, name) => {
    const found = pmpLooksTarget(runtime, target, name);
    if (!found) return 0;
    const effects = found.effects;
    const effectName = globalState.Cast.toString(effect);
    if (Object.prototype.hasOwnProperty.call(effects, effectName)) return effects[effectName];
    return 0;
}`,
        pmpCostumeCountOf: `(pmpLooksTarget, runtime, target, name) => {
    const found = pmpLooksTarget(runtime, target, name);
    if (!found) return 0;
    return globalState.Cast.toNumber(found.sprite.costumes.length);
}`,
        // Sound Expanded "effect [EFFECT] of [TARGET]"
        pmpSoundEffectOf: `(runtime, target, effect, menu) => {
    const found = runtime.getTargetFromMenu(menu, target, true);
    const effects = found.soundEffects;
    if (!effects) return 0;
    return effects[effect];
}`,
        // Clones+ "clone count of [INPUT]"
        pmpCloneCountOf: `(runtime, name) => {
    const found = runtime.getSpriteTargetByName(name);
    if (found) return found.sprite.clones.length - 1;
    return 0;
}`,
        // Random Utilities (the inputs are worked out before the random number, as for the call)
        pmpRandomPick: '(runtime, a, b) => (runtime.pmRandom() < 0.5 ? a : b)',
        pmpRandomChance: `(runtime, percentageChance) => {
    if (percentageChance < 0 || percentageChance > 100) return -1;
    const probabilityOfOne = percentageChance / 100;
    if (runtime.pmRandom() < probabilityOfOne) return 1;
    return Math.floor(runtime.pmRandom() * 9) + 2;
}`,
        // Runtime Options "stage [dimension]"
        pmpStageDimension: `(runtime, dimension) => {
    if (dimension === "width") return runtime.stageWidth;
    if (dimension === "height") return runtime.stageHeight;
    return 0;
}`,
        // Text "glitch text [STRING] by [PERCENT]%"
        pmpGlitch: `(runtime, string, percent) => {
    let workingText = "";
    for (const char of string) {
        if (runtime.pmRandom() * 100 < percent) {
            workingText += char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase();
        } else {
            workingText += char;
        }
    }
    return workingText;
}`
    },
    blocks: {
        SPASfontManager_fontAdded: {inputs: 'NAME:s', js: 'runtime.fontManager.hasFont($NAME)', plain: 'unknown'},
        lmsLooksPlus_spriteLayerNumber: {inputs: 'TARGET:r', js: 'pmpLayerOf(pmpLooksTarget, runtime, target, $TARGET)', plain: 'unknown'},
        lmsLooksPlus_effectValue: {inputs: 'EFFECT:r TARGET:r', js: 'pmpEffectOf(pmpLooksTarget, runtime, target, $EFFECT, $TARGET)', plain: 'unknown'},
        lmsLooksPlus_targetCostumeNumber: {inputs: 'TARGET:r', js: 'pmpCostumeCountOf(pmpLooksTarget, runtime, target, $TARGET)', plain: 'unknown'},
        lmsSoundExpanded_getSoundEffect: {inputs: 'EFFECT:r TARGET:r', js: 'pmpSoundEffectOf(runtime, target, $EFFECT, $TARGET)', plain: 'unknown'},
        lmsSoundExpanded_getProjectVolume: {js: '(Math.round(runtime.audioEngine.inputNode.gain.value * 10000) / 100)', plain: 'unknown'},
        lmsclonesplus_cloneCount: {js: 'runtime._cloneCounter', plain: 'unknown'},
        lmsclonesplus_spriteCloneCount: {inputs: 'INPUT:r', js: 'pmpCloneCountOf(runtime, $INPUT)', plain: 'unknown'},
        randomutils_rndtext: {inputs: 'TXT:r TXT2:r', js: 'pmpRandomPick(runtime, $TXT, $TXT2)', plain: 'unknown'},
        randomutils_rndchance: {inputs: 'RND:r', js: 'pmpRandomChance(runtime, $RND)', plain: 'unknown'},
        runtimeoptions_getEnabled: {js: 'runtime.turboMode', plain: 'unknown'},
        runtimeoptions_getFramerate: {js: 'runtime.frameLoop.framerate', plain: 'unknown'},
        runtimeoptions_getDimension: {inputs: 'dimension:r', js: 'pmpStageDimension(runtime, $dimension)', plain: 'unknown'},
        strings_glitch: {inputs: 'STRING:s PERCENT:n', js: 'pmpGlitch(runtime, $STRING, $PERCENT)', plain: 'unknown'}
    }
};
