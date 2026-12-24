'use strict';
// The files of an email on this PC: a copy that opens in its Windows program, or one that
// stays in the folder for downloads. A copy is for reading only, and it is deleted when the
// app closes.

const fs = require('node:fs');
const path = require('node:path');

const DAY = 24 * 60 * 60_000;

// What only shows something. Every other type could run something, or show a page that
// pretends to be another one, so it can be saved but not opened from an email.
const CAN_OPEN = new Set(['pdf', 'txt', 'csv', 'rtf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff',
  'heic', 'heif', 'avif', 'mp3', 'm4a', 'wav', 'ogg', 'opus', 'flac', 'aac', 'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'zip', 'ics', 'vcf']);
const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])$/i; // names that Windows keeps for itself

// A name that Windows takes, and that stays inside its folder.
function safeName(name) {
  const clean = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/^[. ]+|[. ]+$/g, '') || 'File';
  const ext = path.extname(clean).slice(0, 20);
  const own = clean.slice(0, clean.length - path.extname(clean).length).slice(0, 120).trim();
  return `${RESERVED.test(own.split('.')[0].trim()) ? '_' : ''}${own}${ext}`;
}

const extensionOf = (name) => path.extname(safeName(name));
const canOpen = (name) => CAN_OPEN.has(extensionOf(name).slice(1).toLowerCase());

// Writes a new file and never over another one: "Plan.pdf", "Plan (2).pdf".
async function write(folder, name, bytes) {
  await fs.promises.mkdir(folder, { recursive: true });
  const { name: own, ext } = path.parse(safeName(name));
  for (let i = 1; ; i += 1) {
    const file = path.join(folder, `${own}${i > 1 ? ` (${i})` : ''}${ext}`);
    let handle;
    try {
      handle = await fs.promises.open(file, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST' && i < 1000) continue;
      throw error;
    }
    try {
      await handle.writeFile(bytes);
      await handle.close();
    } catch (error) {
      await handle.close().catch(() => {});
      await fs.promises.rm(file, { force: true }).catch(() => {});
      throw error;
    }
    return file;
  }
}

// The mark that browsers put on a file from the internet. Windows then warns before it runs
// something, and Office opens it in its protected view.
const mark = (file) => fs.promises.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');
const nameOf = (folder) => path.basename(folder) || folder; // "D:\" has no other name
const shown = (message) => Object.assign(new Error(message), { shown: message });

class MailFiles {
  #temp;
  #downloads;
  #openPath;
  #showItem;

  // temp: a folder only for the copies. downloads: gives the folder for what is saved. openPath: opens a file in its program, and returns
  // what went wrong. showItem: shows a file in its folder.
  constructor({ temp, downloads, openPath, showItem }) {
    this.#temp = temp;
    this.#downloads = downloads;
    this.#openPath = openPath;
    this.#showItem = showItem;
  }

  async open(name, bytes) {
    if (!canOpen(name)) throw shown('Save this file to open it.');
    this.clean(DAY);
    let file;
    try {
      await fs.promises.mkdir(this.#temp, { recursive: true });
      file = await write(await fs.promises.mkdtemp(path.join(this.#temp, 'file-')), name, bytes);
      await mark(file);
      await fs.promises.chmod(file, 0o444); // so a program asks where to save changes
    } catch {
      throw shown('This file could not be opened. Try to save it.');
    }
    if (await this.#openPath(file)) throw shown('Windows could not open this file. Try to save it.');
  }

  // Returns where it is.
  async save(name, bytes) {
    const folder = this.#downloads();
    let file;
    try { file = await write(folder, name, bytes); } catch { throw shown(`This file could not be saved in ${nameOf(folder)}. You can choose another folder in Settings, General.`); }
    await mark(file).catch(() => {}); // a disk that has no place for it
    return file;
  }

  // Returns false if it is not there any more.
  show(file) {
    if (!fs.existsSync(file)) return false;
    this.#showItem(file);
    return true;
  }

  // Deletes the copies, or only those older than this. One that a program still holds stays
  // until the next time.
  clean(olderThan = 0) {
    let folders = [];
    try { folders = fs.readdirSync(this.#temp); } catch { return; }
    for (const name of folders) {
      const folder = path.join(this.#temp, name);
      try {
        if (olderThan && Date.now() - fs.statSync(folder).mtimeMs < olderThan) continue;
        for (const file of fs.readdirSync(folder)) fs.chmodSync(path.join(folder, file), 0o666);
        fs.rmSync(folder, { recursive: true, force: true });
      } catch { /* in use */ }
    }
  }
}

module.exports = { DAY, MailFiles, canOpen, extensionOf, nameOf, safeName };
