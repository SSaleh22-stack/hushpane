'use strict';
// The text of an email that the user writes, with its look. It comes from the window as a piece
// of a web page, and parts of it can be pasted from anywhere. This builds it again from the few
// things that the tools of the window can make, once for the window and once for the email.

const { cleanHtml, escape, plain } = require('./clean-html');

// What stands on lines of its own, and what is inside a line.
const LINES = new Set('div p h1 h2 h3 h4 h5 h6 hr blockquote ul ol li table tbody tr td'.split(' '));
const WORDS = new Set('a b i u s sub sup span br img'.split(' '));
const EMPTY = new Set(['br', 'hr', 'img']);
const SAME = new Map(Object.entries({
  strong: 'b', em: 'i', cite: 'i', var: 'i', strike: 's', del: 's', ins: 'u', font: 'span', mark: 'span', code: 'span', kbd: 'span', samp: 'span', tt: 'span',
  th: 'td', thead: 'tbody', tfoot: 'tbody', pre: 'div', caption: 'div', center: 'div', section: 'div', article: 'div', header: 'div', footer: 'div', main: 'div',
  aside: 'div', address: 'div', figure: 'div', figcaption: 'div', dl: 'div', dt: 'div', dd: 'div', details: 'div', summary: 'div',
}));
const MOST_DEEP = 60;

// --- The look ------------------------------------------------------------------------------

const COLOR = /^(?:#(?:[\da-f]{3}|[\da-f]{6})|[a-z]{3,25}|rgba?\([\d\s.,%/]{5,60}\))$/i;
const SIZES = ['8pt', '10pt', '12pt', '14pt', '18pt', '24pt', '36pt']; // 1 to 7, as the page counts them. Also in letter-look.js
const SIZE_NAMES = ['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];
const STYLES = {
  color: (value) => (COLOR.test(value) ? value : ''),
  'background-color': (value) => (COLOR.test(value) && value !== 'transparent' && !/^rgba\(.*[,/]\s*0\)$/.test(value) ? value : ''),
  'font-family': (value) => (/^[\p{L}\p{N}\s,'"-]{1,200}$/u.test(value) ? value.replace(/"/g, "'") : ''),
  'font-size': (value) => SIZES[SIZE_NAMES.indexOf(value)] ?? (/^\d{1,3}(?:\.\d{1,4})?(?:px|pt|em|rem|%)$/.test(value) ? value : ''),
  'font-weight': (value) => (/^(?:bold|normal|[1-9]00)$/.test(value) ? value : ''),
  'font-style': (value) => (/^(?:italic|normal)$/.test(value) ? value : ''),
  'text-decoration': (value) => (value.match(/\b(?:underline|line-through|none)\b/g) ?? []).join(' '),
  'vertical-align': (value) => (/^(?:sub|super|top|middle|bottom)$/.test(value) ? value : ''),
  'text-align': (value) => (/^(?:left|right|center|justify)$/.test(value) ? value : ''),
  direction: (value) => (/^(?:ltr|rtl)$/.test(value) ? value : ''),
  margin: (value) => (/^(?:-?\d{1,3}(?:\.\d{1,4})?(?:px|pt|em|in|cm)?(?:\s+|$)){1,4}$/.test(value) ? value : ''),
};
const OTHER_NAMES = { background: 'background-color', 'text-decoration-line': 'text-decoration' };
const ONLY_LINES = new Set(['text-align', 'direction', 'margin']);
const ENDS = { 'Courier New': 'monospace', Garamond: 'serif', Georgia: 'serif', 'Times New Roman': 'serif' };

function lookOf(source, tag, given) {
  const look = new Map();
  const add = (name, value) => {
    const good = value && STYLES[name]?.(String(value).trim().toLowerCase() === 'inherit' ? '' : String(value).trim());
    if (good && (LINES.has(tag) || !ONLY_LINES.has(name))) look.set(name, good);
  };
  if (source === 'font') {
    const size = Number(given.get('size'));
    add('font-size', SIZES[size - 1]);
    add('font-family', given.get('face'));
    add('color', given.get('color'));
  }
  if (source === 'center') add('text-align', 'center');
  if (['pre', 'code', 'kbd', 'samp', 'tt'].includes(source)) add('font-family', 'Courier New');
  if (source === 'mark') add('background-color', '#ffff00');
  if (LINES.has(tag)) add('text-align', given.get('align')?.toLowerCase());
  add('background-color', given.get('bgcolor'));
  for (const piece of (given.get('style') ?? '').split(';')) {
    const at = piece.indexOf(':');
    const name = piece.slice(0, at).trim().toLowerCase();
    if (at > 0) add(OTHER_NAMES[name] ?? name, piece.slice(at + 1).replace(/!important/i, ''));
  }
  return look;
}

// --- Reading -------------------------------------------------------------------------------

const isLine = (node) => typeof node !== 'string' && LINES.has(node.tag);
const onLines = (node) => isLine(node) || (typeof node !== 'string' && node.children.some(onLines));

// cleanHtml leaves only whole tags with their values in quotes.
const TOKEN = /<(\/?)([a-z][a-z0-9]*)((?: [a-z-]+="[^"]*")*)>|[^<]+/g;

// Returns the parts of the text: words, and { tag, look, given, children }.
function read(html) {
  const { html: source } = cleanHtml(String(html ?? ''), { own: (id) => `cid:${id}` });
  const root = { tag: 'div', children: [] };
  const open = [root];
  let silent = false;
  let exact = 0; // inside <pre>, where every space and new line counts
  for (const [all, end, name, attributes] of source.matchAll(TOKEN)) {
    const parent = open.at(-1);
    if (name === undefined) {
      if (silent) continue;
      if (!exact) parent.children.push(all);
      else {
        all.replace(/\t/g, '    ').replace(/ (?= )/g, '&nbsp;').split(/\r?\n/).forEach((line, i) => {
          if (i) parent.children.push({ tag: 'br', look: new Map(), given: new Map(), children: [] });
          if (line) parent.children.push(line);
        });
      }
      continue;
    }
    if (name === 'style') { silent = !end; continue; }
    const tag = SAME.get(name) ?? name;
    if (!LINES.has(tag) && !WORDS.has(tag)) continue; // only what is in it stays
    if (end) {
      const at = open.findLastIndex((one) => one.source === name);
      if (at > 0) for (const one of open.splice(at)) if (one.source === 'pre') exact -= 1;
      continue;
    }
    const given = new Map([...attributes.matchAll(/ ([a-z-]+)="([^"]*)"/g)].map(([, key, value]) => [key, plain(value)]));
    const node = { tag, source: name, look: lookOf(name, tag, given), given, children: [] };
    if (tag === 'img' && !/^cid:[\w-]{1,40}$/.test(given.get('src') ?? '')) continue;
    if (!EMPTY.has(tag) && open.length > MOST_DEEP) continue;
    parent.children.push(node);
    if (EMPTY.has(tag)) continue;
    open.push(node);
    if (name === 'pre') exact += 1;
  }
  return intoLines(root.children);
}

// Words that are in no line yet get one.
function intoLines(nodes) {
  const lines = [];
  let words = [];
  const flush = () => {
    if (words.some((node) => typeof node !== 'string' || /[^ \t\r\n\f]/.test(node))) lines.push({ tag: 'div', look: new Map(), given: new Map(), children: words });
    words = [];
  };
  for (const node of nodes) {
    if (onLines(node)) { flush(); lines.push(node); } else words.push(node);
  }
  flush();
  return lines;
}

// --- Plain text ------------------------------------------------------------------------------

// Spaces that a page does not show are left out, those that the user typed stay.
const spaced = (text) => text.replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '').replace(/\u00a0/g, ' ');

function textOf(nodes) {
  const lines = [];
  let line = null; // the one that is still open
  const flush = () => {
    if (line !== null && /[^ \t\r\n\f]/.test(line)) lines.push(spaced(line));
    line = null;
  };
  const within = (children, before = '', first = before) => {
    flush();
    textOf(children).forEach((text, i) => lines.push(i ? before + text : first + text));
  };
  const walk = (node, i, all) => {
    if (typeof node === 'string') { line = (line ?? '') + plain(node.replace(/&nbsp;/g, '\u00a0')); return; }
    const { tag, given, children } = node;
    if (tag === 'br') {
      lines.push(spaced(line ?? ''));
      line = null;
    } else if (tag === 'img') line = `${line ?? ''}[${given.get('alt') || 'Picture'}]`;
    else if (tag === 'hr') { flush(); lines.push('---'); } else if (tag === 'ul' || tag === 'ol') {
      flush();
      let number = Number(given.get('start')) || 1;
      for (const item of children) {
        if (item.tag !== 'li') { if (typeof item !== 'string') within([item], '  '); continue; }
        const sign = tag === 'ol' ? `${number}. ` : '- ';
        number += 1;
        within(item.children, ' '.repeat(sign.length), sign);
      }
    } else if (tag === 'tr') {
      flush();
      lines.push(children.filter((cell) => cell.tag === 'td').map((cell) => textOf(cell.children).join(' ')).join(' | '));
    } else if (tag === 'blockquote' && !isIndent(node)) within(children, '> ');
    else if (LINES.has(tag)) within(children);
    else if (tag === 'a') {
      const start = line ?? '';
      children.forEach(walk);
      const address = (given.get('href') ?? '').replace(/^mailto:/, '');
      const words = (line ?? '').slice(start.length).trim();
      if (address && ![address, address.replace(/\/$/, ''), address.replace(/^https?:\/\/|\/$/g, '')].includes(words)) line = `${line ?? ''} <${address}>`;
    } else children.forEach(walk);
  };
  nodes.forEach(walk);
  flush();
  return lines;
}

// --- Writing ---------------------------------------------------------------------------------

// "Indent more" and a quote are both a blockquote. Only the first one says how far it is moved.
const INDENT = '0 0 0 40px';
const isIndent = ({ tag, look }) => tag === 'blockquote' && look.has('margin');

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
// A line goes in the direction of its first letter.
function directionOf(node) {
  if (typeof node === 'string') {
    const letter = /\p{L}/u.exec(plain(node))?.[0];
    return letter ? (RIGHT_TO_LEFT.test(letter) ? 'rtl' : 'ltr') : '';
  }
  for (const child of node.children) {
    const found = directionOf(child);
    if (found) return found;
  }
  return '';
}

const styleText = (look) => [...look].map(([name, value]) => `${name}: ${value}`).join('; ');
const tagText = (tag, attributes) => `<${tag}${attributes.filter(([, value]) => value).map(([name, value]) => ` ${name}="${escape(String(value))}"`).join('')}>`;

// How the lines look in the email, where there is no style sheet.
function lookInEmail(node, direction) {
  const look = new Map(node.look);
  const start = direction === 'rtl' ? 'right' : 'left';
  if (node.tag === 'blockquote') {
    if (isIndent(node)) return new Map([...look, ['margin', start === 'right' ? '0 40px 0 0' : INDENT]]);
    return new Map([...look, ['margin', start === 'right' ? '0 .8ex 0 0' : '0 0 0 .8ex'], [`border-${start}`, '1px solid #cccccc'], [`padding-${start}`, '1ex']]);
  }
  if (node.tag === 'table') look.set('border-collapse', 'collapse');
  if (node.tag === 'td') for (const [name, value] of [['border', '1px solid #a0a0a0'], ['padding', '4px 8px'], ['vertical-align', look.get('vertical-align') ?? 'top']]) look.set(name, value);
  if (node.tag === 'img') look.set('max-width', '100%');
  const font = look.get('font-family');
  if (font && !font.includes(',')) look.set('font-family', `${/\s/.test(font) ? `'${font.replace(/'/g, '')}'` : font}, ${ENDS[font.replace(/'/g, '')] ?? 'sans-serif'}`);
  return look;
}

// pictureOf(id): the address of a picture in the email. Without it, the text is for the window.
function write(node, pictureOf, around = '') {
  if (typeof node === 'string') return node;
  const { given, children } = node;
  // A paragraph cannot have other lines in it.
  const tag = node.tag === 'p' && children.some(onLines) ? 'div' : node.tag;
  const look = new Map(node.look);
  const attributes = [];
  let direction = around;
  if (LINES.has(tag) && !['li', 'tbody', 'tr', 'hr'].includes(tag)) {
    direction = look.get('direction') || directionOf(node) || (/^(?:ltr|rtl)$/i.exec(given.get('dir') ?? '')?.[0].toLowerCase() ?? '') || around;
    if (direction !== around || !pictureOf) attributes.push(['dir', direction]);
    if (pictureOf) look.delete('direction');
  }
  if (tag === 'img') {
    const id = given.get('src').slice(4);
    const address = pictureOf?.(id);
    if (pictureOf && !address) return '';
    attributes.push(pictureOf ? ['src', address] : ['data-picture', id], ['alt', given.get('alt')]);
  }
  if (tag === 'a') attributes.push(['href', given.get('href')]);
  if (tag === 'ol') attributes.push(['start', /^\d{1,5}$/.exec(given.get('start') ?? '')?.[0]]);
  if (['img', 'table', 'td'].includes(tag)) attributes.push(['width', /^\d{1,4}%?$/.exec(given.get('width') ?? '')?.[0]]);
  if (tag === 'td') for (const name of ['colspan', 'rowspan']) attributes.push([name, /^\d{1,3}$/.exec(given.get(name) ?? '')?.[0]]);
  const style = styleText(pictureOf ? lookInEmail({ ...node, tag, look }, direction) : tag === 'blockquote' && isIndent(node) ? new Map([...look, ['margin', INDENT]]) : look);
  attributes.push(['style', style]);
  if (tag === 'span' && !style) return children.map((child) => write(child, pictureOf, direction)).join('');
  if (EMPTY.has(tag)) return tagText(tag, attributes);
  const inside = children.map((child) => write(child, pictureOf, direction)).join('');
  return `${tagText(tag, attributes)}${inside || (LINES.has(tag) ? '<br>' : '')}</${tag}>`;
}

function picturesIn(nodes, found = new Set()) {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    if (node.tag === 'img') found.add(node.given.get('src').slice(4));
    picturesIn(node.children, found);
  }
  return found;
}

// For the window. A picture of the email is <img data-picture="its id">: the window asks for it.
const forWindow = (html) => read(html).map((node) => write(node, null)).join('');

// For the email: { html, text, pictures }. pictures: the ids of those that are in it.
// pictureOf(id): the address of a picture, or nothing if there is no such one.
function forEmail(html, pictureOf = () => '') {
  const nodes = read(html);
  return { html: nodes.map((node) => write(node, pictureOf)).join('\n'), text: textOf(nodes).join('\n'), pictures: [...picturesIn(nodes)] };
}

module.exports = { forEmail, forWindow };
