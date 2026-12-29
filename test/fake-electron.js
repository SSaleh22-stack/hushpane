'use strict';
// A stand-in for Electron, so the app's main file can be tested in plain Node: nothing is
// opened, and nothing outside a temporary folder is read or changed.

const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-main-'));

// Its small Windows helpers are not started either.
for (const name of ['spawn', 'execFile']) {
  const real = childProcess[name];
  childProcess[name] = (file, ...rest) => real(path.join(folder, 'not-there.exe'), ...rest);
}

// Has the given parts. Everything else is a function that does nothing.
const withRest = (known) => new Proxy(known, {
  get: (target, name) => (name in target || typeof name === 'symbol' || name === 'then' ? target[name] : () => undefined),
});
const events = (parts = {}) => withRest(Object.assign(new EventEmitter(), parts));

class Contents extends EventEmitter {
  closed = false;
  sent = [];
  constructor() { super(); return withRest(this); }
  send(channel, ...args) { this.sent.push([channel, structuredClone(args)]); }
  setWindowOpenHandler(handler) { this.openWindow = handler; }
  async loadURL(url) { this.url = url; }
  async executeJavaScriptInIsolatedWorld() {}
  async insertCSS() { return 'key'; }
  isDestroyed() { return this.closed; }
  close() { this.closed = true; }
}

const views = []; // every page view that the app made
class WebContentsView {
  visible = true;
  constructor({ webPreferences }) {
    this.webPreferences = webPreferences;
    this.webContents = new Contents();
    views.push(this);
    return withRest(this);
  }
  setVisible(on) { this.visible = on; }
  setBounds(bounds) { this.bounds = bounds; }
  getBounds() { return this.bounds ?? { x: 0, y: 0, width: 0, height: 0 }; }
}

class BrowserWindow extends EventEmitter {
  webContents = new Contents();
  constructor() {
    super();
    const children = new Set();
    this.contentView = { children, addChildView: (view) => children.add(view), removeChildView: (view) => children.delete(view) };
    return withRest(this);
  }
  getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
  getNormalBounds() { return this.getContentBounds(); }
  isDestroyed() { return false; }
  isVisible() { return true; }
  isFocused() { return true; }
  setContentProtection(on) { this.hiddenFromPictures = on; }
}

const sessions = new Map();
function fromPartition(name) {
  if (!sessions.has(name)) {
    const own = events({
      schemes: {}, cleared: 0,
      fetch: (url, options) => (url.startsWith('http://127.0.0.1:') ? fetch(url, options) : Promise.reject(new Error('Not in a test'))),
      clearStorageData: async () => { own.cleared += 1; },
      clearCache: async () => {},
      clearData: async () => {},
      closeAllConnections: async () => {},
      setPermissionRequestHandler: (handler) => { own.permission = handler; },
      setPermissionCheckHandler: (handler) => { own.permissionCheck = handler; },
    });
    own.webRequest = { onBeforeRequest: (handler) => { own.beforeRequest = handler; } };
    own.protocol = { handle: (scheme, handler) => { own.schemes[scheme] = handler; } };
    sessions.set(name, own);
  }
  return sessions.get(name);
}

const notifications = [];
class Notification extends EventEmitter {
  constructor({ title, body, silent }) { super(); Object.assign(this, { title, body, silent }); }
  show() { notifications.push(this); }
  close() { this.closed = true; }
}

const handlers = new Map();
const opened = []; // addresses for the normal browser
const programs = []; // files that were opened in their program
const links = new Map(); // shortcuts in Windows, by their file
const schemes = [];
// What the user chooses in the windows of Windows itself.
const dialog = withRest({
  asked: [], folder: '', files: null, meanwhile: null, said: [], answer: 0,
  showOpenDialog: async (_window, options) => {
    dialog.asked.push(options);
    dialog.meanwhile?.();
    const filePaths = dialog.files ?? (dialog.folder ? [dialog.folder] : []);
    return { canceled: !filePaths.length, filePaths };
  },
  showMessageBoxSync: (_window, options) => { dialog.said.push(options); return dialog.answer; },
});
const theme = events({ shouldUseDarkColors: false });

const electron = {
  app: events({
    isPackaged: false, userAgentFallback: 'Mozilla/5.0 Chrome/150 WhatsLock/1 Electron/45', commandLine: { hasSwitch: () => false },
    requestSingleInstanceLock: () => true, whenReady: async () => {}, getPath: () => folder, getLoginItemSettings: () => ({ executableWillLaunchAtLogin: false }),
  }),
  BrowserWindow, Notification, WebContentsView,
  Menu: withRest({ buildFromTemplate: () => ({ popup() {} }) }),
  Tray: class { constructor() { return withRest(new EventEmitter()); } },
  autoUpdater: events(), dialog, globalShortcut: withRest({ register: () => true }),
  ipcMain: Object.assign(new EventEmitter(), { handle: (channel, action) => handlers.set(channel, action) }),
  nativeTheme: theme,
  powerMonitor: events({ getSystemIdleTime: () => 0 }),
  protocol: { registerSchemesAsPrivileged: (list) => schemes.push(...list) },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => Buffer.from(`hidden:${Buffer.from(text).toString('hex')}`),
    decryptStringAsync: async (bytes) => ({ result: Buffer.from(bytes.toString().slice(7), 'hex').toString(), shouldReEncrypt: false }),
  },
  screen: events({ getAllDisplays: () => [{}] }),
  session: { fromPartition },
  shell: { openExternal: async (url) => { opened.push(url); }, openPath: async (file) => { programs.push(file); return ''; }, showItemInFolder: () => {}, readShortcutLink: (link) => { if (!links.has(link)) throw new Error('None'); return links.get(link); }, writeShortcutLink: (link, more) => { links.set(link, more); return true; } },
};

const place = require.resolve('electron');
require.cache[place] = { id: place, filename: place, loaded: true, exports: electron };

module.exports = { dialog, electron, folder, fromPartition, handlers, links, notifications, opened, programs, schemes, views };
