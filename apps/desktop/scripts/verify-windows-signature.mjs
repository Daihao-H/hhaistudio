#!/usr/bin/env node
/* Verify Authenticode signatures of a built Windows installer, its app exe and the NSIS uninstaller.
 * Trust-chain status is deliberately not required: a self-signed test certificate is valid for a test build.
 * Usage: node verify-windows-signature.mjs <out-dir> <expected-thumbprint>
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { version } = JSON.parse(readFileSync(new URL('../../../packages/openfilm/package.json', import.meta.url), 'utf8'));
const out = resolve(process.argv[2] ?? '');
const expected = (process.argv[3] ?? '').trim().toUpperCase();
if (!out || !expected) {
  console.error('usage: node verify-windows-signature.mjs <out-dir> <expected-thumbprint>');
  process.exit(2);
}

const files = [
  join(out, `HHAIStudio-v${version}-setup.exe`),
  join(out, 'win-unpacked', 'HHAIStudio.exe'),
  join(out, 'win-unpacked', 'Uninstall HHAIStudio.exe'),
].filter((file) => existsSync(file));

if (!files.length) throw new Error(`no installers/executables found under ${out}`);
let bad = 0;
for (const file of files) {
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}' -ErrorAction Stop; ` +
    `[pscustomobject]@{ Status = "$($s.Status)"; Thumbprint = "$($s.SignerCertificate.Thumbprint)"; Timestamped = [bool]$s.TimeStamperCertificate } | ConvertTo-Json -Compress`;
  const info = JSON.parse(String(execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' })));
  const ok = info.Status !== 'NotSigned' && info.Status !== 'HashMismatch' && info.Thumbprint?.toUpperCase() === expected && info.Timestamped;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${file.replace(out + '\\', '')}  status=${info.Status} thumb=${info.Thumbprint ?? '-'} timestamp=${info.Timestamped}`);
}
console.log(bad ? `SIGNATURE_GATE: FAIL (${bad})` : 'SIGNATURE_GATE: PASS');
process.exit(bad ? 1 : 0);
