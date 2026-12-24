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

  // email: its id, for a message that is an email.
  add(account, from, text, at = Date.now(), email = undefined) {
    const message = { id: String(this.#count += 1), account, from: clean(from), text: clean(text), at, email };
    if (!message.from && !message.text) return;
    // An email is found up to a minute after it came in.
    this.#messages = [message, ...this.#messages].sort((a, b) => b.at - a.at).slice(0, MOST);
  }

  lastAt(account) { return this.#messages.find((message) => message.account === account)?.at ?? 0; }

  forget(account) { this.#messages = this.#messages.filter((message) => message.account !== account); }

  clear() { this.#messages = []; }
}

module.exports = { Inbox };
