'use strict';
// Files from Windows when the app is not open yet, and when it is closed while they wait.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { open, run, sleep, step, until } = require('./harness');
const { PasswordStore } = require('../src/password');

run(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-files-'));
  const file = path.join(folder, 'Rental contract.pdf');
  fs.writeFileSync(file, 'x');
  await new PasswordStore(path.join(app.getPath('userData'), 'lock.json')).set('sample-pass-1');
  process.argv.push(file); // the way Windows starts the app for "Send to"
  const { whats, inShell, shown, submit, press } = await open('Control+Alt+Shift+F1');
  const names = () => inShell("[...document.querySelectorAll('#files .private')].map((name) => name.textContent)");
  const unlock = () => submit('locked', { current: 'sample-pass-1' });

  await step('the app opens locked and only says that a file is waiting', async () => {
    await until('locked', async () => (await shown()) === 'locked');
    assert.equal(await inShell("document.getElementById('file-waiting').hidden"), false);
    assert.doesNotMatch(await inShell('document.body.innerHTML'), /contract/);
  });
  await step('after the password it asks for a chat, also while the accounts still load', async () => {
    await unlock();
    await until('files', async () => (await shown()) === 'share');
    assert.deepEqual(await names(), ['Rental contract.pdf']);
    await until('chats', () => inShell("[...document.querySelectorAll('#places .private')].some((name) => name.textContent === 'Omar')"));
    await inShell("[...document.querySelectorAll('#places > *')].find((row) => row.querySelector('.private').textContent === 'Omar').querySelector('input').click()");
    await press('place-start');
    await until('in the chat', () => whats.chats.whatsapp.view.webContents.executeJavaScript("window.filesIn[0]?.to === 'Omar'"));
  });
  await step('the X button forgets a file that waits, also when the app keeps running', async () => {
    whats.store.saveSetting('keepRunning', true);
    whats.files.take([file]);
    whats.win.close();
    await until('hidden', () => !whats.win.isVisible());
    assert.deepEqual([whats.phase, whats.files.waiting], ['locked', false]);
    whats.win.show();
    await unlock();
    await until('open', () => whats.phase === 'open');
    await sleep(100);
    assert.equal(await shown(), 'home');
  });
  fs.rmSync(folder, { recursive: true, force: true });
});
