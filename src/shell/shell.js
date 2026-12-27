'use strict';
// The bar, the lock screens and Home. Settings are in settings.js, sending to several chats
// is in send.js, files from Windows are in share.js, marking chats as read is in read.js,
// emails are in mail.js, writing one is in letter.js, and start.js begins when all of them are there.

const app = window.lockApp;
const $ = (id) => document.getElementById(id);
const PANELS = ['setup', 'locked', 'home', 'mail', 'send', 'share', 'settings', 'changing', 'failed', 'sign-in'];
const DIALOGS = ['reset', 'add', 'remove', 'confirm', 'read', 'mark-mail', 'drop-letter'];
const lockedForm = $('locked').querySelector('form');
let shown = null;
let waiting = false;
let accounts = []; // in the chat apps
let gmails = []; // the Gmail accounts
let outlooks = []; // the Outlook accounts
let places = []; // what has a button in the bar and a column on Home: the chat accounts, Mail, and the Outlook accounts
let canMail = false; // this copy of the app can connect to Gmail
let icons = {}; // of the sites themselves; until they are there, a simple mark

const waitText = (seconds) => {
  const left = seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} second${seconds === 1 ? '' : 's'}`;
  return `Too many wrong tries. Try again in ${left}.`;
};

function showWait(form, seconds) {
  const blocked = seconds > 0;
  if (!blocked && !waiting) return;
  form.elements.current.disabled = blocked;
  form.querySelector('[type="submit"]').disabled = blocked;
  form.querySelector('.error').textContent = blocked ? waitText(seconds) : '';
  if (waiting && !blocked) form.elements.current.focus();
  waiting = blocked;
}

// Fills a box with one element for each item. Elements that are already there stay, so
// focus and the mouse pointer are not disturbed. Names and messages are only ever set
// as plain text, never as HTML.
function fill(box, template, items, draw) {
  const old = new Map([...box.querySelectorAll(':scope > [data-item]')].map((element) => [element.dataset.item, element]));
  const wanted = new Set(items.map(({ id }) => id));
  for (const [id, element] of old) if (!wanted.has(id)) element.remove();
  const first = box.children.length - box.querySelectorAll(':scope > [data-item]').length;
  items.forEach((item, i) => {
    let element = old.get(item.id);
    if (!element) {
      element = $(template).content.firstElementChild.cloneNode(true);
      element.dataset.item = item.id;
    }
    draw(element, item);
    const place = box.children[first + i];
    if (place !== element) box.insertBefore(element, place ?? null);
  });
}

const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };
function setLogo(image, name) {
  const source = icons[name] ?? `mark-${name}.svg`;
  image.dataset.app = name;
  if (image.getAttribute('src') !== source) image.src = source;
}
function useIcons(next) {
  icons = next;
  for (const image of document.querySelectorAll('img[data-app]')) setLogo(image, image.dataset.app);
}
// null: there are new messages, but the page does not count them.
const hasUnread = (account) => account.state === 'ready' && account.unread !== 0;
const isMail = ({ app: kind }) => kind === 'gmail';
const isOutlook = ({ app: kind }) => kind === 'outlook';
// For "Mark as read". Outlook has that on its own page.
const canMark = (place) => hasUnread(place) && !isOutlook(place);
const chatsText = (count) => `${count} unread chat${count === 1 ? '' : 's'}`;
// many: there are more than were counted.
const emailsText = ({ unread, many }) => `${unread}${many ? '+' : ''} unread email${unread === 1 && !many ? '' : 's'}`;
const unreadText = (place) => (isMail(place) || isOutlook(place) ? emailsText(place) : chatsText(place.unread));

function timeText(at) {
  const date = new Date(at);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return days === 1 ? 'Yesterday' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// The apps in the bar and on Home, as plain line drawings.
const SIGNS = {
  whatsapp: 'M3.2 16.8l1-3.4a7 7 0 1 1 2.6 2.5zM7.4 8.6h5.2M7.4 11.2h3.4',
  telegram: 'M17 3.6L2.8 9.2l4.6 1.8L15 5.4l-6 6.8 5 4zM7.4 11v5l2.3-2.8',
  gmail: 'M2.8 4.8h14.4v10.4H2.8zM3.2 5.4l6.8 5.2 6.8-5.2',
  outlook: 'M3 8l7-4.8L17 8v8.2H3zM3.3 8.3l6.7 4.3 6.7-4.3',
};
function setSign(element, name) {
  const line = element.querySelector('.sign path');
  if (line.getAttribute('d') !== SIGNS[name]) line.setAttribute('d', SIGNS[name]);
}

// For a full bar: "Wo" for "Work" and "W3" for "WhatsApp 3".
const shortName = (name) => {
  const [first, second = ''] = name;
  return first + (/ (\d+)$/.exec(name)?.[1] ?? second);
};
const twinOf = (account) => places.find((other) => other !== account && other.app === account.app);

function renderTabs(current) {
  fill($('tabs'), 'tab', places, (tab, account) => {
    const some = account.unread > 0;
    tab.dataset.id = account.id;
    tab.title = account.full;
    tab.setAttribute('aria-label', account.full + (some ? `, ${unreadText(account)}` : ''));
    setSign(tab, account.app);
    put(tab.querySelector('.label'), account.name);
    tab.querySelector('.label').dataset.short = twinOf(account) ? shortName(account.name) : '';
    tab.querySelector('.count').hidden = !some;
    put(tab.querySelector('.count'), account.unread > 99 ? '99+' : String(account.unread || ''));
  });
  for (const tab of $('tabs').children) tab.setAttribute('aria-pressed', String(tab.dataset.id === current));
}

const numberText = ({ unread, many }) => (unread ? `${unread}${many ? '+' : ''} unread` : 'Nothing unread');
// In the head of a column. uncounted: Outlook does not show its number now.
function headText(place) {
  if (STATES[place.state]) return STATES[place.state][0];
  if (place.unread === null) return isOutlook(place) ? 'New emails' : 'New messages';
  return place.uncounted ? 'Signed in' : numberText(place);
}

function summaryText() {
  const ready = places.filter(({ state }) => state === 'ready');
  if (!ready.length) return 'Your accounts';
  if (ready.some((place) => place.unread === null && !isOutlook(place))) return 'New messages';
  if (ready.some(({ unread }) => unread === null)) return 'New emails';
  const unread = ready.reduce((sum, place) => sum + place.unread, 0);
  if (!unread && ready.some(({ uncounted }) => uncounted)) return 'Your accounts';
  return numberText({ unread, many: ready.some(({ many }) => many) });
}

// An account without numbers: what the head of its column says, the text below it, and the
// button there, which opens the account.
const STATES = {
  loading: ['Loading…', '', ''],
  unknown: ['No information', 'Open it to check for messages.', 'Open'],
  failed: ['Did not load', 'Open it to try again.', 'Open'],
  signin: ['Not signed in', 'Sign in to see your messages here.', 'Sign in'],
};

// The text and the button in a column that needs the user, or that has nothing in its list.
function tipOf(place, listed) {
  if (place.state === 'signin' && isOutlook(place)) return ['Sign in to see the number of unread emails here.', 'Sign in'];
  if (STATES[place.state]) return STATES[place.state].slice(1);
  if (isOutlook(place)) {
    // It does give a sender for an email with a rule in Outlook.
    if (listed) return ['', ''];
    return [place.uncounted ? 'The number of unread emails shows here while the list of folders is open in Outlook.'
      : 'Hushpane sees only the number here, not who wrote.', 'Open Outlook'];
  }
  const out = isMail(place) ? gmails.filter(({ state }) => state === 'signin').map(({ name }) => name) : [];
  if (out.length) return [`Sign in again: ${out.join(', ')}`, 'Sign in'];
  if (listed) return ['', ''];
  const what = isMail(place) ? 'emails' : 'messages';
  return place.unread === 0 ? [`New ${what} show here.`, ''] : [`Open it to see what is unread. New ${what} show here.`, 'Open'];
}

// A column for each account in the chat apps and in Outlook, and one for all Gmail accounts together.
function renderHome({ messages }) {
  put($('summary'), summaryText());
  $('read-all').disabled = !places.some(canMark);
  fill($('columns'), 'column', places, (column, place) => {
    const { id, app: kind, full } = place;
    const open = column.querySelector('.open');
    const read = column.querySelector('.read');
    column.dataset.app = kind;
    column.setAttribute('aria-label', full);
    open.dataset.id = id;
    open.title = full;
    setSign(open, kind);
    put(open.querySelector('b'), place.name);
    put(open.querySelector('small'), headText(place));
    read.hidden = !canMark(place);
    read.dataset.read = id;
    read.setAttribute('aria-label', `Mark as read, ${full}`);

    const boxes = new Map((isMail(place) ? gmails : [place]).map((account) => [account.id, account.name]));
    const list = messages.filter(({ account }) => boxes.has(account));
    const [text, action] = tipOf(place, list.length > 0);
    const tip = column.querySelector('.tip');
    tip.hidden = !text;
    put(tip.querySelector('p'), text);
    tip.querySelector('button').hidden = !action;
    tip.querySelector('button').dataset.id = id;
    put(tip.querySelector('button'), action);
    fill(column.querySelector('.rows'), 'message', list, (row, message) => {
      const [from, words] = row.querySelectorAll('.private');
      row.dataset.id = message.account;
      row.dataset.email = message.email ?? '';
      put(from, message.from);
      put(words, message.text);
      put(row.querySelector('time'), timeText(message.at));
      put(row.querySelector('small'), boxes.size > 1 ? boxes.get(message.account) : '');
    });
  });
}

// Leaves things out of the top bar, one after the other, until the rest fits.
// Accounts in the same app have the same sign. Then the one in front keeps its name, and the
// others keep a part of it as long as possible. If nothing else helps, the accounts can scroll.
const LEAVE_OUT = ['reason', 'note', 'room', 'names', 'counts', 'update'];
const LEAVE_OUT_TWINS = ['reason', 'note', 'room', 'home', 'long', 'short', 'counts', 'update', 'others', 'scroll'];
let seenTab = ''; // the account in front, when the bar was last scrolled to it
function fitBar() {
  const bar = document.querySelector('.bar');
  const end = () => bar.clientWidth - parseFloat(getComputedStyle(bar).paddingRight) + 0.5;
  const order = places.some(twinOf) ? LEAVE_OUT_TWINS : LEAVE_OUT;
  for (let step = 0; step <= order.length; step += 1) {
    bar.dataset.fit = order.slice(0, step).join(' ');
    if ($('actions').hidden || $('actions').getBoundingClientRect().right <= end()) break;
  }
  const front = $('tabs').querySelector('[aria-pressed="true"]');
  const seen = `${front?.dataset.id} ${bar.clientWidth}`;
  if (seen !== seenTab) front?.scrollIntoView({ block: 'nearest', inline: 'center' });
  seenTab = seen;
}
$('tabs').addEventListener('wheel', ({ deltaY }) => { $('tabs').scrollLeft += deltaY; }, { passive: true });

function render(state) {
  const front = ['home', 'mail', 'send', 'share'].includes(state.current) ? state.current : state.loadFailed ? 'failed' : state.address ? 'sign-in' : null;
  const panel = state.phase === 'open' ? front : state.phase;
  canMail = state.canMail;
  accounts = state.accounts;
  gmails = state.mail?.accounts ?? [];
  outlooks = state.outlooks;
  places = [...accounts, state.mail, ...outlooks].filter(Boolean);
  for (const id of PANELS) $(id).hidden = id !== panel;

  // The bar with the accounts. The two sending screens have one way out: their own buttons.
  const open = state.phase === 'open' && !['send', 'share'].includes(panel);
  document.body.classList.toggle('blurred', state.blur);
  document.body.dataset.strength = state.settings.strength;
  $('actions').hidden = !open;
  $('tabs').hidden = !open;
  for (const element of document.querySelectorAll('.logo, .name')) element.toggleAttribute('hidden', open); // the logo is a drawing, without .hidden
  put($('address'), state.address);
  put($('failed-name'), places.find(({ id }) => id === state.current)?.full ?? '');
  $('status').hidden = !(open && state.blur);
  $('reason').textContent = state.reason && `: ${state.reason}`;
  $('blur').title = state.blur ? 'Turn blur off' : 'Turn blur on';
  put($('blur').querySelector('.unseen'), $('blur').title);
  $('blur').dataset.next = state.blur ? 'off' : 'on';
  $('mute').title = state.settings.mute ? 'Turn notification sounds on' : 'Mute notification sounds';
  put($('mute').querySelector('.unseen'), $('mute').title);
  $('mute').dataset.next = state.settings.mute ? 'off' : 'on';

  renderTabs(state.current);
  renderHome(state);
  $('update-ready').hidden = !(state.update?.ready && !state.update.later);
  $('hello-unlock').hidden = !(state.settings.hello && state.helloAvailable);
  renderSettings(state);
  renderMail(state, panel === 'mail');
  renderSend(state, panel === 'send' && shown !== 'send');
  renderShare(state, panel === 'share' && shown !== 'share');
  $('file-waiting').hidden = !state.fileWaiting;
  fitBar();

  if (panel !== shown) {
    shown = panel;
    waiting = false;
    for (const id of DIALOGS) $(id).close();
    for (const error of document.querySelectorAll('.error')) error.textContent = '';
    for (const form of document.forms) {
      form.reset();
      for (const field of form.elements) field.disabled = false;
    }
    if (panel === 'home' || panel === 'mail') $(panel).focus();
    else if (panel === 'settings') $('pages').querySelector('[aria-current="page"]').focus();
    else if (panel === 'send') focusSend();
    else if (panel === 'share') oneChat.search.focus();
    else if (panel === 'sign-in') document.activeElement?.blur(); // the page below it is in use
    else if (panel) $(panel).querySelector('input:enabled, button').focus();
  }
  renderRead(state);
  renderConnecting(state);
  if (panel === 'locked' || panel === 'changing') showWait($(panel).querySelector('form'), state.waitSeconds);
}

function onSubmit(form, action) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = form.querySelector('.error');
    const button = form.querySelector('[type="submit"]');
    const { current, next, repeat } = form.elements;
    error.textContent = '';

    if (repeat && next.value !== repeat.value) {
      error.textContent = 'The two passwords do not match.';
      repeat.select();
      return;
    }

    button.disabled = true;
    try {
      const result = await action({ current: current?.value, next: next?.value });
      if (result.error && !waiting) {
        error.textContent = result.error;
        (current || next).select();
      }
    } catch {
      error.textContent = 'Something went wrong. Please try again.';
    } finally {
      button.disabled = waiting;
    }
  });
}

onSubmit($('setup').querySelector('form'), ({ next }) => app.setup(next));
onSubmit(lockedForm, ({ current }) => app.unlock(current));
onSubmit($('changing').querySelector('form'), ({ current, next }) => app.change(current, next));

// The buttons in the bar, the columns and the messages all open the account they belong to.
for (const id of ['tabs', 'columns']) {
  $(id).addEventListener('click', (event) => {
    const button = event.target.closest('[data-id]');
    if (button?.dataset.email) app.showEmail(button.dataset.id, button.dataset.email);
    else if (button) app.show(button.dataset.id);
  });
}
window.addEventListener('resize', fitBar);

$('lock').addEventListener('click', () => app.lock());
$('blur').addEventListener('click', () => app.setBlur($('blur').dataset.next === 'on'));

$('mute').addEventListener('click', () => app.setMute($('mute').dataset.next === 'on'));

$('hello-unlock').addEventListener('click', async () => {
  const error = lockedForm.querySelector('.error');
  $('hello-unlock').disabled = true;
  if (!waiting) error.textContent = '';
  try {
    const result = await app.unlockWithHello();
    if (result.error && !waiting) error.textContent = result.error;
  } catch {
    error.textContent = 'Something went wrong. Please try again.';
  } finally {
    $('hello-unlock').disabled = false;
  }
});

$('cancel').addEventListener('click', () => app.cancelChange());
$('retry').addEventListener('click', () => app.retry());
$('sign-in-cancel').addEventListener('click', () => app.cancelSignIn());

$('forgot').addEventListener('click', () => $('reset').showModal());
$('reset-cancel').addEventListener('click', () => $('reset').close());
$('reset-confirm').addEventListener('click', async () => {
  $('reset-confirm').disabled = true;
  try {
    await app.reset();
  } finally {
    $('reset-confirm').disabled = false;
    $('reset').close();
  }
});
