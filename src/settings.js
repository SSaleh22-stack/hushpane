'use strict';
// Every setting and the values it may have. The first value is the normal one, so a
// missing, damaged or unknown value falls back to that.

const SETTINGS = {
  theme: ['auto', 'light', 'dark'],
  keepRunning: [false, true], // the X button hides the app next to the clock
  sendToMenu: [true, false], // the app is in the "Send to" menu of Windows
  blur: ['auto', 'off', 'on'], // auto: while a second screen is connected
  strength: ['normal', 'light', 'strong'], // of the blur
  awayMinutes: [0, 5, 15, 30], // lock after this long without mouse or keyboard; 0 is never
  // From screenshots and screen sharing: Windows cannot tell them apart. Off at first, or
  // the window seems to disappear when somebody takes a screenshot.
  hide: [false, true],
  quickLock: [true, false],
  hello: [false, true],
  hideNames: [false, true], // in every notification
  mute: [false, true], // no sound with notifications; calls still ring
  // own: the sounds of the chat pages and of Windows. The others are in shell/sounds.js.
  sound: ['own', 'bell', 'chime', 'drop', 'glass', 'harp', 'knock', 'soft', 'wood'],
  dailyCheck: [true, false], // for updates
};

const isAllowed = (name, value) => Object.hasOwn(SETTINGS, name) && SETTINGS[name].includes(value);

function readSettings(saved) {
  return Object.fromEntries(Object.entries(SETTINGS)
    .map(([name, values]) => [name, isAllowed(name, saved?.[name]) ? saved[name] : values[0]]));
}

module.exports = { isAllowed, readSettings };
