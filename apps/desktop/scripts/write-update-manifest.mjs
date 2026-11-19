// @ts-check
/**
 * Write the update manifest from a finished installer (D-12): its size and SHA256, the version and versionCode, the
 * release note, and whether the update is forced.
 *
 *   node apps/desktop/scripts/write-update-manifest.mjs \
 *     --installer dist\HHAIStudio-v0.5.0-setup.exe --version 0.5.0 --code 500 \
 *     --note "..." [--force] --base-url http://192.168.1.100:3000/update \
 *     --out local_cdn_root\update\update-manifest.json
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { sha256File } from '../src/runtime/hash.mjs';

function args(argv) {
  const said = {};
  for (let i = 0; i < argv.length; i++) {
    const one = argv[i];
    if (!one.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { said[one.slice(2)] = next; i++; }
    else said[one.slice(2)] = true;
  }
  return said;
}

const said = args(process.argv.slice(2));
const installer = said.installer ? resolve(String(said.installer)) : '';
if (!installer || !existsSync(installer)) {
  console.error('usage: --installer <setup.exe> --version <0.5.0> --code <500> [--note] [--force] [--base-url] [--out]');
  process.exit(2);
}
const version = String(said.version ?? '');
const code = Number(said.code ?? 0);
if (!version || !Number.isFinite(code) || code <= 0) {
  console.error('--version and a positive --code are required');
  process.exit(2);
}
const out = resolve(String(said.out ?? 'local_cdn_root/update/update-manifest.json'));
const baseUrl = String(said['base-url'] ?? 'http://192.168.1.100:3000/update').replace(/\/+$/, '');
const size = statSync(installer).size;
const sha256 = await sha256File(installer);
const file = basename(installer);
const manifest = {
  schemaVersion: '1.0',
  channel: String(said.channel ?? 'stable'),
  latestVersion: version,
  versionCode: Math.floor(code),
  releaseNote: String(said.note ?? ''),
  forceUpdate: said.force === true,
  minSupportedVersion: String(said['min-version'] ?? ''),
  size,
  sha256,
  downloadUrl: `${baseUrl}/${file}`,
  publishedAt: new Date().toISOString(),
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${file}  ${(size / 1024 / 1024).toFixed(1)} MiB  v${version} (${code})  sha256 ${sha256}`);
console.log(`manifest: ${out}`);
