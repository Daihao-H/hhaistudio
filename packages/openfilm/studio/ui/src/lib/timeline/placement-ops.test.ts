/**
 * M2-2: the placement plan as film.html takes it. The same plan the timeline's band draws is applied here through the
 * editor's own operations, then undone through the editor's own inverse: one edit, one undo, and D1's "cut, never
 * ripple" for an overwrite.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../../server/ops.mjs';
import type { Film, Op } from '../../api.ts';
import { inverse } from '../../editor/undo.ts';
import { placeMedia } from '../media-place.ts';
import type { EditTrack } from '../timeline-edit.ts';

const clip = (id: string, s: number, e: number, link?: string) => ({ id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 60_000, ...(link ? { link } : {}) });
/** Pictures on top, sounds under them, as film.html has them. */
const model = (): EditTrack[] => [
  { index: 0, role: 'mg', clips: [clip('title', 0, 2)] },
  { index: 1, role: 'video', clips: [clip('v1', 0, 4), clip('v2', 4, 8)] },
  { index: 2, role: 'audio', clips: [clip('vo', 0, 3)] },
];
const filmOf = (m: EditTrack[]) => ({
  tracks: m.map((t) => ({
    clips: t.clips.map((c) => ({
      id: c.id,
      src: t.role === 'audio' ? `${c.id}.mp3` : `${c.id}.mp4`,
      ...(c.startMs ? { at: c.startMs / 1000 } : {}),
      time: [0, (c.endMs - c.startMs) / 1000],
      ...(c.link ? { attrs: { 'data-link': c.link } } : {}),
    })),
  })),
});
type Out = { tracks: { clips: { id: string; src: string; at?: number; time?: number[] }[] }[] };
const apply = (f: object, ops: Op[]) => applyOps(structuredClone(f), ops) as Film & Out;
const layout = (f: Out) => f.tracks.map((t) => [...t.clips].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).map((c) => `${c.src}@${c.at ?? 0}${c.time ? `#${c.time.join(',')}` : ''}`));
const atOf = (f: Out, id: string) => f.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.at ?? 0;

const video = { path: 'assets/shot.mp4', kind: 'video' as const, durationMs: 3000 };

test('an insert pushes the tail and what follows, and the plan says so before the write', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'insert' });
  assert.ok(!('error' in plan));
  assert.equal(plan.preview.mode, 'insert');
  assert.equal(plan.preview.track, 1);
  assert.equal(plan.preview.startMs, 2000);
  assert.equal(plan.preview.endMs, 3000);
  assert.equal(plan.preview.pushes, 2, 'v1’s tail and v2 move on');
  assert.equal(plan.preview.replaces, 0);
  const after = apply(filmOf(m), plan.ops);
  assert.deepEqual(layout(after)[1], [
    'v1.mp4@0#0,2', 'assets/shot.mp4@2#1,2', 'v1.mp4@3#2,4', 'v2.mp4@5#0,4',
  ]);
});

test('an overwrite cuts only what it covers, and later clips keep their places (D1)', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'overwrite' });
  assert.ok(!('error' in plan));
  assert.equal(plan.preview.mode, 'overwrite');
  assert.equal(plan.preview.replaces, 1, 'the clip spanning the range is punched');
  assert.equal(plan.preview.pushes, 0);
  const after = apply(filmOf(m), plan.ops);
  assert.deepEqual(layout(after)[1], [
    'v1.mp4@0#0,2', 'assets/shot.mp4@2#1,2', 'v1.mp4@3#3,4', 'v2.mp4@4#0,4',
  ]);
  assert.equal(atOf(after, 'v2'), 4, 'the clip after the range did not move');
});

test('a drop on taken time lies over it on that track, and the band stays there', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 3900, mode: 'place' });
  assert.ok(!('error' in plan));
  assert.equal(plan.preview.mode, 'place');
  assert.equal(plan.preview.track, 1);
  assert.equal(plan.preview.newTrackAt, null, 'no track is opened');
  const after = apply(filmOf(m), plan.ops);
  assert.equal(after.tracks.length, 3, 'no track was added');
  assert.deepEqual(layout(after)[1], ['v1.mp4@0#0,4', 'assets/shot.mp4@3.9', 'v2.mp4@4#0,4']);
  assert.deepEqual(layout(after).slice(0, 1), [['title.mp4@0#0,2']], 'the track above it is untouched');
});

test('a bare overlap the runtime fades stays on the track, and the band says crossfade', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place' });
  assert.ok(!('error' in plan));
  assert.equal(plan.preview.track, 1);
  assert.equal(plan.preview.newTrackAt, null);
  assert.equal(plan.preview.crossfade, true);
});

test('a locked target is refused before anything is written, leaving no plan to draw', () => {
  const m = model();
  m[1]!.locked = true;
  assert.deepEqual(placeMedia(m, { file: video, target: 1, at: 0, mode: 'insert' }), { error: 'locked' });
});

test('a role whose every track is locked is refused, never a silent new track', () => {
  const m = model();
  const sound = { path: 'assets/music/bed.mp3', kind: 'audio' as const, durationMs: 5000 };
  m[2]!.locked = true;
  assert.deepEqual(placeMedia(m, { file: sound, target: null, at: 1000, mode: 'insert' }), { error: 'locked' });
});

test('undoing an insert restores every pushed clip; undoing an overwrite restores removed, trimmed and punched ones', () => {
  const m = model();
  const f = filmOf(m);
  const insert = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'insert' });
  assert.ok(!('error' in insert));
  const inserted = apply(f, insert.ops);
  assert.deepEqual(apply(inserted, inverse(f, inserted, insert.ops)), f, 'one undo puts an insert back');

  const over = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'overwrite' });
  assert.ok(!('error' in over));
  const overwritten = apply(f, over.ops);
  assert.deepEqual(apply(overwritten, inverse(f, overwritten, over.ops)), f, 'one undo puts an overwrite back');

  /* a range over a whole clip: it goes, and the clip after it keeps its place (D1: cut, never ripple) */
  const m3 = model();
  m3[1]!.clips.push(clip('v3', 9, 10));
  const f3 = filmOf(m3);
  const across = placeMedia(m3, { file: { ...video, durationMs: 4000 }, target: 1, at: 4000, mode: 'overwrite' });
  assert.ok(!('error' in across));
  const cut = apply(f3, across.ops);
  assert.equal(atOf(cut, 'v3'), 9, 'D1: the clip after the range is not rippled');
  assert.deepEqual(apply(cut, inverse(f3, cut, across.ops)), f3);
});
