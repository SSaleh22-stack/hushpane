'use strict';
// Stores a salted scrypt hash of the app password. The password itself is never saved.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { readAccounts } = require('./accounts');
const { isAllowed, readSettings } = require('./settings');

const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const FREE_TRIES = 5;
const FIRST_WAIT = 30_000;
const MAX_WAIT = 15 * 60_000;
const MIN_LENGTH = 4;
const MAX_LENGTH = 256;

const derive = (password, salt) => scrypt(password.normalize('NFC'), salt, 32, COST);

class PasswordStore {
  constructor(file) {
    this.file = file;
    this.data = this.#read();
  }

  // A missing or damaged file means "no password", and the app then starts with a
  // clean WhatsApp session. Any other read error is thrown, so that a temporary
  // disk problem never wipes the session.
  #read() {
    let text;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
    try {
      const data = JSON.parse(text);
      return data && typeof data === 'object' ? data : {};
    } catch {
      return {};
    }
  }

  #write() {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  get hasPassword() {
    return typeof this.data.salt === 'string' && typeof this.data.hash === 'string';
  }

  get waitMs() {
    const left = (this.data.blockedUntil || 0) - Date.now();
    return Math.min(Math.max(left, 0), MAX_WAIT);
  }

  static problemWith(password) {
    if (typeof password !== 'string' || password.length < MIN_LENGTH) {
      return `Use at least ${MIN_LENGTH} characters.`;
    }
    if (password.length > MAX_LENGTH) return 'That password is too long.';
    return null;
  }

  async set(password) {
    const salt = crypto.randomBytes(16);
    const hash = await derive(password, salt);
    this.data = {
      ...this.data, settings: this.settings, salt: salt.toString('base64'), hash: hash.toString('base64'), failures: 0, blockedUntil: 0,
    };
    this.#write();
  }

  async check(password) {
    if (!this.hasPassword || this.waitMs > 0) return false;
    if (typeof password !== 'string' || password.length > MAX_LENGTH) return false;

    const expected = Buffer.from(this.data.hash, 'base64');
    const actual = await derive(password, Buffer.from(this.data.salt, 'base64'));
    const ok = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (ok) {
      this.forgetFailures();
      return true;
    }

    // Saved to disk, so restarting the app does not reset the count.
    const failures = (this.data.failures || 0) + 1;
    const over = failures - FREE_TRIES;
    const wait = over >= 0 ? Math.min(FIRST_WAIT * 2 ** over, MAX_WAIT) : 0;
    this.data = { ...this.data, failures, blockedUntil: wait ? Date.now() + wait : 0 };
    this.#write();
    return false;
  }

  forgetFailures() {
    if (!this.data.failures) return;
    this.data = { ...this.data, failures: 0, blockedUntil: 0 };
    this.#write();
  }

  get settings() {
    const { settings } = this.data;
    // Before version 1.6 everything was light, and it stays that way until it is changed.
    const light = this.hasPassword && !isAllowed('theme', settings?.theme);
    return { ...readSettings(settings), ...(light && { theme: 'light' }) };
  }

  saveSetting(name, value) {
    this.data = { ...this.data, settings: { ...this.settings, [name]: value } };
    this.#write();
  }

  get accounts() { return readAccounts(this.data.accounts); }

  saveAccounts(accounts) {
    this.data = { ...this.data, accounts };
    this.#write();
  }

  // The folder for downloads that the user chose. Nothing means the one of Windows.
  get downloads() {
    const { downloads } = this.data;
    return typeof downloads === 'string' && path.isAbsolute(downloads) ? downloads : '';
  }

  saveDownloads(downloads) {
    this.data = { ...this.data, downloads };
    this.#write();
  }

  // When GitHub was last asked for a new version. 0 is never.
  get checkedAt() { return Number.isFinite(this.data.checkedAt) ? this.data.checkedAt : 0; }

  rememberCheck(at = Date.now()) {
    this.data = { ...this.data, checkedAt: at };
    this.#write();
  }

  clear() {
    const { hasBuiltInScreen } = this.data;
    this.data = hasBuiltInScreen ? { hasBuiltInScreen } : {};
    this.#write();
  }

  get hasBuiltInScreen() {
    return this.data.hasBuiltInScreen === true;
  }

  rememberBuiltInScreen() {
    if (this.hasBuiltInScreen) return;
    this.data = { ...this.data, hasBuiltInScreen: true };
    this.#write();
  }
}

module.exports = { PasswordStore };
