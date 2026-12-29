'use strict';
// Password and screen rules, without opening the app. Run: node --test test/

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PasswordStore } = require('../src/password');
const { addAccount, changeAccount, fullName, hasPage, hasTwin, isChat, readAccounts } = require('../src/accounts');
const { Files, kindOf, pathsIn, sizeText } = require('../src/files');
const { Inbox } = require('../src/inbox');
const { Reader } = require('../src/reader');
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
    theme: 'auto', keepRunning: false, sendToMenu: true, blur: 'auto', strength: 'normal', awayMinutes: 0, hide: false, quickLock: true, hello: false, hideNames: false, mute: false, sound: 'own', dailyCheck: true,
  };
  assert.deepEqual(store.settings, normal);
  await store.set('sample-pass-1');
  store.saveSetting('hello', true);
  store.saveSetting('hide', true);
  store.saveSetting('awayMinutes', 15);
  await store.set('sample-pass-2');
  const reopened = new PasswordStore(file);
  assert.deepEqual(reopened.settings, { ...normal, hide: true, hello: true, awayMinutes: 15 });
  assert.equal(await reopened.check('sample-pass-2'), true);
  reopened.data.settings = { theme: 'auto', hide: 'no', hello: 1, awayMinutes: 7, blur: false, strength: 'none', mute: 'yes', sound: '../x', other: true };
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
  assert.equal(store.settings.hide, true, 'an update never shows a window that was hidden from screen sharing');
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

test('accounts: five in each app, with names, and nothing else gets in', () => {
  let { id, accounts } = addAccount(readAccounts(), 'whatsapp', '  Work \n phone ');
  assert.equal(id, 'whatsapp-2');
  assert.deepEqual(accounts.map((account) => account.name), ['WhatsApp', 'Work phone', 'Telegram']);
  assert.equal(addAccount(accounts, 'constructor', 'x'), null);
  ({ id, accounts } = addAccount(accounts, 'telegram', ''));
  assert.deepEqual([id, accounts.at(-1).name], ['telegram-2', 'Telegram 2']);
  let full = accounts;
  for (const wanted of ['whatsapp-3', 'whatsapp-4', 'whatsapp-5']) ({ id, accounts: full } = addAccount(full, 'whatsapp', ''), assert.equal(id, wanted));
  assert.deepEqual(full.map((account) => account.name), ['WhatsApp', 'Work phone', 'WhatsApp 2', 'WhatsApp 3', 'WhatsApp 4', 'Telegram', 'Telegram 2'], 'each name only once');
  assert.equal(addAccount(full, 'whatsapp', 'Sixth'), null);
  assert.deepEqual(readAccounts([...full, { id: 'whatsapp-6', name: 'x' }]), full);
  assert.equal(addAccount(full, 'telegram', 'News').id, 'telegram-3');
  // The first place is free again after removing the first account.
  assert.equal(addAccount(accounts.filter((account) => account.id !== 'whatsapp'), 'whatsapp', 'New').id, 'whatsapp');
  // Outlook comes last. Its accounts are pages, but not chats.
  const { id: work, accounts: more } = addAccount(accounts, 'outlook', 'Work');
  assert.deepEqual([work, more.at(-1).id, readAccounts(more).length], ['outlook', 'outlook', 5]);
  assert.deepEqual(['whatsapp-2', 'telegram', 'gmail', 'outlook-3'].map((one) => [isChat(one), hasPage(one)]), [[true, true], [true, true], [false, false], [false, true]]);
  assert.deepEqual(readAccounts([{ id: 'outlook', name: 'Work' }]), [...readAccounts(), { id: 'outlook', name: 'Work' }], 'one chat account is always there');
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

test('Home keeps the newest 30 messages of each account, newest first, and can forget an account', () => {
  const inbox = new Inbox();
  inbox.add('telegram-2', 'Hana', 'A quiet account', 0);
  for (let i = 1; i <= 80; i += 1) inbox.add(i % 2 ? 'whatsapp' : 'telegram', 'Sara', `message ${i}\nline two`, i);
  assert.equal(inbox.messages.length, 61);
  assert.equal(inbox.messages.at(-1).text, 'A quiet account', 'busy accounts do not push it out');
  assert.equal(inbox.messages.at(-2).at, 21, 'the oldest ones go');
  assert.deepEqual([inbox.messages[0].text, inbox.lastAt('telegram'), inbox.lastAt('whatsapp')], ['message 80 line two', 80, 79]);
  assert.equal(new Set(inbox.messages.map((message) => message.id)).size, 61);
  inbox.add('telegram', { toString: () => 'x' }, 5);
  inbox.add('telegram', 'Omar', 'x'.repeat(10_000), 81);
  assert.equal(inbox.messages[0].text.length, 200);
  inbox.forget('telegram');
  assert.ok(inbox.messages.every((message) => message.account !== 'telegram'));
  assert.equal(inbox.lastAt('telegram'), 0);
});

test('the folder for downloads is kept, a damaged one is not used, and a reset forgets it', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-')), 'lock.json');
  const store = new PasswordStore(file);
  assert.equal(store.downloads, '');
  const folder = path.resolve('My files');
  store.saveDownloads(folder);
  store.saveSetting('strength', 'strong');
  assert.equal(new PasswordStore(file).downloads, folder);
  for (const bad of ['Downloads', '..', 5, null, {}]) {
    store.saveDownloads(bad);
    assert.equal(new PasswordStore(file).downloads, '');
  }
  store.saveDownloads(folder);
  store.clear();
  assert.equal(new PasswordStore(file).downloads, '');
});

test('the top bar is as high in the app as on its page, and the Windows buttons have its colour', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
  const [app, css] = [read('main.js'), read('shell/shell.css')];
  const [, height] = /const BAR_HEIGHT = (\d+);/.exec(app);
  assert.match(css, new RegExp(`grid-template-rows: ${height}px 1fr;`));
  const [, line] = /const LINE_HEIGHT = (\d+);/.exec(read('chat-page.js'));
  assert.match(css, new RegExp(`#sign-in \\{ height: ${line}px;`));
  const [, light, dark] = /--frame: light-dark\((#\w+), (#\w+)\);/.exec(css);
  const colours = [...app.matchAll(/color: '(#\w+)', symbolColor/g)].map(([, colour]) => colour);
  assert.deepEqual(colours, [dark, light]);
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

// A page with these unread chats. bad: names that cannot be marked. count: its own number.
function unreadPage(names, { bad = [], count = () => null, cut = false, calls = [] } = {}) {
  let left = names;
  return {
    calls,
    wake: async () => { calls.push('wake'); },
    listUnread: async () => ({ chats: left.map((name) => ({ name, id: null })), cut }),
    markRead: async ({ name, skip }) => {
      calls.push(skip ? `${name}+${skip}` : name);
      if (bad.includes(name) && left.filter((other) => other === name).length > skip) return { problem: 'command' };
      const at = left.indexOf(name);
      left = left.filter((_, i) => i !== at);
      return {};
    },
    stopReading: () => { calls.push('stop'); },
    unreadNow: () => count(left.length),
  };
}
const read = async (accounts, everything = true) => {
  const reader = new Reader({ changed: () => {}, rest: async () => {} });
  assert.equal(reader.start({ accounts, everything }), null);
  await reader.finished;
  return reader;
};

test('mark as read: account by account, and all pages are woken up first', async () => {
  const calls = [];
  const reader = await read([{ id: 'whatsapp', page: unreadPage(['A', 'B'], { calls, count: (left) => left }) }, { id: 'telegram', page: unreadPage(['C'], { calls }) }]);
  assert.deepEqual(calls, ['wake', 'wake', 'A', 'B', 'C']);
  assert.deepEqual(reader.state, {
    everything: true, stopped: false, done: true,
    steps: [{ id: 'whatsapp', state: 'done', marked: 2, total: 2, left: [], more: null }, { id: 'telegram', state: 'done', marked: 1, total: 1, left: [], more: null }],
  });
  assert.deepEqual([reader.running, reader.account], [false, null]);
  reader.clear();
  assert.equal(reader.state, null);
});

test('mark as read: what does not work is tried twice and then named, twins are passed over', async () => {
  const page = unreadPage(['A', 'Rami', 'Rami', 'B'], { bad: ['Rami'] });
  const [step] = (await read([{ id: 'telegram', page }])).state.steps;
  assert.deepEqual(page.calls, ['wake', 'A', 'Rami', 'Rami+1', 'B', 'Rami', 'Rami+1']);
  assert.deepEqual([step.left, step.marked, step.total], [['Rami', 'Rami'], 2, 4]);
});

test('mark as read: it never says that all is read when that is not known', async () => {
  const of = async (names, options) => (await read([{ id: 'whatsapp', page: unreadPage(names, options) }])).state.steps[0];
  assert.equal((await of(['A'], { count: () => 2 })).more, 'hidden', 'the page still counts two');
  assert.equal((await of([], { count: () => null })).more, 'hidden', 'nothing listed, and no number');
  assert.equal((await of([], { count: () => 0 })).more, null, 'read on the phone in the meantime');
  assert.equal((await of(['A'], { count: () => 0, cut: true })).more, 'long');
  const gone = { ...unreadPage(['A']), markRead: async () => { throw new Error('page is gone'); } };
  const reader = await read([{ id: 'whatsapp', page: gone }, { id: 'telegram', page: unreadPage(['B']) }]);
  assert.deepEqual(reader.state.steps.map(({ state }) => state), ['failed', 'done']);
});

test('mark as read: stopping ends it, also while the page is still looking', async () => {
  const slow = { ...unreadPage(['A']), listUnread: () => new Promise(() => {}) };
  const reader = new Reader({ changed: () => {} });
  assert.ok(reader.start({ accounts: [], everything: false }), 'no account');
  assert.equal(reader.start({ accounts: [{ id: 'whatsapp', page: slow }, { id: 'telegram', page: unreadPage(['B']) }], everything: true }), null);
  assert.ok(reader.start({ accounts: [{ id: 'telegram', page: slow }], everything: true }), 'only one at a time');
  await new Promise(setImmediate);
  assert.equal(reader.account, 'whatsapp');
  reader.clear();
  assert.ok(reader.state, 'it cannot be forgotten while it runs');
  reader.stop();
  await reader.finished;
  assert.deepEqual(reader.state.steps.map(({ state }) => state), ['stopped', 'stopped']);
  assert.deepEqual([slow.calls, reader.state.stopped], [['wake', 'stop'], true]);
});

// --- Files from Windows

const someFiles = (...names) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-unit-'));
  return names.map((name) => { const file = path.join(folder, name); fs.writeFileSync(file, name); return file; });
};
// changed and show are written down in order; opened and added: what the page answers.
function filesWith({ opened = {}, added = {}, canShow = true } = {}) {
  const calls = [];
  const files = new Files({ changed: () => {}, show: (id) => { calls.push(`show ${id}`); return canShow; } });
  const page = {
    openChat: async ({ name }) => { calls.push(`open ${name}`); return typeof opened === 'function' ? opened(files) : opened; },
    addFiles: async ({ name }, paths) => { calls.push(`add ${paths.map((file) => path.basename(file))} to ${name}`); return typeof added === 'function' ? added(files) : added; },
  };
  return { files, calls, put: async (chat = { name: 'Omar', twin: false }) => { const error = files.place({ page, account: 'whatsapp', chat }); await files.finished; return error; } };
}

test('files: only whole paths count among the words the app is started with', () => {
  assert.deepEqual(pathsIn(['.', '--squirrel-firstrun', 'test/files.js', 'C:\\a b.pdf', '\\\\server\\share\\c.txt', 'C:\\a b.pdf', 7, null]), ['C:\\a b.pdf', '\\\\server\\share\\c.txt']);
});

test('files: kinds and sizes read like in Windows', () => {
  assert.deepEqual(['a.PDF', 'b.docx', 'c.jpeg', 'd.mp4', 'e.dwg', 'noend', 'f.verylongend'].map(kindOf), ['PDF', 'Word document', 'Photo', 'Video', 'DWG file', 'File', 'File']);
  assert.deepEqual([0, 1, 1023, 1024, 317_440, 1_040_000, 2_516_582, 4_300_000, 1_610_612_736].map(sizeText), ['0 bytes', '1 byte', '1023 bytes', '1 KB', '310 KB', '1 MB', '2.4 MB', '4.1 MB', '1.5 GB']);
});

test('files: a name cannot hide what kind of file it is', () => {
  const { files } = filesWith();
  files.take(someFiles('photo\u202egpj.exe'));
  assert.deepEqual(files.state.files, [{ name: 'photogpj.exe', about: 'EXE file, 15 bytes' }]);
});

test('files: into one chat, in order, and then forgotten', async () => {
  const { files, calls, put } = filesWith();
  assert.equal(files.take(['C:\\there is no such file.pdf']), false);
  assert.equal(await put(), 'There is no file to add.');
  assert.equal(files.take(someFiles('a.pdf', 'b.jpg')), true);
  assert.equal(await put({ name: 'Ahmed', twin: true }), 'Two chats have this name.');
  assert.equal(await put(), null);
  assert.deepEqual(calls, ['open Omar', 'show whatsapp', 'add a.pdf,b.jpg to Omar']);
  assert.deepEqual([files.waiting, files.busy, files.account, files.state], [false, false, null, null]);
});

test('files: they stay when something is wrong, and nothing goes to another chat', async () => {
  for (const answer of ['missing', 'other', 'waiting']) {
    const { files, calls, put } = filesWith({ opened: { problem: answer } });
    files.take(someFiles('a.pdf'));
    await put();
    assert.deepEqual([calls, files.waiting, files.busy], [['open Omar'], true, false]);
    assert.ok(files.state.problem);
  }
  const broken = filesWith({ added: () => { throw new Error('page is gone'); } });
  broken.files.take(someFiles('a.pdf'));
  await broken.put();
  assert.match(broken.files.state.problem, /did not answer/);
});

test('files: locking or a newer file in the middle', async () => {
  const locked = filesWith({ opened: (files) => { files.stop(); return {}; } });
  locked.files.take(someFiles('a.pdf'));
  await locked.put();
  assert.deepEqual([locked.calls, locked.files.waiting, locked.files.state.problem], [['open Omar'], true, '']);

  const late = filesWith({ added: (files) => { files.stop(); return {}; } });
  late.files.take(someFiles('a.pdf'));
  await late.put();
  assert.equal(late.files.waiting, false, 'it is in the chat, so it must not go there again');

  const newer = filesWith({ added: (files) => { files.take(someFiles('b.pdf')); return {}; } });
  newer.files.take(someFiles('a.pdf'));
  await newer.put();
  assert.deepEqual(newer.files.state.files.map(({ name }) => name), ['b.pdf']);
});
