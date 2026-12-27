'use strict';
// The six pages of Settings. Every change is saved at once.

const options = [...document.querySelectorAll('[data-setting]')];
const pageError = document.querySelector('.page > .error');
let page = 'general';
let saving = false;
let leaving = null; // the account in the "Remove" question

function showPage(id) {
  page = id;
  pageError.textContent = '';
  for (const button of $('pages').children) {
    const here = button.dataset.page === id;
    if (here) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    $(button.dataset.page === 'accounts' ? 'accounts-page' : button.dataset.page).hidden = !here;
  }
  $('page').scrollTop = 0;
}

const MOST_ACCOUNTS = 5; // in each app; also in accounts.js
const isFull = (kind) => (kind === 'gmail' && !canMail) || [...accounts, ...gmails, ...outlooks].filter((account) => account.app === kind).length >= MOST_ACCOUNTS;

function renderAccounts() {
  const all = [...accounts, ...gmails, ...outlooks];
  fill($('names'), 'account', all, (row, account) => {
    const name = row.querySelector('input');
    setLogo(row.querySelector('img'), account.app);
    name.setAttribute('aria-label', `Name of this ${account.appName} account`);
    name.title = account.email ?? '';
    if (document.activeElement !== name) name.value = account.name;
    row.querySelector('button').hidden = accounts.includes(account) && accounts.length < 2; // one chat account stays
    row.querySelector('button').setAttribute('aria-label', `Remove ${account.full}`);
  });
  $('open-add').hidden = ['whatsapp', 'telegram', 'gmail', 'outlook'].every(isFull);
  put($('accounts-note'), 'Up to five accounts in each app. The names are only for you. Every WhatsApp, Telegram and Outlook account stays open, so many of them can make a PC slow.');
  fill($('loud'), 'loud-account', all, (row, account) => {
    setLogo(row.querySelector('img'), account.app);
    put(row.querySelector('b'), account.name);
    put(row.querySelector('small'), account.name === account.appName ? '' : account.appName);
    row.querySelector('input').checked = !account.quiet;
  });
}

function checkedText(at) {
  if (!at) return 'Not checked yet.';
  const day = new Date(at).toDateString() === new Date().toDateString() ? 'today at ' : '';
  return `Last checked ${day}${day ? new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : timeText(at)}.`;
}

function renderUpdates({ project, version, status, error, progress, checkedAt, ready }) {
  const working = status === 'downloading' || status === 'installing';
  $('ready-mark').hidden = !ready;
  put($('version'), `Version ${version}`);
  $('project-row').hidden = !project;

  $('update-card').hidden = !ready;
  put($('update-title'), ready ? `Version ${ready.version} is ready` : '');
  fill($('update-notes'), 'update-note', (ready?.notes ?? []).map((text, i) => ({ id: `${i} ${text}`, text })), (item, { text }) => put(item, text));
  $('update-buttons').hidden = working;
  $('update-progress').hidden = !working;
  $('update-progress').querySelector('progress').value = status === 'installing' ? 100 : progress;
  put($('update-progress').querySelector('span'), status === 'installing' ? 'Installing. This can take a minute.' : `Downloading, ${progress}%`);

  $('update-version').hidden = !ready;
  put($('update-version'), `You have version ${version}.`);
  put($('update-error'), error);
  $('update-row').hidden = Boolean(ready);
  put($('update-state'), project && checkedAt && !error ? `You have the newest version, ${version}` : `You have version ${version}`);
  put($('update-checked'), project ? checkedText(checkedAt) : 'Updates will come from GitHub when the project has its page there.');
  $('check-update').hidden = !project;
  $('check-update').disabled = status === 'checking';
  put($('check-update'), status === 'checking' ? 'Checking…' : 'Check now');
  $('daily').hidden = !project;
}

const BLUR_NOTES = {
  auto: 'On while a second screen is connected.',
  off: 'Stays off, also when you connect a screen. The button at the top can still turn it on.',
  on: 'On from the start, also with one screen. If you turn it off at the top, it comes back when you open the app again or connect another screen.',
};

const SOUND_NOTES = {
  own: 'WhatsApp, Telegram and Outlook play their own sounds, and Gmail the one of Windows. Click another one to hear it.',
  other: 'The same sound for all messages and emails. Click it to hear it again.',
};

function renderSettings({ phase, settings, helloAvailable, quickLockTaken, update, downloads }) {
  if (phase !== 'settings') {
    for (const id of ['names', 'loud', 'downloads']) $(id).replaceChildren(); // so no names stay behind
    return;
  }
  renderAccounts();
  renderUpdates(update);
  for (const option of options) {
    const value = settings[option.dataset.setting];
    if (!saving) option.checked = option.type === 'radio' ? option.value === String(value) : value;
    option.disabled = saving || (option.dataset.setting === 'hello' && !helloAvailable && !settings.hello);
  }
  put($('downloads'), downloads.path);
  put($('blur-note'), BLUR_NOTES[settings.blur]);
  put($('sound-note'), SOUND_NOTES[settings.sound] ?? SOUND_NOTES.other);
  put($('quick-note'), quickLockTaken
    ? 'Not working now: another program uses these keys.'
    : 'Locks and minimizes the app from any program.');
  put($('hello-note'), helloAvailable
    ? 'Use your fingerprint, face or PIN. Your password keeps working.'
    : 'First set up Windows Hello in Windows Settings, under Accounts, Sign-in options.');
}

for (const button of $('pages').children) button.addEventListener('click', () => showPage(button.dataset.page));
$('open-settings').addEventListener('click', () => { showPage('general'); app.openSettings(); });
$('update-ready').addEventListener('click', () => { showPage('updates'); app.openSettings(); });
$('close-settings').addEventListener('click', () => app.closeSettings());
$('change').addEventListener('click', () => app.startChange());
$('open-reset').addEventListener('click', () => $('reset').showModal());
for (const [id, action] of [['choose-downloads', () => app.chooseDownloads()], ['open-downloads', () => app.openDownloads()]]) {
  $(id).addEventListener('click', async () => {
    pageError.textContent = '';
    try { pageError.textContent = (await action()).error ?? ''; } catch { pageError.textContent = 'Something went wrong. Please try again.'; }
  });
}
$('open-project').addEventListener('click', () => app.openProject());
$('check-update').addEventListener('click', () => app.checkUpdate());
$('update-now').addEventListener('click', () => app.update());
$('update-later').addEventListener('click', () => app.updateLater());

for (const option of options) {
  option.addEventListener('change', async () => {
    const value = option.type === 'checkbox' ? option.checked : option.dataset.setting === 'awayMinutes' ? Number(option.value) : option.value;
    pageError.textContent = '';
    saving = true;
    for (const other of options) other.disabled = true;
    try {
      const result = await app.set(option.dataset.setting, value);
      if (result.error) pageError.textContent = result.error;
    } catch {
      pageError.textContent = 'Something went wrong. Please try again.';
    } finally {
      saving = false;
      render(await app.get());
      if (shown === 'settings') option.focus();
    }
  });
}

// Also a click on the one that is chosen already, and the arrow keys.
$('sounds').addEventListener('click', ({ target }) => { if (target.matches('input')) playSound(target.value); });
app.onSound(playSound);

const accountOf = (element) => [...accounts, ...gmails, ...outlooks].find(({ id }) => id === element.closest('[data-item]')?.dataset.item);
$('loud').addEventListener('change', (event) => {
  const account = accountOf(event.target);
  if (account) app.quietAccount(account.id, !event.target.checked);
});
$('names').addEventListener('change', async (event) => {
  const account = accountOf(event.target);
  if (!account) return;
  await app.renameAccount(account.id, event.target.value);
  event.target.value = accountOf(event.target)?.name ?? '';
});
$('names').addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches('input')) event.target.blur(); });
$('names').addEventListener('click', (event) => {
  if (!event.target.closest('button')) return;
  leaving = accountOf(event.target);
  put($('remove-name'), leaving.full);
  put($('remove-app'), leaving.appName);
  put($('remove-text'), isMail(leaving) ? 'This signs out only this account and ends Hushpane’s access to it at Google. Your emails stay in Gmail.'
    : isOutlook(leaving) ? 'This signs out only this account, and only on this PC. Your emails stay in Outlook.'
    : 'This signs out only this account. Its chats stay on your phone, and your other accounts stay signed in.');
  $('remove-phone').hidden = isMail(leaving) || isOutlook(leaving);
  $('remove').querySelector('.error').textContent = '';
  $('remove').showModal();
});
$('remove-cancel').addEventListener('click', () => $('remove').close());
$('remove-confirm').addEventListener('click', async () => {
  $('remove-confirm').disabled = true;
  try {
    const result = await app.removeAccount(leaving.id);
    if (result.error) $('remove').querySelector('.error').textContent = result.error;
    else $('remove').close();
    pageError.textContent = result.note ?? '';
  } catch {
    $('remove').querySelector('.error').textContent = 'Something went wrong. Please try again.';
  } finally {
    $('remove-confirm').disabled = false;
  }
});

const addForm = $('add').querySelector('form');
const NEXT = {
  gmail: 'Next, your browser opens Google’s sign-in page. All your Gmail accounts share the Mail button at the top.',
  outlook: 'For a work or school account. Next, Microsoft’s sign-in page opens inside Hushpane. Outlook gets its own button at the top.',
};
function drawAdd() {
  const kind = addForm.elements.app.value;
  put($('add-next'), NEXT[kind] ?? 'Next, scan the code with the phone that has this account. Your other accounts stay signed in.');
  put(addForm.querySelector('[type="submit"]'), kind === 'gmail' ? 'Open Google in browser' : 'Add and sign in');
}
$('open-add').addEventListener('click', () => {
  addForm.reset();
  addForm.querySelector('.error').textContent = '';
  const choices = [...addForm.elements.app];
  for (const choice of choices) {
    choice.disabled = isFull(choice.value);
    choice.closest('label').querySelector('small').hidden = !choice.disabled;
    choice.closest('label').hidden = choice.value === 'gmail' && !canMail;
  }
  choices.find((choice) => !choice.disabled).checked = true;
  drawAdd();
  $('add').showModal();
  addForm.elements.title.focus();
});
for (const choice of addForm.elements.app) choice.addEventListener('change', drawAdd);
$('add-cancel').addEventListener('click', () => $('add').close());
addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = addForm.querySelector('[type="submit"]');
  const { app: kind, title } = addForm.elements;
  button.disabled = true;
  addForm.querySelector('.error').textContent = '';
  try {
    const result = await (kind.value === 'gmail' ? app.connectMail(title.value, null) : app.addAccount(kind.value, title.value));
    if (result.error) addForm.querySelector('.error').textContent = result.error;
  } catch {
    addForm.querySelector('.error').textContent = 'Something went wrong. Please try again.';
  } finally {
    button.disabled = false;
  }
});

showPage('general');
