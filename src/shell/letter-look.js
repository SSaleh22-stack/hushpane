'use strict';
// The text of an email with its look, and the tools for it. The browser itself knows how to
// change the look of what is selected, and how to undo it: a tool only tells it what to do.
// What is pasted goes through the app first, which leaves only what these tools can make (see
// rich.js there).

const LOOK_FONTS = ['Arial', 'Calibri', 'Comic Sans MS', 'Courier New', 'Garamond', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const LOOK_SIZES = [8, 10, 12, 14, 18, 24, 36]; // points. The browser counts them from 1 to 7. Also in rich.js
const LOOK_COLORS = [
  ['Black', '#000000'], ['Dark grey', '#434343'], ['Grey', '#666666'], ['Middle grey', '#999999'], ['Silver', '#b7b7b7'], ['Light grey', '#d9d9d9'], ['Pale grey', '#efefef'], ['White', '#ffffff'],
  ['Red', '#d93025'], ['Orange', '#e8710a'], ['Yellow', '#f9ab00'], ['Green', '#188038'], ['Teal', '#129eaf'], ['Blue', '#1a73e8'], ['Purple', '#9334e6'], ['Pink', '#e52592'],
  ['Light red', '#fad2cf'], ['Light orange', '#fedfc8'], ['Light yellow', '#fff2a8'], ['Light green', '#ceead6'], ['Light teal', '#cbf0f8'], ['Light blue', '#d2e3fc'], ['Light purple', '#e9d2fd'], ['Light pink', '#fdcfe8'],
  ['Dark red', '#a50e0e'], ['Brown', '#994700'], ['Olive', '#7a5b00'], ['Dark green', '#0d652d'], ['Dark teal', '#00626b'], ['Dark blue', '#174ea6'], ['Dark purple', '#681da8'], ['Dark pink', '#9c166b'],
];
const LOOK_TABLE = { rows: 6, columns: 8, width: 110 };
const MOST_PICTURE = 600; // how wide a big picture goes into the text

// Each tool: its name, its drawing, and what the browser calls it (command) or what it opens
// (pop) or does (act). keys: pressed with Ctrl, by their place on the keyboard, so they work
// in every language.
const LOOK_TOOLS = [
  { id: 'undo', name: 'Undo', hint: 'Ctrl+Z', command: 'undo', icon: 'M7 4L3.5 7.5 7 11M3.8 7.5H12a4.5 4.5 0 0 1 0 9H8' },
  { id: 'redo', name: 'Redo', hint: 'Ctrl+Y', command: 'redo', icon: 'M13 4l3.5 3.5L13 11M16.2 7.5H8a4.5 4.5 0 0 0 0 9h4' },
  { id: 'font', name: 'Font', group: true, choices: LOOK_FONTS.map((name) => [name, name]), command: 'fontName' },
  { id: 'size', name: 'Size', choices: LOOK_SIZES.map((size, i) => [String(i + 1), String(size)]), command: 'fontSize' },
  { id: 'bold', name: 'Bold', hint: 'Ctrl+B', command: 'bold', state: true, group: true, icon: 'M6 4h4.8a3 3 0 0 1 0 6H6zM6 10h5.6a3.2 3.2 0 0 1 0 6.4H6z' },
  { id: 'italic', name: 'Italic', hint: 'Ctrl+I', command: 'italic', state: true, icon: 'M8.5 4h6M5.5 16h6M11.5 4l-3 12' },
  { id: 'underline', name: 'Underline', hint: 'Ctrl+U', command: 'underline', state: true, icon: 'M6 3.5v6a4 4 0 0 0 8 0v-6M5 17h10' },
  { id: 'strike', name: 'Strikethrough', hint: 'Ctrl+Shift+X', keys: 'shift KeyX', command: 'strikeThrough', state: true, icon: 'M3.5 10.2h13M13.7 6.3C13.2 4.7 11.9 3.9 10 3.9c-2.2 0-3.7 1.1-3.7 2.8 0 1.5 1 2.3 2.3 2.8M6.1 13.5c.4 1.7 1.9 2.7 4 2.7 2.3 0 3.9-1.1 3.9-2.9 0-.7-.2-1.3-.6-1.8' },
  { id: 'ink', name: 'Text colour', pop: 'pop-colors', group: true, icon: 'M5.5 12.5L10 3l4.5 9.5M7.1 9.2h5.8', bar: true },
  { id: 'marker', name: 'Highlight', pop: 'pop-colors', icon: 'M7 9.7l5.6-6.5 3.3 2.9-5.6 6.4zM7 9.7l-1.3 3.2 4.6-.4', bar: true },
  { id: 'link', name: 'Link', hint: 'Ctrl+K', keys: 'KeyK', pop: 'pop-link', group: true, icon: 'M8.5 11.5a3.3 3.3 0 0 0 4.7 0l2.6-2.6a3.3 3.3 0 0 0-4.7-4.7l-1 1M11.5 8.5a3.3 3.3 0 0 0-4.7 0l-2.6 2.6a3.3 3.3 0 0 0 4.7 4.7l1-1' },
  { id: 'picture', name: 'Picture', act: () => tryMail(async () => placePictures(await app.addLetterPictures())), icon: 'M3 4h14v12H3zM3.3 14l4.2-4.5 3.5 3.5 2-2 3.7 3.5M12.8 7.5v.01' },
  { id: 'emoji', name: 'Emoji', hint: 'Windows key + full stop', act: () => { backToText(); app.showEmoji(); }, icon: 'M10 17.2a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4zM6.9 11.8a3.7 3.7 0 0 0 6.2 0M7.6 8v.01M12.4 8v.01' },
  { id: 'table', name: 'Table', pop: 'pop-table', icon: 'M3 4h14v12H3zM3 8h14M3 12h14M7.7 4v12M12.3 4v12' },
  { id: 'align', name: 'Align', pop: 'pop-align', group: true, icon: 'M3.5 5h13M3.5 8.5h8M3.5 12h13M3.5 15.5h8' },
  { id: 'numbers', name: 'Numbered list', hint: 'Ctrl+Shift+7', keys: 'shift Digit7', command: 'insertOrderedList', state: true, icon: 'M8.5 5h8M8.5 10h8M8.5 15h8M3.6 3.7l1.2-.6v3.7M3.5 8.9c.3-.7 1.9-.6 1.9.4 0 .8-1.9 1.2-1.9 2.2h2M3.5 13.3h1.8l-1.1 1.3c.8 0 1.3.3 1.3 1s-1.4 1.2-2.1.5' },
  { id: 'dots', name: 'Bulleted list', hint: 'Ctrl+Shift+8', keys: 'shift Digit8', command: 'insertUnorderedList', state: true, icon: 'M8.5 5h8M8.5 10h8M8.5 15h8M4.4 4.6v.8M4.4 9.6v.8M4.4 14.6v.8' },
  { id: 'less', name: 'Indent less', hint: 'Ctrl+[', keys: 'BracketLeft', command: 'outdent', icon: 'M3.5 4.5h13M9.5 8.2h7M9.5 11.8h7M3.5 15.5h13M6.5 7.5L4 10l2.5 2.5' },
  { id: 'more', name: 'Indent more', hint: 'Ctrl+]', keys: 'BracketRight', command: 'indent', icon: 'M3.5 4.5h13M9.5 8.2h7M9.5 11.8h7M3.5 15.5h13M4 7.5L6.5 10 4 12.5' },
  { id: 'quote', name: 'Quote', hint: 'Ctrl+Shift+9', keys: 'shift Digit9', act: () => turnQuote(), icon: 'M4.3 14c2.3 0 3.5-1.5 3.5-4V6H4v4h3.7M11.8 14c2.3 0 3.5-1.5 3.5-4V6h-3.8v4h3.7' },
  { id: 'up', name: 'Superscript', hint: 'Ctrl+Shift+.', keys: 'shift Period', command: 'superscript', state: true, group: true, icon: 'M3.5 7l6.3 8.5M9.8 7l-6.3 8.5M13 4.6c.3-1.5 3-1.5 3 .2 0 1.2-3 1.8-3 3.2h3.2' },
  { id: 'down', name: 'Subscript', hint: 'Ctrl+Shift+,', keys: 'shift Comma', command: 'subscript', state: true, icon: 'M3.5 4.5l6.3 8.5M9.8 4.5L3.5 13M13 13.1c.3-1.5 3-1.5 3 .2 0 1.2-3 1.8-3 3.2h3.2' },
  { id: 'ltr', name: 'Left to right', act: () => turnLines('ltr'), icon: 'M9.5 3.5v8.5M12.5 3.5v8.5M14.5 3.5H8.7a2.6 2.6 0 0 0 0 5.2h.8M4 16h11.5M13.2 13.8l2.3 2.2-2.3 2.2' },
  { id: 'rtl', name: 'Right to left', act: () => turnLines('rtl'), icon: 'M9.5 3.5v8.5M12.5 3.5v8.5M14.5 3.5H8.7a2.6 2.6 0 0 0 0 5.2h.8M16 16H4.5M6.8 13.8L4.5 16l2.3 2.2' },
  { id: 'plain', name: 'Remove formatting', hint: 'Ctrl+\\', keys: 'Backslash', command: 'removeFormat', group: true, icon: 'M5 4.5h10M10 4.5L8.3 12M3.5 16h6M12.5 12.3l4 4M16.5 12.3l-4 4' },
];
const ALIGN_TOOLS = [
  { id: 'left', name: 'Left', hint: 'Ctrl+Shift+L', keys: 'shift KeyL', command: 'justifyLeft', icon: 'M3.5 5h13M3.5 8.5h8M3.5 12h13M3.5 15.5h8' },
  { id: 'center', name: 'Centre', hint: 'Ctrl+Shift+E', keys: 'shift KeyE', command: 'justifyCenter', icon: 'M3.5 5h13M6 8.5h8M3.5 12h13M6 15.5h8' },
  { id: 'right', name: 'Right', hint: 'Ctrl+Shift+R', keys: 'shift KeyR', command: 'justifyRight', icon: 'M3.5 5h13M8.5 8.5h8M3.5 12h13M8.5 15.5h8' },
  { id: 'full', name: 'Both sides', hint: 'Ctrl+Shift+J', keys: 'shift KeyJ', command: 'justifyFull', icon: 'M3.5 5h13M3.5 8.5h13M3.5 12h13M3.5 15.5h13' },
];
const LOOK_LINES = 'div, p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, table, td';

let lookPlace = null; // where the user is in the text, also while a tool is in use
let lookColor = 'ink'; // the tool that the colours are open for
let linkPlace = null; // the words that the link box is about
const quietPage = document.implementation.createHTMLDocument(''); // nothing loads or runs in it
const lettersBox = () => $('letter-text');

// --- The text --------------------------------------------------------------------------------

// The text as the app gets it: each picture only by its number.
function writtenHtml() {
  const copy = quietPage.importNode(lettersBox(), true);
  for (const image of copy.querySelectorAll('img')) {
    if (image.dataset.picture) image.setAttribute('src', `cid:${image.dataset.picture}`);
    else image.remove();
  }
  return copy.textContent.trim() || copy.querySelector('img, table') ? copy.innerHTML : '';
}

// Another email. The box is a new one, so nothing of the last text can come back with "Undo".
function startText(html) {
  const next = lettersBox().cloneNode(false);
  next.innerHTML = html || '<div><br></div>';
  lettersBox().replaceWith(next);
  lookPlace = null;
  linkPlace = null;
  for (const button of $('letter-tools').querySelectorAll('[aria-pressed]')) button.setAttribute('aria-pressed', 'false');
  toolButton('font').value = LOOK_FONTS[0];
  toolButton('size').value = '3';
  fillPictures();
}

async function fillPictures() {
  for (const image of lettersBox().querySelectorAll('img[data-picture]:not([src])')) {
    const address = await app.letterPicture(image.dataset.picture).catch(() => '');
    if (!address) continue;
    image.src = address;
    await image.decode().catch(() => {});
    if (!image.hasAttribute('width') && image.naturalWidth) image.width = Math.min(image.naturalWidth, MOST_PICTURE);
    if (image.isConnected) keepLetter();
  }
}

// Each line goes in the direction of its first letter, unless the user chose one.
const RIGHT_LETTERS = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
function directLines() {
  for (const line of lettersBox().querySelectorAll(LOOK_LINES)) {
    const letter = /\p{L}/u.exec(line.textContent)?.[0];
    const side = letter && (RIGHT_LETTERS.test(letter) ? 'rtl' : 'ltr');
    if (side && line.dir !== side) line.dir = side;
  }
}

const isInText = (node) => lettersBox().contains(node);
// Back from a tool, to where the user was. In the text itself, the browser knows that best.
function backToText(place = null) {
  const box = lettersBox();
  const isThere = document.activeElement === box && isInText(getSelection().anchorNode);
  const wanted = place ?? (isThere ? null : lookPlace);
  if (document.activeElement !== box) box.focus({ preventScroll: true });
  if (!wanted || !isInText(wanted.commonAncestorContainer)) return;
  getSelection().removeAllRanges();
  getSelection().addRange(wanted);
}

function changeLook(command, value = null) {
  backToText();
  document.execCommand(command, false, value);
  drawLook();
}

const asHtmlText = (text) => { const box = quietPage.createElement('i'); box.textContent = text; return box.innerHTML.replace(/"/g, '&quot;'); };
const placeHtml = (html) => changeLook('insertHTML', html);

// --- What the tools do -------------------------------------------------------------------------

const partAround = (selector) => {
  const node = getSelection().anchorNode;
  const found = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(selector);
  return found && found !== lettersBox() && isInText(found) ? found : null;
};
const quoteHere = () => partAround('blockquote:not([style*="margin"])');

function turnQuote() {
  backToText();
  changeLook(...(quoteHere() ? ['outdent'] : ['formatBlock', 'blockquote']));
}

// The lines of the selection, from the inside: a list as a whole.
function turnLines(side) {
  backToText();
  const range = () => getSelection().getRangeAt(0);
  const inFront = () => [...lettersBox().querySelectorAll(LOOK_LINES)].filter((line) => range().intersectsNode(line));
  if (!inFront().length) document.execCommand('formatBlock', false, 'div');
  const lines = inFront();
  for (const line of lines) if (!lines.some((other) => other !== line && line.contains(other)) || line.matches('ul, ol')) line.style.direction = side;
  keepLetter();
  drawLook();
}

function placePictures({ pictures = [], error } = {}) {
  if (pictures.length) placeHtml(pictures.map((id) => `<img data-picture="${id}">`).join(' '));
  fillPictures();
  return { error };
}

function placeTable(rows, columns) {
  const before = new Set(lettersBox().querySelectorAll('table'));
  const row = `<tr>${`<td width="${LOOK_TABLE.width}"><br></td>`.repeat(columns)}</tr>`;
  placeHtml(`<table><tbody>${row.repeat(rows)}</tbody></table><div><br></div>`);
  const table = [...lettersBox().querySelectorAll('table')].find((one) => !before.has(one));
  if (table) getSelection().setPosition(table.querySelector('td'), 0);
}

// Tab goes to the next cell of a table, and after the last one it makes a new row.
function nextCell(back) {
  const cell = partAround('td');
  const cells = [...cell.closest('table').querySelectorAll('td')];
  const next = cells[cells.indexOf(cell) + (back ? -1 : 1)];
  if (next) getSelection().setPosition(next, 0);
  else if (!back) {
    const row = cell.closest('tr').cloneNode(true);
    for (const one of row.cells) one.innerHTML = '<br>';
    cell.closest('tr').after(row);
    getSelection().setPosition(row.cells[0], 0);
    keepLetter();
  }
}

// --- Links ---------------------------------------------------------------------------------------

// Returns nothing if it is no address for the browser or the mail program.
function linkAddress(text) {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return '';
  const whole = /^[a-z][a-z\d+.-]*:/i.test(typed) && !/^[^:/]+:\d+(?:\/|$)/.test(typed) ? typed : /^[^@/]+@[^@/]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`;
  if (!URL.canParse(whole)) return '';
  const { protocol, hostname, href } = new URL(whole);
  if (protocol === 'mailto:') return /^mailto:[^@]+@[^@]+\.[^@]+$/.test(href) ? href : '';
  return ['https:', 'http:'].includes(protocol) && (hostname.includes('.') || hostname === 'localhost') ? href : '';
}

function openLink() {
  backToText();
  const link = partAround('a[href]');
  if (link) getSelection().selectAllChildren(link);
  linkPlace = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
  const text = getSelection().toString();
  $('link-text').value = text.replace(/\s+/g, ' ');
  $('link-text').dataset.before = $('link-text').value;
  $('link-address').value = link?.getAttribute('href').replace(/^mailto:/, '') ?? (linkAddress(text) && /[.@]/.test(text) ? text.trim() : '');
  $('link-remove').hidden = !link;
  put($('link-problem'), '');
}

$('pop-link').addEventListener('submit', (event) => {
  event.preventDefault();
  const address = linkAddress($('link-address').value);
  if (!address) {
    put($('link-problem'), 'This is not an address of a page or a person.');
    $('link-address').focus();
    return;
  }
  const text = $('link-text').value.trim();
  const isSame = $('link-text').value === $('link-text').dataset.before && linkPlace && !linkPlace.collapsed;
  $('pop-link').hidePopover();
  backToText(linkPlace);
  if (isSame) changeLook('createLink', address);
  else placeHtml(`<a href="${asHtmlText(address)}">${asHtmlText(text || $('link-address').value.trim())}</a>`);
});
$('link-remove').addEventListener('click', () => {
  $('pop-link').hidePopover();
  backToText(linkPlace);
  changeLook('unlink');
});

// --- The tools -------------------------------------------------------------------------------------

const toolButton = (id) => $('letter-tools').querySelector(`[data-tool="${id}"]`);
const closePops = () => { for (const pop of document.querySelectorAll('.pop:popover-open')) pop.hidePopover(); };

function useTool(tool) {
  if (tool.command) { closePops(); changeLook(tool.command); return; }
  if (tool.act) { closePops(); tool.act(); return; }
  const pop = $(tool.pop);
  const isOpen = pop.matches(':popover-open') && (tool.pop !== 'pop-colors' || lookColor === tool.id);
  closePops();
  if (isOpen) return;
  if (tool.pop === 'pop-link') openLink();
  if (tool.pop === 'pop-colors') {
    lookColor = tool.id;
    pop.setAttribute('aria-label', tool.name);
    pop.querySelector('.none').hidden = tool.id === 'ink';
  }
  pop.showPopover({ source: toolButton(tool.id) });
  if (tool.pop === 'pop-link') $($('link-text').value ? 'link-address' : 'link-text').focus();
}

function makeTool(tool) {
  if (tool.choices) {
    const select = document.createElement('select');
    select.append(new Option('', '', true), ...tool.choices.map(([value, text]) => new Option(text, value)));
    select.options[0].hidden = true;
    select.title = tool.name;
    select.setAttribute('aria-label', tool.name);
    select.addEventListener('change', () => { if (select.value) changeLook(tool.command, select.value); });
    return select;
  }
  const button = $('letter-tool').content.firstElementChild.cloneNode(true);
  button.title = tool.hint ? `${tool.name} (${tool.hint})` : tool.name;
  button.setAttribute('aria-label', tool.name);
  button.querySelector('path').setAttribute('d', tool.icon);
  if (tool.bar) {
    const bar = button.querySelector('path').cloneNode();
    bar.setAttribute('d', 'M4 17h12');
    bar.classList.add('ink');
    button.querySelector('svg').append(bar);
  }
  if (tool.pop) button.setAttribute('aria-haspopup', 'true');
  button.addEventListener('click', () => useTool(tool));
  return button;
}

for (const tool of LOOK_TOOLS) {
  const element = makeTool(tool);
  element.dataset.tool = tool.id;
  element.tabIndex = tool.id === 'undo' ? 0 : -1; // Tab goes past them in one step, the arrows go from one to the next
  if (tool.group) $('letter-tools').append(document.createElement('i')); // a line between two groups
  $('letter-tools').append(element);
}
for (const tool of ALIGN_TOOLS) $('pop-align').append(makeTool(tool));

const noColor = document.createElement('button');
Object.assign(noColor, { type: 'button', className: 'none outline', textContent: 'No highlight' });
noColor.dataset.color = 'transparent';
$('pop-colors').append(noColor, ...LOOK_COLORS.map(([name, color]) => {
  const button = document.createElement('button');
  Object.assign(button, { type: 'button', title: name, ariaLabel: name });
  button.style.backgroundColor = color;
  button.dataset.color = color;
  return button;
}));
$('pop-colors').addEventListener('click', ({ target }) => {
  const { color } = target.dataset;
  if (!color) return;
  closePops();
  changeLook(lookColor === 'ink' ? 'foreColor' : 'hiliteColor', color);
});

const tableGrid = $('pop-table').querySelector('div');
for (let i = 0; i < LOOK_TABLE.rows * LOOK_TABLE.columns; i += 1) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.row = Math.floor(i / LOOK_TABLE.columns) + 1;
  button.dataset.column = (i % LOOK_TABLE.columns) + 1;
  button.ariaLabel = `${button.dataset.row} rows, ${button.dataset.column} columns`;
  tableGrid.append(button);
}
function markTable({ target }) {
  const { row = 0, column = 0 } = target.dataset;
  for (const one of tableGrid.children) one.classList.toggle('in', Number(one.dataset.row) <= row && Number(one.dataset.column) <= column);
  put($('pop-table').querySelector('p'), row ? `${row} × ${column}` : 'Rows × columns');
}
for (const event of ['mouseover', 'focusin']) tableGrid.addEventListener(event, markTable);
$('pop-table').addEventListener('beforetoggle', () => markTable({ target: tableGrid }));
tableGrid.addEventListener('click', ({ target }) => {
  if (!target.dataset.row) return;
  closePops();
  placeTable(Number(target.dataset.row), Number(target.dataset.column));
});

// The text stays selected while a tool is used.
for (const box of [$('letter-tools'), $('pop-align'), $('pop-colors'), $('pop-table')]) {
  box.addEventListener('mousedown', (event) => { if (!event.target.closest('select')) event.preventDefault(); });
  box.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ...(box === $('letter-tools') ? {} : { ArrowDown: box.dataset.wide ?? 1, ArrowUp: -(box.dataset.wide ?? 1) }) }[event.key];
    if (!step || event.altKey) return;
    event.preventDefault();
    const all = [...box.querySelectorAll('button, select')].filter((one) => !one.hidden);
    all[(all.indexOf(document.activeElement) + Number(step) + all.length) % all.length].focus();
  });
}
$('pop-colors').dataset.wide = 8;
$('pop-table').dataset.wide = LOOK_TABLE.columns;
// Opened with the keyboard, the keyboard goes on in it.
for (const pop of document.querySelectorAll('.pop')) {
  pop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation(); // only this closes, not the email
    pop.hidePopover();
    backToText(pop.id === 'pop-link' ? linkPlace : lookPlace);
  });
  pop.addEventListener('toggle', ({ newState }) => {
    if (newState === 'open' && document.activeElement?.closest('#letter-tools')) pop.querySelector('button:not([hidden]), input')?.focus();
    for (const { id, pop: own } of LOOK_TOOLS) if (own === pop.id) toolButton(id).setAttribute('aria-expanded', String(newState === 'open' && (own !== 'pop-colors' || id === lookColor)));
  });
}

// Shows what the text has where the user is.
function drawLook() {
  if (!getSelection().rangeCount || !isInText(getSelection().anchorNode)) return;
  for (const { id, command, state, choices } of LOOK_TOOLS) {
    if (state) toolButton(id).setAttribute('aria-pressed', String(document.queryCommandState(command)));
    if (!choices) continue;
    const value = String(document.queryCommandValue(command)).split(',')[0].replace(/["']/g, '').toLowerCase();
    toolButton(id).value = choices.find(([one]) => one.toLowerCase() === value)?.[0] ?? '';
  }
  toolButton('quote').setAttribute('aria-pressed', String(Boolean(quoteHere())));
  const line = partAround(LOOK_LINES);
  const side = line && getComputedStyle(line).direction;
  for (const one of ['ltr', 'rtl']) toolButton(one).setAttribute('aria-pressed', String(side === one));
  const ink = partAround('font[color], [style*="color"]') && String(document.queryCommandValue('foreColor'));
  toolButton('ink').querySelector('.ink').style.stroke = ink || '';
}

document.addEventListener('selectionchange', () => {
  const now = getSelection();
  if (!now.rangeCount || !isInText(now.anchorNode)) return;
  lookPlace = now.getRangeAt(0).cloneRange();
  drawLook();
});

// --- Keys, and what comes from outside ----------------------------------------------------------------

const TOOL_KEYS = new Map([...LOOK_TOOLS, ...ALIGN_TOOLS].filter(({ keys }) => keys).map((tool) => [tool.keys, tool]));
const textFrame = document.querySelector('.words'); // the box is another one for each email

textFrame.addEventListener('keydown', (event) => {
  const { key, code, ctrlKey, altKey, shiftKey, metaKey, isComposing } = event;
  if (isComposing || altKey || metaKey) return;
  const tool = ctrlKey && TOOL_KEYS.get(`${shiftKey ? 'shift ' : ''}${code}`);
  if (tool) useTool(tool);
  else if (key === 'Tab' && !ctrlKey && partAround('td')) nextCell(shiftKey);
  else if (key === 'Tab' && !ctrlKey && partAround('li')) changeLook(shiftKey ? 'outdent' : 'indent');
  else return;
  event.preventDefault();
});
textFrame.addEventListener('input', directLines);

// Words with a look, plain words, or only pictures, like a screenshot.
function takeIn(data) {
  const pictures = [...data.files].filter(({ type }) => type.startsWith('image/'));
  const text = data.getData('text/plain');
  const html = data.getData('text/html');
  if (pictures.length && !text) {
    tryMail(async () => placePictures(await app.takeLetterPictures(await Promise.all(pictures.map(async (file) => new Uint8Array(await file.arrayBuffer()))))));
  } else if (html) {
    tryMail(async () => {
      const { html: clean, error } = await app.pasteLetter(html);
      if (clean) placeHtml(oneLine(clean));
      fillPictures();
      return { error };
    });
  } else if (text) changeLook('insertText', text);
}
// A few words from the middle of a line stay in the line where they are pasted.
function oneLine(html) {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const [only, ...more] = body.children;
  return !more.length && only?.matches('div, p') && !only.querySelector(LOOK_LINES) ? only.innerHTML : html;
}

textFrame.addEventListener('paste', (event) => {
  event.preventDefault();
  takeIn(event.clipboardData);
});
let isMoving = false; // the user moves a piece of this text to another place in it
textFrame.addEventListener('dragstart', () => { isMoving = true; });
textFrame.addEventListener('dragend', () => { isMoving = false; });
textFrame.addEventListener('drop', (event) => {
  if (isMoving) return;
  event.preventDefault();
  const place = document.caretPositionFromPoint(event.clientX, event.clientY);
  if (place && isInText(place.offsetNode)) {
    lettersBox().focus();
    getSelection().setPosition(place.offsetNode, place.offset);
    lookPlace = getSelection().getRangeAt(0).cloneRange();
  }
  takeIn(event.dataTransfer);
});
