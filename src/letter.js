'use strict';
// Writes an email the way emails travel: who it goes to, its text and its files, as one text
// for Google. Whatever the user or the sender of the answered email typed, it can never add
// a line of its own to the head of the email.

const crypto = require('node:crypto');
const path = require('node:path');
const { domainToASCII } = require('node:url');
const { textToHtml } = require('./clean-html');
const { cleanLine } = require('./email');
const { forEmail } = require('./rich');

const MAX_SUBJECT = 900;
const MOST_BEFORE = 30; // emails of a conversation that an answer names
const MOST_IN_WORD = 45; // bytes, so an encoded word stays below the limit of 75 characters
const LINE = '\r\n';

// The types that programs show at once. For everything else the name says enough.
const TYPES = {
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', ics: 'text/calendar', zip: 'application/zip',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};

// --- Addresses ---------------------------------------------------------------------------

// Cuts at , ; and new lines, but not inside "quotes" or <signs>. Returns where each piece
// starts and ends.
function cut(text) {
  const found = [];
  let start = 0;
  let quoted = false;
  let inside = false;
  for (let i = 0; i < text.length; i += 1) {
    const sign = text[i];
    if (quoted && sign === '\\') { i += 1; continue; }
    if (sign === '"') quoted = !quoted;
    else if (!quoted && (sign === '<' || sign === '>')) inside = sign === '<';
    if (/[\r\n]/.test(sign) || (!quoted && !inside && /[,;]/.test(sign))) {
      found.push([start, i]);
      start = i + 1;
      quoted = false;
      inside = false;
    }
  }
  return [...found, [start, text.length]];
}
const pieces = (text) => cut(text).map(([start, end]) => text.slice(start, end).trim()).filter(Boolean);

// The piece where the user types: { start, end, typed, others }. others: the rest of the text.
function pieceAt(text, caret) {
  const [first, end] = cut(text).findLast(([start]) => start <= caret) ?? [0, text.length];
  const typed = text.slice(first, end).trim();
  const start = end - text.slice(first, end).trimStart().length;
  return { start, end: end + /^[\s,;]*/.exec(text.slice(end))[0].length, typed, others: `${text.slice(0, first)},${text.slice(end)}` };
}

// The address as it travels, or nothing if it is not one.
function addressOf(text) {
  const clean = text.replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '').trim();
  const at = clean.lastIndexOf('@');
  const own = clean.slice(0, at);
  if (at < 1 || own.length > 64 || !/^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*$/.test(own)) return '';
  const domain = domainToASCII(clean.slice(at + 1));
  const good = domain.length <= 253 && /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+(?=[a-z\d-]*[a-z])[a-z\d-]{2,63}$/i.test(domain);
  return good ? `${own}@${domain}` : '';
}

// Rami <rami@example.com>, sara@example.com
// Returns { list, wrong }. list: each { name, address } once. wrong: what is no address.
function readAddresses(text) {
  const list = new Map();
  const wrong = [];
  for (const whole of pieces(String(text ?? ''))) {
    const piece = whole.replace(/\s*\([^()]*\)$/, ''); // rami@example.com (Rami)
    const open = piece.lastIndexOf('<');
    const inSigns = open >= 0 && piece.endsWith('>');
    const address = addressOf(inSigns ? piece.slice(open + 1, -1) : piece);
    const before = inSigns ? piece.slice(0, open) : '';
    const name = cleanLine(before.replace(/\\(.)/g, '$1'), 120).replace(/^"(.*)"$/, '$1').trim();
    // Two people without a comma between them: nobody is left out without a word.
    if (!address || /<[^<>]*@[^<>]*>/.test(before)) wrong.push(cleanLine(whole, 80));
    else if (!list.has(address.toLowerCase())) list.set(address.toLowerCase(), { name, address });
  }
  return { list: [...list.values()], wrong };
}

// For the fields of the window: a name with a comma in it stays one person.
const showAddresses = (list) => list.map(({ name, address }) => (!name ? address
  : `${/[",;<>@\\]/.test(name) ? `"${name.replace(/["\\]/g, '')}"` : name} <${address}>`)).join(', ');

// --- An answer ---------------------------------------------------------------------------

const idsIn = (text) => String(text ?? '').match(/<[\x21-\x3b\x3d\x3f-\x7e]{1,900}>/g) ?? [];

const headerIn = (payload, name) => String(payload?.headers?.find((one) => one.name?.toLowerCase() === name)?.value ?? '').replace(/\r?\n[ \t]+/g, ' ');
const peopleIn = (payload, name) => readAddresses(headerIn(payload, name)).list;

// What an answer needs from the email itself: { id, before, subject, from, to, cc }.
function headOf(payload) {
  const header = (name) => headerIn(payload, name);
  const inHeader = (name) => peopleIn(payload, name);
  const from = inHeader('from');
  const answerHere = inHeader('reply-to');
  const [id = ''] = idsIn(header('message-id'));
  const before = idsIn(header('references'));
  return {
    id, before: [...new Set([...(before.length ? before : idsIn(header('in-reply-to')).slice(0, 1)), ...(id ? [id] : [])])].slice(-MOST_BEFORE),
    subject: cleanLine(header('subject'), MAX_SUBJECT), from: from[0] ?? null,
    answerTo: answerHere.length ? answerHere : from, to: inHeader('to'), cc: inHeader('cc'),
  };
}

// Gmail itself sees no difference between s.ara@gmail.com, sara+shop@gmail.com and sara@gmail.com.
function keyOf(address) {
  const [own, domain] = address.toLowerCase().split('@');
  return /^(?:gmail|googlemail)\.com$/.test(domain) ? `${own.replace(/\+.*$/, '').replace(/\./g, '')}@gmail.com` : `${own}@${domain}`;
}

// Who gets an answer. own: the address of the account. all: also the others who got it.
function answerTo(head, own, all) {
  const isOwn = ({ address }) => keyOf(address) === keyOf(own);
  // An email that the user sent: the answer goes to the same people again.
  const mine = head.from && isOwn(head.from) && head.to.some((one) => !isOwn(one));
  const first = mine ? head.to.filter((one) => !isOwn(one)) : head.answerTo;
  const used = new Set();
  const others = (list) => list.filter((one) => {
    const key = one.address.toLowerCase();
    if (isOwn(one) || used.has(key)) return false;
    used.add(key);
    return true;
  });
  const to = others(first);
  if (all && !mine) to.push(...others(head.to));
  return { to: to.length ? to : first, cc: all ? others(head.cc) : [] };
}

const answerSubject = (subject) => (/^re\s*:/i.test(subject) ? subject : `Re: ${subject}`).trim();

// --- The email -----------------------------------------------------------------------------

const oneLine = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
const isPlain = (text) => /^[\x20-\x7e]*$/.test(text);

// "=?UTF-8?B?...?=": how other alphabets travel in the head of an email. Never cut inside a sign.
function encodeWords(text) {
  const words = [''];
  for (const sign of text.toWellFormed()) {
    if (Buffer.byteLength(words.at(-1) + sign) > MOST_IN_WORD) words.push('');
    words[words.length - 1] += sign;
  }
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`).join(`${LINE} `);
}
const headText = (text) => (isPlain(text) && text.length <= 60 && !text.includes('=?') ? text : encodeWords(text));
const person = ({ name, address }) => {
  const clean = oneLine(name);
  if (!clean) return address;
  return `${isPlain(clean) && clean.length <= 60 && !clean.includes('=?') ? `"${clean.replace(/["\\]/g, '\\$&')}"` : encodeWords(clean)} <${address}>`;
};
const people = (list) => list.map(person).join(`,${LINE} `);

const base64 = (bytes) => bytes.toString('base64').replace(/.{76}(?=.)/g, `$&${LINE}`);
const part = (heads, content) => [...heads, '', content].join(LINE);
const textPart = (type, text) => part([`Content-Type: text/${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64'], base64(Buffer.from(text)));

function several(type, parts) {
  const border = `hushpane_${crypto.randomBytes(18).toString('hex')}`;
  return part([`Content-Type: multipart/${type}; boundary="${border}"`], `${parts.map((one) => `--${border}${LINE}${one}${LINE}`).join('')}--${border}--${LINE}`);
}

// filename*0*=UTF-8''...: names of any length and alphabet, in short pieces.
function fileName(name) {
  if (isPlain(name) && name.length <= 60) return `;${LINE} filename="${name}"`;
  const signs = encodeURIComponent(name.toWellFormed()).replace(/['()*!]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`).match(/%..|[^%]/g) ?? [];
  const lines = [''];
  for (const sign of signs) {
    if (lines.at(-1).length + sign.length > 55) lines.push('');
    lines[lines.length - 1] += sign;
  }
  return lines.map((line, i) => `;${LINE} filename*${i}*=${i ? '' : "UTF-8''"}${line}`).join('');
}

function filePart({ name, bytes }) {
  const clean = oneLine(name).replace(/["\\]/g, '_') || 'File';
  const type = TYPES[path.extname(clean).slice(1).toLowerCase()] ?? 'application/octet-stream';
  return part([
    `Content-Type: ${type};${LINE} name="${headText(clean)}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment${fileName(clean)}`,
  ], base64(bytes));
}

const asLines = (text) => String(text ?? '').replace(/\r\n?/g, '\n').toWellFormed().split('\n');
// The direction of each line follows its own alphabet.
const asHtml = (lines) => lines.map((line) => `<div dir="auto">${textToHtml(line) || '<br>'}</div>`).join('');

// The first bytes of a picture tell what it is. Other kinds do not show in every mail program.
function pictureType(bytes) {
  const start = Buffer.from(bytes.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\x89PNG\r\n')) return 'image/png';
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(start)) return 'image/gif';
  return /^RIFF[^]{4}WEBP/.test(start) ? 'image/webp' : '';
}

const picturePart = ({ bytes, type }, id, number) => part([
  `Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', `Content-ID: <${id}>`, `Content-Disposition: inline;${LINE} filename="picture-${number}.${type.slice(6)}"`,
], base64(bytes));

// html: the text with its look, see rich.js. pictures: those in it by their id, each { bytes,
// type }. quote: the answered email below the text, as { intro, text }.
function bodyOf(html, pictures, quote) {
  const mark = crypto.randomBytes(12).toString('hex');
  const idOf = (id) => `picture-${id}.${mark}@hushpane`;
  const own = forEmail(html, (id) => (pictures.has(id) ? `cid:${idOf(id)}` : ''));
  const old = quote ? asLines(quote.text) : [];
  const lines = asLines(own.text);
  const plain = quote ? [...lines, '', quote.intro, ...old.map((line) => (line.startsWith('>') || !line ? `>${line}` : `> ${line}`))] : lines;
  const page = `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 12pt">${own.html.toWellFormed()}</div>${quote ? `
<br><div class="gmail_quote"><div dir="auto">${textToHtml(quote.intro)}</div>
<blockquote class="gmail_quote" style="margin: 0 0 0 .8ex; border-left: 1px solid #cccccc; padding-left: 1ex; white-space: pre-wrap">${asHtml(old)}</blockquote></div>` : ''}`;
  const body = several('alternative', [textPart('plain', plain.join(LINE)), textPart('html', page)]);
  const shown = own.pictures.filter((id) => pictures.has(id));
  return shown.length ? several('related', [body, ...shown.map((id, i) => picturePart(pictures.get(id), idOf(id), i + 1))]) : body;
}

// from: { name, address }. Without a name, Google writes the sender itself. to, cc, bcc: lists
// of { name, address }. before: the emails that this one answers, the last one directly.
// html, pictures and quote: see bodyOf. files: each { name, bytes }. Returns the bytes for Google.
function writeLetter({ from, to = [], cc = [], bcc = [], subject = '', html = '', pictures = new Map(), quote = null, before = [], files = [] }) {
  const body = bodyOf(html, pictures, quote);
  return Buffer.from([
    ...(from?.name ? [`From: ${person(from)}`] : []),
    ...[['To', to], ['Cc', cc], ['Bcc', bcc]].filter(([, list]) => list.length).map(([name, list]) => `${name}: ${people(list)}`),
    `Subject: ${headText(oneLine(subject).slice(0, MAX_SUBJECT))}`,
    ...(before.length ? [`In-Reply-To: ${before.at(-1)}`, `References: ${before.join(`${LINE} `)}`] : []),
    'MIME-Version: 1.0',
    files.length ? several('mixed', [body, ...files.map(filePart)]) : body,
  ].join(LINE));
}

module.exports = { MAX_SUBJECT, answerSubject, answerTo, headOf, peopleIn, pictureType, pieceAt, readAddresses, showAddresses, writeLetter };
