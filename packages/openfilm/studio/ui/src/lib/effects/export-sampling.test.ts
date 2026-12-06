/**
 * M1-8: what a keyframe becomes when it leaves the editor. The exported effect animation is sampled at the same seconds
 * the engine reads, so a frame's exported value is `valueAt(t)` — for a straight segment, a hold and a hand-shaped
 * bezier. The motion export is the CSS the preview itself plays, read back through the same parser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { fxAnimationsForFilm } from './export-css.ts';
import { normalizeChain } from './serialize.ts';
import { animatableParams, chainHasKeyframes, hasKeyframes, valueAt } from './keyframes.ts';
import { EFFECT_IDS } from './defaults.ts';
import { readMotion, valueAt as motionAt, writeMotion, type Key } from '../../../../../src/clip-motion.mjs';

type Keyframes = { t: number; value: number; ease?: string; curve?: [number, number, number, number] }[];

const inst = (keyframes: Keyframes) => normalizeChain({
  effects: [{ id: 'i', effectId: EFFECT_IDS.brightness, params: { amount: 0 }, enabled: true, keyframes: { amount: keyframes } }],
}).effects[0]!;

const film = (keyframes: Keyframes) => ({
  tracks: [{ clips: [{
    id: 'c1', src: 'a.mp4', style: '', at: 0, time: [0, 4], speed: 1,
    fx: { effects: [{ id: 'i', effectId: EFFECT_IDS.brightness, params: { amount: 0 }, enabled: true, keyframes: { amount: keyframes } }] },
  }] }],
});

/** The brightness an exported filter carries, in the parameter's own units (brightness 1.25 is amount 25). */
const amountOf = (filter: string | undefined): number => {
  if (!filter || filter === 'none') return 0;
  const match = /brightness\(([\d.]+)\)/.exec(filter);
  assert.ok(match, `no brightness in ${filter}`);
  return (Number(match[1]) - 1) * 100;
};

const near = (actual: number, expected: number, tolerance: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message ?? `${actual} is not ${expected}`);

const cases: { name: string; keyframes: Keyframes }[] = [
  { name: 'linear', keyframes: [{ t: 0, value: 0 }, { t: 2, value: 100 }] },
  { name: 'hold', keyframes: [{ t: 0, value: 0, ease: 'hold' }, { t: 2, value: 100 }] },
  { name: 'bezier', keyframes: [{ t: 0, value: 0, curve: [0.2, 0, 0.8, 1] }, { t: 2, value: 100 }] },
];

for (const { name, keyframes } of cases) {
  test(`the exported ${name} animation carries valueAt(t) at every stop`, () => {
    const animation = fxAnimationsForFilm(film(keyframes))[0];
    assert.ok(animation, 'the keyframed clip exports an animation');
    assert.ok(animation!.stops.length >= 2);
    const model = inst(keyframes);
    /* an offset is a fraction of the animation's duration; the engine reads source seconds */
    for (const stop of animation!.stops) {
      const at = stop.offset * animation!.duration;
      /* the filter is written to three decimals of the multiplier, so a tenth of a parameter unit is the payload's own precision */
      near(amountOf(stop.set.filter), valueAt(model, 'amount', at), 0.05, `${name} at ${at}s`);
    }
  });
}

test('a hold exports as a step: the value stays until the next frame, then jumps', () => {
  const animation = fxAnimationsForFilm(film(cases[1]!.keyframes))[0]!;
  const last = animation.stops[animation.stops.length - 1]!;
  near(amountOf(last.set.filter), 100, 0.01, 'the last stop carries the second frame');
  const before = animation.stops[animation.stops.length - 2]!;
  near(amountOf(before.set.filter), 0, 0.01, 'the stop before it still carries the first');
  assert.ok(before.offset < last.offset - 0.5, 'the step lands late, not halfway');
});

test('a hand-shaped bezier is sampled across the segment, so the export follows its curve', () => {
  const animation = fxAnimationsForFilm(film(cases[2]!.keyframes))[0]!;
  assert.ok(animation.stops.length > 3, 'interior stops carry the curve');
  const model = inst(cases[2]!.keyframes);
  const at = (offset: number): number => offset * animation.duration;
  for (const stop of animation.stops) {
    near(amountOf(stop.set.filter), valueAt(model, 'amount', at(stop.offset)), 0.05);
  }
  /* between two stops the export is linear: a sampled curve is within a few units of the frame's own curve */
  for (let i = 1; i < animation.stops.length; i += 1) {
    const a = animation.stops[i - 1]!;
    const b = animation.stops[i]!;
    const exported = (amountOf(a.set.filter) + amountOf(b.set.filter)) / 2;
    near(exported, valueAt(model, 'amount', (at(a.offset) + at(b.offset)) / 2), 4, `between ${a.offset} and ${b.offset}`);
  }
});

test('the motion export reads back through the same parser: linear, hold and bezier keep their curve', () => {
  const keyframes: Record<'linear' | 'hold' | 'bezier', Key[]> = {
    linear: [{ t: 0, v: 0 }, { t: 2, v: 100 }],
    hold: [{ t: 0, v: 0, ease: 'hold' }, { t: 2, v: 100 }],
    bezier: [{ t: 0, v: 0, ease: 'cubic-bezier(0.2, 0, 0.8, 1)' }, { t: 2, v: 100 }],
  };
  for (const [name, keys] of Object.entries(keyframes)) {
    const written = writeMotion({ id: 'c1', style: '' }, { scale: keys }, []);
    const read = readMotion({ id: 'c1', style: written.style }, written.keyframes as Record<string, string>);
    const value = (which: Key[] | undefined, t: number): number => motionAt('scale', which, t) as number;
    assert.deepEqual(read.scale, keys, `${name} survives the CSS round trip`);
    for (const t of [0, 0.25, 0.5, 1, 1.5, 1.75, 2]) {
      near(value(read.scale, t), value(keys, t), 1e-6, `${name} at ${t}s`);
    }
    if (name === 'hold') {
      assert.equal(value(read.scale, 1.99), 0, 'the exported animation holds until its last frame');
      assert.match(written.keyframes['c1--scale'] ?? '', /steps\(1, end\)/);
    }
  }
});

test('M3-3: a curve card exports no animation — no parameter can be keyframed', () => {
  assert.deepEqual(animatableParams(EFFECT_IDS.colorCurves), [],
    'the curve kind is refused by isAnimatableParam, so it has no animatable parameters');
  /* even a hand-written keyframe map cannot make a curve card animate: a curve key is not an animation key */
  const curve = {
    id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true,
    params: { master: '0/0 0.5/0.8 1/1' },
    keyframes: { master: [{ t: 0, value: 0.4, ease: 'linear' as const }] },
  };
  assert.equal(hasKeyframes(curve), false);
  assert.equal(chainHasKeyframes({ effects: [curve] }), false);
  const film = { tracks: [{ clips: [{
    id: 'c1', src: 'a.mp4', style: '', at: 0, time: [0, 4], speed: 1,
    fx: { effects: [curve] },
  }] }] };
  assert.deepEqual(fxAnimationsForFilm(film), [], 'no animation stops are sampled for a curve card');
});

test('M3-4/M3-5: an HSL card exports no animation — all fourteen numbers refuse keyframes', () => {
  assert.deepEqual(animatableParams(EFFECT_IDS.colorHsl), [],
    'every HSL parameter opts out explicitly, so none can be keyframed');
  const hsl = {
    id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true,
    params: { hueCenter: 120, shiftHue: 20 },
    keyframes: { hueCenter: [{ t: 0, value: 10, ease: 'linear' as const }] },
  };
  assert.equal(hasKeyframes(hsl), false, 'a hand-written HSL key is not an animation key');
  assert.equal(chainHasKeyframes({ effects: [hsl] }), false);
  const film = { tracks: [{ clips: [{
    id: 'c1', src: 'a.mp4', style: '', at: 0, time: [0, 4], speed: 1,
    fx: { effects: [hsl] },
  }] }] };
  assert.deepEqual(fxAnimationsForFilm(film), [], 'no animation stops are sampled for an HSL card');
});

test('M3-6: a Look card exports no animation — all five parameters refuse keyframes', () => {
  assert.deepEqual(animatableParams(EFFECT_IDS.lookCreative), [],
    'every Look parameter opts out explicitly, so none can be keyframed');
  const look = {
    id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true,
    params: { strength: 50, vibrance: 20 },
    keyframes: { strength: [{ t: 0, value: 10, ease: 'linear' as const }] },
  };
  assert.equal(hasKeyframes(look), false, 'a hand-written Look key is not an animation key');
  assert.equal(chainHasKeyframes({ effects: [look] }), false);
  const film = { tracks: [{ clips: [{
    id: 'c1', src: 'a.mp4', style: '', at: 0, time: [0, 4], speed: 1,
    fx: { effects: [look] },
  }] }] };
  assert.deepEqual(fxAnimationsForFilm(film), [], 'no animation stops are sampled for a Look card');
});
