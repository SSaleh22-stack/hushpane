'use strict';
// Opens the real app with stand-in pages and checks the pages of Settings: themes, blur
// strength, locking when away, running next to the clock, notifications and the reset.

const assert = require('node:assert/strict');
const { app, nativeTheme, powerMonitor } = require('electron');
const { logins, open, run, seen, sleep, step, until } = require('./harness');

run(async () => {
  const { whats, inShell, pageOf, shown, errorIn, press, show, submit, setScreens, settings, shot } = await open('Control+Alt+Shift+F9');
  const { whatsapp, telegram } = whats.chats;
  const inPage = (code) => pageOf(whatsapp)(code);
  const saved = () => whats.store.settings;
  // Presses a checkbox, or one choice of a row.
  const choose = async (name, value) => {
    const place = `[data-setting="${name}"]${value === undefined ? '' : `[value="${value}"]`}`;
    await until(`${name} can be pressed`, () => inShell(`!document.querySelector('${place}').disabled`));
    await inShell(`document.querySelector('${place}').click()`);
  };
  const look = (code) => inShell(`(() => { const style = (selector) => getComputedStyle(document.querySelector(selector)); return ${code}; })()`);
  const unlock = async () => {
    await until('lock screen', async () => whats.phase === 'locked' && (await shown()) === 'locked');
    await submit('locked', { current: 'sample-pass-1' });
    await until('unlocked', async () => whats.phase === 'open' && ['', 'home'].includes(await shown()));
  };

  await until('setup screen', async () => (await shown()) === 'setup');
  setScreens(false);
  await step('a new copy starts with the theme of Windows', () => assert.equal(nativeTheme.themeSource, 'system'));
  await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
  await until('both pages', async () => whats.phase === 'open' && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading());

  console.log('General');
  await step('each menu line opens its page, and Done goes back', async () => {
    for (const [page, title] of [['general', 'General'], ['accounts', 'Accounts'], ['privacy', 'Privacy'], ['notifications', 'Notifications'], ['updates', 'Updates'], ['about', 'Hushpane']]) {
      await settings(page);
      assert.deepEqual(await inShell("[...document.querySelectorAll('.page section:not([hidden]) h2')].map((title) => title.textContent)"), [title]);
      assert.equal(await inShell("document.querySelector('#pages [aria-current=page]').dataset.page"), page);
      await shot(`40-settings-${page}`);
    }
    await press('close-settings');
    await until('back', () => whats.phase === 'open' && whats.current === 'whatsapp');
    await settings('general');
  });
  await step('dark, light and auto change the app and the chat pages at once, and are saved', async () => {
    for (const [theme, dark, card] of [['dark', true, 'rgb(28, 36, 44)'], ['light', false, 'rgb(255, 255, 255)']]) {
      await choose('theme', theme);
      await until(theme, () => saved().theme === theme && nativeTheme.shouldUseDarkColors === dark);
      await until('colours', async () => (await look("style('#settings').backgroundColor")) === card);
      for (const chat of [whatsapp, telegram]) {
        await until('page', async () => (await pageOf(chat)("matchMedia('(prefers-color-scheme: dark)').matches")) === dark);
      }
      assert.equal(whats.win.getBackgroundColor().toLowerCase(), dark ? '#1c242c' : '#ffffff');
      await shot(`41-${theme}`);
    }
    await choose('theme', 'auto');
    await until('auto', () => saved().theme === 'auto' && nativeTheme.themeSource === 'system');
  });
  await step('every text can be read well in both themes', async () => {
    // Contrast between each text and what is behind it, on every screen that is there now.
    const weakest = `(() => {
      const parts = (color) => color.match(/[\\d.]+/g).map(Number);
      const light = ([r, g, b]) => [r, g, b].map((c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
      const behind = (node) => { for (; node; node = node.parentElement) { const c = parts(getComputedStyle(node).backgroundColor); if (c.length < 4 || c[3] > .9) return c; } return [255, 0, 255]; };
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode.parentElement;
        if (!walker.currentNode.data.trim() || !node.getClientRects().length || node.closest('script, :disabled, .sample')) continue;
        const [a, b] = [light(parts(getComputedStyle(node).color)), light(behind(node))];
        const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        if (contrast < 4.5) out.push(walker.currentNode.data.trim() + ' ' + contrast.toFixed(2));
      }
      return out;
    })()`;
    for (const theme of ['dark', 'light']) {
      await choose('theme', theme);
      await until(theme, () => saved().theme === theme && nativeTheme.shouldUseDarkColors === (theme === 'dark'));
      for (const page of ['general', 'accounts', 'privacy', 'notifications', 'updates', 'about']) {
        await settings(page);
        await sleep(60);
        assert.deepEqual(await inShell(weakest), [], `${theme}, ${page}`);
      }
      await press('open-reset');
      assert.deepEqual(await inShell(weakest), [], `${theme}, reset`);
      await press('reset-cancel');
      await press('close-settings');
      await show('home');
      await sleep(80);
      assert.deepEqual(await inShell(weakest), [], `${theme}, Home`);
      await shot(`42-home-${theme}`);
      whats.quickLock();
      whats.win.restore();
      await until('lock screen', async () => (await shown()) === 'locked');
      assert.deepEqual(await inShell(weakest), [], `${theme}, locked`);
      await shot(`43-locked-${theme}`);
      await unlock();
      await settings('general');
    }
  });
  await step('Start with Windows is given to Windows, which remembers it', async () => {
    assert.equal(await inShell("document.querySelector('[data-setting=startWithWindows]').checked"), false);
    await choose('startWithWindows');
    await until('on', () => logins.at(-1)?.openAtLogin === true);
    assert.equal(logins.at(-1).path, process.execPath);
    await choose('startWithWindows');
    await until('off', () => logins.at(-1).openAtLogin === false);
    assert.equal('startWithWindows' in saved(), false);
  });

  console.log('Privacy');
  await step('the blur can be auto, always off or always on, and the button at the top still works', async () => {
    const blurred = async () => (await inPage("getComputedStyle(document.querySelector('#msg-1 span')).filter")) !== 'none';
    const set = async (value, note) => {
      await settings('privacy');
      await choose('blur', value);
      await until(value, () => saved().blur === value);
      await until('note', async () => note.test(await inShell("document.getElementById('blur-note').textContent")));
      await shot(`47-blur-${value}`);
      await press('close-settings');
      await show('whatsapp');
    };
    const button = async (next) => {
      await until('button', () => inShell(`document.getElementById('blur').dataset.next === '${next}'`));
      await press('blur');
    };
    const relock = async () => { whats.quickLock(); whats.win.restore(); await unlock(); await show('whatsapp'); };

    setScreens(true);
    await set('off', /Stays off/);
    await until('clear with two screens', async () => !(await blurred()));
    assert.equal(whats.privacyState(whatsapp).private, false, 'notifications show names');
    setScreens(true, 3);
    await sleep(1200);
    assert.equal(await blurred(), false, 'a third screen changes nothing');
    await relock();
    assert.equal(await blurred(), false, 'nor does locking');
    await button('on');
    await until('turned on', blurred);
    await button('off');
    await until('turned off', async () => !(await blurred()));

    setScreens(false);
    await set('on', /also with one screen/);
    await until('blurred with one screen', blurred);
    assert.equal(await inShell("document.getElementById('status').textContent"), 'Blur on');
    assert.deepEqual(await inShell("[document.getElementById('status').hidden, document.body.classList.contains('blurred')]"), [false, true]);
    await button('off');
    await until('turned off', async () => !(await blurred()));
    await sleep(1200);
    assert.equal(await blurred(), false, 'stays off');
    setScreens(true);
    await until('a new screen', blurred);

    await set('auto', /second screen/);
    await until('blurred with two', blurred);
    setScreens(false);
    await until('clear with one', async () => !(await blurred()));
  });
  await step('the blur strength changes every chat page and Home', async () => {
    const strengths = {};
    setScreens(true);
    for (const strength of ['light', 'normal', 'strong']) {
      await settings('privacy');
      await choose('strength', strength);
      await until(strength, () => saved().strength === strength);
      await sleep(120);
      await shot(`44-strength-${strength}`);
      strengths[strength] = [
        await inPage("getComputedStyle(document.querySelector('#msg-1 span')).filter"),
        await pageOf(telegram)("getComputedStyle(document.querySelector('.message')).textShadow.match(/([\\d.]+)px$/)[1]"),
        await look("style('.soft-text').filter"),
      ];
      await press('close-settings');
      await show('whatsapp');
      await sleep(200);
      await shot(`45-chat-${strength}`);
    }
    setScreens(false);
    assert.deepEqual(strengths, {
      light: ['blur(6.3px)', '12.6', 'blur(5.5px)'], normal: ['blur(7px)', '14', 'blur(6px)'], strong: ['blur(11.2px)', '22.4', 'blur(10px)'],
    });
  });
  await step('the app locks after the chosen time without mouse and keyboard, and never when this is off', async () => {
    let idle = 0;
    const real = powerMonitor.getSystemIdleTime;
    powerMonitor.getSystemIdleTime = () => idle;
    try {
      await settings('privacy');
      idle = 100_000;
      whats.everySecond();
      assert.equal(whats.phase, 'settings', 'off');
      idle = 0;
      await choose('awayMinutes', 5);
      await until('5 minutes', () => saved().awayMinutes === 5);
      await press('close-settings');
      await until('open', () => whats.phase === 'open');
      idle = 299;
      whats.everySecond();
      assert.equal(whats.phase, 'open');
      idle = 300;
      whats.everySecond();
      assert.equal(whats.phase, 'locked');
      idle = 0;
      await unlock();
      await settings('privacy');
      await choose('awayMinutes', 0);
      await until('off again', () => saved().awayMinutes === 0);
    } finally {
      powerMonitor.getSystemIdleTime = real;
    }
  });

  console.log('Notifications');
  const notify = (chat) => pageOf(chat)(`(() => { const n = new Notification('Sara', { body: 'See you at seven', silent: true });
    const r = [n.title, n.body, n instanceof Notification]; n.close(); return r; })()`);
  await step('names in notifications can always be hidden', async () => {
    assert.deepEqual(await notify(whatsapp), ['Sara', 'See you at seven', true].map((value, i) => (i < 2 ? ['WhatsApp', 'New message'][i] : value)), 'hidden in Settings, as in every locked state');
    await press('close-settings');
    await until('shown', async () => (await notify(whatsapp))[0] === 'Sara');
    await settings('notifications');
    await choose('hideNames');
    await until('saved', () => saved().hideNames);
    await press('close-settings');
    await until('open', () => whats.phase === 'open');
    await sleep(150);
    assert.deepEqual((await notify(whatsapp)).slice(0, 2), ['WhatsApp', 'New message']);
    await settings('notifications');
    await choose('hideNames');
    await until('off', () => !saved().hideNames);
  });
  await step('one account can be quiet: Windows shows nothing, Home still does', async () => {
    await inShell("document.querySelector('#loud [data-item=telegram] input').click()");
    await until('quiet', () => whats.store.accounts.some((account) => account.id === 'telegram' && account.quiet));
    await sleep(120);
    const before = whats.inbox.messages.length;
    assert.equal((await notify(telegram))[2], false, 'not a real notification');
    assert.equal((await notify(whatsapp))[2], true);
    await until('both on Home', () => whats.inbox.messages.length === before + 2);
    // Pages also use these parts of a notification, and nothing may break.
    assert.equal(await pageOf(telegram)("(() => { const n = new Notification('x'); n.onclick = () => {}; n.addEventListener('close', () => {}); n.close(); return typeof n.onclick; })()"), 'function');
    await settings('accounts');
    await inShell("(() => { const name = document.querySelector('#names [data-item=telegram] input'); name.value = 'Shop'; name.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await until('renamed, still quiet', () => whats.store.accounts.some((account) => account.name === 'Shop' && account.quiet));
    await settings('notifications');
    await inShell("document.querySelector('#loud [data-item=telegram] input').click()");
    await until('loud', () => !whats.store.accounts.some((account) => account.quiet));
  });

  console.log('Closing');
  await step('with "Keep running", the X button locks and hides, and the icon opens it again', async () => {
    assert.equal(whats.tray, null);
    await settings('general');
    await choose('keepRunning');
    await until('icon', () => whats.tray);
    await press('close-settings');
    await until('open', () => whats.phase === 'open');
    whats.win.close();
    assert.deepEqual([whats.win.isDestroyed(), whats.win.isVisible(), whats.phase], [false, false, 'locked']);
    await until('offline', () => inPage('document.hidden'));
    assert.deepEqual((await notify(whatsapp)).slice(0, 2), ['WhatsApp', 'New message'], 'still arrives, without the name');
    whats.tray.emit('click');
    assert.equal(whats.win.isVisible(), true);
    await unlock();
  });
  await step('turning it off takes the icon away', async () => {
    await settings('general');
    await choose('keepRunning');
    await until('gone', () => whats.tray === null);
  });

  console.log('Safety');
  await step('nothing but the real settings and values is accepted', async () => {
    const before = JSON.stringify(whats.store.data);
    for (const [name, value] of [['theme', 'pink'], ['awayMinutes', 1], ['awayMinutes', '5'], ['strength', 0], ['blur', true], ['blur', 'never'], ['hide', 'yes'], ['constructor', true], ['startWithWindows', 1], ['accounts', []]]) {
      assert.deepEqual(await inShell(`window.lockApp.set(${JSON.stringify(name)}, ${JSON.stringify(value)})`), { error: 'Unknown setting.' }, name);
    }
    assert.equal(JSON.stringify(whats.store.data), before);
  });
  await step('the site icons are asked for once, without cookies, and shown', async () => {
    const asked = seen.filter(({ pathname }) => pathname === '/favicon.ico');
    assert.equal(asked.length, 2);
    assert.ok(asked.every(({ headers }) => !headers.cookie));
    assert.equal(await inShell("[...document.querySelectorAll('#names img')].every((image) => image.src.startsWith('data:image/x-icon') && image.naturalWidth > 0)"), true);
  });
  await step('the smallest window still shows every setting', async () => {
    const size = whats.win.getSize();
    whats.win.setSize(640, 480);
    for (const page of ['general', 'accounts', 'privacy', 'notifications', 'updates', 'about']) {
      await settings(page);
      await sleep(120);
      await shot(`46-small-${page}`);
      const outside = await inShell(`[...document.querySelectorAll('#settings *')].filter((element) => element.getClientRects().length
        && element.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map((element) => element.id || element.className || element.textContent.slice(0, 30))`);
      assert.deepEqual(outside, [], page);
    }
    whats.win.setSize(...size);
  });
  await step('Reset in Settings signs out, removes the password and the settings', async () => {
    await settings('general');
    await choose('strength', 'strong').catch(() => {});
    await choose('startWithWindows');
    await until('on', () => logins.at(-1).openAtLogin);
    await settings('about');
    await press('open-reset');
    await press('reset-confirm');
    await until('setup', async () => whats.phase === 'setup' && (await shown()) === 'setup');
    assert.deepEqual([whats.store.hasPassword, saved().strength, logins.at(-1).openAtLogin, whatsapp.view], [false, 'normal', false, null]);
    assert.equal(await errorIn('setup'), '');
  });
  app.once('before-quit', (event) => event.preventDefault());
});
