// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vulkanFirst, angleCacheKey, readAngleCache, writeAngleCache } from './host.mjs';

const VULKAN_GPU = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Vulkan 1.3, NVIDIA-32.0.15.8194)';
const D3D_GPU = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.15.8194)';

test('angleCacheKey follows GPU device id and driver version, not renderer text noise; cache roundtrip', () => {
  assert.equal(angleCacheKey(VULKAN_GPU), angleCacheKey('ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Direct3D11 vs_5_0 ps_5_0, NVIDIA-32.0.15.8194)'));
  assert.notEqual(angleCacheKey(VULKAN_GPU), angleCacheKey(VULKAN_GPU.replace('32.0.15.8194', '32.0.15.9001')));
  assert.equal(angleCacheKey('SwiftShader Device'), 'software-or-none');
  const dir = mkdtempSync(join(tmpdir(), 'hh-angle-cache-'));
  try {
    const file = join(dir, 'render-angle.json');
    assert.equal(readAngleCache(file), null);
    writeAngleCache(file, { key: 'k1', angle: ['--use-angle=vulkan'] });
    assert.deepEqual(readAngleCache(file), { key: 'k1', angle: ['--use-angle=vulkan'] });
    writeFileSync(file, '{broken json');
    assert.equal(readAngleCache(file), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vulkanFirst with matching disk cache opens cached args directly and skips video-present probes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hh-angle-pick-'));
  try {
    const cacheFile = join(dir, 'render-angle.json');
    // 第一次：正常探测，写缓存
    let presentsCalls = 0;
    const first = vulkanFirst(async () => VULKAN_GPU, async () => { presentsCalls += 1; return true; }, { cacheFile });
    const open1 = async (angle) => ({ angle, close: async () => {} });
    const b1 = await first(open1);
    assert.deepEqual(b1.angle, ['--use-angle=vulkan']);
    assert.equal(presentsCalls, 1);

    // 第二次（新进程/新实例，模拟重启）：命中缓存直接返回，不再调 presents
    presentsCalls = 0;
    const second = vulkanFirst(async () => VULKAN_GPU, async () => { presentsCalls += 1; return true; }, { cacheFile });
    const b2 = await second(open1);
    assert.deepEqual(b2.angle, ['--use-angle=vulkan']);
    assert.equal(presentsCalls, 0, 'cache hit must skip presentsVideo probes');

    // 换驱动版本：缓存 key 不匹配，退回完整探测并重写缓存
    const third = vulkanFirst(async () => VULKAN_GPU.replace('8194', '9001'), async () => { presentsCalls += 1; return true; }, { cacheFile });
    const b3 = await third(open1);
    assert.deepEqual(b3.angle, ['--use-angle=vulkan']);
    assert.equal(presentsCalls, 1, 'driver change re-probes once');
    assert.equal(readAngleCache(cacheFile).key, angleCacheKey(VULKAN_GPU.replace('8194', '9001')));

    // videoNotShown 失效缓存
    const invalidated = await second.videoNotShown();
    assert.equal(invalidated, true);
    assert.equal(existsSync(cacheFile), false, 'videoNotShown clears disk cache');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vulkanFirst cache fallback on software GPU skips repeated Vulkan probes across launches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hh-angle-sw-'));
  try {
    const cacheFile = join(dir, 'render-angle.json');
    let opened = [];
    const open = async (angle) => { opened.push(angle); return { angle, close: async () => {} }; };
    const p1 = vulkanFirst(async () => 'SwiftShader', async () => false, { cacheFile });
    const b1 = await p1(open);
    assert.deepEqual(b1.angle, []);
    opened = [];
    const p2 = vulkanFirst(async () => 'SwiftShader', async () => { throw new Error('should not present'); }, { cacheFile });
    const b2 = await p2(open);
    assert.deepEqual(b2.angle, []);
    assert.equal(opened.length, 1, 'software machine opens only default browser once from cache');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
