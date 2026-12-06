import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { add, emptyChain, effectOf, insertAt, remove, reorder, setLabel, toggle } from './chain.ts';
import { EFFECT_IDS } from './defaults.ts';
import {
  clearKeyframesInChain, isKeyframeOff, keyframesOf, neighborKeyframes, setKeyframeInChain, setParamAnimationInChain,
} from './keyframes.ts';
import { chainOf, chainToField } from './serialize.ts';
import type { EffectChain, EffectInstance, Keyframe } from './model.ts';
import type { Film, Op } from '../../api.ts';
import { applyOps } from '../../../../server/ops.mjs';
import { inverse } from '../../editor/undo.ts';

const points = (): Keyframe[] => [
  { t: 0, value: 10, ease: 'ease-in' },
  { t: 1, value: 20 },
  { t: 2, value: 40, ease: 'ease-out' },
];

const fixture = (): EffectChain => {
  const first = setLabel({
    effects: [{
      id: 'bright-a', effectId: EFFECT_IDS.brightness, enabled: true, params: { amount: 25 },
      keyframes: { amount: points() },
    }],
  }, 'bright-a', 'Hero brightness');
  const second: EffectInstance = {
    id: 'bright-b', effectId: EFFECT_IDS.brightness, enabled: false, params: { amount: 50 },
    keyframes: { amount: [{ t: 3, value: 75 }] }, keyframesOff: ['amount'], label: 'Hero brightness',
  };
  return { effects: [...first.effects, second] };
};

const fieldsOp = (chain: EffectChain): Op[] => [{ op: 'fields', clip: 'v', fields: { fx: chainToField(chain) } }];

const film = (chain: EffectChain): Film => ({
  tracks: [{ clips: [{ id: 'v', src: 'v.mp4', at: 0, fx: chainToField(chain)! }] }],
});

test('adding the same effect twice keeps distinct instance ids and insert/reorder preserve identity', () => {
  const start = emptyChain();
  const two = insertAt(add(start, EFFECT_IDS.brightness, 'one'), EFFECT_IDS.brightness, 1, 'two');
  assert.deepEqual(two.effects.map((inst) => inst.id), ['one', 'two']);
  assert.equal(new Set(two.effects.map((inst) => inst.id)).size, 2);
  assert.notEqual(two.effects[0], two.effects[1]);
  const moved = reorder(two, 0, 1);
  assert.deepEqual(moved.effects.map((inst) => inst.id), ['two', 'one']);
  assert.equal(moved.effects[0], two.effects[1]);
  assert.deepEqual(remove(moved, 'one').effects.map((inst) => inst.id), ['two']);
  assert.deepEqual(two.effects.map((inst) => inst.id), ['one', 'two'], 'the input chain stays untouched');
});

test('toggling an instance changes only enabled and retains its params, label and keyframes', () => {
  const before = fixture();
  const off = toggle(before, 'bright-a');
  const inst = effectOf(off, 'bright-a')!;
  assert.equal(inst.enabled, false);
  assert.equal(inst.label, 'Hero brightness');
  assert.deepEqual(inst.params, { amount: 25 });
  assert.deepEqual(inst.keyframes, before.effects[0]!.keyframes);
  assert.equal(effectOf(off, 'bright-b')!.enabled, false);
  assert.equal(effectOf(before, 'bright-a')!.enabled, true);
  const on = toggle(off, 'bright-a');
  assert.deepEqual(on.effects[0], before.effects[0]);
});

test('instance labels trim, allow duplicates, clear on blank and serialize without changing identity', () => {
  const before = fixture();
  const duplicate = setLabel(before, 'bright-a', '  Hero brightness  ');
  assert.equal(duplicate, before, 'an unchanged trimmed label is a no-op');
  assert.equal(effectOf(setLabel(before, 'bright-a', 'Other look'), 'bright-a')!.label, 'Other look');
  const cleared = setLabel(setLabel(before, 'bright-a', 'Other look'), 'bright-a', ' \n\t ');
  assert.equal(effectOf(cleared, 'bright-a')!.label, undefined);
  assert.equal('label' in effectOf(cleared, 'bright-a')!, false);
  assert.deepEqual(cleared.effects[1], before.effects[1]);
  assert.equal(setLabel(before, 'missing', 'Nope'), before);
  const field = chainToField(before)!;
  assert.equal(field.effects[0]!.label, 'Hero brightness');
  assert.deepEqual(chainOf({ fx: field }), before);
  assert.equal(field.effects[0]!.id, 'bright-a');
});

test('removing an instance is one fields edit whose inverse restores its complete chain', () => {
  const before = fixture();
  const removed = remove(before, 'bright-a');
  const start = film(before);
  const edit = fieldsOp(removed);
  const changed = applyOps(structuredClone(start), edit) as Film;
  assert.deepEqual(changed.tracks[0]!.clips[0]!.fx, chainToField(removed));
  const undo = inverse(start, changed, edit);
  assert.equal(undo.length, 1);
  assert.deepEqual(applyOps(structuredClone(changed), undo), start);
});

test('clearing one parameter keyframes is undoable without restoring unrelated instances by reference', () => {
  const before = fixture();
  const cleared = clearKeyframesInChain(before, 'bright-a', 'amount');
  assert.equal(effectOf(cleared, 'bright-a')!.keyframes, undefined);
  assert.deepEqual(effectOf(cleared, 'bright-a')!.params, { amount: 25 });
  assert.equal(effectOf(cleared, 'bright-a')!.label, 'Hero brightness');
  assert.deepEqual(effectOf(cleared, 'bright-b')!.keyframes, before.effects[1]!.keyframes);
  const start = film(before);
  const edit = fieldsOp(cleared);
  const changed = applyOps(structuredClone(start), edit) as Film;
  const restored = applyOps(structuredClone(changed), inverse(start, changed, edit)) as Film;
  assert.deepEqual(restored, start);
  assert.deepEqual(chainOf(restored.tracks[0]!.clips[0]), before);
});

test('animation switches retain frames and only one keyframed parameter is affected', () => {
  const keyed = setKeyframeInChain(fixture(), 'bright-a', 'amount', 4, 80);
  const off = setParamAnimationInChain(keyed, 'bright-a', 'amount', false);
  assert.equal(isKeyframeOff(effectOf(off, 'bright-a')!, 'amount'), true);
  assert.deepEqual(keyframesOf(effectOf(off, 'bright-a')!, 'amount'), keyframesOf(effectOf(keyed, 'bright-a')!, 'amount'));
  assert.equal(isKeyframeOff(effectOf(off, 'bright-b')!, 'amount'), true);
  const on = setParamAnimationInChain(off, 'bright-a', 'amount', true);
  assert.equal(isKeyframeOff(effectOf(on, 'bright-a')!, 'amount'), false);
  assert.equal(isKeyframeOff(effectOf(on, 'bright-b')!, 'amount'), true);
  assert.deepEqual(effectOf(on, 'bright-a')!.keyframes, effectOf(keyed, 'bright-a')!.keyframes);
});

test('keyframe neighbours skip the point under the playhead and stop at both ends', () => {
  const inst = fixture().effects[0]!;
  assert.equal(neighborKeyframes(inst, 'amount', 1).prev?.t, 0);
  assert.equal(neighborKeyframes(inst, 'amount', 1).next?.t, 2);
  assert.equal(neighborKeyframes(inst, 'amount', 0).prev, undefined);
  assert.equal(neighborKeyframes(inst, 'amount', 0).next?.t, 1);
  assert.equal(neighborKeyframes(inst, 'amount', 2).next, undefined);
  assert.equal(neighborKeyframes(inst, 'amount', 2).prev?.t, 1);
  const bare = neighborKeyframes({ ...inst, keyframes: undefined }, 'amount', 1);
  assert.equal(bare.prev, undefined);
  assert.equal(bare.next, undefined);
});
