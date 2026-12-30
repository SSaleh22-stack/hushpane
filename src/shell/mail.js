'use strict';
// The emails of all Gmail accounts, laid out like Gmail: the accounts at the side, the tabs
// with their lists, the head of the open email, and signing in to Google. The text of an
// email is never on this page: the app puts a sealed page of its own in the empty box
// (#email-body), and this page only says where that box is. Writing an email is in letter.js.

let lastPlace; // the last place that the app was told
let connectingTo = null; // the sign-in that the window is about
let mailShown = false;
let lastList = ''; // the tab and account in front, to start a new list at its top
let lastOpen = null; // the email in front of the list
let isWriting = false; // the email that the user writes is in front of both

// Gmail's own tabs after one with everything in the inbox, with drawings of this app.
const MAIL_TABS = {
  all: { name: 'All mails', icon: 'M3 7.5h14v9H3zM3.3 7.9l6.7 4.8 6.7-4.8M5 4h10' },
  primary: { name: 'Primary', icon: 'M3 3.5h14v13H3zM3 11.5h4a3 3 0 0 0 6 0h4' },
  promotions: { name: 'Promotions', icon: 'M3 3h7l7.2 7.2-6.9 6.9L3 10zM6.7 6.7v.01' },
  social: { name: 'Social', icon: 'M7.5 9.4a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM2.5 16.2c0-2.6 2.2-4.2 5-4.2s5 1.6 5 4.2zM12.6 9.2a2.6 2.6 0 0 0 0-5.2M14.6 12.4c1.8.5 2.9 1.9 2.9 3.8' },
  updates: { name: 'Updates', icon: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 9.4v4M10 6.6v.01' },
  forums: { name: 'Forums', icon: 'M3 3.5h10v7H6L3 13.2zM15.4 7.5H17v8.7l-2.7-2.7H8.2' },
};
const countText = ({ unread, many }) => (!unread ? '' : unread > 99 ? '99+' : `${unread}${many ? '+' : ''}`);

function whenText(at) {
  const date = new Date(at);
  const day = timeText(at);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (day === time) return `today at ${time}`;
  if (day === 'Yesterday') return `yesterday at ${time}`;
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year })} at ${time}`;
}

const gmailOf = (id) => gmails.find((account) => account.id === id);
const subjectOf = ({ subject }) => subject || 'No subject';

// Tells the app where the text of the email goes. A window of this page must not be behind it.
function placeBody() {
  const box = $('email-body').getBoundingClientRect();
  const free = mailShown && box.width > 0 && box.height > 0 && !document.querySelector('dialog[open]');
  const place = free ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
  const key = JSON.stringify(place);
  if (key === lastPlace) return;
  lastPlace = key;
  if (mailShown) app.placeMail(place);
}

function drawNotes() {
  const notes = gmails.filter(({ state, problem }) => state === 'signin' || problem);
  fill($('mail-notes'), 'mail-note', notes, (note, { state, name, problem }) => {
    put(note.querySelector('b'), `${name}:`);
    put(note.querySelector('span'), state === 'signin' ? 'Google has ended the sign-in of this account.' : problem);
    put(note.querySelector('button'), state === 'signin' ? 'Sign in again' : 'Try again');
  });
}

// The letter of a sender or an account in a coloured circle, as in Gmail.
const colorOf = (name) => [...name].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 8;
function drawFace(face, name, color = colorOf(name)) {
  put(face, (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '?').toUpperCase());
  face.dataset.color = color;
}

function drawAccounts({ filter }) {
  const all = {
    id: 'all', name: gmails.length > 1 ? 'All inboxes' : 'Inbox',
    unread: gmails.reduce((sum, { unread }) => sum + unread, 0), many: gmails.some(({ many }) => many),
  };
  fill($('mail-filter'), 'mail-account', gmails.length > 1 ? [all, ...gmails] : [all], (label, account) => {
    const { id, name, unread } = account;
    label.querySelector('input').value = id;
    label.querySelector('input').checked = id === (filter ?? 'all');
    label.title = unread ? `${name}, ${emailsText(account)}` : name;
    label.querySelector('svg').toggleAttribute('hidden', id !== 'all');
    label.querySelector('.face').hidden = id === 'all';
    drawFace(label.querySelector('.face'), name, gmails.findIndex((one) => one.id === id) + 1);
    put(label.querySelector('span'), name);
    put(label.querySelector('small'), countText(account));
  });
}

function drawTabs({ tab: front, tabs }) {
  fill($('mail-tabs'), 'mail-tab', tabs, (button, tab) => {
    const { name, icon } = MAIL_TABS[tab.id];
    const more = tab.id !== front && tab.unread > 0;
    button.dataset.tab = tab.id;
    button.setAttribute('aria-selected', String(tab.id === front));
    button.title = more ? `${name}, ${emailsText(tab)}` : name;
    if (!button.querySelector('path').hasAttribute('d')) button.querySelector('path').setAttribute('d', icon);
    put(button.querySelector('span'), name);
    put(button.querySelector('small'), more ? countText(tab) : '');
  });
}

function drawEmails({ emails, older, filter, tab, tabs, loading, marking }) {
  const { name } = MAIL_TABS[tab];
  const { unread, many } = tabs.find(({ id }) => id === tab);
  put($('mail-count'), loading ? 'Loading…' : unread ? `${unread}${many ? '+' : ''} unread` : 'Nothing unread');
  $('mark-mail-open').disabled = !unread || marking;
  put($('mark-mail-open').querySelector('span'), marking ? 'Marking…' : 'Mark all as read');
  $('email-rows').setAttribute('aria-label', name);

  fill($('emails'), 'email-row', emails, (row, email) => {
    row.classList.toggle('unread', email.unread);
    put(row.querySelector('.state'), email.unread ? 'Unread' : '');
    put(row.querySelector('b'), email.from);
    put(row.querySelector('small'), gmails.length > 1 && !filter ? gmailOf(email.account)?.name ?? '' : '');
    put(row.querySelector('.subject'), subjectOf(email));
    put(row.querySelector('.start'), email.start);
    put(row.querySelector('time'), timeText(email.at));
  });
  const list = `${tab} ${filter}`;
  if (list !== lastList) $('email-rows').scrollTop = 0;
  lastList = list;
  const chosen = gmails.filter(({ id }) => !filter || id === filter);
  $('older').hidden = older !== 'more';
  $('emails-note').hidden = older !== 'end' && emails.length > 0;
  put($('emails-note'), older === 'end' ? 'Older emails are in Gmail.' : loading ? 'Loading your emails…'
    : chosen.every(({ state, problem }) => state === 'ready' && !problem) ? `There is nothing in ${name}.` : 'No emails to show.');
}

const KEEP = { save: 'M10 3v9.5M6 8.8l4 4 4-4M3.5 16.5h13', show: 'M2.8 4.5h5l1.7 2h7.7v9.3H2.8z' };
// Each file is a button that opens it, with one beside it that saves it. What cannot be
// opened from here is saved by both.
function drawFiles(files, folder) {
  $('email-files').hidden = !files.length;
  fill($('email-files'), 'email-file', files.map((file, i) => ({ ...file, id: String(i) })), (box, file) => {
    const { name, end, size, here, opens, loading, saved } = file;
    const [use, keep] = box.children;
    const [own, last] = use.querySelectorAll('b span');
    const saves = saved ? `Show in ${saved}` : `Save in ${folder}`;
    put(own, name);
    put(last, end);
    put(use.querySelector('small'), loading ? 'Loading…' : !here ? 'Only in Gmail' : saved ? `Saved in ${saved}` : size);
    use.title = !here ? 'Open the email in Gmail' : opens ? 'Open' : saves;
    use.setAttribute('aria-label', `${use.title}: ${name}${end}`);
    box.setAttribute('aria-busy', String(loading));
    box.dataset.here = here ? 'yes' : '';
    keep.hidden = !here;
    keep.title = saves;
    keep.setAttribute('aria-label', `${saves}: ${name}${end}`);
    keep.querySelector('path').setAttribute('d', KEEP[saved ? 'show' : 'save']);
  });
}

// writing: the user writes an email, which is in front of this.
function drawEmail(open, folder, writing = false) {
  const id = open && `${open.account} ${open.email}`;
  const before = lastOpen;
  lastOpen = id;
  $('email-list').hidden = writing || Boolean(open);
  $('email-open').hidden = writing || !open;
  if (!open) {
    for (const part of ['email-subject', 'email-tab', 'email-from', 'email-address', 'email-to', 'email-when', 'email-face']) put($(part), '');
    $('email-files').replaceChildren();
    // Back in the list, the keyboard goes on where it was.
    if (before && mailShown && !writing) [...$('emails').children].find((row) => row.dataset.item === before)?.focus({ preventScroll: true });
    return;
  }
  put($('email-subject'), subjectOf(open));
  put($('email-tab'), MAIL_TABS[open.tab].name);
  drawFace($('email-face'), open.from);
  put($('email-from'), open.from);
  put($('email-address'), open.address && `<${open.address}>`);
  put($('email-to'), `to ${gmailOf(open.account)?.name ?? ''}`);
  put($('email-when'), whenText(open.at));
  put($('email-unread').querySelector('span'), open.unread ? 'Mark as read' : 'Mark as unread');
  $('email-unread').dataset.unread = open.unread ? '' : 'yes';
  for (const button of ['email-unread', 'email-reply', 'email-reply-all']) $(button).disabled = open.status !== 'shown';
  $('email-reply-all').hidden = !open.others;
  $('email-problem').hidden = open.status === 'shown';
  put($('email-problem'), open.status === 'loading' ? 'Loading the email…' : open.problem);
  $('email-pictures').hidden = open.pictures !== 'hidden';
  drawFiles(open.files, folder);
  $('email-body').hidden = open.status !== 'shown';
  if (id !== before && !writing) $('email-open').focus();
}

function renderMail(state, front) {
  mailShown = front && Boolean(state.mailbox);
  if (!mailShown) {
    lastPlace = undefined;
    lastList = '';
    for (const id of ['emails', 'mail-filter', 'mail-tabs', 'mail-notes', 'mark-mail-text']) $(id).replaceChildren(); // so no names stay behind
    drawEmail(null);
    drawLetter(null);
    isWriting = false;
    for (const id of ['mail-error', 'mail-sent']) put($(id), '');
    return;
  }
  drawNotes();
  drawAccounts(state.mailbox);
  drawTabs(state.mailbox);
  drawEmails(state.mailbox);
  const wasWriting = isWriting;
  isWriting = Boolean(state.mailbox.letter?.shown);
  drawEmail(state.mailbox.open, state.downloads.name, isWriting);
  drawLetter(state.mailbox.letter);
  put($('mail-sent'), state.mailbox.sent ? 'Your email was sent.' : '');
  if (wasWriting && !isWriting) $(state.mailbox.open ? 'email-open' : 'mail').focus();
  placeBody();
}

function renderConnecting({ connecting }) {
  const dialog = $('google');
  if (connecting && !connectingTo) {
    const account = gmailOf(connecting.again);
    put($('google-first'), account ? `Choose the account that is here as ${account.name}.` : 'Choose the Gmail account to add.');
    dialog.showModal();
  } else if (!connecting && dialog.open) dialog.close();
  document.body.classList.toggle('connecting', Boolean(connecting));
  connectingTo = connecting;
  placeBody();
}

// Does something and shows the problem, if there is one.
async function tryMail(action, place = $('mail-error')) {
  put(place, '');
  try {
    put(place, (await action())?.error ?? '');
  } catch {
    put(place, 'Something went wrong. Please try again.');
  }
}

// Also a click on the one that is in front already: it goes back to the list.
$('mail-filter').addEventListener('click', ({ target }) => { if (target.matches('input')) app.chooseMail(target.value === 'all' ? null : target.value); });
$('emails').addEventListener('click', (event) => {
  const row = event.target.closest('[data-item]');
  if (row) app.openEmail(...row.dataset.item.split(' '));
});
$('mail-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-tab]');
  if (tab) app.openMailTab(tab.dataset.tab);
});
$('mail-tabs').addEventListener('keydown', ({ key, target }) => {
  if (key === 'ArrowRight') target.nextElementSibling?.focus();
  if (key === 'ArrowLeft') target.previousElementSibling?.focus();
});
$('mail-look').addEventListener('click', () => {
  $('mail-look').classList.add('turning');
  app.lookMail();
});
$('mail-look').addEventListener('animationend', () => $('mail-look').classList.remove('turning'));
$('email-back').addEventListener('click', () => app.closeEmail());
document.addEventListener('keydown', ({ key, isComposing }) => {
  if (key !== 'Escape' || isComposing || document.querySelector('dialog[open], :popover-open')) return;
  if (isWriting) app.hideLetter();
  else if (lastOpen) app.closeEmail();
});
$('mail-notes').addEventListener('click', (event) => {
  const account = event.target.closest('button') && gmailOf(event.target.closest('[data-item]').dataset.item);
  if (account?.state === 'signin') tryMail(() => app.connectMail('', account.id));
  else if (account) app.lookMail();
});
$('older').addEventListener('click', async () => {
  $('older').disabled = true;
  try { await app.olderMail(); } finally { $('older').disabled = false; }
});
$('email-unread').addEventListener('click', () => tryMail(() => app.markEmail(Boolean($('email-unread').dataset.unread))));
$('email-files').addEventListener('click', ({ target }) => {
  const button = target.closest('button');
  const box = button?.closest('[data-item]');
  if (!box) return;
  if (box.dataset.here) tryMail(() => app.useFile(Number(box.dataset.item), button.matches('.keep')));
  else app.openGmail();
});
$('email-gmail').addEventListener('click', () => app.openGmail());
$('email-show').addEventListener('click', () => app.showPictures());

$('mark-mail-open').addEventListener('click', () => {
  const only = gmailOf($('mail-filter').querySelector(':checked')?.value);
  const { tab } = $('mail-tabs').querySelector('[aria-selected="true"]').dataset;
  const all = tab === 'all';
  const where = only ? ` of ${only.name}` : gmails.length < 2 ? '' : gmails.length === 2 ? ' of both accounts' : ` of all ${gmails.length} accounts`;
  put($('mark-mail-text'), `This marks every unread email in ${all ? 'all tabs' : MAIL_TABS[tab].name}${where} as read, also older ones, and also on your phone.${all ? '' : ' The other tabs stay as they are.'}`);
  $('mark-mail').showModal();
  placeBody();
});
$('mark-mail-cancel').addEventListener('click', () => $('mark-mail').close());
$('mark-mail-start').addEventListener('click', () => {
  $('mark-mail').close();
  tryMail(() => app.markMail());
});

$('google-cancel').addEventListener('click', () => app.cancelConnect());
$('google-again').addEventListener('click', () => app.connectAgain());
$('google').addEventListener('cancel', (event) => {
  event.preventDefault();
  app.cancelConnect();
});
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', placeBody);
new ResizeObserver(placeBody).observe($('email-body'));
window.addEventListener('resize', placeBody);
