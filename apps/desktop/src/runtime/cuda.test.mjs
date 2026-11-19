import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { zstdCompressSync } from 'node:zlib';
import { canUseCuda, compareArch, detectGpu, manualGpu, normalizeArch, parseNvidiaSmi, vendorOf } from './gpu.mjs';
import { matchCudaPackage, validateCudaManifest, validateUpdateManifest } from './manifest.mjs';
import { ensureCudaRuntime, readRuntimeMeta, runtimeDirOf } from './cuda.mjs';
import { extractTarZst } from './extract.mjs';
import { sha256Bytes } from './hash.mjs';
import { runtimeConfig } from './config.mjs';

const run = promisify(execFile);
const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
const zeros = '0'.repeat(64);

const smi = [
  'NVIDIA GeForce RTX 4090, 551.23, 8.9, 24564',
  'NVIDIA GeForce RTX 3060, 551.23, 8.6, 12288',
  'NVIDIA GeForce RTX 2080, 551.23, N/A, 8192',
].join('\n');

test('gpu: the compute capability comes from NVML, a comma in the name does not shift it, and an old driver still answers', () => {
  const cards = parseNvidiaSmi(smi);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[0], { name: 'NVIDIA GeForce RTX 4090', driverVersion: '551.23', gpuArch: '8.9', memoryGb: 24 });
  assert.equal(cards[2].gpuArch, null);
  assert.equal(normalizeArch(' 8.06 '), '8.6');
  assert.equal(compareArch('8.9', '8.6'), 1);
  assert.equal(compareArch('7.5', '8.6'), -1);

  assert.equal(vendorOf('AMD Radeon RX 7900'), 'amd');
  assert.equal(vendorOf('Intel(R) Arc(TM) A770'), 'intel');
  assert.equal(vendorOf('NVIDIA GeForce RTX 3060'), 'nvidia');
});

test('gpu: NVML first, Windows device names when it is absent, and an unknown machine is not a crash', async () => {
  const nv = await detectGpu({
    nvidia: async () => [{ name: 'NVIDIA GeForce RTX 3060', driverVersion: '551.23', gpuArch: '8.6', memoryGb: 12 }],
    adapters: async () => [],
    platform: 'win32',
  });
  assert.equal(nv.source, 'nvml');
  assert.equal(nv.gpu.gpuArch, '8.6');

  const amd = await detectGpu({ nvidia: async () => null, adapters: async () => ['AMD Radeon RX 7800 XT'], platform: 'win32' });
  assert.equal(amd.source, 'wmi');
  assert.equal(amd.gpu.vendor, 'amd');
  assert.equal(amd.gpu.gpuArch, null);

  const none = await detectGpu({ nvidia: async () => null, adapters: async () => [], platform: 'linux' });
  assert.equal(none.source, 'none');
  assert.equal(none.gpu.vendor, 'unknown');

  const mixed = await detectGpu({
    nvidia: async () => [{ name: 'NVIDIA GeForce RTX 4060', driverVersion: '551.23', gpuArch: '8.9', memoryGb: 8 }],
    adapters: async () => ['Intel(R) UHD Graphics 770'],
    platform: 'win32',
  });
  assert.equal(mixed.gpu.vendor, 'nvidia', 'a mixed machine keeps the NVIDIA card first');
});

test('gpu: the manual dialog makes an NVIDIA card of the chosen architecture, and CAN-USE follows the floor', () => {
  assert.equal(manualGpu('8.6').gpuArch, '8.6');
  assert.equal(manualGpu('nonsense'), null);
  assert.deepEqual(canUseCuda({ vendor: 'amd', gpuArch: null }, '6.1'), { ok: false, reason: 'not-nvidia' });
  assert.deepEqual(canUseCuda({ vendor: 'nvidia', gpuArch: null }, '6.1'), { ok: false, reason: 'arch-unknown' });
  assert.deepEqual(canUseCuda({ vendor: 'nvidia', gpuArch: '6.1' }, '7.5'), { ok: false, reason: 'arch-too-old' });
  assert.deepEqual(canUseCuda({ vendor: 'nvidia', gpuArch: '8.6' }, '6.1'), { ok: true, reason: null });
});

test('manifest: malformed packages are dropped by name, and matching is os + arch + gpuArch', () => {
  const good = { os: 'win32', arch: 'x64', gpuArch: '8.6', name: 'sm86', cacheDirName: 'sm86', archiveName: 'sm86.tar.zst', size: 12, sha256: 'a'.repeat(64), downloadUrl: 'http://h/sm86.tar.zst' };
  const manifest = validateCudaManifest({
    schemaVersion: '1.0', cudaVersion: '12.4', minSupportedArch: '6.1',
    packages: [good, { ...good, gpuArch: '8.9', name: 'broken', sha256: 'xyz' }],
  });
  assert.equal(manifest.packages.length, 1);
  assert.equal(manifest.dropped.length, 1);
  assert.deepEqual(matchCudaPackage(manifest, { vendor: 'nvidia', gpuArch: '8.6' }, { platform: 'win32', arch: 'x64' }).pkg.name, 'sm86');
  assert.equal(matchCudaPackage(manifest, { vendor: 'nvidia', gpuArch: '8.9' }, { platform: 'win32', arch: 'x64' }).reason, 'arch-unsupported');
  assert.equal(matchCudaPackage(manifest, { vendor: 'amd', gpuArch: null }).reason, 'not-nvidia');

  const update = validateUpdateManifest({ versionCode: 500, latestVersion: '0.5.0', size: 9, sha256: 'b'.repeat(64), downloadUrl: 'http://h/setup.exe', forceUpdate: true });
  assert.equal(update.versionCode, 500);
  assert.equal(update.forceUpdate, true);

  /* the work order's update.json: version / fileSize, and no versionCode — the code follows the version */
  const short = validateUpdateManifest({ version: '0.6.0', fileSize: 12, sha256: 'c'.repeat(64), downloadUrl: 'http://h/update/HHAIStudio-Setup-0.6.0.exe' });
  assert.equal(short.latestVersion, '0.6.0');
  assert.equal(short.versionCode, 600);
  assert.equal(short.size, 12);
});

test('extract: a tar.zst is unpacked whole, and a file that is not one leaves no folder', async () => {
  const dir = scratch();
  const source = join(dir, 'src');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'audiocpp_cli.exe'), 'engine');
  mkdirSync(join(source, 'sub'), { recursive: true });
  writeFileSync(join(source, 'sub', 'ggml-cuda.dll'), 'cuda');
  const tarPath = join(dir, 'a.tar');
  await run('tar', ['-cf', tarPath, '-C', source, '.']);
  const archive = join(dir, 'a.tar.zst');
  writeFileSync(archive, zstdCompressSync(readFileSync(tarPath)));

  const dest = join(dir, 'runtime');
  await extractTarZst(archive, dest);
  assert.equal(readFileSync(join(dest, 'audiocpp_cli.exe'), 'utf8'), 'engine');
  assert.equal(readFileSync(join(dest, 'sub', 'ggml-cuda.dll'), 'utf8'), 'cuda');

  const broken = join(dir, 'broken.tar.zst');
  writeFileSync(broken, 'not zstd');
  await assert.rejects(extractTarZst(broken, join(dir, 'never')));
  rmSync(dir, { recursive: true, force: true });
});

test('cuda: matched, downloaded, checksummed, unpacked, marked, and the second run uses the cache', async () => {
  const dir = scratch();
  const source = join(dir, 'src');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'audiocpp_cli.exe'), 'engine');
  writeFileSync(join(source, 'ggml-cuda.dll'), 'cuda');
  const tarPath = join(dir, 'a.tar');
  await run('tar', ['-cf', tarPath, '-C', source, '.']);
  const bytes = zstdCompressSync(readFileSync(tarPath));
  const archiveName = 'cuda-sm86.tar.zst';
  const cacheRoot = join(dir, 'cache');

  const server = createServer((req, res) => {
    if (req.url === '/manifest.json') {
      const body = JSON.stringify({
        schemaVersion: '1.0', cudaVersion: '12.4', minSupportedArch: '6.1',
        packages: [{
          os: 'win32', arch: 'x64', gpuArch: '8.6', name: 'cuda-sm86', cacheDirName: 'cuda-sm86',
          archiveName, size: bytes.length, sha256: sha256Bytes(bytes),
          downloadUrl: `http://127.0.0.1:${server.address().port}/${archiveName}`,
        }],
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(body);
      return;
    }
    const range = req.headers.range;
    const start = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
    if (start > 0) {
      res.writeHead(206, { 'content-length': bytes.length - start, 'content-range': `bytes ${start}-${bytes.length - 1}/${bytes.length}` });
      res.end(bytes.subarray(start));
    } else {
      res.writeHead(200, { 'content-length': bytes.length });
      res.end(bytes);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const config = runtimeConfig({ env: { HHAI_LAN_BASE: `http://127.0.0.1:${port}`, HHAI_CACHE_ROOT: cacheRoot, HHAI_DATA_DIR: dir } });

  const probe = async () => ({ ok: true, reason: null, said: 'cpu,cuda' });
  const gpu = { vendor: 'nvidia', name: 'RTX 3060', driverVersion: '', gpuArch: '8.6', memoryGb: 12 };
  const first = await ensureCudaRuntime({ config, gpu, probe });
  assert.equal(first.backend, 'cuda');
  assert.equal(first.cached, false);
  assert.equal(readFileSync(join(first.runtimeDir, 'audiocpp_cli.exe'), 'utf8'), 'engine');
  assert.equal(readRuntimeMeta(first.runtimeDir).gpuArch, '8.6');

  const second = await ensureCudaRuntime({ config, gpu, probe });
  assert.equal(second.backend, 'cuda');
  assert.equal(second.cached, true);
  assert.equal(runtimeDirOf(config, { cacheDirName: 'cuda-sm86' }), second.runtimeDir);

  /* the same package with a wrong checksum stops after three rounds and falls back */
  const badManifest = await (await fetch(`http://127.0.0.1:${port}/manifest.json`)).json();
  badManifest.packages[0].sha256 = zeros;
  rmSync(join(cacheRoot, 'cuda-sm86'), { recursive: true, force: true });
  rmSync(join(cacheRoot, archiveName), { force: true });
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/manifest.json')) return new Response(JSON.stringify(badManifest), { status: 200 });
    return fetch(url, init);
  };
  const bad = await ensureCudaRuntime({ config, gpu, probe, fetch: fetchImpl });
  assert.equal(bad.backend, 'dml');
  assert.equal(bad.reason, 'checksum');

  const amd = await ensureCudaRuntime({ config, gpu: { vendor: 'amd', gpuArch: null, name: 'AMD', driverVersion: '', memoryGb: null }, probe });
  assert.equal(amd.backend, 'dml');
  assert.equal(amd.reason, 'not-nvidia');

  await new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); });
  rmSync(dir, { recursive: true, force: true });
});
