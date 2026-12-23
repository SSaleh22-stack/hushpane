'use strict';
// The blur works the "safe" way round: every piece of text and every picture is
// blurred unless the page is explicitly marked clear. It does not depend on
// WhatsApp's generated class names, which change often.

const ON = 'html:not([data-wl-clear])';

// The QR login page has no chats on it, and a blurred QR code cannot be scanned.
const PAGE = `${ON} body:not(:has([data-ref] canvas):not(:has(#pane-side, #main)))`;

const TEXT = [
  'span:not(span span):not([data-icon])',
  'div:not(:has(*))',
  'p', 'h1', 'h2', 'h3', 'h4', 'pre', 'code', 'a', 'strong', 'em',
  'input', 'textarea',
  '[contenteditable="true"]',
  '[dir="auto"]:not(:has([dir="auto"]))',
].join(', ');

const PICTURES = 'img, video, canvas, iframe, svg image, [style*="background-image"]';

// One chat in the list, one message, the open chat's header, or the typing box.
const UNIT = '[role="row"], [role="listitem"], [role="option"], [data-id], header, footer';

module.exports = `
${PAGE} :is(${TEXT}) { filter: blur(calc(7px * var(--wl-strength, 1))) !important; }
${PAGE} :is(${PICTURES}) { filter: blur(calc(16px * var(--wl-strength, 1))) !important; }

${PAGE} :is(${UNIT}):hover :is(${TEXT}, ${PICTURES}),
${PAGE} :is(${TEXT}, ${PICTURES}):hover { filter: none !important; }
`;
