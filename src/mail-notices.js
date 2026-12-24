'use strict';
// Windows notifications for new emails. Only those in Gmail's Primary tab get one.

const MOST = 3; // for one account at a time; more become one notification
const MOST_LIVE = 50;

class MailNotices {
  #Notification;
  #open;
  #live = new Map(); // each one that Windows may still have: { hidden, id }

  // Notification: Electron's own. open: called with the email that was clicked, or without.
  constructor({ Notification, open }) {
    this.#Notification = Notification;
    this.#open = open;
  }

  // id: the account. hidden: no names and no text. account: its name, when there is more than one.
  tell(emails, { id, hidden, account }) {
    const loud = emails.filter(({ primary }) => primary);
    if (!loud.length) return;
    const about = { id, hidden };
    if (hidden) this.#show('Mail', loud.length === 1 ? 'New email' : `${loud.length} new emails`, loud.length === 1 ? loud[0] : null, about);
    else if (loud.length > MOST) this.#show(account ? `Mail (${account})` : 'Mail', `${loud.length} new emails`, null, about);
    else for (const email of loud) this.#show(account ? `${email.from} (${account})` : email.from, email.subject || 'No subject', email, about);
  }

  #show(title, body, email, about) {
    const notice = new this.#Notification({ title, body });
    const forget = () => this.#live.delete(notice);
    notice.on('click', () => { forget(); this.#open(email); });
    // After a while Windows takes it off the screen, but keeps it in its list with the names.
    notice.on('close', (details) => { if (details?.reason !== 'timedOut') forget(); });
    notice.on('failed', forget);
    this.#live.set(notice, about); // without this, a click on it could get lost
    if (this.#live.size > MOST_LIVE) this.#close([...this.#live.keys()][0]);
    notice.show();
  }

  #close(notice) {
    this.#live.delete(notice);
    notice.close();
  }

  // The app was locked or the blur came on: names must not stay on the screen, nor in
  // Windows' own list.
  hide() { for (const [notice, { hidden }] of this.#live) if (!hidden) this.#close(notice); }

  // The account was removed. Without an id: all of them.
  forget(id) { for (const [notice, about] of this.#live) if (!id || about.id === id) this.#close(notice); }
}

module.exports = { MailNotices };
