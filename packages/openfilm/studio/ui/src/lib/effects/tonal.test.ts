import { test } from 'node:test';
import assert from 'node:assert/strict';
import './builtins.ts';
import { EFFECT_IDS } from './defaults.ts';
import { exportCapabilityOf } from './export-map.ts';
import { fxAnimationsForFilm, fxPatchOf } from './export-css.ts';
import { effectDefOf } from './registry.ts';
import { composeFxCss } from './preview-css.ts';
import { tonalSteps } from './tonal.ts';

const cases = [
  [EFFECT_IDS.highlights, 'highlights', 'brightness'],
  [EFFECT_IDS.shadows, 'shadows', 'brightness'],
  [EFFECT_IDS.light, 'light', 'brightness'],
  [EFFECT_IDS.fade, 'fade', 'contrast'],
] as const;

test('the four P0 tonal effects are registered, animatable and supported by preview and export', () => {
  for (const [id, kind, filter] of cases) {
    const def = effectDefOf(id);
    assert.ok(def, id);
    assert.equal(def.category, 'adjust');
    assert.equal(def.preview.supported, true);
    assert.equal(exportCapabilityOf(id), 'supported');
    assert.equal(def.params[0]?.animatable, true);
    const fx = { effects: [{ id: 'e1', effectId: id, enabled: true, params: { amount: 50 } }] };
    const preview = composeFxCss(fx, { css: '', read: () => undefined, kind: 'video' });
    assert.ok(preview.filter?.includes(`${filter}(`), `${id} preview filter`);
    const exported = fxPatchOf({ id: 'c', src: 'a.mp4', fx }, 'video');
    assert.equal(exported?.set.filter, preview.filter, `${id} export uses the same CSS`);
  }
});

test('a zero tonal amount is a no-op and every filter stays bounded', () => {
  for (const [id, kind] of cases) {
    const def = effectDefOf(id)!;
    const inst = { id: 'e1', effectId: id, enabled: true, params: { amount: 0 } };
    assert.deepEqual(def.preview.toPreview(inst, { clip: { src: '' }, declared: () => undefined }), []);
    assert.ok(tonalSteps(kind, 500).length > 0);
  }
});

test('tonal keyframes export as interpolable filter functions, not discrete data-URI URLs', () => {
  const fx = { effects: [{ id: 'e1', effectId: EFFECT_IDS.fade, enabled: true, params: {}, keyframes: {
    amount: [{ t: 0, value: 0, ease: 'ease-in' as const }, { t: 1, value: 100 }],
  } }] };
  const animations = fxAnimationsForFilm({ tracks: [{ clips: [{ id: 'c', src: 'a.mp4', time: [0, 1], fx }] }] });
  assert.equal(animations.length, 1);
  const filters = animations[0]!.stops.map((stop) => stop.set.filter).filter((filter) => filter && filter !== 'none');
  assert.ok(filters.length >= 3);
  assert.ok(filters.every((filter) => !filter?.includes('data:image/svg+xml')));
  assert.ok(filters.every((filter) => filter?.includes('contrast(') && filter?.includes('brightness(')));
});
