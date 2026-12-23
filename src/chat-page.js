'use strict';
// One account inside the window: the official web page of its chat app, its own sign-in
// on this PC, and what that page may do.

const path = require('node:path');
const { app, Menu, WebContentsView, nativeTheme, session, shell } = require('electron');
const { act } = require('./chat-actions');

const ALLOWED_PERMISSIONS = new Set([
  'notifications', 'media', 'fullscreen', 'clipboard-sanitized-write', 'persistent-storage',
]);

function openOutside(url) {
  let protocol = '';
  try { ({ protocol } = new URL(url)); } catch { return; }
  if (['https:', 'http:', 'mailto:'].includes(protocol)) shell.openExternal(url);
}

// How long a page may take to start before Home stops calling it "loading".
const START_TIME = 30_000;
// How soon after a message the page's unread number must have changed.
const COUNT_TIME = 5_000;
// Code of the app on a chat page runs in a world of its own, away from the page's code.
const OWN_WORLD = 1001;
const ANSWER_TIME = 60_000;
// The size of a page while the app uses it out of sight. Lists only hold the rows that fit
// on the page and a hidden page is drawn once a second, so a high page has most rows at once.
// Electron does not resize hidden pages, but it can make them believe in another size.
const WORK_SIZE = { width: 1200, height: 5000 };

class ChatPage {
  #start;
  #sent = '';
  #openedAt = 0;
  #report = { state: 'loading', unread: 0 };
  #countWorks = false; // true once the page has given a number above zero
  #working = 0; // how many things the app is doing on the page now
  #enlarged = null; // null: not known, for a new page

  // window: the window it is shown in. inFront: is the user looking at this page?
  // inUse: is a message to several chats being sent from it?
  // changed: called when the page fails or recovers.
  constructor({ kind, name, startUrl, partition, css, signs, parts }, { window, inFront, inUse, changed }) {
    Object.assign(this, { kind, name, startUrl, partition, css, signs, parts, window, inFront, inUse, changed });
    this.#start = new URL(startUrl);
    this.view = null;
    this.loadFailed = false;
    this.fullscreen = false;
  }

  // The page's own address: the same site, and the same part of it.
  #isOwn(url) {
    try {
      const { origin, pathname } = new URL(url);
      return origin === this.#start.origin && pathname.startsWith(this.#start.pathname);
    } catch {
      return false;
    }
  }

  // The page's other addresses are of no use in a browser that is not signed in.
  #openOutside(url) {
    if (!URL.canParse(url) || new URL(url).origin !== this.#start.origin) openOutside(url);
  }

  prepareSession() {
    const own = session.fromPartition(this.partition);
    // WhatsApp Web refuses browsers it does not know. This is Chromium's own
    // identity with the app and Electron names removed.
    own.setUserAgent(
      app.userAgentFallback.split(' ').filter((part) => !/^(Electron|WhatsLock)\//i.test(part)).join(' '),
    );
    own.setPermissionRequestHandler((contents, permission, done, details) => {
      done(this.owns(contents)
        && this.#isOwn(details.requestingUrl)
        && ALLOWED_PERMISSIONS.has(permission)
        && (permission !== 'media' || this.inFront()));
    });
    own.setPermissionCheckHandler((_contents, permission, origin) =>
      URL.canParse(origin) && new URL(origin).origin === this.#start.origin && ALLOWED_PERMISSIONS.has(permission));
  }

  owns(contents) { return Boolean(this.view) && contents === this.view.webContents; }

  open() {
    if (this.view) return;
    this.loadFailed = false;
    this.fullscreen = false;
    this.#sent = '';
    this.#enlarged = null;
    this.#restart();
    this.view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: path.join(__dirname, 'chat-preload.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: !app.isPackaged,
        spellcheck: false,
        // Messages and notifications must keep arriving while minimized.
        backgroundThrottling: false,
      },
    });
    this.view.setVisible(false);
    this.paint();
    this.#listen(this.view.webContents);
    this.window().contentView.addChildView(this.view);
    this.load();
  }

  #listen(contents) {
    contents.setWindowOpenHandler(({ url }) => {
      this.#openOutside(url);
      return { action: 'deny' };
    });
    for (const event of ['will-navigate', 'will-redirect']) {
      contents.on(event, (details) => {
        if (!details.isMainFrame || this.#isOwn(details.url)) return;
        details.preventDefault();
        if (event === 'will-navigate') this.#openOutside(details.url);
      });
    }
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      this.loadFailed = false;
      this.#restart();
    });
    contents.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: replaced by another load
      this.loadFailed = true;
      this.changed();
    });
    contents.on('did-finish-load', () => { this.#sent = ''; this.#enlarged = null; this.changed(); });
    contents.on('render-process-gone', () => { this.loadFailed = true; this.changed(); });
    contents.on('enter-html-full-screen', () => { this.fullscreen = true; this.changed(); });
    contents.on('leave-html-full-screen', () => { this.fullscreen = false; this.changed(); });
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
        event.preventDefault();
        contents.reload();
      }
    });
    contents.on('context-menu', (_event, params) => {
      if (!params.isEditable && !params.selectionText) return;
      Menu.buildFromTemplate([
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
      ]).popup({ window: this.window() });
    });
  }

  #restart() {
    this.#openedAt = Date.now();
    this.#report = { state: 'loading', unread: 0 };
    this.#countWorks = false;
  }

  // What the page says about itself. It is only a web page, so nothing else gets through.
  report({ state, unread } = {}) {
    if (!['loading', 'signin', 'ready'].includes(state)) return;
    this.#report = { state, unread: Number.isInteger(unread) && unread > 0 ? Math.min(unread, 9999) : 0 };
    if (this.#report.unread) this.#countWorks = true;
  }

  // For Home. unread is null when the page does not count, although messages have come in:
  // better no number than a wrong one.
  summary(lastMessageAt = 0) {
    if (this.loadFailed) return { state: 'failed', unread: 0 };
    const { state, unread } = this.#report;
    if (state === 'loading' && Date.now() - this.#openedAt > START_TIME) return { state: 'unknown', unread: 0 };
    if (state !== 'ready') return { state, unread: 0 };
    const uncounted = lastMessageAt > this.#openedAt && Date.now() - lastMessageAt > COUNT_TIME && !this.#countWorks;
    return { state, unread: uncounted ? null : unread };
  }

  // --- Send to several chats ----------------------------------------------------

  async #act(task, chat, text) {
    if (!this.view || this.loadFailed || this.#report.state !== 'ready') throw new Error('Not ready');
    const code = `(${act})(${[this.parts, task, chat ?? null, text ?? null].map((part) => JSON.stringify(part)).join(', ')})`;
    let timer;
    this.#working += 1;
    this.changed();
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer')), ANSWER_TIME); });
    try {
      return await Promise.race([this.view.webContents.executeJavaScriptInIsolatedWorld(OWN_WORLD, [{ code }]), late]);
    } finally {
      clearTimeout(timer);
      this.#working -= 1;
      this.changed();
    }
  }

  // Each: { name, id, twin, group }. twin: another chat has the same name.
  listChats() { return this.#act('list'); }
  openChat({ name, id }) { return this.#act('open', { name, id }); }
  send({ name, id }, text) { return this.#act('send', { name, id }, text); }

  // What is seen before the page has drawn anything.
  paint() { if (this.view) this.view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#11161b' : '#ffffff'); }

  load() {
    if (!this.view) return;
    this.view.webContents.loadURL(this.startUrl).catch(() => {}); // reported through did-fail-load
    this.loadFailed = false;
  }

  // Tells the page about the blur and whether anyone is looking, once per change.
  tell(privacy) {
    const key = JSON.stringify(privacy);
    if (!this.view || key === this.#sent) return;
    this.view.webContents.send('privacy', privacy);
    this.#sent = key;
  }

  place(barHeight) {
    if (!this.view) return;
    const front = this.inFront() && !this.loadFailed;
    const top = this.fullscreen ? 0 : barHeight;
    const { width, height } = this.window().getContentBounds();
    this.view.setBounds({ x: 0, y: top, width, height: Math.max(height - top, 0) });
    const enlarge = !front && (this.#working > 0 || this.inUse());
    if (enlarge !== this.#enlarged) {
      this.#enlarged = enlarge;
      const contents = this.view.webContents;
      if (enlarge) {
        contents.enableDeviceEmulation({
          screenPosition: 'desktop', screenSize: WORK_SIZE, viewSize: WORK_SIZE, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, scale: 1,
        });
      } else contents.disableDeviceEmulation();
    }
    this.view.setVisible(front);
  }

  close() {
    if (!this.view) return;
    const old = this.view;
    this.view = null;
    this.window().contentView.removeChildView(old);
    old.webContents.close();
  }

  async signOut() {
    this.close();
    await clearSignIn(this.partition);
  }
}

async function clearSignIn(partition) {
  const own = session.fromPartition(partition);
  await own.clearStorageData();
  await own.clearCache();
}

module.exports = { ChatPage, clearSignIn };
