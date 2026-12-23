'use strict';
// "Send to several chats": stopping, locking, the blur, and Telegram. Apart from send.js,
// because the real pauses take time and both can run side by side.

const assert = require('node:assert/strict');
const { app, powerMonitor } = require('electron');
const { open, run, sleep, step, until } = require('./harness');

run(async () => {
  const { whats, inShell, pageOf, shown, press, show, submit, setScreens, shot } = await open('Control+Alt+Shift+F7');
  const { whatsapp, telegram } = whats.chats;
  const inWhatsApp = (code) => pageOf(whatsapp)(code);
  const inTelegram = (code) => pageOf(telegram)(code);
  const texts = (selector) => inShell(`[...document.querySelectorAll('${selector}')].map((element) => element.textContent)`);
  const steps = () => inShell("[...document.querySelectorAll('#steps > *')].map((row) => [row.querySelector('.private').textContent, row.dataset.state])");
  const start = async (account, text, ...names) => {
    if (whats.current !== 'home') await show('home');
    await press('open-send');
    await until('chats', async () => (await shown()) === 'send' && (await texts('#chats .private')).length > 0);
    if (account !== 'whatsapp') {
      await inShell(`(() => { const from = document.querySelector('#order select'); from.value = '${account}'; from.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await until('its chats', async () => (await texts('#chats .private')).includes('Hana'));
    }
    await inShell(`(() => {
      for (const name of ${JSON.stringify(names)}) [...document.querySelectorAll('#chats > *')].find((one) => one.querySelector('.private').textContent === name).querySelector('input').click();
      for (const [field, value] of [['#pause', '5'], ['#order textarea', ${JSON.stringify(text)}]]) { document.querySelector(field).value = value; document.querySelector(field).dispatchEvent(new Event('input', { bubbles: true })); }
      document.getElementById('ask').click();
    })()`);
    await until('question', () => inShell("document.getElementById('confirm').open"));
  };
  const unlock = async () => {
    await until('lock screen', async () => (await shown()) === 'locked');
    await submit('locked', { current: 'sample-pass-1' });
    await until('open', () => whats.phase === 'open');
  };

  await until('setup screen', async () => (await shown()) === 'setup');
  setScreens(false);
  await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
  await until('both pages', async () => whats.phase === 'open' && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading() && inTelegram('!!document.getElementById("box")'));

  console.log('Telegram');
  await step('an account that is not signed in says so', async () => {
    await show('home');
    await press('open-send');
    // It may still be loading here; the chats come without doing anything.
    await until('chats', async () => (await texts('#chats .private')).length > 0);
    await inShell("(() => { const from = document.querySelector('#order select'); from.value = 'telegram'; from.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await until('message', async () => /not ready/.test((await texts('#chats-note'))[0]));
    assert.deepEqual(await texts('#chats .private'), []);
    await press('send-back');
    await inTelegram('window.showChats()');
    await until('signed in', async () => (await inShell('window.lockApp.get()')).accounts.every((account) => account.state === 'ready'));
  });
  await step('a draft that is already open is never overwritten', async () => {
    await start('telegram', 'Hello', 'Hana');
    await press('confirm-send');
    await until('done', () => whats.sender.state?.done, 15_000);
    await until('drawn', async () => (await texts('#steps small'))[0] === 'Not sent. There is a draft in this chat.');
    assert.deepEqual([await inTelegram('window.sent'), await inTelegram("document.getElementById('box').textContent")], [[], 'Draft for Hana']);
    await inTelegram("(() => { const box = document.getElementById('box'); box.textContent = ''; box.dispatchEvent(new Event('input')); })()");
    await press('send-done');
    await until('Home', async () => (await shown()) === 'home');
  });
  await step('people and groups get the message, a channel without a text field is skipped', async () => {
    await start('telegram', 'Hello\nfrom here', 'Hana', 'Travel channel', 'Book club');
    assert.deepEqual(await inShell("[...document.querySelectorAll('#chats > *')].map((row) => [row.querySelector('.private').textContent, row.querySelector('small').textContent].join())"),
      ['Hana,', 'Book club,Group', 'Travel channel,Group', 'Rami,Two chats have this name', 'Rami,Two chats have this name']);
    assert.equal(await inShell("document.getElementById('confirm-warning').hidden"), true, 'that rule is about WhatsApp');
    await press('confirm-send');
    await until('done', () => whats.sender.state?.done, 30_000);
    await until('drawn', async () => (await texts('#send-title'))[0] === 'Sent to 2 of 3 chats');
    assert.deepEqual(await steps(), [['Hana', 'sent'], ['Travel channel', 'failed'], ['Book club', 'sent']]);
    assert.deepEqual(await inTelegram('window.sent'), [{ to: '1', text: 'Hello\nfrom here' }, { to: '-2', text: 'Hello\nfrom here' }]);
    await press('send-done');
    await until('Home', async () => (await shown()) === 'home');
  });

  console.log('Stopping');
  await step('Stop keeps the rest unsent', async () => {
    await start('whatsapp', 'One', 'Omar', 'Family', 'Zain');
    await press('confirm-send');
    await until('first one sent', async () => (await steps())[0]?.[1] === 'sent');
    await press('send-stop');
    await until('stopped', async () => (await texts('#send-title'))[0] === 'Sent to 1 of 3 chats');
    assert.deepEqual(await steps(), [['Omar', 'sent'], ['Family', 'stopped'], ['Zain', 'stopped']]);
    await press('send-done');
  });
  await step('locking stops it too, hides everything, and after unlocking you see who got it', async () => {
    await start('whatsapp', 'Two', 'Family', 'Zain');
    await press('confirm-send');
    await until('first one sent', async () => (await steps())[0]?.[1] === 'sent');
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    const state = await inShell('window.lockApp.get()');
    assert.equal(state.sending, null);
    assert.match((await inShell("window.lockApp.listChats('whatsapp')")).error, /first/);
    assert.match((await inShell("window.lockApp.send({ account: 'whatsapp', chats: ['1'], text: 'x', pause: 5 })")).error, /first/);
    await sleep(5500);
    assert.deepEqual(await inWhatsApp('window.sent.map(({ to, text }) => [to, text].join())'), ['Omar,One', 'Family,Two']);
    await unlock();
    await until('result', async () => (await shown()) === 'send' && (await texts('#send-title'))[0] === 'Sent to 1 of 2 chats');
    assert.deepEqual(await steps(), [['Family', 'sent'], ['Zain', 'stopped']]);
    await press('send-done');
    await until('Home', async () => (await shown()) === 'home');
    assert.equal((await inShell('window.lockApp.get()')).sending, null);
  });

  console.log('Privacy');
  await step('the blur covers the names on every step', async () => {
    setScreens(true);
    const readable = (selector) => inShell(`[...document.querySelectorAll('${selector} .private')].filter((name) => getComputedStyle(name).filter === 'none').length`);
    await start('whatsapp', 'Three', 'Omar');
    assert.deepEqual([await readable('#chats'), await readable('#confirm')], [0, 0]);
    await shot('54-send-blurred');
    await press('confirm-send');
    await until('done', () => whats.sender.state?.done, 15_000);
    await until('drawn', async () => (await steps())[0]?.[1] === 'sent');
    assert.equal(await readable('#steps'), 0);
    await press('send-done');
    setScreens(false);
  });
  await step('the page itself cannot see or start any of this', async () => {
    assert.deepEqual(await inWhatsApp('[typeof act, typeof window.lockApp, typeof require]'), ['undefined', 'undefined', 'undefined']);
  });
  await step('it also works when the chat is open already', async () => {
    const before = await inWhatsApp('window.sent.length');
    assert.equal(await inWhatsApp('window.openChat'), 'Omar');
    await start('whatsapp', 'Again', 'Omar');
    await press('confirm-send');
    await until('done', () => whats.sender.state?.done, 15_000);
    assert.equal(await inWhatsApp('window.sent.length'), before + 1);
    await press('send-done');
  });
  await step('minimized, it goes on', async () => {
    const before = await inWhatsApp('window.sent.length');
    await start('whatsapp', 'Four', 'Omar', 'Person 40');
    await press('confirm-send');
    whats.win.minimize();
    await until('done', () => whats.sender.state?.done, 20_000);
    assert.equal(await inWhatsApp('window.sent.length'), before + 2);
    await until('offline', () => inWhatsApp('document.hidden'));
    whats.win.restore();
    await press('send-done');
  });
  await step('the smallest window still shows everything', async () => {
    const size = whats.win.getSize();
    whats.win.setSize(640, 480);
    await start('whatsapp', 'Five', 'Omar');
    await press('confirm-cancel');
    await sleep(150);
    await shot('55-send-small');
    const outside = await inShell("[...document.querySelectorAll('#send *')].filter((element) => element.getClientRects().length && element.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map((element) => element.id || element.className)");
    assert.deepEqual(outside, []);
    const heights = () => inShell("['chats', 'send'].map((id) => document.getElementById(id).clientHeight).concat(document.querySelector('#order textarea').clientHeight)");
    assert.ok((await heights())[0] >= 200, `the list of chats: ${await heights()}`);
    assert.ok((await heights())[2] >= 120, `the message: ${await heights()}`);
    await inShell("document.getElementById('ask').scrollIntoView()");
    await shot('56-send-small-end');
    whats.win.setSize(1200, 800);
    await sleep(200);
    assert.ok((await heights())[2] >= 250, `the message in a big window: ${await heights()}`);
    await shot('57-send-big');
    whats.win.setSize(...size);
  });
  app.once('before-quit', (event) => event.preventDefault());
});
