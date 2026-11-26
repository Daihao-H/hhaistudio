import test from 'node:test';
import assert from 'node:assert/strict';
import { frameTemplate, matchTemplate, motionFromPoints, smoothPoints } from './track.mjs';

function frame(width, height, paint) {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = paint(x, y);
  return { width, height, data };
}

function patterned(x, y) {
  const value = (x * 37 + y * 71 + (x % 5) * 23 + (y % 7) * 11) % 256;
  return value < 90 ? 25 : value;
}

test('a template follows a translated pattern without depending on its brightness offset', () => {
  const first = frame(64, 48, patterned);
  const moved = frame(64, 48, (x, y) => Math.max(0, patterned(x - 7, y - 4) - 20));
  const template = frameTemplate(first, { x: 0.25, y: 0.25, w: 0.1875, h: 0.25 });
  assert.deepEqual(matchTemplate(moved, template, { x: 16, y: 12 }, 12), { x: 23, y: 16, score: 1 });
});

test('a flat feature has no usable correlation and is refused', () => {
  const flat = frame(32, 24, () => 128);
  assert.throws(() => frameTemplate(flat, { x: 0.25, y: 0.25, w: 0.25, h: 0.25 }), /contrast/);
});

test('a template outside the frame or too small is refused', () => {
  const image = frame(32, 24, patterned);
  assert.throws(() => frameTemplate(image, { x: 0.9, y: 0.9, w: 0.2, h: 0.2 }), /inside/);
  assert.throws(() => frameTemplate(image, { x: 0.5, y: 0.5, w: 0, h: 0.1 }), /size/);
});

test('smoothing removes single-frame jitter and keeps the path endpoints', () => {
  const points = [{ t: 0, x: 0, y: 0, confidence: 1 }, { t: 1, x: 10, y: -4, confidence: 1 }, { t: 2, x: 0, y: 0, confidence: 1 }];
  assert.deepEqual(smoothPoints(points, 3), [
    { t: 0, x: 0, y: 0, confidence: 1 },
    { t: 1, x: 3.3333333333333335, y: -1.3333333333333333, confidence: 1 },
    { t: 2, x: 0, y: 0, confidence: 1 },
  ]);
});

test('tracking writes relative stage-pixel keys and stabilizing writes the inverse smoothed path', () => {
  const points = Array.from({ length: 9 }, (_, i) => ({ t: i / 8, x: i * 2, y: -i, confidence: i === 4 ? 0.2 : 1 }));
  const tracked = motionFromPoints(points, { width: 160, stageWidth: 1920, stabilize: false, maxKeys: 5 });
  assert.equal(tracked.keys[0].t, 0);
  assert.deepEqual(tracked.keys[0].v, [0, 0]);
  assert.equal(tracked.keys.at(-1).t, 1);
  assert.ok(tracked.keys.every((key) => Array.isArray(key.v) && key.v.length === 2));
  assert.equal(tracked.lowConfidence, 1);

  const stable = motionFromPoints(points, { width: 160, stageWidth: 1920, stabilize: true, maxKeys: 5 });
  assert.ok(stable.keys.every((key) => key.v[0] <= 0 && key.v[1] >= 0), 'stabilizing opposes the measured camera move');
  assert.deepEqual(stable.keys[0].v, [0, 0]);
});

test('a display matrix maps source displacement into clip-local stage translation', () => {
  const points = [{ t: 0, x: 10, y: 20, confidence: 1 }, { t: 1, x: 40, y: 50, confidence: 1 }];
  const tracked = motionFromPoints(points, { width: 160, height: 120, stageWidth: 1920, matrix: [0, 400, -360, 0] });
  assert.deepEqual(tracked.keys.at(-1).v, [-90, 75]);
  const stable = motionFromPoints(points, { width: 160, height: 120, stageWidth: 1920, matrix: [0, 400, -360, 0], stabilize: true });
  assert.deepEqual(stable.keys.at(-1).v, [90, -75]);
});

test('an empty or single-point path produces no keyframes', () => {
  assert.deepEqual(motionFromPoints([], { width: 160, stageWidth: 1920 }), { keys: [], lowConfidence: 0 });
  assert.deepEqual(motionFromPoints([{ t: 0, x: 0, y: 0, confidence: 1 }], { width: 160, stageWidth: 1920 }), { keys: [], lowConfidence: 0 });
});
