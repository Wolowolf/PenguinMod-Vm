// Desktop fork (section 464): Sprite Tree, the blocks of the engine's parent-child tree (src/engine/sprite-tree.js):
// a child follows its parent's position, direction and size at once, wherever either is moved from, and has a local
// position, direction and size in its parent's frame. Clones keep their parent. Links are saved with the project.
// Replaces SharkPool's Sprite Parenting (families whose members a script had to "step" to copy the parent's values).
const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const TargetType = require('../../extension-support/target-type');
const BlockShape = require('../../extension-support/block-shape');
const Cast = require('../../util/cast');
const SpriteTree = require('../../engine/sprite-tree');

const ID = 'pmSpriteTree';

class SpriteTreeBlocks {
    constructor (runtime) {
        this.runtime = runtime;
        /** Loaded children whose parent was not in the project yet: [target, parent name] */
        this._pending = [];
        runtime.on('PROJECT_LOADED', () => this._linkPending());
        runtime.pmRegisterState(ID, {
            save: () => this._saveState(),
            restore: state => this._restoreState(state)
        });
    }

    getInfo () {
        // the first other sprite, so the menu does not start empty (the toolbox is made again when sprites change)
        const firstSprite = this.getSpritesMenu()[0];
        return {
            id: ID,
            name: 'Sprite Tree',
            color1: '#4B21CC',
            color2: '#3F1BAD',
            color3: '#34168F',
            blocks: [
                {
                    blockType: BlockType.LABEL,
                    text: 'Stage selected: no blocks',
                    filter: [TargetType.STAGE]
                },
                {
                    opcode: 'setParent',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.COMMAND,
                    text: 'set parent to [PARENT]',
                    arguments: {PARENT: {type: ArgumentType.STRING, menu: 'sprites', defaultValue: firstSprite}}
                },
                {
                    opcode: 'removeParent',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.COMMAND,
                    text: 'remove from parent'
                },
                {
                    opcode: 'parent',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.REPORTER,
                    text: 'parent'
                },
                {
                    opcode: 'children',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.REPORTER,
                    blockShape: BlockShape.SQUARE, // always a JSON list
                    text: 'children'
                },
                '---',
                {
                    opcode: 'setLocal',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.COMMAND,
                    text: 'set local [PART] to [VALUE]',
                    arguments: {
                        PART: {type: ArgumentType.STRING, menu: 'parts'},
                        VALUE: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }
                },
                {
                    opcode: 'local',
                    filter: [TargetType.SPRITE],
                    blockType: BlockType.REPORTER,
                    text: 'local [PART]',
                    arguments: {PART: {type: ArgumentType.STRING, menu: 'parts'}}
                }
            ],
            menus: {
                sprites: {acceptReporters: true, items: 'getSpritesMenu'},
                parts: {acceptReporters: false, items: SpriteTree.LOCAL_PARTS}
            }
        };
    }

    getSpritesMenu () {
        const editing = this.runtime.getEditingTarget();
        const names = [];
        for (const target of this.runtime.targets) {
            if (target.isOriginal && !target.isStage && target !== editing) names.push(target.getName());
        }
        return names.length ? names : [''];
    }

    setParent (args, util) {
        const parent = this.runtime.getSpriteTargetByName(Cast.toString(args.PARENT));
        if (parent) SpriteTree.attach(util.target, parent);
    }

    removeParent (args, util) {
        SpriteTree.detach(util.target);
    }

    parent (args, util) {
        const parent = util.target.pmParent;
        return parent ? parent.getName() : '';
    }

    children (args, util) {
        const children = util.target.pmChildren;
        return JSON.stringify(children ? children.map(child => child.getName()) : []);
    }

    setLocal (args, util) {
        const part = Cast.toString(args.PART);
        if (SpriteTree.LOCAL_PARTS.includes(part)) SpriteTree.setLocal(util.target, part, Cast.toNumber(args.VALUE));
    }

    local (args, util) {
        const part = Cast.toString(args.PART);
        return SpriteTree.LOCAL_PARTS.includes(part) ? SpriteTree.getLocal(util.target, part) : 0;
    }

    // Saved per sprite: its parent's name (only between sprites, not clones). Local values come back from where the
    // sprites are saved. (sb3.js passes the target's toJSON(): the sprite is found by its id)
    serializeForTarget (target) {
        const live = this.runtime.getTargetById(target.id);
        if (!live || !live.pmParent || !live.pmParent.isOriginal) return;
        return {parent: live.pmParent.getName()};
    }

    // a sprite file's data is also handed over as the project's: nothing to do with it
    deserialize () {}

    deserializeForTarget (data, target) {
        if (data && typeof data.parent === 'string') {
            this._pending.push([target, data.parent]);
            this._linkPending(true);
        }
    }

    /**
     * Links the loaded children whose parent is there now.
     * @param {boolean} keep true while loading: children whose parent is not there yet wait for it
     */
    _linkPending (keep) {
        const waiting = [];
        for (const [target, name] of this._pending) {
            if (target.isDisposed || !this.runtime.targets.includes(target)) continue;
            const parent = this.runtime.getSpriteTargetByName(name);
            if (parent) SpriteTree.attach(target, parent);
            else if (keep) waiting.push([target, name]);
        }
        this._pending = waiting;
    }

    _saveState () {
        const links = [];
        for (const target of this.runtime.targets) {
            if (target.pmParent) links.push([target.id, target.pmParent.id, Object.assign({}, target.pmLocal)]);
        }
        return {links};
    }

    _restoreState (state) {
        for (const target of this.runtime.targets) SpriteTree.detach(target);
        for (const [childId, parentId, local] of state.links) {
            const child = this.runtime.getTargetById(childId);
            const parent = this.runtime.getTargetById(parentId);
            if (SpriteTree.canAttach(child, parent)) SpriteTree.join(child, parent, local);
        }
    }
}

module.exports = SpriteTreeBlocks;
