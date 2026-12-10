/**
 * M5-3 — enforces the parameter-level preview/export audit (`export-audit.ts`).
 *
 * Four things are pinned, and each is the answer to one half of `TR-M5-3.1`:
 * - the audit covers exactly the registry's chain-effect parameters (no unchecked row, no stale one);
 * - every `preview-css` parameter changes the CSS an export bakes, proven by running the real composer;
 * - every `none` parameter names a reason with one i18n key, and that key resolves in all five locales;
 * - the adapter column matches what each effect's `ExportAdapter` actually declares.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './index.ts';
import { effectRegistry } from './registry.ts';
import { EFFECT_IDS } from './defaults.ts';
import { exportRouteOf, paramExportAudit } from './export-audit.ts';
import { composeFxCss } from './preview-css.ts';
import { ffmpegStepOf, hasFfmpegMapping, unsupportedReasonOf } from './ffmpeg-map.ts';
import { encodeLut, parseCube } from './lut.ts';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import type { EffectParamValue } from './model.ts';

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const compose = (effectId: string, params: Record<string, EffectParamValue>): string | null =>
  composeFxCss(
    { effects: [{ id: 'audit', effectId, params, enabled: true }] },
    { css: '', read: () => undefined, kind: 'video' },
  ).css;

type Sample = { baseline?: Record<string, EffectParamValue>; value: EffectParamValue };
const S = (value: EffectParamValue, baseline: Record<string, EffectParamValue> = {}): Sample => ({ value, baseline });

/** A non-identity 2×2×2 cube, encoded the way the card stores an import. */
const AUDIT_LUT = (() => {
  const cube = parseCube([
    'TITLE "Audit"', 'LUT_3D_SIZE 2',
    '1 1 1', '0 1 1', '1 0 1', '0 0 1', '1 1 0', '0 1 0', '1 0 0', '0 0 0',
  ].join('\n'));
  assert.ok(cube, 'the audit cube parses');
  return encodeLut('Audit', cube);
})();

/* Supporting values that make a single parameter's effect visible (a wheel's hue needs a strength, a curve needs to
   leave the identity, the HSL plane needs a shift to paint at all). */
const WHEEL_BASE = { shadowHue: 0, shadowAmount: 50, midHue: 120, midAmount: 50, highHue: 240, highAmount: 50 };
const HSL_BASE = { shiftHue: 40, shiftSat: 20, strength: 100 };
/* The L band's edges only cut the ramp when the band starts above mid grey; without that, every ramp sample sits
   inside it and the picture is unchanged (the planar preview's documented limit). */
const HSL_L_BASE = { ...HSL_BASE, lMin: 60, lMax: 100, lSoft: 0 };
const LOOK_BASE = { vibrance: 40, fade: 20, shadowTint: '#c08040', highlightTint: '#4060c0' };
const STROKE_BASE = { width: 4 };
const DIRECTIONAL_BASE = { angle: 0, amount: 12 };
const CURVE = '0/0 0.5/0.65 1/1';

const SAMPLES: Readonly<Record<string, Readonly<Record<string, Sample>>>> = {
  [EFFECT_IDS.brightness]: { amount: S(20) },
  [EFFECT_IDS.contrast]: { amount: S(20) },
  [EFFECT_IDS.saturate]: { amount: S(40) },
  [EFFECT_IDS.hue]: { amount: S(30) },
  [EFFECT_IDS.grayscale]: { amount: S(40) },
  [EFFECT_IDS.highlights]: { amount: S(40) },
  [EFFECT_IDS.shadows]: { amount: S(40) },
  [EFFECT_IDS.light]: { amount: S(40) },
  [EFFECT_IDS.fade]: { amount: S(40) },
  [EFFECT_IDS.gaussian]: { amount: S(10) },
  [EFFECT_IDS.sharpen]: { amount: S(50) },
  [EFFECT_IDS.directional]: { angle: S(45, DIRECTIONAL_BASE), amount: S(40, DIRECTIONAL_BASE) },
  [EFFECT_IDS.mosaic]: { size: S(24) },
  [EFFECT_IDS.vignette]: {
    amount: S(80), centerX: S(30), centerY: S(70), roundness: S(25), feather: S(75), centerHighlight: S(40),
  },
  [EFFECT_IDS.colorPrimary]: {
    temperature: S(30), tint: S(20), exposure: S(1), contrast: S(20), saturation: S(30),
    blackPoint: S(0.2), whitePoint: S(0.8), highlight: S(30), shadow: S(-30),
  },
  [EFFECT_IDS.colorWheels]: {
    shadowHue: S(60, WHEEL_BASE), shadowAmount: S(80, WHEEL_BASE), shadowLuma: S(30, WHEEL_BASE),
    midHue: S(160, WHEEL_BASE), midAmount: S(80, WHEEL_BASE), midLuma: S(-30, WHEEL_BASE),
    highHue: S(280, WHEEL_BASE), highAmount: S(80, WHEEL_BASE), highLuma: S(30, WHEEL_BASE),
  },
  [EFFECT_IDS.colorCurves]: { master: S(CURVE), red: S(CURVE), green: S(CURVE), blue: S(CURVE) },
  [EFFECT_IDS.colorHsl]: {
    hueCenter: S(120, HSL_BASE),
    /* the planar preview cannot narrow by hue distance: these two are documented `none` */
    hueWidth: S(60, HSL_BASE),
    hueSoft: S(40, HSL_BASE),
    satMin: S(20, HSL_BASE),
    satMax: S(80, HSL_BASE),
    satSoft: S(30, { ...HSL_BASE, satMax: 60 }),
    strength: S(50, HSL_BASE),
    shiftHue: S(80, HSL_BASE),
    shiftSat: S(-40, HSL_BASE),
    lMin: S(70, HSL_L_BASE),
    lMax: S(90, HSL_L_BASE),
    lSoft: S(20, HSL_L_BASE),
    /* the two export-plan denoise scalars are not in the painted picture */
    denoiseLuma: S(50, HSL_BASE),
    denoiseChroma: S(50, HSL_BASE),
  },
  [EFFECT_IDS.colorLut]: { lut: S(AUDIT_LUT), strength: S(50, { lut: AUDIT_LUT }) },
  [EFFECT_IDS.lookCreative]: {
    strength: S(50, LOOK_BASE), vibrance: S(80, LOOK_BASE), fade: S(60, LOOK_BASE),
    shadowTint: S('#40c080', LOOK_BASE), highlightTint: S('#8040c0', LOOK_BASE),
  },
  [EFFECT_IDS.colorKey]: { keyColor: S('#ff0000'), tolerance: S(70), softness: S(30), spill: S(20) },
  [EFFECT_IDS.dropShadow]: { x: S(20), y: S(20), blur: S(10), color: S('#ff0000aa') },
  [EFFECT_IDS.stroke]: {
    width: S(8, STROKE_BASE), style: S('dashed', STROKE_BASE), color: S('#00ff00', STROKE_BASE),
    position: S('outside', STROKE_BASE),
  },
  [EFFECT_IDS.innerShadow]: { x: S(10), y: S(10), blur: S(20), spread: S(10), color: S('#ff0000') },
  [EFFECT_IDS.cutout]: { threshold: S(70), feather: S(10) },
  /* M5-6: the first batch of the effect families. */
  [EFFECT_IDS.ripple]: { amount: S(30), wavelength: S(50), seed: S(12) },
  [EFFECT_IDS.grain]: { amount: S(80), size: S(3), seed: S(11) },
  [EFFECT_IDS.scanlines]: { spacing: S(12), opacity: S(75), direction: S('vertical') },
  [EFFECT_IDS.lightLeak]: { x: S(20), y: S(80), size: S(30), amount: S(80), color: S('#0066ff') },
  [EFFECT_IDS.posterize]: { levels: S(4) },
  [EFFECT_IDS.duotone]: { shadowColor: S('#004466'), highlightColor: S('#ffcc00'), amount: S(50) },
  [EFFECT_IDS.negate]: { amount: S(60) },
};

const chainEffects = () => [...effectRegistry.values()].filter((def) => !def.fixed);

test('the audit is exactly the registry’s chain-effect parameters, once each', () => {
  const rows = paramExportAudit();
  const defs = chainEffects();
  const audited = new Map<string, Set<string>>();
  for (const row of rows) {
    const keys = audited.get(row.effectId) ?? new Set<string>();
    assert.equal(keys.has(row.key), false, `${row.effectId}.${row.key} appears once`);
    keys.add(row.key);
    audited.set(row.effectId, keys);
    assert.ok(exportRouteOf(row.effectId), `${row.effectId} has a route`);
  }
  assert.equal(audited.size, defs.length, 'every chain effect is audited');
  for (const def of defs) {
    assert.deepEqual([...(audited.get(def.id) ?? [])].sort(), def.params.map((spec) => spec.key).sort(), def.id);
  }
  assert.equal(rows.length, defs.reduce((n, def) => n + def.params.length, 0), 'no row is missing or extra');
});

test('every parameter either changes the CSS an export bakes, or names why it cannot', () => {
  for (const row of paramExportAudit()) {
    const sample = SAMPLES[row.effectId]?.[row.key];
    assert.ok(sample, `no sample for ${row.effectId}.${row.key}`);
    const baseline = sample.baseline ?? {};
    const base = compose(row.effectId, baseline);
    const varied = compose(row.effectId, { ...baseline, [row.key]: sample.value });
    if (row.carrier === 'preview-css') {
      assert.ok(varied, `${row.effectId}.${row.key} paints`);
      assert.notEqual(varied, base, `${row.effectId}.${row.key} changes the exported CSS`);
    } else {
      /* the documented limits: a value that changes nothing must say so, never pretend to be carried */
      assert.equal(varied, base, `${row.effectId}.${row.key} is documented as not reaching the picture`);
      assert.ok(row.note, `${row.effectId}.${row.key} names its reason`);
    }
  }
});

test('the unsupported rows are only the documented HSL limits and the AI cut-out', () => {
  const unsupported = paramExportAudit().filter((row) => row.carrier === 'none');
  assert.deepEqual(
    unsupported.map((row) => `${row.effectId}.${row.key}`),
    [
      `${EFFECT_IDS.cutout}.feather`,
      `${EFFECT_IDS.cutout}.threshold`,
      `${EFFECT_IDS.colorHsl}.denoiseChroma`,
      `${EFFECT_IDS.colorHsl}.denoiseLuma`,
      `${EFFECT_IDS.colorHsl}.hueSoft`,
      `${EFFECT_IDS.colorHsl}.hueWidth`,
    ],
  );
  assert.deepEqual(
    [...new Set(unsupported.map((row) => row.note))].sort(),
    ['effects.color.hsl.denoisePreviewNote', 'effects.color.hsl.mappingNote', 'effects.export.note.aiCutout'],
  );
  /* the AI cut-out is refused as an effect, so the export job reports that same key in its tray line and log */
  assert.deepEqual(
    unsupported.filter((row) => row.effectId === EFFECT_IDS.cutout).map((row) => row.note),
    ['effects.export.note.aiCutout', 'effects.export.note.aiCutout'],
  );
});

test('the adapter column matches what each ExportAdapter declares', () => {
  for (const def of chainEffects()) {
    const route = exportRouteOf(def.id);
    assert.ok(route, def.id);
    if (route.adapter === 'ffmpeg') {
      assert.equal(hasFfmpegMapping(def.id), true, `${def.id} has a filter mapping`);
      const sample = SAMPLES[def.id]!;
      for (const [key, one] of Object.entries(sample)) {
        const params = { ...(one.baseline ?? {}), [key]: one.value };
        const step = ffmpegStepOf({ id: 'audit', effectId: def.id, params, enabled: true });
        assert.ok(step?.filter, `${def.id}.${key} has an export step`);
      }
    } else if (route.adapter === 'css-baked') {
      assert.equal(def.export.supported, true, `${def.id} is supported`);
      assert.equal(def.export.baked, 'css', `${def.id} is carried as CSS`);
    } else {
      assert.equal(def.export.supported, false, `${def.id} is not promised`);
      assert.equal(unsupportedReasonOf(def.id), route.note, def.id);
    }
  }
});

test('every named reason exists in all five locales and is shown by the card or tray', () => {
  const locales: Record<string, unknown>[] = [en as unknown as Record<string, unknown>, es as unknown as Record<string, unknown>,
    ja as unknown as Record<string, unknown>, ko as unknown as Record<string, unknown>, zhCN as unknown as Record<string, unknown>];
  const resolve = (dict: Record<string, unknown>, key: string): unknown =>
    key.split('.').reduce<unknown>((node, part) =>
      node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined, dict);
  for (const key of ['effects.color.hsl.mappingNote', 'effects.color.hsl.denoisePreviewNote', 'effects.export.note.aiCutout']) {
    for (const dict of locales) {
      const value = resolve(dict, key);
      assert.equal(typeof value, 'string', `${key} resolves`);
      assert.ok(String(value).trim().length > 0, `${key} is not empty`);
    }
  }
  const card = source('../../components/effects/EffectCard.tsx');
  assert.match(card, /effects\.color\.hsl\.mappingNote/, 'the HSL card shows its planar limit');
  const hsl = source('../../components/effects/HslSecondaryEditor.tsx');
  assert.match(hsl, /effects\.color\.hsl\.denoisePreviewNote/, 'the denoise rows say they are not painted');
  const tray = source('../../components/export/ExportTray.tsx');
  assert.match(tray, /t\(n\.note\)/, 'the tray prints the job’s reason key');
  assert.match(tray, /effects\.export\.notes/, 'and counts what was left out');
});
