'use strict';
// Writing an email: a new one or an answer. The app keeps what is typed here, so nothing is
// lost when it locks. The text with its tools is in letter-look.js, and the people that show
// while the user types are in letter-people.js. mail.js draws this together with the rest of Mail.

const LETTER_FIELDS = { to: $('letter-to'), cc: $('letter-cc'), bcc: $('letter-bcc'), subject: $('letter-subject') };
const LETTER_TITLES = { new: 'New email', reply: 'Reply', all: 'Reply to all' };
let letterNow = null; // the one in the fields: { id, sending }
let wantsMore = false; // the lines for Cc and Bcc were asked for
let afterDrop = null; // what to write when the other email is discarded, or nothing

function drawLetterFiles(files, sending) {
  $('letter-files').hidden = !files.length;
  fill($('letter-files'), 'letter-file', files.map((file, i) => ({ ...file, id: String(i) })), (box, { name, end, size }) => {
    const [own, last] = box.querySelectorAll('b span');
    put(own, name);
    put(last, end);
    put(box.querySelector('small'), size);
    box.querySelector('button').disabled = sending;
    box.querySelector('button').setAttribute('aria-label', `Take out: ${name}${end}`);
  });
}

function clearLetter() {
  for (const field of Object.values(LETTER_FIELDS)) field.value = '';
  startText('');
  closePops();
  closePeople();
  for (const id of ['link-text', 'link-address']) $(id).value = '';
  for (const id of ['letter-files', 'letter-account', 'letter-title', 'letter-problem']) $(id).replaceChildren();
  wantsMore = false;
  letterNow = null;
}

// letter: nothing, or what the app has of it. Returns whether it is in front.
function drawLetter(letter) {
  const front = Boolean(letter?.shown);
  const before = letterNow;
  put($('write').querySelector('span'), !letter ? 'New email' : letter.sending ? 'Sending…' : 'Go on writing');
  $('write').title = $('write').querySelector('span').textContent;
  $('write').dataset.kept = letter ? 'yes' : '';
  $('letter').hidden = !front;
  if (!front) {
    if (before) clearLetter();
    return false;
  }
  const isNext = before?.id !== letter.id;
  if (isNext) {
    clearLetter();
    // Only now: later, what is typed here is newer than what the app has.
    for (const [name, field] of Object.entries(LETTER_FIELDS)) field.value = letter[name];
    startText(letter.html);
    $('letter-quoted').checked = letter.quoted;
    wantsMore = Boolean(letter.cc || letter.bcc);
  }
  const { id, kind, account, sending, problem, hasQuote, files } = letter;
  letterNow = { id, sending };
  put($('letter-title'), LETTER_TITLES[kind]);
  $('letter-from').hidden = gmails.length < 2;
  if (!$('letter-account').children.length) $('letter-account').replaceChildren(...gmails.map((one) => new Option(one.name, one.id)));
  $('letter-account').value = account;
  $('letter-account').title = gmailOf(account)?.email ?? '';
  for (const field of [...Object.values(LETTER_FIELDS), $('letter-quoted'), $('letter-attach'), $('letter-discard'), $('letter-send')]) field.disabled = sending;
  $('letter-text').contentEditable = String(!sending);
  $('letter-tools').inert = sending;
  $('letter-account').disabled = sending || kind !== 'new'; // an answer comes from the account that got the email
  for (const line of ['letter-cc-line', 'letter-bcc-line']) $(line).hidden = !wantsMore;
  $('letter-more').hidden = wantsMore;
  $('letter-quote').hidden = !hasQuote;
  $('letter-problem').hidden = !problem;
  put($('letter-problem'), problem);
  put($('letter-send'), sending ? 'Sending…' : 'Send');
  drawLetterFiles(files, sending);
  if (isNext) (kind === 'new' && !letter.to ? LETTER_FIELDS.to : $('letter-text')).focus();
  else refreshPeople();
  return true;
}

const keepLetter = () => letterNow && app.keepLetter({
  id: letterNow.id, account: $('letter-account').value, quoted: $('letter-quoted').checked, html: writtenHtml(),
  ...Object.fromEntries(Object.entries(LETTER_FIELDS).map(([name, field]) => [name, field.value])),
});

function askToDrop(next) {
  afterDrop = next;
  put($('drop-letter-title'), next ? 'You are still writing another email' : 'Discard this email?');
  put($('drop-letter-text'), next ? 'You can write one email at a time. If you start a new one, the other one is lost.' : 'What you wrote is lost.');
  put($('drop-letter-keep'), next ? 'Go on with that one' : 'Keep writing');
  put($('drop-letter-sure'), next ? 'Discard it' : 'Discard');
  $('drop-letter').showModal();
  placeBody();
}

const write = (kind) => tryMail(async () => {
  const result = await app.writeMail(kind, false);
  if (result?.unsent) askToDrop(kind);
  return result;
});
async function sendLetter() {
  if (!letterNow || letterNow.sending) return;
  await keepLetter();
  await app.sendLetter();
}

$('write').addEventListener('click', () => { if ($('write').dataset.kept) app.showLetter(); else write('new'); });
$('email-reply').addEventListener('click', () => write('reply'));
$('email-reply-all').addEventListener('click', () => write('all'));

$('letter').addEventListener('input', keepLetter);
$('letter').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !event.ctrlKey || event.isComposing) return;
  event.preventDefault();
  sendLetter();
});
$('letter-back').addEventListener('click', () => app.hideLetter());
$('letter-send').addEventListener('click', sendLetter);
$('letter-attach').addEventListener('click', () => tryMail(() => app.addLetterFiles()));
$('letter-files').addEventListener('click', ({ target }) => {
  const box = target.closest('button')?.closest('[data-item]');
  if (box) app.removeLetterFile(Number(box.dataset.item));
});
$('letter-more').addEventListener('click', () => {
  wantsMore = true;
  for (const line of ['letter-cc-line', 'letter-bcc-line']) $(line).hidden = false;
  $('letter-more').hidden = true;
  LETTER_FIELDS.cc.focus();
});
$('letter-discard').addEventListener('click', async () => { if ((await app.discardLetter(false))?.unsent) askToDrop(null); });

$('drop-letter-keep').addEventListener('click', () => {
  $('drop-letter').close();
  if (afterDrop) app.showLetter();
});
$('drop-letter-sure').addEventListener('click', () => {
  $('drop-letter').close();
  if (afterDrop) app.writeMail(afterDrop, true);
  else app.discardLetter(true);
});
