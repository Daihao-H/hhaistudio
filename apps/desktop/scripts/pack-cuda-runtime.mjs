// @ts-check
/**
 * Pack one GPU architecture's audiocpp CUDA engine into the archive the client downloads (D-12), fill in its size and
 * SHA256, and put the entry into the CUDA manifest.
 *
 *   node apps/desktop/scripts/pack-cuda-runtime.mjs \
 *     --source F:\HHAiAudio\deps\audio.cpp\cuda12.4 --gpu-arch 8.6 \
 *     --name cuda-12.4-sm86 --cuda-version 12.4 \
 *     --out local_cdn_root\packages --manifest local_cdn_root\manifest.json \
 *     --base-url http://192.168.1.100:3000/packages
 *
 * The archive is a `.tar.zst` of the whole engine folder (exe, ggml backends, CUDA runtime DLLs): the client points
 * HHAI_AUDIOCPP_DIR at the cache folder it unpacks to, so no file lands in the installation folder.
 */
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createZstdCompress } from 'node:zlib';
import { sha256File } from '../src/runtime/hash.mjs';

/** `--name value` pairs, and bare flags. */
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
const source = said.source ? resolve(String(said.source)) : '';
const gpuArch = String(said['gpu-arch'] ?? '');
const name = String(said.name ?? `cuda-${String(said['cuda-version'] ?? '12.4')}-sm${gpuArch.replace('.', '')}`);
const cacheDirName = String(said['cache-dir'] ?? name);
const outDir = resolve(String(said.out ?? 'local_cdn_root/packages'));
const manifestPath = resolve(String(said.manifest ?? 'local_cdn_root/manifest.json'));
const baseUrl = String(said['base-url'] ?? 'http://192.168.1.100:3000/packages').replace(/\/+$/, '');
const os = String(said.os ?? 'win32');
const arch = String(said.arch ?? 'x64');

if (!source || !existsSync(source)) {
  console.error('usage: --source <engine folder with audiocpp_cli.exe and ggml-cuda.dll> --gpu-arch <8.6> [--name] [--out] [--manifest] [--base-url]');
  process.exit(2);
}
for (const required of ['audiocpp_cli.exe', 'audiocpp_server.exe', 'ggml-cuda.dll']) {
  if (!existsSync(join(source, required))) {
    console.error(`${source} has no ${required}: a CUDA package must carry the CUDA engine build.`);
    process.exit(2);
  }
}

mkdirSync(outDir, { recursive: true });
const archiveName = `${name}.tar.zst`;
const archive = join(outDir, archiveName);
if (existsSync(archive)) rmSync(archive, { force: true });

/* tar streams the folder, Node's zstd compresses it, and the file lands in one pass (no 1.9 GB temp tar) */
const tar = spawn(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-cf', '-', '-C', source, '.'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let tarErrors = '';
tar.stderr.on('data', (chunk) => { tarErrors += String(chunk); });
const exited = new Promise((resolvePromise, reject) => {
  tar.once('error', reject);
  tar.once('close', (code) => (code === 0 ? resolvePromise(code) : reject(new Error(tarErrors || `tar stopped with ${code}`))));
});
await pipeline(tar.stdout, createZstdCompress(), createWriteStream(archive));
await exited;

const size = statSync(archive).size;
const sha256 = await sha256File(archive);
const entry = {
  os, arch, gpuArch, name, cacheDirName, archiveName, size, sha256,
  downloadUrl: `${baseUrl}/${archiveName}`,
};

let manifest = { schemaVersion: '1.0', channel: 'stable', cudaVersion: String(said['cuda-version'] ?? '12.4'), minSupportedArch: '6.1', packages: [] };
if (existsSync(manifestPath)) {
  try {
    const kept = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (kept && typeof kept === 'object' && Array.isArray(kept.packages)) manifest = kept;
  } catch (error) {
    console.error(`the manifest at ${manifestPath} is not JSON; a new one is written (${error instanceof Error ? error.message : String(error)}).`);
  }
}
manifest.packages = (Array.isArray(manifest.packages) ? manifest.packages : [])
  .filter((one) => !(one && one.os === os && one.arch === arch && one.gpuArch === gpuArch));
manifest.packages.push(entry);
manifest.packages.sort((a, b) => String(a.gpuArch).localeCompare(String(b.gpuArch), undefined, { numeric: true }));
manifest.updatedAt = new Date().toISOString();
mkdirSync(dirname(manifestPath), { recursive: true });
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`${basename(archive)}  ${(size / 1024 / 1024).toFixed(1)} MiB  sha256 ${sha256}`);
console.log(`manifest: ${manifestPath} (${manifest.packages.length} packages)`);
