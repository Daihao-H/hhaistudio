// @ts-check
/**
 * The backend chain: what the engine reports, the fallback order, and when CUDA is left out because the video memory is
 * too small for a voice-codec model.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backendsFor, parseBackends, worthFallback } from './local-backend.mjs';

const FOUND = { dir: 'C:/audio', exe: 'audiocpp_cli.exe', backend: /** @type {'cuda' | 'vulkan'} */ ('cuda') };

test('reads the backends the engine names, in the order they are tried', () => {
  assert.deepEqual(parseBackends('audio.cpp 0.3.1\nbackends: cpu,vulkan,cuda\n'), ['cuda', 'vulkan', 'cpu']);
  assert.deepEqual(parseBackends('backends: cuda'), ['cuda']);
  assert.deepEqual(parseBackends('audio.cpp 0.3.1'), []);
});

test('runs on what the engine reports', async () => {
  const order = await backendsFor(FOUND, { probe: async () => ['cuda', 'vulkan', 'cpu'], vram: async () => 24 });
  assert.deepEqual(order, ['cuda', 'vulkan', 'cpu']);
});

test('a machine without a video card falls back to cpu', async () => {
  const order = await backendsFor(FOUND, { probe: async () => ['cpu'], vram: async () => null });
  assert.deepEqual(order, ['cpu']);
});

test('when the engine does not answer, its own folder decides', async () => {
  const cuda = await backendsFor(FOUND, { probe: async () => null, vram: async () => null });
  assert.deepEqual(cuda, ['cuda', 'vulkan', 'cpu']);
  const vulkan = await backendsFor({ ...FOUND, backend: 'vulkan' }, { probe: async () => null, vram: async () => null });
  assert.deepEqual(vulkan, ['vulkan', 'cpu']);
});

test('a voice-codec model does not get cuda on a card too small for it', async () => {
  const probe = async () => ['cuda', 'vulkan', 'cpu'];
  assert.deepEqual(await backendsFor(FOUND, { needGb: 12, probe, vram: async () => 8 }), ['vulkan', 'cpu']);
  assert.deepEqual(await backendsFor(FOUND, { needGb: 12, probe, vram: async () => 12 }), ['cuda', 'vulkan', 'cpu']);
});

test('memory that cannot be read is let through (fail-open)', async () => {
  const order = await backendsFor(FOUND, { needGb: 12, probe: async () => ['cuda', 'vulkan', 'cpu'], vram: async () => null });
  assert.deepEqual(order, ['cuda', 'vulkan', 'cpu']);
});

test('only a crash or a GPU-shaped failure is worth another backend', () => {
  assert.equal(worthFallback(0xC0000005, ''), true, 'access violation');
  assert.equal(worthFallback(1, 'CUDA driver version is insufficient'), true);
  assert.equal(worthFallback(1, 'CUDA out of memory'), true);
  assert.equal(worthFallback(1, 'bad prompt: nothing to make'), false);
  assert.equal(worthFallback(0, ''), false);
});
