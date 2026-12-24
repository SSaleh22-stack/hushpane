'use strict';
// Gmail without opening the app: signing in, the joined inbox and what an email may show,
// all against a stand-in for Google. Run: node --test test/mail.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { cleanHtml, textToHtml } = require('../src/clean-html');
const { addGoogleApp } = require('../scripts/google-app');
const { cleanLine, pageOf, readEmail, readFrom, rulesFor } = require('../src/email');
const { SignIn, listen, readClient } = require('../src/google');
const { Mail } = require('../src/mail');
const { DAY, MailFiles, canOpen, safeName } = require('../src/mail-files');
const { MailKeys } = require('../src/mail-keys');
const { MailNotices } = require('../src/mail-notices');
const { FakeGoogle, SCOPE, b64 } = require('./fake-google');

const MINUTE = 60_000;
const NOW = Date.now();
const client = { id: 'test.apps.googleusercontent.com', secret: 'not-a-secret' };
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
async function until(check, what = 'it') {
  for (let i = 0; i < 250; i += 1) {
    if (check()) return;
    await settle();
  }
  assert.fail(`Waited too long for ${what}`);
}

// Like Windows: only what it encrypted itself can be opened again.
const safe = {
  works: true,
  isAsyncEncryptionAvailable: async () => safe.works,
  encryptStringAsync: async (text) => Buffer.from(`hidden:${Buffer.from(text).toString('hex')}`),
  decryptStringAsync: async (bytes) => {
    const text = bytes.toString();
    if (!text.startsWith('hidden:')) throw new Error('Cannot be opened');
    return { result: Buffer.from(text.slice(7), 'hex').toString(), shouldReEncrypt: false };
  },
};

async function setUp(t, { accounts = {}, openBrowser = () => {} } = {}) {
  const google = await new FakeGoogle().start();
  t.after(() => google.stop());
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-mail-')), 'mail.json');
  const keys = new MailKeys({ file, safe });
  const arrived = [];
  const browser = { opened: [], openBrowser };
  const pc = { downloads: path.join(path.dirname(file), 'Downloads'), temp: path.join(path.dirname(file), 'copies'), programs: [], shown: [] };
  const files = new MailFiles({ temp: pc.temp, downloads: () => pc.downloads, openPath: async (one) => { pc.programs.push(one); return ''; }, showItem: (one) => pc.shown.push(one) });
  const mail = new Mail({
    google: { client, addresses: google.addresses, fetch }, keys, changed: () => {}, arrived: (id, emails) => arrived.push([id, emails]),
    openBrowser: (url) => { browser.opened.push(url); browser.openBrowser(url); }, files,
  });
  for (const [id, address] of Object.entries(accounts)) {
    if (!google.accounts.has(address)) google.accounts.set(address, { emails: [], moment: 1000, history: [] });
    await keys.save(id, { email: address, key: google.key(address) });
  }
  const begin = async () => {
    await mail.start(Object.keys(accounts));
    await until(() => Object.keys(accounts).every((id) => mail.stateOf(id).state !== 'loading'), 'the first look');
  };
  // The next look, without waiting a minute.
  const look = async () => { mail.look(true); await settle(); await settle(); await settle(); };
  return { google, keys, file, mail, arrived, browser, pc, files, begin, look };
}

const subjects = (mail) => mail.view.emails.map(({ subject }) => subject);

// --- Signing in ----------------------------------------------------------------------------

test('the app ID is only read from the file that Google gives for a desktop app', () => {
  const file = (content) => JSON.stringify(content);
  assert.deepEqual(readClient(file({ installed: { client_id: '12-ab.apps.googleusercontent.com', client_secret: 's' } })), { id: '12-ab.apps.googleusercontent.com', secret: 's' });
  assert.equal(readClient(file({ web: { client_id: '12-ab.apps.googleusercontent.com' } })), null);
  assert.equal(readClient(file({ installed: { client_id: 'something else' } })), null);
  assert.equal(readClient('no JSON'), null);
});

test('signing in: the browser opens Google with a proof, and only its answer counts', async (t) => {
  const { google, mail, keys, file, browser } = await setUp(t);
  google.add('one@example.com', { from: 'Sara <sara@example.com>', subject: 'First', at: NOW });
  const pages = [];
  browser.openBrowser = async (url) => {
    const back = new URL(new URL(url).searchParams.get('redirect_uri'));
    pages.push((await google.allow(url, 'one@example.com', { state: 'wrong' })).status); // not from this sign-in
    pages.push((await fetch(new URL('/other', back))).status);
    pages.push((await google.allow(url, 'one@example.com')).status);
  };
  const found = await mail.connect();
  assert.deepEqual(pages, [404, 404, 200]);
  assert.equal(found.email, 'one@example.com');

  const asked = google.auth.searchParams;
  assert.match(asked.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(asked.get('scope'), SCOPE);
  assert.equal(asked.get('code_challenge_method'), 'S256');
  assert.match(asked.get('code_challenge'), /^[\w-]{43}$/);
  assert.ok(!browser.opened[0].includes(client.secret));
  await assert.rejects(fetch(asked.get('redirect_uri')), 'the small web server is gone');

  await mail.keep('gmail', found);
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(!saved.includes(found.key) && !saved.includes('one@example.com'), 'nothing can be read in the file');
  assert.deepEqual(await keys.read('gmail'), { email: 'one@example.com', key: found.key });
  await until(() => mail.view.emails.length === 1, 'the emails');
  assert.deepEqual(subjects(mail), ['First']);
});

test('signing in: what can go wrong is explained, and nothing is saved', async (t) => {
  const { google, mail, file, browser } = await setUp(t);
  google.add('one@example.com', { from: 'a', at: NOW });
  browser.openBrowser = (url) => google.allow(url, 'one@example.com', { deny: true });
  assert.match((await mail.connect()).error, /did not give access/);

  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  google.scope = 'openid';
  assert.match((await mail.connect()).error, /tick the box/);
  google.scope = SCOPE;

  google.trouble = (where) => (where === '/gmail/profile' ? { status: 403, body: { error: { details: [{ reason: 'SERVICE_DISABLED' }] } } } : null);
  assert.match((await mail.connect()).error, /not turned on/);
  google.trouble = null;

  browser.openBrowser = () => {};
  const waiting = mail.connect();
  await until(() => browser.opened.length === 4, 'the browser');
  assert.deepEqual(mail.signingIn, { again: null });
  assert.match((await mail.connect()).error, /other sign-in/);
  mail.openPageAgain();
  assert.equal(browser.opened[4], browser.opened[3]);
  mail.cancelConnect();
  assert.deepEqual(await waiting, {});
  assert.equal(mail.signingIn, null);
  assert.equal(fs.existsSync(file), false);
});

test('signing in: cancelled while Google answers, nothing comes in later', async (t) => {
  const { google, mail, browser } = await setUp(t);
  google.add('one@example.com', { from: 'a', at: NOW });
  let go;
  google.hold = (where) => (where === '/token' ? new Promise((resolve) => { go = resolve; }) : null);
  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  const waiting = mail.connect();
  await until(() => go, 'the question to Google');
  mail.cancelConnect();
  go();
  assert.deepEqual(await waiting, {});
  await until(() => google.keys.size === 0, 'the end of the access that Google had just given');

  // Also when Google then has a problem.
  go = null;
  const again = mail.connect();
  await until(() => go, 'the question to Google');
  mail.cancelConnect();
  google.trouble = (where) => (where.endsWith('profile') ? { status: 500 } : null);
  go();
  assert.deepEqual(await again, {});
});

test('signing in: cancelled for an account that is already here, its own access stays', async (t) => {
  const { google, mail, browser, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', at: NOW });
  await begin();
  let go;
  google.hold = (where) => (where === '/token' ? new Promise((resolve) => { go = resolve; }) : null);
  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  for (const again of [null, 'gmail']) {
    go = null;
    const waiting = mail.connect(again);
    await until(() => go, 'the question to Google');
    mail.cancelConnect();
    go();
    assert.deepEqual(await waiting, {});
  }
  google.hold = null;
  await look();
  assert.equal(mail.stateOf('gmail').state, 'ready');
  assert.ok(google.keys.size > 0);
});

test('signing in: if Windows cannot open the browser, it ends and says so', async (t) => {
  const { google } = await setUp(t);
  const run = new SignIn({ client, addresses: google.addresses, fetch, openBrowser: async () => { throw new Error('No program'); } });
  await assert.rejects(run.run(), (error) => /could not open your browser/.test(error.shown));
});

test('signing in: only a port that browsers open, and another one if it is taken', async (t) => {
  const servers = [];
  t.after(() => servers.forEach((server) => server.close()));
  const start = async () => {
    const server = http.createServer();
    servers.push(server);
    await listen(server);
    return server.address();
  };
  const taken = await start();
  assert.equal(taken.address, '127.0.0.1');
  const asked = [];
  const real = crypto.randomInt;
  t.mock.method(crypto, 'randomInt', (from, to) => {
    asked.push([from, to]);
    return asked.length < 3 ? taken.port : real(from, to);
  });
  assert.notEqual((await start()).port, taken.port);
  assert.ok(asked.length >= 3);
  // The highest port that browsers refuse is 10080.
  assert.ok(asked.every(([from, to]) => from > 10_080 && to === 65_536));

  const { mail, browser } = await setUp(t);
  const waiting = mail.connect();
  await until(() => browser.opened.length === 1, 'the browser');
  assert.ok(Number(new URL(new URL(browser.opened[0]).searchParams.get('redirect_uri')).port) >= 49_152);
  mail.cancelConnect();
  await waiting;
});

test('the same Gmail account is not added twice, and signing in again needs the same one', async (t) => {
  const { google, mail, browser, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', at: NOW });
  google.add('two@example.com', { from: 'b', at: NOW });
  await begin();
  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  assert.deepEqual(await mail.connect(), { twin: 'gmail' });
  assert.equal((await mail.connect('gmail')).email, 'one@example.com');
  assert.equal(google.auth.searchParams.get('login_hint'), 'one@example.com');
  browser.openBrowser = (url) => google.allow(url, 'two@example.com');
  assert.match((await mail.connect('gmail')).error, /another account.*one@example\.com/);
  assert.equal([...google.keys.values()].includes('two@example.com'), false, 'the wrong one has no access left');
});

test('if Windows cannot encrypt, the account is not added and its access ends', async (t) => {
  const { google, mail, file, browser } = await setUp(t);
  google.add('one@example.com', { from: 'a', at: NOW });
  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  const found = await mail.connect();
  safe.works = false;
  t.after(() => { safe.works = true; });
  await assert.rejects(mail.keep('gmail', found));
  assert.equal(fs.existsSync(file), false);
  await until(() => google.keys.size === 0, 'the end of the access');
});

test('a sign-in that nobody finishes leaves no server behind', async () => {
  const run = new SignIn({ client, addresses: { signIn: 'https://example.com' }, fetch, openBrowser: () => {} });
  const waiting = run.run();
  await until(() => run.address, 'the address');
  run.cancel();
  await assert.rejects(waiting, { cancelled: true });
  await assert.rejects(fetch(new URL(run.address).searchParams.get('redirect_uri')));
});

// --- The joined inbox ------------------------------------------------------------------------

test('emails of several accounts are one list, newest first, and one account can be chosen', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'oldest', at: NOW - 40 * MINUTE });
  google.add('two@example.com', { from: 'b', subject: 'old', at: NOW - 30 * MINUTE, unread: false });
  google.add('one@example.com', { from: 'c', subject: 'new', at: NOW - 20 * MINUTE });
  google.add('two@example.com', { from: '"Haddad, Rami" <rami@example.com>', subject: '=?utf-8?B?2YXYsdit2KjYpw==?=', at: NOW - 10 * MINUTE });
  await begin();
  assert.deepEqual(subjects(mail), ['مرحبا', 'new', 'old', 'oldest']);
  assert.equal(mail.view.emails[0].from, 'Haddad, Rami');
  assert.equal(mail.view.unread, 3);
  assert.equal(mail.view.older, 'none');
  mail.choose('gmail-2');
  assert.deepEqual(subjects(mail), ['مرحبا', 'old']);
  assert.equal(mail.view.unread, 1);
  mail.choose('nothing');
  assert.equal(mail.view.emails.length, 4);
});

test('an account with many emails leaves no holes in the list', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'busy@example.com', 'gmail-2': 'calm@example.com' } });
  for (let i = 0; i < 120; i += 1) google.add('busy@example.com', { from: 'a', subject: `busy ${i}`, at: NOW - i * MINUTE });
  google.add('calm@example.com', { from: 'b', subject: 'calm new', at: NOW - 10.5 * MINUTE });
  google.add('calm@example.com', { from: 'b', subject: 'calm old', at: NOW - 70.5 * MINUTE });
  await begin();
  assert.equal(mail.view.emails.length, 51, '50 of the busy account and only the newer calm one');
  assert.equal(mail.view.older, 'more');
  assert.equal(mail.view.unread, 122, 'the number is of the whole inbox');
  await mail.showOlder();
  assert.equal(mail.view.emails.length, 102);
  assert.equal(subjects(mail).indexOf('calm old'), subjects(mail).indexOf('busy 70') + 1);
  await mail.showOlder();
  assert.equal(mail.view.emails.length, 122);
  assert.equal(mail.view.older, 'none');
  const times = mail.view.emails.map(({ at }) => at);
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
});

test('new emails are found, told once, and only asked for when something changed', async (t) => {
  const { google, mail, arrived, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'before', at: NOW - MINUTE });
  await begin();
  assert.equal(arrived.length, 0, 'what was there already is not new');
  google.asked = [];
  await look();
  assert.deepEqual(google.asked.map(({ path: where }) => where), ['history'], 'one small question when nothing changed');

  const id = google.add('one@example.com', { from: 'Lina <lina@example.com>', subject: 'hello', at: NOW });
  google.asked = [];
  await look();
  assert.deepEqual(arrived.map(([account, emails]) => [account, emails.map(({ subject, tab }) => [subject, tab])]), [['gmail', [['hello', 'primary']]]]);
  assert.equal(google.asked.filter(({ path: where }) => where.startsWith('messages/')).length, 1, 'only the new one is loaded');
  assert.deepEqual(subjects(mail), ['hello', 'before']);

  google.change('one@example.com', id, (email) => { email.labelIds = email.labelIds.filter((label) => label !== 'INBOX'); });
  await look();
  assert.deepEqual(subjects(mail), ['before'], 'archived elsewhere');
  google.change('one@example.com', id, (email) => { email.labelIds.push('INBOX'); });
  google.add('one@example.com', { from: 'x', subject: 'back from the archive', at: NOW - 24 * 60 * MINUTE });
  await look();
  assert.equal(arrived.length, 1, 'neither is a new email');

  google.accounts.get('one@example.com').oldest = 9999; // Google forgot the last moment
  google.add('one@example.com', { from: 'y', subject: 'after a long time', at: NOW + MINUTE });
  await look();
  assert.equal(arrived.length, 2);
  google.delete('one@example.com', id);
  await look();
  assert.ok(!subjects(mail).includes('hello'));
});

test('an inbox that was empty also tells about its first email', async (t) => {
  const { google, arrived, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  await begin();
  google.add('one@example.com', { from: 'a', subject: 'the first', at: Date.now() });
  await look();
  assert.equal(arrived.length, 1);
});

test('opening an email marks it as read at Google, and it can be unread again', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  const id = google.add('one@example.com', { from: 'Sara <sara@example.com>', subject: 'Plan', at: NOW, text: 'See you at seven' });
  await begin();
  await mail.openEmail('gmail', id);
  const { open } = mail.view;
  assert.equal(open.status, 'shown');
  assert.equal(open.address, 'sara@example.com');
  assert.ok(!JSON.stringify(mail.view).includes('seven'), 'the text of an email is never on the page of the app');
  assert.match(mail.pageFor(null).html, /See you at seven/);
  assert.equal(mail.view.unread, 0, 'at once');
  await until(() => google.unread('one@example.com') === 0, 'Google');
  assert.equal(await mail.markOpen(true), true);
  assert.equal(google.unread('one@example.com'), 1);
  assert.equal(mail.view.open.unread, true);
  assert.equal(mail.view.unread, 1);
  assert.equal(mail.gmailAddress, `https://mail.google.com/mail/?authuser=one%40example.com#all/t${id}`);
  mail.closeEmail();
  assert.equal(mail.pageFor(null), null);
  assert.equal(mail.view.open, null);
});

test('only the email that was clicked last is shown', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  const slow = google.add('one@example.com', { from: 'a', subject: 'slow', at: NOW });
  const quick = google.add('one@example.com', { from: 'b', subject: 'quick', at: NOW - MINUTE });
  await begin();
  let go;
  google.hold = (where) => (where.endsWith(slow) ? new Promise((resolve) => { go = resolve; }) : null);
  const first = mail.openEmail('gmail', slow);
  await until(() => go, 'the question');
  await mail.openEmail('gmail', quick);
  go();
  await first;
  assert.equal(mail.view.open.subject, 'quick');
  assert.equal(google.accounts.get('one@example.com').emails[0].labelIds.includes('UNREAD'), true, 'the other one stays unread');
});

test('an email that is marked while the list is loading keeps its mark', async (t) => {
  const { google, mail, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  const id = google.add('one@example.com', { from: 'a', subject: 'one', at: NOW });
  await begin();
  await mail.openEmail('gmail', id);
  await until(() => google.unread('one@example.com') === 0, 'Google');
  google.add('one@example.com', { from: 'b', subject: 'two', at: NOW + MINUTE });
  // The lists are from before the mark, and the app still waits for the new email.
  let go;
  google.hold = (where) => (/^\/gmail\/messages\/(?!batch)/.test(where) ? new Promise((resolve) => { go = resolve; }) : null);
  mail.look(true);
  await until(() => go, 'the list');
  const marking = mail.markOpen(true);
  await settle();
  google.hold = null;
  go();
  await marking;
  await settle();
  assert.equal(mail.view.emails.find((email) => email.email === id).unread, true);
  await look();
  assert.equal(mail.view.emails.find((email) => email.email === id).unread, true);
  assert.equal(mail.view.unread, 2);
});

test('if Google does not take a mark, the list goes back', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  const id = google.add('one@example.com', { from: 'a', at: NOW, unread: false });
  await begin();
  await mail.openEmail('gmail', id);
  google.trouble = (where) => (where.endsWith('batchModify') ? { status: 500 } : null);
  assert.equal(await mail.markOpen(true), false);
  assert.equal(mail.view.emails[0].unread, false);
  assert.equal(mail.view.unread, 0);
});

test('if Google refuses while the list was just loaded, the unread number is right again', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (let i = 0; i < 300; i += 1) google.add('one@example.com', { from: 'a', at: NOW - i * 1000 });
  await begin();
  let go;
  google.hold = (where) => (where.endsWith('batchModify') ? new Promise((resolve) => { go = resolve; }) : null);
  google.trouble = (where) => (where.endsWith('batchModify') ? { status: 500 } : null);
  const waiting = mail.markAll();
  await until(() => go, 'the question to Google');
  google.add('one@example.com', { from: 'b', at: NOW + 1000 });
  mail.look(true);
  await until(() => mail.view.emails[0].from === 'b', 'the new list');
  go();
  assert.equal((await waiting).failed, true);
  await until(() => mail.view.unread === 301, 'the right number');
  assert.equal(google.unread('one@example.com'), 301);
});

// --- Gmail's tabs ---------------------------------------------------------------------------

const tabsOf = (mail) => mail.view.tabs.map(({ id, unread, many }) => `${id} ${unread}${many ? '+' : ''}`);

test('emails are in the same tabs as in Gmail, and a tab is loaded when it is opened', async (t) => {
  const { google, mail, arrived, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  const add = (who, subject, label, minutes, more) => google.add(`${who}@example.com`, { from: 'a', subject, at: NOW - minutes * MINUTE, labels: label ? [label] : [], ...more });
  add('one', 'dinner', 'CATEGORY_PERSONAL', 5);
  add('one', 'no label at all', null, 6); // for example, if Gmail does not sort this account
  add('one', 'sale', 'CATEGORY_PROMOTIONS', 1);
  add('two', 'big sale', 'CATEGORY_PROMOTIONS', 2, { unread: false });
  add('two', 'new friend', 'CATEGORY_SOCIAL', 3);
  add('two', 'receipt', 'CATEGORY_UPDATES', 4);
  await begin();
  assert.deepEqual(subjects(mail), ['dinner', 'no label at all']);
  assert.deepEqual(tabsOf(mail), ['primary 2', 'promotions 1', 'social 1', 'updates 1'], 'no Forums: there is nothing in it');
  assert.equal(google.asked.filter(({ path: where }) => where.startsWith('messages/')).length, 2, 'the other emails are not loaded yet');
  assert.deepEqual([mail.stateOf('gmail').unread, mail.stateOf('gmail-2').unread], [2, 0], 'the number of an account is that of Primary');

  mail.openTab('promotions');
  assert.equal(mail.view.loading, true);
  await until(() => !mail.view.loading, 'the tab');
  assert.deepEqual(subjects(mail), ['sale', 'big sale']);
  assert.equal(mail.view.unread, 1);
  mail.choose('gmail-2');
  assert.deepEqual(subjects(mail), ['big sale']);
  mail.openTab('social'); // now only of this account
  await until(() => !mail.view.loading, 'the tab');
  assert.deepEqual(subjects(mail), ['new friend']);
  mail.choose(null);
  await until(() => !mail.view.loading, 'the other account');
  mail.openTab('nothing');
  assert.equal(mail.view.tab, 'social');

  // New emails are only told if they are in Primary.
  const moved = add('one', 'another sale', 'CATEGORY_PROMOTIONS', 0);
  add('one', 'hello', 'CATEGORY_PERSONAL', -1);
  await look();
  assert.deepEqual(arrived.map(([, emails]) => emails.map(({ subject }) => subject)), [['hello']]);
  mail.openTab('promotions');
  assert.deepEqual(subjects(mail), ['another sale', 'sale', 'big sale']);
  google.change('one@example.com', moved, (email) => { email.labelIds = ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL']; });
  await look();
  assert.deepEqual(subjects(mail), ['sale', 'big sale'], 'moved to Primary in Gmail');
  mail.openTab('primary');
  assert.deepEqual(subjects(mail), ['hello', 'another sale', 'dinner', 'no label at all']);
});

test('Primary is full, also when nearly everything in the inbox is something else', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (let i = 0; i < 1300; i += 1) {
    google.add('one@example.com', { from: 'a', subject: String(i), at: NOW - i * 1000, labels: [i % 20 ? 'CATEGORY_PROMOTIONS' : 'CATEGORY_PERSONAL'] });
  }
  await begin();
  assert.deepEqual([mail.view.emails.length, mail.view.older, mail.view.unread], [50, 'more', 65]);
  assert.deepEqual(subjects(mail).slice(0, 3), ['0', '20', '40']);
  await mail.showOlder();
  assert.deepEqual([mail.view.emails.length, mail.view.older], [65, 'none']);
  assert.deepEqual(tabsOf(mail), ['primary 65', 'promotions 1235']);
});

test('an inbox with thousands of unread emails is not counted to the end', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (let i = 0; i < 5600; i += 1) google.add('one@example.com', { from: 'a', at: NOW - i * 1000, labels: [i % 1000 ? 'CATEGORY_PROMOTIONS' : 'CATEGORY_PERSONAL'] });
  await begin();
  assert.deepEqual(tabsOf(mail), ['primary 5+', 'promotions 5000+']);
  assert.ok(google.asked.length < 60);
  assert.deepEqual(await mail.markAll(), { marked: 6, total: 6, failed: false }, 'but marking takes them all');
  assert.deepEqual(tabsOf(mail)[0], 'primary 0+');
});

test('marking follows the tab in front, and from Home it is Primary', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (const [subject, label] of [['a', 'CATEGORY_PERSONAL'], ['b', 'CATEGORY_PROMOTIONS'], ['c', 'CATEGORY_PROMOTIONS'], ['d', 'CATEGORY_FORUMS']]) google.add('one@example.com', { from: 'x', subject, at: NOW, labels: [label] });
  const unread = () => google.accounts.get('one@example.com').emails.filter(({ labelIds }) => labelIds.includes('UNREAD')).map(({ payload }) => payload.headers[1].value).join('');
  await begin();
  mail.openTab('promotions');
  await until(() => !mail.view.loading, 'the tab');
  assert.deepEqual(await mail.place.markAll(() => {}), { marked: 1, total: 1, failed: false });
  assert.equal(unread(), 'bcd');
  await mail.openEmail('gmail', mail.view.emails[0].email);
  await until(() => unread().length === 2, 'Google');
  assert.equal(mail.view.unread, 1);
  assert.deepEqual(await mail.markAll(), { marked: 1, total: 1, failed: false });
  assert.equal(unread(), 'd');
  assert.deepEqual(tabsOf(mail), ['primary 0', 'promotions 0', 'forums 1']);
});

test('the way back from an email leads to the list that has it', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  const id = google.add('one@example.com', { from: 'a', subject: 'dinner', at: NOW });
  google.add('two@example.com', { from: 'a', subject: 'sale', at: NOW, labels: ['CATEGORY_PROMOTIONS'] });
  await begin();
  mail.choose('gmail-2');
  mail.openTab('promotions');
  await mail.openEmail('gmail', id); // from Home or a notification
  mail.closeEmail();
  assert.deepEqual([mail.view.filter, mail.view.tab, subjects(mail)], [null, 'primary', ['dinner']]);
});

test('an email that comes in between two questions is not taken for one of Primary', async (t) => {
  const { google, mail, arrived, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'dinner', at: NOW - MINUTE });
  await begin();
  google.change('one@example.com', google.accounts.get('one@example.com').emails[0].id, () => {});
  // Google has it in the inbox already, but does not name it in its tab yet.
  const id = google.add('one@example.com', { from: 'shop', subject: 'sale', at: NOW, labels: ['CATEGORY_PROMOTIONS'] });
  google.late = id;
  await look();
  assert.deepEqual([subjects(mail), arrived.length], [['dinner'], 0]);
  google.late = null;
  google.change('one@example.com', id, () => {});
  await look();
  assert.deepEqual(tabsOf(mail), ['primary 1', 'promotions 1']);
});

test('the start of an email is plain text in the list', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', at: NOW, snippet: 'It&#39;s &lt;b&gt;here&lt;/b&gt; &amp;amp; now \u034f \u200c \u034f \u200c\u00ad  \u202eend &#x1F600; &#99999999; &nope;' });
  google.add('one@example.com', { from: 'b', at: NOW - 1 });
  await begin();
  assert.deepEqual(mail.view.emails.map(({ start }) => start), ['It\'s <b>here</b> &amp; now end 😀 &#99999999; &nope;', '']);
});

test('Home gets the unread emails in Primary, also those from before the app was opened', async (t) => {
  const { google, mail, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  assert.deepEqual(mail.news, [], 'nothing before the first look');
  google.add('one@example.com', { id: 'a1', from: 'Lina <lina@example.com>', subject: 'Plan', at: NOW - 3 * MINUTE });
  google.add('one@example.com', { id: 'a2', from: 'Rami <rami@example.com>', subject: 'Read already', at: NOW - 2 * MINUTE, unread: false });
  google.add('one@example.com', { id: 'a3', from: 'Ads <ads@example.com>', subject: 'Sale', at: NOW - MINUTE, labels: ['CATEGORY_PROMOTIONS'] });
  google.add('two@example.com', { id: 'b1', from: 'Sara <sara@example.com>', subject: '', at: NOW });
  await begin();
  const list = () => mail.news.map(({ account, email, from, text }) => [account, email, from, text]);
  assert.deepEqual(list(), [['gmail-2', 'b1', 'Sara', 'No subject'], ['gmail', 'a1', 'Lina', 'Plan']]);
  assert.equal(new Set(mail.news.map(({ id }) => id)).size, 2);

  for (let i = 0; i < 40; i += 1) google.add('one@example.com', { id: `c${i}`, from: 'Busy <busy@example.com>', subject: `${i}`, at: NOW + i });
  await look();
  await until(() => mail.news.length === 31, 'the new emails');
  assert.ok(list().some(([, email]) => email === 'b1'), 'a busy account does not push the other one out');
  assert.equal(mail.news[0].text, '39');
  await mail.remove('gmail');
  assert.deepEqual(list(), [['gmail-2', 'b1', 'Sara', 'No subject']]);
});

test('older emails: a click without an answer from Google is not lost', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (let i = 0; i < 180; i += 1) google.add('one@example.com', { from: 'a', at: NOW - i * 1000 });
  await begin();
  google.trouble = () => ({ status: 503 });
  for (let i = 0; i < 4; i += 1) await mail.showOlder();
  assert.deepEqual([mail.view.emails.length, mail.view.older], [50, 'more']);
  google.trouble = null;
  await mail.showOlder();
  assert.equal(mail.view.emails.length, 100);
});

test('mark all as read: every unread email of the tab, also those not in the list', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  for (let i = 0; i < 1230; i += 1) google.add('one@example.com', { from: 'a', subject: String(i), at: NOW - i * 1000 });
  google.add('one@example.com', { from: 'a', subject: 'archived', at: NOW });
  google.accounts.get('one@example.com').emails.at(-1).labelIds = ['UNREAD'];
  google.add('two@example.com', { from: 'b', at: NOW });
  await begin();
  mail.choose('gmail');
  const steps = [];
  const result = await mail.markAll({ told: (step) => steps.push({ ...step }) });
  assert.deepEqual(result, { marked: 1230, total: 1230, failed: false });
  assert.deepEqual(steps.map(({ marked }) => marked), [0, 500, 1000, 1230]);
  assert.equal(google.unread('one@example.com'), 1, 'the archived one is left alone');
  assert.equal(google.unread('two@example.com'), 1, 'and so is the other account');
  assert.equal(mail.stateOf('gmail').unread, 0);

  // From Home, always all accounts, whatever is chosen in the list.
  assert.deepEqual(await mail.place.markAll(() => {}), { marked: 1, total: 1, failed: false });
  assert.equal(google.unread('two@example.com'), 0);
});

test('mark all as read can be stopped, and says so when an account did not work', async (t) => {
  const { google, mail, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  for (let i = 0; i < 1100; i += 1) google.add('one@example.com', { from: 'a', at: NOW - i * 1000 });
  await begin();
  await mail.markAll({ told: ({ marked }) => { if (marked) mail.stopMarking(); } });
  assert.equal(google.unread('one@example.com'), 600);
  google.trouble = (where) => (where.endsWith('batchModify') ? { status: 500 } : null);
  assert.equal((await mail.markAll()).failed, true);
  assert.equal(google.unread('one@example.com'), 600);
  assert.equal(mail.view.marking, false);
});

test('an access that has run out is renewed, and one that has ended asks to sign in again', async (t) => {
  const { google, mail, browser, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'one', at: NOW });
  await begin();
  google.tokens.clear();
  google.add('one@example.com', { from: 'b', subject: 'two', at: NOW + MINUTE });
  await look();
  assert.deepEqual(subjects(mail), ['two', 'one']);

  google.tokens.clear();
  google.keys.clear(); // for example, after a new Google password
  await look();
  assert.equal(mail.stateOf('gmail').state, 'signin');
  assert.equal(mail.stateOf('gmail').unread, 0);
  google.asked = [];
  await look();
  assert.equal(google.asked.length, 0, 'it does not keep on asking');

  browser.openBrowser = (url) => google.allow(url, 'one@example.com');
  await mail.keep('gmail', await mail.connect('gmail'));
  await until(() => mail.stateOf('gmail').state === 'ready', 'the account');
  assert.deepEqual(subjects(mail), ['two', 'one']);
});

test('without an answer from Google, the list stays and the next look waits longer', async (t) => {
  const { google, mail, begin, look } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'one', at: NOW });
  await begin();
  google.trouble = () => ({ status: 429 });
  await look();
  const { state, problem } = mail.stateOf('gmail');
  assert.equal(state, 'ready');
  assert.match(problem, /wait a moment/);
  assert.deepEqual(subjects(mail), ['one']);
  google.trouble = null;
  await look();
  assert.equal(mail.stateOf('gmail').problem, '');
});

test('removing an account ends its access at Google and leaves nothing on this PC', async (t) => {
  const { google, mail, keys, file, begin } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  const id = google.add('one@example.com', { from: 'a', subject: 'one', at: NOW });
  google.add('two@example.com', { from: 'b', subject: 'two', at: NOW });
  await begin();
  await mail.openEmail('gmail', id);
  mail.choose('gmail');
  assert.equal(await (await mail.remove('gmail')).told, true);
  assert.equal([...google.keys.values()].includes('one@example.com'), false);
  assert.equal(await keys.read('gmail'), null);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['gmail-2']);
  assert.equal(mail.view.open, null);
  assert.deepEqual(subjects(mail), ['two']);

  google.trouble = (where) => (where === '/revoke' ? { status: 503 } : null);
  assert.equal(await (await mail.remove('gmail-2')).told, false, 'Google could not be told');
  assert.equal(await keys.read('gmail-2'), null, 'but the key is gone here');
});

test('if the key cannot be deleted, the account stays as it was', async (t) => {
  const { google, mail, keys, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { from: 'a', subject: 'one', at: NOW });
  await begin();
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('Busy'), { code: 'EPERM' }); });
  await assert.rejects(mail.remove('gmail'));
  t.mock.restoreAll();
  assert.deepEqual(subjects(mail), ['one']);
  assert.equal(google.keys.size, 1, 'and its access too');
  assert.equal((await keys.read('gmail')).email, 'one@example.com');
});

test('a key is encrypted again when Windows asks for it', async (t) => {
  const { file } = await setUp(t);
  let round = 0;
  const changing = { ...safe,
    encryptStringAsync: async (text) => Buffer.from(`hidden:${Buffer.from(text).toString('hex')}:${round += 1}`),
    decryptStringAsync: async (bytes) => ({ result: Buffer.from(bytes.toString().split(':')[1], 'hex').toString(), shouldReEncrypt: round < 2 }) };
  const keys = new MailKeys({ file, safe: changing });
  await keys.save('gmail', { email: 'one@example.com', key: 'k' });
  const before = fs.readFileSync(file, 'utf8');
  assert.deepEqual(await keys.read('gmail'), { email: 'one@example.com', key: 'k' });
  const after = fs.readFileSync(file, 'utf8');
  assert.notEqual(after, before);
  assert.deepEqual(await keys.read('gmail'), { email: 'one@example.com', key: 'k' });
  assert.equal(fs.readFileSync(file, 'utf8'), after, 'only once');
});

test('a reset ends the access of every account, also of one that has not loaded yet', async (t) => {
  const { google, mail, file } = await setUp(t, { accounts: { gmail: 'one@example.com', 'gmail-2': 'two@example.com' } });
  await mail.clear();
  assert.equal(fs.existsSync(file), false);
  await until(() => google.keys.size === 0, 'the end of the access');
});

test('a key that this PC cannot open asks to sign in again', async (t) => {
  const { mail, file, keys } = await setUp(t);
  fs.writeFileSync(file, JSON.stringify({ gmail: Buffer.from('from another PC').toString('base64') }));
  assert.equal(await keys.read('gmail'), null);
  await mail.start(['gmail']);
  assert.equal(mail.stateOf('gmail').state, 'signin');
});

// --- Notifications ----------------------------------------------------------------------------

test('notifications: hidden when private, and one for many', () => {
  const shown = [];
  class Notification {
    events = {};
    constructor(options) { Object.assign(this, options); }
    on(name, action) { this.events[name] = action; }
    show() { shown.push(this); }
    close() { this.closed = true; }
  }
  const opened = [];
  const notices = new MailNotices({ Notification, open: (email) => opened.push(email) });
  const email = (from) => ({ from, subject: `from ${from}` });
  notices.tell([email('Sara')], { hidden: false, account: 'Work' });
  notices.tell([email('Rami')], { hidden: true, account: 'Work' });
  notices.tell([1, 2, 3, 4].map((n) => email(String(n))), { hidden: false, account: '' });
  assert.deepEqual(shown.map(({ title, body }) => [title, body]), [['Sara (Work)', 'from Sara'], ['Mail', 'New email'], ['Mail', '4 new emails']]);
  shown[0].events.click();
  assert.equal(opened[0].from, 'Sara');
  notices.tell([email('Lina')], { hidden: false, account: '' });
  notices.hide();
  assert.equal(shown.at(-1).closed, true);
  assert.equal(shown[1].closed, undefined, 'one without a name can stay');

  // Windows takes a notification off the screen after a while, but keeps it in its list.
  notices.tell([email('Nora')], { id: 'gmail', hidden: false, account: '' });
  notices.tell([email('Omar')], { id: 'gmail-2', hidden: false, account: '' });
  const [nora, omar] = shown.slice(-2);
  nora.events.close({ reason: 'timedOut' });
  omar.events.close({ reason: 'timedOut' });
  notices.forget('gmail');
  assert.deepEqual([nora.closed, omar.closed], [true, undefined], 'only those of the removed account');
  notices.hide();
  assert.equal(omar.closed, true);
  notices.tell([email('Huda')], { id: 'gmail', hidden: false, account: '' });
  shown.at(-1).events.close({ reason: 'userCanceled' });
  notices.hide();
  assert.equal(shown.at(-1).closed, undefined, 'the user already closed this one');
  for (let i = 0; i < 60; i += 1) notices.tell([email(`n${i}`)], { id: 'gmail', hidden: false, account: '' });
  assert.equal(shown.slice(-60).filter(({ closed }) => closed).length, 10, 'not more than 50 are kept');
});

// --- What an email may show ---------------------------------------------------------------------

// Everything that could load, run, or lead somewhere, in the ways that senders of bad emails use.
const NASTY = [
  '<script>alert(1)</script>', '<SCRIPT SRC=//x.example/a.js></SCRIPT >', '<scr<script>ipt>alert(1)</scr</script>ipt>', '<script/x>alert(1)</script\n>',
  '<img src=x onerror=alert(1)>', '<img/src="x"/onerror=alert(1)>', '<img src="x"onerror="alert(1)">', "<img src='x' onerror='alert(1)'", '<body onload=alert(1)>',
  '<a href="javascript:alert(1)">x</a>', '<a href=" jav&#x09;ascript:alert(1)">x</a>', '<a href="&#106;avascript:alert(1)">x</a>', '<a href="data:text/html,<script>1</script>">x</a>', '<a href="file:///C:/x">x</a>', '<a href="hushpane-mail://email/">x</a>',
  '<iframe src="https://x.example"></iframe>', '<iframe srcdoc="<script>1</script>">', '<object data="//x.example"></object>', '<embed src="//x.example">', '<applet code=x>',
  '<form action="https://x.example"><input name=p><button>Go</button></form>', '<isindex action=x>', '<input autofocus onfocus=alert(1)>', '<textarea><img src=x onerror=1></textarea>',
  '<base href="https://x.example/">', '<meta http-equiv="refresh" content="0;url=https://x.example">', '<link rel=stylesheet href="//x.example/a.css">', '<link rel="dns-prefetch" href="//x.example">',
  '<svg><script>alert(1)</script></svg>', '<svg onload=alert(1)>', '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>', '<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>',
  '<video src="//x.example/v" poster="//x.example/p"></video>', '<audio src="//x.example/a" autoplay>', '<picture><source srcset="//x.example/a"><img src="//x.example/b"></picture>', '<img srcset="//x.example/a 2x" lowsrc="//x.example/c" dynsrc="//x.example/d">',
  '<style><!--</style><img src=x onerror=alert(1)>--></style>', '<style></style ><script>alert(1)</script>', '<noscript><p title="</noscript><img src=x onerror=alert(1)>">', '<title><img src=x onerror=alert(1)></title>', '<xmp><img src=x onerror=1></xmp>', '<plaintext><img src=x>', '<template><script>1</script></template>',
  '<!--><script>alert(1)</script>-->', '<!--[if mso]><script>1</script><![endif]-->', '<![CDATA[<script>alert(1)</script>]]>', '<?xml <script>alert(1)</script> ?>', '</p <script>alert(1)</script>>',
  '<p title="a\'b" title=\'c"onclick=alert(1)\'>', '<p data-x=1 aria-label="<script>">', '<p class="a" style="x" onmouseover="1">', '<\u0000script>alert(1)</script>', '<a\u0000href=javascript:1>', '<img\u00a0src=x\u00a0onerror=1>', '<x:script>1</x:script>', '<portal src=//x.example>', '<dialog open onclose=1>', '<a href="//x.example" ping="//t.example" download target=_self>x</a>',
];

// Reads the cleaned text back with rules of its own: text may not have a "<", and each tag
// must be written in the one way that has no surprises.
function checkClean(html, where) {
  const rest = html.replace(/<style>([^<]*)<\/style>/g, '').replace(/<(\/?)([a-z][a-z0-9]*)((?: [a-z-]+="[^"<>]*")*)>/g, (_, end, tag, attributes) => {
    assert.ok(!/^(?:script|iframe|object|embed|applet|form|input|button|textarea|select|base|meta|link|svg|math|video|audio|picture|source|frame|frameset|title|template|noscript|portal|dialog|html|head|body)$/.test(tag), `${tag} in ${where}`);
    for (const [, key, value] of attributes.matchAll(/ ([a-z-]+)="([^"]*)"/g)) {
      assert.ok(!/^on|^(?:srcset|srcdoc|action|formaction|ping|target|download|poster|data|xlink|lowsrc|dynsrc)/.test(key), `${key} in ${where}`);
      if (key === 'href') assert.match(value, /^(?:https?|mailto):/, where);
      if (key === 'src') assert.match(value, /^(?:data:image\/|https?:|\/\/)/, where);
    }
    return '';
  });
  assert.ok(!/[<>]/.test(rest), `${rest} in ${where}`);
}

test('nothing dangerous in an email gets through', () => {
  for (const source of NASTY) {
    checkClean(cleanHtml(source).html, source);
    checkClean(cleanHtml(source, { far: true }).html, source);
    for (const other of NASTY) checkClean(cleanHtml(`${source}<p>${other}`).html, `${source} + ${other}`);
  }
  // Also cut and mixed at any place.
  let seed = 7;
  const random = (most) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % most; };
  const all = NASTY.join('');
  for (let i = 0; i < 20_000; i += 1) {
    let text = '';
    for (let part = 0; part < 4; part += 1) { const at = random(all.length); text += all.slice(at, at + random(40)); }
    checkClean(cleanHtml(text, { far: i % 2 === 0 }).html, text);
  }
});

test('an email keeps its look, its links and the text around unknown tags', () => {
  const { html, far } = cleanHtml('<center><table width="600" bgcolor="#eee"><tr><td align=right style="color:red">Hi <o:p>you</o:p> &amp; me, 3 < 4</td></tr></table></center><a href="https://shop.example/?a=1&amp;b=2">Shop</a><br/>');
  assert.equal(html, '<center><table width="600" bgcolor="#eee"><tr><td align="right" style="color:red">Hi you &amp; me, 3 &lt; 4</td></tr></table></center><a href="https://shop.example/?a=1&amp;b=2" title="https://shop.example/?a=1&amp;b=2">Shop</a><br>');
  assert.equal(far, false);
  assert.equal(cleanHtml('<html dir="rtl"><head><title>x</title></head><body bgcolor="#112233" text="white"><p>مرحبا</p></body></html>').html,
    '<div dir="rtl"><div style="color: white; background-color: #112233; "><p>مرحبا</p></div></div>');
  assert.equal(textToHtml('Look: https://a.example/x_(y). <b>'), 'Look: <a href="https://a.example/x_(y)" title="https://a.example/x_(y)">https://a.example/x_(y)</a>. &lt;b&gt;');
});

test('pictures from the internet are left out until the user asks, and trackers always', () => {
  const source = '<img src="https://a.example/logo.png" alt="Logo"><img src="https://t.example/open.gif" width="1" height="1"><td background="//a.example/b.png"><img src="cid:one"><img src="data:image/svg+xml;base64,AAAA">';
  const own = (id) => (id === 'one' ? 'data:image/png;base64,AAAA' : '');
  const hidden = cleanHtml(source, { own });
  assert.equal(hidden.far, true);
  assert.ok(!hidden.html.includes('a.example') && hidden.html.includes('alt="Logo"') && hidden.html.includes('data:image/png;base64,AAAA'));
  assert.ok(!hidden.html.includes('svg'));
  const shown = cleanHtml(source, { own, far: true }).html;
  assert.ok(shown.includes('https://a.example/logo.png') && shown.includes('background="//a.example/b.png"'));
  assert.ok(!shown.includes('t.example'));
  assert.equal(cleanHtml('<div style="background:url(https://a.example/x)">').far, true);
  assert.equal(cleanHtml('<style>@import "https://a.example/x.css"</style>').far, true);
  assert.equal(cleanHtml('<p>https://a.example</p>').far, false);
});

test('a huge or broken email does not hold up the app', () => {
  const started = Date.now();
  for (const text of ['<a b="'.repeat(300_000), '<'.repeat(2_000_000), `<a ${'x '.repeat(900_000)}`, '<style>'.repeat(250_000), '<!--'.repeat(500_000), '&#'.repeat(900_000), `<p style="${'url('.repeat(400_000)}">`, `<img src="data:image/png;base64,${'A'.repeat(1_900_000)}!">`,
    `<style>a{b:url(${' '.repeat(1_900_000)}</style>`, `<p style="${`url(${' '.repeat(2000)}`.repeat(900)}">`, `<p style="${`url("${' '.repeat(2000)}`.repeat(900)}">`]) cleanHtml(text);
  textToHtml(`https://a.example/${'.('.repeat(900_000)}`);
  textToHtml(`https://a.example/${'a'.repeat(900_000)}(${'.'.repeat(900_000)}`);
  textToHtml(`https://a.example/${'a'.repeat(900_000)}${')'.repeat(900_000)}`);
  readFrom('<'.repeat(1_000_000));
  cleanLine('=?utf-8?q?'.repeat(100_000));
  assert.ok(Date.now() - started < 5_000, `${Date.now() - started} ms`);
});

test('the page of an email can do nothing: no scripts, no internet, no forms', () => {
  const rules = rulesFor()['Content-Security-Policy'];
  assert.match(rules, /default-src 'none'/);
  assert.match(rules, /img-src data:;/);
  assert.match(rules, /sandbox allow-popups$/);
  assert.ok(!/script-src|connect-src|https/.test(rules));
  assert.match(rulesFor({ far: true })['Content-Security-Policy'], /img-src data: https: http:;/);
  const email = { texts: [{ kind: 'text', source: 'a <b>' }], pictures: new Map() };
  assert.ok(!pageOf(email).html.includes('filter: blur'));
  const blurred = pageOf(email, { blur: 'strong' }).html;
  assert.match(blurred, /<style>@layer \{ html \{.*blur\(10px\) !important/, 'first, and in a layer without a name');
  assert.ok(blurred.indexOf('@layer') < blurred.indexOf('<body'));
});

test('reading an email: the best form of the text, its own pictures and the names of its files', async () => {
  const part = (mimeType, data, more = {}) => ({ mimeType, body: { data: b64(data), size: data.length }, headers: [], ...more });
  const header = (name, value) => ({ name, value });
  const email = await readEmail({
    mimeType: 'multipart/mixed', parts: [
      { mimeType: 'multipart/related', parts: [
        { mimeType: 'multipart/alternative', parts: [part('text/plain', 'plain'), { mimeType: 'text/html', headers: [], body: { attachmentId: 'big' } }] },
        part('image/png', 'png', { filename: 'logo.png', headers: [header('Content-ID', '<logo@x>')] }),
        part('image/png', 'png', { filename: 'photo.png', headers: [header('Content-ID', '<other>')] }),
      ] },
      part('application/pdf', 'pdf', { filename: 'Plan \u202efdp.exe' }),
      part('text/plain', 'notes', { filename: 'notes.txt', headers: [header('Content-Disposition', 'attachment')] }),
      { mimeType: 'message/rfc822', headers: [], parts: [part('text/plain', 'other')] },
    ],
  }, async (id) => (id === 'big' ? b64('<p>html <img src="cid:logo@x"></p>') : ''));
  assert.deepEqual(email.texts, [{ kind: 'html', source: '<p>html <img src="cid:logo@x"></p>' }]);
  assert.deepEqual(email.files.map(({ name, size, here }) => [name, size, here]), [['Plan fdp.exe', 3, true], ['notes.txt', 5, true], ['Attached email.eml', 0, false], ['photo.png', 3, true]]);
  assert.match(pageOf(email).html, /<p>html <img src="data:image\/png;base64,cG5n"><\/p>/);

  const old = await readEmail({ mimeType: 'text/plain', headers: [header('Content-Type', 'text/plain; charset="windows-1256"')], body: { data: Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]).toString('base64url') } });
  assert.equal(old.texts[0].source, 'مرحبا');
  const none = await readEmail({});
  assert.match(pageOf(none).html, /This email has no text/);
});

// --- The files of an email -------------------------------------------------------------------

const attached = (filename, id, size, mimeType = 'application/pdf') => ({ mimeType, filename, headers: [{ name: 'Content-Disposition', value: 'attachment' }], body: { attachmentId: id, size } });
const withFiles = (...files) => ({ mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/plain', headers: [], body: { data: b64('See the files') } }, ...files] });

test('a file of an email opens as a copy for reading, and can go to Downloads', async (t) => {
  const { google, mail, pc, files, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  const plan = crypto.randomBytes(300_000);
  google.add('one@example.com', { id: 'a1', from: 'Lina <lina@example.com>', subject: 'Files', at: NOW, big: { p1: plan.toString('base64url'), p2: b64('MZ'), p3: '' },
    payload: withFiles(attached('خطة Plan.pdf', 'p1', plan.length), attached('setup.exe', 'p2', 2), attached('empty.txt', 'p3', 9), { mimeType: 'message/rfc822', headers: [], body: { size: 0 } }) });
  await begin();
  await mail.openEmail('gmail', 'a1');
  const list = () => mail.view.open.files;
  assert.deepEqual(list().map(({ name, end, size, here, opens }) => [name, end, size, here, opens]), [['خطة Plan', '.pdf', '293 KB', true, true], ['setup', '.exe', '2 bytes', true, false], ['empty', '.txt', '9 bytes', true, true], ['Attached email', '.eml', '', false, false]]);
  assert.ok(!google.asked.some(({ path: asked }) => asked.includes('attachments')), 'nothing is loaded before the user asks');

  const opening = mail.useFile(0, false);
  assert.equal(list()[0].loading, true);
  assert.deepEqual(await mail.useFile(0, false), {}, 'a second click does nothing');
  assert.deepEqual(await opening, {});
  assert.deepEqual([list()[0].loading, pc.programs.length], [false, 1]);
  const [copy] = pc.programs;
  assert.equal(path.basename(copy), 'خطة Plan.pdf');
  assert.ok(copy.startsWith(pc.temp) && fs.readFileSync(copy).equals(plan));
  assert.throws(() => fs.writeFileSync(copy, 'x'), 'only for reading');
  if (process.platform === 'win32') assert.match(fs.readFileSync(`${copy}:Zone.Identifier`, 'utf8'), /ZoneId=3/, 'Windows knows that it comes from the internet');
  assert.equal(fs.existsSync(pc.downloads), false);

  assert.deepEqual(await mail.useFile(0, true), {});
  const kept = path.join(pc.downloads, 'خطة Plan.pdf');
  assert.ok(fs.readFileSync(kept).equals(plan));
  assert.equal(list()[0].saved, 'Downloads');
  if (process.platform === 'win32') assert.match(fs.readFileSync(`${kept}:Zone.Identifier`, 'utf8'), /ZoneId=3/);
  await mail.useFile(0, true);
  assert.deepEqual([pc.shown, fs.readdirSync(pc.downloads).length], [[kept], 1], 'then it is shown, not saved again');
  fs.rmSync(kept);
  await mail.useFile(0, true);
  assert.equal(fs.existsSync(kept), true, 'saved again if it is gone');

  // A program is saved, never started.
  await mail.useFile(1, false);
  assert.equal(pc.programs.length, 1);
  assert.equal(fs.readFileSync(path.join(pc.downloads, 'setup.exe'), 'utf8'), 'MZ');
  assert.match((await mail.useFile(2, false)).error, /could not be loaded/);
  for (const number of [3, 4, -1, NaN]) assert.deepEqual(await mail.useFile(number, false), {});
  const other = new MailFiles({ temp: pc.temp, downloads: () => pc.downloads, openPath: async () => 'No program', showItem: () => {} });
  await assert.rejects(other.open('a.pdf', plan), ({ shown }) => /Windows could not open this file/.test(shown));
  await assert.rejects(other.open('a.exe', plan), ({ shown }) => /Save this file/.test(shown));

  // Another folder from Settings counts from the next file on.
  pc.downloads = path.join(path.dirname(pc.downloads), 'My files');
  await mail.useFile(1, true);
  assert.deepEqual([list()[1].saved, fs.existsSync(pc.downloads)], ['Downloads', false], 'it is shown where it is');
  await mail.openEmail('gmail', 'a1');
  await mail.useFile(1, true);
  assert.deepEqual([list()[1].saved, fs.readdirSync(pc.downloads)], ['My files', ['setup.exe']]);
  pc.downloads = path.join(kept, 'inside a file');
  assert.match((await mail.useFile(0, true)).error, /could not be saved in inside a file\. You can choose another folder in Settings/);

  files.clean(DAY);
  assert.equal(fs.existsSync(copy), true, 'a new copy stays while the app runs');
  files.clean();
  assert.deepEqual(fs.readdirSync(pc.temp), []);
  assert.equal(fs.existsSync(kept), true, 'what was saved stays');
});

test('a file does not open any more after the email was closed or the app was locked', async (t) => {
  const { google, mail, pc, begin } = await setUp(t, { accounts: { gmail: 'one@example.com' } });
  google.add('one@example.com', { id: 'a1', from: 'Lina <lina@example.com>', subject: 'Files', at: NOW, big: { p1: b64('plan'), p2: b64('list') }, payload: withFiles(attached('plan.pdf', 'p1', 4), attached('list.csv', 'p2', 4)) });
  await begin();
  await mail.openEmail('gmail', 'a1');
  let free;
  google.hold = (asked) => (asked.includes('/attachments/') ? new Promise((resolve) => { free = resolve; }) : null);
  const opening = mail.useFile(0, false);
  await until(() => free, 'the question');
  mail.closeEmail();
  free();
  assert.deepEqual(await opening, {});
  assert.deepEqual([pc.programs, fs.existsSync(pc.temp)], [[], false]);

  google.hold = null;
  await mail.openEmail('gmail', 'a1');
  google.trouble = (asked) => (asked.includes('/attachments/') ? { status: 503 } : null);
  assert.match((await mail.useFile(1, true)).error, /could not be loaded/);
  assert.deepEqual(mail.view.open.files.map(({ loading, saved }) => [loading, saved]), [[false, ''], [false, '']]);
  google.trouble = null;
  assert.deepEqual(await mail.useFile(1, true), {});
  assert.equal(fs.readFileSync(path.join(pc.downloads, 'list.csv'), 'utf8'), 'list');
});

test('the name of a file cannot leave its folder or hide what it is', async () => {
  for (const [name, safe] of [['..\\..\\Startup\\x.bat', '_.._Startup_x.bat'], ['../../x.pdf', '_.._x.pdf'], ['C:\\Windows\\a.pdf', 'C_Windows_a.pdf'], ['plan.pdf:hidden.exe', 'plan.pdf_hidden.exe'], ['report.exe. . ', 'report.exe'],
    ['con.pdf', '_con.pdf'], ['LPT1.txt.pdf', '_LPT1.txt.pdf'], ['', 'File'], ['...', 'File'], ['.pdf', 'pdf'], ['a?b*c|d"e.png', 'a_b_c_d_e.png'], ['تقرير.docx', 'تقرير.docx']]) assert.equal(safeName(name), safe, name);
  const long = safeName(`${'long name '.repeat(40)}.pdf`);
  assert.ok(long.length < 140 && long.endsWith('.pdf'));
  for (const name of ['a.pdf', 'A.PDF', 'b.docx', 'c.jpeg', 'd.zip']) assert.equal(canOpen(name), true, name);
  for (const name of ['a.exe', 'a.pdf.exe', 'a.pdf:b.js', 'a.js', 'a.lnk', 'a.html', 'a.svg', 'a.docm', 'a.xlsm', 'a.msi', 'a.scr', 'a.hta', 'a.iso', 'a.one', 'a.url', 'a.eml', 'pdf', 'a.exe. .', '']) assert.equal(canOpen(name), false, name);

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-names-'));
  const files = new MailFiles({ temp: path.join(folder, 'copies'), downloads: () => path.join(folder, 'Downloads'), openPath: async () => '', showItem: () => {} });
  const saved = await Promise.all([1, 2, 3].map((one) => files.save('..\\Plan.pdf', Buffer.from(String(one)))));
  assert.deepEqual(saved.map((file) => path.basename(file)).sort(), ['_Plan (2).pdf', '_Plan (3).pdf', '_Plan.pdf'], 'never over another file');
  assert.ok(saved.every((file) => path.dirname(file) === path.join(folder, 'Downloads')));
  assert.deepEqual(new Set(saved.map((file) => fs.readFileSync(file, 'utf8'))), new Set(['1', '2', '3']));
});

test('names and subjects cannot pretend to be something else', () => {
  assert.deepEqual(readFrom('"Bank" <x@evil.example>'), { from: 'Bank', address: 'x@evil.example' });
  assert.deepEqual(readFrom(''), { from: 'Unknown sender', address: '' });
  assert.equal(cleanLine('invoice\u202egpj.exe\r\nX'), 'invoice gpj.exe X');
  assert.equal(cleanLine('=?ISO-2022-JP?B?GyRCRnxLXBsoQg==?='), '日本');
  assert.equal(cleanLine('x'.repeat(1000)).length, 300);
});

test('the scripts of the window fit together: every name once, and every part of the page is there', () => {
  const folder = path.join(__dirname, '..', 'src', 'shell');
  const html = fs.readFileSync(path.join(folder, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="([\w.]+)">/g)].map(([, name]) => fs.readFileSync(path.join(folder, name), 'utf8'));
  // They share one page, so together they must be a program without a name that is there twice.
  assert.doesNotThrow(() => new vm.Script(scripts.map((text) => text.replace("'use strict';", '')).join('\n')));
  const ids = new Set([...html.matchAll(/ id="([\w-]+)"/g)].map(([, id]) => id));
  for (const [, id] of scripts.join('\n').matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(id), id);
  const offered = fs.readFileSync(path.join(folder, 'preload.js'), 'utf8');
  for (const [, name] of scripts.join('\n').matchAll(/\bapp\.(\w+)\(/g)) assert.match(offered, new RegExp(`^  ${name}: `, 'm'), name);
  const main = fs.readFileSync(path.join(folder, '..', 'main.js'), 'utf8');
  for (const [, channel] of offered.matchAll(/invoke\('([\w:-]+)'/g)) assert.ok(main.includes(`'${channel}'`), channel);
});

test('the app ID goes into a build, and nowhere else', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-build-'));
  fs.mkdirSync(path.join(folder, 'src'));
  const file = path.join(folder, 'from-google.json');
  assert.equal(addGoogleApp(folder, file), false, 'a build without it also works');
  fs.writeFileSync(file, '{"web":{}}');
  assert.throws(() => addGoogleApp(folder, file), /Desktop app/);
  fs.writeFileSync(file, JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com', client_secret: 's', project_id: 'private' } }));
  assert.equal(addGoogleApp(folder, file), true);
  const text = fs.readFileSync(path.join(folder, 'src', 'google-app.json'), 'utf8');
  assert.deepEqual(readClient(text), { id: '1-a.apps.googleusercontent.com', secret: 's' });
  assert.ok(!text.includes('private'));
});

test('no app ID, no secret and no key is in the project', () => {
  const root = path.join(__dirname, '..');
  const { execFileSync } = require('node:child_process');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(!files.some((file) => /google-app\.json$/.test(file)));
  for (const file of files.filter((name) => /\.(?:js|json|html|md|css)$/.test(name) && fs.existsSync(path.join(root, name)))) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(!/\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com|GOCSPX-[\w-]{10,}|1\/\/0[\w-]{20,}/.test(text), file);
  }
});
