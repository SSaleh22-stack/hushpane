'use strict';
// "Mark as read": a last question with the accounts that have something unread, the
// progress, and what is still unread at the end. The app itself does the work.

const ticked = new Map(); // account id: ticked or not, while the question is open
const NAMES_AT_MOST = 6; // in the text about what is still unread

const appText = (place) => (isMail(place) ? `${gmails.length} Gmail account${gmails.length === 1 ? '' : 's'}` : place.name === place.appName ? '' : place.appName);
const placeName = (account) => (isMail(account) || account.name === account.appName ? account.name : `${account.name} (${account.appName})`);
const showOnly = (...ids) => {
  for (const id of ['read-about', 'read-warning', 'read-left', 'read-cancel', 'read-start', 'read-stop', 'read-done']) $(id).hidden = !ids.includes(id);
};
function drawReads(list, draw) {
  fill($('reads'), 'read-account', list, (row, item) => {
    const account = places.find(({ id }) => id === item.id) ?? item;
    setLogo(row.querySelector('img'), account.app);
    put(row.querySelector('b'), account.name);
    put(row.querySelector('span small'), appText(account));
    draw(row, item);
  });
}

function askRead(ids) {
  ticked.clear();
  for (const { id } of places.filter(canMark)) ticked.set(id, ids.includes(id));
  if (!ticked.size) return;
  $('read').querySelector('.error').textContent = '';
  drawQuestion();
  $('read').showModal();
}

function drawQuestion() {
  const list = places.filter(canMark);
  const outlook = places.some((place) => isOutlook(place) && hasUnread(place));
  // An account that got something unread while this is open is not chosen by itself.
  const chosen = list.filter(({ id }) => ticked.get(id));
  const apps = [...new Set(list.map((place) => (isMail(place) ? 'Gmail' : place.appName)))];
  const chats = chosen.length ? chosen.some((place) => !isMail(place)) : list.some((place) => !isMail(place));
  const what = !list.some(isMail) ? 'chats' : list.every(isMail) ? 'emails' : 'chats and emails';
  // Nobody sees that an email was read.
  showOnly('read-about', ...(chats ? ['read-warning'] : []), 'read-cancel', 'read-start');
  $('read-note').hidden = false;
  put($('read-title'), list.length > 0 && chosen.length === list.length && !outlook ? 'Mark everything as read?' : 'Mark as read?');
  put($('read-about'), list.length ? `This marks the real ${what} as read in ${new Intl.ListFormat('en-GB').format(apps)}, also on your phone.${outlook ? ' Outlook is not part of this.' : ''}` : 'There is nothing unread any more.');
  put($('read-note'), chats ? 'You may appear online for a moment. Archived chats are left alone.' : 'Nobody else sees this. It marks every unread email in Primary, also older ones. Promotions and the other tabs stay as they are.');
  drawReads(list, (row, account) => {
    delete row.dataset.state;
    row.querySelector('input').hidden = false;
    row.querySelector('input').checked = ticked.get(account.id) === true;
    put(row.querySelector('.far'), account.unread === null ? 'New messages' : unreadText(account));
  });
  $('read-start').disabled = !chosen.length;
}

function stepText({ state, marked, total, left, more }) {
  if (state === 'waiting') return 'Waiting';
  if (state === 'working') return total === null ? 'Looking…' : `${marked} of ${total}`;
  if (state === 'done' && !left.length && !more) return 'Marked as read';
  return total ? `${marked} of ${total} marked` : 'Not marked';
}

const isWhole = ({ state, left, more }) => state === 'done' && !left.length && !more;
function resultTitle({ everything, stopped, steps }) {
  if (stopped) return 'Stopped';
  if (steps.every(isWhole)) return everything ? 'Everything is marked as read' : 'Marked as read';
  const count = steps.reduce((sum, { left }) => sum + left.length, 0);
  if (steps.every(({ id }) => id === 'mail')) return 'Some emails are still unread';
  if (steps.some(({ state, more }) => state === 'failed' || more === 'hidden')) return 'Some chats are still unread';
  if (steps.some(({ more }) => more)) return 'Some chats may still be unread';
  return `Done, except ${count === 1 ? 'one chat' : `${count} chats`}`;
}

// Per account: the names in bold, and what to do about it.
function whatIsLeft({ id, state, left, more }) {
  const where = places.find((account) => account.id === id);
  if (!where) return { id, names: '', text: 'This account is not there any more.' };
  if (isMail(where)) return { id, names: '', text: 'Some emails could not be marked. Check your internet connection, then try again.' };
  const place = placeName(where);
  if (state === 'failed') return { id, names: '', text: `${place} did not answer. Open it to see if it is signed in, then try again.` };
  if (more === 'hidden') return { id, names: '', text: `Some chats in ${place} are still unread, but its chat list does not show them. Open it, choose all chats there, then try again.` };
  if (more && !left.length) return { id, names: '', text: `The chat list of ${place} is very long. Older chats in it may still be unread.` };
  const rest = left.length - NAMES_AT_MOST;
  return {
    id, names: left.slice(0, NAMES_AT_MOST).join(', '),
    text: `${rest > 0 ? ` and ${rest} more` : ''} in ${place} ${left.length === 1 ? 'is still unread. Open it to read it.' : 'are still unread. Open them to read them.'}`,
  };
}

function drawProgress(reading) {
  const { done, stopped, steps } = reading;
  showOnly(...(done ? ['read-left', 'read-done'] : ['read-stop']));
  put($('read-title'), done ? resultTitle(reading) : 'Marking as read');
  put($('read-note'), done ? (stopped ? 'What was already marked stays marked.' : '')
    : 'Locking the app also stops it. What is already marked stays marked.');
  $('read-note').hidden = done && !stopped;
  $('read-stop').disabled = stopped;
  drawReads(steps, (row, step) => {
    row.dataset.state = step.state === 'done' && !isWhole(step) ? 'part' : step.state;
    row.querySelector('input').hidden = true;
    put(row.querySelector('.far'), stepText(step));
  });
  fill($('read-left'), 'left', done ? steps.filter(({ state, left, more }) => state === 'failed' || left.length || more).map(whatIsLeft) : [], (note, { names, text }) => {
    put(note.querySelector('b'), names);
    put(note.querySelector('span'), text);
  });
}

let busyReading = false; // the window shows progress or a result, not the question
function renderRead({ reading }) {
  const dialog = $('read');
  if (reading) {
    drawProgress(reading);
    if (!dialog.open) dialog.showModal();
    if (!busyReading) (reading.done ? $('read-done') : $('read-stop')).focus();
    else if (reading.done && !dialog.contains(document.activeElement)) $('read-done').focus();
  } else if (busyReading) {
    dialog.close();
    $('reads').replaceChildren(); // so no names stay behind
    $('read-left').replaceChildren();
  } else if (dialog.open) drawQuestion();
  busyReading = Boolean(reading);
}

$('read-all').addEventListener('click', () => askRead(places.map(({ id }) => id)));
$('columns').addEventListener('click', (event) => {
  const button = event.target.closest('[data-read]');
  if (button) askRead([button.dataset.read]);
});
$('reads').addEventListener('change', (event) => {
  ticked.set(event.target.closest('[data-item]').dataset.item, event.target.checked);
  drawQuestion();
});
$('read-cancel').addEventListener('click', () => $('read').close());
$('read-stop').addEventListener('click', () => app.stopRead());
$('read-done').addEventListener('click', () => app.closeRead());
// The Escape key closes the question and the result, but not the progress.
$('read').addEventListener('cancel', (event) => {
  if (!busyReading) return;
  event.preventDefault();
  if (!$('read-done').hidden) app.closeRead();
});
$('read-start').addEventListener('click', async () => {
  const error = $('read').querySelector('.error');
  $('read-start').disabled = true;
  error.textContent = '';
  try {
    const result = await app.markRead(places.filter((account) => canMark(account) && ticked.get(account.id)).map(({ id }) => id));
    error.textContent = result.error ?? '';
  } catch {
    error.textContent = 'Something went wrong. Please try again.';
  } finally {
    if (!busyReading) drawQuestion();
  }
});
