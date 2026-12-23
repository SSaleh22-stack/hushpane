'use strict';
// "Send to several chats": choose chats and write, a last question, and the progress.
// The app itself does the sending; this page only shows how far it is.

const order = $('order');
const { account: from, search, text: words, pause } = order.elements;
const MOST = 20;
let chats = []; // of the chosen account
let picked = new Set(); // ids, in the order in which they were chosen
let reading = 0; // counts the lists that were asked for, so an old answer is not used
let wasReady = false; // the chosen account, when its chats were asked for

const some = (count) => `${count} chat${count === 1 ? '' : 's'}`;
const placeOf = (account) => (account.name === account.appName ? account.name : `${account.name}, ${account.appName}`);
const stateOf = (id) => accounts.find((account) => account.id === id)?.state;
const nameOf = (id) => chats.find((chat) => chat.id === id).name;

function timeFor(count) {
  const seconds = (count - 1) * pause.valueAsNumber;
  return seconds < 90 ? `about ${seconds} seconds` : `about ${Math.round(seconds / 60)} minutes`;
}

function drawChats() {
  const looking = search.value.trim().toLocaleLowerCase();
  const found = chats.filter((chat) => chat.name.toLocaleLowerCase().includes(looking));
  fill($('chats'), 'chat', found, (row, chat) => {
    const box = row.querySelector('input');
    box.checked = picked.has(chat.id);
    box.disabled = chat.twin || (picked.size >= MOST && !box.checked);
    put(row.querySelector('.private'), chat.name);
    put(row.querySelector('small'), chat.twin ? 'Two chats have this name' : chat.group ? 'Group' : '');
  });
  if (chats.length) put($('chats-note'), found.length ? '' : 'No chat has this name.');
  drawOrder();
}

function drawOrder() {
  const count = picked.size;
  put($('order-note'), !count ? `Choose up to ${MOST} chats`
    : `${some(count)} chosen${count === 1 ? '' : pause.validity.valid ? `, ${timeFor(count)}` : ''}${count >= MOST ? ', the most at once' : ''}`);
  $('ask').disabled = !count || !words.value.trim();
}

async function readChats() {
  const turn = reading += 1;
  chats = [];
  picked = new Set();
  const state = stateOf(from.value);
  wasReady = state === 'ready';
  put($('chats-note'), wasReady ? 'Reading your chats…' : state === 'loading' ? 'This account is still loading…'
    : 'This account is not ready. Open it to see if it is signed in, then come back.');
  drawChats();
  if (!wasReady) return; // renderSend tries again when it is
  let result;
  try { result = await app.listChats(from.value); } catch { result = { error: 'Something went wrong. Please try again.' }; }
  if (turn !== reading) return;
  chats = result.chats ?? [];
  put($('chats-note'), result.error ?? '');
  drawChats();
}

const WORDS = {
  waiting: 'Waiting', sending: 'Sending…', sent: 'Sent', stopped: 'Not sent, it was stopped', unsure: 'Not sure. Please look at this chat.',
};

function renderProgress({ account, text, steps, done, left }) {
  const over = steps.filter((step) => !['waiting', 'next', 'sending'].includes(step.state)).length;
  const sent = steps.filter((step) => step.state === 'sent').length;
  put($('send-title'), done ? `Sent to ${sent} of ${some(steps.length)}` : `Sending, ${over} of ${steps.length} done`);
  put($('send-note'), done
    ? `From ${placeOf(accounts.find(({ id }) => id === account))}`
    : 'Locking the app also stops it. Messages already sent stay sent.');
  fill($('steps'), 'step', steps, (row, step) => {
    row.dataset.state = step.state;
    put(row.querySelector('.private'), step.name);
    put(row.querySelector('small'), step.note || (step.state === 'next' ? (left ? `Sending in ${left} s` : 'Sending…') : WORDS[step.state]));
  });
  put($('sent-text'), text);
  put($('sent-note'), !done ? 'Before each message, the app checks that the right chat is open.'
    : steps.some((step) => ['failed', 'stopped'].includes(step.state)) ? 'Nothing was sent to the chats marked "Not sent".' : '');
}

// opened: this screen has just come to the front.
function renderSend({ sending, current }, opened) {
  if (current !== 'send') {
    reading += 1;
    if (chats.length) { chats = []; drawChats(); }
    return;
  }
  order.hidden = Boolean(sending);
  $('progress').hidden = !sending;
  $('send-back').hidden = Boolean(sending);
  $('send-stop').hidden = !sending || sending.done;
  $('send-done').hidden = !sending?.done;
  if (sending) {
    $('confirm').close();
    renderProgress(sending);
    return;
  }
  put($('send-title'), 'Send to several chats');
  put($('send-note'), 'Each person gets a normal message from you and does not see the others.');
  if (!opened) {
    if (!wasReady && stateOf(from.value) === 'ready') readChats();
    return;
  }
  wasReady = true; // not yet asked
  from.replaceChildren(...accounts.map((account) => new Option(placeOf(account), account.id)));
  // After the form was emptied, which happens when a screen comes to the front.
  queueMicrotask(() => {
    from.value = (accounts.find((account) => account.state === 'ready') ?? accounts[0]).id;
    readChats();
  });
}

const focusSend = () => (order.hidden ? $('send').querySelector('.top button:not([hidden])') : search).focus();

$('open-send').addEventListener('click', () => app.openSend());
for (const id of ['send-back', 'send-done']) $(id).addEventListener('click', () => app.show('home'));
$('send-stop').addEventListener('click', () => app.stopSend());
from.addEventListener('change', readChats);
search.addEventListener('input', drawChats);
search.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
for (const field of [words, pause]) field.addEventListener('input', drawOrder);
$('chats').addEventListener('change', (event) => {
  const { item } = event.target.closest('[data-item]').dataset;
  if (event.target.checked) picked.add(item);
  else picked.delete(item);
  drawChats();
});

order.addEventListener('submit', (event) => {
  event.preventDefault();
  const names = [...picked].map(nameOf);
  const chosen = accounts.find(({ id }) => id === from.value);
  put($('confirm-title'), `Send this message to ${some(names.length)}?`);
  put($('confirm-names'), names.join(', '));
  put($('confirm-time'), `${names.length > 1 ? `One message every ${pause.valueAsNumber} seconds, ${timeFor(names.length)} in total.` : 'It is sent at once.'} You appear online in this account until it is done.`);
  $('confirm-warning').hidden = chosen.app !== 'whatsapp';
  put($('confirm-send'), `Send to ${some(names.length)}`);
  $('confirm').querySelector('.error').textContent = '';
  $('confirm').showModal();
});
$('confirm-cancel').addEventListener('click', () => $('confirm').close());
$('confirm-send').addEventListener('click', async () => {
  const error = $('confirm').querySelector('.error');
  $('confirm-send').disabled = true;
  try {
    const result = await app.send({ account: from.value, chats: [...picked], text: words.value, pause: pause.valueAsNumber });
    error.textContent = result.error ?? '';
  } catch {
    error.textContent = 'Something went wrong. Please try again.';
  } finally {
    $('confirm-send').disabled = false;
  }
});
