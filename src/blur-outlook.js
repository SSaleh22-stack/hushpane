'use strict';
// Emails can look like anything, and Outlook changes its own class names often. So this works
// like the blur of Telegram, the "safe" way round: every letter on the page is replaced by its
// own soft shadow, also in parts that are new, and only the part under the mouse is drawn
// normally. The sign-in pages are other pages, and there the app does not add this.

const ON = 'html:not([data-wl-clear])';

// One email in the list, one folder, the open email, one entry in the calendar, a menu line,
// a row of buttons or a dialog.
const UNIT = [
  '[data-convid]', '[role="option"]', '[role="treeitem"]', '[role="listitem"]', '[data-calitemid]', '[role="gridcell"]',
  '[data-app-section="MailReadCompose"]', '[data-app-section="Ribbon"]',
  '[role="menuitem"]', '[role="menuitemradio"]', '[role="menuitemcheckbox"]', '[role="toolbar"]', '[role="dialog"]', '[role="search"]',
].join(', ');

const PICTURES = [
  'img, video, canvas, iframe, object, embed, svg image, svg text, [style*="background-image"]',
  '[data-app-section="MailReadCompose"] :is([background], [style*="url("])', // in emails
].join(', ');
const FIELDS = 'input, textarea, [contenteditable="true"]';
// Outlook's older icons are letters of a font of their own.
const ICONS = 'i[data-icon-name], [class*="ms-Icon"]';
const CLEAR = `:is(${UNIT}):hover, :is(${UNIT}):hover *, :hover`;

// Selected letters are always drawn normally, so blurred text cannot be selected.
// Text in a field always can, so fields get a real blur as well.
module.exports = `
${ON} body, ${ON} body * {
  -webkit-text-fill-color: transparent !important;
  text-shadow: 0 0 calc(14px * var(--wl-strength, 1)) currentcolor !important;
  user-select: none !important;
}

${ON} body :is(${ICONS}, ${CLEAR}) {
  -webkit-text-fill-color: currentcolor !important;
  text-shadow: none !important;
}
${ON} body :is([data-app-section="MailReadCompose"]:hover, [data-app-section="MailReadCompose"]:hover *) { user-select: text !important; }

${ON} body :is(${FIELDS}):not(${CLEAR}) { filter: blur(calc(7px * var(--wl-strength, 1))) !important; }
${ON} body :is(${PICTURES}):not(${CLEAR}) { filter: blur(calc(16px * var(--wl-strength, 1))) !important; }
`;
