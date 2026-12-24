'use strict';
// The key that Google gives for each Gmail account. Windows encrypts it, together with the
// address of the account, for the person who is signed in to Windows. Only then is it saved.

const fs = require('node:fs');

class MailKeys {
  #file;
  #safe;

  // safe: Electron's safeStorage.
  constructor({ file, safe }) {
    this.#file = file;
    this.#safe = safe;
  }

  #read() {
    let text;
    try {
      text = fs.readFileSync(this.#file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
    try { return Object.fromEntries(Object.entries(JSON.parse(text)).filter(([, saved]) => typeof saved === 'string')); } catch { return {}; }
  }

  #write(all) {
    const temporary = `${this.#file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.#file);
  }

  async save(id, { email, key }) {
    if (!(await this.#safe.isAsyncEncryptionAvailable())) throw new Error('Windows cannot encrypt the key');
    const hidden = await this.#hide(JSON.stringify({ email, key }));
    this.#write({ ...this.#read(), [id]: hidden });
  }

  async #hide(text) { return (await this.#safe.encryptStringAsync(text)).toString('base64'); }

  // Windows sometimes changes its own key and then asks for this.
  async #renew(id, saved, text) {
    try {
      const hidden = await this.#hide(text);
      if (this.#read()[id] === saved) this.#write({ ...this.#read(), [id]: hidden });
    } catch { /* the old one still works */ }
  }

  // Nothing if there is none, or if this person on this PC cannot open it.
  async read(id) {
    try {
      const saved = this.#read()[id];
      const { result, shouldReEncrypt } = await this.#safe.decryptStringAsync(Buffer.from(saved, 'base64'));
      if (shouldReEncrypt) await this.#renew(id, saved, result);
      const { email, key } = JSON.parse(result);
      return typeof email === 'string' && typeof key === 'string' && key ? { email, key } : null;
    } catch {
      return null;
    }
  }

  get ids() { try { return Object.keys(this.#read()); } catch { return []; } }

  remove(id) {
    const { [id]: gone, ...rest } = this.#read();
    if (gone !== undefined) this.#write(rest);
  }

  clear() { fs.rmSync(this.#file, { force: true, maxRetries: 5, retryDelay: 100 }); }
}

module.exports = { MailKeys };
