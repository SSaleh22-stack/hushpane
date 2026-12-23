'use strict';
// The small icon of each site, like a browser shows it on its tab. The app does not come
// with these: it asks the site itself once and keeps the answer on this PC.

const fs = require('node:fs');
const { session } = require('electron');

const MOST = 100_000; // bytes
const TYPES = [['image/x-icon', [0, 0, 1, 0]], ['image/png', [0x89, 0x50, 0x4e, 0x47]]];

function toPicture(bytes) {
  const [type] = TYPES.find(([, start]) => start.every((byte, i) => bytes[i] === byte)) ?? [];
  return type && bytes.length <= MOST ? `data:${type};base64,${bytes.toString('base64')}` : null;
}

class SiteIcons {
  #file;
  #urls;
  #changed;
  #asked = new Set();
  #icons = {};

  // urls: where each app's icon is. changed: called when a new one has come in.
  constructor({ file, urls, changed }) {
    this.#file = file;
    this.#urls = urls;
    this.#changed = changed;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const app of Object.keys(urls)) {
        const picture = /^data:image\/(?:x-icon|png);base64,([A-Za-z0-9+/=]+)$/.exec(saved[app]);
        if (picture) this.#icons[app] = saved[app];
      }
    } catch { /* not there yet */ }
  }

  get all() { return this.#icons; }

  // partition: the sign-in that is about to open the same site anyway.
  async fetch(app, partition) {
    if (this.#icons[app] || this.#asked.has(app) || !this.#urls[app]) return;
    this.#asked.add(app);
    try {
      const response = await session.fromPartition(partition).fetch(this.#urls[app], { credentials: 'omit' });
      const picture = response.ok && toPicture(Buffer.from(await response.arrayBuffer()));
      if (!picture) return;
      this.#icons = { ...this.#icons, [app]: picture };
      fs.writeFileSync(this.#file, JSON.stringify(this.#icons));
      this.#changed();
    } catch { /* offline: the simple mark stays until the next start */ }
  }
}

module.exports = { SiteIcons, toPicture };
