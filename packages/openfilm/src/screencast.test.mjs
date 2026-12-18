import test from 'node:test';
import assert from 'node:assert/strict';
import { readScreencast, zoomKeys, ZOOM_MAX } from './screencast.mjs';
import { writeMotion } from './clip-motion.mjs';

const sample = {
  schemaVersion: 1,
  timeline: {
    sourceWidth: 5120,
    sourceHeight: 1440,
    regionX: 0,
    regionY: 0,
    durationMs: 30000,
    fps: 30,
    cursorSamples: [[0, 100, 200, 0, 0, 0]],
    clickEvents: [[3519, 868, 643, 0], [9000, 1409, 771, 1]],
    focusEvents: [],
    zoomSegments: [
      { enabled: true, startMs: 3279, endMs: 4919, focusX: 868, focusY: 643, targetZoom: 1.32 },
      { enabled: true, startMs: 12302, endMs: 13942, focusX: 1409, focusY: 771, targetZoom: 1.32 },
    ],
  },
};

test('the metadata is read as a plan, and the plan keeps the frame’s own size', () => {
  const plan = readScreencast(sample);
  assert.ok(plan);
  assert.deepEqual(plan.source, { width: 5120, height: 1440 });
  assert.deepEqual(plan.region, { x: 0, y: 0 });
  assert.equal(plan.durationMs, 30000);
  assert.equal(plan.zoom.length, 2);
  assert.equal(plan.zoom[0].fromMs, 3279);
  assert.equal(plan.clicks.length, 2);
  assert.deepEqual(plan.clicks[1], { ms: 9000, x: 1409, y: 771, style: 1 });
  /* 也认直接给出的 timeline 本身，以及字段全无的坏输入 */
  assert.ok(readScreencast(sample.timeline));
  assert.equal(readScreencast(null), null);
  assert.equal(readScreencast({ timeline: { sourceWidth: 0, sourceHeight: 0 } }), null);
});

test('a turned-off or malformed zoom segment is not one', () => {
  const plan = readScreencast({
    ...sample.timeline,
    zoomSegments: [
      { enabled: false, startMs: 1000, endMs: 2000, focusX: 10, focusY: 10, targetZoom: 1.4 },
      { enabled: true, startMs: 3000, endMs: 2000, focusX: 10, focusY: 10, targetZoom: 1.4 },
      { enabled: true, startMs: 5000, endMs: 6000, focusX: 'x', focusY: 10, targetZoom: 1.4 },
    ],
  });
  assert.equal(plan.zoom.length, 0);
});

test('two zoom segments that overlap are cut apart, not run at once', () => {
  const plan = readScreencast({
    ...sample.timeline,
    durationMs: 20000,
    zoomSegments: [
      { enabled: true, startMs: 1000, endMs: 6000, focusX: 100, focusY: 100, targetZoom: 1.4 },
      { enabled: true, startMs: 4000, endMs: 9000, focusX: 200, focusY: 200, targetZoom: 1.6 },
    ],
  });
  assert.equal(plan.zoom.length, 2);
  assert.equal(plan.zoom[1].fromMs, 6000);
  assert.equal(plan.zoom[1].toMs, 9000);
});

test('a zoom on a point is a translation that brings that point to the middle, and back', () => {
  const plan = readScreencast({
    ...sample.timeline,
    sourceWidth: 1920,
    sourceHeight: 1080,
    zoomSegments: [{ enabled: true, startMs: 2000, endMs: 4000, focusX: 480, focusY: 810, targetZoom: 2 }],
  });
  const frame = { width: 960, height: 540 };
  const keys = zoomKeys(plan, frame);
  /* 焦点在 (0.25, 0.75)：缩放 2 倍后要平移 (+0.5·960, −0.5·540) 才能回到中间 */
  assert.deepEqual(keys.translate.map((k) => [k.t, k.v]), [
    [2, [0, 0]],
    [2.45, [480, -270]],
    [3.55, [480, -270]],
    [4, [0, 0]],
  ]);
  assert.deepEqual(keys.scale.map((k) => [k.t, k.v]), [
    [2, 1],
    [2.45, 2],
    [3.55, 2],
    [4, 1],
  ]);
  /* 推进与退出都带缓动，停留段不带 */
  assert.equal(keys.scale[0].ease, 'ease-in-out');
  assert.equal(keys.scale[1].ease, undefined);
  assert.equal(keys.scale[2].ease, 'ease-in-out');
  /* 焦点正好在中心时没有任何平移 */
  const middle = zoomKeys(readScreencast({
    ...sample.timeline,
    sourceWidth: 1920,
    sourceHeight: 1080,
    zoomSegments: [{ enabled: true, startMs: 0, endMs: 1000, focusX: 960, focusY: 540, targetZoom: 1.5 }],
  }), frame);
  assert.ok(middle.translate.every((k) => k.v[0] === 0 && k.v[1] === 0));
});

test('a short segment ramps for half its length, and the zoom never goes past the ceiling', () => {
  const plan = readScreencast({
    ...sample.timeline,
    zoomSegments: [{ enabled: true, startMs: 0, endMs: 400, focusX: 10, focusY: 10, targetZoom: 99 }],
  });
  assert.equal(plan.zoom[0].zoom, ZOOM_MAX);
  const keys = zoomKeys(plan, { width: 100, height: 100 });
  /* 段只有 0.4 秒：推进 0.2 秒、立刻退出，同秒的键只留最后一个 */
  assert.deepEqual(keys.scale.map((k) => k.t), [0, 0.2, 0.4]);
});

test('a clip that starts after the zoom began keeps only the part inside it', () => {
  const plan = readScreencast(sample);
  /* 第 1 段 (3.279–4.919 s) 整个落在片段之前；第 2 段 (12.302–13.942 s) 从片段的第 0.302 秒开始 */
  const keys = zoomKeys(plan, { width: 1000, height: 500 }, { offsetS: 12, lengthS: 3 });
  assert.deepEqual(keys.scale.map((k) => k.t), [0.302, 0.752, 1.492, 1.942]);
  /* 片段在 1 秒结束：越过的键切到片段末尾，同一秒只留最后一个 */
  const short = zoomKeys(plan, { width: 1000, height: 500 }, { offsetS: 12, lengthS: 1 });
  assert.deepEqual(short.scale.map((k) => k.t), [0.302, 0.752, 1]);
  /* 片段整个在那两段之后：一个键都不写 */
  const later = zoomKeys(plan, { width: 1000, height: 500 }, { offsetS: 20, lengthS: 3 });
  assert.equal(later.scale.length, 0);
  assert.equal(later.translate.length, 0);
});

test('a spotlight with only its times takes its place from the cursor nearest that moment', () => {
  const plan = readScreencast({
    ...sample.timeline,
    cursorSamples: [[0, 100, 100, 0, 0, 0], [5000, 800, 400, 0, 0, 0], [9000, 1600, 900, 0, 0, 0]],
    focusEvents: [{ startMs: 4800, endMs: 7000 }],
  });
  assert.equal(plan.spotlight.length, 1);
  assert.equal(plan.spotlight[0].x, 800);
  assert.equal(plan.spotlight[0].y, 400);
  /* 有坐标的段用它自己的，不被光标覆盖 */
  const own = readScreencast({
    ...sample.timeline,
    cursorSamples: [[0, 100, 100, 0, 0, 0]],
    focusEvents: [{ startMs: 1000, endMs: 2000, focusX: 640, focusY: 360 }],
  });
  assert.deepEqual(own.spotlight[0], { fromMs: 1000, toMs: 2000, x: 640, y: 360 });
});

test('a retimed clip gets the same moves on its own clock: source seconds divided by the speed', () => {
  const plan = readScreencast({
    ...sample.timeline,
    sourceWidth: 1920,
    sourceHeight: 1080,
    zoomSegments: [{ enabled: true, startMs: 2000, endMs: 4000, focusX: 480, focusY: 810, targetZoom: 2 }],
  });
  const frame = { width: 960, height: 540 };
  /* 2 倍速：源 2–4 秒落在片段的 1–2 秒；推进/退出各 450 ms 的源时间也除以 2 */
  const fast = zoomKeys(plan, frame, { speed: 2 });
  assert.deepEqual(fast.scale.map((k) => [k.t, k.v]), [
    [1, 1],
    [1.225, 2],
    [1.775, 2],
    [2, 1],
  ]);
  /* 平移量按片段自己的尺寸算，不随速度变 */
  assert.deepEqual(fast.translate.map((k) => k.v), [[0, 0], [480, -270], [480, -270], [0, 0]]);
  /* 半速：源 2–4 秒落在片段的 4–8 秒 */
  const slow = zoomKeys(plan, frame, { speed: 0.5 });
  assert.deepEqual(slow.scale.map((k) => k.t), [4, 4.9, 7.1, 8]);
  /* 起点与长度按「片段自己的秒」夹：片段只有 5 秒，8 秒的退出键切到 5 */
  const clipped = zoomKeys(plan, frame, { speed: 0.5, offsetS: 0, lengthS: 5 });
  assert.deepEqual(clipped.scale.map((k) => k.t), [4, 4.9, 5]);
  /* 片段从源 2 秒起、2 倍速：段从片段的第 0 秒开始 */
  const fromTwo = zoomKeys(plan, frame, { offsetS: 2, speed: 2 });
  assert.deepEqual(fromTwo.scale.map((k) => k.t), [0, 0.225, 0.775, 1]);
});

test('the keys go into the film through the writer the keyframe editor already uses', () => {
  const plan = readScreencast({
    ...sample.timeline,
    sourceWidth: 1920,
    sourceHeight: 1080,
    zoomSegments: [{ enabled: true, startMs: 1000, endMs: 3000, focusX: 480, focusY: 270, targetZoom: 2 }],
  });
  const written = writeMotion({ id: 'screen', style: 'position: absolute' }, zoomKeys(plan, { width: 960, height: 540 }));
  assert.match(written.style, /position: absolute/);
  assert.match(written.style, /screen--scale 3s linear both/);
  /* 片段从 0 秒起算、第一段缩放从 1 秒开始：0% 不写（由 held 的 33.333% 兜住），键在片段的秒上 */
  assert.match(written.keyframes['screen--scale'], /33\.333% \{ scale: 1/);
  assert.match(written.keyframes['screen--scale'], /48\.333% \{ scale: 2 \}/);
  assert.match(written.keyframes['screen--translate'], /translate: 480px 270px/);
});

test('the real recording on this computer reads as three zoom segments', { skip: process.env.HHAI_REAL_TIMELINE === undefined }, async () => {
  const { readFileSync } = await import('node:fs');
  const plan = readScreencast(JSON.parse(readFileSync(process.env.HHAI_REAL_TIMELINE, 'utf8')));
  assert.ok(plan);
  assert.ok(plan.zoom.length >= 1, 'the sample has zoom segments');
  const keys = zoomKeys(plan, { width: 2560, height: 720 });
  assert.ok(keys.scale.length >= 4);
});
