'use strict';
// Draws src/icon.ico from the app's own logo, in every size Windows uses.
// Run: npm run icon

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
// The same shapes as in src/shell/index.html: a chat bubble that breaks up into dots.
// In the tiny sizes the many small dots would run together, so those have fewer and bigger ones.
const logo = (view, dash, shapes) => `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="${view}" color="#11898f"
  fill="none" stroke="currentColor" stroke-linecap="round" stroke-dasharray="0 ${dash}">${shapes}</svg>`;
const SMALL = logo('0 0 16 16', 4, `<path d="M8 1H4a3 3 0 0 0-3 3v5a3 3 0 0 0 3 3v3.5L8 12z" fill="currentColor" stroke="none"/>
  <path d="M10.5 2.5v8.1" stroke-width="3"/>
  <path d="M14.2 2.5v8.1" stroke-width="2"/>`);
const BIG = logo('2.5 4.5 56 56', 11, `<path d="M28 6H18A12 12 0 0 0 6 18v18a12 12 0 0 0 11 12v11l11-9.3z" fill="currentColor" stroke="none"/>
  <path d="M34.5 10.5v33.1" stroke-width="8.4"/>
  <path d="M44.5 10.5v33.1" stroke-width="6.4"/>
  <path d="M53 10.5v33.1" stroke-width="4.2"/>`);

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
  const pictures = [];
  for (const [svg, sizes] of [[SMALL, SIZES.filter((size) => size <= 24)], [BIG, SIZES.filter((size) => size > 24)]]) {
    const drawn = await window.webContents.executeJavaScript(`(${draw})(${JSON.stringify(svg)}, ${JSON.stringify(sizes)})`);
    pictures.push(...drawn.map((text) => Buffer.from(text, 'base64')));
  }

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
