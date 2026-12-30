# Hushpane

A lock and a privacy blur for WhatsApp Web, Telegram Web, Gmail and Outlook, in one Windows app.

Hushpane is independent. WhatsApp, Meta, Telegram, Google and Microsoft did not make it and do not support it.

## What it does

- **Lock.** Asks for your password when it opens, when Windows locks or sleeps, with Ctrl + Alt + L, and after a time without mouse and keyboard if you want that. Windows Hello can be used too.
- **Offline when minimized.** The chat pages are told that nobody is looking, so you do not appear online. Notifications keep arriving.
- **Blur.** Names, messages and pictures are blurred while a second screen is connected. In Settings you can also keep it always off or always on, and a button turns it on or off at any time. Point at a chat or message to read only that one.
- **Home.** A column for each chat account with its newest messages, one for Mail with the unread emails, and one for each Outlook account with its number. Up to five accounts in each app.
- **Gmail in one inbox.** The emails of all your Gmail accounts in one list, newest first, or only those of one account, in the same tabs as in Gmail: Primary, Promotions, Social, Updates and Forums. One more tab, All mails, has everything in the inbox. Read them, answer them, write new ones with files, open or save the files you got, and mark emails as read or unread. The blur and the lock cover them too.
- **Outlook.** For work and school accounts: Outlook on the web as a page of its own, behind the lock and the blur. Home shows the number of unread emails.
- **Send to several chats.** Up to 20 chats, one after the other, with a pause of 5 to 60 seconds.
- **Mark as read.** Marks the unread chats of all accounts, or of only one, as read in WhatsApp and Telegram themselves, and the unread emails in Primary in Gmail. The other tabs have a button of their own. Muted chats too, archived chats not. It asks first and can be stopped.
- **Files from a folder.** Right-click up to 30 files, choose "Send to" and then Hushpane, and pick a chat. In Windows 11, "Send to" is behind "Show more options". The files wait in the chat until you press send yourself. Settings can take Hushpane out of that menu.
- **Sounds.** The bell at the top mutes the sound of notifications; they still show, and calls still ring. In Settings you can choose one of eight sounds for all messages and emails.
- **Themes and settings.** Light, dark or the same as Windows.

## Install

Download `HushpaneSetup.exe` from the newest release and open it. It needs Windows 10 or 11, 64-bit.

The installer has no paid certificate, so Windows may show "Windows protected your PC". Then choose "More info" and "Run anyway", but only for a file that comes from this page.

New versions are found inside the app. Each one is signed, and the app refuses files without the right signature.

## Good to know

- WhatsApp does not allow automatic messages. It can restrict or ban a number for them. Only send to people who expect to hear from you.
- "Mark as read" uses the command of the page itself, one chat after the other. People see that you read their messages, and that cannot be taken back. In WhatsApp you may appear online for about a minute.
- The password keeps other people out of the app on your PC. It does not encrypt the sign-ins on the disk, so also use a Windows password.
- "Offline" and "blur" depend on the web pages of WhatsApp, Telegram and Outlook. If those pages change, an update of Hushpane may be needed.
- Every WhatsApp, Telegram and Outlook account is a page that stays open, so many accounts need more memory.
- "Do not disturb" in Windows hides notifications, but not the sounds of WhatsApp, Telegram and Outlook or a sound that you chose in Hushpane. Use the bell for that.
- There are no servers, accounts, ads or statistics. The app opens the official web pages of WhatsApp and Telegram, and of Outlook if you add it, asks Google for your emails if you add a Gmail account, and asks GitHub for new versions, which you can turn off.
- To remove it: first choose "Reset the app" in Settings, About. That signs out and removes your password. Then uninstall Hushpane in Windows Settings.

## Gmail

- You sign in on Google's own page in your normal browser. Hushpane never sees your Google password.
- Google shows a warning that it has not verified Hushpane, because that check costs money every year. Hushpane then asks for one permission, to read, write and send your email. It is the smallest one at Google that can also mark emails as read. An email is only sent when you press Send, and Hushpane never deletes one.
- Google gives Hushpane a key for each account. Windows encrypts it for your Windows user. When you remove the account in Settings, Hushpane deletes the key and ends the access at Google. That also signs out Hushpane on your other PCs with the same Gmail account.
- Emails are only kept in memory and never saved on the PC, except the files that you open or save. That is also true for the email you are writing: it stays when Hushpane locks, but not when you close Hushpane for good. It asks before that. Once a minute, Hushpane asks Google whether anything is new.
- An email can run no code. Pictures from the internet stay hidden until you ask for them, because they tell the sender that you opened the email. Links open in your normal browser.
- Click a file in an email to open it in its Windows program. Hushpane first saves it in your Downloads folder, and it stays there until you delete it. The arrow only saves it. You can choose another folder in Settings, General.
- Files that could run something, such as programs and web pages, can be saved but not opened from an email.
- While you type in To, Cc or Bcc, Hushpane suggests people: first those that you write to often, then the senders in your inbox. For that it reads who got the last 500 emails that you sent. It does not read their text, and keeps the names only in memory.
- The tools below the text are the usual ones: font, size, colours, lists, links, pictures, tables, emoji and more, with the shortcuts of Gmail. Each line runs from right to left or from left to right by its first letter.
- You can write one email at a time, with up to 25 MB of pictures and files. An answer goes out from the account that got the email. What you sent is in Sent in Gmail. Your signature from Gmail is not added.
- To forward an email, open it in Gmail.

## Outlook

- Hushpane opens the official page, outlook.office.com. You sign in there, on Microsoft's page or on the one of your organization. Hushpane never reads or saves that password.
- While you sign in, a line at the top shows the address of the page. Type your password only if you know that address. After the sign-in, only Outlook opens inside the app, and links open in your normal browser.
- Your organization decides where its accounts may be used. If it allows only its own devices or certain browsers, Outlook does not open in Hushpane, and there is no way around that.
- A notification says "New email", not who wrote, because Outlook does not tell Hushpane more. Only for emails with a notification rule in Outlook does it show the sender.
- The number of unread emails is the one next to the Inbox in Outlook. It shows while the list of folders is open there.
- "Mark all as read", "Send to several chats" and files from a folder are not for Outlook. Use Outlook's own page for that.

## In the Windows "Share" window

Windows only shows programs in its "Share" window that carry a certificate it trusts. Hushpane has no paid one, so the installer does not add it there. If you build Hushpane yourself, you can add it on your own PC. You need the Windows SDK, and Hushpane must be installed.

```
node scripts/build-share.js
powershell -ExecutionPolicy Bypass -File build\share\setup.ps1
```

The first line makes a certificate only for this, signs a small package with it and deletes the secret key. The second line lets Windows trust that certificate. Windows asks for administrator rights for that step, because the certificate is then trusted for everyone who uses this PC. `setup.ps1 -Remove` takes both away again. Do this before you uninstall Hushpane.

## Build it yourself

You need Node.js 22.12 or newer on Windows. The app uses Electron and the tools of the Electron team, nothing else.

```
npm ci
npm test
npm run build
npm run installer
```

`npm run release` signs an update. It needs the maker's secret key, which is not in this project. For a version of your own, make your own key with `node scripts/signing-key.js` after deleting `src/update-key.js`, and write your project's name in `src/project.js`.

Gmail needs an app ID from Google, which is not in this project either: Google does not allow that. Without one, everything else works. For your own, make a project in the Google Cloud console, turn on the Gmail API, create an app ID (OAuth client) for a desktop app, and give the path of the file you get in `HUSHPANE_GOOGLE` when you run `npm run build`.
