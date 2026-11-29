import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIME_REMAP_PRESETS,
  applyTimeRemapPreset,
  smoothTimeRemapHandles,
  moveTimeRemapPoints,
} from './time-remap-enhancements.mjs';
import { normalizeTimeRemap, sampleTimeRemap, timeRemapDuration } from './time-remap.mjs';

const point = (id, outTime, srcTime, extra = {}) => ({
  id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
  inType: 'linear', outType: 'linear', ...extra,
});
const config = (keyframes, extra = {}) => ({
  clipId: 'clip', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false, keyframes, ...extra,
});
const near = (actual, expected, epsilon = 1e-4) => assert.ok(
  Math.abs(actual - expected) < epsilon,
  `${actual} != ${expected} within ${epsilon}`,
);
const speedAt = (remap, outTime, sourceLength) => sampleTimeRemap(remap, outTime, sourceLength).speedPercent / 100;

test('preset metadata offers exactly the five plan presets and linear is normalized identity', () => {
  assert.deepEqual(TIME_REMAP_PRESETS.map(({ id }) => id), [
    'linear', 'easeInSlowToFast', 'easeOutFastToSlow', 'sCarpet', 'freezeHold',
  ]);
  for (const preset of TIME_REMAP_PRESETS) {
    assert.equal(typeof preset.label, 'string');
    assert.ok(preset.label.length > 0);
    assert.equal(typeof preset.description, 'string');
    assert.ok(preset.description.length > 0);
  }

  const original = config([
    point('old-start', 0, 0), point('old-end', 20, 10),
  ], { interpMode: 'optical', audioFollow: true, enable: false, reverse: true });
  const remap = applyTimeRemapPreset(original, 'linear', 10);
  assert.deepEqual(remap.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 10, srcTime: 10 },
  ]);
  for (const keyframe of remap.keyframes) {
    assert.deepEqual(keyframe.inHandle, { dx: 0, dy: 0 });
    assert.deepEqual(keyframe.outHandle, { dx: 0, dy: 0 });
    assert.equal(keyframe.inType, 'linear');
    assert.equal(keyframe.outType, 'linear');
  }
  assert.equal(remap.clipId, 'clip');
  assert.equal(remap.enable, true);
  assert.equal(remap.interpMode, 'optical');
  assert.equal(remap.audioFollow, true);
  assert.equal(remap.reverse, false);
  assert.equal(new Set(remap.keyframes.map(({ id }) => id)).size, 2);
  assert.ok(remap.keyframes.every(({ id }) => id !== 'old-start' && id !== 'old-end'));
  assert.deepEqual(remap, normalizeTimeRemap(remap, 10));
  for (let step = 0; step <= 20; step += 1) near(speedAt(remap, step / 2, 10), 1);
});

test('presets retain a non-100% clip output duration instead of resetting its average speed', () => {
  const remap = applyTimeRemapPreset(null, 'linear', 4, 2);
  near(timeRemapDuration(remap), 2);
  near(speedAt(remap, 1, 4), 2);

  const eased = applyTimeRemapPreset(null, 'easeInSlowToFast', 4, 2);
  near(timeRemapDuration(eased), 2);
  near(sampleTimeRemap(eased, 2, 4).srcTime, 4);
});

test('ease presets sample as increasing and decreasing source speed between exact endpoints', () => {
  const length = 8;
  const easingIn = applyTimeRemapPreset(null, 'easeInSlowToFast', length);
  const easingOut = applyTimeRemapPreset(null, 'easeOutFastToSlow', length);
  for (const remap of [easingIn, easingOut]) {
    assert.equal(remap.keyframes.length, 2);
    near(sampleTimeRemap(remap, 0, length).srcTime, 0);
    near(sampleTimeRemap(remap, length, length).srcTime, length);
    let previous = -Infinity;
    for (let step = 0; step <= 80; step += 1) {
      const source = sampleTimeRemap(remap, step / 10, length).srcTime;
      assert.ok(source >= previous);
      previous = source;
    }
  }
  const inSlopes = [0, 0.25, 0.5, 0.75, 1].map((fraction) => speedAt(easingIn, fraction * length, length));
  const outSlopes = [0, 0.25, 0.5, 0.75, 1].map((fraction) => speedAt(easingOut, fraction * length, length));
  assert.ok(inSlopes[0] < 0.1);
  assert.ok(inSlopes.at(-1) > 2);
  assert.ok(outSlopes[0] > 2);
  assert.ok(outSlopes.at(-1) < 0.1);
  for (let index = 1; index < inSlopes.length; index += 1) {
    assert.ok(inSlopes[index] > inSlopes[index - 1]);
    assert.ok(outSlopes[index] < outSlopes[index - 1]);
  }
});

test('sCarpet and freezeHold generate sampled fast-slow-fast and hold-then-rise curves', () => {
  const length = 12;
  const carpet = applyTimeRemapPreset(null, 'sCarpet', length);
  const carpetSlopes = [0, 0.5, 1].map((fraction) => speedAt(carpet, fraction * length, length));
  assert.ok(carpetSlopes[0] > 1);
  assert.ok(carpetSlopes[1] < 0.5);
  assert.ok(carpetSlopes[2] > 1);
  assert.deepEqual(carpet.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 6, srcTime: 3.6 }, { outTime: 12, srcTime: 12 },
  ]);

  const freeze = applyTimeRemapPreset(null, 'freezeHold', length);
  assert.deepEqual(freeze.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 4.8, srcTime: 4.8 },
    { outTime: 9.6, srcTime: 4.8 }, { outTime: 12, srcTime: 12 },
  ]);
  near(speedAt(freeze, 2, length), 1);
  near(speedAt(freeze, 6, length), 0);
  near(speedAt(freeze, 10.5, length), 3);
  for (let step = 0; step <= 24; step += 1) {
    near(sampleTimeRemap(freeze, step / 2, length).srcTime, step / 2 <= 9.6 ? Math.min(step / 2, 4.8) : 4.8 + (step / 2 - 9.6) * 3);
  }
});

test('every preset stays finite, source-bounded and X-invertible, with fresh IDs and safe fallbacks', () => {
  for (const length of [0.001, 0.004, 0.005, 1, 7.25, 100]) {
    const used = new Set(['existing']);
    const previous = config([point('existing', 0, 0)], { clipId: 'kept' });
    for (const { id } of TIME_REMAP_PRESETS) {
      const remap = applyTimeRemapPreset(previous, id, length);
      assert.equal(remap.clipId, 'kept');
      assert.equal(remap.enable, true);
      assert.equal(remap.reverse, false);
      assert.ok(remap.keyframes.length >= 2);
      assert.equal(new Set(remap.keyframes.map((keyframe) => keyframe.id)).size, remap.keyframes.length);
      for (const keyframe of remap.keyframes) {
        assert.ok(!used.has(keyframe.id));
        used.add(keyframe.id);
        assert.ok(Number.isFinite(keyframe.outTime));
        assert.ok(Number.isFinite(keyframe.srcTime));
        assert.ok(keyframe.srcTime >= 0 && keyframe.srcTime <= length + 1e-9);
      }
      near(remap.keyframes[0].outTime, 0);
      near(remap.keyframes[0].srcTime, 0);
      near(remap.keyframes.at(-1).outTime, length);
      near(remap.keyframes.at(-1).srcTime, length);
      let previousSource = -Infinity;
      for (let step = 0; step <= 100; step += 1) {
        const outTime = step * length / 100;
        const sampled = sampleTimeRemap(remap, outTime, length).srcTime;
        assert.ok(Number.isFinite(sampled));
        assert.ok(sampled >= -1e-9 && sampled <= length + 1e-9);
        assert.ok(sampled >= previousSource - 1e-9);
        previousSource = sampled;
      }
      remap.keyframes.forEach((keyframe, index, all) => {
        for (const [side, neighbour] of [
          ['in', all[index - 1]], ['out', all[index + 1]],
        ]) {
          const handle = keyframe[`${side}Handle`];
          assert.ok(Number.isFinite(handle.dx) && Number.isFinite(handle.dy));
          assert.ok(handle.dx >= 0);
          if (neighbour) assert.ok(handle.dx <= Math.abs(neighbour.outTime - keyframe.outTime) + 1e-9);
          const controlSource = keyframe.srcTime + (side === 'out' ? handle.dy : -handle.dy);
          assert.ok(controlSource >= -1e-9 && controlSource <= length + 1e-9);
        }
      });
    }
  }

  const original = config([point('a', 0, 0), point('b', 4, 4)]);
  assert.deepEqual(applyTimeRemapPreset(original, 'missing', 4), normalizeTimeRemap(original, 4));
  assert.deepEqual(applyTimeRemapPreset(original, null, 4), normalizeTimeRemap(original, 4));
  assert.doesNotThrow(() => applyTimeRemapPreset(null, 'sCarpet', Number.NaN));
  const fallback = applyTimeRemapPreset(null, 'linear', Number.NaN);
  const normalizedFallback = normalizeTimeRemap(null, Number.NaN);
  assert.deepEqual(
    { ...fallback, keyframes: fallback.keyframes.map(({ id, ...keyframe }) => keyframe) },
    { ...normalizedFallback, keyframes: normalizedFallback.keyframes.map(({ id, ...keyframe }) => keyframe) },
  );
});

test('smoothing repairs an interior speed jump without moving points or changing settings', () => {
  const curve = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.5, dy: 0.5 } }),
    point('join', 2, 1, {
      inType: 'bezier', inHandle: { dx: 0.5, dy: 0.5 },
      outType: 'bezier', outHandle: { dx: 0.5, dy: 1.5 },
    }),
    point('end', 4, 4, { inType: 'bezier', inHandle: { dx: 0.5, dy: 0 } }),
  ], { clipId: 'smooth-me', interpMode: 'blend', audioFollow: true, enable: true });
  const beforeGap = Math.abs(speedAt(curve, 2 - 1e-5, 4) - speedAt(curve, 2 + 1e-5, 4));
  assert.ok(beforeGap > 1.9);

  const smoothed = smoothTimeRemapHandles(curve, 4);
  const afterGap = Math.abs(speedAt(smoothed, 2 - 1e-5, 4) - speedAt(smoothed, 2 + 1e-5, 4));
  assert.ok(afterGap < beforeGap / 100);
  assert.ok(afterGap < 1e-4);
  assert.deepEqual(smoothed.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })),
    curve.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })));
  assert.deepEqual({ ...smoothed, keyframes: undefined }, { ...curve, keyframes: undefined });
  assert.deepEqual(smoothed.keyframes[0].outHandle, curve.keyframes[0].outHandle);
  assert.deepEqual(smoothed.keyframes[2].inHandle, curve.keyframes[2].inHandle);
  assert.deepEqual(smoothed, normalizeTimeRemap(smoothed, 4));
  assert.equal(curve.keyframes[1].outHandle.dy, 1.5);
});

test('smoothing handles uneven reverse segments, direction changes and invalid options safely', () => {
  const reverse = config([point('a', 0, 4), point('b', 1, 2), point('c', 4, 0)]);
  const repaired = smoothTimeRemapHandles(reverse, 4, { handleRatio: 0.25 });
  const join = repaired.keyframes[1];
  assert.deepEqual(join.inHandle, { dx: 0.25, dy: -1 / 6 });
  assert.deepEqual(join.outHandle, { dx: 0.75, dy: -0.5 });
  near(join.inHandle.dy / join.inHandle.dx, -2 / 3);
  near(join.outHandle.dy / join.outHandle.dx, -2 / 3);
  near(speedAt(repaired, 1 - 1e-5, 4), -2 / 3, 0.001);
  near(speedAt(repaired, 1 + 1e-5, 4), -2 / 3, 0.001);
  assert.ok(Math.abs(speedAt(repaired, 1 - 1e-5, 4) - speedAt(repaired, 1 + 1e-5, 4)) < 0.001);
  assert.equal(repaired.reverse, true);
  assert.deepEqual(repaired.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })),
    reverse.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })));

  const turning = config([point('a', 0, 0), point('b', 2, 4), point('c', 4, 0)]);
  const heldJoin = smoothTimeRemapHandles(turning, 4);
  assert.deepEqual(heldJoin.keyframes[1].inHandle, { dx: 2 / 3, dy: 0 });
  assert.deepEqual(heldJoin.keyframes[1].outHandle, { dx: 2 / 3, dy: 0 });
  near(speedAt(heldJoin, 2 - 1e-5, 4), 0);
  near(speedAt(heldJoin, 2 + 1e-5, 4), 0);

  for (const options of [null, {}, { handleRatio: Number.NaN }, { handleRatio: -1 }, { handleRatio: Infinity }]) {
    const result = smoothTimeRemapHandles(reverse, 4, options);
    assert.ok(result.keyframes.every((keyframe) => Number.isFinite(keyframe.inHandle.dx) && Number.isFinite(keyframe.outHandle.dy)));
    assert.deepEqual(result, normalizeTimeRemap(result, 4));
  }
  assert.doesNotThrow(() => smoothTimeRemapHandles({ keyframes: [null, { outTime: 'bad' }] }, Number.NaN));
  assert.deepEqual(smoothTimeRemapHandles(null, 4), normalizeTimeRemap(null, 4));
});

test('batch dragging translates selected interior points while preserving their relative offsets', () => {
  const curve = config([
    point('start', 0, 0), point('a', 1, 1), point('b', 3, 2), point('end', 6, 6),
  ], { clipId: 'batch', interpMode: 'optical', audioFollow: true });
  const moved = moveTimeRemapPoints(curve, ['b', 'a', 'a', 'missing'], 0.5, 0.5, 6);
  assert.deepEqual(moved.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: 'a', outTime: 1.5, srcTime: 1.5 },
    { id: 'b', outTime: 3.5, srcTime: 2.5 },
    { id: 'end', outTime: 6, srcTime: 6 },
  ]);
  assert.equal(moved.keyframes[2].outTime - moved.keyframes[1].outTime, 2);
  assert.equal(moved.keyframes[2].srcTime - moved.keyframes[1].srcTime, 1);
  assert.deepEqual({ ...moved, keyframes: undefined }, { ...curve, keyframes: undefined });
  assert.deepEqual(moved, normalizeTimeRemap(moved, 6));
  assert.deepEqual(curve.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 1, srcTime: 1 },
    { outTime: 3, srcTime: 2 }, { outTime: 6, srcTime: 6 },
  ]);
});

test('disjoint selected runs share one translation when clamped by a fixed neighbour', () => {
  const curve = config([
    point('start', 0, 0), point('a', 1, 1), point('b', 2, 2),
    point('c', 2.1, 2.1), point('d', 3, 3), point('end', 6, 6),
  ]);
  const moved = moveTimeRemapPoints(curve, ['a', 'c'], 1.5, 0, 6);
  near(moved.keyframes[1].outTime - curve.keyframes[1].outTime, 0.899);
  near(moved.keyframes[3].outTime - curve.keyframes[3].outTime, 0.899);
  near(moved.keyframes[3].outTime - moved.keyframes[1].outTime, 1.1);
});

test('selected endpoints move within normalization and colliding batches keep their spacing', () => {
  const curve = config([
    point('start', 0, 0), point('a', 1, 1), point('b', 3, 2), point('end', 6, 6),
  ]);
  const withEndpoints = moveTimeRemapPoints(curve, ['start', 'a', 'end'], 0.5, 2, 10);
  assert.deepEqual(withEndpoints.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 2 },
    { id: 'a', outTime: 1.5, srcTime: 3 },
    { id: 'b', outTime: 3, srcTime: 2 },
    { id: 'end', outTime: 6.5, srcTime: 8 },
  ]);
  assert.equal(withEndpoints.keyframes.length, 4);

  const rightCollision = moveTimeRemapPoints(curve, ['a', 'b'], 10, 10, 6);
  assert.deepEqual(rightCollision.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: 'a', outTime: 3.999, srcTime: 5 },
    { id: 'b', outTime: 5.999, srcTime: 6 },
    { id: 'end', outTime: 6, srcTime: 6 },
  ]);
  near(rightCollision.keyframes[2].outTime - rightCollision.keyframes[1].outTime, 2);
  near(rightCollision.keyframes[2].srcTime - rightCollision.keyframes[1].srcTime, 1);

  const leftCollision = moveTimeRemapPoints(curve, ['a', 'b'], -10, -10, 6);
  assert.deepEqual(leftCollision.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: 'a', outTime: 0.001, srcTime: 0 },
    { id: 'b', outTime: 2.001, srcTime: 1 },
    { id: 'end', outTime: 6, srcTime: 6 },
  ]);
  near(leftCollision.keyframes[2].outTime - leftCollision.keyframes[1].outTime, 2);
  near(leftCollision.keyframes[2].srcTime - leftCollision.keyframes[1].srcTime, 1);
  for (const moved of [withEndpoints, rightCollision, leftCollision]) {
    assert.deepEqual(moved, normalizeTimeRemap(moved, moved === withEndpoints ? 10 : 6));
  }
});
