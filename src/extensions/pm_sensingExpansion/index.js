const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const BlockShape = require('../../extension-support/block-shape');
const formatMessage = require('format-message');
const Cast = require('../../util/cast');
// Desktop fork (section 294): blocks defined once for the interpreter and the compiler
const SharedBlocks = require('../../blocks/shared');
const placeBlocks = require('../../extension-support/palette-template');

const blockSeparator = '<sep gap="36"/>'; // At default scale, about 28px

const blocks = `
<block type="sensing_thing_has_number">
    <value name="TEXT1">
        <shadow type="text">
            <field name="TEXT">abc 10 def</field>
        </shadow>
    </value>
</block>
<block type="sensing_isUpperCase">
    <value name="text">
        <shadow type="text">
            <field name="TEXT">A</field>
        </shadow>
    </value>
</block>
${blockSeparator}
%getButtonIsDown>
<block type="sensing_getspritewithattrib">
    <value name="var">
        <shadow type="text">
            <field name="TEXT">my variable</field>
        </shadow>
    </value>
    <value name="val">
        <shadow type="text">
            <field name="TEXT">0</field>
        </shadow>
    </value>
</block>
${blockSeparator}
%averageLoudness>
%changed>
${blockSeparator}
<block type="sensing_getoperatingsystem"/>
${blockSeparator}
%currentMillisecond>
%spriteName>
%maxSpriteLayers>
%packaged>
${blockSeparator}
%vibrateDevice>
`

/**
 * Class of 2023
 * @constructor
 */
class pmSensingExpansion {
    constructor(runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {runtime}
         */
        this.runtime = runtime;
        // Desktop fork (section 294): the shared definitions' functions (src/blocks/shared/ext-expansions.js)
        this.shared = SharedBlocks.interpreterBlocks(runtime);

        this.canVibrate = true;

        this.canGetLoudness = false;
        this.loudnessArray = [0];

        this.lastValues = {};
    }

    orderCategoryBlocks(extensionBlocks) {
        // Desktop fork (section 462): each block at the place named by its opcode
        return [placeBlocks(blocks, 'pmSensingExpansion', extensionBlocks)];
    }

    /**
     * @returns {object} metadata for this extension and its blocks.
     */
    getInfo() {
        return {
            id: 'pmSensingExpansion',
            name: 'Sensing Expansion',
            color1: "#5CB1D6",
            color2: "#47A8D1",
            color3: "#2E8EB8",
            isDynamic: true,
            orderBlocks: this.orderCategoryBlocks,
            blocks: [
                {
                    opcode: 'vibrateDevice',
                    text: 'vibrate',
                    blockType: BlockType.COMMAND
                },
                {
                    opcode: 'packaged',
                    text: 'project packaged?',
                    blockType: BlockType.BOOLEAN,
                    disableMonitor: true
                },
                {
                    opcode: 'spriteName',
                    text: 'sprite name',
                    blockType: BlockType.REPORTER,
                    disableMonitor: true
                },
                {
                    opcode: 'currentMillisecond',
                    text: 'current millisecond',
                    blockType: BlockType.REPORTER,
                    disableMonitor: false
                },
                {
                    opcode: 'maxSpriteLayers',
                    text: 'max sprite layers',
                    blockType: BlockType.REPORTER
                },
                {
                    opcode: 'averageLoudness',
                    text: 'average volume heard',
                    blockType: BlockType.REPORTER
                },
                {
                    opcode: 'getButtonIsDown',
                    text: formatMessage({
                        id: 'tw.blocks.buttonIsDown',
                        default: '[MOUSE_BUTTON] mouse button down?',
                        description: 'Block that returns whether a specific mouse button is down'
                    }),
                    blockType: BlockType.BOOLEAN,
                    arguments: {
                        MOUSE_BUTTON: {
                            type: ArgumentType.NUMBER,
                            shape: BlockShape.ROUND, // Desktop fork (section 318): type shapes, only its number is used
                            menu: 'mouseButton',
                            defaultValue: '0'
                        }
                    }
                },
                {
                    opcode: 'changed',
                    blockType: BlockType.BOOLEAN,
                    text: '[ONE] changed?',
                    arguments: {
                        ONE: {
                          type: null,
                        },
                    },
                }
            ],
            menus: {
                mouseButton: {
                    items: [
                        {
                            text: formatMessage({
                                id: 'tw.blocks.mouseButton.primary',
                                default: '(0) primary',
                                description: 'Dropdown item to select primary (usually left) mouse button'
                            }),
                            value: '0'
                        },
                        {
                            text: formatMessage({
                                id: 'tw.blocks.mouseButton.middle',
                                default: '(1) middle',
                                description: 'Dropdown item to select middle mouse button'
                            }),
                            value: '1'
                        },
                        {
                            text: formatMessage({
                                id: 'tw.blocks.mouseButton.secondary',
                                default: '(2) secondary',
                                description: 'Dropdown item to select secondary (usually right) mouse button'
                            }),
                            value: '2'
                        }
                    ],
                    acceptReporters: true
                }
            }
        };
    }

    getButtonIsDown (args, util) {
        return this.shared.pmSensingExpansion_getButtonIsDown(args, util);
    }

    changed(args, util) {
      const id = util.thread.peekStack()
      if (!this.lastValues[id])
        this.lastValues[id] = Cast.toString(args.ONE);
      if (Cast.toString(args.ONE) !== this.lastValues[id]) {
        this.lastValues[id] = Cast.toString(args.ONE);
        return true;
      }
      return false;
    }


    // blocks

    maxSpriteLayers (args, util) {
        return this.shared.pmSensingExpansion_maxSpriteLayers(args, util);
    }
    averageLoudness() {
        if (!this.canGetLoudness) {
            // set interval here because why create an interval
            // on extension register if we never use the block
            console.log('created average loudness loop');
            this.runtime.pmSetInterval(() => { // Desktop fork (section 156): the runtime's timer
                if (!this.canGetLoudness) return;
                const loudness = this.runtime.audioEngine.getLoudness();
                if (typeof loudness !== 'number') return;
                if (this.loudnessArray.length > 20) {
                    this.loudnessArray.shift();
                }
                if (loudness < 0) {
                    this.loudnessArray.push(0);
                    return;
                }
                this.loudnessArray.push(loudness);
            }, 50);
        }
        // get average
        this.canGetLoudness = true;
        let addedTogether = 0;
        let max = this.loudnessArray.length;
        for (const loudness of this.loudnessArray) {
            addedTogether += loudness;
        }
        return addedTogether / max;
    }


    vibrateDevice() {
        // avoid vibration spam
        // only vibrate every 1s
        if (!this.canVibrate) return;

        if ('vibrate' in navigator) {
            this.canVibrate = false;
            navigator.vibrate(250);
            this.runtime.pmSetTimeout(() => { // Desktop fork (section 156): the runtime's timer
                this.canVibrate = true;
            }, 1000);
        }
    }



    packaged (args, util) {
        return this.shared.pmSensingExpansion_packaged(args, util);
    }

    spriteName (args, util) {
        return this.shared.pmSensingExpansion_spriteName(args, util);
    }


    currentMillisecond (args, util) {
        return this.shared.pmSensingExpansion_currentMillisecond(args, util);
    }

}

module.exports = pmSensingExpansion;
