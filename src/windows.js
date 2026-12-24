'use strict';
// How the app sits in Windows: its entries in the Start menu and in "Send to", starting with
// Windows, the icon next to the clock, and the calls and files of the installer (Squirrel,
// from the Electron team).

const fs = require('node:fs');
const path = require('node:path');
const { Menu, Tray, app, autoUpdater, shell } = require('electron');

const APPLY_TIME = 5 * 60_000;

// The installer puts each version in a folder of its own. The small starter one folder up
// always opens the newest one, so shortcuts must go there.
const above = path.join(path.dirname(process.execPath), '..');
const isInstalled = () => app.isPackaged && fs.existsSync(path.join(above, 'Update.exe'));
function starter() {
  const file = path.join(above, path.basename(process.execPath));
  return isInstalled() && fs.existsSync(file) ? file : process.execPath;
}

const inWindows = (...folders) => path.join(app.getPath('appData'), 'Microsoft', 'Windows', ...folders);
const PROGRAMS = inWindows('Start Menu', 'Programs');
const SEND_TO = inWindows('SendTo');

// Only ever removes an entry of this app: another program may have the same name.
function removeShortcut(folder, name, appId) {
  const link = path.join(folder, `${name}.lnk`);
  try {
    if (shell.readShortcutLink(link).appUserModelId === appId) fs.rmSync(link);
  } catch { /* already gone */ }
}

// Windows remembers the icon of a file it has shown before, also after the file changed. The
// starter always has the same name, so the icon comes from this version's own file instead.
function addShortcut(folder, { name, appId, description }) {
  const link = path.join(folder, `${name}.lnk`);
  const target = starter();
  const icon = process.execPath;
  try {
    const now = shell.readShortcutLink(link);
    if (now.target.toLowerCase() === target.toLowerCase() && now.icon?.toLowerCase() === icon.toLowerCase()) return;
  } catch { /* not created yet */ }
  shell.writeShortcutLink(link, { target, icon, iconIndex: 0, appUserModelId: appId, description });
}

// Windows only shows notifications for apps that have a Start menu shortcut.
function ensureShortcut(entry) {
  if (!app.isPackaged) return;
  for (const old of entry.oldNames) removeShortcut(PROGRAMS, old, entry.appId);
  addShortcut(PROGRAMS, entry);
}

// The installer sets the icon in Windows' list of installed apps only once, and before 1.9.0
// that was the one of Electron.
function ensureListIcon(icon, folder = isInstalled() && above) {
  if (!folder) return;
  const file = path.join(folder, 'app.ico');
  try {
    const own = fs.readFileSync(icon);
    if (!fs.readFileSync(file).equals(own)) fs.writeFileSync(file, own);
  } catch { /* it is only a picture */ }
}

// "Send to" is a folder with shortcuts. Windows starts the chosen one with the paths of the
// files. Test runs give a folder of their own.
function showInSendTo(on, entry, folder = app.isPackaged && SEND_TO) {
  if (!folder) return;
  if (on) addShortcut(folder, entry);
  else removeShortcut(folder, entry.name, entry.appId);
}

// Windows itself remembers this, and Task Manager can change it as well.
const startsWithWindows = () => app.getLoginItemSettings({ path: starter() }).executableWillLaunchAtLogin === true;
const startWithWindows = (on) => app.setLoginItemSettings({ openAtLogin: on, enabled: on, path: starter() });

// The installer starts the app for a moment with one of these words. Returns true if this
// was such a start: then nothing should open.
function isInstallerCall(words, { name, appId }) {
  const word = words.find((text) => /^--squirrel-(install|updated|obsolete|uninstall)$/.test(text));
  if (word === '--squirrel-uninstall') {
    for (const folder of [PROGRAMS, SEND_TO]) removeShortcut(folder, name, appId);
    startWithWindows(false);
  }
  return Boolean(word);
}

// folder: holds a version that was already checked. Resolves when the new version is in
// place; restart() then opens it.
function applyUpdate(folder) {
  if (!isInstalled()) {
    return Promise.reject(Object.assign(new Error('Not installed'), { shown: 'This copy was not made by the installer. Get the installer from the project page.' }));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Too slow')), APPLY_TIME);
    const end = (action) => (value) => { clearTimeout(timer); action(value); };
    autoUpdater.once('update-downloaded', end(() => resolve(() => autoUpdater.quitAndInstall())));
    autoUpdater.once('update-not-available', end(() => reject(new Error('Not newer'))));
    autoUpdater.once('error', end(reject));
    autoUpdater.on('error', () => {}); // a late one must not close the app
    autoUpdater.setFeedURL({ url: folder });
    autoUpdater.checkForUpdates();
  });
}

function createTray({ icon, name, open, quit }) {
  const tray = new Tray(icon);
  tray.setToolTip(name);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open and unlock', click: open }, { label: 'Quit', click: quit }]));
  tray.on('click', open);
  return tray;
}

module.exports = {
  applyUpdate, createTray, ensureListIcon, ensureShortcut, isInstallerCall, showInSendTo, startWithWindows, startsWithWindows,
};
