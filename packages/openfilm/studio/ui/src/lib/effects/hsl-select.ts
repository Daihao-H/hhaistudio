/**
 * M3-4: hue-saturation target selection — the shared weight maths every HSL-target tool reads.
 *
 * One target names a continuous hue range (centre, half-width, soft edge) and a saturation band (min/max/soft), and a
 * strength. `hslWeightOf` says how much a pixel belongs to it. M3-5 adds the lightness dimension, a screen picker and a
 * mask view **on top of this module**: the names and signatures here are kept deliberately general (a `HslWeight`
 * already carries `l`) so there is no second, subtly different selector written later.
 *
 * Two decisions and why:
 * - Hue is **HSL hue, red = 0°**, not a Cb/Cr phase. The scope's phase↔hue conversion belongs to M3-8; this build uses
 *   the same red-at-zero convention the colour wheel and the ffmpeg `huesaturation` buckets use.
 * - The saturation test uses **chroma = max − min**, not HSL `s`. Near-white and near-black pixels have an inflated `s`
 *   even when they are almost grey; chroma stays tiny and the grey short-circuit below keeps the grey axis out of the
 *   selection (see the written conclusion in `components/library/sfx/lib/colors.ts`).
 *
 * Everything is pure arithmetic over numbers in [0,1] (RGB) and [0,360) (hue). The closed-form zero at the outer edge
 * matters: a pixel outside the band must be *exactly* 0, not a floating-point crumb that a later alpha test rounds up.
 */
import { clamp01, clampRange, round } from './color-tables.ts';

/** The snap threshold shared with `color-key.ts` (a crumb below it is not a colour). */
export const HSL_EPS = 1e-12;

export type Rgb = readonly [number, number, number];

/** The continuous selection a target card holds. All values are the document's own units after clamping. */
export type HslTarget = {
  /** Hue centre in degrees, red = 0°, wrapped into [0,360). */
  hueCenter: number;
  /** Full-weight half-width in degrees, [0,180]. */
  hueWidth: number;
  /** Soft edge beyond the half-width in degrees, [0,180]. */
  hueSoft: number;
  /** Lower chroma bound, [0,1] (document percent / 100). */
  satMin: number;
  /** Upper chroma bound, [0,1]. */
  satMax: number;
  /** Soft chroma edge, [0,1]. */
  satSoft: number;
  /** Selection strength, [0,1]. */
  strength: number;
  /** Hue shift to apply to the selected pixels, degrees in [-180,180]. */
  shiftHue: number;
  /** Saturation shift to apply to the selected pixels, [-100,100] in document units. */
  shiftSat: number;
};

/** What one pixel reads: the selection weight and the colour coordinates it was decided from. */
export type HslWeight = {
  /** Selection weight in [0,1], snapped to exact 0/1 at the ends. */
  weight: number;
  /** HSL hue in degrees, [0,360); 0 for grey. */
  hue: number;
  /** max(r,g,b) − min(r,g,b), [0,1]. */
  chroma: number;
  /** HSL lightness (max+min)/2, [0,1]. */
  l: number;
};

/** The six buckets ffmpeg's `huesaturation` understands, in its own option order. */
export type HslBucket = 'r' | 'y' | 'g' | 'c' | 'b' | 'm';
export const HSL_BUCKETS: readonly HslBucket[] = ['r', 'y', 'g', 'c', 'b', 'm'];

/**
 * The one snap rule: a weight that is indistinguishable from 0 or 1 becomes exactly that. `color-key.ts` imports this
 * instead of keeping its own 1e-12 literal, so a keyed alpha and a selected hue cannot drift apart.
 */
export function snapWeight(value: number): number {
  const v = clamp01(value);
  return v < HSL_EPS ? 0 : v > 1 - HSL_EPS ? 1 : v;
}

/** HSL hue of a non-grey pixel in degrees. Callers must short-circuit `chroma < HSL_EPS` first. */
function hueOf(rgb: Rgb, max: number, chroma: number): number {
  const [r, g, b] = rgb;
  const hue = max === r ? 60 * (((g - b) / chroma) % 6)
    : max === g ? 60 * ((b - r) / chroma + 2)
      : 60 * ((r - g) / chroma + 4);
  return (hue + 360) % 360;
}

/**
 * How much of `rgb` belongs to `target`.
 *
 * Hue is a wrapped trapezoid: `inner = hueWidth`, `outer = hueWidth + hueSoft`; distance at or beyond `outer` returns
 * a closed-form 0. Saturation is a second trapezoid over **chroma** with its own soft edges. The two multiply with the
 * strength. A grey pixel (`chroma < HSL_EPS`) short-circuits to exactly 0 before hue — HSL hue is undefined there and a
 * Cb/Cr atan2(0,0) would otherwise claim every grey is red.
 */
export function hslWeightOf(rgb: Rgb, target: HslTarget): HslWeight {
  const r = clamp01(rgb[0]);
  const g = clamp01(rgb[1]);
  const b = clamp01(rgb[2]);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const l = (max + min) / 2;
  if (chroma < HSL_EPS) {
    return { weight: 0, hue: 0, chroma: 0, l: round(l) };
  }
  const hue = hueOf([r, g, b], max, chroma);

  const center = ((target.hueCenter % 360) + 360) % 360;
  const distance = Math.abs(((hue - center + 540) % 360) - 180);
  const inner = clampRange(target.hueWidth, 0, 180);
  const outer = Math.min(180, inner + clampRange(target.hueSoft, 0, 180));
  let hueWeight = 0;
  if (distance <= inner) hueWeight = 1;
  else if (distance < outer) hueWeight = (outer - distance) / Math.max(HSL_EPS, outer - inner);
  /* distance >= outer: the closed-form zero above never lets a crumb through */

  const low = clamp01(target.satMin);
  const high = clamp01(target.satMax);
  const soft = clamp01(target.satSoft);
  let satWeight = 0;
  if (high >= low && chroma >= low - soft && chroma <= high + soft) {
    if (soft < HSL_EPS) satWeight = chroma >= low && chroma <= high ? 1 : 0;
    else if (chroma < low) satWeight = (chroma - (low - soft)) / soft;
    else if (chroma > high) satWeight = (high + soft - chroma) / soft;
    else satWeight = 1;
  }
  satWeight = clamp01(satWeight);

  const strength = clamp01(target.strength);
  return {
    weight: snapWeight(hueWeight * satWeight * strength),
    hue: round(hue),
    chroma: round(chroma),
    l: round(l),
  };
}

/**
 * The saturation band as the 17-point `feFuncA type='table'` the preview reads. Input `t` is the projection of a pixel
 * onto the target hue's plane; the table opens at `satMin − satSoft`, holds to `satMax`, and closes at `satMax +
 * satSoft`. Sample 0 is forced to 0 so grey (zero projection) is never selected even when `satMin` is 0 — the same
 * short-circuit the pure weight uses, so the SVG and the arithmetic agree at the grey axis.
 */
export function weightTable(target: HslTarget, samples = 17): number[] {
  const low = clamp01(target.satMin);
  const high = clamp01(target.satMax);
  const soft = clamp01(target.satSoft);
  const floor = Math.max(low, 1 / 255);
  return Array.from({ length: samples }, (_, i) => {
    if (i === 0) return 0;
    const t = i / (samples - 1);
    if (high < floor) return 0;
    let value = 0;
    if (soft < HSL_EPS) value = t >= floor && t <= high ? 1 : 0;
    else if (t < floor - soft || t > high + soft) value = 0;
    else if (t < floor) value = (t - (floor - soft)) / soft;
    else if (t > high) value = (high + soft - t) / soft;
    else value = 1;
    return round(clamp01(value));
  });
}

/** Quantise a continuous hue (degrees) into the six buckets ffmpeg's `huesaturation` takes as `colors=`. */
export function hueBucketOf(hue: number): HslBucket {
  const h = ((Number.isFinite(hue) ? hue : 0) % 360 + 360) % 360;
  if (h < 30 || h >= 330) return 'r';
  if (h < 90) return 'y';
  if (h < 150) return 'g';
  if (h < 210) return 'c';
  if (h < 270) return 'b';
  return 'm';
}

/* ── M3-5: the lightness dimension, the secondary (H/S/L) selection, the picker and the binary mask ── */

/** The M3-4 target plus the three L-band scalars M3-5 adds. All values stay in the selector's own units ([0,1]). */
export type HslSecondary = HslTarget & {
  /** Lower HSL-lightness bound, [0,1] (document percent / 100). */
  lMin: number;
  /** Upper HSL-lightness bound, [0,1]. */
  lMax: number;
  /** Soft lightness edge, [0,1]. */
  lSoft: number;
};

/** Which way an eyedropper sample folds into the selection. UI-only transient state, never stored in the document. */
export type HslPickMode = 'add' | 'subtract';

/** Build a secondary selection from document scalars (percent units), filling any absent key with its neutral default. */
export function hslSecondaryFrom(read: (key: string) => number): HslSecondary {
  const num = (key: string, fallback: number): number => {
    const value = read(key);
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    hueCenter: num('hueCenter', 0),
    hueWidth: num('hueWidth', 30),
    hueSoft: num('hueSoft', 8),
    satMin: num('satMin', 0) / 100,
    satMax: num('satMax', 100) / 100,
    satSoft: num('satSoft', 10) / 100,
    strength: num('strength', 100) / 100,
    shiftHue: num('shiftHue', 0),
    shiftSat: num('shiftSat', 0),
    lMin: num('lMin', 0) / 100,
    lMax: num('lMax', 100) / 100,
    lSoft: num('lSoft', 0) / 100,
  };
}

/** Shortest distance between two hues in degrees, wrapped into [0,180]. */
function circularDistance(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/**
 * The L-dimension weight: a trapezoid over **HSL lightness** `(max+min)/2`. The same chroma short-circuit as
 * `hslWeightOf` stays first — at the colour poles HSL l sits at 0 or 1 and `s` inflates, so a grey guard is what keeps
 * a near-white tint from being claimed by a lightness band. Outside `[lMin−lSoft, lMax+lSoft]` the answer is a
 * closed-form 0; nothing leaks through as a floating-point crumb.
 */
export function lumaWeightOf(rgb: Rgb, sel: HslSecondary): number {
  const r = clamp01(rgb[0]);
  const g = clamp01(rgb[1]);
  const b = clamp01(rgb[2]);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < HSL_EPS) return 0;
  const l = (max + min) / 2;
  const low = clamp01(sel.lMin);
  const high = clamp01(sel.lMax);
  const soft = clamp01(sel.lSoft);
  if (high < low) return 0;
  if (soft < HSL_EPS) return l >= low && l <= high ? 1 : 0;
  if (l < low - soft || l > high + soft) return 0;
  if (l < low) return clamp01((l - (low - soft)) / soft);
  if (l > high) return clamp01((high + soft - l) / soft);
  return 1;
}

/** HSL hue, chroma and lightness of a pixel, without any selection applied. */
function coordinatesOf(rgb: Rgb): { hue: number; chroma: number; l: number } {
  const r = clamp01(rgb[0]);
  const g = clamp01(rgb[1]);
  const b = clamp01(rgb[2]);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (chroma < HSL_EPS) return { hue: 0, chroma: 0, l: round((max + min) / 2) };
  return { hue: hueOf([r, g, b], max, chroma), chroma, l: (max + min) / 2 };
}

/**
 * The secondary selection: hue ∧ saturation ∧ lightness. The first two come from `hslWeightOf` (already snapped and
 * chroma-based), the third from `lumaWeightOf`; the product goes through the single `snapWeight` threshold one last
 * time so the arithmetic and the mask agree at both ends.
 */
export function secondaryWeightOf(rgb: Rgb, sel: HslSecondary): number {
  const hs = hslWeightOf(rgb, sel).weight;
  if (hs <= 0) return 0;
  return snapWeight(hs * lumaWeightOf(rgb, sel));
}

/**
 * Soft union / soft difference of two weights: `1−(1−wa)(1−wb)` to add, `wa(1−wb)` to subtract. Exported on its own so
 * the two closed forms can be asserted exactly; `mergeSelection` uses it to decide whether the picked pixel should end
 * up fully inside or fully outside the single trapezoid it folds everything into.
 */
export function mergedWeight(wa: number, wb: number, mode: HslPickMode): number {
  const a = clamp01(wa);
  const b = clamp01(wb);
  return snapWeight(mode === 'add' ? 1 - (1 - a) * (1 - b) : a * (1 - b));
}

/**
 * Fold an eyedropper sample into the selection's **single** trapezoid (EffectParamValue has no nested lists, so a
 * second interval cannot be represented). The sample's own brush weight is 1: add targets the sample at weight 1 and
 * widens the hue/chroma/L bands just enough to contain it; subtract targets 0 and narrows the hue band away from it.
 * An add never moves the centre; a subtract at the centre itself clears strength, since a single peak cannot carve a
 * hole at its own middle. A subtract only ever narrows: a sample that was outside the band to begin with leaves it
 * exactly as it was. The result is snapped once more via `mergedWeight`.
 */
export function mergeSelection(base: HslSecondary, sample: Rgb, mode: HslPickMode): HslSecondary {
  const at = coordinatesOf(sample);
  const wa = secondaryWeightOf(sample, base);
  const target = mergedWeight(wa, 1, mode);
  if (target >= 1) {
    const distance = circularDistance(at.hue, base.hueCenter);
    return {
      ...base,
      hueWidth: round(clampRange(Math.max(base.hueWidth, distance), 0, 180)),
      satMin: round(clamp01(Math.min(base.satMin, at.chroma))),
      satMax: round(clamp01(Math.max(base.satMax, at.chroma))),
      lMin: round(clamp01(Math.min(base.lMin, at.l))),
      lMax: round(clamp01(Math.max(base.lMax, at.l))),
    };
  }
  const distance = circularDistance(at.hue, base.hueCenter);
  if (distance <= HSL_EPS) return { ...base, strength: 0 };
  const soft = clampRange(base.hueSoft, 0, 180);
  /* M3-5 fix (I-M3-5-01): a subtract may only ever *narrow* the band. The old code took the new half-width straight
     from `distance − soft`, so a sample that was never inside the selection (a green against a red band) widened the
     band instead of leaving it alone. The `min` keeps the current half-width: outside stays outside. */
  const narrowed = clampRange(Math.max(0, distance - soft - HSL_EPS * 10), 0, 180);
  return { ...base, hueWidth: round(Math.min(base.hueWidth, narrowed)) };
}

/** The fully-saturated colour of an HSL hue at lightness 0.5 (chroma 1). */
function hueColor(hue: number): Rgb {
  const h = ((Number.isFinite(hue) ? hue : 0) % 360 + 360) % 360;
  const x = 1 - Math.abs((h / 60) % 2 - 1);
  switch (Math.floor(h / 60) % 6) {
    case 0: return [1, x, 0];
    case 1: return [x, 1, 0];
    case 2: return [0, 1, x];
    case 3: return [0, x, 1];
    case 4: return [x, 0, 1];
    default: return [1, 0, x];
  }
}

/**
 * The colour a ramp sample `t ∈ [0,1]` stands for: a grey at the middle of the L band rising to a fully saturated
 * pixel of the target hue. Its projection onto the **normalised** target-hue direction (`hueProjectionOf`) is exactly
 * `t` — grey sums to zero on that direction and the saturated pixel reads one — which is what lets a one-dimensional
 * table stand in for the selection. The lightness dimension is carried by the grey level, so the real L band decides
 * the sample.
 *
 * Q-M3 I-1: the raw cosine direction does **not** have that property. `d(h)·hueColor(h)` is 1 only at the six primary
 * hues and falls to 0.8660 in between, so before the direction was divided by `projectionGainOf` a ramp sample
 * projected to `f(h)·t` and the table was read at the wrong place at 354 of the 360 hues. The invariant above holds
 * for the direction `hueProjectionOf` returns, and only for that one; both SVG writers take it from there.
 *
 * The ramp lives here, next to the selector that reads it, because **two** consumers need it: the mask diagram
 * (`hsl-mask.ts`) and the picture preview (`hslPart` in `color-filter.ts`). One ramp, one profile, no drift.
 */
export function rampColorOf(t: number, sel: HslSecondary): Rgb {
  const step = clamp01(t);
  const mid = clamp01((clamp01(sel.lMin) + clamp01(sel.lMax)) / 2);
  const hue = hueColor(sel.hueCenter);
  return [
    clamp01(mid * (1 - step) + hue[0] * step),
    clamp01(mid * (1 - step) + hue[1] * step),
    clamp01(mid * (1 - step) + hue[2] * step),
  ];
}

/**
 * The three cosine components of the direction that projects a pixel onto the target hue's plane. The components sum
 * to zero, so grey — and white, and black — project to exactly 0. It is **not** normalised (see `projectionGainOf`).
 */
function hueDirectionOf(hue: number): Rgb {
  const degrees = ((Number.isFinite(hue) ? hue : 0) % 360 + 360) % 360;
  const radians = degrees * Math.PI / 180;
  const cosine = (i: number): number => Math.cos(radians - i * 2 * Math.PI / 3);
  return [cosine(0), cosine(1), cosine(2)];
}

/**
 * How much of a fully saturated pixel of `hue` the raw cosine direction reads: `f(h) = d(h)·hueColor(h)`.
 *
 * It is 1 at the six primary hues and smaller everywhere else — 0.8660 at 270°, 0.8818 at 200° — because `hueColor`
 * is neither a unit vector nor parallel to `d`. Q-M3 I-1: both SVG writers used this direction as it was, so the
 * projection of a ramp sample came out as `f(h)·t` and the saturation band slid along the ramp with the hue. Measured
 * on the shipped 17-point table: the direction is not 1 at 354 of the 360 hues, and wherever `f(h)` sits below the last
 * knot that still carries weight (15/16 = 0.9375) — 258 of the 360 hues — the `satMax` ceiling fell off the end of the
 * ramp and a fully saturated pixel was still moved by the preview.
 */
export function projectionGainOf(hue: number): number {
  const direction = hueDirectionOf(hue);
  const colour = hueColor(hue);
  return direction[0] * colour[0] + direction[1] * colour[1] + direction[2] * colour[2];
}

/**
 * The projection direction both SVG writers must use: the cosine direction **divided by its own gain**, so a fully
 * saturated pixel of the target hue projects to exactly 1 and a ramp sample `t` projects to exactly `t`. One function
 * for `hslPart` and `hslMaskPart` alike — a direction only one of them normalised would put the diagram and the
 * picture back out of step, which is the very defect this closes.
 */
export function hueProjectionOf(hue: number): Rgb {
  const direction = hueDirectionOf(hue);
  const gain = projectionGainOf(hue);
  /* the gain never drops below 0.866, so this only guards a hue the cosine cannot read at all */
  const scale = Number.isFinite(gain) && Math.abs(gain) > 1e-9 ? 1 / gain : 1;
  return [round(direction[0] * scale, 6), round(direction[1] * scale, 6), round(direction[2] * scale, 6)];
}

/**
 * The selection profile along that ramp: the very selector (`secondaryWeightOf`) sampled at 17 points. This is the
 * one-dimensional reading of a three-dimensional selection — hue is the plane, chroma and lightness ride the ramp —
 * and it is what both the picture preview and the mask diagram draw, so the two can never disagree.
 *
 * M3-5 fix (I-M3-5-02): the profile is where the **lightness band** enters the CSS-baked preview. The old preview
 * table was the saturation band alone, so `lMin`/`lMax`/`lSoft` changed nothing on screen; now the ramp's grey
 * level carries the L band and the profile follows it.
 */
export function selectionProfileOf(sel: HslSecondary, samples = 17): number[] {
  if (samples <= 1) return [0];
  return Array.from({ length: samples }, (_, i) =>
    secondaryWeightOf(rampColorOf(i / (samples - 1), sel), sel));
}

/** The mask view's black/white decision: 1 where the secondary selection is more than half on, else 0. */
export function selectionMaskOf(rgb: Rgb, sel: HslSecondary): 0 | 1 {
  return secondaryWeightOf(rgb, sel) >= 0.5 ? 1 : 0;
}
