'use strict';
// The list of accounts: up to two in each chat app. Each has a fixed id, which also
// names the place on this PC where its sign-in is kept.

const APPS = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
const MOST = 2; // in each app
const MAX_NAME = 20;

const idsOf = (app) => Array.from({ length: MOST }, (_, i) => (i ? `${app}-${i + 1}` : app));
const ALL_IDS = Object.keys(APPS).flatMap(idsOf);
const appOf = (id) => id.split('-')[0];

function cleanName(name) {
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim() : '';
}

const defaults = () => Object.entries(APPS).map(([id, name]) => ({ id, name }));

// A missing or damaged list falls back to one account in each app.
function readAccounts(saved) {
  const found = new Map();
  for (const item of Array.isArray(saved) ? saved : []) {
    if (!item || !ALL_IDS.includes(item.id)) continue;
    // quiet: no notifications from this account. Home still shows its messages.
    found.set(item.id, { id: item.id, name: cleanName(item.name) || APPS[appOf(item.id)], ...(item.quiet === true && { quiet: true }) });
  }
  const accounts = ALL_IDS.filter((id) => found.has(id)).map((id) => found.get(id));
  return accounts.length ? accounts : defaults();
}

// Returns the new list and the new account's id, or nothing if the app has no room.
function addAccount(accounts, app, name) {
  if (!Object.hasOwn(APPS, app)) return null;
  const id = idsOf(app).find((free) => !accounts.some((account) => account.id === free));
  if (!id) return null;
  const others = accounts.some((account) => appOf(account.id) === app);
  const wanted = cleanName(name) || (others ? `${APPS[app]} 2` : APPS[app]);
  return { id, accounts: readAccounts([...accounts, { id, name: wanted }]) };
}

// The list with one account changed.
const changeAccount = (accounts, id, change) => readAccounts(accounts.map((account) => (account.id === id ? { ...account, ...change } : account)));

// "Work (WhatsApp)", or just "WhatsApp" when it has no name of its own.
const fullName = ({ id, name }) => (name === APPS[appOf(id)] ? name : `${name} (${APPS[appOf(id)]})`);

const hasTwin = (accounts, id) => accounts.some((account) => account.id !== id && appOf(account.id) === appOf(id));

module.exports = { ALL_IDS, APPS, MOST, addAccount, appOf, changeAccount, cleanName, fullName, hasTwin, readAccounts };
