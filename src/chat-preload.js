'use strict';
// Runs before the chat page's own code. The page gets no access to Node or to the app.
// It can only cause four things: bring the window to the front, add a line to the
// messages on Home, give the number of unread chats, and play the sound that the user chose.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

const { name, css, signs, privacy } = ipcRenderer.sendSync('chat:start');

// How strong the blur is. The style sheets multiply their own numbers with this.
const STRENGTH = `html[data-wl-strength="light"] { --wl-strength: .9 !important; }
html[data-wl-strength="strong"] { --wl-strength: 1.6 !important; }`;
webFrame.insertCSS(css + STRENGTH, { cssOrigin: 'user' });

function markBlur({ blur, strength }) {
  const root = document.documentElement;
  if (!root) return false;
  root.toggleAttribute('data-wl-clear', !blur);
  root.setAttribute('data-wl-strength', strength);
  return true;
}

let latest = privacy;
if (!markBlur(privacy)) {
  new MutationObserver((_, observer) => {
    if (markBlur(latest)) observer.disconnect();
  }).observe(document, { childList: true });
}

// This function runs inside the page itself, so it must be self-contained.
function installInPage(name, tone, initial, tell) {
  let state = initial;

  // --- Offline while minimized, locked or behind the other app -----------------
  // Chat pages show you as online while they are visible and focused.
  // While we are "away", the page is told that it is hidden and not focused. While the app
  // marks chats as read out of sight, it is told the opposite: WhatsApp waits for that.
  const proto = Document.prototype;
  const nativeHidden = Object.getOwnPropertyDescriptor(proto, 'hidden').get;
  const nativeVisibility = Object.getOwnPropertyDescriptor(proto, 'visibilityState').get;
  const nativeHasFocus = proto.hasFocus;

  Object.defineProperty(proto, 'hidden', {
    configurable: true, enumerable: true,
    get() { return state.away || (!state.working && nativeHidden.call(this)); },
  });
  Object.defineProperty(proto, 'visibilityState', {
    configurable: true, enumerable: true,
    get() { return state.away ? 'hidden' : state.working ? 'visible' : nativeVisibility.call(this); },
  });
  proto.hasFocus = function hasFocus() { return !state.away && (state.working || nativeHasFocus.call(this)); };

  window.addEventListener('focus', (event) => {
    if (state.away) event.stopImmediatePropagation();
  }, true);

  // --- No separate small windows ------------------------------------------------
  // A video (or chat) in a window of its own would stay on screen after locking.
  Object.defineProperty(proto, 'pictureInPictureEnabled', { configurable: true, enumerable: true, get: () => false });
  HTMLVideoElement.prototype.requestPictureInPicture = async function requestPictureInPicture() {
    throw new DOMException('Picture-in-Picture is turned off.', 'NotSupportedError');
  };
  delete window.documentPictureInPicture;

  // --- Number of unread chats -----------------------------------------------------
  // Telegram's page gives this number to be shown on an app's icon. Home shows it instead.
  Navigator.prototype.setAppBadge = async function setAppBadge(count) { tell.unread(Number(count) || 0); };
  Navigator.prototype.clearAppBadge = async function clearAppBadge() { tell.unread(0); };

  // --- The sound of new messages --------------------------------------------------
  // Both pages play a file of their own with a new message, not a sound of Windows. When the
  // user turned sounds off or chose another one, that file stays silent. state.sound says so:
  // "own", "none", or "app", and then the app plays its sound at this moment. So it follows
  // what the user set in the page, like chats without sound. Calls and voice messages are other
  // files and are never stopped.
  const media = HTMLMediaElement.prototype;
  const { pause: nativePause, play: nativePlay } = media;
  const NOTICE_TIME = 3_000;
  let noticedAt = -Infinity;
  let toneFile = '';
  const isTone = (element) => {
    if (!tone || element.loop || !new RegExp(tone.file).test(element.src)) return false;
    // In WhatsApp more short sounds have a name like this. The one that comes with a
    // notification is the right one. Without any sound, the others may stay silent too.
    if (tone.sure || performance.now() - noticedAt < NOTICE_TIME) toneFile = element.src;
    return element.src === toneFile || state.sound === 'none';
  };
  media.play = function play() {
    if (!isTone(this) || state.sound === 'own') return nativePlay.call(this);
    this.autoplay = false; // Telegram's would also start by itself
    nativePause.call(this);
    if (state.sound === 'app') tell.tone();
    return Promise.resolve();
  };

  // --- Notifications without names while blurred or locked ---------------------
  // With more accounts in the same app, the title also says which one it is.
  const withAccount = (title) => (state.account && state.account !== title ? `${title} (${state.account})` : title);
  const live = new Set();
  const redact = (options) => ({
    body: 'New message', tag: options?.tag, silent: options?.silent, data: options?.data,
  });

  // For an account without notifications: the page gets something that behaves like a
  // notification, but Windows never sees it.
  const unseen = (title, options) => Object.assign(new EventTarget(), {
    title: String(title), body: String(options?.body ?? ''), tag: String(options?.tag ?? ''), data: options?.data ?? null,
    onclick: null, onclose: null, onerror: null, onshow: null, close() {},
  });

  const NativeNotification = window.Notification;
  if (NativeNotification) {
    window.Notification = class Notification extends NativeNotification {
      constructor(title, options) {
        noticedAt = performance.now();
        if (state.quiet) {
          tell.message(String(title), String(options?.body ?? ''));
          return unseen(title, options);
        }
        const hide = state.private;
        const shown = hide ? redact(options) : options;
        super(withAccount(hide ? name : title), state.sound === 'own' ? shown : { ...shown, silent: true });
        tell.message(String(title), String(options?.body ?? ''));
        if (!hide) live.add(this);
        this.addEventListener('close', () => live.delete(this));
        this.addEventListener('click', () => tell.click());
      }
    };
  }

  // Electron never shows notifications that a page sends through its service worker, so
  // they become normal ones. (Those cannot have buttons.)
  const registration = window.ServiceWorkerRegistration?.prototype;
  if (registration?.showNotification && NativeNotification) {
    registration.showNotification = async function showNotification(title, options) {
      new window.Notification(title, { ...options, actions: [] });
    };
    registration.getNotifications = async function getNotifications() { return []; };
  }

  return (next) => {
    const before = state;
    state = next;
    if ((next.private && !before.private) || (next.quiet && !before.quiet)) {
      for (const notification of live) notification.close();
      live.clear();
    }
    if (next.away !== before.away) {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      if (next.away) window.dispatchEvent(new Event('blur'));
      else if (document.hasFocus()) window.dispatchEvent(new Event('focus'));
    }
  };
}

let badge = 0;
const updatePage = contextBridge.executeInMainWorld({
  func: installInPage,
  args: [name, signs?.tone ?? null, privacy, {
    click: () => ipcRenderer.send('chat:activate'),
    tone: () => ipcRenderer.send('chat:tone'),
    message: (from, text) => ipcRenderer.send('chat:message', from, text),
    unread: (count) => { badge = count; },
  }],
});

// --- What Home shows about this account -------------------------------------------
// WhatsApp puts the number in front of its title, in the digits of its own language:
// "(3) WhatsApp" or "(٣) واتساب". During a call the title blinks between that and other
// text, so without a number the last one stays for a moment.
const BLINK_TIME = 5_000;
let titleCount = 0;
let titleName = '';
let countedAt = 0;
function countInTitle() {
  const title = document.title.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const found = /^\(([0-9٠-٩۰-۹.,٬’'\s]+)\)\s*/.exec(title);
  if (found) {
    titleCount = Number([...found[1]].filter((c) => /[0-9٠-٩۰-۹]/.test(c)).map((c) => c.codePointAt(0) & 15).join(''));
    titleName = title.slice(found[0].length);
    countedAt = Date.now();
  } else if (title === titleName || Date.now() - countedAt > BLINK_TIME) {
    titleCount = 0;
  }
  return titleCount;
}

let reported = '';
function report() {
  const has = (selector) => Boolean(selector && document.querySelector(selector));
  const state = has(signs.ready) ? 'ready' : has(signs.signIn) ? 'signin' : 'loading';
  const unread = signs.countInTitle ? countInTitle() : badge;
  if (reported === `${state} ${unread}`) return;
  reported = `${state} ${unread}`;
  ipcRenderer.send('chat:report', { state, unread });
}
if (signs) setInterval(report, 500);

ipcRenderer.on('privacy', (_event, next) => {
  latest = next;
  markBlur(next);
  updatePage(next);
});
