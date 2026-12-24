'use strict';
// "Send to several chats": choose chats and write, a last question, and the progress.
// The app itself does the sending; this page only shows how far it is.

const order = $('order');
const { text: words, pause } = order.elements;
const MOST = 20;
const manyChats = new ChatList(order, { most: MOST, notReady: 'then come back', changed: () => drawOrder() });

function timeFor(count) {
  const seconds = (count - 1) * pause.valueAsNumber;
  return seconds < 90 ? `about ${seconds} seconds` : `about ${Math.round(seconds / 60)} minutes`;
}

function drawOrder() {
  const count = manyChats.picked.size;
  put($('order-note'), !count ? `Choose up to ${MOST} chats`
    : `${some(count)} chosen${count === 1 ? '' : pause.validity.valid ? `, ${timeFor(count)}` : ''}${count >= MOST ? ', the most at once' : ''}`);
  $('ask').disabled = !count || !words.value.trim();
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
function renderSend({ sending, current, fileWaiting }, opened) {
  if (current !== 'send') {
    manyChats.forget();
    return;
  }
  $('send-file').hidden = !fileWaiting;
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
  if (opened) manyChats.open();
  else manyChats.update();
}

const focusSend = () => (order.hidden ? $('send').querySelector('.top button:not([hidden])') : manyChats.search).focus();

$('open-send').addEventListener('click', () => app.openSend());
for (const id of ['send-back', 'send-done']) $(id).addEventListener('click', () => app.show('home'));
$('send-stop').addEventListener('click', () => app.stopSend());
for (const field of [words, pause]) field.addEventListener('input', drawOrder);

order.addEventListener('submit', (event) => {
  event.preventDefault();
  const names = [...manyChats.picked].map((id) => manyChats.nameOf(id));
  const chosen = accounts.find(({ id }) => id === manyChats.account);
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
    const result = await app.send({ account: manyChats.account, chats: [...manyChats.picked], text: words.value, pause: pause.valueAsNumber });
    error.textContent = result.error ?? '';
  } catch {
    error.textContent = 'Something went wrong. Please try again.';
  } finally {
    $('confirm-send').disabled = false;
  }
});
