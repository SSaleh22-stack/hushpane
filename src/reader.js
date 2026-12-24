'use strict';
// Marks the unread chats of one or more accounts as read, one chat after the other, with
// the page's own "Mark as read". Only the main window can start it, after the user has
// confirmed it in the last question.

const PASSES = 2; // the second time is for chats that did not work or got a new message
const COUNT_TIME = 5_000; // how long the page may take to bring its own number down to zero

class Reader {
  #job = null;
  #stop = () => {};
  #changed;
  #rest;

  constructor({ changed, rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.#changed = changed;
    this.#rest = rest;
  }

  get running() { return Boolean(this.#job && !this.#job.done); }
  // The account whose chats are being marked now.
  get account() { return this.running ? this.#job.now : null; }

  // For each account, more says why there may be other unread chats than the ones in left:
  // 'hidden' (the page counts them, but its list does not show them) or 'long' (the list
  // was too long to see all of it).
  // accounts, each: { id, page }. A page has listUnread(), markRead(chat), stopReading() and
  // unreadNow(), the page's own number of unread chats, or null, and wake(). Mail is one
  // place for all its emails: it has markAll(told) in place of the first two.
  // everything: these are all accounts that have something unread.
  start({ accounts, everything }) {
    if (this.running) return 'The app is still marking chats as read.';
    if (!accounts.length) return 'Choose an account first.';
    const job = {
      everything, stopped: false, done: false, now: null,
      steps: accounts.map(({ id, page }) => ({ id, page, state: 'waiting', marked: 0, total: null, left: [], more: null })),
    };
    job.stopping = new Promise((resolve) => { this.#stop = resolve; });
    this.#job = job;
    this.finished = this.#run(job);
    return null;
  }

  async #run(job) {
    // All of them now, because the window may be minimized when the later ones begin.
    await Promise.all(job.steps.map(({ page }) => page.wake()));
    for (const step of job.steps) {
      if (job.stopped) break;
      job.now = step.id;
      step.state = 'working';
      this.#changed();
      try {
        await this.#readAccount(job, step);
        step.state = job.stopped ? 'stopped' : 'done';
      } catch {
        step.state = job.stopped ? 'stopped' : 'failed';
      }
    }
    for (const step of job.steps) if (step.state === 'waiting') step.state = 'stopped';
    job.now = null;
    job.done = true;
    this.#changed();
  }

  // What counts at the end is what the page itself still shows as unread.
  async #readAccount(job, step) {
    if (step.page.markAll) return this.#readEmails(step);
    let left = await this.#list(job, step);
    for (let pass = 0; pass < PASSES && left.length && !job.stopped; pass += 1) {
      const missed = new Map(); // how many chats with this name did not work
      for (const chat of left) {
        const { problem } = await step.page.markRead({ ...chat, skip: missed.get(chat.name) ?? 0 });
        if (problem) missed.set(chat.name, (missed.get(chat.name) ?? 0) + 1);
        else step.marked = Math.min(step.marked + 1, step.total);
        this.#changed();
        if (job.stopped) return;
      }
      left = await this.#list(job, step);
    }
    if (job.stopped) return;
    step.left = left;
    step.marked = step.total - left.length;
    if (left.length || step.more) return;
    // A folder or a filter in the page can keep chats out of its list, but not out of its number.
    if (step.total === 0 && step.page.unreadNow() === null) step.more = 'hidden';
    for (let waited = 0; !job.stopped && step.page.unreadNow(); waited += 250) {
      if (waited >= COUNT_TIME) { step.more = 'hidden'; break; }
      await this.#rest(250);
    }
  }

  async #readEmails(step) {
    const tell = ({ marked, total }) => { Object.assign(step, { marked, total }); this.#changed(); };
    const result = await step.page.markAll(tell);
    tell(result);
    if (result.failed) throw new Error('Not everything is marked');
  }

  async #list(job, step) {
    const { chats, cut } = await Promise.race([step.page.listUnread(), job.stopping.then(() => ({ chats: [] }))]);
    if (job.stopped) return [];
    step.more = cut ? 'long' : null;
    step.total = Math.max(step.total ?? 0, chats.length);
    this.#changed();
    return chats;
  }

  // The chat that is being marked at this moment may still get done.
  stop() {
    if (!this.running) return;
    this.#job.stopped = true;
    this.#job.steps.find((step) => step.id === this.#job.now)?.page.stopReading();
    this.#stop();
    this.#changed();
  }

  // Also forgets the names of the chats that were left.
  clear() {
    if (!this.running) this.#job = null;
  }

  // For the window on Home.
  get state() {
    if (!this.#job) return null;
    const { everything, stopped, done, steps } = this.#job;
    return {
      everything, stopped, done,
      steps: steps.map(({ id, state, marked, total, left, more }) => ({ id, state, marked, total, more, left: left.map(({ name }) => name) })),
    };
  }
}

module.exports = { Reader };
