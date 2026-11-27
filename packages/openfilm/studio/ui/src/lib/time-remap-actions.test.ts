import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyTimeRemap, makeTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import { editModelOf, type EditModel } from './timeline-edit.ts';
import { timeRemapAttributesPlan, timeRemapKeyboardBypassed, timeRemapPasteOutTime } from './time-remap-actions.ts';
import type { TimelineBlock, TimelineTrack } from './timeline-layout.ts';

const source: ClipTimeRemap = {
  ...makeTimeRemap(4), clipId: 'source', enable: true, interpMode: 'optical', audioFollow: true,
  keyframes: [
    { id: 'a', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'b', outTime: 2, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'c', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
};
const block: TimelineBlock = {
  id: 'row-v', clipId: 'v', loc: 'film.html#0.0', title: 'Video', kind: 'video',
  startMs: 1000, endMs: 3000, sourceDurMs: 3000,
};
const following: TimelineBlock = {
  id: 'row-next', clipId: 'next', loc: 'film.html#0.1', title: 'Next', kind: 'video',
  startMs: 3000, endMs: 4000, sourceDurMs: 1000,
};
const tracks: TimelineTrack[] = [{
  lane: 'v', role: 'video', kind: 'video', index: 0, docIndex: 0, blocks: [block, following],
}];

test('remap graph and overlay targets bypass whole-clip keyboard copy/paste', () => {
  const target = (selector: string | null) => ({ closest: (value: string) => selector && value.includes(selector) ? {} : null }) as unknown as EventTarget;
  assert.equal(timeRemapKeyboardBypassed(target(null)), false);
  assert.equal(timeRemapKeyboardBypassed(target('[data-time-remap-graph]')), true);
  assert.equal(timeRemapKeyboardBypassed(target('[data-time-remap-overlay]')), true);
});

test('the playhead is a paste anchor only strictly inside the target clip', () => {
  assert.equal(timeRemapPasteOutTime(1000, block), undefined);
  assert.equal(timeRemapPasteOutTime(3000, block), undefined);
  assert.equal(timeRemapPasteOutTime(2500, block), 1.5);
  assert.equal(timeRemapPasteOutTime(0, block), undefined);
});

test('Paste Attributes plans a timeRemap props operation, fresh ids, scaling, and ripple timing', () => {
  const payload = copyTimeRemap(source, 4)!;
  const model: EditModel = editModelOf(tracks);
  const before = structuredClone(model);
  const plan = timeRemapAttributesPlan(model, block, payload, { ripple: true, linkage: true });
  assert.ok(plan);
  assert.ok(plan.ops.length);
  const edits = plan.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  const written = edits.find((edit) => edit.prop === 'timeRemap')?.value as ClipTimeRemap;
  assert.equal(written.clipId, 'v');
  assert.equal(written.interpMode, 'optical');
  assert.equal(written.audioFollow, true);
  assert.deepEqual(written.keyframes.map((point) => point.srcTime), [0, 0.75, 3]);
  assert.ok(written.keyframes.every((point) => !['a', 'b', 'c'].includes(point.id)));
  assert.deepEqual(plan.placed.get('v'), { startMs: 1000, endMs: 5000, track: 0 });
  assert.deepEqual(plan.placed.get('next'), { startMs: 5000, endMs: 6000, track: 0 });
  assert.deepEqual(model, before);
});

test('Paste Attributes refuses missing clipboard data and ineligible clips', () => {
  const model = editModelOf(tracks);
  assert.equal(timeRemapAttributesPlan(model, block, null, { ripple: true }), null);
  assert.equal(timeRemapAttributesPlan(model, block, { ...copyTimeRemap(source, 4)!, version: 2 }, { ripple: true }), null);
  assert.equal(timeRemapAttributesPlan(model, { ...block, kind: 'voice' }, copyTimeRemap(source, 4), { ripple: true }), null);
  assert.equal(timeRemapAttributesPlan(model, { ...block, clipId: undefined }, copyTimeRemap(source, 4), { ripple: true }), null);
});
