import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nearestTranslateKey, normalizeTrackingRoi, stabilizeTranslate, trackingKeysAtMatrices, trackingMatrix, trackingRoiReady, updateTranslateKey, withTranslate } from './tracking.ts';

const keys = [
  { t: 0, v: [0, 0] as [number, number] },
  { t: 1, v: [30, -10] as [number, number] },
  { t: 2, v: [60, 10] as [number, number] },
];

test('tracking replaces only translate and keeps the clip’s other motion properties', () => {
  const motion = {
    translate: [{ t: 0, v: [99, 99] as [number, number] }],
    scale: [{ t: 0, v: 1 }, { t: 1, v: 1.2 }],
    rotate: [{ t: 0, v: 5 }],
    opacity: [{ t: 0, v: 0.5 }],
  };
  assert.deepEqual(withTranslate(motion, keys), { ...motion, translate: keys });
  const { translate, ...rest } = withTranslate(motion, []);
  assert.equal(translate, undefined);
  assert.deepEqual(rest, { scale: motion.scale, rotate: motion.rotate, opacity: motion.opacity });
});

test('stabilizing smooths the path, preserves its endpoints and writes the inverse displacement', () => {
  const path = Array.from({ length: 19 }, (_, i) => ({ t: i / 10, v: [i * 10, i % 2 ? 8 : -8] as [number, number] }));
  path[9]!.v = [900, 800];
  const stable = stabilizeTranslate(path);
  assert.deepEqual(stable[0], { t: 0, v: [0, 0] });
  assert.deepEqual(stable.at(-1), { t: 1.8, v: [-180, 8] });
  assert.ok(stable[9]!.v[0] > -180 && stable[9]!.v[0] < -60, JSON.stringify(stable[9]));
  assert.ok(stable.every((key) => key.v[0] <= 0));
  assert.ok(Object.is(stable[0]!.v[0], 0));
  assert.ok(Object.is(stable[0]!.v[1], 0));
  assert.deepEqual(stabilizeTranslate([]), []);
});

test('a keyframe can be corrected and retimed without changing its neighbours', () => {
  assert.deepEqual(updateTranslateKey(keys, 1, { x: -20, y: 12, t: 1.5 }), [
    keys[0], { t: 1.5, v: [-20, 12] }, keys[2],
  ]);
  assert.deepEqual(updateTranslateKey(keys, 0, { t: -2 }), [
    { t: 0, v: [0, 0] }, keys[1], keys[2],
  ]);
  assert.deepEqual(updateTranslateKey(keys, 2, { t: 9 }, 3), [
    keys[0], keys[1], { t: 3, v: [60, 10] },
  ]);
});

test('retiming a key onto a neighbour merges them instead of writing duplicate CSS stops', () => {
  assert.deepEqual(updateTranslateKey(keys, 1, { t: 0 }), [
    { t: 0, v: [30, -10] }, keys[2],
  ]);
  assert.deepEqual(updateTranslateKey(keys, 1, { t: 2 }), [
    keys[0], { t: 2, v: [30, -10] },
  ]);
});

test('the key nearest the playhead is selected for manual correction', () => {
  assert.equal(nearestTranslateKey(keys, 0.4), 0);
  assert.equal(nearestTranslateKey(keys, 0.6), 1);
  assert.equal(nearestTranslateKey(keys, 99), 2);
  assert.equal(nearestTranslateKey([], 1), -1);
});

test('object-fit and the clip placement matrix map the whole source frame into stage translation', () => {
  const box = { w: 400, h: 360 };
  const source = { w: 160, h: 120 };
  assert.deepEqual(trackingMatrix(box, source, 'cover'), [480, 0, 0, 360]);
  assert.deepEqual(trackingMatrix(box, source, 'contain'), [400, 0, 0, 300]);
  assert.deepEqual(trackingMatrix(box, source, 'fill'), [400, 0, 0, 360]);
  assert.deepEqual(trackingMatrix(box, source, 'scale-down'), [160, 0, 0, 120]);
  assert.deepEqual(trackingMatrix({ w: 80, h: 60 }, source, 'scale-down'), [80, 0, 0, 60]);
  assert.deepEqual(trackingMatrix(box, source, 'none'), [160, 0, 0, 120]);
  assert.deepEqual(trackingMatrix(box, source, 'fill', [0, 1, -1, 0]), [0, 400, -360, 0]);
});

test('each analysis-frame displacement uses the placement matrix at its own keyframe time', () => {
  const path = [{ t: 0, v: [0, 0] as [number, number] }, { t: 0.5, v: [10, 5] as [number, number] }];
  assert.deepEqual(trackingKeysAtMatrices(path, [[1, 0, 0, 1], [0, 2, -3, 0]], { w: 400, h: 360, source: { w: 320, h: 180 }, fit: 'contain' }, { w: 160, h: 90 }), [
    { t: 0, v: [0, 0] }, { t: 0.5, v: [-6750, 16000] },
  ]);
});

test('a feature drag reads the same in either direction and stays inside the frame', () => {
  assert.deepEqual(normalizeTrackingRoi({ x: 0.7, y: 0.2 }, { x: 0.1, y: 0.8 }), { x: 0.1, y: 0.2, w: 0.6, h: 0.6 });
  assert.deepEqual(normalizeTrackingRoi({ x: -0.2, y: 1.2 }, { x: 0.4, y: 0.5 }), { x: 0, y: 0.5, w: 0.4, h: 0.5 });
  assert.deepEqual(normalizeTrackingRoi({ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }), { x: 0.2, y: 0.2, w: 0, h: 0 });
});

test('a feature must cover four pixels in the actual analysis frame', () => {
  const source = { w: 1920, h: 1080 };
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.02, h: 0.02 }, source), false);
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.025, h: 0.045 }, source), true);
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.025, h: 0.02 }, source), false);
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.02, h: 0.045 }, source), false);
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.125, h: 0.05 }, { w: 320, h: 1600 }), true);
  assert.equal(trackingRoiReady({ x: 0, y: 0, w: 0.02, h: 0.05 }, { w: 320, h: 1600 }), false);
});
