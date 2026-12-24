'use strict';
// A second start of the app, the way Windows does it for "Send to": with the paths of files.
// Only for test/files.js, which gives the folder of the app that is already open.

const { app } = require('electron');

app.setPath('userData', process.env.WHATSLOCK_TEST_PROFILE);
require('../src/main.js');
setTimeout(() => app.exit(3), 15_000); // it should have ended by itself
