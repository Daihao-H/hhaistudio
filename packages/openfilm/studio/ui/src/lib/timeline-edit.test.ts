import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../server/ops.mjs';
import { clipSpan } from '../../../../src/film-doc.mjs';
import { volumeDbAt } from '../../../../src/volume-curve.mjs';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';
import { curveDuration, curveSourceAtTime, curveWindow } from './clip-speed.ts';
import type { Op } from '../api.ts';
import {
  editModelOf,
  freshLink,
  gapAt,
  gapsOf,
  insertPointOn,
  linkedIds,
  hostOf,
  mainTrackOf,
  planCloseGap,
  planCloseMainGaps,
  planCloseTrackGaps,
  planCutRange,
  planDetachAudio,
  planEdges,
  planLink,
  planMove,
  planRemove,
  planRippleTrim,
  planRippleTrimTo,
  planRoom,
  planSpeed,
  planSwap,
  planSwapGroups,
  planTimeRemap,
  putDownMode,
  slowestSpeed,
  planUnlink,
  ridesOn,
  soundTrackFor,
  sourceLeftMs,
  type EditClip,
  type EditModel,
  type EditPlan,
  type EditTrack,
} from './timeline-edit.ts';
import type { TimelineTrack } from './timeline-layout';

/*
 * Every plan is checked the way it will be written: its operations applied to film.html's value by the server's own
 * code (ops.mjs), and the film read back as tracks of [id, start, end] in seconds.
 */

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip>];
const clip = ([id, s, e, more]: Spec): EditClip => ({
  id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 60_000, ...more,
});
const model = (...tracks: (Spec[] | { locked?: boolean; role?: EditTrack['role']; clips: Spec[] })[]): EditTrack[] => tracks.map((t, index) => (
  Array.isArray(t)
    ? { index, clips: t.map(clip) }
    : { index, clips: t.clips.map(clip), ...(t.locked ? { locked: true } : {}), ...(t.role ? { role: t.role } : {}) }
));

type FilmClip = { id: string; src: string; at?: number; time?: number[]; speed?: number; speedCurve?: { at: number; speed: number }[]; timeRemap?: ClipTimeRemap; volumeCurve?: { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]; attrs?: Record<string, string> };
type FilmValue = { tracks: { clips: FilmClip[]; locked?: boolean }[] };

/** film.html's value for a model: footage with its trim written, stills with their length. */
function filmOf(m: EditModel): FilmValue {
  return {
    tracks: m.map((t) => ({
      ...(t.locked ? { locked: true } : {}),
      clips: t.clips.map((c) => ({
        id: c.id,
        src: c.still ? `${c.id}.png` : `${c.id}.mp4`,
        ...(c.startMs ? { at: c.startMs / 1000 } : {}),
        time: c.still ? [0, (c.endMs - c.startMs) / 1000] : [c.inMs / 1000, (c.trimToMs ?? c.inMs + (c.endMs - c.startMs) * c.speed) / 1000],
        ...(c.speed !== 1 ? { speed: c.speed } : {}),
        ...(c.speedCurve ? { speedCurve: c.speedCurve, attrs: { ...(c.link ? { 'data-link': c.link } : {}), speedcurve: JSON.stringify(c.speedCurve) } } : {}),
        ...(c.timeRemap ? { timeRemap: c.timeRemap } : {}),
        ...(c.volumeCurve ? { volumeCurve: c.volumeCurve } : {}),
        ...(c.link && !c.speedCurve ? { attrs: { 'data-link': c.link } } : {}),
      })),
    })),
  };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** The film after a plan, as tracks of [id, start, end] (seconds), in the order they play. */
function after(m: EditModel, plan: { ops: Op[] }): [string, number, number][][] {
  const film = plan.ops.length ? applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue : filmOf(m);
  return film.tracks.map((t) => t.clips
    .map((c): [string, number, number] => {
      const at = c.at ?? 0;
      const [from = 0, to = 0] = c.time ?? [];
      const length = c.speedCurve || c.timeRemap ? clipSpan(c, 60).length : (to - from) / (c.speed ?? 1);
      return [c.id, r3(at), r3(at + length)];
    })
    .sort((a, b) => a[1] - b[1]));
}
const timeOf = (m: EditModel, plan: { ops: Op[] }, id: string) => {
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  return film.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.time;
};
const curveOf = (m: EditModel, plan: { ops: Op[] }, id: string) => {
  const film = plan.ops.length ? applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue : filmOf(m);
  return film.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.volumeCurve;
};

/* 这些路径（插入、闭合、波纹）不得留下同轨重叠。同轨裸重叠 + 交叉淡化是另一条受支持的路径
   （时间线交互整改 SPEC §5.4），由 timeline-crossfade-baseline.test.ts 锁定。 */
function apart(tracks: [string, number, number][][]): void {
  for (const t of tracks) {
    for (let i = 1; i < t.length; i++) assert.ok(t[i]![1] >= t[i - 1]![2] - 0.001, `${t[i - 1]![0]} and ${t[i]![0]} overlap`);
  }
}

/* ── volume curves ── */

const volumeCurve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6, interp: 'easeOut' }, { at: 4, gainDb: 3 }];

test('a head trim rebases the volume curve to the new source in point', () => {
  const m = model([['a', 0, 4, { volumeCurve }]]);
  const plan = planEdges(m, [{ id: 'a', kind: 'start' }], 1000);
  const curve = curveOf(m, plan, 'a');
  assert.ok(curve);
  assert.equal(curve[0]!.at, 0);
  assert.equal(curve[0]!.gainDb, 0);
  assert.equal(curve[0]!.interp, 'hold');
  assert.equal(curve[1]!.at, 1);
  assert.equal(curve[1]!.interp, 'easeOut');
  assert.ok(curve.at(-1)!.at < 3);
});

test('a tail trim keeps the volume curve valid and inside the shorter source', () => {
  const m = model([['a', 0, 4, { volumeCurve }]]);
  const plan = planEdges(m, [{ id: 'a', kind: 'end' }], -1000);
  const curve = curveOf(m, plan, 'a');
  assert.ok(curve);
  assert.equal(curve[0]!.at, 0);
  assert.ok(curve.at(-1)!.at < 3);
});

/*
 * A cut rebases the curve into both source windows: each half plays its own stretch of the source, so each keeps the
 * part of the curve for it. The range has to be a real one — a range no longer than a frame is no edit at all (see
 * `planCutRange`), and a cut within a millisecond of either edge is refused by `cutAt` — so the halves here are 2 s and
 * 1.997 s of source.
 */
test('a cut rebases the volume curve into both source windows', () => {
  const m = model([['a', 0, 4, { volumeCurve }]]);
  const plan = planCutRange(m, { startMs: 2000, endMs: 2003 });
  const left = curveOf(m, plan, 'a');
  const right = curveOf(m, plan, 'a-b');
  assert.ok(left, 'left half keeps its curve');
  assert.ok(right, 'right half keeps its curve');
  /* each half opens on the value the curve had where its own window opens */
  assert.equal(left[0]!.at, 0);
  assert.equal(left[0]!.gainDb, 0);
  assert.equal(left[0]!.interp, 'hold');
  assert.ok(left.at(-1)!.at < 2, 'the left half names no second of the source the right half plays');
  assert.equal(right[0]!.at, 0);
  assert.ok(Math.abs(right[0]!.gainDb - volumeDbAt(volumeCurve, 2.003)) < 0.001, 'the right half starts at the value the cut left off at');
  assert.ok(right.at(-1)!.at < 2, 'and ends before the source end it no longer reaches');
  assert.ok(Math.abs(right.at(-1)!.gainDb - 3) < 0.001);
});

/* A window of a millisecond or less of source names no legal curve (two points a millisecond apart do not fit), so the
   curve goes and the clip falls back to its constant `volume`. Reached by cutting a slowed clip at its very end: 3 ms
   of film at 0.1x is 0.3 ms of source. */
test('a cut leaving the right half under a millisecond of source drops its curve instead of writing an illegal one', () => {
  const m = model([['a', 0, 4, { speed: 0.1, trimToMs: 400, volumeCurve }]]);
  const plan = planCutRange(m, { startMs: 3994, endMs: 3997 });
  assert.ok(curveOf(m, plan, 'a'), 'the left half keeps its curve');
  assert.equal(curveOf(m, plan, 'a-b'), undefined, 'the right half has none: its window holds no second of the source');
});

/* The cut range must last longer than a frame to be an edit at all: this is why a zero-length range rebases nothing. */
test('a cut range of no length is no edit, and rebases nothing', () => {
  const m = model([['a', 0, 4, { volumeCurve }]]);
  assert.deepEqual(planCutRange(m, { startMs: 3999, endMs: 4000 }).ops, []);
  assert.deepEqual(planCutRange(m, { startMs: 3000, endMs: 3001 }).ops, []);
});

/* ── speed curves ── */

const curve = [{ at: 0, speed: 1 }, { at: 1.5, speed: 3 }];
const curvedClip = (): EditClip => ({
  id: 'curve', startMs: 0, endMs: Math.round(curveDuration(curve, 3) * 1000),
  inMs: 1000, speed: 1, sourceMs: 5000, trimToMs: 4000, speedCurve: curve,
});

const timeRemap: ClipTimeRemap = {
  clipId: '', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'middle', outTime: 2, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
};
const remappedClip = (): EditClip => ({
  id: 'remap', startMs: 1000, endMs: 5000, inMs: 1000, speed: 1,
  sourceMs: 6000, trimToMs: 5000, timeRemap,
});

test('cutting a range from a curved clip leaves adjacent halves at the same film boundary', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 1.999, speed: 0.05 }];
  const m = model([['curve', 0, 26.613, { speedCurve, inMs: 0, sourceMs: 60_000, trimToMs: 3000 }]]);
  const plan = planCutRange(m, { startMs: 103, endMs: 203 });
  const out = after(m, plan)[0];
  assert.equal(out.length, 2);
  assert.equal(out[0][2], out[1][1], JSON.stringify(out));
  const left = timeOf(m, plan, 'curve')!;
  const right = timeOf(m, plan, 'curve-b')!;
  assert.ok(right[0] > left[1], 'the removed range leaves a source gap');
});

test('a curved ripple trim places the following clip at the written curve end', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 1.999, speed: 0.05 }];
  const m = model([
    ['curve', 0, 2, { speedCurve, inMs: 0, sourceMs: 60_000, trimToMs: 3000 }],
    ['next', 2, 3],
  ]);
  const plan = planRippleTrimTo(m, ['curve'], 'end', 103);
  assert.ok(plan);
  const out = after(m, plan!)[0];
  assert.equal(out.length, 2, JSON.stringify(out));
  assert.equal(out[0][2], out[1][1], 'millisecond source rounding must not move the cut away from the following clip');
});

test('a curved head trim keeps the written tail at the integrated end', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 0.299, speed: 0.05 }];
  const m = model([['curve', 0, 0.963, { speedCurve, inMs: 0, sourceMs: 60_000, trimToMs: 300 }]]);
  const plan = planEdges(m, [{ id: 'curve', kind: 'start' }], 100);
  assert.equal(after(m, plan)[0][0][2], 0.963);
});

test('a curved head trim does not cross its predecessor after source rounding', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 0.299, speed: 0.05 }];
  const m = model([
    ['before', 0, 0.242],
    ['curve', 0.121, 1.084, { speedCurve, inMs: 0, sourceMs: 60_000, trimToMs: 300 }],
  ]);
  const plan = planEdges(m, [{ id: 'curve', kind: 'start' }], 121);
  const out = after(m, plan)[0];
  assert.ok(out[1][1] >= out[0][2], JSON.stringify(out));
});

test('curved edge trims rebase the source-local curve and write its integrated duration', () => {
  const c = curvedClip();
  const m = model([['curve', 0, c.endMs / 1000, { speedCurve: curve, inMs: 1000, sourceMs: 5000, trimToMs: 4000 }]]);
  const plan = planEdges(m, [{ id: 'curve', kind: 'end' }], -200);
  const edits = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : []));
  const written = edits.find((e) => e.prop === 'speedCurve')?.value;
  assert.ok(Array.isArray(written));
  const end = edits.find((e) => e.prop === 'end')?.value;
  assert.equal(typeof end, 'number');
  const next = { src: 'curve.mp4', id: 'curve', time: [1, end], speedCurve: written };
  const local = curveWindow(curve, 0, end - 1)!;
  assert.deepEqual(written, local);
  assert.ok(Math.abs(clipSpan(next, 5).length * 1000 - (plan.placed.get('curve')!.endMs - plan.placed.get('curve')!.startMs)) < 1);

  const head = planEdges(m, [{ id: 'curve', kind: 'start' }], 200);
  const headEdits = head.ops.flatMap((o) => (o.op === 'props' ? o.edits : []));
  assert.ok(Array.isArray(headEdits.find((e) => e.prop === 'speedCurve')?.value));
  assert.equal(headEdits.find((e) => e.prop === 'end'), undefined, 'head trim keeps the written out point');
});

test('a curved ripple trim uses integrated room and moves the following clip by the new duration', () => {
  const c = curvedClip();
  const m = model([['curve', 0, c.endMs / 1000, { speedCurve: curve, inMs: 1000, sourceMs: 5000, trimToMs: 4000 }], ['next', c.endMs / 1000, 6]]);
  const plan = planRippleTrim(m, ['curve'], 'end', -200, { magnet: true, linkage: false });
  const placed = plan.placed.get('curve')!;
  const next = plan.placed.get('next')!;
  assert.ok(placed && next);
  assert.ok(Math.abs(next.startMs - placed.endMs) < 1);
  const out = after(m, plan)[0];
  assert.equal(out[0][2], out[1][1], 'the written curve ends exactly where the following clip starts');
  assert.ok(placed.endMs < c.endMs - 199);
  assert.ok(plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : [])).some((e) => e.prop === 'speedCurve'));
});

/* ── time remaps ── */

test('the edit model keeps a time remap and its absolute source trim', () => {
  const rows: TimelineTrack[] = [{
    lane: 'doc-0', role: 'video', index: 1, name: null, kind: 'visual', docIndex: 0,
    blocks: [{
      id: 'remap@1000', title: 'remap', kind: 'video', clipId: 'remap', loc: 'film.html#0.0',
      startMs: 1000, endMs: 5000, inMs: 1000, sourceDurMs: 6000, trimTo: 5000, timeRemap,
      anchor: { trimFrom: 1, parentStartMs: 0 },
    }],
  }];
  const [clip] = editModelOf(rows)[0]!.clips;
  assert.deepEqual(clip!.timeRemap, timeRemap);
  assert.equal(clip!.inMs, 1000);
  assert.equal(clip!.trimToMs, 5000);
  assert.equal(clip!.sourceMs, 6000);
});

test('moving or doing nothing never rewrites a time remap', () => {
  const m = model([['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }], ['next', 5, 6]]);
  const moved = planMove(m, { ids: ['remap'], deltaMs: 1000, pointerMs: 2000, mode: 'place' })!;
  const edits = moved.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  assert.ok(edits.some((edit) => edit.prop === 'at' && edit.value === 2));
  assert.ok(edits.every((edit) => edit.prop !== 'timeRemap' && edit.prop !== 'speed' && edit.prop !== 'speedCurve'));
  assert.deepEqual(planMove(m, { ids: ['remap'], deltaMs: 0, pointerMs: 1500, mode: 'place' })!.ops, []);
});

test('time-remap head and tail trims slice the output clock and rebase source-local time', () => {
  const m = model([['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }]]);
  const tail = planEdges(m, [{ id: 'remap', kind: 'end' }], -1000);
  const tailEdits = tail.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  const tailRemap = tailEdits.find((edit) => edit.prop === 'timeRemap')?.value as ClipTimeRemap;
  assert.deepEqual(tailRemap.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 2, srcTime: 1 }, { outTime: 3, srcTime: 2.5 },
  ]);
  assert.equal(tailEdits.find((edit) => edit.prop === 'end')?.value, 3.5);
  assert.deepEqual(after(m, tail), [[['remap', 1, 4]]]);

  const head = planEdges(m, [{ id: 'remap', kind: 'start' }], 1000);
  const headEdits = head.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  const headRemap = headEdits.find((edit) => edit.prop === 'timeRemap')?.value as ClipTimeRemap;
  assert.deepEqual(headRemap.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 1, srcTime: 0.5 }, { outTime: 3, srcTime: 3.5 },
  ]);
  assert.equal(headEdits.find((edit) => edit.prop === 'start')?.value, 1.5);
  assert.equal(headEdits.find((edit) => edit.prop === 'end'), undefined);
  assert.deepEqual(after(m, head), [[['remap', 2, 5]]]);
});

test('a time-remap slip moves the source window by the mapped head distance without retiming it', () => {
  const m = model([['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }]]);
  const plan = planEdges(m, [{ id: 'remap', kind: 'slip' }], 500);
  const edits = plan.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  assert.equal(edits.find((edit) => edit.prop === 'start')?.value, 0.75);
  assert.equal(edits.find((edit) => edit.prop === 'end')?.value, 4.75);
  assert.ok(edits.every((edit) => edit.prop !== 'timeRemap'));
  assert.deepEqual(after(m, plan), [[['remap', 1, 5]]]);
});

test('a time-remap ripple trim moves following clips by the sliced output duration', () => {
  const m = model([
    ['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }],
    ['next', 5, 6],
  ]);
  const plan = planRippleTrim(m, ['remap'], 'end', -1000);
  assert.deepEqual(after(m, plan), [[['remap', 1, 4], ['next', 4, 5]]]);
  assert.ok(plan.ops.flatMap((op) => op.op === 'props' ? op.edits : []).some((edit) => edit.prop === 'timeRemap'));
});

test('cutting room through a time remap writes two normalized local remaps', () => {
  const m = model([['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }]]);
  const plan = planRoom(m, [{ track: 0, startMs: 3500, endMs: 4500 }], { mode: 'overwrite' });
  assert.deepEqual(after(m, plan), [[['remap', 1, 3.5], ['remap-b', 4.5, 5]]]);
  const split = plan.ops.find((op) => op.op === 'split');
  assert.ok(split && split.op === 'split' && 'left' in split);
  const left = split.left.timeRemap as ClipTimeRemap;
  const right = split.right.timeRemap as ClipTimeRemap;
  assert.equal(left.keyframes[0]!.srcTime, 0);
  assert.equal(right.keyframes[0]!.srcTime, 0);
  assert.equal(left.keyframes.at(-1)!.srcTime, 1.75);
  assert.deepEqual(timeOf(m, plan, 'remap'), [1, 2.75]);
  assert.deepEqual(timeOf(m, plan, 'remap-b'), [4.25, 5]);
});

test('reverse time-remap trims and slips follow signed source motion', () => {
  const reverse: ClipTimeRemap = {
    ...timeRemap,
    reverse: true,
    keyframes: [
      { ...timeRemap.keyframes[0]!, srcTime: 4 },
      { ...timeRemap.keyframes[2]!, srcTime: 0 },
    ],
  };
  const m = model([['remap', 1, 5, { timeRemap: reverse, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }]]);
  const tail = planEdges(m, [{ id: 'remap', kind: 'end' }], -1000);
  const tailFilm = applyOps(filmOf(m) as never, tail.ops as never) as unknown as FilmValue;
  const tailClip = tailFilm.tracks[0]!.clips[0]!;
  assert.deepEqual(tailClip.time, [2, 5]);
  assert.deepEqual(tailClip.timeRemap?.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 3 },
    { outTime: 3, srcTime: 0 },
  ]);

  const head = planEdges(m, [{ id: 'remap', kind: 'start' }], 1000);
  const headFilm = applyOps(filmOf(m) as never, head.ops as never) as unknown as FilmValue;
  const headClip = headFilm.tracks[0]!.clips[0]!;
  assert.deepEqual(headClip.time, [1, 4]);

  const slip = planEdges(m, [{ id: 'remap', kind: 'slip' }], 500);
  const slipEdits = slip.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  /* The reverse curve is -1 source second per output second: a 500 ms slip shifts the source window 500 ms. */
  assert.equal(slipEdits.find((edit) => edit.prop === 'start')?.value, 1.5);
  assert.equal(slipEdits.find((edit) => edit.prop === 'end')?.value, 5.5);
  assert.ok(slipEdits.every((edit) => edit.prop !== 'timeRemap'));
});

test('scalar speed plans refuse time-remap clips instead of creating conflicting timing fields', () => {
  const m = model([['remap', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }]]);
  assert.deepEqual(planSpeed(m, ['remap'], 2, { ripple: true }).ops, []);
});

test('planning a time remap uses its whole output clock and clears legacy timing fields', () => {
  const m = model([['v', 1, 3, {
    inMs: 1000, sourceMs: 6000, trimToMs: 5000, speed: 2, speedCurve: curve,
  }]]);
  const before = structuredClone(m);
  const unsorted = { ...timeRemap, clipId: 'someone-else', keyframes: [...timeRemap.keyframes].reverse() };
  const plan = planTimeRemap(m, 'v', unsorted, { ripple: false });
  const edits = plan.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  const written = edits.find((edit) => edit.prop === 'timeRemap')?.value as ClipTimeRemap;
  assert.equal(written.clipId, 'v');
  assert.deepEqual(written.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 }, { outTime: 2, srcTime: 1 }, { outTime: 4, srcTime: 4 },
  ], 'changing the placed end must not crop the curve');
  assert.equal(edits.find((edit) => edit.prop === 'speedCurve')?.value, null);
  assert.equal(edits.find((edit) => edit.prop === 'speed')?.value, null);
  assert.deepEqual(plan.placed.get('v'), { startMs: 1000, endMs: 5000, track: 0 });
  assert.deepEqual(timeOf(m, plan, 'v'), [1, 5]);
  assert.deepEqual(after(m, plan), [[['v', 1, 5]]]);
  assert.deepEqual(m, before, 'planning does not mutate the model');
});

test('a remap duration ripples following clips and carries main-track riders only with linkage', () => {
  const m = model(
    { role: 'mg', clips: [['title', 2.5, 3.5]] },
    { role: 'video', clips: [['v', 1, 3], ['next', 3, 4]] },
  );
  const linked = planTimeRemap(m, 'v', timeRemap, { ripple: true, magnet: true, linkage: true });
  assert.deepEqual(after(m, linked), [
    [['title', 3.333, 4.333]],
    [['v', 1, 5], ['next', 5, 6]],
  ]);
  assert.deepEqual(linked.placed.get('next'), { startMs: 5000, endMs: 6000, track: 1 });
  const off = planTimeRemap(m, 'v', timeRemap, { ripple: true, magnet: true, linkage: false });
  assert.deepEqual(after(m, off), [
    [['title', 2.5, 3.5]],
    [['v', 1, 5], ['next', 5, 6]],
  ]);
});

test('a non-ripple remap shrink leaves a gap and growth refuses the collision fence', () => {
  const short = { ...timeRemap, keyframes: [timeRemap.keyframes[0]!, timeRemap.keyframes[1]!] };
  const m = model([['v', 1, 5, { timeRemap, inMs: 1000, sourceMs: 6000, trimToMs: 5000 }], ['next', 5, 6]]);
  const shrunk = planTimeRemap(m, 'v', short, { ripple: false });
  assert.deepEqual(after(m, shrunk), [[['v', 1, 3], ['next', 5, 6]]]);

  const ordinary = model([['v', 1, 3], ['next', 3, 4]]);
  assert.deepEqual(planTimeRemap(ordinary, 'v', timeRemap, { ripple: false }), {
    ops: [], placed: new Map(), shortMs: 0,
  });
  const withGap = model([['v', 1, 3], ['next', 4, 5]]);
  assert.deepEqual(planTimeRemap(withGap, 'v', timeRemap, { ripple: false }).ops, []);
});

test('an explicit overwrite makes room with the existing cut machinery', () => {
  const m = model([['v', 1, 3], ['victim', 3, 6]]);
  const plan = planTimeRemap(m, 'v', timeRemap, { ripple: false, overwrite: true });
  assert.deepEqual(after(m, plan), [[['v', 1, 5], ['victim', 5, 6]]]);
  assert.deepEqual(plan.placed.get('victim'), { startMs: 5000, endMs: 6000, track: 0 });
});

test('overwrite cuts linked companions too, but refuses when a locked link cannot be preserved', () => {
  const m = model(
    [['v', 1, 3], ['victim', 3, 5, { link: 'k' }]],
    [['sound', 3, 5, { link: 'k' }], ['bed', 4, 6]],
  );
  const plan = planTimeRemap(m, 'v', timeRemap, { ripple: false, overwrite: true, linkage: false });
  assert.deepEqual(after(m, plan), [[['v', 1, 5]], [['bed', 4, 6]]]);
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  assert.deepEqual(film.tracks[1]!.clips.map((c) => c.id), ['bed']);

  const unsafe = model(
    [['v', 1, 3], ['victim', 3, 5, { link: 'k' }]],
    { role: 'audio', locked: true, clips: [['sound', 8, 9, { link: 'k' }]] },
  );
  assert.deepEqual(planTimeRemap(unsafe, 'v', timeRemap, { ripple: false, overwrite: true }).ops, []);
});

test('a remap plan refuses locked, non-video, missing, and invalid-source clips', () => {
  const locked = model({ locked: true, clips: [['v', 1, 3]] });
  assert.deepEqual(planTimeRemap(locked, 'v', timeRemap, { ripple: true }).ops, []);
  assert.deepEqual(planTimeRemap(locked, 'missing', timeRemap, { ripple: true }).ops, []);
  assert.deepEqual(planTimeRemap(model({ role: 'audio', clips: [['s', 1, 3]] }), 's', timeRemap, { ripple: true }).ops, []);
  assert.deepEqual(planTimeRemap(model([['p', 1, 3, { still: true, sourceMs: Infinity }]]), 'p', timeRemap, { ripple: true }).ops, []);
  for (const source of [
    { inMs: 1000, sourceMs: Number.NaN },
    { inMs: 1000, sourceMs: Number.POSITIVE_INFINITY },
    { inMs: 1000, sourceMs: 1000 },
    { inMs: 1000, sourceMs: 6000, trimToMs: 1000 },
    { inMs: 1000, sourceMs: 6000, trimToMs: Number.NaN },
  ]) {
    const m = model([['v', 1, 3, source]]);
    assert.deepEqual(planTimeRemap(m, 'v', timeRemap, { ripple: true }).ops, []);
    assert.deepEqual(planTimeRemap(m, 'v', null, { ripple: true }).ops, []);
  }
});

test('resetting or disabling a remap restores only ordinary 100% source playback', () => {
  const short = { ...timeRemap, keyframes: [timeRemap.keyframes[0]!, timeRemap.keyframes[1]!] };
  const m = model([['v', 1, 3, {
    timeRemap: short, speedCurve: curve, speed: 2, inMs: 1000, sourceMs: 6000, trimToMs: 5000,
  }]]);
  const reset = planTimeRemap(m, 'v', null, { ripple: false });
  const resetEdits = reset.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  assert.equal(resetEdits.find((edit) => edit.prop === 'timeRemap')?.value, null);
  assert.equal(resetEdits.find((edit) => edit.prop === 'speedCurve')?.value, null);
  assert.equal(resetEdits.find((edit) => edit.prop === 'speed')?.value, null);
  assert.deepEqual(timeOf(m, reset, 'v'), [1, 5]);
  assert.deepEqual(after(m, reset), [[['v', 1, 5]]]);

  const disabled = planTimeRemap(m, 'v', { ...timeRemap, enable: false }, { ripple: false });
  const disabledEdits = disabled.ops.flatMap((op) => op.op === 'props' ? op.edits : []);
  const kept = disabledEdits.find((edit) => edit.prop === 'timeRemap')?.value as ClipTimeRemap;
  assert.equal(kept.enable, false);
  assert.equal(kept.clipId, 'v');
  assert.equal(disabledEdits.find((edit) => edit.prop === 'speedCurve')?.value, null);
  assert.equal(disabledEdits.find((edit) => edit.prop === 'speed')?.value, null);
  assert.deepEqual(disabled.placed.get('v'), { startMs: 1000, endMs: 5000, track: 0 });
  assert.deepEqual(timeOf(m, disabled, 'v'), [1, 5]);
  assert.deepEqual(after(m, disabled), [[['v', 1, 5]]]);
});

/* ── delete ── */

test('a plain delete leaves the gap, on every track', () => {
  const m = model([['a', 0, 2], ['b', 2, 5], ['c', 5, 7]], [['vo', 6, 8]]);
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false })), [[['a', 0, 2], ['c', 5, 7]], [['vo', 6, 8]]]);
});

test('a ripple delete closes the gap on its own track; the other tracks stay (they follow only by linkage)', () => {
  const m = model([['a', 0, 2], ['b', 2, 5], ['c', 5, 7]], [['vo', 6, 8]], { locked: true, clips: [['bed', 5, 9]] });
  const plan = planRemove(m, ['b'], { ripple: true });
  assert.deepEqual(after(m, plan), [[['a', 0, 2], ['c', 2, 4]], [['vo', 6, 8]], [['bed', 5, 9]]]);
  assert.equal(plan.shortMs, 0);
});

test('a ripple delete leaves a clip that starts before the cut where it is: a music bed under it stays', () => {
  const m = model({ role: 'video', clips: [['a', 0, 2], ['b', 2, 5], ['c', 5, 7]] }, { role: 'audio', clips: [['bed', 0, 9]] });
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: true })), [[['a', 0, 2], ['c', 2, 4]], [['bed', 0, 9]]]);
});

test('linked clips are found by their link, and deleted together', () => {
  const m = model([['v', 0, 4, { link: 'v' }], ['w', 4, 6]], [['v-a', 0, 4, { link: 'v' }], ['x', 4, 5]]);
  assert.deepEqual(linkedIds(m, ['v']).sort(), ['v', 'v-a']);
  const out = after(m, planRemove(m, linkedIds(m, ['v']), { ripple: true }));
  assert.deepEqual(out, [[['w', 0, 2]], [['x', 0, 1]]]);
});

test('clips deleted on several tracks at once close up on each of their tracks', () => {
  const m = model([['t1', 0, 1], ['t2', 5, 6], ['t3', 7, 8]], [['a', 0, 2], ['b', 2, 3], ['c', 3, 9]]);
  const out = after(m, planRemove(m, ['b', 't2'], { ripple: true }));
  assert.deepEqual(out, [[['t1', 0, 1], ['t3', 6, 7]], [['a', 0, 2], ['c', 2, 8]]]);
  apart(out);
});

test('deleting the clips of a locked track does nothing to them', () => {
  const m = model({ locked: true, clips: [['a', 0, 2], ['b', 2, 4]] });
  assert.deepEqual(planRemove(m, ['a'], { ripple: true }).ops, []);
});

/* ── gaps ── */

test('a gap is the empty time between clips, or before the first; not after the last', () => {
  const m = model([['a', 1, 2], ['b', 4, 5]]);
  assert.deepEqual(gapAt(m, 0, 0.5 * 1000), { startMs: 0, endMs: 1000 });
  assert.deepEqual(gapAt(m, 0, 3000), { startMs: 2000, endMs: 4000 });
  assert.equal(gapAt(m, 0, 1500), null);
  assert.equal(gapAt(m, 0, 6000), null);
});

test('closing a gap moves what is after it back on its track', () => {
  const m = model([['a', 0, 2], ['b', 4, 5]], [['vo', 4, 6]], { locked: true, clips: [['bed', 4, 9]] });
  const gap = gapAt(m, 0, 3000)!;
  assert.deepEqual(after(m, planCloseGap(m, 0, gap)), [[['a', 0, 2], ['b', 2, 3]], [['vo', 4, 6]], [['bed', 4, 9]]]);
  /* a gap on a locked track stays */
  const locked = model({ locked: true, clips: [['a', 0, 2], ['b', 4, 5]] });
  assert.deepEqual(planCloseGap(locked, 0, gap).ops, []);
});

test('a gap closes whole on its track, however little room another track has', () => {
  /* the gap before the first clip on the top track ends at 4.6 s, where a title below plays on to 5 s and the next
     follows right after it: the top track closes up, the title track has no room and stays */
  const m = model([['top', 4.6, 9.6]], [['title', 0, 5], ['cards', 5, 10]], [['bed', 0, 15]]);
  const gap = gapAt(m, 0, 1000)!;
  assert.deepEqual(gap, { startMs: 0, endMs: 4600 });
  const plan = planCloseGap(m, 0, gap);
  assert.equal(plan.shortMs, 0);
  assert.deepEqual(after(m, plan), [[['top', 0, 5]], [['title', 0, 5], ['cards', 5, 10]], [['bed', 0, 15]]]);
});

test('all the gaps on a track closed at once, on that track', () => {
  const m = model([['t1', 1, 2], ['t2', 4, 5]], [['a', 0, 3], ['b', 3, 6]], [['vo', 4.5, 5]]);
  assert.deepEqual(gapsOf(m, 0), [{ startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 4000 }]);
  const out = after(m, planCloseTrackGaps(m, 0));
  assert.deepEqual(out, [[['t1', 0, 1], ['t2', 1, 2]], [['a', 0, 3], ['b', 3, 6]], [['vo', 4.5, 5]]]);
  assert.deepEqual(planCloseTrackGaps(m, 1).ops, [], 'no gap on the picture track');
});

test('how much source a clip can still show at each edge', () => {
  /* 2–6 s of a 10 s file, at 2 s on the film; a still has no end */
  const m = model([['v', 2, 6, { inMs: 2000, sourceMs: 10_000 }], ['p', 6, 8, { still: true, sourceMs: Infinity }]]);
  assert.equal(sourceLeftMs(m, 'v', 'start'), 2000);
  assert.equal(sourceLeftMs(m, 'v', 'end'), 4000);
  assert.equal(sourceLeftMs(m, 'p', 'end'), Infinity);
  assert.equal(sourceLeftMs(m, 'gone', 'end'), undefined);
});

test('clips moved together to new tracks keep their rows: a new track per track they came from', () => {
  /* a title and a shot dragged above every track; the time the shot leaves stays open */
  const m = model({ role: 'mg', clips: [['t', 1, 3]] }, { role: 'video', clips: [['a', 0, 4], ['b', 4, 8]] });
  const up = planMove(m, { ids: ['t', 'b'], deltaMs: 0, pointerMs: 2000, to: new Map([['t', { insert: 0 }], ['b', { insert: 0 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(m, up), [[['t', 1, 3]], [['b', 4, 8]], [['a', 0, 4]]]);
  /* two clips of one track: one new track for both */
  const two = model({ role: 'mg', clips: [['t1', 0, 1], ['t2', 2, 3]] }, { role: 'video', clips: [['a', 0, 4]] });
  const both = planMove(two, { ids: ['t1', 't2'], deltaMs: 0, pointerMs: 500, to: new Map([['t1', { insert: 0 }], ['t2', { insert: 0 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(two, both), [[['t1', 0, 1], ['t2', 2, 3]], [['a', 0, 4]]]);
  /* and below every track */
  const down = planMove(m, { ids: ['t', 'b'], deltaMs: 0, pointerMs: 2000, to: new Map([['t', { insert: 2 }], ['b', { insert: 2 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(m, down), [[['a', 0, 4]], [['t', 1, 3]], [['b', 4, 8]]]);
});

test('a clip moved away leaves its time open; nothing else moves', () => {
  const m = model([['t1', 0, 1], ['t2', 2, 3]], [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: 0, pointerMs: 3000, to: new Map([['b', 0]]), mode: 'overwrite' })!;
  /* b lands on the title track over t2's time and covers it; c stays at 4 s */
  assert.deepEqual(after(m, plan), [[['t1', 0, 1], ['b', 2, 4]], [['a', 0, 2], ['c', 4, 6]]]);
});

test('a clip put down on taken time stays on that track and lies over it; nothing there is cut', () => {
  const m = model([['img', 0, 1], ['x', 5, 6]], [['v', 0, 10]]);
  const plan = planMove(m, { ids: ['img'], deltaMs: 3000, pointerMs: 3500, to: new Map([['img', 1]]), mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['x', 5, 6]], [['v', 0, 10], ['img', 3, 4]]]);
  assert.deepEqual(plan.placed.get('img'), { startMs: 3000, endMs: 4000, track: 1 });
});

test('a clip put down where the time is free lands on that track', () => {
  const m = model([['img', 0, 1], ['x', 5, 6]], [['v', 0, 2]]);
  const plan = planMove(m, { ids: ['img'], deltaMs: 3000, pointerMs: 3500, to: new Map([['img', 1]]), mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['x', 5, 6]], [['v', 0, 2], ['img', 3, 4]]]);
  /* touching a neighbor is not taking its time */
  const flush = model([['a', 0, 1], ['b', 3, 4]]);
  assert.deepEqual(after(flush, planMove(flush, { ids: ['a'], deltaMs: 2000, pointerMs: 2500, mode: 'place' })!), [[['a', 2, 3], ['b', 3, 4]]]);
});

test('a clip put down over its neighbor on its own track stays there and lies over it', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['a', 1, 3], ['b', 2, 4]]]);
});

test('clips put down together each stay on the track they are over, taken or free', () => {
  /* a picture and its sound: the picture lies over x, the sound lands in free time */
  const m = model([['v', 0, 2, { link: 'v' }], ['x', 5, 9]], [['s', 0, 2, { link: 'v' }], ['y', 10, 12]]);
  const plan = planMove(m, { ids: ['v', 's'], deltaMs: 4000, pointerMs: 5000, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['v', 4, 6], ['x', 5, 9]], [['s', 4, 6], ['y', 10, 12]]]);
});

test('a cross-track landing on taken time overwrites it: no stack, no crossfade (the fade is a same-track thing)', () => {
  /* b dragged from the second track up onto a's time: it stays on the track it was dropped on, a's covered part goes */
  const m = model([['a', 0, 4]], [['b', 5, 9]]);
  assert.equal(putDownMode('move', true, true), 'overwrite');
  const plan = planMove(m, { ids: ['b'], deltaMs: -3000, pointerMs: 7000, to: new Map([['b', 0]]), mode: putDownMode('move', true, true) })!;
  assert.deepEqual(after(m, plan), [[['a', 0, 2], ['b', 2, 6]]]);
  /* the landed clip carries no fade: nothing stacked under it to fade against */
  const film = plan.ops.length ? applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue : filmOf(m);
  assert.equal(film.tracks[0].clips.find((c) => c.id === 'b')?.fade, undefined);
  /* the same-track landing over taken time still stacks and fades; free time, a copy's own track and an insert as before */
  assert.equal(putDownMode('move', false, true), 'place');
  assert.equal(putDownMode('move', true, false), 'place');
  assert.equal(putDownMode('stay', true, true), 'place');
  assert.equal(putDownMode('insert', true, true), 'place');
});

test('⇧ overlapping: a clip put down over its neighbor stays on its track, nothing cut, a hard fade written', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, mode: 'place', overlap: true })!;
  assert.deepEqual(after(m, plan), [[['a', 1, 3], ['b', 2, 4]]]);
  const edits = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : []));
  assert.deepEqual(edits.filter((e) => e.prop === 'fade'), [{ clip: 'a', prop: 'fade', value: [0, 0] }]);
});

test('⇧ audio overlap writes the hard-overlap marker so the runtime does not crossfade it', () => {
  const m = model({ role: 'audio', clips: [['a', 0, 2], ['b', 2, 4]] });
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, mode: 'place', overlap: true })!;
  assert.deepEqual(after(m, plan), [[['a', 1, 3], ['b', 2, 4]]]);
  const edits = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : []));
  assert.deepEqual(edits.filter((e) => e.prop === 'fade'), [{ clip: 'a', prop: 'fade', value: [0, 0] }]);
});

test('a move onto the clip before it stays on the track without a hard-overlap fade', () => {
  const m = model({ role: 'audio', clips: [['a', 0, 2], ['b', 2, 4]] });
  const plan = planMove(m, { ids: ['b'], deltaMs: -300, pointerMs: 1700, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['a', 0, 2], ['b', 1.7, 3.7]]]);
  assert.deepEqual(plan.placed.get('b'), { startMs: 1700, endMs: 3700, track: 0 });
  const edits = plan.ops.flatMap((o) => o.op === 'props' ? o.edits : []);
  assert.deepEqual(edits.filter((e) => e.prop === 'fade'), [], 'the runtime derives the fade from the bare overlap');
});

test('a stack exactly ten seconds long is left where it was let go', () => {
  const m = model([['a', 0, 30], ['b', 40, 50]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -30_000, pointerMs: 20_000, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['a', 0, 30], ['b', 10, 20]]]);
  assert.equal(plan.landMs, 10_000, 'the cap includes itself: ten seconds is not clamped');
});

test('a stack over ten seconds moves the landing right, by the least that brings it to ten', () => {
  const m = model([['a', 0, 30], ['b', 40, 50.001]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -29_999, pointerMs: 20_000, mode: 'place' })!;
  assert.equal(plan.landMs, 20_000, '1000.1 ms more overlap than the cap: the landing moves 999.9 ms right');
  assert.deepEqual(after(m, plan), [[['a', 0, 30], ['b', 20, 30.001]]]);
});

test('a clip dropped far inside a long one lands so the stack is ten seconds; its length and track stay', () => {
  const m = model([['a', 0, 40], ['b', 50, 90]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -50_000, pointerMs: 20_000, mode: 'place' })!;
  assert.equal(plan.landMs, 30_000);
  assert.deepEqual(plan.placed.get('b'), { startMs: 30_000, endMs: 70_000, track: 0 });
  assert.deepEqual(after(m, plan), [[['a', 0, 40], ['b', 30, 70]]]);
});

test('a group held to the cap keeps its shape: the whole group moves by the least one of them needs', () => {
  const m = model([['a', 0, 40], ['b', 50, 75], ['c', 75, 85]]);
  const plan = planMove(m, { ids: ['b', 'c'], deltaMs: -50_000, pointerMs: 55_000, mode: 'place' })!;
  assert.equal(plan.landMs, 30_000, 'b sits 25 s inside a: the group moves 30 s right, both keeping their places');
  assert.deepEqual(after(m, plan), [[['a', 0, 40], ['b', 30, 55], ['c', 55, 65]]]);
});

test('a move onto taken time stacks whatever is in hand; only hard writes the marker', () => {
  const audio = model({ role: 'audio', clips: [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]] });
  const plan = planMove(audio, { ids: ['b', 'c'], deltaMs: -300, pointerMs: 1700, mode: 'place' })!;
  assert.deepEqual(after(audio, plan), [[['a', 0, 2], ['b', 1.7, 3.7], ['c', 3.7, 5.7]]]);
  const edits = plan.ops.flatMap((o) => o.op === 'props' ? o.edits : []);
  assert.deepEqual(edits.filter((e) => e.prop === 'fade'), [], 'a bare stack fades by the runtime, so nothing is written');
  const marked = planMove(audio, { ids: ['b', 'c'], deltaMs: -300, pointerMs: 1700, mode: 'place', hard: true })!;
  const marks = marked.ops.flatMap((o) => o.op === 'props' ? o.edits : []).filter((e) => e.prop === 'fade');
  assert.deepEqual(marks, [{ clip: 'b', prop: 'fade', value: [0, 0] }], 'the clip lying over another writes the hard stack');
  assert.ok(planMove(audio, { ids: ['b'], deltaMs: -300, pointerMs: 1700, mode: 'insert' }), 'an insert is still a push');
});

test('⇧ overlapping on the main track with the magnet: it lies over, nothing is pushed in', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, mode: 'place', magnet: true, overlap: true })!;
  assert.deepEqual(after(m, plan), [[['a', 1, 3], ['b', 2, 4]]]);
});

test('⇧ trimming grows an edge into its neighbor; without it the neighbor holds', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  assert.equal(planEdges(m, [{ id: 'a', kind: 'end' }], 1000).deltaMs, 0);
  const over = planEdges(m, [{ id: 'a', kind: 'end' }], 1000, { magnet: false, linkage: false, overlap: true });
  assert.equal(over.deltaMs, 1000);
  assert.deepEqual(after(m, over), [[['a', 0, 3], ['b', 2, 4]]]);
  const edits = over.ops.flatMap((o) => (o.op === 'props' ? o.edits : []));
  assert.deepEqual(edits.filter((e) => e.prop === 'fade'), [{ clip: 'a', prop: 'fade', value: [0, 0] }]);
});

/* ── insert and overwrite ── */

test('an insert goes before or after the clip under the hand, in a gap where it is put, past the end flush', () => {
  const m = model([['a', 0, 4], ['b', 6, 8]], []);
  assert.equal(insertPointOn(m, 0, 1000, 1000), 0);
  assert.equal(insertPointOn(m, 0, 3000, 3000), 4000);
  assert.equal(insertPointOn(m, 0, 5000, 4500), 4500);
  assert.equal(insertPointOn(m, 0, 5000, 3500), 4000, 'kept inside the gap');
  assert.equal(insertPointOn(m, 0, 12_000, 12_000), 8000);
  assert.equal(insertPointOn(m, 1, 4233, 4233), 0, 'the first clip on an empty track starts at 0');
});

test('insert pushes what comes after on, cutting a clip the point falls inside, on the track it goes in on', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 1, 3], ['vo2', 5, 6]], { locked: true, clips: [['bed', 5, 9]] });
  const plan = planRoom(m, [{ track: 0, startMs: 2000, endMs: 3000 }], { mode: 'insert' });
  const out = after(m, plan);
  /* a is cut at 2 s: its rest a-b goes on with b, a second later */
  assert.deepEqual(out[0], [['a', 0, 2], ['a-b', 3, 5], ['b', 5, 7]]);
  /* another track stays as it is */
  assert.deepEqual(out[1], [['vo', 1, 3], ['vo2', 5, 6]]);
  assert.deepEqual(out[2], [['bed', 5, 9]]);
  assert.deepEqual(timeOf(m, plan, 'a-b'), [2, 4], 'the rest plays on from where the cut was');
});

test('overwrite takes the time off a track: trims, removes, cuts what spans it, leaves no slivers', () => {
  const m = model([['a', 0, 3], ['b', 3, 4], ['c', 4, 9]]);
  const out = after(m, planRoom(m, [{ track: 0, startMs: 2000, endMs: 5000 }], { mode: 'overwrite' }));
  assert.deepEqual(out, [[['a', 0, 2], ['c', 5, 9]]]);
  const span = model([['a', 0, 10]]);
  const plan = planRoom(span, [{ track: 0, startMs: 2000, endMs: 3000 }], { mode: 'overwrite' });
  assert.deepEqual(after(span, plan), [[['a', 0, 2], ['a-b', 3, 10]]]);
  assert.deepEqual(timeOf(span, plan, 'a-b'), [3, 10]);
  /* 10 ms left of a clip is not a shot */
  const sliver = model([['a', 0, 2.01]]);
  assert.deepEqual(after(sliver, planRoom(sliver, [{ track: 0, startMs: 0, endMs: 2000 }], { mode: 'overwrite' })), [], 'the track went with it');
});

test('room is never made on a locked track', () => {
  const m = model({ locked: true, clips: [['a', 0, 3]] });
  assert.deepEqual(planRoom(m, [{ track: 0, startMs: 1000, endMs: 2000 }], { mode: 'overwrite' }).ops, []);
  assert.deepEqual(planRoom(m, [{ track: 0, startMs: 1000, endMs: 2000 }], { mode: 'insert' }).ops, []);
});

/* ── moving ── */

test('an overwrite also cuts the sound linked to what it covers, on its own track, and nothing else there', () => {
  const m = model(
    [['v', 0, 6, { link: 'v' }]],
    [['s', 0, 6, { link: 'v' }], ['bed', 7, 9]],
    { locked: true, clips: [['vo', 0, 6, { link: 'v' }]] },
  );
  const plan = planRoom(m, [{ track: 0, startMs: 2000, endMs: 4000 }], { mode: 'overwrite' });
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  const shown = film.tracks.map((t) => t.clips.map((c) => [c.id, r3(c.at ?? 0), c.attrs?.['data-link'] ?? null]).sort((a, b) => Number(a[1]) - Number(b[1])));
  /* both cut in two; the right halves linked to each other, not to the left ones; the locked track untouched */
  assert.deepEqual(shown, [
    [['v', 0, 'v'], ['v-b', 4, 'v-b']],
    [['s', 0, 'v'], ['s-b', 4, 'v-b'], ['bed', 7, null]],
    [['vo', 0, 'v']],
  ]);
  /* a sound not linked keeps its time */
  const free = model([['v', 0, 6]], [['s', 0, 6]]);
  assert.deepEqual(after(free, planRoom(free, [{ track: 0, startMs: 2000, endMs: 4000 }], { mode: 'overwrite' })), [[['v', 0, 2], ['v-b', 4, 6]], [['s', 0, 6]]]);
});

test('a half cut alone by an insert is linked to nothing', () => {
  const m = model([['v', 0, 6, { link: 'v' }]], [['s', 0, 2, { link: 'v' }]]);
  const plan = planRoom(m, [{ track: 0, startMs: 3000, endMs: 4000 }], { mode: 'insert' });
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  assert.deepEqual(film.tracks[0]!.clips.map((c) => [c.id, c.attrs?.['data-link'] ?? null]), [['v', 'v'], ['v-b', null]]);
});

test('a move in overwrite mode over a picture cuts its linked sound too', () => {
  const m = model([['a', 0, 2], ['v', 4, 8, { link: 'v' }]], [['s', 4, 8, { link: 'v' }]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 4000, pointerMs: 5000, mode: 'overwrite' })!;
  assert.deepEqual(after(m, plan), [[['a', 4, 6], ['v', 6, 8]], [['s', 6, 8]]]);
});

test('a move in overwrite mode lands where it was let go and cuts what is under it', () => {
  const m = model([['a', 0, 2]], [['x', 0, 5]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, to: new Map([['a', 1]]), mode: 'overwrite' })!;
  const out = after(m, plan);
  assert.deepEqual(out, [[['a', 1, 3], ['x', 0, 1], ['x-b', 3, 5]]].map((t) => t.sort((p, q) => p[1] - q[1])));
  apart(out);
});

test('a move in insert mode reorders: lifted out, the gap closes, in before or after the clip under the hand', () => {
  const m = model([['a', 0, 2], ['b', 2, 4], ['c', 4, 6]]);
  /* a grabbed in its middle (1 s) and let go over the second half of b (3.5 s) */
  const plan = planMove(m, { ids: ['a'], deltaMs: 2500, pointerMs: 3500, mode: 'insert' })!;
  assert.deepEqual(after(m, plan), [[['b', 0, 2], ['a', 2, 4], ['c', 4, 6]]]);
  /* over the first half of b: back where it was, nothing to write */
  const none = planMove(m, { ids: ['a'], deltaMs: 1500, pointerMs: 2500, mode: 'insert' })!;
  assert.deepEqual(none.ops, []);
});

test('an insert move takes its linked sound along and keeps the other tracks in sync', () => {
  const m = model(
    [['v1', 0, 2, { link: 'v1' }], ['v2', 2, 4]],
    [['a1', 0, 2, { link: 'v1' }], ['vo', 2.5, 3.5]],
  );
  /* v1 with its sound, moved after v2 */
  const plan = planMove(m, { ids: ['v1', 'a1'], deltaMs: 2000, pointerMs: 3500, mode: 'insert' })!;
  const out = after(m, plan);
  assert.deepEqual(out, [[['v2', 0, 2], ['v1', 2, 4]], [['vo', 0.5, 1.5], ['a1', 2, 4]]]);
  apart(out);
});

test('a move onto a locked track, or off one, is refused', () => {
  const m = model([['a', 0, 2]], { locked: true, clips: [['x', 4, 5]] });
  assert.equal(planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 0, to: new Map([['a', 1]]), mode: 'overwrite' }), null);
  assert.equal(planMove(m, { ids: ['x'], deltaMs: 1000, pointerMs: 4000, mode: 'overwrite' }), null);
});

test('a move to a new track opens it; an insert move still closes the gap it leaves', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, to: new Map([['a', { insert: 0 }]]), mode: 'insert' })!;
  assert.deepEqual(after(m, plan), [[['a', 0, 2]], [['b', 0, 2]]]);
});

/* ── trims, rolls, slips, slides ── */

test('a trim moves the same edge of linked clips, and stops at the first neighbor in the way', () => {
  const m = model([['v', 0, 4, { link: 'l' }], ['w', 5, 6]], [['s', 0, 4, { link: 'l' }], ['t', 4.5, 6]]);
  const plan = planEdges(m, [{ id: 'v', kind: 'end' }, { id: 's', kind: 'end' }], 2000);
  assert.equal(plan.deltaMs, 500, 't starts half a second after s ends');
  assert.deepEqual(after(m, plan), [[['v', 0, 4.5], ['w', 5, 6]], [['s', 0, 4.5], ['t', 4.5, 6]]]);
});

test('a trim stops at the end of its source and at the shortest clip', () => {
  const m = model([['v', 0, 4, { inMs: 1000, sourceMs: 6000 }]]);
  assert.equal(planEdges(m, [{ id: 'v', kind: 'end' }], 5000).deltaMs, 1000);
  assert.equal(planEdges(m, [{ id: 'v', kind: 'start' }], -5000).deltaMs, 0, 'nothing before 0 on the film');
  const later = model([['v', 3, 7, { inMs: 1000, sourceMs: 6000 }]]);
  assert.equal(planEdges(later, [{ id: 'v', kind: 'start' }], -5000).deltaMs, -1000, 'the head goes back to the source start');
  assert.equal(planEdges(m, [{ id: 'v', kind: 'end' }], -9000).deltaMs, -3900);
});

test('a slip changes what a clip shows, not where or how long, inside its source', () => {
  const m = model([['v', 2, 4, { inMs: 3000, sourceMs: 6000 }]]);
  const plan = planEdges(m, [{ id: 'v', kind: 'slip' }], 1000);
  assert.deepEqual(after(m, plan), [[['v', 2, 4]]]);
  assert.deepEqual(timeOf(m, plan, 'v'), [2, 4], 'dragged right: earlier frames');
  assert.equal(planEdges(m, [{ id: 'v', kind: 'slip' }], -5000).deltaMs, -1000, 'up to the end of the file');
  const still = model([['p', 0, 3, { still: true, sourceMs: Infinity }]]);
  assert.deepEqual(planEdges(still, [{ id: 'p', kind: 'slip' }], 1000).ops, []);
});

test('a curved slip measures a later source window from its end and keeps the integrated film length', () => {
  const c = curvedClip();
  const m = model([['curve', 0, c.endMs / 1000, { speedCurve: curve, inMs: 1000, sourceMs: 5000, trimToMs: 4000 }]]);
  const total = curveDuration(curve, 3);
  const local = 3 - curveSourceAtTime(curve, 3, total - 0.2);
  const plan = planEdges(m, [{ id: 'curve', kind: 'slip' }], -200);
  assert.deepEqual(timeOf(m, plan, 'curve'), [r3(1 + local), r3(4 + local)]);
  const written = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : [])).find((e) => e.prop === 'speedCurve')?.value;
  assert.ok(Array.isArray(written));
  assert.ok(Math.abs(curveDuration(written, 3) * 1000 - c.endMs) < 1);
});

/* ── ripple trims ── */

test('a ripple trim of the tail moves what follows on its own track alone', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 5, 6]], { locked: true, clips: [['bed', 4, 9]] });
  const plan = planRippleTrim(m, ['a'], 'end', -1000);
  assert.equal(plan.deltaMs, -1000);
  assert.deepEqual(after(m, plan), [[['a', 0, 3], ['b', 3, 5]], [['vo', 5, 6]], [['bed', 4, 9]]]);
  const longer = planRippleTrim(m, ['a'], 'end', 1500);
  assert.deepEqual(after(m, longer), [[['a', 0, 5.5], ['b', 5.5, 7.5]], [['vo', 5, 6]], [['bed', 4, 9]]]);
});

test('a ripple trim of the head keeps the clip where it starts', () => {
  const m = model([['a', 1, 5, { inMs: 2000 }], ['b', 5, 6]]);
  const plan = planRippleTrim(m, ['a'], 'start', 1000);
  assert.deepEqual(after(m, plan), [[['a', 1, 4], ['b', 4, 5]]]);
  assert.deepEqual(timeOf(m, plan, 'a'), [3, 6]);
  /* pulled out: as far as the source goes */
  assert.equal(planRippleTrim(m, ['a'], 'start', -5000).deltaMs, -2000);
});

test('Q and W trim to the playhead and close up', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 4, 5]]);
  assert.deepEqual(after(m, planRippleTrimTo(m, ['a'], 'start', 1000)!), [[['a', 0, 3], ['b', 3, 5]], [['vo', 4, 5]]]);
  assert.deepEqual(after(m, planRippleTrimTo(m, ['a'], 'end', 1000)!), [[['a', 0, 1], ['b', 1, 3]], [['vo', 4, 5]]]);
  assert.equal(planRippleTrimTo(m, ['a'], 'end', 5000), null, 'the playhead is not over it');
});

/* ── speed ── */

test('slower with a ripple pushes what follows on its track; without, it says how slow it can go', () => {
  const m = model([['a', 0, 2], ['b', 3, 4]], [['vo', 3, 4]]);
  const pushed = planSpeed(m, ['a'], 0.5, { ripple: true });
  assert.deepEqual(after(m, pushed), [[['a', 0, 4], ['b', 5, 6]], [['vo', 3, 4]]]);
  const held = planSpeed(m, ['a'], 0.5, { ripple: false });
  assert.deepEqual(held.ops, []);
  assert.equal(held.slowest, 0.67);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.8, { ripple: false })), [[['a', 0, 2.5], ['b', 3, 4]], [['vo', 3, 4]]]);
});

test('a speed set from the start edge keeps each clip\'s end, back to the clip before; rippling, the start stays', () => {
  const m = model([['p', 0, 1], ['a', 2, 4], ['b', 4, 5]], [['vo', 4, 5]]);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 2, { ripple: false, edge: 'start' })), [[['p', 0, 1], ['a', 3, 4], ['b', 4, 5]], [['vo', 4, 5]]]);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.8, { ripple: false, edge: 'start' })), [[['p', 0, 1], ['a', 1.5, 4], ['b', 4, 5]], [['vo', 4, 5]]]);
  /* 1 s free before it: no slower than 2 s of source over 3 s */
  const held = planSpeed(m, ['a'], 0.5, { ripple: false, edge: 'start' });
  assert.deepEqual([held.ops, held.slowest], [[], 0.67]);
  /* the first clip on its track goes back to the film's start, no further */
  assert.equal(planSpeed(model([['a', 1, 2]]), ['a'], 0.25, { ripple: false, edge: 'start' }).slowest, 0.5);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.5, { ripple: true, edge: 'start' })), [[['p', 0, 1], ['a', 2, 6], ['b', 6, 7]], [['vo', 4, 5]]]);
});

test('how slow clips can go without the magnet: the clips linked to it counted, as planSpeed refuses', () => {
  /* a video free for 2 s after it, its sound (linked) with another sound right after it */
  const m = model([['v', 0, 2, { link: 'k' }], ['w', 4, 5]], [['s', 0, 2, { link: 'k' }], ['x', 2, 3]]);
  assert.equal(slowestSpeed(m, ['v']), 0.5, 'the video alone: 2 s of source over 4 s');
  assert.equal(slowestSpeed(m, ['v', 's']), 1, 'its sound can get no longer');
  assert.equal(planSpeed(m, ['v', 's'], 0.5, { ripple: false }).slowest, slowestSpeed(m, ['v', 's']));
  assert.ok(planSpeed(m, ['v', 's'], slowestSpeed(m, ['v', 's']), { ripple: false }).slowest == null);
  /* nothing after them: no limit */
  assert.equal(slowestSpeed(model([['a', 0, 2]]), ['a']), 0);
  /* 2 s of source over 3 s, up to the hundredth */
  assert.equal(slowestSpeed(model([['a', 0, 2], ['b', 3, 4]]), ['a']), 0.67);
});

test('linked clips get the speed together', () => {
  const m = model([['v', 0, 2, { link: 'v' }]], [['s', 0, 2, { link: 'v' }], ['x', 3, 4]]);
  const out = after(m, planSpeed(m, ['v', 's'], 2, { ripple: true }));
  assert.deepEqual(out, [[['v', 0, 1]], [['s', 0, 1], ['x', 2, 3]]]);
});

/* ── links ── */

test('link and unlink write data-link, and nothing else', () => {
  const m = model([['v', 0, 2]], [['s', 0, 2], ['t', 2, 3, { link: 'v' }]]);
  const link = planLink(m, ['v', 's']);
  const film = applyOps(filmOf(m) as never, link as never) as unknown as FilmValue;
  assert.deepEqual(film.tracks.flatMap((t) => t.clips).map((c) => c.attrs?.['data-link'] ?? null), ['v-2', 'v-2', 'v'], 'v is taken: a fresh one');
  const linked = model([['v', 0, 2, { link: 'k' }]], [['s', 0, 2, { link: 'k' }]]);
  const unlink = applyOps(filmOf(linked) as never, planUnlink(linked, ['v']) as never) as unknown as FilmValue;
  assert.deepEqual(unlink.tracks.flatMap((t) => t.clips).map((c) => c.attrs ?? null), [null, null], 'the one left alone goes too');
  assert.equal(freshLink(linked, 'k'), 'k-2');
  assert.deepEqual(planLink(m, ['v']), []);
});

/* ── where a detached sound goes ── */

test('a detached sound goes on the nearest audio track (a bare overlap on it is legal), else on a new one under the sound tracks', () => {
  const m = model(
    { role: 'video', clips: [['v', 0, 4]] },
    { role: 'audio', clips: [['vo', 1, 2]] },
    { role: 'audio', clips: [['bed', 5, 9]] },
  );
  /* §7.6：重叠不再另开轨——进 vo 的轨（A1），运行时按自动交叉淡化接管 */
  assert.equal(soundTrackFor(m, { startMs: 0, endMs: 4000 }, 0), 1);
  const full = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'audio', clips: [['vo', 1, 2]] });
  assert.deepEqual(soundTrackFor(full, { startMs: 0, endMs: 4000 }, 0), 1);
  const none = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'mg', clips: [['t', 0, 4]] });
  assert.deepEqual(soundTrackFor(none, { startMs: 0, endMs: 4000 }, 0), { insert: 2 });
  const locked = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'audio', locked: true, clips: [] });
  assert.deepEqual(soundTrackFor(locked, { startMs: 0, endMs: 4000 }, 0), { insert: 2 });
});

test('sounds detached together: each joins the nearest audio track (overlaps are legal), each linked to its video', () => {
  /* two videos playing together and one after them; one sound track, busy over the first two */
  const m = model(
    { role: 'video', clips: [['a', 0, 4], ['c', 5, 8]] },
    { role: 'video', clips: [['b', 1, 3]] },
    { role: 'audio', clips: [['vo', 0, 4]] },
  );
  const film = filmOf(m);
  const ops = planDetachAudio(m, film.tracks.slice(0, 2).flatMap((t) => t.clips) as never);
  const out = applyOps(structuredClone(film) as never, ops as never) as unknown as FilmValue;
  const sounds = out.tracks.map((t) => t.clips.filter((c) => (c as { sound?: true }).sound));
  /* §7.6：不再为重叠新建 A2——三条分离音频都进 vo 的轨（b 与 a 同刻重叠，运行时自动交叉淡化） */
  assert.deepEqual(sounds.map((t) => t.map((c) => [c.src, c.at ?? 0])), [[], [], [['a.mp4', 0], ['b.mp4', 1], ['c.mp4', 5]]]);
  const clips = out.tracks.flatMap((t) => t.clips);
  for (const id of ['a', 'b', 'c']) {
    const video = clips.find((c) => c.id === id)!;
    const sound = clips.find((c) => (c as { sound?: true }).sound && c.src === `${id}.mp4`)!;
    assert.equal((video as { volume?: number }).volume, 0, `${id} is silent`);
    assert.equal(video.attrs?.['data-link'], id, `${id} has its own link`);
    assert.equal(sound.attrs?.['data-link'], id, `${id}'s sound is linked to it`);
    assert.deepEqual(sound.time, video.time, `${id}'s sound plays the same seconds`);
  }
  /* a video linked already keeps its link; a video not on the timeline is left alone */
  const linked = model({ role: 'video', clips: [['v', 0, 2, { link: 'k' }]] }, { role: 'audio', clips: [['s', 0, 2, { link: 'k' }]] });
  const kept = planDetachAudio(linked, [...filmOf(linked).tracks[0]!.clips, { id: 'gone', src: 'gone.mp4' }] as never);
  assert.deepEqual(kept[0], { op: 'props', edits: [{ clip: 'v', prop: 'volume', value: 0 }, { clip: 'v', prop: 'link', value: 'k' }] });
  assert.equal(kept.length, 2);
  assert.deepEqual(planDetachAudio(linked, [{ id: 'gone', src: 'gone.mp4' }]), []);
});

/* ── the model from the timeline ── */

test('the model joins a track spread over rows and leaves out drops not written yet', () => {
  const block = (id: string, s: number, e: number, more: object = {}) => ({
    id: `${id}@${s}`, title: id, kind: 'video' as const, startMs: s, endMs: e, clipId: id, loc: `film.html#0.0`,
    anchor: { move: 'at' as const, resize: 'end' as const, trimFrom: 1.5, parentStartMs: 0 }, sourceDurMs: 9000, ...more,
  });
  const rows: TimelineTrack[] = [
    { lane: 'doc-0', role: 'video', index: 1, name: null, kind: 'visual', docIndex: 0, blocks: [block('a', 0, 2000)] },
    { lane: 'doc-0#2', role: 'video', index: 2, name: null, kind: 'visual', docIndex: 0, blocks: [block('b', 1000, 3000, { speed: 2 })] },
    { lane: 'pending', role: 'video', index: 0, name: null, kind: 'visual', blocks: [{ id: 'p', title: 'p', kind: 'video', startMs: 0, endMs: 1 }] },
    { lane: 'doc-1', role: 'audio', index: 1, name: null, kind: 'audio', docIndex: 1, locked: true, blocks: [] },
  ];
  const m = editModelOf(rows, new Map([['a', 'L']]));
  assert.deepEqual(m.map((t) => [t.index, t.locked ?? false, t.clips.map((c) => c.id)]), [[0, false, ['a', 'b']], [1, true, []]]);
  assert.deepEqual(m[0]!.clips.map((c) => [c.inMs, c.speed, c.sourceMs, c.link ?? null]), [[1500, 1, 9000, 'L'], [1500, 2, 9000, null]]);
});

/* ── the main track: magnet and linkage ── */

const ON = { magnet: true, linkage: true };
/** A title track, the main track (the lowest picture track), a music bed and a sound effect. */
const filmWithMain = () => model(
  { role: 'mg', clips: [['title', 5, 7], ['logo', 9, 10]] },
  { role: 'video', clips: [['a', 0, 4], ['b', 4, 8], ['c', 8, 12]] },
  { role: 'audio', clips: [['bed', 0, 12]] },
  { role: 'audio', clips: [['sfx', 5, 6]] },
);

test('the main track is the lowest picture track; what rides on it starts over one of its clips', () => {
  const m = filmWithMain();
  assert.equal(mainTrackOf(m), 1);
  const main = m[1]!;
  assert.equal(hostOf(main, { startMs: 5000 })?.id, 'b');
  assert.ok(ridesOn(main, { startMs: 5000, endMs: 7000 }), 'a title over b');
  assert.ok(!ridesOn(main, { startMs: 0, endMs: 12_000 }), 'a music bed under several shots stays put');
  assert.equal(hostOf(main, { startMs: 12_500 }), null, 'past the end of the main track nothing rides');
});

test('with the magnet a delete on the main track closes up; with linkage the pictures riding on it go too, a sound stays', () => {
  const m = filmWithMain();
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, ...ON })), [
    [['logo', 5, 6]],
    [['a', 0, 4], ['c', 4, 8]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
  /* without linkage the main track closes up and the rest stays */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, magnet: true, linkage: false })), [
    [['title', 5, 7], ['logo', 9, 10]],
    [['a', 0, 4], ['c', 4, 8]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
  /* without the magnet a gap is left; linkage still takes the title riding on b */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, magnet: false, linkage: true })), [
    [['logo', 9, 10]],
    [['a', 0, 4], ['c', 8, 12]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
});

test('a caption track\'s cues are clips: they ride on the main track, go with their shot, never leave caption tracks', () => {
  const m = model(
    { role: 'mg', clips: [['on-b', 5, 6.5, { cue: true, still: true }], ['long', 0, 12, { cue: true, still: true }]] },
    { role: 'video', clips: [['a', 0, 4], ['b', 4, 8], ['c', 8, 12]] },
  ).map((t, i) => (i === 0 ? { ...t, captions: true } : t));
  /* b deleted, the main track closing up: the cue over b goes with it, the long one stays */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, ...ON })), [[['long', 0, 12]], [['a', 0, 4], ['c', 4, 8]]]);
  /* a cue moves along its caption track, and never onto another kind of track (nor a clip onto a caption track) */
  assert.ok(planMove(m, { ids: ['on-b'], deltaMs: 2000, pointerMs: 7000, mode: 'place' }));
  assert.equal(planMove(m, { ids: ['on-b'], deltaMs: 0, pointerMs: 5000, mode: 'place', to: new Map([['on-b', 1]]) }), null);
  assert.equal(planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, mode: 'place', to: new Map([['a', 0]]) }), null);
  /* put over another cue, it stays there (its file cuts the other short): no track opens */
  const over = planMove(m, { ids: ['on-b'], deltaMs: -5000, pointerMs: 500, mode: 'place' })!;
  assert.ok(!over.ops.some((op) => op.op === 'props' && op.edits.some((e) => e.prop === 'track')));
});

test('a clip past the end of the main track rides on nothing: deleting the last shot leaves it be', () => {
  /* the bug behind removing the main track on 10-18: a leftover fragment on V1 dragged what came after it along */
  const m = model({ role: 'mg', clips: [['late', 3, 5]] }, { role: 'video', clips: [['frag', 0, 1]] });
  assert.deepEqual(after(m, planRemove(m, ['frag'], { ripple: false, ...ON })), [[['late', 3, 5]]]);
});

test('with the magnet a move along the main track reorders it; what rides on its clips goes with them', () => {
  const m = filmWithMain();
  /* c grabbed in its middle and let go over the first half of a */
  const plan = planMove(m, { ids: ['c'], deltaMs: -9000, pointerMs: 1000, mode: 'place', ...ON })!;
  assert.deepEqual(after(m, plan), [
    [['logo', 1, 2], ['title', 9, 11]],
    [['c', 0, 4], ['a', 4, 8], ['b', 8, 12]],
    [['bed', 0, 12]],
    [['sfx', 9, 10]],
  ]);
});

test('with the magnet a clip put on the main track goes in between; one taken off it closes up after it', () => {
  const m = model({ role: 'video', clips: [['ov', 20, 22]] }, { role: 'video', clips: [['a', 0, 4], ['b', 4, 8]] });
  /* the overlay onto the main track over the first half of b: in before b */
  const into = planMove(m, { ids: ['ov'], deltaMs: -15_000, pointerMs: 5000, to: new Map([['ov', 1]]), mode: 'place', ...ON })!;
  assert.deepEqual(after(m, into), [[['a', 0, 4], ['ov', 4, 6], ['b', 6, 10]]]);
  /* a taken up to the top track: the main track closes up behind it */
  const off = planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, to: new Map([['a', 0]]), mode: 'place', ...ON })!;
  assert.deepEqual(after(m, off), [[['a', 0, 4], ['ov', 20, 22]], [['b', 0, 4]]]);
});

test('with linkage a ripple trim and a new speed on the main track keep what rides on its footage', () => {
  const m = filmWithMain();
  assert.deepEqual(after(m, planRippleTrim(m, ['a'], 'end', -1000, ON)), [
    [['title', 4, 6], ['logo', 8, 9]],
    [['a', 0, 3], ['b', 3, 7], ['c', 7, 11]],
    [['bed', 0, 12]],
    [['sfx', 4, 5]],
  ]);
  /* b twice as fast: the title a second into b goes half a second into it, c and its logo come 2 s earlier */
  assert.deepEqual(after(m, planSpeed(m, ['b'], 2, { ripple: true, ...ON })), [
    [['title', 4.5, 6.5], ['logo', 7, 8]],
    [['a', 0, 4], ['b', 4, 6], ['c', 6, 10]],
    [['bed', 0, 12]],
    [['sfx', 4.5, 5.5]],
  ]);
});

test('a clip linkage carries into another on its track goes to a free track nearby', () => {
  /* n crosses two cuts (it rides on nothing) and stays; r rides on c and lands on it once b is gone */
  const m = model({ role: 'mg', clips: [['n', 1.5, 4.5], ['r', 5.2, 5.8]] }, { role: 'video', clips: [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]] });
  const out = after(m, planRemove(m, ['b'], { ripple: false, ...ON }));
  assert.deepEqual(out, [[['r', 3.2, 3.8]], [['n', 1.5, 4.5]], [['a', 0, 2], ['c', 2, 4]]]);
  apart(out);
});

test('turning the magnet on closes up the main track, what rides on it along', () => {
  const m = model({ role: 'mg', clips: [['t', 4.5, 5]] }, { role: 'video', clips: [['a', 1, 2], ['b', 4, 5]] });
  assert.deepEqual(after(m, planCloseMainGaps(m, ON)), [[['t', 1.5, 2]], [['a', 0, 1], ['b', 1, 2]]]);
});

/* ── every plan keeps the film whole ── */

test('no plan makes two clips on a track overlap', () => {
  const m = model(
    [['a', 0, 3], ['b', 3, 5], ['c', 6, 9]],
    [['d', 1, 4], ['e', 4.5, 7]],
    [['f', 0, 9]],
  );
  const plans: (EditPlan | null)[] = [
    planRemove(m, ['b'], { ripple: true }),
    planRemove(m, ['d', 'b'], { ripple: true }),
    planRoom(m, [{ track: 1, startMs: 2000, endMs: 5000 }], { mode: 'insert' }),
    planRoom(m, [{ track: 2, startMs: 2000, endMs: 5000 }], { mode: 'overwrite' }),
    planMove(m, { ids: ['e'], deltaMs: -3000, pointerMs: 2000, to: new Map([['e', 0]]), mode: 'overwrite' }),
    planMove(m, { ids: ['c'], deltaMs: -5000, pointerMs: 1000, mode: 'insert' }),
    planMove(m, { ids: ['a'], deltaMs: 4000, pointerMs: 5000, to: new Map([['a', 1]]), mode: 'insert' }),
    planRippleTrim(m, ['b'], 'end', 3000),
    planEdges(m, [{ id: 'b', kind: 'end' }, { id: 'c', kind: 'start' }], 2000),
    planSpeed(m, ['d'], 0.25, { ripple: true }),
  ];
  for (const plan of plans) apart(after(m, plan!));
});

test('a stretch cut out of the film: what is in it goes, what crosses it is trimmed or cut in two, all after it closes up', () => {
  const m = model([['a', 0, 4], ['b', 4, 8]], [['vo', 1, 6]], [['late', 7, 9]], { locked: true, clips: [['kept', 2, 5]] });
  assert.deepEqual(after(m, planCutRange(m, { startMs: 2000, endMs: 3000 })), [
    [['a', 0, 2], ['a-b', 2, 3], ['b', 3, 7]],
    [['vo', 1, 2], ['vo-b', 2, 5]],
    [['late', 6, 8]],
    [['kept', 2, 5]],
  ]);
  /* a clip wholly inside goes */
  const n = model([['x', 0, 2], ['y', 2, 3], ['z', 3, 5]]);
  assert.deepEqual(after(n, planCutRange(n, { startMs: 2000, endMs: 3000 })), [[['x', 0, 2], ['z', 2, 4]]]);
});

/* ── swap (⌃⌥ drag) ── */

test('two clips of one track trade places, each keeping its length and its source', () => {
  const m = model([['a', 0, 2], ['b', 2, 5, { inMs: 1000 }]]);
  const plan = planSwap(m, 'a', 'b')!;
  assert.deepEqual(after(m, plan), [[['b', 0, 3], ['a', 2, 4]]]);
  assert.equal(plan.landMs, 2000);
  /* b still shows the same part of its file, from 1 s in */
  assert.deepEqual(timeOf(m, plan, 'b'), [1, 4]);
});

test('a longer clip traded with a shorter neighbour lies over it, marked as an overlap so it does not fade', () => {
  const m = model([['a', 0, 1], ['b', 1, 4]]);
  const plan = planSwap(m, 'a', 'b')!;
  assert.deepEqual(after(m, plan), [[['b', 0, 3], ['a', 1, 2]]]);
  const edits = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : [])).filter((e) => e.prop === 'fade');
  assert.deepEqual(edits.map((e) => [e.clip, e.prop, e.value]), [['a', 'fade', [0, 0]], ['b', 'fade', [0, 0]]]);
});

test('clips on different tracks trade places, each onto the other’s track', () => {
  const m = model([['a', 0, 2]], [['b', 3, 5]]);
  const plan = planSwap(m, 'a', 'b')!;
  assert.deepEqual(after(m, plan), [[['b', 0, 2]], [['a', 3, 5]]]);
});

test('a cross-track swap also disables automatic fades with a destination-track neighbour', () => {
  const m = model([['a', 0, 4]], [['b', 3, 5], ['c', 5, 7]]);
  const plan = planSwap(m, 'a', 'b')!;
  const edits = plan.ops.flatMap((o) => (o.op === 'props' ? o.edits : [])).filter((e) => e.prop === 'fade');
  assert.deepEqual(edits.map((e) => [e.clip, e.value]), [['a', [0, 0]]]);
});

test('a swap is refused for a locked track, the same clip, or one that is not there', () => {
  const m = model([['a', 0, 2]], { locked: true, clips: [['b', 2, 4]] });
  assert.equal(planSwap(m, 'a', 'b'), null);
  assert.equal(planSwap(m, 'a', 'a'), null);
  assert.equal(planSwap(m, 'a', 'x'), null);
});

test('two caption cues never swap places', () => {
  const m = model([['one', 1, 2, { cue: true, still: true }], ['two', 3, 4, { cue: true, still: true }]])
    .map((track) => ({ ...track, captions: true }));
  assert.equal(planSwap(m, 'one', 'two'), null);
});

/* ── swapping linked groups ── */

test('a linked pair swapped with another pair: pictures and sounds trade starts', () => {
  const m = model([['av', 0, 2], ['bv', 2, 4]], [['aa', 0, 2], ['ba', 2, 4]]);
  const plan = planSwapGroups(m, 'av', 'bv', ['aa'], ['ba'])!;
  assert.deepEqual(after(m, plan), [[['bv', 0, 2], ['av', 2, 4]], [['ba', 0, 2], ['aa', 2, 4]]]);
  assert.equal(plan.landMs, 2000);
  assert.equal(plan.paired, true);
});

test('a pair on another picture track: the pictures trade tracks, the sounds trade starts', () => {
  const m = model([['av', 0, 2]], [['bv', 3, 5]], [['aa', 0, 2], ['ba', 3, 5]]);
  const plan = planSwapGroups(m, 'av', 'bv', ['aa'], ['ba'])!;
  assert.deepEqual(after(m, plan), [[['bv', 0, 2]], [['av', 3, 5]], [['ba', 0, 2], ['aa', 3, 5]]]);
});

test('paired links on different sound tracks trade tracks as well as starts', () => {
  const m = model([['av', 0, 2]], [['bv', 3, 5]], [['aa', 0, 2]], [['ba', 3, 5]]);
  const plan = planSwapGroups(m, 'av', 'bv', ['aa'], ['ba'])!;
  assert.deepEqual(after(m, plan), [[['bv', 0, 2]], [['av', 3, 5]], [['ba', 0, 2]], [['aa', 3, 5]]]);
  assert.equal(plan.paired, true);
});

test('only the dragged clip has a link: its sound follows it and the swap is unpaired', () => {
  const m = model([['av', 0, 2], ['bv', 4, 6]], [['aa', 0, 2]]);
  const plan = planSwapGroups(m, 'av', 'bv', ['aa'], [])!;
  assert.deepEqual(after(m, plan), [[['bv', 0, 2], ['av', 4, 6]], [['aa', 4, 6]]]);
  assert.equal(plan.paired, false);
});

test('unequal link counts swap the minimum pairs and carry the remaining link with its group', () => {
  const m = model([['av', 0, 2], ['bv', 2, 4]], [['aa1', 0, 2], ['ba1', 2, 4]], [['aa2', 0, 2]]);
  const plan = planSwapGroups(m, 'av', 'bv', ['aa1', 'aa2'], ['ba1'])!;
  assert.deepEqual(after(m, plan), [[['bv', 0, 2], ['av', 2, 4]], [['ba1', 0, 2], ['aa1', 2, 4]], [['aa2', 2, 4]]]);
  assert.equal(plan.paired, false);
});

test('a linked swap is refused when a linked clip is missing or on a locked track', () => {
  const locked = model([['av', 0, 2], ['bv', 4, 6]], { locked: true, clips: [['aa', 0, 2], ['ba', 4, 6]] });
  assert.equal(planSwapGroups(locked, 'av', 'bv', ['aa'], ['ba']), null);
  const m = model([['av', 0, 2], ['bv', 4, 6]], [['aa', 0, 2], ['ba', 4, 6]]);
  assert.equal(planSwapGroups(m, 'av', 'bv', ['nope'], ['ba']), null);
});
