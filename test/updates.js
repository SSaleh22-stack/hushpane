'use strict';
// Opens the real app with stand-in pages and a stand-in for the project's page on GitHub,
// and checks that only updates with the right signature are shown and downloaded.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { extra, open, run, seen, sleep, step, until } = require('./harness');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const other = crypto.generateKeyPairSync('ed25519').privateKey;
process.env.WHATSLOCK_TEST_UPDATE_KEY = publicKey.export({ type: 'spki', format: 'pem' });

const file = crypto.randomBytes(3_000_000);
const offer = (change = {}, { key = privateKey, after = (text) => text, body = file } = {}) => {
  const version = change.version ?? '7.2.0';
  const text = JSON.stringify({
    app: 'hushpane', version, notes: ['<b>Faster</b> start', 'New: two themes'], file: `hushpane-${version}-full.nupkg`,
    size: file.length, sha256: crypto.createHash('sha256').update(file).digest('hex'), ...change,
  });
  extra.clear();
  extra.set('/updates/update.json', { type: 'application/json', body: after(text) });
  extra.set('/updates/update.json.sig', { type: 'text/plain', body: crypto.sign(null, Buffer.from(text), key).toString('base64') });
  if (body) extra.set(`/updates/hushpane-${version}-full.nupkg`, { type: 'application/octet-stream', body });
};

run(async () => {
  const { whats, inShell, shown, press, submit, setScreens, settings, shot } = await open('Control+Alt+Shift+F5');
  const texts = (selector) => inShell(`[...document.querySelectorAll('${selector}')].map((element) => element.textContent)`);
  const error = async () => (await texts('#update-error'))[0];
  const ready = () => inShell("document.getElementById('update-card').hidden ? null : document.getElementById('update-title').textContent");
  const asked = () => seen.filter(({ pathname }) => pathname.startsWith('/updates')).length;
  const check = async () => {
    await until('can check', () => whats.updater.state.status === 'idle');
    const before = asked();
    await whats.updater.check();
    assert.equal(asked(), before + 2);
    await until('drawn', async () => (await inShell("document.getElementById('check-update').disabled")) === false);
  };
  const folder = () => whats.updater.folder;
  const own = require('../package.json').version;

  await until('setup screen', async () => (await shown()) === 'setup');
  setScreens(false);
  whats.everySecond();
  assert.equal(asked(), 0, 'nothing is asked before there is a password');
  await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
  await until('open', () => whats.phase === 'open');

  console.log('Updates');
  await step('it looks once a day, without cookies or anything about you, and says when there is nothing', async () => {
    await settings('updates');
    whats.everySecond();
    await until('no version', async () => (await error()) === 'There is no version on the project page yet.');
    const requests = seen.filter(({ pathname }) => pathname.startsWith('/updates'));
    assert.equal(requests.length, 2);
    for (const { headers } of requests) {
      assert.deepEqual([headers.cookie, headers.referer, headers['user-agent']], [undefined, undefined, 'Hushpane']);
    }
    whats.everySecond();
    assert.equal(asked(), 2, 'not again and again');
  });
  await step('nothing with a wrong signature is shown', async () => {
    const refused = 'An update was found but refused, because its signature is not right.';
    for (const [name, make] of Object.entries({
      'signed by somebody else': () => offer({}, { key: other }),
      'changed after signing': () => offer({}, { after: (text) => text.replace('Faster', 'Faker') }),
      'a space more': () => offer({}, { after: (text) => `${text} ` }),
      'not json': () => offer({}, { after: () => 'hello' }),
      'another app': () => offer({ app: 'other' }),
      'a file from another place': () => offer({ file: '../../evil.nupkg' }),
      'a file with another name': () => offer({ file: 'hushpane-7.2.1-full.nupkg' }),
      'a strange version': () => offer({ version: '7.2.0-beta', file: 'hushpane-7.2.0-beta-full.nupkg' }),
      'no size': () => offer({ size: 0 }),
      'too big': () => offer({ size: 600_000_000 }),
    })) {
      make();
      await check();
      assert.deepEqual([await error(), await ready()], [refused, null], name);
    }
    assert.equal(whats.store.checkedAt, 0, 'and it was not a good check');
  });
  await step('the same or an older version is not an update', async () => {
    for (const version of [own, '1.0.9', '0.9.9']) {
      offer({ version });
      await check();
      assert.deepEqual([await error(), await ready()], ['', null], version);
    }
    assert.deepEqual(await texts('#update-state'), [`You have the newest version, ${own}`]);
    assert.match((await texts('#update-checked'))[0], /today/i);
    assert.equal(whats.updater.isDue, false);
  });
  await step('a newer one is shown with what is new, as plain text', async () => {
    offer();
    await press('check-update');
    await until('ready', async () => (await ready()) === 'Version 7.2.0 is ready');
    assert.deepEqual(await texts('#update-notes li'), ['<b>Faster</b> start', 'New: two themes']);
    await shot('60-update');
    await press('close-settings');
    await until('in the bar', () => inShell("!document.getElementById('update-ready').hidden"));
    await shot('61-update-bar');
    await press('update-ready');
    await until('settings', async () => (await shown()) === 'settings' && (await inShell("!document.getElementById('updates').hidden")));
  });
  await step('Later takes it out of the bar, not out of Settings', async () => {
    await press('update-later');
    await until('gone', () => inShell("document.getElementById('update-ready').hidden"));
    assert.equal(whats.phase, 'open', 'and closes Settings');
    await settings('updates');
    assert.equal(await ready(), 'Version 7.2.0 is ready');
  });
  await step('a file that is not the signed one is deleted and never installed', async () => {
    const changed = Buffer.from(file);
    changed[1_500_000] ^= 1;
    for (const [name, body] of Object.entries({ changed, 'too short': file.subarray(0, 2_000_000), 'too long': Buffer.concat([file, Buffer.from('more')]) })) {
      offer({}, { body });
      await press('update-now');
      await until(name, async () => /not the signed one/.test(await error()));
      assert.equal(fs.existsSync(folder()), false, name);
      assert.equal(whats.phase, 'settings');
    }
    offer({}, { body: null });
    await press('update-now');
    await until('missing', async () => /could not be reached/.test(await error()));
    assert.equal(fs.existsSync(folder()), false);
  });
  await step('the right file goes to the Windows installer with its list', async () => {
    offer();
    await press('update-now');
    // This test does not run from an installed copy, so the last step says so.
    await until('installer', async () => /was not made by the installer/.test(await error()));
    assert.deepEqual(fs.readdirSync(folder()).sort(), ['RELEASES', 'hushpane-7.2.0-full.nupkg']);
    assert.ok(fs.readFileSync(path.join(folder(), 'hushpane-7.2.0-full.nupkg')).equals(file));
    assert.equal(fs.readFileSync(path.join(folder(), 'RELEASES'), 'utf8'),
      `${crypto.createHash('sha1').update(file).digest('hex').toUpperCase()} hushpane-7.2.0-full.nupkg ${file.length}`);
    assert.deepEqual([whats.phase, whats.win.isVisible()], ['settings', true], 'the app goes on');
  });
  await step('while locked, nothing about updates can be started or seen', async () => {
    whats.quickLock();
    whats.win.restore();
    await until('locked', async () => (await shown()) === 'locked');
    const before = asked();
    await inShell('Promise.all([window.lockApp.checkUpdate(), window.lockApp.update(), window.lockApp.updateLater()].map((work) => Promise.resolve(work).catch(() => {})))');
    assert.deepEqual([asked(), (await inShell('window.lockApp.get()')).update], [before, null]);
    await submit('locked', { current: 'sample-pass-1' });
    await until('open', () => whats.phase === 'open');
  });
  await step('the daily look can be turned off', async () => {
    await settings('updates');
    await inShell("document.querySelector('[data-setting=dailyCheck]').click()");
    await until('off', () => whats.store.settings.dailyCheck === false);
    const [before, now] = [asked(), Date.now];
    const inTwoDays = () => {
      Date.now = () => now() + 2 * 24 * 60 * 60_000;
      try { assert.equal(whats.updater.isDue, true); whats.everySecond(); } finally { Date.now = now; }
    };
    inTwoDays();
    await sleep(300);
    assert.equal(asked(), before);
    await inShell("document.querySelector('[data-setting=dailyCheck]').click()");
    await until('on', () => whats.store.settings.dailyCheck);
    inTwoDays();
    await until('asked', () => asked() === before + 2);
  });
  app.once('before-quit', (event) => event.preventDefault());
});
