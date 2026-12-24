'use strict';
// Puts the app ID from Google into a build. It is not in the project, because Google does
// not allow it in open source: the maker keeps the file next to the signing key.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readClient } = require('../src/google');

const FILE = process.env.HUSHPANE_GOOGLE || path.join(os.homedir(), 'Hushpane signing key', 'google-app.json');

// folder: the copy of the app that is being packed, never the project itself.
// Returns whether this build can connect to Gmail.
function addGoogleApp(folder, file = FILE) {
  if (!fs.existsSync(file)) return false;
  const client = readClient(fs.readFileSync(file, 'utf8'));
  if (!client) throw new Error(`${file} is not the file of a "Desktop app" from Google.`);
  fs.writeFileSync(path.join(folder, 'src', 'google-app.json'), JSON.stringify({ installed: { client_id: client.id, client_secret: client.secret } }));
  return true;
}

module.exports = { FILE, addGoogleApp };
