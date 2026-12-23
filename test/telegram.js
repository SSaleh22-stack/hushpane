'use strict';
// Opens the real app with stand-in pages and checks Telegram, and switching between the two apps.

const assert = require('node:assert/strict');
const { app, powerMonitor } = require('electron');
const { open, opened, run, server, sleep, step, until } = require('./harness');

run(async () => {
  const { whats, inShell, pageOf, shown, press, pressBlur, show, submit, setScreens, hoverIn, ownMouseIn, shot } = await open('Control+Alt+Shift+F12');
  const { whatsapp, telegram } = whats.chats;
  const inTelegram = (code) => pageOf(telegram)(code);
  const inWhatsApp = (code) => pageOf(whatsapp)(code);
  const inFront = () => inShell("[...document.querySelectorAll('#tabs [aria-pressed=true] .label')].map((label) => label.textContent).join()");
  const useTelegram = () => inTelegram("window.dispatchEvent(new Event('focus'))"); // as if the window gets focus

  // Every piece of text drawn normally and every picture without a blur.
  const readable = () => inTelegram(`(() => {
    const out = [];
    const hidden = (style) => style.webkitTextFillColor === 'rgba(0, 0, 0, 0)' && style.textShadow.includes('14px');
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode; const parent = text.parentElement;
      if (text.data.trim() && !parent.closest('script, .tgico') && !hidden(getComputedStyle(parent))) out.push(text.data.trim());
    }
    for (const field of document.querySelectorAll('input')) if (!hidden(getComputedStyle(field))) out.push(field.value);
    const after = document.querySelector('.note');
    if (after && !hidden(getComputedStyle(after, '::after'))) out.push(after.dataset.note);
    for (const picture of document.querySelectorAll('img, canvas')) if (!getComputedStyle(picture).filter.includes('blur')) out.push('picture in ' + picture.closest('[id]:not(canvas)').id);
    return out;
  })()`);
  // The strongest step between two neighbouring dots of a real picture: high for letters, low for a blur.
  const sharpness = async (selector) => {
    const area = await inTelegram(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
      return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
    await sleep(150);
    const picture = await until('picture', () => telegram.view.webContents.capturePage(area).catch(() => null));
    const { width, height } = picture.getSize();
    const dots = picture.toBitmap();
    let most = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 1; x < width; x += 1) {
        const at = (y * width + x) * 4;
        most = Math.max(most, Math.abs(dots[at + 1] - dots[at - 3]));
      }
    }
    return most;
  };

  console.log('Two apps');
  await step('both start after the password, and Telegram stays offline in the background', async () => {
    await until('setup screen', async () => (await shown()) === 'setup');
    setScreens(false);
    await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
    await until('both pages', async () => whats.phase === 'open'
      && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading()
      && inTelegram('!!document.getElementById("box")'));
    assert.equal(whatsapp.view.getVisible(), true);
    assert.equal(telegram.view.getVisible(), false);
    assert.equal(await inFront(), 'WhatsApp');
    await useTelegram();
    await sleep(300);
    assert.deepEqual(await inTelegram('[window.idle, window.wasOnline, document.visibilityState]'), [true, false, 'hidden']);
  });
  await step('the button switches to Telegram, and WhatsApp then looks offline', async () => {
    await show('telegram');
    await until('Telegram', async () => telegram.view.getVisible() && (await inFront()) === 'Telegram');
    assert.equal(whatsapp.view.getVisible(), false);
    await until('WhatsApp away', () => inWhatsApp('document.hidden && !document.hasFocus()'));
    await until('Telegram visible', () => inTelegram('!document.hidden'));
    await useTelegram();
    assert.equal(await inTelegram('window.idle'), false);
    await shot('20-telegram-sign-in');
  });

  console.log('Blur in Telegram');
  await step('the sign-in page and its QR code stay clear', async () => {
    setScreens(true);
    await until('blur on', () => inTelegram("!document.documentElement.hasAttribute('data-wl-clear')"));
    const clear = await inTelegram(`[...document.querySelectorAll('#auth-pages, #auth-pages *')].every((el) => {
      const style = getComputedStyle(el); return style.filter === 'none' && style.textShadow === 'none'; })`);
    assert.equal(clear, true);
    assert.ok(await sharpness('#qr') > 200);
  });
  await step('every name, message and picture is blurred, also in parts nobody named', async () => {
    await inTelegram('window.showChats()');
    telegram.view.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 420 });
    await sleep(150);
    assert.deepEqual(await readable(), []);
    assert.equal(await inTelegram("getComputedStyle(document.getElementById('icon')).textShadow"), 'none');
    for (const part of ['.message', '#tg-1 .row-subtitle', '#tg-1 .row-title', '#new-part', '#box']) {
      const most = await sharpness(part);
      assert.ok(most < 60, `${part} can be read: ${most}`);
    }
    await shot('21-telegram-blur');
  });
  await step('selecting text does not show it', async () => {
    for (const part of ['.message', '#new-part', '#box']) {
      await inTelegram(`getSelection().selectAllChildren(document.querySelector('${part}'))`);
      const most = await sharpness(part);
      if (part === '.message') await shot('22-telegram-selected');
      assert.ok(most < 60, `selected ${part} can be read: ${most}`);
    }
    await inTelegram("document.querySelector('input').select()");
    assert.ok(await sharpness('input') < 60, 'the search field');
    await inTelegram('document.activeElement.blur(); getSelection().removeAllRanges()');
  });
  // Someone's own mouse resting on the test window can point at something else: try again then.
  const hoverShows = async (selector, expected) => {
    for (let left = 5; ; left -= 1) {
      await hoverIn(telegram, selector);
      const found = await readable();
      const mouse = await ownMouseIn(telegram);
      if (!mouse || !left || found.join() === expected.join()) {
        assert.deepEqual(found, expected);
        return;
      }
      console.log(`        (the real mouse is on ${mouse}, which showed: ${found.join(' | ')})`);
    }
  };
  await step('hovering clears only that chat or message', async () => {
    await hoverShows('#tg-1', ['H', 'Hana', '16:20', 'Rami', ': Send me the file']);
    await hoverShows('#bubble-1', ['Hana', 'Text right next to', 'other', 'parts', '16:11']);
    assert.ok(await sharpness('.message') > 120);
    await shot('23-telegram-hover');
    await hoverShows('#bubble-2', ['نعم، لا مشكلة', '16:14', 'picture in bubble-2']);
  });
  await step('the blur button works for both apps', async () => {
    await pressBlur();
    for (const page of [inTelegram, inWhatsApp]) {
      await until('clear', () => page("document.documentElement.hasAttribute('data-wl-clear')"));
    }
    assert.ok((await readable()).length > 15);
    assert.equal(await inTelegram("getComputedStyle(document.querySelector('.message')).textShadow"), 'none');
    await pressBlur();
    await until('blurred', async () => (await inTelegram("!document.documentElement.hasAttribute('data-wl-clear')")));
  });

  console.log('Offline and notifications');
  const notify = (click) => inTelegram(`(() => { const n = new Notification('Hana', { body: 'Send me the file', silent: true, icon: 'x.png' });
    ${click ? "n.dispatchEvent(new Event('click'));" : ''} const r = [n.title, n.body, n.icon]; n.close(); return r; })()`);
  await step('notifications hide the name while blurred, and only then', async () => {
    assert.deepEqual(await notify(), ['Telegram', 'New message', '']);
    setScreens(false);
    await sleep(100);
    assert.deepEqual((await notify()).slice(0, 2), ['Hana', 'Send me the file']);
  });
  await step('Telegram goes offline when you switch back to WhatsApp', async () => {
    await useTelegram();
    assert.equal(await inTelegram('window.idle'), false);
    await show('whatsapp');
    await until('offline', () => inTelegram('window.idle && document.hidden'));
    await until('WhatsApp back', () => inWhatsApp('!document.hidden'));
  });
  await step('clicking its notification opens Telegram', async () => {
    await notify(true);
    await until('Telegram', () => whats.current === 'telegram' && telegram.view.getVisible() && !whatsapp.view.getVisible());
  });
  await step('Telegram goes offline when minimized, and comes back', async () => {
    await until('visible', () => inTelegram('!document.hidden'));
    await useTelegram();
    assert.equal(await inTelegram('window.idle'), false);
    whats.win.minimize();
    await until('offline', () => inTelegram('window.idle && document.hidden'));
    await useTelegram();
    assert.equal(await inTelegram('window.idle'), true, 'a stray focus event must not count');
    whats.win.restore();
    await until('visible', () => inTelegram('!document.hidden'));
  });

  console.log('Lock');
  await step('locking hides both, and a notification click does not unlock', async () => {
    await show('whatsapp');
    await until('WhatsApp', () => whats.current === 'whatsapp');
    powerMonitor.emit('lock-screen');
    assert.equal(whatsapp.view.getVisible() || telegram.view.getVisible(), false);
    await until('lock screen', async () => (await shown()) === 'locked');
    await until('both away', async () => (await inTelegram('window.idle && document.hidden')) && (await inWhatsApp('document.hidden')));
    assert.deepEqual(await notify(true), ['Telegram', 'New message', '']);
    await sleep(200);
    await inShell("window.lockApp.show('whatsapp')"); // must do nothing now
    assert.equal(whats.phase, 'locked');
    assert.equal(whatsapp.view.getVisible() || telegram.view.getVisible(), false);
    await shot('24-locked');
    await submit('locked', { current: 'sample-pass-1' });
    await until('Telegram, as clicked', () => whats.phase === 'open' && telegram.view.getVisible() && !whatsapp.view.getVisible());
  });

  console.log('Safety');
  await step('each app has its own storage, and neither page can reach the app', async () => {
    const [one, other] = [await inTelegram("localStorage.getItem('linked')"), await inWhatsApp("localStorage.getItem('linked')")];
    assert.ok(one && other && one !== other);
    assert.deepEqual(await inTelegram('[typeof require, typeof process, typeof window.lockApp]'), ['undefined', 'undefined', 'undefined']);
  });
  await step('no page can put a video in a separate window', async () => {
    for (const page of [inTelegram, inWhatsApp]) {
      assert.deepEqual(await page(`document.createElement('video').requestPictureInPicture().then(() => 'opened', (error) => error.name)
        .then((result) => [result, document.pictureInPictureEnabled, 'documentPictureInPicture' in window])`), ['NotSupportedError', false, false]);
    }
  });
  await step('links open in the normal browser, and Telegram cannot leave its version K', async () => {
    await inTelegram("window.open('https://example.com/t'); window.open('/k/?pdf=1'); window.open('/a/'); location.href = '/a/'; 0");
    await until('opened outside', () => opened.length > 0);
    await sleep(400);
    assert.deepEqual(opened, ['https://example.com/t']);
    assert.ok(telegram.view.webContents.getURL().endsWith('/k/'));
  });
  await step('the bar still fits in the smallest window', async () => {
    setScreens(true);
    const [width, height] = whats.win.getSize();
    for (const size of [[640, 480], [800, 600]]) {
      whats.win.setSize(...size);
      await sleep(300);
      await shot(`25-width-${size[0]}`);
      const { right, free, chip, names } = await inShell(`(() => { const status = document.getElementById('status');
        return { right: document.getElementById('lock').getBoundingClientRect().right,
          free: innerWidth - parseFloat(getComputedStyle(document.querySelector('.bar')).paddingRight) + 1,
          chip: status.scrollWidth <= status.offsetWidth,
          names: [...document.querySelectorAll('#tabs .label')].map((label) => label.textContent).join() }; })()`);
      assert.ok(right <= free && chip, `${size[0]}: ${right} of ${free}, note fits: ${chip}`);
      assert.equal(names, 'Home,WhatsApp,Telegram');
    }
    whats.win.setSize(width, height);
    setScreens(false);
  });
  await step('when one app does not load, the message names it and the other still works', async () => {
    const { port } = server.address();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    telegram.view.webContents.reload();
    await until('message', async () => (await shown()) === 'failed');
    assert.equal(await inShell("document.querySelector('#failed h1').textContent"), 'Telegram did not load');
    await show('whatsapp');
    await until('WhatsApp', async () => (await shown()) === '' && whatsapp.view.getVisible());
    await show('telegram');
    await until('message again', async () => (await shown()) === 'failed');
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    await press('retry');
    await until('recovered', async () => (await shown()) === '' && telegram.view.getVisible() && inTelegram('!!document.getElementById("box")'));
  });
  await step('resetting a forgotten password signs Telegram out too', async () => {
    const before = await inTelegram("localStorage.getItem('linked')");
    powerMonitor.emit('lock-screen');
    await until('lock screen', async () => (await shown()) === 'locked');
    await press('reset-confirm');
    await until('setup', async () => whats.phase === 'setup' && (await shown()) === 'setup');
    assert.deepEqual([whatsapp.view, telegram.view], [null, null]);
    await submit('setup', { next: 'sample-pass-2', repeat: 'sample-pass-2' });
    await until('open', () => whats.phase === 'open' && telegram.view && !telegram.view.webContents.isLoading());
    assert.notEqual(await until('new sign-in', () => inTelegram("localStorage.getItem('linked')")), before);
    await show('telegram');
    await until('Telegram', () => telegram.view.getVisible());
  });
  await step('closing the window says offline first', async () => {
    await until('visible', () => inTelegram('!document.hidden'));
    await useTelegram();
    assert.equal(await inTelegram('window.idle'), false);
    whats.win.close();
    assert.equal(whats.win.isDestroyed(), false);
    assert.equal(whats.win.isVisible(), false);
    await until('offline', () => inTelegram('window.idle && document.hidden'), 700);
    app.once('before-quit', (event) => event.preventDefault());
    await until('closed', () => whats.win.isDestroyed(), 3000);
  });
});
