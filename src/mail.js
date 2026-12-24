'use strict';
// All Gmail accounts together: one list, the open email, and connecting or removing an
// account. Everything is in memory only, except the key of each account (see mail-keys.js)
// and the files that the user opens or saves (see mail-files.js).

const path = require('node:path');
const { Gmail, TABS } = require('./gmail');
const { SignIn } = require('./google');
const { Mailbox } = require('./mailbox');
const { contentOf, pageOf, readEmail } = require('./email');
const { sizeText } = require('./files');
const { canOpen, extensionOf, nameOf } = require('./mail-files');

const ON_HOME = 30; // emails of each account at most

const NOT_OPENED = {
  gone: 'This email is not there any more.',
  signin: 'This account has to sign in again.',
};
const NOT_ADDED = {
  off: 'The Gmail service is not turned on in the Google project of this app.',
  signin: 'Google does not allow this account to use Hushpane.',
};

// The end of the name is on its own, so that it is always seen.
function fileView({ name, size, here, loading, saved }) {
  const end = extensionOf(name).length;
  return {
    name: name.slice(0, name.length - end), end: name.slice(name.length - end), size: size ? sizeText(size) : '',
    here, opens: canOpen(name), loading, saved: saved && nameOf(path.dirname(saved)), // the folder where it is
  };
}

class Mail {
  #google;
  #keys;
  #openBrowser;
  #files;
  #changed;
  #arrived;
  #boxes = new Map(); // by the account's id
  #started = false;
  #signIn = null; // { run, again }
  #open = null; // the email beside the list
  #turn = 0; // counts opened emails: only the last one is shown
  #marking = null; // { marked, total, stopped }

  filter = null; // the only account in the list, or nothing for all of them
  tab = TABS[0]; // the one in front

  // google: { client, addresses, fetch }. client: nothing, if this copy has no app ID.
  // files: puts the files of an email on this PC (see mail-files.js).
  // arrived: gets the account's id and its new emails.
  constructor({ google, keys, openBrowser, files, changed, arrived }) {
    this.#google = google;
    this.#keys = keys;
    this.#openBrowser = openBrowser;
    this.#files = files;
    this.#changed = changed;
    this.#arrived = arrived;
  }

  get possible() { return Boolean(this.#google.client); }

  // --- Accounts -----------------------------------------------------------------------

  #add(id, { email, key, access }) {
    this.#boxes.get(id)?.close();
    const box = new Mailbox({
      gmail: new Gmail({ google: this.#google, key, access }), email, changed: this.#changed,
      arrived: (emails) => { if (this.#boxes.get(id) === box) this.#arrived(id, emails); },
    });
    this.#boxes.set(id, box);
    return box;
  }

  // ids: the Gmail accounts on the list. Later calls only look for new emails.
  async start(ids) {
    if (!this.possible) return;
    if (!this.#started) {
      this.#started = true;
      for (const id of ids) {
        const saved = await this.#keys.read(id);
        if (!this.#started) return; // signed out in the meantime
        if (saved && !this.#boxes.has(id)) this.#add(id, saved);
        else if (!saved) this.#boxes.set(id, null);
      }
      this.#changed();
    }
    this.look(true);
  }

  // Called every second. now: also when it is not time yet.
  look(now = false) {
    for (const box of this.#boxes.values()) if (box && (box.isDue() || (now && box.state !== 'signin'))) box.check();
  }

  // Opens Google's page in the browser and waits for the user. again: the account that has
  // to sign in again. Returns { error }, or { email, key, access } of the account.
  async connect(again = null) {
    if (!this.possible) return { error: 'This copy of Hushpane cannot connect to Gmail.' };
    if (this.#signIn) return { error: 'Finish the other sign-in first.' };
    const old = this.#boxes.get(again)?.email ?? '';
    const run = new SignIn({ ...this.#google, openBrowser: this.#openBrowser });
    this.#signIn = { run, again };
    this.#changed();
    try {
      const { key, ...access } = await run.run(old);
      const gmail = new Gmail({ google: this.#google, key, access });
      const { email } = await gmail.profile();
      const [twin] = [...this.#boxes].find(([id, box]) => id !== again && box?.email === email) ?? [];
      if (this.#signIn?.run !== run) { // cancelled while Google was answering
        if (email && !twin && email !== old) gmail.revoke().catch(() => {});
        return {};
      }
      if (!email) return { error: 'Google gave no address for this account. Please try again.' };
      // Its new key is not ended at Google: that would also end the one that is in use.
      if (twin) return { twin };
      if (old && email !== old) {
        await gmail.revoke().catch(() => {});
        return { error: `You chose another account. Sign in with ${old}.` };
      }
      return { email, key, access };
    } catch (error) {
      if (error.cancelled || this.#signIn?.run !== run) return {};
      return { error: error.shown ?? NOT_ADDED[error.kind] ?? 'Google could not be reached. Check your internet connection, then try again.' };
    } finally {
      if (this.#signIn?.run === run) this.#signIn = null;
      this.#changed();
    }
  }

  // Saves the key of a connected account and shows its emails.
  async keep(id, { email, key, access }) {
    try {
      await this.#keys.save(id, { email, key });
    } catch (error) {
      new Gmail({ google: this.#google, key }).revoke().catch(() => {});
      throw error;
    }
    this.#started = true;
    this.tab = TABS[0]; // the others of this account are not loaded yet
    this.#add(id, { email, key, access }).check();
  }

  openPageAgain() { this.#signIn?.run.openPage(); }
  cancelConnect() {
    this.#signIn?.run.cancel();
    this.#signIn = null;
  }

  // The key goes first, so nothing is left on this PC whatever Google answers. If it cannot
  // be deleted, the account stays as it was. Returns { told }: later says if Google knows.
  async remove(id) {
    const box = this.#boxes.get(id);
    const saved = box ? null : await this.#keys.read(id);
    this.#keys.remove(id);
    this.#forget(id);
    const gmail = box?.gmail ?? (saved && new Gmail({ google: this.#google, key: saved.key }));
    return { told: gmail ? gmail.revoke().then(() => true, () => false) : Promise.resolve(false) };
  }

  #forget(id) {
    this.#boxes.get(id)?.close();
    this.#boxes.delete(id);
    if (this.filter === id) this.filter = null;
    if (this.#open?.account === id) this.closeEmail();
    this.#changed();
  }

  // For a reset. Google is told in the background, also when that takes long.
  async clear() {
    this.cancelConnect();
    this.stopMarking();
    this.#started = false;
    const ids = this.#keys.ids;
    const saved = this.possible ? await Promise.all(ids.map((id) => this.#boxes.get(id)?.gmail.key ?? this.#keys.read(id).then((one) => one?.key))) : [];
    this.#keys.clear();
    for (const id of [...this.#boxes.keys()]) this.#forget(id);
    this.filter = null;
    this.tab = TABS[0];
    for (const key of saved.filter(Boolean)) new Gmail({ google: this.#google, key }).revoke().catch(() => {});
  }

  // --- The open email ------------------------------------------------------------------

  async openEmail(account, id) {
    const box = this.#boxes.get(account);
    const found = box?.find(id);
    if (!found) return;
    const turn = this.#turn += 1;
    const open = { account, id, email: { ...found }, status: 'loading', content: null, files: [], far: false, showFar: false };
    this.#open = open;
    // So the list behind it, for the way back, is the one with this email.
    if (this.filter !== account) this.filter = null;
    this.openTab(found.tab);
    this.#changed();
    try {
      const content = await readEmail(await box.gmail.parts(id), (part) => box.gmail.content(id, part));
      if (turn !== this.#turn) return;
      const { far } = pageOf(content);
      Object.assign(open, { content, files: content.files.map((file) => ({ ...file, loading: false, saved: '' })), far, status: 'shown' });
      if (box.find(id)?.unread) box.mark([id], false, found.tab).catch(() => {}); // the list then shows it as unread again
    } catch (error) {
      if (turn !== this.#turn) return;
      Object.assign(open, { status: 'failed', problem: NOT_OPENED[error.kind] ?? 'This email could not be loaded.' });
      if (error.kind === 'signin') box.check();
    }
    this.#changed();
  }

  closeEmail() {
    this.#turn += 1;
    this.#open = null;
  }

  showPictures() {
    if (!this.#open?.far) return;
    this.#open.showFar = true;
    this.#changed();
  }

  // Loads a file of the open email into the folder for downloads and opens it from there in
  // its Windows program. keep: it is only saved, or shown if it is there already.
  // Returns { error } if that did not work.
  async useFile(number, keep) {
    const open = this.#open;
    const file = open?.files[number];
    if (!file?.here || file.loading) return {};
    const opens = !keep && canOpen(file.name);
    const box = this.#boxes.get(open.account);
    file.loading = true;
    this.#changed();
    try {
      if (file.saved && (opens ? await this.#files.open(file.saved) : this.#files.show(file.saved))) return {};
      const bytes = await contentOf(file.part, (part) => box.gmail.content(open.id, part));
      if (!bytes.length && file.size) throw new Error('Empty');
      if (opens && this.#open !== open) return {}; // locked or closed by now
      file.saved = await this.#files.save(file.name, bytes);
      if (opens && this.#open === open) await this.#files.open(file.saved);
      return {};
    } catch (error) {
      if (error.kind === 'signin') box.check();
      return { error: error.shown ?? NOT_OPENED[error.kind] ?? 'This file could not be loaded. Please try again.' };
    } finally {
      file.loading = false;
      this.#changed();
    }
  }

  // Marks the open email as unread, or as read again. Returns whether that worked.
  async markOpen(unread) {
    if (!this.#open) return false;
    const { account, id, email } = this.#open;
    try { await this.#boxes.get(account).mark([id], unread, email.tab); } catch { return false; }
    return true;
  }

  // The open email in Gmail itself, for the normal browser.
  get gmailAddress() {
    if (!this.#open) return '';
    const { account, email } = this.#open;
    return `https://mail.google.com/mail/?${new URLSearchParams({ authuser: this.#boxes.get(account)?.email ?? '' })}#all/${encodeURIComponent(email.thread || email.id)}`;
  }

  // The page for the open email. The same object as long as nothing about it changes.
  pageFor(blur) {
    const open = this.#open;
    if (open?.status !== 'shown') return null;
    const key = `${blur} ${open.showFar}`;
    if (open.pageKey !== key) Object.assign(open, { pageKey: key, page: { ...pageOf(open.content, { far: open.showFar, blur }), showFar: open.showFar } });
    return open.page;
  }

  // --- The list -------------------------------------------------------------------------

  #chosen(filter = this.filter) { return [...this.#boxes].filter(([id, box]) => box && (!filter || id === filter)); }

  showOlder() { return Promise.all(this.#chosen().map(([, box]) => box.showMore(this.tab))); }

  choose(id) {
    this.filter = this.#boxes.has(id) ? id : null;
    this.openTab(this.tab);
  }

  openTab(name) {
    if (!TABS.includes(name)) return;
    this.tab = name;
    for (const [, box] of this.#chosen()) box.open(name);
  }

  // Marks all unread emails of a tab as read, of the account in the list or of all of them.
  // Returns { marked, total, failed }. failed: at least one account did not take it.
  async markAll({ filter = this.filter, tab = this.tab, told = () => {} } = {}) {
    if (this.#marking) return { marked: 0, total: 0, failed: true };
    const job = { stopped: false };
    this.#marking = job;
    this.#changed();
    const boxes = this.#chosen(filter).filter(([, box]) => box.state === 'ready').map(([, box]) => ({ box, marked: 0, total: 0 }));
    const sum = (part) => boxes.reduce((all, one) => all + one[part], 0);
    const results = await Promise.allSettled(boxes.map((one) => one.box.markAll({
      tab,
      stopped: () => job.stopped,
      told: ({ marked, total }) => { Object.assign(one, { marked, total }); told({ marked: sum('marked'), total: sum('total') }); },
    })));
    this.#marking = null;
    this.#changed();
    return { marked: sum('marked'), total: sum('total'), failed: results.some(({ status }) => status === 'rejected') };
  }

  stopMarking() { if (this.#marking) this.#marking.stopped = true; }

  // For the "Mark as read" window on Home, where Mail is one place like a chat account. It
  // is about Primary, like the number there.
  get place() {
    return { wake: async () => {}, markAll: (told) => this.markAll({ filter: null, tab: TABS[0], told }), stopReading: () => this.stopMarking() };
  }

  // --- For the window ---------------------------------------------------------------------

  // The accounts with their state, without anything from the emails.
  stateOf(id) {
    const box = this.#boxes.get(id);
    if (box === null) return { state: 'signin', problem: '', unread: 0, many: false, email: '' };
    if (!box) return { state: this.possible ? 'loading' : 'failed', problem: this.possible ? '' : 'This copy of Hushpane cannot connect to Gmail.', unread: 0, many: false, email: '' };
    const { state, problem, unread, many, email } = box;
    return { state, problem, unread: state === 'ready' ? unread : 0, many: state === 'ready' && many, email };
  }

  // For Home: the newest unread emails in Primary of every account.
  get news() {
    return [...this.#boxes].filter(([, box]) => box?.state === 'ready').flatMap(([account, box]) => box.tab('primary').emails.filter(({ unread }) => unread).slice(0, ON_HOME)
      .map(({ id, from, subject, at }) => ({ id: `${account} ${id}`, account, from, text: subject || 'No subject', at, email: id })))
      .sort((a, b) => b.at - a.at);
  }

  get signingIn() { return this.#signIn && { again: this.#signIn.again }; }

  // What is on the Mail screen.
  get view() {
    const boxes = this.#chosen();
    const tabs = TABS.map((name) => {
      const parts = boxes.map(([account, box]) => ({ account, ...box.tab(name) }));
      return { name, parts, used: parts.some(({ used }) => used), unread: parts.reduce((sum, { unread }) => sum + unread, 0), many: parts.some(({ many }) => many) };
    });
    const { parts, unread } = tabs.find(({ name }) => name === this.tab);
    // An account with a lot of email reaches less far back. Before that moment the list
    // would have holes, so it ends there until the user asks for older ones.
    const from = Math.max(0, ...parts.map((part) => part.from));
    const emails = parts.flatMap(({ account, emails: all }) => all.filter(({ at }) => at >= from)
      .map(({ id, from: sender, subject, start, at, unread: still }) => ({ id: `${account} ${id}`, account, email: id, from: sender, subject, start, at, unread: still })));
    const open = this.#open;
    return {
      filter: this.filter, tab: this.tab,
      // A tab without emails is left out: it can be one that is turned off in Gmail.
      tabs: tabs.filter(({ name, used }) => used || name === TABS[0] || name === this.tab).map(({ name, unread: count, many }) => ({ id: name, unread: count, many })),
      emails: emails.sort((a, b) => b.at - a.at),
      loading: boxes.some(([, box], i) => !parts[i].loaded && !box.problem && box.state !== 'signin'),
      older: from ? (parts.some((part) => part.from === from && part.canShowMore) ? 'more' : 'end') : 'none',
      unread,
      marking: Boolean(this.#marking),
      open: open && {
        account: open.account, email: open.id, from: open.email.from, address: open.email.address, subject: open.email.subject, at: open.email.at,
        unread: this.#boxes.get(open.account)?.find(open.id)?.unread ?? false,
        status: open.status, problem: open.problem ?? '', files: open.files.map(fileView), pictures: open.far ? (open.showFar ? 'shown' : 'hidden') : 'none',
      },
    };
  }
}

module.exports = { Mail };
