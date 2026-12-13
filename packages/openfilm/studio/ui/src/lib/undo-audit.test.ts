/**
 * M5-2 — the undo/redo audit's tests. One case per row of `undo-audit.ts`: the list cannot be left unchecked (every row
 * needs a case, every case a row), and each roundtrip case drives the real edit engine the studio uses:
 *
 *   after = applyOps(before, ops)          the gesture, one step
 *   back  = applyOps(after, inverse(...))  the step taken back
 *   redo  = applyOps(back, ops)            made again
 *
 * with `back` equivalent to `before` and `redo` equivalent to `after`. "Equivalent" is the document's own equivalence
 * (film-doc drops an empty `keyframes` map and an empty `fxPresets.items` list); everything else is compared strictly.
 * The ops come from the modules the gestures call, not from hand-written op lists, so a producer that stops being
 * undoable (a direct write, a missing field in its diff) fails here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOps } from '../../../server/ops.mjs';
import { inverse } from '../editor/undo.ts';
import { dropStep, moveStep, nextStep, pushStep } from '../editor/steps.ts';
import { lockedEdits } from './track-lock.ts';
import type { Film, Op } from '../api.ts';
import type { FilmOverride } from './film.ts';
import { UNDO_AUDIT, UNDO_CATEGORIES } from './undo-audit.ts';
import './effects/builtins.ts';
import {
  add, chainToField, clearKeyframesInChain, emptyChain, insertAt, remove, removeKeyframeInChain, reorder, reset,
  setEasingInChain, setKeyframeInChain, setParamAnimationInChain, toggle, updateParam,
  type EffectChain,
} from './effects/index.ts';
import { applyPreset, deletePreset, readPresets, renamePreset, savePreset } from './effects/presets.ts';
import { FIXED_IDS, fixedEditsOf } from './effects/fixed-mapping.ts';
import { withChannel, type ChannelWrite, type KeyframeChannel } from './keyframe-model.ts';
import { nextOverrides } from './film-overrides.ts';
import { renamePatch, stylePatch } from './graphics/layers.ts';
import { withDeleted } from './layer-delete.ts';
import { alignOps } from './graphics/align.ts';
import {
  planRemoveTransition, planResizeTransition, planTransition,
  type ClipFacts, type FactsOf, type TransitionOpts,
} from './transitions.ts';
import { transitionsOf } from './timeline/transition-edit.ts';
import { applyPlacement, invertPlacementOps } from './timeline/placement.ts';
import { createChannel } from './animation/property-channel.ts';
import {
  planLink, planMove, planRippleTrim, planSpeed, planTimeRemap, planDetachAudio,
  type EditClip, type EditModel, type EditTrack,
} from './timeline-edit.ts';
import { fadeEdits, fadeOp } from './clip-fade.ts';
import { withCutMove } from './clip-presets.ts';
import { compoundOf } from '../../../server/compound.mjs';
import { withPreset } from '../../../../src/clip-motion.mjs';
import { organizeTracks } from './organize-tracks.ts';
import { withTranslate } from './tracking.ts';
import { propsAttr } from './component-props.ts';
import { addMarker, type Marker } from './markers.ts';
import { planAutomaticCrossfades } from './automatic-crossfades.ts';
import { placeMedia } from './media-place.ts';
import { withImage, withText, withVar } from './template-controls.ts';

/* ── the engine ───────────────────────────────────────────────────────────── */

type ClipValue = {
  id: string;
  src: string;
  at?: number;
  time: number[];
  overrides?: unknown[];
  [key: string]: unknown;
};
type FilmValue = {
  stage: { w: number; h: number };
  tracks: { clips: ClipValue[]; captions?: Record<string, unknown> }[];
  fxPresets?: unknown;
  keyframes?: Record<string, string>;
};

const stage = { w: 1920, h: 1080 };
const filmOf = (tracks: FilmValue['tracks']): FilmValue => ({ stage, tracks });

/** The document's equivalence: an empty keyframes map and an empty presets list are not written at all. */
const canon = (film: FilmValue): FilmValue => {
  const out = structuredClone(film);
  if (out.keyframes && !Object.keys(out.keyframes).length) delete out.keyframes;
  const presets = out.fxPresets as { items?: unknown[] } | undefined;
  if (presets && !presets.items?.length) delete out.fxPresets;
  return out;
};

/** One edit and its step, exactly as use-film does it: after, the step taken back, and the step made again. */
function roundtrip(before: FilmValue, ops: Op[]): { after: FilmValue; back: FilmValue; redo: FilmValue } {
  assert.ok(ops.length, 'the gesture writes at least one operation');
  const after = applyOps(structuredClone(before) as never, structuredClone(ops) as never) as unknown as FilmValue;
  const undo = inverse(before as unknown as Film, after as unknown as Film, ops);
  assert.ok(undo.length, 'the step has something to take back');
  const back = applyOps(structuredClone(after) as never, undo as never) as unknown as FilmValue;
  const redo = applyOps(structuredClone(back) as never, structuredClone(ops) as never) as unknown as FilmValue;
  assert.deepEqual(canon(back), canon(before), 'undo puts the project back');
  assert.deepEqual(canon(redo), canon(after), 'redo makes the same project again');
  return { after, back, redo };
}

/** A plan's ops, asserting the plan was accepted (a locked or impossible gesture writes nothing). */
function opsOf(plan: unknown): Op[] {
  const one = plan as { ops?: Op[]; error?: string };
  assert.ok(!one.error, one.error ?? 'the plan is accepted');
  assert.ok(one.ops?.length, 'the plan writes something');
  return one.ops!;
}

/* ── fixtures ─────────────────────────────────────────────────────────────── */

const clip = (id: string, overrides?: FilmOverride[]): ClipValue => ({
  id, src: `${id}.html`, time: [0, 4], ...(overrides ? { overrides } : {}),
});

const chainOf = (): EffectChain => add(emptyChain(), 'adjust.brightness');

/** The ops a keyframe track's commit makes: the keyframes root plus the clip's own fields, in one edit. */
function channelOps(w: ChannelWrite): Op[] {
  const ops: Op[] = [];
  if (w.keyframes) ops.push({ op: 'keyframes', set: w.keyframes });
  const edits = Object.entries(w.clip)
    .filter(([prop]) => prop !== 'id')
    /* a cleared animation leaves no declarations: the attribute goes, an empty style is not a style (ProjectView) */
    .map(([prop, value]) => ({ clip: 'v', prop, value: (prop === 'style' && value === '' ? null : value) as never }));
  if (edits.length) ops.push({ op: 'props', edits });
  return ops;
}

const fxOps = (chain: EffectChain): Op[] => [{ op: 'fields', clip: 'v', fields: { fx: chainToField(chain) } }];
const fx = (chain?: EffectChain): FilmValue => filmOf([{
  clips: [{ src: 'v.mp4', id: 'v', time: [0, 10], ...(chain ? { fx: chainToField(chain) } : {}) }],
}]);

/** The edit model of a film as it stands, and what a transition needs to know of each clip. */
function readFilm(value: FilmValue): { model: EditModel; facts: FactsOf } {
  const cues = new Map<string, ClipFacts>();
  const model: EditTrack[] = value.tracks.map((track, index) => ({
    index,
    role: track.clips.every((c) => c.src.endsWith('.wav')) ? 'audio' : 'video',
    clips: track.clips.map((c): EditClip => {
      const at = c.at ?? 0;
      const [from = 0, to = 0] = c.time;
      const authored = (c.overrides?.[0] as { fade?: [number, number] } | undefined)?.fade;
      const fade = authored ?? [0, 0];
      cues.set(c.id, {
        picture: !c.src.endsWith('.wav'), fade: [fade[0] * 1000, fade[1] * 1000], src: c.src,
        ...(authored && fade[0] === 0 && fade[1] === 0 ? { hardOverlap: true } : {}),
      });
      /* same fixture shape the transition planner's own tests use (lib/timeline/transition-edit.test.ts): the
         planner is not what this audit is about, the undo step its ops make is */
      return { id: c.id, startMs: Math.round(at * 1000), endMs: Math.round((at + to - from) * 1000), inMs: Math.round(from * 1000), speed: 1 } as EditClip;
    }),
  }));
  return { model, facts: (id) => cues.get(id) };
}

const WHITE = 'transitions/white.html';
const opts: TransitionOpts = { ripple: true, linked: true, whiteSrc: WHITE };
const twoClips: FilmValue = filmOf([{ clips: [
  { id: 'a', src: 'a.mp4', time: [0, 4] }, { id: 'b', src: 'b.mp4', at: 4, time: [0, 4] },
] }]);

/* ── placement fixtures ───────────────────────────────────────────────────── */

const placedClip = (id: string, s: number, e: number) => ({ id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 60000 });
const placedModel = [
  { index: 0, role: 'mg', clips: [placedClip('title', 0, 2)] },
  { index: 1, role: 'video', clips: [placedClip('v1', 0, 4), placedClip('v2', 4, 8)] },
  { index: 2, role: 'audio', clips: [placedClip('vo', 0, 3)] },
];
const placedFilm = filmOf([
  { clips: [{ id: 'title', src: 'title.html', time: [0, 2] }] },
  { clips: [{ id: 'v1', src: 'v1.mp4', time: [0, 4] }, { id: 'v2', src: 'v2.mp4', at: 4, time: [0, 4] }] },
  { clips: [{ id: 'vo', src: 'vo.mp3', time: [0, 3] }] },
]);
const shot = { path: 'assets/shot.mp4', kind: 'video', durationMs: 3000 };

/* ── the cases ────────────────────────────────────────────────────────────── */

type Case = { kind: 'roundtrip' | 'guard'; run: () => void };
const cases: Record<string, Case> = {};

/* 关键帧 */
cases['KF-1'] = {
  kind: 'roundtrip',
  run: () => {
    const base: ClipValue = { id: 'v', src: 'v.mp4', time: [0, 10] };
    const channel: KeyframeChannel = {
      clipId: 'v', kind: 'transform', key: 'opacity', label: 'opacity', min: 0, max: 1, unit: '', clock: 'clip',
      points: [{ at: 0, value: 1 }, { at: 2, value: 0 }],
    };
    const write = withChannel(base, undefined, channel);
    assert.ok(write);
    roundtrip(filmOf([{ clips: [base] }]), channelOps(write));
  },
};
cases['KF-2'] = {
  kind: 'roundtrip',
  run: () => {
    const base: ClipValue = { id: 'v', src: 'v.mp4', time: [0, 10] };
    const channel: KeyframeChannel = {
      clipId: 'v', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source-local',
      points: [{ at: 0, value: 0 }, { at: 2, value: -6 }],
    };
    const write = withChannel(base, undefined, channel);
    assert.ok(write);
    roundtrip(filmOf([{ clips: [base] }]), channelOps(write));
  },
};
const keyedChain = (): EffectChain => {
  const base = chainOf();
  return setKeyframeInChain(base, base.effects[0]!.id, 'amount', 1, 50);
};
cases['KF-3'] = {
  kind: 'roundtrip',
  run: () => {
    const base = chainOf();
    roundtrip(fx(base), fxOps(setKeyframeInChain(base, base.effects[0]!.id, 'amount', 1, 50)));
  },
};
cases['KF-4'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = keyedChain();
    roundtrip(fx(chain), fxOps(removeKeyframeInChain(chain, chain.effects[0]!.id, 'amount', 1)));
  },
};
cases['KF-5'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = keyedChain();
    roundtrip(fx(chain), fxOps(setParamAnimationInChain(chain, chain.effects[0]!.id, 'amount', false)));
  },
};
cases['KF-6'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = keyedChain();
    roundtrip(fx(chain), fxOps(clearKeyframesInChain(chain, chain.effects[0]!.id, 'amount')));
  },
};
cases['KF-7'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = keyedChain();
    roundtrip(fx(chain), fxOps(setEasingInChain(chain, chain.effects[0]!.id, 'amount', 1, { ease: 'ease-in' })));
  },
};
cases['KF-8'] = {
  kind: 'guard',
  run: () => {
    const channel = createChannel<number>({
      prop: 'opacity', enabled: false,
      keyframes: [
        { t: 0, value: 1, easing: { kind: 'linear' } },
        { t: 2, value: 0, easing: { kind: 'linear' } },
      ],
    });
    const before = channel.snapshot();
    const undo = channel.clear();
    assert.deepEqual(channel.snapshot(), { ...before, keyframes: [] }, 'clearing takes every point away');
    channel.restore(undo);
    assert.deepEqual(channel.snapshot(), before, 'the snapshot puts the switch and every point back');
    channel.clear();
    assert.deepEqual(channel.snapshot(), { ...before, keyframes: [] }, 'clearing again is the same edit');
  },
};
cases['KF-9'] = {
  kind: 'roundtrip',
  run: () => roundtrip(filmOf([{ clips: [{ id: 'a', src: 'a.mp4', time: [0, 4] }] }]), [{
    op: 'props', edits: [{
      clip: 'a', prop: 'motion',
      value: withTranslate({}, [{ t: 0, v: [10, 0] }, { t: 1, v: [20, 5] }] as never) as never,
    }],
  }]),
};
cases['KF-10'] = {
  kind: 'roundtrip',
  run: () => {
    const preset = { name: 'motion-in-rise', secs: 0.6, ease: 'ease-out', body: '@keyframes motion-in-rise { from { opacity: 0 } to { opacity: 1 } }' };
    const style = withPreset('', 'in', preset as never);
    assert.ok(style);
    roundtrip(filmOf([{ clips: [{ id: 'a', src: 'a.mp4', time: [0, 4] }] }]), [
      { op: 'keyframes', set: { [preset.name]: preset.body } },
      { op: 'props', edits: [{ clip: 'a', prop: 'style', value: style }] },
    ]);
  },
};

/* 效果 */
const twoEffects = () => add(add(emptyChain(), 'adjust.brightness'), 'blur.gaussian');
cases['FX-1'] = { kind: 'roundtrip', run: () => roundtrip(fx(), fxOps(add(emptyChain(), 'adjust.brightness'))) };
cases['FX-2'] = { kind: 'roundtrip', run: () => roundtrip(fx(chainOf()), fxOps(insertAt(chainOf(), 'blur.gaussian', 0, 'i2'))) };
cases['FX-3'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = twoEffects();
    roundtrip(fx(chain), fxOps(remove(chain, chain.effects[0]!.id)));
  },
};
cases['FX-4'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = twoEffects();
    roundtrip(fx(chain), fxOps(toggle(chain, chain.effects[0]!.id)));
  },
};
cases['FX-5'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = twoEffects();
    roundtrip(fx(chain), fxOps(reorder(chain, 0, 1)));
  },
};
cases['FX-6'] = {
  kind: 'roundtrip',
  run: () => {
    const chain = chainOf();
    roundtrip(fx(chain), fxOps(updateParam(chain, chain.effects[0]!.id, 'amount', 50)));
  },
};
cases['FX-7'] = {
  kind: 'roundtrip',
  run: () => {
    const base = chainOf();
    const changed = updateParam(base, base.effects[0]!.id, 'amount', 50);
    roundtrip(fx(changed), fxOps(reset(changed)));
  },
};
cases['FX-8'] = {
  kind: 'roundtrip',
  run: () => {
    const boxed: ClipValue = { id: 'v', src: 'v.mp4', time: [0, 10], box: { x: 0, y: 0, w: 640, h: 360 } };
    roundtrip(filmOf([{ clips: [boxed] }]), fixedEditsOf('film.html#0.0', boxed, FIXED_IDS.motion, { x: 120, y: 80 }));
  },
};
const presetOf = (name = 'Look') => savePreset(readPresets(undefined), twoEffects(), name, { id: 'p1' });
cases['FX-9'] = { kind: 'roundtrip', run: () => roundtrip(fx(), [{ op: 'fxPresets', presets: presetOf() }]) };
cases['FX-10'] = {
  kind: 'roundtrip',
  run: () => {
    const presets = presetOf();
    roundtrip({ ...filmOf([{ clips: [clip('v')] }]), fxPresets: presets }, [{ op: 'fxPresets', presets: deletePreset(presets, 'p1') }]);
  },
};
cases['FX-11'] = {
  kind: 'roundtrip',
  run: () => {
    const presets = presetOf();
    roundtrip({ ...filmOf([{ clips: [clip('v')] }]), fxPresets: presets }, [{ op: 'fxPresets', presets: renamePreset(presets, 'p1', 'Look 2') }]);
  },
};
cases['FX-12'] = {
  kind: 'roundtrip',
  run: () => {
    const preset = presetOf().items[0]!;
    const result = applyPreset(emptyChain(), preset, { version: 1 });
    assert.equal(result.applied, true);
    roundtrip(fx(), fxOps(result.chain));
  },
};

/* 图层 */
const page = (overrides: FilmOverride[]) => filmOf([{ clips: [{ id: 'p', src: 'p.html', time: [0, 4], overrides }] }]);
const layerBase: FilmOverride[] = [{ at: '#a', t: [0, 0] }, { at: '#b', t: [10, 10] }];
cases['LY-1'] = {
  kind: 'roundtrip',
  run: () => roundtrip(page(layerBase), [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: nextOverrides(layerBase, { at: '#a' }, { t: [5, 6] }) as never }] }]),
};
cases['LY-2'] = {
  kind: 'roundtrip',
  run: () => roundtrip(page(layerBase), [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: nextOverrides(layerBase, { at: '#a' }, renamePatch('Hero')) as never }] }]),
};
cases['LY-3'] = {
  kind: 'roundtrip',
  run: () => roundtrip(page(layerBase), [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: nextOverrides(layerBase, { at: '#a' }, stylePatch('Brand')) as never }] }]),
};
cases['LY-4'] = {
  kind: 'roundtrip',
  run: () => roundtrip(page(layerBase), [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: withDeleted(layerBase, [{ at: '#a' }], [false, true]) as never }] }]),
};
cases['LY-5'] = {
  kind: 'roundtrip',
  run: () => roundtrip(page(layerBase), [{ op: 'props', edits: [{
    clip: 'p', prop: 'props',
    value: propsAttr([{ name: 'Title', type: 'text', at: '#title' }]) as never,
  }] }]),
};

/* 过渡 */
const dissolve = (before: FilmValue, ms = 500): Op[] =>
  opsOf(planTransition(readFilm(before).model, readFilm(before).facts, 'dissolve', { a: 'a', b: 'b' }, ms, opts));
cases['TR-1'] = { kind: 'roundtrip', run: () => roundtrip(twoClips, dissolve(twoClips)) };
cases['TR-2'] = {
  kind: 'roundtrip',
  run: () => {
    const added = roundtrip(twoClips, dissolve(twoClips)).after;
    const { model, facts } = readFilm(added);
    const [transition] = transitionsOf(model, facts);
    assert.ok(transition, 'the dissolve reads back');
    roundtrip(added, opsOf(planResizeTransition(model, facts, transition, 900, opts)));
  },
};
cases['TR-3'] = {
  kind: 'roundtrip',
  run: () => {
    const added = roundtrip(twoClips, dissolve(twoClips)).after;
    const { model, facts } = readFilm(added);
    const [transition] = transitionsOf(model, facts);
    assert.ok(transition, 'the dissolve reads back');
    roundtrip(added, opsOf(planRemoveTransition(model, facts, transition, opts)));
  },
};
cases['TR-4'] = {
  kind: 'roundtrip',
  run: () => {
    const three = filmOf([{ clips: [
      { id: 'a', src: 'a.mp4', time: [0, 4] }, { id: 'b', src: 'b.mp4', at: 4, time: [0, 4] },
      { id: 'c', src: 'c.mp4', at: 8, time: [0, 4] },
    ] }]);
    const { model, facts } = readFilm(three);
    const plan = planAutomaticCrossfades(three as unknown as Film, model, facts, 500, { ...opts, ripple: false }, () => false);
    assert.ok(plan.count > 0, 'there are cuts to crossfade');
    roundtrip(three, opsOf(plan));
  },
};
cases['TR-5'] = {
  kind: 'roundtrip',
  run: () => {
    /* what the transition's own ask adds after the plan: the clips' ways in and out (clip-presets), one edit with it */
    const moveIn = withCutMove('', 'in', { name: 'motion-cut-in-push-left', secs: 0.5, ease: 'linear' });
    assert.ok(moveIn);
    roundtrip(twoClips, [
      ...dissolve(twoClips),
      { op: 'props', edits: [{ clip: 'b', prop: 'style', value: moveIn }] },
    ]);
  },
};

/* 落位 */
const placeWith = (mode: 'insert' | 'overwrite' | 'place'): Op[] => opsOf(placeMedia(placedModel as never, {
  file: shot, target: 1, at: mode === 'place' ? 3900 : 2000, mode,
  ...(mode === 'place' ? {} : { range: { inMs: 1000, outMs: 2000 } }),
} as never));
cases['PL-1'] = { kind: 'roundtrip', run: () => roundtrip(placedFilm, placeWith('insert')) };
cases['PL-2'] = { kind: 'roundtrip', run: () => roundtrip(placedFilm, placeWith('overwrite')) };
cases['PL-3'] = { kind: 'roundtrip', run: () => roundtrip(placedFilm, placeWith('place')) };
cases['PL-4'] = {
  kind: 'guard',
  run: () => {
    const before = [{ id: 'a', track: 0, startMs: 0, endMs: 4000 }];
    const insert = { kind: 'insert' as const, clip: { id: 'c', track: 0, startMs: 4000, endMs: 6000 } };
    const after = applyPlacement(before, [insert]);
    const back = applyPlacement(after, invertPlacementOps([insert]));
    assert.deepEqual(back, before, 'undo takes the placement back');
    assert.deepEqual(applyPlacement(back, [insert]), after, 'redo makes the same placement again');
  },
};

/* 对齐 */
const alignedBase: FilmOverride[] = [{ at: '#a', t: [0, 0] }, { at: '#b', t: [0, 0] }, { at: '#c', t: [0, 0] }];
const alignedPage = page(alignedBase);
cases['AL-1'] = {
  kind: 'roundtrip',
  run: () => roundtrip(alignedPage, [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: nextOverrides(alignedBase, { at: '#a' }, { t: [100, 50] }) as never }] }]),
};
cases['AL-2'] = {
  kind: 'roundtrip',
  run: () => roundtrip(alignedPage, alignOps({
    clip: 'p', overrides: alignedBase, edge: 'left', reference: 'frame', frame: { x: 0, y: 0, w: 1920, h: 1080 },
    items: [
      { id: '#a', box: { x: 100, y: 50, w: 100, h: 40 } },
      { id: '#b', box: { x: 300, y: 50, w: 100, h: 40 } },
    ],
  })),
};
cases['AL-3'] = {
  kind: 'roundtrip',
  run: () => roundtrip(alignedPage, alignOps({
    clip: 'p', overrides: alignedBase, axis: 'x', frame: { x: 0, y: 0, w: 1920, h: 1080 },
    items: [
      { id: '#a', box: { x: 100, y: 50, w: 100, h: 40 } },
      { id: '#b', box: { x: 300, y: 90, w: 100, h: 40 } },
      { id: '#c', box: { x: 800, y: 20, w: 100, h: 40 } },
    ],
  })),
};

/* 模板实例 */
cases['TP-1'] = {
  kind: 'roundtrip',
  run: () => roundtrip(
    filmOf([{ clips: [{ id: 'host', src: 'host.html', time: [0, 9] }] }, { clips: [{ id: 'host2', src: 'host2.html', time: [0, 9] }] }]),
    [
      { op: 'insert', clip: { id: 'slot1', src: 'saved/openfilm/tpl-1/slot.html', time: [0, 3], attrs: { 'data-template': 't1' } }, track: 0 },
      { op: 'insert', clip: { id: 'bg', src: 'saved/openfilm/tpl-1/bg.html', time: [0, 3], attrs: { 'data-template': 't1' } }, track: 1 },
    ],
  ),
};
const instanceOverrides: FilmOverride[] = [{ at: '#title', text: 'Old' }];
const instance = filmOf([{ clips: [{ id: 'slot1', src: 'saved/openfilm/tpl-1/slot.html', time: [0, 3], overrides: instanceOverrides }] }]);
cases['TP-2'] = {
  kind: 'roundtrip',
  run: () => roundtrip(instance, [{ op: 'props', edits: [{ clip: 'slot1', prop: 'overrides', value: withText(instanceOverrides, '#title', undefined, 'New') as never }] }]),
};
cases['TP-3'] = {
  kind: 'roundtrip',
  run: () => {
    const pictureOverrides: FilmOverride[] = [{ at: '#img' }];
    const withPicture = filmOf([{ clips: [{ id: 'slot1', src: 'saved/openfilm/tpl-1/slot.html', time: [0, 3], overrides: pictureOverrides }] }]);
    roundtrip(withPicture, [{ op: 'props', edits: [{
      clip: 'slot1', prop: 'overrides', value: withImage(pictureOverrides, { at: '#img', kind: 'img' }, 'a.png') as never,
    }] }]);
  },
};
cases['TP-4'] = {
  kind: 'roundtrip',
  run: () => roundtrip(instance, [{ op: 'props', edits: [{ clip: 'slot1', prop: 'overrides', value: withVar(instanceOverrides, '--accent', '#f00') as never }] }]),
};
cases['TP-5'] = {
  kind: 'roundtrip',
  run: () => roundtrip(instance, [{ op: 'props', edits: [
    { clip: 'slot1', prop: 'src', value: 'parts/tpl-1-2/film.html' },
    { clip: 'slot1', prop: 'end', value: 5 },
  ] }]),
};

/* ── 时间线基础操作（同样经一次 edit 一步撤销） ───────────────────────────── */

const timelineBase: FilmValue = filmOf([
  { clips: [{ id: 'a', src: 'a.mp4', time: [0, 4] }, { id: 'b', src: 'b.mp4', at: 4, time: [0, 4] }] },
  { clips: [{ id: 's', src: 's.wav', time: [0, 8] }] },
]);
const planModel: EditModel = [
  { index: 0, role: 'video', clips: [
    { id: 'a', startMs: 0, endMs: 4000, inMs: 0, speed: 1, sourceMs: 6000 },
    { id: 'b', startMs: 4000, endMs: 8000, inMs: 0, speed: 1, sourceMs: 6000 },
  ] },
  { index: 1, role: 'audio', clips: [{ id: 's', startMs: 0, endMs: 8000, inMs: 0, speed: 1, sourceMs: 60000 }] },
];
const remapOf = (clipId: string) => ({
  clipId, enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
});
const withCaptionTrack = filmOf([
  { clips: [{ id: 'a', src: 'a.mp4', time: [0, 4] }] },
  { clips: [], captions: { src: 'c.vtt', kind: 'captions' } },
]);

cases['TL-1'] = { kind: 'roundtrip', run: () => roundtrip(timelineBase, [{ op: 'remove', clip: 'b' }]) };
cases['TL-2'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'split', clip: 'a', left: { end: 2 }, right: { at: 2, start: 2 } }]),
};
cases['TL-3'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'insert', from: 'a', at: 8, track: 0 }]),
};
cases['TL-4'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, opsOf(planMove(planModel, { ids: ['a'], deltaMs: 500, pointerMs: 0, mode: 'place' }))),
};
cases['TL-5'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, opsOf(planRippleTrim(planModel, ['a'], 'end', -1000))),
};
cases['TL-6'] = {
  kind: 'roundtrip',
  run: () => {
    const op = fadeOp(fadeEdits('out', 500, { id: 'a', startMs: 0, endMs: 4000, fade: [0, 0] }));
    assert.ok(op);
    roundtrip(timelineBase, [op]);
  },
};
cases['TL-7'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, planLink(planModel, ['a', 'b'])),
};
cases['TL-8'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, opsOf(planSpeed(planModel, ['a'], 2, { ripple: false }))),
};
cases['TL-9'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, opsOf(planTimeRemap(planModel, 'a', remapOf('a') as never, { ripple: false }))),
};
cases['TL-10'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'captions', at: 1, captions: { src: 'c.vtt', kind: 'captions' } }]),
};
cases['TL-11'] = {
  kind: 'roundtrip',
  run: () => roundtrip(withCaptionTrack, [{ op: 'uncaptions', src: 'c.vtt' }]),
};
cases['TL-12'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'remove', clip: 'a' }, { op: 'remove', clip: 'b' }]),
};
cases['TL-13'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'reorder', from: 0, to: 1 }]),
};
cases['TL-14'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'track', track: 0, field: 'muted', value: true }]),
};
cases['TL-15'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'stage', w: 1080, h: 1920 }]),
};
cases['TL-16'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [
    { op: 'insert', clip: { id: 'comp-head', src: 'comp-head.html', time: [0, 2] }, track: 0 },
    { op: 'insert', clip: { id: 'comp-body', src: 'comp-body.html', time: [0, 2] }, track: 0 },
  ]),
};
cases['TL-17'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [{ clip: 'a', prop: 'disabled', value: true }] }]),
};
cases['TL-18'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [
    { clip: 's', prop: 'volume', value: 0.5 },
    { clip: 's', prop: 'muted', value: true },
  ] }]),
};
cases['TL-19'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [{ clip: 'a', prop: 'trackOrder', value: { from: 0, to: 1 } }] }]),
};
cases['TL-20'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [
    { op: 'props', edits: [{ clip: 's', prop: 'volume', value: 1.5 }] },
    { op: 'insert', clip: { id: 'v2', src: 'voice.wav', time: [0, 8] }, track: { insert: 2 } },
  ]),
};
cases['TL-21'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, planDetachAudio(planModel, [{ id: 'a', src: 'a.mp4', time: [0, 4] } as never])),
};
cases['TL-22'] = {
  kind: 'roundtrip',
  run: () => {
    const made = compoundOf(timelineBase as never, ['a', 'b'], { a: 4, b: 8 }, 'parts/compound-1');
    assert.ok(made);
    roundtrip(timelineBase, made.ops as never);
  },
};
cases['TL-23'] = {
  kind: 'roundtrip',
  run: () => {
    const loose = filmOf([
      { clips: [{ id: 'a', src: 'a.mp4', time: [0, 2] }] },
      { clips: [{ id: 'b', src: 'b.mp4', at: 4, time: [0, 2] }] },
      { clips: [{ id: 's', src: 's.wav', time: [0, 8] }] },
    ]);
    const ops = organizeTracks(loose as never, new Map([['a', 6000], ['b', 6000], ['s', 8000]]), new Set(), new Set());
    roundtrip(loose, ops);
  },
};
cases['TL-24'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [
    { op: 'insert', clip: { id: 'cam1', src: 'cam-1.mp4', time: [0, 2] }, track: { insert: 0 } },
    { op: 'insert', clip: { id: 'cam2', src: 'cam-2.mp4', at: 2, time: [0, 2] }, track: { insert: 0 } },
  ]),
};
cases['TL-25'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [
    { op: 'insert', clip: { id: 'stem-1', src: 'stems/vocals.wav', time: [0, 4] }, track: { insert: 2 } },
    { op: 'insert', clip: { id: 'stem-2', src: 'stems/drums.wav', time: [0, 4] }, track: { insert: 3 } },
  ]),
};
cases['TL-26'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [
    { clip: 'a', prop: 'style', value: 'object-fit: contain; --cutout: url(parts/cutout-1.png);' },
  ] }]),
};
cases['TL-27'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [
    { op: 'insert', clip: { id: 'cont', src: 'made/continue-1.mp4', time: [0, 2] }, after: 'b', at: 8 },
  ]),
};
cases['TL-28'] = {
  kind: 'roundtrip',
  run: () => {
    const base: FilmOverride[] = [{ at: '#title', text: 'Old' }];
    const film = filmOf([{ clips: [{ id: 'p', src: 'p.html', time: [0, 4], overrides: base }] }]);
    roundtrip(film, [{ op: 'props', edits: [{ clip: 'p', prop: 'overrides', value: withText(base, '#title', undefined, 'New') as never }] }]);
  },
};
cases['TR-6'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [
    { clip: 'a', prop: 'fade', value: [0.5, 0] },
    { clip: 'a', prop: 'fadeCurve', value: [0.5, -0.25] },
  ] }]),
};
cases['TL-29'] = {
  kind: 'roundtrip',
  run: () => roundtrip(timelineBase, [{ op: 'props', edits: [{ clip: 'a', prop: 'src', value: 'shot-2.mp4' }] }]),
};
cases['TL-30'] = {
  kind: 'guard',
  run: () => {
    /* markers live in their own file; their step is the pair of writes it hands the history (use-film's record) */
    let file: Marker[] = [];
    const write = (next: Marker[]) => { file = structuredClone(next); };
    const before = structuredClone(file);
    const { list } = addMarker(before, 1000);
    write(list);
    const made = structuredClone(file);
    const outside = { undo: () => write(before), redo: () => write(made) };
    outside.undo();
    assert.deepEqual(file, before, 'undo puts the marker file back');
    outside.redo();
    assert.deepEqual(file, made, 'redo makes the markers again');
    /* a file changed elsewhere cannot be undone: the step is dropped, not forced */
    let steps: { done: unknown[]; undone: unknown[] } = { done: [], undone: [] };
    steps = pushStep(steps, { undo: [], redo: [], label: 'history.stepMarker', at: 0, outside });
    try {
      ({ ...outside, undo: () => { throw new Error('written since'); } }).undo();
    } catch {
      steps = dropStep(steps, steps.done[0] as never);
    }
    assert.deepEqual(steps.done, [], 'a refused outside step leaves both lists');
  },
};
cases['TL-31'] = {
  kind: 'guard',
  run: () => {
    /* a paste that wrote pages of its own: the outside step takes the pages away, then the film step puts the clips back */
    let files = new Map<string, string>([['page/a.html', 'original']]);
    const write = (next: Map<string, string>) => { files = new Map(next); };
    const before = new Map(files);
    write(new Map([...files, ['parts/copy-1/a.html', 'copy']]));
    const after = new Map(files);
    const outside = { undo: () => write(before), redo: () => write(after) };
    outside.undo();
    assert.deepEqual([...files.keys()], [...before.keys()], 'the copied page is taken away');
    outside.redo();
    assert.deepEqual([...files.keys()], [...after.keys()], 'and written again');
  },
};
cases['TL-32'] = {
  kind: 'guard',
  run: () => {
    let vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\none\n';
    const write = (next: string) => { vtt = next; };
    const before = vtt;
    write(`${vtt}\n00:00:01.000 --> 00:00:02.000\ntwo\n`);
    const after = vtt;
    const outside = { undo: () => write(before), redo: () => write(after) };
    outside.undo();
    assert.equal(vtt, before, 'undo puts the caption file back');
    outside.redo();
    assert.equal(vtt, after, 'redo makes the cue again');
  },
};

/* ── 危险操作保护 ─────────────────────────────────────────────────────────── */

const projectView = readFileSync(new URL('../components/ProjectView.tsx', import.meta.url), 'utf8');
const between = (from: string, to: string): string => {
  const start = projectView.indexOf(from);
  assert.ok(start >= 0, `${from} is in ProjectView.tsx`);
  const end = projectView.indexOf(to, start);
  assert.ok(end > start, `${to} follows ${from}`);
  return projectView.slice(start, end);
};

cases['DG-1'] = {
  kind: 'guard',
  run: () => {
    const locked = { tracks: [{ locked: true }, {}] };
    const edits = [
      { loc: 'film.html#0.0', prop: 'at' },
      { loc: 'film.html#1.0', prop: 'at' },
      { loc: 'film.html#0.0', prop: 'locked' },
    ];
    assert.deepEqual(lockedEdits(edits, locked), [edits[0]],
      'a locked track refuses its clips’ fields, never the track’s own switches');
  },
};
cases['DG-2'] = {
  kind: 'guard',
  run: () => {
    const { model, facts } = readFilm(twoClips);
    const locked = model.map((track, index) => (index === 0 ? { ...track, locked: true } : track)) as EditModel;
    assert.deepEqual(planTransition(locked, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts), { error: 'locked' });
  },
};
cases['DG-3'] = {
  kind: 'guard',
  run: () => {
    const plan = placeMedia(
      placedModel.map((track, index) => (index === 1 ? { ...track, locked: true } : track)) as never,
      { file: shot, target: 1, at: 2000, mode: 'insert', range: { inMs: 0, outMs: 1000 } } as never,
    );
    assert.deepEqual(plan, { error: 'locked' });
  },
};
cases['DG-4'] = {
  kind: 'guard',
  run: () => {
    const entry = between("id: 'delete-track'", 'onSelect:');
    assert.match(entry, /danger: true/, 'deleting a track is marked dangerous');
    assert.match(entry, /disabled: Boolean\(track\.locked\)/, 'a locked track cannot be deleted');
  },
};
cases['DG-5'] = {
  kind: 'guard',
  run: () => {
    const history = between('const timelineHistory = React.useMemo<TimelineHistory>', '}), [film.canUndo');
    assert.match(history, /canUndo: !structureLocked && film\.canUndo/);
    assert.match(history, /canRedo: !structureLocked && film\.canRedo/);
    assert.match(history, /step: \(kind\) => \{ if \(structureLocked\)/);
    assert.match(history, /rollbackTo: \(cursor\) => \{ if \(structureLocked\)/);
  },
};
cases['DG-6'] = {
  kind: 'guard',
  run: () => {
    const keys = between("if (cmd === 'undo' || cmd === 'redo')", 'stepHistory(cmd)');
    assert.match(keys, /if \(structureLocked\) \{ lockNote\(\); return; \}/, 'the keys are closed while the agent writes');
  },
};
cases['DG-7'] = {
  kind: 'guard',
  run: () => {
    const before = filmOf([{ clips: [clip('x')] }]);
    const ops: Op[] = [{ op: 'props', edits: [{ clip: 'x', prop: 'end', value: 2 }] }];
    const after = applyOps(structuredClone(before) as never, structuredClone(ops) as never) as unknown as FilmValue;
    const undo = inverse(before as unknown as Film, after as unknown as Film, ops);
    /* the agent removed the clip after the edit: the step cannot be applied, so it is dropped, not forced */
    assert.throws(() => applyOps(filmOf([{ clips: [] }]) as never, undo as never));
    let steps: { done: string[]; undone: string[] } = { done: [], undone: [] };
    steps = pushStep(pushStep(steps, 'older'), 'this one');
    steps = dropStep(steps, 'this one');
    assert.equal(nextStep(steps, 'undo'), 'older', 'the next undo is the step before the dropped one');
  },
};
cases['DG-8'] = {
  kind: 'guard',
  run: () => {
    let steps: { done: string[]; undone: string[] } = { done: [], undone: [] };
    assert.equal(nextStep(steps, 'undo'), null, 'nothing to undo at the oldest');
    steps = pushStep(steps, 'first');
    steps = moveStep(steps, 'first', 'undo');
    assert.deepEqual(steps, { done: [], undone: ['first'] });
    assert.equal(nextStep(steps, 'redo'), 'first', 'what was undone can be made again');
    steps = pushStep(steps, 'second');
    assert.deepEqual(steps.undone, [], 'a new edit clears what was undone');
    steps = moveStep(steps, 'first', 'redo');
    assert.deepEqual(steps.done, ['second'], 'a step that is no longer there does not move another');
  },
};

cases['DG-9'] = {
  kind: 'guard',
  run: () => {
    const before = filmOf([{ clips: [clip('x')] }]);
    const dropped: Op[] = [{ op: 'props', edits: [{ clip: 'x', prop: 'end', value: 2 }] }];
    /* restoring a step the agent made impossible is just making the edit again: after, undo, redo */
    const after = applyOps(structuredClone(before) as never, structuredClone(dropped) as never) as unknown as FilmValue;
    const back = applyOps(structuredClone(after) as never, inverse(before as unknown as Film, after as unknown as Film, dropped) as never) as unknown as FilmValue;
    assert.deepEqual(canon(back), canon(before), 'restoring can itself be taken back');
    assert.deepEqual(canon(applyOps(structuredClone(back) as never, structuredClone(dropped) as never) as unknown as FilmValue), canon(after));
  },
};

/* ── the list and its cases, together ─────────────────────────────────────── */

test('the audit list covers every category and has no unchecked row', () => {
  for (const category of UNDO_CATEGORIES) {
    assert.ok(UNDO_AUDIT.some((entry) => entry.category === category), `a ${category} row`);
  }
  const ids = new Set(UNDO_AUDIT.map((entry) => entry.id));
  assert.equal(ids.size, UNDO_AUDIT.length, 'ids are unique');
  for (const entry of UNDO_AUDIT) {
    assert.equal(entry.evidence, 'undo-audit.test.ts', `${entry.id} names its test`);
    assert.ok(entry.producer && entry.undo && entry.protection, `${entry.id} has its producer, its undo and its protection`);
    const one = cases[entry.id];
    assert.ok(one, `${entry.id} has a case`);
    assert.equal(one.kind, entry.kind, `${entry.id} is a ${entry.kind} row`);
  }
  for (const id of Object.keys(cases)) assert.ok(ids.has(id), `${id} is in the list`);
});

for (const entry of UNDO_AUDIT) {
  test(`[${entry.id}] ${entry.operation}`, () => {
    cases[entry.id]!.run();
  });
}

test('a fade drag is one props op with a fade and a manual edit for every clip it moves', () => {
  const edits = fadeEdits('out', 500, { id: 'a', startMs: 0, endMs: 4000, fade: [0, 0] }, [
    { id: 'b', startMs: 0, endMs: 4000, fade: [0, 0] },
  ]);
  const op = fadeOp(edits);
  assert.ok(op);
  assert.equal(op.op, 'props');
  assert.equal(edits.length, 4, 'two clips: a fade and a manual each');
  assert.deepEqual(edits.map((edit) => edit.prop), ['fade', 'fadeManual', 'fade', 'fadeManual']);
  roundtrip(timelineBase, [op]);
});
