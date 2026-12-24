'use strict';
// Files from Windows when something is in the way: another chat opens, the page does not take
// the file, the app is locked, or it is busy with something else.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { shell } = require('electron');
const windows = require('../src/windows');
const { run, sleep, step, until } = require('./harness');
const start = require('./files-start');

run(async () => {
  const {
    whats, begin, make, folder, sendTo, texts, rows, listed, choose, from, asks, problem, end,
    inShell, inWhatsApp, inTelegram, press, submit, settings, shown, shot,
  } = await start('Control+Alt+Shift+F3');
  const contract = make('Rental contract.pdf', '%PDF-1.7 the contract');
  const added = async () => [await inWhatsApp('window.filesIn.length'), await inTelegram('window.filesIn.length')];
  await begin();

  console.log('Not added');
  await step('a chat that opens with another name gets nothing, and it can be tried again', async () => {
    await sendTo(contract);
    await asks();
    await choose('Renamed');
    await press('place-start');
    await until('problem', problem, 12_000);
    assert.equal(await problem(), 'The file was not added. The chat that opened had another name, so Hushpane stopped. Try again, or open the chat and add the file there yourself.');
    assert.deepEqual(await texts('#place-note, #place-start'), ['1 chat chosen', 'Try again']);
    assert.deepEqual(await added(), [0, 0]);
    await shot('75-files-problem');
  });
  await step('a chat without a text field', async () => {
    await choose('Closed');
    await press('place-start');
    await until('back again', async () => /cannot write/.test(await problem()) && (await asks()), 12_000);
    await listed('Closed');
    assert.deepEqual(await texts('#place-note'), ['1 chat chosen'], 'the list and the choice are still there');
    assert.deepEqual(await added(), [0, 0]);
  });
  await step('changing the account while the first list is still being read', async () => {
    for (const account of ['whatsapp', 'telegram', 'whatsapp', 'telegram']) await from(account);
    await listed('Hana');
    await sleep(2500); // the slow list of WhatsApp has come in as well by now
    assert.match((await inShell("window.lockApp.placeFiles('whatsapp', '1')")).error, /Choose a chat first/);
    assert.equal((await texts('#places .private')).includes('Omar'), false);
  });
  await step('a page that takes no files', async () => {
    await inTelegram('window.takesFiles = false');
    await from('telegram');
    await choose('Hana');
    await press('place-start');
    await until('problem', async () => /did not take it/.test(await problem()), 15_000);
    assert.equal(await inShell("document.querySelector('#place select').value"), 'telegram');
    await inTelegram('window.takesFiles = true');
    await press('place-start');
    await until('there', async () => (await added())[1] === 1);
    await until('done', () => !whats.files.waiting && whats.current === 'telegram');
    await inTelegram("document.querySelector('.popup-new-media').remove()");
  });
  await step('a file that is gone', async () => {
    const short = make('Soon gone.txt');
    await sendTo(short);
    await asks();
    fs.rmSync(short);
    await choose('Omar');
    await press('place-start');
    await until('problem', problem);
    assert.match(await problem(), /not in its folder any more/);
    await press('share-cancel');
    await asks('home');
  });
  await step('folders and too many files', async () => {
    await sendTo(folder);
    await asks();
    assert.deepEqual(await texts('#share-title, #files-problem'), ['Nothing to send', 'Hushpane can take files, but no folders. Open the folder and choose the files in it.']);
    await choose('Omar');
    assert.equal(await inShell("document.getElementById('place-start').disabled"), true);
    await sendTo(folder, contract);
    await until('the file', async () => (await rows()).length === 1);
    assert.deepEqual(await texts('#files-note'), ['Folders were left out.']);
    await sendTo(...Array.from({ length: 31 }, (_, i) => make(`Page ${i}.png`)));
    await until('refused', problem);
    assert.equal(await problem(), 'These are 31 files. Choose up to 30 at a time.');
    await press('share-cancel');
    await asks('home');
  });

  console.log('At another moment');
  await step('locking in the middle adds nothing, and the file still waits', async () => {
    const before = await added();
    await sendTo(contract);
    await asks();
    await choose('Zain'); // at the end of a long list, so it takes a moment
    await press('place-start');
    await until('busy', () => whats.files.busy);
    await inShell('window.lockApp.lock()');
    await whats.files.finished;
    await sleep(300);
    assert.deepEqual([await added(), whats.phase, whats.files.waiting], [before, 'locked', true]);
    await submit('locked', { current: 'sample-pass-1' });
    await asks();
    assert.equal(await problem(), '');
    await press('share-cancel');
    await asks('home');
  });
  await step('a click on a notification does not hide the file', async () => {
    await sendTo(contract);
    await asks();
    await inWhatsApp("(() => { const n = new Notification('Sara', { silent: true }); n.dispatchEvent(new Event('click')); n.close(); })()");
    await sleep(200);
    await asks();
    await press('share-cancel');
    await asks('home');
  });
  await step('a message that is being written is not lost: the file comes next', async () => {
    await press('open-send');
    await asks('send');
    await inShell("document.querySelector('#order textarea').value = 'Half a message'");
    await sendTo(contract);
    await until('note', () => inShell("!document.getElementById('send-file').hidden"));
    assert.equal(await shown(), 'send');
    assert.equal(await inShell("document.querySelector('#order textarea').value"), 'Half a message');
    await press('send-back');
    await asks();
    assert.equal((await rows()).length, 1);
    await press('share-cancel');
    await asks('home');
  });
  await step('Settings make room for it', async () => {
    await settings('general');
    await sendTo(contract);
    await asks();
    await press('share-cancel');
    await asks('home');
  });

  console.log('The menu "Send to"');
  await step('the switch is on from the start, and is remembered', async () => {
    await settings('general');
    const box = "document.querySelector('[data-setting=\"sendToMenu\"]')";
    assert.equal(await inShell(`${box}.checked`), true);
    await shot('76-files-settings');
    await inShell(`${box}.click()`);
    await until('saved', () => whats.store.settings.sendToMenu === false);
    await press('close-settings');
  });
  await step('its shortcut starts this app, and only this app\'s own shortcut is removed', async () => {
    const entry = { name: 'Hushpane test', appId: 'local.whatslock.dev', description: 'A test' };
    const link = path.join(folder, 'Hushpane test.lnk');
    windows.showInSendTo(true, entry, folder);
    assert.equal(shell.readShortcutLink(link).target.toLowerCase(), process.execPath.toLowerCase());
    windows.showInSendTo(false, { ...entry, appId: 'another.app' }, folder);
    assert.ok(fs.existsSync(link));
    windows.showInSendTo(false, entry, folder);
    assert.equal(fs.existsSync(link), false);
    const real = path.join(require('electron').app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo', 'Hushpane.lnk');
    const before = fs.existsSync(real);
    windows.showInSendTo(!before, { ...entry, name: 'Hushpane' });
    assert.equal(fs.existsSync(real), before, 'a test run never touches the real menu');
  });
  end();
});
