'use strict';
// One Gmail account at Google's official Gmail service. It lists, reads, marks and sends.
// Nothing here can delete an email.

const crypto = require('node:crypto');
const { refresh, revoke } = require('./google');
const { cleanLine, readFrom } = require('./email');
const { peopleIn } = require('./letter');

const ANSWER_TIME = 30_000;
const FILE_TIME = 10 * 60_000; // a big file on a slow connection
const MOST_TO_SEND = 36_700_160; // bytes of one email with its files, Google's own limit
const AT_ONCE = 6; // questions at the same time
const MOST_IN_LIST = 500; // Google's own limits
const MOST_TO_MARK = 1000;
const MOST_PAGES = 10; // of the inbox, to sort it into tabs
const MAX_START = 200; // of the text of an email in the list
const SENT_AT_ONCE = 100; // sent emails in one look
// Gmail's own tabs, in its order. Google puts a label on each email in the tabs next to
// "Primary". Primary itself has none that is always there: it is the rest of the inbox.
const LABELS = { promotions: 'CATEGORY_PROMOTIONS', social: 'CATEGORY_SOCIAL', updates: 'CATEGORY_UPDATES', forums: 'CATEGORY_FORUMS' };
const OTHERS = Object.keys(LABELS);
const SORTED = ['primary', ...OTHERS];
const TABS = ['all', ...SORTED]; // "all" is of this app: the whole inbox in one list
const labelsOf = (tab) => (LABELS[tab] ? ['INBOX', LABELS[tab]] : ['INBOX']);

// kind: 'signin' (the user has to sign in again), 'off' (Gmail is not turned on in the
// Google project), 'wait' (asked too much), 'gone' (not there any more), 'away' (no answer),
// 'failed', or for sending also 'big' and 'unsure' (it may have been sent).
const problem = (kind, message = kind, status = 0) => Object.assign(new Error(message), { kind, status });

function kindOf(status, text) {
  if (status === 401 || /insufficientPermissions|SCOPE_INSUFFICIENT/.test(text)) return 'signin';
  if (/accessNotConfigured|SERVICE_DISABLED/.test(text)) return 'off';
  if (status === 429 || /rateLimitExceeded|RATE_LIMIT_EXCEEDED|quotaExceeded/i.test(text)) return 'wait';
  return status === 404 ? 'gone' : 'failed';
}

const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// How an email starts. Google writes it like a piece of a web page. Many senders of
// promotions fill it up with characters that cannot be seen.
function startOf(snippet) {
  const text = String(snippet ?? '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,4}));/gi, (all, number, hex, name) => {
    const code = number ? Number(number) : parseInt(hex, 16);
    return name ? SIGNS[name.toLowerCase()] ?? all : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
  return cleanLine(text.replace(/[\u00ad\u034f\u200b\u2060\ufeff]+/g, ' ').replace(/(?<=\s|^)[\u200c\u200d]+(?=\s|$)/g, ' '), MAX_START);
}

async function inTurns(items, action) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) { const i = next; next += 1; results[i] = await action(items[i]); }
  }));
  return results;
}

class Gmail {
  #google;
  #access;
  #renewing = null;

  // google: see google.js. access: { token, until }, when there is one already.
  constructor({ google, key, access = { token: '', until: 0 } }) {
    this.#google = google;
    this.#access = access;
    this.key = key;
  }

  #renew() {
    this.#renewing ??= refresh(this.#google, this.key)
      .then((access) => { this.#access = access; }, (error) => { throw problem(error.gone ? 'signin' : 'away', error.message); })
      .finally(() => { this.#renewing = null; });
    return this.#renewing;
  }

  // body: an object. upload: { type, bytes }, for the other address of Google that takes big ones.
  async #ask(path, { query = {}, body, upload, time = ANSWER_TIME, again = true } = {}) {
    if (Date.now() >= this.#access.until) await this.#renew();
    const { token } = this.#access;
    const words = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)])));
    const { type, bytes } = upload ?? (body ? { type: 'application/json', bytes: JSON.stringify(body) } : {});
    let response;
    let text;
    try {
      response = await this.#google.fetch(`${this.#google.addresses[upload ? 'upload' : 'mail']}/${path}?${words}`, {
        method: type ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(type && { 'Content-Type': type }) },
        ...(type && { body: bytes }), redirect: 'error', signal: AbortSignal.timeout(time),
      });
      text = await response.text();
    } catch (error) {
      throw problem('away', error.message);
    }
    if (response.status === 401 && again) {
      if (token === this.#access.token) this.#access = { token: '', until: 0 };
      return this.#ask(path, { query, body, upload, time, again: false });
    }
    if (!response.ok) throw problem(kindOf(response.status, text), `Gmail: ${response.status}`, response.status);
    try { return text ? JSON.parse(text) : {}; } catch { throw problem('failed', 'Gmail: no answer that can be read'); }
  }

  async profile() {
    const { emailAddress, historyId } = await this.#ask('profile');
    return { email: String(emailAddress ?? ''), now: historyId };
  }

  // Did anything change after this moment? now: the moment for the next question. Nothing if
  // the moment is too long ago for Google.
  async news(since) {
    try {
      const { history, historyId } = await this.#ask('history', { query: { startHistoryId: since, maxResults: 1 } });
      return { changed: Boolean(history?.length), now: historyId };
    } catch (error) {
      if (error.kind === 'gone') return null;
      throw error;
    }
  }

  async #ids(labelIds, maxResults, pageToken) {
    const { messages = [], nextPageToken } = await this.#ask('messages', { query: { labelIds, maxResults, ...(pageToken && { pageToken }) } });
    return { ids: messages.map(({ id }) => id), next: nextPageToken };
  }

  // The newest emails of the inbox by tab: { all: { ids, more }, primary: … }, each newest
  // first. more: there are older ones. It looks further back until Primary has enough. As
  // far as the list of the inbox goes back, the other tabs are known as well, because every
  // email in them is also in the inbox.
  async #sort(labels, enough) {
    const lists = new Map(SORTED.map((tab) => [tab, { ids: [], next: undefined, more: true }]));
    const rest = lists.get('primary');
    const inbox = rest.ids;
    for (let page = 0; page < MOST_PAGES && rest.more && rest.ids.length < enough; page += 1) {
      await Promise.all([...lists].filter(([, list]) => list.more).map(async ([tab, list]) => {
        const { ids, next } = await this.#ids([...labelsOf(tab), ...labels], MOST_IN_LIST, list.next);
        if (tab === 'primary') inbox.push(...ids);
        else list.ids.push(...ids);
        Object.assign(list, { next, more: Boolean(next) });
      }));
      const others = new Set(OTHERS.flatMap((tab) => lists.get(tab).ids));
      rest.ids = inbox.filter((id) => !others.has(id));
    }
    return Object.fromEntries([['all', { ids: inbox, more: rest.more }], ...lists].map(([tab, { ids, more }]) => [tab, { ids, more }]));
  }
  inbox(enough) { return this.#sort([], enough); }
  unread() { return this.#sort(['UNREAD'], Infinity); }

  // Every unread email of one tab. stopped: the user does not want to wait any more.
  async unreadIn(tab, stopped = () => false) {
    const all = async (one) => {
      const found = [];
      let next;
      do {
        const page = await this.#ids([...labelsOf(one), 'UNREAD'], MOST_IN_LIST, next);
        found.push(...page.ids);
        next = page.next;
      } while (next && !stopped());
      return found;
    };
    const ids = await all(tab);
    if (tab !== 'primary') return stopped() ? [] : ids;
    // The others come after the inbox. So what comes in during this is not taken for Primary.
    const others = new Set((await Promise.all(OTHERS.map(all))).flat());
    return stopped() ? [] : ids.filter((id) => !others.has(id));
  }

  // What the list shows. An email that is gone in the meantime is left out.
  async headers(ids) {
    const found = await inTurns(ids, async (id) => {
      try {
        const query = { format: 'metadata', metadataHeaders: ['From', 'Subject'] };
        const { threadId, labelIds = [], internalDate, payload, snippet } = await this.#ask(`messages/${encodeURIComponent(id)}`, { query });
        const header = (name) => payload?.headers?.find((one) => one.name.toLowerCase() === name)?.value ?? '';
        return {
          id, thread: threadId, ...readFrom(header('from')), subject: cleanLine(header('subject')), start: startOf(snippet), at: Number(internalDate) || 0,
          unread: labelIds.includes('UNREAD'), tab: OTHERS.find((tab) => labelIds.includes(LABELS[tab])) ?? 'primary',
        };
      } catch (error) {
        if (error.kind === 'gone') return null;
        throw error;
      }
    });
    return found.filter(Boolean);
  }

  // Who got the emails that the user sent, 100 at a time, the newest first: { emails, next }.
  // Each is { id, at, people }. page: the next of the last answer. isKnown(id): leave it out.
  async sent(page, isKnown) {
    const { ids, next } = await this.#ids(['SENT'], SENT_AT_ONCE, page);
    const emails = await inTurns(ids.filter((id) => !isKnown(id)), async (id) => {
      try {
        const { internalDate, payload } = await this.#ask(`messages/${encodeURIComponent(id)}`, { query: { format: 'metadata', metadataHeaders: ['To', 'Cc', 'Bcc'] } });
        return { id, at: Number(internalDate) || 0, people: ['to', 'cc', 'bcc'].flatMap((name) => peopleIn(payload, name)) };
      } catch (error) {
        if (error.kind === 'gone') return null;
        throw error;
      }
    });
    return { emails: emails.filter(Boolean), next };
  }

  // The whole email, in the parts it is made of.
  async parts(id) { return (await this.#ask(`messages/${encodeURIComponent(id)}`, { query: { format: 'full' } })).payload ?? {}; }
  // The content of a big part or a file, which Google does not send along.
  async content(id, part) { return String((await this.#ask(`messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part)}`, { time: FILE_TIME })).data ?? ''); }

  async mark(ids, unread) {
    for (let at = 0; at < ids.length; at += MOST_TO_MARK) {
      const body = { ids: ids.slice(at, at + MOST_TO_MARK), [unread ? 'addLabelIds' : 'removeLabelIds']: ['UNREAD'] };
      await this.#ask('messages/batchModify', { body });
    }
  }

  // The name that people see as the sender, as it is set in Gmail. Nothing if there is none.
  async senderName(email) {
    const { sendAs = [] } = await this.#ask('settings/sendAs');
    const own = sendAs.find(({ isPrimary }) => isPrimary) ?? sendAs.find(({ sendAsEmail }) => sendAsEmail?.toLowerCase() === email.toLowerCase());
    return cleanLine(own?.displayName, 120);
  }

  // Sends an email (see letter.js). thread: the conversation it belongs to, if there is one.
  // Returns its id at Google.
  async send(letter, thread = '') {
    if (letter.length > MOST_TO_SEND) throw problem('big');
    const border = `hushpane_${crypto.randomBytes(18).toString('hex')}`;
    const bytes = Buffer.concat([
      Buffer.from(`--${border}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(thread ? { threadId: thread } : {})}\r\n--${border}\r\nContent-Type: message/rfc822\r\n\r\n`),
      letter, Buffer.from(`\r\n--${border}--\r\n`),
    ]);
    try {
      const { id } = await this.#ask('messages/send', { query: { uploadType: 'multipart' }, upload: { type: `multipart/related; boundary=${border}`, bytes }, time: FILE_TIME });
      return String(id ?? '');
    } catch (error) {
      // The conversation was deleted in the meantime, so nothing was sent yet.
      if (error.kind === 'gone' && thread) return this.send(letter);
      // Only a clear no from Google says that it was not sent.
      if (error.kind === 'away' || (error.kind === 'failed' && !(error.status >= 400 && error.status < 500))) throw problem('unsure', error.message, error.status);
      throw error;
    }
  }

  revoke() { return revoke(this.#google, this.key); }
}

module.exports = { Gmail, OTHERS, TABS };
