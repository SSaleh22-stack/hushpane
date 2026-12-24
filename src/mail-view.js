'use strict';
// Shows one email. Everybody can send one, so it gets a page that can do nothing: no
// scripts, no network, no permissions, no downloads and no way to another page. Its links
// open in the normal browser. The page is thrown away with the email.

const { WebContentsView, Menu, app, nativeTheme, session } = require('electron');
const { rulesFor } = require('./email');

const SCHEME = 'hushpane-mail';
const ADDRESS = `${SCHEME}://email/`;
const PARTITION = 'mail-page'; // without "persist:", so it is only in memory

class MailView {
  #window;
  #openOutside;
  #view = null;
  #page = null; // { html, showFar }
  #ready = false; // the page is there, with its blur
  #place = null;
  #session = null;

  constructor({ window, openOutside }) {
    this.#window = window;
    this.#openOutside = openOutside;
  }

  #prepare() {
    if (this.#session) return this.#session;
    const own = session.fromPartition(PARTITION);
    own.setUserAgent(app.userAgentFallback.split(' ').filter((part) => !/^(Electron|WhatsLock)\//i.test(part)).join(' '));
    own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    own.setPermissionCheckHandler(() => false);
    own.on('will-download', (event) => event.preventDefault());
    // Only the page itself, and pictures after the user asked for them.
    own.webRequest.onBeforeRequest(({ url, resourceType }, done) => {
      const picture = this.#page?.showFar && resourceType === 'image' && /^https?:/i.test(url);
      done({ cancel: !(url === ADDRESS || url.startsWith('data:') || picture) });
    });
    own.protocol.handle(SCHEME, () => (this.#page
      ? new Response(this.#page.html, { headers: rulesFor({ far: this.#page.showFar }) })
      : new Response('', { status: 404 })));
    this.#session = own;
    return own;
  }

  // page: { html, showFar } or nothing. Each page gets a view of its own, so nothing of the
  // last one can be seen, not even for a moment without the blur.
  show(page) {
    if (page === this.#page) return;
    this.#throwAway();
    this.#page = page;
    if (!page) return;
    const view = new WebContentsView({
      webPreferences: {
        session: this.#prepare(), javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
        disableDialogs: true, spellcheck: false, devTools: !app.isPackaged,
      },
    });
    this.#view = view;
    view.setVisible(false);
    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1c242c' : '#ffffff');
    this.#listen(view);
    this.#window().contentView.addChildView(view);
    view.webContents.loadURL(ADDRESS).catch(() => {});
  }

  #listen(view) {
    const { webContents: contents } = view;
    contents.setWindowOpenHandler(({ url }) => {
      this.#openOutside(url);
      return { action: 'deny' };
    });
    for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect']) contents.on(event, (details) => details.preventDefault());
    const ready = () => {
      if (this.#view !== view) return;
      this.#ready = true;
      this.#draw();
    };
    contents.on('dom-ready', ready);
    contents.on('did-finish-load', ready);
    contents.on('context-menu', (_event, { selectionText }) => {
      if (selectionText) Menu.buildFromTemplate([{ role: 'copy' }, { role: 'selectAll' }]).popup({ window: this.#window() });
    });
  }

  // place: where the page goes in the window, or nothing to hide it.
  put(place) {
    this.#place = place;
    this.#draw();
  }

  #draw() {
    if (!this.#view) return;
    const visible = this.#ready && Boolean(this.#place);
    if (visible) this.#view.setBounds(this.#place);
    this.#view.setVisible(visible);
  }

  #throwAway() {
    const { showFar } = this.#page ?? {};
    const old = this.#view;
    this.#view = null;
    this.#ready = false;
    if (!old) return;
    const window = this.#window();
    if (window && !window.isDestroyed()) window.contentView.removeChildView(old);
    old.webContents.close();
    // So the next pictures cannot be connected to these.
    if (showFar) Promise.all([this.#session.clearStorageData(), this.#session.clearCache()]).catch(() => {});
  }
}

module.exports = { MailView, SCHEME };
