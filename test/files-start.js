'use strict';
// For both tests of files from Windows: the app with both stand-in pages signed in, a folder
// with files, and a second start of the app that brings them.

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { open, until } = require('./harness');

module.exports = async (keys) => {
  const tools = await open(keys);
  const { whats, inShell, pageOf, shown, submit, setScreens } = tools;
  const { whatsapp, telegram } = whats.chats;
  const inTelegram = (code) => pageOf(telegram)(code);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-files-'));
  const make = (name, content = `inside ${name}`) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, content);
    return file;
  };
  // Resolves with the exit code of the second start.
  const sendTo = (...files) => new Promise((resolve) => {
    execFile(process.execPath, ['test/second-start.js', ...files], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, WHATSLOCK_TEST_PROFILE: app.getPath('userData') },
    }, (error) => resolve(error ? error.code : 0));
  });
  const texts = (selector) => inShell(`[...document.querySelectorAll('${selector}')].map((element) => element.textContent)`);
  const rows = () => inShell("[...document.querySelectorAll('#files > *')].map((row) => [row.querySelector('.private').textContent, row.querySelector('small').textContent])");
  const listed = (name) => until(`${name} in the list`, async () => (await texts('#places .private')).includes(name));
  const choose = async (name) => {
    await listed(name);
    await inShell(`[...document.querySelectorAll('#places > *')].find((row) => row.querySelector('.private').textContent === ${JSON.stringify(name)}).querySelector('input').click()`);
  };
  const from = (account) => inShell(`(() => { const from = document.querySelector('#place select'); from.value = '${account}'; from.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const problem = () => inShell("document.getElementById('files-problem').hidden ? '' : document.getElementById('files-problem').textContent");
  const asks = (what = 'share') => until(`${what} in front`, async () => (await shown()) === what);

  await asks('setup');
  setScreens(false);
  const begin = async () => {
    await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
    await until('both pages', async () => whats.phase === 'open' && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading() && inTelegram('!!document.getElementById("box")'));
    await inTelegram('window.showChats()');
    await until('both signed in', async () => (await inShell('window.lockApp.get()')).accounts.every((account) => account.state === 'ready'));
    await tools.show('home');
  };
  return {
    ...tools, begin, folder, make, sendTo, texts, rows, listed, choose, from, problem, asks,
    inWhatsApp: (code) => pageOf(whatsapp)(code), inTelegram,
    end: () => fs.rmSync(folder, { recursive: true, force: true }),
  };
};
