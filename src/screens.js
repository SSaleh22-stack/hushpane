'use strict';
// Decides whether the blur should be on. Whenever the answer is unknown, it is on.

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');

function decide({ appCount, helper, hasBuiltInScreen }) {
  const count = Math.max(appCount, helper ? helper.count : 0);
  if (count >= 2) return { blur: true, reason: `${count} screens connected`, count };
  if (!helper) return { blur: true, reason: 'checking screens', count };
  // A laptop showing only on a projector or TV has one active screen, but not its own.
  if (hasBuiltInScreen && !helper.builtIn) return { blur: true, reason: 'showing on an external screen', count };
  return { blur: false, reason: '', count };
}

// What the user chose in Settings goes before the number of screens.
function applyChoice(status, choice) {
  if (choice === 'off') return { ...status, blur: false, reason: '' };
  return choice === 'on' ? { ...status, blur: true } : status;
}

// Remembers what the user chose with the blur button. Nothing here is saved to disk.
//
// Turned off: only for the screens connected at that moment. As soon as one is added,
// or all of them were removed, it is forgotten, so the next screen blurs again.
// Turned on while it was off: stays on until the user turns it off.
class BlurSwitch {
  #offCount = null; // null: the user did not turn the blur off
  #on = false;

  // After a change in Settings, that choice counts at once.
  forget() {
    this.#offCount = null;
    this.#on = false;
  }

  turnOff(status) {
    this.#on = false;
    if (status.blur) this.#offCount = status.count;
  }

  turnOn(status) {
    this.#offCount = null;
    if (!status.blur) this.#on = true;
  }

  apply(status) {
    if (this.#offCount !== null && (!status.blur || status.count > this.#offCount)) this.#offCount = null;
    if (this.#offCount !== null) {
      this.#offCount = status.count;
      return { ...status, blur: false };
    }
    return this.#on ? { ...status, blur: true } : status;
  }
}

class ScreenMonitor extends EventEmitter {
  constructor({ helperPath, countDisplays, store }) {
    super();
    this.helperPath = helperPath;
    this.countDisplays = countDisplays;
    this.store = store;
    this.helper = null;
    this.stopped = false;
  }

  get status() {
    return decide({
      appCount: this.countDisplays(),
      helper: this.helper,
      hasBuiltInScreen: this.store.hasBuiltInScreen,
    });
  }

  start() {
    if (this.stopped) return;
    const child = spawn(this.helperPath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    let pending = '';
    let ended = false;

    const end = () => {
      if (ended) return;
      ended = true;
      this.helper = null;
      this.emit('change');
      if (!this.stopped) setTimeout(() => this.start(), 3000).unref();
    };

    child.on('error', end);
    child.on('exit', end);
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) this.#onLine(line);
    });
  }

  #onLine(line) {
    const match = /^(\d+) ([01])$/.exec(line);
    this.helper = match ? { count: Number(match[1]), builtIn: match[2] === '1' } : null;
    if (this.helper && this.helper.builtIn) this.store.rememberBuiltInScreen();
    this.emit('change');
  }

  stop() {
    this.stopped = true;
    if (this.child) this.child.kill();
  }
}

module.exports = { ScreenMonitor, BlurSwitch, applyChoice, decide };
