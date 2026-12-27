'use strict';
// Runs every test, some side by side: at most five, and one for every two processor cores.

const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const electron = require('electron');
const waiting = [
  ...['unit', 'sound', 'mail', 'main-mail', 'outlook'].map((name) => [name, process.execPath, ['--test', `test/${name}.test.js`]]),
  ...['send', 'send-more', 'read', 'read-left', 'read-more', 'files', 'files-more', 'files-closed', 'settings', 'accounts', 'run', 'telegram', 'updates'].map((name) => [name, electron, [`test/${name}.js`]]),
];
let failed = 0;

const run = ([name, program, args]) => new Promise((resolve) => {
  let output = '';
  const start = Date.now();
  const test = spawn(program, args, { cwd: root });
  for (const stream of [test.stdout, test.stderr]) stream.on('data', (part) => { output += part; });
  test.on('close', (code) => {
    if (code) failed += 1;
    // Chromium writes its own lines, which say nothing about the app.
    console.log(`\n=== ${name}: ${code ? 'FAILED' : 'passed'} in ${Math.round((Date.now() - start) / 1000)} s\n${output.split('\n').filter((line) => !/:(ERROR|WARNING):/.test(line)).join('\n').trim()}`);
    resolve();
  });
});
const worker = async () => { while (waiting.length) await run(waiting.shift()); };

const side = Math.min(5, Math.max(1, Math.floor(os.availableParallelism() / 2)));
Promise.all(Array.from({ length: side }, worker)).then(() => {
  console.log(failed ? `\n${failed} test files FAILED` : '\nAll test files passed');
  process.exit(failed ? 1 : 0);
});
