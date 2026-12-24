'use strict';
// Builds release/Hushpane-win32-x64/Hushpane.exe with the Electron team's own tools.

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { FILE, addGoogleApp } = require('./google-app');

const root = path.join(__dirname, '..');
// Another folder can be given, to build while the app in release/ is open.
const out = path.resolve(root, process.argv[2] || 'release');

async function build() {
  execFileSync(process.execPath, [path.join(__dirname, 'build-helper.js')], { stdio: 'inherit' });

  const { packager } = await import('@electron/packager');
  let gmail = false;
  const [folder] = await packager({
    dir: root,
    out,
    name: 'Hushpane',
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    asar: true,
    icon: path.join(root, 'src', 'icon.ico'),
    extraResource: ['ScreenWatch.exe', 'Hello.exe'].map((file) => path.join(root, 'build', file)),
    // Only the app's own code goes in. It needs no other packages to run.
    ignore: (file) => file !== '' && file !== '/package.json' && file !== '/src' && !file.startsWith('/src/'),
    afterCopy: [async ({ buildPath }) => { gmail = addGoogleApp(buildPath); }],
    win32metadata: { CompanyName: 'Hushpane', FileDescription: 'Hushpane', ProductName: 'Hushpane' },
  });

  // Close the side doors that could be used to run other code inside the app
  // or to look into it from outside while it is unlocked.
  const { flipFuses, FuseVersion, FuseV1Options } = await import('@electron/fuses');
  await flipFuses(path.join(folder, 'Hushpane.exe'), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  console.log(`Ready: ${path.join(folder, 'Hushpane.exe')}`);
  console.log(gmail ? 'It can connect to Gmail.' : `It cannot connect to Gmail, because there is no ${FILE}.`);
}

build().catch((error) => { console.error(error); process.exit(1); });
