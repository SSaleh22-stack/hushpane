'use strict';
// For both tests of "Mark as read": the app, open on Home, with both stand-in pages signed in.

const { open, sleep, until } = require('./harness');

module.exports = async (keys) => {
  const { whats, inShell, pageOf, shown, press, show, submit, setScreens, shot } = await open(keys);
  const { whatsapp, telegram } = whats.chats;
  const inWhatsApp = (code) => pageOf(whatsapp)(code);
  const inTelegram = (code) => pageOf(telegram)(code);
  const text = (id) => inShell(`document.getElementById('${id}').textContent`);
  const rows = () => inShell("[...document.querySelectorAll('#reads > *')].map((row) => [row.querySelector('b').textContent, row.querySelector('.far').textContent].join('|'))");
  const ticks = () => inShell("[...document.querySelectorAll('#reads input')].map((box) => box.checked)");
  const isOpen = () => inShell("document.getElementById('read').open");
  const isDrawn = (chat) => Promise.race([pageOf(chat)('new Promise((resolve) => requestAnimationFrame(() => resolve(true)))'), sleep(300).then(() => false)]);
  const visible = () => inShell("['read-about', 'read-warning', 'read-left', 'read-note', 'read-cancel', 'read-start', 'read-stop', 'read-done'].filter((id) => document.getElementById(id).getClientRects().length).join()");
  const lefts = () => inShell("[...document.querySelectorAll('#read-left p')].map((line) => line.textContent)");
  const readButtons = () => inShell("[...document.querySelectorAll('#columns .read')].map((button) => !button.hidden)");
  const marked = async (inPage) => (await inPage('window.marked')).map(({ key }) => key);
  // Gives the pages unread chats, and waits until Home knows about them.
  const give = async (forWhatsApp, forTelegram, numbers) => {
    await inWhatsApp(`window.marked = []; window.setUnread(${JSON.stringify(forWhatsApp)})`);
    await inTelegram(`window.marked = []; window.setUnread(${JSON.stringify(forTelegram)})`);
    await until(`Home shows ${numbers}`, async () => (await inShell('window.lockApp.get()')).accounts.map(({ unread }) => unread).join() === numbers);
    await sleep(100);
  };
  const ask = async (which) => {
    await inShell(`document.querySelector('${which}').click()`);
    await until('the question', isOpen);
  };
  const finish = async (limit = 30_000) => { await until('done', () => whats.reader.state?.done, limit); await until('drawn', async () => (await visible()).endsWith('read-done')); };
  const close = async () => { await press('read-done'); await until('closed', async () => !(await isOpen())); };

  await until('setup screen', async () => (await shown()) === 'setup');
  setScreens(false);
  await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
  await until('both pages', async () => whats.phase === 'open' && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading() && inTelegram('!!document.getElementById("box")'));
  await inTelegram('window.showChats()');
  await show('home');
  await until('signed in', async () => (await inShell('window.lockApp.get()')).accounts.every((account) => account.state === 'ready'));

  return { whats, inShell, inWhatsApp, inTelegram, isDrawn, telegram, shown, press,
    show, submit, setScreens, shot, text, rows, ticks, isOpen, visible, lefts,
    readButtons, marked, give, ask, finish, close };
};
