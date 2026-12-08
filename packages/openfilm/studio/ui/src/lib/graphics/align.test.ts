/**
 * M4-2: the layers aligned and distributed — and the change undone.
 *
 * What this file pins (TR-M4-2.1):
 *   - the **box around a selection**, and the alignment to the frame, to the selection and to the object in hand;
 *   - the **primary object rule**: the one in hand, or the first of the selection when nobody says;
 *   - the **even spacing** between the layers, the first and the last staying where they are;
 *   - the change is **one write, one undo step**: the app's own undo puts the old list back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../../server/ops.mjs';
import { inverse } from '../../editor/undo.ts';
import { alignItems, alignOps, boundsOf, distributeItems, primaryOf, type AlignItem } from './align.ts';

const frame = { x: 0, y: 0, w: 1000, h: 500 };

/** A layer on the stage: where it is, and where it stands in the page. */
const item = (id: string, x: number, y: number, w: number, h: number, offset: [number, number] = [0, 0]): AlignItem => ({
  id,
  box: { x, y, w, h },
  target: { at: `#${id}` },
  offset,
});

const three = [item('a', 100, 50, 100, 40, [0, 0]), item('b', 300, 120, 100, 40, [0, 0]), item('c', 700, 200, 100, 40, [0, 0])];

test('the box around a selection is where it starts and how big it is', () => {
  const bounds = boundsOf(three);
  assert.deepEqual(bounds, { x: 100, y: 50, w: 700, h: 190 });
  assert.equal(boundsOf([]), null, 'nothing selected: no box');
});

test('the layers are aligned to the frame, to the selection, and to the object in hand', () => {
  /* to the frame: the left edge of the frame */
  const toFrame = alignItems(three, 'left', 'frame', frame);
  assert.deepEqual(toFrame.a, [-100, 0], 'the first layer moves to the frame’s left edge');
  assert.deepEqual(toFrame.c, [-700, 0]);
  /* to the selection: the box around the selection — the leftmost layer does not move */
  const toSelection = alignItems(three, 'left', 'selection', frame);
  assert.equal(toSelection.a, undefined, 'the layer that is already there does not move');
  assert.deepEqual(toSelection.b, [-200, 0]);
  /* to the object in hand: the primary layer's own box */
  const toPrimary = alignItems(three, 'top', 'primary', frame, 'b');
  assert.deepEqual(toPrimary.a, [0, 70], 'the first layer comes to the primary layer’s top');
  assert.equal(toPrimary.b, undefined);
  /* the middle of the frame: every layer is centred in it (the frame's middle is at 500, the first layer's at 150) */
  const centred = alignItems(three, 'hcenter', 'frame', frame);
  assert.deepEqual(centred.a, [350, 0]);
});

test('the primary object is the one in hand, or the first of the selection when nobody says', () => {
  assert.equal(primaryOf(three, 'c')?.id, 'c');
  assert.equal(primaryOf(three)?.id, 'a', 'nobody says: the first of the selection');
  assert.equal(primaryOf(three, 'nope')?.id, 'a', 'the one named is not there: the first stands');
  assert.equal(primaryOf([]), null);
});

test('the layers are spread evenly, the first and the last staying where they are', () => {
  const spread = distributeItems(three, 'x');
  /* the gap between the boxes: from the first's right edge (200) to the last's left edge (700) over two gaps = 200 each,
     so the middle one starts at 400 — 100 to the right of where it was */
  assert.equal(spread.a, undefined, 'the first does not move');
  assert.equal(spread.c, undefined, 'the last does not move');
  assert.deepEqual(spread.b, [100, 0], 'the middle one takes the even place');
  /* fewer than three: nothing to space out */
  assert.deepEqual(distributeItems(three.slice(0, 2), 'x'), {});
  /* the other axis spreads the same layers the other way (their tops were 30 and 40 apart: 35 each now) */
  assert.deepEqual(distributeItems(three, 'y'), { b: [0, 5] });
});

test('the alignment is one write, one undo step: the app’s own undo puts the old list back', () => {
  const before = {
    tracks: [{ clips: [{ id: 'page1', src: 'title.html', at: 0, overrides: [{ at: '#a', t: [0, 0] }, { at: '#b', t: [0, 0] }] }] }],
  };
  const ops = alignOps({
    clip: 'page1',
    overrides: before.tracks[0]!.clips[0]!.overrides as never,
    items: [item('a', 100, 50, 100, 40), item('b', 300, 50, 100, 40)],
    edge: 'left',
    reference: 'frame',
    frame,
  });
  assert.equal(ops.length, 1, 'one write');
  assert.equal(ops[0]!.op, 'props');

  const after = structuredClone(before);
  applyOps(after as never, ops as never);
  const moved = after.tracks[0]!.clips[0]!.overrides as { at: string; t?: number[] }[];
  assert.deepEqual(moved.find((o) => o.at === '#b')?.t, [-300, 0], 'the second layer moved to the frame’s left edge');

  /* the undo is the app's own: the old list comes back */
  const undo = inverse(before as never, after as never, ops as never);
  const back = structuredClone(after);
  applyOps(back as never, undo as never);
  assert.deepEqual(back, before, 'the film is as it was');
});

test('an alignment that moves nothing is no write at all', () => {
  const ops = alignOps({
    clip: 'page1',
    overrides: [],
    items: [item('a', 0, 0, 100, 40)],
    edge: 'left',
    reference: 'frame',
    frame,
  });
  assert.deepEqual(ops, [], 'nothing moved: nothing is written');
});

test('an alignment without the clip’s own list of overrides writes nothing', () => {
  /* the whole change is written as the clip’s `overrides`: without the list that is there now, the write would drop
     every other patch of that clip — so nothing is written at all */
  const ops = alignOps({
    clip: 'page1',
    overrides: undefined as never,
    items: [item('a', 100, 50, 100, 40), item('b', 300, 50, 100, 40)],
    edge: 'left',
    reference: 'frame',
    frame,
  });
  assert.deepEqual(ops, [], 'the list of the clip is not known: nothing is written over it');
});
