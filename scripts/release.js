'use strict';
// Writes and signs update.json for the files that scripts/installer.js made. It uploads
// nothing. These four files then belong to one release on GitHub, called v<version>:
// HushpaneSetup.exe, hushpane-<version>-full.nupkg, update.json and update.json.sig.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readKey } = require('./signing-key');
const { version } = require('../package.json');

const root = path.join(__dirname, '..');

// What is new: the points under the heading of this version in CHANGES.md.
function notesFor(changes, wanted) {
  const part = changes.split(/^## /m).find((text) => text.split('\n')[0].trim() === wanted);
  const notes = part?.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).trim()) ?? [];
  if (!notes.length) throw new Error(`CHANGES.md says nothing about version ${wanted}.`);
  return notes;
}

function sign({ folder, wanted, changes, key }) {
  const file = `hushpane-${wanted}-full.nupkg`;
  const content = fs.readFileSync(path.join(folder, file));
  const text = `${JSON.stringify({
    app: 'hushpane', version: wanted, notes: notesFor(changes, wanted), file,
    size: content.length, sha256: crypto.createHash('sha256').update(content).digest('hex'),
  }, null, 2)}\n`;
  fs.writeFileSync(path.join(folder, 'update.json'), text);
  fs.writeFileSync(path.join(folder, 'update.json.sig'), crypto.sign(null, Buffer.from(text), key).toString('base64'));
}

module.exports = { notesFor, sign };

if (require.main === module) {
  const folder = path.resolve(root, process.argv[2] || 'release', 'installer');
  sign({ folder, wanted: version, changes: fs.readFileSync(path.join(root, 'CHANGES.md'), 'utf8'), key: readKey() });
  console.log(`Signed: version ${version} in ${folder}`);
}
