'use strict';
// Opens the real app with stand-in pages and checks "Send to several chats".

const assert = require('node:assert/strict');
const { app, powerMonitor } = require('electron');
const { open, run, sleep, step, until } = require('./harness');

run(async () => {
  const { whats, inShell, pageOf, shown, press, show, submit, setScreens, settings, shot } = await open('Control+Alt+Shift+F8');
  const { whatsapp, telegram } = whats.chats;
  const inWhatsApp = (code) => pageOf(whatsapp)(code);
  const inTelegram = (code) => pageOf(telegram)(code);
  const texts = (selector) => inShell(`[...document.querySelectorAll('${selector}')].map((element) => element.textContent)`);
  const sentIn = (page) => page('window.sent.map(({ to, text }) => [to, text])');

  const pick = (...names) => inShell(`(() => { for (const name of ${JSON.stringify(names)}) {
    const row = [...document.querySelectorAll('#chats > *')].find((one) => one.querySelector('.private').textContent === name);
    if (row.querySelector('input').disabled) throw new Error(name + ' cannot be chosen'); row.querySelector('input').click(); } })()`);
  const type = (id, value) => inShell(`(() => { const field = document.querySelector('${id}'); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const openSend = async (account = 'whatsapp') => {
    if (whats.current !== 'home') await show('home');
    await press('open-send');
    await until('send screen', async () => (await shown()) === 'send');
    await until('chats', async () => (await texts('#chats .private')).length > 0);
    if (account === 'whatsapp') return;
    await inShell(`(() => { const from = document.querySelector('#order select'); from.value = '${account}'; from.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until('other chats', async () => (await texts('#chats .private')).includes('Hana'));
  };
  const ask = async (text, ...names) => {
    await pick(...names);
    await type('#order textarea', text);
    await press('ask');
    await until('question', () => inShell("document.getElementById('confirm').open"));
  };
  const steps = () => inShell("[...document.querySelectorAll('#steps > *')].map((row) => [row.querySelector('.private').textContent, row.dataset.state, row.querySelector('small').textContent])");
  const done = (limit) => until('done', () => whats.sender.state?.done, limit);
  // The real pause is at least five seconds. Only the app's own clock runs faster here.
  const quick = () => { const job = whats.sender.state; assert.ok(job.left <= 5); };

  await until('setup screen', async () => (await shown()) === 'setup');
  setScreens(false);
  await submit('setup', { next: 'sample-pass-1', repeat: 'sample-pass-1' });
  await until('both pages', async () => whats.phase === 'open' && !whatsapp.view.webContents.isLoading() && !telegram.view.webContents.isLoading() && inTelegram('!!document.getElementById("box")'));
  await inTelegram('window.showChats()');
  await until('both signed in', async () => (await inShell('window.lockApp.get()')).accounts.every((account) => account.state === 'ready'));

  console.log('Choosing');
  await step('every chat of a long list is there once, also with emoji and in Arabic', async () => {
    await openSend();
    const names = await texts('#chats .private');
    assert.equal(names.length, 52);
    assert.deepEqual(names.slice(0, 4), ['Sara', 'Omar', 'Lina 🌸', 'Family']);
    assert.ok(names.includes('سارة') && names.at(-1) === 'Zain');
    assert.equal(await inWhatsApp('document.hidden'), true, 'reading the names does not make you look online');
    assert.equal(await inWhatsApp("document.getElementById('pane-side').scrollTop"), 0);
    await shot('50-send');
  });
  await step('two chats with the same name cannot be chosen', async () => {
    const twins = await inShell("[...document.querySelectorAll('#chats > *')].filter((row) => row.querySelector('.private').textContent === 'Ahmed').map((row) => [row.querySelector('input').disabled, row.querySelector('small').textContent])");
    assert.deepEqual(twins, [[true, 'Two chats have this name'], [true, 'Two chats have this name']]);
  });
  await step('search finds chats and keeps what was chosen', async () => {
    await pick('Omar');
    await type('#order input[type=search]', 'person 1');
    assert.equal((await texts('#chats .private')).length, 9);
    await pick('Person 12');
    await type('#order input[type=search]', 'nobody');
    assert.deepEqual([await texts('#chats .private'), await texts('#chats-note')], [[], ['No chat has this name.']]);
    await type('#order input[type=search]', '');
    assert.deepEqual(await inShell("[...document.querySelectorAll('#chats input:checked')].map((box) => box.closest('label').querySelector('.private').textContent)"), ['Omar', 'Person 12']);
    assert.deepEqual(await texts('#order-note'), ['2 chats chosen, about 10 seconds']);
  });
  await step('twenty chats is the most', async () => {
    await pick(...Array.from({ length: 18 }, (_, i) => `Person ${i + 13}`));
    assert.deepEqual(await texts('#order-note'), ['20 chats chosen, about 3 minutes, the most at once']);
    assert.equal(await inShell("[...document.querySelectorAll('#chats input:not(:checked)')].every((box) => box.disabled)"), true);
    assert.match((await inShell("window.lockApp.send({ account: 'whatsapp', chats: Array.from({ length: 21 }, (_, i) => String(i + 10)), text: 'x', pause: 5 })")).error, /up to 20/);
    assert.match((await inShell("window.lockApp.send({ account: 'whatsapp', chats: ['4'], text: 'x', pause: 5 })")).error, /same name/);
    assert.match((await inShell("window.lockApp.send({ account: 'whatsapp', chats: ['length'], text: 'x', pause: 5 })")).error, /not in the list/);
    assert.match((await inShell("window.lockApp.send({ account: 'whatsapp', chats: ['1'], text: 'x', pause: 1 })")).error, /5 to 60/);
    assert.equal(whats.sender.hasJob, false);
  });
  await step('Send needs a message, and then asks once more with the names', async () => {
    await press('send-back');
    await until('Home', async () => (await shown()) === 'home');
    await openSend();
    await pick('Omar');
    assert.equal(await inShell("document.getElementById('ask').disabled"), true);
    await pick('Omar');
    await type('#pause', '5');
    await ask('Hi, we are moving on Saturday.\nThe new address is Garden Street 14 🌸 :)', 'Omar', 'Lina 🌸', 'Zain');
    assert.deepEqual(await texts('#confirm-title, #confirm-names, #confirm-time, #confirm-send'), ['Send this message to 3 chats?', 'Omar, Lina 🌸, Zain',
      'One message every 5 seconds, about 10 seconds in total. You appear online in this account until it is done.', 'Send to 3 chats']);
    assert.equal(await inShell("document.getElementById('confirm-warning').hidden"), false);
    await sleep(150);
    await shot('51-send-question');
    assert.deepEqual(await sentIn(inWhatsApp), [], 'nothing is sent before that');
  });

  console.log('Sending');
  await step('each chat gets the whole message, in order, with the pause in between', async () => {
    await press('confirm-send');
    await until('second one waits', async () => (await steps())[1]?.[1] === 'next');
    quick();
    const now = await steps();
    assert.deepEqual([now[0], now[2]], [['Omar', 'sent', 'Sent'], ['Zain', 'waiting', 'Waiting']]);
    assert.match(now[1][2], /^Sending in [1-5] s$/);
    assert.deepEqual(await texts('#send-title'), ['Sending, 1 of 3 done']);
    await shot('52-sending');
    assert.equal(await inWhatsApp('document.hidden'), false, 'this account is in use');
    assert.equal(await inTelegram('document.hidden'), true, 'the other one is not');
    // A notification that is clicked now must not hide the progress.
    await inWhatsApp("(() => { const n = new Notification('Sara', { silent: true }); n.dispatchEvent(new Event('click')); n.close(); })()");
    await sleep(200);
    assert.equal(await shown(), 'send');
    await done(20_000);
    const text = 'Hi, we are moving on Saturday.\nThe new address is Garden Street 14 🌸 :)';
    assert.deepEqual(await sentIn(inWhatsApp), [['Omar', text], ['Lina 🌸', text], ['Zain', text]]);
    const times = await inWhatsApp('window.sent.map(({ at }) => at)');
    for (const i of [1, 2]) assert.ok(times[i] - times[i - 1] >= 5000 && times[i] - times[i - 1] < 9000, String(times[i] - times[i - 1]));
    assert.equal(await inWhatsApp('window.sent.every(({ online }) => online)'), true);
    await until('result', async () => (await texts('#send-title'))[0] === 'Sent to 3 of 3 chats');
    await until('offline again', () => inWhatsApp('document.hidden'));
    await press('send-done');
    await until('Home', async () => (await shown()) === 'home');
    assert.equal(whats.sender.hasJob, false);
  });
  await step('the text field is empty again after a chat that did not work', async () => {
    await openSend();
    await type('#pause', '5');
    await ask('Left over?', 'Stuck');
    await press('confirm-send');
    await done(20_000);
    assert.deepEqual([(await steps())[0][1], await inWhatsApp("document.getElementById('box').textContent"), await inWhatsApp('window.openChat')], ['failed', '', 'Stuck']);
    await press('send-done');
  });
  await step('a chat with another name, a draft, no text field or a stuck button is skipped, and it says so', async () => {
    const before = (await sentIn(inWhatsApp)).length;
    await openSend();
    await type('#pause', '5');
    await ask('Second message', 'Renamed', 'Draft', 'Closed', 'Stuck', 'سارة');
    await press('confirm-send');
    await done(60_000);
    await until('drawn', async () => (await texts('#send-title'))[0] === 'Sent to 1 of 5 chats');
    assert.deepEqual(await steps(), [
      ['Renamed', 'failed', 'Not sent. The open chat had another name.'],
      ['Draft', 'failed', 'Not sent. There is a draft in this chat.'],
      ['Closed', 'failed', 'Not sent. You cannot write in this chat.'],
      ['Stuck', 'failed', 'Not sent. The send button did not work.'],
      ['سارة', 'sent', 'Sent'],
    ]);
    assert.deepEqual((await sentIn(inWhatsApp)).slice(before), [['سارة', 'Second message']]);
    await shot('53-result');
    assert.equal(await inWhatsApp('window.drafts.Draft'), 'Not finished');
    await press('send-done');
  });

  app.once('before-quit', (event) => event.preventDefault());
});
