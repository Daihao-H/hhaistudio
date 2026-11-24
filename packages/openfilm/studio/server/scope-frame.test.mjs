// 示波器服务端采样的测试：base64 打包、CSS 滤镜翻译、真实 ffmpeg 解出的灰阶/彩条/红图与视频取帧。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cssFilterToFfmpeg, encodeSamples, packScopes, scopesOf } from './scope-frame.mjs';
import { analyzeFrame } from '../../src/scopes.mjs';

let root;
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

before(() => {
  root = mkdtempSync(join(tmpdir(), 'of-scopes-'));
  mkdirSync(join(root, 'assets'));
  if (!hasFfmpeg) return;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'smptebars=size=256x144', '-frames:v', '1', join(root, 'assets', 'bars.png')]);
  /* 纯红 RGBA 直接写成 PNG：不经 YUV 转换，码值才是精确的 255/0/0 */
  const red = Buffer.alloc(64 * 64 * 4);
  for (let i = 0; i < red.length; i += 4) { red[i] = 255; red[i + 1] = 0; red[i + 2] = 0; red[i + 3] = 255; }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '64x64', '-i', '-', '-frames:v', '1', join(root, 'assets', 'red.png')], { input: red });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
});

/** @param {string} text base64 小端 Uint16 @returns {Uint16Array} */
function u16(text) {
  const bytes = Buffer.from(text, 'base64');
  const out = new Uint16Array(bytes.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = bytes.readUInt16LE(i * 2);
  return out;
}
/** @param {string} text base64 小端 Uint32 @returns {Uint32Array} */
function u32(text) {
  const bytes = Buffer.from(text, 'base64');
  const out = new Uint32Array(bytes.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = bytes.readUInt32LE(i * 4);
  return out;
}

test('encodeSamples: 小端打包，Uint16/Uint32/字节都能还原', () => {
  const a = Uint16Array.from([0, 1, 255, 0xffff]);
  const back = u16(encodeSamples(a));
  assert.deepEqual([...back], [...a]);
  const b = Uint32Array.from([0, 4096, 0xffffffff]);
  assert.deepEqual([...u32(encodeSamples(b))], [...b]);
  const c = Uint8Array.from([0, 127, 255]);
  assert.deepEqual([...Buffer.from(encodeSamples(c), 'base64')], [...c]);
});

test('packScopes: 元数据与各数组长度一致，波形计数守恒', () => {
  const width = 32;
  const height = 8;
  const frame = new Uint8Array(width * height * 4);
  for (let i = 0; i < frame.length; i += 4) { frame[i] = 10; frame[i + 1] = 20; frame[i + 2] = 30; frame[i + 3] = 255; }
  const packed = packScopes(analyzeFrame(frame, { width, height }));
  assert.equal(packed.width, width);
  assert.equal(packed.colorSpace, 'rec709');
  assert.equal(packed.reference, 'rec709');
  const wave = u16(packed.waveform.data);
  assert.equal(wave.length, packed.waveform.columns * packed.waveform.bins);
  let total = 0;
  for (const n of wave) total += n;
  assert.equal(total, packed.sampled);
  assert.equal(u32(packed.histogram.luma).length, 256);
  assert.equal(u32(packed.vectorscope.data).length, packed.vectorscope.size ** 2);
  let vectorTotal = 0;
  for (const n of u32(packed.vectorscope.data)) vectorTotal += n;
  assert.equal(vectorTotal, packed.sampled);
});

test('cssFilterToFfmpeg: 常用子集翻译，未知函数如实跳过', () => {
  assert.deepEqual(cssFilterToFfmpeg('filter: grayscale(1)').filters, ['hue=s=0']);
  assert.deepEqual(cssFilterToFfmpeg('object-fit: cover; filter: contrast(1.2) saturate(0.5)').filters, ['eq=contrast=1.2', 'hue=s=0.5']);
  assert.deepEqual(cssFilterToFfmpeg('filter: brightness(1.1) hue-rotate(30deg)').filters, ['eq=brightness=0.1', 'hue=h=30']);
  const sepia = cssFilterToFfmpeg('filter: sepia(1)');
  assert.equal(sepia.filters.length, 1);
  assert.match(sepia.filters[0], /^colorchannelmixer=rr=0\.393:/);
  const unknown = cssFilterToFfmpeg('filter: blur(3px) url(#lut)');
  assert.deepEqual(unknown.filters, []);
  assert.deepEqual(unknown.skipped, ['blur(3px)', 'url(#lut)']);
  assert.deepEqual(cssFilterToFfmpeg(null), { filters: [], skipped: [] });
  assert.deepEqual(cssFilterToFfmpeg('width: 10px'), { filters: [], skipped: [] });
});

test('彩条：256 宽整帧都被统计，直方图与矢量有计数', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const r = await scopesOf(root, 'assets/bars.png', { width: 256, playing: false });
  assert.equal(r.width, 256);
  assert.equal(r.height, 144);
  assert.equal(r.columns, 256);
  assert.equal(r.sampled, 256 * 144);
  assert.equal(r.colorSpace, 'rec709');
  const luma = u32(r.histogram.luma);
  let total = 0;
  for (const n of luma) total += n;
  assert.equal(total, r.sampled);
  assert.ok(u32(r.histogram.r).some((n) => n > 0));
  assert.ok(u32(r.vectorscope.data).some((n) => n > 0));
  /* 第二次是同一帧：走缓存，不重新解码 */
  const again = await scopesOf(root, 'assets/bars.png', { width: 256, playing: false });
  assert.equal(again.cached, true);
});

test('红图：R 全 255、G/B 全 0；grayscale 滤镜把 R 峰值拉下来', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  /* 分析宽度有下限 96：64 宽的图会被放大到 96×96 再统计 */
  const red = await scopesOf(root, 'assets/red.png', { width: 64 });
  assert.equal(red.width, 96);
  assert.equal(red.sampled, 96 * 96);
  assert.equal(u32(red.histogram.r)[255], 96 * 96);
  assert.equal(u32(red.histogram.g)[0], 96 * 96);
  assert.equal(u32(red.histogram.b)[0], 96 * 96);

  const gray = await scopesOf(root, 'assets/red.png', { width: 64, style: 'filter: grayscale(1)' });
  assert.ok(gray.applied.includes('hue=s=0'));
  assert.ok(u32(gray.histogram.r)[255] < 96 * 96);
  let total = 0;
  for (const n of u32(gray.histogram.luma)) total += n;
  assert.equal(total, gray.sampled);
});

test('视频：任意时刻都能取帧；播放降采样列数与行步长有上界', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  for (const ms of [0, 1000]) {
    const r = await scopesOf(root, 'assets/clip.mp4', { ms, width: 320 });
    assert.equal(r.width, 320);
    assert.ok(r.height > 0);
    assert.ok(r.sampled > 0);
    assert.equal(r.colorSpace, 'rec709');
  }
  const fast = await scopesOf(root, 'assets/clip.mp4', { ms: 500, width: 640, playing: true });
  assert.equal(fast.width, 640);
  assert.ok(fast.columns <= 256);
  assert.ok(fast.rowStep >= 2);
  assert.ok(fast.sampled > 0);
});

test('HDR 与 range：hlg/pq、video 都被接受并换算到显示参考', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  for (const colorSpace of ['hlg', 'pq']) {
    const r = await scopesOf(root, 'assets/bars.png', { width: 128, colorSpace, inputRange: 'video' });
    assert.equal(r.colorSpace, colorSpace);
    assert.equal(r.inputRange, 'video');
    assert.equal(r.reference, 'rec709');
    assert.equal(r.sampled > 0, true);
  }
  await assert.rejects(() => scopesOf(root, 'assets/bars.png', { colorSpace: 'srgb' }), /colorSpace/);
  await assert.rejects(() => scopesOf(root, 'assets/bars.png', { inputRange: 'narrow' }), /range/);
});
