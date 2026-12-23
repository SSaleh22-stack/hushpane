# Hushpane

A lock and a privacy blur for WhatsApp Web and Telegram Web, in one Windows app.

Hushpane is independent. WhatsApp, Meta and Telegram did not make it and do not support it.

## What it does

- **Lock.** Asks for your password when it opens, when Windows locks or sleeps, with Ctrl + Alt + L, and after a time without mouse and keyboard if you want that. Windows Hello can be used too.
- **Offline when minimized.** The chat pages are told that nobody is looking, so you do not appear online. Notifications keep arriving.
- **Blur.** Names, messages and pictures are blurred while a second screen is connected. In Settings you can also keep it always off or always on, and a button turns it on or off at any time. Point at a chat or message to read only that one.
- **Home.** Unread chats and the latest messages of all accounts on one page. Up to two accounts in each app.
- **Send to several chats.** Up to 20 chats, one after the other, with a pause of 5 to 60 seconds.
- **Themes and settings.** Light, dark or the same as Windows.

## Install

Download `HushpaneSetup.exe` from the newest release and open it. It needs Windows 10 or 11, 64-bit.

The installer has no paid certificate, so Windows may show "Windows protected your PC". Then choose "More info" and "Run anyway", but only for a file that comes from this page.

New versions are found inside the app. Each one is signed, and the app refuses files without the right signature.

## Good to know

- WhatsApp does not allow automatic messages. It can restrict or ban a number for them. Only send to people who expect to hear from you.
- The password keeps other people out of the app on your PC. It does not encrypt the sign-ins on the disk, so also use a Windows password.
- "Offline" and "blur" depend on the web pages of WhatsApp and Telegram. If those pages change, an update of Hushpane may be needed.
- There are no servers, accounts, ads or statistics. The app opens the two official web pages, and asks GitHub for new versions, which you can turn off.
- To remove it: first choose "Reset the app" in Settings, About. That signs out and removes your password. Then uninstall Hushpane in Windows Settings.

## Build it yourself

You need Node.js 22.12 or newer on Windows. The app uses Electron and the tools of the Electron team, nothing else.

```
npm ci
npm test
npm run build
npm run installer
```

`npm run release` signs an update. It needs the maker's secret key, which is not in this project. For a version of your own, make your own key with `node scripts/signing-key.js` after deleting `src/update-key.js`, and write your project's name in `src/project.js`.
