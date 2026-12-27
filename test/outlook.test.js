'use strict';
// Outlook, which is a web page like the chat apps but signs in on a page of Microsoft: the
// app's main file with a stand-in for Electron, and what the app puts in the page. In plain
// Node, and nothing is opened. Run: node --test test/outlook.test.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { electron: { ipcMain }, fromPartition, handlers, opened, views } = require('./fake-electron');

const SHELL = pathToFileURL(path.join(__dirname, '..', 'src', 'shell', 'index.html')).href;
const OUTLOOK = 'https://outlook.office.com/mail/';
const MICROSOFT = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
let main;

const call = (channel, ...args) => handlers.get(`shell:${channel}`)({ sender: main.win.webContents, senderFrame: { url: SHELL } }, ...args);
const state = () => call('get');
const outlook = async (id = 'outlook') => (await state()).outlooks.find((account) => account.id === id);
const pageOf = (id) => views.findLast(({ webPreferences, webContents }) => webPreferences.partition === `persist:${id}` && !webContents.closed);
// The page wants to go to an address. Returns whether it may.
function goes(id, url, event = 'will-navigate') {
  let stopped = false;
  const { webContents } = pageOf(id);
  webContents.emit(event, { url, isMainFrame: true, preventDefault: () => { stopped = true; } });
  if (!stopped) webContents.emit('did-navigate', {}, url, 200);
  return !stopped;
}
function start(id, address) {
  const event = { sender: pageOf(id).webContents };
  ipcMain.emit('chat:start', event, address);
  return event.returnValue;
}
const report = (id, more) => ipcMain.emit('chat:report', { sender: pageOf(id).webContents }, { state: 'ready', unread: 0, uncounted: false, ...more });
async function add(kind, name = '') {
  await call('open-settings');
  return call('add-account', kind, name);
}

before(async () => {
  main = require('../src/main');
  while (!main.win) await new Promise((resolve) => { setTimeout(resolve, 20); });
  await call('setup', 'sample-pass-1');
});
after(() => { setTimeout(() => process.exit(), 200).unref(); }); // the app itself never ends

test('without an Outlook account there is no page of it', async () => {
  assert.deepEqual((await state()).outlooks, []);
  assert.ok(!views.some(({ webPreferences }) => webPreferences.partition?.includes('outlook')));
});

test('adding one opens its own page, with its own sign-in, and leaves the chat accounts alone', async () => {
  assert.deepEqual(await add('outlook', 'Work'), {});
  const now = await state();
  assert.deepEqual([now.phase, now.current, now.address], ['open', 'outlook', '']);
  assert.deepEqual(now.accounts.map(({ id }) => id), ['whatsapp', 'telegram']);
  assert.deepEqual(now.outlooks.map(({ id, name, app, full }) => [id, name, app, full]), [['outlook', 'Work', 'outlook', 'Work (Outlook)']]);
  assert.equal(now.mail, null, 'it is not one of the Gmail accounts');
  const { webContents, webPreferences, visible, bounds } = pageOf('outlook');
  assert.equal(webContents.url, OUTLOOK);
  assert.deepEqual([webPreferences.sandbox, webPreferences.contextIsolation, webPreferences.nodeIntegration], [true, true, false]);
  assert.equal(visible, true);
  assert.equal(bounds.y, 64);
});

test('before the sign-in, no other page opens inside the app', () => {
  const others = ['https://sts.example.com/adfs/ls', 'https://login.microsoftonline.com.evil.example/', 'https://outlook.office.com.evil.example/mail/',
    'http://outlook.office.com/mail/', 'http://login.microsoftonline.com/'];
  for (const url of others) {
    for (const event of ['will-navigate', 'will-redirect']) assert.equal(goes('outlook', url, event), false, url);
  }
  assert.deepEqual(opened.splice(0), others, 'they open in the normal browser, once');
});

test('the sign-in: the window shows the address of every page that is not Outlook', async () => {
  assert.equal(goes('outlook', MICROSOFT, 'will-redirect'), true);
  assert.equal((await state()).address, 'login.microsoftonline.com');
  assert.equal((await outlook()).state, 'signin');
  assert.deepEqual([pageOf('outlook').bounds.y, pageOf('outlook').bounds.height], [124, 676], 'below the line with the address');

  assert.equal(goes('outlook', 'https://sts.example.com/adfs/ls'), true, 'the page of the organization');
  assert.equal((await state()).address, 'sts.example.com');
  assert.equal(goes('outlook', 'http://sts.example.com/adfs/ls'), false, 'not without encryption');
  assert.equal(goes('outlook', 'file:///C:/Windows/win.ini'), false);
  assert.equal((await state()).address, 'sts.example.com');
  const long = `https://login.microsoftonline.com.${'a'.repeat(50)}.evil.example/`;
  assert.equal(goes('outlook', long), true);
  assert.match((await state()).address, /^….+\.evil\.example$/, 'the end of a long address is what counts');

  await call('show', 'home');
  assert.equal((await state()).address, '', 'only above the page itself');
  await call('show', 'outlook');
  assert.equal(goes('outlook', MICROSOFT), true);
  assert.equal(goes('outlook', 'https://outlook.cloud.microsoft/mail/', 'will-redirect'), true);
  assert.equal((await state()).address, '');
  assert.equal(pageOf('outlook').bounds.y, 64);
  opened.length = 0;
  assert.equal(goes('outlook', 'https://sts.example.com/adfs/ls'), false, 'after the sign-in, no longer');
  assert.deepEqual(opened.splice(0), ['https://sts.example.com/adfs/ls']);
});

test('the app changes nothing on a sign-in page, and it gets no permissions', () => {
  for (const url of [MICROSOFT, 'https://sts.example.com/', 'https://outlook.office.com.evil.example/', 'about:blank']) assert.equal(start('outlook', url), null, url);
  for (const url of [OUTLOOK, 'https://outlook.cloud.microsoft/mail/inbox', 'https://outlook.office365.com/calendar/']) {
    const { name, css, signs, privacy } = start('outlook', url);
    assert.equal(name, 'Outlook');
    assert.match(css, /data-wl-clear/);
    assert.deepEqual([signs.news, signs.countInFolders, typeof privacy.blur], [true, true, 'boolean']);
  }
  assert.ok(start('whatsapp', 'https://web.whatsapp.com/').css, 'the chat apps are as before');

  const own = fromPartition('persist:outlook');
  const asks = (requestingUrl, permission) => {
    let answer;
    own.permission(pageOf('outlook').webContents, permission, (yes) => { answer = yes; }, { requestingUrl });
    return answer;
  };
  assert.deepEqual([asks(OUTLOOK, 'notifications'), asks('https://outlook.cloud.microsoft/mail/', 'notifications'), asks(OUTLOOK, 'geolocation')], [true, true, false]);
  assert.deepEqual([asks(MICROSOFT, 'notifications'), asks('https://sts.example.com/', 'media')], [false, false]);
  assert.deepEqual(['https://outlook.cloud.microsoft', 'https://login.microsoftonline.com', ''].map((origin) => own.permissionCheck(null, 'notifications', origin)), [true, false, false]);
});

test('links in emails open in the normal browser, also those of Outlook itself', () => {
  const { webContents } = pageOf('outlook');
  const links = ['https://example.com/', 'https://outlook.office.com/bookwithme/user/x'];
  for (const url of [...links, 'about:blank', 'file:///C:/Windows/notepad.exe']) assert.deepEqual(webContents.openWindow({ url }), { action: 'deny' });
  assert.deepEqual(opened.splice(0), links);
});

test('Home gets a number, "something new", or that there is no number', async () => {
  const look = async (more) => {
    report('outlook', more);
    const { unread, uncounted = false, state: now } = await outlook();
    return [now, unread, uncounted];
  };
  assert.deepEqual(await look({ unread: 4 }), ['ready', 4, false]);
  assert.deepEqual(await look({ unread: null, uncounted: true }), ['ready', null, true]);
  assert.deepEqual(await look({ unread: 0, uncounted: true }), ['ready', 0, true]);
  assert.deepEqual(await look({ unread: '<b>7</b>', uncounted: 'yes' }), ['ready', 0, false], 'it is only a web page');
  report('outlook', { unread: 4 });
});

test('Mark as read and sending are for the chat apps', async () => {
  await call('show', 'home');
  assert.match((await call('mark-read', ['outlook'])).error, /no unread chats/);
  await call('show', 'send');
  assert.match((await call('list-chats', 'outlook')).error, /send screen/);
  await call('show', 'home');
});

test('locking hides the page and everything about it', async () => {
  await call('show', 'outlook');
  goes('outlook', MICROSOFT, 'will-redirect');
  await call('lock');
  const now = await state();
  assert.deepEqual([now.phase, now.outlooks, now.address], ['locked', [], '']);
  assert.equal(pageOf('outlook').visible, false);
  assert.equal(start('outlook', OUTLOOK).privacy.private, true);
  await call('unlock', 'sample-pass-1');
  goes('outlook', OUTLOOK, 'will-redirect');
  report('outlook');
});

test('Cancel on a sign-in page: an account that was used stays, a new one goes away', async () => {
  await call('show', 'outlook');
  assert.deepEqual(await call('cancel-sign-in'), {}, 'nothing to cancel');
  assert.equal((await state()).current, 'outlook');

  goes('outlook', MICROSOFT, 'will-redirect');
  const page = pageOf('outlook').webContents;
  page.url = MICROSOFT;
  assert.deepEqual(await call('cancel-sign-in'), {});
  assert.equal((await state()).current, 'home');
  assert.equal(page.url, OUTLOOK, 'what was typed is gone');
  assert.ok(await outlook());

  await add('outlook', 'Second');
  goes('outlook-2', MICROSOFT, 'will-redirect');
  const { cleared } = fromPartition('persist:outlook-2');
  assert.deepEqual(await call('cancel-sign-in'), {});
  assert.deepEqual([(await state()).current, await outlook('outlook-2'), pageOf('outlook-2')], ['home', undefined, undefined]);
  assert.ok(fromPartition('persist:outlook-2').cleared > cleared);
  assert.ok(await outlook(), 'the other one stays');
});

test('five accounts, and one chat account always stays', async () => {
  for (const name of ['B', 'C', 'D', 'E']) assert.deepEqual(await add('outlook', name), {});
  assert.match((await add('outlook', 'F')).error, /five accounts/);
  assert.equal((await state()).outlooks.length, 5);
  assert.deepEqual(await call('remove-account', 'telegram'), {});
  assert.match((await call('remove-account', 'whatsapp')).error, /last chat account/);
  for (const id of ['outlook-2', 'outlook-3', 'outlook-4', 'outlook-5', 'outlook']) assert.deepEqual(await call('remove-account', id), {}, id);
  const now = await state();
  assert.deepEqual([now.outlooks, now.accounts.map(({ id }) => id)], [[], ['whatsapp']]);
});

// --- What the app puts in the page --------------------------------------------------

const SIGNS = {
  ready: '#LeftRail', countInFolders: true, news: true,
  tone: { file: '/sounds/notifications/[^?#]+\\.mp3', sure: true, mixed: true },
};

// The page of Outlook, with only the parts that the app uses. folders: [name, chosen, texts]
function openPage({ signs = SIGNS, sound = 'own', quiet = false, address = OUTLOOK } = {}) {
  const page = { sent: [], shown: [], started: [], now: 10_000, later: [], folders: [], looks: null, css: 0 };
  const channels = {};
  const privacy = { blur: false, strength: 'normal', away: true, working: false, private: false, quiet, sound, account: 'Work' };
  const window = {
    addEventListener() {}, console, performance: { now: () => page.now }, DOMException, Event, EventTarget,
    location: new URL(address), PushManager: class {},
    setInterval: (look, _ms, ...args) => { page.looks = () => look(...args); },
    setTimeout: (action) => page.later.push(action),
    Document: class { get hidden() { return false; } get visibilityState() { return 'visible'; } hasFocus() { return true; } },
    HTMLMediaElement: class { play() {} pause() {} },
    Navigator: class {},
    AudioBufferSourceNode: class {
      constructor(duration, loop = false) { Object.assign(this, { buffer: { duration }, loop, heard: true }); }
      disconnect() { this.heard = false; }
      start(...when) { page.started.push([this.heard, ...when]); }
    },
    Notification: class extends EventTarget {
      constructor(title, options) { super(); page.shown.push({ title, ...options }); page.last = this; }
      close() {}
    },
  };
  window.HTMLVideoElement = class extends window.HTMLMediaElement {};
  window.window = window;
  const folder = ([name, chosen, texts]) => ({
    getAttribute: (key) => ({ 'data-folder-name': name, 'aria-selected': String(chosen) })[key],
    querySelectorAll: () => texts.map((textContent) => ({ textContent, children: [] })),
  });
  window.document = Object.assign(new window.Document(), {
    documentElement: { toggleAttribute() {}, setAttribute() {} }, dispatchEvent() {}, title: '',
    querySelector: (selector) => (selector === '#LeftRail' ? {} : null),
    querySelectorAll: () => page.folders.map(folder),
  });
  window.require = () => ({
    contextBridge: { executeInMainWorld: ({ func, args }) => func(...args) },
    ipcRenderer: {
      sendSync: (...message) => { page.asked = message; return signs && { name: 'Outlook', css: '', signs, privacy }; },
      send: (...message) => page.sent.push(message),
      on: (channel, action) => { channels[channel] = action; },
    },
    webFrame: { insertCSS() { page.css += 1; } },
  });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'chat-preload.js'), 'utf8'), window);
  page.window = window;
  page.set = (change) => channels.privacy(null, { ...Object.assign(privacy, change) });
  page.wait = () => { for (const action of page.later.splice(0)) action(); };
  page.look = (times = 1) => { for (let i = 0; i < times; i += 1) page.looks(); return { ...page.sent.findLast(([channel]) => channel === 'chat:report')[1] }; };
  page.badge = (...count) => new window.Navigator().setAppBadge(...count);
  return page;
}

test('on a sign-in page the page is left as it is', () => {
  const page = openPage({ signs: null, address: MICROSOFT });
  assert.deepEqual(page.asked, ['chat:start', MICROSOFT]);
  assert.deepEqual([page.css, page.looks, page.sent], [0, null, []]);
  assert.ok(page.window.PushManager);
  assert.equal(page.window.Navigator.prototype.setAppBadge, undefined);
});

test('a new email: Outlook marks the icon, and the app shows a notification without a name', () => {
  const page = openPage();
  assert.equal('PushManager' in page.window, false, 'Outlook does not offer notifications that cannot work');
  page.badge();
  page.badge();
  assert.equal(page.shown.length, 0);
  page.wait();
  assert.deepEqual(page.shown.splice(0), [{ title: 'Outlook (Work)', body: 'New email', silent: true }], 'one for emails that come together');
  page.last.dispatchEvent(new Event('click'));
  assert.deepEqual(page.sent, [['chat:activate']]);

  page.set({ quiet: true });
  page.badge();
  page.wait();
  assert.equal(page.shown.length, 0, 'an account without notifications');
  page.set({ quiet: false });
  page.badge(3);
  page.wait();
  assert.equal(page.shown.length, 0, 'a number is not a new email');
});

test('for an email with a rule Outlook has a notification of its own, and one is enough', () => {
  const page = openPage();
  new page.window.Notification('Sara', { body: 'Report' });
  page.badge();
  page.wait();
  assert.deepEqual(page.shown.map(({ title }) => title), ['Sara (Work)']);
  page.set({ private: true });
  new page.window.Notification('Sara', { body: 'Report' });
  assert.deepEqual([page.shown[1].title, page.shown[1].body], ['Outlook (Work)', 'New email'], 'no name while hidden');
});

test('the number is the one next to the Inbox, in every language', () => {
  const page = openPage();
  page.folders = [['favoriten', false, []], ['posteingang', true, ['Posteingang', '12', 'ungelesen']], ['entwürfe', false, ['Entwürfe', '[3]']]];
  assert.deepEqual(page.look(3), { state: 'ready', unread: 12, uncounted: false });
  page.window.location = new URL(`${OUTLOOK}drafts`);
  page.folders[1][1] = false;
  page.folders[2][1] = true;
  page.folders[1][2] = ['Posteingang'];
  assert.deepEqual(page.look(5), { state: 'ready', unread: 0, uncounted: false }, 'still the Inbox, in another folder');
  page.folders[1][2] = ['Posteingang', '2'];
  assert.equal(page.look().unread, 2);
});

test('a folder that is chosen for only a moment is not the Inbox', () => {
  const page = openPage();
  page.folders = [['inbox', false, ['Inbox', '4']], ['archive', true, ['Archive', '9']]]; // the address is still that of the Inbox
  assert.equal(page.look(2).unread, 4);
  page.window.location = new URL(`${OUTLOOK}archive`);
  assert.equal(page.look(5).unread, 4);
});

test('without the list of folders: no number, only that something is new', async () => {
  const page = openPage();
  assert.deepEqual(page.look(), { state: 'ready', unread: 0, uncounted: true });
  await page.badge();
  assert.deepEqual(page.look(), { state: 'ready', unread: null, uncounted: true });
  await new page.window.Navigator().clearAppBadge();
  assert.deepEqual(page.look(), { state: 'ready', unread: 0, uncounted: true });
});

test('the sound of Outlook: its own, muted, or the one of the app', () => {
  const page = openPage();
  const tones = () => page.sent.filter(([channel]) => channel === 'chat:tone').length;
  const play = (...sound) => { new page.window.AudioBufferSourceNode(...sound).start(0); return page.started.pop(); };
  assert.deepEqual(play(1), [true, 0]);
  page.set({ sound: 'none' });
  assert.deepEqual([play(1), tones()], [[false, 0], 0], 'the page goes on as if it was heard');
  page.set({ sound: 'app' });
  assert.deepEqual([play(1), tones()], [[false, 0], 1]);
  assert.deepEqual([play(60), play(1, true), tones()], [[true, 0], [true, 0], 1], 'other sounds stay');
});
