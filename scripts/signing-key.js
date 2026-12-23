'use strict';
// The key that signs updates. It must stay outside this folder and off the internet:
// whoever has it can make updates that every copy of the app accepts. If it is lost, no
// installed copy can be updated any more.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KEY_FILE = process.env.HUSHPANE_KEY || path.join(os.homedir(), 'Hushpane signing key', 'private-key.pem');
const PUBLIC_FILE = path.join(__dirname, '..', 'src', 'update-key.js');

// Reads the key and makes sure that it belongs to the app in this folder.
function readKey() {
  const key = crypto.createPrivateKey(fs.readFileSync(KEY_FILE));
  const own = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' });
  if (own !== require(PUBLIC_FILE)) throw new Error('This signing key does not belong to src/update-key.js.');
  return key;
}

module.exports = { readKey };

// Run once: node scripts/signing-key.js
if (require.main === module) {
  if (fs.existsSync(KEY_FILE)) throw new Error(`There already is a key in ${KEY_FILE}. It was not changed.`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(PUBLIC_FILE, `'use strict';\n// Written by scripts/signing-key.js: the public half of the key that signs updates. Everybody may see it.\nmodule.exports = \`${publicKey.export({ type: 'spki', format: 'pem' })}\`;\n`);
  console.log(`The secret key is in ${KEY_FILE}. Keep a copy in a safe place.`);
}
