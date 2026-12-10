/**
 * The single source of default parameter values, shared by the builtin definitions (schemas), the fixed-field
 * mapping (non-default detection) and the serialiser (default diffs). No effect definition repeats a default number.
 */
import type { EffectParamValue } from './model.ts';

/** Stable ids of every built-in, fixed and reserved effect. */
export const EFFECT_IDS = {
  fixedMotion: 'fixed.motion',
  fixedOpacity: 'fixed.opacity',
  fixedSpeed: 'fixed.speed',
  fixedVolume: 'fixed.volume',
  fixedChannelVolume: 'fixed.channelVolume',
  fixedPanner: 'fixed.panner',
  brightness: 'adjust.brightness',
  contrast: 'adjust.contrast',
  saturate: 'adjust.saturate',
  hue: 'adjust.hue',
  grayscale: 'adjust.grayscale',
  highlights: 'adjust.highlights',
  shadows: 'adjust.shadows',
  light: 'adjust.light',
  fade: 'adjust.fade',
  gaussian: 'blur.gaussian',
  sharpen: 'blur.sharpen',
  /* E-16: the extended filters (preview SVG parts, ffmpeg `dblur`/`vignette`/`pixelize`). */
  directional: 'blur.directional',
  mosaic: 'blur.mosaic',
  vignette: 'perspective.vignette',
  /* P1: grading — a primary correction, three colour wheels and an imported LUT. */
  colorPrimary: 'color.primary',
  colorWheels: 'color.wheels',
  colorCurves: 'color.curves',
  /* M3-4: hue-saturation target selection; M3-5 extends the same selector with lightness/secondary zones */
  colorHsl: 'color.hsl',
  colorLut: 'color.lut',
  colorKey: 'keying.color',
  /* M3-6: the creative look — vibrance, a faded matte and a shadow/highlight tint, in one card */
  lookCreative: 'look.creative',
  /* E-14: the AI cut-out card; the backend task channel lands with D-13. */
  cutout: 'ai.cutout',
  dropShadow: 'perspective.dropShadow',
  stroke: 'perspective.stroke',
  innerShadow: 'perspective.innerShadow',
  /* M5-6: the first batch of the effect families (distort, generate, stylize). */
  ripple: 'distort.ripple',
  grain: 'generate.grain',
  scanlines: 'generate.scanlines',
  lightLeak: 'generate.lightLeak',
  posterize: 'stylize.posterize',
  duotone: 'stylize.duotone',
  negate: 'stylize.negate',
} as const;

export const DEFAULT_PARAMS: Readonly<Record<string, Readonly<Record<string, EffectParamValue>>>> = {
  [EFFECT_IDS.fixedMotion]: { x: 0, y: 0, w: 0, h: 0, r: 0 },
  [EFFECT_IDS.fixedOpacity]: { opacity: 100, blend: 'normal', mask: false },
  [EFFECT_IDS.fixedSpeed]: { speed: 1 },
  [EFFECT_IDS.fixedVolume]: { gainDb: 0, muted: false, fadeIn: 0, fadeOut: 0 },
  /* the audio items: dB on the card, neutral at 0 — channelVolume is linear gain in the document (1), which 0 dB means */
  [EFFECT_IDS.fixedChannelVolume]: { left: 0, right: 0 },
  [EFFECT_IDS.fixedPanner]: { balance: 0, mode: 'balance' },

  [EFFECT_IDS.brightness]: { amount: 0 },
  [EFFECT_IDS.contrast]: { amount: 0 },
  [EFFECT_IDS.saturate]: { amount: 0 },
  [EFFECT_IDS.hue]: { amount: 0 },
  [EFFECT_IDS.grayscale]: { amount: 0 },
  [EFFECT_IDS.highlights]: { amount: 0 },
  [EFFECT_IDS.shadows]: { amount: 0 },
  [EFFECT_IDS.light]: { amount: 0 },
  [EFFECT_IDS.fade]: { amount: 0 },
  [EFFECT_IDS.gaussian]: { amount: 0 },
  [EFFECT_IDS.sharpen]: { amount: 0 },
  [EFFECT_IDS.directional]: { angle: 0, amount: 12 },
  [EFFECT_IDS.mosaic]: { size: 12 },
  /*
   * M3-7: the vignette is parameterised. `amount` is the old one and keeps its meaning (how dark the edges get); the
   * five new ones place and shape the falloff — the centre in percent of the frame, the ellipse's width, how soft the
   * falloff is, and the glow in the middle. Their defaults are the *legacy* reading (a centred, inscribed ellipse with
   * no glow), so a project written before M3-7 — which carries `amount` alone — reads as unchanged and renders exactly
   * as it did (see vignette.ts).
   */
  [EFFECT_IDS.vignette]: {
    amount: 60, centerX: 50, centerY: 50, roundness: 50, feather: 50, centerHighlight: 0,
  },
  [EFFECT_IDS.colorPrimary]: {
    temperature: 0, tint: 0, exposure: 0, contrast: 0, saturation: 0,
    /* M3-1: black/white input levels are neutral at 0/1; the tone split is neutral at 0 on both sides */
    blackPoint: 0, whitePoint: 1, highlight: 0, shadow: 0,
  },
  [EFFECT_IDS.colorWheels]: {
    shadowHue: 0, shadowAmount: 0, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0,
    /* M3-2: one luma offset per zone; neutral at 0 on all three */
    shadowLuma: 0, midLuma: 0, highLuma: 0,
  },
  /* M3-3: four grading curves, encoded as ffmpeg point strings; empty is the identity */
  [EFFECT_IDS.colorCurves]: { master: '', red: '', green: '', blue: '' },
  /* M3-4: the HSL target band. All nine are neutral at their defaults (full hue+saturation, no shift).
     M3-5 appends the L band (full range, no soft edge) and the two export-plan denoise scalars (off). */
  [EFFECT_IDS.colorHsl]: {
    hueCenter: 0, hueWidth: 30, hueSoft: 8,
    satMin: 0, satMax: 100, satSoft: 10,
    strength: 100, shiftHue: 0, shiftSat: 0,
    lMin: 0, lMax: 100, lSoft: 0,
    denoiseLuma: 0, denoiseChroma: 0,
  },
  /* the encoded LUT is the only string param in the document; 100 % is neutral for the mix */
  [EFFECT_IDS.colorLut]: { lut: '', strength: 100 },
  /*
   * M3-6: the creative look. The strength is 100 by default — the look is applied in full unless it is pulled back —
   * and the two tints are the neutral mid grey that tints nothing at all.
   */
  [EFFECT_IDS.lookCreative]: {
    strength: 100, vibrance: 0, fade: 0,
    shadowTint: '#808080', highlightTint: '#808080',
  },
  [EFFECT_IDS.colorKey]: { keyColor: '#00ff00', tolerance: 40, softness: 10, spill: 50 },
  [EFFECT_IDS.cutout]: { threshold: 50, feather: 2 },
  [EFFECT_IDS.dropShadow]: { x: 0, y: 8, blur: 24, color: '#00000073' },
  [EFFECT_IDS.stroke]: { width: 0, style: 'solid', color: '#ffffff', position: 'inside' },
  [EFFECT_IDS.innerShadow]: { x: 0, y: 4, blur: 12, spread: 0, color: '#00000066' },
  /*
   * M5-6: every first-batch effect is visible at its defaults, so adding a card paints at once. The two noise
   * effects carry a seed: the same seed and numbers always produce the same filter, so a preview, a re-open and an
   * export agree.
   */
  [EFFECT_IDS.ripple]: { amount: 10, wavelength: 24, seed: 7 },
  [EFFECT_IDS.grain]: { amount: 35, size: 1, seed: 3 },
  [EFFECT_IDS.scanlines]: { spacing: 6, opacity: 40, direction: 'horizontal' },
  [EFFECT_IDS.lightLeak]: { x: 85, y: 15, size: 60, amount: 45, color: '#ff8a3d' },
  [EFFECT_IDS.posterize]: { levels: 6 },
  [EFFECT_IDS.duotone]: { shadowColor: '#1b2a4a', highlightColor: '#f2c14e', amount: 100 },
  [EFFECT_IDS.negate]: { amount: 100 },
};

/** A fresh copy of an effect's defaults; an unknown effect has none. */
export function defaultsOf(effectId: string): Record<string, EffectParamValue> {
  return { ...(DEFAULT_PARAMS[effectId] ?? {}) };
}

/** The default of one parameter, or undefined when the effect/key is unknown. */
export function defaultOf(effectId: string, key: string): EffectParamValue | undefined {
  return DEFAULT_PARAMS[effectId]?.[key];
}

/** Whether an id has a default table at all. */
export function hasDefaults(effectId: string): boolean {
  return Object.prototype.hasOwnProperty.call(DEFAULT_PARAMS, effectId);
}
