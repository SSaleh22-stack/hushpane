'use strict';
// New versions from the project's page on GitHub. Next to every version lies a small file,
// update.json, that says what it is and has the fingerprint of the big file. It is signed
// with a key that only the maker of the app has. Without the right signature nothing is
// shown, downloaded or installed, whoever put it there.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { session } = require('electron');

const DAY = 24 * 60 * 60_000;
const AGAIN = 60 * 60_000; // after a check that did not work
const MOST_BYTES = 500_000_000;
const NO_ANSWER = 'GitHub could not be reached. Check your internet connection.';
const REFUSED = 'An update was found but refused, because its signature is not right.';

const isVersion = (text) => /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(text);
function isNewer(version, than) {
  const [a, b] = [version, than].map((text) => text.split('.').map(Number));
  const at = a.findIndex((number, i) => number !== b[i]);
  return at >= 0 && a[at] > b[at];
}

// Returns what the file says, or nothing if the signature or the content is not right.
function readUpdate({ text, signature }, publicKey) {
  try {
    if (!crypto.verify(null, Buffer.from(text), publicKey, Buffer.from(signature, 'base64'))) return null;
    const { app, version, notes, file, size, sha256 } = JSON.parse(text);
    const good = app === 'hushpane' && isVersion(version) && file === `hushpane-${version}-full.nupkg`
      && Number.isInteger(size) && size > 0 && size <= MOST_BYTES && /^[0-9a-f]{64}$/.test(sha256)
      && Array.isArray(notes) && notes.every((note) => typeof note === 'string');
    return good ? { version, notes: notes.slice(0, 10).map((note) => note.slice(0, 200)), file, size, sha256 } : null;
  } catch {
    return null;
  }
}

class Updater {
  #found = null;
  #status = 'idle'; // idle | checking | downloading | installing
  #error = '';
  #progress = 0;
  #triedAt = 0;
  #later = false;

  // base: the address of the newest version's files; empty while there is no project page.
  // file: where the last answer is kept. install: gets the folder with the checked files.
  constructor({ base, publicKey, version, store, file, folder, changed, install }) {
    Object.assign(this, { base, publicKey, version, store, file, folder, changed, install });
    try { this.#accept(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* nothing found before */ }
    fs.rmSync(folder, { recursive: true, force: true }); // left over from the last update
  }

  #accept(answer) {
    const update = readUpdate(answer, this.publicKey);
    this.#found = update && isNewer(update.version, this.version) ? update : null;
    return update;
  }

  get state() {
    return {
      project: Boolean(this.base), version: this.version, status: this.#status, error: this.#error,
      progress: this.#progress, checkedAt: this.store.checkedAt, later: this.#later,
      ready: this.#found && { version: this.#found.version, notes: this.#found.notes },
    };
  }

  #set(status, error = '') {
    this.#status = status;
    this.#error = error;
    this.changed();
  }

  // "Later": the button in the bar stays away until the next check or start.
  wait() {
    this.#later = true;
    this.changed();
  }

  get isDue() {
    const now = Date.now();
    return Boolean(this.base) && this.#status === 'idle'
      && Math.abs(now - this.store.checkedAt) > DAY && Math.abs(now - this.#triedAt) > AGAIN;
  }

  // Nothing about the user goes along: no cookies, and only the app's name.
  #get(file) {
    const own = session.fromPartition('updates'); // kept in memory only
    own.setUserAgent('Hushpane');
    return own.fetch(`${this.base}/${file}`, { credentials: 'omit', cache: 'no-store' });
  }

  async check() {
    if (!this.base || this.#status !== 'idle') return;
    this.#triedAt = Date.now();
    this.#set('checking');
    try {
      const [text, signature] = await Promise.all(['update.json', 'update.json.sig'].map(async (file) => {
        const response = await this.#get(file);
        if (!response.ok) throw new Error(String(response.status));
        return response.text();
      }));
      if (!this.#accept({ text, signature })) return this.#set('idle', REFUSED);
      if (this.#found) fs.writeFileSync(this.file, JSON.stringify({ text, signature }));
      else fs.rmSync(this.file, { force: true });
      this.store.rememberCheck();
      this.#later = false;
      return this.#set('idle');
    } catch (error) {
      return this.#set('idle', error.message === '404' ? 'There is no version on the project page yet.' : NO_ANSWER);
    }
  }

  async update() {
    if (!this.#found || this.#status !== 'idle') return;
    this.#progress = 0;
    this.#set('downloading');
    let step = 'download';
    try {
      const folder = await this.#download(this.#found);
      this.#set('installing');
      step = 'install';
      await this.install(folder);
    } catch (error) {
      this.#set('idle', error.shown ?? (step === 'download' ? NO_ANSWER : 'The update could not be installed. You can go on with this version.'));
    } finally {
      if (step === 'download') fs.rmSync(this.folder, { recursive: true, force: true });
    }
  }

  async #download({ file, size, sha256 }) {
    fs.rmSync(this.folder, { recursive: true, force: true });
    fs.mkdirSync(this.folder, { recursive: true });
    const response = await this.#get(file);
    if (!response.ok) throw new Error(String(response.status));

    const target = path.join(this.folder, file);
    const [strong, weak] = ['sha256', 'sha1'].map((kind) => crypto.createHash(kind));
    const output = fs.openSync(target, 'w');
    let done = 0;
    try {
      for await (const part of response.body) {
        done += part.length;
        if (done > size) break;
        strong.update(part);
        weak.update(part);
        fs.writeSync(output, part);
        const progress = Math.floor((done / size) * 100);
        if (progress !== this.#progress) { this.#progress = progress; this.changed(); }
      }
    } finally {
      fs.closeSync(output);
    }
    if (done !== size || strong.digest('hex') !== sha256) {
      throw Object.assign(new Error('Not the signed file'), { shown: 'The downloaded file was not the signed one, so it was deleted. Nothing was changed.' });
    }
    // The list that the Windows installer reads. It asks for this older kind of fingerprint.
    fs.writeFileSync(path.join(this.folder, 'RELEASES'), `${weak.digest('hex').toUpperCase()} ${file} ${size}`);
    return this.folder;
  }
}

module.exports = { Updater, isNewer, readUpdate };
