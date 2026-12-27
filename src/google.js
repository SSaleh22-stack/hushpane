'use strict';
// Signing in to Google the way Google asks of programs on a PC: its page opens in the user's
// own browser, and the answer comes back to a small web server that only listens on this PC
// and only for this one sign-in. The app never sees the Google password.

const crypto = require('node:crypto');
const http = require('node:http');

const ADDRESSES = {
  signIn: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  mail: 'https://gmail.googleapis.com/gmail/v1/users/me',
  upload: 'https://gmail.googleapis.com/upload/gmail/v1/users/me',
};
// Reading, marking as read, and sending. Google has no smaller permission that can mark, and
// this one can send as well.
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const SIGN_IN_TIME = 10 * 60_000;
const ANSWER_TIME = 30_000;
// Browsers refuse to open some ports, such as 6000 or 6666, and Windows can give one of
// them. None of them is this high.
const PORTS = [49_152, 65_536];

const shown = (text, more) => Object.assign(new Error(text), { shown: text, ...more });
const random = () => crypto.randomBytes(32).toString('base64url');
function isSame(given, own) {
  const [a, b] = [given ?? '', own].map((text) => Buffer.from(text));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// The file that Google gives with the app ID of a "Desktop app". Nothing if it is not one.
function readClient(text) {
  try {
    const { installed } = JSON.parse(text);
    const good = /^[\w.-]+\.apps\.googleusercontent\.com$/.test(installed.client_id);
    return good ? { id: installed.client_id, secret: String(installed.client_secret ?? '') } : null;
  } catch {
    return null;
  }
}

// google, here and below: { client, addresses, fetch }.
function post({ client, fetch }, address, words) {
  const all = { client_id: client.id, ...(client.secret && { client_secret: client.secret }), ...words };
  return fetch(address, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(all).toString(),
    redirect: 'error', signal: AbortSignal.timeout(ANSWER_TIME),
  });
}

// gone: Google does not accept this key any more, so the user has to sign in again.
async function askToken(google, words) {
  const response = await post(google, google.addresses.token, words);
  const answer = await response.json().catch(() => ({}));
  if (response.ok && typeof answer.access_token === 'string') {
    const seconds = Number(answer.expires_in) || 0;
    return { token: answer.access_token, until: Date.now() + (seconds - 60) * 1000, key: answer.refresh_token, scope: String(answer.scope ?? '') };
  }
  throw Object.assign(new Error(`Google: ${answer.error ?? response.status}`), { gone: answer.error === 'invalid_grant' });
}

// A new access for a while, with the key that Windows keeps encrypted.
const refresh = (google, key) => askToken(google, { grant_type: 'refresh_token', refresh_token: key });

// Ends the access at Google. This ends every key of this app for that Google account.
async function revoke(google, key) {
  const response = await google.fetch(google.addresses.revoke, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: key }).toString(),
    redirect: 'error', signal: AbortSignal.timeout(ANSWER_TIME),
  });
  // 400: Google did not know the key any more, so there is nothing left to end.
  if (!response.ok && response.status !== 400) throw new Error(`Google: ${response.status}`);
}

const page = (title, text) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Hushpane</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;height:90vh;margin:0 24px;font:17px/1.5 "Segoe UI",sans-serif}h1{font-size:26px;margin:0}</style>
<h1>${title}</h1><p>${text}</p></html>`;

// Starts a server that only this PC can reach.
async function listen(server) {
  for (let left = 30; ; left -= 1) {
    try {
      await new Promise((resolve, reject) => { server.once('error', reject).listen(crypto.randomInt(...PORTS), '127.0.0.1', resolve); });
      return;
    } catch (error) {
      // Another program uses this port, or Windows keeps it for itself.
      if (!left || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    }
  }
}

class SignIn {
  #google;
  #openBrowser;
  #state = random();
  #verifier = random(); // proves that the one who asks for the key is the one who began
  #server = null;
  #own = ''; // the address of the small web server
  #end = null;
  #cancelled = false;

  constructor({ openBrowser, ...google }) {
    this.#google = google;
    this.#openBrowser = openBrowser;
  }

  // email: the account to sign in to again, if there is one already.
  // Resolves with { key, token, until }. An error has the text for the user in shown, or
  // cancelled.
  async run(email = '') {
    this.#server = http.createServer((request, response) => this.#answer(request, response));
    try {
      await listen(this.#server);
      this.#own = `127.0.0.1:${this.#server.address().port}`;
      const code = await this.#ask(email);
      return await this.#collect(code);
    } catch (error) {
      if (this.#cancelled) throw Object.assign(error, { cancelled: true });
      throw error.shown ? error : shown('Google could not be reached. Check your internet connection, then try again.');
    } finally {
      this.#server.close();
      this.#server.closeIdleConnections();
    }
  }

  #ask(email) {
    this.address = `${this.#google.addresses.signIn}?${new URLSearchParams({
      client_id: this.#google.client.id, redirect_uri: `http://${this.#own}`, response_type: 'code', scope: SCOPE,
      code_challenge: crypto.createHash('sha256').update(this.#verifier).digest('base64url'), code_challenge_method: 'S256',
      state: this.#state, prompt: email ? 'consent' : 'select_account consent', ...(email && { login_hint: email }),
    })}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(shown('The sign-in took too long. Please try again.')), SIGN_IN_TIME);
      const end = (action) => (value) => { clearTimeout(timer); action(value); };
      this.#end = { resolve: end(resolve), reject: end(reject) };
      if (this.#cancelled) this.cancel();
      else this.openPage();
    });
  }

  // Only the browser that Google sent back knows the state, so nothing else gets an answer.
  #answer(request, response) {
    const address = `http://${this.#own}${request.url}`;
    const { pathname, searchParams } = new URL(URL.canParse(address) ? address : 'http://no/no');
    const right = request.method === 'GET' && request.headers.host === this.#own && pathname === '/' && isSame(searchParams.get('state'), this.#state);
    const code = right ? searchParams.get('code') : null;
    const [title, text] = !right ? ['Nothing here', 'This page belongs to a sign-in of Hushpane.']
      : code ? ['Go back to Hushpane', 'You can close this tab.']
        : ['No access was given', 'Go back to Hushpane to try again.'];
    response.writeHead(right ? 200 : 404, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff',
    });
    response.end(page(title, text));
    if (!right || !this.#end) return;
    if (code) this.#end.resolve(code);
    else this.#end.reject(shown('Google did not give access. Try again, and choose Allow or Continue on its page.'));
  }

  async #collect(code) {
    const { token, until, key, scope } = await askToken(this.#google, {
      grant_type: 'authorization_code', code, code_verifier: this.#verifier, redirect_uri: `http://${this.#own}`,
    }).catch((error) => { throw error.message.startsWith('Google:') ? shown('Google did not accept the sign-in. Please try again.') : error; });
    // On Google's page each permission can have a box that the user has to tick.
    if (!scope.split(' ').includes(SCOPE)) throw shown('Gmail was not allowed on Google’s page. Try again, and tick the box for Gmail.');
    if (!key) throw shown('Google did not give a lasting access. Please try again.');
    return { key, token, until };
  }

  async openPage() {
    if (!this.address) return;
    try { await this.#openBrowser(this.address); } catch { this.#end?.reject(shown('Windows could not open your browser. Choose a default browser in Windows Settings, then try again.')); }
  }

  cancel() {
    this.#cancelled = true;
    this.#end?.reject(new Error('Cancelled'));
  }
}

module.exports = { ADDRESSES, SCOPE, SignIn, listen, readClient, refresh, revoke };
