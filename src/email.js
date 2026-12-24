'use strict';
// Takes an email from Google apart: who sent it, what to show, and which files it has. Then
// it makes the page that shows it.

const { cleanHtml, textToHtml } = require('./clean-html');

const MOST_TEXT = 2_000_000; // characters
const MOST_PICTURES = 20;
const MOST_BYTES = 15_000_000; // of the pictures in one email
const MOST_DEEP = 30;
const MAX_LINE = 300;

function cleanLine(value, most = MAX_LINE) {
  // Some invisible characters turn the text around them, so a name could read differently.
  const text = decodeWords(String(value ?? '').slice(0, 5_000)).replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ');
  return text.replace(/\s+/g, ' ').trim().slice(0, most).trim();
}

function decode(bytes, charset) {
  // This old Japanese one looks like normal text, so it would not be noticed.
  if (!/^iso-2022/i.test(charset)) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* written in another way */ }
  }
  try { return new TextDecoder(charset || 'windows-1252').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

// "=?utf-8?B?...?=": how names in other alphabets travel in an email.
function decodeWords(text) {
  return text.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([\w-]{1,40})(?:\*[\w-]{0,20})?\?([bq])\?([^?\s]*)\?=/gi, (_, charset, kind, content) => {
    const bytes = kind.toLowerCase() === 'b' ? Buffer.from(content, 'base64')
      : Buffer.from(content.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (__, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
    return decode(bytes, charset);
  });
}

// "Rami Haddad" <rami@example.com>
function readFrom(value) {
  const line = String(value ?? '').slice(0, 5_000);
  const [open, close] = [line.lastIndexOf('<'), line.lastIndexOf('>')];
  const address = cleanLine(open >= 0 && close > open ? line.slice(open + 1, close) : line, 120);
  const name = open > 0 ? cleanLine(line.slice(0, open).replace(/\\(.)/g, '$1'), 120).replace(/^"(.*)"$/, '$1').trim() : '';
  return { from: name || address || 'Unknown sender', address: name ? address : '' };
}

const headerOf = (part, name) => String(part.headers?.find((one) => one.name?.toLowerCase() === name)?.value ?? '');
const charsetOf = (part) => /charset\s*=\s*"?([\w.:-]{1,40})/i.exec(headerOf(part, 'content-type'))?.[1] ?? '';

// Returns { shown, files, pictures }: the parts with text, the files, and the pictures that
// the text can show, by their content ID.
function sort(part, deep = 0) {
  const result = { shown: [], files: [], pictures: new Map() };
  if (deep > MOST_DEEP) return result;
  const type = String(part.mimeType ?? '').toLowerCase();
  const name = cleanLine(part.filename);
  const attached = /^\s*attachment/i.test(headerOf(part, 'content-disposition'));

  if (type.startsWith('multipart/')) {
    const inside = (part.parts ?? []).map((one) => sort(one, deep + 1));
    for (const { files, pictures } of inside) {
      result.files.push(...files);
      for (const [id, picture] of pictures) result.pictures.set(id, picture);
    }
    // The same text in more than one form, the best one last.
    const withText = inside.filter(({ shown }) => shown.length);
    const best = withText.findLast(({ shown }) => shown.some(({ kind }) => kind === 'html')) ?? withText.at(-1);
    result.shown = type === 'multipart/alternative' ? best?.shown ?? [] : inside.flatMap(({ shown }) => shown);
    return result;
  }
  const id = /<?([^<>\s]+)>?/.exec(headerOf(part, 'content-id'))?.[1];
  if (/^image\/(?:png|jpe?g|gif|webp|bmp)$/.test(type) && id) result.pictures.set(id, { part, type, name, attached });
  else if (['text/html', 'text/plain'].includes(type) && !name && !attached) result.shown.push({ kind: type === 'text/html' ? 'html' : 'text', part });
  else if (name) result.files.push(fileOf(name, part));
  else if (type === 'message/rfc822') result.files.push(fileOf('Attached email.eml', part));
  return result;
}

// here: Google can give its content.
const fileOf = (name, part) => ({ name, size: Number(part.body?.size) || 0, here: Boolean(part.body?.data || part.body?.attachmentId), part });

// content: fetches a big part that Google did not send along.
const contentOf = async ({ body }, content) => Buffer.from(body?.data ?? (body?.attachmentId ? await content(body.attachmentId) : ''), 'base64url');

// Returns { texts, files, pictures }: ready to make a page of. The files are not loaded yet.
async function readEmail(payload, content) {
  const { shown, files, pictures } = sort(payload);
  const load = (part) => contentOf(part, content);
  const texts = [];
  for (const { kind, part } of shown) texts.push({ kind, source: decode(await load(part), charsetOf(part)).slice(0, MOST_TEXT) });

  const wanted = new Set(texts.flatMap(({ kind, source }) => (kind === 'html' ? [...source.matchAll(/cid:([^"'\s>)]{1,300})/gi)].map(([, id]) => idOf(id)) : [])));
  const found = new Map();
  let bytes = 0;
  for (const [id, { part, type, name }] of pictures) {
    const size = Number(part.body?.size) || 0;
    if (wanted.has(id) && found.size < MOST_PICTURES && bytes + size <= MOST_BYTES) {
      bytes += size;
      found.set(id, `data:${type};base64,${(await load(part)).toString('base64')}`);
    } else if (name) files.push(fileOf(name, part));
  }
  return { texts, files, pictures: found };
}
function idOf(text) { try { return decodeURIComponent(text); } catch { return text; } }

// How strong the blur is, like in shell.css.
const BLUR = { light: '5.5px', normal: '6px', strong: '10px' };
const FONT = 'font: 16px/1.6 "Segoe UI Variable Text", "Segoe UI", sans-serif;';

// In a layer that comes first, "!important" also wins from everything the email says itself.
// The layer has no name, so the email cannot add to it. What is not inside the body, or
// would undo its blur, is taken away.
const PLAIN = ['animation: none', 'transition: none', 'transform: none', 'translate: none', 'scale: none', 'rotate: none', 'zoom: 1', 'backdrop-filter: none', 'mask: none', 'mix-blend-mode: normal'];
const blurStyle = (strength, paper) => {
  const rule = (selector, lines) => `${selector} { ${lines.map((line) => `${line} !important;`).join(' ')} }`;
  return `@layer { ${[
    rule('html', ['display: block', 'content: normal', 'filter: none', 'border: 0', 'outline: 0', 'box-shadow: none', 'scroll-marker-group: none', `background: ${paper}`, ...PLAIN]),
    ...['html::before', 'html::after', 'html::marker', 'html::scroll-button(*)', 'html::scroll-marker', 'html::scroll-marker-group'].map((part) => rule(part, ['content: none', 'display: none'])),
    rule('body', ['display: block', ...PLAIN]),
    rule('html:not(:hover) > body', [`filter: blur(${BLUR[strength] ?? BLUR.normal})`]),
  ].join(' ')} }`;
};

// far: show the pictures that come from the internet. blur: how strong, or nothing.
// Returns { html, far }. far: there are pictures from the internet in the email.
function pageOf({ texts, pictures }, { far = false, blur = null } = {}) {
  const own = (id) => pictures.get(idOf(id));
  const parts = texts.map(({ kind, source }) => (kind === 'html' ? cleanHtml(source, { far, own }) : { html: `<div class="hushpane-text">${textToHtml(source)}</div>`, far: false }));
  const designed = texts.some(({ kind }) => kind === 'html');
  const empty = '<p class="hushpane-text">This email has no text.</p>';
  // Senders choose colours for white paper, so such an email stays light in the dark theme.
  const paper = designed ? '#ffffff' : 'light-dark(#ffffff, #1c242c)';
  const look = designed
    ? `:root { color-scheme: light; } body { margin: 0; padding: 4px 2px 24px; color: #16212e; background: ${paper}; ${FONT} overflow-wrap: break-word; }
      @media (prefers-color-scheme: dark) { body { padding: 16px 16px 24px; } }`
    : `:root { color-scheme: light dark; } body { margin: 0; padding: 4px 2px 24px; color: light-dark(#16212e, #e7ecf1); background: ${paper}; ${FONT} overflow-wrap: anywhere; }
      a { color: light-dark(#2a6fb0, #7db7ea); }`;
  return {
    html: `<!doctype html><html><head><meta charset="utf-8"><title>Email</title><base target="_blank">
      <style>${blur ? blurStyle(blur, paper) : ''}</style><style>${look} img { max-width: 100%; } .hushpane-text { max-width: 680px; margin: 0; white-space: pre-wrap; }</style></head>
      <body><div dir="auto">${parts.map(({ html }) => html).join('<hr>') || empty}</div></body></html>`,
    far: parts.some((part) => part.far),
  };
}

// What the page may do: nothing but show itself, and open links in a new window, which the
// app then hands to the normal browser.
const rulesFor = ({ far = false } = {}) => ({
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src data:${far ? ' https: http:' : ''}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-popups`,
  'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
});

module.exports = { cleanLine, contentOf, pageOf, readEmail, readFrom, rulesFor };
