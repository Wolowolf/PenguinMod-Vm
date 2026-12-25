// Desktop fork: the example files some blocks have as their default address (a picture, a sound, ...). The app
// serves them itself (GUI fork, static/example-files); the packager puts the ones a project uses into the game.
const APP_ADDRESS = require('./app-address');

const EXAMPLE_FILES = `${APP_ADDRESS}/example-files/`;

/**
 * @param {string} name - a file in the GUI fork's static/example-files, as it is written in an address
 * @returns {string} its address
 */
module.exports = name => EXAMPLE_FILES + name;
