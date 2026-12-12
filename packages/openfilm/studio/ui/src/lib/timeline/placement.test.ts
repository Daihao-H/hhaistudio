import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPlacement,
  invertPlacementOps,
  planCoupledPlacement,
  planDrop,
  planPlacement,
  type PlacementClip,
  type PlacementResult,
} from './placement.ts';
import { clip, placementModel, track } from '../testing/fixtures.ts';

const sorted = (clips: readonly PlacementClip[]): PlacementClip[] =>
  [...clips].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

function applied(result: PlacementResult, before: readonly PlacementClip[]): PlacementClip[] {
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error('the plan failed');
  return applyPlacement(before, result.plan.ops);
}

test('insert on an empty track lands at the playhead with nothing to push', () => {
  const tracks = [track(1, 'video')];
  const result = planPlacement({ tracks, clips: [], mode: 'insert', role: 'video', atMs: 2000, durationMs: 3000 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 1);
  assert.equal(result.plan.startMs, 2000);
  assert.equal(result.plan.durationMs, 3000);
  assert.equal(result.plan.pushes.length, 0);
  assert.equal(result.plan.ops.length, 1);
});

test('insert in the middle of a type pushes the tail and everything after it', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000), clip('v2', 1, 6000, 10000), clip('a1', 2, 0, 8000)];
  const result = planPlacement({ tracks, clips, mode: 'insert', role: 'video', atMs: 2000, durationMs: 3000 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.pushes.length, 3);
  const after = applied(result, clips);
  const byId = new Map(after.map((item) => [item.id, item]));
  assert.deepEqual([byId.get('v1~a')!.startMs, byId.get('v1~a')!.endMs], [0, 2000]);
  assert.deepEqual([byId.get('v1~b')!.startMs, byId.get('v1~b')!.endMs], [5000, 7000]);
  assert.deepEqual([byId.get('v2')!.startMs, byId.get('v2')!.endMs], [9000, 13000]);
  assert.deepEqual(byId.get('a1'), clips[2], 'another track is never moved');
  const lane = [...byId.values()].filter((item) => item.track === 1).sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < lane.length; i += 1) {
    assert.ok(lane[i]!.startMs >= lane[i - 1]!.endMs, 'clips on one track never overlap');
  }
});

test('a split advances the tail source point by its speed, and a punch does too', () => {
  const tracks = placementModel().tracks;
  const split = planPlacement({
    tracks,
    clips: [clip('v1', 1, 0, 4000, { inMs: 1000, speed: 2 })],
    mode: 'insert',
    role: 'video',
    atMs: 2000,
    durationMs: 1000,
    targetTrack: 1,
  });
  assert.equal(split.ok, true);
  if (!split.ok) return;
  const splitAfter = applied(split, [clip('v1', 1, 0, 4000, { inMs: 1000, speed: 2 })]);
  const tail = splitAfter.find((item) => item.id === 'v1~b')!;
  assert.equal(tail.inMs, 5000, '2 source ms per film ms over 2000 film ms');

  const clips = [clip('v1', 1, 0, 10000, { inMs: 500 })];
  const punch = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 3000, durationMs: 2000, targetTrack: 1 });
  assert.equal(punch.ok, true);
  if (!punch.ok) return;
  const tailAfter = applied(punch, clips).find((item) => item.id === 'v1~b')!;
  assert.equal(tailAfter.inMs, 5500);
});

test('overwrite covering a whole clip removes it and leaves later clips alone', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 1000, 3000), clip('v2', 1, 5000, 7000)];
  const result = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 0, durationMs: 5000, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.replaces.length, 1);
  const after = applied(result, clips);
  assert.equal(after.some((item) => item.id === 'v1'), false);
  assert.deepEqual(
    [after.find((item) => item.id === 'v2')!.startMs, after.find((item) => item.id === 'v2')!.endMs],
    [5000, 7000],
  );
});

test('overwrite over the right half trims the out point and moves nothing', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000), clip('v2', 1, 6000, 8000)];
  const result = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 2000, durationMs: 4000, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const after = applied(result, clips);
  assert.deepEqual([after.find((item) => item.id === 'v1')!.startMs, after.find((item) => item.id === 'v1')!.endMs], [0, 2000]);
  assert.deepEqual([after.find((item) => item.id === 'v2')!.startMs, after.find((item) => item.id === 'v2')!.endMs], [6000, 8000]);
});

test('overwrite across several clips removes or trims each one', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 2000), clip('v2', 1, 3000, 6000), clip('v3', 1, 7000, 9000)];
  const result = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 1000, durationMs: 6500, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.replaces.length, 3);
  const after = applied(result, clips);
  assert.deepEqual([after.find((item) => item.id === 'v1')!.startMs, after.find((item) => item.id === 'v1')!.endMs], [0, 1000]);
  assert.equal(after.some((item) => item.id === 'v2'), false);
  assert.deepEqual([after.find((item) => item.id === 'v3')!.startMs, after.find((item) => item.id === 'v3')!.endMs], [7500, 9000]);
});

test('overwrite over the middle of a longer clip keeps a head and a tail', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 10000)];
  const result = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 3000, durationMs: 2000, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const after = applied(result, clips);
  const head = after.find((item) => item.id === 'v1~a')!;
  const tail = after.find((item) => item.id === 'v1~b')!;
  assert.deepEqual([head.startMs, head.endMs], [0, 3000]);
  assert.deepEqual([tail.startMs, tail.endMs], [5000, 10000]);
});

test('a video with sound places picture and audio on their own tracks with one mode', () => {
  const tracks = [track(1, 'video'), track(2, 'audio')];
  const result = planCoupledPlacement({
    tracks,
    clips: [],
    mode: 'insert',
    atMs: 0,
    durationMs: 5000,
    hasVideo: true,
    hasAudio: true,
    videoTrack: 1,
    audioTrack: 2,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.video!.track, 1);
  assert.equal(result.audio!.track, 2);
  assert.equal(result.video!.startMs, 0);
  assert.equal(result.audio!.startMs, 0);
  const after = applyPlacement([], result.ops);
  assert.deepEqual(after.map((item) => item.track), [1, 2]);
});

test('a locked track fails the whole coupled placement, leaving nothing applied', () => {
  const tracks = [track(1, 'video'), track(2, 'audio', { locked: true })];
  const result = planCoupledPlacement({
    tracks,
    clips: [],
    mode: 'insert',
    atMs: 0,
    durationMs: 5000,
    hasVideo: true,
    hasAudio: true,
    videoTrack: 1,
    audioTrack: 2,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, 'locked');
});

test('a locked target is refused', () => {
  const tracks = [track(1, 'video', { locked: true })];
  const result = planPlacement({ tracks, clips: [], mode: 'insert', role: 'video', atMs: 0, durationMs: 1000, targetTrack: 1 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, 'locked');
});

test('a role whose every track is locked fails instead of opening a silent new one', () => {
  const tracks = [track(1, 'video', { locked: true }), track(2, 'audio', { locked: true })];
  const result = planPlacement({ tracks, clips: [], mode: 'insert', role: 'video', atMs: 0, durationMs: 1000 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, 'locked');
});

test('a target of the other family is passed over for the role default', () => {
  const tracks = [track(0, 'video'), track(1, 'audio')];
  const result = planPlacement({ tracks, clips: [], mode: 'insert', role: 'video', atMs: 0, durationMs: 1000, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 0);
});

test('a clip longer than the room left still lands at its full length', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000)];
  const long = planPlacement({ tracks, clips, mode: 'insert', role: 'video', atMs: 8000, durationMs: 5000 });
  assert.equal(long.ok, true);
  if (!long.ok) return;
  assert.equal(long.plan.durationMs, 5000);
  const replaced = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 8000, durationMs: 5000 });
  assert.equal(replaced.ok, true);
  if (!replaced.ok) return;
  assert.equal(replaced.plan.durationMs, 5000);
  const incoming = applied(replaced, clips).find((item) => item.id === replaced.plan.insert.id)!;
  assert.equal(incoming.endMs - incoming.startMs, 5000);
});

test('automatic crossfade off leaves the clip on the track, with no transition', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000)];
  const result = planDrop({ tracks, clips, role: 'video', atMs: 2000, durationMs: 3000, allowAutoCrossfade: false });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 1, 'the switch no longer picks the track: the stack stays');
  assert.equal(result.plan.crossfade, undefined);
  const after = applied(result, clips);
  assert.deepEqual([after.find((item) => item.id === 'v1')!.startMs, after.find((item) => item.id === 'v1')!.endMs], [0, 4000]);
  assert.equal(after.length, 2);
});

test('a short overlap with the crossfade on stays on the track as one transition', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000)];
  const result = planDrop({ tracks, clips, role: 'video', atMs: 3500, durationMs: 3000 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 1);
  assert.equal(result.plan.crossfade?.leftClipId, 'v1');
  assert.equal(result.plan.crossfade?.rightClipId, result.plan.insert.id);
  assert.equal(result.plan.crossfade?.durationMs, 500, 'the transition previewed is the overlap itself');
  assert.equal(result.plan.ops.length, 1);
});

test('a drop deeper than CROSSFADE_MAX_MS moves the landing right to a ten-second stack', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 30_000)];
  /* a 25 s clip dropped over a 30 s one: the least shift that brings the stack to ten seconds is 20 s */
  const result = planDrop({ tracks, clips, role: 'video', atMs: 0, durationMs: 25_000 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 1, 'still the same track');
  assert.equal(result.plan.startMs, 20_000);
  assert.equal(result.plan.durationMs, 25_000, 'the clip keeps its length');
  assert.equal(result.plan.crossfade?.durationMs, 10_000);
});

test('a batch landing (stack: false) still opens a track on taken time', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000)];
  const result = planDrop({ tracks, clips, role: 'video', atMs: 2000, durationMs: 3000, stack: false });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.plan.track, { insert: 3 });
});

test('frame snapping aligns the start and the duration', () => {
  const result = planPlacement({
    tracks: [track(1, 'video')],
    clips: [],
    mode: 'insert',
    role: 'video',
    atMs: 1001,
    durationMs: 1004,
    fps: 25,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.startMs % 40, 0);
  assert.equal(result.plan.durationMs % 40, 0);
});

test('undoing an insert restores every pushed clip', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000), clip('v2', 1, 6000, 10000)];
  const result = planPlacement({ tracks, clips, mode: 'insert', role: 'video', atMs: 2000, durationMs: 3000 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const after = applyPlacement(clips, result.plan.ops);
  const restored = applyPlacement(after, invertPlacementOps(result.plan.ops));
  assert.deepEqual(sorted(restored), sorted(clips));
});

test('undoing an overwrite restores removed, trimmed and punched clips', () => {
  const tracks = placementModel().tracks;
  const clips = [
    clip('v0', 1, 1200, 1800),
    clip('v1', 1, 0, 2000),
    clip('v2', 1, 3000, 7000, { inMs: 3000 }),
    clip('v3', 1, 9000, 11000),
  ];
  const result = planPlacement({ tracks, clips, mode: 'overwrite', role: 'video', atMs: 1000, durationMs: 5000, targetTrack: 1 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const kinds = result.plan.replaces.map((op) => op.kind).sort();
  assert.deepEqual(kinds, ['remove', 'trim', 'trim']);
  const after = applyPlacement(clips, result.plan.ops);
  assert.equal(after.some((item) => item.id === 'v0'), false);
  assert.deepEqual([after.find((item) => item.id === 'v1')!.startMs, after.find((item) => item.id === 'v1')!.endMs], [0, 1000]);
  assert.deepEqual([after.find((item) => item.id === 'v2')!.startMs, after.find((item) => item.id === 'v2')!.endMs], [6000, 7000]);
  assert.equal(after.find((item) => item.id === 'v2')!.inMs, 6000);
  const restored = applyPlacement(after, invertPlacementOps(result.plan.ops));
  assert.deepEqual(sorted(restored), sorted(clips));
});

test('a plan is deterministic and never changes its input', () => {
  const tracks = placementModel().tracks;
  const clips = [clip('v1', 1, 0, 4000), clip('v2', 1, 6000, 10000)];
  const before = JSON.stringify(clips);
  const first = planPlacement({ tracks, clips, mode: 'insert', role: 'video', atMs: 2000, durationMs: 3000 });
  const second = planPlacement({ tracks, clips, mode: 'insert', role: 'video', atMs: 2000, durationMs: 3000 });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(clips), before);
});

test('a hidden track still takes a clip: hiding is a display matter, and the clips are left as they are', () => {
  /* The placement model knows a track's role and whether it is locked; hidden is not part of it, because hiding
     changes what is drawn, never where a clip goes. */
  const tracks = [track(1, 'video'), track(2, 'audio')];
  const clips = [clip('a1', 2, 0, 4000, { inMs: 1000, speed: 2 })];
  const result = planPlacement({ tracks, clips, mode: 'insert', role: 'audio', atMs: 5000, durationMs: 2000, targetTrack: 2 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.track, 2, 'the hidden track is still the one that takes the clip');
  const after = applied(result, clips);
  const kept = after.find((item) => item.id === 'a1')!;
  assert.deepEqual([kept.startMs, kept.endMs, kept.inMs], [0, 4000, 1000], 'the clip on it is left exactly as it was');
  assert.equal(kept.speed, 2);
});
