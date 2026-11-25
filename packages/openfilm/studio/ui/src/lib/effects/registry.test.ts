import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import {
  addableEffectsOf, effectAppliesTo, effectDefOf, effectRegistry, effectsByCategory,
  isUnknownEffect, registerEffect, unknownDefOf,
} from './registry.ts';
import type { EffectDef } from './model.ts';

const extra: EffectDef = {
  id: 'test.audioOnly',
  category: 'audio',
  title: 'effects.test.audioOnly.title',
  params: [],
  appliesTo: ['audio'],
  preview: { supported: false, toPreview: () => null },
  export: { supported: false, toExport: () => null },
};

test('the registry is a Map and builtins are registered from the barrel', () => {
  assert.ok(effectRegistry instanceof Map);
  assert.ok(effectDefOf('adjust.brightness'));
  assert.ok(effectDefOf('fixed.volume')?.fixed);
  /* E-09: the two channel items are real fixed effects now, not reserved constants */
  assert.ok(effectDefOf('fixed.channelVolume')?.fixed);
  assert.ok(effectDefOf('fixed.panner')?.fixed);
  /* dB on the card, and the panner's two modes offered as the options the field can hold */
  assert.deepEqual(effectDefOf('fixed.channelVolume')!.params.map((p) => [p.key, p.unit]), [['left', 'dB'], ['right', 'dB']]);
  assert.deepEqual(effectDefOf('fixed.panner')!.params.map((p) => p.key), ['balance', 'mode']);
  assert.deepEqual(effectDefOf('fixed.panner')!.params[1]!.options?.map((o) => o.value), ['balance', 'pan']);
});

test('register, retrieve and query by category', () => {
  registerEffect(extra);
  assert.equal(effectDefOf(extra.id), extra);
  assert.ok(effectsByCategory('audio').some((def) => def.id === extra.id));
  assert.deepEqual(effectsByCategory('ai').map((def) => def.id), ['ai.cutout']);
  assert.equal(effectAppliesTo(extra, 'audio'), true);
  assert.equal(effectAppliesTo(extra, 'video'), false);
});

test('the add menu filters fixed items and respects appliesTo', () => {
  const video = addableEffectsOf('video').map((def) => def.id);
  assert.ok(video.includes('adjust.brightness'));
  assert.ok(video.includes('ai.cutout'), 'E-14: the cut-out is one more picture card');
  assert.ok(!video.some((id) => id.startsWith('fixed.')));
  assert.deepEqual(addableEffectsOf('audio').map((def) => def.id), [extra.id]);
});

test('unknown ids have a read-only fallback that supports neither preview nor export', () => {
  assert.equal(effectDefOf('vendor.thing'), undefined);
  assert.equal(isUnknownEffect('vendor.thing'), true);
  const fallback = unknownDefOf('vendor.thing');
  assert.equal(fallback.id, 'vendor.thing');
  assert.equal(fallback.title, 'effects.unknown.title');
  assert.equal(fallback.preview.supported, false);
  assert.equal(fallback.preview.toPreview({ id: 'x', effectId: 'vendor.thing', params: {}, enabled: true }, { clip: { src: '' }, declared: () => undefined }), null);
  assert.equal(fallback.export.supported, false);
});
