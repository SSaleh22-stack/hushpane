'use strict';
// Shared by the tests that open the real app: stand-in chat pages on a local server,
// a fresh empty profile, and helpers to look at and press things.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, desktopCapturer, screen, shell } = require('electron');

// The two test windows may cover each other while they run side by side; keep drawing both.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'whatslock-test-')));

const shots = process.env.WHATSLOCK_SHOTS; // a folder for pictures
const wanted = new RegExp(process.env.WHATSLOCK_SHOTS_ONLY ?? ''); // taking them is slow
const read = (file) => fs.readFileSync(path.join(__dirname, file));
const pages = { '/': read('fake-whatsapp.html'), '/k/': read('fake-telegram.html') };
const extra = new Map(); // more files for a test: address, { type, body }
const icon = read('../src/icon.ico');
const opened = [];
const logins = []; // what the app tells Windows about starting with it; never really done
app.setLoginItemSettings = (item) => { logins.push(item); };
app.getLoginItemSettings = () => ({ executableWillLaunchAtLogin: logins.at(-1)?.openAtLogin ?? false });
shell.openExternal = async (url) => { opened.push(url); };

let requests = 0;
const seen = [];
let failed = 0;
const server = http.createServer((request, response) => {
  requests += 1;
  const { pathname } = new URL(request.url, 'http://test');
  const file = extra.get(pathname) ?? (pathname === '/favicon.ico' && { type: 'image/x-icon', body: icon });
  const page = file ? file.body : pages[pathname];
  if (file || page || pathname.startsWith('/updates')) seen.push({ pathname, headers: request.headers });
  response.writeHead(page ? 200 : 404, { 'Content-Type': file ? file.type : 'text/html; charset=utf-8' });
  response.end(page);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, limit = 8000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(40);
  }
}
async function step(name, action) {
  try {
    await action();
    console.log(`  pass  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${name}\n        ${error.message.split('\n').join('\n        ')}`);
  }
}

// keys: a quick-lock combination of its own, because the installed app may be using the real one.
async function open(keys) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const site = `http://127.0.0.1:${server.address().port}`;
  process.env.WHATSLOCK_TEST_KEYS = keys;
  process.env.WHATSLOCK_TEST_URL = `${site}/`;
  process.env.WHATSLOCK_TEST_TELEGRAM = `${site}/k/`;
  process.env.WHATSLOCK_TEST_ICONS = `${site}/favicon.ico`;
  process.env.WHATSLOCK_TEST_UPDATES = `${site}/updates`;
  const whats = require('../src/main.js');
  await until('window', () => whats.win && whats.win.isVisible());

  const inShell = (code) => whats.win.webContents.executeJavaScript(code);
  const capture = async () => {
    await sleep(350);
    const [width, height] = whats.win.getSize();
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } });
    return sources.find((item) => item.id === whats.win.getMediaSourceId())?.thumbnail;
  };
  return {
    whats,
    inShell,
    pageOf: (chat) => (code) => chat.view.webContents.executeJavaScript(code),
    shown: () => inShell("['setup','locked','home','send','share','settings','changing','failed'].filter((id) => !document.getElementById(id).hidden).join()"),
    errorIn: (id) => inShell(`document.querySelector('#${id} .error').textContent`),
    // Opens Home or an account with its button in the top bar.
    show: async (id) => {
      await inShell(`document.querySelector('#tabs [data-id="${id}"]').click()`);
      await until(`${id} in front`, () => whats.current === id);
    },
    // The button does what its text says. A test is faster than a person, so it first
    // waits until the text is up to date.
    pressBlur: async () => {
      await until('the blur button is up to date', () => inShell(
        `document.getElementById('blur').dataset.next === '${whats.privacyState(whats.chats.whatsapp).blur ? 'off' : 'on'}'`));
      await inShell("document.getElementById('blur').click()");
    },
    // One page of Settings, opened from anywhere in the app.
    settings: async (page) => {
      if (whats.phase === 'open') await inShell("document.getElementById('open-settings').click()");
      await until('settings', () => inShell("!document.getElementById('settings').hidden"));
      await inShell(`document.querySelector('[data-page="${page}"]').click()`);
    },
    press: (id) => inShell(`document.getElementById('${id}').click()`),
    submit: (id, values) => inShell(`(() => {
      const form = document.querySelector('#${id} form');
      for (const [name, value] of Object.entries(${JSON.stringify(values)})) form.elements[name].value = value;
      form.requestSubmit();
    })()`),
    setScreens: (blur, count = blur ? 2 : 1) => {
      Object.defineProperty(whats.screens, 'status', {
        configurable: true, get: () => ({ blur, reason: blur ? `${count} screens connected` : '', count }),
      });
      whats.sync();
    },
    hoverIn: async (chat, selector) => {
      const { x, y } = await chat.view.webContents.executeJavaScript(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      chat.view.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      await sleep(120);
    },
    // Where the person's own mouse is on this page, if it is: it also points at things.
    ownMouseIn: async (chat) => {
      const mouse = screen.getCursorScreenPoint();
      const frame = whats.win.getContentBounds();
      const page = chat.view.getBounds();
      const [x, y] = [mouse.x - frame.x - page.x, mouse.y - frame.y - page.y];
      if (x < 0 || y < 0 || x >= page.width || y >= page.height) return null;
      return chat.view.webContents.executeJavaScript(`document.elementFromPoint(${x}, ${y})?.closest('[id]')?.id || 'the page'`);
    },
    shot: async (name) => {
      if (!shots || !wanted.test(name)) return;
      const hidden = whats.win.isContentProtected();
      whats.win.setContentProtection(false);
      const picture = await capture();
      if (picture) fs.writeFileSync(path.join(shots, `${name}.png`), picture.toPNG());
      whats.win.setContentProtection(hidden);
    },
  };
}

// Electron adds itself to the Start menu when a test shows a notification.
function removeTestShortcut() {
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  try {
    if (shell.readShortcutLink(link).target.toLowerCase() === process.execPath.toLowerCase()) fs.rmSync(link);
  } catch { /* none was made */ }
}

function run(main) {
  const limit = setTimeout(() => { console.log('FAIL: took longer than 90 seconds'); app.exit(1); }, 90_000);
  main()
    .catch((error) => { failed += 1; console.log('FAIL', error); })
    .finally(() => {
      clearTimeout(limit);
      removeTestShortcut();
      console.log(failed ? `\n${failed} FAILED` : '\nAll checks passed');
      app.exit(failed ? 1 : 0);
    });
}

module.exports = { extra, logins, open, opened, seen, requestCount: () => requests, run, server, sleep, step, until };
