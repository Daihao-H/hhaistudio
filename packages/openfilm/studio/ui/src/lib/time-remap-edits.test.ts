import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import type { TimelineBlock } from './timeline-layout.ts';
import { timeRemapClipEdits, timeRemapForBlock } from './time-remap-edits.ts';

const loc = 'film.html#0.0';
const remap = makeTimeRemap(4, 0.5);
const block = (patch: Partial<TimelineBlock> = {}): TimelineBlock => ({
  id: 'block-a', clipId: 'clip-a', loc, startMs: 0, endMs: 8000, kind: 'video', ...patch,
} as TimelineBlock);

test('enabling time remap removes legacy curve and scalar speed in one edit batch', () => {
  const edits = timeRemapClipEdits(block({ speed: 0.5, speedCurve: [{ at: 0, speed: 0.5 }] }), remap);
  assert.deepEqual(edits.map((edit) => [edit.prop, edit.value]), [
    ['timeRemap', remap],
    ['speedCurve', null],
    ['speed', null],
  ]);
  assert.equal(edits[0]?.loc, loc);
});

test('updating an existing remap does not rewrite absent legacy properties', () => {
  const next = { ...remap, audioFollow: true };
  assert.deepEqual(timeRemapClipEdits(block({ timeRemap: remap }), next), [
    { loc, prop: 'timeRemap', value: next, from: remap },
  ]);
});

test('resetting removes only time remap and leaves ordinary speed intact', () => {
  assert.deepEqual(timeRemapClipEdits(block({ timeRemap: remap, speed: 0.5 }), null), [
    { loc, prop: 'timeRemap', value: null, from: remap },
  ]);
});

test('an unchanged remap produces no edits', () => {
  assert.deepEqual(timeRemapClipEdits(block({ timeRemap: remap }), remap), []);
});

test('converting a legacy curve preserves the edited remap keyframes and clip identity', () => {
  const next = {
    ...remap,
    clipId: '',
    interpMode: 'optical' as const,
    keyframes: [...remap.keyframes, {
      id: 'middle', outTime: 1, srcTime: 0.75,
      inHandle: { dx: 0.2, dy: 0.1 }, outHandle: { dx: 0.3, dy: 0.2 },
      inType: 'bezier' as const, outType: 'linear' as const,
    }],
  };
  const value = timeRemapForBlock(block({ speed: 0.5, speedCurve: [{ at: 0, speed: 0.5 }] }), next);
  assert.deepEqual(value, { ...next, clipId: 'clip-a' });
});

test('a missing document location cannot be edited', () => {
  assert.deepEqual(timeRemapClipEdits(block({ loc: undefined }), remap as ClipTimeRemap), []);
});
