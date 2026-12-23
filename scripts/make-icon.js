'use strict';
// Draws src/icon.ico from the app's own logo, in every size Windows uses.
// Run: npm run icon

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
// The same shape as in src/shell/index.html, without see-through parts.
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="1.5 2.5 21 20">
  <path d="M12 3H6a4 4 0 0 0-4 4v7a4 4 0 0 0 4 4v4l5-4h1z" fill="#2a6fb0"/>
  <path d="M12 3h6a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-6z" fill="#a9c5df"/></svg>`;

const draw = (svg, sizes) => new Promise((resolve, reject) => {
  const picture = new Image();
  picture.onerror = reject;
  picture.onload = () => resolve(sizes.map((size) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    canvas.getContext('2d').drawImage(picture, 0, 0, size, size);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  picture.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
});

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const wide = LOGO.replace('<svg ', '<svg width="256" height="256" ');
  const pictures = (await window.webContents.executeJavaScript(`(${draw})(${JSON.stringify(wide)}, ${JSON.stringify(SIZES)})`))
    .map((text) => Buffer.from(text, 'base64'));

  // An .ico file: a short list of the pictures, then the pictures themselves.
  const head = Buffer.alloc(6 + 16 * SIZES.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(SIZES.length, 4);
  let at = head.length;
  SIZES.forEach((size, i) => {
    const entry = 6 + 16 * i;
    head.writeUInt8(size % 256, entry);
    head.writeUInt8(size % 256, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(pictures[i].length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += pictures[i].length;
  });
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'icon.ico'), Buffer.concat([head, ...pictures]));
  console.log('Icon saved');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
