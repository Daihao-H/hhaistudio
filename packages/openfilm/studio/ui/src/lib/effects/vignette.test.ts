/**
 * M3-7: the parametric vignette — the parameters, their animation, the two channels, the old project's migration and
 * the export plan's reading of the card.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { DEFAULT_PARAMS, EFFECT_IDS, defaultOf, defaultsOf } from './defaults.ts';
import { composeFxCss } from './preview-css.ts';
import { effectDefOf } from './registry.ts';
import { animatableParams, isAnimatableParam } from './keyframes.ts';
import { chainToField, migrate } from './serialize.ts';
import { clampParam, paramsWithDefaults } from './params.ts';
import { exportAdapterOf, mapChainToExport, toExport } from './export-map.ts';
import { ffmpegStepOf, VIGNETTE_NOTE_KEY } from './ffmpeg-map.ts';
import { fxAnimationsForFilm } from './export-css.ts';
import { FX_VIGNETTE_ID, isLegacyVignette, vignetteParamsOf, vignetteShadowCss } from './vignette.ts';
import type { EffectChain, EffectInstance } from './model.ts';

const NEW_PARAMS = ['centerX', 'centerY', 'roundness', 'feather', 'centerHighlight'] as const;

const def = effectDefOf(EFFECT_IDS.vignette)!;
const instance = (params: Record<string, number>, extra: Partial<EffectInstance> = {}): EffectInstance => ({
  id: 'v', effectId: EFFECT_IDS.vignette, params, enabled: true, ...extra,
});
const chain = (params: Record<string, number>, extra: Partial<EffectInstance> = {}): EffectChain => ({
  effects: [instance(params, extra)],
});
const preview = (params: Record<string, number>, extra: Partial<EffectInstance> = {}) =>
  composeFxCss(chain(params, extra), { css: '', read: () => undefined, kind: 'video' });

/**
 * M3-7: the five new parameters have their default in defaults.ts and nowhere else — the registry reads them from
 * there, so a card and the document can never disagree about what "unset" means.
 */
test('M3-7: the new parameters have their default in defaults.ts alone', () => {
  const defaults = DEFAULT_PARAMS[EFFECT_IDS.vignette]!;
  assert.deepEqual(Object.keys(defaults).sort(), ['amount', 'centerHighlight', 'centerX', 'centerY', 'feather', 'roundness']);
  assert.equal(defaults.amount, 60);
  assert.equal(defaults.centerX, 50);
  assert.equal(defaults.centerY, 50);
  assert.equal(defaults.roundness, 50);
  assert.equal(defaults.feather, 50);
  assert.equal(defaults.centerHighlight, 0);
  /* the schema reads the same numbers, and a fresh copy carries them */
  for (const spec of def.params) {
    assert.equal(spec.default, defaultOf(EFFECT_IDS.vignette, spec.key), `${spec.key} reads defaults.ts`);
  }
  assert.deepEqual(defaultsOf(EFFECT_IDS.vignette), { ...defaults });
});

/**
 * M3-7: the five new parameters opt out of animation one by one, and the amount does not. The amount is the one
 * parameter CSS can interpolate (it rides the legacy inset shadow), while the five that place and shape the falloff
 * ride a filter part — a `url()` CSS value cannot be interpolated.
 */
test('M3-7: the five new parameters opt out of animation, the amount stays animatable', () => {
  for (const key of NEW_PARAMS) {
    const spec = def.params.find((param) => param.key === key)!;
    assert.ok(spec, `${key} is registered`);
    assert.equal(spec.animatable, false, `${key} opts out explicitly`);
    assert.equal(isAnimatableParam(spec), false, `${key} cannot be keyframed`);
  }
  const amount = def.params.find((param) => param.key === 'amount')!;
  assert.equal(amount.animatable, true, 'the amount says so, in words');
  assert.equal(isAnimatableParam(amount), true);
  assert.deepEqual(animatableParams(EFFECT_IDS.vignette).map((param) => param.key), ['amount']);
});

/**
 * M3-7: every parameter is a percentage in 0…100, and a value outside it is clamped rather than kept.
 */
test('M3-7: the parameter ranges clamp, and an unreadable value falls back to the default', () => {
  for (const spec of def.params) {
    assert.equal(spec.min, 0, `${spec.key} starts at 0`);
    assert.equal(spec.max, 100, `${spec.key} ends at 100`);
    assert.equal(spec.kind, 'percent');
    assert.equal(clampParam(150, spec), 100, `${spec.key} is clamped from above`);
    assert.equal(clampParam(-20, spec), 0, `${spec.key} is clamped from below`);
    assert.equal(clampParam('not a number', spec), spec.default, `${spec.key} falls back to its default`);
  }
  const params = vignetteParamsOf({ centerX: 150, centerY: -20, roundness: 999 });
  assert.equal(params.centerX, 100);
  assert.equal(params.centerY, 0);
  assert.equal(params.roundness, 100);
});

/**
 * M3-7: an old project — one that carries `amount` and nothing else — reads with the new parameters at their
 * defaults, writes back the very same document, and composes to the very same CSS. The migration changes no pixel.
 */
test('M3-7: an old project reads, writes and renders exactly as it did', () => {
  const old = { effects: [{ id: 'v', effectId: EFFECT_IDS.vignette, enabled: true, params: { amount: 60 } }] };
  const migrated = migrate(old);
  const inst = migrated.effects[0]!;
  assert.equal(inst.effectId, EFFECT_IDS.vignette);
  /* the new parameters are absent from the document and read as their defaults */
  assert.deepEqual(inst.params, { amount: 60 });
  const read = paramsWithDefaults(inst);
  for (const key of NEW_PARAMS) assert.equal(read[key], defaultOf(EFFECT_IDS.vignette, key), `${key} reads its default`);
  /* the document is written back unchanged: no new key is added to an old project. The amount itself is the card's
     default, so it is not written at all — a default is never stored (params.ts). */
  assert.deepEqual(chainToField(migrated)!.effects[0]!.params, {});
  const stored = migrate({ effects: [{ id: 'v', effectId: EFFECT_IDS.vignette, enabled: true, params: { amount: 30 } }] });
  assert.deepEqual(chainToField(stored)!.effects[0]!.params, { amount: 30 }, 'the old project keeps exactly its own value');
  /* and the picture is the very same CSS: the old inset shadow, byte for byte */
  const patch = preview({ amount: 60 });
  assert.equal(patch.css, 'box-shadow: inset 0px 0px 92px 30px #000000');
  assert.equal(patch.filter, null, 'the old card writes no filter at all');
  assert.equal(vignetteShadowCss(60), 'inset 0px 0px 92px 30px #000000');
  /* the card reads as the legacy one, so the ramp does not take over on its own */
  assert.equal(isLegacyVignette(vignetteParamsOf({ amount: 60 })), true);
});

/**
 * M3-7: the parametric ramp is a filter part — the only channel that paints on a media element — and the generated
 * data URL carries no parenthesis, so `clip-look.ts`'s balanced splitter cannot read it as a CSS call.
 */
test('M3-7: the parametric ramp is a filter part without a parenthesis in its data URL', () => {
  const patch = preview({ amount: 60, centerX: 30 });
  assert.ok(patch.filter, 'the ramp writes a filter');
  assert.ok(patch.filter.includes(FX_VIGNETTE_ID), 'the ramp has its own filter id');
  assert.ok(patch.filter.includes('feImage'), 'the ramp is pulled in as an image');
  assert.equal(patch.css?.includes('box-shadow'), false, 'the parametric ramp does not write the legacy shadow');
  const dataUrl = patch.filter.slice('url("data:image/svg+xml,'.length, patch.filter.length - '")'.length);
  assert.equal(/[()]/.test(dataUrl), false, 'the data URL has no parenthesis');
  /* the centre is where the card says: 30 % of the ramp is 76.8 of its 256 */
  assert.ok(dataUrl.includes('cx%253D%252276.8%2522'), 'the centre X is in the ramp');
});

/**
 * M3-7: the five parameters really change the ramp — a card whose centre moved is a different picture.
 */
test('M3-7: every new parameter changes the ramp', () => {
  const base = preview({ amount: 60 }).filter!;
  for (const [key, value] of [['centerX', 30], ['centerY', 30], ['roundness', 90], ['feather', 10], ['centerHighlight', 40]] as const) {
    const moved = preview({ amount: 60, [key]: value }).filter!;
    assert.ok(moved, `${key} writes a filter`);
    assert.notEqual(moved, base, `${key} changes the ramp`);
  }
  /* the highlight is a white glow in the middle, and it is in the ramp */
  assert.ok(preview({ amount: 60, centerHighlight: 40 }).filter!.includes('ffffff'), 'the glow is white');
});

/**
 * M3-7: the amount keeps its animation — the legacy channel is a plain CSS property, so the export's keyframe stops
 * carry real `box-shadow` values that CSS can interpolate.
 */
test('M3-7: the amount still animates, on the channel CSS can interpolate', () => {
  const film = {
    tracks: [{
      clips: [{
        id: 'c1',
        src: 'a.png',
        fx: {
          effects: [{
            id: 'v', effectId: EFFECT_IDS.vignette, enabled: true, params: { amount: 20 },
            keyframes: { amount: [{ t: 0, value: 20 }, { t: 1, value: 80 }] },
          }],
        },
      }],
    }],
  };
  const animations = fxAnimationsForFilm(film);
  assert.equal(animations.length, 1, 'the clip has one animation');
  const stops = animations[0]!.stops;
  assert.equal(stops.length, 2, 'the two keyframes are two stops');
  assert.match(stops[0]!.set['box-shadow'] ?? '', /^inset 0px 0px 44px 10px/, 'the first stop carries the shadow');
  assert.match(stops[1]!.set['box-shadow'] ?? '', /^inset 0px 0px 116px 40px/, 'the second stop carries the shadow');
  /* the stops are two box-shadows of the same shape, which is what CSS interpolates */
  const shape = (value: string) => value.replace(/\d+/g, '#');
  assert.equal(shape(stops[0]!.set['box-shadow']!), shape(stops[1]!.set['box-shadow']!));
});

/**
 * M3-7: the keyframes of the five new parameters are refused when a document carries them — they cannot be animated,
 * so a stored frame must not reach the picture.
 */
test('M3-7: a stored keyframe of a new parameter never reaches the chain', () => {
  const migrated = migrate({
    effects: [{
      id: 'v', effectId: EFFECT_IDS.vignette, enabled: true, params: { amount: 60 },
      keyframes: {
        centerX: [{ t: 0, value: 20 }],
        amount: [{ t: 0, value: 40 }],
      },
    }],
  });
  const inst = migrated.effects[0]!;
  assert.deepEqual(Object.keys(inst.keyframes ?? {}), ['amount'], 'only the amount keeps its frames');
});

/**
 * M3-7: the export plan carries the vignette as angle, x0, y0 and aspect — the options this ffmpeg really has — and
 * keeps the two values it cannot express whole in `params`, with a note that says so.
 */
test('M3-7: the export plan reads the vignette as angle, x0, y0 and aspect', () => {
  const step = ffmpegStepOf(instance({
    amount: 60, centerX: 30, centerY: 70, roundness: 75, feather: 20, centerHighlight: 40,
  }));
  assert.ok(step);
  assert.equal(step!.op, 'vignette');
  assert.match(step!.filter!, /^vignette=angle=[\d.]+:x0=w\*[\d.]+:y0=h\*[\d.]+:aspect=\d+\/\d+$/);
  assert.ok(step!.filter!.includes('x0=w*0.3'), 'the centre X is the frame\'s own width');
  assert.ok(step!.filter!.includes('y0=h*0.7'), 'the centre Y is the frame\'s own height');
  assert.ok(step!.filter!.includes('aspect=3/2'), 'the roundness is the ellipse\'s ratio');
  /* the two values ffmpeg has no option for are not in the string, and not dropped either */
  assert.equal(step!.filter!.includes('feather'), false);
  assert.equal(step!.filter!.includes('highlight'), false);
  assert.equal(step!.params.feather, 20, 'the feather survives in params');
  assert.equal(step!.params.centerHighlight, 40, 'the centre highlight survives in params');
  assert.equal(step!.params.amount, 60);
  assert.equal(step!.params.centerX, 30);
  assert.equal(step!.params.centerY, 70);
  assert.equal(step!.params.roundness, 75);
  assert.equal(step!.note, VIGNETTE_NOTE_KEY, 'the step carries the vignette\'s own note');
  assert.equal(VIGNETTE_NOTE_KEY, 'effects.perspective.vignetteMappingNote');
  /* the default card reads the defaults, so the plan string carries the frame's middle and the 1/1 ellipse */
  const plain = ffmpegStepOf(instance({ amount: 60 }))!;
  assert.ok(plain.filter!.includes('x0=w*0.5'));
  assert.ok(plain.filter!.includes('y0=h*0.5'));
  assert.ok(plain.filter!.includes('aspect=1/1'));
});

/**
 * M3-7: the card is CSS-baked like the other grading cards — the renderer bakes the preview's own CSS, so the effect
 * is in the exported picture and there is no ffmpeg step to run.
 */
test('M3-7: the vignette is CSS-baked, never an ffmpeg step', () => {
  const adapter = exportAdapterOf(EFFECT_IDS.vignette);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css');
  assert.equal(toExport(instance({ amount: 60 })), null, 'a baked effect has no export step');
  assert.deepEqual(mapChainToExport(chain({ amount: 60 })), [], 'the chain contributes no filter of its own');
});
