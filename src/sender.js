'use strict';
// Sends one message to several chats, one after the other, with a pause in between.
// Only the main window can start it, after the user has pressed Send in the last question.

const MOST_CHATS = 20;
const MOST_TEXT = 4000;
const [SHORTEST, LONGEST] = [5, 60]; // seconds between two messages

const PROBLEMS = {
  missing: 'Not sent. This chat was not in the list.',
  other: 'Not sent. The open chat had another name.',
  closed: 'Not sent. You cannot write in this chat.',
  draft: 'Not sent. There is a draft in this chat.',
  text: 'Not sent. The page did not take the text.',
  button: 'Not sent. The send button did not work.',
  waiting: 'Not sent. A file is still waiting to be sent in this account.',
  page: 'Not sent. The page did not answer.',
};

// What is wrong with this order, or nothing.
function problemWith({ chats, text, pause }) {
  if (!Array.isArray(chats) || !chats.length) return 'Choose a chat first.';
  if (chats.length > MOST_CHATS) return `Choose up to ${MOST_CHATS} chats.`;
  if (new Set(chats.map((chat) => chat.name)).size !== chats.length || chats.some((chat) => chat.twin)) return 'Two of these chats have the same name.';
  if (typeof text !== 'string' || !text.trim()) return 'Write a message first.';
  if (text.length > MOST_TEXT) return `The message can have up to ${MOST_TEXT} letters.`;
  if (!Number.isInteger(pause) || pause < SHORTEST || pause > LONGEST) return `The time between messages can be ${SHORTEST} to ${LONGEST} seconds.`;
  return null;
}

class Sender {
  #job = null;
  #wake = () => {};
  #lastAt = -Infinity;
  #changed;
  #now;

  constructor({ changed, now = Date.now }) {
    this.#changed = changed;
    this.#now = now;
  }

  get running() { return Boolean(this.#job && !this.#job.done); }
  get hasJob() { return Boolean(this.#job); }
  // The account that is in use for sending, so it must not look away.
  get account() { return this.running ? this.#job.account : null; }

  // page: openChat(chat) and send(chat, text), each with { problem } if it did not work.
  start({ page, account, chats, text, pause }) {
    if (this.running) return 'A message is still being sent.';
    const problem = problemWith({ chats, text, pause });
    if (problem) return problem;
    this.#job = {
      page, account, text: text.trim(), pause, stopped: false, done: false,
      nextAt: Math.max(this.#now(), this.#lastAt + pause * 1000),
      steps: chats.map(({ name, id }) => ({ name, id, state: 'waiting', note: '' })),
    };
    this.finished = this.#run(this.#job);
    return null;
  }

  async #run(job) {
    for (const step of job.steps) {
      step.state = 'next';
      this.#changed();
      await this.#rest(job, job.nextAt - this.#now());
      if (job.stopped) break;
      const result = await this.#sendOne(job, step);
      if (!result) break; // stopped before anything was written
      step.state = result.problem ? 'failed' : result.seen ? 'sent' : 'unsure';
      step.note = result.problem ? PROBLEMS[result.problem] ?? PROBLEMS.page : '';
      this.#lastAt = this.#now();
      job.nextAt = this.#lastAt + job.pause * 1000;
    }
    for (const step of job.steps) if (['waiting', 'next', 'sending'].includes(step.state)) step.state = 'stopped';
    job.done = true;
    this.#changed();
  }

  async #sendOne(job, step) {
    step.state = 'sending';
    this.#changed();
    try {
      const opened = await job.page.openChat(step);
      if (opened.problem) return opened;
    } catch {
      return { problem: 'page' };
    }
    if (job.stopped) return null;
    try {
      return await job.page.send(step, job.text);
    } catch {
      return { seen: false }; // it may have been sent, so never say that it was not
    }
  }

  #rest(job, ms) {
    if (ms <= 0 || job.stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#wake = () => { clearTimeout(timer); resolve(); };
    });
  }

  stop() {
    if (!this.running) return;
    this.#job.stopped = true;
    this.#wake();
  }

  // Also forgets who it was for and what was sent.
  clear() {
    this.stop();
    this.#job = null;
  }

  // For the progress screen.
  get state() {
    if (!this.#job) return null;
    const { account, text, steps, done, nextAt } = this.#job;
    return {
      account, text, done,
      left: Math.max(Math.ceil((nextAt - this.#now()) / 1000), 0),
      steps: steps.map(({ name, state, note }, i) => ({ id: String(i), name, state, note })),
    };
  }
}

module.exports = { LONGEST, MOST_CHATS, MOST_TEXT, SHORTEST, Sender, problemWith };
