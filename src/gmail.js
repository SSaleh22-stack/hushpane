'use strict';
// One Gmail account at Google's official Gmail service. It lists, reads and marks. Nothing
// here can write, send or delete an email.

const { refresh, revoke } = require('./google');
const { cleanLine, readFrom } = require('./email');

const ANSWER_TIME = 30_000;
const AT_ONCE = 6; // questions at the same time
const MOST_IN_LIST = 500; // Google's own limits
const MOST_TO_MARK = 1000;
// The tabs next to "Primary".
const OTHER_TABS = ['CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'];

// kind: 'signin' (the user has to sign in again), 'off' (Gmail is not turned on in the
// Google project), 'wait' (asked too much), 'gone' (not there any more), 'away' (no answer)
// or 'failed'.
const problem = (kind, message = kind) => Object.assign(new Error(message), { kind });

function kindOf(status, text) {
  if (status === 401 || /insufficientPermissions|SCOPE_INSUFFICIENT/.test(text)) return 'signin';
  if (/accessNotConfigured|SERVICE_DISABLED/.test(text)) return 'off';
  if (status === 429 || /rateLimitExceeded|RATE_LIMIT_EXCEEDED|quotaExceeded/i.test(text)) return 'wait';
  return status === 404 ? 'gone' : 'failed';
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

  async #ask(path, { query = {}, body, again = true } = {}) {
    if (Date.now() >= this.#access.until) await this.#renew();
    const { token } = this.#access;
    const words = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)])));
    let response;
    let text;
    try {
      response = await this.#google.fetch(`${this.#google.addresses.mail}/${path}?${words}`, {
        method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(ANSWER_TIME),
      });
      text = await response.text();
    } catch (error) {
      throw problem('away', error.message);
    }
    if (response.status === 401 && again) {
      if (token === this.#access.token) this.#access = { token: '', until: 0 };
      return this.#ask(path, { query, body, again: false });
    }
    if (!response.ok) throw problem(kindOf(response.status, text), `Gmail: ${response.status}`);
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

  // Newest first. next: there are more.
  inbox(most) { return this.#ids(['INBOX'], most); }
  unread(page) { return this.#ids(['INBOX', 'UNREAD'], MOST_IN_LIST, page); }
  async unreadCount() { return Number((await this.#ask('labels/INBOX')).messagesUnread) || 0; }

  // What the list shows. An email that is gone in the meantime is left out.
  async headers(ids) {
    const found = await inTurns(ids, async (id) => {
      try {
        const query = { format: 'metadata', metadataHeaders: ['From', 'Subject'] };
        const { threadId, labelIds = [], internalDate, payload } = await this.#ask(`messages/${encodeURIComponent(id)}`, { query });
        const header = (name) => payload?.headers?.find((one) => one.name.toLowerCase() === name)?.value ?? '';
        return {
          id, thread: threadId, ...readFrom(header('from')), subject: cleanLine(header('subject')), at: Number(internalDate) || 0,
          unread: labelIds.includes('UNREAD'), primary: !labelIds.some((label) => OTHER_TABS.includes(label)),
        };
      } catch (error) {
        if (error.kind === 'gone') return null;
        throw error;
      }
    });
    return found.filter(Boolean);
  }

  // The whole email, in the parts it is made of.
  async parts(id) { return (await this.#ask(`messages/${encodeURIComponent(id)}`, { query: { format: 'full' } })).payload ?? {}; }
  // The content of a big part, which Google does not send along.
  async content(id, part) { return String((await this.#ask(`messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part)}`)).data ?? ''); }

  async mark(ids, unread) {
    for (let at = 0; at < ids.length; at += MOST_TO_MARK) {
      const body = { ids: ids.slice(at, at + MOST_TO_MARK), [unread ? 'addLabelIds' : 'removeLabelIds']: ['UNREAD'] };
      await this.#ask('messages/batchModify', { body });
    }
  }

  revoke() { return revoke(this.#google, this.key); }
}

module.exports = { Gmail };
