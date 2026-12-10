/**
 * Built-in effect definitions: fixed items that mirror existing clip fields, and the standard effects (E-16 adds three
 * filters, E-14 reserves the AI cut-out). Every numeric default comes from defaults.ts; every preview is a structured
 * FxStep, never a CSS string.
 *
 * Importing this module registers the builtins once. index.ts imports it for its side effect so component code only
 * ever needs the barrel.
 */
import { EFFECT_IDS, defaultOf } from './defaults.ts';
import { curvesPart, hslPart, lookPart, lutPart, primaryPart, wheelsPart } from './color-filter.ts';
import { decodeCurve } from './curves.ts';
import { isLookColor } from './look.ts';
import { tonalSteps } from './tonal.ts';
import { colorKeyPart, isColorKeyColor } from './color-key.ts';
import {
  duotonePart, grainPart, lightLeakPart, negatePart, posterizePart, ripplePart, scanlinesPart,
} from './families.ts';
import { numberParam, stringParam } from './params.ts';
import { registerEffect } from './registry.ts';
import { isLegacyVignette, vignetteParamsOf, vignettePart } from './vignette.ts';
import { cssBakedAdapter, noExportAdapter } from './export-map.ts';
import { ffmpegExport } from './ffmpeg-map.ts';
import { FX_DIRBLUR_ID, FX_MOSAIC_ID, FX_SHARPEN_ID, FIXED_IDS, type EffectCategory, type EffectDef, type EffectParamValue, type MediaKind, type ParamKind, type ParamSpec, type PreviewAdapter, type FxFilterPart } from './model.ts';

let registered = false;

/** Build a schema whose default is read from defaults.ts, never repeated here. */
function spec(id: string, key: string, label: string, kind: ParamKind, extra: Partial<ParamSpec> = {}): ParamSpec {
  return { key, label, kind, default: defaultOf(id, key) ?? 0, animatable: true, ...extra };
}

/** Fixed effects are already applied to the clip's own fields; they add no preview instruction. */
const fixedPreview = (): PreviewAdapter => ({ supported: true, toPreview: () => [] });

/** A standard adjustment/blur expressed by one filter function. */
const adjustPreview = (key: 'brightness' | 'contrast' | 'saturate' | 'hue' | 'blur' | 'grayscale'): PreviewAdapter => ({
  supported: true,
  toPreview: (inst) => {
    const amount = numberParam(inst.params, 'amount', 0);
    return amount === 0 ? [] : [{ kind: 'adjust', key, value: amount }];
  },
});

/**
 * A grading effect whose whole picture change is one SVG part (the colour wheels, the primary correction, a LUT).
 * A neutral setting has no part and therefore no preview: an untouched card never paints.
 */
const colorPreview = (build: (params: Record<string, EffectParamValue>) => FxFilterPart | null): PreviewAdapter => ({
  supported: true,
  toPreview: (inst) => {
    const part = build(inst.params);
    return part ? [{ kind: 'filterPart', part }] : [];
  },
});

/** The sharpen kernel mixed with the identity: amount 0 is a no-op, 100 is a full 3x3 sharpen. */
const SHARPEN_KERNEL = [0, -1, 0, -1, 5, -1, 0, -1, 0] as const;

/** An inline SVG filter wrapped as one filter part: previews that need real pixels share this encoding. */
function svgFilterPart(id: string, svg: string): FxFilterPart {
  const data = svg.replace(/[%#<>"]/g, (ch) => encodeURIComponent(ch));
  return { name: 'url', args: `"data:image/svg+xml,${data}#${id}"` };
}

/** An inline SVG feConvolveMatrix filter part: real preview, no library or weight file. */
export function sharpenPart(amount: number): FxFilterPart {
  const k = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0)) / 100;
  const values = SHARPEN_KERNEL.map((sharpen, i) => {
    const identity = i === 4 ? 1 : 0;
    return Math.round(((1 - k) * identity + k * sharpen) * 10000) / 10000;
  });
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${FX_SHARPEN_ID}' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB' data-sharpen='${k}'><feConvolveMatrix order='3' kernelMatrix='${values.join(' ')}' preserveAlpha='true'/></filter></svg>`;
  return svgFilterPart(FX_SHARPEN_ID, svg);
}

/** Copies blended along the angle: an offset stack reads as a directional smear, as `dblur` does in the export. */
const DIRBLUR_SAMPLES = 7;

/** E-16: a directional (motion) blur, as an inline SVG filter part. */
export function directionalBlurPart(angle: number, amount: number): FxFilterPart {
  const radius = Math.max(0, Math.min(80, Number.isFinite(amount) ? amount : 0));
  const degrees = ((Number.isFinite(angle) ? angle : 0) % 360 + 360) % 360;
  const rad = (degrees * Math.PI) / 180;
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  /* equal weights: overlapping semi-transparent copies add up to roughly the source's own alpha */
  const weight = Math.round((1 / DIRBLUR_SAMPLES) * 10000) / 10000;
  const offsets: string[] = [];
  const nodes: string[] = [];
  for (let i = 0; i < DIRBLUR_SAMPLES; i += 1) {
    const t = (i / (DIRBLUR_SAMPLES - 1) - 0.5) * radius;
    const dx = round2(Math.cos(rad) * t);
    const dy = round2(Math.sin(rad) * t);
    offsets.push(`<feOffset in='SourceGraphic' dx='${dx}' dy='${dy}' result='d${i}'/><feColorMatrix in='d${i}' type='matrix' values='1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 ${weight} 0' result='m${i}'/>`);
    nodes.push(`<feMergeNode in='m${i}'/>`);
  }
  const smooth = round2(Math.max(0.4, radius / 12));
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${FX_DIRBLUR_ID}' x='-25%' y='-25%' width='150%' height='150%' color-interpolation-filters='sRGB' data-directional='${radius}' data-angle='${degrees}'>${offsets.join('')}<feMerge result='merged'>${nodes.join('')}</feMerge><feGaussianBlur in='merged' stdDeviation='${smooth}'/></filter></svg>`;
  return svgFilterPart(FX_DIRBLUR_ID, svg);
}

/** E-16: a mosaic (pixelate), as an inline SVG filter part — the tile grid `pixelize` makes in the export. */
export function mosaicPart(size: number): FxFilterPart {
  const s = Math.max(2, Math.min(64, Math.round(Number.isFinite(size) ? size : 2)));
  const half = Math.round((s / 2) * 100) / 100;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${FX_MOSAIC_ID}' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB' data-mosaic='${s}'><feFlood x='${half}' y='${half}' width='1' height='1'/><feComposite width='${s}' height='${s}'/><feTile result='tile'/><feComposite in='SourceGraphic' in2='tile' operator='in'/><feMorphology operator='dilate' radius='${half}'/></filter></svg>`;
  return svgFilterPart(FX_MOSAIC_ID, svg);
}

/** Fixed item metadata: no add-menu entry, no chain instance, no preview channel of its own. */
function fixedDef(id: string, category: EffectCategory, appliesTo: ReadonlyArray<MediaKind>, params: readonly ParamSpec[]): EffectDef {
  return {
    id,
    category,
    title: `effects.fixed.${id.replace(/^fixed\./, '')}.title`,
    description: `effects.fixed.${id.replace(/^fixed\./, '')}.description`,
    params,
    fixed: true,
    appliesTo,
    preview: fixedPreview(),
    export: noExportAdapter(),
  };
}

/** Register all builtins. Idempotent: safe to call again from a hot reload or from tests. */
export function registerBuiltins(): void {
  if (registered) return;
  registered = true;

  const picture: readonly MediaKind[] = ['video', 'image', 'mg'];
  const timed: readonly MediaKind[] = ['video', 'audio'];

  registerEffect(fixedDef(FIXED_IDS.motion, 'motion', picture, [
    spec(EFFECT_IDS.fixedMotion, 'x', 'effects.param.x', 'number'),
    spec(EFFECT_IDS.fixedMotion, 'y', 'effects.param.y', 'number'),
    spec(EFFECT_IDS.fixedMotion, 'w', 'effects.param.w', 'number'),
    spec(EFFECT_IDS.fixedMotion, 'h', 'effects.param.h', 'number'),
    spec(EFFECT_IDS.fixedMotion, 'r', 'effects.param.r', 'angle'),
  ]));
  registerEffect(fixedDef(FIXED_IDS.opacity, 'motion', picture, [
    spec(EFFECT_IDS.fixedOpacity, 'opacity', 'effects.param.opacity', 'percent', { min: 0, max: 100, step: 1 }),
    spec(EFFECT_IDS.fixedOpacity, 'blend', 'effects.param.blend', 'enum', {
      options: ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'plus-lighter'].map((v) => ({ value: v, label: `effects.blend.${v}` })),
    }),
    spec(EFFECT_IDS.fixedOpacity, 'mask', 'effects.param.mask', 'boolean'),
  ]));
  registerEffect(fixedDef(FIXED_IDS.speed, 'motion', timed, [
    spec(EFFECT_IDS.fixedSpeed, 'speed', 'effects.param.speed', 'number', { min: 0.1, max: 4, step: 0.01 }),
  ]));
  registerEffect(fixedDef(FIXED_IDS.volume, 'audio', timed, [
    spec(EFFECT_IDS.fixedVolume, 'gainDb', 'effects.param.gainDb', 'number', { min: -60, max: 12, step: 0.1, unit: 'dB' }),
    spec(EFFECT_IDS.fixedVolume, 'muted', 'effects.param.muted', 'boolean'),
    spec(EFFECT_IDS.fixedVolume, 'fadeIn', 'effects.param.fadeIn', 'number', { min: 0, max: 60, step: 0.01, unit: 's' }),
    spec(EFFECT_IDS.fixedVolume, 'fadeOut', 'effects.param.fadeOut', 'number', { min: 0, max: 60, step: 0.01, unit: 's' }),
  ]));
  /*
   * The two channel items (E-09) are shown in dB, as the volume item is; the document keeps linear gain, and
   * fixed-mapping converts. 0 dB is the neutral value in both readings, so an untouched channel is never written, and
   * "bypass" needs no separate switch: both channels at 0 dB is the bypass.
   */
  registerEffect(fixedDef(FIXED_IDS.channelVolume, 'audio', timed, [
    spec(EFFECT_IDS.fixedChannelVolume, 'left', 'effects.param.left', 'number', { min: -60, max: 12, step: 0.1, unit: 'dB' }),
    spec(EFFECT_IDS.fixedChannelVolume, 'right', 'effects.param.right', 'number', { min: -60, max: 12, step: 0.1, unit: 'dB' }),
  ]));
  registerEffect(fixedDef(FIXED_IDS.panner, 'audio', timed, [
    spec(EFFECT_IDS.fixedPanner, 'balance', 'effects.param.balance', 'number', { min: -1, max: 1, step: 0.01 }),
    spec(EFFECT_IDS.fixedPanner, 'mode', 'effects.param.panMode', 'enum', {
      options: [
        { value: 'balance', label: 'effects.pan.balance' },
        { value: 'pan', label: 'effects.pan.pan' },
      ],
    }),
  ]));

  const adjust = (id: string, title: string, key: 'brightness' | 'contrast' | 'saturate' | 'hue' | 'blur' | 'grayscale', params: readonly ParamSpec[]): void => {
    registerEffect({
      id,
      category: 'adjust',
      title: `effects.adjust.${title}.title`,
      description: `effects.adjust.${title}.description`,
      icon: `effects.adjust.${title}.icon`,
      params,
      appliesTo: picture,
      preview: adjustPreview(key),
      export: ffmpegExport(id),
    });
  };
  const amountSpec = (id: string, kind: ParamKind, extra: Partial<ParamSpec>): ParamSpec => spec(id, 'amount', 'effects.param.amount', kind, extra);

  adjust(EFFECT_IDS.brightness, 'brightness', 'brightness', [amountSpec(EFFECT_IDS.brightness, 'percent', { min: -100, max: 100, step: 1 })]);
  adjust(EFFECT_IDS.contrast, 'contrast', 'contrast', [amountSpec(EFFECT_IDS.contrast, 'percent', { min: -100, max: 100, step: 1 })]);
  adjust(EFFECT_IDS.saturate, 'saturate', 'saturate', [amountSpec(EFFECT_IDS.saturate, 'percent', { min: -100, max: 100, step: 1 })]);
  adjust(EFFECT_IDS.hue, 'hue', 'hue', [amountSpec(EFFECT_IDS.hue, 'angle', { min: -180, max: 180, step: 1 })]);
  adjust(EFFECT_IDS.grayscale, 'grayscale', 'grayscale', [amountSpec(EFFECT_IDS.grayscale, 'percent', { min: 0, max: 100, step: 1 })]);

  const tonal = (id: string, title: 'highlights' | 'shadows' | 'light' | 'fade'): void => {
    registerEffect({
      id,
      category: 'adjust',
      title: `effects.adjust.${title}.title`,
      description: `effects.adjust.${title}.description`,
      icon: `effects.adjust.${title}.icon`,
      params: [amountSpec(id, 'percent', { min: 0, max: 100, step: 1 })],
      appliesTo: picture,
      preview: {
        supported: true,
        toPreview: (inst) => tonalSteps(title, numberParam(inst.params, 'amount', 0)),
      },
      /* the renderer bakes this exact SVG/CSS, so preview and export cannot drift into two tonal implementations */
      export: cssBakedAdapter(),
    });
  };
  tonal(EFFECT_IDS.highlights, 'highlights');
  tonal(EFFECT_IDS.shadows, 'shadows');
  tonal(EFFECT_IDS.light, 'light');
  tonal(EFFECT_IDS.fade, 'fade');

  /*
   * P1, grading: a primary correction, three wheels and an imported LUT. They are the one group whose picture change is
   * a colour transform rather than a CSS primitive, so each is one SVG filter part (color-filter.ts) and the export
   * bakes that same CSS (cssBakedAdapter) instead of running a second implementation as a filter.
   */
  registerEffect({
    id: EFFECT_IDS.colorPrimary,
    category: 'color',
    title: 'effects.color.primary.title',
    description: 'effects.color.primary.description',
    icon: 'effects.color.primary.icon',
    params: [
      spec(EFFECT_IDS.colorPrimary, 'temperature', 'effects.param.temperature', 'number', { min: -100, max: 100, step: 1 }),
      spec(EFFECT_IDS.colorPrimary, 'tint', 'effects.param.tint', 'number', { min: -100, max: 100, step: 1 }),
      spec(EFFECT_IDS.colorPrimary, 'exposure', 'effects.param.exposure', 'number', { min: -3, max: 3, step: 0.1, unit: 'EV' }),
      spec(EFFECT_IDS.colorPrimary, 'contrast', 'effects.param.contrast', 'percent', { min: -100, max: 100, step: 1 }),
      spec(EFFECT_IDS.colorPrimary, 'saturation', 'effects.param.saturation', 'percent', { min: -100, max: 100, step: 1 }),
      /* M3-1: input levels stay a valid range even if a hand-edited document writes them the other way round */
      spec(EFFECT_IDS.colorPrimary, 'blackPoint', 'effects.param.blackPoint', 'number', { min: 0, max: 0.9, step: 0.01 }),
      spec(EFFECT_IDS.colorPrimary, 'whitePoint', 'effects.param.whitePoint', 'number', { min: 0.1, max: 1, step: 0.01 }),
      spec(EFFECT_IDS.colorPrimary, 'highlight', 'effects.param.highlight', 'number', { min: -100, max: 100, step: 1 }),
      spec(EFFECT_IDS.colorPrimary, 'shadow', 'effects.param.shadow', 'number', { min: -100, max: 100, step: 1 }),
    ],
    appliesTo: picture,
    preview: colorPreview(primaryPart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.colorWheels,
    category: 'color',
    title: 'effects.color.wheels.title',
    description: 'effects.color.wheels.description',
    icon: 'effects.color.wheels.icon',
    params: [
      spec(EFFECT_IDS.colorWheels, 'shadowHue', 'effects.param.shadowHue', 'hue-pad', { min: 0, max: 360, step: 1, amountKey: 'shadowAmount', animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'shadowAmount', 'effects.param.shadowAmount', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      /*
       * M3-2: one luma per zone, placed right after its own wheel so the slider sits beside the pad it belongs to.
       * `animatable: false` is deliberate: the wheel's picture change is an inline SVG `feComponentTransfer` data URL,
       * and CSS cannot interpolate `tableValues` inside a data URL, so the export's sampled animation would drift from
       * the preview (spec FR-7).
       */
      spec(EFFECT_IDS.colorWheels, 'shadowLuma', 'effects.param.shadowLuma', 'number', { min: -100, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'midHue', 'effects.param.midHue', 'hue-pad', { min: 0, max: 360, step: 1, amountKey: 'midAmount', animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'midAmount', 'effects.param.midAmount', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'midLuma', 'effects.param.midLuma', 'number', { min: -100, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'highHue', 'effects.param.highHue', 'hue-pad', { min: 0, max: 360, step: 1, amountKey: 'highAmount', animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'highAmount', 'effects.param.highAmount', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorWheels, 'highLuma', 'effects.param.highLuma', 'number', { min: -100, max: 100, step: 1, animatable: false }),
    ],
    appliesTo: picture,
    preview: colorPreview(wheelsPart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.colorLut,
    category: 'color',
    title: 'effects.color.lut.title',
    description: 'effects.color.lut.description',
    icon: 'effects.color.lut.icon',
    params: [
      /* the import is one string parameter: the LUT reduced to its matrix and curves, so film.html stays small */
      spec(EFFECT_IDS.colorLut, 'lut', 'effects.param.lut', 'file', { accept: '.cube', animatable: false }),
      spec(EFFECT_IDS.colorLut, 'strength', 'effects.param.strength', 'percent', { min: 0, max: 100, step: 1 }),
    ],
    appliesTo: picture,
    preview: colorPreview((params) => lutPart(stringParam(params, 'lut', ''), numberParam(params, 'strength', 100))),
    export: cssBakedAdapter(),
  });
  /*
   * M3-3: one card with four grading curves. Each curve is an ffmpeg-style point string in a `curve` parameter — that
   * kind is not numeric, so it is non-animatable by isAnimatableParam, which is correct: the preview is a baked SVG
   * table and cannot interpolate its tableValues over time. The export is CSS-baked; the ffmpeg `curves` string lives
   * in ffmpeg-map as a capability/plan reading only.
   */
  registerEffect({
    id: EFFECT_IDS.colorCurves,
    category: 'color',
    title: 'effects.color.curves.title',
    description: 'effects.color.curves.description',
    icon: 'effects.color.curves.icon',
    params: [
      spec(EFFECT_IDS.colorCurves, 'master', 'effects.param.master', 'curve', {
        validateCurve: (value) => value === '' || decodeCurve(value) !== null,
      }),
      spec(EFFECT_IDS.colorCurves, 'red', 'effects.param.red', 'curve', {
        validateCurve: (value) => value === '' || decodeCurve(value) !== null,
      }),
      spec(EFFECT_IDS.colorCurves, 'green', 'effects.param.green', 'curve', {
        validateCurve: (value) => value === '' || decodeCurve(value) !== null,
      }),
      spec(EFFECT_IDS.colorCurves, 'blue', 'effects.param.blue', 'curve', {
        validateCurve: (value) => value === '' || decodeCurve(value) !== null,
      }),
    ],
    appliesTo: picture,
    preview: colorPreview(curvesPart),
    export: cssBakedAdapter(),
  });
  /*
   * M3-4: one card selects a continuous hue/saturation band and shifts it. All nine parameters are bounded numbers,
   * so unlike M3-3's `curve` kind they *would* be animatable by default — every one opts out explicitly. The preview
   * is a baked planar SVG (a 1D table cannot select by a cross-channel hue), so interpolating it frame by frame is not
   * expressible; the ffmpeg `huesaturation` string in ffmpeg-map is a capability/plan reading only.
   */
  registerEffect({
    id: EFFECT_IDS.colorHsl,
    category: 'color',
    title: 'effects.color.hsl.title',
    description: 'effects.color.hsl.description',
    icon: 'effects.color.hsl.icon',
    params: [
      spec(EFFECT_IDS.colorHsl, 'hueCenter', 'effects.param.hueCenter', 'angle', { min: 0, max: 360, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'hueWidth', 'effects.param.hueWidth', 'number', { min: 0, max: 180, step: 1, unit: '°', animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'hueSoft', 'effects.param.hueSoft', 'number', { min: 0, max: 180, step: 1, unit: '°', animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'satMin', 'effects.param.satMin', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'satMax', 'effects.param.satMax', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'satSoft', 'effects.param.satSoft', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'strength', 'effects.param.strength', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'shiftHue', 'effects.param.shiftHue', 'number', { min: -180, max: 180, step: 1, unit: '°', animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'shiftSat', 'effects.param.shiftSat', 'number', { min: -100, max: 100, step: 1, animatable: false }),
      /* M3-5: the L band and the export-plan denoise scalars. Every one is a bounded number that would animate by
         default, so each opts out explicitly — the same lesson as M3-4, never rely on a kind to refuse animation. */
      spec(EFFECT_IDS.colorHsl, 'lMin', 'effects.param.lMin', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'lMax', 'effects.param.lMax', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'lSoft', 'effects.param.lSoft', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'denoiseLuma', 'effects.param.denoiseLuma', 'number', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorHsl, 'denoiseChroma', 'effects.param.denoiseChroma', 'number', { min: 0, max: 100, step: 1, animatable: false }),
    ],
    appliesTo: picture,
    preview: colorPreview(hslPart),
    export: cssBakedAdapter(),
  });

  /*
   * M3-6: the creative look — vibrance, a faded matte and a shadow/highlight tint, in one card with a strength.
   *
   * All five parameters are bounded numbers (or a colour), so unlike M3-3's `curve` kind they *would* be animatable by
   * default — every one opts out explicitly, the same lesson as M3-4 and M3-5: never rely on a kind to refuse
   * animation. The preview is a baked SVG (a saturation matrix plus a table), and `filter:url()` cannot be
   * interpolated by WAAPI, so a frame-by-frame export would drift from the preview.
   *
   * The export stays `cssBakedAdapter()`: the renderer bakes the preview's own CSS, and the ffmpeg `vibrance`/`eq`/
   * `colorbalance` string in ffmpeg-map is a capability/plan reading only.
   */
  registerEffect({
    id: EFFECT_IDS.lookCreative,
    category: 'color',
    title: 'effects.look.creative.title',
    description: 'effects.look.creative.description',
    icon: 'effects.look.creative.icon',
    params: [
      spec(EFFECT_IDS.lookCreative, 'strength', 'effects.param.strength', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.lookCreative, 'vibrance', 'effects.param.lookVibrance', 'number', { min: -100, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.lookCreative, 'fade', 'effects.param.lookFade', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.lookCreative, 'shadowTint', 'effects.param.lookShadowTint', 'color', { animatable: false, validateColor: isLookColor }),
      spec(EFFECT_IDS.lookCreative, 'highlightTint', 'effects.param.lookHighlightTint', 'color', { animatable: false, validateColor: isLookColor }),
    ],
    appliesTo: picture,
    preview: colorPreview(lookPart),
    export: cssBakedAdapter(),
  });

  registerEffect({
    id: EFFECT_IDS.colorKey,
    category: 'keying',
    title: 'effects.keying.color.title',
    description: 'effects.keying.color.description',
    icon: 'effects.keying.color.icon',
    params: [
      spec(EFFECT_IDS.colorKey, 'keyColor', 'effects.param.keyColor', 'color', { validateColor: isColorKeyColor, animatable: false }),
      spec(EFFECT_IDS.colorKey, 'tolerance', 'effects.param.tolerance', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorKey, 'softness', 'effects.param.softness', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.colorKey, 'spill', 'effects.param.spill', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
    ],
    appliesTo: picture,
    preview: colorPreview((params) => colorKeyPart(
      stringParam(params, 'keyColor', String(defaultOf(EFFECT_IDS.colorKey, 'keyColor'))),
      numberParam(params, 'tolerance', Number(defaultOf(EFFECT_IDS.colorKey, 'tolerance'))),
      numberParam(params, 'softness', Number(defaultOf(EFFECT_IDS.colorKey, 'softness'))),
      numberParam(params, 'spill', Number(defaultOf(EFFECT_IDS.colorKey, 'spill'))),
    )),
    export: cssBakedAdapter(),
  });

  registerEffect({
    id: EFFECT_IDS.gaussian,
    category: 'blur-sharpen',
    title: 'effects.blur.gaussian.title',
    description: 'effects.blur.gaussian.description',
    params: [spec(EFFECT_IDS.gaussian, 'amount', 'effects.param.amount', 'number', { min: 0, max: 40, step: 0.5, unit: 'px' })],
    appliesTo: picture,
    preview: adjustPreview('blur'),
    export: ffmpegExport(EFFECT_IDS.gaussian),
  });
  registerEffect({
    id: EFFECT_IDS.sharpen,
    category: 'blur-sharpen',
    title: 'effects.blur.sharpen.title',
    description: 'effects.blur.sharpen.description',
    params: [spec(EFFECT_IDS.sharpen, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1 })],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => {
        const amount = numberParam(inst.params, 'amount', 0);
        return amount === 0 ? [] : [{ kind: 'filterPart', part: sharpenPart(amount) }];
      },
    },
    export: ffmpegExport(EFFECT_IDS.sharpen),
  });

  /*
   * E-16: three more picture filters. Each has a real preview (an SVG part, or an inset shadow for the vignette) and an
   * ffmpeg filter the export can run, so none of them is a preview-only card.
   */
  registerEffect({
    id: EFFECT_IDS.directional,
    category: 'blur-sharpen',
    title: 'effects.blur.directional.title',
    description: 'effects.blur.directional.description',
    params: [
      spec(EFFECT_IDS.directional, 'angle', 'effects.param.angle', 'angle', { min: 0, max: 360, step: 1, unit: '°' }),
      spec(EFFECT_IDS.directional, 'amount', 'effects.param.amount', 'number', { min: 0, max: 80, step: 1, unit: 'px' }),
    ],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => {
        const amount = numberParam(inst.params, 'amount', Number(defaultOf(EFFECT_IDS.directional, 'amount') ?? 0));
        if (amount <= 0) return [];
        const angle = numberParam(inst.params, 'angle', Number(defaultOf(EFFECT_IDS.directional, 'angle') ?? 0));
        return [{ kind: 'filterPart', part: directionalBlurPart(angle, amount) }];
      },
    },
    export: ffmpegExport(EFFECT_IDS.directional),
  });
  registerEffect({
    id: EFFECT_IDS.mosaic,
    category: 'blur-sharpen',
    title: 'effects.blur.mosaic.title',
    description: 'effects.blur.mosaic.description',
    params: [spec(EFFECT_IDS.mosaic, 'size', 'effects.param.size', 'number', { min: 2, max: 64, step: 1, unit: 'px' })],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => {
        const size = numberParam(inst.params, 'size', Number(defaultOf(EFFECT_IDS.mosaic, 'size') ?? 0));
        return size < 2 ? [] : [{ kind: 'filterPart', part: mosaicPart(size) }];
      },
    },
    export: ffmpegExport(EFFECT_IDS.mosaic),
  });
  registerEffect({
    id: EFFECT_IDS.vignette,
    category: 'perspective',
    title: 'effects.perspective.vignette.title',
    description: 'effects.perspective.vignette.description',
    params: [
      /* M3-7: `amount` stays animatable — it is the one parameter CSS can interpolate (the legacy inset shadow), and
         the five that place and shape the falloff ride a filter part, which CSS cannot interpolate, so each one opts
         out explicitly. */
      spec(EFFECT_IDS.vignette, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1, animatable: true }),
      spec(EFFECT_IDS.vignette, 'centerX', 'effects.param.centerX', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.vignette, 'centerY', 'effects.param.centerY', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.vignette, 'roundness', 'effects.param.roundness', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.vignette, 'feather', 'effects.param.feather', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
      spec(EFFECT_IDS.vignette, 'centerHighlight', 'effects.param.centerHighlight', 'percent', { min: 0, max: 100, step: 1, animatable: false }),
    ],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => {
        const params = vignetteParamsOf(inst.params);
        if (params.amount <= 0 && params.centerHighlight <= 0) return [];
        /* M3-7: a card that still carries only the legacy `amount` keeps the old inset shadow, byte for byte, so an
           older project renders exactly as it did (TR-M3-7.1). The parametric ramp — a filter part, the only channel
           that paints on a media element — takes over as soon as one of the new parameters moves. */
        if (isLegacyVignette(params)) return [{ kind: 'vignette', amount: params.amount }];
        const part = vignettePart(params);
        return part ? [{ kind: 'filterPart', part }] : [];
      },
    },
    export: cssBakedAdapter(),
  });
  /*
   * E-14: the AI cut-out. It is registered now so it is one card like any other — catalogue, badge menu and chain all
   * read this table — while the matting backend (D-13) is not connected: the preview says unsupported and the export
   * carries an explicit note, instead of pretending to run.
   */
  registerEffect({
    id: EFFECT_IDS.cutout,
    category: 'ai',
    title: 'effects.ai.cutout.title',
    description: 'effects.ai.cutout.description',
    params: [
      spec(EFFECT_IDS.cutout, 'threshold', 'effects.param.threshold', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.cutout, 'feather', 'effects.param.feather', 'number', { min: 0, max: 20, step: 0.5, unit: 'px' }),
    ],
    appliesTo: picture,
    preview: { supported: false, toPreview: () => null },
    export: noExportAdapter(),
  });

  /*
   * The three that composite the picture's own alpha (a shadow behind it, a border around it, a shadow inside its
   * edges) have no filter equivalent over finished frames, but the renderer bakes the same CSS the preview composes
   * (E-10b), so they use the CSS-baked adapter: a step-less export, never a "preview only" note.
   */

  registerEffect({
    id: EFFECT_IDS.dropShadow,
    category: 'perspective',
    title: 'effects.perspective.dropShadow.title',
    description: 'effects.perspective.dropShadow.description',
    params: [
      spec(EFFECT_IDS.dropShadow, 'x', 'effects.param.x', 'number', { min: -100, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.dropShadow, 'y', 'effects.param.y', 'number', { min: -100, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.dropShadow, 'blur', 'effects.param.blur', 'number', { min: 0, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.dropShadow, 'color', 'effects.param.color', 'color'),
    ],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => [{
        kind: 'shadow',
        shadow: {
          x: numberParam(inst.params, 'x'),
          y: numberParam(inst.params, 'y'),
          blur: numberParam(inst.params, 'blur'),
          color: stringParam(inst.params, 'color', '#00000073'),
        },
      }],
    },
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.stroke,
    category: 'perspective',
    title: 'effects.perspective.stroke.title',
    description: 'effects.perspective.stroke.description',
    params: [
      spec(EFFECT_IDS.stroke, 'width', 'effects.param.width', 'number', { min: 0, max: 20, step: 0.5, unit: 'px' }),
      spec(EFFECT_IDS.stroke, 'style', 'effects.param.style', 'enum', {
        options: ['solid', 'dashed', 'dotted'].map((v) => ({ value: v, label: `effects.stroke.${v}` })),
      }),
      spec(EFFECT_IDS.stroke, 'color', 'effects.param.color', 'color'),
      spec(EFFECT_IDS.stroke, 'position', 'effects.param.position', 'enum', {
        options: ['inside', 'center', 'outside'].map((v) => ({ value: v, label: `effects.position.${v}` })),
      }),
    ],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => {
        const width = numberParam(inst.params, 'width', 0);
        if (width <= 0) return [];
        const position = stringParam(inst.params, 'position', 'inside');
        return [{
          kind: 'stroke',
          stroke: {
            width,
            style: stringParam(inst.params, 'style', 'solid') as 'solid' | 'dashed' | 'dotted',
            color: stringParam(inst.params, 'color', '#ffffff'),
            position: position === 'center' || position === 'outside' ? position : 'inside',
          },
        }];
      },
    },
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.innerShadow,
    category: 'perspective',
    title: 'effects.perspective.innerShadow.title',
    description: 'effects.perspective.innerShadow.description',
    params: [
      spec(EFFECT_IDS.innerShadow, 'x', 'effects.param.x', 'number', { min: -100, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.innerShadow, 'y', 'effects.param.y', 'number', { min: -100, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.innerShadow, 'blur', 'effects.param.blur', 'number', { min: 0, max: 100, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.innerShadow, 'spread', 'effects.param.spread', 'number', { min: -50, max: 50, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.innerShadow, 'color', 'effects.param.color', 'color'),
    ],
    appliesTo: picture,
    preview: {
      supported: true,
      toPreview: (inst) => [{
        kind: 'innerShadow',
        shadow: {
          x: numberParam(inst.params, 'x'),
          y: numberParam(inst.params, 'y'),
          blur: numberParam(inst.params, 'blur'),
          spread: numberParam(inst.params, 'spread'),
          color: stringParam(inst.params, 'color', '#00000066'),
        },
      }],
    },
    export: cssBakedAdapter(),
  });

  /*
   * M5-6: the first batch of the effect families. Every one of them is a filter part the preview composes and the
   * export bakes (the renderer applies the same CSS), so none is preview-only and none needs an export note. The
   * families whose effects cannot ride that channel (perspective needs a transform channel, temporal needs frame
   * history) ship no effect here; their catalogue and backlog live in families.ts.
   */
  registerEffect({
    id: EFFECT_IDS.ripple,
    category: 'distort',
    title: 'effects.distort.ripple.title',
    description: 'effects.distort.ripple.description',
    params: [
      spec(EFFECT_IDS.ripple, 'amount', 'effects.param.amount', 'number', { min: 0, max: 40, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.ripple, 'wavelength', 'effects.param.wavelength', 'number', { min: 4, max: 80, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.ripple, 'seed', 'effects.param.seed', 'number', { min: 0, max: 99, step: 1 }),
    ],
    appliesTo: picture,
    preview: colorPreview(ripplePart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.grain,
    category: 'generate',
    title: 'effects.generate.grain.title',
    description: 'effects.generate.grain.description',
    params: [
      spec(EFFECT_IDS.grain, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.grain, 'size', 'effects.param.size', 'number', { min: 0.5, max: 4, step: 0.5, unit: 'px' }),
      spec(EFFECT_IDS.grain, 'seed', 'effects.param.seed', 'number', { min: 0, max: 99, step: 1 }),
    ],
    appliesTo: picture,
    preview: colorPreview(grainPart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.scanlines,
    category: 'generate',
    title: 'effects.generate.scanlines.title',
    description: 'effects.generate.scanlines.description',
    params: [
      spec(EFFECT_IDS.scanlines, 'spacing', 'effects.param.spacing', 'number', { min: 2, max: 24, step: 1, unit: 'px' }),
      spec(EFFECT_IDS.scanlines, 'opacity', 'effects.param.opacity', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.scanlines, 'direction', 'effects.param.direction', 'enum', {
        options: ['horizontal', 'vertical'].map((v) => ({ value: v, label: `effects.direction.${v}` })),
      }),
    ],
    appliesTo: picture,
    preview: colorPreview(scanlinesPart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.lightLeak,
    category: 'generate',
    title: 'effects.generate.lightLeak.title',
    description: 'effects.generate.lightLeak.description',
    params: [
      spec(EFFECT_IDS.lightLeak, 'x', 'effects.param.x', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.lightLeak, 'y', 'effects.param.y', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.lightLeak, 'size', 'effects.param.size', 'percent', { min: 10, max: 150, step: 1 }),
      spec(EFFECT_IDS.lightLeak, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1 }),
      spec(EFFECT_IDS.lightLeak, 'color', 'effects.param.color', 'color'),
    ],
    appliesTo: picture,
    preview: colorPreview(lightLeakPart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.posterize,
    category: 'stylize',
    title: 'effects.stylize.posterize.title',
    description: 'effects.stylize.posterize.description',
    params: [spec(EFFECT_IDS.posterize, 'levels', 'effects.param.levels', 'number', { min: 2, max: 32, step: 1 })],
    appliesTo: picture,
    preview: colorPreview(posterizePart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.duotone,
    category: 'stylize',
    title: 'effects.stylize.duotone.title',
    description: 'effects.stylize.duotone.description',
    params: [
      spec(EFFECT_IDS.duotone, 'shadowColor', 'effects.param.shadowColor', 'color'),
      spec(EFFECT_IDS.duotone, 'highlightColor', 'effects.param.highlightColor', 'color'),
      spec(EFFECT_IDS.duotone, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1 }),
    ],
    appliesTo: picture,
    preview: colorPreview(duotonePart),
    export: cssBakedAdapter(),
  });
  registerEffect({
    id: EFFECT_IDS.negate,
    category: 'stylize',
    title: 'effects.stylize.negate.title',
    description: 'effects.stylize.negate.description',
    params: [spec(EFFECT_IDS.negate, 'amount', 'effects.param.amount', 'percent', { min: 0, max: 100, step: 1 })],
    appliesTo: picture,
    preview: colorPreview(negatePart),
    export: cssBakedAdapter(),
  });
}

/** Kept for UI code that wants to check fixed-item metadata without importing the barrel. */
export function isFixedEffectId(id: string): boolean {
  return id.startsWith('fixed.');
}

registerBuiltins();
