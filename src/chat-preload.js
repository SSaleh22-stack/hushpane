'use strict';
// Runs before the page's own code. The page gets no access to Node or to the app.
// It can only cause four things: bring the window to the front, add a line to the
// messages on Home, give the number of unread chats, and play the sound that the user chose.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Nothing for a sign-in page of another site, like Microsoft's. Such a page stays as it is.
const start = ipcRenderer.sendSync('chat:start', location.href);

// How strong the blur is. The style sheets multiply their own numbers with this.
const STRENGTH = `html[data-wl-strength="light"] { --wl-strength: .9 !important; }
html[data-wl-strength="strong"] { --wl-strength: 1.6 !important; }`;

function markBlur({ blur, strength }) {
  const root = document.documentElement;
  if (!root) return false;
  root.toggleAttribute('data-wl-clear', !blur);
  root.setAttribute('data-wl-strength', strength);
  return true;
}

// This function runs inside the page itself, so it must be self-contained.
function installInPage(name, { tone, news }, initial, tell) {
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
  // Outlook gives no number: only that there is a new email.
  Navigator.prototype.setAppBadge = async function setAppBadge(count) {
    tell.unread(count === undefined ? null : Number(count) || 0);
    if (count === undefined && news) tellNews();
  };
  Navigator.prototype.clearAppBadge = async function clearAppBadge() { tell.unread(0); };

  // --- The sound of new messages --------------------------------------------------
  // The pages play a file of their own with a new message, not a sound of Windows. When the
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
  // Outlook plays its files in another way, also those for the calendar. The page may go on as
  // if they were heard. Longer ones are not sounds of notifications.
  const LONGEST_TONE = 10;
  const source = window.AudioBufferSourceNode?.prototype;
  if (tone?.mixed && source) {
    const nativeStart = source.start;
    source.start = function start(...when) {
      if (state.sound !== 'own' && !this.loop && this.buffer?.duration < LONGEST_TONE) {
        this.disconnect();
        if (state.sound === 'app') tell.tone();
      }
      return nativeStart.apply(this, when);
    };
  }

  // --- Notifications without names while blurred or locked ---------------------
  // With more accounts in the same app, the title also says which one it is.
  const withAccount = (title) => (state.account && state.account !== title ? `${title} (${state.account})` : title);
  const live = new Set();
  const redact = (options) => ({
    body: news ? 'New email' : 'New message', tag: options?.tag, silent: options?.silent, data: options?.data,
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

  // Outlook gets its notifications through a service of the browser that Electron does not have.
  // Without it, the page does not offer them. But it still marks the app's icon for each new
  // email that it would tell about, and that is the moment for a notification. The mark does not
  // say who wrote. Outlook plays its own sound, so this one has none.
  const NEWS_TIME = 1_000; // emails that come together make one notification
  let telling = false;
  if (news) delete window.PushManager;
  function tellNews() {
    if (telling) return;
    telling = true;
    setTimeout(() => {
      telling = false;
      // Outlook tells by itself about emails for which the user made a rule.
      if (state.quiet || !NativeNotification || performance.now() - noticedAt < NOTICE_TIME) return;
      const notification = new NativeNotification(withAccount(name), { body: 'New email', silent: true });
      notification.addEventListener('click', () => tell.click());
    }, NEWS_TIME);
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

// Outlook writes the number of unread emails next to the folder. The Inbox has another name in
// each language, so it is the folder that is chosen while the address says Inbox. The address
// and the folders do not change in the same moment, so this must stay the same for a while.
// Without a list of folders on the page, there is no number.
const INBOX = /^\/mail\/(\d+\/|[^/]+@[^/]+\/)?(inbox(\/|$)|$)/i;
const LOOKS = 3;
let inboxName = 'inbox';
let chosenName = '';
let chosenFor = 0; // looks
function countInFolders() {
  const folders = [...document.querySelectorAll('[role="treeitem"][data-folder-name]')];
  const nameOf = (folder) => folder.getAttribute('data-folder-name');
  const chosen = INBOX.test(location.pathname) ? folders.find((folder) => folder.getAttribute('aria-selected') === 'true') : null;
  const name = chosen ? nameOf(chosen) : '';
  chosenFor = name && name === chosenName ? chosenFor + 1 : 1;
  chosenName = name;
  if (name && chosenFor >= LOOKS) inboxName = name;

  const inbox = folders.find((folder) => nameOf(folder) === inboxName);
  if (!inbox) return undefined;
  const number = [...inbox.querySelectorAll('span')].find((part) => !part.children.length && /^\d+$/.test(part.textContent.trim()));
  return number ? Number(number.textContent) : 0;
}

let badge = 0;
let reported = '';
function report(signs) {
  const has = (selector) => Boolean(selector && document.querySelector(selector));
  const state = has(signs.ready) ? 'ready' : has(signs.signIn) ? 'signin' : 'loading';
  const counted = signs.countInFolders ? countInFolders() : signs.countInTitle ? countInTitle() : badge;
  const uncounted = counted === undefined;
  const unread = uncounted ? badge : counted; // badge is null when only something new is known
  if (reported === `${state} ${unread} ${uncounted}`) return;
  reported = `${state} ${unread} ${uncounted}`;
  ipcRenderer.send('chat:report', { state, unread, uncounted });
}

function begin({ name, css, signs, privacy }) {
  webFrame.insertCSS(css + STRENGTH, { cssOrigin: 'user' });
  let latest = privacy;
  if (!markBlur(privacy)) {
    new MutationObserver((_, observer) => {
      if (markBlur(latest)) observer.disconnect();
    }).observe(document, { childList: true });
  }
  const updatePage = contextBridge.executeInMainWorld({
    func: installInPage,
    args: [name, { tone: signs?.tone ?? null, news: signs?.news === true }, privacy, {
      click: () => ipcRenderer.send('chat:activate'),
      tone: () => ipcRenderer.send('chat:tone'),
      message: (from, text) => ipcRenderer.send('chat:message', from, text),
      unread: (count) => { badge = count; },
    }],
  });
  if (signs) setInterval(report, 500, signs);
  ipcRenderer.on('privacy', (_event, next) => {
    latest = next;
    markBlur(next);
    updatePage(next);
  });
}
if (start) begin(start);
