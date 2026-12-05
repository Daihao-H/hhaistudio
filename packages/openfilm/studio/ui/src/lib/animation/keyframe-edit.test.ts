/** The lane's editing arithmetic: snapping, box selection, group moves, deletes, multi-paste and navigation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boxIndexes, copySelection, deleteSelection, moveGroup, neighborAt, pastePoints, snapAt,
} from './keyframe-edit.ts';
import type { KeyframeChannel } from '../keyframe-model.ts';

const channel = (points: KeyframeChannel['points'], extra: Partial<KeyframeChannel> = {}): KeyframeChannel => ({
  clipId: 'open', kind: 'transform', key: 'scale', label: 'scale', min: 0, max: 10, unit: '', clock: 'clip', points, ...extra,
});

test('a snap takes the nearest target inside the threshold and leaves the second alone outside it', () => {
  assert.equal(snapAt(1.02, [1, 2], 0.05), 1);
  assert.equal(snapAt(1.03, [1.2], 0.05), 1.03, 'nothing within the threshold: the second asked for');
  assert.equal(snapAt(1.5, [1.4, 1.6], 0.2), 1.4, 'the nearest wins');
  assert.equal(snapAt(2.004, [2], 0.001), 2.004, 'a threshold is inclusive of what is inside it');
});

test('a box selects every frame it touches, in either direction', () => {
  const points = [{ at: 0, value: 1 }, { at: 1, value: 2 }, { at: 2, value: 3 }, { at: 3, value: 4 }];
  assert.deepEqual(boxIndexes(points, 0.9, 2.1), [1, 2]);
  assert.deepEqual(boxIndexes(points, 2.1, 0.9), [1, 2]);
  assert.deepEqual(boxIndexes(points, 1.5, 1.6), []);
});

test('a group move keeps the spacing and stops at the nearest unpicked frame or the clip end', () => {
  const scale = channel([{ at: 0, value: 1 }, { at: 1, value: 2 }, { at: 2, value: 3 }, { at: 3, value: 4 }]);
  const moved = moveGroup(scale, [1, 2], 0.5);
  assert.deepEqual(moved.points.map((point) => point.at), [0, 1.5, 2.5, 3]);
  const untouched = moveGroup(scale, [1, 2], 5);
  assert.deepEqual(untouched.points.map((point) => point.at), [0, 1.999, 2.999, 3], 'the move stops before the unpicked frame');
  const back = moveGroup(scale, [1, 2], -5, { minAt: 0 });
  assert.deepEqual(back.points.map((point) => point.at), [0, 0.001, 1.001, 3], 'and after the frame before it');
  /* the first frame of the clip cannot go before the clip */
  const bounded = moveGroup(scale, [0, 1], -5, { minAt: 0.5, maxAt: 3 });
  assert.deepEqual(bounded.points.map((point) => point.at), [0.5, 1.5, 2, 3]);
  assert.equal(moveGroup(scale, [], 1), scale);
  assert.equal(moveGroup(scale, [1], Number.NaN), scale);
});

test('a selection deletes at once, but never below the channel’s floor', () => {
  const scale = channel([{ at: 0, value: 1 }, { at: 1, value: 2 }, { at: 2, value: 3 }, { at: 3, value: 4 }]);
  const left = deleteSelection(scale, [1, 3]);
  assert.deepEqual(left?.points.map((point) => point.at), [0, 2]);
  assert.equal(deleteSelection(scale, [0, 1, 2]), null, 'two frames are the floor');
  assert.equal(deleteSelection(scale, []), null);
});

test('a multi-frame copy pastes the spacing it had, clamped and replacing what it lands on', () => {
  const scale = channel([{ at: 0, value: 1 }, { at: 1, value: 2 }, { at: 2, value: 3 }, { at: 3, value: 4 }]);
  const copied = copySelection(scale, [0, 2]);
  assert.deepEqual(copied.map((point) => point.at), [0, 2]);
  const pasted = pastePoints(scale, copied, 1);
  assert.deepEqual(pasted.points.map((point) => point.at), [0, 1, 2, 3], 'the pair keeps its two-second spacing');
  const clamped = pastePoints(scale, copied, 2.5, { maxAt: 3 });
  assert.deepEqual(clamped.points.map((point) => point.at), [0, 1, 2, 2.5, 3], 'the far frame stops at the clip end');
  assert.equal(pastePoints(scale, [], 1), scale);
  assert.equal(copySelection(scale, [0, 2])[0] === scale.points[0], false, 'a copy is never the stored point');
});

test('navigation finds the neighbouring frame in either direction', () => {
  const points = [{ at: 0, value: 1 }, { at: 1.5, value: 2 }, { at: 3, value: 3 }];
  assert.equal(neighborAt(points, 0, 1), 1.5);
  assert.equal(neighborAt(points, 1.5, -1), 0);
  assert.equal(neighborAt(points, 3, 1), null);
  assert.equal(neighborAt(points, 0, -1), null);
  assert.equal(neighborAt(points, 1.5, 1), 3, 'a point already under the playhead is not the next one');
  assert.equal(neighborAt(points, 1.4999, 1), 1.5);
});
