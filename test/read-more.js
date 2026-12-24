'use strict';
// "Mark as read": stopping, locking, the blur and a small window. Apart from read.js,
// so that they can run side by side.

const assert = require('node:assert/strict');
const { app, powerMonitor } = require('electron');
const { run, sleep, step, until } = require('./harness');
const start = require('./read-start');

run(async () => {
  const { whats, inShell, inWhatsApp, inTelegram, shown, press, submit, setScreens, shot, text, rows, isOpen, marked, give, ask, finish, close } = await start('Control+Alt+Shift+F5');

  console.log('Stopping and locking');
  const LONG = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Person ${i + 11}`, 1]));
  await step('Stop ends it, and says how far it was', async () => {
    await give(LONG, { 1: 1 }, '29,1');
    await ask('#read-all');
    await press('read-start');
    await until('some are done', () => whats.reader.state.steps[0].marked >= 3);
    await press('read-stop');
    await finish(5000);
    const count = whats.reader.state.steps[0].marked;
    assert.deepEqual([await text('read-title'), await rows()], ['Stopped', [`WhatsApp|${count} of 30 marked`, 'Telegram|Not marked']]);
    await sleep(1200);
    assert.deepEqual([(await marked(inWhatsApp)).length, await marked(inTelegram)], [count, []]);
    await close();
  });
  await step('the Escape key does not hide it while it runs, and other screens stay closed', async () => {
    await give(LONG, {}, '29,0');
    await ask('#read-all');
    await press('read-start');
    await until('running', () => whats.reader.running);
    await inShell("document.getElementById('read').dispatchEvent(new Event('cancel', { cancelable: true })); window.lockApp.show('telegram'); window.lockApp.openSettings(); window.lockApp.openSend()");
    await sleep(200);
    assert.deepEqual([await isOpen(), whats.current, whats.phase], [true, 'home', 'open']);
    assert.match((await inShell("window.lockApp.markRead(['whatsapp'])")).error, /still marking/);
  });
  await step('locking stops it at once, hides it, and the result is there after unlocking', async () => {
    await until('some are done', () => whats.reader.state.steps[0].marked >= 2);
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    assert.deepEqual([await isOpen(), (await inShell('window.lockApp.get()')).reading, await inShell("document.getElementById('reads').children.length")], [false, null, 0]);
    assert.match((await inShell("window.lockApp.markRead(['whatsapp'])")).error, /Home first/);
    await until('offline', () => inWhatsApp('document.hidden && !document.hasFocus()'));
    await until('ended', () => whats.reader.state.done, 8000);
    const count = (await marked(inWhatsApp)).length;
    await sleep(1200);
    assert.equal((await marked(inWhatsApp)).length, count);
    assert.ok(count < 10, `${count} chats were marked`);
    await submit('locked', { current: 'sample-pass-1' });
    await until('result', async () => (await isOpen()) && (await text('read-title')) === 'Stopped');
    await close();
  });

  console.log('Privacy and looks');
  await step('the blur covers the names of what is left', async () => {
    setScreens(true);
    await inTelegram("window.broken = { '-2': 'no item' }");
    await give({}, { '-2': 3 }, '0,1');
    await ask('#read-all');
    await press('read-start');
    await finish();
    assert.equal(await inShell("getComputedStyle(document.querySelector('#read-left .private')).filter !== 'none'"), true);
    await shot('76-read-blurred');
    await close();
    assert.equal(await inShell("document.getElementById('read-left').textContent"), '');
    setScreens(false);
  });
  await step('the page itself cannot see or start any of this', async () => {
    assert.deepEqual(await inWhatsApp('[typeof stopReading, typeof act, typeof window.lockApp]'), ['undefined', 'undefined', 'undefined']);
  });
  await step('the smallest window still shows everything', async () => {
    const size = whats.win.getSize();
    whats.win.setSize(640, 480);
    await give({ Sara: 1 }, { 1: 1 }, '1,1');
    await sleep(200);
    const outside = (box) => inShell(`[...document.querySelectorAll('${box}, ${box} *')].filter((element) => { const { right, bottom, left, top } = element.getBoundingClientRect(); return element.getClientRects().length && (right > innerWidth + 1 || left < -1 ${box === '#read' ? '|| bottom > innerHeight + 1 || top < -1' : ''}); }).map((element) => element.id || element.className)`);
    assert.deepEqual(await outside('#home'), []);
    await shot('77-read-home-small');
    await ask('#read-all');
    assert.deepEqual(await outside('#read'), []);
    await shot('78-read-ask-small');
    await press('read-cancel');
    whats.win.setSize(...size);
  });
  app.once('before-quit', (event) => event.preventDefault());
});
