import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import type { TimelineBlock } from './timeline-layout.ts';
import { timeRemapClipEdits } from './time-remap-edits.ts';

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

test('a missing document location cannot be edited', () => {
  assert.deepEqual(timeRemapClipEdits(block({ loc: undefined }), remap as ClipTimeRemap), []);
});
