import { test } from 'node:test';
import assert from 'node:assert/strict';
import './builtins.ts';
import { curveOf, EASE_CURVES, setEasing, setKeyframe, valueAt } from './keyframes.ts';
import { CURVE_PRESETS, curveCss, curveOfPoint, presetOf, sampleCurve, withHandle } from './curve.ts';
import { EFFECT_IDS } from './defaults.ts';
import { chainOf, chainToField } from './serialize.ts';
import type { EffectInstance } from './model.ts';

const inst = (params: Record<string, number> = {}): EffectInstance =>
  ({ id: 'i', effectId: EFFECT_IDS.brightness, enabled: true, params });
const point = (curve: readonly [number, number, number, number]) => ({ t: 1, value: 0, curve });

test('the four presets are the four curves CSS names, and a shaped curve is none of them', () => {
  for (const name of CURVE_PRESETS) assert.equal(presetOf(EASE_CURVES[name]!), name);
  assert.equal(presetOf(withHandle(EASE_CURVES.linear!, 1, 0.2, 0.9)), null);
  assert.equal(curveCss(EASE_CURVES.linear!), 'linear');
  assert.equal(curveCss(EASE_CURVES['ease-in']!), 'cubic-bezier(0.42, 0, 1, 1)');
});

test('a handle stays inside the box in x and inside a sane overshoot in y', () => {
  const moved = withHandle(EASE_CURVES.linear!, 1, -3, 9);
  assert.deepEqual(moved, [0, 1.5, 1, 1]);
  const other = withHandle(EASE_CURVES.linear!, 2, 7, -9);
  assert.deepEqual(other, [0, 0, 1, -0.5]);
  assert.deepEqual(EASE_CURVES.linear, [0, 0, 1, 1], 'the preset itself is never mutated');
});

test('sampling walks the curve from (0,0) to (1,1) and really bends', () => {
  const straight = sampleCurve(EASE_CURVES.linear!, 4);
  assert.deepEqual(straight.map((one) => one.x), [0, 0.25, 0.5, 0.75, 1]);
  for (const one of straight) assert.ok(Math.abs(one.y - one.x) < 1e-6);
  const shaped = sampleCurve(withHandle(EASE_CURVES.linear!, 1, 0.9, 0.1), 4);
  assert.ok(shaped[2]!.y < 0.5, 'a handle pulled down makes the middle of the segment late');
});

test('a keyframe with its own curve reads through that curve, not through its name', () => {
  const shaped: EffectInstance = {
    ...inst(),
    keyframes: { amount: [point([0.9, 0, 1, 1]), { t: 2, value: 100 }] },
  };
  assert.deepEqual(curveOf(shaped.keyframes!.amount![0]!), [0.9, 0, 1, 1]);
  assert.ok(valueAt(shaped, 'amount', 1.5) < 30, 'a late-starting curve holds the value back');
  const named: EffectInstance = { ...inst(), keyframes: { amount: [{ t: 1, value: 0, ease: 'ease-out' }, { t: 2, value: 100 }] } };
  assert.deepEqual(curveOfPoint(named.keyframes!.amount![0]!), EASE_CURVES['ease-out']);
  assert.ok(Math.abs(valueAt(named, 'amount', 1.5) - 68.464) < 0.01, 'an old named frame reads as it always did');
});

test('writing a curve clears the name, writing a name clears the curve, and a no-op writes nothing', () => {
  const start = setKeyframe(inst(), 'amount', 1, 50);
  const curved = setEasing(start, 'amount', 1, { curve: [0.2, 0.1, 0.4, 1] });
  assert.deepEqual(curved.keyframes!.amount, [{ t: 1, value: 50, curve: [0.2, 0.1, 0.4, 1] }]);
  const named = setEasing(curved, 'amount', 1, { ease: 'ease-in' });
  assert.deepEqual(named.keyframes!.amount, [{ t: 1, value: 50, ease: 'ease-in' }]);
  assert.equal(setEasing(named, 'amount', 1, { ease: 'ease-in' }), named, 'the same easing is not a new edit');
  assert.equal(setEasing(named, 'amount', 5, { ease: 'ease-out' }), named, 'a frame that is not there is not created');
});

test('a shaped curve survives the document exactly, and an old frame without one still reads', () => {
  const shaped = setEasing(setKeyframe(setKeyframe(inst(), 'amount', 0, 0), 'amount', 2, 80), 'amount', 0, { curve: [0.1, 0.7, 0.9, 1] });
  const back = chainOf({ fx: chainToField({ effects: [shaped] }) });
  assert.deepEqual(back.effects[0]!.keyframes!.amount![0]!.curve, [0.1, 0.7, 0.9, 1]);
  assert.equal(back.effects[0]!.keyframes!.amount![0]!.ease, undefined);
  /* a document from before E-15: only a name, read through the same curve the name always meant */
  const old = chainOf({ fx: { effects: [{ effectId: EFFECT_IDS.brightness, params: { amount: 0 }, keyframes: { amount: [{ t: 0, value: 0, ease: 'ease-in' }] } }] } });
  assert.deepEqual(curveOfPoint(old.effects[0]!.keyframes!.amount![0]!), EASE_CURVES['ease-in']);
});
