import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import { reverseClipOps, reverseNextRemap, reversedNow } from './time-remap-actions.ts';
import type { TimelineBlock } from './timeline-layout.ts';

const near = (actual: number | undefined, expected: number, slack = 0.002) => {
  assert.ok(actual != null && Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);
};

/** A video clip on the film: four seconds of its source, from 10 s in, at its own speed unless told otherwise. */
const video = (patch: Record<string, unknown> = {}): TimelineBlock => ({
  id: 'b1', title: 'shot.mp4', startMs: 2000, endMs: 6000, kind: 'video',
  loc: 'film.html#0.1', clipId: 'shot', src: 'media/shot.mp4',
  anchor: { trimFrom: 10, parentStartMs: 0 }, trimTo: 14000, sourceDurMs: 30000, inMs: 10000,
  ...patch,
} as unknown as TimelineBlock);

test('a clip at 1× is turned around by one write of one field', () => {
  const result = reverseClipOps(video(), false);
  assert.ok(result.ok);
  assert.equal(result.ops.length, 1);
  const [op] = result.ops;
  assert.equal(op.op, 'props');
  const edits = (op as { edits: Array<{ clip: string; prop: string; value: ClipTimeRemap }> }).edits;
  assert.equal(edits.length, 1);
  assert.equal(edits[0].clip, 'shot');
  assert.equal(edits[0].prop, 'timeRemap');
  const remap = edits[0].value;
  assert.equal(remap.reverse, true);
  assert.equal(remap.audioFollow, true);
  assert.equal(remap.clipId, 'shot');
  /* from the end of the source to its start, over the clip's own length */
  near(remap.keyframes[0]!.srcTime, 4);
  near(remap.keyframes.at(-1)!.srcTime, 0);
  near(remap.keyframes.at(-1)!.outTime, 4);
  assert.equal(reversedNow({ timeRemap: remap }), true);
});

test('turning it back writes the clip it was, with no mapping at all', () => {
  const first = reverseClipOps(video(), false);
  assert.ok(first.ok);
  const remap = first.next;
  assert.ok(remap);
  assert.equal(reverseNextRemap(remap!, 4, 'shot'), null);
  const back = reverseClipOps(video({ timeRemap: remap }), false);
  assert.ok(back.ok);
  assert.equal(back.reversed, false);
  assert.equal(back.next, null);
  assert.equal(reversedNow({ timeRemap: remap! }), true);
  assert.equal(reversedNow({ timeRemap: null }), false);
});

test('a shaped mapping keeps its shape and is read backwards', () => {
  const shaped: ClipTimeRemap = {
    ...makeTimeRemap(4), clipId: 'shot', audioFollow: true,
    keyframes: [
      { id: 'a', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'b', outTime: 1.5, srcTime: 3.5, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'c', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ],
  };
  const next = reverseNextRemap(shaped, 4, 'shot');
  assert.ok(next, 'a shaped mapping is mirrored, not dropped');
  assert.deepEqual(
    next!.keyframes.map((point) => [point.outTime, point.srcTime]),
    [[0, 4], [1.5, 0.5], [4, 0]],
  );
  assert.equal(reversedNow({ timeRemap: next! }), true);
});

test('what cannot be turned around says why', () => {
  assert.deepEqual(reverseClipOps(video(), true), { ok: false, reason: 'locked' });
  assert.deepEqual(reverseClipOps(video({ speed: 1.5 }), false), { ok: false, reason: 'speed' });
  assert.deepEqual(reverseClipOps(video({ speedCurve: [{ at: 0, speed: 1 }] }), false), { ok: false, reason: 'curve' });
  assert.deepEqual(reverseClipOps(video({ anchor: { trimFrom: 10, parentStartMs: 0, musicEdit: true } }), false), { ok: false, reason: 'music' });
  assert.deepEqual(reverseClipOps(video({ kind: 'still' }), false), { ok: false, reason: 'kind' });
  assert.deepEqual(reverseClipOps(video({ anchor: undefined }), false), { ok: false, reason: 'static' });
  /* a clip whose source is all it has, at its own speed, may still be turned around after a mapping exists */
  const mapped = reverseClipOps(video({ speed: 1.5, timeRemap: makeTimeRemap(4) }), false);
  assert.ok(mapped.ok);
});
