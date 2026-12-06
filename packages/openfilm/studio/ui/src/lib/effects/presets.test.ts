import test from 'node:test';
import assert from 'node:assert/strict';
import './builtins.ts';
import {
  applyPreset, deletePreset, presetById, presetFromChain, presetsCompatible,
  readPresets, renamePreset, savePreset,
} from './presets.ts';
import { paramsWithDefaults } from './params.ts';
import { EFFECT_IDS } from './defaults.ts';
import type { EffectChain, EffectDef, EffectPresets } from './model.ts';

const empty = (): EffectPresets => ({ version: 1, items: [] });

const chain = (...effects: Array<{ id: string; effectId: string; params?: Record<string, number | string | boolean>; enabled?: boolean }>): EffectChain =>
  ({ effects: effects.map((e) => ({ id: e.id, effectId: e.effectId, params: e.params ?? {}, enabled: e.enabled !== false })) });

test('a preset stores only parameters that differ from the default', () => {
  const saved = savePreset(empty(), chain(
    { id: 'a', effectId: 'adjust.contrast', params: { amount: 25 } },
    { id: 'b', effectId: 'adjust.brightness', params: { amount: 0 } },
  ), 'Look', { id: 'p1' });

  assert.deepEqual(saved.items[0]!.effects, [
    { effectId: 'adjust.contrast', enabled: true, params: { amount: 25 } },
    /* the explicit 0 is the default, so it is not written at all */
    { effectId: 'adjust.brightness', enabled: true, params: {} },
  ]);
  assert.equal(saved.version, 1);
});

test('a preset keeps the enabled flag so a muted effect stays muted when applied', () => {
  const saved = savePreset(empty(), chain({ id: 'a', effectId: 'blur.gaussian', params: { amount: 8 }, enabled: false }), 'Soft', { id: 'p1' });
  assert.equal(saved.items[0]!.effects[0]!.enabled, false);
});

test('saving a name that already exists updates that preset and keeps one instance', () => {
  const first = savePreset(empty(), chain({ id: 'a', effectId: 'adjust.contrast', params: { amount: 10 } }), 'Look', { id: 'p1' });
  const second = savePreset(first, chain({ id: 'b', effectId: 'adjust.saturate', params: { amount: 40 } }), '  Look  ', { id: 'p2' });

  assert.equal(second.items.length, 1);
  assert.equal(second.items[0]!.id, 'p1');
  assert.equal(second.items[0]!.name, 'Look');
  assert.deepEqual(second.items[0]!.effects, [{ effectId: 'adjust.saturate', enabled: true, params: { amount: 40 } }]);
});

test('an empty name saves nothing', () => {
  const base = empty();
  assert.equal(savePreset(base, chain({ id: 'a', effectId: 'adjust.contrast' }), '   '), base);
});

test('apply updates an existing instance of the same effect instead of appending a duplicate', () => {
  const preset = presetFromChain(empty(), chain({ id: 'a', effectId: 'adjust.contrast', params: { amount: 30 } }), 'Look', 'p1');
  const target = chain(
    { id: 'keep', effectId: 'adjust.brightness', params: { amount: 5 } },
    { id: 'existing', effectId: 'adjust.contrast', params: { amount: 1 } },
  );

  const { chain: merged, applied } = applyPreset(target, preset.items[0]!);
  assert.equal(applied, true);
  assert.deepEqual(merged.effects.map((e) => e.id), ['keep', 'existing']);
  assert.deepEqual(merged.effects[1]!.params, { amount: 30 });
  /* the untouched neighbour is preserved, not rewritten */
  assert.deepEqual(merged.effects[0]!.params, { amount: 5 });
});

test('applying the same preset twice is idempotent (no duplicated instances)', () => {
  const preset = presetFromChain(empty(), chain(
    { id: 'a', effectId: 'adjust.contrast', params: { amount: 30 } },
    { id: 'b', effectId: 'perspective.dropShadow', params: { x: 12 } },
  ), 'Look', 'p1').items[0]!;
  const start = chain({ id: 'base', effectId: 'adjust.brightness', params: { amount: 2 } });

  const once = applyPreset(start, preset).chain;
  const twice = applyPreset(once, preset).chain;
  assert.deepEqual(twice, once);
  assert.equal(twice.effects.filter((e) => e.effectId === 'adjust.contrast').length, 1);
  assert.equal(twice.effects.filter((e) => e.effectId === 'perspective.dropShadow').length, 1);
});

test('the match is the nth instance of an effect id, so a two-instance chain stays two', () => {
  const preset = presetFromChain(empty(), chain(
    { id: 'a', effectId: 'adjust.contrast', params: { amount: 10 } },
    { id: 'b', effectId: 'adjust.contrast', params: { amount: 20 } },
  ), 'Double', 'p1').items[0]!;
  const start = chain(
    { id: 'one', effectId: 'adjust.contrast', params: { amount: 1 } },
    { id: 'two', effectId: 'adjust.contrast', params: { amount: 2 } },
  );

  const once = applyPreset(start, preset).chain;
  assert.deepEqual(once.effects.map((e) => [e.id, e.params.amount]), [['one', 10], ['two', 20]]);
  assert.deepEqual(applyPreset(once, preset).chain, once);
});

test('a preset with an unknown effect id skips it instead of appending a dead card', () => {
  const preset = { id: 'p1', name: 'Vendor', effects: [{ effectId: 'vendor.magic', enabled: true, params: { amount: 3 } }] };
  const start = chain({ id: 'a', effectId: 'adjust.contrast', params: { amount: 1 } });
  const result = applyPreset(start, preset);
  assert.equal(result.applied, true);
  assert.deepEqual(result.skipped, ['vendor.magic']);
  assert.deepEqual(result.chain, start);
});

test('a newer preset schema is refused, and the chain is left untouched', () => {
  const preset = presetFromChain(empty(), chain({ id: 'a', effectId: 'adjust.contrast', params: { amount: 4 } }), 'New', 'p1').items[0]!;
  const start = chain({ id: 'a', effectId: 'adjust.contrast', params: { amount: 1 } });
  const result = applyPreset(start, preset, { version: 2 });
  assert.equal(result.applied, false);
  assert.equal(result.chain, start);
  assert.equal(presetsCompatible(1), true);
  assert.equal(presetsCompatible(2), false);
});

test('a changed default moves absent parameters, while an explicit value is kept', () => {
  const fade = (defaultAmount: number): EffectDef => ({
    id: 'test.fade',
    category: 'adjust',
    title: 'test',
    params: [{ key: 'amount', label: 'amount', kind: 'percent', min: 0, max: 100, step: 1, default: defaultAmount }],
    preview: { supported: false, toPreview: () => null },
    export: { supported: false, toExport: () => null },
  });
  const resolveAt = (defaultAmount: number) => (id: string) => id === 'test.fade' ? fade(defaultAmount) : undefined;
  const base = { version: 1, items: [] } as EffectPresets;

  /* old build: default 0, the author explicitly chose 60 and left the second effect at the default */
  const saved = savePreset(base, chain(
    { id: 'a', effectId: 'test.fade', params: { amount: 60 } },
    { id: 'b', effectId: 'test.fade', params: { amount: 0 } },
  ), 'Fade', { id: 'p1', resolve: resolveAt(0) });
  assert.deepEqual(saved.items[0]!.effects.map((e) => e.params), [{ amount: 60 }, {}]);

  /* new build: default 20; the explicit 60 stays, the absent one now means 20 */
  const applied = applyPreset(chain(
    { id: 'a', effectId: 'test.fade', params: {} },
    { id: 'b', effectId: 'test.fade', params: {} },
  ), saved.items[0]!, { resolve: resolveAt(20) }).chain;
  assert.deepEqual(applied.effects[0]!.params, { amount: 60 });
  assert.deepEqual(applied.effects[1]!.params, {});
  assert.equal(paramsWithDefaults(applied.effects[1]!, fade(20)).amount, 20);
});

test('delete and rename touch only the named preset', () => {
  let presets = savePreset(empty(), chain({ id: 'a', effectId: 'adjust.contrast' }), 'One', { id: 'p1' });
  presets = savePreset(presets, chain({ id: 'b', effectId: 'adjust.saturate' }), 'Two', { id: 'p2' });
  presets = renamePreset(presets, 'p1', 'Renamed');
  assert.deepEqual(presets.items.map((p) => p.name), ['Renamed', 'Two']);
  assert.equal(presetById(presets, 'p2')!.name, 'Two');
  presets = deletePreset(presets, 'p1');
  assert.deepEqual(presets.items.map((p) => p.id), ['p2']);
  /* unknown ids are a no-op, not a corruption */
  assert.equal(deletePreset(presets, 'missing'), presets);
  assert.equal(renamePreset(presets, 'missing', 'X'), presets);
});

test('reading a document field drops defaults and tolerates a hand-edited shape', () => {
  assert.deepEqual(readPresets(undefined), { version: 1, items: [] });
  const read = readPresets({
    version: 1,
    items: [
      { id: 'p1', name: ' Look ', effects: [{ effectId: 'adjust.contrast', params: { amount: 0, vendor: 'x' } }] },
      { name: 'no effects', effects: 'nope' },
    ],
  });
  assert.equal(read.items.length, 1);
  assert.equal(read.items[0]!.name, 'Look');
  assert.deepEqual(read.items[0]!.effects[0]!.params, { vendor: 'x' });
});

/*
 * M3-6, TR-M3-6.1: the Look rides on the very same preset system — no second one, and no id of its own. The rule that a
 * preset entry never stores an instance id stays exactly as it was: ids belong to a clip, not to a look.
 */
test('M3-6: a Look preset stores no instance id, and the default strength is dropped by the diff', () => {
  const saved = savePreset(empty(), chain(
    { id: 'clip-1', effectId: EFFECT_IDS.lookCreative, params: { strength: 100, vibrance: 30 } },
  ), 'Warm', { id: 'p1' });

  assert.deepEqual(saved.items[0]!.effects, [
    { effectId: EFFECT_IDS.lookCreative, enabled: true, params: { vibrance: 30 } },
  ], 'the default strength 100 is the default, so it is not written');
  assert.equal(Object.prototype.hasOwnProperty.call(saved.items[0]!.effects[0]!, 'id'), false,
    'a preset entry carries no instance id');
  assert.deepEqual(Object.keys(saved.items[0]!.effects[0]!), ['effectId', 'enabled', 'params']);
});

test('M3-6: a saved Look preset applies to a chain and gets a fresh instance id', () => {
  const saved = savePreset(empty(), chain(
    { id: 'clip-1', effectId: EFFECT_IDS.lookCreative, params: { vibrance: 40, fade: 20 } },
  ), 'Film look', { id: 'p1' });
  const start = chain({ id: 'other', effectId: 'adjust.brightness', params: { amount: 5 } });

  const { chain: merged, applied } = applyPreset(start, saved.items[0]!);
  assert.equal(applied, true);
  const look = merged.effects.find((one) => one.effectId === EFFECT_IDS.lookCreative)!;
  assert.ok(look, 'the look is on the chain');
  assert.notEqual(look.id, 'clip-1', 'the instance id is made on the spot: it belongs to a clip, not to a preset');
  assert.deepEqual(look.params, { vibrance: 40, fade: 20 });
  /* the neighbour is untouched */
  assert.deepEqual(merged.effects[0]!.params, { amount: 5 });

  /* and the round trip: what was saved reads back the same, look entry and all */
  const again = savePreset(empty(), merged, 'Film look', { id: 'p2' });
  assert.deepEqual(
    again.items[0]!.effects.find((entry) => entry.effectId === EFFECT_IDS.lookCreative),
    saved.items[0]!.effects[0],
    'save → apply → save is the same preset',
  );
});

test('M3-6: a Look preset is not written with the strength it never changed', () => {
  const saved = savePreset(empty(), chain(
    { id: 'a', effectId: EFFECT_IDS.lookCreative, params: { strength: 40 } },
  ), 'Soft', { id: 'p1' });
  assert.deepEqual(saved.items[0]!.effects[0]!.params, { strength: 40 },
    'a strength that differs from the default is kept');
  /* and a build that later changes the default moves every preset that never overrode it */
  const applied = applyPreset(chain({ id: 'a', effectId: EFFECT_IDS.lookCreative, params: {} }), saved.items[0]!).chain;
  assert.deepEqual(applied.effects[0]!.params, { strength: 40 }, 'the explicit strength stays');
});
