import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimeConfig } from './config.mjs';
import { createRuntimeLog } from './log.mjs';
import { sha256Bytes, sha256File, verifySha256 } from './hash.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-runtime-'));

test('config: the data folder, the cache, and the CUDA folder the standalone installer writes into', () => {
  const plain = runtimeConfig({ env: { LOCALAPPDATA: 'C:/Users/me/AppData/Local', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(plain.dataDir, 'C:/data');
  assert.equal(plain.cacheRoot, join('C:/data', 'cache'));
  assert.equal(plain.cudaRoot, join('C:/Users/me/AppData/Local', 'HHAIStudio', 'cuda'));

  const overridden = runtimeConfig({ env: { HHAI_CUDA_DIR: 'D:/cuda/', HHAI_CACHE_ROOT: 'D:/cache', HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(overridden.cudaRoot, 'D:/cuda');
  assert.equal(overridden.cacheRoot, 'D:/cache');

  /* no LOCALAPPDATA (a bare test run): the data folder holds it */
  const bare = runtimeConfig({ env: { HHAI_DATA_DIR: 'C:/data' } });
  assert.equal(bare.cudaRoot, join('C:/data', 'cuda'));
});

test('log: one JSON line an event, filtered reads, and a readable diagnostics export', () => {
  const dir = scratch();
  const log = createRuntimeLog({ dir });
  log.info('gpu.enumerated', { gpuArch: '8.6' });
  log.warn('gpu.unreadable', { code: 'timeout' });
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
