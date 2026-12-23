'use strict';
// Telegram puts text next to other elements in the same box, so a blur on the smallest
// boxes would miss some of it. Here every letter on the page is replaced by its own soft
// shadow, and only the parts named below are drawn normally. New parts of the page are
// therefore blurred from the start.

const ON = 'html:not([data-wl-clear])';

// The sign-in page has no chats on it, and a blurred QR code cannot be scanned.
const SIGN_IN = '#auth-pages';

// One chat in the list, one message, the open chat's header, the typing box, a menu line or a dialog.
const UNIT = [
  '.chatlist-chat', '.row', '.selector-user', '.bubble', '.bubbles-group-avatar',
  '.topbar', '.chat-input', '.btn-menu-item', '.popup-container',
].join(', ');

const PICTURES = 'img, video, canvas, iframe, svg image, [style*="background-image"]';
// The drawn wallpaper shows nothing private, and a blur gives it dark edges.
const WALLPAPER = 'canvas[class*="_GradientCanvas_"], canvas[class*="_Blend_"]';
const FIELDS = 'input, textarea, [contenteditable="true"]';
const CLEAR = `${SIGN_IN} *, :is(${UNIT}):hover, :is(${UNIT}):hover *, :hover`;

// Selected letters are always drawn normally, so blurred text cannot be selected.
// Text in a field always can, so fields get a real blur as well.
module.exports = `
${ON} body, ${ON} body * {
  -webkit-text-fill-color: transparent !important;
  text-shadow: 0 0 calc(14px * var(--wl-strength, 1)) currentcolor !important;
  user-select: none !important;
}

/* .tgico: Telegram draws its icons as letters of its own font. */
${ON} body :is(${SIGN_IN}, .tgico, ${CLEAR}) {
  -webkit-text-fill-color: currentcolor !important;
  text-shadow: none !important;
}
${ON} body :is(.bubble:hover, .bubble:hover *) { user-select: text !important; }

${ON} body :is(${FIELDS}):not(${CLEAR}) { filter: blur(calc(7px * var(--wl-strength, 1))) !important; }
${ON} body :is(${PICTURES}):not(${WALLPAPER}, ${CLEAR}) { filter: blur(calc(16px * var(--wl-strength, 1))) !important; }
`;
