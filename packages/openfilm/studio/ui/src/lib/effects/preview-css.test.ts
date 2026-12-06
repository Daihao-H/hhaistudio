import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './index.ts';
import { declared, filterParts, isMaskStroke } from '../clip-look.ts';
import { gradeFilter, isLookPart } from '../grade.ts';
import { composeFxCss } from './preview-css.ts';
import { FX_HSL_MASK_ID, hslMaskPart } from './hsl-mask.ts';
import { hslSecondaryFrom } from './hsl-select.ts';
import { EFFECT_IDS } from './defaults.ts';
import type { EffectChain } from './model.ts';

const look = gradeFilter('the-look', { sat: 0.5 }, 1);
const maskStroke = 'url("data:image/svg+xml,%3Csvg%3E%3Cfilter id=\'openfilm-mask-stroke\'%3E%3C/filter%3E#openfilm-mask-stroke")';
const chain = (effectId: string, params: Record<string, number | string | boolean> = {}, enabled = true): EffectChain => ({
  effects: [{ id: 'e1', effectId, params, enabled }],
});
const preview = (css: string, fx: EffectChain) => composeFxCss(fx, { css, read: (p) => declared(css, p), kind: 'video' });

test('an empty chain, a disabled effect or a default value produces no preview patch', () => {
  const css = 'filter: blur(2px)';
  assert.deepEqual(preview(css, { effects: [] }), { css: null, filter: null, changed: false });
  assert.deepEqual(preview(css, chain(EFFECT_IDS.brightness, { amount: 30 }, false)), { css: null, filter: null, changed: false });
  assert.deepEqual(preview(css, chain(EFFECT_IDS.brightness, { amount: 0 })), { css: null, filter: null, changed: false });
  assert.deepEqual(preview(css, chain('unknown.vendor.thing', { q: 1 })), { css: null, filter: null, changed: false });
});

test('an adjustment composes after the grade, before the mask stroke, without touching other channels', () => {
  const css = `mask-image: linear-gradient(#000, transparent); filter: ${look} blur(2px) ${maskStroke}; outline: 2px solid #f00`;
  const patch = preview(css, chain(EFFECT_IDS.brightness, { amount: 20 }));
  assert.equal(patch.changed, true);
  const parts = filterParts(patch.filter!)!;
  assert.equal(isLookPart(parts[0]!), true, 'grade stays first');
  assert.equal(isMaskStroke(parts[parts.length - 1]!), true, 'mask stroke stays last');
  assert.ok(patch.filter!.includes('brightness(1.2)'));
  assert.ok(patch.filter!.includes('blur(2px)'), 'an existing adjustment is preserved');
  assert.ok(patch.css!.includes('mask-image: linear-gradient(#000, transparent)'));
  assert.ok(patch.css!.includes('outline: 2px solid #f00'));
});

test('sharpen is a real SVG filter part and is inserted before a drop-shadow', () => {
  const fx: EffectChain = {
    effects: [
      { id: 's', effectId: EFFECT_IDS.sharpen, params: { amount: 50 }, enabled: true },
      { id: 'd', effectId: EFFECT_IDS.dropShadow, params: { x: 1, y: 2, blur: 3, color: '#000' }, enabled: true },
    ],
  };
  const patch = preview('filter: contrast(1.1)', fx);
  const parts = filterParts(patch.filter!)!;
  const sharpenAt = parts.findIndex((p) => p.args.includes('openfilm-fx-sharpen'));
  const shadowAt = parts.findIndex((p) => p.name === 'drop-shadow');
  assert.ok(sharpenAt >= 0, 'sharpen part is present');
  assert.ok(shadowAt >= 0 && sharpenAt < shadowAt, 'sharpen runs before the shadow');
  assert.ok(parts[parts.length - 1]!.name === 'drop-shadow');
  assert.ok(patch.filter!.includes('feConvolveMatrix'));
  assert.ok(patch.filter!.includes('openfilm-look') === false, 'no grade was invented');
});

test('filter parts keep an existing grade first and an existing mask stroke last', () => {
  const css = `filter: ${look} brightness(1.1) ${maskStroke}`;
  const patch = preview(css, chain(EFFECT_IDS.sharpen, { amount: 25 }));
  const parts = filterParts(patch.filter!)!;
  assert.equal(isLookPart(parts[0]!), true);
  assert.equal(isMaskStroke(parts[parts.length - 1]!), true);
  assert.equal(parts.filter((p) => p.args.includes('openfilm-fx-sharpen')).length, 1);
});

test('a stroke writes outline via placedStrokeCss, an inner shadow writes box-shadow', () => {
  const stroke = preview('outline: 2px solid red', chain(EFFECT_IDS.stroke, { width: 3, color: '#00ff00', position: 'outside' }));
  assert.ok(stroke.css!.includes('outline: 3px solid #00ff00'));
  assert.ok(!stroke.css!.includes('2px solid red'));

  const inner = preview('', chain(EFFECT_IDS.innerShadow, { x: 1, y: 2, blur: 3 }));
  assert.ok(inner.css!.includes('box-shadow: inset 1px 2px 3px 0px #00000066'));

  const outer = 'box-shadow: 0 0 4px #000';
  assert.deepEqual(preview(outer, chain(EFFECT_IDS.innerShadow, { x: 1, y: 2, blur: 3 })), { css: null, filter: null, changed: false });
});

test('E-16: directional blur and mosaic are real SVG filter parts', () => {
  const directional = preview('', chain(EFFECT_IDS.directional, { angle: 30, amount: 20 }));
  assert.ok(directional.filter!.includes('url("data:image/svg+xml'));
  assert.ok(directional.filter!.includes('openfilm-fx-directional'));
  assert.ok(directional.filter!.includes('feOffset'));
  assert.ok(directional.filter!.includes('data-directional='));

  const mosaic = preview('', chain(EFFECT_IDS.mosaic, { size: 16 }));
  assert.ok(mosaic.filter!.includes('openfilm-fx-mosaic'));
  assert.ok(mosaic.filter!.includes('feTile'));
  assert.ok(mosaic.filter!.includes('feMorphology'));
});

test('E-16: a vignette writes one inset shadow, and the later of two box-shadow effects wins', () => {
  const vignette = preview('', chain(EFFECT_IDS.vignette, { amount: 50 }));
  /* 20 + 50*1.2 = 80px of falloff, 25px of spread */
  assert.ok(vignette.css!.includes('box-shadow: inset 0px 0px 80px 25px #000000'));

  const inner = { id: 'i', effectId: EFFECT_IDS.innerShadow, params: { x: 1, y: 2, blur: 3 }, enabled: true };
  const vign = { id: 'v', effectId: EFFECT_IDS.vignette, params: { amount: 50 }, enabled: true };
  const innerLast = preview('', { effects: [vign, inner] });
  assert.ok(innerLast.css!.includes('box-shadow: inset 1px 2px 3px 0px #00000066'), 'the later inner shadow replaces the vignette');
  const vignetteLast = preview('', { effects: [inner, vign] });
  assert.ok(vignetteLast.css!.includes('box-shadow: inset 0px 0px 80px 25px #000000'), 'the later vignette replaces the inner shadow');
});

test('E-16: a vignette leaves an outer box-shadow alone and a zero amount paints nothing', () => {
  assert.deepEqual(preview('box-shadow: 0 0 4px #000', chain(EFFECT_IDS.vignette, { amount: 50 })),
    { css: null, filter: null, changed: false });
  for (const [effectId, params] of [
    [EFFECT_IDS.vignette, { amount: 0 }],
    [EFFECT_IDS.directional, { amount: 0 }],
    [EFFECT_IDS.mosaic, { size: 0 }],
  ] as const) {
    assert.deepEqual(preview('', chain(effectId, params)), { css: null, filter: null, changed: false }, effectId);
  }
});

test('M3-5: the HSL mask is a Studio overlay, never composed into the film CSS', () => {
  const selection = hslSecondaryFrom((key) => ({
    hueCenter: 0, shiftHue: 20, lMin: 0, lMax: 100,
  }[key] ?? Number.NaN));
  const mask = hslMaskPart(selection)!;
  assert.ok(mask.args.includes(FX_HSL_MASK_ID), 'the diagram is its own filter part');
  /* the very same card composes the grading SVG, but never the mask diagram: it stays in the editor's overlay layer */
  const patch = preview('', chain(EFFECT_IDS.colorHsl, { hueCenter: 0, shiftHue: 20 }));
  assert.ok(patch.filter?.includes('data:image/svg+xml'), 'the grade is baked');
  assert.ok(!patch.filter!.includes(FX_HSL_MASK_ID), 'the mask never enters the film iframe');
  /* the overlay's capture mark is a fixed contract with bridge.ts's `[data-capturing] [data-capture-hide]` rule */
  const source = readFileSync(new URL('../../components/effects/HslSecondaryEditor.tsx', import.meta.url), 'utf8');
  assert.match(source, /data-fx-hsl-mask-view/, 'the mask has a dedicated overlay container');
  assert.match(source, /data-capture-hide/, 'that overlay is hidden from viewer captures');
});
