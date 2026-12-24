'use strict';
// Files that Windows gives to the app, from "Send to" or "Share". One bundle waits at a
// time, until the user has chosen a chat for it. The app only remembers where the files
// are: it does not copy or read them, and it never presses send.

const fs = require('node:fs');
const path = require('node:path');

const MOST_FILES = 30;

const KINDS = [
  ['Photo', 'jpg jpeg jfif png gif webp heic heif avif bmp tif tiff'],
  ['Video', 'mp4 m4v mov avi mkv webm wmv 3gp'],
  ['Sound', 'mp3 m4a wav ogg oga opus flac aac wma'],
  ['PDF', 'pdf'],
  ['Word document', 'doc docx docm rtf odt'],
  ['Excel file', 'xls xlsx xlsm xlsb ods'],
  ['PowerPoint file', 'ppt pptx pptm ppsx odp'],
  ['Text file', 'txt md log'],
  ['Zip file', 'zip'],
];
const KIND_OF = new Map(KINDS.flatMap(([kind, ends]) => ends.split(' ').map((end) => [`.${end}`, kind])));
function kindOf(name) {
  const end = path.extname(name).toLowerCase();
  return KIND_OF.get(end) ?? (end.length > 1 && end.length < 7 ? `${end.slice(1).toUpperCase()} file` : 'File');
}

// As the folders of Windows show it: 1 KB is 1024 bytes.
function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} byte${bytes === 1 ? '' : 's'}`;
  let size = bytes;
  let unit = -1;
  while (size >= 1000 && unit < 3) { size /= 1024; unit += 1; }
  return `${size < 10 ? Math.round(size * 10) / 10 : Math.round(size)} ${['KB', 'MB', 'GB', 'TB'][unit]}`;
}

function look(file) {
  try {
    const stats = fs.statSync(file);
    // Signs for the direction of the text can make "gpj.exe" look like "exe.jpg".
    const name = path.basename(file).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    return stats.isFile() ? { path: file, name, size: stats.size } : 'folder';
  } catch {
    return null;
  }
}

// Windows starts the app with the whole path of each file. Everything else among the words
// it is started with is for the app itself.
const pathsIn = (words) => [...new Set(words.filter((word) => typeof word === 'string' && path.isAbsolute(word)))];

const PROBLEMS = {
  missing: 'This chat was not in the list. Try again, or open the chat and add the file there yourself.',
  other: 'The chat that opened had another name, so Hushpane stopped. Try again, or open the chat and add the file there yourself.',
  closed: 'You cannot write in this chat. Choose another one.',
  files: 'The page did not take it. Open the chat and add the file there yourself.',
  page: 'The page did not answer. Look in the chat first, then try again.',
  waiting: 'Another file is still waiting to be sent in this account. Press Cancel, then send or close that one first.',
  gone: 'It is not in its folder any more. Press Cancel, then send it to Hushpane again.',
};

class Files {
  #job = null; // { files, note, refused, problem }
  #turn = null; // being put in a chat now: { account }
  #changed;
  #show;

  // show(account): brings this account to the front. Returns false if that is not possible.
  constructor({ changed, show }) {
    this.#changed = changed;
    this.#show = show;
  }

  // Takes the place of what was waiting before. Returns true if there is something to show.
  take(paths) {
    const found = paths.map(look).filter(Boolean);
    if (!found.length) return false;
    const files = found.filter((one) => one !== 'folder');
    const refused = !files.length ? 'Hushpane can take files, but no folders. Open the folder and choose the files in it.'
      : files.length > MOST_FILES ? `These are ${files.length} files. Choose up to ${MOST_FILES} at a time.` : '';
    this.#turn = null;
    this.#job = { files: refused ? [] : files, note: !refused && files.length < found.length ? 'Folders were left out.' : '', refused, problem: '' };
    return true;
  }

  get waiting() { return Boolean(this.#job); }
  get busy() { return Boolean(this.#turn); }
  // The account whose page is being used, so it must not look away.
  get account() { return this.#turn?.account ?? null; }

  // page: openChat(chat) and addFiles(chat, paths), each with { problem } if it did not work.
  place({ page, account, chat }) {
    if (!this.#job?.files.length) return 'There is no file to add.';
    if (this.busy) return 'Please wait.';
    if (chat.twin) return 'Two chats have this name.';
    this.#job.problem = '';
    this.#turn = { account };
    this.finished = this.#run(this.#job, this.#turn, page, chat);
    return null;
  }

  async #run(job, turn, page, chat) {
    this.#changed();
    let problem;
    try { problem = await this.#add(job, turn, page, chat); } catch { problem = 'page'; }
    // Once they are in the chat they must not go there again, also if the app was locked meanwhile.
    if (!problem && this.#job === job) this.#job = null;
    if (this.#turn === turn) {
      this.#turn = null;
      if (problem) job.problem = PROBLEMS[problem] ?? PROBLEMS.page;
    }
    this.#changed();
  }

  // Returns what went wrong, or nothing.
  async #add(job, turn, page, chat) {
    if (!job.files.every((file) => look(file.path)?.path)) return 'gone';
    const opened = await page.openChat(chat);
    if (opened.problem) return opened.problem;
    if (this.#turn !== turn || !this.#show(turn.account)) return 'stopped';
    return (await page.addFiles(chat, job.files.map((file) => file.path))).problem;
  }

  // The files stay, and can be put in a chat later.
  stop() { this.#turn = null; }

  clear() {
    this.stop();
    this.#job = null;
  }

  // For the screen where the chat is chosen.
  get state() {
    if (!this.#job) return null;
    const { files, note, refused, problem } = this.#job;
    return { files: files.map(({ name, size }) => ({ name, about: `${kindOf(name)}, ${sizeText(size)}` })), note, refused, problem, busy: this.busy };
  }
}

module.exports = { Files, MOST_FILES, kindOf, pathsIn, sizeText };
