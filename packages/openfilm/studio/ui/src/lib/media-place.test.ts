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
  /* §7.6：声音轨允许与已有音频同轨裸重叠（自动交叉淡化接管）——复用 vo 所在的音轨 2，不再为重叠新建一条 */
  assert.equal(plan.track, 2);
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

test('a drop over taken time stays on the track, and the switch only decides whether it is a hard stack', () => {
  const m = model();
  /* 100 ms is under autoCrossfadeFades' 200 ms floor: still a stack, just one the runtime will not fade */
  const short = placeMedia(m, { file: video, target: 1, at: 3900, mode: 'place' });
  assert.ok(!('error' in short));
  assert.equal(short.track, 1);
  /* a clip that would be contained by the one there is a stack too */
  const contained = placeMedia(m, { file: { ...video, durationMs: 1000 }, target: 1, at: 1000, mode: 'place' });
  assert.ok(!('error' in contained));
  assert.equal(contained.track, 1);
  /* the automatic crossfade off: the same track, born hard-stacked (fade [0, 0]) */
  const off = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', autoCrossfade: false });
  assert.ok(!('error' in off));
  assert.equal(off.track, 1);
  const inserted = off.ops.find((op) => op.op === 'insert');
  assert.deepEqual((inserted as { clip: { overrides?: unknown[] } }).clip.overrides, [{ fade: [0, 0] }], 'the switch writes the marker');
  /* on, a bare overlap is left bare so the runtime fades it */
  const on = placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place', autoCrossfade: true });
  assert.ok(!('error' in on));
  const plain = on.ops.find((op) => op.op === 'insert');
  assert.equal((plain as { clip: { overrides?: unknown[] } }).clip.overrides, undefined);
});

test('ordinary non-overlapping adds and locked tracks are unchanged', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 8000, mode: 'place' });
  assert.ok(!('error' in plan));
  assert.equal(plan.track, 1);
  assert.deepEqual(run(m, plan.ops)[1], ['v1.mp4@0#0,4', 'v2.mp4@4#0,4', 'assets/shot.mp4@8']);
  assert.equal(placeMedia(m, { file: video, target: 1, at: 3500, mode: 'place' }).track, 1);
});

test('§7 默认音视频分离：含音轨的视频拆成静音视频 + 链接音频（同 data-link、同 at），未探测到音频不拆', () => {
  const m = model();
  const plan = placeMedia(m, { file: video, target: 1, at: 8000, mode: 'place', detachAudio: true, hasAudio: true });
  assert.ok(!('error' in plan));
  assert.equal(plan.track, 1);
  const inserts = plan.ops.filter((op) => op.op === 'insert') as { clip: Record<string, unknown>; track?: unknown; at?: number }[];
  assert.equal(inserts.length, 2, '一次 op 批次：视频 + 链接音频两条 insert');
  const [picture, soundClip] = inserts;
  assert.equal(picture!.clip.volume, 0, '视频原声静音');
  const link = (picture!.clip.attrs as Record<string, string>)?.['data-link'];
  assert.ok(link, '视频带 data-link');
  assert.equal(soundClip!.track, 2, '链接音频进目标音轨（A2）');
  assert.equal(soundClip!.clip.sound, true, '音频片段带 sound:true');
  assert.equal(soundClip!.clip.src, picture!.clip.src, '同一源文件');
  /* planDetachAudio 同款约定：声音片段的 at 写在 clip 上（视频 insert 的 at 在 op 上） */
  assert.equal(soundClip!.clip.at, picture!.at, '同一时刻落点');
  assert.equal((soundClip!.clip.attrs as Record<string, string>)?.['data-link'], link, '同一 data-link');
  const rows = run(m, plan.ops);
  assert.deepEqual(rows[1], ['v1.mp4@0#0,4', 'v2.mp4@4#0,4', 'assets/shot.mp4@8']);
  assert.deepEqual(rows[2], ['vo.mp3@0#0,3', 'assets/shot.mp4@8']);
  /* hasAudio 缺省（未探测）不拆：视频原样带声，不生成空音频（§7.3.5） */
  const plain = placeMedia(m, { file: video, target: 1, at: 8000, mode: 'place', detachAudio: true });
  assert.ok(!('error' in plain));
  assert.equal(plain.ops.filter((op) => op.op === 'insert').length, 1);
});
