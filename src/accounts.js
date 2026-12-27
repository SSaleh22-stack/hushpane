'use strict';
// The list of accounts: up to five in each app. Each has a fixed id, which also names the place
// on this PC where its sign-in is kept.

const APPS = { whatsapp: 'WhatsApp', telegram: 'Telegram', gmail: 'Gmail', outlook: 'Outlook' };
const CHATS = ['whatsapp', 'telegram'];
const MOST = 5; // in each app; also in shell/settings.js
const MAX_NAME = 20;

const idsOf = (app) => Array.from({ length: MOST }, (_, i) => (i ? `${app}-${i + 1}` : app));
const ALL_IDS = Object.keys(APPS).flatMap(idsOf);
const appOf = (id) => id.split('-')[0];
const isChat = (id) => CHATS.includes(appOf(id));
// These accounts are a web page that stays open. The others, Gmail, are only a list of emails.
const hasPage = (id) => isChat(id) || appOf(id) === 'outlook';

function cleanName(name) {
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim() : '';
}

const defaults = () => CHATS.map((id) => ({ id, name: APPS[id] }));

// A list without a chat account, also a missing or damaged one, gets one in each chat app.
function readAccounts(saved) {
  const found = new Map();
  for (const item of Array.isArray(saved) ? saved : []) {
    if (!item || !ALL_IDS.includes(item.id)) continue;
    // quiet: no notifications from this account. Home still shows its messages.
    found.set(item.id, { id: item.id, name: cleanName(item.name) || APPS[appOf(item.id)], ...(item.quiet === true && { quiet: true }) });
  }
  const accounts = ALL_IDS.filter((id) => found.has(id)).map((id) => found.get(id));
  return accounts.some(({ id }) => isChat(id)) ? accounts : [...defaults(), ...accounts];
}

// Returns the new list and the new account's id, or nothing if the app has no room.
function addAccount(accounts, app, name) {
  if (!Object.hasOwn(APPS, app)) return null;
  const id = idsOf(app).find((free) => !accounts.some((account) => account.id === free));
  if (!id) return null;
  const names = accounts.filter((account) => appOf(account.id) === app).map((account) => account.name);
  let own = APPS[app]; // without a name: "Telegram", then "Telegram 2" and so on
  for (let i = 2; names.length && (i === 2 || names.includes(own)); i += 1) own = `${APPS[app]} ${i}`;
  return { id, accounts: readAccounts([...accounts, { id, name: cleanName(name) || own }]) };
}

// The list with one account changed.
const changeAccount = (accounts, id, change) => readAccounts(accounts.map((account) => (account.id === id ? { ...account, ...change } : account)));

// "Work (WhatsApp)", or just "WhatsApp" when it has no name of its own.
const fullName = ({ id, name }) => (name === APPS[appOf(id)] ? name : `${name} (${APPS[appOf(id)]})`);

const hasTwin = (accounts, id) => accounts.some((account) => account.id !== id && appOf(account.id) === appOf(id));

module.exports = {
  ALL_IDS, APPS, addAccount, appOf, changeAccount, cleanName, fullName, hasPage, hasTwin, isChat, readAccounts,
};
