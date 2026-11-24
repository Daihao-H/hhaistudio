// 示波器模块的合成素材测试：灰阶、彩条、肤色、HDR、降采样规模、只读性。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeFrame,
  displayLut,
  downsampleStep,
  hlgToNits,
  pqToNits,
  vectorPoint,
  VECTOR_TARGETS,
  SKIN_TONE_PHASE,
  REFERENCE_WHITE_NITS,
  PLAYING_COLUMNS,
  PAUSED_COLUMNS,
} from './scopes.mjs';

/**
 * 按 (x, y) 画一帧 RGBA。
 * @param {number} width @param {number} height
 * @param {(x: number, y: number) => [number, number, number]} paint
 * @returns {Uint8Array}
 */
function rgba(width, height, paint) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** 一列的直方图峰值桶与计数。 @param {Uint16Array} data @param {number} col @param {number} bins */
function columnPeak(data, col, bins) {
  let at = 0;
  let n = data[col * bins];
  for (let bin = 1; bin < bins; bin += 1) {
    const v = data[col * bins + bin];
    if (v > n) { n = v; at = bin; }
  }
  return { bin: at, count: n };
}

test('灰阶：每列波形峰值即该列亮度且单调递增，直方图每级各计一次', () => {
  const width = 256;
  const height = 4;
  const frame = rgba(width, height, (x) => [x, x, x]);
  const r = analyzeFrame(frame, { width, height });
  assert.equal(r.columns, width);
  assert.equal(r.waveform.bins, 256);
  assert.equal(r.waveform.data.length, width * 256);
  let previous = -1;
  for (let x = 0; x < width; x += 1) {
    const peak = columnPeak(r.waveform.data, x, 256);
    assert.equal(peak.bin, x, `第 ${x} 列的亮度峰值`);
    assert.equal(peak.count, height);
    assert.ok(peak.bin > previous, '灰阶必须单调');
    previous = peak.bin;
    assert.equal(r.histogram.luma[x], height);
  }
  let total = 0;
  for (let bin = 0; bin < 256; bin += 1) total += r.histogram.luma[bin];
  assert.equal(total, width * height);
  assert.equal(r.sampled, width * height);
});

test('彩条：RGB 分量各自台阶正确，波形/直方图与 75% 码值一致', () => {
  // 白、黄、青、绿、品红、红、蓝、黑（75% 彩条，每色 16 列）
  const bars = [[191, 191, 191], [191, 191, 0], [0, 191, 191], [0, 191, 0], [191, 0, 191], [191, 0, 0], [0, 0, 191], [0, 0, 0]];
  const width = bars.length * 16;
  const height = 8;
  const frame = rgba(width, height, (x) => bars[Math.floor(x / 16)]);
  const r = analyzeFrame(frame, { width, height });
  assert.equal(r.columns, width);
  // 每个通道有 4 条彩条取值 191（R：白/黄/品红/红；G：白/黄/青/绿；B：白/青/品红/蓝）
  assert.equal(r.histogram.r[191], 4 * 16 * height);
  assert.equal(r.histogram.g[191], 4 * 16 * height);
  assert.equal(r.histogram.b[191], 4 * 16 * height);
  assert.equal(r.histogram.r[0], 4 * 16 * height);
  // 红条（第 5 条，列 80..95）：R=191、G=B=0；白条每通道都在 191；黑条全 0
  const red = 90;
  assert.equal(columnPeak(r.rgbParade.r, red, 256).bin, 191);
  assert.equal(columnPeak(r.rgbParade.r, red, 256).count, height);
  assert.equal(columnPeak(r.rgbParade.g, red, 256).bin, 0);
  assert.equal(columnPeak(r.rgbParade.b, red, 256).bin, 0);
  for (const [col, values] of [[8, [191, 191, 191]], [120, [0, 0, 0]]]) {
    assert.equal(columnPeak(r.rgbParade.r, col, 256).bin, values[0]);
    assert.equal(columnPeak(r.rgbParade.g, col, 256).bin, values[1]);
    assert.equal(columnPeak(r.rgbParade.b, col, 256).bin, values[2]);
  }
});

test('肤色：矢量相位落在肤色线附近，密度峰值落在同一格', () => {
  const skin = /** @type {[number, number, number]} */ ([191, 140, 115]);
  const size = 128;
  const frame = rgba(64, 64, () => skin);
  const r = analyzeFrame(frame, { width: 64, height: 64 });
  const p = vectorPoint(...skin);
  assert.ok(Math.abs(p.phase - SKIN_TONE_PHASE) < 5, `肤色相位 ${p.phase.toFixed(1)} vs ${SKIN_TONE_PHASE.toFixed(1)}`);
  assert.ok(SKIN_TONE_PHASE > 115 && SKIN_TONE_PHASE < 135, '肤色线约 123°');
  // 均匀画面：所有像素落进同一格
  let best = 0;
  let at = 0;
  for (let i = 0; i < r.vectorscope.data.length; i += 1) {
    if (r.vectorscope.data[i] > best) { best = r.vectorscope.data[i]; at = i; }
  }
  assert.equal(best, 64 * 64);
  const bx = at % size;
  const by = Math.floor(at / size);
  const half = size / 2;
  assert.ok(Math.abs(bx - Math.round(half + p.cb * size)) <= 1, `Cb 格 ${bx}`);
  assert.ok(Math.abs(by - Math.round(half + p.cr * size)) <= 1, `Cr 格 ${by}`);
  // 目标色常量是常用参考：红相接近传统矢量示波器 ~103°
  const red = VECTOR_TARGETS.find((t) => t.name === 'red');
  assert.ok(red && red.phase > 95 && red.phase < 110, `红相位 ${red?.phase}`);
});

test('full/video range：full 原样，video 16→0、235→255', () => {
  const full = displayLut({ colorSpace: 'rec709', inputRange: 'full' });
  for (let v = 0; v < 256; v += 1) assert.equal(full[v], v);
  const video = displayLut({ colorSpace: 'rec709', inputRange: 'video' });
  assert.equal(video[16], 0);
  assert.equal(video[235], 255);
  assert.equal(video[0], 0);
  assert.equal(video[255], 255);
  for (let v = 1; v < 256; v += 1) assert.ok(video[v] >= video[v - 1]);
});

test('HDR：HLG 75% 与 PQ 58% 都落在显示白附近，传递函数与 LUT 单调', () => {
  assert.ok(Math.abs(hlgToNits(0.75) - REFERENCE_WHITE_NITS) < 3, `HLG 75% = ${hlgToNits(0.75).toFixed(1)} nit`);
  assert.ok(Math.abs(pqToNits(0.58) - REFERENCE_WHITE_NITS) < 6, `PQ 58% = ${pqToNits(0.58).toFixed(1)} nit`);
  assert.equal(hlgToNits(0), 0);
  // BT.2100 常数取整到 8 位小数，1.0 信号约等于 1000 nit（允许 <0.1% 的常数误差）
  assert.ok(Math.abs(hlgToNits(1) - 1000) < 1);

  for (const colorSpace of /** @type {const} */ (['hlg', 'pq'])) {
    for (const inputRange of /** @type {const} */ (['full', 'video'])) {
      const lut = displayLut({ colorSpace, inputRange });
      assert.equal(lut[0], 0, `${colorSpace}/${inputRange} 黑`);
      assert.equal(lut[255], 255, `${colorSpace}/${inputRange} 白`);
      for (let v = 1; v < 256; v += 1) assert.ok(lut[v] >= lut[v - 1], `${colorSpace}/${inputRange} 单调于 ${v}`);
    }
  }
  const hlg = displayLut({ colorSpace: 'hlg', inputRange: 'full' });
  const pq = displayLut({ colorSpace: 'pq', inputRange: 'full' });
  assert.ok(hlg[191] >= 250, `HLG 75% → ${hlg[191]}`);
  assert.ok(pq[148] >= 245, `PQ 58% → ${pq[148]}`);
  // video range 的 HDR：16→黑、235→白
  const hlgVideo = displayLut({ colorSpace: 'hlg', inputRange: 'video' });
  assert.equal(hlgVideo[16], 0);
  assert.ok(hlgVideo[235] >= 250);

  // analyzeFrame 走同一张表：均匀 HLG 75% 画面的亮度直方图峰值落在显示白附近
  const frame = rgba(32, 16, () => [191, 191, 191]);
  const r = analyzeFrame(frame, { width: 32, height: 16, colorSpace: 'hlg' });
  let peak = 0;
  for (let bin = 1; bin < 256; bin += 1) if (r.histogram.luma[bin] > r.histogram.luma[peak]) peak = bin;
  assert.ok(peak >= 250, `HLG 75% 亮度峰值桶 ${peak}`);
  assert.equal(r.histogram.luma[peak], 32 * 16);
});

test('降采样：播放 ≤256 列且隔行，暂停 ≤512 列且逐行，小画面不放大', () => {
  const playing = downsampleStep(1920, 1080, true);
  const paused = downsampleStep(1920, 1080, false);
  assert.equal(playing.step, 8);
  assert.equal(playing.columns, 240);
  assert.ok(playing.columns <= PLAYING_COLUMNS);
  assert.ok(playing.rowStep >= 2);
  assert.ok(playing.columns * playing.rows <= PLAYING_COLUMNS * PLAYING_COLUMNS);
  assert.equal(paused.step, 4);
  assert.equal(paused.columns, 480);
  assert.ok(paused.columns <= PAUSED_COLUMNS);
  assert.equal(paused.rowStep, 1);
  assert.equal(paused.rows, 1080);
  // 步长随宽度单调不减；列数始终不超过目标（步长跳变时列数会回落到约一半，这是预期）
  for (const playingMode of [true, false]) {
    let lastStep = 0;
    for (const w of [1, 100, 256, 257, 512, 513, 1920, 3840, 7680]) {
      const s = downsampleStep(w, 1080, playingMode);
      assert.ok(s.step >= lastStep);
      assert.ok(s.step >= 1);
      assert.ok(s.columns <= (playingMode ? PLAYING_COLUMNS : PAUSED_COLUMNS));
      assert.ok(s.columns >= 1 && s.columns <= w);
      lastStep = s.step;
    }
  }
  // 小画面：不放大，播放时仍隔行
  assert.deepEqual(downsampleStep(100, 50, true), { step: 1, rowStep: 2, columns: 100, rows: 25 });
  assert.deepEqual(downsampleStep(0, 0, false), { step: 1, rowStep: 1, columns: 0, rows: 0 });
});

test('1920×1080：播放只统计一小部分像素，各数组规模有上界且计数守恒', () => {
  const width = 1920;
  const height = 1080;
  const frame = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      frame[i] = (x * 255 / width) | 0;
      frame[i + 1] = (y * 255 / height) | 0;
      frame[i + 2] = (x + y) & 255;
      frame[i + 3] = 255;
    }
  }
  const fast = analyzeFrame(frame, { width, height, playing: true });
  const fine = analyzeFrame(frame, { width, height });
  assert.equal(fast.columns, 240);
  assert.equal(fast.rowStep, 8);
  assert.equal(fast.sampled, 240 * 135);
  assert.ok(fast.sampled <= PLAYING_COLUMNS * PLAYING_COLUMNS);
  assert.equal(fast.waveform.data.length, 240 * 256);
  assert.equal(fast.rgbParade.r.length, 240 * 256);
  assert.equal(fast.rgbParade.g.length, 240 * 256);
  assert.equal(fast.rgbParade.b.length, 240 * 256);
  assert.equal(fast.vectorscope.data.length, 128 * 128);
  assert.equal(fast.histogram.luma.length, 256);
  assert.equal(fine.sampled, 480 * 1080);
  assert.ok(fast.sampled < fine.sampled);
  assert.ok(fine.sampled <= width * height);
  // 计数守恒：波形与亮度的总数等于实际统计的像素数
  let waveformTotal = 0;
  for (let i = 0; i < fast.waveform.data.length; i += 1) waveformTotal += fast.waveform.data[i];
  assert.equal(waveformTotal, fast.sampled);
  let lumaTotal = 0;
  for (let bin = 0; bin < 256; bin += 1) lumaTotal += fast.histogram.luma[bin];
  assert.equal(lumaTotal, fast.sampled);
  let vectorTotal = 0;
  for (let i = 0; i < fast.vectorscope.data.length; i += 1) vectorTotal += fast.vectorscope.data[i];
  assert.equal(vectorTotal, fast.sampled);
});

test('只读：分析不修改输入帧（含 HDR、video range、播放降采样）', () => {
  const width = 37;
  const height = 21;
  const frame = new Uint8Array(width * height * 4);
  for (let i = 0; i < frame.length; i += 1) frame[i] = (i * 37 + 11) & 255;
  const copy = Uint8Array.from(frame);
  for (const options of [
    { colorSpace: /** @type {const} */ ('rec709') },
    { colorSpace: /** @type {const} */ ('hlg'), inputRange: /** @type {const} */ ('video') },
    { colorSpace: /** @type {const} */ ('pq'), playing: true },
  ]) {
    const before = Uint8Array.from(frame);
    analyzeFrame(frame, { width, height, ...options });
    assert.deepEqual(frame, copy);
    assert.deepEqual(frame, before);
  }
});
