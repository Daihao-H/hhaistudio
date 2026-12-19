import test from 'node:test';
import assert from 'node:assert/strict';
import { applyZoomOps, planWithZoom, zoomRowsOf, zoomSegmentsOf } from './screencast-zoom.ts';

const plan = {
  source: { width: 1280, height: 720 },
  frame: { width: 1280, height: 720, padding: 0 },
  durationMs: 6000,
  motionBlur: false,
  easing: 'easeInOut' as const,
  zoom: [{ fromMs: 1000, toMs: 3000, x: 640, y: 360, zoom: 1.5 }],
};

test('面板上的几行与录制里的段一一对应（秒、百分比、倍率）', () => {
  const rows = zoomRowsOf(plan);
  assert.deepEqual(rows, [{ fromS: 1, toS: 3, x: 0.5, y: 0.5, zoom: 1.5 }]);
  assert.deepEqual(planWithZoom(plan, rows).zoom, plan.zoom);
});

test('改一行只动这一段，其余照旧', () => {
  const rows = zoomRowsOf(plan);
  rows[0] = { ...rows[0], zoom: 2.2, x: 0.25 };
  const next = planWithZoom(plan, rows);
  assert.equal(next.zoom[0].zoom, 2.2);
  assert.equal(next.zoom[0].x, 320);
  assert.equal(next.zoom[0].fromMs, 1000);
});

test('段按起点排队、重叠的部分被前一段收掉、倒着的丢掉', () => {
  const out = zoomSegmentsOf([
    { fromS: 4, toS: 6, x: 0.5, y: 0.5, zoom: 1.4 },
    { fromS: 1, toS: 3, x: 0.5, y: 0.5, zoom: 1.2 },
    { fromS: 2.5, toS: 4.8, x: 0.5, y: 0.5, zoom: 1.6 },
    { fromS: 5, toS: 5, x: 0.5, y: 0.5, zoom: 2 },
  ], plan);
  assert.deepEqual(out.map((one) => [one.fromMs, one.toMs]), [[1000, 3000], [3000, 4800], [4800, 6000]]);
});

test('段被裁到片子的长度里，倍率收到 1–3', () => {
  const out = zoomSegmentsOf([{ fromS: 5, toS: 60, x: -1, y: 2, zoom: 9 }], plan);
  assert.equal(out.length, 1);
  assert.equal(out[0].toMs, 6000);
  assert.equal(out[0].x, 0);
  assert.equal(out[0].y, 720);
  assert.equal(out[0].zoom, 3);
});

test('写关键帧：两头都回到常态倍率，style 也一起写', () => {
  const ops = applyZoomOps({ plan, clip: { id: 'shot' }, frame: { width: 1280, height: 720 }, lengthS: 6, speed: 1 });
  assert.equal(ops.length, 2);
  const keys = ops[0];
  if (keys.op !== 'keyframes') throw new Error('no keys');
  const scale = keys.set['shot--scale'];
  assert.ok(scale);
  assert.match(String(scale), /^0% \{ scale: 1/);
  assert.match(String(scale), /100% \{ scale: 1/);
  assert.ok(keys.set['shot--translate']);
  assert.match(String(keys.set['shot--translate']), /translate: /);
  assert.equal(keys.set['shot--blur'], undefined);
  const props = ops[1];
  if (props.op !== 'props') throw new Error('no props');
  assert.equal(props.edits[0].clip, 'shot');
});

test('画框开着时常态倍率是 1-2·padding，运动模糊多一条独立动画', () => {
  const framed = { ...plan, frame: { width: 1280, height: 720, padding: 0.04 }, motionBlur: true };
  const ops = applyZoomOps({ plan: framed, clip: { id: 'shot', style: 'z-index:1' }, frame: { width: 1280, height: 720 }, lengthS: 6 });
  const keys = ops[0];
  if (keys.op !== 'keyframes') throw new Error('no keys');
  assert.match(String(keys.set['shot--scale']), /^0% \{ scale: 0.92/);
  const blur = keys.set['shot--blur'];
  assert.ok(blur);
  assert.match(String(blur), /^0% \{ filter: blur\(0px\)/);
  const props = ops[1];
  if (props.op !== 'props') throw new Error('no props');
  assert.match(props.edits[0].value, /^z-index: 1; animation: .*shot--blur 6s linear both$/);
});
