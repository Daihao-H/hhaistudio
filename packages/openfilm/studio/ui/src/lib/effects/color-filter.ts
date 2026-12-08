/**
 * The three grading effects as SVG filter parts.
 *
 * A part is the same string `url("data:image/svg+xml,…#id")` a library grade uses (`grade.ts`), so it travels the one
 * channel the composer already knows: `composeFxCss` inserts it after the clip's grade and before a drop-shadow. The
 * editor previews it and the export bakes the very same CSS, which is why there is no ffmpeg mirror here.
 *
 * Every builder returns `null` for a neutral setting: an untouched card must not add a filter (and must not cost a
 * pixel of work when the frames are exported).
 */
import {
  identityTable, isIdentity, lerpTables, primarySaturation, primaryTables, round, tableAttr, wheelTables,
  type RgbTables,
} from './color-tables.ts';
import { curvesTables } from './curves.ts';
import { hueProjectionOf, selectionProfileOf, type HslSecondary, type HslTarget } from './hsl-select.ts';
import { decodeLut } from './lut.ts';
import {
  LOOK_NEUTRAL_TINT, lookIsNeutral, lookSaturation, lookStrengthOf, lookTables, type LookParams,
} from './look.ts';
import { numberParam, stringParam } from './params.ts';
import type { EffectParamValue, FxFilterPart } from './model.ts';

/** The inline SVG filter ids, one per effect, so two cards of the same kind cannot overwrite each other's reading. */
export const FX_PRIMARY_ID = 'openfilm-fx-color';
export const FX_WHEELS_ID = 'openfilm-fx-wheels';
export const FX_CURVES_ID = 'openfilm-fx-curves';
export const FX_HSL_ID = 'openfilm-fx-hsl';
export const FX_LUT_ID = 'openfilm-fx-lut';
export const FX_LOOK_ID = 'openfilm-fx-look';

/**
 * The same escaping `grade.ts` uses: the characters that would end the data URL or the CSS string. Parentheses join
 * them, because `clip-look.ts` splits a filter list on balanced parentheses and an encoded `url(#id)` reference would
 * otherwise be read as a CSS call. Percent-encoding them changes nothing for the browser — the data URL is decoded
 * before the SVG is parsed — and it keeps every part of this family parenthesis-free by construction.
 *
 * `encodeURIComponent` is not enough on its own: it leaves `(` and `)` alone, so the two are spelled out here.
 */
const SVG_ESCAPES: Record<string, string> = {
  '%': '%25', '#': '%23', '<': '%3C', '>': '%3E', '"': '%22', '(': '%28', ')': '%29',
};

export const svgData = (svg: string): string =>
  svg.replace(/[%#<>()"]/g, (ch) => SVG_ESCAPES[ch] ?? ch);

export function partOf(id: string, inner: string): FxFilterPart {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${id}' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB'>${inner}</filter></svg>`;
  return { name: 'url', args: `"data:image/svg+xml,${svgData(svg)}#${id}"` };
}

/** The three tone curves as one `feComponentTransfer`. */
function transferXml(tables: RgbTables): string {
  const fn = (channel: 'R' | 'G' | 'B', table: readonly number[]): string =>
    `<feFunc${channel} type='table' tableValues='${tableAttr(table)}'/>`;
  return `<feComponentTransfer>${fn('R', tables.r)}${fn('G', tables.g)}${fn('B', tables.b)}</feComponentTransfer>`;
}

/** Whether every channel already maps 0–1 onto itself (nothing to write). */
const neutral = (tables: RgbTables): boolean => isIdentity(tables.r) && isIdentity(tables.g) && isIdentity(tables.b);

/** A 3×4 matrix as `feColorMatrix`'s 20 values (alpha kept as it is). */
function matrixXml(matrix: readonly number[]): string {
  const row = (i: number): string =>
    `${round(matrix[i * 4] ?? 0)} ${round(matrix[i * 4 + 1] ?? 0)} ${round(matrix[i * 4 + 2] ?? 0)} 0 ${round(matrix[i * 4 + 3] ?? 0)}`;
  return `<feColorMatrix type='matrix' values='${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0'/>`;
}

/** The identity 3×4 matrix, in the same row-major order `lutMatrix` returns. */
const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Saturation is a cross-channel matrix, so it runs before the per-channel curves. */
export function primaryPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const tables = primaryTables({
    temperature: numberParam(params, 'temperature', 0),
    tint: numberParam(params, 'tint', 0),
    exposure: numberParam(params, 'exposure', 0),
    contrast: numberParam(params, 'contrast', 0),
    /* M3-1: neutral 0/1 levels and 0/0 tone split keep an older card's table exactly as it was */
    blackPoint: numberParam(params, 'blackPoint', 0),
    whitePoint: numberParam(params, 'whitePoint', 1),
    highlight: numberParam(params, 'highlight', 0),
    shadow: numberParam(params, 'shadow', 0),
  });
  const saturation = primarySaturation({ saturation: numberParam(params, 'saturation', 0) });
  const saturate = Math.abs(saturation - 1) > 1e-4;
  if (!saturate && neutral(tables)) return null;
  const inner = `${saturate ? `<feColorMatrix type='saturate' values='${round(saturation)}'/>` : ''}${neutral(tables) ? '' : transferXml(tables)}`;
  return partOf(FX_PRIMARY_ID, inner);
}

/** The three wheels as one transfer: each zone's tint is folded into the channel curves. */
export function wheelsPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const tables = wheelTables({
    shadowHue: numberParam(params, 'shadowHue', 0),
    shadowAmount: numberParam(params, 'shadowAmount', 0),
    midHue: numberParam(params, 'midHue', 0),
    midAmount: numberParam(params, 'midAmount', 0),
    highHue: numberParam(params, 'highHue', 0),
    highAmount: numberParam(params, 'highAmount', 0),
    /* M3-1/M3-2: neutral 0 luma keeps an older card's table exactly as it was */
    shadowLuma: numberParam(params, 'shadowLuma', 0),
    midLuma: numberParam(params, 'midLuma', 0),
    highLuma: numberParam(params, 'highLuma', 0),
  });
  return neutral(tables) ? null : partOf(FX_WHEELS_ID, transferXml(tables));
}

/**
 * M3-3: the four grading curves as one transfer. Each channel is shaped first and the master last (ffmpeg's order).
 * `curvesTables` reads malformed or absent strings as the identity, so a neutral card writes no filter at all. The
 * resulting SVG contains only table numbers and spaces; no parentheses that clip-look's balanced splitter could read
 * as a CSS function boundary.
 */
export function curvesPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const tables = curvesTables({
    master: stringParam(params, 'master', ''),
    red: stringParam(params, 'red', ''),
    green: stringParam(params, 'green', ''),
    blue: stringParam(params, 'blue', ''),
  });
  return neutral(tables) ? null : partOf(FX_CURVES_ID, transferXml(tables));
}

/**
 * M3-4: a hue-saturation target, as a planar SVG approximation.
 *
 * A 1D `feComponentTransfer` table cannot select by hue — hue is a cross-channel quantity — so this uses the same
 * three-stage shape as `colorKeyPart`: a `feColorMatrix` projects each pixel's closeness to the target hue into the
 * alpha channel (a cosine direction vector whose components sum to zero, so grey and white project to exactly 0), a
 * `feFuncA type='table'` shapes that projection with the target's saturation band and strength, and two more
 * `feColorMatrix` nodes apply the hue/saturation shift which `feComposite` then blends over the source by that weight.
 *
 * M3-5 fix (I-M3-5-02): the table is no longer the saturation band alone — it is the **selection profile** along the
 * selection ramp (`selectionProfileOf`), the very same profile the mask diagram draws. The ramp's grey level carries
 * the lightness band, so `lMin`/`lMax`/`lSoft` now change the picture, not just the mask. This is still a *plane*
 * (one table read along one ramp), not the full 3D selection, and the plane's limit is **hue distance**: the projection
 * reads where a pixel sits on the target hue direction, and a projection cannot say how *far* that pixel's hue is from
 * the target, so the hue width and the soft edge do not narrow what the preview paints and a colour outside the hue
 * band can still be selected. That is what the i18n note says. Measured on the shipped default selection (`hueWidth 30`,
 * `hueSoft 8`, `satMin 0`, `satMax 100`, `satSoft 10`, the lightness band open) with the target hue swept over all 360
 * centres, over the RGB cube sampled every 4 levels (`r,g,b ∈ {0,4,…,252}`, grey pixels — chroma below 1e-9 — skipped),
 * each pixel scored as the distance between the preview's 17-point table read and the arithmetic weight and each of four
 * exclusive buckets measured by the circular distance `d` from the target hue (outside `d > hueWidth + hueSoft`, soft edge
 * `hueWidth < d <= hueWidth + hueSoft`, hard band `0.5 < d <= hueWidth`, target hue `d <= 0.5`), the mean deviation is
 * 0.33 outside the hue band, 0.51 on the hue soft edge, 0.004 inside the hard band and 0.002 at the target hue — each
 * number the mean over the 360 centres of that centre's bucket mean, the target hue's slice counted on its own (it is a
 * subset of the hard band) and contributing nothing at 336 of the 360 centres. So the limit is the hue distance, not the
 * colour poles. The target hue's mean is tiny, but single pixels there can deviate much more: the 17-point table's
 * sample 0 is forced to 0 (the grey short-circuit), so below a chroma of 1/16 the preview reads 16·chroma where the
 * arithmetic reads 1. No 3D LUT is written (17³ ≈ 88 KB would blow
 * the data URL). Every number is computed in JS and interpolated as a plain decimal, so the generated SVG never carries a
 * `(` or `)` for `clip-look.ts`'s balanced splitter to mistake for a CSS call.
 *
 * Q-M3 I-1: the projection direction is `hueProjectionOf` — the cosine direction **normalised** by its own gain — so
 * a pixel of the target hue with chroma `c` is read at table position `c` and the table means what the arithmetic
 * selector means, at every hue. With the raw direction the position was `f(h)·c`, which slid the whole saturation band
 * along the ramp with the hue: at 258 of the 360 hues the `satMax` ceiling fell off the end of the ramp (`satMax`
 * stopped working in the preview altogether) and a colour above it was still moved, and the mask diagram contradicted
 * its own table. `hslMaskPart` reads the same direction, so the two cannot drift apart again.
 */
export function hslPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const target: HslTarget = {
    hueCenter: numberParam(params, 'hueCenter', 0),
    hueWidth: numberParam(params, 'hueWidth', 30),
    hueSoft: numberParam(params, 'hueSoft', 8),
    satMin: numberParam(params, 'satMin', 0) / 100,
    satMax: numberParam(params, 'satMax', 100) / 100,
    satSoft: numberParam(params, 'satSoft', 10) / 100,
    strength: numberParam(params, 'strength', 100) / 100,
    shiftHue: numberParam(params, 'shiftHue', 0),
    shiftSat: numberParam(params, 'shiftSat', 0),
  };
  const sel: HslSecondary = {
    ...target,
    lMin: numberParam(params, 'lMin', 0) / 100,
    lMax: numberParam(params, 'lMax', 100) / 100,
    lSoft: numberParam(params, 'lSoft', 0) / 100,
  };
  const k = Math.max(0, Math.min(1, target.strength));
  if (k <= 0 || target.satMax <= target.satMin) return null;
  /* an empty lightness band selects nothing, so it is no picture change either */
  if (sel.lMax <= sel.lMin) return null;
  /* no shift is no picture change, whatever the band: an untouched card must not add a filter */
  if (Math.abs(target.shiftHue) < 1e-9 && Math.abs(target.shiftSat) < 1e-9) return null;

  const direction = hueProjectionOf(target.hueCenter);
  const projection = [
    1, 0, 0, 0, 0,
    0, 1, 0, 0, 0,
    0, 0, 1, 0, 0,
    direction[0]!, direction[1]!, direction[2]!, 0, 0,
  ].join(' ');
  /* the profile already carries the strength (the selector applies it), so it is not scaled a second time */
  const table = selectionProfileOf(sel).map((value) => round(value)).join(' ');
  const saturate = round(1 + Math.max(-100, Math.min(100, target.shiftSat)) / 100, 6);
  const inner = `<feColorMatrix in='SourceGraphic' type='matrix' values='${projection}' result='proj'/>`
    + `<feComponentTransfer in='proj' result='mask'><feFuncA type='table' tableValues='${table}'/></feComponentTransfer>`
    + `<feColorMatrix in='SourceGraphic' type='hueRotate' values='${round(target.shiftHue, 4)}' result='hued'/>`
    + `<feColorMatrix in='hued' type='saturate' values='${saturate}' result='shifted'/>`
    + `<feComposite in='shifted' in2='mask' operator='in' result='on'/>`
    + `<feComposite in='on' in2='SourceGraphic' operator='over'/>`;
  return partOf(FX_HSL_ID, inner);
}

/**
 * M3-6: the creative look, as one SVG filter part.
 *
 * The vibrance is a `feColorMatrix type='saturate'` — a plain saturation multiplier, which is an **approximation** of
 * a real vibrance (that one weights each pixel by how saturated it already is, and SVG has no per-pixel branch). The
 * fade and the two tints are one `feComponentTransfer`: the fade draws the picture towards mid grey, and the tints are
 * added with the colour wheels' own zone weights.
 *
 * A strength of 0 is the picture as it was, so it returns `null` — no filter at all, not a filter that does nothing.
 * Every number is computed in JS and interpolated as a plain decimal, so the generated SVG never carries a `(` or `)`
 * for `clip-look.ts`'s balanced splitter to mistake for a CSS call.
 */
export function lookPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const look: LookParams = {
    strength: numberParam(params, 'strength', 100),
    vibrance: numberParam(params, 'vibrance', 0),
    fade: numberParam(params, 'fade', 0),
    shadowTint: stringParam(params, 'shadowTint', LOOK_NEUTRAL_TINT),
    highlightTint: stringParam(params, 'highlightTint', LOOK_NEUTRAL_TINT),
  };
  if (lookStrengthOf(look) <= 0) return null;
  if (lookIsNeutral(look)) return null;
  const tables = lookTables(look);
  const saturation = lookSaturation(look);
  const saturate = Math.abs(saturation - 1) > 1e-4;
  const inner = `${saturate ? `<feColorMatrix type='saturate' values='${round(saturation)}'/>` : ''}${transferXml(tables)}`;
  return partOf(FX_LOOK_ID, inner);
}

/**
 * An imported LUT as its affine fit plus its grey-axis curves, mixed towards neutral by `strength`. Nothing imported
 * (or a strength of zero) is no part at all.
 */
export function lutPart(value: string, strength: number): FxFilterPart | null {
  const lut = decodeLut(value);
  if (!lut) return null;
  const k = Math.max(0, Math.min(1, (Number.isFinite(strength) ? strength : 100) / 100));
  if (k <= 0) return null;
  const identity = identityTable();
  const matrix = lut.matrix.map((coefficient, i) => round(coefficient + (IDENTITY_MATRIX[i]! - coefficient) * k));
  const tables: RgbTables = {
    r: lerpTables(identity, lut.tables.r, k),
    g: lerpTables(identity, lut.tables.g, k),
    b: lerpTables(identity, lut.tables.b, k),
  };
  return partOf(FX_LUT_ID, `${matrixXml(matrix)}${transferXml(tables)}`);
}
