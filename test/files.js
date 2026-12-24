'use strict';
// Opens the real app with stand-in pages and checks files from Windows ("Send to"): how they
// reach the app, and that they get into the chosen chat without being sent.

const assert = require('node:assert/strict');
const { run, sleep, step, until } = require('./harness');
const start = require('./files-start');

run(async () => {
  const {
    whats, begin, make, folder, sendTo, texts, rows, listed, choose, from, asks, problem, end,
    inShell, inWhatsApp, inTelegram, press, submit, setScreens, show, shot,
  } = await start('Control+Alt+Shift+F2');
  const contract = make('Rental contract.pdf', '%PDF-1.7 the contract');
  const arabic = make('تقرير السنة.docx', 'a Word file, not a real one');
  const photo = make('Kitchen.jpg', Buffer.alloc(4_300_000));
  const sent = async () => [await inWhatsApp('window.sent.length'), await inTelegram('window.sent.length')];

  console.log('How a file reaches the app');
  await step('before there is a password, a file is not kept', async () => {
    assert.equal(await sendTo(contract), 0, 'the second start ends by itself');
    await sleep(200);
    assert.equal(whats.files.waiting, false);
    await begin();
  });
  await step('while it is open: the chats are asked for at once', async () => {
    assert.equal(await sendTo(contract), 0);
    await asks();
    await listed('Omar');
    assert.deepEqual(await rows(), [['Rental contract.pdf', 'PDF, 21 bytes']]);
    assert.deepEqual(await texts('#share-title, #files-title, #place-note, #place-start'), ['Choose a chat for this file', 'File', 'Choose a chat', 'Open the chat']);
    assert.equal(await inShell("document.getElementById('place-start').disabled"), true);
    assert.equal(await inShell("document.getElementById('tabs').hidden"), true);
    assert.deepEqual(await inShell("[...document.querySelectorAll('#places > *')].filter((row) => row.querySelector('.private').textContent === 'Ahmed').map((row) => row.querySelector('input').disabled)"), [true, true], 'chats with the same name');
    await choose('Omar');
    assert.deepEqual(await texts('#place-note'), ['1 chat chosen']);
    await sleep(150);
    await shot('70-files');
  });
  await step('another file takes the place of the first one, and the chosen chat stays', async () => {
    await sendTo(contract, arabic, photo);
    await until('three files', async () => (await rows()).length === 3);
    assert.deepEqual(await rows(), [['Rental contract.pdf', 'PDF, 21 bytes'], ['تقرير السنة.docx', 'Word document, 27 bytes'], ['Kitchen.jpg', 'Photo, 4.1 MB']]);
    assert.deepEqual(await texts('#share-title, #files-title, #place-note'), ['Choose a chat for 3 files', '3 files', '1 chat chosen']);
    await shot('71-files-several');
  });
  await step('while it is locked: it only says that a file is waiting', async () => {
    await inShell('window.lockApp.lock()');
    await asks('locked');
    assert.equal(await inShell("document.getElementById('file-waiting').hidden"), false);
    assert.doesNotMatch(JSON.stringify(await inShell('window.lockApp.get()')), /contract|Kitchen|Omar/);
    assert.doesNotMatch(await inShell('document.body.innerHTML'), /contract|Kitchen|Omar/, 'no names stay behind');
    await sendTo(contract);
    await sleep(150);
    assert.equal(whats.phase, 'locked');
    await shot('72-files-locked');
    await submit('locked', { current: 'sample-pass-1' });
    await asks();
    await listed('Omar');
    assert.deepEqual(await rows(), [['Rental contract.pdf', 'PDF, 21 bytes']], 'the newest one');
    assert.equal(await inShell("document.getElementById('place-start').disabled"), true, 'and no chat is chosen');
  });
  await step('Cancel forgets the file', async () => {
    await press('share-cancel');
    await asks('home');
    assert.equal(whats.files.waiting, false);
    assert.doesNotMatch(await inShell('document.body.innerHTML'), /contract/);
  });

  console.log('Into the chat');
  await step('WhatsApp: the file waits in the chosen chat, and nothing is sent', async () => {
    await sendTo(contract, arabic);
    await asks();
    await choose('سارة');
    await press('place-start');
    await until('in front', () => whats.current === 'whatsapp' && !whats.files.waiting);
    await until('there', () => inWhatsApp('window.filesIn.length'));
    assert.deepEqual(await inWhatsApp('window.filesIn'), [{ to: 'سارة', visible: true, files: [
      { name: 'Rental contract.pdf', size: 21, type: 'application/pdf', start: '%PDF-1.7 the' },
      { name: 'تقرير السنة.docx', size: 27, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', start: 'a Word file,' },
    ] }]);
    assert.deepEqual(await sent(), [0, 0]);
    assert.equal(await inWhatsApp('typeof window.filesToAdd'), 'undefined');
    assert.equal(whats.chats.whatsapp.view.webContents.debugger.isAttached(), false);
    assert.doesNotMatch(await inShell('document.body.innerHTML'), /contract/);
    await shot('73-files-placed');
  });
  await step('a draft in that chat stays', async () => {
    await sendTo(contract);
    await asks();
    await choose('Draft');
    await press('place-start');
    await until('there', () => inWhatsApp('window.filesIn.length === 2'));
    assert.deepEqual([await inWhatsApp('window.filesIn[1].to'), await inWhatsApp("document.getElementById('box').textContent")], ['Draft', 'Not finished']);
  });
  await step('Telegram: a very big file gets there quickly', async () => {
    const big = make('Holiday.mp4', '');
    require('node:fs').truncateSync(big, 900_000_000);
    await sendTo(big);
    await asks();
    await from('telegram');
    await choose('Hana');
    assert.deepEqual(await rows(), [['Holiday.mp4', 'Video, 858 MB']]);
    const began = Date.now();
    await press('place-start');
    await until('there', () => inTelegram('window.filesIn.length'));
    assert.ok(Date.now() - began < 4000, `${Date.now() - began} ms`);
    assert.deepEqual(await inTelegram('window.filesIn'), [{ to: '1', files: [{ name: 'Holiday.mp4', size: 900_000_000, type: 'video/mp4' }] }]);
    await until('in front', () => whats.current === 'telegram' && !whats.files.waiting);
    assert.deepEqual(await sent(), [0, 0]);
  });
  await step('a file that still waits in another chat is not mixed with the new one', async () => {
    await sendTo(contract);
    await asks();
    await from('telegram');
    await choose('Book club');
    await press('place-start');
    await until('problem', problem);
    assert.match(await problem(), /^The file was not added\. Another file is still waiting to be sent in this account/);
    assert.deepEqual([await inTelegram('window.filesIn[0].files.length'), await inTelegram("document.getElementById('open-name').textContent")], [1, 'Hana']);
    await inTelegram("document.querySelector('.popup-new-media').remove()");
    await press('place-start');
    await until('there', () => inTelegram('window.filesIn.length === 2'));
    assert.equal(await inTelegram('window.filesIn[1].to'), '-2');
    await until('done', () => !whats.files.waiting);
    await show('home');
  });
  await step('the blur also covers the names of files and chats here', async () => {
    setScreens(true);
    await sendTo(contract);
    await asks();
    await listed('Omar');
    const blurs = await inShell("['#files .private', '#places .private'].map((name) => getComputedStyle(document.querySelector(name)).filter)");
    assert.deepEqual(blurs, ['blur(6px)', 'blur(6px)']);
    await shot('74-files-blurred');
    setScreens(false);
    await press('share-cancel');
    await asks('home');
  });
  assert.ok(folder);
  end();
});
