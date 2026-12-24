'use strict';
// A stand-in for Google on this PC: its sign-in page and its Gmail service, with made-up
// accounts. It checks what the real one checks, so the tests need no account and no internet.

const crypto = require('node:crypto');
const http = require('node:http');
const { listen } = require('../src/google');

const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const b64 = (text) => Buffer.from(text).toString('base64url');

class FakeGoogle {
  accounts = new Map(); // by address: { emails, history, moment }
  keys = new Map(); // refresh key -> address
  tokens = new Map(); // access token -> address
  codes = new Map();
  asked = []; // every question to Gmail: { method, path, query, body }
  auth = null; // the last sign-in page that was opened, as a URL
  scope = SCOPE; // what the user allows
  trouble = null; // (path) => { status, body }, to answer with a problem
  hold = null; // (path) => a promise to wait for before answering
  late = null; // the id of an email that is not in the list of its tab yet
  seconds = 3600; // how long an access token is good for
  #server = null;

  async start() {
    this.#server = http.createServer((request, response) => this.#answer(request, response).catch((error) => {
      response.writeHead(500);
      response.end(String(error));
    }));
    await listen(this.#server);
    this.address = `http://127.0.0.1:${this.#server.address().port}`;
    return this;
  }

  stop() {
    this.#server.closeAllConnections();
    return new Promise((resolve) => { this.#server.close(resolve); });
  }

  get addresses() { return { signIn: `${this.address}/auth`, token: `${this.address}/token`, revoke: `${this.address}/revoke`, mail: `${this.address}/gmail` }; }

  // --- What the tests do ---------------------------------------------------------------

  // email: { from, subject, at, unread, labels, payload, snippet, big }. big: what Google only
  // gives when it is asked for, by its ID.
  add(address, email) {
    if (!this.accounts.has(address)) this.accounts.set(address, { emails: [], moment: 1000, history: [] });
    const account = this.accounts.get(address);
    const id = email.id ?? crypto.randomBytes(8).toString('hex');
    account.emails.push({
      id, threadId: `t${id}`, internalDate: String(email.at), ...(email.snippet && { snippet: email.snippet }), ...(email.big && { big: email.big }), labelIds: ['INBOX', ...(email.unread === false ? [] : ['UNREAD']), ...(email.labels ?? ['CATEGORY_PERSONAL'])],
      payload: { mimeType: 'text/plain', body: { data: b64(email.text ?? 'Hello') }, ...email.payload, headers: [{ name: 'From', value: email.from }, { name: 'Subject', value: email.subject ?? '' }, ...(email.payload?.headers ?? [])] },
    });
    this.#changed(account);
    return id;
  }
  change(address, id, change) {
    const account = this.accounts.get(address);
    change(account.emails.find((email) => email.id === id), account);
    this.#changed(account);
  }
  delete(address, id) {
    const account = this.accounts.get(address);
    account.emails = account.emails.filter((email) => email.id !== id);
    this.#changed(account);
  }
  unread(address) { return this.accounts.get(address).emails.filter(({ labelIds }) => labelIds.includes('UNREAD')).length; }
  #changed(account) { account.moment += 1; account.history.push(account.moment); }

  // A key as if the user had signed in before.
  key(address) {
    const key = `key-${crypto.randomBytes(12).toString('hex')}`;
    this.keys.set(key, address);
    return key;
  }

  // What the browser does when the user chooses an account and allows the access, or not.
  // Returns the page that the app shows in the browser: { status, text }.
  async allow(url, address, { deny = false, state } = {}) {
    const { searchParams: asked } = this.auth = new URL(url);
    const back = new URL(asked.get('redirect_uri'));
    back.searchParams.set('state', state ?? asked.get('state'));
    if (deny) back.searchParams.set('error', 'access_denied');
    else {
      const code = crypto.randomBytes(12).toString('hex');
      this.codes.set(code, { address, challenge: asked.get('code_challenge'), client: asked.get('client_id'), back: asked.get('redirect_uri') });
      back.searchParams.set('code', code);
    }
    const response = await fetch(back);
    return { status: response.status, text: await response.text() };
  }

  // --- The answers -----------------------------------------------------------------------

  async #answer(request, response) {
    const url = new URL(request.url, this.address);
    let body = '';
    for await (const part of request) body += part;
    const send = (status, answer) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(answer === undefined ? '' : JSON.stringify(answer));
    };
    const trouble = this.trouble?.(url.pathname);
    await this.hold?.(url.pathname);
    if (trouble) return send(trouble.status, trouble.body ?? {});
    if (url.pathname === '/token') return this.#token(new URLSearchParams(body), send);
    if (url.pathname === '/revoke') {
      const address = this.keys.get(new URLSearchParams(body).get('token'));
      // Google ends every key of the app for that account.
      for (const [key, owner] of this.keys) if (owner === address) this.keys.delete(key);
      for (const [token, owner] of this.tokens) if (owner === address) this.tokens.delete(token);
      return send(address ? 200 : 400, {});
    }
    if (!url.pathname.startsWith('/gmail/')) return send(404, {});
    const account = this.accounts.get(this.tokens.get(request.headers.authorization?.replace('Bearer ', '')));
    if (!account) return send(401, { error: { code: 401, status: 'UNAUTHENTICATED' } });
    const path = url.pathname.slice('/gmail/'.length);
    this.asked.push({ method: request.method, path, query: url.searchParams, body: body && JSON.parse(body) });
    return this.#gmail(account, request.method, path, url.searchParams, body && JSON.parse(body), send);
  }

  #token(asked, send) {
    const token = `token-${crypto.randomBytes(12).toString('hex')}`;
    const answer = { access_token: token, expires_in: this.seconds, scope: this.scope, token_type: 'Bearer' };
    if (asked.get('grant_type') === 'refresh_token') {
      const address = this.keys.get(asked.get('refresh_token'));
      if (!address) return send(400, { error: 'invalid_grant' });
      this.tokens.set(token, address);
      return send(200, answer);
    }
    const code = this.codes.get(asked.get('code'));
    this.codes.delete(asked.get('code'));
    const challenge = crypto.createHash('sha256').update(asked.get('code_verifier') ?? '').digest('base64url');
    const right = code && code.challenge === challenge && code.client === asked.get('client_id') && code.back === asked.get('redirect_uri');
    if (!right) return send(400, { error: 'invalid_grant' });
    this.tokens.set(token, code.address);
    return send(200, { ...answer, refresh_token: this.key(code.address) });
  }

  #gmail(account, method, path, query, body, send) {
    const address = [...this.accounts].find(([, one]) => one === account)[0];
    const newest = [...account.emails].sort((a, b) => b.internalDate - a.internalDate);
    if (path === 'profile') return send(200, { emailAddress: address, historyId: String(account.moment) });
    if (path === 'history') {
      const since = Number(query.get('startHistoryId'));
      if (since < (account.oldest ?? 0)) return send(404, { error: { code: 404 } });
      const history = account.history.filter((moment) => moment > since).map((id) => ({ id: String(id) }));
      return send(200, { ...(history.length && { history: history.slice(0, Number(query.get('maxResults'))) }), historyId: String(account.moment) });
    }
    if (path === 'messages') {
      const most = Number(query.get('maxResults'));
      const from = Number(query.get('pageToken') ?? 0);
      const found = newest.filter(({ id, labelIds }) => query.getAll('labelIds').every((label) => labelIds.includes(label))
        && !(id === this.late && query.getAll('labelIds').some((label) => label.startsWith('CATEGORY_'))));
      return send(200, {
        ...(found.length && { messages: found.slice(from, from + most).map(({ id, threadId }) => ({ id, threadId })) }),
        ...(found.length > from + most && { nextPageToken: String(from + most) }),
      });
    }
    if (path === 'messages/batchModify' && method === 'POST') {
      if (body.ids.length > 1000) return send(400, {});
      for (const email of account.emails.filter(({ id }) => body.ids.includes(id))) {
        email.labelIds = [...new Set([...email.labelIds.filter((label) => !body.removeLabelIds?.includes(label)), ...(body.addLabelIds ?? [])])];
      }
      this.#changed(account);
      return send(204);
    }
    const [, id, , part] = path.split('/');
    const email = account.emails.find((one) => one.id === id);
    if (!email) return send(404, { error: { code: 404 } });
    if (part) return send(200, { data: email.big?.[part] ?? '' });
    if (query.get('format') !== 'metadata') return send(200, { ...email, big: undefined });
    const names = query.getAll('metadataHeaders').map((name) => name.toLowerCase());
    return send(200, { ...email, payload: { headers: email.payload.headers.filter(({ name }) => names.includes(name.toLowerCase())) } });
  }
}

module.exports = { FakeGoogle, SCOPE, b64 };
