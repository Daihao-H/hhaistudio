/** M2-3: transitions as edit-point models — binding, length bounds, preview ramps, xfade mapping and undo. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../../server/ops.mjs';
import { inverse } from '../../editor/undo.ts';
import type { Film, Op } from '../../api.ts';
import type { EditClip, EditModel, EditTrack } from '../timeline-edit.ts';
import {
  clampTransitionDuration, durationLimits, soundsCrossfade, transitionPreview, transitionsOf, xfadeFilter, xfadeOf,
  acrossfadeFilter, type EditPointTransition,
} from './transition-edit.ts';
import { planRemoveTransition, planResizeTransition, planTransition, transitionSpan, type ClipFacts, type FactsOf, type TransitionOpts } from '../transitions.ts';

const WHITE = 'transitions/white.html';
const opts = (more: Partial<TransitionOpts> = {}): TransitionOpts => ({ ripple: true, linked: true, whiteSrc: WHITE, ...more });

type More = { fade?: [number, number]; sound?: boolean; link?: string; src?: string; inMs?: number; moveIn?: { slug: string; ms: number } };
type Spec = [id: string, startS: number, endS: number, more?: More];

/** The edit model of clips in seconds, and what a transition needs to know of each. */
function modelOf(tracks: Spec[][]): { model: EditModel; cues: Map<string, ClipFacts> } {
  const cues = new Map<string, ClipFacts>();
  const model: EditTrack[] = tracks.map((list, index) => ({
    index,
    role: list.every(([, , , more]) => more?.sound) ? 'audio' : 'video',
    clips: list.map(([id, startS, endS, more]): EditClip => {
      const fade = more?.fade ?? [0, 0];
      const ms: [number, number] = [Math.round(fade[0] * 1000), Math.round(fade[1] * 1000)];
      cues.set(id, {
        picture: !more?.sound,
        fade: ms,
        src: more?.src ?? id.replace(/-\d+$/, ''),
        ...(more?.fade && fade[0] === 0 && fade[1] === 0 ? { hardOverlap: true } : {}),
        ...(more?.moveIn ? { moveIn: more.moveIn } : {}),
      });
      return {
        id,
        startMs: startS * 1000,
        endMs: endS * 1000,
        inMs: more?.inMs ?? 0,
        speed: 1,
        ...(more?.link ? { link: more.link } : {}),
      } as EditClip;
    }),
  }));
  return { model, cues: cues };
}
const factsOf = (cues: Map<string, ClipFacts>): FactsOf => (id) => cues.get(id);
const only = (list: readonly EditPointTransition[], name: string): EditPointTransition => {
  const one = list.find((tr) => tr.type === name);
  assert.ok(one, `a ${name} transition`);
  return one;
};

/* ── the model, and the old automatic crossfades it reads ── */

test('an authored dissolve is a transition bound to the clip on each side of its cut', () => {
  const { model, cues } = modelOf([
    [['b', 3.5, 4, { fade: [0.5, 0], link: 'b' }]],
    [['a', 0, 4, { fade: [0, 0.5] }], ['b-2', 4, 7.5, { link: 'b', src: 'b', inMs: 500 }]],
  ]);
  const all = transitionsOf(model, factsOf(cues));
  const tr = only(all, 'dissolve');
  assert.equal(all.length, 1);
  assert.equal(tr.leftClipId, 'a');
  assert.equal(tr.rightClipId, 'b');
  assert.equal(tr.durationMs, 500);
  assert.equal(tr.cutMs, 4000);
  assert.equal(tr.on, 'a', 'a one-track transition is drawn on the outgoing clip’s row');
  assert.equal(tr.rest, 'b-2');
  assert.equal(tr.auto, false);
  assert.equal(tr.picture, true);
  assert.deepEqual(tr.easing, { kind: 'linear' });
  assert.equal(tr.params.cutMs, 4000);
});

test('an older film’s bare overlap is migrated as an automatic crossfade, without writing the film', () => {
  const { model, cues } = modelOf([[
    ['a', 0, 4],
    ['b', 3.5, 8],
  ]]);
  const before = JSON.stringify(model);
  const all = transitionsOf(model, factsOf(cues));
  assert.equal(all.length, 1);
  const tr = all[0]!;
  assert.equal(tr.auto, true);
  assert.equal(tr.id, 'auto:a|b');
  assert.equal(tr.type, 'dissolve');
  assert.equal(tr.durationMs, 500);
  assert.equal(tr.cutMs, 4000);
  assert.equal(tr.leftClipId, 'a');
  assert.equal(tr.rightClipId, 'b');
  assert.equal(JSON.stringify(model), before, 'reading a transition does not touch the clips');
  /* resizing it writes the fades, so the automatic one becomes authored */
  const plan = planResizeTransition(model, factsOf(cues), tr, 800, opts());
  assert.ok(!('error' in plan));
  assert.equal('lapMs' in plan ? plan.lapMs : null, 800);
  const edits = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits.filter((edit) => edit.prop === 'fade') : []));
  assert.deepEqual(edits.map((edit) => [edit.clip, edit.prop, edit.value]).sort(), [['a', 'fade', [0, 0.8]], ['b', 'fade', [0.8, 0]]]);
});

test('a bare overlap of two sounds is migrated as an audio crossfade; a written fade or a move is left authored', () => {
  const sounds = modelOf([[['x', 0, 4, { sound: true }], ['y', 3.6, 8, { sound: true }]]]);
  const tr = only(transitionsOf(sounds.model, factsOf(sounds.cues)), 'crossfade');
  assert.equal(tr.durationMs, 400);
  assert.equal(tr.picture, false);
  /* an explicit 0/0 fade is a hard overlap, never an automatic crossfade */
  const hard = modelOf([[['a', 0, 4, { fade: [0, 0] }], ['b', 3.5, 8, { fade: [0, 0] }]]]);
  assert.deepEqual(transitionsOf(hard.model, factsOf(hard.cues)), []);
  /* a move carries its own look */
  const moved = modelOf([[['a', 0, 4], ['b', 3.5, 8, { moveIn: { slug: 'wipe-left', ms: 500 } }]]]);
  assert.deepEqual(transitionsOf(moved.model, factsOf(moved.cues)), []);
});

test('a linked sound’s automatic crossfade is its picture transition’s, not one of its own', () => {
  const { model, cues } = modelOf([
    [['a', 0, 4, { link: 'one' }], ['b', 3.5, 8, { link: 'two' }]],
    [['as', 0, 4, { sound: true, link: 'one' }], ['bs', 3.5, 8, { sound: true, link: 'two' }]],
  ]);
  const all = transitionsOf(model, factsOf(cues));
  assert.deepEqual(all.map((tr) => [tr.type, tr.leftClipId, tr.rightClipId]), [['dissolve', 'a', 'b']]);
});

/* ── the length a handle may drag ── */

test('a transition’s length is bounded by the clips it binds, and the bound is what the resize plan does', () => {
  const short = modelOf([
    [['b', 3.7, 4.1, { fade: [0.3, 0] }]],
    [['a', 0, 4, { fade: [0, 0.3] }]],
  ]);
  const tr = only(transitionsOf(short.model, factsOf(short.cues)), 'dissolve');
  const limits = durationLimits(short.model, factsOf(short.cues), tr);
  assert.equal(limits.leftMs, 4000);
  assert.equal(limits.rightMs, 400);
  assert.equal(limits.maxMs, 400, 'the incoming clip is the short side');
  assert.equal(clampTransitionDuration(limits, 900), 400);
  assert.equal(clampTransitionDuration(limits, 0), 0);
  assert.equal(clampTransitionDuration(limits, Number.NaN), 0);
  /* the plan clamps to the same length */
  const planned = planResizeTransition(short.model, factsOf(short.cues), tr, 900, opts());
  assert.ok(!('error' in planned));
  assert.equal('lapMs' in planned ? planned.lapMs : null, 400);

  const dip = modelOf([[
    ['a', 0, 4, { fade: [0, 0.5] }],
    ['b', 4, 8, { fade: [0.5, 0] }],
  ]]);
  const black = only(transitionsOf(dip.model, factsOf(dip.cues)), 'dip-black');
  const bound = durationLimits(dip.model, factsOf(dip.cues), black);
  assert.equal(bound.maxMs, 8000, 'a dip takes half of each 4 s side');
  assert.equal(clampTransitionDuration(bound, 20_000), 8000);
  const wider = planResizeTransition(dip.model, factsOf(dip.cues), black, 20_000, opts());
  assert.ok(!('error' in wider));
  const applied = applyTo(film([[['a', 0, 4, { fade: [0, 0.5] }], ['b', 4, 8, { fade: [0.5, 0] }]]]), wider);
  const grownFilm = readFilm(applied);
  const [grown] = transitionsOf(grownFilm.model, grownFilm.facts);
  assert.equal(Math.round(grown!.endMs - grown!.startMs), 8000);
});

/* ── preview and export ── */

test('cross dissolve and audio crossfade preview the ramps the runtime draws', () => {
  const picture = modelOf([
    [['b', 3.5, 4, { fade: [0.5, 0] }]],
    [['a', 0, 4, { fade: [0, 0.5] }], ['b-2', 4, 7.5, { link: 'b' }]],
  ]);
  const dissolve = transitionPreview(only(transitionsOf(picture.model, factsOf(picture.cues)), 'dissolve'));
  assert.equal(dissolve.easing, 'linear');
  assert.deepEqual([dissolve.startMs, dissolve.endMs, dissolve.cutMs], [3500, 4000, 4000]);
  assert.deepEqual(dissolve.layers.map((layer) => [layer.side, layer.clipId, layer.startMs, layer.fadeInMs, layer.fadeOutMs]), [
    ['left', 'a', 3500, 0, 0],
    ['right', 'b', 3500, 500, 0],
  ], 'the outgoing picture stays whole while the incoming one fades in');

  const sounds = modelOf([
    [['y', 3.6, 8, { sound: true, fade: [0.4, 0] }]],
    [['x', 0, 4, { sound: true, fade: [0, 0.4] }]],
  ]);
  const audio = transitionPreview(only(transitionsOf(sounds.model, factsOf(sounds.cues)), 'crossfade'));
  assert.deepEqual(audio.layers.map((layer) => [layer.fadeInMs, layer.fadeOutMs]), [[0, 400], [400, 0]]);
  assert.equal(soundsCrossfade(only(transitionsOf(sounds.model, factsOf(sounds.cues)), 'crossfade')), true);

  const dipModel = modelOf([[
    ['a', 0, 4, { fade: [0, 0.5] }],
    ['b', 4, 8, { fade: [0.5, 0] }],
  ]]);
  const dip = transitionPreview(only(transitionsOf(dipModel.model, factsOf(dipModel.cues)), 'dip-black'));
  assert.deepEqual([dip.startMs, dip.endMs, dip.layers[0]!.fadeOutMs, dip.layers[1]!.fadeInMs], [3500, 4500, 500, 500]);
});

test('ffmpeg xfade maps cross dissolve and audio crossfade, dips and moves', () => {
  const { model, cues } = modelOf([
    [['b', 3.5, 4, { fade: [0.5, 0] }]],
    [['a', 0, 4, { fade: [0, 0.5] }], ['b-2', 4, 7.5, { link: 'b' }]],
  ]);
  const dissolve = only(transitionsOf(model, factsOf(cues)), 'dissolve');
  assert.deepEqual(xfadeOf(dissolve, 4000), { transition: 'fade', durationS: 0.5, offsetS: 3.5 });
  assert.equal(xfadeFilter(xfadeOf(dissolve, 4000)!), '[0:v][1:v]xfade=transition=fade:duration=0.5:offset=3.5[v]');
  assert.equal(acrossfadeFilter(0.5), '[0:a][1:a]acrossfade=d=0.5:c1=tri:c2=tri[a]');
  /* a short outgoing clip: the offset never goes below 0 */
  assert.deepEqual(xfadeOf(dissolve, 300), { transition: 'fade', durationS: 0.5, offsetS: 0 });

  const dip = modelOf([[
    ['a', 0, 4, { fade: [0, 0.5] }],
    ['b', 4, 8, { fade: [0.5, 0] }],
  ]]);
  const black = only(transitionsOf(dip.model, factsOf(dip.cues)), 'dip-black');
  assert.equal(xfadeOf(black, 4000)!.transition, 'fadeblack');

  const made = (slug: string): EditPointTransition => ({
    ...dissolve, type: 'move', id: `move:${slug}`, move: slug, params: { ...dissolve.params, move: slug },
  });
  assert.equal(xfadeOf(made('wipe-left'), 4000)!.transition, 'wipeleft');
  assert.equal(xfadeOf(made('zoom-out'), 4000)!.transition, 'zoomout');
  assert.equal(xfadeOf({ ...dissolve, type: 'custom' }, 4000), null, 'nothing ffmpeg cannot do is invented');
});

/* ── undo ── */

type FilmSpec = [id: string, startS: number, endS: number, more?: { fade?: [number, number]; sound?: boolean }];
type FilmValue = { stage: { w: number; h: number }; tracks: { clips: { id: string; src: string; at?: number; time: number[]; overrides?: unknown[] }[] }[] };

function film(tracks: FilmSpec[][]): FilmValue {
  return {
    stage: { w: 320, h: 180 },
    tracks: tracks.map((list) => ({
      clips: list.map(([id, startS, endS, more]) => ({
        id,
        src: more?.sound ? `${id}.wav` : `${id}.mp4`,
        ...(startS ? { at: startS } : {}),
        time: [10, 10 + (endS - startS)],
        ...(more?.fade ? { overrides: [{ fade: more.fade }] } : {}),
      })),
    })),
  };
}
function readFilm(value: FilmValue): { model: EditModel; facts: FactsOf } {
  const cues = new Map<string, ClipFacts>();
  const model: EditTrack[] = value.tracks.map((track, index) => ({
    index,
    role: track.clips.every((clip) => clip.src.endsWith('.wav')) ? 'audio' : 'video',
    clips: track.clips.map((clip) => {
      const at = clip.at ?? 0;
      const [from = 0, to = 0] = clip.time;
      const fade = (clip.overrides?.[0] as { fade?: [number, number] } | undefined)?.fade ?? [0, 0];
      cues.set(clip.id, {
        picture: !clip.src.endsWith('.wav'), fade: [fade[0] * 1000, fade[1] * 1000], src: clip.src,
        ...(fade[0] === 0 && fade[1] === 0 ? { hardOverlap: true } : {}),
      });
      return { id: clip.id, startMs: Math.round(at * 1000), endMs: Math.round((at + to - from) * 1000), inMs: from * 1000, speed: 1 } as EditClip;
    }),
  }));
  return { model, facts: (id) => cues.get(id) };
}
function applyTo(value: FilmValue, plan: { ops: Op[] } | { error: string }): FilmValue {
  assert.ok(!('error' in plan), `planned: ${'error' in plan ? plan.error : ''}`);
  return applyOps(structuredClone(value) as never, plan.ops as never) as unknown as FilmValue;
}
const undoOf = (before: FilmValue, after: FilmValue, ops: Op[]): FilmValue =>
  applyOps(structuredClone(after) as never, inverse(before as unknown as Film, after as unknown as Film, ops) as never) as unknown as FilmValue;

test('adding, resizing and removing a transition each undo in one step', () => {
  const value = film([[['a', 0, 4], ['b', 4, 8]]]);
  const read = readFilm(value);
  /* add */
  const added = planTransition(read.model, read.facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts());
  assert.ok(!('error' in added));
  const afterAdd = applyTo(value, added);
  const found = readFilm(afterAdd);
  const [tr] = transitionsOf(found.model, found.facts);
  assert.ok(tr, 'the edit point is found again from the fades');
  assert.deepEqual(undoOf(value, afterAdd, added.ops), value);

  /* resize */
  const wider = planResizeTransition(found.model, found.facts, tr, 900, opts());
  assert.ok(!('error' in wider));
  const afterResize = applyTo(afterAdd, wider);
  const grown = readFilm(afterResize);
  const [bigger] = transitionsOf(grown.model, grown.facts);
  assert.equal(Math.round(bigger!.endMs - bigger!.startMs), 900);
  assert.equal(Math.round(transitionSpan(bigger!, bigger!.durationMs).endMs - transitionSpan(bigger!, bigger!.durationMs).startMs), 900);
  assert.deepEqual(undoOf(afterAdd, afterResize, wider.ops), afterAdd);

  /* remove */
  const off = planRemoveTransition(grown.model, grown.facts, bigger!, opts());
  assert.ok(!('error' in off));
  const afterOff = applyTo(afterResize, off);
  assert.deepEqual(transitionsOf(readFilm(afterOff).model, readFilm(afterOff).facts), []);
  assert.deepEqual(undoOf(afterResize, afterOff, off.ops), afterResize, 'undo brings the edit point back');
});
