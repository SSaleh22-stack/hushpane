'use strict';
// Compiles the small helpers with the C# compiler that is part of Windows.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const framework = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
// Parts of Windows itself, by the names that .NET and Windows give them.
const net = (...names) => names.map((name) => path.join(framework, `${name}.dll`));
const windows = (...names) => names.map((name) => path.join(process.env.WINDIR, 'System32', 'WinMetadata', `Windows.${name}.winmd`));

function compile(name, references = [], { folder = path.join(root, 'build'), more = [] } = {}) {
  const output = path.join(folder, `${name}.exe`);
  execFileSync(path.join(framework, 'csc.exe'), [
    '/nologo', '/optimize+', '/warnaserror+', '/target:exe', `/out:${output}`, ...more,
    ...references.map((file) => `/reference:${file}`),
    path.join(root, 'helper', `${name}.cs`),
  ], { stdio: 'inherit' });
  console.log(`Built ${output}`);
  return output;
}

function build() {
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  compile('ScreenWatch');
  const hello = compile('Hello', [
    ...net('System.Runtime', 'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime'),
    ...windows('Foundation', 'Security'),
  ]);

  // The app unlocks when Hello.exe says so. It therefore only runs the exact file
  // built here, and refuses one that somebody put in its place.
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(hello)).digest('hex');
  fs.writeFileSync(path.join(root, 'src', 'hello-hash.js'),
    `'use strict';\n// Written by scripts/build-helper.js: the fingerprint of the Hello.exe that belongs to this app.\nmodule.exports = '${sha256}';\n`);
}

module.exports = { compile, net, windows };
if (require.main === module) build();
