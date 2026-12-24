'use strict';
// The newest messages from the chat apps, for the Home page. They are kept in memory only:
// nothing here is ever written to disk, and closing the app forgets them.

const MOST = 30; // of each account, so a busy one does not push the others out
const MAX_TEXT = 200;

const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '');

class Inbox {
  #messages = []; // newest first
  #count = 0;

  get messages() { return this.#messages; }

  add(account, from, text, at = Date.now()) {
    const message = { id: String(this.#count += 1), account, from: clean(from), text: clean(text), at };
    if (!message.from && !message.text) return;
    const own = this.#messages.filter((one) => one.account === account);
    const old = new Set(own.slice(MOST - 1));
    this.#messages = [message, ...this.#messages.filter((one) => !old.has(one))];
  }

  lastAt(account) { return this.#messages.find((message) => message.account === account)?.at ?? 0; }

  forget(account) { this.#messages = this.#messages.filter((message) => message.account !== account); }

  clear() { this.#messages = []; }
}

module.exports = { Inbox };
