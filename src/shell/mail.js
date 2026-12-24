'use strict';
// The emails of all Gmail accounts: the list, the head of the open email, and signing in to
// Google. The text of an email is never on this page: the app puts a sealed page of its own
// in the empty box (#email-body), and this page only says where that box is.

let lastPlace; // the last place that the app was told
let connectingTo = null; // the sign-in that the window is about
let mailShown = false;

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

function drawEmails({ emails, older, unread, filter, marking }) {
  const all = [{ id: 'all', name: 'All accounts' }, ...gmails];
  $('mail-filter').hidden = gmails.length < 2;
  fill($('mail-filter'), 'mail-account', all, (label, { id, name }) => {
    label.querySelector('input').value = id;
    label.querySelector('input').checked = id === (filter ?? 'all');
    label.title = name;
    put(label.querySelector('span'), name);
  });
  const chosen = gmails.filter(({ id }) => !filter || id === filter);
  const loading = chosen.some(({ state }) => state === 'loading');
  put($('mail-count'), loading && !emails.length ? 'Loading…' : unread ? `${unread} unread` : 'Nothing unread');
  $('mark-mail-open').disabled = !unread || marking;
  put($('mark-mail-open'), marking ? 'Marking…' : 'Mark all as read');

  fill($('emails'), 'email-row', emails, (row, email) => {
    const time = timeText(email.at);
    row.classList.toggle('unread', email.unread);
    put(row.querySelector('.state'), email.unread ? 'Unread' : '');
    put(row.querySelector('b'), email.from);
    put(row.querySelector('time'), time);
    put(row.querySelector('.subject'), subjectOf(email));
    put(row.querySelector('small'), gmails.length > 1 ? gmailOf(email.account)?.name ?? '' : '');
  });
  $('older').hidden = older !== 'more';
  $('emails-note').hidden = older !== 'end' && emails.length > 0;
  put($('emails-note'), older === 'end' ? 'Older emails are in Gmail.' : loading ? 'Loading your emails…' : chosen.every(({ state }) => state === 'ready') ? 'The inbox is empty.' : 'No emails to show.');
}

function drawEmail(open) {
  $('email-none').hidden = Boolean(open);
  $('email-open').hidden = !open;
  for (const row of $('emails').children) row.setAttribute('aria-pressed', String(row.dataset.item === `${open?.account} ${open?.email}`));
  if (!open) {
    for (const id of ['email-subject', 'email-from', 'email-address', 'email-when', 'email-files']) put($(id), '');
    return;
  }
  put($('email-subject'), subjectOf(open));
  put($('email-from'), open.from);
  put($('email-address'), open.address && `<${open.address}>`);
  put($('email-when'), `to ${gmailOf(open.account)?.name ?? ''}, ${whenText(open.at)}`);
  put($('email-unread'), open.unread ? 'Mark as read' : 'Mark as unread');
  $('email-unread').dataset.unread = open.unread ? '' : 'yes';
  $('email-unread').disabled = open.status !== 'shown';
  $('email-problem').hidden = open.status === 'shown';
  put($('email-problem'), open.status === 'loading' ? 'Loading the email…' : open.problem);
  $('email-pictures').hidden = open.pictures !== 'hidden';
  const { files } = open;
  $('email-files').hidden = !files.length;
  put($('email-files'), files.length ? `${files.length} file${files.length === 1 ? '' : 's'}: ${files.join(', ')}. Open the email in Gmail to save ${files.length === 1 ? 'it' : 'them'}.` : '');
  $('email-body').hidden = open.status !== 'shown';
}

function renderMail(state, front) {
  mailShown = front && Boolean(state.mailbox);
  if (!mailShown) {
    lastPlace = undefined;
    for (const id of ['emails', 'mail-filter', 'mail-notes', 'mark-mail-text']) $(id).replaceChildren(); // so no names stay behind
    drawEmail(null);
    put($('mail-error'), '');
    return;
  }
  drawNotes();
  drawEmails(state.mailbox);
  drawEmail(state.mailbox.open);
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

$('mail-filter').addEventListener('change', ({ target }) => app.chooseMail(target.value === 'all' ? null : target.value));
$('emails').addEventListener('click', (event) => {
  const row = event.target.closest('[data-item]');
  if (row) app.openEmail(...row.dataset.item.split(' '));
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
$('email-gmail').addEventListener('click', () => app.openGmail());
$('email-show').addEventListener('click', () => app.showPictures());

$('mark-mail-open').addEventListener('click', () => {
  const only = gmailOf($('mail-filter').querySelector(':checked')?.value);
  put($('mark-mail-text'), only ? `This marks every unread email in the inbox of ${only.name} as read, also on your phone.`
    : `This marks every unread email in ${gmails.length < 2 ? 'the inbox' : gmails.length === 2 ? 'both inboxes' : `all ${gmails.length} inboxes`} as read, also on your phone.`);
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
