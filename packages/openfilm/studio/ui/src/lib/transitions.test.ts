import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOps } from '../../../server/ops.mjs';
import { clipFade, parseFilm } from '../../../../src/film-doc.mjs';
import { DEFAULT_TRANSITION_MS, clampTransitionMs } from './timeline/transition.ts';
import type { Op } from '../api.ts';
import { magnetOn, type EditClip, type EditModel, type EditTrack } from './timeline-edit.ts';
import {
  TRANSITION_MS, cutForClick, cutNear, findTransitions, foldHeads, headsOf, planRemoveTransition, planResizeTransition, planTransition, transitionSpan,
  type ClipFacts, type FactsOf, type TransitionOpts,
} from './transitions.ts';
import { fadeEdits, fadeFromPointer, fadeHandleX } from './clip-fade.ts';
import { planAutomaticCrossfades } from './automatic-crossfades.ts';

/*
 * Each plan is applied the way it will be written (ops.mjs on film.html's value), the film read back strictly
 * (film-doc), and the timeline built again from it: tracks of [id, start, end] in seconds, and each clip's fades.
 */

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip> & { sound?: boolean; fade?: [number, number]; src?: string }];
type FilmClip = { id: string; src: string; at?: number; time?: number[]; attrs?: Record<string, string>; overrides?: unknown[]; sound?: true };
type FilmValue = { stage?: { w: number; h: number }; tracks: { clips: FilmClip[]; locked?: boolean }[] };

/** film.html's value: videos (or sounds) with their trim written, fades in seconds. */
function film(...tracks: (Spec[] | { locked?: boolean; clips: Spec[] })[]): FilmValue {
  return {
    stage: { w: 320, h: 180 },
    tracks: tracks.map((t) => {
      const list = Array.isArray(t) ? t : t.clips;
      return {
        ...(!Array.isArray(t) && t.locked ? { locked: true } : {}),
        clips: list.map(([id, s, e, more]) => ({
          id,
          src: more?.src ?? (more?.sound ? `${id}.wav` : `${id}.mp4`),
          ...(s ? { at: s } : {}),
          time: more?.src?.endsWith('.html') ? [0, e - s] : [10, 10 + (e - s)],
          ...(more?.link ? { attrs: { 'data-link': more.link } } : {}),
          ...(more?.fade ? { overrides: [{ fade: more.fade }] } : {}),
        })),
      };
    }),
  };
}

const WHITE = 'transitions/white.html';
/** The edit model of a film, and each clip's facts. */
function read(value: FilmValue): { model: EditModel; facts: FactsOf } {
  const facts = new Map<string, ClipFacts>();
  const model: EditTrack[] = value.tracks.map((t, index) => {
    const sounds = t.clips.every((c) => c.src.endsWith('.wav'));
    return {
      index, role: sounds ? 'audio' : 'video', ...(t.locked ? { locked: true } : {}),
      clips: t.clips.map((c) => {
        const at = c.at ?? 0;
        const [from = 0, to = 0] = c.time ?? [];
        const authoredFade = clipFade(c);
        const fade = authoredFade ?? [0, 0];
        facts.set(c.id, {
          picture: !c.src.endsWith('.wav'), fade: [fade[0] * 1000, fade[1] * 1000], src: c.src.split('#')[0], ...(c.src === WHITE ? { white: true } : {}),
          ...(authoredFade && authoredFade[0] === 0 && authoredFade[1] === 0 ? { hardOverlap: true } : {}),
        });
        return { id: c.id, startMs: Math.round(at * 1000), endMs: Math.round((at + to - from) * 1000), inMs: from * 1000, speed: 1, sourceMs: 60_000, ...(c.attrs?.['data-link'] ? { link: c.attrs['data-link'] } : {}) };
      }).sort((x, y) => x.startMs - y.startMs),
    };
  });
  return { model, facts: (id) => facts.get(id) };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** A plan applied: the film's value, checked as film.html reads it. */
function apply(value: FilmValue, plan: { ops: Op[] } | { error: string }): FilmValue {
  assert.ok(!('error' in plan), `planned: ${'error' in plan ? plan.error : ''}`);
  const next = applyOps(structuredClone(value) as never, plan.ops as never) as unknown as FilmValue;
  parseFilm(structuredClone(next));
  return next;
}
const layout = (value: FilmValue) => value.tracks.map((t) => t.clips.map((c) => {
  const at = c.at ?? 0;
  const [from = 0, to = 0] = c.time ?? [];
  return [c.id, r3(at), r3(at + to - from)];
}).sort((a, b) => Number(a[1]) - Number(b[1])));
const fades = (value: FilmValue) => Object.fromEntries(value.tracks.flatMap((t) => t.clips).flatMap((c) => {
  const f = clipFade(c);
  return f ? [[c.id, f]] : [];
}));

const opts = (more: Partial<TransitionOpts> = {}): TransitionOpts => ({ ripple: true, linked: true, whiteSrc: WHITE, ...more });

const transformPresets = JSON.parse(readFileSync(new URL('../../../../library/catalogs/transitions-move.json', import.meta.url), 'utf8')).items as {
  id: string; durationMs: number; place: string; lap: boolean;
  motion: { in: { name: string; body: string; secs: number }; out?: { name: string; body: string; secs: number } };
}[];
const transformKinds = [
  ['wipe-left', 'clip-path: inset(0 0 0 100%)'],
  ['wipe-right', 'clip-path: inset(0 100% 0 0)'],
  ['wipe-up', 'clip-path: inset(100% 0 0 0)'],
  ['wipe-down', 'clip-path: inset(0 0 100% 0)'],
  ['push-left', 'translate: 100vw 0'],
  ['push-right', 'translate: -100vw 0'],
  ['zoom-in', 'scale: 0.6'],
  ['zoom-out', 'scale: 1.6'],
] as const;
const transformOut = {
  'push-left': 'translate: -100vw 0',
  'push-right': 'translate: 100vw 0',
  'zoom-in': 'scale: 1.6',
  'zoom-out': 'scale: 0.6',
} as const;

for (const [kind, entering] of transformKinds) {
  test(`${kind}: its preset animates the incoming picture in the requested direction without fading the pictures`, () => {
    const item = transformPresets.find((one) => one.id === `motions/move-${kind}`)!;
    assert.equal(item.place, 'cut');
    assert.equal(item.lap, true);
    assert.equal(item.durationMs, 600);
    assert.ok(item.motion.in.body.includes(entering), item.motion.in.body);
    if (kind.startsWith('push-') || kind.startsWith('zoom-')) {
      assert.ok(item.motion.out?.body.includes(transformOut[kind]), item.motion.out?.body);
    }
    const value = film([['a', 0, 4], ['b', 4, 8]]);
    const { model, facts } = read(value);
    const plan = planTransition(model, facts, kind, { a: 'a', b: 'b' }, item.durationMs, opts());
    assert.equal('lapMs' in plan ? plan.lapMs : null, 600);
    const next = apply(value, plan);
    assert.deepEqual(layout(next), [[['b', 3.4, 4]], [['a', 0, 4], ['b-2', 4, 7.4]]]);
    assert.deepEqual(fades(next), {});
  });

  test(`${kind}: a longer request keeps its full overlap and the existing transition span`, () => {
    const value = film([['a', 0, 4], ['b', 4, 8]]);
    const { model, facts } = read(value);
    const plan = planTransition(model, facts, kind, { a: 'a', b: 'b' }, 900, opts());
    assert.equal('lapMs' in plan ? plan.lapMs : null, 900);
    const next = apply(value, plan);
    assert.deepEqual(layout(next), [[['b', 3.1, 4]], [['a', 0, 4], ['b-2', 4, 7.1]]]);
    assert.deepEqual(fades(next), {});
    assert.deepEqual(transitionSpan({ key: 'a|b', kind: 'move', a: 'a', b: 'b', startMs: 3100, endMs: 4000, on: 'a', cutMs: 4000 }, 900), { startMs: 3100, endMs: 4000 });
  });
}

test('transform transitions refuse locked tracks and clips too short to leave a rest', () => {
  const locked = film({ locked: true, clips: [['a', 0, 4], ['b', 4, 8]] });
  const lockedRead = read(locked);
  const short = film([['a', 0, 4], ['b', 4, 4.02]]);
  const shortRead = read(short);
  for (const [kind] of transformKinds) {
    assert.deepEqual(planTransition(lockedRead.model, lockedRead.facts, kind, { a: 'a', b: 'b' }, 600, opts()), { error: 'locked' });
    assert.deepEqual(planTransition(shortRead.model, shortRead.facts, kind, { a: 'a', b: 'b' }, 600, opts()), { error: 'short' });
  }
});

test('cross dissolve on one track: the incoming clip stays against the cut, its head fades in over the outgoing one\'s end on the track above, what follows closes up', () => {
  const value = film([['a', 0, 4], ['b', 4, 8], ['c', 8, 10]]);
  const { model, facts } = read(value);
  const plan = planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts());
  assert.deepEqual('pieces' in plan && plan.pieces, [{ head: 'b', rest: 'b-2' }]);
  const next = apply(value, plan);
  assert.deepEqual(layout(next), [[['b', 3.5, 4]], [['a', 0, 4], ['b-2', 4, 7.5], ['c', 7.5, 9.5]]]);
  assert.deepEqual(fades(next), { b: [0.5, 0] });
  /* head and rest one shot: the same source, going on, and linked */
  const [head, rest] = [next.tracks[0]!.clips[0]!, next.tracks[1]!.clips[1]!];
  assert.deepEqual([head.time, rest.time, head.attrs?.['data-link'], rest.attrs?.['data-link']], [[10, 10.5], [10.5, 14], 'b', 'b']);
  /* found again on the timeline, drawn on the outgoing clip's track, over the overlap */
  const found = read(next);
  const [tr] = findTransitions(found.model, found.facts);
  assert.deepEqual(tr && { kind: tr.kind, a: tr.a, b: tr.b, rest: tr.rest, startMs: tr.startMs, endMs: tr.endMs, on: tr.on },
    { kind: 'dissolve', a: 'a', b: 'b', rest: 'b-2', startMs: 3500, endMs: 4000, on: 'a' });
  /* longer: the head starts 250 ms earlier, its rest 250 ms further into the shot, what follows closes up */
  const longer = apply(next, planResizeTransition(found.model, found.facts, tr!, 750, opts()));
  assert.deepEqual(layout(longer), [[['b', 3.25, 4]], [['a', 0, 4], ['b-2', 4, 7.25], ['c', 7.25, 9.25]]]);
  assert.deepEqual(fades(longer), { b: [0.75, 0] });
  /* removed: the shot whole again, in its place, the track above gone */
  const again = read(longer);
  const back = apply(longer, planRemoveTransition(again.model, again.facts, findTransitions(again.model, again.facts)[0]!, opts()));
  assert.deepEqual(layout(back), layout(value));
  assert.deepEqual(fades(back), {});
  assert.deepEqual(back.tracks[0]!.clips[1], value.tracks[0]!.clips[1], 'b as it was, its link gone with its rest');
});

test('a move on one track: no fade on the pictures, their sounds cross-fade; found again by its way in, resized, removed', () => {
  const value = film(
    [['a', 0, 4, { link: 'la' }], ['b', 4, 8, { link: 'lb' }], ['c', 8, 10]],
    [['as', 0, 4, { sound: true, link: 'la' }], ['bs', 4, 8, { sound: true, link: 'lb' }]],
  );
  const { model, facts } = read(value);
  const plan = planTransition(model, facts, 'move', { a: 'a', b: 'b' }, 600, opts());
  assert.equal('lapMs' in plan ? plan.lapMs : null, 600, 'the overlap its two halves are as long as');
  const next = apply(value, plan);
  assert.deepEqual(layout(next), [[['b', 3.4, 4]], [['a', 0, 4], ['b-2', 4, 7.4], ['c', 7.4, 9.4]], [['as', 0, 4], ['bs-2', 4, 7.4]], [['bs', 3.4, 4]]]);
  assert.deepEqual(fades(next), { as: [0, 0.6], bs: [0.6, 0] });
  /* found by the move the head comes in by (its style's, lib/clip-presets withCutMove), its sounds' part of it */
  const moving = (f: FactsOf, ms: number): FactsOf => (id) => (id === 'b' ? { ...f(id)!, moveIn: { slug: 'push-left', ms } } : f(id));
  const found = read(next);
  const all = findTransitions(found.model, moving(found.facts, 600));
  assert.deepEqual(all.map((x) => [x.kind, x.a, x.b, x.rest, x.startMs, x.endMs, x.on, x.move]), [['move', 'a', 'b', 'b-2', 3400, 4000, 'a', 'push-left']]);
  /* its way in another length than the overlap: not this move */
  assert.deepEqual(findTransitions(found.model, moving(found.facts, 300)).map((x) => x.kind), ['crossfade']);
  /* longer: 400 ms further, the sounds' fades with it */
  const resized = planResizeTransition(found.model, moving(found.facts, 600), all[0]!, 1000, opts());
  assert.equal('lapMs' in resized ? resized.lapMs : null, 1000);
  const longer = apply(next, resized);
  assert.deepEqual(layout(longer), [[['b', 3, 4]], [['a', 0, 4], ['b-2', 4, 7], ['c', 7, 9]], [['as', 0, 4], ['bs-2', 4, 7]], [['bs', 3, 4]]]);
  assert.deepEqual(fades(longer), { as: [0, 1], bs: [1, 0] });
  /* removed: as it was cut */
  const again = read(longer);
  const tr = findTransitions(again.model, moving(again.facts, 1000))[0]!;
  const back = apply(longer, planRemoveTransition(again.model, moving(again.facts, 1000), tr, opts()));
  assert.deepEqual(layout(back), layout(value));
  assert.deepEqual(fades(back), {});
  /* a move wants two pictures on a cut */
  assert.deepEqual(planTransition(model, facts, 'move', { a: 'c', b: null }, 600, opts()), { error: 'none' });
  assert.deepEqual(planTransition(model, facts, 'move', { a: 'as', b: 'bs' }, 600, opts()), { error: 'none' });
});

test('transitions one after another stay on one track, their heads on one track above; the first made longer or taken away, the next keeps together', () => {
  const value = film([['a', 0, 4], ['b', 4, 8], ['c', 8, 12]]);
  const first = read(value);
  const once = apply(value, planTransition(first.model, first.facts, 'move', { a: 'a', b: 'b' }, 600, opts()));
  assert.deepEqual(layout(once), [[['b', 3.4, 4]], [['a', 0, 4], ['b-2', 4, 7.4], ['c', 7.4, 11.4]]]);
  const { model, facts } = read(once);
  /* the next cut on the same track; a head and its rest are no cut */
  assert.deepEqual(cutNear(model, 1, 7400 + 5, 50), { a: 'b-2', b: 'c', atMs: 7400 });
  assert.deepEqual(cutNear(model, 0, 4000 - 5, 50), { a: 'b', b: null, atMs: 4000 });
  assert.deepEqual(cutForClick(model, 'move', [], 7300, null), { a: 'b-2', b: 'c' });
  /* by the first one, the cut it is on (another put there replaces it) */
  assert.deepEqual(cutForClick(model, 'move', [], 4100, null), { a: 'a', b: 'b-2' });
  const twice = apply(once, planTransition(model, facts, 'move', { a: 'b-2', b: 'c' }, 600, opts()));
  assert.deepEqual(layout(twice), [[['b', 3.4, 4], ['c', 6.8, 7.4]], [['a', 0, 4], ['b-2', 4, 7.4], ['c-2', 7.4, 10.8]]]);
  const moving = (f: FactsOf, b: number, c: number): FactsOf => (id) => (id === 'b' || id === 'c' ? { ...f(id)!, moveIn: { slug: 'push-left', ms: id === 'b' ? b : c } } : f(id));
  const chain = read(twice);
  assert.deepEqual(findTransitions(chain.model, moving(chain.facts, 600, 600)).map((x) => [x.kind, x.a, x.b, x.rest]).sort(),
    [['move', 'a', 'b', 'b-2'], ['move', 'b-2', 'c', 'c-2']]);
  /* the first longer: what follows closes up, the next one's head with it */
  const firstOf = (m: EditModel, f: FactsOf) => findTransitions(m, f).find((x) => x.a === 'a')!;
  const longer = apply(twice, planResizeTransition(chain.model, moving(chain.facts, 600, 600), firstOf(chain.model, moving(chain.facts, 600, 600)), 1000, opts()));
  assert.deepEqual(layout(longer), [[['b', 3, 4], ['c', 6.4, 7]], [['a', 0, 4], ['b-2', 4, 7], ['c-2', 7, 10.4]]]);
  /* the first taken away: b whole again, what follows opens up, the next one as it was */
  const after = read(longer);
  const gone = apply(longer, planRemoveTransition(after.model, moving(after.facts, 1000, 600), firstOf(after.model, moving(after.facts, 1000, 600)), opts()));
  assert.deepEqual(layout(gone), [[['c', 7.4, 8]], [['a', 0, 4], ['b', 4, 8], ['c-2', 8, 11.4]]]);
  const left = read(gone);
  assert.deepEqual(findTransitions(left.model, moving(left.facts, 0, 600)).map((x) => [x.kind, x.a, x.b, x.rest, x.startMs, x.endMs]), [['move', 'b', 'c', 'c-2', 7400, 8000]]);
});

test('a transition put on a cut that has one replaces it: an overlap in its place, a dip once it is taken off', () => {
  const value = film([['a', 0, 4], ['b', 4, 8], ['c', 8, 10]]);
  const first = read(value);
  const pushed = apply(value, planTransition(first.model, first.facts, 'move', { a: 'a', b: 'b' }, 600, opts()));
  const { model, facts: raw } = read(pushed);
  const facts: FactsOf = (id) => (id === 'b' ? { ...raw(id)!, moveIn: { slug: 'push-left', ms: 600 } } : raw(id));
  /* a dissolve there (by its cut or by its head): the same pieces, its length, the head fading in */
  for (const cut of [{ a: 'a', b: 'b-2' }, { a: 'a', b: 'b' }]) {
    const plan = planTransition(model, facts, 'dissolve', cut, 500, opts());
    assert.deepEqual('replaced' in plan && plan.replaced, { a: 'a', b: 'b' });
    const dissolved = apply(pushed, plan);
    assert.deepEqual(layout(dissolved), [[['b', 3.5, 4]], [['a', 0, 4], ['b-2', 4, 7.5], ['c', 7.5, 9.5]]]);
    assert.deepEqual(fades(dissolved), { b: [0.5, 0] });
  }
  /* a dip to black there: the push taken off, b whole again, the dip on a and b */
  const plan = planTransition(model, facts, 'dip-black', { a: 'a', b: 'b-2' }, 500, opts());
  assert.deepEqual('replaced' in plan && plan.replaced, { a: 'a', b: 'b' });
  const dipped = apply(pushed, plan);
  assert.deepEqual(layout(dipped), layout(value));
  assert.deepEqual(fades(dipped), { a: [0, 0.25], b: [0.25, 0] });
});

test('the timeline folds the heads away: a row of nothing but heads drawn as none, the rows numbered without it', () => {
  const value = film(
    [['a', 0, 4, { link: 'la' }], ['b', 4, 8, { link: 'lb' }]],
    [['as', 0, 4, { sound: true, link: 'la' }], ['bs', 4, 8, { sound: true, link: 'lb' }]],
  );
  const first = read(value);
  const next = read(apply(value, planTransition(first.model, first.facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts())));
  const heads = headsOf(next.model, findTransitions(next.model, next.facts));
  assert.deepEqual([...heads].sort(), ['b', 'bs']);
  const rows = next.model.map((t) => ({ role: t.role ?? 'video', blocks: t.clips.map((c) => ({ clipId: c.id })) }));
  assert.deepEqual(foldHeads(rows, heads).map((r) => [r.folded ?? false, r.badge]), [[true, undefined], [false, 'V1'], [false, 'A1'], [true, undefined]]);
  /* nothing folded: the rows as they were */
  assert.equal(foldHeads(rows, new Set()), rows);
});

test('cross dissolve without a ripple leaves a gap after the incoming clip; with one the cut\'s track closes up', () => {
  const value = film([['a', 0, 4], ['b', 4, 8], ['c', 8, 10]], [['m', 0, 3], ['n', 9, 10]]);
  const { model, facts } = read(value);
  const still = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 1000, opts({ ripple: false })));
  assert.deepEqual(layout(still), [[['b', 3, 4]], [['a', 0, 4], ['b-2', 4, 7], ['c', 8, 10]], [['m', 0, 3], ['n', 9, 10]]]);
  const closed = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 1000, opts()));
  assert.deepEqual(layout(closed), [[['b', 3, 4]], [['a', 0, 4], ['b-2', 4, 7], ['c', 7, 9]], [['m', 0, 3], ['n', 9, 10]]]);
});

test('cross dissolve takes the incoming clip\'s linked sound along: its head on a sound track below, the sounds crossfade', () => {
  const value = film(
    [['a', 0, 4, { link: 'la' }], ['b', 4, 8, { link: 'lb' }]],
    [['as', 0, 4, { sound: true, link: 'la' }], ['bs', 4, 8, { sound: true, link: 'lb' }]],
  );
  const { model, facts } = read(value);
  const next = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts()));
  assert.deepEqual(layout(next), [[['b', 3.5, 4]], [['a', 0, 4], ['b-2', 4, 7.5]], [['as', 0, 4], ['bs-2', 4, 7.5]], [['bs', 3.5, 4]]]);
  assert.deepEqual(fades(next), { b: [0.5, 0], as: [0, 0.5], bs: [0.5, 0] });
  const found = read(next);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => x.kind), ['dissolve'], 'the sounds\' crossfade is the dissolve\'s');
  const back = apply(next, planRemoveTransition(found.model, found.facts, findTransitions(found.model, found.facts)[0]!, opts()));
  assert.deepEqual(layout(back), layout(value));
  assert.deepEqual(fades(back), {});
  /* ⌥ (linked off): the picture alone, its sound a hard cut where it was */
  const alone = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts({ linked: false, ripple: false })));
  assert.deepEqual(fades(alone), { b: [0.5, 0] });
  assert.deepEqual(layout(alone)[2], [['as', 0, 4], ['bs', 4, 8]]);
});

test('a dissolve made when both pictures faded is still found, and resized to the outgoing one staying whole', () => {
  const value = film([['b', 3.5, 7.5, { fade: [0.5, 0] }]], [['a', 0, 4, { fade: [0, 0.5] }]]);
  const { model, facts } = read(value);
  const [tr] = findTransitions(model, facts);
  assert.deepEqual(tr && [tr.kind, tr.startMs, tr.endMs], ['dissolve', 3500, 4000]);
  const longer = apply(value, planResizeTransition(model, facts, tr!, 1000, opts()));
  assert.deepEqual(fades(longer), { b: [1, 0] });
  /* a picture under one fading in over its end, but below it: not a dissolve (it would show nothing of it) */
  const under = read(film([['a', 0, 4]], [['b', 3.5, 7.5, { fade: [0.5, 0] }]]));
  assert.deepEqual(findTransitions(under.model, under.facts), []);
});

test('audio crossfade between two sounds: the incoming one\'s head on a track below, overlapping', () => {
  const value = film([['x', 0, 2, { sound: true }], ['y', 2, 5, { sound: true }]]);
  const { model, facts } = read(value);
  const next = apply(value, planTransition(model, facts, 'crossfade', { a: 'x', b: 'y' }, 400, opts({ ripple: false })));
  assert.deepEqual(layout(next), [[['x', 0, 2], ['y-2', 2, 4.6]], [['y', 1.6, 2]]]);
  assert.deepEqual(fades(next), { x: [0, 0.4], y: [0.4, 0] });
  const found = read(next);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => [x.kind, x.on, x.rest]), [['crossfade', 'x', 'y-2']]);
});

test('automatic crossfades batch every eligible picture cut into one undoable edit', () => {
  const value = film([['a', 0, 4], ['b', 4, 8], ['c', 8, 12]]);
  const { model, facts } = read(value);
  const plan = planAutomaticCrossfades(value as never, model, facts, 500, opts());
  assert.equal(plan.count, 2);
  const next = apply(value, plan);
  assert.deepEqual(layout(next), [[['b', 3.5, 4], ['c', 7, 7.5]], [['a', 0, 4], ['b-2', 4, 7.5], ['c-2', 7.5, 11]]]);
  assert.deepEqual(fades(next), { b: [0.5, 0], c: [0.5, 0] });
  const found = read(next);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => [x.kind, x.a, x.b, x.rest]), [['dissolve', 'a', 'b', 'b-2'], ['dissolve', 'b-2', 'c', 'c-2']]);
  assert.deepEqual(planAutomaticCrossfades(next as never, found.model, found.facts, 500, opts()), { ops: [], count: 0 });
});

test('automatic audio crossfades batch adjacent sounds with both sides fading', () => {
  const value = film([['x', 0, 2, { sound: true }], ['y', 2, 5, { sound: true }], ['z', 5, 7, { sound: true }]]);
  const { model, facts } = read(value);
  const plan = planAutomaticCrossfades(value as never, model, facts, 400, opts());
  assert.equal(plan.count, 2);
  const next = apply(value, plan);
  assert.deepEqual(layout(next), [[['x', 0, 2], ['y-2', 2, 4.6], ['z-2', 4.6, 6.2]], [['y', 1.6, 2], ['z', 4.2, 4.6]]]);
  assert.deepEqual(fades(next), { x: [0, 0.4], y: [0.4, 0], 'y-2': [0, 0.4], z: [0.4, 0] });
  const found = read(next);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => [x.kind, x.a, x.b, x.rest]), [['crossfade', 'x', 'y', 'y-2'], ['crossfade', 'y-2', 'z', 'z-2']]);
});

test('automatic crossfades leave an existing transition unchanged', () => {
  const value = film([['a', 0, 4], ['b', 4, 8]]);
  const { model, facts } = read(value);
  const next = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts()));
  const found = read(next);
  assert.deepEqual(planAutomaticCrossfades(next as never, found.model, found.facts, 500, opts()), { ops: [], count: 0 });
});

test('automatic crossfades skip locked tracks', () => {
  const value = film({ locked: true, clips: [['a', 0, 4], ['b', 4, 8]] });
  const { model, facts } = read(value);
  assert.deepEqual(planAutomaticCrossfades(value as never, model, facts, 500, opts()), { ops: [], count: 0 });
});

test('automatic crossfades keep simultaneous cuts distinct and idempotent', () => {
  const value = film([['a', 0, 4], ['b', 4, 8]], [['x', 0, 4], ['y', 4, 8]], []);
  const { model, facts } = read(value);
  model[2]!.role = 'video';
  const plan = planAutomaticCrossfades(value as never, model, facts, 500, opts({ ripple: false }), (now, track) => magnetOn(now, track, true));
  assert.equal(plan.count, 2);
  const next = apply(value, plan);
  const found = read(next);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => [x.a, x.b, x.rest]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [['a', 'b', 'b-2'], ['x', 'y', 'y-2']]);
  assert.deepEqual(planAutomaticCrossfades(next as never, found.model, found.facts, 500, opts({ ripple: false }), (now, track) => magnetOn(now, track, true)), { ops: [], count: 0 });
});

test('automatic crossfades skip a cut whose clips cannot hold the requested duration', () => {
  const value = film([['a', 0, 1], ['b', 1, 1.1]]);
  const { model, facts } = read(value);
  assert.deepEqual(planAutomaticCrossfades(value as never, model, facts, 500, opts()), { ops: [], count: 0 });
});

test('automatic crossfades preserve authored fades', () => {
  const value = film([['a', 0, 4, { fade: [0, 0.2] }], ['b', 4, 8]]);
  const { model, facts } = read(value);
  assert.deepEqual(planAutomaticCrossfades(value as never, model, facts, 500, opts()), { ops: [], count: 0 });
});

test('automatic crossfades preserve an explicit hard-overlap marker', () => {
  const value = film([['a', 0, 4], ['b', 4, 8, { fade: [0, 0] }]]);
  const { model, facts } = read(value);
  assert.deepEqual(planAutomaticCrossfades(value as never, model, facts, 500, opts()), { ops: [], count: 0 });
});

test('a cut is a dip only when the two fades are one pair: uneven fades stay each clip\'s own', () => {
  /* the same half on both sides: made a dip (the menu writes both halves, planTransition) */
  const pair = read(film([['a', 0, 4, { fade: [0, 0.5] }], ['b', 4, 8, { fade: [0.5, 0] }]]));
  assert.deepEqual(findTransitions(pair.model, pair.facts).map((x) => x.kind), ['dip-black']);
  /* a long fade-out into a short fade-in: two fades and a cut, no dip to read into it */
  const uneven = read(film([['a', 0, 4, { fade: [0, 2] }], ['b', 4, 8, { fade: [0.5, 0] }]]));
  assert.deepEqual(findTransitions(uneven.model, uneven.facts), []);
  /* a fade-out alone is that clip's fade, not a dip with the clip that happens to start where it ends */
  const lone = read(film([['a', 0, 4, { fade: [0, 1] }], ['b', 4, 8]]));
  assert.deepEqual(findTransitions(lone.model, lone.facts), []);
});

test('dips: half the length each side of the cut, nothing moves; to white over a white page cut in below', () => {
  const value = film([['a', 0, 4], ['b', 4, 8]], [['bg', 0, 2]]);
  const { model, facts } = read(value);
  const black = apply(value, planTransition(model, facts, 'dip-black', { a: 'a', b: 'b' }, 1000, opts()));
  assert.deepEqual(layout(black), layout(value));
  assert.deepEqual(fades(black), { a: [0, 0.5], b: [0.5, 0] });
  const found = read(black);
  assert.deepEqual(findTransitions(found.model, found.facts).map((x) => [x.kind, x.startMs, x.endMs, x.on]), [['dip-black', 3500, 4500, 'a']]);

  const white = apply(value, planTransition(model, facts, 'dip-white', { a: 'a', b: 'b' }, 1000, opts()));
  assert.deepEqual(layout(white), [[['a', 0, 4], ['b', 4, 8]], [['bg', 0, 2], ['white', 3.5, 4.5]]], 'below, where the track has room');
  const w = read(white);
  const [tr] = findTransitions(w.model, w.facts);
  assert.deepEqual([tr?.kind, tr?.white], ['dip-white', 'white']);
  const wider = apply(white, planResizeTransition(w.model, w.facts, tr!, 2000, opts()));
  assert.deepEqual(layout(wider)[1], [['bg', 0, 2], ['white', 3, 5]]);
  assert.deepEqual(fades(wider), { a: [0, 1], b: [1, 0] });
  const gone = read(wider);
  const back = apply(wider, planRemoveTransition(gone.model, gone.facts, findTransitions(gone.model, gone.facts)[0]!, opts()));
  assert.deepEqual(layout(back), layout(value));
  assert.deepEqual(fades(back), {});
});

test('a clip\'s edge with nothing against it: a fade; fade presets; locked tracks refuse', () => {
  const value = film([['a', 0, 4], ['b', 6, 8]], { locked: true, clips: [['k', 0, 4]] });
  const { model, facts } = read(value);
  assert.deepEqual(fades(apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: null }, 500, opts()))), { a: [0, 0.5] });
  assert.deepEqual(fades(apply(value, planTransition(model, facts, 'fade-in', { a: null, b: 'b' }, 300, opts()))), { b: [0.3, 0] });
  assert.deepEqual(fades(apply(value, planTransition(model, facts, 'fade-out', { a: 'a', b: 'b' }, 300, opts()))), { a: [0, 0.3] });
  /* longer than the clip: as long as the clip */
  assert.deepEqual(fades(apply(value, planTransition(model, facts, 'fade-in', { a: null, b: 'b' }, 5000, opts()))), { b: [2, 0] });
  assert.deepEqual(planTransition(model, facts, 'fade-in', { a: null, b: 'k' }, 300, opts()), { error: 'locked' });
});

test('cutNear: the cut under the pointer, or a clip\'s edge alone', () => {
  const { model } = read(film([['a', 0, 4], ['b', 4, 8], ['c', 9, 10]]));
  assert.deepEqual(cutNear(model, 0, 4100, 200), { a: 'a', b: 'b', atMs: 4000 });
  assert.deepEqual(cutNear(model, 0, 8100, 200), { a: 'b', b: null, atMs: 8000 });
  assert.deepEqual(cutNear(model, 0, 8950, 200), { a: null, b: 'c', atMs: 9000 });
  assert.equal(cutNear(model, 0, 6000, 200), null);
});

test('fade handles: dragged inward on the frame grid, never past the other fade; linked clips at the same edge too', () => {
  const clip = { startMs: 1000, endMs: 5000 };
  const frame = 1000 / 30;
  assert.equal(fadeFromPointer('in', 1510, clip, 0, frame), 500);
  assert.equal(fadeFromPointer('in', 900, clip, 0, frame), 0);
  assert.equal(fadeFromPointer('out', 4000, clip, 0, frame), 1000);
  /* the other fade takes 3.5 s: 0.5 s at most, on the grid */
  assert.ok(fadeFromPointer('in', 4900, clip, 3500, frame) <= 500);
  assert.equal(fadeHandleX('in', 500, 200, 0.1), 50);
  assert.equal(fadeHandleX('out', 500, 200, 0.1), 150);
  assert.equal(fadeHandleX('out', 5000, 200, 0.1), 0);
  /* kept inside the clip: no nearer an end than the inset, and a fade longer than that starts at the handle */
  assert.equal(fadeHandleX('in', 0, 200, 0.1, 5), 5);
  assert.equal(fadeHandleX('out', 0, 200, 0.1, 5), 195);
  assert.equal(fadeHandleX('in', 500, 200, 0.1, 5), 50);
  assert.equal(fadeHandleX('out', 5000, 200, 0.1, 5), 5);
  const edits = fadeEdits('out', 800, { id: 'v', startMs: 0, endMs: 4000, fade: [200, 0] }, [
    { id: 's', startMs: 0, endMs: 4000, fade: [0, 0] },
    { id: 'other', startMs: 0, endMs: 3000, fade: [0, 0] },
    { id: 'locked', startMs: 0, endMs: 4000, fade: [0, 0], locked: true },
  ]);
  assert.deepEqual(edits, [
    { clip: 'v', prop: 'fade', value: [0.2, 0.8] },
    { clip: 'v', prop: 'fadeManual', value: [true, true] },
    { clip: 's', prop: 'fade', value: [0, 0.8] },
    { clip: 's', prop: 'fadeManual', value: [false, true] },
  ]);
});

test('ten seconds is a transition\'s default and its cap, even when twenty are typed', () => {
  assert.equal(TRANSITION_MS, 10_000);
  assert.equal(DEFAULT_TRANSITION_MS, 10_000);
  assert.equal(clampTransitionMs(20_000, 60_000, 60_000), 10_000, 'a long pair is still held to ten seconds');
  assert.equal(clampTransitionMs(20_000, 4_000, 60_000), 2_000, 'a short neighbour still wins over the cap');
  /* the plan takes the same cap: a transition over a long cut is ten seconds of overlap, not twenty */
  const value = film([['a', 0, 30], ['b', 30, 60]]);
  const { model, facts } = read(value);
  const made = apply(value, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 20_000, opts()));
  const found = read(made);
  const [tr] = findTransitions(found.model, found.facts);
  assert.deepEqual([tr?.startMs, tr?.endMs], [20_000, 30_000], 'the overlap is ten seconds, not twenty');
});

test('a dip takes at most five seconds on each side, however long the transition asked for', () => {
  const value = film([['a', 0, 30], ['b', 30, 60]]);
  const { model, facts } = read(value);
  const dipped = apply(value, planTransition(model, facts, 'dip-black', { a: 'a', b: 'b' }, 20_000, opts()));
  assert.deepEqual(fades(dipped), { a: [0, 5], b: [5, 0] });
  /* resizing an existing dip obeys the same five-second side */
  const first = read(apply(value, planTransition(model, facts, 'dip-black', { a: 'a', b: 'b' }, 1_000, opts())));
  const [tr] = findTransitions(first.model, first.facts);
  const widened = apply(value, planResizeTransition(first.model, first.facts, tr!, 20_000, opts()));
  assert.deepEqual(fades(widened), { a: [0, 5], b: [5, 0] });
});

test('a tile clicked: the cut between two selected clips, else the nearest edge of the selection, else the nearest cut', () => {
  const { model } = read(film([['a', 0, 4], ['b', 4, 8], ['c', 8, 10]], [['m', 0, 10]]));
  assert.deepEqual(cutForClick(model, 'dissolve', ['b', 'c'], 1000, null), { a: 'b', b: 'c' });
  assert.deepEqual(cutForClick(model, 'dissolve', ['b'], 3000, null), { a: 'a', b: 'b' });
  assert.deepEqual(cutForClick(model, 'fade-out', ['b'], 3000, null), { a: 'b', b: 'c' });
  assert.deepEqual(cutForClick(model, 'dissolve', [], 7000, 0), { a: 'b', b: 'c' });
  assert.deepEqual(cutForClick(model, 'fade-in', [], 9500, 1), { a: null, b: 'm' });
  assert.equal(cutForClick(model, 'dissolve', [], 5000, 1), null, 'no cut on that track');
});
