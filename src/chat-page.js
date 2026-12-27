'use strict';
// One account inside the window: the official web page of its app, its own sign-in on this
// PC, and what that page may do.

const path = require('node:path');
const { app, Menu, WebContentsView, nativeTheme, session, shell } = require('electron');
const { act } = require('./chat-actions');

const ALLOWED_PERMISSIONS = new Set([
  'notifications', 'media', 'fullscreen', 'clipboard-sanitized-write', 'persistent-storage',
]);

function openOutside(url) {
  let protocol = '';
  try { ({ protocol } = new URL(url)); } catch { return; }
  if (['https:', 'http:', 'mailto:'].includes(protocol)) shell.openExternal(url).catch(() => {}); // no program for it
}

// The end of an address says whose page it is, so a very long one loses its beginning.
const MAX_ADDRESS = 60;
const addressOf = (url) => {
  const { host } = new URL(url);
  return host.length > MAX_ADDRESS ? `…${host.slice(-MAX_ADDRESS)}` : host;
};

// The line with the address, above a sign-in page. Also in shell.css.
const LINE_HEIGHT = 60;
// How long a page may take to start before Home stops calling it "loading".
const START_TIME = 30_000;
// How soon after a message the page's unread number must have changed.
const COUNT_TIME = 5_000;
// Code of the app on a chat page runs in a world of its own, away from the page's code.
const OWN_WORLD = 1001;
const FILE_WORLD = 'files';
const ANSWER_TIME = 60_000;
// The size of a page while the app uses it out of sight. Lists only hold the rows that fit
// on the page and a hidden page is drawn once a second, so a high page has most rows at once.
// Electron does not resize hidden pages, but it can make them believe in another size.
const WORK_SIZE = { width: 1200, height: 5000 };

class ChatPage {
  #sent = '';
  #openedAt = 0;
  #report = { state: 'loading', unread: 0, uncounted: false };
  #countWorks = false; // true once the page has given a number above zero
  #working = 0; // how many things the app is doing on the page now
  #enlarged = null; // null: not known, for a new page
  #signingIn = false; // on the way from the sign-in page back to its own page

  // window: the window it is shown in. inFront: is the user looking at this page?
  // inUse: is the app sending from it or marking its chats as read?
  // changed: called when the page fails or recovers. downloads: gives the folder for downloads.
  // origins and signIn are only for an app that signs in on a page of another site: where its
  // own pages are, and where that sign-in begins.
  constructor({ kind, name, startUrl, partition, css, signs, parts, origins, signIn }, { window, inFront, inUse, changed, downloads }) {
    Object.assign(this, { kind, name, startUrl, partition, css, signs, parts, signIn, window, inFront, inUse, changed, downloads });
    const { origin, pathname } = new URL(startUrl);
    this.origins = origins ?? [origin];
    this.path = origins ? '/' : pathname;
    this.address = ''; // of the page that is open, if it is not the app's own: to show it to the user
    this.view = null;
    this.loadFailed = false;
    this.fullscreen = false;
  }

  // The app's own pages: the same site, and the same part of it.
  isOwn(url) {
    try {
      const { origin, pathname } = new URL(url);
      return this.origins.includes(origin) && pathname.startsWith(this.path);
    } catch {
      return false;
    }
  }

  // An organization can have a sign-in page of its own, at any address. Microsoft's page sends
  // the user there and back. So other pages may open only from there on, until the app's own
  // page is back, and the window shows their address all that time.
  #mayOpen(url) {
    if (this.isOwn(url)) return true;
    if (!this.signIn || !URL.canParse(url)) return false;
    const { origin, protocol } = new URL(url);
    if (origin === this.signIn) this.#signingIn = true;
    return origin === this.signIn || (this.#signingIn && protocol === 'https:');
  }

  // The other addresses of a chat page are of no use in a browser that is not signed in. But
  // an email can have a link to a page of Outlook, like someone's booking page.
  #openOutside(url) {
    if (this.signIn || !URL.canParse(url) || !this.origins.includes(new URL(url).origin)) openOutside(url);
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
        && this.isOwn(details.requestingUrl)
        && ALLOWED_PERMISSIONS.has(permission)
        && (permission !== 'media' || this.inFront()));
    });
    own.setPermissionCheckHandler((_contents, permission, origin) =>
      URL.canParse(origin) && this.origins.includes(new URL(origin).origin) && ALLOWED_PERMISSIONS.has(permission));
    // Windows asks where to save each file, and starts in the folder from Settings.
    own.removeAllListeners('will-download'); // of the same account before
    own.on('will-download', (_event, item) => item.setSaveDialogOptions({ defaultPath: path.join(this.downloads(), item.getFilename()) }));
  }

  owns(contents) { return Boolean(this.view) && contents === this.view.webContents; }

  open() {
    if (this.view) return;
    this.loadFailed = false;
    this.fullscreen = false;
    this.#sent = '';
    this.#enlarged = null;
    this.#signingIn = false;
    this.address = '';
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
        if (!details.isMainFrame || this.#mayOpen(details.url)) return;
        details.preventDefault();
        if (event === 'will-navigate') this.#openOutside(details.url);
      });
    }
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      this.loadFailed = false;
      this.#restart();
    });
    contents.on('did-navigate', (_event, url) => {
      if (!this.signIn) return;
      const own = this.isOwn(url);
      if (own) this.#signingIn = false;
      this.address = own ? '' : addressOf(url);
      this.changed();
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
    this.#report = { state: 'loading', unread: 0, uncounted: false };
    this.#countWorks = false;
  }

  // What the page says about itself. It is only a web page, so nothing else gets through.
  // unread is null when something new has come but the page does not say how much. uncounted:
  // the place where the page shows its number is not open.
  report({ state, unread, uncounted } = {}) {
    if (!['loading', 'signin', 'ready'].includes(state)) return;
    const count = Number.isInteger(unread) && unread > 0 ? Math.min(unread, 9999) : 0;
    this.#report = { state, unread: unread === null ? null : count, uncounted: uncounted === true };
    if (this.#report.unread) this.#countWorks = true;
  }

  // For Home. unread is null when the page does not count, although messages have come in:
  // better no number than a wrong one.
  summary(lastMessageAt = 0) {
    if (this.loadFailed) return { state: 'failed', unread: 0 };
    if (this.address) return { state: 'signin', unread: 0 };
    const { state, unread, uncounted } = this.#report;
    if (state === 'loading' && Date.now() - this.#openedAt > START_TIME) return { state: 'unknown', unread: 0 };
    if (state !== 'ready') return { state, unread: 0 };
    const missed = lastMessageAt > this.#openedAt && Date.now() - lastMessageAt > COUNT_TIME && !this.#countWorks;
    return { state, unread: missed ? null : unread, ...(uncounted && { uncounted }) };
  }

  // --- Send to several chats, files from Windows, and Mark as read ------------------

  // run: how the code gets to the page.
  async #act(task, chat, text, run = (code) => this.view.webContents.executeJavaScriptInIsolatedWorld(OWN_WORLD, [{ code }])) {
    if (!this.view || this.loadFailed || this.#report.state !== 'ready') throw new Error('Not ready');
    const code = `(${act})(${[this.parts, task, chat ?? null, text ?? null].map((part) => JSON.stringify(part)).join(', ')})`;
    let timer;
    this.#working += 1;
    this.changed();
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer')), ANSWER_TIME); });
    try {
      return await Promise.race([run(code), late]);
    } finally {
      clearTimeout(timer);
      this.#working -= 1;
      this.changed();
    }
  }

  // Each: { name, id, twin, group }. twin: another chat has the same name.
  async listChats() { await this.wake(); return this.#act('list'); }
  openChat({ name, id }) { return this.#act('open', { name, id }); }
  send({ name, id }, text) { return this.#act('send', { name, id }, text); }

  // Puts these files in the open chat, as if they were pasted there. A page cannot open files
  // by their path. Chromium's own tools can hand them over, the way its file window does: the
  // page gets them without the app reading them, however big they are.
  async addFiles({ name, id }, paths) {
    const tools = this.view.webContents.debugger;
    tools.attach();
    try {
      const { frameTree } = await tools.sendCommand('Page.getFrameTree');
      const { executionContextId: contextId } = await tools.sendCommand('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: FILE_WORLD });
      const run = async (expression, more) => {
        const { result, exceptionDetails } = await tools.sendCommand('Runtime.evaluate', { contextId, expression, ...more });
        if (exceptionDetails) throw new Error('The page did not run this');
        return result;
      };
      const { objectId } = await run("globalThis.filesToAdd = Object.assign(document.createElement('input'), { type: 'file', multiple: true })");
      await tools.sendCommand('DOM.setFileInputFiles', { files: paths, objectId });
      return await this.#act('files', { name, id }, null, async (code) => (await run(code, { awaitPromise: true, returnByValue: true })).value);
    } finally {
      if (tools.isAttached()) tools.detach();
    }
  }

  // { chats, cut }, each chat: { name, id }. cut: the list was too long to see all of it.
  async listUnread() { await this.wake(); return this.#act('unread'); }
  // skip: how many unread chats with this same name to pass over.
  markRead({ name, id, skip = 0 }) { return this.#act('read', { name, id, skip }); }
  unreadNow() { return this.summary().unread; }
  stopReading() {
    this.view?.webContents.executeJavaScriptInIsolatedWorld(OWN_WORLD, [{ code: 'globalThis.stopReading = true; 0' }]).catch(() => {});
  }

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
    const top = this.fullscreen ? 0 : barHeight + (this.address ? LINE_HEIGHT : 0);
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

  // A page that has not been opened since it was loaded is never drawn, and then it leaves
  // some of its work undone. Switching it on and off in the same moment wakes it up: nothing
  // of it gets on the screen. After that it goes on by itself, also while minimized, but in
  // a minimized window it cannot be woken up.
  async wake() {
    const isDrawn = (limit) => Promise.race([
      this.view?.webContents.executeJavaScriptInIsolatedWorld(OWN_WORLD, [{ code: 'new Promise((resolve) => requestAnimationFrame(() => resolve(true)))' }]).catch(() => false),
      new Promise((resolve) => setTimeout(resolve, limit, false)),
    ]);
    if (await isDrawn(250) || !this.view || this.view.getVisible()) return;
    this.view.setVisible(true);
    this.view.setVisible(false);
    await isDrawn(1_000);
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

module.exports = { ChatPage, clearSignIn, openOutside };
