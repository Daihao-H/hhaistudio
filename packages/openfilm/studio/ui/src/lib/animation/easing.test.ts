/*
 * M1-5: one easing vocabulary. The same tests cover what the inspector shows by name, what the file stores as CSS, and
 * the handles a curve editor drags — plus the hold segment FX keyframes now honour, as motion keyframes always did.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constrainEasing, easingFromCss, easingFromLabel, easingLabel, easingToCss, withHandle,
} from './easing.ts';
import { HOLD_EASING, LINEAR_EASING, bezierEasing, presetEasing } from './types.ts';
import { valueAt as fxValueAt } from '../effects/keyframes.ts';
import type { Keyframe } from '../effects/model.ts';

test('the inspector names map to the four easings, and back', () => {
  assert.deepEqual(easingFromLabel('Linear'), LINEAR_EASING);
  assert.deepEqual(easingFromLabel('Hold'), HOLD_EASING);
  assert.deepEqual(easingFromLabel('Ease In'), presetEasing('ease-in'));
  assert.deepEqual(easingFromLabel('ease-out'), presetEasing('ease-out'));
  assert.deepEqual(easingFromLabel(' EASE_IN_OUT '), presetEasing('ease-in-out'));
  assert.deepEqual(easingFromLabel('Easy Ease'), bezierEasing({ dx: 0.58, dy: 1 }, { dx: 0.42, dy: 0 }, true));
  assert.equal(easingFromLabel('Bounce'), null);
  assert.deepEqual(['Linear', 'Hold', 'Ease In', 'Ease Out', 'Ease In Out', 'Easy Ease'].map((label) =>
    easingLabel(easingFromLabel(label)!)), ['Linear', 'Hold', 'Ease In', 'Ease Out', 'Ease In Out', 'Easy Ease']);
  assert.equal(easingLabel(bezierEasing({ dx: 0.1, dy: 0.2 }, { dx: 0.3, dy: 0.4 })), 'Custom');
});

test('a stored CSS easing reads into the vocabulary and writes back the same name', () => {
  assert.deepEqual(easingFromCss(undefined), LINEAR_EASING);
  assert.deepEqual(easingFromCss('linear'), LINEAR_EASING);
  assert.deepEqual(easingFromCss('hold'), HOLD_EASING);
  assert.deepEqual(easingFromCss('steps(1, end)'), HOLD_EASING);
  assert.deepEqual(easingFromCss('ease-in'), presetEasing('ease-in'));
  assert.deepEqual(easingFromCss('ease-in-out'), presetEasing('ease-in-out'));
  assert.deepEqual(easingFromCss('cubic-bezier(0.2, 0, 0.8, 1)'),
    bezierEasing({ dx: 0.8, dy: 1 }, { dx: 0.2, dy: 0 }));
  assert.deepEqual(easingFromCss('wobble'), LINEAR_EASING, 'an unknown name reads as the linear it always was');
  assert.deepEqual(easingFromCss('cubic-bezier(1, 2)'), LINEAR_EASING);
  assert.equal(easingToCss(HOLD_EASING), 'steps(1, end)');
  assert.equal(easingToCss(presetEasing('ease-out')), 'cubic-bezier(0, 0, 0.58, 1)');
  assert.equal(easingToCss(easingFromCss('cubic-bezier(0.2, 0, 0.8, 1)')), 'cubic-bezier(0.2, 0, 0.8, 1)');
});

test('handles stay inside the curve box and its unit of overshoot', () => {
  const wild = bezierEasing({ dx: -0.4, dy: -3 }, { dx: 1.6, dy: 2 });
  assert.deepEqual(constrainEasing(wild), bezierEasing({ dx: 0, dy: -1 }, { dx: 1, dy: 1 }, true));
  assert.deepEqual(constrainEasing(LINEAR_EASING), LINEAR_EASING, 'a named easing has no handles to clamp');
});

test('a linked pair mirrors about the middle; an unlinked one moves alone', () => {
  const base = bezierEasing({ dx: 0.5, dy: 0.5 }, { dx: 0.5, dy: 0.5 }, true);
  assert.deepEqual(withHandle(base, 'out', { dx: 0.2, dy: 0 }), bezierEasing({ dx: 0.8, dy: 1 }, { dx: 0.2, dy: 0 }, true));
  assert.deepEqual(withHandle(base, 'in', { dx: 0.3, dy: 0.9 }), bezierEasing({ dx: 0.3, dy: 0.9 }, { dx: 0.7, dy: 0.1 }, true));
  const free = withHandle(base, 'out', { dx: 0.2, dy: 0 }, false);
  assert.deepEqual(free, { kind: 'bezier', in: { dx: 0.5, dy: 0.5 }, out: { dx: 0.2, dy: 0 }, linked: false });
  /* a drag beyond the box is clamped first, so the mirror is too */
  assert.deepEqual(withHandle(base, 'out', { dx: 2, dy: -4 }), bezierEasing({ dx: 0, dy: 1 }, { dx: 1, dy: -1 }, true));
});

test('FX keyframes now hold a value, as motion keyframes already did', () => {
  const inst = {
    id: 'e1', effectId: 'adjust.contrast', enabled: true, params: { amount: 0 },
    keyframes: { amount: [{ t: 0, value: 0.1, ease: 'hold' } as Keyframe, { t: 2, value: 0.9 } as Keyframe] },
  };
  assert.equal(fxValueAt(inst, 'amount', 0.5), 0.1);
  assert.equal(fxValueAt(inst, 'amount', 1.999), 0.1);
  assert.equal(fxValueAt(inst, 'amount', 2), 0.9);
  /* a curved segment is still mixed by its curve */
  const curved = {
    ...inst,
    keyframes: { amount: [{ t: 0, value: 0, ease: 'ease-in' } as Keyframe, { t: 2, value: 10 } as Keyframe] },
  };
  assert.equal(fxValueAt(curved, 'amount', 1), 3.1535681250589302);
});
