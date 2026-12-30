'use strict';
// Suggests who an email can go to while the user types, from the emails that the app knows:
// whom the user wrote to, and who wrote to the user.

const MOST = 6;
const DAY = 86_400_000;
const HALF = 60 * DAY; // an email that is this old counts half
// How much each kind of email says about a person. own: an account of the user.
const WORTH = { sent: 5, own: 1, primary: 1, other: 0.2 };
// Nobody reads what goes to these.
const ROBOT = /^(?:.*[._+-])?(?:no[._-]?reply|do[._-]?not[._-]?reply|mailer-daemon|postmaster|bounces?|notifications?|notify|newsletters?|unsubscribe)(?:[._+-].*)?$/i;

// In one form and without marks, so "jose" finds José and "احمد" finds أحمد.
const fold = (text) => text.normalize('NFKD').replace(/[\p{M}\u0640]/gu, '').toLowerCase()
  .replace(/ة/g, 'ه').replace(/[ىی]/g, 'ي').replace(/ک/g, 'ك');

const startsIn = (word, text) => {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1])) return true;
  return false;
};
// 3: the name of the person starts with it, or a part of the name. 2: the company does, as in
// sara@company.com. 1: it is inside the name. 0: it is not there. Nobody looks for the "com"
// that nearly all have, and one letter alone is inside nearly every name.
function placeOf(word, { name, address }) {
  const [own, domain] = fold(address).split('@');
  const names = `${fold(name)} ${own}`;
  if (/[@.]/.test(word)) return startsIn(word, `${names}@${domain}`) ? 3 : 0;
  if (startsIn(word, names)) return 3;
  if (word.length < 2) return 0;
  return startsIn(word, domain.replace(/\.[^.]*$/, '')) ? 2 : Number(names.includes(word));
}

// uses: each { name, address, at, kind }, one for every email with a person in it. typed: what
// is in the field so far. leave: addresses that are there already.
// Returns the best ones, each { name, address }.
function suggest(uses, typed, leave = [], now = Date.now()) {
  const words = fold(typed).split(/[\s<>"]+/).filter(Boolean);
  if (!words.length) return [];
  const out = new Set(leave.map((address) => address.toLowerCase()));
  const people = new Map();
  for (const { name, address, at, kind } of uses) {
    const key = address.toLowerCase();
    if (out.has(key) || !/^[^\s@]+@[^\s@]+$/.test(key) || (kind !== 'sent' && ROBOT.test(key.split('@')[0]))) continue;
    const person = people.get(key) ?? { name: '', namedAt: -1, address, worth: 0 };
    person.worth += WORTH[kind] * 0.5 ** (Math.max(0, now - at) / HALF);
    if (name && name.toLowerCase() !== key && at > person.namedAt) Object.assign(person, { name, namedAt: at });
    people.set(key, person);
  }
  return [...people.values()]
    .map((person) => ({ ...person, place: Math.min(...words.map((word) => placeOf(word, person))) }))
    .filter(({ place }) => place > 0)
    .sort((a, b) => b.place - a.place || b.worth - a.worth || a.address.localeCompare(b.address))
    .slice(0, MOST).map(({ name, address }) => ({ name, address }));
}

module.exports = { suggest };
