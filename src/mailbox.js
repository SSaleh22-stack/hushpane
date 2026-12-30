'use strict';
// The inbox of one Gmail account, kept in memory only and sorted into Gmail's own tabs. It
// asks Google every minute whether anything changed, and only then for the new lists. The
// emails of a tab are loaded when the user opens it. Until then, only their number is known.

const { OTHERS, TABS } = require('./gmail');

const MINUTE = 60_000;
const LONGEST_WAIT = 15 * MINUTE;
const PAGE = 50; // emails in a tab at first, and more each time
const MOST = 200;
const LATE = 5 * MINUTE; // an email can come in with a time that is a little old
const SENT_LOOKS = 5; // at the emails that the user sent, 100 each
const SENT_AGAIN = 15 * MINUTE;

const PROBLEMS = {
  off: 'The Gmail service is not turned on in the Google project of this app.',
  away: 'Google could not be reached.',
  wait: 'Google asks to wait a moment.',
  failed: 'Google answered with an error.',
};

class Mailbox {
  #gmail;
  #changed;
  #arrived;
  #emails = new Map(); // by id, newest first, of all tabs that were opened
  // ids: the emails in its list. limit: how many to load. more: Google has older ones.
  // used: there is something in it. many: there are more unread emails than were counted.
  #tabs = new Map(TABS.map((name) => [name, { opened: name === 'primary', loaded: false, ids: new Set(), limit: PAGE, more: false, used: false, unread: 0, many: false }]));
  #since = null; // the moment of the last look, in Google's own count
  #seen = new Set(); // every email of this session, so nothing is new twice
  #newest = 0;
  #nextAt = 0;
  #misses = 0;
  #checking = null;
  #stale = false; // the whole lists are needed, also when Google says that nothing changed
  #step = 0; // counts changes and answers, to know which one is the latest
  #mine = new Map(); // what the user marked, while Google's answers may still be older
  #marking = Promise.resolve();
  #closed = false;
  #sent = new Map(); // who got the emails that the user sent, by id: { at, people }
  #sentLook = { page: undefined, count: 0, at: 0 }; // the next look at them, and when

  state = 'loading'; // loading | ready | signin | failed
  problem = ''; // what is wrong now, for the user

  // changed: called when there is something new to show. arrived: gets the new emails in Primary.
  constructor({ gmail, email, changed, arrived }) {
    Object.assign(this, { email });
    this.#gmail = gmail;
    this.#changed = changed;
    this.#arrived = arrived;
  }

  get gmail() { return this.#gmail; }
  // An email knows its own tab, and can be in the list of all emails as well.
  #in(name) {
    const { ids } = this.#tabs.get(name);
    return [...this.#emails.values()].filter(({ id, tab }) => ids.has(id) && (name === 'all' || tab === name));
  }
  // What there is to show of a tab. from: emails before this moment are not in the list yet,
  // or 0 if they are all there.
  tab(name) {
    const { loaded, limit, more, used, unread, many } = this.#tabs.get(name);
    const emails = this.#in(name);
    return { emails, loaded, used, unread, many, from: more ? emails.at(-1)?.at ?? 0 : 0, canShowMore: more && limit < MOST };
  }
  // Like in Gmail, the numbers of an account are those of Primary.
  get unread() { return this.#tabs.get('primary').unread; }
  get many() { return this.#tabs.get('primary').many; }
  find(id) { return this.#emails.get(id); }

  open(name) {
    const tab = this.#tabs.get(name);
    if (tab.opened) return;
    tab.opened = true;
    if (this.state !== 'signin') this.check({ whole: true });
  }

  isDue(now = Date.now()) { return !this.#closed && this.state !== 'signin' && !this.#checking && now >= this.#nextAt; }

  // whole: also when Google says that nothing changed.
  check({ whole = false } = {}) {
    this.#stale ||= whole;
    this.#checking ??= this.#look().finally(() => { this.#checking = null; });
    return this.#checking;
  }

  async #look() {
    try {
      do {
        const whole = this.#stale;
        this.#stale = false;
        try { await this.#refresh(whole); } catch (error) { this.#stale ||= whole; throw error; }
      } while (this.#stale && !this.#closed);
      this.state = 'ready';
      this.problem = '';
      this.#misses = 0;
      this.#nextAt = Date.now() + MINUTE;
    } catch (error) {
      this.#misses += 1;
      this.#nextAt = Date.now() + Math.min(MINUTE * 2 ** (this.#misses - 1), LONGEST_WAIT);
      if (error.kind === 'signin') this.state = 'signin';
      else if (this.state !== 'ready') this.state = 'failed';
      this.problem = error.kind === 'signin' ? '' : PROBLEMS[error.kind] ?? PROBLEMS.failed;
    }
    if (!this.#closed) this.#changed();
  }

  async #refresh(whole) {
    const first = this.#since === null;
    const news = first ? null : await this.#gmail.news(this.#since);
    if (news && !news.changed && !whole) {
      this.#since = news.now;
      return;
    }
    const now = news?.now ?? (await this.#gmail.profile()).now;
    const step = this.#step += 1;
    const limits = new Map([...this.#tabs].filter(([, { opened }]) => opened).map(([name, { limit }]) => [name, limit]));
    const [inbox, unread] = await Promise.all([this.#gmail.inbox(limits.get('primary') + 1), this.#gmail.unread()]);
    const lists = new Map([...limits].map(([name, limit]) => [name, new Set(inbox[name].ids.slice(0, limit))]));
    const wanted = [...new Set([...lists.values()].flatMap((ids) => [...ids]))];
    const others = new Map(OTHERS.flatMap((tab) => inbox[tab].ids.map((id) => [id, tab])));
    // An email that came in between two of the questions can look like one of Primary. So the
    // email itself says where it is when it is new, or when it was in another tab before.
    const isKnown = (id) => this.#emails.has(id) && (others.has(id) || this.#emails.get(id).tab === 'primary');
    const added = new Map((await this.#gmail.headers(wanted.filter((id) => !isKnown(id)))).map((email) => [email.id, email]));
    if (this.#closed) return;

    const isUnread = new Set(TABS.flatMap((tab) => unread[tab].ids));
    const list = wanted.map((id) => {
      const email = isKnown(id) ? this.#emails.get(id) : added.get(id);
      return email && { ...email, tab: others.get(id) ?? email.tab, unread: added.has(id) ? email.unread : isUnread.has(id) };
    }).filter(Boolean).sort((a, b) => b.at - a.at);
    for (const [name, tab] of this.#tabs) {
      const { ids, more } = inbox[name];
      Object.assign(tab, { used: ids.length > 0, unread: unread[name].ids.length, many: unread[name].more });
      if (lists.has(name)) Object.assign(tab, { loaded: true, ids: lists.get(name), more: more || ids.length > limits.get(name) });
    }
    for (const email of list) this.#correct(email, step);
    this.#emails = new Map(list.map((email) => [email.id, email]));
    this.#since = now;

    const primary = this.#in('primary');
    const fresh = primary.filter(({ id, at, unread: still }) => !first && still && !this.#seen.has(id) && at > this.#newest - LATE);
    for (const { id } of primary) this.#seen.add(id);
    // An empty tab has no newest email. Then everything from now on is new.
    this.#newest = Math.max(this.#newest, primary[0]?.at ?? (first ? Date.now() : 0));
    if (fresh.length) this.#arrived(fresh);
  }

  #count(name, by) {
    for (const one of new Set([name, 'all'])) {
      const tab = this.#tabs.get(one);
      tab.unread = Math.max(0, tab.unread + by);
    }
  }

  // What the user marked after the question was asked counts more than the answer.
  #correct(email, step) {
    const mine = this.#mine.get(email.id);
    if (!mine) return;
    if (mine.done && mine.done < step) this.#mine.delete(email.id);
    else if (email.unread !== mine.unread) {
      email.unread = mine.unread;
      this.#count(email.tab, mine.unread ? 1 : -1);
    }
  }

  #put(ids, unread, tab) {
    for (const id of ids) {
      const email = this.#emails.get(id);
      if (email && email.unread === unread) continue;
      if (email) email.unread = unread;
      this.#count(email?.tab ?? tab, unread ? 1 : -1);
    }
    this.#changed();
  }

  // The list shows it at once. If Google does not take it, it goes back to how it was.
  // tab: where the emails are, for those that are not in the list.
  async mark(ids, unread, tab) {
    const before = new Set(ids.filter((id) => this.#emails.get(id)?.unread !== unread));
    const mine = { unread, done: 0 };
    for (const id of ids) this.#mine.set(id, mine);
    this.#put(ids, unread, tab);
    const turn = this.#marking.then(() => this.#gmail.mark(ids, unread));
    this.#marking = turn.catch(() => {});
    try {
      await turn;
      mine.done = this.#step += 1;
    } catch (error) {
      const back = ids.filter((id) => this.#mine.get(id) === mine);
      for (const id of back) this.#mine.delete(id);
      this.#put(back.filter((id) => before.has(id)), !unread, tab);
      if (!this.#closed) this.check({ whole: true }); // Google's own number counts now
      throw error;
    }
  }

  // Marks every unread email of a tab as read, also those that are not in the list. It first
  // looks which ones there are, so nothing is marked that comes in later.
  // told: called with { marked, total } after each step. stopped: is the user done waiting?
  async markAll({ tab, told = () => {}, stopped = () => false }) {
    const ids = await this.#gmail.unreadIn(tab, () => stopped() || this.#closed);
    let marked = 0;
    told({ marked, total: ids.length });
    while (marked < ids.length && !stopped() && !this.#closed) {
      const some = ids.slice(marked, marked + 500);
      await this.mark(some, false, tab);
      marked += some.length;
      told({ marked, total: ids.length });
    }
    if (!this.#closed) await this.check({ whole: true });
    return { marked, total: ids.length };
  }

  async showMore(name) {
    if (!this.tab(name).canShowMore) return;
    const tab = this.#tabs.get(name);
    const before = tab.limit;
    tab.limit = Math.min(before + PAGE, MOST);
    await this.check({ whole: true });
    if (this.state !== 'ready' || this.problem) tab.limit = before;
  }

  // --- People, for suggestions -------------------------------------------------------------

  // Looks whom the user wrote to. Google counts the questions, so older emails come a minute
  // later, when this is called again. Returns whether there is something new.
  async learn(now = Date.now()) {
    const look = this.#sentLook;
    if (this.#closed || this.state === 'signin' || now < look.at) return false;
    look.at = now + MINUTE;
    try {
      const { emails, next } = await this.#gmail.sent(look.page, (id) => this.#sent.has(id));
      if (this.#closed) return false;
      for (const { id, ...email } of emails) this.#sent.set(id, email);
      const goesOn = next && emails.length && look.count + 1 < SENT_LOOKS;
      this.#sentLook = goesOn ? { page: next, count: look.count + 1, at: look.at } : { page: undefined, count: 0, at: now + SENT_AGAIN };
      return emails.length > 0;
    } catch {
      return false; // the next look tries it again
    }
  }

  // The user wrote to these people just now.
  wrote(id, people) { this.#sent.set(id, { at: Date.now(), people }); }

  // Everybody in the emails that are here: each { name, address, at, kind }, see people.js.
  get people() {
    return [
      { name: '', address: this.email, at: Date.now(), kind: 'own' },
      ...[...this.#sent.values()].flatMap(({ at, people }) => people.map(({ name, address }) => ({ name, address, at, kind: 'sent' }))),
      ...[...this.#emails.values()].map(({ from, address, at, tab }) => ({ name: address && from, address: address || from, at, kind: tab === 'primary' ? tab : 'other' })),
    ];
  }

  close() { this.#closed = true; }
}

module.exports = { Mailbox };
