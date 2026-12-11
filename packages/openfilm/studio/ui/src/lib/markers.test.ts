import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMarker, addMarkersAtSource, changeMarker, clipMarkerMs, markerClip, MARKERS_MAX, movedClipMarkerTime, nextMarker, parseMarkers, placeMarkers, removeMarker, type Marker } from './markers.ts';
import { addTimeRemapPoint, makeTimeRemap, moveTimeRemapPoint } from '../../../../src/time-remap.mjs';
import type { TimelineBlock, TimelineTrack } from './timeline-layout';

const clip = (clipId: string, startMs: number, endMs: number, inMs = 0, speed?: number): TimelineBlock => ({
  id: `row:${clipId}`, title: clipId, kind: 'video', startMs, endMs, clipId, loc: `film.html#0.${clipId}`, inMs, ...(speed ? { speed } : {}),
});
const track = (...blocks: TimelineBlock[]): TimelineTrack => ({ lane: 'v', role: 'video', index: 1, name: null, kind: 'visual', docIndex: 0, blocks });

test('kept markers are only what is one: an id, a time from 0, a color; names trimmed', () => {
  const list = parseMarkers([
    { id: 'a', t: 1.23456, color: 'red', name: '  intro  ' },
    { id: 'a', t: 2, color: 'red' },
    { id: 'b', t: -1 },
    { id: 'c', t: 3, color: 'pink', clip: 'shot' },
    'nope',
  ]);
  assert.deepEqual(list, [
    { id: 'a', t: 1.235, name: 'intro', color: 'red' },
    { id: 'c', t: 3, clip: 'shot', color: 'blue' },
  ]);
  assert.deepEqual(parseMarkers({}), []);
});

test('M on the film adds a marker on the playhead\'s frame, once', () => {
  const one = addMarker([], 1010);
  assert.equal(one.list.length, 1);
  assert.equal(one.added.clip, undefined);
  /* 1010 ms is on frame 30 at 30 fps: 1000 ms */
  assert.equal(one.added.t, 1);
  const again = addMarker(one.list, 1000);
  assert.equal(again.list.length, 1);
  assert.equal(again.added.id, one.added.id);
});

test('a clip marker is a moment of the clip\'s file: it moves with the clip, and hides when trimmed away', () => {
  /* the clip plays its file from 2 s, at 2× speed, from film 10 s */
  const shot = clip('shot', 10_000, 14_000, 2000, 2);
  const { list, added } = addMarker([], 11_000, shot);
  /* film 11 s is 1 s into the clip: 2 s of file at 2× from 2 s → 4 s of the file */
  assert.equal(added.t, 4);
  assert.equal(added.clip, 'shot');
  assert.deepEqual(placeMarkers(list, [track(shot)]).map((p) => p.ms), [11_000]);
  /* moved 5 s on: the marker goes along */
  assert.deepEqual(placeMarkers(list, [track(clip('shot', 15_000, 19_000, 2000, 2))]).map((p) => p.ms), [16_000]);
  /* its head trimmed past that moment: not shown (still kept) */
  assert.deepEqual(placeMarkers(list, [track(clip('shot', 10_000, 12_000, 5000, 2))]), []);
  /* the clip gone: not shown */
  assert.deepEqual(placeMarkers(list, []), []);
});

test('curved clip markers map in both directions, retain trim bounds and sort on film time', () => {
  const shot: TimelineBlock = {
    ...clip('curved', 10_000, 11_954.771, 2000, 1), trimTo: 6000,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }, { at: 2, speed: 2 }],
  };
  const before: Marker = { id: 'before', t: 1.999, color: 'blue', clip: 'curved' };
  const start: Marker = { id: 'start', t: 2, color: 'blue', clip: 'curved' };
  const middle: Marker = { id: 'middle', t: 3, color: 'red', clip: 'curved' };
  const later: Marker = { id: 'later', t: 4, color: 'green', clip: 'curved' };
  const end: Marker = { id: 'end', t: 6, color: 'yellow', clip: 'curved' };
  const after: Marker = { id: 'after', t: 6.001, color: 'blue', clip: 'curved' };
  assert.equal(clipMarkerMs(before, shot), null);
  assert.equal(clipMarkerMs(after, shot), null);
  const placed = placeMarkers([later, end, after, middle, before, start], [track(shot)]);
  assert.deepEqual(placed.map((p) => p.marker.id), ['start', 'middle', 'later', 'end']);
  assert.ok(Math.abs(placed[1].ms - 10_549.306) < 0.001, 'source 3 is ln(3)/2 film seconds into the first ramp');
  assert.ok(Math.abs(placed[2].ms - 10_954.771) < 0.001);
  /* Film 10.6 s crosses the first ramp, then 0.6−ln(3)/2 s of the 3→1 ramp. */
  assert.equal(addMarker([], 10_600, shot).added.t, 3.148);
});

test('dragging a clip marker maps the destination film time through the same curve', () => {
  const shot: TimelineBlock = {
    ...clip('curved', 10_000, 11_954.771, 2000, 1), trimTo: 6000,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }, { at: 2, speed: 2 }],
  };
  const marker: Marker = { id: 'm', t: 3, color: 'blue', clip: 'curved' };
  assert.equal(changeMarker([marker], 'm', { t: movedClipMarkerTime(marker, shot, 10.6) })[0].t, 3.148);
  const scalar = clip('scalar', 10_000, 14_000, 2000, 2);
  assert.equal(movedClipMarkerTime({ ...marker, clip: 'scalar', t: 4 }, scalar, 12), 6);
});

test('time-remapped clip markers map both ways and save the source moment at the playhead', () => {
  const base = addTimeRemapPoint(makeTimeRemap(4, 1), 1, 4);
  const timeRemap = moveTimeRemapPoint(base, 1, { srcTime: 3 }, 4);
  const shot: TimelineBlock = { ...clip('remapped', 10_000, 14_000), timeRemap };
  const early: Marker = { id: 'early', t: 1, color: 'blue', clip: 'remapped' };
  const bend: Marker = { id: 'bend', t: 3, color: 'red', clip: 'remapped' };
  const end: Marker = { id: 'end', t: 4, color: 'green', clip: 'remapped' };
  const outside: Marker = { id: 'outside', t: 4.001, color: 'yellow', clip: 'remapped' };
  const placed = placeMarkers([end, outside, bend, early], [track(shot)]);
  assert.deepEqual(placed.map((p) => p.marker.id), ['early', 'bend', 'end']);
  assert.ok(Math.abs(placed[0].ms - 10_333.333) < 0.001);
  assert.ok(Math.abs(placed[1].ms - 11_000) < 0.001);
  assert.equal(addMarker([], 10_500, shot).added.t, 1.5);
  assert.equal(changeMarker([bend], 'bend', { t: movedClipMarkerTime(bend, shot, 10.5) })[0].t, 1.5);
});

test('markers in time order; ⇧M / ⌥M go to the next and previous', () => {
  const list: Marker[] = [{ id: 'b', t: 5, color: 'red' }, { id: 'a', t: 1, color: 'blue' }, { id: 'c', t: 9, color: 'green' }];
  const placed = placeMarkers(list, []);
  assert.deepEqual(placed.map((p) => p.marker.id), ['a', 'b', 'c']);
  assert.equal(nextMarker(placed, 5000, 1)?.marker.id, 'c');
  assert.equal(nextMarker(placed, 5000, -1)?.marker.id, 'a');
  assert.equal(nextMarker(placed, 9000, 1), null);
  assert.equal(nextMarker(placed, 1000, -1), null);
});

test('renamed, recolored, moved and removed', () => {
  const list: Marker[] = [{ id: 'a', t: 1, color: 'blue' }];
  const named = changeMarker(list, 'a', { name: ' Beat ', color: 'yellow', t: 2.0004 });
  assert.deepEqual(named, [{ id: 'a', t: 2, color: 'yellow', name: 'Beat' }]);
  assert.deepEqual(changeMarker(named, 'a', { name: '' }), [{ id: 'a', t: 2, color: 'yellow' }]);
  assert.deepEqual(removeMarker(named, 'a'), []);
});

test('M marks the selected clip under the playhead, else the film', () => {
  const tracks = [track(clip('a', 0, 2000), clip('b', 2000, 4000))];
  assert.equal(markerClip(tracks, ['b'], 3000)?.clipId, 'b');
  /* selected, but the playhead is elsewhere: the film */
  assert.equal(markerClip(tracks, ['b'], 1000), null);
  assert.equal(markerClip(tracks, [], 1000), null);
});

test('beats dropped on a clip are clip markers, once each, in time order', () => {
  const { list, added, skipped } = addMarkersAtSource([], [1, 1.0001, 2, -1, Number.NaN], 'song', { color: 'orange' });
  assert.equal(added, 2, '两处真的加上了');
  assert.equal(skipped, 3, '重复的、负的和不是数字的都算跳过');
  assert.deepEqual(list.map((m) => ({ clip: m.clip, t: m.t, color: m.color })), [
    { clip: 'song', t: 1, color: 'orange' },
    { clip: 'song', t: 2, color: 'orange' },
  ]);
  /* a clip marker is a moment of the file: it is drawn on the clip, never on the film */
  assert.deepEqual(placeMarkers(list, [track(clip('song', 5000, 7000))]).map((p) => p.ms), [6000, 7000]);
});

test('a moment already marked on that clip is not marked twice', () => {
  const was: Marker[] = [{ id: 'm1', t: 2, clip: 'song', color: 'blue' }];
  const { list, added, skipped } = addMarkersAtSource(was, [2, 3], 'song');
  assert.equal(added, 1);
  assert.equal(skipped, 1);
  assert.equal(list.length, 2);
  /* the same moment on another clip is another marker */
  assert.equal(addMarkersAtSource([], [2], 'other').added, 1);
});

test('the list stops at MARKERS_MAX and what did not fit is reported', () => {
  const full: Marker[] = Array.from({ length: MARKERS_MAX }, (_, i) => ({ id: `m${i + 1}`, t: i, color: 'blue' }));
  const none = addMarkersAtSource(full, [2000, 2001, 2002], 'song');
  assert.equal(none.added, 0);
  assert.equal(none.skipped, 3);
  assert.equal(none.list.length, MARKERS_MAX);
  const room = addMarkersAtSource(full.slice(0, MARKERS_MAX - 1), [5000, 5001], 'song');
  assert.equal(room.added, 1);
  assert.equal(room.skipped, 1);
  assert.equal(room.list.length, MARKERS_MAX);
});

test('every leaves out the moments closer than it to the one before', () => {
  const { list, added, skipped } = addMarkersAtSource([], [0, 0.2, 1, 1.2, 2], 'song', { every: 0.5 });
  assert.equal(added, 3);
  assert.equal(skipped, 2);
  assert.deepEqual(list.map((m) => m.t), [0, 1, 2]);
});
