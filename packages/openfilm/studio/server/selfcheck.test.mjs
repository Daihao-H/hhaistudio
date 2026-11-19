// @ts-check
/**
 * The environment check's own parts: the whole in one word (a failure blocks, a warning or something not known
 * degrades), the engine's version and the card from their programs' words, the CUDA runtime from a folder's files, a
 * port's answer — and the file a report attaches.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cudaOf, overallOf, parseEngineVersion, parseGpu, portBusy, writeSelfCheck } from './selfcheck.mjs';

test('the whole: a failure blocks, a warning or something not known degrades, the rest is ready', () => {
  assert.equal(overallOf([{ status: 'pass' }, { status: 'pass' }]), 'ready');
  assert.equal(overallOf([{ status: 'pass' }, { status: 'warn' }]), 'degraded');
  assert.equal(overallOf([{ status: 'pass' }, { status: 'unknown' }]), 'degraded', 'not knowing is not a failure');
  assert.equal(overallOf([{ status: 'warn' }, { status: 'fail' }]), 'blocked');
  assert.equal(overallOf([{ status: 'unknown' }, { status: 'fail' }]), 'blocked');
  assert.equal(overallOf([]), 'degraded', 'nothing checked is not a pass');
});

test('the engine\'s version comes from its own words', () => {
  assert.equal(parseEngineVersion('audio.cpp 0.9.3\ngit: 41c1f8ff 2026-10-26\nbuild: Release\nbackends: cpu,cuda'), '0.9.3');
  assert.equal(parseEngineVersion('audio.cpp v1.2.0-beta.2\nbackends: cpu'), '1.2.0-beta.2');
  assert.equal(parseEngineVersion('something else\nmore'), 'something else', 'the first line when it does not name itself');
  assert.equal(parseEngineVersion(''), null);
  assert.equal(parseEngineVersion(undefined), null);
});

test('the card, its memory in GiB to a tenth', () => {
  assert.deepEqual(parseGpu('NVIDIA GeForce RTX 4090, 24564\n'), { name: 'NVIDIA GeForce RTX 4090', gb: 24 });
  assert.deepEqual(parseGpu('NVIDIA GeForce RTX 3060, 12288'), { name: 'NVIDIA GeForce RTX 3060', gb: 12 });
  assert.deepEqual(parseGpu('NVIDIA H100, [N/A]'), { name: 'NVIDIA H100', gb: null }, 'memory it could not read is null');
  assert.deepEqual(parseGpu('Some Card'), { name: 'Some Card', gb: null });
  assert.equal(parseGpu(''), null);
  assert.equal(parseGpu(undefined), null);
});

test('the CUDA runtime is what the engine folder carries, by name', () => {
  assert.deepEqual(
    cudaOf(['audiocpp_cli.exe', 'ggml-cuda.dll', 'cudart64_12.dll', 'cublas64_12.dll', 'ggml-base.dll', 'ggml-cpu-haswell.dll']),
    ['ggml-cuda.dll', 'cudart64_12.dll', 'cublas64_12.dll'],
  );
  assert.deepEqual(cudaOf(['ggml-vulkan.dll', 'ggml-cpu.dll']), [], 'a Vulkan build carries none');
  assert.deepEqual(cudaOf([]), []);
});

test('a port says whether something listens on it', async () => {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    assert.equal(await portBusy(port), true, 'its own listener answers');
  } finally {
    await new Promise((done) => server.close(done));
  }
  assert.equal(await portBusy(port), false, 'closed, nothing listens');
});

test('the last check is kept as what each item is and where it stands, nothing said', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-selfcheck-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    const at = writeSelfCheck({
      at: '2026-11-19T00:00:00.000Z',
      overall: 'degraded',
      items: [{ id: 'gpu', status: 'unknown', code: 'gpuUnknown', params: { name: 'x/y' }, fix: 'models' }],
    });
    assert.equal(at, join(home, 'diagnostics.json'));
    const kept = JSON.parse(readFileSync(join(home, 'diagnostics.json'), 'utf8'));
    assert.equal(kept.overall, 'degraded');
    assert.deepEqual(kept.items, [{ id: 'gpu', status: 'unknown', code: 'gpuUnknown' }], 'codes only');
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});
