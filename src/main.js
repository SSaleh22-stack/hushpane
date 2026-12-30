'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Menu, Notification, dialog, globalShortcut, ipcMain, nativeTheme, powerMonitor, protocol, safeStorage,
  screen, session, shell,
} = require('electron');
const { PasswordStore } = require('./password');
const { ScreenMonitor, BlurSwitch, applyChoice } = require('./screens');
const { WindowsHello } = require('./hello');
const helloHash = require('./hello-hash');
const { ChatPage, clearSignIn, openOutside } = require('./chat-page');
const { PARTS } = require('./chat-actions');
const {
  ALL_IDS, APPS, addAccount, appOf, changeAccount, cleanName, fullName, hasPage, hasTwin, isChat,
} = require('./accounts');
const { Files, pathsIn } = require('./files');
const { ADDRESSES, readClient } = require('./google');
const { Inbox } = require('./inbox');
const { Mail } = require('./mail');
const { MailFiles, nameOf } = require('./mail-files');
const { MailKeys } = require('./mail-keys');
const { MailNotices } = require('./mail-notices');
const { MailView, SCHEME } = require('./mail-view');
const { Reader } = require('./reader');
const { Sender } = require('./sender');
const { isAllowed } = require('./settings');
const { SiteIcons } = require('./site-icons');
const { Updater } = require('./updater');
const windows = require('./windows');
const project = require('./project');

// Test runs get their own id, so they cannot take over the installed app's Start menu entry.
const APP_ID = app.isPackaged ? 'local.whatslock.app' : 'local.whatslock.dev';
// What the user sees. The internal name (productName in package.json) stays WhatsLock:
// it names the folder that holds the password and the sign-ins.
const DISPLAY_NAME = 'Hushpane';
const IN_WINDOWS = {
  name: DISPLAY_NAME,
  oldNames: ['WhatsLock', 'WhatsApp'], // before version 1.2 and 1.6
  appId: APP_ID,
  description: 'WhatsApp Web, Telegram Web, Gmail and Outlook with a lock and a blur',
};
const BAR_HEIGHT = 64; // also in shell.css
const QUICK_LOCK_KEYS = (!app.isPackaged && process.env.WHATSLOCK_TEST_KEYS) || 'Control+Alt+L';
const SHELL_URL = pathToFileURL(path.join(__dirname, 'shell', 'index.html')).href;
const forTests = (name) => (!app.isPackaged && process.env[name]) || '';

// The official page of each app. ready and signIn: parts of the page that show whether
// someone is signed in. tone: the sound file that it plays with a new message. sure: no other
// sound of the page has a name like this.
const PAGES = {
  whatsapp: {
    startUrl: forTests('WHATSLOCK_TEST_URL') || 'https://web.whatsapp.com/',
    icon: forTests('WHATSLOCK_TEST_ICONS') || 'https://web.whatsapp.com/favicon.ico',
    css: require('./blur-whatsapp'),
    parts: PARTS.whatsapp,
    signs: { ready: '#pane-side', signIn: '[data-ref] canvas', countInTitle: true, tone: { file: '^https://static\\.whatsapp\\.net/[^?#]+\\.mp3', sure: false } },
  },
  // Telegram has two official web versions. Version A shows you as online as soon as it
  // starts, even in the background. Version K waits until it is really used.
  telegram: {
    startUrl: forTests('WHATSLOCK_TEST_TELEGRAM') || 'https://web.telegram.org/k/',
    icon: forTests('WHATSLOCK_TEST_ICONS') || 'https://web.telegram.org/k/assets/img/favicon.ico',
    css: require('./blur-telegram'),
    parts: PARTS.telegram,
    signs: { ready: 'body:not(.has-auth-pages) #page-chats', signIn: '#auth-pages', tone: { file: '/assets/audio/notification\\.mp3$', sure: true } },
  },
  // For work and school accounts. The page moves between these three addresses by itself.
  // Microsoft asks for the password on a page of its own, and may pass it on to the page of
  // the organization. news: this page only says that there is a new email, not from whom.
  outlook: {
    startUrl: 'https://outlook.office.com/mail/',
    origins: ['https://outlook.office.com', 'https://outlook.cloud.microsoft', 'https://outlook.office365.com'],
    signIn: 'https://login.microsoftonline.com',
    icon: forTests('WHATSLOCK_TEST_ICONS') || 'https://outlook.office.com/mail/favicon.ico',
    css: require('./blur-outlook'),
    signs: {
      ready: '#LeftRail, #MainModule, [data-app-section="NavigationPane"]', countInFolders: true, news: true,
      tone: { file: '/sounds/notifications/[^?#]+\\.mp3', sure: true, mixed: true },
    },
  },
};
const HOME = 'home';
const SEND = 'send'; // "Send to several chats"
const SHARE = 'share'; // choosing a chat for files from Windows
const MAIL = 'mail'; // the emails of all Gmail accounts
const SOUND_PAUSE = 1_000; // messages that come at the same time make one sound
const partitionOf = (id) => `persist:${id}`;

const chats = {}; // the page of each account, by the account's id
const inbox = new Inbox();
const everyChat = () => Object.values(chats);
const idOf = (contents) => Object.keys(chats).find((id) => chats[id].owns(contents));

let win = null;
let current = HOME; // what is in front: Home, Mail, one of the two sending screens, or an account's id
let store = null;
let screens = null;
let hello = null;
let helloAvailable = false;
let quickLockTaken = false;
let phase = 'locked'; // setup | locked | open | settings | changing
let busy = false;
let lockCount = 0;
let closing = false;
let quitting = false; // really stop, also when the app keeps running after closing
let lastShellState = '';
let tray = null;
let icons = null;
let updater = null;
let listed = null; // the chats that a sending screen shows: { account, chats }
let listing = 0; // counts the lists that were asked for: only the last one is used
let mail = null;
let choosing = false; // a window of Windows to choose a folder or files is open
let mailPlace = null; // where the window has room for the open email
let clickedEmail = null; // from a notification, while the app is locked
let added = null; // an account that was just added and is not signed in yet
let wasPrivate = true;
let rangAt = 0;
const blurSwitch = new BlurSwitch();
const screenStatus = () => applyChoice(screens.status, store.settings.blur);
const sender = new Sender({ changed: () => sync() });
const reader = new Reader({ changed: () => sync() });
const files = new Files({
  changed: () => {
    if (!files.waiting && current !== SEND) listed = null;
    showFiles();
    sync();
  },
  // Pages take files best while they are in front, and the user sees them arrive there.
  show: (id) => {
    if (phase !== 'open' || current !== SHARE || !chats[id]) return false;
    current = id;
    sync();
    focusContent();
    return true;
  },
});

const notices = new MailNotices({
  Notification,
  isSilent: () => soundFor() !== 'own',
  open: (email) => {
    if (!mailIds().length) return; // an old one, the account is gone
    clickedEmail = email;
    bringForward(MAIL);
    showClickedEmail();
    bringToFront();
  },
});
const mailView = new MailView({ window: () => win, openOutside });

// --- State -------------------------------------------------------------------

// Names and texts must not show in a notification.
const isPrivate = () => phase !== 'open' || store.settings.hideNames || blurSwitch.apply(screenStatus()).blur;
const mailIds = () => store.accounts.map(({ id }) => id).filter((id) => !hasPage(id));
const isOutlook = (id) => hasPage(id) && !isChat(id);

// What is heard with a notification. own: the sound of the page or of Windows. app: the one that
// the user chose, which the app's own window plays.
function soundFor(account) {
  const { mute, sound } = store.settings;
  if (mute || account?.quiet) return 'none';
  return sound === 'own' ? 'own' : 'app';
}

function playSound() {
  if (soundFor() !== 'app' || Date.now() - rangAt < SOUND_PAUSE || !win || win.isDestroyed()) return;
  rangAt = Date.now();
  win.webContents.send('shell:sound', store.settings.sound);
}

// away: this page must look offline, because nobody is looking at it. While the app sends
// messages from an account or opens a chat for a file, that account is in use. working: the
// page must also believe that it has the focus. WhatsApp marks nothing as read without it;
// Telegram can stay offline.
function privacyState(chat) {
  const locked = phase !== 'open';
  const { blur } = blurSwitch.apply(screenStatus());
  const id = Object.keys(chats).find((key) => chats[key] === chat);
  const seen = chat.inFront() && win && !win.isDestroyed() && !win.isMinimized() && win.isVisible();
  const { accounts, settings } = store;
  const own = accounts.find((item) => item.id === id);
  const working = !locked && reader.account === id && Boolean(chat.parts?.wantsFocus);
  return {
    blur, strength: settings.strength, away: !seen && !working && ![sender.account, files.account].includes(id), working,
    private: blur || locked || settings.hideNames, quiet: own?.quiet === true, sound: soundFor(own),
    account: hasTwin(accounts, id) ? own?.name : '',
  };
}

// Names and messages only leave this process while the app is unlocked and needs them.
function accountList(wanted = isChat) {
  if (phase !== 'open' && phase !== 'settings') return [];
  return store.accounts.filter(({ id }) => wanted(id)).map(({ id, name, quiet = false }) => ({
    id, name, quiet, app: appOf(id), appName: APPS[appOf(id)], full: fullName({ id, name }),
    ...chats[id].summary(inbox.lastAt(id)),
  }));
}

// Mail is one place for all Gmail accounts, with a button in the bar and a column on Home.
function mailState() {
  if ((phase !== 'open' && phase !== 'settings') || !mailIds().length) return null;
  const list = store.accounts.filter(({ id }) => !hasPage(id)).map(({ id, name, quiet = false }) => ({
    id, name, quiet, app: appOf(id), appName: APPS[appOf(id)], full: fullName({ id, name }), ...mail.stateOf(id),
  }));
  const state = ['ready', 'loading', 'failed'].find((one) => list.some((account) => account.state === one)) ?? 'signin';
  return {
    id: MAIL, name: 'Mail', full: 'Mail', app: 'gmail', state, accounts: list,
    unread: list.reduce((sum, { unread }) => sum + unread, 0), many: list.some(({ many }) => many),
  };
}

// The folder for files that the user saves.
const downloads = () => store.downloads || app.getPath('downloads');

function shellState() {
  const { blur, reason } = blurSwitch.apply(screenStatus());
  const unlocked = ['open', 'settings'].includes(phase);
  return {
    phase, blur, reason, helloAvailable, quickLockTaken, current,
    accounts: accountList(),
    outlooks: accountList(isOutlook),
    mail: mailState(),
    mailbox: phase === 'open' && current === MAIL ? mail.view : null,
    canMail: mail.possible,
    downloads: unlocked ? { name: nameOf(downloads()), path: phase === 'settings' ? downloads() : '' } : null,
    connecting: unlocked ? mail.signingIn : null,
    messages: phase === 'open' && current === HOME ? [...mail.news, ...inbox.messages] : [],
    sending: phase === 'open' && current === SEND ? sender.state : null,
    reading: phase === 'open' && current === HOME ? reader.state : null,
    fileWaiting: files.waiting, // no names: this is also for the lock screen
    sharing: phase === 'open' && (current === SHARE || files.busy) ? files.state : null,
    loadFailed: chats[current]?.loadFailed ?? false,
    address: phase === 'open' ? chats[current]?.address ?? '' : '', // of a sign-in page
    settings: { ...store.settings, startWithWindows: phase === 'settings' && windows.startsWithWindows() },
    update: unlocked ? updater.state : null,
    waitSeconds: Math.ceil(store.waitMs / 1000),
  };
}

function sync() {
  if (!win || win.isDestroyed()) return;

  for (const chat of everyChat()) chat.tell(privacyState(chat));

  const state = shellState();
  const shellKey = JSON.stringify(state);
  if (shellKey !== lastShellState) {
    win.webContents.send('shell:state', state);
    lastShellState = shellKey;
  }

  for (const chat of everyChat()) chat.place(BAR_HEIGHT);
  showMail();
}

function showMail() {
  const { blur } = blurSwitch.apply(screenStatus());
  const front = phase === 'open' && current === MAIL;
  mailView.show(front ? mail.pageFor(blur ? store.settings.strength : null) : null);
  mailView.put(front ? mailPlace : null);
  if (isPrivate() && !wasPrivate) notices.hide();
  wasPrivate = isPrivate();
}

function showClickedEmail() {
  if (phase !== 'open') return;
  if (current === MAIL && clickedEmail) mail.openEmail(clickedEmail.account, clickedEmail.id);
  clickedEmail = null;
}

function setPhase(next) {
  phase = next;
  showFiles();
  showClickedEmail();
  sync();
  focusContent();
}

function focusContent() {
  if (!win || win.isDestroyed() || !win.isFocused()) return;
  const chat = chats[current];
  if (chat?.view && chat.inFront() && !chat.loadFailed) chat.view.webContents.focus();
  else win.webContents.focus();
}

// Sending and marking as read go on until they are done, stopped or locked, so their screen
// stays in front. So does a file, until it is in a chat or the user presses Cancel.
function bringForward(id) {
  if (sender.running || reader.running || files.busy || current === SHARE) return;
  reader.clear();
  if (current === SEND) leaveSending();
  if (current === MAIL && id !== MAIL) mail.closeEmail();
  if (current !== id && win.isFullScreen()) win.setFullScreen(false);
  current = id;
  showFiles();
  sync();
  focusContent();
}

function leaveSending() {
  sender.clear();
  listed = null;
}

// Files that wait come to the front as soon as nothing else has to stay there.
function showFiles() {
  if (phase !== 'open' || !files.waiting || files.busy || [SEND, SHARE].includes(current) || reader.state) return;
  if (win.isFullScreen()) win.setFullScreen(false);
  if (current === MAIL) mail.closeEmail();
  current = SHARE;
}

function leaveFiles() {
  files.clear();
  listed = null;
  if (current === SHARE) current = HOME;
}

// Windows gives the app these files. Without a password nobody has signed in yet.
function takeFiles(paths) {
  if (phase === 'setup' || !files.take(paths)) return;
  if (phase === 'settings' || phase === 'changing') setPhase('open');
  showFiles();
  sync();
  focusContent();
}

function lock() {
  lockCount += 1;
  hello.cancel(); // a question that is still open must not unlock the app later
  if (phase === 'setup' || phase === 'locked') return;
  // Hide first, so nothing is left on screen when the PC wakes up.
  for (const { view } of everyChat()) if (view) view.setVisible(false);
  mailView.show(null);
  mail.closeEmail();
  mail.cancelConnect(); // only someone who knows the password adds an account
  mail.stopMarking();
  clickedEmail = null;
  if (win.isFullScreen()) win.setFullScreen(false);
  sender.stop();
  reader.stop();
  files.stop();
  listed = null;
  // Opens after unlocking, unless a notification is clicked before that. If this stopped
  // a message to several chats, the user first sees who got it.
  current = sender.hasJob ? SEND : HOME;
  setPhase('locked');
}

// Works from any program: nothing is left to see, on screen or in the taskbar preview.
function quickLock() {
  lock();
  if (win && !win.isDestroyed()) win.minimize();
}

// Colours that Windows draws itself; the rest is in shell.css.
const barColors = () => (nativeTheme.shouldUseDarkColors
  ? { color: '#0b0f13', symbolColor: '#e7ecf1', height: BAR_HEIGHT }
  : { color: '#e4e9ee', symbolColor: '#16212e', height: BAR_HEIGHT });
const pageColor = () => (nativeTheme.shouldUseDarkColors ? '#1c242c' : '#ffffff');

function paint() {
  if (!win || win.isDestroyed()) return;
  win.setTitleBarOverlay(barColors());
  win.setBackgroundColor(pageColor());
  for (const chat of everyChat()) chat.paint();
}

const useTheme = () => { nativeTheme.themeSource = store.settings.theme === 'auto' ? 'system' : store.settings.theme; };

// An email is only in memory until it is sent. Says nothing about it, for when the app is locked.
function mayLoseEmail() {
  bringToFront();
  return dialog.showMessageBoxSync(win, {
    type: 'warning', title: DISPLAY_NAME, message: 'You have an email that is not sent yet.', detail: `If you close ${DISPLAY_NAME} now, it is lost.`,
    buttons: ['Keep it open', 'Close and lose it'], defaultId: 0, cancelId: 0, noLink: true,
  }) === 1;
}

function quit() {
  quitting = true;
  win.close();
}

function applySettings() {
  const { hide, quickLock: wanted, keepRunning } = store.settings;
  useTheme();
  if (keepRunning && !tray) {
    tray = windows.createTray({ icon: path.join(__dirname, 'icon.ico'), name: DISPLAY_NAME, open: bringToFront, quit });
  } else if (!keepRunning && tray) {
    tray.destroy();
    tray = null;
  }
  win.setContentProtection(hide);
  if (globalShortcut.isRegistered(QUICK_LOCK_KEYS)) globalShortcut.unregister(QUICK_LOCK_KEYS);
  quickLockTaken = wanted && !globalShortcut.register(QUICK_LOCK_KEYS, quickLock);
  sync();
}

function lockWhenAway() {
  const { awayMinutes } = store.settings;
  if (awayMinutes && !['setup', 'locked'].includes(phase) && powerMonitor.getSystemIdleTime() >= awayMinutes * 60) lock();
}

function everySecond() {
  lockWhenAway();
  mail.look();
  if (store.settings.dailyCheck && phase !== 'setup' && updater.isDue) updater.check();
  sync();
}

// The files in this folder were checked before.
async function installUpdate(folder) {
  if (mail.letter.unsent) throw Object.assign(new Error('An email is not sent'), { shown: 'You have an email that is not sent yet. Send or discard it in Mail, then update.' });
  const restart = await windows.applyUpdate(folder);
  quitting = true;
  lock();
  win.hide();
  setTimeout(restart, 1000); // so the chat pages can still say that nobody is there
}

async function checkHello() {
  helloAvailable = await hello.available();
  sync();
}

const askHello = () => hello.ask(win.getNativeWindowHandle().readBigUInt64LE());

function bringToFront() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function layout() {
  if (!win || win.isDestroyed()) return;
  for (const chat of everyChat()) chat.place(BAR_HEIGHT);
}

// Makes the pages match the list of accounts.
function matchAccounts() {
  const accounts = store.accounts.filter(({ id }) => hasPage(id));
  for (const { id } of accounts) {
    const kind = appOf(id);
    if (chats[id]) continue;
    chats[id] = new ChatPage({ kind, name: APPS[kind], partition: partitionOf(id), ...PAGES[kind] }, {
      window: () => win,
      inFront: () => phase === 'open' && current === id,
      inUse: () => [sender.account, reader.account, files.account].includes(id),
      changed: () => { sync(); focusContent(); },
      downloads,
    });
    chats[id].prepareSession();
  }
  for (const id of Object.keys(chats)) {
    if (accounts.some((account) => account.id === id)) continue;
    chats[id].close();
    delete chats[id];
  }
  if (current !== HOME && !chats[current] && !(current === MAIL && mailIds().length)) current = HOME;
  // Two accounts in the same app also need room for a name in the bar.
  if (!win || win.isDestroyed()) return;
  const least = accounts.some(({ id }) => hasTwin(accounts, id)) ? 760 : 640;
  win.setMinimumSize(least, 480);
  const { width, height } = win.getNormalBounds();
  if (width < least && !win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) win.setSize(least, height);
}

function openChats() {
  for (const chat of everyChat()) {
    chat.open();
    icons.fetch(chat.kind, chat.partition);
  }
  mail.start(mailIds());
  layout();
}

// Also clears accounts that are not on the list, in case the list was lost.
async function signOutEverywhere() {
  leaveSending();
  leaveFiles();
  reader.stop();
  reader.finished?.then(() => { reader.clear(); sync(); });
  inbox.clear();
  for (const chat of everyChat()) chat.close();
  notices.forget();
  await mail.clear();
  await Promise.all(ALL_IDS.filter(hasPage).map((id) => clearSignIn(partitionOf(id))));
}

// --- Messages from the app's own window ------------------------------------------

function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    const fromShell = win && !win.isDestroyed() && event.sender === win.webContents
      && event.senderFrame && event.senderFrame.url === SHELL_URL;
    if (!fromShell) throw new Error('Not allowed');
    return action(...args);
  });
}

async function exclusive(action) {
  if (busy) return { error: 'Please wait.' };
  busy = true;
  try { return await action(); } finally { busy = false; }
}

// When a wait has started, the lock screen shows the countdown from the state.
function wrongPassword() {
  sync();
  return { error: 'Wrong password. Try again.' };
}

function registerIpc() {
  handle('shell:get', () => shellState());

  handle('shell:setup', (password) => exclusive(async () => {
    if (phase !== 'setup') return { error: 'A password is already set.' };
    const problem = PasswordStore.problemWith(password);
    if (problem) return { error: problem };
    // Never attach a new password to an old session: otherwise deleting the
    // password file would be a way around the lock.
    await signOutEverywhere();
    await store.set(password);
    matchAccounts();
    openChats();
    current = store.accounts[0].id; // to sign in
    setPhase('open');
    return {};
  }));

  handle('shell:unlock', (password) => exclusive(async () => {
    if (phase !== 'locked') return {};
    const startedAt = lockCount;
    if (!(await store.check(password))) return wrongPassword();
    if (lockCount !== startedAt) return { error: 'Windows was locked. Enter the password again.' };
    openChats();
    setPhase('open');
    return {};
  }));

  // Windows Hello has its own limit on wrong tries, so it also works during a wait.
  handle('shell:unlock-hello', () => exclusive(async () => {
    if (phase !== 'locked') return {};
    if (!store.settings.hello) return { error: 'Windows Hello is not turned on.' };
    const startedAt = lockCount;
    if (!(await askHello())) return { error: 'Windows Hello did not unlock the app. Try again or use your password.' };
    if (lockCount !== startedAt || phase !== 'locked') return { error: 'Windows was locked. Please try again.' };
    store.forgetFailures();
    openChats();
    setPhase('open');
    return {};
  }));

  handle('shell:set', (name, value) => exclusive(async () => {
    if (phase !== 'settings') return { error: 'Unlock the app first.' };
    if (name === 'startWithWindows' && typeof value === 'boolean') {
      windows.startWithWindows(value);
      sync();
      return windows.startsWithWindows() === value ? {} : { error: 'Windows did not save this. You can also set it in Windows Settings, under Apps, Startup.' };
    }
    if (!isAllowed(name, value)) return { error: 'Unknown setting.' };
    if (name === 'hello' && value) {
      // Ask once now, so it is certain that it works before it is needed.
      const confirmed = await askHello();
      if (phase !== 'settings') return {};
      if (!confirmed) return { error: 'Windows Hello did not confirm that it is you, so it stays off.' };
    }
    store.saveSetting(name, value);
    if (name === 'blur') blurSwitch.forget();
    if (name === 'sendToMenu') windows.showInSendTo(value, IN_WINDOWS);
    applySettings();
    if (name === 'quickLock' && quickLockTaken) {
      return { error: 'Another program already uses Ctrl + Alt + L, so quick lock does not work now.' };
    }
    return {};
  }));

  // Windows shows its own window to choose the folder.
  handle('shell:choose-downloads', async () => {
    if (phase !== 'settings') return { error: 'Unlock the app first.' };
    if (choosing) return {};
    const startedAt = lockCount;
    choosing = true;
    try {
      const { filePaths: [folder] = [] } = await dialog.showOpenDialog(win, { title: 'Choose a folder for downloads', buttonLabel: 'Use this folder', defaultPath: downloads(), properties: ['openDirectory'] });
      if (!folder || lockCount !== startedAt) return {};
      try {
        fs.rmdirSync(fs.mkdtempSync(path.join(folder, 'hushpane-'))); // is it possible to save there?
      } catch {
        return { error: 'Windows does not let Hushpane save files in this folder. Please choose another one.' };
      }
      store.saveDownloads(folder);
      sync();
      return {};
    } finally {
      choosing = false;
    }
  });
  handle('shell:open-downloads', async () => {
    if (phase !== 'settings') return {};
    return (await shell.openPath(downloads())) ? { error: 'Windows could not open this folder. Please choose another one.' } : {};
  });

  handle('shell:change', (current, next) => exclusive(async () => {
    if (phase !== 'changing') return { error: 'Unlock the app first.' };
    const problem = PasswordStore.problemWith(next);
    if (problem) return { error: problem };
    if (!(await store.check(current))) return wrongPassword();
    await store.set(next);
    if (phase === 'changing') setPhase('open');
    return {};
  }));

  handle('shell:open-settings', () => {
    if (phase !== 'open' || [SEND, SHARE].includes(current) || reader.running || files.busy) return;
    reader.clear();
    setPhase('settings');
    checkHello();
  });
  handle('shell:close-settings', () => { if (phase === 'settings') setPhase('open'); });
  handle('shell:start-change', () => { if (phase === 'settings') setPhase('changing'); });
  handle('shell:cancel-change', () => { if (phase === 'changing') setPhase('settings'); });
  handle('shell:lock', () => lock());
  handle('shell:blur', (on) => {
    if (phase !== 'open') return;
    if (on) blurSwitch.turnOn(screenStatus());
    else blurSwitch.turnOff(screenStatus());
    sync();
    focusContent(); // so typing goes to the chat again
  });
  handle('shell:mute', (on) => {
    if (phase !== 'open') return;
    store.saveSetting('mute', on === true);
    sync();
    focusContent();
  });
  handle('shell:show', (id) => {
    if (phase !== 'open') return;
    if (id === MAIL) { // a click on Mail goes back to the list, or from another place to the email that is being written
      if (current === MAIL) mail.letter.hide();
      mail.closeEmail();
    }
    if (id === HOME || Object.hasOwn(chats, id) || (id === MAIL && mailIds().length)) bringForward(id);
  });
  // From the list on Home.
  handle('shell:show-email', (account, id) => {
    if (phase !== 'open' || !mailIds().includes(account)) return;
    bringForward(MAIL);
    if (current === MAIL) mail.openEmail(account, String(id));
  });
  handle('shell:icons', () => icons.all);

  // --- Send to several chats
  handle('shell:open-send', () => {
    if (phase === 'open' && current === HOME) bringForward(SEND);
  });
  handle('shell:list-chats', async (id) => {
    const screen = current;
    const turn = listing += 1;
    const isRight = () => turn === listing && phase === 'open' && current === screen && (screen === SEND ? !sender.hasJob : screen === SHARE && files.waiting);
    if (!isRight() || !Object.hasOwn(chats, id) || !isChat(id)) return { error: 'Open the send screen first.' };
    const found = await chats[id].listChats().catch(() => null);
    if (!isRight()) return {}; // locked, left or another account in the meantime
    const back = screen === SEND ? 'then come back' : 'then send the file to Hushpane again';
    if (!found) return { error: `This account is not ready. Open it to see if it is signed in, ${back}.` };
    if (!found.length) return { error: `No chats found. Open this account so that its chat list is visible, ${back}.` };
    listed = { account: id, chats: found };
    return { chats: found.map(({ name, twin, group }, i) => ({ id: String(i), name, twin, group })) };
  });
  handle('shell:send', (order) => {
    if (phase !== 'open' || current !== SEND || !listed || listed.account !== order?.account || !Array.isArray(order.chats)) return { error: 'Open the send screen first.' };
    const chosen = order.chats.map((id) => listed.chats[Number(id)]);
    if (chosen.includes(undefined)) return { error: 'One of these chats is not in the list any more.' };
    const { account, text, pause } = order;
    const error = sender.start({ page: chats[account], account, chats: chosen, text, pause });
    sync();
    return error ? { error } : {};
  });
  handle('shell:stop-send', () => sender.stop());

  // --- Files from Windows
  handle('shell:place-files', (id, chat) => {
    if (phase !== 'open' || current !== SHARE || !listed || listed.account !== id) return { error: 'Choose a chat first.' };
    const chosen = listed.chats[Number(chat)];
    if (!chosen) return { error: 'This chat is not in the list any more.' };
    const error = files.place({ page: chats[id], account: id, chat: chosen });
    return error ? { error } : {};
  });
  handle('shell:cancel-files', () => {
    if (phase !== 'open' || current !== SHARE) return;
    leaveFiles();
    sync();
  });

  // --- Mark as read
  handle('shell:mark-read', (ids) => {
    if (phase !== 'open' || current !== HOME || !Array.isArray(ids)) return { error: 'Open Home first.' };
    const unread = [...accountList(), mailState()].filter((account) => account?.state === 'ready' && account.unread !== 0);
    const chosen = unread.filter(({ id }) => ids.includes(id));
    if (chosen.length < new Set(ids).size) return { error: 'One of these accounts has no unread chats any more.' };
    // Outlook is not one of them.
    const everything = chosen.length === unread.length && accountList(isOutlook).every(({ state, unread: count, uncounted }) => state !== 'ready' || (count === 0 && !uncounted));
    const error = reader.start({ accounts: chosen.map(({ id }) => ({ id, page: id === MAIL ? mail.place : chats[id] })), everything });
    sync();
    return error ? { error } : {};
  });
  handle('shell:stop-read', () => reader.stop());
  handle('shell:close-read', () => { reader.clear(); showFiles(); sync(); });

  // --- Updates
  handle('shell:check-update', () => { if (phase === 'settings') updater.check(); });
  handle('shell:update', () => { if (phase === 'settings') updater.update(); });
  handle('shell:update-later', () => {
    if (phase !== 'settings') return;
    updater.wait();
    setPhase('open');
  });
  handle('shell:open-project', () => { if (phase === 'settings' && project) openOutside(`https://github.com/${project}`); });

  handle('shell:retry', () => {
    if (phase !== 'open' || !chats[current]) return;
    chats[current].load();
    sync();
  });

  handle('shell:add-account', (kind, name) => exclusive(async () => {
    if (phase !== 'settings') return { error: 'Unlock the app first.' };
    if (!hasPage(String(kind))) return { error: 'Unknown app.' };
    const next = addAccount(store.accounts, kind, name);
    if (!next) return { error: 'This app already has five accounts.' };
    // Never show an older sign-in that was left behind in this place.
    await clearSignIn(partitionOf(next.id));
    store.saveAccounts(next.accounts);
    matchAccounts();
    if (phase !== 'settings') return {}; // locked in the meantime
    openChats();
    added = next.id;
    current = next.id;
    setPhase('open');
    return {};
  }));
  handle('shell:rename-account', (id, name) => {
    const wanted = cleanName(name);
    if (phase !== 'settings' || !wanted) return;
    store.saveAccounts(changeAccount(store.accounts, id, { name: wanted }));
    sync();
  });
  handle('shell:quiet-account', (id, quiet) => {
    if (phase !== 'settings') return;
    store.saveAccounts(changeAccount(store.accounts, id, { quiet: quiet === true }));
    sync();
  });
  // Not one of the exclusive ones: Google may take long to answer, and unlocking must not wait.
  async function removeMail(id) {
    let told;
    try {
      ({ told } = await mail.remove(id));
    } catch {
      return { error: 'Windows did not let the app delete the key of this account. Please try again.' };
    }
    notices.forget(id);
    store.saveAccounts(store.accounts.filter((account) => account.id !== id));
    matchAccounts();
    sync();
    return (await told) ? {} : { note: 'The account is gone from this PC, but Google could not be told. You can also end the access of Hushpane in your Google Account, under Security.' };
  }
  async function removePage(id) {
    // Sign out first: if this stops halfway, the account is still on the list.
    await chats[id].signOut();
    inbox.forget(id);
    store.saveAccounts(store.accounts.filter((account) => account.id !== id));
    matchAccounts();
    sync();
    return {};
  }
  handle('shell:remove-account', (id) => (phase === 'settings' && mailIds().includes(id) ? removeMail(id) : exclusive(async () => {
    if (phase !== 'settings' || !Object.hasOwn(chats, id)) return { error: 'Unlock the app first.' };
    if (isChat(id) && Object.keys(chats).filter(isChat).length < 2) return { error: 'The last chat account cannot be removed.' };
    return removePage(id);
  })));
  // The button above a sign-in page. An account that was only just added goes away again.
  handle('shell:cancel-sign-in', () => exclusive(async () => {
    const id = current;
    if (phase !== 'open' || !chats[id]?.address) return {};
    bringForward(HOME);
    if (id === added) return removePage(id);
    chats[id].load(); // so nothing that was typed stays there
    return {};
  }));

  // --- Mail
  // again: an account whose sign-in has ended, or nothing for a new one.
  handle('shell:connect-mail', async (name, again) => {
    const old = mailIds().includes(again) ? again : null;
    if (phase !== 'settings' && !(phase === 'open' && old)) return { error: 'Unlock the app first.' };
    if (!old && !addAccount(store.accounts, 'gmail', name)) return { error: 'There are five Gmail accounts already.' };
    const startedAt = lockCount;
    const found = await mail.connect(old);
    if (found.twin) return { error: `This account is already here, as ${store.accounts.find(({ id }) => id === found.twin)?.name}.` };
    if (!found.key || lockCount !== startedAt) return { error: found.error };
    const add = () => addAccount(store.accounts, 'gmail', cleanName(name) || found.email.split('@')[0]);
    try {
      await mail.keep(old ?? add().id, found);
    } catch {
      return { error: 'Windows could not protect the key of this account, so it was not added.' };
    }
    if (!old) store.saveAccounts(add().accounts);
    bringToFront();
    if (phase === 'settings') {
      current = MAIL;
      setPhase('open');
    } else sync();
    return {};
  });
  handle('shell:cancel-connect', () => { mail.cancelConnect(); sync(); });
  handle('shell:connect-again', () => mail.openPageAgain());

  const onMail = (channel, action) => handle(channel, (...args) => (phase === 'open' && current === MAIL ? action(...args) : undefined));
  onMail('shell:place-mail', (place) => {
    const { width, height } = win.getContentBounds();
    const all = [place?.x, place?.y, place?.width, place?.height].map((side) => Math.round(Number(side)));
    const [x, y] = [Math.max(all[0], 0), Math.max(all[1], BAR_HEIGHT)];
    const room = { x, y, width: Math.min(all[2], width - x), height: Math.min(all[3], height - y) };
    mailPlace = all.every(Number.isFinite) && room.width > 0 && room.height > 0 ? room : null;
    showMail();
  });
  onMail('shell:choose-mail', (id) => { mail.closeEmail(); mail.choose(id); sync(); });
  onMail('shell:open-mail-tab', (name) => { mail.openTab(name); sync(); });
  onMail('shell:open-email', (account, id) => mail.openEmail(String(account), String(id)));
  onMail('shell:close-email', () => { mail.closeEmail(); sync(); });
  onMail('shell:show-pictures', () => mail.showPictures());
  onMail('shell:mark-email', async (unread) => ((await mail.markOpen(unread === true)) ? {} : { error: 'Google did not take this change. Please try again.' }));
  onMail('shell:use-file', (number, keep) => mail.useFile(Number(number), keep === true));
  onMail('shell:open-gmail', () => { openOutside(mail.gmailAddress); });
  onMail('shell:older-mail', () => mail.showOlder().then(() => {}));
  onMail('shell:look-mail', () => { mail.look(true); });
  onMail('shell:mark-mail', async () => {
    const { failed } = await mail.markAll();
    return failed ? { error: 'Not every email could be marked. Please try again.' } : {};
  });

  // --- Writing an email
  // An email that Google did not take is told in a notification, unless the user sees it here.
  onMail('shell:write-mail', (kind, discard) => mail.write(String(kind), discard === true));
  onMail('shell:keep-letter', (fields) => mail.letter.keep(fields));
  onMail('shell:show-letter', () => mail.letter.show());
  onMail('shell:hide-letter', () => mail.letter.hide());
  onMail('shell:discard-letter', (sure) => mail.letter.discard(sure === true));
  onMail('shell:remove-letter-file', (number) => mail.letter.removeFile(Number(number)));
  onMail('shell:send-letter', () => { mail.letter.send(); });
  onMail('shell:suggest-people', (text, caret, others) => mail.suggest(String(text).slice(0, 20_000), Number(caret) || 0, String(others).slice(0, 40_000)));
  onMail('shell:letter-picture', (id) => mail.letter.picture(String(id)));
  onMail('shell:paste-letter', (html) => mail.letter.paste(String(html)));
  onMail('shell:take-letter-pictures', (list) => mail.letter.takePictures([list].flat().filter((bytes) => bytes instanceof Uint8Array).map((bytes) => Buffer.from(bytes))));
  onMail('shell:show-emoji', () => { if (app.isEmojiPanelSupported()) app.showEmojiPanel(); });
  // Windows shows its own window to choose the files. add: gets their paths.
  async function chooseForLetter(options, add) {
    if (choosing) return {};
    const startedAt = lockCount;
    choosing = true;
    try {
      const { filePaths = [] } = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], ...options });
      return filePaths.length && lockCount === startedAt ? await add(filePaths) : {};
    } finally {
      choosing = false;
    }
  }
  onMail('shell:add-letter-files', () => chooseForLetter({ title: 'Choose files for this email', buttonLabel: 'Attach' }, (paths) => mail.letter.addFiles(paths)));
  onMail('shell:add-letter-pictures', () => chooseForLetter({
    title: 'Choose pictures for the text', buttonLabel: 'Insert', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp'] }],
  }, (paths) => mail.letter.addPictures(paths)));

  // The lock screen and Settings ask for confirmation before they send this.
  handle('shell:reset', () => exclusive(async () => {
    if (phase !== 'locked' && phase !== 'settings') return {};
    await signOutEverywhere();
    store.clear();
    windows.startWithWindows(false);
    windows.showInSendTo(store.settings.sendToMenu, IN_WINDOWS);
    matchAccounts();
    current = HOME;
    applySettings();
    setPhase('setup');
    return {};
  }));

  // A sign-in page of another site gets nothing: the app changes nothing on it.
  ipcMain.on('chat:start', (event, address) => {
    const chat = chats[idOf(event.sender)];
    if (chat?.signIn && !chat.isOwn(address)) event.returnValue = null;
    else event.returnValue = chat
      ? { name: chat.name, css: chat.css, signs: chat.signs, privacy: privacyState(chat) }
      : { name: '', css: '', signs: null, privacy: { blur: true, strength: 'normal', away: true, private: true, quiet: false, sound: 'own', account: '' } };
  });
  // A notification was clicked. While locked, this only decides what opens after unlocking.
  ipcMain.on('chat:activate', (event) => {
    const id = idOf(event.sender);
    if (!id) return;
    bringForward(id);
    bringToFront();
  });
  ipcMain.on('chat:message', (event, from, text) => {
    const id = idOf(event.sender);
    if (!id) return;
    inbox.add(id, from, text);
    sync();
  });
  // The page would play its own sound now.
  ipcMain.on('chat:tone', (event) => { if (idOf(event.sender)) playSound(); });
  ipcMain.on('chat:report', (event, report) => {
    const id = idOf(event.sender);
    if (!id) return;
    chats[id].report(report ?? undefined);
    if (id === added && report?.state === 'ready') added = null;
    sync();
  });
}

// --- Window ----------------------------------------------------------------------

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: DISPLAY_NAME,
    icon: path.join(__dirname, 'icon.ico'),
    backgroundColor: pageColor(),
    titleBarStyle: 'hidden',
    titleBarOverlay: barColors(),
    webPreferences: {
      preload: path.join(__dirname, 'shell', 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const show = () => {
    if (!win.isDestroyed() && !win.isVisible() && !win.isMinimized()) win.show();
  };
  win.once('ready-to-show', show);
  setTimeout(show, 3000).unref(); // in case Windows is slow to draw the first picture

  for (const event of ['minimize', 'restore', 'show', 'hide']) win.on(event, sync);
  for (const event of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) {
    win.on(event, layout);
  }
  win.on('focus', focusContent);
  // Telegram does not say "offline" when its page just disappears. So first tell the
  // pages that nobody is looking, and give them a moment to pass it on.
  win.on('close', (event) => {
    if (closing) return;
    const stays = store.settings.keepRunning && !quitting && phase !== 'setup';
    if (!stays && mail.letter.unsent && !mayLoseEmail()) {
      event.preventDefault();
      quitting = false;
      return;
    }
    leaveFiles();
    if (stays) {
      event.preventDefault();
      lock();
      win.hide();
      return;
    }
    if (phase !== 'open') return; // they already know
    event.preventDefault();
    closing = true;
    lock();
    win.hide();
    setTimeout(() => win.close(), 1000);
  });
  win.loadURL(SHELL_URL);
}

function start() {
  try {
    store = new PasswordStore(path.join(app.getPath('userData'), 'lock.json'));
  } catch (error) {
    dialog.showErrorBox(DISPLAY_NAME, `The settings file could not be read, so the app will close.\n\n${error.message}`);
    app.exit(1);
    return;
  }
  phase = store.hasPassword ? 'locked' : 'setup';

  const helpers = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'build');
  hello = new WindowsHello({ helperPath: path.join(helpers, 'Hello.exe'), sha256: helloHash });
  screens = new ScreenMonitor({
    helperPath: path.join(helpers, 'ScreenWatch.exe'),
    countDisplays: () => screen.getAllDisplays().length,
    store,
  });
  screens.on('change', sync);
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, sync);

  // Locking on wake as well covers a missed event while the PC was going to sleep.
  for (const event of ['lock-screen', 'suspend', 'resume']) powerMonitor.on(event, lock);

  const data = (name) => path.join(app.getPath('userData'), name);
  icons = new SiteIcons({
    file: data('site-icons.json'),
    urls: Object.fromEntries(Object.entries(PAGES).map(([kind, page]) => [kind, page.icon])),
    changed: () => { if (!win.isDestroyed()) win.webContents.send('shell:icons', icons.all); },
  });
  updater = new Updater({
    base: forTests('WHATSLOCK_TEST_UPDATES') || (project && `https://github.com/${project}/releases/latest/download`),
    publicKey: forTests('WHATSLOCK_TEST_UPDATE_KEY') || require('./update-key'),
    version: require('../package.json').version,
    store,
    file: data('update.json'),
    folder: path.join(app.getPath('temp'), 'hushpane-update'),
    changed: sync,
    install: installUpdate,
  });

  // The app ID from Google is only in the built app, not in the project: its rules do not
  // allow it in open source. Without it, there is no Gmail to add.
  const test = forTests('WHATSLOCK_TEST_GOOGLE');
  let client = null;
  try { client = readClient(fs.readFileSync(path.join(__dirname, 'google-app.json'), 'utf8')); } catch { /* not in this copy */ }
  mail = new Mail({
    google: {
      client: test ? { id: 'test', secret: '' } : client,
      addresses: test ? { signIn: `${test}/auth`, token: `${test}/token`, revoke: `${test}/revoke`, mail: `${test}/gmail`, upload: `${test}/upload/gmail` } : ADDRESSES,
      // Kept in memory only, and no cookies.
      fetch: (url, options) => {
        const own = session.fromPartition('google');
        own.setUserAgent('Hushpane');
        return own.fetch(url, { ...options, credentials: 'omit', cache: 'no-store' });
      },
    },
    keys: new MailKeys({ file: data('mail.json'), safe: safeStorage }),
    openBrowser: (url) => shell.openExternal(url),
    files: new MailFiles({ downloads, openPath: (file) => shell.openPath(file), showItem: (file) => shell.showItemInFolder(file) }),
    changed: sync,
    notSent: (id) => {
      if (phase === 'open' && current === MAIL && win.isFocused()) return;
      notices.tellNotSent(id);
      playSound();
    },
    arrived: (id, emails) => {
      const own = store.accounts.find((account) => account.id === id);
      if (!own || own.quiet) return;
      notices.tell(emails.map((email) => ({ ...email, account: id })), { id, hidden: isPrivate(), account: hasTwin(store.accounts, id) ? own.name : '' });
      playSound();
    },
  });

  useTheme();
  nativeTheme.on('updated', paint);
  Menu.setApplicationMenu(null);
  registerIpc();
  createWindow();
  matchAccounts();
  applySettings();
  screens.start();
  checkHello();
  windows.ensureShortcut(IN_WINDOWS);
  windows.ensureListIcon(path.join(__dirname, 'icon.ico'));
  windows.showInSendTo(store.settings.sendToMenu, IN_WINDOWS);
  takeFiles(given);
  setInterval(everySecond, 1000).unref();
}

// The app opens only once. A second start gives its files to the first one and ends.
const given = pathsIn(process.argv.slice(1)); // the first word is the app itself
const debugging = ['remote-debugging-port', 'remote-debugging-pipe'].some((name) => app.commandLine.hasSwitch(name));

if (app.isPackaged && windows.isInstallerCall(process.argv, IN_WINDOWS)) {
  app.exit(0);
} else if ((app.isPackaged && debugging) || !app.requestSingleInstanceLock({ files: given })) {
  app.exit(0);
} else {
  app.setAppUserModelId(APP_ID);
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true } }]); // only before the start
  app.on('second-instance', (_event, _words, _folder, more) => {
    const paths = pathsIn(more?.files ?? []);
    if (!win) { given.push(...paths); return; } // still starting
    bringToFront();
    takeFiles(paths);
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => {
    if (screens) screens.stop();
    if (hello) hello.cancel();
  });
  app.whenReady().then(start);
}

if (!app.isPackaged) {
  module.exports = {
    get win() { return win; },
    chats,
    inbox,
    get current() { return current; },
    get phase() { return phase; },
    get store() { return store; },
    get screens() { return screens; },
    get hello() { return hello; },
    get tray() { return tray; },
    get updater() { return updater; },
    sender,
    reader,
    files,
    get mail() { return mail; },
    mailView,
    notices,
    everySecond,
    QUICK_LOCK_KEYS,
    quickLock,
    sync,
    privacyState,
  };
}
