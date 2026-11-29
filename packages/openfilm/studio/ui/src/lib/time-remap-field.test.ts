import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClipTimeRemap, TimeRemapKeyframe } from '../../../../src/time-remap.mjs';
import {
  TIME_REMAP_GRAPH,
  addTimeRemapFieldPoint,
  enableTimeRemapField,
  moveTimeRemapFieldHandle,
  moveTimeRemapFieldPoint,
  removeTimeRemapFieldPoint,
  timeRemapFieldAxes,
  timeRemapFieldCurveSamples,
  timeRemapFieldDuration,
  timeRemapFieldGraphPosition,
  timeRemapFieldHandleOffset,
  timeRemapFieldHandlePosition,
  timeRemapFieldReadout,
  updateTimeRemapField,
} from './time-remap-field.ts';

const point = (id: string, outTime: number, srcTime: number, extra: Partial<TimeRemapKeyframe> = {}): TimeRemapKeyframe => ({
  id, outTime, srcTime,
  inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
  inType: 'linear', outType: 'linear', ...extra,
});

const remap = (extra: Partial<ClipTimeRemap> = {}): ClipTimeRemap => ({
  clipId: 'clip-7', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [point('start', 0, 0), point('middle', 2, 2), point('end', 4, 4)],
  ...extra,
});

test('enabling an absent remap creates a 100% output-to-source curve', () => {
  const made = enableTimeRemapField(null, true, 4);
  assert.deepEqual(made.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 },
    { outTime: 4, srcTime: 4 },
  ]);
  assert.equal(made.enable, true);
  assert.equal(timeRemapFieldDuration(made, 8000), 4);
});

test('enabling a non-100% remap keeps the clip current output duration', () => {
  const made = enableTimeRemapField(null, true, 4, 2);
  assert.deepEqual(made.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 },
    { outTime: 2, srcTime: 4 },
  ]);
  assert.equal(timeRemapFieldDuration(made, 2000), 2);
});

test('settings commits preserve clip identity, keyframes, handles and optical mode', () => {
  const original = remap({
    interpMode: 'optical', audioFollow: true,
    keyframes: [
      point('start', 0, 0, { outType: 'bezier', outHandle: { dx: 0.5, dy: 0.25 } }),
      point('end', 4, 4),
    ],
  });
  const disabled = updateTimeRemapField(original, { enable: false }, 4);
  assert.equal(disabled.clipId, 'clip-7');
  assert.equal(disabled.enable, false);
  assert.equal(disabled.interpMode, 'optical');
  assert.equal(disabled.audioFollow, true);
  assert.deepEqual(disabled.keyframes, original.keyframes);
  assert.equal(timeRemapFieldDuration(disabled, 8000), 8, 'disabled playback keeps the current output duration');

  const followed = updateTimeRemapField(disabled, { audioFollow: false, interpMode: 'blend' }, 4);
  assert.equal(followed.clipId, 'clip-7');
  assert.equal(followed.enable, false);
  assert.equal(followed.audioFollow, false);
  assert.equal(followed.interpMode, 'blend');
  assert.deepEqual(followed.keyframes, original.keyframes, 'optical is a persisted capability, not extra processing');
});

test('the graph X axis is output seconds and Y axis is source seconds, never speed percent', () => {
  const axes = timeRemapFieldAxes(remap(), 4, 4000);
  assert.deepEqual(axes, { xMax: 4, yMax: 4 });
  const samples = timeRemapFieldCurveSamples(remap(), axes, 4);
  assert.deepEqual(samples[0], { outTime: 0, srcTime: 0, px: TIME_REMAP_GRAPH.left, py: TIME_REMAP_GRAPH.top + TIME_REMAP_GRAPH.graphHeight });
  assert.deepEqual(samples.at(-1), { outTime: 4, srcTime: 4, px: TIME_REMAP_GRAPH.left + TIME_REMAP_GRAPH.graphWidth, py: TIME_REMAP_GRAPH.top });
  assert.deepEqual(samples[32], { outTime: 2, srcTime: 2, px: 126, py: 47 });
  assert.equal(timeRemapFieldReadout(remap({ keyframes: [point('start', 0, 0), point('end', 2, 4)] }), 1, 4).speedPercent, 200, 'slope is source seconds per output second');
});

test('a longer drag preview expands the output axis without changing the source axis', () => {
  const stretched = remap({ keyframes: [point('start', 0, 0), point('end', 6, 4)] });
  assert.deepEqual(timeRemapFieldAxes(stretched, 4, 4000), { xMax: 6, yMax: 4 });
  assert.equal(timeRemapFieldDuration(stretched, 4000), 6);
});

test('a longer current clip duration leaves the drawn curve at its final keyframe', () => {
  const axes = timeRemapFieldAxes(remap(), 4, 8000);
  assert.deepEqual(axes, { xMax: 8, yMax: 4 });
  const samples = timeRemapFieldCurveSamples(remap(), axes, 4);
  assert.deepEqual(samples.at(-1), { outTime: 4, srcTime: 4, px: 126, py: 10 });
});

test('pointer positions clamp to the graph and convert back to output/source seconds', () => {
  const axes = { xMax: 4, yMax: 4 };
  assert.deepEqual(timeRemapFieldGraphPosition(126, 47, axes), { outTime: 2, srcTime: 2 });
  assert.deepEqual(timeRemapFieldGraphPosition(-100, 999, axes), { outTime: 0, srcTime: 0 });
  assert.deepEqual(timeRemapFieldGraphPosition(999, -100, axes), { outTime: 4, srcTime: 4 });
});

test('the output endpoint can be dragged beyond the initial graph width while source stays bounded', () => {
  const axes = { xMax: 4, yMax: 4 };
  const beyond = timeRemapFieldGraphPosition(999, -100, axes, true);
  assert.ok(beyond.outTime > 4);
  assert.equal(beyond.srcTime, 4);
  const before = timeRemapFieldGraphPosition(-100, 999, axes, true);
  assert.ok(before.outTime < 0);
  assert.equal(before.srcTime, 0);
});

test('Ctrl+click adds an interior point on the curve and selects its generated id', () => {
  const added = addTimeRemapFieldPoint(remap(), 1, 4);
  assert.deepEqual(added.remap.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 1, srcTime: 1 }, { outTime: 2, srcTime: 2 }, { outTime: 4, srcTime: 4 },
  ]);
  assert.equal(added.remap.keyframes.find(({ id }) => id === added.selectedId)?.outTime, 1);
  const endpoint = addTimeRemapFieldPoint(remap(), 0, 4);
  assert.equal(endpoint.remap.keyframes.length, 3);
  assert.equal(endpoint.selectedId, null);
});

test('point drags stay between neighbors and inside source bounds', () => {
  const moved = moveTimeRemapFieldPoint(remap(), 1, { outTime: 99, srcTime: 99 }, 4);
  assert.deepEqual(moved.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 3.999, srcTime: 4 }, { outTime: 4, srcTime: 4 },
  ]);
  const low = moveTimeRemapFieldPoint(remap(), 1, { outTime: -5, srcTime: -5 }, 4);
  assert.deepEqual(low.keyframes[1], point('middle', 0.001, 0));
});

test('blue handle positions use core offsets and handle drags obey segment/source constraints', () => {
  const curved = remap({
    keyframes: [
      point('start', 0, 0),
      point('middle', 2, 2, { inHandle: { dx: 0.5, dy: 1 }, outHandle: { dx: 0.75, dy: 0.5 }, inType: 'bezier', outType: 'bezier' }),
      point('end', 4, 4),
    ],
  });
  const axes = { xMax: 4, yMax: 4 };
  assert.deepEqual(timeRemapFieldHandlePosition(curved.keyframes[1], 'in', axes), { px: 99.5, py: 65.5 });
  assert.deepEqual(timeRemapFieldHandlePosition(curved.keyframes[1], 'out', axes), { px: 165.75, py: 37.75 });
  assert.deepEqual(timeRemapFieldHandleOffset(curved.keyframes[1], 'in', { px: 73, py: 56.25 }, axes), { dx: 1, dy: 0.5 });
  assert.deepEqual(timeRemapFieldHandleOffset(curved.keyframes[1], 'out', { px: 179, py: 28.5 }, axes), { dx: 1, dy: 1 });

  const outgoing = moveTimeRemapFieldHandle(curved, 1, 'out', { px: 999, py: -999 }, axes, 4);
  assert.deepEqual(outgoing.keyframes[1].outHandle, { dx: 2, dy: 2 });
  assert.equal(outgoing.keyframes[1].outType, 'bezier');
  const incoming = moveTimeRemapFieldHandle(curved, 1, 'in', { px: -999, py: -999 }, axes, 4);
  assert.deepEqual(incoming.keyframes[1].inHandle, { dx: 2, dy: -2 });
  assert.equal(incoming.keyframes[1].inType, 'bezier');
});

test('Delete removes only a selected interior point and protects both endpoints', () => {
  const removed = removeTimeRemapFieldPoint(remap(), 'middle', 4);
  assert.deepEqual(removed.remap.keyframes.map(({ id }) => id), ['start', 'end']);
  assert.equal(removed.selectedId, null);
  assert.deepEqual(removeTimeRemapFieldPoint(remap(), 'start', 4).remap, remap());
  assert.deepEqual(removeTimeRemapFieldPoint(remap(), 'end', 4).remap, remap());
  assert.deepEqual(removeTimeRemapFieldPoint(remap(), 'missing', 4).remap, remap());
});
