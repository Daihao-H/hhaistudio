import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimeConfig, manifestUrls } from './config.mjs';
import { createRuntimeLog } from './log.mjs';
import { sha256Bytes, sha256File, verifySha256 } from './hash.mjs';
import { availableBytes, DiskSpaceError, ensureSpace } from './disk.mjs';
import { commitDownload, downloadWithResume, DownloadError } from './downloader.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-runtime-'));

async function serve(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}` };
}

const stop = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });

test('config: one switch picks the LAN or the online base, and both manifests follow it', () => {
  const lan = runtimeConfig({ env: { HHAI_LAN_DEBUG: '1', HHAI_LAN_BASE: 'http://192.168.1.100:3000/', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(lan.lanDebug, true);
  assert.equal(lan.cudaManifestUrl, 'http://192.168.1.100:3000/manifest.json');
  assert.equal(lan.updateManifestUrl, 'http://192.168.1.100:3000/update/update-manifest.json');

  const online = runtimeConfig({ env: { HHAI_LAN_DEBUG: '0', HHAI_ONLINE_BASE: 'https://cdn.example.com/hhaistudio/', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(online.lanDebug, false);
  assert.equal(online.cudaManifestUrl, 'https://cdn.example.com/hhaistudio/manifest.json');
  assert.equal(online.updateManifestUrl, 'https://cdn.example.com/hhaistudio/update/update-manifest.json');
  assert.equal(online.cacheRoot, join('C:/data', 'cache'));

  const overridden = runtimeConfig({ env: { HHAI_CACHE_ROOT: 'D:/cache', HHAI_UPDATE_DIR: 'D:/upd', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(overridden.cacheRoot, 'D:/cache');
  assert.equal(overridden.updateDir, 'D:/upd');
  /* the work order's update.json at a server root: an explicit address wins over the base-joined one */
  const direct = runtimeConfig({ env: { UPDATE_MANIFEST_URL: 'http://192.168.1.100:3000/update.json', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(direct.updateManifestUrl, 'http://192.168.1.100:3000/update.json');
  assert.deepEqual(manifestUrls('http://host:1/'), { cuda: 'http://host:1/manifest.json', update: 'http://host:1/update/update-manifest.json' });
});

test('log: one JSON line an event, filtered reads, and a readable diagnostics export', () => {
  const dir = scratch();
  const log = createRuntimeLog({ dir });
  log.info('gpu.enumerated', { gpuArch: '8.6' });
  log.warn('manifest.cuda-failed', { code: 'timeout' });
  log.error('cuda.init-failed', { reason: 'probe' });

  const onDisk = readFileSync(join(dir, 'runtime.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(onDisk.length, 3);
  assert.equal(onDisk[0].event, 'gpu.enumerated');
  assert.equal(onDisk[1].level, 'warn');

  assert.equal(log.read({ level: 'warn' }).length, 2);
  const to = join(dir, 'diagnostics.txt');
  log.exportDiagnostics({ to, facts: { gpuArch: '8.6' } });
  const written = readFileSync(to, 'utf8');
  assert.match(written, /gpu\.enumerated/);
  assert.match(written, /cuda\.init-failed/);
  rmSync(dir, { recursive: true, force: true });
});

test('hash: the known vector, either case in the manifest, and no match for unreadable files', async () => {
  assert.equal(sha256Bytes(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const dir = scratch();
  const file = join(dir, 'a.bin');
  writeFileSync(file, 'hello');
  const sum = await sha256File(file);
  assert.equal(sum, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  assert.equal(await verifySha256(file, sum.toUpperCase()), true);
  assert.equal(await verifySha256(file, '0'.repeat(64)), false);
  assert.equal(await verifySha256(join(dir, 'missing.bin'), sum), false);
  rmSync(dir, { recursive: true, force: true });
});

test('disk: free space is read, and a file larger than the disk is refused before it starts', () => {
  const dir = scratch();
  const free = availableBytes(dir);
  assert.ok(free === null || free > 0);
  assert.throws(() => ensureSpace(dir, Number.MAX_SAFE_INTEGER, 0), (error) => error instanceof DiskSpaceError && error.code === 'no-space');
  assert.doesNotThrow(() => ensureSpace(dir, 1024, 1024));
  rmSync(dir, { recursive: true, force: true });
});

test('download: a Range answer appends to the .tmp and the file becomes the whole package', async () => {
  const body = Buffer.alloc(64 * 1024, 7);
  let sawRange = '';
  const { server, url } = await serve((req, res) => {
    sawRange = req.headers.range ?? '';
    const start = Number(/bytes=(\d+)-/.exec(sawRange)?.[1] ?? 0);
    if (start > 0) {
      res.writeHead(206, { 'content-length': body.length - start, 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` });
      res.end(body.subarray(start));
    } else {
      res.writeHead(200, { 'content-length': body.length });
      res.end(body);
    }
  });
  const dir = scratch();
  const save = join(dir, 'pkg.tar.zst');
  writeFileSync(`${save}.tmp`, body.subarray(0, 20 * 1024));
  const seen = [];
  const done = await downloadWithResume(`${url}/pkg`, save, { totalSize: body.length, onProgress: (received) => seen.push(received) });
  assert.match(sawRange, /^bytes=20480-/);
  assert.equal(done.received, body.length);
  assert.equal(done.resumed, true);
  assert.deepEqual(readFileSync(`${save}.tmp`), body);
  assert.ok(seen.at(-1) === body.length);
  commitDownload(`${save}.tmp`, save);
  assert.equal(existsSync(`${save}.tmp`), false);
  assert.deepEqual(readFileSync(save), body);
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
});

test('download: a server that ignores Range starts the file over rather than writing a prefix twice', async () => {
  const body = Buffer.alloc(8 * 1024, 3);
  const { server, url } = await serve((_req, res) => {
    res.writeHead(200, { 'content-length': body.length });
    res.end(body);
  });
  const dir = scratch();
  const save = join(dir, 'pkg.bin');
  writeFileSync(`${save}.tmp`, Buffer.alloc(4096, 9));
  await downloadWithResume(`${url}/x`, save, { totalSize: body.length, retries: 1 });
  assert.deepEqual(readFileSync(`${save}.tmp`), body);
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
});

test('download: a stall is stopped, retried after refreshing the manifest, and reported as stalled', async () => {
  let calls = 0;
  const { server, url } = await serve((_req, res) => {
    calls++;
    res.writeHead(200, { 'content-length': 1024 });
    res.write(Buffer.alloc(128, 1));
    /* never ends: the client's stall timer must stop it */
  });
  const dir = scratch();
  let refreshed = 0;
  await assert.rejects(
    downloadWithResume(`${url}/stall`, join(dir, 'pkg.bin'), {
      totalSize: 1024, stallMs: 120, retries: 2,
      beforeRetry: async () => { refreshed++; return { url: `${url}/stall`, totalSize: 1024 }; },
    }),
    (error) => error instanceof DownloadError && ['stalled', 'incomplete'].includes(error.code),
  );
  assert.equal(calls, 2);
  assert.equal(refreshed, 1);
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
});

test('download: a failed attempt is retried, and the refreshed URL is the one used', async () => {
  const body = Buffer.from('fresh');
  let calls = 0;
  const { server, url } = await serve((req, res) => {
    calls++;
    if (calls === 1) { res.writeHead(500); res.end('no'); return; }
    assert.equal(req.url, '/fresh');
    res.writeHead(200, { 'content-length': body.length });
    res.end(body);
  });
  const dir = scratch();
  const save = join(dir, 'pkg.bin');
  let refreshed = 0;
  await downloadWithResume(`${url}/old`, save, {
    totalSize: body.length, retries: 2, stallMs: 2000,
    beforeRetry: async () => { refreshed++; return { url: `${url}/fresh`, totalSize: body.length }; },
  });
  assert.equal(calls, 2);
  assert.equal(refreshed, 1);
  assert.deepEqual(readFileSync(`${save}.tmp`), body);
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
});
