import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_IDS } from './defaults.ts';
import {
  animatableParams, bezierAt, chainAt, chainHasKeyframes, clearKeyframes, clearKeyframesInChain, easeAt, easeCss, EASE_CURVES, filmTimeOf,
  isAnimatableParam, isKeyframeOff, keyframeEntries, keyframeTimesOf, keyframesOf, localTimeOf, neighborKeyframes,
  removeKeyframe, removeKeyframeInChain, setKeyframe, setKeyframeInChain, setParamAnimation, setParamAnimationInChain,
  shiftKeyframes, sourceTimeOf, trimKeyframes, valueAt,
} from './keyframes.ts';
import './builtins.ts';
import { effectDefOf } from './registry.ts';
import { chainOf, chainToField } from './serialize.ts';
import { fxAnimationsForFilm } from './export-css.ts';
import type { EffectChain, EffectInstance, Keyframe } from './model.ts';

/** Bezier arithmetic keeps a few decimals: compare a value by what a frame can show. */
const near = (actual: number, expected: number) => assert.ok(
  Math.abs(actual - expected) < 0.01, `${actual} should be about ${expected}`,
);

const inst = (effectId: string, params: Record<string, number> = {}, keyframes?: Record<string, Keyframe[]>): EffectInstance => ({
  id: `i-${effectId}`,
  effectId,
  enabled: true,
  params,
  ...(keyframes ? { keyframes } : {}),
});

const chain = (...effects: EffectInstance[]): EffectChain => ({ effects });

test('a parameter without keyframes reads its default, not zero', () => {
  assert.equal(valueAt(inst(EFFECT_IDS.brightness), 'amount', 3), 0);
  /* the vignette's default is 60, so an un-keyframed read has to be 60 too */
  assert.equal(valueAt(inst(EFFECT_IDS.vignette), 'amount', 3), 60);
  assert.deepEqual(keyframesOf(inst(EFFECT_IDS.brightness), 'amount'), []);
});

test('a single keyframe holds on both sides, and two interpolate linearly between them', () => {
  const one = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 2, value: 40 }] });
  assert.equal(valueAt(one, 'amount', 0), 40);
  assert.equal(valueAt(one, 'amount', 2), 40);
  assert.equal(valueAt(one, 'amount', 99), 40);

  const two = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 0, value: 0 }, { t: 2, value: 100 }] });
  assert.equal(valueAt(two, 'amount', -5), 0, 'before the first keyframe holds the first value');
  assert.equal(valueAt(two, 'amount', 1), 50);
  assert.equal(valueAt(two, 'amount', 9), 100, 'after the last keyframe holds the last value');
  near(valueAt(two, 'amount', 0.5), 25);
});

test('the left keyframe’s ease shapes its segment', () => {
  const eased = (ease: Keyframe['ease']) => inst(EFFECT_IDS.brightness, {}, {
    amount: [{ t: 0, value: 0, ease }, { t: 2, value: 100 }],
  });
  assert.equal(valueAt(eased('linear'), 'amount', 1), 50);
  near(valueAt(eased('ease-in'), 'amount', 1), 31.536);
  near(valueAt(eased('ease-out'), 'amount', 1), 68.464);
  near(valueAt(eased('ease-in-out'), 'amount', 1), 50);
  near(easeAt(undefined, 0.25), 0.25);
  assert.equal(easeAt('ease-in', -4), 0, 'a curve never leaves 0..1');
  assert.equal(easeAt('ease-out', 7), 1);
});

test('the easing names are the curves CSS itself draws, so an export and the preview agree', () => {
  /* these are the CSS definitions: cubic-bezier(0.42, 0, 1, 1) and cubic-bezier(0, 0, 0.58, 1) at one half */
  near(bezierAt(EASE_CURVES['ease-in']!, 0.5), 0.31536);
  near(bezierAt(EASE_CURVES['ease-out']!, 0.5), 0.68464);
  near(bezierAt(EASE_CURVES['ease-in-out']!, 0.5), 0.5);
  assert.equal(easeCss('ease-in'), 'cubic-bezier(0.42, 0, 1, 1)');
  assert.equal(easeCss('ease-out'), 'cubic-bezier(0, 0, 0.58, 1)');
  assert.equal(easeCss(undefined), 'linear');
});

test('writing a keyframe upserts at the same second instead of stacking two', () => {
  const start = inst(EFFECT_IDS.brightness);
  const a = setKeyframe(start, 'amount', 1, 20);
  const b = setKeyframe(a, 'amount', 3, 60);
  const c = setKeyframe(b, 'amount', 1.0004, 40);
  assert.deepEqual(c.keyframes?.amount, [{ t: 1, value: 40 }, { t: 3, value: 60 }]);
  assert.equal(start.keyframes, undefined, 'the input is not mutated');

  /* an ease already on the point survives a value change */
  const withEase = setKeyframe(setKeyframe(start, 'amount', 1, 10), 'amount', 1, 15);
  assert.equal(valueAt(withEase, 'amount', 1), 15);
});

test('an invalid time or value is ignored, not written as NaN', () => {
  const start = inst(EFFECT_IDS.brightness);
  assert.equal(setKeyframe(start, 'amount', Number.NaN, 3), start);
  assert.equal(setKeyframe(start, 'amount', 2, Number.POSITIVE_INFINITY), start);
  assert.equal(setKeyframe(start, 'amount', 2, 'half'), start);
});

test('removing the last keyframe drops the parameter and then the map', () => {
  const start = inst(EFFECT_IDS.brightness);
  const two = setKeyframe(setKeyframe(start, 'amount', 1, 10), 'amount', 2, 20);
  const one = removeKeyframe(two, 'amount', 2);
  assert.deepEqual(one.keyframes?.amount, [{ t: 1, value: 10 }]);
  const none = removeKeyframe(one, 'amount', 1);
  assert.equal(none.keyframes, undefined);
  assert.equal(removeKeyframe(none, 'amount', 1), none, 'nothing to remove is not a new instance');
});

test('the inspector’s prev and next read the neighbours, not the point under the playhead', () => {
  const inst2 = inst(EFFECT_IDS.brightness, {}, {
    amount: [{ t: 0, value: 0 }, { t: 1, value: 10 }, { t: 2, value: 20 }],
  });
  const around = neighborKeyframes(inst2, 'amount', 1);
  assert.equal(around.prev?.t, 0);
  assert.equal(around.next?.t, 2);
  assert.equal(neighborKeyframes(inst2, 'amount', 3).next, undefined);
  assert.equal(neighborKeyframes(inst2, 'amount', 0).prev, undefined);
});

test('the chain at a moment replaces keyframed parameters and leaves everything else alone', () => {
  const brightness = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 0, value: 0 }, { t: 2, value: 80 }] });
  const contrast = inst(EFFECT_IDS.contrast, { amount: 30 });
  const animated = chain(brightness, contrast);
  assert.equal(chainHasKeyframes(animated), true);
  const at1 = chainAt(animated, 1);
  assert.equal(at1.effects[0]!.params.amount, 40);
  assert.equal(at1.effects[1]!.params.amount, 30, 'a parameter without keyframes keeps its stored value');
  assert.equal(animated.effects[0]!.params.amount, undefined, 'the committed chain is not touched');

  /* a disabled card is not a reason to call the chain animated (it contributes nothing) */
  const off = chain({ ...brightness, enabled: false });
  assert.equal(chainHasKeyframes(off), false);
  assert.equal(chainAt(off, 1), off, 'a static chain is returned as the same object');
});

test('source seconds follow the clip’s in-point, speed and position', () => {
  const clip = { at: 10, time: [2, 8], speed: 2 };
  assert.equal(sourceTimeOf(clip, 10), 2, 'the first film second shows the in-point');
  assert.equal(sourceTimeOf(clip, 11), 4);
  assert.equal(sourceTimeOf(clip, 5), 0, 'a playhead before the clip clamps');
  assert.equal(sourceTimeOf({ at: 0, speed: 0 }, 3), 3, 'a zero speed is read as 1');
  /* trimming the in-point does not move the keyframe: both are on the source clock */
  assert.equal(sourceTimeOf({ at: 0, time: [6, 9], speed: 1 }, 1), 7);
});

test('keyframes survive the document round-trip, ease included', () => {
  const start = inst(EFFECT_IDS.brightness);
  const written = setKeyframe(setKeyframe(start, 'amount', 0, 10), 'amount', 2, 90);
  written.keyframes!.amount![0]!.ease = 'ease-out';
  const field = chainToField(chain(written));
  const back = chainOf({ fx: field });
  assert.deepEqual(back.effects[0]!.keyframes, written.keyframes);
  near(valueAt(back.effects[0]!, 'amount', 1), 10 + 80 * 0.68464);
});

test('chain-level writes are what the panel commits, and a no-op chain is returned untouched', () => {
  const start = chain(inst(EFFECT_IDS.brightness));
  const one = setKeyframeInChain(start, `i-${EFFECT_IDS.brightness}`, 'amount', 1, 30);
  assert.deepEqual(one.effects[0]!.keyframes?.amount, [{ t: 1, value: 30 }]);
  assert.equal(start.effects[0]!.keyframes, undefined, 'the input chain is not mutated');
  assert.equal(setKeyframeInChain(start, 'nowhere', 'amount', 1, 30), start, 'an unknown instance is a no-op');
  assert.equal(removeKeyframeInChain(one, `i-${EFFECT_IDS.brightness}`, 'amount', 1).effects[0]!.keyframes, undefined,
    'removing the only frame leaves the instance without a keyframe map');
  assert.deepEqual(keyframeTimesOf(one), [1]);
});

test('a source second maps to a film second and back, so a frame can be sought', () => {
  const clip = { at: 10, time: [2, 8], speed: 2 };
  assert.equal(filmTimeOf(clip, 4), 11);
  assert.equal(filmTimeOf(clip, 0), 10, 'before the in-point the clip’s first frame is as early as it can be shown');
  assert.equal(sourceTimeOf(clip, filmTimeOf(clip, 5)), 5);
  assert.equal(localTimeOf(clip, 4), 1, 'speed stretches a source second into half a film second');
  assert.equal(localTimeOf({}, 3), 3);
});

test('effect keyframe preview and seeking use the clip’s shared speed curve', () => {
  const clip = {
    at: 10, time: [2, 6], speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }, { at: 2, speed: 2 }],
  };
  assert.ok(Math.abs(filmTimeOf(clip, 3) - (10 + Math.log(3) / 2)) < 1e-12);
  assert.ok(Math.abs(sourceTimeOf(clip, filmTimeOf(clip, 3)) - 3) < 1e-12);
  assert.ok(Math.abs(localTimeOf(clip, 4) - (Math.log(3) / 2 + Math.log(3 / 2))) < 1e-12);
  assert.equal(sourceTimeOf(clip, 9), 2, 'before a curved clip its first source frame holds');
  assert.equal(sourceTimeOf(clip, 20), 6, 'after a curved clip its last source frame holds');
});

test('only numeric parameters are offered for keyframing', () => {
  assert.deepEqual(animatableParams(EFFECT_IDS.brightness).map((spec) => spec.key), ['amount']);
  const stroke = animatableParams(EFFECT_IDS.stroke).map((spec) => spec.key);
  assert.ok(stroke.includes('width'));
  assert.ok(!stroke.includes('color'), 'a colour is not a number');
  assert.deepEqual(animatableParams('vendor.unknown'), []);
});

test('isAnimatableParam is the one rule the dock and the inspector both read', () => {
  /* animatableParams is just a filter over this predicate: the diamond the card shows is the frame the dock can read */
  const brightness = animatableParams(EFFECT_IDS.brightness);
  assert.equal(brightness.every(isAnimatableParam), true);
  assert.equal(isAnimatableParam({ key: 'amount', kind: 'number', default: 0 } as never), true);
  assert.equal(isAnimatableParam({ key: 'amount', kind: 'percent', default: 0 } as never), true);
  assert.equal(isAnimatableParam({ key: 'amount', kind: 'angle', default: 0 } as never), true);
  assert.equal(isAnimatableParam({ key: 'amount', kind: 'number', default: 0, animatable: false } as never), false);
  assert.equal(isAnimatableParam({ key: 'color', kind: 'color', default: '#fff' } as never), false);
  assert.equal(isAnimatableParam({ key: 'mode', kind: 'enum', default: 'a', options: [] } as never), false);
});

test('M3-2: every colour-wheel parameter — the six tint keys and the three luma — is non-animatable', () => {
  /* the wheel's picture change is an inline SVG feComponentTransfer data URL; CSS cannot interpolate tableValues
     inside a data URL, so a sampled export animation would drift from the preview (spec FR-7) */
  assert.deepEqual(animatableParams(EFFECT_IDS.colorWheels), [], 'no wheel parameter is offered for keyframing');
  const def = effectDefOf(EFFECT_IDS.colorWheels)!;
  const keys = def.params.map((spec) => spec.key);
  assert.deepEqual(keys, [
    'shadowHue', 'shadowAmount', 'shadowLuma',
    'midHue', 'midAmount', 'midLuma',
    'highHue', 'highAmount', 'highLuma',
  ], 'all nine parameters are registered');
  for (const spec of def.params) {
    assert.equal(spec.animatable, false, `${spec.key} opts out explicitly`);
    assert.equal(isAnimatableParam(spec), false, `${spec.key} is refused by the one rule the UI reads`);
  }
});

test('hand-edited keyframes on non-animatable parameters are ignored by reads, writes and exports', () => {
  const keyed = inst(EFFECT_IDS.colorKey, { tolerance: 30 }, {
    tolerance: [{ t: 0, value: 0 }, { t: 2, value: 100 }],
  });
  const animated = chain(keyed);
  assert.equal(valueAt(keyed, 'tolerance', 1), 40, 'the illegal curve falls back to the effect default');
  assert.deepEqual(keyframeTimesOf(animated), []);
  assert.equal(chainHasKeyframes(animated), false);
  assert.equal(chainAt(animated, 1), animated);
  assert.equal(chainOf({ fx: animated }).effects[0]!.keyframes, undefined);
  assert.deepEqual(fxAnimationsForFilm({ tracks: [{ clips: [{ id: 'c', src: 'a.mp4', fx: animated }] }] }), []);
  assert.equal(setKeyframe(keyed, 'tolerance', 1, 50), keyed, 'the write boundary refuses a non-animatable parameter too');
});

test('shifting frames follows material that moved, and drops what falls before its start', () => {
  const start = inst(EFFECT_IDS.brightness, {}, {
    amount: [{ t: 1, value: 10 }, { t: 3, value: 30, ease: 'ease-in' }],
  });
  const moved = shiftKeyframes(start, 2);
  assert.deepEqual(moved.keyframes?.amount, [{ t: 3, value: 10 }, { t: 5, value: 30, ease: 'ease-in' }]);
  assert.deepEqual(shiftKeyframes(moved, -4).keyframes?.amount, [{ t: 1, value: 30, ease: 'ease-in' }],
    'a frame pushed before the material starts is dropped');
  assert.equal(start.keyframes!.amount![0]!.t, 1, 'the input is not mutated');
  assert.equal(shiftKeyframes(start, 0), start);
  assert.equal(shiftKeyframes(start, Number.NaN), start);
  assert.equal(shiftKeyframes(start, Number.POSITIVE_INFINITY), start);
  assert.equal(shiftKeyframes(inst(EFFECT_IDS.brightness), 3).keyframes, undefined);
  assert.equal(shiftKeyframes(inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 0, value: 5 }] }), -1).keyframes,
    undefined, 'shifting every frame off the start leaves no map behind');
});

test('trimming keeps the window and writes its edges, so the values inside stay the same', () => {
  const start = inst(EFFECT_IDS.brightness, {}, {
    amount: [{ t: 0, value: 0 }, { t: 2, value: 100 }, { t: 4, value: 0 }],
  });
  const trimmed = trimKeyframes(start, 1, 3);
  assert.deepEqual(trimmed.keyframes?.amount, [{ t: 1, value: 50 }, { t: 2, value: 100 }, { t: 3, value: 50 }]);
  near(valueAt(trimmed, 'amount', 1.5), valueAt(start, 'amount', 1.5));
  near(valueAt(trimmed, 'amount', 2.5), valueAt(start, 'amount', 2.5));
  assert.equal(valueAt(trimmed, 'amount', 0.2), 50, 'outside the window the written edges hold');
  assert.equal(start.keyframes!.amount![1]!.t, 2, 'the input is not mutated');
  assert.equal(trimKeyframes(start, 3, 1), start, 'an inverted window is not a trim');
  assert.equal(trimKeyframes(start, Number.NaN, 4), start);
  assert.equal(trimKeyframes(inst(EFFECT_IDS.brightness), 0, 2).keyframes, undefined);

  /* an edge written inside an eased segment carries the value it read there, and that segment’s curve */
  const eased = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 0, value: 0, ease: 'ease-in' }, { t: 2, value: 100 }] });
  const cut = trimKeyframes(eased, 0.5, 1.5);
  assert.equal(cut.keyframes?.amount?.[0]?.ease, 'ease-in');
  near(valueAt(cut, 'amount', 0.5), valueAt(eased, 'amount', 0.5));
});

test('a trim changes when a frame is shown, never the frame itself', () => {
  const before = { at: 0, time: [0, 4], speed: 1 };
  const after = { ...before, time: [1, 4] };
  const frame = 2;
  assert.equal(filmTimeOf(before, frame), 2);
  assert.equal(filmTimeOf(after, frame), 1, 'the same source frame shows one film second earlier');
  assert.equal(sourceTimeOf(after, filmTimeOf(after, frame)), frame);
  const animated = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: frame, value: 70 }] });
  assert.equal(valueAt(animated, 'amount', sourceTimeOf(after, 1)), 70,
    'the keyframe did not move with the trim; only the second it is shown at did');
  assert.equal(sourceTimeOf({ ...before, at: 9 }, 11), frame, 'moving the clip along the film keeps it too');
});

/* ── the animation switch (plan M1-4) ── */

test('a parameter\'s animation switch off keeps every frame and stops them driving the value', () => {
  const keyed = inst(EFFECT_IDS.brightness, { amount: 25 }, {
    amount: [{ t: 0, value: 10 }, { t: 2, value: 90 }],
  });
  const off = setParamAnimation(keyed, 'amount', false);
  assert.deepEqual(off.keyframes?.amount, keyed.keyframes?.amount, 'the frames are kept');
  assert.deepEqual(off.keyframesOff, ['amount']);
  assert.equal(isKeyframeOff(off, 'amount'), true);
  assert.deepEqual(keyframeEntries(off).map(([key]) => key), ['amount'], 'an editor still draws them');
  assert.equal(valueAt(off, 'amount', 1), 25, 'the value holds what the parameter was set to');
  /* the whole chain reads as unanimated: nothing is painted or exported from a switch that is off */
  assert.equal(chainHasKeyframes(chain(off)), false);
  assert.deepEqual(keyframeTimesOf(chain(off)), []);
  assert.equal(chainAt(chain(off), 1).effects[0]!.params.amount, 25);
  assert.deepEqual(fxAnimationsForFilm({ tracks: [{ clips: [{ id: 'c', src: 'a.mp4', fx: chain(off) }] }] }), [],
    'a switch that is off paints no animation into the export either');

  /* on again: the same frames, driving the value the way they did */
  const on = setParamAnimation(off, 'amount', true);
  assert.equal(on.keyframesOff, undefined);
  assert.equal(valueAt(on, 'amount', 1), 50);
  assert.equal(chainHasKeyframes(chain(on)), true);
  /* a parameter with no frames has nothing to switch */
  const bare = inst(EFFECT_IDS.brightness);
  assert.equal(setParamAnimation(bare, 'amount', false), bare);
});

test('clearing a parameter\'s frames is its own edit, undoable and separate from the switch', () => {
  const keyed = inst(EFFECT_IDS.brightness, {}, { amount: [{ t: 0, value: 10 }, { t: 2, value: 90 }] });
  const off = setParamAnimationInChain(chain(keyed), keyed.id, 'amount', false);
  const cleared = clearKeyframesInChain(off, keyed.id, 'amount');
  assert.equal(cleared.effects[0]!.keyframes, undefined);
  assert.equal(cleared.effects[0]!.keyframesOff, undefined);
  assert.equal(valueAt(cleared.effects[0]!, 'amount', 1), 0, 'the parameter reads its default again');
  /* clearing a parameter that has no frames is not an edit */
  const untouched = inst(EFFECT_IDS.brightness);
  assert.equal(clearKeyframes(untouched, 'amount'), untouched);
  /* a switch left in the document with no frames reads as on: there is nothing off */
  const dangling: EffectInstance = { ...untouched, keyframesOff: ['amount'] };
  assert.equal(isKeyframeOff(dangling, 'amount'), false);
});
