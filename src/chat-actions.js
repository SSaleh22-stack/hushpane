'use strict';
// What "Send to several chats" does on a chat page: read the names in the chat list, open
// a chat, write the message and press send. It uses the page like a person does and never
// calls the page's own code. It runs apart from that code, so the page cannot change it.
//
// If WhatsApp or Telegram changes its page, the names of the parts below may need an update.
// Until then the app says "Not sent"; it never guesses.

const PARTS = {
  whatsapp: {
    row: '#pane-side [role="row"]',
    // The first one that is found is used.
    title: ['[data-testid="cell-frame-title"] span[title]', 'span[dir="auto"][title]', 'span[title]'],
    chat: '#main',
    header: ['[data-testid="conversation-info-header-chat-title"]', 'header span[dir="auto"]'],
    box: ['[data-testid="conversation-compose-box-input"][contenteditable="true"]', 'footer [contenteditable="true"]'],
    send: ['[data-testid="compose-btn-send"]', '[data-icon="wds-ic-send-filled"]', '[data-icon="send"]'],
    message: '[data-id]',
    messageId: 'data-id',
  },
  telegram: {
    row: '#column-left .chatlist-chat[data-peer-id]:not([data-thread-id])',
    rowId: 'data-peer-id',
    title: ['.row-title .peer-title', '.peer-title'],
    chat: '#column-center .chat.active, #column-center',
    header: ['.topbar .chat-info .peer-title', '.topbar .peer-title'],
    box: ['.chat-input .input-message-input[contenteditable="true"]:not(.input-field-input-fake)'],
    send: ['.chat-input .btn-send.send'],
    message: '.bubble[data-mid]',
    messageId: 'data-mid',
  },
};

// Runs inside the page, so it must be self-contained.
async function act(parts, task, wanted, text) {
  const MOST_CHATS = 500;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (check, limit) => {
    for (const end = Date.now() + limit; ;) {
      const value = check();
      if (value || Date.now() > end) return value;
      await sleep(50);
    }
  };
  const isShown = (element) => element.getClientRects().length > 0;
  const first = (inside, selectors) => {
    for (const selector of selectors) {
      const found = [...(inside?.querySelectorAll(selector) ?? [])].find(isShown);
      if (found) return found;
    }
    return null;
  };
  // Without the invisible signs for the direction of the text.
  const clean = (words) => words.replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  // Emoji are often small pictures, with the emoji itself as their description.
  const textOf = (element) => {
    let out = '';
    (function add(node) {
      if (node.nodeType === Node.TEXT_NODE) out += node.data;
      else if (node.nodeName === 'IMG') out += node.alt;
      else {
        node.childNodes.forEach(add);
        if (/^(P|DIV|BR)$/.test(node.nodeName)) out += ' ';
      }
    }(element));
    return clean(out);
  };

  const rows = () => [...document.querySelectorAll(parts.row)].filter(isShown);
  const readRow = (row) => {
    const title = first(row, parts.title);
    const name = title && textOf(title);
    return name ? { title, name, id: parts.rowId ? row.getAttribute(parts.rowId) : null } : null;
  };
  // The part of the page that scrolls the list, also when the whole list fits in it.
  const scrollerOf = (row) => {
    let whole = null;
    for (let box = row.parentElement; box && box !== document.body; box = box.parentElement) {
      if (!/auto|scroll|overlay/.test(getComputedStyle(box).overflowY)) continue;
      if (box.scrollHeight > box.clientHeight + 1) return box;
      whole ??= box;
    }
    return whole ?? document.scrollingElement;
  };

  // Lists only hold the rows that are on screen, so this goes through the whole list from
  // the top. visit gets each row with its place in the list, until it returns true.
  const walk = async (visit) => {
    if (!(await until(() => rows().length, 3000))) return false;
    const before = scrollerOf(rows()[0]).scrollTop;
    const known = new Set();
    if (before) scrollerOf(rows()[0]).scrollTop = 0;
    // The page draws a new part of the list a moment after it is scrolled there, and may
    // still add older chats at the end. It is the end when nothing new comes for a while.
    for (let newsAt = Date.now(); ;) {
      const shown = rows();
      if (!shown.length) return false;
      const box = scrollerOf(shown[0]);
      const { top, bottom } = box.getBoundingClientRect();
      let filled = false;
      for (const row of shown) {
        const found = readRow(row);
        const place = row.getBoundingClientRect();
        if (place.top < bottom && place.bottom >= bottom - 5) filled = true;
        if (!found) continue;
        const at = Math.round(place.top - top + box.scrollTop);
        if (visit({ ...found, at, height: row.offsetHeight })) return true;
        const key = `${at} ${found.id ?? ''} ${found.name}`;
        if (!known.has(key)) { known.add(key); newsAt = Date.now(); }
      }
      const from = box.scrollTop;
      if (filled) box.scrollTop = from + box.clientHeight * 0.8;
      if (box.scrollTop !== from) newsAt = Date.now();
      else if (Date.now() - newsAt > 1300) { box.scrollTop = before; return false; }
      await sleep(40);
    }
  };

  const press = (element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const place = {
      bubbles: true, cancelable: true, composed: true, view: window, detail: 1, button: 0, clientX: left + width / 2, clientY: top + height / 2,
    };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const buttons = type.endsWith('down') ? 1 : 0;
      element.dispatchEvent(type.startsWith('pointer')
        ? new PointerEvent(type, { ...place, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true })
        : new MouseEvent(type, { ...place, buttons }));
    }
  };

  const chat = () => document.querySelector(parts.chat);
  const openName = () => { const title = first(chat(), parts.header); return title ? textOf(title) : ''; };
  const isRight = () => {
    if (openName() !== wanted.name) return false;
    const id = parts.rowId && first(chat(), parts.header).getAttribute(parts.rowId);
    return !id || !wanted.id || id === wanted.id;
  };

  if (task === 'list') {
    const chats = [];
    await walk(({ name, id, at, height }) => {
      const known = chats.some((other) => (id ? other.id === id : other.name === name && Math.abs(other.at - at) < height / 2));
      if (!known) chats.push({ name, id, at });
      return chats.length >= MOST_CHATS;
    });
    const count = Map.groupBy(chats, ({ name }) => name);
    return chats.map(({ name, id }) => ({ name, id, twin: count.get(name).length > 1, group: id?.startsWith('-') ?? false }));
  }

  if (task === 'open') {
    let title = null;
    await walk((row) => {
      if (wanted.id ? row.id !== wanted.id : row.name !== wanted.name) return false;
      ({ title } = row);
      return true;
    });
    if (!title) return { problem: 'missing' };
    // Also if a chat with this name is open already: it can be another one, from the archive.
    const again = isRight();
    press(title);
    if (again) await sleep(500);
    if (!(await until(isRight, 6000))) return { problem: 'other' };
    await sleep(250); // the page may still be putting the text field in place
    return isRight() ? {} : { problem: 'other' };
  }

  // task === 'send'
  const letters = (words) => (words.match(/[\p{L}\p{N}]/gu) ?? []).join('');
  const box = await until(() => first(chat(), parts.box), 3000);
  if (!box) return { problem: 'closed' };
  if (textOf(box)) return { problem: 'draft' };

  // Both pages have an editor of their own making. It takes pasted text whole, with its
  // lines, and it notices where the cursor is a moment after it moved.
  const select = async () => {
    box.focus();
    getSelection().selectAllChildren(box);
    await sleep(60);
  };
  const clear = async () => {
    await select();
    const wish = new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true });
    if (box.dispatchEvent(wish)) document.execCommand('delete');
    await until(() => !textOf(box), 1000);
  };
  await select();
  const clipboardData = new DataTransfer(); // not the clipboard of Windows
  clipboardData.setData('text/plain', text);
  box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  // The page may turn ":)" into an emoji, so only letters and numbers are compared, line by line.
  const linesOf = (words) => words.split('\n').map(letters).filter(Boolean).join('\n');
  if (!(await until(() => textOf(box) && linesOf(box.innerText) === linesOf(text), 1500))) { await clear(); return { problem: 'text' }; }
  const button = await until(() => first(chat(), parts.send), 2000);
  if (!button) { await clear(); return { problem: 'button' }; }
  if (!isRight()) { await clear(); return { problem: 'other' }; }

  const messages = () => [...chat().querySelectorAll(parts.message)];
  const old = new Set(messages().map((message) => message.getAttribute(parts.messageId)));
  press(button);
  if (!(await until(() => !box.isConnected || !textOf(box), 5000))) { await clear(); return { problem: 'button' }; }
  const start = letters(text).slice(0, 30);
  const seen = await until(() => messages().some((message) => !old.has(message.getAttribute(parts.messageId))
    && letters(textOf(message)).includes(start)), 6000);
  return { seen };
}

module.exports = { PARTS, act };
