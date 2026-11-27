import test from 'node:test';
import assert from 'node:assert/strict';
import { planRemapFrame } from './time-remap-frames.mjs';

const point = (id, outTime, srcTime) => ({
  id, outTime, srcTime,
  inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
  inType: 'linear', outType: 'linear',
});
const remap = (keyframes, interpMode = 'blend', extra = {}) => ({
  clipId: 'clip', enable: true, interpMode, reverse: false, audioFollow: false,
  keyframes, ...extra,
});
const span = (sourceLength = 2, value = null, outTime = 0) => ({ outTime, sourceLength, remap: value });
const frames = (...entries) => entries.map(([frame, time, duration = 1 / 30]) => ({ frame, time, duration }));
const cfr = (count = 3, fps = 1, start = 0) => frames(...Array.from({ length: count }, (_, index) => [index, start + index / fps, 1 / fps]));
const frozenAt = (sourceTime, sourceLength = 2, interpMode = 'blend') => remap([
  point('start', 0, sourceTime), point('end', 1, sourceTime),
], interpMode);
const near = (actual, expected, epsilon = 1e-7) => assert.ok(
  Math.abs(actual - expected) <= epsilon,
  `${actual} != ${expected} within ${epsilon}`,
);
const assertFiniteNumbers = (value) => {
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number') assert.ok(Number.isFinite(entry), `${key} must be finite`);
  }
};

test('disabled and absent remaps use nearest at the exact output-frame clock', () => {
  const table = cfr(3);
  for (const [fps, outFrame] of [[24, 12], [30, 15], [60, 30]]) {
    const result = planRemapFrame(span(2, remap([
      point('start', 0, 1), point('end', 1, 1),
    ], 'optical', { enable: false }), 0.75), outFrame, fps, table);
    near(result.y, 0.5);
    assert.equal(result.nearest.frame, 1);
    assert.equal(result.effectiveMode, 'nearest');
    assert.equal(result.requestedMode, 'optical');
    assert.equal(result.fallbackReason, 'remap-disabled');
  }
  const absent = planRemapFrame(span(2, null, 0.75), 15, 30, table);
  near(absent.y, 0.5);
  assert.equal(absent.effectiveMode, 'nearest');
  assert.equal(absent.requestedMode, 'nearest');
  assert.equal(absent.fallbackReason, null);
});

test('an arbitrary preview sample matches the same moment on an output-frame grid', () => {
  const table = cfr(3, 4);
  const value = remap([point('start', 0, 0), point('end', 1, 1)]);
  const direct = planRemapFrame(
    span(1, value), 0, 30, table, { outTime: 0.375 },
  );
  const grid = planRemapFrame(
    span(1, value), 15, 40, table,
  );
  assert.deepEqual(direct, grid);
});

test('nearest uses actual PTS and resolves an exact distance tie toward the later frame', () => {
  const table = frames([10, 0], [11, 0.04], [12, 0.1]);
  const exact = planRemapFrame(span(1, frozenAt(0.04, 1, 'nearest')), 0, 24, table);
  assert.equal(exact.nearest.frame, 11);
  assert.equal(exact.prev.frame, 11);
  assert.equal(exact.next.frame, 11);
  assert.equal(exact.mix, 0);

  const tie = planRemapFrame(span(1, frozenAt(0.07, 1, 'nearest')), 0, 24, table);
  assert.equal(tie.nearest.frame, 12);
  assert.equal(tie.prev.frame, 11);
  assert.equal(tie.next.frame, 12);
  near(tie.mix, 0.5);
});

test('blend brackets a midpoint using actual frame timestamps', () => {
  const table = frames([4, 0], [9, 1]);
  const result = planRemapFrame(span(2, frozenAt(0.5)), 0, 24, table);
  assert.equal(result.effectiveMode, 'blend');
  assert.equal(result.fallbackReason, null);
  assert.equal(result.prev.frame, 4);
  assert.equal(result.next.frame, 9);
  near(result.mix, 0.5);
  assert.equal(result.nearest.frame, 9, 'nearest still breaks a midpoint tie later');
  assert.equal(result.hold, true, 'the frozen mapping has no source motion');
  assert.equal(result.monotonic, true, 'a frozen mapping is monotonic even though it is held');
});

test('reverse mappings retain their source direction and blend backward', () => {
  const value = remap([point('start', 0, 2), point('end', 2, 0)], 'blend', { reverse: true });
  const result = planRemapFrame(span(2, value), 2, 4, cfr(3));
  near(result.y, 1.5);
  assert.equal(result.prev.frame, 1);
  assert.equal(result.next.frame, 2);
  near(result.mix, 0.5);
  assert.equal(result.monotonic, true);
  assert.equal(result.hold, false);
  assert.equal(result.effectiveMode, 'blend');
});

test('frozen mappings hold the selected frame and reject optical interpolation', () => {
  const value = frozenAt(1, 2, 'optical');
  const result = planRemapFrame(span(2, value), 1, 2, cfr(3), { opticalAvailable: true });
  near(result.y, 1);
  assert.equal(result.hold, true);
  assert.equal(result.monotonic, true);
  assert.equal(result.effectiveMode, 'nearest');
  assert.equal(result.fallbackReason, 'frozen-mapping');
  assert.equal(result.nearest.frame, 1);
  assert.equal(result.prev.frame, 1);
  assert.equal(result.next.frame, 1);
  assert.equal(result.mix, 0);
});

test('local monotonicity is independent of a nonmonotonic curve elsewhere', () => {
  const value = remap([
    point('start', 0, 1), point('valley', 0.5, 0),
    point('middle', 1, 1), point('end', 2, 2),
  ], 'optical');
  const result = planRemapFrame(span(2, value), 3, 2, cfr(3), { opticalAvailable: true });
  near(result.y, 1.5);
  assert.equal(result.monotonic, true);
  assert.equal(result.effectiveMode, 'optical');
  assert.equal(result.fallbackReason, null);
  assert.equal(result.hold, false);
});

test('a local direction change falls back from optical to blend without rewriting the curve', () => {
  const value = remap([
    point('start', 0, 0.5), point('peak', 0.5, 1), point('end', 1, 0),
  ], 'optical');
  const result = planRemapFrame(span(2, value), 0, 1, cfr(3), { opticalAvailable: true });
  near(result.y, 0.5);
  assert.equal(result.monotonic, false);
  assert.equal(result.effectiveMode, 'blend');
  assert.equal(result.fallbackReason, 'nonmonotonic-mapping');
  assert.equal(result.prev.frame, 0);
  assert.equal(result.next.frame, 1);
  near(result.mix, 0.5);
});

test('VFR timestamp gaps still provide a proportional blend interval', () => {
  const table = frames([0, 0, 0.1], [1, 0.1, 0.4], [2, 0.5, 0.5]);
  const result = planRemapFrame(span(1, frozenAt(0.3, 1)), 0, 24, table);
  assert.equal(result.effectiveMode, 'blend');
  assert.equal(result.prev.frame, 1);
  assert.equal(result.next.frame, 2);
  near(result.mix, 0.5);
});

test('duplicate and out-of-order timestamps normalize deterministically', () => {
  const table = frames([0, 0], [1, 1], [2, 1], [3, 0.5], [4, Number.NaN], [5, 0.75, 0]);
  const snapshot = structuredClone(table);
  const result = planRemapFrame(span(1, frozenAt(0.75, 1)), 0, 24, table);
  assert.equal(result.prev.frame, 3, 'the 0.5-second frame survives reordering');
  assert.equal(result.next.frame, 2, 'the later decoded frame wins a duplicate PTS');
  near(result.mix, 0.5);
  assert.equal(result.nearest.frame, 2, 'the nearest tie also chooses the later frame');
  assert.deepEqual(table, snapshot, 'planning never mutates the decoded table');
});

test('invalid metadata disables interpolation but preserves nearest sampling', () => {
  for (const metadata of [
    { valid: false }, { nominalFps: 0 }, { nominalFps: Number.NaN }, { nominalFps: Number.POSITIVE_INFINITY },
  ]) {
    const table = Object.assign(cfr(3), metadata);
    const result = planRemapFrame(span(2, frozenAt(0.25)), 0, 24, table);
    assert.equal(result.effectiveMode, 'nearest');
    assert.equal(result.fallbackReason, 'invalid-metadata');
    assert.equal(result.nearest.frame, 0);
  }
});

test('valid nominal FPS metadata does not replace actual PTS bracketing', () => {
  const table = Object.assign(frames([7, 0], [8, 0.2], [9, 0.8]), { nominalFps: 30, valid: true });
  const result = planRemapFrame(span(1, frozenAt(0.5, 1)), 0, 24, table);
  assert.equal(result.effectiveMode, 'blend');
  assert.equal(result.prev.frame, 8);
  assert.equal(result.next.frame, 9);
  near(result.mix, 0.5);
});

test('sourceOffset affects lookup only and returned y stays clip-local', () => {
  const table = frames([20, 10], [21, 11], [22, 12]);
  const result = planRemapFrame(span(2, frozenAt(1)), 0, 24, table, { sourceOffset: 10 });
  near(result.y, 1);
  assert.equal(result.sourceOffset, 10);
  assert.equal(result.nearest.frame, 21);
  assert.equal(result.prev.frame, 21);
  assert.equal(result.next.frame, 21);
  assert.equal(result.mix, 0);

  const negative = planRemapFrame(span(2, frozenAt(1)), 0, 24, cfr(3), { sourceOffset: -0.5 });
  near(negative.y, 1);
  assert.equal(negative.sourceOffset, -0.5);
  near(negative.mix, 0.5);
  assert.equal(negative.nearest.frame, 1, 'lookup at 0.5 chooses the later actual frame');
});

test('invalid source offsets normalize to zero with an explicit reason', () => {
  const result = planRemapFrame(span(2, frozenAt(0.25)), 0, 24, cfr(3), { sourceOffset: Number.NaN });
  assert.equal(result.sourceOffset, 0);
  assert.equal(result.fallbackReason, 'invalid-source-offset');
  near(result.y, 0.25);
  assert.equal(result.nearest.frame, 0);
});

test('optical is selected only when explicitly available and locally safe', () => {
  const table = cfr(3);
  const value = remap([point('start', 0, 0), point('end', 1, 1)], 'optical');
  const available = planRemapFrame(span(2, value), 1, 4, table, { opticalAvailable: true });
  assert.equal(available.effectiveMode, 'optical');
  assert.equal(available.fallbackReason, null);
  assert.equal(available.prev.frame, 0);
  assert.equal(available.next.frame, 1);
  near(available.mix, 0.25);

  for (const options of [{}, { opticalAvailable: false }, { opticalAvailable: 'true' }]) {
    const result = planRemapFrame(span(2, value), 1, 4, table, options);
    assert.equal(result.effectiveMode, 'blend');
    assert.equal(result.fallbackReason, 'optical-unavailable');
  }
});

test('optical remains representable for a monotonic reverse mapping', () => {
  const value = remap([point('start', 0, 2), point('end', 2, 0)], 'optical', { reverse: true });
  const result = planRemapFrame(span(2, value), 2, 4, cfr(3), { opticalAvailable: true });
  near(result.y, 1.5);
  assert.equal(result.effectiveMode, 'optical');
  assert.equal(result.fallbackReason, null);
  assert.equal(result.monotonic, true);
});

test('requested blend needs two distinct valid neighbors', () => {
  const exact = planRemapFrame(span(2, frozenAt(1)), 0, 24, cfr(3));
  assert.equal(exact.effectiveMode, 'nearest');
  assert.equal(exact.fallbackReason, 'insufficient-neighbors');
  assert.equal(exact.prev.frame, 1);
  assert.equal(exact.next.frame, 1);
  assert.equal(exact.mix, 0);

  const single = planRemapFrame(span(2, frozenAt(0.5)), 0, 24, frames([8, 0.5, 0.5]));
  assert.equal(single.effectiveMode, 'nearest');
  assert.equal(single.fallbackReason, 'insufficient-neighbors');
  assert.equal(single.nearest.frame, 8);
});

test('invalid fps and output ordinals select the first valid frame deterministically', () => {
  const table = cfr(3);
  for (const fps of [0, -24, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = planRemapFrame(span(2, null, 1.5), 1, fps, table);
    assert.equal(result.nearest.frame, 0);
    assert.equal(result.effectiveMode, 'nearest');
    assert.equal(result.fallbackReason, 'invalid-fps');
    assert.equal(result.monotonic, false);
    assertFiniteNumbers(result);
  }
  for (const outFrame of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    const result = planRemapFrame(span(2, null, 1.5), outFrame, 24, table);
    assert.equal(result.nearest.frame, 0);
    assert.equal(result.effectiveMode, 'nearest');
    assert.equal(result.fallbackReason, 'invalid-out-frame');
    assertFiniteNumbers(result);
  }
});

test('malformed, empty, and wholly invalid frame tables return a finite null-frame plan', () => {
  for (const table of [null, undefined, {}, [], frames([0, Number.NaN], [1, 0, 0], [-1, 0.5], [2.5, 1])]) {
    const result = planRemapFrame(span(2, null), 0, 24, table);
    assert.equal(result.nearest, null);
    assert.equal(result.prev, null);
    assert.equal(result.next, null);
    assert.equal(result.y, 0);
    assert.equal(result.mix, 0);
    assert.equal(result.hold, false);
    assert.equal(result.monotonic, false);
    assert.equal(result.effectiveMode, 'nearest');
    assert.ok(result.fallbackReason);
    assertFiniteNumbers(result);
  }
});

test('a malformed remap explicitly falls back instead of silently looking unremapped', () => {
  const result = planRemapFrame(span(2, 'not a curve'), 0, 24, cfr(3));
  assert.equal(result.fallbackReason, 'invalid-remap');
  assert.equal(result.requestedMode, 'nearest');
  assert.equal(result.nearest.frame, 0);
});

test('invalid source lengths and spans fall back safely instead of throwing', () => {
  for (const value of [
    span(Number.NaN, null), span(-1, null), span(Number.POSITIVE_INFINITY, null), null, {},
  ]) {
    const result = planRemapFrame(value, 0, 24, cfr(3));
    assert.equal(result.nearest.frame, 0);
    assert.equal(result.effectiveMode, 'nearest');
    assert.ok(result.fallbackReason);
    assertFiniteNumbers(result);
  }
});

test('source-time and frame-table bounds clamp without losing clip-local y', () => {
  const result = planRemapFrame(span(2, null), 5, 1, cfr(3));
  assert.equal(result.y, 2);
  assert.equal(result.nearest.frame, 2);
  assert.equal(result.prev.frame, 2);
  assert.equal(result.next.frame, 2);
  assert.equal(result.hold, true);

  const shortTable = planRemapFrame(span(2, null), 2, 1, frames([0, 0, 0.25], [1, 1, 0.25]));
  assert.equal(shortTable.y, 2, 'clip-local source time stays clamped to sourceLength');
  assert.equal(shortTable.nearest.frame, 1, 'lookup separately clamps to the decoded interval');
  assert.equal(shortTable.prev.frame, 1);
  assert.equal(shortTable.next.frame, 1);
  assert.equal(shortTable.hold, true);

  const offsetStart = planRemapFrame(span(2, null), 0, 1, frames([5, 0.5, 0.5]), { sourceOffset: 10 });
  assert.equal(offsetStart.y, 0);
  assert.equal(offsetStart.nearest.frame, 5);
});

test('slow motion holds only while the same actual nearest frame is selected', () => {
  const held = planRemapFrame(span(1, null), 0, 60, cfr(2));
  assert.equal(held.nearest.frame, 0);
  assert.equal(held.hold, true);
  assert.equal(held.monotonic, true);

  const moving = planRemapFrame(span(1, null), 0, 2, cfr(2));
  assert.equal(moving.nearest.frame, 0);
  assert.equal(moving.hold, false, 'the interval ends on the later frame at the exact tie');
});

test('extreme finite timestamps cannot overflow the blend fraction', () => {
  const table = frames(
    [0, -Number.MAX_VALUE, Number.MAX_VALUE],
    [1, Number.MAX_VALUE, Number.MAX_VALUE],
  );
  const result = planRemapFrame(span(1, null), 0, 24, table);
  assert.equal(result.mix, 0.5);
  assert.equal(result.nearest.frame, 1);
  assertFiniteNumbers(result);
});

test('plans are deterministic and do not mutate frozen inputs', () => {
  const table = Object.freeze(frames([0, 0], [1, 1]).map(Object.freeze));
  const value = Object.freeze(remap(Object.freeze([
    Object.freeze({ ...point('start', 0, 0), inHandle: Object.freeze({ dx: 0, dy: 0 }), outHandle: Object.freeze({ dx: 0, dy: 0 }) }),
    Object.freeze({ ...point('end', 1, 2), inHandle: Object.freeze({ dx: 0, dy: 0 }), outHandle: Object.freeze({ dx: 0, dy: 0 }) }),
  ]), 'blend'));
  const input = Object.freeze(span(2, value, 99));
  const first = planRemapFrame(input, 1, 2, table);
  const second = planRemapFrame(input, 1, 2, table);
  assert.deepEqual(first, second);
  near(first.y, 1);
  assert.equal(first.nearest.frame, 1);
});
