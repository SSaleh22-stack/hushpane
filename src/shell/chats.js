'use strict';
// The list of chats to choose from: the account, a search field and a row for each chat.
// "Send to several chats" and files from Windows both have one.

const some = (count) => `${count} chat${count === 1 ? '' : 's'}`;
const placeOf = (account) => (account.name === account.appName ? account.name : `${account.name}, ${account.appName}`);
const stateOf = (id) => accounts.find((account) => account.id === id)?.state;

class ChatList {
  #chats = []; // of the chosen account
  #reading = 0; // counts the lists that were asked for, so an old answer is not used
  #wasReady = false; // the chosen account, when its chats were asked for
  #changed;

  // most: how many chats can be chosen. notReady: what to do about an account that is not
  // signed in. changed: called when other chats are chosen.
  constructor(form, { most, notReady, changed }) {
    this.from = form.elements.account;
    this.search = form.elements.search;
    this.box = form.querySelector('.chats');
    this.note = form.querySelector('.hint');
    this.most = most;
    this.notReady = notReady;
    this.#changed = changed;
    this.picked = new Set(); // ids, in the order in which they were chosen
    this.account = null;
    this.from.addEventListener('change', () => this.#read());
    this.search.addEventListener('input', () => this.draw());
    this.search.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
    this.box.addEventListener('change', ({ target }) => {
      const { item } = target.closest('[data-item]').dataset;
      if (this.most === 1) this.picked.clear();
      if (target.checked) this.picked.add(item);
      else this.picked.delete(item);
      this.draw();
    });
  }

  nameOf(id) { return this.#chats.find((chat) => chat.id === id).name; }

  draw() {
    const looking = this.search.value.trim().toLocaleLowerCase();
    const found = this.#chats.filter((chat) => chat.name.toLocaleLowerCase().includes(looking));
    fill(this.box, 'chat', found, (row, chat) => {
      const box = row.querySelector('input');
      if (this.most === 1) Object.assign(box, { type: 'radio', name: 'chat' });
      box.checked = this.picked.has(chat.id);
      box.disabled = chat.twin || (this.most > 1 && this.picked.size >= this.most && !box.checked);
      put(row.querySelector('.private'), chat.name);
      put(row.querySelector('small'), chat.twin ? 'Two chats have this name' : chat.group ? 'Group' : '');
    });
    if (this.#chats.length) put(this.note, found.length ? '' : 'No chat has this name.');
    this.#changed();
  }

  async #read() {
    const turn = this.#reading += 1;
    this.#chats = [];
    this.picked.clear();
    this.account = this.from.value;
    const state = stateOf(this.account);
    this.#wasReady = state === 'ready';
    put(this.note, this.#wasReady ? 'Reading your chats…' : state === 'loading' ? 'This account is still loading…'
      : `This account is not ready. Open it to see if it is signed in, ${this.notReady}.`);
    this.draw();
    if (!this.#wasReady) return; // update tries again when it is
    let result;
    try { result = await app.listChats(this.account); } catch { result = { error: 'Something went wrong. Please try again.' }; }
    if (turn !== this.#reading) return;
    this.#chats = result.chats ?? [];
    put(this.note, result.error ?? '');
    this.draw();
  }

  // The screen has just come to the front. again: with the list and the choice it had before.
  open(again = false) {
    this.#wasReady = true; // not yet asked
    this.from.replaceChildren(...accounts.map((account) => new Option(placeOf(account), account.id)));
    // After the form was emptied, which happens when a screen comes to the front.
    queueMicrotask(() => {
      if (again && this.#chats.length && stateOf(this.account)) {
        this.from.value = this.account;
        this.draw();
        return;
      }
      this.from.value = (accounts.find((account) => account.state === 'ready') ?? accounts[0]).id;
      this.#read();
    });
  }

  // While the screen is in front: the account may have become ready.
  update() { if (!this.#wasReady && stateOf(this.from.value) === 'ready') this.#read(); }

  // So no names stay behind.
  forget() {
    this.#reading += 1;
    if (!this.#chats.length) return;
    this.#chats = [];
    this.picked.clear();
    this.draw();
  }
}
