import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { effectRegistry } from './registry.ts';
import { EFFECT_IDS } from './defaults.ts';
import {
  exportFilterOf, exportCapabilityOf, exportPlanOf, mapChainToExport, noExportAdapter, notesAcross, toExport, unsupportedNotesOf,
} from './export-map.ts';
import type { EffectChain } from './model.ts';

const chain = (): EffectChain => ({
  effects: [
    { id: 'a', effectId: 'adjust.brightness', params: { amount: 20 }, enabled: true },
    { id: 'b', effectId: 'perspective.dropShadow', params: {}, enabled: true },
    { id: 'c', effectId: 'blur.gaussian', params: { amount: 10 }, enabled: false },
    { id: 'd', effectId: 'adjust.hue', params: { amount: -30 }, enabled: true },
  ],
});

test('the filters a chain becomes are readable, and what is carried is not pretended', () => {
  assert.equal(exportCapabilityOf('adjust.brightness'), 'supported');
  /* E-10b: the alpha effects have no filter step, but the renderer bakes their CSS into the frames */
  assert.equal(exportCapabilityOf('perspective.dropShadow'), 'supported');
  assert.equal(exportCapabilityOf('perspective.stroke'), 'supported');
  assert.equal(exportCapabilityOf('perspective.innerShadow'), 'supported');
  assert.equal(exportCapabilityOf('ai.cutout'), 'unsupported');
  assert.equal(exportCapabilityOf('unknown.vendor'), 'unsupported');
  assert.equal(noExportAdapter().supported, false);
  /* no effect claims support it cannot deliver: a filter step, or CSS the renderer bakes */
  for (const def of effectRegistry.values()) {
    const step = def.export.toExport({ id: 'x', effectId: def.id, params: {}, enabled: true });
    assert.equal(def.export.supported ? step != null || def.export.baked === 'css' : step == null, true, def.id);
  }
});

test('a chain maps in processing order, skipping the cards that are off', () => {
  const steps = mapChainToExport(chain());
  assert.deepEqual(steps.map((step) => step.effectId), ['adjust.brightness', 'adjust.hue']);
  assert.deepEqual(steps.map((step) => step.op), ['eq', 'hue']);
  assert.equal(exportFilterOf(chain()), 'eq=brightness=0.2,hue=h=-30');
  assert.equal(exportFilterOf({ effects: [] }), '');
});

test('one instance’s step carries its numbers, and null means no filter can express it', () => {
  const step = toExport({ id: 'a', effectId: 'adjust.brightness', params: { amount: 20 }, enabled: true });
  assert.deepEqual(step, { effectId: 'adjust.brightness', op: 'eq', params: { brightness: 0.2 }, filter: 'eq=brightness=0.2' });
  /* a CSS-baked effect has no filter step, yet is still in the exported frames — the two facts are separate */
  assert.equal(toExport({ id: 'b', effectId: 'perspective.stroke', params: {}, enabled: true }), null);
  assert.equal(exportCapabilityOf('perspective.stroke'), 'supported');
  assert.equal(toExport({ id: 'c', effectId: 'unknown.vendor', params: {}, enabled: true }), null);
});

test('what the export cannot run is listed by instance, with the reason — never as a silent drop', () => {
  const notes = unsupportedNotesOf({
    effects: [
      { id: 's', effectId: 'perspective.dropShadow', params: {}, enabled: true },
      { id: 'b', effectId: 'adjust.brightness', params: { amount: 20 }, enabled: true },
      { id: 'e', effectId: 'ai.cutout', params: {}, enabled: true },
    ],
  });
  /* E-10b: a shadow is baked into the frames, so it is not reported; the cut-out waits for the matting service */
  assert.deepEqual(notes.map((n) => n.instId), ['e']);
  assert.equal(notes[0]!.effectId, 'ai.cutout');
  assert.equal(notes[0]!.note, 'effects.export.note.aiCutout');
  /* an unknown id is kept and reported as unknown, not as one of the known effects */
  assert.deepEqual(unsupportedNotesOf({ effects: [{ id: 'u', effectId: 'vendor.thing', params: {}, enabled: true }] }),
    [{ instId: 'u', effectId: 'vendor.thing', note: 'effects.export.note.unknown' }]);
  /* a card that is off is not "unsupported": it is off, and nothing is said about it */
  assert.deepEqual(unsupportedNotesOf({
    effects: [{ id: 's', effectId: 'ai.cutout', params: {}, enabled: false }],
  }), []);
});

test('the plan reads a chain once: steps, filter, notes and how many landed', () => {
  const plan = exportPlanOf(chain());
  assert.equal(plan.applied, 2);
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.filter, 'eq=brightness=0.2,hue=h=-30');
  /* the drop shadow has no filter step, but the renderer bakes it, so it is not a note */
  assert.deepEqual(plan.notes, []);
  assert.deepEqual(exportPlanOf({ effects: [] }), { steps: [], filter: '', notes: [], applied: 0 });
});

test('M3-3: curves are a supported CSS-baked effect, never listed as an unsupported note', () => {
  const withCurves: EffectChain = {
    effects: [{ id: 'v', effectId: EFFECT_IDS.colorCurves, params: { master: '0/0 0.5/0.8 1/1' }, enabled: true }],
  };
  assert.deepEqual(unsupportedNotesOf(withCurves), [], 'a graded curve is baked, not reported as missing');
  assert.deepEqual(notesAcross([withCurves]), [], 'the same across a whole film');
  assert.equal(exportCapabilityOf(EFFECT_IDS.colorCurves), 'supported');
  /* no filter step (the pixels are the preview's CSS), so it is not counted in the applied filter plan */
  assert.equal(exportPlanOf(withCurves).steps.length, 0);
  assert.deepEqual(exportPlanOf(withCurves).notes, []);
  /* a chain that also has a real filter keeps only that filter applied */
  assert.equal(exportPlanOf({
    effects: [
      ...withCurves.effects,
      { id: 'b', effectId: 'adjust.brightness', params: { amount: 20 }, enabled: true },
    ],
  }).applied, 1);
});

test('M3-4: an HSL target is a supported CSS-baked effect, never listed as unsupported', () => {
  const withHsl: EffectChain = {
    effects: [{ id: 'h', effectId: EFFECT_IDS.colorHsl, params: { hueCenter: 120, shiftHue: 20 }, enabled: true }],
  };
  assert.deepEqual(unsupportedNotesOf(withHsl), [], 'a shifted target is baked, not reported missing');
  assert.deepEqual(notesAcross([withHsl]), [], 'the same across a whole film');
  assert.equal(exportCapabilityOf(EFFECT_IDS.colorHsl), 'supported');
  /* the huesaturation string is a plan reading only: no filter step reaches the applied budget */
  assert.equal(exportPlanOf(withHsl).steps.length, 0);
  assert.deepEqual(exportPlanOf(withHsl).notes, []);
});

test('M3-6: a Look is a supported CSS-baked effect, never listed as unsupported', () => {
  const withLook: EffectChain = {
    effects: [{ id: 'l', effectId: EFFECT_IDS.lookCreative, params: { vibrance: 30 }, enabled: true }],
  };
  assert.deepEqual(unsupportedNotesOf(withLook), [], 'a graded look is baked, not reported missing');
  assert.deepEqual(notesAcross([withLook]), [], 'the same across a whole film');
  assert.equal(exportCapabilityOf(EFFECT_IDS.lookCreative), 'supported');
  /* the vibrance/eq/colorbalance string is a plan reading only: no filter step reaches the applied budget */
  assert.equal(exportPlanOf(withLook).steps.length, 0);
  assert.deepEqual(exportPlanOf(withLook).notes, []);
  /* a chain that also has a real filter keeps only that filter applied */
  assert.equal(exportPlanOf({
    effects: [
      ...withLook.effects,
      { id: 'b', effectId: EFFECT_IDS.brightness, params: { amount: 20 }, enabled: true },
    ],
  }).applied, 1);
});
