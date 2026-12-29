'use strict';
// Opens the real app with stand-in pages and checks every feature with WhatsApp in front.
// What is special about Telegram is in telegram.js.
// Run: npm test   (pictures of each screen go to the folder in WHATSLOCK_SHOTS)

const assert = require('node:assert/strict');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const electron = require('electron');
const { open, opened, requestCount, run, server, sleep, step, until } = require('./harness');

const { globalShortcut, powerMonitor } = electron;

run(async () => {
  const { whats, inShell, pageOf, shown, errorIn, press, pressBlur, show, submit, setScreens, hoverIn, shot } = await open('Control+Alt+Shift+F11');
  const chat = whats.chats.whatsapp;
  const inPage = (code) => pageOf(chat)(code);
  const hover = (selector) => hoverIn(chat, selector);

  // Asks Windows, from another program, if the window is left out of pictures and screen sharing.
  // (An app can always take a picture of itself, so capture() cannot tell.)
  const hiddenFromOthers = async () => {
    const handle = whats.win.getNativeWindowHandle().readBigUInt64LE();
    const { stdout } = await execFile('powershell.exe', ['-NoProfile', '-Command', `
      $api = Add-Type -PassThru -Name Api -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);'
      $affinity = 0; [void]$api::GetWindowDisplayAffinity([IntPtr]${handle}, [ref]$affinity); $affinity`]);
    return Number(stdout) === 0x11; // WDA_EXCLUDEFROMCAPTURE
  };
  const toggle = async (name) => {
    await until(`${name} can be clicked`, () => inShell(`!document.querySelector('[data-setting="${name}"]').disabled`));
    await inShell(`document.querySelector('[data-setting="${name}"]').click()`);
  };
  const isChecked = (name) => inShell(`document.querySelector('[data-setting="${name}"]').checked`);
  // Every visible piece of text and every picture that has no blur on it or around it.
  const readable = () => inPage(`(() => {
    const blurred = (el) => { for (; el; el = el.parentElement) if (getComputedStyle(el).filter.includes('blur')) return true; return false; };
    const out = [];
    const walker = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const t = walker.currentNode; if (t.data.trim() && !blurred(t.parentElement)) out.push(t.data.trim()); }
    for (const el of document.querySelectorAll('#app :is(img, image, .thumb)')) if (!blurred(el)) out.push('picture in ' + el.closest('[role=row]').id);
    return out;
  })()`);

  console.log('First opening');
  await step('asks for a new password and loads nothing from WhatsApp', async () => {
    await until('setup screen', async () => (await shown()) === 'setup');
    assert.equal(chat.view, null);
    assert.equal(requestCount(), 0);
    await shot('1-first-opening');
  });
  await step('refuses passwords that do not match or are too short', async () => {
    await submit('setup', { next: 'sample-pass-1', repeat: 'other' });
    assert.match(await errorIn('setup'), /do not match/);
    await submit('setup', { next: 'abc', repeat: 'abc' });
    await until('error', async () => /at least 4/.test(await errorIn('setup')));
    assert.equal(whats.phase, 'setup');
  });
  await step('a good password opens WhatsApp', async () => {
    await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
    await until('open', () => whats.phase === 'open' && chat.view);
    await until('page', async () => !chat.view.webContents.isLoading() && inPage('!!document.getElementById("box")'));
    assert.equal(chat.view.getVisible(), true);
  });

  console.log('Blur');
  await step('a second screen blurs every name, message and picture', async () => {
    setScreens(true);
    chat.view.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 330 });
    await sleep(150);
    assert.deepEqual(await readable(), []);
    assert.equal(await inShell("document.getElementById('status').textContent"), 'Blur on: 2 screens connected');
    await shot('2-blur-on');
  });
  await step('hovering a chat clears only that chat', async () => {
    await hover('#chat-1');
    assert.deepEqual(await readable(), ['Sara', 'See you at seven', '16:42', 'picture in chat-1']);
  });
  await step('hovering a message clears only that message', async () => {
    await hover('#msg-3');
    assert.deepEqual(await readable(), ['نلتقي الساعة السابعة', 'tonight']);
    await shot('3-hover');
    await hover('#msg-2');
    assert.deepEqual(await readable(), ['Caption directly in a div', 'picture in msg-2']);
  });
  await step('a page that changes its own html tag cannot switch the blur off by accident', async () => {
    await inPage("document.documentElement.className = 'dark'; document.documentElement.style.filter = 'none'");
    await hover('#msg-1');
    assert.deepEqual(await readable(), ['We just got here']);
  });
  await step('one screen means no blur', async () => {
    setScreens(false);
    await sleep(150);
    assert.equal((await readable()).length > 12, true);
    assert.equal(await inShell("document.getElementById('status').hidden"), true);
    await shot('4-blur-off');
  });

  console.log('Blur button');
  const blurButton = () => inShell("document.getElementById('blur').textContent");
  const cleared = () => inPage("document.documentElement.hasAttribute('data-wl-clear')");
  await step('the button turns the blur off while two screens stay connected', async () => {
    setScreens(true);
    await until('button', async () => (await blurButton()) === 'Turn blur off');
    assert.equal(await cleared(), false);
    await shot('10-blur-button-on');
    await pressBlur();
    await until('clear', cleared);
    await sleep(1200); // the regular check must not undo the choice
    assert.equal((await readable()).length > 12, true);
    assert.equal(await blurButton(), 'Turn blur on');
    assert.equal(await inShell("document.getElementById('status').hidden"), true);
    await shot('11-blur-button-off');
  });
  await step('the choice stays after locking and unlocking', async () => {
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    await inShell('window.lockApp.setBlur(true)');
    assert.equal(whats.privacyState(chat).blur, false, 'the button must do nothing while locked');
    assert.equal(whats.privacyState(chat).private, true);
    await submit('locked', { current: 'sample-pass-1' });
    await until('Home', async () => whats.phase === 'open' && (await shown()) === 'home');
    assert.equal(chat.view.getVisible(), false);
    await show('whatsapp');
    assert.equal(await cleared(), true);
  });
  await step('the button turns the blur on again', async () => {
    await pressBlur();
    await until('blurred', async () => !(await cleared()));
    assert.equal(await blurButton(), 'Turn blur off');
  });
  await step('connecting another screen brings the blur back', async () => {
    await pressBlur();
    await until('clear', cleared);
    setScreens(true, 3);
    await until('blurred', async () => !(await cleared()));
    await pressBlur();
    await until('clear', cleared);
    setScreens(false);
    await until('one screen', async () => (await blurButton()) === 'Turn blur on');
    setScreens(true);
    await until('blurred again', async () => !(await cleared()));
    setScreens(false);
    await until('clear', cleared);
  });
  await step('with one screen, the button turns the blur on until it is turned off', async () => {
    await until('the button is up to date', async () => (await blurButton()) === 'Turn blur on');
    await pressBlur();
    await until('blurred', async () => !(await cleared()));
    assert.equal(await inShell("document.getElementById('status').textContent"), 'Blur on');
    assert.equal(whats.privacyState(chat).private, true, 'notifications hide names too');
    await sleep(1200);
    assert.equal(await cleared(), false, 'stays on');
    await shot('13-blur-one-screen');
    await pressBlur();
    await until('clear', cleared);
  });
  await step('the bar still fits in the smallest window', async () => {
    setScreens(true);
    const [width, height] = whats.win.getSize();
    whats.win.setSize(640, 480);
    await sleep(300);
    const fits = await inShell(`(() => { const bar = document.querySelector('.bar'); const lock = document.getElementById('lock').getBoundingClientRect();
      const free = innerWidth - parseFloat(getComputedStyle(bar).paddingRight); const chip = document.getElementById('status');
      return lock.right <= free + 1 && bar.offsetWidth <= innerWidth && chip.scrollWidth <= chip.offsetWidth; })()`);
    await shot('12-smallest-window');
    whats.win.setSize(width, height);
    setScreens(false);
    assert.equal(fits, true);
  });

  console.log('Offline when minimized');
  await step('minimizing tells the page it is hidden, and it keeps running', async () => {
    await inPage('window.seen.length = 0');
    whats.win.minimize();
    await until('hidden', () => inPage('document.visibilityState === "hidden"'));
    const seen = await inPage('window.seen');
    assert.ok(seen.includes('visibilitychange:hidden:true:false'), seen.join(' '));
    assert.ok(seen.includes('blur:hidden:true:false'), seen.join(' '));
    const before = await inPage('window.ticks');
    await sleep(1000);
    const ticks = (await inPage('window.ticks')) - before;
    assert.ok(ticks >= 12, `only ${ticks} timer ticks in a second`);
  });
  await step('focus cannot make a minimized page look active', async () => {
    await inPage('window.seen.length = 0; window.dispatchEvent(new Event("focus"))');
    assert.deepEqual(await inPage('window.seen'), []);
    assert.equal(await inPage('document.hasFocus()'), false);
  });
  await step('restoring makes the page visible again', async () => {
    whats.win.restore();
    await until('visible', () => inPage('document.visibilityState === "visible" && !document.hidden'));
  });

  console.log('Notifications');
  const notify = () => inPage(`(() => { const n = new Notification('Omar', { body: 'I sent you the address', silent: true });
    const r = [Notification.permission, n.title, n.body]; n.close(); return r; })()`);
  await step('normal: show the name and message', async () => {
    assert.deepEqual(await notify(), ['granted', 'Omar', 'I sent you the address']);
  });
  await step('blurred: show only "New message"', async () => {
    setScreens(true);
    await sleep(100);
    assert.deepEqual(await notify(), ['granted', 'WhatsApp', 'New message']);
    setScreens(false);
  });

  console.log('Lock');
  await step('locking Windows hides WhatsApp at once', async () => {
    powerMonitor.emit('lock-screen');
    assert.equal(whats.phase, 'locked');
    assert.equal(chat.view.getVisible(), false);
    await until('lock screen', async () => (await shown()) === 'locked');
    await until('page away', () => inPage('document.hidden'));
    assert.deepEqual(await notify(), ['granted', 'WhatsApp', 'New message']);
    await shot('5-locked');
  });
  await step('sleep and wake also lock', async () => {
    for (const event of ['suspend', 'resume']) {
      await submit('locked', { current: 'sample-pass-1' });
      await until('open', () => whats.phase === 'open');
      powerMonitor.emit(event);
      assert.equal(whats.phase, 'locked');
      await until('lock screen', async () => (await shown()) === 'locked');
    }
  });
  await step('five wrong passwords start the countdown, even for the right one', async () => {
    for (let i = 1; i <= 5; i++) {
      await submit('locked', { current: `wrong-${i}` });
      await until(`failure ${i}`, () => whats.store.data.failures === i);
      await sleep(60);
      assert.equal(whats.phase, 'locked');
    }
    await until('countdown', async () => /Try again in \d+ seconds/.test(await errorIn('locked')));
    assert.equal(await inShell("document.querySelector('#locked [type=submit]').disabled"), true);
    const result = await inShell("window.lockApp.unlock('sample-pass-1')");
    assert.ok(result.error);
    assert.equal(whats.phase, 'locked');
    await shot('6-too-many-tries');
  });
  await step('after the wait, the right password unlocks and opens Home', async () => {
    whats.store.data.blockedUntil = 0;
    await until('field enabled', () => inShell("!document.querySelector('#locked input').disabled"));
    await submit('locked', { current: 'sample-pass-1' });
    await until('Home', async () => whats.phase === 'open' && (await shown()) === 'home');
    assert.equal(chat.view.getVisible(), false);
    await show('whatsapp');
    await until('WhatsApp', () => chat.view.getVisible());
  });
  await step('changing the password needs the current one', async () => {
    await press('open-settings');
    await until('settings', async () => (await shown()) === 'settings');
    await press('change');
    await until('change screen', async () => (await shown()) === 'changing');
    assert.equal(chat.view.getVisible(), false);
    await shot('7-change-password');
    await submit('changing', { current: 'nope', next: 'sample-pass-2', repeat: 'sample-pass-2' });
    await until('error', async () => /Wrong password/.test(await errorIn('changing')));
    await submit('changing', { current: 'sample-pass-1', next: 'sample-pass-2', repeat: 'sample-pass-2' });
    await until('open', () => whats.phase === 'open');
    await inShell("document.getElementById('lock').click()");
    await until('locked', () => whats.phase === 'locked');
    await submit('locked', { current: 'sample-pass-1' });
    await until('old one refused', async () => /Wrong password/.test(await errorIn('locked')));
    await submit('locked', { current: 'sample-pass-2' });
    await until('Home', async () => whats.phase === 'open' && (await shown()) === 'home');
    assert.equal(chat.view.getVisible(), false);
    await show('whatsapp');
  });

  console.log('Settings');
  await step('screenshots and screen sharing see the window until it is hidden from them', async () => {
    await press('open-settings');
    await until('settings', async () => (await shown()) === 'settings');
    assert.equal(chat.view.getVisible(), false);
    assert.equal(await isChecked('hide'), false, 'off from the start');
    await shot('14-settings');
    assert.equal(await hiddenFromOthers(), false);
    await toggle('hide');
    await until('saved', () => whats.store.settings.hide === true);
    assert.equal(await hiddenFromOthers(), true);
    await toggle('hide');
    await until('saved', () => whats.store.settings.hide === false);
    await sleep(300);
    assert.equal(await hiddenFromOthers(), false);
  });
  await step('quick lock keys follow the setting', async () => {
    assert.equal(globalShortcut.isRegistered(whats.QUICK_LOCK_KEYS), true);
    await toggle('quickLock');
    await until('off', () => !globalShortcut.isRegistered(whats.QUICK_LOCK_KEYS));
    await toggle('quickLock');
    await until('on', () => globalShortcut.isRegistered(whats.QUICK_LOCK_KEYS));
    await press('close-settings');
    await until('open', () => whats.phase === 'open' && chat.view.getVisible());
  });
  await step('quick lock hides and locks at once', async () => {
    whats.quickLock();
    assert.equal(whats.phase, 'locked');
    assert.equal(chat.view.getVisible(), false);
    assert.equal(whats.win.isMinimized(), true);
    whats.win.restore();
    await until('lock screen', async () => (await shown()) === 'locked');
  });
  const helloButton = () => inShell("!document.getElementById('hello-unlock').hidden");
  let answer = false;
  let asked = 0;
  await step('Windows Hello is off at first and cannot be used', async () => {
    whats.hello.available = async () => true;
    whats.hello.ask = async (handle) => { assert.equal(typeof handle, 'bigint'); asked += 1; return answer; };
    assert.equal(await helloButton(), false);
    assert.ok((await inShell('window.lockApp.unlockWithHello()')).error);
    assert.equal(asked, 0);
    assert.ok((await inShell("window.lockApp.set('hello', true)")).error, 'settings are closed while locked');
    assert.equal(whats.store.settings.hello, false);
  });
  await step('turning Windows Hello on needs a yes from Windows', async () => {
    await submit('locked', { current: 'sample-pass-2' });
    await until('open', () => whats.phase === 'open');
    await press('open-settings');
    await until('settings', async () => (await shown()) === 'settings');
    await until('ready', () => inShell("!document.querySelector('[data-setting=hello]').disabled"));
    await toggle('hello');
    await until('refused', async () => /stays off/.test(await errorIn('settings')));
    assert.equal(await isChecked('hello'), false);
    answer = true;
    await toggle('hello');
    await until('saved', () => whats.store.settings.hello);
    await until('no error', async () => (await errorIn('settings')) === '' && (await isChecked('hello')));
  });
  await step('Windows Hello unlocks only after a yes, and a lock in between cancels it', async () => {
    powerMonitor.emit('lock-screen');
    await until('button', helloButton);
    await shot('15-locked-hello');
    answer = false;
    await press('hello-unlock');
    await until('refused', async () => /did not unlock/.test(await errorIn('locked')));
    assert.equal(whats.phase, 'locked');
    whats.hello.ask = async () => { powerMonitor.emit('lock-screen'); return true; };
    await press('hello-unlock');
    await until('cancelled', async () => /Windows was locked/.test(await errorIn('locked')));
    assert.equal(whats.phase, 'locked');
    whats.hello.ask = async () => true;
    await press('hello-unlock');
    await until('Home', async () => whats.phase === 'open' && (await shown()) === 'home');
    assert.equal(chat.view.getVisible(), false);
    await show('whatsapp');
  });

  console.log('Safety');
  await step('the page cannot reach Node, the app or other sites', async () => {
    assert.deepEqual(await inPage('[typeof require, typeof process, typeof window.lockApp, typeof window.electron]'),
      ['undefined', 'undefined', 'undefined', 'undefined']);
    await inPage("window.open('https://example.com/a'); window.open('file:///C:/Windows/win.ini'); 0");
    await inPage("location.href = 'https://example.com/b'; 0");
    await until('opened outside', () => opened.length === 2);
    assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b']);
    assert.equal(electron.BrowserWindow.getAllWindows().length, 1);
    assert.ok(chat.view.webContents.getURL().startsWith('http://127.0.0.1'));
  });
  await step('the page may use notifications but not, for example, location', async () => {
    const state = (name) => inPage(`navigator.permissions.query({ name: '${name}' }).then((r) => r.state)`);
    assert.equal(await state('notifications'), 'granted');
    assert.equal(await state('geolocation'), 'denied');
  });
  await step('resetting a forgotten password signs WhatsApp out', async () => {
    const before = await inPage("localStorage.getItem('linked')");
    assert.ok(before);
    await inShell('window.lockApp.reset()');
    assert.equal(whats.phase, 'open', 'reset must be refused while unlocked');
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    await inShell("document.getElementById('forgot').click()");
    await shot('8-forgot-password');
    await inShell("document.getElementById('reset-confirm').click()");
    await until('setup', async () => whats.phase === 'setup' && (await shown()) === 'setup');
    assert.equal(chat.view, null);
    await submit('setup', { next: 'sample-pass-3', repeat: 'sample-pass-3' });
    await until('open', () => whats.phase === 'open' && chat.view && !chat.view.webContents.isLoading());
    assert.notEqual(await until('new link', () => inPage("localStorage.getItem('linked')")), before);
  });
  await step('no internet shows a clear message and recovers', async () => {
    const { port } = server.address();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    chat.view.webContents.reload();
    await until('message', async () => (await shown()) === 'failed');
    assert.equal(chat.view.getVisible(), false);
    await shot('9-no-internet');
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    await inShell("document.getElementById('retry').click()");
    await until('recovered', async () => (await shown()) === '' && chat.view.getVisible() && inPage('!!document.getElementById("box")'));
  });
});
