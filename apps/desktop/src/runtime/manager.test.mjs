import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntimeManager } from './manager.mjs';

const quietLog = { info() {}, warn() {}, error() {} };
const gpu = { vendor: 'nvidia', name: 'RTX', gpuArch: '8.6', driverVersion: '1', memoryGb: 12 };

function harness({ appliedRuntimeDir = null, initialDir = 'D:/cuda/sm86' } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'hhai-manager-test-'));
  let currentDir = initialDir;
  const readyCalls = [];
  const manager = createRuntimeManager({
    dataDir,
    log: quietLog,
    detect: async () => ({ gpu, devices: [], source: 'stub' }),
    locate: () => ({ dir: currentDir, arch: 'sm86', meta: {} }),
    probe: async () => ({ ok: true, said: 'CUDA:0 stub' }),
    appliedRuntimeDir,
    onCudaReady: (dir) => { readyCalls.push(dir); },
  });
  return {
    manager,
    readyCalls,
    setDir: (dir) => { currentDir = dir; },
    close: () => rmSync(dataDir, { recursive: true, force: true }),
  };
}

test('a runtime already applied before the window opened never triggers a restart, even after probeNow()', async () => {
  const h = harness({ appliedRuntimeDir: 'D:/cuda/sm86' });
  try {
    await h.manager.start();
    await h.manager.probeNow();
    assert.deepEqual(h.readyCalls, []);
    assert.equal(h.manager.snapshot().cuda.runtimeDir, 'D:/cuda/sm86');
  } finally { h.close(); }
});

test('first-launch discovery notifies onCudaReady once, and repeat probes of the same dir do not re-restart Studio', async () => {
  const h = harness({ appliedRuntimeDir: null });
  try {
    await h.manager.start();
    await h.manager.probeNow();
    await h.manager.probeNow();
    assert.deepEqual(h.readyCalls, ['D:/cuda/sm86']);
    /* a genuinely different runtime (e.g. user changed cudaDir in settings) does notify again */
    h.setDir('E:/cuda-custom/sm86');
    await h.manager.probeNow();
    assert.deepEqual(h.readyCalls, ['D:/cuda/sm86', 'E:/cuda-custom/sm86']);
  } finally { h.close(); }
});

test('a runtime that fails --list-devices on this card falls back without firing onCudaReady', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hhai-manager-test-'));
  const readyCalls = [];
  try {
    const manager = createRuntimeManager({
      dataDir,
      log: quietLog,
      detect: async () => ({ gpu, devices: [], source: 'stub' }),
      locate: () => ({ dir: 'D:/cuda/sm86', arch: 'sm86', meta: {} }),
      probe: async () => ({ ok: false, reason: 'cuda-not-reported' }),
      onCudaReady: (dir) => { readyCalls.push(dir); },
    });
    await manager.start();
    assert.deepEqual(readyCalls, []);
    assert.equal(manager.snapshot().cuda.reason, 'init-failed');
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
});
