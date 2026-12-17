const BlockType = require("../../extension-support/block-type");
const ArgumentType = require("../../extension-support/argument-type");
const BlockShape = require("../../extension-support/block-shape");
const Cast = require("../../util/cast");
const MathJS = require("./mathjs.js");
const ExpandableBlocks = require("../../util/expandable-blocks");
// Desktop fork (section 294): blocks defined once for the interpreter and the compiler
const SharedBlocks = require("../../blocks/shared");

// Desktop fork (section 281): "or else" as a single block and as a modular chain "A or else B or else C…"
// Desktop fork (section 470): Sharktilities' "||" / "??" merged in: the menu picks "||" (the first is empty: 0, "", false,
// null) or "??" (the first is null, undefined or the text "null" / "undefined"); chain symbols "|" and "?"
const OR_ELSE = { prefix: "VALUE", shadow: "text", symbols: [["||", "|"], ["??", "?"]], exemptFromNormalization: true };

// Desktop fork (section 371): moved in from True Fantom Math (section 282): "≈" and "≉" are single blocks of the
// shared modular maker (`modular` with `locked`), and "almost_equal_modular" is their own modular comparison block
// (only these two symbols), chained like the core comparison ("a ≈ b ≈ c" is "a ≈ b and b ≈ c").
const APPROX_MODULAR = { prefix: "VALUE", shadow: "text", symbols: [["≈", "a"], ["≉", "n"]] };

// Desktop fork (section 371): moved in from Text (TurboWarp's text.js; section 259 added Text Case's cases)
const CaseParam = {
  LOWERCASE: "lowercase",
  UPPERCASE: "uppercase",
  MIXEDCASE: "mixedcase",
  TITLECASE: "titlecase",
  EXACTTITLECASE: "exacttitlecase",
  RANDOMCASE: "randomcase",
  SENTENCECASE: "sentencecase",
  CAMELCASE: "camelcase",
  CAPITALIZED: "capitalized",
  FIRSTCAPITAL: "firstcapital",
  SENTENCESTARTS: "sentencestarts",
  MIXEDCASELOW: "mixedcaselow",
  MIXEDLETTERS: "mixedletters",
  MIXEDLETTERSLOW: "mixedletterslow",
  INVERTCASE: "invertcase",
};
const CASE_MENU = [
  { text: "lowercase", value: CaseParam.LOWERCASE },
  { text: "UPPERCASE", value: CaseParam.UPPERCASE },
  { text: "Capitalized", value: CaseParam.CAPITALIZED },
  { text: "First letter capital", value: CaseParam.FIRSTCAPITAL },
  { text: "Sentence case", value: CaseParam.SENTENCECASE },
  { text: "Sentence starts capital", value: CaseParam.SENTENCESTARTS },
  { text: "Title Case", value: CaseParam.TITLECASE },
  { text: "Exactly Title Case", value: CaseParam.EXACTTITLECASE },
  { text: "MiXeD CaSe", value: CaseParam.MIXEDCASE },
  { text: "mIxEd cAsE", value: CaseParam.MIXEDCASELOW },
  { text: "MiXeD lEtTeRs", value: CaseParam.MIXEDLETTERS },
  { text: "mIxEd LeTtErS", value: CaseParam.MIXEDLETTERSLOW },
  { text: "RAndoMCaSe", value: CaseParam.RANDOMCASE },
  { text: "iNVERTED cASE", value: CaseParam.INVERTCASE },
  { text: "camelCase", value: CaseParam.CAMELCASE },
];

/**
 * Operators Expansion Class
 * @constructor
 */
class pmOperatorsExpansion {
  constructor(runtime) {
    /**
     * The runtime instantiating this block package.
     * @type {runtime}
     */
    this.runtime = runtime;
    this.runtime.registerCompiledExtensionBlocks("pmOperatorsExpansion", this.getCompileInfo());
    // Desktop fork (section 294): the shared definitions' functions (src/blocks/shared/ext-expansions.js)
    this.shared = SharedBlocks.interpreterBlocks(runtime);

    this.replacers = Object.create(null);
    // Desktop fork (section 371): "item of split by" keeps its last split
    this._splitCache = null;
  }

  /**
   * @returns {object} metadata for this extension and its blocks.
   */
  getInfo() {
    return {
      id: "pmOperatorsExpansion",
      name: "Operators Expansion",
      color1: "#59C059",
      color2: "#46B946",
      color3: "#389438",
      blocks: [
        {
          opcode: "orIfFalsey",
          modular: { ...OR_ELSE, locked: true },
          text: "[ONE] [TYPE] [TWO]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          allowDropAnywhere: true,
          disableMonitor: true,
          arguments: {
            ONE: {
              type: ArgumentType.STRING,
              // Desktop fork (section 280): passed on as it is also when interpreted (the compiled code always did);
              // converted to text, the number 0 and "false" counted as filled in
              exemptFromNormalization: true,
              defaultValue: "a"
            },
            TWO: {
              type: ArgumentType.STRING,
              exemptFromNormalization: true,
              defaultValue: "b"
            },
            TYPE: { type: ArgumentType.STRING, menu: "orElse" }
          }
        },
        {
          opcode: "orIfFalseyModular",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          allowDropAnywhere: true,
          disableMonitor: true,
          modular: OR_ELSE
        },
        {
          opcode: "ifIsTruthy",
          text: "if [ONE] is true then [TWO]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          allowDropAnywhere: true,
          disableMonitor: true,
          arguments: {
            ONE: {
              type: ArgumentType.BOOLEAN
            },
            TWO: {
              type: ArgumentType.STRING,
              exemptFromNormalization: true,
              defaultValue: "perfect!"
            }
          }
        },
        "---",
        {
          blockType: BlockType.XML,
          xml: `
            <block type="operator_nand">
              <value name="OPERAND1">
                <shadow type="checkbox" />
              </value>
              <value name="OPERAND2">
                <shadow type="checkbox" />
              </value>
            </block>
            <block type="operator_nor">
              <value name="OPERAND1">
                <shadow type="checkbox" />
              </value>
              <value name="OPERAND2">
                <shadow type="checkbox" />
              </value>
            </block>
            <block type="operator_xor">
              <value name="OPERAND1">
                <shadow type="checkbox" />
              </value>
              <value name="OPERAND2">
                <shadow type="checkbox" />
              </value>
            </block>
            <block type="operator_xnor">
              <value name="OPERAND1">
                <shadow type="checkbox" />
              </value>
              <value name="OPERAND2">
                <shadow type="checkbox" />
              </value>
            </block>
            <block type="operator_randomBoolean" />
          `
        },
        "---",
        {
          opcode: "isNumberMultipleOf",
          text: "is [NUM] multiple of [MULTIPLE]?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 20
            },
            MULTIPLE: {
              type: ArgumentType.NUMBER,
              defaultValue: 10
            }
          },
          switches: [
            { isNoop: true },
            "isInteger",
            "isPrime",
            "isEven"
          ],
          switchText: "is multiple of?"
        },
        {
          opcode: "isInteger",
          text: "is [NUM] an integer?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 0.5
            }
          },
          switches: [
            { isNoop: true },
            "isNumberMultipleOf",
            "isPrime",
            "isEven"
          ],
          switchText: "is integer?"
        },
        {
          opcode: "isPrime",
          text: "is [NUM] a prime number?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 13
            }
          },
          switches: [
            { isNoop: true },
            "isNumberMultipleOf",
            "isInteger",
            "isEven"
          ],
          switchText: "is prime?"
        },
        {
          opcode: "isEven",
          text: "is [NUM] even?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 4
            }
          },
          switches: [
            { isNoop: true },
            "isNumberMultipleOf",
            "isInteger",
            "isPrime",
          ],
          switchText: "is even?"
        },
        {
          opcode: "betweenNumbers",
          text: "is [NUM] between [MIN] and [MAX]?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 5
            },
            MIN: {
              type: ArgumentType.NUMBER,
              defaultValue: 0
            },
            MAX: {
              type: ArgumentType.NUMBER,
              defaultValue: 10
            }
          }
        },
        "---",
        {
          opcode: "evaluateMath",
          text: "answer to [EQUATION]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            EQUATION: {
              type: ArgumentType.STRING,
              defaultValue: "5 * 2"
            }
          }
        },
        {
          opcode: "partOfRatio",
          text: "[PART] part of ratio [RATIO]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            PART: {
              type: ArgumentType.STRING,
              menu: "part"
            },
            RATIO: {
              type: ArgumentType.STRING,
              defaultValue: "1:2"
            }
          },
          switches: [
            { isNoop: true },
            "simplifyRatio"
          ],
          switchText: "part of ratio"
        },
        {
          opcode: "simplifyRatio",
          blockShape: BlockShape.SQUARE, // Desktop fork (section 318): type shapes, its answer is "a:b" or empty, never a number
          text: "simplify ratio [RATIO]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            RATIO: {
              type: ArgumentType.STRING,
              defaultValue: "1:2"
            }
          },
          switches: [
            { isNoop: true },
            "partOfRatio",
          ],
          switchText: "simplify ratio"
        },
        {
          opcode: "pi",
          text: "π",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          switches: [
            { isNoop: true },
            "euler",
            "infinity"
          ]
        },
        {
          opcode: "euler",
          text: "e",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          switches: [
            { isNoop: true },
            "pi",
            "infinity"
          ]
        },
        {
          opcode: "infinity",
          text: "∞",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          switches: [
            { isNoop: true },
            "pi",
            "euler",
          ]
        },
        {
          opcode: "truncateNumber",
          text: "truncate number [NUM]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            NUM: {
              type: ArgumentType.NUMBER,
              defaultValue: 2.5
            }
          }
        },
        {
          opcode: "atan2",
          text: "atan2 of x: [X] y: [Y]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          arguments: {
            X: {
              type: ArgumentType.NUMBER,
              defaultValue: 45
            },
            Y: {
              type: ArgumentType.NUMBER,
              defaultValue: 90
            },
          }
        },
        // Desktop fork (section 371): TurboWarp's True Fantom Math blocks, moved in (that extension is removed)
        "---",
        {
          opcode: "negative_block",
          blockType: BlockType.REPORTER,
          text: "- [A]",
          arguments: {
            A: {
              type: ArgumentType.NUMBER,
              defaultValue: "",
            },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "sign_of",
          blockType: BlockType.REPORTER,
          text: "sign of [A]",
          arguments: {
            A: {
              type: ArgumentType.NUMBER,
              defaultValue: 0.1,
            },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "scale_block",
          blockType: BlockType.REPORTER,
          text: "map [A] from range [m1] - [M1] to range [m2] - [M2]",
          arguments: {
            A: { type: ArgumentType.NUMBER, defaultValue: "" },
            m1: { type: ArgumentType.NUMBER, defaultValue: "0" },
            M1: { type: ArgumentType.NUMBER, defaultValue: "100" },
            m2: { type: ArgumentType.NUMBER, defaultValue: "0" },
            M2: { type: ArgumentType.NUMBER, defaultValue: "1" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "true_math_op",
          blockType: BlockType.REPORTER,
          text: "true [OPERATOR] [NUM]",
          arguments: {
            OPERATOR: {
              type: ArgumentType.STRING,
              menu: "trueMathOp",
            },
            NUM: {
              type: ArgumentType.NUMBER,
            },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "is_safe_number_block",
          blockType: BlockType.BOOLEAN,
          text: "is safe number [A]?",
          arguments: {
            A: {
              type: ArgumentType.NUMBER,
              defaultValue: "",
            },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "is_float_block",
          blockType: BlockType.BOOLEAN,
          text: "is float [A]?",
          arguments: {
            A: {
              type: ArgumentType.NUMBER,
              defaultValue: "",
            },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "almost_equal_block",
          modular: { ...APPROX_MODULAR, locked: "a" },
          blockType: BlockType.BOOLEAN,
          text: "[A] ≈ [B]",
          arguments: {
            A: { type: ArgumentType.STRING, defaultValue: "" },
            B: { type: ArgumentType.STRING, defaultValue: 50 },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "not_almost_equal_block",
          modular: { ...APPROX_MODULAR, locked: "n" },
          blockType: BlockType.BOOLEAN,
          text: "[A] ≉ [B]",
          arguments: {
            A: { type: ArgumentType.STRING, defaultValue: "" },
            B: { type: ArgumentType.STRING, defaultValue: 50 },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "almost_equal_modular",
          blockType: BlockType.BOOLEAN,
          modular: APPROX_MODULAR,
          extensions: ["colours_operators"],
        },
        "---",
        {
          blockType: BlockType.XML,
          xml: `
            <block type="operator_countAppearTimes">
              <value name="TEXT1">
                <shadow type="text">
                  <field name="TEXT">a</field>
                </shadow>
              </value>
              <value name="TEXT2">
                <shadow type="text">
                  <field name="TEXT">abc abc abc</field>
                </shadow>
              </value>
            </block>
            <block type="operator_readLineInMultilineText">
              <value name="LINE">
                <shadow type="math_number">
                  <field name="NUM">1</field>
                </shadow>
              </value>
              <value name="TEXT">
                <shadow type="text">
                  <field name="TEXT">Text with multiple lines here</field>
                </shadow>
              </value>
            </block>
            <block type="operator_textIncludesLetterFrom">
              <value name="TEXT1">
                <shadow type="text">
                  <field name="TEXT">abcdef</field>
                </shadow>
              </value>
              <value name="TEXT2">
                <shadow type="text">
                  <field name="TEXT">fgh</field>
                </shadow>
              </value>
            </block>
          `
        },
        {
          opcode: "shuffleChars",
          text: "shuffle [TEXT]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            TEXT: {
              type: ArgumentType.STRING,
              defaultValue: "Hello!"
            }
          }
        },
        {
          opcode: "textAfter",
          text: "text after [TEXT] in [BASE]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            TEXT: {
              type: ArgumentType.STRING,
              defaultValue: "Hello"
            },
            BASE: {
              type: ArgumentType.STRING,
              defaultValue: "Hello world!"
            }
          },
          switches: [
            { isNoop: true },
            "textBefore"
          ],
          switchText: "text after"
        },
        {
          opcode: "textBefore",
          text: "text before [TEXT] in [BASE]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            TEXT: {
              type: ArgumentType.STRING,
              defaultValue: "world"
            },
            BASE: {
              type: ArgumentType.STRING,
              defaultValue: "Hello world!"
            }
          },
          switches: [
            { isNoop: true },
            "textAfter",
          ],
          switchText: "text before"
        },
        "---",
        {
          opcode: "exactlyEqual",
          text: "[ONE] exactly equals [TWO]?",
          blockType: BlockType.BOOLEAN,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            ONE: {
              type: ArgumentType.STRING,
              defaultValue: "a"
            },
            TWO: {
              type: ArgumentType.STRING,
              defaultValue: "b"
            }
          },
        },
        {
          blockType: BlockType.XML,
          xml: `
            <block type="operator_character_to_code">
              <value name="ONE">
                <shadow type="text">
                  <field name="TEXT">a</field>
                </shadow>
              </value>
            </block>
            <block type="operator_code_to_character">
              <value name="ONE">
                <shadow type="text">
                  <field name="TEXT">97</field>
                </shadow>
              </value>
            </block>
          `
        },
        // Desktop fork (section 371): TurboWarp's Text blocks, moved in (that extension is removed; its "glitch text"
        // is gone)
        {
          opcode: "exactly_cont_block",
          blockType: BlockType.BOOLEAN,
          text: "[A] exactly contains [B]?",
          arguments: {
            A: { type: ArgumentType.STRING, defaultValue: "apple" },
            B: { type: ArgumentType.STRING, defaultValue: "a" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "split",
          blockType: BlockType.REPORTER,
          text: "item [ITEM] of [STRING] split by [SPLIT]",
          arguments: {
            ITEM: { type: ArgumentType.NUMBER, defaultValue: 3 },
            STRING: { type: ArgumentType.STRING, defaultValue: "apple" },
            SPLIT: { type: ArgumentType.STRING, defaultValue: "p" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "repeat",
          blockType: BlockType.REPORTER,
          text: "repeat [STRING] [REPEAT] times",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "apple " },
            REPEAT: { type: ArgumentType.NUMBER, defaultValue: 3 },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "reverse",
          blockType: BlockType.REPORTER,
          text: "reverse text [STRING]",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "apple" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "trim",
          blockType: BlockType.REPORTER,
          text: "trim whitespace [STRING] from [METHOD]",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "    apple    " },
            METHOD: { type: ArgumentType.STRING, menu: "trimMethod" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "caseOf",
          blockShape: BlockShape.SQUARE, // Desktop fork (section 319): type shapes, always a case name or empty
          blockType: BlockType.REPORTER,
          text: "case of [STRING]",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "Apple" },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "isCase",
          blockType: BlockType.BOOLEAN,
          text: "is [STRING] [TEXTCASE]?",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "apple" },
            TEXTCASE: { type: ArgumentType.STRING, menu: "textCase", defaultValue: CaseParam.LOWERCASE },
          },
          extensions: ["colours_operators"],
        },
        {
          opcode: "toCase",
          blockType: BlockType.REPORTER,
          text: "convert [STRING] to [TEXTCASE]",
          arguments: {
            STRING: { type: ArgumentType.STRING, defaultValue: "apple" },
            TEXTCASE: { type: ArgumentType.STRING, menu: "textCase", defaultValue: CaseParam.UPPERCASE },
          },
          extensions: ["colours_operators"],
        },
        "---",
        {
          opcode: "setReplacer",
          text: "set replacer [REPLACER] to [TEXT]",
          blockType: BlockType.COMMAND,
          extensions: ["colours_operators"],
          arguments: {
            REPLACER: {
              type: ArgumentType.STRING,
              defaultValue: "${replacer}"
            },
            TEXT: {
              type: ArgumentType.STRING,
              defaultValue: "world"
            }
          },
          switches: [
            { isNoop: true },
            "resetReplacers"
          ],
          switchText: "set replacer"
        },
        {
          opcode: "resetReplacers",
          text: "reset replacers",
          blockType: BlockType.COMMAND,
          extensions: ["colours_operators"],
          switches: [
            { isNoop: true },
            "setReplacer",
          ],
          switchText: "reset replacers"
        },
        {
          opcode: "applyReplacers",
          text: "apply replacers to [TEXT]",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            TEXT: {
              type: ArgumentType.STRING,
              defaultValue: "Hello ${replacer}!"
            }
          }
        },
        "---",
        {
          opcode: "speedToPitch",
          text: "speed [SPEED] to pitch",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            SPEED: {
              type: ArgumentType.NUMBER,
              defaultValue: 2
            },
          },
          switches: [
            { isNoop: true },
            {
              opcode: "pitchToSpeed",
              remapArguments: {
                SPEED: "PITCH"
              }
            }
          ],
          switchText: "speed to pitch"
        },
        {
          opcode: "pitchToSpeed",
          text: "pitch [PITCH] to speed",
          blockType: BlockType.REPORTER,
          extensions: ["colours_operators"],
          disableMonitor: true,
          arguments: {
            PITCH: {
              type: ArgumentType.NUMBER,
              defaultValue: 120
            },
          },
          switches: [
            { isNoop: true },
            {
              opcode: "speedToPitch",
              remapArguments: {
                PITCH: "SPEED"
              }
            },
          ],
          switchText: "pitch to speed"
        },
      ],
      menus: {
        orElse: {
          acceptReporters: false /* Desktop fork (section 265): only its own items work */,
          items: ["||", "??"]
        },
        part: {
          acceptReporters: false /* Desktop fork (section 265): only its own items work */,
          items: [
            { text: "first", value: "first" },
            { text: "last", value: "last" },
          ]
        },
        // Desktop fork (section 371): the menus of the moved True Fantom Math and Text blocks
        trueMathOp: {
          acceptReporters: false /* Desktop fork (section 265): only its own items work */,
          items: ["sin", "cos", "tan", "asin", "acos", "atan"],
        },
        textCase: {
          acceptReporters: false /* Desktop fork (section 265): only its own items work */,
          items: CASE_MENU,
        },
        trimMethod: {
          acceptReporters: false /* Desktop fork (section 265): only its own items work */,
          items: [
            { text: "both sides", value: "both" },
            { text: "the end", value: "end" },
            { text: "the start", value: "start" },
          ]
        }
      }
    };
  }

  /**
   * This function is used for any compiled blocks in the extension if they exist.
   * Data in this function is given to the IR & JS generators.
   * Data must be valid otherwise errors may occur.
   * @returns {object} functions that create data for compiled blocks.
   */
  getCompileInfo() {
    // Desktop fork (section 280): typed text stays text, as the interpreter passes it on. asUnknown() writes typed
    // text that looks like a number as a number: "-2.5" was answered as the number -2.5, and "0" became the number
    // 0, which "or else" then treated as empty. Anything else (a variable, another block) is passed on unchanged.
    const asGiven = input => (typeof input.constantValue === 'string' ? input.asString() : input.asUnknown());
    return {
      ir: {
        orIfFalsey: (generator, block) => ({
          kind: "input",
          one: generator.descendInputOfBlock(block, "ONE"),
          two: generator.descendInputOfBlock(block, "TWO"),
          type: block.fields && block.fields.TYPE ? block.fields.TYPE.value : "||"
        }),
        // Desktop fork (section 281)
        orIfFalseyModular: (generator, block) => {
          const values = [];
          const count = ExpandableBlocks.readCount(block.mutation);
          for (let i = 1; i <= count; i++) values.push(generator.descendInputOfBlock(block, "VALUE" + i));
          return { kind: "input", values, operators: ExpandableBlocks.readOperators(block.mutation, count, "|") };
        },
        ifIsTruthy: (generator, block) => ({
          kind: "input",
          one: generator.descendInputOfBlock(block, "ONE"),
          two: generator.descendInputOfBlock(block, "TWO"),
        }),
        speedToPitch: (generator, block) => ({
          kind: "input",
          speed: generator.descendInputOfBlock(block, "SPEED"),
        }),
        pitchToSpeed: (generator, block) => ({
          kind: "input",
          pitch: generator.descendInputOfBlock(block, "PITCH"),
        }),
        atan2: (generator, block) => ({
          kind: "input",
          x: generator.descendInputOfBlock(block, "X"),
          y: generator.descendInputOfBlock(block, "Y"),
        })
      },
      js: {
        orIfFalsey: (node, compiler, {
          TypedInput,
          TYPE_UNKNOWN
        }) => {
          const num1 = asGiven(compiler.descendInput(node.one));
          const num2 = asGiven(compiler.descendInput(node.two));
          // Desktop fork (section 294): the shared definition
          const option = SharedBlocks.option("pmOperatorsExpansion_orIfFalsey", node.type);
          return new TypedInput(SharedBlocks.inline("pmOperatorsExpansion_orIfFalsey", { ONE: num1, TWO: num2 }, option), TYPE_UNKNOWN);
        },
        // Desktop fork (section 281): nested single "or else" blocks, left to right
        orIfFalseyModular: (node, compiler, {
          TypedInput,
          TYPE_UNKNOWN
        }) => {
          if (node.values.length === 0) return new TypedInput('""', TYPE_UNKNOWN);
          const source = node.values
            .map(value => asGiven(compiler.descendInput(value)))
            .reduce((left, right, i) => SharedBlocks.inline("pmOperatorsExpansion_orIfFalsey", { ONE: left, TWO: right },
              SharedBlocks.option("pmOperatorsExpansion_orIfFalsey", node.operators[i - 1] === "?" ? "??" : "||")));
          return new TypedInput(source, TYPE_UNKNOWN);
        },
        ifIsTruthy: (node, compiler, {
          TypedInput,
          TYPE_UNKNOWN
        }) => {
          const num1 = compiler.descendInput(node.one).asBoolean();
          const num2 = asGiven(compiler.descendInput(node.two));
          return new TypedInput(SharedBlocks.inline("pmOperatorsExpansion_ifIsTruthy", { ONE: num1, TWO: num2 }), TYPE_UNKNOWN);
        },
        speedToPitch: (node, compiler, {
          TypedInput,
          TYPE_NUMBER_NAN
        }) => {
          const speed = compiler.descendInput(node.speed).asNumber();
          return new TypedInput(SharedBlocks.inline("pmOperatorsExpansion_speedToPitch", { SPEED: speed }), TYPE_NUMBER_NAN);
        },
        pitchToSpeed: (node, compiler, {
          TypedInput,
          TYPE_NUMBER_NAN
        }) => {
          const pitch = compiler.descendInput(node.pitch).asNumber();
          return new TypedInput(SharedBlocks.inline("pmOperatorsExpansion_pitchToSpeed", { PITCH: pitch }), TYPE_NUMBER_NAN);
        },
        atan2: (node, compiler, {
          TypedInput,
          TYPE_NUMBER_NAN
        }) => {
          const x = compiler.descendInput(node.x).asNumber();
          const y = compiler.descendInput(node.y).asNumber();
          return new TypedInput(SharedBlocks.inline("pmOperatorsExpansion_atan2", { X: x, Y: y }), TYPE_NUMBER_NAN);
        }
      }
    };
  }

  // Desktop fork (section 294): defined once for the interpreter and the compiler (src/blocks/shared/ext-expansions.js)
  pi(args, util) { return this.shared.pmOperatorsExpansion_pi(args, util); }
  euler(args, util) { return this.shared.pmOperatorsExpansion_euler(args, util); }
  infinity(args, util) { return this.shared.pmOperatorsExpansion_infinity(args, util); }
  partOfRatio(args, util) { return this.shared.pmOperatorsExpansion_partOfRatio(args, util); }
  simplifyRatio(args, util) { return this.shared.pmOperatorsExpansion_simplifyRatio(args, util); }
  truncateNumber(args, util) { return this.shared.pmOperatorsExpansion_truncateNumber(args, util); }
  isNumberMultipleOf(args, util) { return this.shared.pmOperatorsExpansion_isNumberMultipleOf(args, util); }
  isInteger(args, util) { return this.shared.pmOperatorsExpansion_isInteger(args, util); }
  isPrime(args, util) { return this.shared.pmOperatorsExpansion_isPrime(args, util); }
  isEven(args, util) { return this.shared.pmOperatorsExpansion_isEven(args, util); }
  exactlyEqual(args, util) { return this.shared.pmOperatorsExpansion_exactlyEqual(args, util); }
  betweenNumbers(args, util) { return this.shared.pmOperatorsExpansion_betweenNumbers(args, util); }
  textAfter(args, util) { return this.shared.pmOperatorsExpansion_textAfter(args, util); }
  textBefore(args, util) { return this.shared.pmOperatorsExpansion_textBefore(args, util); }

  evaluateMath(args) {
    const equation = Cast.toString(args.EQUATION);
    // "" is undefined when evalutated
    if (equation.trim().length === 0) return 0;
    // evalueate
    let answer = 0;
    try {
      answer = MathJS.evaluate(equation);
    } catch {
      // syntax errors cause real errors
      answer = 0;
    }
    // multiline or semi-colon breaks create a ResultSet, we can get the last item in the set for that
    if (typeof answer === "object") {
      if ("entries" in answer) {
        const answers = answer.entries;
        if (answers.length === 0) return 0;
        const lastIdx = answers.length - 1;
        return Number(answers[lastIdx]);
      }
    }
    // Cast.toNumber converts NaN to 0
    return Number(answer);
  }

  shuffleChars(args) {
    const text = Cast.toString(args.TEXT);
    const split = text.split("");
    // Desktop fork (section 154): the runtime's random numbers
    const shuffled = split.sort(() => this.runtime.pmRandom() - 0.5);
    return shuffled.join("");
  }

  setReplacer(args) {
    const replacer = Cast.toString(args.REPLACER);
    const text = Cast.toString(args.TEXT);
    this.replacers[replacer] = text;
  }
  resetReplacers() {
    this.replacers = Object.create(null);
  }
  applyReplacers(args) {
    let text = Cast.toString(args.TEXT);
    for (const replacer in this.replacers) {
      const replacementText = this.replacers[replacer];
      text = text.replaceAll(replacer, replacementText);
    }
    return text;
  }

  // These blocks are compiled (section 294: from their shared definitions, as the interpreter's versions)
  orIfFalsey(args, util) { return this.shared.pmOperatorsExpansion_orIfFalsey(args, util); }
  // Desktop fork (section 281): a chain of the single block's function, left to right
  orIfFalseyModular(args) {
    return ExpandableBlocks.runChain(args, { prefix: OR_ELSE.prefix, levels: { "|": 1, "?": 1 }, empty: "" },
      (symbol, ONE, TWO) => this.orIfFalsey({ ONE, TWO, TYPE: symbol === "?" ? "??" : "||" }));
  }
  ifIsTruthy(args, util) { return this.shared.pmOperatorsExpansion_ifIsTruthy(args, util); }
  speedToPitch(args, util) { return this.shared.pmOperatorsExpansion_speedToPitch(args, util); }
  pitchToSpeed(args, util) { return this.shared.pmOperatorsExpansion_pitchToSpeed(args, util); }
  atan2(args, util) { return this.shared.pmOperatorsExpansion_atan2(args, util); }

  // Desktop fork (section 371): True Fantom Math's blocks (src/blocks/shared/ext-pure.js)
  negative_block(args, util) { return this.shared.pmOperatorsExpansion_negative_block(args, util); }
  almost_equal_block(args, util) { return this.shared.pmOperatorsExpansion_almost_equal_block(args, util); }
  not_almost_equal_block(args, util) { return this.shared.pmOperatorsExpansion_not_almost_equal_block(args, util); }
  almost_equal_modular(args) {
    return ExpandableBlocks.runCompareChain(
      args,
      { prefix: APPROX_MODULAR.prefix, symbols: ["a", "n"], convert: Cast.toString },
      (symbol, A, B) => (symbol === "n" ? this.not_almost_equal_block({ A, B }) : this.almost_equal_block({ A, B }))
    );
  }
  exactly_cont_block(args, util) { return this.shared.pmOperatorsExpansion_exactly_cont_block(args, util); }
  sign_of(args, util) { return this.shared.pmOperatorsExpansion_sign_of(args, util); }
  scale_block(args, util) { return this.shared.pmOperatorsExpansion_scale_block(args, util); }
  true_math_op(args, util) { return this.shared.pmOperatorsExpansion_true_math_op(args, util); }
  is_safe_number_block(args, util) { return this.shared.pmOperatorsExpansion_is_safe_number_block(args, util); }
  is_float_block(args, util) { return this.shared.pmOperatorsExpansion_is_float_block(args, util); }

  // Desktop fork (section 371): Text's blocks
  split(args) {
    const string = Cast.toString(args.STRING);
    const split = Cast.toString(args.SPLIT);
    const item = Cast.toNumber(args.ITEM);
    // Cache the last split
    const cache = this._splitCache;
    if (!(cache && cache.string === string && cache.split === split)) {
      const regex = new RegExp(split.replaceAll(/[^a-zA-Z0-9]/g, "\\$&"), "gi");
      this._splitCache = { string, split, arr: string.split(regex) };
    }
    return this._splitCache.arr[item - 1] || "";
  }
  repeat(args, util) { return this.shared.pmOperatorsExpansion_repeat(args, util); }
  reverse(args) {
    return Array.from(Cast.toString(args.STRING)).reverse().join("");
  }
  trim(args, util) { return this.shared.pmOperatorsExpansion_trim(args, util); }
  // A letter is a character with a capital and a small form; text without letters has no case ("").
  caseOf(args) {
    let low = 0;
    let up = 0;
    for (const char of Cast.toString(args.STRING)) {
      if (char.toLowerCase() === char.toUpperCase()) continue;
      if (char === char.toLowerCase()) low++;
      else up++;
    }
    if (low === 0 && up === 0) return "";
    if (up === 0) return "lowercase";
    if (low === 0) return "UPPERCASE";
    if (up === low) return "mixed";
    return up > low ? "mostly UPPERCASE" : "mostly lowercase";
  }
  isCase(args) {
    const string = Cast.toString(args.STRING);
    const textCase = Cast.toString(args.TEXTCASE);
    switch (textCase) {
      case CaseParam.LOWERCASE:
        return string.toLowerCase() === string;
      case CaseParam.UPPERCASE:
        return string.toUpperCase() === string;
      case CaseParam.MIXEDCASE:
        return !(string.toUpperCase() === string || string.toLowerCase() === string);
      case CaseParam.TITLECASE:
        return string.split(/\b/g).every((word) => {
          if (!word) return true;
          const titleCased = word[0].toUpperCase() + word.substring(1);
          return word === titleCased;
        });
      case CaseParam.EXACTTITLECASE:
        return string.split(/\b/g).every((word) => {
          if (!word) return true;
          const titleCased = word[0].toUpperCase() + word.substring(1).toLowerCase();
          return word === titleCased;
        });
      case CaseParam.CAMELCASE:
        return /^[^A-Z\s][^\s]*$/.test(string);
      case CaseParam.RANDOMCASE:
        return true;
      case CaseParam.SENTENCECASE:
        return /^[A-Z][^?.!]*(?:[?.!]\s+[A-Z][^?.!]*)*$/.test(string);
      // the text is in that case when converting it changes nothing
      case CaseParam.CAPITALIZED:
      case CaseParam.FIRSTCAPITAL:
      case CaseParam.SENTENCESTARTS:
      case CaseParam.MIXEDCASELOW:
      case CaseParam.MIXEDLETTERS:
      case CaseParam.MIXEDLETTERSLOW:
      case CaseParam.INVERTCASE:
        return string === this.toCase({ STRING: string, TEXTCASE: textCase });
      default:
        return false;
    }
  }
  toCase(args) {
    const string = Cast.toString(args.STRING);
    const textCase = Cast.toString(args.TEXTCASE);
    let workingText = "";
    let sentenceCapitalFlag = false;
    switch (textCase) {
      case CaseParam.LOWERCASE:
        return string.toLowerCase();
      case CaseParam.UPPERCASE:
        return string.toUpperCase();
      case CaseParam.MIXEDCASE:
        return Array.from(string)
          .map((char, index) => (index % 2 === 0 ? char.toUpperCase() : char.toLowerCase()))
          .join("");
      case CaseParam.TITLECASE:
        return string
          .split(/\b/g)
          .map((word) => {
            if (!word) return "";
            return word[0].toUpperCase() + word.substring(1);
          })
          .join("");
      case CaseParam.EXACTTITLECASE:
        return string
          .split(/\b/g)
          .map((word) => {
            if (!word) return "";
            return word[0].toUpperCase() + word.substring(1).toLowerCase();
          })
          .join("");
      case CaseParam.SENTENCECASE:
        for (let i = 0; i < string.length; i++) {
          if (
            /^\s*$/.test(string[i - 1] ?? " ") &&
            !sentenceCapitalFlag &&
            string[i].toUpperCase() != string[i].toLowerCase()
          ) {
            workingText += string[i].toUpperCase();
            sentenceCapitalFlag = true;
          } else {
            if (string[i] == "." || string[i] == "!" || string[i] == "?") {
              sentenceCapitalFlag = false;
            }
            workingText += string[i].toLowerCase();
          }
        }
        return workingText;
      case CaseParam.RANDOMCASE:
        for (let i = 0; i < string.length; i++) {
          // Desktop fork (section 154): the runtime's random numbers
          if (this.runtime.pmRandom() > 0.5) {
            workingText += string[i].toUpperCase();
          } else {
            workingText += string[i].toLowerCase();
          }
        }
        return workingText;
      case CaseParam.CAMELCASE:
        for (let i = 0; i < string.length; i++) {
          if (/^\s*$/.test(string[i - 1] ?? "x")) {
            workingText += string[i].toUpperCase();
          } else {
            workingText += string[i].toLowerCase();
          }
        }
        return workingText.replace(/\s/g, "");
      case CaseParam.CAPITALIZED:
        return Array.from(string)
          .map((char, index) => (index === 0 ? char.toUpperCase() : char.toLowerCase()))
          .join("");
      case CaseParam.FIRSTCAPITAL:
        return Array.from(string)
          .map((char, index) => (index === 0 ? char.toUpperCase() : char))
          .join("");
      case CaseParam.SENTENCESTARTS: {
        let startOfSentence = true;
        for (const char of string) {
          if (startOfSentence) {
            workingText += char.toUpperCase();
            if (char.toUpperCase() !== char.toLowerCase()) startOfSentence = false;
          } else {
            workingText += char;
            if (char === "." || char === "!" || char === "?") startOfSentence = true;
          }
        }
        return workingText;
      }
      case CaseParam.MIXEDCASELOW:
        return Array.from(string)
          .map((char, index) => (index % 2 === 1 ? char.toUpperCase() : char.toLowerCase()))
          .join("");
      case CaseParam.MIXEDLETTERS:
      case CaseParam.MIXEDLETTERSLOW: {
        const firstUp = textCase === CaseParam.MIXEDLETTERS;
        let letters = 0;
        for (const char of string) {
          if (char.toUpperCase() === char.toLowerCase()) {
            workingText += char;
          } else {
            workingText += (letters % 2 === 0) === firstUp ? char.toUpperCase() : char.toLowerCase();
            letters++;
          }
        }
        return workingText;
      }
      case CaseParam.INVERTCASE:
        return Array.from(string)
          .map((char) => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()))
          .join("");
      default:
        return string;
    }
  }
}

module.exports = pmOperatorsExpansion;
