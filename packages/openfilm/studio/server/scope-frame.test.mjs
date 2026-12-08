// 示波器服务端采样的测试：base64 打包、读哪些 CSS、真实 ffmpeg 解出的灰阶/彩条/红图与视频取帧，以及带调色的那一帧
// 由浏览器画出来再分析。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeSamples, packScopes, readLookOf, scopesOf } from './scope-frame.mjs';
import { closeScopeRenderer } from './scope-render.mjs';
import { analyzeFrame } from '../../src/scopes.mjs';
import { launch } from '../../src/host.mjs';

let root;
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/** 带调色的那一帧要浏览器来画：没有浏览器就跳过这些用例（未调色的读数不依赖它）。 */
let hasBrowser = false;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'of-scopes-'));
  mkdirSync(join(root, 'assets'));
  if (!hasFfmpeg) return;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'smptebars=size=256x144', '-frames:v', '1', join(root, 'assets', 'bars.png')]);
  /* 纯红 RGBA 直接写成 PNG：不经 YUV 转换，码值才是精确的 255/0/0 */
  const red = Buffer.alloc(64 * 64 * 4);
  for (let i = 0; i < red.length; i += 4) { red[i] = 255; red[i + 1] = 0; red[i + 2] = 0; red[i + 3] = 255; }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '64x64', '-i', '-', '-frames:v', '1', join(root, 'assets', 'red.png')], { input: red });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
  const probe = await launch().catch(() => null);
  hasBrowser = Boolean(probe);
  await probe?.close().catch(() => {});
});

after(async () => { await closeScopeRenderer(); });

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

/** M3 的调色在 CSS 里就是这样的 SVG filter part（primary + wheels 各一段）。 */
const SVG_LOOK = 'filter: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'openfilm-fx-color\'%3E%3CfeColorMatrix type=\'saturate\' values=\'0\'/%3E%3C/filter%3E%3C/svg%3E#openfilm-fx-color")';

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

test('readLookOf: filter 的各个部分给名字，data URL 原文绝不进 applied/skipped', () => {
  assert.deepEqual(readLookOf(null), { filter: null, applied: [], skipped: [] });
  assert.deepEqual(readLookOf('width: 10px'), { filter: null, applied: [], skipped: [] });
  assert.deepEqual(readLookOf('filter: none'), { filter: null, applied: [], skipped: [] });
  assert.deepEqual(readLookOf('filter: grayscale(1)'), { filter: 'grayscale(1)', applied: ['grayscale'], skipped: [] });
  assert.deepEqual(readLookOf('object-fit: cover; filter: contrast(1.2) saturate(0.5)'),
    { filter: 'contrast(1.2) saturate(0.5)', applied: ['contrast', 'saturate'], skipped: [] });
  const svg = readLookOf(SVG_LOOK);
  assert.deepEqual(svg.applied, ['svg filter openfilm-fx-color']);
  assert.deepEqual(svg.skipped, []);
  for (const name of [...svg.applied, ...svg.skipped]) assert.ok(!name.includes('data:'), `a name carries no data URL: ${name}`);
});

test('readLookOf: 读不到的东西如实列出——不是 filter 却能改变画面的声明，和页面里没有的滤镜引用', () => {
  const other = readLookOf('position:absolute;left:0px;opacity: 0.8; filter: brightness(1.2); box-shadow: inset 0 0 9px #000');
  assert.deepEqual(other.applied, ['brightness']);
  assert.deepEqual(other.skipped, ['opacity', 'box-shadow']);
  /* 布局声明不在其中：它们决定片段放在哪里，不改变这一帧的像素 */
  const layout = readLookOf('position:absolute;left:0px;top:0px;width:480px;height:270px');
  assert.deepEqual(layout.skipped, []);
  /* 页面里没有 url(#lut) 这份滤镜：整条声明都不画，也不猜 */
  const missing = readLookOf('filter: brightness(1.2) url(#lut)');
  assert.equal(missing.filter, null);
  assert.deepEqual(missing.applied, []);
  assert.deepEqual(missing.skipped, ['url(#lut)']);
  /* 一份不是 SVG 的 data URL：浏览器会照常画、只是不套滤镜，所以这份调色读不到，如实说出来 */
  const broken = readLookOf('filter: url("data:image/svg+xml,not-an-svg-at-all")');
  assert.equal(broken.filter, null);
  assert.deepEqual(broken.applied, []);
  assert.deepEqual(broken.skipped, ['svg filter']);
  for (const name of broken.skipped) assert.ok(!name.includes('data:'), `a name carries no data URL: ${name}`);
  /* data URL 里没有那个滤镜：同样画不出来 */
  const noId = readLookOf('filter: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'other\'/%3E%3C/svg%3E#wanted")');
  assert.equal(noId.filter, null);
  assert.deepEqual(noId.skipped, ['svg filter wanted']);
  /* 没有 fragment 的 data URL SVG：它没有指名任何滤镜，浏览器保留这条声明却照常画（不套滤镜）——读不到，如实说 */
  const noFragment = readLookOf('filter: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E")');
  assert.equal(noFragment.filter, null, 'a data URL without a fragment names no filter');
  assert.deepEqual(noFragment.applied, [], 'so nothing is applied');
  assert.deepEqual(noFragment.skipped, ['svg filter'], 'and it is said to be unread');
  for (const name of noFragment.skipped) assert.ok(!name.includes('data:'), `a name carries no data URL: ${name}`);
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

test('红图：R 全 255、G/B 全 0；grayscale 由浏览器画出来，R 峰值被拉下来', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  /* 分析宽度有下限 96：64 宽的图会被放大到 96×96 再统计 */
  const red = await scopesOf(root, 'assets/red.png', { width: 64 });
  assert.equal(red.width, 96);
  assert.equal(red.sampled, 96 * 96);
  assert.equal(u32(red.histogram.r)[255], 96 * 96);
  assert.equal(u32(red.histogram.g)[0], 96 * 96);
  assert.equal(u32(red.histogram.b)[0], 96 * 96);

  const gray = await scopesOf(root, 'assets/red.png', { width: 64, style: 'filter: grayscale(1)' });
  assert.deepEqual(gray.applied, ['grayscale']);
  assert.deepEqual(gray.skipped, []);
  assert.ok(u32(gray.histogram.r)[255] < 96 * 96);
  let total = 0;
  for (const n of u32(gray.histogram.luma)) total += n;
  assert.equal(total, gray.sampled);
});

test('SVG filter part（M3 调色的样子）真的进了读数：调色前后不再相同', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  if (!hasBrowser) { t.skip('no browser'); return; }
  const plain = await scopesOf(root, 'assets/bars.png', { width: 256, style: null });
  const graded = await scopesOf(root, 'assets/bars.png', { width: 256, style: SVG_LOOK });
  assert.deepEqual(graded.applied, ['svg filter openfilm-fx-color']);
  assert.deepEqual(graded.skipped, []);
  assert.notEqual(graded.histogram.luma, plain.histogram.luma, 'the graded reading is not the ungraded one');
  assert.notEqual(graded.rgbParade.r, plain.rgbParade.r);
  /* 再读一次是同一帧的缓存：读数逐字节相同 */
  const again = await scopesOf(root, 'assets/bars.png', { width: 256, style: SVG_LOOK });
  assert.equal(again.cached, true);
  assert.equal(again.histogram.luma, graded.histogram.luma);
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
