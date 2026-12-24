'use strict';
// Opens the real app with stand-in pages and checks Home, and more than one account in an app.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, powerMonitor } = require('electron');
const { PasswordStore } = require('../src/password');
const { open, run, sleep, step, until } = require('./harness');

run(async () => {
  const { whats, inShell, pageOf, shown, press, show, submit, setScreens, shot } = await open('Control+Alt+Shift+F10');
  const { chats } = whats;
  const inPage = (id, code) => pageOf(chats[id])(code);
  const texts = (selector) => inShell(`[...document.querySelectorAll('${selector}')].map((el) => el.textContent.trim())`);
  const columns = () => inShell("[...document.querySelectorAll('#columns .column')].map((column) => ['.open b', '.open small', '.tip p', '.tip button'].map((part) => column.querySelector(part).textContent).join('|'))");
  const rows = () => inShell("[...document.querySelectorAll('#columns .rows button')].map((row) => [row.closest('.column').querySelector('.open b').textContent, ...[...row.querySelectorAll('.private')].map((el) => el.textContent)].join('|'))");
  const notify = (id, from, text, click = '') => inPage(id, `(() => { const n = new Notification(${JSON.stringify(from)}, { body: ${JSON.stringify(text)}, silent: true });
    ${click && "n.dispatchEvent(new Event('click'));"} const r = [n.title, n.body]; n.close(); return r; })()`);
  const ready = (id) => until(`${id} loaded`, async () => chats[id]?.view && !chats[id].view.webContents.isLoading() && inPage(id, "!!document.getElementById('box')"));
  const linked = (id) => inPage(id, "localStorage.getItem('linked')");
  const settings = async () => { await press('open-settings'); await until('settings', async () => (await shown()) === 'settings'); };
  const addAccount = async (kind, name) => {
    await settings();
    await press('open-add');
    await inShell(`(() => { const form = document.querySelector('#add form'); form.elements.app.value = '${kind}'; form.elements.title.value = '${name}'; form.requestSubmit(); })()`);
  };

  console.log('Home');
  await step('the first opening goes to WhatsApp to sign in, and Home is one click away', async () => {
    await until('setup screen', async () => (await shown()) === 'setup');
    setScreens(false);
    await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
    await ready('whatsapp');
    await ready('telegram');
    assert.equal(whats.current, 'whatsapp');
    await show('home');
    await until('Home', async () => (await shown()) === 'home');
    assert.equal(chats.whatsapp.view.getVisible() || chats.telegram.view.getVisible(), false);
  });
  await step('every page is told to go offline while Home is open', async () => {
    for (const id of ['whatsapp', 'telegram']) await until(`${id} away`, () => inPage(id, 'document.hidden && !document.hasFocus()'));
    await inPage('telegram', "window.dispatchEvent(new Event('focus'))");
    assert.equal(await inPage('telegram', 'window.idle'), true);
  });
  await step('the columns show unread chats and who still has to sign in', async () => {
    await until('columns', async () => (await columns()).join() === 'WhatsApp|2 unread|Open it to see what is unread. New messages show here.|Open,Telegram|Not signed in|Sign in to see your messages here.|Sign in');
    assert.deepEqual(await texts('#summary'), ['2 unread']);
    await inPage('telegram', 'window.showChats()');
    await until('signed in', async () => (await columns())[1] === 'Telegram|Nothing unread|New messages show here.|');
    await notify('telegram', 'Early', 'Before any number');
  });
  await step('new messages are listed below their app, newest first, as plain text', async () => {
    await notify('whatsapp', 'Sara', 'See you at seven');
    await notify('telegram', 'سالم', 'نلتقي غدا');
    await notify('whatsapp', '<b>Omar</b>', '<img src=x onerror="document.title=1">');
    await until('list', async () => (await rows()).length === 4);
    assert.deepEqual(await rows(), ['WhatsApp|<b>Omar</b>|<img src=x onerror="document.title=1">', 'WhatsApp|Sara|See you at seven', 'Telegram|سالم|نلتقي غدا', 'Telegram|Early|Before any number']);
    assert.equal(await inShell("document.querySelectorAll('#columns .rows b b, #columns .private img').length"), 0);
    assert.equal(await inShell('document.title'), 'Hushpane');
    assert.equal(await inShell("[...document.querySelectorAll('#columns .rows time')].every((time) => /^\\d\\d:\\d\\d$/.test(time.textContent))"), true);
    assert.equal(await inShell("[...document.querySelectorAll('#columns .tip')].every((tip) => tip.hidden)"), true);
    await shot('30-home');
  });
  await step('messages sent through a service worker are shown and listed too', async () => {
    const before = (await rows()).length;
    assert.deepEqual(await inPage('whatsapp', `(async () => {
      const made = []; const Mine = window.Notification;
      window.Notification = class extends Mine { constructor(...args) { super(...args); made.push(this); } };
      const send = ServiceWorkerRegistration.prototype;
      await send.showNotification.call({}, 'Nora', { body: 'Through the worker', silent: true, actions: [{ action: 'a', title: 'Reply' }] });
      window.Notification = Mine; const shown = made.map((n) => [n.title, n.body].join()); made.forEach((n) => n.close());
      return [shown, await send.getNotifications.call({})]; })()`), [['Nora,Through the worker'], []]);
    await until('listed', async () => (await rows()).length === before + 1 && (await rows())[0] === 'WhatsApp|Nora|Through the worker');
    whats.inbox.messages.shift(); // the next steps count the messages
    await until('gone', async () => (await rows()).length === before);
  });
  await step('a page that gives no number shows "New messages", not a wrong number', async () => {
    await until('no number', async () => (await columns())[1].startsWith('Telegram|New messages|'), 9000);
    assert.deepEqual(await texts('#summary'), ['New messages'], 'no total either');
    await inPage('telegram', 'window.setBadge(5)');
    await until('number', async () => (await columns())[1].startsWith('Telegram|5 unread|'));
    assert.deepEqual(await texts('#summary'), ['7 unread']);
    assert.deepEqual(await texts('#tabs .count:not([hidden])'), ['2', '5']);
    await inPage('telegram', 'window.setBadge(0)');
    await until('read', async () => (await columns())[1].startsWith('Telegram|Nothing unread|'));
    await inPage('telegram', 'window.setBadge(1)');
  });
  await step('WhatsApp\'s number is read in Arabic too, and does not jump during a call', async () => {
    const title = (text) => inPage('whatsapp', `document.title = ${JSON.stringify(text)}; 0`);
    const count = async () => (await columns())[0].split('|')[1];
    for (const [text, wanted] of [['(٣) واتساب', '3 unread'], ['\u200f(١٢) واتساب', '12 unread'], ['(1,204) WhatsApp – Chats (7)', '1204 unread'], ['(4) WhatsApp', '4 unread']]) {
      await title(text);
      await until(text, async () => (await count()) === wanted);
    }
    await title('Incoming voice call from Sara (2)');
    await sleep(1800);
    assert.equal(await count(), '4 unread');
    await title('WhatsApp');
    await until('read', async () => (await count()) === 'Nothing unread', 2500);
    await title('(2) WhatsApp');
    await until('back', async () => (await count()) === '2 unread');
  });
  const blurred = () => inShell("[...document.querySelectorAll('#columns .rows button')].map((row) => [...row.querySelectorAll('.private')].every((el) => getComputedStyle(el).filter.includes('blur')))");
  await step('the blur covers names and messages on Home, and pointing clears only one', async () => {
    setScreens(true);
    whats.win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 75 });
    await until('all blurred', async () => (await blurred()).join() === 'true,true,true,true');
    const spot = await inShell("(() => { const r = document.querySelectorAll('#columns .rows button')[1].getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + 25) }; })()");
    whats.win.webContents.sendInputEvent({ type: 'mouseMove', ...spot });
    await until('one clear', async () => (await blurred()).join() === 'true,false,true,true');
    await shot('31-home-blurred');
    await notify('whatsapp', 'Lina', 'A new line above');
    await until('new line', async () => (await rows()).length === 5);
    assert.equal((await blurred())[0], true, 'a new message starts blurred');
    setScreens(false);
    await until('clear', async () => !(await blurred()).includes(true));
  });
  await step('clicking a message or the head of a column opens its account', async () => {
    await inShell("[...document.querySelectorAll('#columns .rows button')].find((row) => row.textContent.includes('سالم')).click()");
    await until('Telegram', () => whats.current === 'telegram' && chats.telegram.view.getVisible());
    assert.deepEqual(await inShell('window.lockApp.get().then((state) => state.messages)'), [], 'messages are only given to Home');
    await show('home');
    await inShell("document.querySelector('#columns [data-id=whatsapp]').click()");
    await until('WhatsApp', () => whats.current === 'whatsapp' && chats.whatsapp.view.getVisible());
  });
  await step('locking hides Home and its messages, and unlocking brings them back', async () => {
    await show('home');
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    const state = await inShell('window.lockApp.get()');
    assert.deepEqual([state.messages, state.accounts], [[], []]);
    assert.equal(await inShell("/Sara|Lina|unread/.test(document.body.textContent.replace(document.querySelector('.sample').textContent, ''))"), false);
    await notify('whatsapp', 'Omar', 'Sent while locked');
    await submit('locked', { current: 'sample-pass-1' });
    await until('Home', async () => (await shown()) === 'home' && (await rows()).length === 6);
    assert.equal((await rows())[0], 'WhatsApp|Omar|Sent while locked');
  });

  console.log('Two accounts');
  await step('a second Telegram account gets its own sign-in', async () => {
    const [width, height] = whats.win.getSize();
    whats.win.setSize(640, 500);
    await addAccount('telegram', 'Work');
    await ready('telegram-2');
    assert.deepEqual(whats.win.getSize(), [760, 500], 'grows, so the names fit');
    whats.win.setSize(width, height);
    await until('in front', () => whats.current === 'telegram-2' && chats['telegram-2'].view.getVisible());
    assert.equal(await inPage('telegram-2', "!!document.getElementById('auth-pages')"), true, 'the sign-in page');
    assert.notEqual(await linked('telegram-2'), await linked('telegram'));
    assert.equal(await inPage('telegram', "!!document.getElementById('auth-pages')"), false, 'the first one stays signed in');
    assert.deepEqual(await texts('#tabs .label'), ['Home', 'WhatsApp', 'Telegram', 'Work']);
    await shot('32-second-account');
  });
  await step('notifications say which account, also while blurred', async () => {
    assert.deepEqual(await notify('telegram-2', 'Hana', 'Send me the file'), ['Hana (Work)', 'Send me the file']);
    assert.deepEqual(await notify('telegram', 'Hana', 'Hello'), ['Hana (Telegram)', 'Hello']);
    assert.deepEqual(await notify('whatsapp', 'Sara', 'Hello'), ['Sara', 'Hello']);
    setScreens(true);
    await sleep(150);
    assert.deepEqual(await notify('telegram-2', 'Hana', 'Secret'), ['Telegram (Work)', 'New message']);
    assert.deepEqual(await notify('telegram', 'Hana', 'Secret'), ['Telegram', 'New message']);
    setScreens(false);
    await show('home');
    await notify('telegram-2', 'Hana', 'Open this', 'click');
    await until('Work in front', () => whats.current === 'telegram-2' && chats['telegram-2'].view.getVisible() && !chats.telegram.view.getVisible());
  });
  await step('names can be changed, but not to nothing', async () => {
    await settings();
    const rename = (n, name) => inShell(`(() => { const field = document.querySelectorAll('#names input')[${n}]; field.value = ${JSON.stringify(name)}; field.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await rename(0, '  Personal ');
    await until('renamed', () => whats.store.accounts[0].name === 'Personal');
    await rename(1, '   ');
    await sleep(200);
    assert.deepEqual(await inShell("[...document.querySelectorAll('#names input')].map((field) => field.value)"), ['Personal', 'Telegram', 'Work']);
    await shot('33-settings');
    await press('open-add');
    assert.deepEqual(await inShell("[...document.querySelectorAll('#add [name=app]')].map((choice) => [choice.value, choice.disabled, choice.checked].join())"), ['whatsapp,false,true', 'telegram,true,false']);
    await shot('34-add-account');
    await press('add-cancel');
    assert.ok((await inShell("window.lockApp.addAccount('telegram', 'Third')")).error);
    await press('close-settings');
    await until('back', () => whats.phase === 'open');
  });
  await step('four accounts work, and the bar fits in the smallest window', async () => {
    await addAccount('whatsapp', 'Shop');
    await ready('whatsapp-2');
    assert.notEqual(await linked('whatsapp-2'), await linked('whatsapp'));
    setScreens(true);
    const [width, height] = whats.win.getSize();
    assert.deepEqual(whats.win.getMinimumSize(), [760, 480]);
    // The longest names must fit too: 20 wide letters.
    for (const [size, long] of [[[1200, 800]], [[1000, 700]], [[760, 480]], [[760, 480], true], [[1000, 700], true], [[1200, 800], true]]) {
      if (long) whats.store.saveAccounts(whats.store.accounts.map(({ id }) => ({ id, name: 'W'.repeat(20) })));
      whats.win.setSize(...size);
      await sleep(1100);
      await shot(`35-bar-${size[0]}${long ? '-long' : ''}`);
      assert.equal(await inShell("document.querySelector('#tabs [aria-pressed=true] .label').offsetWidth > 20 && !getComputedStyle(document.querySelector('#tabs [aria-pressed=true] .label')).clipPath.includes('50%')"), true, 'the one in front shows its name');
      const [right, free] = await inShell("[document.getElementById('actions').getBoundingClientRect().right, innerWidth - parseFloat(getComputedStyle(document.querySelector('.bar')).paddingRight) + 1]");
      assert.ok(right <= free, `${size[0]}${long ? ' long' : ''}: ${right} of ${free}`);
    }
    whats.store.saveAccounts(whats.store.accounts.map(({ id }, i) => ({ id, name: ['Personal', 'Shop', 'Telegram', 'Work'][i] })));
    await show('home');
    await sleep(200);
    await shot('36-home-small');
    whats.win.setSize(width, height);
    await sleep(300);
    await shot('37-home-four');
    setScreens(false);
    await settings();
    assert.equal(await inShell("document.getElementById('open-add').hidden"), true);
  });
  await step('removing one account keeps the others signed in', async () => {
    const before = [await linked('whatsapp'), await linked('telegram'), await linked('telegram-2')];
    await inShell("document.querySelectorAll('#names button')[1].click()");
    assert.deepEqual(await texts('#remove-title'), ['Remove Shop (WhatsApp) from this PC?']);
    await shot('38-remove-account');
    await press('remove-cancel');
    assert.equal(whats.store.accounts.length, 4);
    await inShell("document.querySelectorAll('#names button')[1].click()");
    await press('remove-confirm');
    await until('removed', async () => !chats['whatsapp-2'] && (await texts('#names button')).length === 3);
    assert.deepEqual([await linked('whatsapp'), await linked('telegram'), await linked('telegram-2')], before);
    await inShell("window.lockApp.removeAccount('telegram')");
    assert.equal(chats.telegram, undefined);
    assert.equal(await linked('telegram-2'), before[2]);
    await press('close-settings');
    await until('Home', async () => (await shown()) === 'home');
    assert.ok((await rows()).every((row) => !row.startsWith('Telegram|')), 'its messages are gone');
    assert.equal(whats.store.accounts.map(({ id }) => id).join(), 'whatsapp,telegram-2');
  });
  await step('changing the password keeps the accounts and their names', async () => {
    const before = whats.store.accounts;
    await settings();
    await press('change');
    await until('change screen', async () => (await shown()) === 'changing');
    await submit('changing', { current: 'sample-pass-1', next: 'sample-pass-3', repeat: 'sample-pass-3' });
    await until('open', () => whats.phase === 'open');
    assert.deepEqual(whats.store.accounts, before);
    assert.equal(before.length, 2);
  });
  await step('an account that is added again starts signed out', async () => {
    const before = await linked('whatsapp');
    await addAccount('whatsapp', 'Shop');
    await ready('whatsapp-2');
    const first = await linked('whatsapp-2');
    await settings();
    await inShell("window.lockApp.removeAccount('whatsapp-2')");
    await press('close-settings');
    await addAccount('whatsapp', 'Shop');
    await ready('whatsapp-2');
    assert.notEqual(await linked('whatsapp-2'), first);
    assert.equal(await linked('whatsapp'), before);
  });
  await step('the last account stays, and nothing can be changed while locked', async () => {
    await settings();
    await inShell("window.lockApp.removeAccount('whatsapp-2').then(() => window.lockApp.removeAccount('telegram-2'))");
    assert.ok((await inShell("window.lockApp.removeAccount('whatsapp')")).error);
    assert.equal(await inShell("document.querySelector('#names button').hidden"), true);
    await inShell("document.querySelector('#open-add').click()");
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    assert.equal(await inShell("document.querySelectorAll('dialog[open]').length"), 0);
    for (const code of ["addAccount('telegram', 'x')", "removeAccount('whatsapp')"]) assert.ok((await inShell(`window.lockApp.${code}`)).error);
    await inShell("window.lockApp.renameAccount('whatsapp', 'Changed')");
    const file = path.join(app.getPath('userData'), 'lock.json');
    assert.deepEqual(new PasswordStore(file).accounts, [{ id: 'whatsapp', name: 'Personal' }], 'kept for the next start');
  });

  console.log('Safety');
  await step('a reset signs out every account and forgets the messages', async () => {
    await submit('locked', { current: 'sample-pass-3' });
    await until('Home', async () => (await shown()) === 'home');
    await addAccount('whatsapp', 'Work');
    await ready('whatsapp-2');
    const before = [await linked('whatsapp'), await linked('whatsapp-2')];
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    await press('reset-confirm');
    await until('setup', async () => (await shown()) === 'setup');
    assert.deepEqual([Object.keys(chats).sort(), whats.inbox.messages], [['telegram', 'whatsapp'], []]);
    await submit('setup', { next: 'sample-pass-2', repeat: 'sample-pass-2' });
    await ready('whatsapp');
    await addAccount('whatsapp', 'Again');
    await ready('whatsapp-2');
    const after = [await linked('whatsapp'), await linked('whatsapp-2')];
    assert.ok(after.every((value) => value && !before.includes(value)));
  });
  await step('messages on Home are never written to disk', async () => {
    const secret = 'Zebra-lantern-47';
    await notify('whatsapp', 'Sara', secret);
    await show('home');
    await until('shown', async () => (await rows()).some((row) => row.includes(secret)));
    await sleep(1500);
    const found = [];
    let looked = 0;
    for (const item of fs.readdirSync(app.getPath('userData'), { recursive: true, withFileTypes: true })) {
      if (!item.isFile()) continue;
      let data;
      try { data = fs.readFileSync(path.join(item.parentPath, item.name)); } catch { continue; } // in use by the system
      looked += 1;
      if (data.includes(secret) || data.includes(Buffer.from(secret, 'utf16le'))) found.push(item.name);
    }
    assert.ok(looked > 20, `only ${looked} files could be read`);
    assert.deepEqual(found, []);
  });
});
