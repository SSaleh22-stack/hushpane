'use strict';
// Password and screen rules, without opening the app. Run: node --test test/

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PasswordStore } = require('../src/password');
const { addAccount, changeAccount, fullName, hasTwin, readAccounts } = require('../src/accounts');
const { Inbox } = require('../src/inbox');
const { Sender, problemWith } = require('../src/sender');
const { BlurSwitch, applyChoice, decide } = require('../src/screens');
const { WindowsHello } = require('../src/hello');
const helloHash = require('../src/hello-hash');

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-unit-')), 'lock.json');

test('only the right password is accepted, also after a restart', async () => {
  const file = tempFile();
  const store = new PasswordStore(file);
  assert.equal(store.hasPassword, false);
  await store.set('sample-pass-1');
  assert.equal(await store.check('sample-pass-1'), true);
  assert.equal(await store.check('sample-pass-2'), false);
  assert.equal(await store.check(''), false);
  assert.equal(await store.check(undefined), false);
  assert.equal(await new PasswordStore(file).check('sample-pass-1'), true);
});

test('the password itself is not in the saved file', async () => {
  const file = tempFile();
  await new PasswordStore(file).set('sample-pass-1');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('sample-pass-1'));
});

test('an Arabic password works', async () => {
  const store = new PasswordStore(tempFile());
  await store.set('كلمة-سر');
  assert.equal(await store.check('كلمة-سر'), true);
});

test('five wrong tries start a wait that survives a restart and doubles', async () => {
  const file = tempFile();
  const store = new PasswordStore(file);
  await store.set('sample-pass-1');
  for (let i = 0; i < 4; i++) await store.check('wrong');
  assert.equal(store.waitMs, 0);
  await store.check('wrong');
  assert.ok(store.waitMs > 28_000 && store.waitMs <= 30_000, `wait is ${store.waitMs}`);

  const reopened = new PasswordStore(file);
  assert.ok(reopened.waitMs > 28_000);
  assert.equal(await reopened.check('sample-pass-1'), false, 'the right password must wait too');

  reopened.data.blockedUntil = 0;
  await reopened.check('wrong');
  assert.ok(reopened.waitMs > 58_000 && reopened.waitMs <= 60_000);

  reopened.data.failures = 40;
  reopened.data.blockedUntil = 0;
  await reopened.check('wrong');
  assert.ok(reopened.waitMs <= 15 * 60_000);

  reopened.data.blockedUntil = 0;
  assert.equal(await reopened.check('sample-pass-1'), true);
  assert.equal(reopened.data.failures, 0);
});

test('a damaged file means no password; an unreadable one is an error', () => {
  const file = tempFile();
  fs.writeFileSync(file, '{broken');
  assert.equal(new PasswordStore(file).hasPassword, false);
  assert.throws(() => new PasswordStore(path.dirname(file)));
});

test('short and overlong passwords are refused', () => {
  assert.ok(PasswordStore.problemWith('abc'));
  assert.ok(PasswordStore.problemWith('a'.repeat(257)));
  assert.ok(PasswordStore.problemWith(null));
  assert.equal(PasswordStore.problemWith('abcd'), null);
});

test('when the blur is on', () => {
  const blur = (appCount, helper, hasBuiltInScreen = false) => decide({ appCount, helper, hasBuiltInScreen }).blur;
  assert.equal(blur(1, { count: 1, builtIn: false }), false, 'desktop PC, one monitor');
  assert.equal(blur(1, { count: 1, builtIn: true }, true), false, 'laptop alone');
  assert.equal(blur(2, { count: 2, builtIn: true }, true), true, 'extended');
  assert.equal(blur(1, { count: 2, builtIn: true }, true), true, 'mirrored');
  assert.equal(blur(1, { count: 1, builtIn: false }, true), true, 'laptop on projector only');
  assert.equal(blur(1, null), true, 'unknown');
});

test('turning the blur off lasts until a screen is added', () => {
  const at = (count, blur = count >= 2) => ({ blur, reason: '', count });
  const off = (status) => { const s = new BlurSwitch(); s.turnOff(status); return s; };

  assert.equal(new BlurSwitch().apply(at(2)).blur, true, 'on until the user turns it off');

  const same = off(at(2));
  assert.deepEqual([same.apply(at(2)).blur, same.apply(at(2)).blur], [false, false], 'stays off');
  same.turnOn(at(2));
  assert.equal(same.apply(at(2)).blur, true, 'the user turns it on again');

  assert.equal(off(at(2)).apply(at(3)).blur, true, 'a third screen');

  const replug = off(at(2));
  replug.apply(at(1));
  assert.equal(replug.apply(at(2)).blur, true, 'unplugged and plugged in again');

  const projector = off(at(2));
  projector.apply(at(1));
  assert.equal(projector.apply(at(1, true)).blur, true, 'laptop alone, then on a projector only');

  const fewer = off(at(3));
  assert.equal(fewer.apply(at(2)).blur, false, 'one of three removed');
  assert.equal(fewer.apply(at(3)).blur, true, 'and connected again');

  assert.equal(off(at(1)).apply(at(2)).blur, true, 'cannot be turned off ahead of time');
});

test('Settings can keep the blur always off or always on, and the button still works', () => {
  const at = (count) => ({ blur: count >= 2, reason: count >= 2 ? `${count} screens connected` : '', count });
  const use = (s, choice) => (count) => s.apply(applyChoice(at(count), choice)).blur;

  assert.deepEqual([1, 2].map((count) => applyChoice(at(count), 'auto')), [at(1), at(2)]);

  const off = new BlurSwitch();
  const seenOff = use(off, 'off');
  assert.deepEqual([1, 2, 3, 1, 2].map(seenOff), [false, false, false, false, false], 'no screen turns it on');
  assert.deepEqual(applyChoice({ blur: true, reason: 'checking screens', count: 1 }, 'off'), { blur: false, reason: '', count: 1 }, 'also when the screens are not known');
  off.turnOn(applyChoice(at(2), 'off'));
  assert.deepEqual([2, 3, 1].map(seenOff), [true, true, true], 'the button turns it on until it is turned off');
  off.turnOff(applyChoice(at(1), 'off'));
  assert.deepEqual([1, 2].map(seenOff), [false, false]);

  const on = new BlurSwitch();
  const seenOn = use(on, 'on');
  assert.deepEqual([1, 2, 1].map(seenOn), [true, true, true]);
  on.turnOff(applyChoice(at(1), 'on'));
  assert.deepEqual([seenOn(1), seenOn(1), seenOn(2), seenOn(1)], [false, false, true, true], 'off until another screen is connected');

  on.turnOff(applyChoice(at(2), 'on'));
  on.forget();
  assert.equal(seenOn(2), true, 'a change in Settings counts at once');
});

test('the blur can also be turned on with one screen', () => {
  const at = (count) => ({ blur: count >= 2, reason: '', count });
  const s = new BlurSwitch();
  assert.equal(s.apply(at(1)).blur, false);
  s.turnOn(at(1));
  assert.deepEqual([s.apply(at(1)).blur, s.apply(at(2)).blur, s.apply(at(1)).blur], [true, true, true], 'stays on');
  s.turnOff(at(1));
  assert.equal(s.apply(at(1)).blur, false);

  s.turnOn(at(1));
  s.turnOff(at(2));
  assert.equal(s.apply(at(2)).blur, false, 'off wins, also with two screens');
  assert.equal(s.apply(at(1)).blur, false);
  assert.equal(s.apply(at(2)).blur, true, 'a new screen blurs again');
});

test('settings are kept with the password, and nonsense in the file is ignored', async () => {
  const file = tempFile();
  const store = new PasswordStore(file);
  const normal = {
    theme: 'auto', keepRunning: false, blur: 'auto', strength: 'normal', awayMinutes: 0, hide: true, quickLock: true, hello: false, hideNames: false, dailyCheck: true,
  };
  assert.deepEqual(store.settings, normal);
  await store.set('sample-pass-1');
  store.saveSetting('hello', true);
  store.saveSetting('hide', false);
  store.saveSetting('awayMinutes', 15);
  await store.set('sample-pass-2');
  const reopened = new PasswordStore(file);
  assert.deepEqual(reopened.settings, { ...normal, hide: false, hello: true, awayMinutes: 15 });
  assert.equal(await reopened.check('sample-pass-2'), true);
  reopened.data.settings = { theme: 'auto', hide: 'no', hello: 1, awayMinutes: 7, blur: false, strength: 'none', other: true };
  assert.deepEqual(reopened.settings, normal);
  reopened.clear();
  assert.equal(new PasswordStore(file).settings.hello, false, 'a reset turns Windows Hello off');
});

test('after the update from version 1.5 the app stays light until the user changes it', async () => {
  const file = tempFile();
  await new PasswordStore(file).set('sample-pass-1');
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  old.settings = { hide: true, quickLock: false, hello: false }; // what 1.5 wrote
  fs.writeFileSync(file, JSON.stringify(old));
  const store = new PasswordStore(file);
  assert.deepEqual([store.settings.theme, store.settings.quickLock], ['light', false]);
  store.saveSetting('theme', 'dark');
  assert.equal(new PasswordStore(file).settings.theme, 'dark');
  store.clear();
  assert.equal(new PasswordStore(file).settings.theme, 'auto', 'a new start');
});

test('Windows Hello: only the real helper is asked, and only "Verified" is a yes', async () => {
  const real = path.join(__dirname, '..', 'build', 'Hello.exe');
  assert.equal(typeof await new WindowsHello({ helperPath: real, sha256: helloHash }).available(), 'boolean');

  // Two stand-ins: copies of Windows programs that print their own words.
  const fake = path.join(path.dirname(tempFile()), 'Hello.exe');
  fs.copyFileSync(path.join(process.env.WINDIR, 'System32', 'whoami.exe'), fake);
  assert.equal(await new WindowsHello({ helperPath: fake, sha256: helloHash }).ask(0), false, 'a swapped file');
  const sha256 = require('node:crypto').createHash('sha256').update(fs.readFileSync(fake)).digest('hex');
  assert.equal(await new WindowsHello({ helperPath: fake, sha256 }).ask(0), false, 'another answer');
  assert.equal(await new WindowsHello({ helperPath: `${fake}.missing`, sha256 }).ask(0), false, 'no file');
});

test('the internal name never changes, or the app would lose the password and login', () => {
  assert.equal(require('../package.json').productName, 'WhatsLock');
});

test('accounts: an app from before the update keeps its two sign-ins', () => {
  const two = [{ id: 'whatsapp', name: 'WhatsApp' }, { id: 'telegram', name: 'Telegram' }];
  for (const saved of [undefined, null, 'x', [], [{ id: 'other', name: 'x' }], [null]]) assert.deepEqual(readAccounts(saved), two);
});

test('accounts: two in each app, with names, and nothing else gets in', () => {
  let { id, accounts } = addAccount(readAccounts(), 'whatsapp', '  Work \n phone ');
  assert.equal(id, 'whatsapp-2');
  assert.deepEqual(accounts.map((account) => account.name), ['WhatsApp', 'Work phone', 'Telegram']);
  assert.equal(addAccount(accounts, 'whatsapp', 'Third'), null);
  assert.equal(addAccount(accounts, 'constructor', 'x'), null);
  ({ id, accounts } = addAccount(accounts, 'telegram', ''));
  assert.deepEqual([id, accounts.at(-1).name], ['telegram-2', 'Telegram 2']);
  // The first place is free again after removing the first account.
  assert.equal(addAccount(accounts.filter((account) => account.id !== 'whatsapp'), 'whatsapp', 'New').id, 'whatsapp');
  const quiet = changeAccount(accounts, 'telegram-2', { quiet: true });
  assert.deepEqual(readAccounts(JSON.parse(JSON.stringify(quiet))).map((account) => account.quiet), [undefined, undefined, undefined, true]);
  assert.deepEqual(changeAccount(quiet, 'telegram-2', { name: 'Shop' }).at(-1), { id: 'telegram-2', name: 'Shop', quiet: true });
  assert.deepEqual(changeAccount(quiet, 'telegram-2', { quiet: false }).at(-1), { id: 'telegram-2', name: 'Telegram 2' });
  assert.equal(fullName({ id: 'telegram-2', name: 'Work' }), 'Work (Telegram)');
  assert.equal(fullName({ id: 'telegram', name: 'Telegram' }), 'Telegram');
  assert.equal(hasTwin(accounts, 'telegram'), true);
  assert.equal(hasTwin(readAccounts(), 'telegram'), false);
  assert.equal(readAccounts([{ id: 'whatsapp', name: 'x'.repeat(500) }])[0].name.length, 20);
});

test('Home keeps the newest 50 messages, newest first, and can forget an account', () => {
  const inbox = new Inbox();
  for (let i = 1; i <= 60; i += 1) inbox.add(i % 2 ? 'whatsapp' : 'telegram', 'Sara', `message ${i}\nline two`, i);
  assert.equal(inbox.messages.length, 50);
  assert.deepEqual([inbox.messages[0].text, inbox.lastAt('telegram'), inbox.lastAt('whatsapp')], ['message 60 line two', 60, 59]);
  assert.equal(new Set(inbox.messages.map((message) => message.id)).size, 50);
  inbox.add('telegram', { toString: () => 'x' }, 5);
  inbox.add('telegram', 'Omar', 'x'.repeat(10_000), 61);
  assert.equal(inbox.messages[0].text.length, 200);
  inbox.forget('telegram');
  assert.ok(inbox.messages.every((message) => message.account === 'whatsapp'));
  assert.equal(inbox.lastAt('telegram'), 0);
});

test('sending: the limits hold, whatever the window asks for', () => {
  const chats = (count) => Array.from({ length: count }, (_, i) => ({ name: `Person ${i}`, twin: false }));
  const order = { chats: chats(20), text: 'Hello', pause: 5 };
  assert.equal(problemWith(order), null);
  for (const change of [
    { chats: chats(21) }, { chats: [] }, { chats: null }, { chats: [...chats(2), { name: 'Person 1' }] }, { chats: [{ name: 'Ahmed', twin: true }] },
    { text: ' \n ' }, { text: 7 }, { text: 'x'.repeat(4001) }, { pause: 4 }, { pause: 61 }, { pause: 0 }, { pause: '10' }, { pause: NaN }, { pause: 7.5 },
  ]) assert.ok(problemWith({ ...order, ...change }), JSON.stringify(change).slice(0, 80));
});

test('sending: one after the other, with the pause in between, and every result is told', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const calls = [];
  const answers = { B: { problem: 'other' }, D: { seen: false } };
  const page = {
    openChat: async ({ name }) => { calls.push([Date.now() / 1000, name]); return answers[name]?.problem ? answers[name] : {}; },
    send: async ({ name }) => { if (name === 'E') throw new Error('page is gone'); return answers[name] ?? { seen: true }; },
  };
  const sender = new Sender({ changed: () => {} });
  const start = (names) => sender.start({ page, account: 'whatsapp', chats: names.map((name) => ({ name })), text: ' Hello ', pause: 5 });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  const pass = async (seconds) => { for (let i = 0; i < seconds; i += 1) { context.mock.timers.tick(1000); await settle(); } };

  assert.equal(start(['A', 'B', 'C', 'D', 'E']), null);
  await settle();
  assert.equal(sender.account, 'whatsapp');
  assert.ok(start(['Z']), 'only one at a time');
  assert.deepEqual([sender.state.left, sender.state.text], [5, 'Hello']);
  await pass(2);
  assert.equal(sender.state.left, 3);
  await pass(20);
  assert.deepEqual(calls, [[0, 'A'], [5, 'B'], [10, 'C'], [15, 'D'], [20, 'E']]);
  assert.deepEqual(sender.state.steps.map((step) => step.state), ['sent', 'failed', 'sent', 'unsure', 'unsure']);
  assert.match(sender.state.steps[1].note, /another name/);
  assert.deepEqual([sender.running, sender.account, sender.state.done], [false, null, true]);

  // A second order cannot jump over the pause, and stopping keeps the rest unsent.
  assert.equal(start(['F', 'G']), null);
  await settle();
  assert.equal(calls.length, 5);
  await pass(3);
  assert.equal(calls.at(-1)[1], 'F');
  sender.stop();
  await settle();
  await pass(20);
  assert.equal(calls.at(-1)[1], 'F');
  assert.deepEqual(sender.state.steps.map((step) => step.state), ['sent', 'stopped']);
  sender.clear();
  assert.equal(sender.state, null);
});
