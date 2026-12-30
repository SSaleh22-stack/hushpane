'use strict';
// Makes the HTML of an email harmless. It goes through the text once, from start to end, and
// writes a new one: only known tags with known attributes get in, and every other "<" becomes
// plain text. So whatever an email contains, nothing else can come out. The page that shows
// it also has no scripts, no network and no way to other pages (see mail-view.js).

const TAGS = new Set(`a abbr address area article aside b bdi bdo big blockquote br caption center cite code col colgroup
  dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main map mark
  ol p pre q rp rt ruby s samp section small span strike strong style sub summary sup table tbody td tfoot th thead time tr
  tt u ul var wbr`.split(/\s+/));
const EMPTY = new Set(['area', 'br', 'col', 'hr', 'img', 'wbr']); // these have no end tag
// Their content is no text for the reader.
const SILENT = new Set(['script', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'template', 'svg', 'math', 'object']);
const PAGE = new Set(['html', 'body']); // become a plain box, so their direction and colour stay
const ATTRIBUTES = new Set(`align alt bgcolor border cellpadding cellspacing class color colspan coords dir face height
  hspace id lang name noshade nowrap reversed role rowspan shape size span start style summary type usemap valign value
  vspace width`.split(/\s+/));
const PICTURE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=\s]*$/i;
const FAR = /^\s*(?:https?:)?\/\//i;
const FAR_IN_STYLE = /url\(\s*(?:["']\s*)?(?:https?:)?\/\/|@import/i;

const NAMES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const plain = (value) => value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|quot|apos|lt|gt|nbsp));?/gi, (_, decimal, hex, name) => {
  if (name) return NAMES[name.toLowerCase()];
  const code = decimal ? Number(decimal) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const quote = (value) => value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escape = (text) => quote(text.replace(/&/g, '&amp;'));

// Only addresses for the normal browser or the mail program.
function link(value) {
  const text = plain(value).trim();
  const address = text.startsWith('//') ? `https:${text}` : text;
  if (!URL.canParse(address)) return '';
  const { protocol, href } = new URL(address);
  return ['https:', 'http:', 'mailto:'].includes(protocol) ? href : '';
}

const NAME = /<(\/?)([a-z][^\s/>]*)/iy;
const ATTRIBUTE = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;

// pictures: { far, own }. far: may pictures come from the internet? own(cid): the address of
// a picture that is in the email itself, or nothing.
// Returns { html, far }. far: the email wants pictures from the internet.
function cleanHtml(source, { far: allowed = false, own = () => '' } = {}) {
  const out = [];
  const lower = source.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()); // of the same length
  const search = new Map(); // where the next end tag of a silent element is
  let far = false;
  let at = 0;

  const endOf = (name) => {
    let end = search.get(name) ?? -2;
    if (end !== -1 && end < at) { end = lower.indexOf(`</${name}`, at); search.set(name, end); }
    return end === -1 ? source.length : end;
  };

  const write = (tag, given) => {
    const name = PAGE.has(tag) ? 'div' : tag;
    const kept = [];
    let style = given.get('style') ?? '';
    if (tag === 'body') {
      for (const [from, to] of [['bgcolor', 'background-color'], ['text', 'color']]) {
        const colour = given.get(from);
        if (colour && /^#?\w{3,20}$/.test(colour)) style = `${to}: ${colour}; ${style}`;
      }
      given.delete('bgcolor');
    }
    if (FAR_IN_STYLE.test(plain(style))) far = true;
    if (style) given.set('style', style);
    for (const [key, value] of given) if (ATTRIBUTES.has(key) || /^aria-[a-z]+$/.test(key)) kept.push([key, quote(value)]);

    const background = given.get('background');
    if (background && FAR.test(plain(background))) {
      far = true;
      if (allowed) kept.push(['background', quote(background)]);
    }
    if (tag === 'img') {
      const wanted = plain(given.get('src') ?? '').trim();
      // Such a small picture only tells the sender that the email was opened.
      if (['width', 'height'].some((side) => /^\s*[0-2](?:px)?\s*$/i.test(given.get(side) ?? ''))) return;
      if (FAR.test(wanted)) far = true;
      const address = /^cid:/i.test(wanted) ? own(wanted.slice(4)) : PICTURE.test(wanted) || (allowed && FAR.test(wanted)) ? wanted : '';
      if (address) kept.push(['src', escape(address)]);
    }
    if (tag === 'a' || tag === 'area') {
      const address = link(given.get('href') ?? '');
      // The real address shows when the mouse is on the link, whatever its text says.
      if (address) kept.push(['href', escape(address)], ['title', escape(address.slice(0, 300))]);
    }
    out.push(`<${name}${kept.map(([key, value]) => ` ${key}="${value}"`).join('')}>`);
  };

  while (at < source.length) {
    const open = source.indexOf('<', at);
    if (open !== at) out.push(source.slice(at, open === -1 ? source.length : open).replace(/>/g, '&gt;'));
    if (open === -1) break;
    at = open;

    if (source.startsWith('<!--', at)) {
      const end = source.indexOf('-->', at + 4);
      if (end === -1) break;
      at = end + 3;
      continue;
    }
    NAME.lastIndex = at;
    const found = NAME.exec(source);
    if (!found) {
      const end = /[!?/]/.test(source[at + 1] ?? '') ? source.indexOf('>', at) : at;
      if (end === at) out.push('&lt;');
      if (end === -1) break;
      at = end + 1;
      continue;
    }

    at = NAME.lastIndex;
    const given = new Map();
    for (;;) {
      ATTRIBUTE.lastIndex = at;
      const next = ATTRIBUTE.exec(source);
      if (!next) break;
      at = ATTRIBUTE.lastIndex;
      const key = next[1].toLowerCase();
      if (!given.has(key)) given.set(key, next[2] ?? next[3] ?? next[4] ?? '');
    }
    const close = source.indexOf('>', at);
    at = close === -1 ? source.length : close + 1;

    const tag = found[2].toLowerCase();
    if (found[1]) {
      if (PAGE.has(tag)) out.push('</div>');
      else if (TAGS.has(tag) && !EMPTY.has(tag) && tag !== 'style') out.push(`</${tag}>`);
    } else if (tag === 'style') {
      const end = endOf(tag);
      const css = source.slice(at, end).replace(/<!--|-->/g, ' ').replace(/</g, ' ');
      if (FAR_IN_STYLE.test(css)) far = true;
      out.push(`<style>${css}</style>`);
      at = end;
    } else if (SILENT.has(tag)) at = endOf(tag);
    else if (TAGS.has(tag) || PAGE.has(tag)) write(tag, given);
  }
  return { html: out.join(''), far };
}

// Plain text as HTML: only its web addresses become links.
function textToHtml(text) {
  return text.split(/(https?:\/\/[^\s<>"']+)/i).map((part, i) => {
    if (i % 2 === 0) return escape(part);
    let end = part.length; // without the full stop of the sentence
    const after = part.includes('(') ? '.,;:!?' : '.,;:!?)]';
    while (after.includes(part[end - 1])) end -= 1;
    const address = part.slice(0, end);
    const href = link(address.replace(/&/g, '&amp;'));
    return href ? `<a href="${escape(href)}" title="${escape(href.slice(0, 300))}">${escape(address)}</a>${escape(part.slice(end))}` : escape(part);
  }).join('');
}

// The other names that HTML has for signs: from 160 to 255, and a few that programs often use.
const SIGNS = new Map([
  ...`nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot
    cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml
    Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig
    agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute
    ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml`.split(/\s+/).map((name, i) => [name, String.fromCharCode(160 + i)]),
  ['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'], ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['hellip', '…'],
  ['bull', '•'], ['euro', '€'], ['trade', '™'], ['zwnj', '\u200c'], ['zwj', '\u200d'], ['lrm', ''], ['rlm', ''], ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '],
]);
const NEW_LINE = /<(?:br|hr|li|p|\/(?:address|article|aside|blockquote|caption|center|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|main|ol|p|pre|section|summary|table|tr|ul))\b[^>]*>/g;

// The words of an email with a design, to quote them in an answer.
function htmlToText(source) {
  const words = cleanHtml(source).html.replace(/<style>[^<]*<\/style>/g, '').replace(/\s+/g, ' ')
    .replace(NEW_LINE, '\n').replace(/<\/t[dh]>/g, ' ').replace(/<[^>]*>/g, '')
    .replace(/&([a-z]+\d*);/gi, (all, name) => SIGNS.get(name) ?? all);
  return plain(words).replace(/\u00a0/g, ' ').split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = { cleanHtml, escape, htmlToText, plain, textToHtml };
