// @ts-check
/**
 * 新查询带计算能力：`name,compute_cap,memory.total,memory.free`。四段行按这一顺序读，两/三段的老形状仍然照旧；
 * 多卡时每张卡都留下，最大的那张当工作卡，`aggregate` 只把这台机器有几张卡说出来。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { hardwareFingerprint, parseNvidiaSmi, probeHardware } from './hardware-probe.mjs';

function fakeRun(/** @type {Record<string, string | ((args: string[]) => string)>} */ answers) {
  return async (/** @type {string} */ cmd, /** @type {string[]} */ args = []) => {
    const answer = answers[cmd];
    if (answer === undefined) throw new Error(`${cmd} is not installed`);
    return typeof answer === 'function' ? answer(args) : answer;
  };
}
const cpus = (/** @type {number} */ count) => Array.from({ length: count }, () => ({ model: 'fake', speed: 1, times: {} }));
const DISK = async () => ({ bsize: 4096, blocks: 2_000_000_000, bavail: 1_000_000_000, bfree: 1_000_000_000 });

test('四段行读成「名字、计算能力、总量、剩余」，计算能力不丢', () => {
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 8000, 7.5, 49140, 48000\n'), [
    { name: 'NVIDIA GeForce RTX 8000', totalMb: 49140, freeMb: 48000, computeCap: 7.5 },
  ]);
  assert.deepEqual(parseNvidiaSmi('NVIDIA RTX PRO 6000 Blackwell, 12.0, 97887, 95000'), [
    { name: 'NVIDIA RTX PRO 6000 Blackwell', totalMb: 97887, freeMb: 95000, computeCap: 12 },
  ]);
  /* 老的两段/三段形状一个字都不改 */
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 2060, 12288'), [{ name: 'NVIDIA GeForce RTX 2060', totalMb: 12288, freeMb: null }]);
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 2060, 12288, 9574'), [
    { name: 'NVIDIA GeForce RTX 2060', totalMb: 12288, freeMb: 9574 },
  ]);
});

test('四段但后三段不都是数：不当成新形状，照老路读', () => {
  assert.deepEqual(parseNvidiaSmi('NVIDIA A100, [N/A], 40960'), [
    { name: 'NVIDIA A100,[N/A]', totalMb: 40960, freeMb: null },
  ]);
});

test('单卡机器：不再说 aggregate，计算能力进档案', async () => {
  const hardware = await probeHardware({
    platform: 'win32',
    cpus: cpus(12),
    memory: { totalMb: 65536, freeMb: 49152 },
    statfsFn: DISK,
    run: fakeRun({ 'nvidia-smi': 'NVIDIA GeForce RTX 2060, 7.5, 12288, 9574\n', wmic: 'NumberOfCores=6\r\n' }),
  });
  assert.equal(hardware.gpu?.computeCap, 7.5);
  assert.equal(hardware.gpu?.count, 1);
  assert.equal(hardware.gpu?.sumVramGb, 12);
  assert.equal(hardware.aggregate, false);
  assert.ok(!hardware.unknown.includes('gpu.computeCap'));
  assert.equal(hardware.fingerprint, 'NVIDIA GeForce RTX 2060|12GB|sm7.5|6c/12t');
});

test('多卡：工作卡是最大的那张，合计只标出来，不冒充一张卡', async () => {
  const hardware = await probeHardware({
    platform: 'win32',
    cpus: cpus(32),
    memory: { totalMb: 131072, freeMb: 100000 },
    statfsFn: DISK,
    run: fakeRun({
      'nvidia-smi': 'NVIDIA GeForce RTX 2060, 7.5, 12288, 9000\nNVIDIA GeForce RTX 8000, 7.5, 49140, 48000\n',
      wmic: 'NumberOfCores=16\r\n',
    }),
  });
  assert.equal(hardware.gpu?.name, 'NVIDIA GeForce RTX 8000');
  assert.equal(hardware.gpu?.totalVramGb, 48);
  assert.equal(hardware.gpu?.count, 2);
  assert.equal(hardware.gpu?.sumVramGb, 60);
  assert.equal(hardware.aggregate, true, '两张卡就要说出来，档位仍按 48 那张算');
});

test('问不到计算能力：档案里点名，而不是当作支持 fp8', async () => {
  const hardware = await probeHardware({
    platform: 'win32',
    cpus: cpus(8),
    statfsFn: DISK,
    run: fakeRun({ 'nvidia-smi': 'NVIDIA GeForce RTX 8000, 49140, 48000\n', wmic: 'NumberOfCores=4\r\n' }),
  });
  assert.equal(hardware.gpu?.computeCap, null);
  assert.ok(hardware.unknown.includes('gpu.computeCap'));
  assert.equal(hardware.fingerprint.includes('sm'), false);
});

test('指纹里带架构：同一张卡换了架构要重算档案', () => {
  const base = { cpu: { physicalCores: 8, logicalCores: 16 } };
  const turing = hardwareFingerprint({ ...base, gpu: { name: 'X', totalVramGb: 48, computeCap: 7.5 } });
  const blackwell = hardwareFingerprint({ ...base, gpu: { name: 'X', totalVramGb: 48, computeCap: 12 } });
  assert.equal(turing, 'X|48GB|sm7.5|8c/16t');
  assert.equal(blackwell, 'X|48GB|sm12|8c/16t');
  assert.notEqual(turing, blackwell);
});
