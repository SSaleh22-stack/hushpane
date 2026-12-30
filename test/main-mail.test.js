'use strict';
// The app's main file with Gmail accounts, in plain Node with stand-ins for Electron and
// for Google. No window is opened. Run: node --test test/main-mail.test.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { FakeGoogle } = require('./fake-google');
const { dialog, electron: { ipcMain }, folder, fromPartition, handlers, links, notifications, opened, programs, schemes, views } = require('./fake-electron');

const PASSWORD = 'sample-pass-1';
const SHELL = pathToFileURL(path.join(__dirname, '..', 'src', 'shell', 'index.html')).href;
const NOW = Date.now();
const MINUTE = 60_000;
const google = new FakeGoogle();
let main;

// Like the app's own page does it.
const call = (channel, ...args) => handlers.get(`shell:${channel}`)({ sender: main.win.webContents, senderFrame: { url: SHELL } }, ...args);
const state = () => call('get');
async function until(check, what = 'it') {
  for (let i = 0; i < 300; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  assert.fail(`Waited too long for ${what}`);
}
async function look() {
  main.mail.look(true);
  await new Promise((resolve) => { setTimeout(resolve, 80); });
}
async function signIn(address, name = '', again = null) {
  const before = opened.length;
  const waiting = call('connect-mail', name, again);
  await until(() => opened.length > before, 'the browser');
  await google.allow(opened.at(-1), address);
  return waiting;
}
const mailPages = () => views.filter(({ webPreferences }) => webPreferences.session === fromPartition('mail-page'));
const page = () => mailPages().findLast(({ webContents }) => !webContents.closed);
const ask = (url, resourceType) => { let answer; fromPartition('mail-page').beforeRequest({ url, resourceType }, ({ cancel }) => { answer = !cancel; }); return answer; };

before(async () => {
  await google.start();
  process.env.WHATSLOCK_TEST_GOOGLE = google.address;
  google.add('one@example.com', { id: 'a1', from: 'Sara <sara@example.com>', subject: 'Dinner', text: 'At seven. https://example.com/menu', at: NOW - 2 * MINUTE });
  google.add('one@example.com', { id: 'a2', from: 'Shop <shop@example.com>', subject: 'Sale', at: NOW - 3 * MINUTE,
    payload: { mimeType: 'text/html', body: { data: Buffer.from('<p>Big <img src="https://shop.example/x.png"><script>alert(1)</script></p>').toString('base64url') } } });
  google.add('two@example.com', { id: 'b1', from: 'Rami <rami@example.com>', subject: 'Report', at: NOW - MINUTE });
  main = require('../src/main');
  await until(() => main.win, 'the start');
});
after(() => {
  google.stop();
  setTimeout(() => process.exit(), 200).unref(); // the app itself never ends
});

test('before the password, there is no Gmail', async () => {
  assert.equal((await state()).phase, 'setup');
  assert.match((await call('connect-mail', '', null)).error, /Unlock/);
  assert.equal(opened.length, 0);
  assert.deepEqual(schemes, [{ scheme: 'hushpane-mail', privileges: { standard: true } }]);
  await call('setup', PASSWORD);
  const { accounts, mail, canMail } = await state();
  assert.deepEqual(accounts.map(({ id }) => id), ['whatsapp', 'telegram']);
  assert.equal(mail, null);
  assert.equal(canMail, true);
});

test('screenshots show the window, until the user hides it from them', async () => {
  assert.equal(main.win.hiddenFromPictures, false, 'from the start');
  await call('open-settings');
  for (const on of [true, false]) {
    assert.deepEqual(await call('set', 'hide', on), {});
    assert.equal(main.win.hiddenFromPictures, on);
  }
  await call('close-settings');
});

test('only the page of the app itself may ask for anything', async () => {
  await assert.rejects(handlers.get('shell:connect-mail')({ sender: {}, senderFrame: { url: SHELL } }, '', null), /Not allowed/);
  await assert.rejects(handlers.get('shell:get')({ sender: main.win.webContents, senderFrame: { url: 'https://web.whatsapp.com/' } }), /Not allowed/);
});

test('adding two accounts: their emails are one list, and their keys cannot be read', async () => {
  await call('open-settings');
  assert.deepEqual(await call('add-account', 'gmail', 'x'), { error: 'Unknown app.' });
  assert.deepEqual(await signIn('one@example.com', 'Work'), {});
  assert.equal((await state()).phase, 'open');
  assert.equal((await state()).current, 'mail');
  await call('open-settings');
  assert.match((await signIn('one@example.com')).error, /already here, as Work/);
  assert.deepEqual(await signIn('two@example.com'), {});
  await until(async () => (await state()).mailbox?.emails.length === 3, 'the emails');
  const { mail, mailbox } = await state();
  assert.deepEqual(mail.accounts.map(({ id, name, unread }) => [id, name, unread]), [['gmail', 'Work', 2], ['gmail-2', 'two', 1]]);
  assert.deepEqual(mailbox.emails.map(({ subject }) => subject), ['Report', 'Dinner', 'Sale']);
  assert.equal(mail.unread, 3);
  for (const file of fs.readdirSync(folder).filter((name) => fs.statSync(path.join(folder, name)).isFile())) {
    const text = fs.readFileSync(path.join(folder, file), 'utf8');
    assert.ok(![...google.keys.keys(), ...google.tokens.keys(), 'one@example.com', 'Dinner', 'sara@'].some((secret) => text.includes(secret)), file);
  }
});

test('an email opens in a page that can do nothing', async () => {
  await call('open-email', 'gmail', 'a1');
  assert.equal((await state()).mailbox.open.status, 'shown');
  const view = page();
  const { webPreferences, webContents } = view;
  assert.deepEqual([webPreferences.javascript, webPreferences.sandbox, webPreferences.nodeIntegration, webPreferences.preload], [false, true, false, undefined]);
  assert.equal(webContents.url, 'hushpane-mail://email/');
  assert.equal(view.visible, false, 'not before it is ready and has a place');
  webContents.emit('dom-ready');
  await call('place-mail', { x: 450.4, y: 200, width: 700, height: 5000 });
  assert.equal(view.visible, true);
  assert.deepEqual(view.bounds, { x: 450, y: 200, width: 700, height: 600 }, 'never outside the window');
  await call('place-mail', { x: 0, y: 0, width: 700, height: 100 });
  assert.equal(view.bounds.y, 64, 'never over the bar');
  await call('place-mail', null);
  assert.equal(view.visible, false);
  await call('place-mail', { x: 450, y: 200, width: 700, height: 500 });

  const own = fromPartition('mail-page');
  const answer = own.schemes['hushpane-mail'](new Request('https://email/'));
  assert.match(await answer.text(), /At seven\. <a href="https:\/\/example\.com\/menu"/);
  assert.match(answer.headers.get('Content-Security-Policy'), /default-src 'none'.*sandbox allow-popups/);
  assert.deepEqual([ask('hushpane-mail://email/', 'mainFrame'), ask('data:image/png;base64,AA', 'image'), ask('https://x.example/a.png', 'image'), ask('hushpane-mail://other/', 'subFrame')], [true, true, false, false]);
  let allowed;
  own.permission(null, 'media', (yes) => { allowed = yes; });
  assert.equal(allowed, false);
  assert.equal(own.permissionCheck(), false);
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    let stopped = false;
    webContents.emit(event, { preventDefault: () => { stopped = true; } });
    assert.equal(stopped, true, event);
  }
  let download = true;
  own.emit('will-download', { preventDefault: () => { download = false; } });
  assert.equal(download, false);

  const before = opened.length;
  assert.deepEqual(webContents.openWindow({ url: 'https://example.com/menu' }), { action: 'deny' });
  assert.deepEqual(webContents.openWindow({ url: 'file:///C:/Windows/notepad.exe' }), { action: 'deny' });
  assert.deepEqual(webContents.openWindow({ url: 'ms-settings:' }), { action: 'deny' });
  assert.deepEqual(opened.slice(before), ['https://example.com/menu']);
  await call('open-gmail');
  assert.equal(opened.at(-1), 'https://mail.google.com/mail/?authuser=one%40example.com#all/ta1');
});

test('pictures come only after a click, and leave nothing behind', async () => {
  await call('open-email', 'gmail', 'a2');
  assert.equal((await state()).mailbox.open.pictures, 'hidden');
  const first = page();
  assert.equal(mailPages().filter(({ webContents }) => !webContents.closed).length, 1, 'the last email is gone');
  const html = async () => (await fromPartition('mail-page').schemes['hushpane-mail']().text());
  assert.ok(!(await html()).includes('shop.example') && !(await html()).includes('alert'));
  await call('show-pictures');
  assert.equal((await state()).mailbox.open.pictures, 'shown');
  assert.notEqual(page(), first);
  assert.match(await html(), /<img src="https:\/\/shop\.example\/x\.png">/);
  assert.deepEqual([ask('https://shop.example/x.png', 'image'), ask('https://shop.example/x.js', 'script'), ask('file:///C:/x.png', 'image')], [true, false, false]);
  await call('open-email', 'gmail', 'a1');
  assert.equal(fromPartition('mail-page').cleared, 1);
  assert.equal(ask('https://shop.example/x.png', 'image'), false);
});

test('a file opens only from the open email, out of the folder for downloads', async () => {
  google.add('two@example.com', { id: 'b9', from: 'Rami <rami@example.com>', subject: 'Slides', at: NOW - 4 * MINUTE, unread: false, big: { f1: Buffer.from('slides').toString('base64url') },
    payload: { mimeType: 'multipart/mixed', parts: [{ mimeType: 'application/pdf', filename: 'Slides.pdf', headers: [], body: { attachmentId: 'f1', size: 6 } }] } });
  await look();
  await until(async () => (await state()).mailbox.emails.some(({ email }) => email === 'b9'), 'the email');
  await call('open-email', 'gmail-2', 'b9');
  assert.deepEqual((await state()).mailbox.open.files, [{ name: 'Slides', end: '.pdf', size: '6 bytes', here: true, opens: true, loading: false, saved: '' }]);
  assert.deepEqual(await call('use-file', 0), {});
  assert.equal(programs.length, 1);
  assert.deepEqual([programs[0], fs.readFileSync(programs[0], 'utf8')], [path.join(folder, 'Slides.pdf'), 'slides']);
  await call('show', 'home');
  assert.equal(await call('use-file', 0), undefined, 'not from another place');
  await call('show', 'mail');
  await call('open-email', 'gmail', 'a1');
});

test('Settings shows the folder for downloads, and another one counts for emails and chats', async () => {
  const chosen = path.join(folder, 'My files');
  fs.mkdirSync(chosen);
  assert.deepEqual(await call('choose-downloads'), { error: 'Unlock the app first.' }, 'only from Settings');
  assert.deepEqual((await state()).downloads, { name: path.basename(folder), path: '' });
  await call('open-settings');
  assert.deepEqual((await state()).downloads, { name: path.basename(folder), path: folder });

  assert.deepEqual(await call('choose-downloads'), {}, 'cancelled');
  assert.deepEqual([dialog.asked.at(-1).defaultPath, (await state()).downloads.path], [folder, folder]);
  dialog.folder = path.join(folder, 'not there');
  assert.match((await call('choose-downloads')).error, /does not let Hushpane save files/);
  assert.equal((await state()).downloads.path, folder);
  dialog.folder = chosen;
  assert.deepEqual(await call('choose-downloads'), {});
  assert.deepEqual((await state()).downloads, { name: 'My files', path: chosen });
  assert.deepEqual(fs.readdirSync(chosen), [], 'the test for it leaves nothing');
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'lock.json'), 'utf8')).downloads, chosen);
  assert.deepEqual(await call('open-downloads'), {});
  assert.equal(programs.at(-1), chosen);

  const wanted = [];
  for (const id of ['whatsapp', 'telegram']) {
    const own = fromPartition(`persist:${id}`);
    assert.equal(own.listenerCount('will-download'), 1);
    own.emit('will-download', {}, { getFilename: () => 'Photo.jpg', setSaveDialogOptions: ({ defaultPath }) => wanted.push(defaultPath) });
  }
  assert.deepEqual(wanted, [path.join(chosen, 'Photo.jpg'), path.join(chosen, 'Photo.jpg')]);

  await call('close-settings');
  await call('show', 'mail');
  await call('open-email', 'gmail-2', 'b9');
  assert.deepEqual(await call('use-file', 0), {});
  assert.equal(programs.at(-1), path.join(chosen, 'Slides.pdf'), 'opened from the chosen folder');
  assert.deepEqual([fs.readdirSync(chosen), (await state()).mailbox.open.files[0].saved], [['Slides.pdf'], 'My files']);
  main.quickLock();
  assert.equal((await state()).downloads, null, 'not on the lock screen');
  await call('unlock', PASSWORD);
  await call('show', 'mail');
  await call('open-email', 'gmail', 'a1');
});

test('the blur also covers the open email, and notifications then hide the names', async () => {
  const html = async () => (await fromPartition('mail-page').schemes['hushpane-mail']().text());
  assert.ok((await html()).includes('filter: blur'), 'on, as long as the app does not know which screens there are');
  await call('blur', false);
  assert.ok(!(await html()).includes('filter: blur'));
  const sharp = page();
  await call('blur', true);
  assert.equal(sharp.webContents.closed, true);
  assert.match(await html(), /filter: blur\(6px\) !important/);
  assert.equal(page().visible, false, 'not before the blurred page is ready');
  google.add('one@example.com', { id: 'a3', from: 'Lina <lina@example.com>', subject: 'Secret plan', at: NOW });
  await look();
  assert.deepEqual(notifications.map(({ title, body }) => [title, body]), [['Mail', 'New email']]);

  await call('blur', false);
  google.add('one@example.com', { id: 'a4', from: 'Lina <lina@example.com>', subject: 'Lunch', at: NOW + 1 });
  google.add('one@example.com', { id: 'a5', from: 'Ads <ads@example.com>', subject: 'Buy', at: NOW + 2, labels: ['CATEGORY_PROMOTIONS'] });
  await look();
  assert.deepEqual(notifications.slice(1).map(({ title, body }) => [title, body]), [['Lina (Work)', 'Lunch']]);
  notifications[1].emit('close', { reason: 'timedOut' }); // now only in Windows' own list
  await call('blur', true);
  assert.equal(notifications[1].closed, true);
  await call('blur', false);
  await call('show', 'home');
  assert.equal(page(), undefined, 'leaving Mail closes the email');
  assert.deepEqual((await state()).messages.slice(0, 2).map(({ from, account, email }) => [from, account, email]), [['Lina', 'gmail', 'a4'], ['Lina', 'gmail', 'a3']], 'no promotions');
  await call('show-email', 'gmail', 'a4');
  assert.equal((await state()).mailbox.open.subject, 'Lunch');
  await call('close-email');
  assert.equal((await state()).mailbox.open, null);
  assert.equal(page(), undefined);
  for (const back of [['choose-mail', null], ['show', 'mail']]) {
    await call('open-email', 'gmail', 'a4');
    assert.equal((await state()).mailbox.open.subject, 'Lunch');
    await call(...back);
    assert.equal((await state()).mailbox.open, null, back[0]);
  }
  await call('open-mail-tab', 'promotions');
  await until(async () => (await state()).mailbox.emails.some(({ subject }) => subject === 'Buy'), 'the promotions');
  await call('open-mail-tab', 'primary');
});

test('a quiet account shows no notification', async () => {
  await call('open-settings');
  await call('quiet-account', 'gmail', true);
  const before = notifications.length;
  google.add('one@example.com', { id: 'a6', from: 'Lina <lina@example.com>', subject: 'Quiet', at: NOW + 3 });
  await look();
  assert.equal(notifications.length, before);
  await call('quiet-account', 'gmail', false);
  await call('close-settings');
});

test('sounds: muted with the bell, or one that the user chose, for emails and chats', async () => {
  const contents = main.win.webContents;
  const rung = () => contents.sent.filter(([channel]) => channel === 'shell:sound').map(([, [name]]) => name);
  const chat = main.chats.whatsapp;
  const wants = () => main.privacyState(chat).sound;
  const tone = (sender) => ipcMain.emit('chat:tone', { sender });
  let number = 0;
  const arrive = async () => {
    number += 1;
    const before = notifications.length;
    google.add('one@example.com', { id: `sound-${number}`, from: 'Lina <lina@example.com>', subject: `Sound ${number}`, at: NOW + 100 + number });
    main.mail.look(true);
    await until(() => notifications.length > before, 'the notification');
    return notifications.at(-1).silent;
  };
  assert.deepEqual([(await state()).settings.mute, (await state()).settings.sound, wants()], [false, 'own', 'own']);
  assert.equal(await arrive(), false, 'the sound of Windows');
  tone(chat.view.webContents);
  assert.deepEqual(rung(), []);

  assert.match((await call('set', 'sound', 'harp')).error, /Unlock/, 'only in Settings');
  await call('open-settings');
  assert.deepEqual(await call('set', 'sound', 'harp'), {});
  assert.match((await call('set', 'sound', '../harp')).error, /Unknown/);
  await call('mute', true);
  assert.equal(main.store.settings.mute, false, 'the bell is not there in Settings');
  await call('close-settings');
  assert.equal(wants(), 'app');
  assert.equal(await arrive(), true);
  assert.deepEqual(rung(), ['harp']);
  tone(chat.view.webContents);
  assert.deepEqual(rung(), ['harp'], 'one sound for what comes at the same time');
  await new Promise((resolve) => { setTimeout(resolve, 1_050); });
  tone({}); // not one of the chat pages
  tone(contents);
  assert.deepEqual(rung(), ['harp']);
  tone(chat.view.webContents);
  assert.deepEqual(rung(), ['harp', 'harp']);

  await call('mute', true);
  assert.deepEqual([wants(), (await state()).settings.mute], ['none', true]);
  await new Promise((resolve) => { setTimeout(resolve, 1_050); });
  assert.equal(await arrive(), true, 'the notification is still shown');
  tone(chat.view.webContents);
  assert.equal(rung().length, 2);
  await call('mute', false);
  assert.equal(wants(), 'app');

  // An account without notifications has no sound either, and it still works while locked.
  await call('open-settings');
  await call('quiet-account', 'whatsapp', true);
  assert.deepEqual([wants(), main.privacyState(main.chats.telegram).sound], ['none', 'app']);
  await call('quiet-account', 'whatsapp', false);
  await call('close-settings');
  main.quickLock();
  tone(chat.view.webContents);
  assert.equal(rung().length, 3);
  assert.equal(await call('mute', true), undefined);
  assert.equal(main.store.settings.mute, false, 'nothing can be changed while locked');
  await call('unlock', PASSWORD);
  await call('open-settings');
  await call('set', 'sound', 'own');
  await call('close-settings');
  await call('blur', false);
});

test('locking hides everything, and new emails are only told without names', async () => {
  await call('show', 'mail');
  await call('open-email', 'gmail', 'a1');
  page().webContents.emit('dom-ready');
  main.quickLock();
  assert.equal(page(), undefined);
  const locked = await state();
  assert.deepEqual([locked.phase, locked.mail, locked.mailbox, locked.connecting, locked.accounts, locked.messages], ['locked', null, null, null, [], []]);
  assert.ok(!/Sara|Dinner|Lina|example\.com|gmail/.test(JSON.stringify(locked)));
  assert.equal(await call('open-email', 'gmail', 'a1'), undefined);
  await call('show-email', 'gmail', 'a1');
  assert.equal(await call('mark-mail'), undefined);
  assert.match((await call('connect-mail', '', 'gmail')).error, /Unlock/);
  assert.equal((await state()).mailbox, null);
  assert.equal(main.mail.view.open, null);

  google.add('two@example.com', { id: 'b2', from: 'Rami <rami@example.com>', subject: 'Late news', at: NOW + 4 });
  await look();
  assert.deepEqual([notifications.at(-1).title, notifications.at(-1).body], ['Mail', 'New email']);
  notifications.at(-1).emit('click');
  assert.equal((await state()).mailbox, null, 'the click waits for the password');
  assert.match((await call('unlock', 'wrong-pass')).error, /Wrong/);
  await call('unlock', PASSWORD);
  await until(async () => (await state()).mailbox?.open?.status === 'shown', 'the clicked email');
  assert.equal((await state()).mailbox.open.subject, 'Late news');
});

test('a sign-in that is still open ends when the app locks', async () => {
  await call('open-settings');
  const before = opened.length;
  const waiting = call('connect-mail', 'Third', null);
  await until(() => opened.length > before, 'the browser');
  assert.deepEqual((await state()).connecting, { again: null });
  main.quickLock();
  assert.deepEqual(await waiting, { error: undefined });
  await assert.rejects(google.allow(opened.at(-1), 'two@example.com'));
  await call('unlock', PASSWORD);
  assert.equal((await state()).mail.accounts.length, 2);
});

test('writing an email: it stays through a lock, and goes out only from Mail', async () => {
  const letter = async () => (await state()).mailbox?.letter;
  const type = async (fields) => call('keep-letter', { ...(await letter()), ...fields });
  await call('show', 'home');
  assert.equal(await call('write-mail', 'new', false), undefined);
  await call('show', 'mail');
  assert.equal(await letter(), null, 'not from another place');
  await call('open-email', 'gmail', 'a1');
  assert.deepEqual(await call('write-mail', 'reply', false), {});
  assert.deepEqual([(await letter()).to, (await letter()).subject], ['Sara <sara@example.com>', 'Re: Dinner']);
  await type({ html: 'Private words' });

  const file = path.join(folder, 'Photo.jpg');
  fs.writeFileSync(file, 'photo');
  dialog.files = [file];
  assert.deepEqual(await call('add-letter-files'), {});
  assert.deepEqual((await letter()).files.map(({ name, end }) => name + end), ['Photo.jpg']);
  dialog.meanwhile = () => main.quickLock();
  assert.deepEqual(await call('add-letter-files'), {});
  Object.assign(dialog, { files: null, meanwhile: null });

  const locked = await state();
  assert.equal(locked.phase, 'locked');
  assert.ok(!/Private|Photo|sara@/.test(JSON.stringify(locked)));
  for (const channel of ['send-letter', 'suggest-people', 'letter-picture', 'paste-letter', 'take-letter-pictures', 'add-letter-pictures']) assert.equal(await call(channel, 's', 1, ''), undefined, channel);
  assert.equal(google.sent.length, 0);
  await call('unlock', PASSWORD);
  assert.equal((await state()).mailbox, null);
  await call('show', 'mail');
  assert.deepEqual([(await letter()).html, (await letter()).files.length], ['<div dir="ltr">Private words</div>', 1]);
  assert.deepEqual((await call('suggest-people', 'ram', 3, '')).people.map(({ address }) => address), ['rami@example.com']);
  await call('show', 'mail');
  assert.deepEqual([(await letter()).shown, (await state()).mailbox.open], [false, null], 'the second click leads to the list');
  await call('show-letter');

  // Google does not take it while the user is somewhere else.
  google.trouble = (where) => (where.startsWith('/upload/') ? { status: 400 } : null);
  let answer;
  google.hold = (where) => (where.startsWith('/upload/') ? new Promise((resolve) => { answer = resolve; }) : null);
  await call('send-letter');
  await until(() => answer, 'the email at Google');
  main.quickLock();
  const before = notifications.length;
  answer();
  await until(() => notifications.length > before, 'the notification');
  assert.deepEqual([notifications.at(-1).title, notifications.at(-1).body], ['Mail', 'An email was not sent. Open Mail to see why.']);
  Object.assign(google, { hold: null, trouble: null });
  notifications.at(-1).emit('click');
  await call('unlock', PASSWORD);
  assert.match((await letter()).problem, /did not take/);

  // Closing for good asks first, because the email is only in memory.
  let closed = true;
  const close = () => { closed = true; main.win.emit('close', { preventDefault: () => { closed = false; } }); };
  main.store.settings.keepRunning = false;
  dialog.answer = 0;
  close();
  assert.deepEqual([closed, (await state()).phase, dialog.said.length], [false, 'open', 1]);
  assert.ok(!/Private|Sara|Dinner/.test(JSON.stringify(dialog.said)));
  await call('send-letter');
  await until(() => google.sent.length === 1, 'the email');
  await until(async () => (await letter()) === null, 'the end');
  assert.equal((await state()).mailbox.sent, true);
  assert.deepEqual([google.sent[0].address, google.sent[0].thread, google.sent[0].letter.parts[1].name], ['one@example.com', 'ta1', 'Photo.jpg']);
});

test('marking as read: from Home it is one place, and on the Mail screen it follows the choice', async () => {
  await call('show', 'mail');
  await call('choose-mail', 'gmail-2');
  await call('open-email', 'gmail-2', 'b1');
  await call('mark-email', true);
  assert.equal(google.unread('two@example.com'), 1);
  assert.deepEqual(await call('mark-mail'), {});
  assert.equal(google.unread('two@example.com'), 0);
  assert.ok(google.unread('one@example.com') > 0);
  await call('show', 'home');
  assert.deepEqual(await call('mark-read', ['mail']), {});
  await until(async () => (await state()).reading?.done, 'the end');
  const { steps } = (await state()).reading;
  assert.deepEqual(steps.map(({ id, state: how, left }) => [id, how, left]), [['mail', 'done', []]]);
  assert.equal(google.unread('one@example.com'), 1, 'only the promotion');
  await call('close-read');
  assert.match((await call('mark-read', ['mail'])).error, /no unread/);
});

test('an access that has ended asks to sign in again, with the same account', async () => {
  google.tokens.clear();
  for (const [key, address] of google.keys) if (address === 'two@example.com') google.keys.delete(key);
  await look();
  const { mail } = await state();
  assert.deepEqual(mail.accounts.map(({ state: how }) => how), ['ready', 'signin']);
  assert.equal(mail.state, 'ready');
  await call('show', 'mail');
  assert.deepEqual(await signIn('two@example.com', '', 'gmail-2'), {});
  await until(async () => (await state()).mail.accounts[1].state === 'ready', 'the account');
  assert.equal((await state()).mail.accounts.length, 2);
});

test('removing: the access ends at Google, and one chat account always stays', async (t) => {
  await call('open-settings');
  assert.deepEqual(await call('remove-account', 'telegram'), {});
  assert.match((await call('remove-account', 'whatsapp')).error, /last chat account/);
  await call('rename-account', 'gmail', 'Office');
  assert.equal((await state()).mail.accounts[0].name, 'Office');

  // Something holds the file with the keys: nothing changes, and it can be tried again.
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('Busy'), { code: 'EPERM' }); });
  assert.match((await call('remove-account', 'gmail')).error, /did not let the app delete/);
  t.mock.restoreAll();
  assert.equal((await state()).mail.accounts.length, 2);
  await call('close-settings'); // in Settings, notifications have no names
  google.add('one@example.com', { id: 'a9', from: 'Late <late@example.com>', subject: 'Bye', at: NOW + 9 });
  await look();
  const last = notifications.at(-1);
  assert.equal(last.body, 'Bye');
  await call('open-settings');

  assert.deepEqual(await call('remove-account', 'gmail'), {});
  assert.equal(last.closed, true, 'its notifications go too');
  assert.ok((await state()).messages.every(({ account }) => account !== 'gmail'));
  assert.ok(![...google.keys.values()].includes('one@example.com'));
  assert.deepEqual((await state()).mail.accounts.map(({ id }) => id), ['gmail-2']);
  google.trouble = (where) => (where === '/revoke' ? { status: 500 } : null);
  assert.match((await call('remove-account', 'gmail-2')).note, /Google could not be told/);
  google.trouble = null;
  assert.equal((await state()).mail, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, 'mail.json'), 'utf8')), {});
  await call('close-settings');
  assert.notEqual((await state()).current, 'mail');
  last.emit('click'); // an old one
  assert.notEqual((await state()).current, 'mail', 'there is no Mail screen any more');
});

test('a shortcut takes its icon from the version that runs, so a new logo is shown', () => {
  const windows = require('../src/windows');
  const link = path.join(folder, 'Hushpane test.lnk');
  const show = () => windows.showInSendTo(true, { name: 'Hushpane test', appId: 'local.whatslock.dev', description: 'A test' }, folder);
  show();
  const first = links.get(link);
  assert.deepEqual([first.icon, first.iconIndex, first.appUserModelId], [process.execPath, 0, 'local.whatslock.dev']);
  show();
  assert.equal(links.get(link), first, 'nothing is written again without a reason');
  // Made by an older version: without an icon of its own, or with the one of its folder.
  for (const icon of ['', 'C:\\app-1.8.1\\Hushpane.exe']) {
    links.set(link, { ...first, icon });
    show();
    assert.equal(links.get(link).icon, process.execPath);
  }
  links.delete(link);
});

test('the list of installed apps gets the logo of the app, if it has one there', () => {
  const windows = require('../src/windows');
  const icon = path.join(__dirname, '..', 'src', 'icon.ico');
  const place = fs.mkdtempSync(path.join(folder, 'installed-'));
  windows.ensureListIcon(icon, place);
  assert.deepEqual(fs.readdirSync(place), []);
  fs.writeFileSync(path.join(place, 'app.ico'), 'the logo of Electron');
  windows.ensureListIcon(icon, place);
  assert.ok(fs.readFileSync(path.join(place, 'app.ico')).equals(fs.readFileSync(icon)));
  windows.ensureListIcon('C:\\no\\such.ico', place);
  windows.ensureListIcon(icon); // a copy that was not installed has no such list
});

test('two removals at the same time: neither account comes back', async () => {
  await call('open-settings');
  assert.deepEqual(await call('add-account', 'telegram', ''), {});
  await call('open-settings');
  assert.deepEqual(await signIn('two@example.com'), {});
  await call('open-settings');
  const [chat] = (await state()).accounts.filter(({ app }) => app === 'telegram');
  const [gmail] = (await state()).mail.accounts;
  await Promise.all([call('remove-account', chat.id), call('remove-account', gmail.id)]);
  assert.deepEqual(main.store.accounts.map(({ id }) => id), ['whatsapp']);
  await call('close-settings');
});

test('a reset ends the access and removes the keys', async () => {
  await call('open-settings');
  assert.deepEqual(await signIn('one@example.com'), {});
  await call('open-settings');
  await call('reset');
  assert.equal((await state()).phase, 'setup');
  assert.equal(fs.existsSync(path.join(folder, 'mail.json')), false);
  await until(() => ![...google.keys.values()].includes('one@example.com'), 'the end of the access');
  assert.deepEqual(main.store.accounts.map(({ id }) => id), ['whatsapp', 'telegram']);
});
