'use strict';
// The inbox of one Gmail account, kept in memory only. It asks Google every minute whether
// anything changed, and only then for the new list.

const MINUTE = 60_000;
const LONGEST_WAIT = 15 * MINUTE;
const PAGE = 50; // emails at first, and more each time
const MOST = 200;
const LATE = 5 * MINUTE; // an email can come in with a time that is a little old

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
  #emails = new Map(); // by id, newest first
  #since = null; // the moment of the last look, in Google's own count
  #seen = new Set(); // every email of this session, so nothing is new twice
  #newest = 0;
  #limit = PAGE;
  #more = false;
  #nextAt = 0;
  #misses = 0;
  #checking = null;
  #stale = false; // the whole list is needed, also when Google says that nothing changed
  #step = 0; // counts changes and answers, to know which one is the latest
  #mine = new Map(); // what the user marked, while Google's answers may still be older
  #marking = Promise.resolve();
  #closed = false;

  state = 'loading'; // loading | ready | signin | failed
  problem = ''; // what is wrong now, for the user
  unread = 0;

  // changed: called when there is something new to show. arrived: gets the new emails.
  constructor({ gmail, email, changed, arrived }) {
    Object.assign(this, { email });
    this.#gmail = gmail;
    this.#changed = changed;
    this.#arrived = arrived;
  }

  get gmail() { return this.#gmail; }
  get emails() { return [...this.#emails.values()]; }
  get lastAt() { return this.emails[0]?.at ?? 0; }
  // Emails before this moment are not in the list yet. 0: they are all there.
  get from() { return this.#more ? this.emails.at(-1)?.at ?? 0 : 0; }
  get canShowMore() { return this.#more && this.#limit < MOST; }
  find(id) { return this.#emails.get(id); }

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
    const [inbox, unread, count] = await Promise.all([this.#gmail.inbox(this.#limit), this.#gmail.unread(), this.#gmail.unreadCount()]);
    const added = new Map((await this.#gmail.headers(inbox.ids.filter((id) => !this.#emails.has(id)))).map((email) => [email.id, email]));
    if (this.#closed) return;

    const isUnread = new Set(unread.ids);
    this.unread = count;
    const list = inbox.ids.map((id) => {
      const email = added.get(id) ?? this.#emails.get(id);
      return email && { ...email, unread: added.has(id) ? email.unread : isUnread.has(id) };
    }).filter(Boolean).sort((a, b) => b.at - a.at);
    for (const email of list) this.#correct(email, step);
    this.#emails = new Map(list.map((email) => [email.id, email]));
    this.#more = Boolean(inbox.next);
    this.#since = now;

    const fresh = list.filter(({ id, at, unread: still }) => !first && still && !this.#seen.has(id) && at > this.#newest - LATE);
    for (const { id } of list) this.#seen.add(id);
    // An empty inbox has no newest email. Then everything from now on is new.
    this.#newest = Math.max(this.#newest, list[0]?.at ?? (first ? Date.now() : 0));
    if (fresh.length) this.#arrived(fresh);
  }

  // What the user marked after the question was asked counts more than the answer.
  #correct(email, step) {
    const mine = this.#mine.get(email.id);
    if (!mine) return;
    if (mine.done && mine.done < step) this.#mine.delete(email.id);
    else if (email.unread !== mine.unread) {
      email.unread = mine.unread;
      this.unread = Math.max(0, this.unread + (mine.unread ? 1 : -1));
    }
  }

  #put(ids, unread) {
    for (const id of ids) {
      const email = this.#emails.get(id);
      if (email && email.unread === unread) continue;
      if (email) email.unread = unread;
      this.unread = Math.max(0, this.unread + (unread ? 1 : -1));
    }
    this.#changed();
  }

  // The list shows it at once. If Google does not take it, it goes back to how it was.
  async mark(ids, unread) {
    const before = new Set(ids.filter((id) => this.#emails.get(id)?.unread !== unread));
    const mine = { unread, done: 0 };
    for (const id of ids) this.#mine.set(id, mine);
    this.#put(ids, unread);
    const turn = this.#marking.then(() => this.#gmail.mark(ids, unread));
    this.#marking = turn.catch(() => {});
    try {
      await turn;
      mine.done = this.#step += 1;
    } catch (error) {
      const back = ids.filter((id) => this.#mine.get(id) === mine);
      for (const id of back) this.#mine.delete(id);
      this.#put(back.filter((id) => before.has(id)), !unread);
      if (!this.#closed) this.check({ whole: true }); // Google's own number counts now
      throw error;
    }
  }

  // Marks every unread email of the inbox as read, also those that are not in the list. It
  // first looks which ones there are, so nothing is marked that comes in later.
  // told: called with { marked, total } after each step. stopped: is the user done waiting?
  async markAll({ told = () => {}, stopped = () => false } = {}) {
    const ids = [];
    let next;
    do {
      const page = await this.#gmail.unread(next);
      ids.push(...page.ids);
      next = page.next;
    } while (next && !stopped() && !this.#closed);
    let marked = 0;
    told({ marked, total: ids.length });
    while (marked < ids.length && !stopped() && !this.#closed) {
      const some = ids.slice(marked, marked + 500);
      await this.mark(some, false);
      marked += some.length;
      told({ marked, total: ids.length });
    }
    if (!this.#closed) await this.check({ whole: true });
    return { marked, total: ids.length };
  }

  async showMore() {
    if (!this.canShowMore) return;
    const before = this.#limit;
    this.#limit = Math.min(before + PAGE, MOST);
    await this.check({ whole: true });
    if (this.state !== 'ready' || this.problem) this.#limit = before;
  }

  close() { this.#closed = true; }
}

module.exports = { Mailbox };
