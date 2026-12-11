import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../server/ops.mjs';
import { clipFade } from '../../../../src/film-doc.mjs';
import type { Op } from '../api.ts';
import { planAutomaticCrossfades } from './automatic-crossfades.ts';
import type { ClipFacts, FactsOf, TransitionOpts } from './transitions.ts';
import type { EditClip, EditModel, EditTrack } from './timeline-edit.ts';

/*
 * The batch that writes automatic crossfades: each eligible adjacent cut becomes one overlap, planned by
 * lib/transitions and applied the way it is written (ops.mjs), then read back with film-doc's clipFade.
 */

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip> & { sound?: boolean; fade?: [number, number] }];
type FilmClip = { id: string; src: string; at?: number; time: number[]; overrides?: unknown[]; attrs?: Record<string, string> };
type FilmValue = { stage: { w: number; h: number }; tracks: { clips: FilmClip[]; locked?: boolean }[] };

function film(...tracks: (Spec[] | { locked?: boolean; clips: Spec[] })[]): FilmValue {
  return {
    stage: { w: 320, h: 180 },
    tracks: tracks.map((t) => {
      const list = Array.isArray(t) ? t : t.clips;
      return {
        ...(!Array.isArray(t) && t.locked ? { locked: true } : {}),
        clips: list.map(([id, start, end, more]) => ({
          id,
          src: more?.sound ? `${id}.wav` : `${id}.mp4`,
          ...(start ? { at: start } : {}),
          time: [10, 10 + (end - start)] as number[],
          ...(more?.fade ? { overrides: [{ fade: more.fade }] } : {}),
        })),
      };
    }),
  };
}

/** The edit model of a film, and each clip's facts, as the editor reads them. */
function read(value: FilmValue): { model: EditModel; facts: FactsOf } {
  const facts = new Map<string, ClipFacts>();
  const model: EditTrack[] = value.tracks.map((t, index) => {
    const sound = t.clips.every((c) => c.src.endsWith('.wav'));
    return {
      index, role: sound ? 'audio' : 'video', ...(t.locked ? { locked: true } : {}),
      clips: t.clips.map((c) => {
        const at = c.at ?? 0;
        const from = c.time[0] ?? 0;
        const to = c.time[1] ?? from;
        const authored = clipFade(c);
        facts.set(c.id, {
          picture: !sound,
          fade: authored ? [authored[0] * 1000, authored[1] * 1000] : [0, 0],
          src: c.src,
          ...(authored && authored[0] === 0 && authored[1] === 0 ? { hardOverlap: true } : {}),
        });
        return { id: c.id, startMs: Math.round(at * 1000), endMs: Math.round((at + to - from) * 1000), inMs: from * 1000, speed: 1, sourceMs: 60_000, ...(c.attrs?.['data-link'] ? { link: c.attrs['data-link'] } : {}) };
      }).sort((x, y) => x.startMs - y.startMs),
    };
  });
  return { model, facts: (id) => facts.get(id) };
}

const apply = (value: FilmValue, ops: Op[]): FilmValue =>
  applyOps(structuredClone(value) as never, ops as never) as unknown as FilmValue;
const fadesOf = (value: FilmValue): Record<string, [number, number]> => Object.fromEntries(
  value.tracks.flatMap((t) => t.clips).flatMap((c) => {
    const fade = clipFade(c);
    return fade ? [[c.id, fade] as const] : [];
  }),
);

const opts = (more: Partial<TransitionOpts> = {}): TransitionOpts => ({ ripple: true, linked: true, whiteSrc: 'transitions/white.html', ...more });

test('a picture cut is written as a split and a fade pair, and reads back as the automatic crossfade', () => {
  const value = film([['a', 0, 4], ['b', 4, 8]]);
  const { model, facts } = read(value);
  const plan = planAutomaticCrossfades(value as never, model, facts, 500, opts());
  assert.equal(plan.count, 1);
  /* the incoming clip is cut: its head comes in over the outgoing one's tail, its rest stays against the cut */
  const split = plan.ops.find((op) => op.op === 'split' && op.clip === 'b');
  assert.ok(split && split.op === 'split' && 'rightId' in split, 'the incoming clip is split');
  assert.equal(split.rightId, 'b-2');
  /* the fade is one props edit, in seconds: the incoming head fades in over the 0.5 s overlap */
  const fadeEdits = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits : [])).filter((edit) => edit.prop === 'fade');
  assert.deepEqual(fadeEdits.find((edit) => edit.clip === 'b'), { clip: 'b', prop: 'fade', value: [0.5, 0] });
  assert.deepEqual(fadesOf(apply(value, plan.ops)), { b: [0.5, 0] });
});

test('a sound cut is written with both sides fading, the incoming head over the outgoing tail', () => {
  const value = film([['x', 0, 2, { sound: true }], ['y', 2, 5, { sound: true }]]);
  const { model, facts } = read(value);
  const plan = planAutomaticCrossfades(value as never, model, facts, 400, opts());
  assert.equal(plan.count, 1);
  const edits = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits : [])).filter((edit) => edit.prop === 'fade');
  assert.deepEqual(edits, [
    { clip: 'x', prop: 'fade', value: [0, 0.4] },
    { clip: 'y', prop: 'fade', value: [0.4, 0] },
  ]);
  assert.deepEqual(fadesOf(apply(value, plan.ops)), { x: [0, 0.4], y: [0.4, 0] });
});

test('a fresh plan for the same cut is empty: the written fade makes it authored', () => {
  const value = film([['a', 0, 4], ['b', 4, 8]]);
  const { model, facts } = read(value);
  const plan = planAutomaticCrossfades(value as never, model, facts, 500, opts());
  const next = apply(value, plan.ops);
  const again = read(next);
  assert.deepEqual(planAutomaticCrossfades(next as never, again.model, again.facts, 500, opts()), { ops: [], count: 0 });
});

test('nothing is written when there is no eligible cut', () => {
  const zero = read(film([['a', 0, 4], ['b', 4, 8]]));
  assert.deepEqual(planAutomaticCrossfades(film([['a', 0, 4], ['b', 4, 8]]) as never, zero.model, zero.facts, 0, opts()), { ops: [], count: 0 });
  const locked = film({ locked: true, clips: [['a', 0, 4], ['b', 4, 8]] });
  const lockedRead = read(locked);
  assert.deepEqual(planAutomaticCrossfades(locked as never, lockedRead.model, lockedRead.facts, 500, opts()), { ops: [], count: 0 });
  const authored = film([['a', 0, 4, { fade: [0, 0.2] }], ['b', 4, 8]]);
  const authoredRead = read(authored);
  assert.deepEqual(planAutomaticCrossfades(authored as never, authoredRead.model, authoredRead.facts, 500, opts()), { ops: [], count: 0 });
  const hard = film([['a', 0, 4], ['b', 4, 8, { fade: [0, 0] }]]);
  const hardRead = read(hard);
  assert.deepEqual(planAutomaticCrossfades(hard as never, hardRead.model, hardRead.facts, 500, opts()), { ops: [], count: 0 });
  /* a gap leaves no cut to crossfade */
  const apart = film([['a', 0, 4], ['b', 5, 8]]);
  const apartRead = read(apart);
  assert.deepEqual(planAutomaticCrossfades(apart as never, apartRead.model, apartRead.facts, 500, opts()), { ops: [], count: 0 });
});
