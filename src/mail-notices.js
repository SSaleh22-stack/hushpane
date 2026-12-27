'use strict';
// Windows notifications for new emails, which are only those in Gmail's Primary tab.

const MOST = 3; // for one account at a time; more become one notification
const MOST_LIVE = 50;

class MailNotices {
  #Notification;
  #open;
  #isSilent;
  #live = new Map(); // each one that Windows may still have: { hidden, id }

  // Notification: Electron's own. open: called with the email that was clicked, or without.
  // isSilent: whether Windows must not play its own sound now.
  constructor({ Notification, open, isSilent = () => false }) {
    this.#Notification = Notification;
    this.#open = open;
    this.#isSilent = isSilent;
  }

  // id: the account. hidden: no names and no text. account: its name, when there is more than one.
  tell(emails, { id, hidden, account }) {
    const about = { id, hidden };
    if (hidden) this.#show('Mail', emails.length === 1 ? 'New email' : `${emails.length} new emails`, emails.length === 1 ? emails[0] : null, about);
    else if (emails.length > MOST) this.#show(account ? `Mail (${account})` : 'Mail', `${emails.length} new emails`, null, about);
    else for (const email of emails) this.#show(account ? `${email.from} (${account})` : email.from, email.subject || 'No subject', email, about);
  }

  // Without a name, so it can be shown at any time.
  tellNotSent(id) { this.#show('Mail', 'An email was not sent. Open Mail to see why.', null, { id, hidden: true }); }

  #show(title, body, email, about) {
    const notice = new this.#Notification({ title, body, silent: this.#isSilent() });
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
