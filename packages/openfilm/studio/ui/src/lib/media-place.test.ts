import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../server/ops.mjs';
import type { Op } from '../api.ts';
import { placeMedia } from './media-place.ts';
import type { EditTrack } from './timeline-edit.ts';

const clip = (id: string, s: number, e: number, link?: string) => ({ id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 60_000, ...(link ? { link } : {}) });
/** Pictures on top, sounds under them, as film.html has them. */
const model = (): EditTrack[] => [
  { index: 0, role: 'mg', clips: [clip('title', 0, 2)] },
  { index: 1, role: 'video', clips: [clip('v1', 0, 4), clip('v2', 4, 8)] },
  { index: 2, role: 'audio', clips: [clip('vo', 0, 3)] },
];
const filmOf = (m: EditTrack[]) => ({ tracks: m.map((t) => ({ clips: t.clips.map((c) => ({ id: c.id, src: t.role === 'audio' ? `${c.id}.mp3` : `${c.id}.mp4`, ...(c.startMs ? { at: c.startMs / 1000 } : {}), time: [0, (c.endMs - c.startMs) / 1000], ...(c.link ? { attrs: { 'data-link': c.link } } : {}) })) })) });
type Out = { tracks: { clips: { id: string; src: string; at?: number; time?: number[] }[] }[] };
const run = (m: EditTrack[], ops: Op[]) => (applyOps(filmOf(m) as never, ops as never) as Out).tracks
  .map((t) => [...t.clips].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).map((c) => `${c.src}@${c.at ?? 0}${c.time ? `#${c.time.join(',')}` : ''}`));

const video = { path: 'assets/shot.mp4', kind: 'video' as const, durationMs: 3000 };
const sound = { path: 'assets/music/bed.mp3', kind: 'audio' as const, durationMs: 5000 };

test('with no track targeted, a picture goes at the end of the bottom picture track (V1), a sound at the end of a sound track', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: null, at: 'end', mode: 'insert' });
  assert.ok(!('error' in plan));
  assert.deepEqual(run(m, plan.ops)[1], ['v1.mp4@0#0,4', 'v2.mp4@4#0,4', 'assets/shot.mp4@8']);
  const heard = placeMedia(m, { file: sound, target: null, at: 'end', mode: 'insert' });
  assert.ok(!('error' in heard));
  assert.deepEqual(run(m, heard.ops)[2], ['vo.mp3@0#0,3', 'assets/music/bed.mp3@3']);
});

test('at the playhead on the targeted track: an insert pushes what follows, an overwrite covers it', () => {
  const m = model();
  const ins = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'insert' });
  assert.ok(!('error' in ins));
  assert.deepEqual(run(m, ins.ops)[1], ['v1.mp4@0#0,2', 'assets/shot.mp4@2#1,2', 'v1.mp4@3#2,4', 'v2.mp4@5#0,4']);
  const over = placeMedia(m, { file: video, range: { inMs: 1000, outMs: 2000 }, target: 1, at: 2000, mode: 'overwrite' });
  assert.ok(!('error' in over));
  assert.deepEqual(run(m, over.ops)[1], ['v1.mp4@0#0,2', 'assets/shot.mp4@2#1,2', 'v1.mp4@3#3,4', 'v2.mp4@4#0,4']);
});

test('a sound aimed at a picture track goes to a sound track with room; a locked target refuses', () => {
  const m = model();
  const plan = placeMedia(m, { file: sound, target: 1, at: 1000, mode: 'insert' });
  assert.ok(!('error' in plan));
  /* the voice-over's track is taken at 1 s: a new sound track under it, nothing pushed */
  assert.deepEqual(plan.track, { insert: 3 });
  const locked = model();
  locked[1]!.locked = true;
  assert.deepEqual(placeMedia(locked, { file: video, target: 1, at: 0, mode: 'insert' }), { error: 'locked' });
  assert.deepEqual(placeMedia(locked, { file: video, target: null, at: 'end', mode: 'insert' }), { error: 'locked' }, 'the bottom picture track is locked');
  assert.deepEqual(placeMedia(m, { file: { path: 'notes.pdf', kind: 'other' as never }, target: null, at: 0, mode: 'insert' }), { error: 'not-clip' });
});

test('a sound from a picture clip prefers a free audio track below that picture track', () => {
  const m: EditTrack[] = [
    { index: 0, role: 'audio', clips: [] },
    { index: 1, role: 'video', clips: [clip('v1', 0, 4)] },
    { index: 2, role: 'audio', clips: [] },
  ];
  const plan = placeMedia(m, { file: sound, target: 1, fromTrack: 1, at: 1000, mode: 'insert' });
  assert.ok(!('error' in plan));
  assert.equal(plan.track, 2);
  /* A currently selected audio track must not override the source clip's anchor. */
  const selectedAudio = placeMedia(m, { file: sound, target: 0, fromTrack: 1, at: 1000, mode: 'insert' });
  assert.ok(!('error' in selectedAudio));
  assert.equal(selectedAudio.track, 2);
  assert.ok(selectedAudio.ops.every((op) => op.op !== 'split'), 'the selected audio track is not cut');
  const ordinary = placeMedia(m, { file: sound, target: 1, at: 1000, mode: 'insert' });
  assert.ok(!('error' in ordinary));
  assert.equal(ordinary.track, 0);
});

test('a still keeps its own length; a film with no picture track gets one', () => {
  const m: EditTrack[] = [{ index: 0, role: 'audio', clips: [clip('vo', 0, 3)] }];
  const plan = placeMedia(m, { file: { path: 'assets/p.png', kind: 'image' }, range: { inMs: 0, outMs: 900 }, target: null, at: 1000, mode: 'overwrite' });
  assert.ok(!('error' in plan));
  assert.deepEqual(plan.track, { insert: 0 });
  assert.deepEqual(run(m, plan.ops)[0], ['assets/p.png@1#0,4']);
});

test('a rear clip overlapping long enough to crossfade stays on the target track', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place' });
  assert.ok(!('error' in plan));
  assert.equal(plan.track, 1, 'the runtime will derive the fade from the same-track overlap');
  assert.deepEqual(run(m, plan.ops)[1], [
    'v1.mp4@0#0,4', 'assets/shot.mp4@3.5', 'v2.mp4@4#0,4',
  ]);
});

test('an overlap that will not crossfade keeps the old new-track rule', () => {
  const m = model();
  /* 100 ms is under autoCrossfadeFades' 200 ms floor */
  const short = placeMedia(m, { file: video, target: 1, at: 3900, mode: 'place' });
  assert.ok(!('error' in short));
  assert.deepEqual(short.track, { insert: 1 });
  /* the clip being covered ends before the one before it: no derived fade */
  const contained = placeMedia(m, { file: { ...video, durationMs: 1000 }, target: 1, at: 1000, mode: 'place' });
  assert.ok(!('error' in contained));
  assert.deepEqual(contained.track, { insert: 1 });
  /* an authored fade or cut move on either side keeps it off this track */
  const withFade = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', facts: () => ({ fade: [300, 0] }) });
  assert.ok(!('error' in withFade));
  assert.deepEqual(withFade.track, { insert: 1 });
  const withMove = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', added: { motion: true } });
  assert.ok(!('error' in withMove));
  assert.deepEqual(withMove.track, { insert: 1 });
  const hard = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', added: { fade: [0, 0] } });
  assert.ok(!('error' in hard));
  assert.deepEqual(hard.track, { insert: 1 }, 'an explicit zero fade is a hard-overlap marker, not a bare clip');
});

test('ordinary non-overlapping adds and locked tracks are unchanged', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 8000, mode: 'place' });
  assert.ok(!('error' in plan));
  assert.equal(plan.track, 1);
  assert.deepEqual(run(m, plan.ops)[1], ['v1.mp4@0#0,4', 'v2.mp4@4#0,4', 'assets/shot.mp4@8']);
  assert.deepEqual(placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', facts: () => ({ motion: true }) }).track, { insert: 1 });
});
