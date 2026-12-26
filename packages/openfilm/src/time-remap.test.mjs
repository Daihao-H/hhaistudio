import test from 'node:test';
import assert from 'node:assert/strict';
import * as remapping from './time-remap.mjs';
import {
  addTimeRemapPoint,
  copyTimeRemap,
  copyTimeRemapPoints,
  makeTimeRemap,
  moveTimeRemapHandle,
  moveTimeRemapPoint,
  normalizeTimeRemap,
  pasteTimeRemap,
  pasteTimeRemapPoints,
  removeTimeRemapPoints,
  resetTimeRemap,
  resetTimeRemapSegment,
  sampleTimeRemap,
  timeRemapAtSource,
  timeRemapDuration,
} from './time-remap.mjs';

const point = (id, outTime, srcTime, extra = {}) => ({
  id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
  inType: 'linear', outType: 'linear', ...extra,
});
const config = (keyframes, extra = {}) => ({
  clipId: 'clip', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false, keyframes, ...extra,
});
const near = (actual, expected, epsilon = 1e-4) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);

test('copying selected time remap points returns normalized serializable handles and types', () => {
  const curve = config([
    point('start', 0, 0),
    point('middle', 2, 3, {
      inType: 'bezier', inHandle: { dx: 0.4, dy: -1 },
      outType: 'bezier', outHandle: { dx: 0.5, dy: 0.5 },
    }),
    point('end', 4, 4),
  ]);
  const payload = copyTimeRemapPoints(curve, ['middle', 'missing'], 4);
  assert.deepEqual(payload, {
    version: 1,
    sourceLength: 4,
    keyframes: [{
      id: 'middle', outTime: 2, srcTime: 3,
      inHandle: { dx: 0.4, dy: -1 }, outHandle: { dx: 0.5, dy: 0.5 },
      inType: 'bezier', outType: 'bezier',
    }],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload);
  assert.notEqual(payload.keyframes[0], curve.keyframes[1]);
  assert.equal(copyTimeRemapPoints(curve, [], 4), null);
  assert.equal(copyTimeRemapPoints(curve, ['missing'], 4), null);
  assert.equal(copyTimeRemapPoints(curve, null, 4), null);
  assert.equal(copyTimeRemapPoints(curve, ['middle'], Number.NaN), null);
  assert.equal(copyTimeRemapPoints(curve, ['middle'], 0), null);
});

test('pasting selected time remap points scales source handles, shifts output time and assigns fresh IDs', () => {
  const source = config([
    point('start', 0, 0),
    point('a', 1, 1, {
      inType: 'bezier', inHandle: { dx: 0.2, dy: -0.25 },
      outType: 'bezier', outHandle: { dx: 0.4, dy: 0.25 },
    }),
    point('b', 3, 3, {
      inType: 'bezier', inHandle: { dx: 0.4, dy: -0.5 },
      outType: 'bezier', outHandle: { dx: 0.2, dy: 0.5 },
    }),
    point('end', 4, 4),
  ]);
  const payload = copyTimeRemapPoints(source, ['a', 'b'], 4);
  const target = config([point('start', 0, 0), point('existing', 0.5, 0.25), point('end', 4, 2)]);
  const originalIds = new Set(target.keyframes.map((entry) => entry.id));
  const pasted = pasteTimeRemapPoints(target, payload, 2);
  assert.deepEqual(pasted.addedIds, [pasted.remap.keyframes[2].id, pasted.remap.keyframes[3].id]);
  assert.deepEqual(pasted.remap.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: 'existing', outTime: 0.5, srcTime: 0.25 },
    { id: pasted.addedIds[0], outTime: 1, srcTime: 0.5 },
    { id: pasted.addedIds[1], outTime: 3, srcTime: 1.5 },
    { id: 'end', outTime: 4, srcTime: 2 },
  ]);
  assert.deepEqual(pasted.remap.keyframes[2].inHandle, { dx: 0.2, dy: -0.125 });
  assert.deepEqual(pasted.remap.keyframes[2].outHandle, { dx: 0.4, dy: 0.125 });
  assert.deepEqual(pasted.remap.keyframes[3].inHandle, { dx: 0.4, dy: -0.25 });
  assert.deepEqual(pasted.remap.keyframes[3].outHandle, { dx: 0.2, dy: 0.25 });
  assert.equal(pasted.remap.keyframes[2].inType, 'bezier');
  assert.equal(pasted.remap.keyframes[3].outType, 'bezier');
  for (const id of pasted.addedIds) assert.ok(!originalIds.has(id));

  const shifted = pasteTimeRemapPoints(target, payload, 2, { atOutTime: 1.5 });
  assert.deepEqual(shifted.remap.keyframes.map((entry) => entry.outTime), [0, 0.5, 1.5, 3.5, 4]);
});

test('pasting time remap points skips duplicates and endpoints and rejects malformed payloads atomically', () => {
  const target = config([point('start', 0, 0), point('existing', 2, 2), point('end', 4, 4)]);
  const payload = {
    version: 1, sourceLength: 4,
    keyframes: [
      point('duplicate', 2, 3),
      point('start-copy', 0, 1),
      point('end-copy', 4, 3),
      point('outside', 5, 1),
      point('new', 1, 99, { outType: 'bezier', outHandle: { dx: 99, dy: 99 } }),
      point('same-time', 1, 1),
    ],
  };
  const pasted = pasteTimeRemapPoints(target, payload, 4);
  assert.equal(pasted.addedIds.length, 1);
  assert.deepEqual(pasted.remap.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: pasted.addedIds[0], outTime: 1, srcTime: 4 },
    { id: 'existing', outTime: 2, srcTime: 2 },
    { id: 'end', outTime: 4, srcTime: 4 },
  ]);
  assert.deepEqual(pasted.remap.keyframes[1].outHandle, { dx: 1, dy: 0 });

  const normalized = normalizeTimeRemap(target, 4);
  for (const malformed of [
    null,
    { version: 2, sourceLength: 4, keyframes: [point('new', 1, 1)] },
    { version: 1, sourceLength: 0, keyframes: [point('new', 1, 1)] },
    { version: 1, sourceLength: 4, keyframes: [] },
    { version: 1, sourceLength: 4, keyframes: [point('new', 1, 1), null] },
    { version: 1, sourceLength: 4, keyframes: [{ ...point('new', 1, 1), outTime: '1' }] },
    { version: 1, sourceLength: 4, keyframes: [{ id: 'new', outTime: 1, srcTime: 1 }] },
    { version: 1, sourceLength: 4, keyframes: [{ ...point('new', 1, 1), inType: 'invalid' }] },
    { version: 1, sourceLength: 4, keyframes: [{ ...point('new', 1, 1), outHandle: { dx: 0, dy: Number.NaN } }] },
  ]) {
    assert.deepEqual(pasteTimeRemapPoints(target, malformed, 4), { remap: normalized, addedIds: [] });
  }
});

test('resetting a time remap segment linearizes only its adjacent handles', () => {
  const curve = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.5, dy: 0.2 } }),
    point('a', 1, 1, {
      inType: 'bezier', inHandle: { dx: 0.4, dy: -0.2 },
      outType: 'bezier', outHandle: { dx: 0.6, dy: 0.3 },
    }),
    point('b', 2, 2, {
      inType: 'bezier', inHandle: { dx: 0.5, dy: -0.4 },
      outType: 'bezier', outHandle: { dx: 0.4, dy: 0.1 },
    }),
    point('end', 3, 3, { inType: 'bezier', inHandle: { dx: 0.5, dy: -0.2 } }),
  ]);
  const reset = resetTimeRemapSegment(curve, 1, 3);
  assert.deepEqual(reset.keyframes.map((entry) => entry.id), ['start', 'a', 'b', 'end']);
  assert.deepEqual(reset.keyframes.map((entry) => entry.srcTime), [0, 1, 2, 3]);
  assert.deepEqual(reset.keyframes[1].outHandle, { dx: 0, dy: 0 });
  assert.equal(reset.keyframes[1].outType, 'linear');
  assert.deepEqual(reset.keyframes[2].inHandle, { dx: 0, dy: 0 });
  assert.equal(reset.keyframes[2].inType, 'linear');
  assert.deepEqual(reset.keyframes[0].outHandle, { dx: 0.5, dy: 0.2 });
  assert.deepEqual(reset.keyframes[1].inHandle, { dx: 0.4, dy: -0.2 });
  assert.deepEqual(reset.keyframes[2].outHandle, { dx: 0.4, dy: 0.1 });
  assert.deepEqual(reset.keyframes[3].inHandle, normalizeTimeRemap(curve, 3).keyframes[3].inHandle);
  for (const index of [-1, 1.5, 3, Number.NaN]) {
    assert.deepEqual(resetTimeRemapSegment(curve, index, 3), normalizeTimeRemap(curve, 3));
  }
});

test('resetting a whole time remap creates an identity curve while retaining clip attributes', () => {
  const curve = config([
    point('start', 0, 4, { outType: 'bezier', outHandle: { dx: 1, dy: -1 } }),
    point('middle', 2, 1),
    point('end', 8, 0),
  ], { clipId: 'target', interpMode: 'optical', audioFollow: true, enable: false });
  for (const enable of [false, true]) {
    const reset = resetTimeRemap({ ...curve, enable }, 4);
    assert.ok(reset);
    assert.equal(reset.clipId, 'target');
    assert.equal(reset.interpMode, 'optical');
    assert.equal(reset.audioFollow, true);
    assert.equal(reset.enable, enable);
    assert.equal(reset.reverse, false);
    assert.deepEqual(reset.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
      { outTime: 0, srcTime: 0 },
      { outTime: 4, srcTime: 4 },
    ]);
    for (const entry of reset.keyframes) {
      assert.deepEqual(entry.inHandle, { dx: 0, dy: 0 });
      assert.deepEqual(entry.outHandle, { dx: 0, dy: 0 });
      assert.equal(entry.inType, 'linear');
      assert.equal(entry.outType, 'linear');
    }
    near(sampleTimeRemap(reset, 2, 4).srcTime, 2);
    assert.equal(sampleTimeRemap(reset, 2, 4).speedPercent, 100);
  }
});

test('whole-curve clipboard pastes attributes and scaled geometry with fresh IDs and target clip identity', () => {
  const source = config([
    point('start', 0, 4, { outType: 'bezier', outHandle: { dx: 1, dy: -1 } }),
    point('middle', 2, 1, {
      inType: 'bezier', inHandle: { dx: 0.5, dy: -0.5 },
      outType: 'bezier', outHandle: { dx: 0.5, dy: 0.5 },
    }),
    point('end', 5, 0),
  ], { clipId: 'source', enable: false, interpMode: 'blend', audioFollow: true });
  const payload = copyTimeRemap(source, 4);
  assert.deepEqual(payload, {
    version: 1, sourceLength: 4, ...normalizeTimeRemap(source, 4),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload);
  assert.equal(copyTimeRemap(source, 0), null);

  const target = config([point('old-start', 0, 0), point('old-end', 4, 2)], {
    clipId: 'target', enable: true, interpMode: 'optical', audioFollow: false,
  });
  const pasted = pasteTimeRemap(target, payload, 2);
  assert.equal(pasted.clipId, 'target');
  assert.equal(pasted.enable, false);
  assert.equal(pasted.interpMode, 'blend');
  assert.equal(pasted.audioFollow, true);
  assert.equal(pasted.reverse, true);
  assert.deepEqual(pasted.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 2 },
    { outTime: 2, srcTime: 0.5 },
    { outTime: 5, srcTime: 0 },
  ]);
  assert.deepEqual(pasted.keyframes[0].outHandle, { dx: 1, dy: -0.5 });
  assert.deepEqual(pasted.keyframes[1].inHandle, { dx: 0.5, dy: -0.25 });
  assert.deepEqual(pasted.keyframes[1].outHandle, { dx: 0.5, dy: 0.25 });
  assert.equal(pasted.keyframes[0].outType, 'bezier');
  assert.equal(pasted.keyframes[1].inType, 'bezier');
  assert.equal(new Set(pasted.keyframes.map((entry) => entry.id)).size, 3);
  for (const entry of pasted.keyframes) {
    assert.ok(!['start', 'middle', 'end', 'old-start', 'old-end'].includes(entry.id));
  }
});

test('whole-curve paste rejects malformed payloads without changing the normalized target', () => {
  const target = config([point('start', 0, 0), point('end', 3, 3)], { clipId: 'target' });
  const payload = copyTimeRemap(config([point('start', 0, 0), point('end', 4, 4)]), 4);
  for (const malformed of [
    null,
    { ...payload, version: 2 },
    { ...payload, sourceLength: Number.POSITIVE_INFINITY },
    { ...payload, keyframes: [point('start', 0, 0), null] },
    { ...payload, enable: 'false' },
    { ...payload, interpMode: 'invalid' },
    { ...payload, reverse: 'false' },
    { ...payload, audioFollow: 1 },
  ]) {
    assert.deepEqual(pasteTimeRemap(target, malformed, 3), normalizeTimeRemap(target, 3));
  }
});

test('pasting time remap points reports only IDs retained within the point limit', () => {
  const keyframes = [point('start', 0, 0)];
  for (let index = 1; index <= 125; index += 1) keyframes.push(point(`existing-${index}`, index, index));
  keyframes.push(point('end', 200, 200));
  const target = config(keyframes);
  const payload = {
    version: 1, sourceLength: 200,
    keyframes: [point('first', 50.5, 50), point('second', 100.5, 100)],
  };
  const pasted = pasteTimeRemapPoints(target, payload, 200);
  assert.equal(pasted.remap.keyframes.length, 128);
  assert.equal(pasted.addedIds.length, 1);
  assert.equal(pasted.remap.keyframes.find((entry) => entry.outTime === 50.5).id, pasted.addedIds[0]);
  assert.equal(pasted.remap.keyframes.some((entry) => entry.outTime === 100.5), false);
});

test('time remap samples output time to source time at constant rates', () => {
  for (const [speed, duration] of [[1, 4], [2, 2], [0.5, 8]]) {
    const remap = config([point('start', 0, 0), point('end', duration, 4)]);
    for (const at of [0, duration / 2, duration]) {
      const sample = sampleTimeRemap(remap, at, 4);
      near(sample.srcTime, at * speed);
      near(sample.speedPercent, speed * 100);
    }
  }
});

test('time remap inverts a monotone cubic segment within the required tolerance', () => {
  const remap = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.7, dy: 0.2 } }),
    point('end', 2, 2, { inType: 'bezier', inHandle: { dx: 0.7, dy: 1.4 } }),
  ]);
  for (const at of [0.01, 0.2, 0.5, 1, 1.5, 1.99]) {
    const first = sampleTimeRemap(remap, at, 2);
    near(timeRemapAtSource(remap, first.srcTime, 2), at);
  }
});

test('time remap supports reverse segments and clamps source samples', () => {
  const remap = config([point('start', 0, 4), point('end', 2, 0)]);
  assert.equal(normalizeTimeRemap(remap, 4).reverse, true);
  near(sampleTimeRemap(remap, 0.5, 4).srcTime, 3);
  near(sampleTimeRemap(remap, 0.5, 4).speedPercent, -200);
  assert.equal(sampleTimeRemap(remap, -1, 4).srcTime, 4);
  assert.equal(sampleTimeRemap(remap, 3, 4).srcTime, 0);
});

test('time remap extrapolates outside its endpoints and holds a frozen endpoint', () => {
  const remap = config([
    point('start', 0, 1, { outType: 'bezier', outHandle: { dx: 0.5, dy: 0 } }),
    point('end', 2, 1),
  ]);
  assert.equal(sampleTimeRemap(remap, 1, 4).srcTime, 1);
  assert.equal(sampleTimeRemap(remap, 1, 4).speedPercent, 0);
  assert.equal(sampleTimeRemap(remap, 3, 4).srcTime, 1);
  assert.equal(sampleTimeRemap(remap, 3, 4).speedPercent, 0);
});

test('normalization sorts, clamps, fills endpoints and rejects malformed handles', () => {
  const normalized = normalizeTimeRemap(config([
    point('middle', 3, 9, { outType: 'bezier', outHandle: { dx: 50, dy: -20 } }),
    point('end', 4, 4),
    point('start', -1, -2),
  ]), 4);
  assert.deepEqual(normalized.keyframes.map(({ id, outTime, srcTime }) => ({ id, outTime, srcTime })), [
    { id: 'start', outTime: 0, srcTime: 0 },
    { id: 'middle', outTime: 3, srcTime: 4 },
    { id: 'end', outTime: 4, srcTime: 4 },
  ]);
  assert.deepEqual(normalized.keyframes[1].outHandle, { dx: 1, dy: -4 });
  assert.equal(normalizeTimeRemap(config([point('start', 0, 0), point('end', 1, 1, { inHandle: { dx: -1, dy: 0 } })]), 1).keyframes[1].inHandle.dx, 0);
});

test('adding and moving points preserves order and system endpoints', () => {
  const made = makeTimeRemap(4);
  const added = addTimeRemapPoint(made, 1, 4);
  assert.equal(added.keyframes.length, 3);
  near(added.keyframes[1].srcTime, 1);
  const moved = moveTimeRemapPoint(added, 1, { outTime: 99, srcTime: 99 }, 4);
  assert.deepEqual(moved.keyframes.map((entry) => entry.outTime), [0, 3.999, 4]);
  assert.equal(moved.keyframes[1].srcTime, 4);
  const start = moveTimeRemapPoint(moved, 0, { outTime: -5, srcTime: 1 }, 4);
  assert.equal(start.keyframes[0].outTime, 0);
});

test('handle dragging stays inside its segment and keeps control points in source bounds', () => {
  const made = makeTimeRemap(4);
  const added = addTimeRemapPoint(made, 2, 4);
  const moved = moveTimeRemapHandle(added, 1, 'out', { dx: 99, dy: 99 }, 4);
  assert.deepEqual(moved.keyframes[1].outHandle, { dx: 2, dy: 2 });
  assert.equal(moved.keyframes[1].outType, 'bezier');
  const incoming = moveTimeRemapHandle(moved, 1, 'in', { dx: 99, dy: -99 }, 4);
  assert.deepEqual(incoming.keyframes[1].inHandle, { dx: 2, dy: -2 });
});

test('deleting interior points refits adjacent segments linearly and keeps endpoints', () => {
  const made = addTimeRemapPoint(addTimeRemapPoint(makeTimeRemap(4), 1, 4), 2, 4);
  const removed = removeTimeRemapPoints(made, [made.keyframes[1].id, made.keyframes[0].id], 4);
  assert.deepEqual(removed.keyframes.map((entry) => entry.id), [made.keyframes[0].id, made.keyframes[2].id, made.keyframes[3].id]);
  assert.equal(removed.keyframes[1].outType, 'linear');
  assert.equal(removed.keyframes[2].inType, 'linear');
});

test('audio segments preserve constant, reverse and frozen output-to-source spans', () => {
  const segments = remapping.timeRemapAudioSegments;
  assert.equal(typeof segments, 'function');
  assert.deepEqual(segments(config([point('start', 0, 0), point('end', 2, 4)]), 4), [
    { from: 0, to: 4, at: 0, length: 2, speed: 2 },
  ]);
  assert.deepEqual(segments(config([point('start', 0, 4), point('end', 2, 0)]), 4), [
    { from: 4, to: 0, at: 0, length: 2, speed: -2 },
  ]);
  assert.deepEqual(segments(config([
    point('start', 0, 2), point('hold-end', 1, 2), point('end', 3, 4),
  ]), 4), [
    { from: 2, to: 2, at: 0, length: 1, speed: 0 },
    { from: 2, to: 4, at: 1, length: 2, speed: 1 },
  ]);
});

test('audio segments crop on the output clock and keep source trim separate from remap offset', () => {
  const segments = remapping.timeRemapAudioSegments;
  assert.equal(typeof segments, 'function');
  const curve = config([point('start', 0, 1), point('middle', 2, 3), point('end', 4, 2)]);
  const fullTail = segments(curve, 4, { offset: 0.5, sourceTolerance: 0.0001 });
  assert.equal(fullTail.length, 2);
  assert.equal(fullTail[0].at, 0);
  assert.equal(fullTail[1].at, 1.5);
  near(fullTail[0].from, 1.5, 0.001);
  near(fullTail[0].to, 3, 0.001);
  near(fullTail[0].length, 1.5, 1e-12);
  near(fullTail[0].speed, 1, 1e-8);
  near(fullTail[1].from, 3, 1e-12);
  near(fullTail[1].to, 2, 1e-12);
  near(fullTail[1].length, 2, 1e-12);
  near(fullTail[1].speed, -0.5, 1e-12);
  assert.deepEqual(segments(curve, 4, { offset: 4 }), []);
  const shortTail = segments(curve, 4, { offset: 0.5, duration: 1, sourceTolerance: 0.0001 });
  assert.equal(shortTail.length, 1);
  near(shortTail[0].from, 1.5, 1e-8);
  near(shortTail[0].to, 2.5, 1e-8);
  near(shortTail[0].length, 1, 1e-8);
  near(shortTail[0].speed, 1, 1e-8);
});

test('audio polyline approximation stays inside explicit source-time and output-time tolerances', () => {
  const segments = remapping.timeRemapAudioSegments;
  assert.equal(typeof segments, 'function');
  const curve = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.2, dy: 0 } }),
    point('end', 2, 4, { inType: 'bezier', inHandle: { dx: 0.8, dy: 0 } }),
  ]);
  const tolerance = 0.0001;
  const parts = segments(curve, 4, { sourceTolerance: tolerance });
  let previous = 0;
  for (const part of parts) {
    assert.ok(Math.abs(part.at - previous) < 1e-12);
    assert.ok(part.length > 0 && Number.isFinite(part.speed));
    previous += part.length;
    for (let i = 0; i <= 20; i += 1) {
      const local = part.length * i / 20;
      const actual = sampleTimeRemap(curve, part.at + local, 4).srcTime;
      const approximated = part.from + local * part.speed;
      near(approximated, actual, tolerance + 1e-12);
    }
  }
  near(previous, 2, 1e-12);
  assert.ok(parts.length > 1, 'a cubic is approximated, not flattened to its endpoint speed');
});

test('audio segments reject invalid tolerances and disabled remaps retain ordinary playback', () => {
  const segments = remapping.timeRemapAudioSegments;
  assert.equal(typeof segments, 'function');
  const curve = config([point('start', 0, 0), point('end', 8, 4)], { enable: false });
  assert.deepEqual(segments(curve, 4), [{ from: 0, to: 4, at: 0, length: 4, speed: 1 }]);
  for (const tolerance of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => segments(curve, 4, { sourceTolerance: tolerance }), /sourceTolerance/);
  }
});

test('slicing a remap rebases both clocks and preserves interior output-to-source samples', () => {
  const slice = remapping.cropTimeRemap;
  assert.equal(typeof slice, 'function');
  const curve = config([
    point('start', 0, 0),
    point('middle', 2, 1),
    point('end', 4, 4),
  ]);
  const local = slice(curve, 0.5, 3.5, 4);
  assert.ok(local);
  assert.deepEqual(local.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 },
    { outTime: 1.5, srcTime: 0.75 },
    { outTime: 3, srcTime: 3 },
  ]);
  for (const at of [0, 0.25, 1.5, 2.75, 3]) {
    near(sampleTimeRemap(local, at, 3.75).srcTime, sampleTimeRemap(curve, at + 0.5, 4).srcTime - 0.25);
  }
  assert.equal(slice(curve, 2, 2, 4), null);
});

test('slicing a reverse remap keeps signed source motion and non-negative local coordinates', () => {
  const curve = config([point('start', 0, 4), point('end', 2, 0)]);
  const local = remapping.cropTimeRemap(curve, 0.5, 1.5, 4);
  assert.ok(local);
  assert.deepEqual(local.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 2 },
    { outTime: 1, srcTime: 0 },
  ]);
  for (const at of [0, 0.25, 0.5, 0.75, 1]) {
    near(sampleTimeRemap(local, at, 2).srcTime, sampleTimeRemap(curve, at + 0.5, 4).srcTime - 1);
  }
});

test('slicing a cubic remap keeps its sampled mapping instead of flattening the cut segment', () => {
  const slice = remapping.cropTimeRemap;
  assert.equal(typeof slice, 'function');
  const curve = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.5, dy: 0.2 } }),
    point('end', 2, 2, { inType: 'bezier', inHandle: { dx: 0.5, dy: 1.4 } }),
  ]);
  const local = slice(curve, 0.4, 1.3, 2);
  assert.ok(local);
  assert.equal(local.keyframes[0].outTime, 0);
  assert.equal(local.keyframes[0].srcTime, 0);
  assert.equal(local.keyframes.at(-1).outTime, 0.9);
  for (let i = 0; i <= 20; i++) {
    const at = 0.9 * i / 20;
    near(sampleTimeRemap(local, at, 2).srcTime, sampleTimeRemap(curve, at + 0.4, 2).srcTime - sampleTimeRemap(curve, 0.4, 2).srcTime, 0.001);
  }
});

test('source ranges include cubic source extrema and held-edge extrapolation', () => {
  const range = remapping.timeRemapSourceRange;
  assert.equal(typeof range, 'function');
  const arch = config([
    point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.5, dy: 1 } }),
    point('end', 2, 0, { inType: 'bezier', inHandle: { dx: 0.5, dy: -1 } }),
  ]);
  assert.deepEqual(range(arch, 0, 2, 1), { from: 0, to: 0.75 });
  assert.deepEqual(range(arch, 0.5, 1.5, 1), { from: 0.595, to: 0.75 });

  const reverse = config([point('start', 0, 2), point('end', 2, 0)]);
  assert.deepEqual(range(reverse, -0.5, 1, 2), { from: 1, to: 2.5 });
  assert.deepEqual(range(reverse, 0.5, 2.5, 2), { from: -0.5, to: 1.5 });
});

test('duration uses normalized endpoint order and ignores malformed points', () => {
  const curve = config([
    point('end', 4, 4),
    point('broken', Number.NaN, 2),
    point('start', -2, 0),
  ]);
  assert.equal(remapping.timeRemapDuration(curve), 4);
  assert.equal(remapping.timeRemapDuration(null), 0);
  assert.equal(remapping.timeRemapDuration({ keyframes: [point('only', 2, 1)] }), 0);
});

test('disabled remaps use constant speed and duration comes from the output endpoint', () => {
  const remap = config([point('start', 0, 0), point('end', 8, 4)], { enable: false });
  assert.equal(timeRemapDuration(remap), 8);
  near(sampleTimeRemap(remap, 2, 4).srcTime, 2);
  near(sampleTimeRemap(remap, 2, 4).speedPercent, 100);
});

/* ── Reverse (倒放): the same curve read backwards ───────────────────────────── */

test('reverseTimeRemap mirrors every source second in the window the curve uses', () => {
  const straight = makeTimeRemap(4);
  const reversed = remapping.makeReverseTimeRemap(4, { clipId: 'b', audioFollow: true, interpMode: 'blend' });
  assert.equal(reversed.reverse, true);
  assert.equal(reversed.enable, true);
  assert.equal(reversed.audioFollow, true);
  assert.equal(reversed.interpMode, 'blend');
  assert.equal(reversed.clipId, 'b');
  /* the clip keeps its length on the film: the last output second is the straight mapping's own */
  near(remapping.timeRemapDuration(reversed), remapping.timeRemapDuration(straight));
  /* and it starts at the end of the source, ending at its first second */
  near(remapping.sampleTimeRemap(reversed, 0, 4).srcTime, 4);
  near(remapping.sampleTimeRemap(reversed, 4, 4).srcTime, 0);
  near(remapping.sampleTimeRemap(reversed, 2, 4).srcTime, 2);
});

test('reversing twice is the remap it was, and a curve keeps its shape turned over', () => {
  const curve = config([point('a', 0, 0), point('b', 1, 3), point('c', 4, 0)], { interpMode: 'blend' });
  const once = remapping.reverseTimeRemap(curve, 4);
  const twice = remapping.reverseTimeRemap(once, 4);
  assert.equal(once.reverse, true);
  /* the output seconds stay, the source seconds turn over inside the window the curve used (0…3) */
  assert.deepEqual(
    once.keyframes.map((key) => [key.outTime, key.srcTime]),
    [[0, 3], [1, 0], [4, 3]],
  );
  /* a switch, not a drift: read backwards again, the points are the ones it had (its own `reverse` flag says "a run
     inside it goes backwards", which a shaped curve may have either way) */
  assert.deepEqual(
    twice.keyframes.map((key) => [key.outTime, key.srcTime]),
    curve.keyframes.map((key) => [key.outTime, key.srcTime]),
  );
  /* the flag is "a run inside it goes backwards", which this shape has either way round (0 → 3 → 0) */
  assert.equal(twice.reverse, true);
});

test('a reversed remap plays its sound from the end to the start', () => {
  const reversed = remapping.makeReverseTimeRemap(4, { audioFollow: true });
  const segments = remapping.timeRemapAudioSegments(reversed, 4);
  assert.equal(segments.length, 1);
  assert.deepEqual(segments[0], { from: 4, to: 0, at: 0, length: 4, speed: -1 });
});
