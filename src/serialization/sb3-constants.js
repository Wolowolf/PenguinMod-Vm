/**
 * Desktop fork (section 503): the numbers of the sb3 block format, for saving (sb3.js) and loading (load-blocks.js).
 */

// Constants used during serialization and deserialization
const INPUT_SAME_BLOCK_SHADOW = 1; // unobscured shadow
const INPUT_BLOCK_NO_SHADOW = 2; // no shadow
const INPUT_DIFF_BLOCK_SHADOW = 3; // obscured shadow
// There shouldn't be a case where block is null, but shadow is present...

// Constants referring to 'primitive' blocks that are usually shadows,
// or in the case of variables and lists, appear quite often in projects
// math_number
const MATH_NUM_PRIMITIVE = 4; // there's no reason these constants can't collide
// math_positive_number
const POSITIVE_NUM_PRIMITIVE = 5; // with the above, but removing duplication for clarity
// math_whole_number
const WHOLE_NUM_PRIMITIVE = 6;
// math_integer
const INTEGER_NUM_PRIMITIVE = 7;
// math_angle
const ANGLE_NUM_PRIMITIVE = 8;
// colour_picker
const COLOR_PICKER_PRIMITIVE = 9;
// text
const TEXT_PRIMITIVE = 10;
// event_broadcast_menu
const BROADCAST_PRIMITIVE = 11;
// data_variable
const VAR_PRIMITIVE = 12;
// data_listcontents
const LIST_PRIMITIVE = 13;
// any single-fielded item not covered above
const LONE_FIELD = 14;

module.exports = {
    INPUT_SAME_BLOCK_SHADOW,
    INPUT_BLOCK_NO_SHADOW,
    INPUT_DIFF_BLOCK_SHADOW,
    MATH_NUM_PRIMITIVE,
    POSITIVE_NUM_PRIMITIVE,
    WHOLE_NUM_PRIMITIVE,
    INTEGER_NUM_PRIMITIVE,
    ANGLE_NUM_PRIMITIVE,
    COLOR_PICKER_PRIMITIVE,
    TEXT_PRIMITIVE,
    BROADCAST_PRIMITIVE,
    VAR_PRIMITIVE,
    LIST_PRIMITIVE,
    LONE_FIELD
};
