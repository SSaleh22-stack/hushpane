'use strict';
// The email that the user writes: a new one, or an answer to the open one. There is one at a
// time. It is in memory only, also while the app is locked, until it is sent or discarded.

const fs = require('node:fs');
const path = require('node:path');
const { sizeText } = require('./files');
const { MAX_SUBJECT, pictureType, readAddresses, writeLetter } = require('./letter');
const { nameParts } = require('./mail-files');
const { forEmail, forWindow } = require('./rich');

const FIELDS = { to: 20_000, cc: 20_000, bcc: 20_000, subject: MAX_SUBJECT }; // characters
const MOST_TEXT = 2_000_000; // characters, with everything that says how it looks
const PEOPLE = ['to', 'cc', 'bcc'];
const MOST_PEOPLE = 500; // Google's own limit
const MOST_BYTES = 25 * 1024 * 1024; // of the files and pictures. They travel as text, which makes them a third bigger.
const SENT_TIME = 6_000; // how long the window says that it was sent

const NOT_SENT = {
  signin: 'This account has to sign in again before you can send this email. Your text stays here.',
  off: 'The Gmail service is not turned on in the Google project of this app.',
  wait: 'Google takes no more emails from this account right now. Try again later.',
  big: 'This email is too big for Gmail. Take out a file, then try again.',
  away: 'Google could not be reached, so nothing was sent. Check your internet connection, then try again.',
  unsure: 'Google did not answer, so this email may have been sent. Look in Sent in Gmail before you send it again.',
};
const REFUSED = 'Google did not take this email. Check the addresses and the files, then try again.';

const NO_PICTURE = 'Only PNG, JPG, GIF and WebP pictures can go into the text. You can attach other files.';

const shown = (message) => Object.assign(new Error(message), { shown: message });
const isTouched = ({ fields, first, files }) => files.length > 0 || JSON.stringify(fields) !== first;

class Writer {
  #boxOf;
  #changed;
  #failed;
  #draft = null;
  #count = 0;
  #sentAt = 0;

  // boxOf(account): its mailbox (see mailbox.js), null if it is signed out, or undefined if there
  // is no such account. failed(account): an email was not sent.
  constructor({ boxOf, changed, failed }) {
    this.#boxOf = boxOf;
    this.#changed = changed;
    this.#failed = failed;
  }

  // Is there something that would be lost?
  get unsent() { return Boolean(this.#draft && (this.#draft.sending || isTouched(this.#draft))); }

  // kind: 'new', 'reply' or 'all'. quote: the answered email, as { intro, text }. before and
  // thread: see letter.js and gmail.js. discard: the user does not want the other one any more.
  // Returns { unsent } if there is another one, or { error }.
  begin({ kind, account, fields = {}, quote = null, before = [], thread = '' }, discard = false) {
    if (this.#draft?.sending) return { error: 'Another email is still being sent. Please wait a moment.' };
    if (this.unsent && !discard) return { unsent: true };
    const all = { ...Object.fromEntries(Object.keys(FIELDS).map((name) => [name, ''])), html: '', ...fields };
    this.#count += 1;
    this.#draft = {
      id: this.#count, kind, account, fields: all, first: JSON.stringify(all), quote, quoted: Boolean(quote), before, thread,
      files: [], pictures: new Map(), tooLong: false, shown: true, sending: false, problem: '',
    };
    this.#sentAt = 0;
    this.#changed();
    return {};
  }

  // What is in the fields of the window now.
  keep(given) {
    const draft = this.#draft;
    if (!draft || draft.sending || given?.id !== draft.id) return;
    for (const [name, most] of Object.entries(FIELDS)) if (typeof given[name] === 'string') draft.fields[name] = given[name].slice(0, most);
    // Too much text is not cut off: the window still has all of it, and says so before it is sent.
    if (typeof given.html === 'string') {
      draft.tooLong = given.html.length > MOST_TEXT;
      if (!draft.tooLong) draft.fields.html = given.html;
    }
    draft.quoted = Boolean(draft.quote) && given.quoted === true;
    if (draft.kind === 'new' && this.#boxOf(given.account) !== undefined) draft.account = given.account;
  }

  show() {
    if (!this.#draft) return;
    this.#draft.shown = true;
    this.#changed();
  }

  // Back to the emails. What the user wrote stays.
  hide() {
    if (!this.#draft) return;
    if (this.unsent) this.#draft.shown = false;
    else this.#draft = null;
    this.#changed();
  }

  // sure: the user said that it can be lost.
  discard(sure) {
    if (this.#draft?.sending) return {};
    if (this.unsent && !sure) return { unsent: true };
    this.#draft = null;
    this.#changed();
    return {};
  }

  // The account was removed. others: the ones that are left.
  forget(account, others) {
    if (this.#draft?.account !== account) return;
    if (this.#draft.kind === 'new' && others.length) this.#draft.account = others[0];
    else this.#draft = null;
  }

  clear() {
    this.#draft = null;
    this.#sentAt = 0;
  }

  // --- Files ------------------------------------------------------------------------------

  addFiles(paths) {
    const draft = this.#draft;
    if (!draft || draft.sending) return {};
    const known = new Set(draft.files.map((file) => file.path));
    const added = [];
    for (const file of new Set(paths)) {
      if (known.has(file)) continue;
      try {
        added.push({ path: file, name: path.basename(file), size: fs.statSync(file).size });
      } catch {
        return { error: `${path.basename(file)} could not be read. Please try again.` };
      }
    }
    const error = this.#tooBig(added.reduce((sum, file) => sum + file.size, 0));
    if (error) return { error };
    draft.files = [...draft.files, ...added];
    this.#changed();
    return {};
  }

  // more: bytes that come in now. Only pictures that are still in the text count.
  #tooBig(more = 0) {
    const { files, fields, pictures } = this.#draft;
    const inText = pictures.size ? forEmail(fields.html).pictures.map((id) => pictures.get(id)?.bytes.length ?? 0) : [];
    const size = [...files.map((file) => file.size), ...inText].reduce((sum, one) => sum + one, more);
    return size > MOST_BYTES ? `The files are ${sizeText(size)} together. Gmail takes up to 25 MB in one email.` : '';
  }

  removeFile(number) {
    if (!this.#draft || this.#draft.sending) return;
    this.#draft.files = this.#draft.files.filter((_, i) => i !== number);
    this.#changed();
  }

  // --- Pictures in the text -----------------------------------------------------------------

  // Keeps a picture and returns its id, or { error }. The same one is only kept once.
  #keepPicture(bytes) {
    const { pictures } = this.#draft;
    const type = pictureType(bytes);
    if (!type) return { error: NO_PICTURE };
    const known = [...pictures].find(([, one]) => one.bytes.equals(bytes));
    if (known) return { id: known[0] };
    const error = this.#tooBig(bytes.length);
    if (error) return { error };
    const id = String(pictures.size + 1);
    pictures.set(id, { type, bytes });
    return { id };
  }

  // Returns { pictures }, their ids, or { error }.
  takePictures(list) {
    if (!this.#draft || this.#draft.sending) return {};
    const kept = list.map((bytes) => this.#keepPicture(bytes));
    const error = kept.find((one) => one.error)?.error ?? '';
    return { pictures: kept.filter(({ id }) => id).map(({ id }) => id), error };
  }

  async addPictures(paths) {
    const draft = this.#draft;
    const read = await Promise.all(paths.map((file) => fs.promises.readFile(file).catch(() => null)));
    if (this.#draft !== draft) return {};
    const { pictures, error } = this.takePictures(read.filter(Boolean));
    const missing = read.indexOf(null);
    return { pictures, error: missing < 0 ? error : `${path.basename(paths[missing])} could not be read. Please try again.` };
  }

  // For the page of the window: a picture as an address of its own.
  picture(id) {
    const { type, bytes } = this.#draft?.pictures.get(id) ?? {};
    return bytes ? `data:${type};base64,${bytes.toString('base64')}` : '';
  }

  // Something with a look that comes from outside: only what the tools can make stays. Pictures
  // that are in it as a whole are kept like the others.
  paste(html) {
    if (!this.#draft || this.#draft.sending) return { html: '' };
    if (html.length > 2 * MOST_BYTES) return { html: '', error: 'This is too much to paste at once.' };
    let problem = '';
    const own = html.replace(/(<img\b[^>]{0,2000}?\ssrc=)(["'])data:image\/[a-z]+;base64,([a-z0-9+/=\s]+)\2/gi, (_, before, sign, code) => {
      const { id = 'none', error = '' } = this.#keepPicture(Buffer.from(code, 'base64'));
      problem ||= error;
      return `${before}${sign}cid:${id}${sign}`;
    });
    return { html: forWindow(own), error: problem };
  }

  // --- Sending ----------------------------------------------------------------------------

  // Returns { people }, or { problem } for the user.
  #check({ kind, fields, files, tooLong }) {
    const people = Object.fromEntries(PEOPLE.map((name) => [name, readAddresses(fields[name])]));
    const all = Object.values(people);
    const [wrong] = all.flatMap((one) => one.wrong);
    const count = all.reduce((sum, { list }) => sum + list.length, 0);
    if (wrong !== undefined) return { problem: `This is not an email address: ${wrong}. Put a comma between two addresses.` };
    if (!count) return { problem: 'Write who gets this email.' };
    if (count > MOST_PEOPLE) return { problem: `Gmail sends one email to up to ${MOST_PEOPLE} people.` };
    if (tooLong) return { problem: 'This text is too long for one email. Make it shorter, or attach it as a file.' };
    if (!forEmail(fields.html).text.trim() && !files.length && !(kind === 'new' && fields.subject.trim())) return { problem: 'This email has no text yet.' };
    const tooBig = this.#tooBig();
    if (tooBig) return { problem: tooBig };
    return { people: Object.fromEntries(PEOPLE.map((name) => [name, people[name].list])) };
  }

  // It goes on while the app is locked or shows something else.
  async send() {
    const draft = this.#draft;
    if (!draft || draft.sending) return;
    const { people, problem } = this.#check(draft);
    draft.problem = problem ?? '';
    draft.sending = !problem;
    this.#changed();
    if (problem) return;
    const box = this.#boxOf(draft.account);
    try {
      if (!box) throw Object.assign(new Error('No access'), { kind: 'signin' });
      const files = [];
      for (const { path: file, name } of draft.files) {
        const bytes = await fs.promises.readFile(file).catch(() => { throw shown(`${name} could not be read. Take it out or add it again, then send the email.`); });
        files.push({ name, bytes });
      }
      // The first question also finds out whether Google can be reached. If it cannot, it is
      // certain that nothing was sent.
      const name = await box.gmail.senderName(box.email).catch((error) => {
        if (['away', 'signin'].includes(error.kind)) throw error;
        return ''; // then Google writes the sender
      });
      const id = await box.gmail.send(writeLetter({
        ...people, from: { name, address: box.email }, subject: draft.fields.subject, html: draft.fields.html, pictures: draft.pictures,
        quote: draft.quoted ? draft.quote : null, before: draft.before, files,
      }), draft.thread);
      box.wrote(id, Object.values(people).flat());
      if (this.#draft === draft) this.#draft = null;
      this.#sentAt = Date.now();
    } catch (error) {
      draft.sending = false;
      if (error.kind === 'signin') box?.check();
      if (this.#draft === draft) {
        Object.assign(draft, { problem: error.shown ?? NOT_SENT[error.kind] ?? REFUSED, shown: true });
        this.#failed(draft.account);
      }
    }
    this.#changed();
  }

  // --- For the window -----------------------------------------------------------------------

  get view() {
    if (!this.#draft) return null;
    const { id, kind, account, fields, quote, quoted, files, shown: front, sending, problem } = this.#draft;
    if (!front) return { id, shown: false, sending };
    return {
      id, shown: true, sending, kind, account, ...fields, html: this.#look(), hasQuote: Boolean(quote), quoted, problem,
      files: files.map(({ name, size }) => ({ ...nameParts(name), size: sizeText(size) })),
    };
  }

  // The text for the window. It is only made again when it is another one.
  #look() {
    const draft = this.#draft;
    if (draft.lookedAt !== draft.fields.html) Object.assign(draft, { lookedAt: draft.fields.html, look: forWindow(draft.fields.html) });
    return draft.look;
  }

  get justSent() { return Date.now() - this.#sentAt < SENT_TIME; }
}

module.exports = { Writer };
