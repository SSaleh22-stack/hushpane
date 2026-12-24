'use strict';
// "Mark as read": what can stay unread, and what the app says about it. Apart from read.js,
// so that they can run side by side.

const assert = require('node:assert/strict');
const { app } = require('electron');
const { run, step } = require('./harness');
const start = require('./read-start');

run(async () => {
  const { inWhatsApp, inTelegram, press, show, shot, text, rows, lefts, marked, give, ask, finish, close } = await start('Control+Alt+Shift+F4');

  console.log('When something does not work');
  await step('chats that could not be marked are named, the others are done', async () => {
    await inTelegram("window.broken = { '-2': 'no item' }");
    await give({ Sara: 1, Omar: 2 }, { 1: 1, '-2': 3 }, '2,2');
    await ask('#read-all');
    await press('read-start');
    await finish();
    assert.deepEqual([await text('read-title'), await rows()], ['Done, except one chat', ['WhatsApp|Marked as read', 'Telegram|1 of 2 marked']]);
    assert.deepEqual(await lefts(), ['Book club in Telegram is still unread. Open it to read it.']);
    await shot('75-read-left');
    await close();
    await inTelegram('window.broken = {}');
  });
  await step('two that do not work, and one of them has the same name as a chat that does', async () => {
    await inTelegram("window.broken = { 4: 'no answer' }");
    await give({ Closed: 1, Zain: 1 }, { 4: 1, '-1005': 2 }, '2,1');
    await ask('#read-all');
    await press('read-start');
    await finish(45_000);
    assert.deepEqual([await text('read-title'), await rows()], ['Done, except 2 chats', ['WhatsApp|1 of 2 marked', 'Telegram|1 of 2 marked']]);
    assert.deepEqual([await marked(inWhatsApp), await marked(inTelegram)], [['Zain'], ['-1005']]);
    assert.deepEqual(await lefts(), ['Closed in WhatsApp is still unread. Open it to read it.', 'Rami in Telegram is still unread. Open it to read it.']);
    await close();
    await inTelegram('window.broken = {}');
  });
  await step('chats that the page counts but does not list are not called done', async () => {
    await give({}, { 1: 1, 99: 4 }, '0,2');
    await ask('#read-all');
    await press('read-start');
    await finish();
    assert.equal(await text('read-title'), 'Some chats are still unread');
    assert.match((await lefts())[0], /^Some chats in Telegram are still unread, but its chat list does not show them/);
    await close();
  });
  app.once('before-quit', (event) => event.preventDefault());
});
