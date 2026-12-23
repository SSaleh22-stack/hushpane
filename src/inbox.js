'use strict';
// The newest messages, for the Home page. They are kept in memory only: nothing here
// is ever written to disk, and closing the app forgets them.

const MOST = 50;
const MAX_TEXT = 200;

const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '');

class Inbox {
  #messages = [];
  #count = 0;

  get messages() { return this.#messages; }

  add(account, from, text, at = Date.now()) {
    const message = { id: String(this.#count += 1), account, from: clean(from), text: clean(text), at };
    if (!message.from && !message.text) return;
    this.#messages = [message, ...this.#messages].slice(0, MOST);
  }

  lastAt(account) { return this.#messages.find((message) => message.account === account)?.at ?? 0; }

  forget(account) { this.#messages = this.#messages.filter((message) => message.account !== account); }

  clear() { this.#messages = []; }
}

module.exports = { Inbox };
