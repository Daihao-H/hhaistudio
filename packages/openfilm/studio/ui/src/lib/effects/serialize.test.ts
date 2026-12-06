import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { chainOf, chainToField, migrate, normalizeChain } from './serialize.ts';
import { paramsWithDefaults } from './params.ts';
import { effectDefOf } from './registry.ts';
import { EFFECT_IDS } from './defaults.ts';
import type { EffectChain, EffectInstance } from './model.ts';

test('a missing, bare-array or empty fx field migrates to an empty v1 chain', () => {
  assert.deepEqual(migrate(undefined), { effects: [] });
  assert.deepEqual(migrate(null), { effects: [] });
  assert.deepEqual(migrate({ version: 0 }), { effects: [] });
  assert.deepEqual(migrate([]), { effects: [] });
  assert.deepEqual(migrate({ effects: [] }), { effects: [] });
  assert.deepEqual(chainOf({}), { effects: [] });
  assert.equal(chainToField({ effects: [] }), null);
  assert.equal(chainToField(null), null);
});

test('v0 bare arrays are accepted and migrated without losing instances', () => {
  const chain = migrate([
    { id: 'a', effectId: 'adjust.brightness', enabled: true, params: { amount: 30 } },
    { id: 'b', effectId: 'vendor.unknown', enabled: false, params: { q: 7 } },
  ]);
  assert.deepEqual(chain.effects.map((e) => e.id), ['a', 'b']);
  assert.deepEqual(chain.effects[0]!.params, { amount: 30 });
});

test('an unknown effect id is kept whole and written back verbatim', () => {
  const raw = {
    id: 'vendor-1',
    effectId: 'unknown.vendor.foo',
    enabled: false,
    params: { alpha: 1, beta: 'x', gamma: true },
    keyframes: { alpha: [{ t: 0.5, value: 2, ease: 'ease-in' }] },
    label: 'kept',
  };
  const chain = normalizeChain({ effects: [raw] });
  assert.deepEqual(chain.effects[0], raw);
  const field = chainToField(chain)!;
  assert.deepEqual(field, { effects: [raw] });
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params', 'keyframes', 'label']);
});

test('default parameters do not reach the document; non-defaults and enabled:false do', () => {
  const chain: EffectChain = {
    effects: [
      { id: 'a', effectId: 'adjust.brightness', params: { amount: 0 }, enabled: true },
      { id: 'b', effectId: 'adjust.contrast', params: { amount: 25 }, enabled: false },
    ],
  };
  const field = chainToField(chain)!;
  assert.deepEqual(field.effects[0], { id: 'a', effectId: 'adjust.brightness', enabled: true, params: {} });
  assert.deepEqual(field.effects[1], { id: 'b', effectId: 'adjust.contrast', enabled: false, params: { amount: 25 } });
  assert.notEqual(field.effects, chain.effects, 'serialisation never mutates the draft');
});

test('an old project without fx reads as an empty chain and does not invent a field', () => {
  const clip = { src: 'a.mp4', style: 'opacity: 0.5', overrides: [{ fade: [0.2, 0] }] } as { fx?: unknown };
  assert.deepEqual(chainOf(clip), { effects: [] });
  assert.equal(chainToField(chainOf(clip)), null);
});

test('malformed instances are skipped rather than throwing', () => {
  const chain = normalizeChain({ effects: [null, { id: 'x' }, 42, { id: 'ok', effectId: 'adjust.hue', params: { amount: 10 } }] });
  assert.deepEqual(chain.effects.map((e: EffectInstance) => e.effectId), ['adjust.hue']);
  assert.deepEqual(migrate({ effects: 'not a list' }), { effects: [] });
});

test('an animation switch is written beside the frames it keeps, and a dangling one is dropped', () => {
  const raw = {
    id: 'a',
    effectId: 'adjust.brightness',
    enabled: true,
    params: { amount: 20 },
    keyframes: { amount: [{ t: 1, value: 10 }, { t: 2, value: 40 }] },
    keyframesOff: ['amount'],
  };
  const chain = normalizeChain({ effects: [raw] });
  assert.deepEqual(chain.effects[0], raw, 'the switch reads back exactly as it was written');
  const field = chainToField(chain)!;
  assert.deepEqual(field.effects[0], raw);
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params', 'keyframes', 'keyframesOff']);
  /* a switch left behind without its frames is not written: there is nothing off */
  const dangling: EffectInstance = { id: 'b', effectId: 'adjust.brightness', enabled: true, params: {}, keyframesOff: ['amount'] };
  assert.equal(chainToField({ effects: [dangling] })!.effects[0]!.keyframesOff, undefined);
});

test('M3-1: the four new primary parameters read their neutral defaults when a project omits them', () => {
  const def = effectDefOf(EFFECT_IDS.colorPrimary)!;
  /* an old project stores none of the new keys; the controls still show concrete neutral values */
  const filled = paramsWithDefaults(
    { id: 'p', effectId: EFFECT_IDS.colorPrimary, params: { exposure: 0.5 }, enabled: true },
    def,
  );
  assert.equal(filled.blackPoint, 0);
  assert.equal(filled.whitePoint, 1);
  assert.equal(filled.highlight, 0);
  assert.equal(filled.shadow, 0);
  assert.equal(filled.exposure, 0.5);
});

test('M3-1: new parameters only enter the document when non-default, in the fixed key order', () => {
  const neutral: EffectInstance = {
    id: 'n', effectId: EFFECT_IDS.colorPrimary, enabled: true,
    params: { blackPoint: 0, whitePoint: 1, highlight: 0, shadow: 0 },
  };
  assert.deepEqual(chainToField({ effects: [neutral] })!.effects[0]!.params, {},
    'neutral input levels and split are not written');
  const changed: EffectInstance = {
    id: 'c', effectId: EFFECT_IDS.colorPrimary, enabled: true,
    params: { blackPoint: 0.2, whitePoint: 0.9, highlight: 30, shadow: -20 },
  };
  const field = chainToField({ effects: [changed] })!;
  assert.deepEqual(field.effects[0]!.params, { blackPoint: 0.2, whitePoint: 0.9, highlight: 30, shadow: -20 });
  /* the serialiser keeps its own key order regardless of the new parameter names */
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params']);
});

test('M3-2: wheel luma reads its neutral default when a project omits it', () => {
  const def = effectDefOf(EFFECT_IDS.colorWheels)!;
  /* an old project stores none of the three luma keys; the controls still show a concrete neutral 0 */
  const filled = paramsWithDefaults(
    { id: 'w', effectId: EFFECT_IDS.colorWheels, params: { shadowHue: 30 }, enabled: true },
    def,
  );
  assert.equal(filled.shadowLuma, 0);
  assert.equal(filled.midLuma, 0);
  assert.equal(filled.highLuma, 0);
  assert.equal(filled.shadowHue, 30);
});

test('M3-2: wheel luma only enters the document when non-default, in the fixed key order', () => {
  const neutral: EffectInstance = {
    id: 'n', effectId: EFFECT_IDS.colorWheels, enabled: true,
    params: { shadowLuma: 0, midLuma: 0, highLuma: 0 },
  };
  assert.deepEqual(chainToField({ effects: [neutral] })!.effects[0]!.params, {},
    'a neutral luma is not written');
  const changed: EffectInstance = {
    id: 'c', effectId: EFFECT_IDS.colorWheels, enabled: true,
    params: { shadowLuma: 20, midLuma: -30, highLuma: 40 },
  };
  const field = chainToField({ effects: [changed] })!;
  assert.deepEqual(field.effects[0]!.params, { shadowLuma: 20, midLuma: -30, highLuma: 40 });
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params']);
});

test('M3-3: an old card without curve keys reads them all as empty, and writes none', () => {
  const old: EffectInstance = {
    id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true, params: {},
  };
  assert.deepEqual(paramsWithDefaults(old, effectDefOf(EFFECT_IDS.colorCurves)!), {
    master: '', red: '', green: '', blue: '',
  });
  assert.deepEqual(chainToField({ effects: [old] })!.effects[0]!.params, {},
    'no curve key is written at the defaults');
});

test('M3-3: only non-default curves are written, in the registered key order', () => {
  const changed: EffectInstance = {
    id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true,
    params: { master: '0/0 0.5/0.8 1/1', red: '', green: '', blue: '0/0 0.5/0.3 1/1' },
  };
  const field = chainToField({ effects: [changed] })!;
  assert.deepEqual(field.effects[0]!.params, {
    master: '0/0 0.5/0.8 1/1', blue: '0/0 0.5/0.3 1/1',
  }, 'empty channels are dropped but real curves survive verbatim');
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params']);
});

test('M3-3: a curve round-trips through the document character for character', () => {
  const curve = '0/0 0.125/0.0625 0.5/0.5 0.875/0.9375 1/1';
  const chain: EffectChain = {
    effects: [{ id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true, params: { master: curve } }],
  };
  const written = chainToField(chain)!;
  const reread = migrate(written);
  assert.equal(reread.effects[0]!.params.master, curve, 'the string is not re-encoded on read');
  assert.equal(JSON.stringify(chainToField(reread)), JSON.stringify(written),
    'a second round-trip produces the identical document');
});

test('M3-3: a hand-added keyframe on a curve is dropped, because curves cannot be animated', () => {
  const chain = migrate({
    effects: [{
      id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true, params: { master: '0/0 1/1' },
      keyframes: { master: [{ t: 0, value: 0.4, ease: 'ease-in' }] },
    }],
  });
  assert.equal(chain.effects[0]!.keyframes, undefined,
    'an un-animatable parameter keeps no keyframes, even from a hand-edited document');
});

test('M3-4/M3-5: an old card without HSL keys reads all fourteen defaults, and writes none', () => {
  const old: EffectInstance = {
    id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true, params: {},
  };
  assert.deepEqual(paramsWithDefaults(old, effectDefOf(EFFECT_IDS.colorHsl)!), {
    hueCenter: 0, hueWidth: 30, hueSoft: 8,
    satMin: 0, satMax: 100, satSoft: 10,
    strength: 100, shiftHue: 0, shiftSat: 0,
    lMin: 0, lMax: 100, lSoft: 0,
    denoiseLuma: 0, denoiseChroma: 0,
  });
  assert.deepEqual(chainToField({ effects: [old] })!.effects[0]!.params, {},
    'no HSL key is written at the defaults');
});

test('M3-4/M3-5: fourteen HSL numbers round-trip character for character, in the fixed key order', () => {
  const params = {
    hueCenter: 120, hueWidth: 45, hueSoft: 12,
    satMin: 20, satMax: 85, satSoft: 7,
    strength: 60, shiftHue: -35, shiftSat: 25,
    lMin: 15, lMax: 90, lSoft: 5,
    denoiseLuma: 30, denoiseChroma: 12,
  };
  const chain: EffectChain = {
    effects: [{ id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true, params }],
  };
  const written = chainToField(chain)!;
  assert.deepEqual(written.effects[0]!.params, params, 'every value survives verbatim');
  assert.deepEqual(Object.keys(written.effects[0]!), ['id', 'effectId', 'enabled', 'params']);
  const reread = migrate(written);
  assert.deepEqual(reread.effects[0]!.params, params, 'a read-back keeps every number');
  assert.equal(JSON.stringify(chainToField(reread)), JSON.stringify(written),
    'a second round-trip produces the identical document');
});

test('M3-4: hand-added keyframes on any HSL parameter are dropped (fail-closed)', () => {
  const chain = migrate({
    effects: [{
      id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true,
      params: { hueCenter: 120 },
      keyframes: {
        hueCenter: [{ t: 0, value: 10, ease: 'linear' }],
        satMin: [{ t: 1, value: 20 }],
        lMin: [{ t: 2, value: 30 }],
        denoiseLuma: [{ t: 3, value: 40 }],
      },
    }],
  });
  assert.equal(chain.effects[0]!.keyframes, undefined,
    'all fourteen parameters opt out, so no HSL keyframe survives a document read');
});

test('M3-6: an old card without Look keys reads all five defaults, and writes none', () => {
  const old: EffectInstance = {
    id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true, params: {},
  };
  assert.deepEqual(paramsWithDefaults(old, effectDefOf(EFFECT_IDS.lookCreative)!), {
    strength: 100, vibrance: 0, fade: 0,
    shadowTint: '#808080', highlightTint: '#808080',
  });
  assert.deepEqual(chainToField({ effects: [old] })!.effects[0]!.params, {},
    'no Look key is written at the defaults');
});

test('M3-6: the Look’s five values round-trip character for character, in the fixed key order', () => {
  const params = {
    strength: 60, vibrance: -25, fade: 30, shadowTint: '#123456', highlightTint: '#abcdef',
  };
  const chain: EffectChain = {
    effects: [{ id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true, params }],
  };
  const written = chainToField(chain)!;
  assert.deepEqual(written.effects[0]!.params, params, 'every value survives verbatim');
  assert.deepEqual(Object.keys(written.effects[0]!), ['id', 'effectId', 'enabled', 'params']);
  const reread = migrate(written);
  assert.deepEqual(reread.effects[0]!.params, params, 'a read-back keeps every value');
  assert.equal(JSON.stringify(chainToField(reread)), JSON.stringify(written),
    'a second round-trip produces the identical document');
});

test('M3-6: hand-added keyframes on any Look parameter are dropped (fail-closed)', () => {
  const chain = migrate({
    effects: [{
      id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true,
      params: { vibrance: 20 },
      keyframes: {
        strength: [{ t: 0, value: 50 }],
        vibrance: [{ t: 1, value: 10 }],
        fade: [{ t: 2, value: 30 }],
      },
    }],
  });
  assert.equal(chain.effects[0]!.keyframes, undefined,
    'all five parameters opt out, so no Look keyframe survives a document read');
});
