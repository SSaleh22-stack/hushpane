'use strict';
// Unlocking with Windows Hello. Windows asks for the fingerprint, face or PIN and
// checks it; Hello.exe only passes on the answer. Anything but a clear "Verified" is a no.

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');

const CHECK_LIMIT = 10_000;
const ASK_LIMIT = 120_000;

class WindowsHello {
  #question = null;

  constructor({ helperPath, sha256 }) {
    this.helperPath = helperPath;
    this.sha256 = sha256;
  }

  // Only the file that was built together with the app may answer.
  #isOurs() {
    try {
      return crypto.createHash('sha256').update(fs.readFileSync(this.helperPath)).digest('hex') === this.sha256;
    } catch {
      return false;
    }
  }

  #run(args, timeout, onStart = () => {}) {
    if (!this.#isOurs()) return Promise.resolve('');
    return new Promise((resolve) => {
      try {
        const child = execFile(this.helperPath, args, { timeout, windowsHide: true },
          (error, stdout) => resolve(error ? '' : stdout.trim()));
        onStart(child);
      } catch {
        resolve('');
      }
    });
  }

  async available() { return (await this.#run(['check'], CHECK_LIMIT)) === 'Available'; }

  async ask(windowHandle) {
    const answer = await this.#run(['ask', String(windowHandle)], ASK_LIMIT, (child) => { this.#question = child; });
    this.#question = null;
    return answer === 'Verified';
  }

  // From here on the answer does not count. Windows may keep its question on the
  // screen until the person closes it; an app cannot take it away.
  cancel() { if (this.#question) this.#question.kill(); }
}

module.exports = { WindowsHello };
