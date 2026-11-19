#!/usr/bin/env node
/**
 * `pnpm manifest:hash --file <安装包>` — the work order's hash step: the installer's size and sha256, and (when
 * --version is given) the update.json entry the static server publishes. Reading the file is the only work; a
 * mistyped path fails instead of publishing a zero.
 *
 *   pnpm manifest:hash --file ".release/win-x64/out/HHAIStudio-v0.5.0-setup.exe" --version 0.5.0 \
 *     --url "http://192.168.1.100:3000/update/HHAIStudio-v0.5.0-setup.exe" --out local_cdn_root/update/update.json
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sha256File } from '../apps/desktop/src/runtime/hash.mjs';

const said = process.argv.slice(2);
const argOf = (name) => {
  const at = said.indexOf(name);
  return at >= 0 ? String(said[at + 1] ?? '') : '';
};
const file = argOf('--file');
if (!file) {
  console.error('usage: pnpm manifest:hash --file <installer> [--version 0.5.0] [--url <downloadUrl>] [--out update.json] [--code 500]');
  process.exit(1);
}
/** The app's own rule (src/runtime/updater.mjs): maj*10000 + min*100 + patch. */
const codeOf = (version) => version.split('.').slice(0, 3).reduce((sum, part, index) => sum + (Number(part) || 0) * [10000, 100, 1][index], 0);

const path = resolve(file);
const version = argOf('--version').trim();
const downloadUrl = argOf('--url').trim();
const statedCode = argOf('--code').trim();
const out = argOf('--out').trim();
const entry = {
  ...(version ? { version, versionCode: Number(statedCode) || codeOf(version) } : {}),
  ...(downloadUrl ? { downloadUrl } : {}),
  fileSize: statSync(path).size,
  sha256: await sha256File(path),
};
const saidText = `${JSON.stringify(entry, null, 2)}\n`;
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), saidText);
  console.log(`manifest: ${resolve(out)}`);
} else {
  process.stdout.write(saidText);
}
