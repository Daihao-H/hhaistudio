import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampTrackHeight, ownTrackHeight, sizeOf, trackHeightsOf, withTrackHeight, MAIN_TRACK_H, OVERLAY_TRACK_H, TRACK_MAX_H, TRACK_MIN_H } from './track-heights.ts';

const tracks = (...ids: string[][]) => ids.map((clips) => ({ clips: clips.map((id) => ({ id })) }));

test('a height stays with its track when tracks move', () => {
  const before = tracks(['title'], ['a', 'b'], ['vo']);
  const saved = withTrackHeight([], before, [1], 90);
  assert.deepEqual(saved, [{ height: 90, index: 1, clips: ['a', 'b'] }]);
  /* a track opened on top: the footage track is now third */
  const after = tracks(['new'], ['title'], ['a', 'b'], ['vo']);
  assert.deepEqual([...trackHeightsOf(saved, after)], [[2, 90]]);
});

test('setting several tracks, and back to the timeline\'s own height', () => {
  const now = tracks(['a'], ['b'], ['c']);
  let saved = withTrackHeight([], now, [0, 2], 36);
  assert.deepEqual([...trackHeightsOf(saved, now)].sort(), [[0, 36], [2, 36]]);
  saved = withTrackHeight(saved, now, [0], null);
  assert.deepEqual([...trackHeightsOf(saved, now)], [[2, 36]]);
});

test('heights are kept between the least and the most a track can be', () => {
  assert.equal(clampTrackHeight(4), TRACK_MIN_H);
  assert.equal(clampTrackHeight(999), TRACK_MAX_H);
  assert.equal(clampTrackHeight(60.4), 60);
  assert.equal(sizeOf(64, 'visual'), 'medium');
  assert.equal(sizeOf(30, 'audio'), 'small');
  assert.equal(sizeOf(57, 'visual'), null);
});

test('a track of the film is taller than one of things laid over it', () => {
  assert.equal(ownTrackHeight({ kind: 'visual', main: true }), MAIN_TRACK_H);
  assert.equal(ownTrackHeight({ kind: 'visual', main: true, overlay: true }), OVERLAY_TRACK_H);
  assert.ok(ownTrackHeight({ kind: 'visual' }) > OVERLAY_TRACK_H * 2);
});

test('a height set comes back the same, and only for the track it was set on', () => {
  const now = tracks(['a'], ['b'], ['c']);
  const saved = withTrackHeight([], now, [1], 96);
  assert.deepEqual(saved, [{ height: 96, index: 1, clips: ['b'] }]);
  /* what is kept comes back as it was written */
  assert.deepEqual([...trackHeightsOf(saved, now)], [[1, 96]]);
  /* and the tracks it was not set on keep the timeline's own height (nothing is kept for them) */
  assert.equal(trackHeightsOf(saved, now).has(0), false);
  assert.equal(trackHeightsOf(saved, now).has(2), false);
});
