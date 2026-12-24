'use strict';
// "Mark as read": the question, one account or all of them, and what the pages get to
// see. The stand-in pages follow the rules of the real ones.

const assert = require('node:assert/strict');
const { app } = require('electron');
const { run, sleep, step, until } = require('./harness');
const start = require('./read-start');

run(async () => {
  const { whats, inShell, inWhatsApp, inTelegram, isDrawn, telegram, press, shot, text, rows, ticks, isOpen, visible, readButtons, marked, give, ask, finish, close } = await start('Control+Alt+Shift+F6');

  console.log('The question');
  await step('without anything unread there is nothing to press', async () => {
    await give({}, {}, '0,0');
    assert.deepEqual([await readButtons(), await inShell("document.getElementById('read-all').disabled")], [[false, false], true]);
  });
  const MANY = { Sara: 3, Family: 2, Ahmed: 1, 'Ahmed|1': 5, 'Lina 🌸': -1, 'سارة': 12, 'Person 30': 7, Zain: 1 };
  await step('Mark all as read ticks every account and marks nothing before it is confirmed', async () => {
    await give(MANY, { 1: 2, '-2': 0, 4: 6 }, '7,2');
    assert.deepEqual(await readButtons(), [true, true]);
    await shot('70-read-home');
    await ask('#read-all');
    assert.deepEqual([await text('read-title'), await rows(), await ticks()], ['Mark everything as read?', ['WhatsApp|7 unread chats', 'Telegram|2 unread chats'], [true, true]]);
    assert.equal(await visible(), 'read-about,read-warning,read-note,read-cancel,read-start');
    assert.equal(await text('read-about'), 'This marks the real chats as read in WhatsApp and Telegram, also on your phone.');
    await shot('71-read-ask');
    await inShell("document.querySelector('#reads input').click()");
    assert.equal(await text('read-title'), 'Mark as read?');
    await inShell("document.querySelectorAll('#reads input')[1].click()");
    assert.equal(await inShell("document.getElementById('read-start').disabled"), true);
    await press('read-cancel');
    await sleep(700);
    assert.deepEqual([await isOpen(), await marked(inWhatsApp), await marked(inTelegram), whats.reader.state], [false, [], [], null]);
  });

  console.log('Marking');
  await step('the button on one card marks only that account', async () => {
    await ask('#columns [data-read="telegram"]');
    assert.deepEqual([await text('read-title'), await ticks()], ['Mark as read?', [false, true]]);
    await shot('72-read-one');
    assert.equal(await isDrawn(telegram), false, 'it has not been opened yet, the hardest case');
    await press('read-start');
    await finish();
    assert.deepEqual([await text('read-title'), await rows(), await visible()], ['Marked as read', ['Telegram|Marked as read'], 'read-done']);
    assert.deepEqual((await marked(inTelegram)).sort(), ['-2', '1', '4'], 'also the muted one and the one marked by hand');
    assert.deepEqual([await marked(inWhatsApp), whats.current], [[], 'home']);
    await close();
  });
  await step('Telegram stays offline the whole time', async () => {
    assert.deepEqual(await inTelegram('[window.marked.length, window.marked.some(({ online }) => online), window.wasOnline]'), [3, false, false]);
  });
  await step('all accounts: every unread chat, also far down, muted, or with the same name as another', async () => {
    await give(MANY, { 1: 2, 4: 6 }, '7,1');
    await inWhatsApp('window.seen = []');
    const before = await inWhatsApp('[document.getElementById("pane-side").scrollTop, window.openChat]');
    await ask('#read-all');
    await press('read-start');
    await until('progress', async () => /^\d of 8$/.test((await rows())[0]?.split('|')[1]));
    assert.equal(await visible(), 'read-note,read-stop');
    await shot('73-read-progress');
    await finish();
    assert.deepEqual([await text('read-title'), await rows()], ['Everything is marked as read', ['WhatsApp|Marked as read', 'Telegram|Marked as read']]);
    await shot('74-read-everything');
    assert.deepEqual((await marked(inWhatsApp)).sort(), Object.keys(MANY).sort());
    assert.deepEqual((await marked(inTelegram)).sort(), ['1', '4']);
    assert.deepEqual([await inWhatsApp('window.unread'), await inTelegram('window.unread')], [{}, {}]);
    assert.deepEqual(await inWhatsApp('[document.getElementById("pane-side").scrollTop, window.openChat]'), before, 'no chat was opened');
    await close();
  });
  await step('nothing else in the menus was pressed, and the archive was left alone', async () => {
    assert.deepEqual([await inWhatsApp('window.wrong'), await inTelegram('window.wrong')], [[], []]);
    await inTelegram('window.openArchive()');
    await give({}, { 1: 1, '-77': 9 }, '0,1');
    await ask('#read-all');
    await press('read-start');
    await finish();
    assert.deepEqual([await marked(inTelegram), await inTelegram('window.unread')], [['1'], { '-77': 9 }]);
    assert.equal(await text('read-title'), 'Everything is marked as read');
    await close();
  });
  await step('WhatsApp has the focus only while its chats are marked, and is offline again after that', async () => {
    assert.equal(await inWhatsApp('window.seen.some((line) => line.startsWith("focus:visible:false:true"))'), true);
    await until('offline', () => inWhatsApp('document.hidden && !document.hasFocus()'));
    assert.match(await inWhatsApp('window.seen.at(-1)'), /^blur:hidden/);
  });
  app.once('before-quit', (event) => event.preventDefault());
});
