'use strict';
// Makes the installer and the update file from the built app, with the Electron team's own
// tool. Run scripts/build.js first. They go to <folder>/installer.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWindowsInstaller } = require('electron-winstaller');
const { version, description } = require('../package.json');

const out = path.resolve(__dirname, '..', process.argv[2] || 'release');
const folder = path.join(out, 'installer');

async function make() {
  fs.rmSync(folder, { recursive: true, force: true });
  // Its own place for temporary files, so nothing else that uses this tool gets in the way.
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-installer-'));
  process.env.SQUIRREL_TEMP = temporary;
  await createWindowsInstaller({
    appDirectory: path.join(out, 'Hushpane-win32-x64'),
    outputDirectory: folder,
    name: 'hushpane', // the folder it is installed to; must never change
    title: 'Hushpane',
    exe: 'Hushpane.exe',
    setupExe: 'HushpaneSetup.exe',
    setupIcon: path.join(__dirname, '..', 'src', 'icon.ico'),
    // For the list of installed apps in Windows. The installer gets it from this address.
    iconUrl: 'https://raw.githubusercontent.com/SSaleh22-stack/hushpane/main/src/icon.ico',
    authors: 'Hushpane',
    version,
    description,
    noMsi: true,
    noDelta: true,
  });
  fs.rmSync(temporary, { recursive: true, force: true });
  console.log(`Ready: ${path.join(folder, 'HushpaneSetup.exe')}`);
}

make().catch((error) => { console.error(error); process.exit(1); });
