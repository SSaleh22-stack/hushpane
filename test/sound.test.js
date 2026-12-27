'use strict';
// The sound of notifications: what the app puts in the chat pages, in plain Node with a
// stand-in for the page, and the sounds that the app makes. Run: node --test test/sound.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8');
const TONES = {
  whatsapp: { file: '^https://static\\.whatsapp\\.net/[^?#]+\\.mp3', sure: false },
  telegram: { file: '/assets/audio/notification\\.mp3$', sure: true },
};
const STATIC = 'https://static.whatsapp.net/rsrc.php/yW/r';

// The page of a chat app, with only the parts that the app changes.
function openPage(tone, sound = 'own') {
  const page = { sent: [], played: [], shown: [], now: 10_000 };
  const channels = {};
  const privacy = { blur: false, strength: 'normal', away: false, working: false, private: false, quiet: false, sound, account: '' };
  const window = {
    addEventListener() {}, setInterval() {}, console, location: new URL('https://chat.example/'), performance: { now: () => page.now }, DOMException, Event, EventTarget,
    Document: class { get hidden() { return false; } get visibilityState() { return 'visible'; } hasFocus() { return true; } },
    HTMLMediaElement: class {
      constructor(src, loop = false) { Object.assign(this, { src, loop, autoplay: false, stops: 0 }); }
      play() { page.played.push(this.src.split('/').at(-1)); return Promise.resolve('played'); }
      pause() { this.stops += 1; }
    },
    Navigator: class {},
    Notification: class extends EventTarget {
      constructor(title, options) { super(); page.shown.push({ title, ...options }); }
      close() {}
    },
  };
  window.HTMLVideoElement = class extends window.HTMLMediaElement {};
  window.window = window;
  window.document = Object.assign(new window.Document(), { documentElement: { toggleAttribute() {}, setAttribute() {} }, dispatchEvent() {}, title: '' });
  window.require = () => ({
    contextBridge: { executeInMainWorld: ({ func, args }) => func(...args) },
    ipcRenderer: {
      sendSync: () => ({ name: 'App', css: '', signs: tone && { ready: 'x', signIn: 'y', tone }, privacy }),
      send: (...message) => page.sent.push(message),
      on: (channel, action) => { channels[channel] = action; },
    },
    webFrame: { insertCSS() {} },
  });
  vm.runInNewContext(read('chat-preload.js'), window);
  page.set = (change) => channels.privacy(null, Object.assign(privacy, change) && { ...privacy });
  page.sound = (src, loop) => new window.HTMLMediaElement(src, loop);
  page.notify = (options) => new window.Notification('Sara', { body: 'Hello', ...options });
  page.tones = () => page.sent.filter(([channel]) => channel === 'chat:tone').length;
  return page;
}

test('the files are the ones that the app looks for', () => {
  const main = read('main.js');
  for (const { file, sure } of Object.values(TONES)) assert.ok(main.includes(`tone: { file: '${file.replaceAll('\\', '\\\\')}', sure: ${sure} }`), file);
});

test('Telegram: muted, another sound, and its own again; calls always ring', async () => {
  const page = openPage(TONES.telegram);
  const message = page.sound('https://web.telegram.org/k/assets/audio/notification.mp3');
  const call = page.sound('https://web.telegram.org/k/assets/audio/call_incoming.mp3', true);
  const sent = page.sound('https://web.telegram.org/k/assets/audio/message_sent.mp3');
  await message.play();
  page.notify({ silent: false });
  assert.deepEqual(page.played.splice(0), ['notification.mp3']);
  assert.equal(page.shown.pop().silent, false, 'nothing is changed until the user wants it');

  page.set({ sound: 'none' });
  message.autoplay = true; // Telegram's starts by itself too
  assert.equal(await message.play(), undefined, 'the page does not notice');
  assert.deepEqual([page.played.length, message.autoplay, message.stops], [0, false, 1]);
  page.notify({ silent: false });
  assert.equal(page.shown.pop().silent, true, 'nor a sound of Windows');
  await call.play();
  await sent.play();
  assert.deepEqual(page.played.splice(0), ['call_incoming.mp3', 'message_sent.mp3']);
  assert.equal(page.tones(), 0);

  page.set({ sound: 'app' });
  await message.play();
  page.notify({ silent: true }); // sent without sound: Telegram does not play its file either
  assert.deepEqual([page.played.length, page.tones(), page.shown.pop().silent], [0, 1, true]);
  page.set({ sound: 'own' });
  await message.play();
  assert.deepEqual([page.played, page.tones()], [['notification.mp3'], 1]);
});

test('WhatsApp: the file that comes with a notification is the one, and voice messages stay', async () => {
  const page = openPage(TONES.whatsapp, 'app');
  const message = page.sound(`${STATIC}/tone.mp3`);
  const between = page.sound(`${STATIC}/between-voice-messages.mp3`);
  const voice = page.sound('blob:https://web.whatsapp.com/1');
  const call = page.sound(`${STATIC}/ring.mp3`, true);
  await message.play();
  assert.deepEqual([page.played.splice(0), page.tones()], [['tone.mp3'], 0], 'as long as it is not known, its own sound is better than none');
  page.now += 60_000;
  page.notify({ silent: true });
  page.now += 100;
  await message.play();
  assert.deepEqual([page.played.length, page.tones()], [0, 1]);
  page.now += 60_000;
  await message.play();
  assert.deepEqual([page.played.length, page.tones()], [0, 2], 'known now, also without a notification');
  for (const other of [between, voice, call]) await other.play();
  assert.deepEqual(page.played.splice(0), ['between-voice-messages.mp3', '1', 'ring.mp3']);

  page.set({ sound: 'none' });
  for (const other of [message, voice, call]) await other.play();
  assert.deepEqual([page.played.splice(0), page.tones()], [['1', 'ring.mp3'], 2]);
});

test('muted from the start, WhatsApp makes no sound for the first message either', async () => {
  const page = openPage(TONES.whatsapp, 'none');
  await page.sound(`${STATIC}/tone.mp3`).play();
  assert.deepEqual([page.played.length, page.tones()], [0, 0]);
});

test('names stay hidden with every choice of sound', () => {
  const page = openPage(TONES.whatsapp);
  for (const sound of ['own', 'app', 'none']) {
    page.set({ private: true, sound });
    page.notify({ silent: true, icon: 'https://example.com/face.png' });
    const { title, body, icon, silent } = page.shown.pop();
    assert.deepEqual([title, body, icon, silent], ['App', 'New message', undefined, true]);
  }
  page.set({ private: false, quiet: true, sound: 'none' });
  page.notify();
  assert.equal(page.shown.length, 0, 'a quiet account shows none at all');
});

test('the sounds in Settings are the ones that the app can make', () => {
  const made = vm.runInNewContext(`${read('shell', 'sounds.js')};[Object.keys(SOUNDS), Object.values(SOUNDS).every(({ ring, tones }) => RINGS[ring] && tones.length)]`);
  const page = read('shell', 'index.html');
  const offered = [...page.matchAll(/name="sound" value="(\w+)"/g)].map(([, name]) => name);
  assert.deepEqual(offered, ['own', ...made[0]]);
  assert.equal(made[1], true);
  const { isAllowed } = require('../src/settings');
  for (const name of offered) assert.equal(isAllowed('sound', name), true, name);
  assert.equal(isAllowed('sound', 'constructor'), false);
});
