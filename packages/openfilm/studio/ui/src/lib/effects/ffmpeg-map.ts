/**
 * FX → FFmpeg: the one place an effect chain becomes filters the export can run (E-10). Pure: no registry, no document,
 * no DOM — it reads defaults.ts for the parameters an instance leaves out, so it never repeats a default number.
 *
 * What is here is only what a filter can express *exactly or honestly*: the five adjustments, an even blur, a sharpen,
 * and (E-16) a directional blur, a vignette and a mosaic. A drop shadow, a stroke and an inner shadow have no filter
 * equivalent over finished frames — but they are not missing from the export either: the renderer bakes the preview's
 * own CSS into every picture path (E-10b), which is why their adapters are `baked: 'css'` in export-map rather than
 * "unsupported". Only an effect this table lists in UNSUPPORTED_REASONS is reported as left out.
 *
 * M3-1's `color.primary` entry is a **capability/plan string only**: the registered adapter stays `cssBaked`, and the
 * renderer never consumes ffmpeg steps, so changing it to `ffmpegExport` would drop the effect from real pictures.
 * The `colorlevels`/`eq` reading below is an approximation of the same preview tables, labelled as such in the UI.
 *
 * Units are CSS's, translated as scope-frame.mjs already does for the clip's own look (`brightness(x)` → `eq`'s additive
 * offset, `contrast(x)`/`saturate(x)` → `eq`/`hue` multipliers), so one picture does not get two different readings of
 * the same word.
 */
import { EFFECT_IDS, defaultOf } from './defaults.ts';
import { colorPointsOf, hueTint, WHEEL_GAIN } from './color-tables.ts';
import { decodeCurve, normalizeCurve, type CurvePoint } from './curves.ts';
import { hueBucketOf } from './hsl-select.ts';
import {
  LOOK_NEUTRAL_TINT, lookContrast, lookStrengthOf, lookTintBalances, type LookParams,
} from './look.ts';
import { roundnessFactor } from './vignette.ts';
import type { EffectInstance, EffectParamValue, ExportStep } from './model.ts';

/** i18n key for the curve approximation note; the card and the export step read the same sentence. */
export const CURVES_NOTE_KEY = 'effects.color.curves.approxNote';
/** i18n key for the M3-4 HSL selection's approximation note — the nested leaf the cards already render. */
export const HSL_NOTE_KEY = 'effects.color.hsl.mappingNote';
/** M3-5's separate note: the export plan carries only the hue bucket, not the L band or the picker's add/subtract. */
export const HSL_SECONDARY_NOTE_KEY = 'effects.color.hslSecondaryMappingNote';
/** M3-6's own note: the look's plan string approximates the preview's vibrance and zone split. */
export const LOOK_NOTE_KEY = 'effects.color.lookMappingNote';
/** M3-7's own note: the vignette's plan string has no feather and no centre highlight. */
export const VIGNETTE_NOTE_KEY = 'effects.perspective.vignetteMappingNote';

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

/**
 * A factor as the simplest rational that carries it: ffmpeg's `aspect` is a rational, and 1.5 reads better as 3/2
 * than as 1.5. The factor is taken to three decimals, which is what the rest of this table writes.
 */
const ratioOf = (factor: number): readonly [number, number] => {
  const scaled = Math.round(factor * 1000);
  let a = Math.abs(scaled);
  let b = 1000;
  while (b) {
    const rest = a % b;
    a = b;
    b = rest;
  }
  const divisor = a || 1;
  return [scaled / divisor, 1000 / divisor];
};

/** One effect's filter, from the numbers and strings the instance carries. Numeric effects ignore the second argument. */
type Mapping = (read: Read, params: Record<string, EffectParamValue>) => {
  op: string; params: Record<string, unknown>; filter: string; note?: string;
};

/**
 * The table. A key with no entry, or one listed in UNSUPPORTED_REASONS, has no filter; every other id in it does.
 *
 * The translations, and why each is what it is:
 * - brightness: CSS `brightness(1 + p/100)` → `eq`'s `brightness`, which is an offset: p/100.
 * - contrast: CSS `contrast(1 + p/100)` → `eq`'s `contrast`, which is a multiplier: 1 + p/100.
 * - saturation: CSS `saturate(1 + p/100)` → `hue`'s `s`, a multiplier.
 * - hue: CSS `hue-rotate(p deg)` → `hue`'s `h`, in degrees.
 * - grayscale: CSS `grayscale(p%)` → `hue`'s `s` of 1 − p/100 (full amount is fully grey).
 * - primary correction: black/white → `colorlevels` input levels, tone split → `eq`'s gamma/gamma_weight (approximate).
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
  /*
   * M3-1: black/white point are input levels, written to all three channels with ffmpeg's real option names
   * (`ffmpeg -h filter=colorlevels` has no single `imin`/`imax`). The highlight/shadow split is folded into `eq`'s
   * gamma and gamma_weight: an honest approximation for a plan string, never a second pixel renderer.
   */
  [EFFECT_IDS.colorPrimary]: (read) => {
    const { black, white } = colorPointsOf(read('blackPoint'), read('whitePoint'));
    const shadow = clamp(read('shadow'), -100, 100) / 100;
    const highlight = clamp(read('highlight'), -100, 100) / 100;
    const gamma = clamp(1 + shadow * 0.3, 0.7, 1.3);
    const gammaWeight = clamp(1 - highlight * 0.5, 0, 1);
    const levels = (['r', 'g', 'b'] as const)
      .map((channel) => `${channel}imin=${num(black)}:${channel}imax=${num(white)}`)
      .join(':');
    return {
      op: 'colorlevels+eq',
      params: { blackPoint: black, whitePoint: white, highlight, shadow, gamma, gammaWeight },
      filter: `colorlevels=${levels},eq=gamma=${num(gamma)}:gamma_weight=${num(gammaWeight)}`,
    };
  },
  /*
   * M3-2: the three colour wheels as `colorbalance`. The option names are the ones this repo's ffmpeg really has
   * (`ffmpeg -h filter=colorbalance`): `rs/gs/bs`, `rm/gm/bm` and `rh/gh/bh`, each -1…1 and defaulting to 0, plus `pl`
   * (preserve lightness). A wheel's hue becomes the channel direction and its strength scales it, at the preview's own
   * gain, so the plan string reads in the same numbers the table does. The per-zone luma has **no** colorbalance option
   * — the filter only shifts colour — so it stays CSS-baked and the UI note says so. A capability/plan string only:
   * the registered adapter stays `cssBakedAdapter()`.
   */
  [EFFECT_IDS.colorWheels]: (read) => {
    const zone = (hue: string, amount: string) => {
      const direction = hueTint(read(hue));
      const strength = clamp(read(amount), 0, 100) / 100;
      return direction.map((value) => clamp(value * strength * WHEEL_GAIN, -1, 1)) as [number, number, number];
    };
    const shadows = zone('shadowHue', 'shadowAmount');
    const mids = zone('midHue', 'midAmount');
    const highs = zone('highHue', 'highAmount');
    const options = [
      `rs=${num(shadows[0])}`, `gs=${num(shadows[1])}`, `bs=${num(shadows[2])}`,
      `rm=${num(mids[0])}`, `gm=${num(mids[1])}`, `bm=${num(mids[2])}`,
      `rh=${num(highs[0])}`, `gh=${num(highs[1])}`, `bh=${num(highs[2])}`,
    ].join(':');
    return {
      op: 'colorbalance',
      /* the luma values are carried for a plan that can express them; colorbalance itself cannot */
      params: {
        shadows, mids, highs,
        shadowLuma: clamp(read('shadowLuma'), -100, 100) / 100,
        midLuma: clamp(read('midLuma'), -100, 100) / 100,
        highLuma: clamp(read('highLuma'), -100, 100) / 100,
      },
      filter: `colorbalance=${options}`,
    };
  },
  /*
   * M3-3: the four grading curves as ffmpeg's `curves` filter. A capability/plan string only — the registered adapter
   * stays `cssBakedAdapter()`, and the renderer never consumes ffmpeg steps. Points come from the same normaliser the
   * preview uses, so a hand-edited document cannot hand ffmpeg a duplicate or decreasing x (which it rejects hard).
   * The option is `m=` (master), never `all=`: ffmpeg applies `all` as an override of r/g/b, while `m` composes after
   * them, which is the order the preview uses. An absent curve writes no key (master defaults to identity), but the raw
   * strings are kept in params so no control point is silently lost.
   */
  [EFFECT_IDS.colorCurves]: (_read, params) => {
    const pointString = (key: string): string | null => {
      const raw = params[key];
      if (typeof raw !== 'string' || !raw.trim()) return null;
      const decoded = decodeCurve(raw);
      if (!decoded) return null;
      const norm = normalizeCurve(decoded as CurvePoint[]);
      return norm.map((point) => `${num(point.x)}/${num(point.y)}`).join(' ');
    };
    const entries: string[] = [];
    for (const [flag, key] of [['m', 'master'], ['r', 'red'], ['g', 'green'], ['b', 'blue']] as const) {
      const points = pointString(key);
      if (points) entries.push(`${flag}='${points}'`);
    }
    entries.push('interp=pchip');
    return {
      op: 'curves',
      params: {
        master: params.master ?? '', red: params.red ?? '',
        green: params.green ?? '', blue: params.blue ?? '',
      },
      filter: `curves=${entries.join(':')}`,
      note: CURVES_NOTE_KEY,
    };
  },
  /*
   * M3-4: the HSL target as ffmpeg's `huesaturation`. A capability/plan string only — the adapter stays cssBaked and
   * the renderer never consumes this step. This filter selects by one of six fixed colour buckets (r/y/g/c/b/m), so
   * the continuous centre/half-width/soft/band is quantised to the bucket of the centre hue; the exact nine numbers
   * are kept in `params` (the bucket cannot be reversed into them, same as M3-2's luma). `colors=` is written explicitly
   * because ffmpeg's default is *all* colours, which would throw the selection away. `strength` defaults to 1 (not
   * 100) in this ffmpeg, so it is written explicitly too. `haldclut` is not used (two inputs cannot go in one -vf) and
   * neither is a bare `lut3d` (it silently no-ops without file=).
   */
  [EFFECT_IDS.colorHsl]: (read) => {
    const hueCenter = clamp(read('hueCenter'), 0, 360);
    const hueWidth = clamp(read('hueWidth'), 0, 180);
    const hueSoft = clamp(read('hueSoft'), 0, 180);
    const satMin = clamp(read('satMin'), 0, 100);
    const satMax = clamp(read('satMax'), 0, 100);
    const satSoft = clamp(read('satSoft'), 0, 100);
    const strength = clamp(read('strength'), 0, 100);
    const shiftHue = clamp(read('shiftHue'), -180, 180);
    const shiftSat = clamp(read('shiftSat'), -100, 100);
    /* M3-5: the L band and the two export-plan denoise scalars are continuous document values. */
    const lMin = clamp(read('lMin'), 0, 100);
    const lMax = clamp(read('lMax'), 0, 100);
    const lSoft = clamp(read('lSoft'), 0, 100);
    const denoiseLuma = clamp(read('denoiseLuma'), 0, 100);
    const denoiseChroma = clamp(read('denoiseChroma'), 0, 100);
    const bucket = hueBucketOf(hueCenter);
    /* this ffmpeg: hue is degrees (-180..180), saturation -1..1, strength 0..100 DEFAULT 1 */
    let filter = `huesaturation=hue=${num(shiftHue)}:saturation=${num(shiftSat / 100)}`
      + `:colors=${bucket}:strength=${num(strength)}`;
    /* hqdn3d is an export-plan string only — the CSS-baked preview cannot reproduce denoising. The two spatial
       strengths are written in the document's 0..100 units; ffmpeg accepts 0..DBL_MAX. `slice threading supported`. */
    if (denoiseLuma > 0 || denoiseChroma > 0) {
      filter += `,hqdn3d=luma_spatial=${num(denoiseLuma)}:chroma_spatial=${num(denoiseChroma)}`;
    }
    return {
      op: 'huesaturation',
      /* every continuous value survives verbatim: the bucket is a lossy quantisation, not a round trip. The L band and
         the picker's add/subtract cannot be carried by the filter but stay in params for NLE/round-trip fidelity. */
      params: {
        hueCenter, hueWidth, hueSoft, satMin, satMax, satSoft, strength, shiftHue, shiftSat,
        lMin, lMax, lSoft, denoiseLuma, denoiseChroma, colors: bucket,
      },
      filter,
      note: HSL_SECONDARY_NOTE_KEY,
    };
  },
  /*
   * M3-6: the creative look as ffmpeg's `vibrance`, `eq` and `colorbalance`, in that order. A capability/plan string
   * only — the registered adapter stays `cssBakedAdapter()` and the renderer bakes the preview's own CSS.
   *
   * The option names are the ones this ffmpeg really has (`ffmpeg -h filter=vibrance`): `intensity` is -2…2 and
   * defaults to 0, so our -100…100 percentage is mapped linearly onto it. `rbal`/`gbal`/`bbal` are -10…10 and default
   * to **1** (not 0) — they are left alone, because writing them as 0 would throw the picture's own colour balance
   * away. `rlum`/`glum`/`blum` are the luma coefficients (0.072186/0.715158/0.212656 by default) and are left alone
   * too. `alternate` stays false.
   *
   * `vibrance` is measured to lift the muted colours more than the loud ones (a muted orange at intensity 1 goes from
   * 191/126/62 to 255/139/0) — that is a true vibrance, where the preview's plain saturation matrix is only an
   * approximation of it. The fade's `eq=contrast` is **not** the preview's per-channel curve: `eq` scales in the
   * luma/chroma domain and carries the chroma along, so the two agree on greys only — measured at `contrast=0.5`,
   * `808080` is 128,128,128 in both, while `C08040` is 160,128,96 in the preview and 187,122,57 under `eq` (a leading
   * `format=gbrp` changes nothing, so the difference is `eq`'s own scaling). The fade reading is an approximation, not
   * an equivalent. `colorbalance` splits the picture into its own zones, so the tint reading is close, not identical.
   */
  [EFFECT_IDS.lookCreative]: (read, params) => {
    const strength = clamp(read('strength'), 0, 100);
    const vibrance = clamp(read('vibrance'), -100, 100);
    const fade = clamp(read('fade'), 0, 100);
    const readTint = (key: string): string => {
      const value = params[key];
      if (typeof value === 'string' && value.trim()) return value;
      const fallback = defaultOf(EFFECT_IDS.lookCreative, key);
      return typeof fallback === 'string' ? fallback : LOOK_NEUTRAL_TINT;
    };
    const look: LookParams = {
      strength, vibrance, fade,
      shadowTint: readTint('shadowTint'),
      highlightTint: readTint('highlightTint'),
    };
    const k = lookStrengthOf(look);
    const intensity = clamp(vibrance / 100 * 2 * k, -2, 2);
    const contrast = lookContrast(look);
    const { shadows, highlights } = lookTintBalances(look);
    const filters: string[] = [];
    if (Math.abs(intensity) > 1e-6) filters.push(`vibrance=intensity=${num(intensity)}`);
    if (contrast < 1 - 1e-6) filters.push(`eq=contrast=${num(contrast)}`);
    if ([...shadows, ...highlights].some((value) => Math.abs(value) > 1e-6)) {
      filters.push(`colorbalance=rs=${num(shadows[0])}:gs=${num(shadows[1])}:bs=${num(shadows[2])}`
        + `:rh=${num(highlights[0])}:gh=${num(highlights[1])}:bh=${num(highlights[2])}`);
    }
    return {
      op: 'look',
      /* every continuous value survives verbatim: the filters cannot carry the tint colours themselves, and the
         vibrance is a different algorithm, so the numbers the preview used stay in params for a round trip. */
      params: {
        strength, vibrance, fade,
        shadowTint: look.shadowTint, highlightTint: look.highlightTint,
        intensity, contrast, shadows, highlights,
      },
      filter: filters.join(','),
      note: LOOK_NOTE_KEY,
    };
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
  /*
   * M3-7: the vignette as ffmpeg's `vignette` filter, in the option names this ffmpeg really has
   * (`ffmpeg -h filter=vignette`): `angle` (the lens angle), `x0`/`y0` (the centre, expressions — the defaults are
   * "w/2" and "h/2", so `w*0.3` is a centre a third of the way in) and `aspect` (the ellipse's ratio).
   *
   * The centre is written as an expression of the frame's own width/height, because the centre is stored in percent of
   * the frame and the export step has no frame size to turn it into pixels. The ellipse's width (`roundness`) becomes
   * the ratio the ramp itself uses.
   *
   * Two of the card's parameters have **no** counterpart in this filter: the feather (ffmpeg's vignette has one
   * falloff, the lens angle) and the centre highlight (there is no glow in the filter at all). They are not in the
   * string, and they are not dropped either: every continuous value stays in `params`, and the note says so.
   *
   * A capability/plan string only — the registered adapter stays `cssBakedAdapter()` and the renderer bakes the
   * preview's own CSS.
   */
  [EFFECT_IDS.vignette]: (read) => {
    /* the lens angle shrinks as the effect grows: PI/2 is barely there, PI/8 is its strongest reading */
    const amount = clamp(read('amount'), 0, 100);
    const angle = Math.PI / 2 - (amount / 100) * (Math.PI / 2 - Math.PI / 8);
    const centerX = clamp(read('centerX'), 0, 100);
    const centerY = clamp(read('centerY'), 0, 100);
    const roundness = clamp(read('roundness'), 0, 100);
    const feather = clamp(read('feather'), 0, 100);
    const centerHighlight = clamp(read('centerHighlight'), 0, 100);
    /* the ramp's own width factor: 50 % is the ellipse inscribed in the frame (1/1), the rest scales it */
    const factor = roundnessFactor(roundness);
    const aspect = ratioOf(factor);
    return {
      op: 'vignette',
      params: {
        amount, angle, centerX, centerY, roundness, feather, centerHighlight,
        aspect: factor, aspectRatio: `${aspect[0]}/${aspect[1]}`,
      },
      filter: `vignette=angle=${num(angle)}:x0=w*${num(centerX / 100)}:y0=h*${num(centerY / 100)}:aspect=${aspect[0]}/${aspect[1]}`,
      note: VIGNETTE_NOTE_KEY,
    };
  },
  [EFFECT_IDS.mosaic]: (read) => {
    const size = Math.round(clamp(read('size'), 2, 64));
    return { op: 'pixelize', params: { width: size, height: size }, filter: `pixelize=width=${size}:height=${size}` };
  },
};

/** Why an effect has no filter: an i18n key, the export log's own words, not a second untranslated sentence. */
export const UNSUPPORTED_REASONS: Readonly<Record<string, string>> = {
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
  const { op, params, filter, note } = mapping(reader(inst.effectId, inst.params), inst.params);
  return { effectId: inst.effectId, op, params, filter, ...(note ? { note } : {}) };
}

/** An export adapter for a supported effect: what the registry's `export` field holds. */
export function ffmpegExport(effectId: string): { supported: boolean; toExport: (inst: EffectInstance) => ExportStep | null } {
  return { supported: hasFfmpegMapping(effectId), toExport: (inst) => ffmpegStepOf(inst) };
}
