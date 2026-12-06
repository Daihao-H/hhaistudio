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

type Rgb = readonly [number, number, number];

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
