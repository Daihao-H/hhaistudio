/**
 * FX → FFmpeg: the one place an effect chain becomes filters the export can run (E-10). Pure: no registry, no document,
 * no DOM — it reads defaults.ts for the parameters an instance leaves out, so it never repeats a default number.
 *
 * What is here is only what a filter can express *exactly or honestly*: the five adjustments, an even blur, a sharpen,
 * and (E-16) a directional blur, a vignette and a mosaic. A drop shadow, a stroke and an inner shadow are not "not
 * implemented yet" — they composite the picture's own alpha, which a filter chain over the finished frames cannot do
 * without a second pass; they are listed as unsupported with the reason (UNSUPPORTED_REASONS), never silently dropped.
 *
 * Units are CSS's, translated as scope-frame.mjs already does for the clip's own look (`brightness(x)` → `eq`'s additive
 * offset, `contrast(x)`/`saturate(x)` → `eq`/`hue` multipliers), so one picture does not get two different readings of
 * the same word.
 */
import { EFFECT_IDS, defaultOf } from './defaults.ts';
import type { EffectInstance, EffectParamValue, ExportStep } from './model.ts';

/** Read one of an instance's numbers, falling back to the registered default. */
type Read = (key: string) => number;

const reader = (effectId: string, params: Record<string, EffectParamValue>): Read => (key) => {
  const value = params[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const fallback = defaultOf(effectId, key);
  return typeof fallback === 'number' ? fallback : 0;
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Three decimals at most: an ffmpeg argument, not a float's full expansion. */
const num = (v: number): string => String(Math.round(v * 1000) / 1000);

/** One effect's filter, from the numbers the instance carries. */
type Mapping = (read: Read) => { op: string; params: Record<string, unknown>; filter: string };

/**
 * The table. A key with no entry, or one listed in UNSUPPORTED_REASONS, has no filter; every other id in it does.
 *
 * The translations, and why each is what it is:
 * - brightness: CSS `brightness(1 + p/100)` → `eq`'s `brightness`, which is an offset: p/100.
 * - contrast: CSS `contrast(1 + p/100)` → `eq`'s `contrast`, which is a multiplier: 1 + p/100.
 * - saturation: CSS `saturate(1 + p/100)` → `hue`'s `s`, a multiplier.
 * - hue: CSS `hue-rotate(p deg)` → `hue`'s `h`, in degrees.
 * - grayscale: CSS `grayscale(p%)` → `hue`'s `s` of 1 − p/100 (full amount is fully grey).
 * - gaussian blur: CSS blur's radius is twice the standard deviation, which is what `gblur`'s `sigma` is.
 * - sharpen: the preview's 3×3 kernel at amount 100 is `unsharp`'s amount 2, so amount/50 (0…2).
 */
const MAPPINGS: Readonly<Record<string, Mapping>> = {
  [EFFECT_IDS.brightness]: (read) => {
    const amount = clamp(read('amount') / 100, -1, 1);
    return { op: 'eq', params: { brightness: amount }, filter: `eq=brightness=${num(amount)}` };
  },
  [EFFECT_IDS.contrast]: (read) => {
    const contrast = clamp(1 + read('amount') / 100, 0, 2);
    return { op: 'eq', params: { contrast }, filter: `eq=contrast=${num(contrast)}` };
  },
  [EFFECT_IDS.saturate]: (read) => {
    const saturation = clamp(1 + read('amount') / 100, 0, 2);
    return { op: 'hue', params: { saturation }, filter: `hue=s=${num(saturation)}` };
  },
  [EFFECT_IDS.hue]: (read) => {
    const degrees = clamp(read('amount'), -180, 180);
    return { op: 'hue', params: { degrees }, filter: `hue=h=${num(degrees)}` };
  },
  [EFFECT_IDS.grayscale]: (read) => {
    const saturation = clamp(1 - read('amount') / 100, 0, 1);
    return { op: 'hue', params: { saturation }, filter: `hue=s=${num(saturation)}` };
  },
  [EFFECT_IDS.gaussian]: (read) => {
    const sigma = clamp(read('amount') / 2, 0.1, 40);
    return { op: 'gblur', params: { sigma }, filter: `gblur=sigma=${num(sigma)}` };
  },
  [EFFECT_IDS.sharpen]: (read) => {
    const amount = clamp(read('amount') / 50, 0, 2);
    /* luma only: the preview's kernel is applied to every channel alike, but chroma sharpening is what unsharp would
       otherwise add on its own — 5×5 luma, chroma left at 0 */
    return { op: 'unsharp', params: { amount }, filter: `unsharp=5:5:${num(amount)}` };
  },
  /* E-16: the three extended filters, each one ffmpeg filter with the preview's own numbers. */
  [EFFECT_IDS.directional]: (read) => {
    const degrees = clamp(read('angle'), 0, 360);
    const radius = clamp(read('amount'), 0, 80);
    return { op: 'dblur', params: { angle: degrees, radius }, filter: `dblur=angle=${num(degrees)}:radius=${num(radius)}` };
  },
  [EFFECT_IDS.vignette]: (read) => {
    /* the lens angle shrinks as the effect grows: PI/2 is barely there, PI/8 is its strongest reading */
    const amount = clamp(read('amount'), 0, 100);
    const angle = Math.PI / 2 - (amount / 100) * (Math.PI / 2 - Math.PI / 8);
    return { op: 'vignette', params: { amount, angle }, filter: `vignette=angle=${num(angle)}` };
  },
  [EFFECT_IDS.mosaic]: (read) => {
    const size = Math.round(clamp(read('size'), 2, 64));
    return { op: 'pixelize', params: { width: size, height: size }, filter: `pixelize=width=${size}:height=${size}` };
  },
};

/** Why an effect has no filter: an i18n key, the export log's own words, not a second untranslated sentence. */
export const UNSUPPORTED_REASONS: Readonly<Record<string, string>> = {
  [EFFECT_IDS.dropShadow]: 'effects.export.note.shadow',
  [EFFECT_IDS.stroke]: 'effects.export.note.stroke',
  [EFFECT_IDS.innerShadow]: 'effects.export.note.innerShadow',
  /* E-14: matting needs a backend task and its result, not a filter over the finished frames */
  [EFFECT_IDS.cutout]: 'effects.export.note.aiCutout',
};

/** The reason key for an effect the export cannot run; unknown ids get their own (it may be a newer plugin's). */
export function unsupportedReasonOf(effectId: string): string {
  return UNSUPPORTED_REASONS[effectId] ?? 'effects.export.note.unknown';
}

/** Whether this effect becomes a filter at all. Fixed items are clip fields (the renderer bakes them), so: no. */
export function hasFfmpegMapping(effectId: string): boolean {
  return Object.prototype.hasOwnProperty.call(MAPPINGS, effectId);
}

/** One instance as an export step, or null when no filter can express it. */
export function ffmpegStepOf(inst: EffectInstance): ExportStep | null {
  const mapping = MAPPINGS[inst.effectId];
  if (!mapping) return null;
  const { op, params, filter } = mapping(reader(inst.effectId, inst.params));
  return { effectId: inst.effectId, op, params, filter };
}

/** An export adapter for a supported effect: what the registry's `export` field holds. */
export function ffmpegExport(effectId: string): { supported: boolean; toExport: (inst: EffectInstance) => ExportStep | null } {
  return { supported: hasFfmpegMapping(effectId), toExport: (inst) => ffmpegStepOf(inst) };
}
