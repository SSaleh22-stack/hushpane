'use strict';
// Makes build/share: the small program and the signed package that put Hushpane in the
// "Share" window of a PC. share/setup.ps1 then adds them to that PC. Needs the Windows SDK.
//
// The certificate is made here, only for this one package. Its secret key exists in memory and
// for a moment in a file with a random password, and is gone when this script ends.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compile, net, windows } = require('./build-helper');

const root = path.join(__dirname, '..');
const from = (...names) => path.join(root, 'share', ...names);
const out = path.resolve(root, process.argv[2] || path.join('build', 'share'));
const SIGNER = 'CN=Hushpane Share'; // the same as in the two manifests

// The newest tools of the Windows SDK on this PC.
function tool(name) {
  const folder = path.join(process.env['ProgramFiles(x86)'], 'Windows Kits', '10', 'bin');
  const version = fs.readdirSync(folder).filter((one) => fs.existsSync(path.join(folder, one, 'x64', name)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  return path.join(folder, version, 'x64', name);
}

// The biggest picture in the icon of the app is a PNG file as it is.
function logo() {
  const icon = fs.readFileSync(path.join(root, 'src', 'icon.ico'));
  const last = 6 + 16 * (icon.readUInt16LE(4) - 1);
  return icon.subarray(icon.readUInt32LE(last + 12), icon.readUInt32LE(last + 12) + icon.readUInt32LE(last + 8));
}

const MAKE_CERTIFICATE = `
$ErrorActionPreference = 'Stop'
$key = New-Object System.Security.Cryptography.RSACng 3072
$request = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest -ArgumentList $env:SHARE_SIGNER, $key, ([System.Security.Cryptography.HashAlgorithmName]::SHA256), ([System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
$use = New-Object System.Security.Cryptography.OidCollection
[void]$use.Add((New-Object System.Security.Cryptography.Oid '1.3.6.1.5.5.7.3.3'))
$request.CertificateExtensions.Add((New-Object System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension $use, $true))
$request.CertificateExtensions.Add((New-Object System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension $false, $false, 0, $true))
$request.CertificateExtensions.Add((New-Object System.Security.Cryptography.X509Certificates.X509KeyUsageExtension 'DigitalSignature', $true))
$certificate = $request.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddYears(10))
[IO.File]::WriteAllBytes($env:SHARE_KEY, $certificate.Export('Pfx', $env:SHARE_WORD))
[IO.File]::WriteAllBytes($env:SHARE_CER, $certificate.Export('Cert'))
$key.Dispose()
`;

function make() {
  // A new package has a new certificate, which the PC would have to trust again.
  if (fs.existsSync(path.join(out, 'Hushpane Share.msix'))) throw new Error(`There is a package in ${out} already. Remove that folder first.`);
  fs.mkdirSync(out, { recursive: true });
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpane-share-'));
  const key = path.join(temporary, 'key.pfx');
  const word = crypto.randomBytes(24).toString('hex');
  const run = (file, args, env) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
  try {
    compile('Share', [
      ...net('System.Runtime', 'System.Collections', 'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime'),
      ...windows('Foundation', 'ApplicationModel', 'Storage'),
    ], { folder: out, more: ['/target:winexe', `/win32manifest:${from('Share.exe.manifest')}`, `/win32icon:${path.join(root, 'src', 'icon.ico')}`] });

    const content = path.join(temporary, 'content');
    fs.mkdirSync(content);
    fs.copyFileSync(from('AppxManifest.xml'), path.join(content, 'AppxManifest.xml'));
    fs.writeFileSync(path.join(content, 'logo.png'), logo());
    const unsigned = path.join(temporary, 'Hushpane Share.msix');
    run(tool('makeappx.exe'), ['pack', '/o', '/nv', '/d', content, '/p', unsigned]); // /nv: the program is not in it

    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', MAKE_CERTIFICATE], {
      SHARE_SIGNER: SIGNER, SHARE_KEY: key, SHARE_WORD: word, SHARE_CER: path.join(out, 'Hushpane Share.cer'),
    });
    run(tool('signtool.exe'), ['sign', '/fd', 'SHA256', '/f', key, '/p', word, unsigned]);
    fs.copyFileSync(from('setup.ps1'), path.join(out, 'setup.ps1'));
    fs.copyFileSync(unsigned, path.join(out, 'Hushpane Share.msix'));
  } finally {
    if (fs.existsSync(key)) fs.writeFileSync(key, crypto.randomBytes(fs.statSync(key).size));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  console.log(`Ready: ${out}`);
}

make();
