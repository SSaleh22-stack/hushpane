'use strict';
// How the app sits in Windows: its Start menu entry, starting with Windows, the icon next
// to the clock, and the calls and files of the installer (Squirrel, from the Electron team).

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

const programs = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');

// Only ever removes an entry of this app: another program may have the same name.
function removeShortcut(name, appId) {
  const link = path.join(programs(), `${name}.lnk`);
  try {
    if (shell.readShortcutLink(link).appUserModelId === appId) fs.rmSync(link);
  } catch { /* already gone */ }
}

// Windows only shows notifications for apps that have a Start menu shortcut.
function ensureShortcut({ name, oldNames, appId, description }) {
  if (!app.isPackaged) return;
  for (const old of oldNames) removeShortcut(old, appId);
  const link = path.join(programs(), `${name}.lnk`);
  const target = starter();
  try {
    if (shell.readShortcutLink(link).target.toLowerCase() === target.toLowerCase()) return;
  } catch { /* not created yet */ }
  shell.writeShortcutLink(link, { target, appUserModelId: appId, description });
}

// Windows itself remembers this, and Task Manager can change it as well.
const startsWithWindows = () => app.getLoginItemSettings({ path: starter() }).executableWillLaunchAtLogin === true;
const startWithWindows = (on) => app.setLoginItemSettings({ openAtLogin: on, enabled: on, path: starter() });

// The installer starts the app for a moment with one of these words. Returns true if this
// was such a start: then nothing should open.
function isInstallerCall(words, { name, appId }) {
  const word = words.find((text) => /^--squirrel-(install|updated|obsolete|uninstall)$/.test(text));
  if (word === '--squirrel-uninstall') {
    removeShortcut(name, appId);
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

module.exports = { applyUpdate, createTray, ensureShortcut, isInstallerCall, startWithWindows, startsWithWindows };
