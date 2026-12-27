'use strict';
// The files of an email on this PC. They go to the folder for downloads, also those that the
// user opens, and stay there.

const fs = require('node:fs');
const path = require('node:path');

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
// The end of the name is on its own, so that it is always seen.
function nameParts(name) {
  const end = extensionOf(name).length;
  return { name: name.slice(0, name.length - end), end: name.slice(name.length - end) };
}
const canOpen = (name) => CAN_OPEN.has(extensionOf(name).slice(1).toLowerCase());

async function holds(file, bytes) {
  try {
    return (await fs.promises.stat(file)).size === bytes.length && (await fs.promises.readFile(file)).equals(bytes);
  } catch {
    return false; // a folder, or a program does not share it
  }
}

// Writes a new file and never over another one: "Plan.pdf", "Plan (2).pdf". If the same file
// is there already, that one is used. Returns where it is.
async function write(folder, name, bytes) {
  await fs.promises.mkdir(folder, { recursive: true });
  const { name: own, ext } = path.parse(safeName(name));
  for (let i = 1; ; i += 1) {
    const file = path.join(folder, `${own}${i > 1 ? ` (${i})` : ''}${ext}`);
    let handle;
    try {
      handle = await fs.promises.open(file, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST' || i >= 1000) throw error;
      if (await holds(file, bytes)) return file;
      continue;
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
  #downloads;
  #openPath;
  #showItem;

  // downloads: gives the folder. openPath: opens a file in its program, and returns what went
  // wrong. showItem: shows a file in its folder.
  constructor({ downloads, openPath, showItem }) {
    this.#downloads = downloads;
    this.#openPath = openPath;
    this.#showItem = showItem;
  }

  // Returns where it is.
  async save(name, bytes) {
    const folder = this.#downloads();
    let file;
    try { file = await write(folder, name, bytes); } catch { throw shown(`This file could not be saved in ${nameOf(folder)}. You can choose another folder in Settings, General.`); }
    await mark(file).catch(() => {}); // a disk that has no place for it
    return file;
  }

  // Both return false if the file is not there any more.
  async open(file) {
    if (!fs.existsSync(file) || !canOpen(path.basename(file))) return false;
    if (await this.#openPath(file)) throw shown(`Windows could not open this file. It is in ${nameOf(path.dirname(file))}.`);
    return true;
  }

  show(file) {
    if (!fs.existsSync(file)) return false;
    this.#showItem(file);
    return true;
  }
}

module.exports = { MailFiles, canOpen, nameOf, nameParts, safeName };
