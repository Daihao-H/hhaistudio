// @ts-check
/**
 * Reading this computer (src/hardware-probe.mjs): the NVIDIA and AMD answers, the CPU and memory as reported, the
 * backend each platform would use — and a probe that never throws and never really runs a tool, because every command
 * comes from the injected runner.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  backendFor,
  defaultRun,
  hardwareFingerprint,
  parseNvidiaSmi,
  parseRocmSmi,
  probeHardware,
} from './hardware-probe.mjs';

/** A runner that answers from a table: a string, or a function of the arguments. Anything else fails. */
function fakeRun(/** @type {Record<string, string | ((args: string[]) => string)>} */ answers) {
  return async (/** @type {string} */ cmd, /** @type {string[]} */ args = []) => {
    const answer = answers[cmd];
    if (answer === undefined) throw new Error(`${cmd} is not installed`);
    return typeof answer === 'function' ? answer(args) : answer;
  };
}

/** `count` fake CPUs, which is all the probe needs from `os.cpus()`. */
function cpus(count) {
  return Array.from({ length: count }, () => ({ model: 'fake', speed: 1, times: {} }));
}

const DISK = async () => ({ bsize: 4096, blocks: 2_000_000_000, bavail: 1_000_000_000, bfree: 1_000_000_000 });

test('nvidia-smi is read as name, total and free MiB, in GiB to a tenth', () => {
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 2060, 12288, 9574\n'), [
    { name: 'NVIDIA GeForce RTX 2060', totalMb: 12288, freeMb: 9574 },
  ]);
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 3060, 12288 MiB'), [
    { name: 'NVIDIA GeForce RTX 3060', totalMb: 12288, freeMb: null },
  ]);
  assert.deepEqual(parseNvidiaSmi(''), []);
  assert.deepEqual(parseNvidiaSmi('no card here'), []);
  assert.deepEqual(parseNvidiaSmi(null), []);
});

test('a machine with CUDA is read as such, with the physical cores the platform reports', async () => {
  const hardware = await probeHardware({
    platform: 'win32',
    cpus: cpus(12),
    memory: { totalMb: 65536, freeMb: 49152 },
    statfsFn: DISK,
    modelPath: 'C:/models',
    now: () => 1_700_000_000_000,
    run: fakeRun({
      'nvidia-smi': 'NVIDIA GeForce RTX 2060, 12288, 9574\nNVIDIA GeForce RTX 3090, 24576, 20000\n',
      wmic: 'NumberOfCores=6\r\n',
    }),
  });
  assert.equal(hardware.gpu?.vendor, 'nvidia');
  assert.equal(hardware.gpu?.name, 'NVIDIA GeForce RTX 3090', 'the largest card is the one that counts');
  assert.equal(hardware.gpu?.totalVramGb, 24);
  assert.equal(hardware.gpu?.freeVramGb, 19.5);
  assert.equal(hardware.backend, 'cuda');
  assert.deepEqual(hardware.backends, ['cuda', 'cpu']);
  assert.deepEqual(hardware.cpu, { physicalCores: 6, logicalCores: 12 });
  assert.equal(hardware.ram.totalMb, 65536);
  assert.equal(hardware.ram.freeMb, 49152);
  assert.equal(hardware.modelDisk.type, 'unknown');
  assert.ok((hardware.modelDisk.freeGb ?? 0) > 0);
  assert.deepEqual(hardware.unknown, ['gpu.computeCap', 'modelDisk.type'], '计算能力问不到要能说出来');
  assert.equal(hardware.probedAt, 1_700_000_000_000);
  assert.equal(hardware.fingerprint, 'NVIDIA GeForce RTX 3090|24GB|6c/12t');
});

test('Linux asks rocm-smi when nvidia-smi has nothing to say', async () => {
  const hardware = await probeHardware({
    platform: 'linux',
    cpus: cpus(16),
    memory: { totalMb: 32768, freeMb: 20480 },
    statfsFn: DISK,
    run: fakeRun({
      'rocm-smi': JSON.stringify({
        card0: {
          'Card Series': 'Radeon RX 7900 XTX',
          'VRAM Total Memory (B)': 25769803776,
          'VRAM Total Used Memory (B)': 2147483648,
        },
      }),
      lscpu: 'CPU(s): 16\nCore(s) per socket: 8\nSocket(s): 1\n',
    }),
  });
  assert.equal(hardware.gpu?.vendor, 'amd');
  assert.equal(hardware.gpu?.name, 'Radeon RX 7900 XTX');
  assert.equal(hardware.gpu?.totalVramGb, 24);
  assert.equal(hardware.gpu?.freeVramGb, 22);
  assert.equal(hardware.backend, 'rocm');
  assert.deepEqual(hardware.backends, ['rocm', 'cpu']);
  assert.deepEqual(hardware.cpu, { physicalCores: 8, logicalCores: 16 });
});

test('no card on Windows is unknown, CPU-only, and says what it could not read', async () => {
  const hardware = await probeHardware({
    platform: 'win32',
    cpus: cpus(8),
    memory: { totalMb: 16384, freeMb: 8192 },
    statfsFn: async () => {
      throw new Error('no such folder');
    },
    run: fakeRun({}),
  });
  assert.equal(hardware.gpu, null);
  assert.equal(hardware.backend, 'unknown');
  assert.deepEqual(hardware.backends, ['cpu']);
  assert.deepEqual(hardware.cpu, { physicalCores: 4, logicalCores: 8 }, 'physical cores are estimated from logical ones');
  assert.equal(hardware.modelDisk.totalGb, null);
  for (const item of ['gpu', 'gpu.vendor', 'gpu.vram', 'backend', 'modelDisk.type', 'modelDisk.space']) {
    assert.ok(hardware.unknown.includes(item), `${item} is reported as unknown`);
  }
  assert.ok(hardware.unknown.every((one) => typeof one === 'string' && one.length > 0));
});

test('macOS without a readable card still reports Metal', async () => {
  const hardware = await probeHardware({
    platform: 'darwin',
    cpus: cpus(10),
    memory: { totalMb: 32768, freeMb: 16384 },
    statfsFn: DISK,
    run: fakeRun({ sysctl: '10\n' }),
  });
  assert.equal(hardware.gpu, null);
  assert.equal(hardware.backend, 'metal');
  assert.deepEqual(hardware.backends, ['metal', 'cpu']);
  assert.deepEqual(hardware.cpu, { physicalCores: 10, logicalCores: 10 });
  assert.ok(hardware.unknown.includes('gpu'));
  assert.ok(!hardware.unknown.includes('backend'));
});

test('a machine where every command fails is still described, and nothing is thrown', async () => {
  const hardware = await probeHardware({
    platform: 'linux',
    cpus: [],
    memory: { totalMb: 4096, freeMb: 2048 },
    statfsFn: async () => {
      throw new Error('nope');
    },
    run: async () => {
      throw new Error('nope');
    },
  });
  assert.equal(hardware.gpu, null);
  assert.equal(hardware.backend, 'unknown');
  assert.deepEqual(hardware.cpu, { physicalCores: 1, logicalCores: 1 });
  assert.equal(hardware.ram.freeMb, 2048);
  assert.ok(hardware.unknown.includes('gpu'));
  assert.equal(typeof hardware.probedAt, 'number');
  assert.equal(typeof hardware.fingerprint, 'string');
});

test('the backend named for a card depends on the platform, not on a guess', () => {
  assert.equal(backendFor('win32', { vendor: 'nvidia' }), 'cuda');
  assert.equal(backendFor('linux', { vendor: 'nvidia' }), 'cuda');
  assert.equal(backendFor('linux', { vendor: 'amd' }), 'rocm');
  assert.equal(backendFor('win32', { vendor: 'amd' }), 'directml');
  assert.equal(backendFor('darwin', { vendor: 'apple' }), 'metal');
  assert.equal(backendFor('darwin', null), 'metal');
  assert.equal(backendFor('win32', null), 'unknown');
  assert.equal(backendFor('freebsd', { vendor: 'intel' }), 'unknown');
});

test('the fingerprint is the card, its memory and the CPU, and is safe on missing hardware', () => {
  assert.equal(
    hardwareFingerprint({
      gpu: { name: 'NVIDIA   GeForce RTX 2060', totalVramGb: 12 },
      cpu: { physicalCores: 6, logicalCores: 12 },
    }),
    'NVIDIA GeForce RTX 2060|12GB|6c/12t',
  );
  assert.equal(hardwareFingerprint(null), 'no-gpu|vram-unknown|?c/?t');
  assert.equal(hardwareFingerprint({ gpu: null, cpu: {} }), 'no-gpu|vram-unknown|?c/?t');
  const same = { gpu: { name: 'X', totalVramGb: 8 }, cpu: { physicalCores: 4, logicalCores: 8 } };
  assert.equal(hardwareFingerprint(same), hardwareFingerprint({ ...same }));
});

test('rocm-smi JSON is read conservatively, and nonsense is ignored', () => {
  assert.equal(parseRocmSmi('not json'), null);
  assert.equal(parseRocmSmi('{}'), null);
  assert.deepEqual(parseRocmSmi(JSON.stringify({ card0: { 'VRAM Total Memory (B)': 8589934592 } })), {
    vendor: 'amd',
    name: 'AMD GPU',
    totalVramGb: 8,
    freeVramGb: null,
  });
});

test('the default runner is a promise-returning function, not a call at import time', async () => {
  assert.equal(typeof defaultRun, 'function');
  const pending = defaultRun('does-not-exist-anywhere', []);
  assert.equal(typeof pending.then, 'function');
  await assert.rejects(pending);
});
