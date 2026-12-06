/**
 * M3-5: the black/white selection mask the editor shows, and only the editor shows.
 *
 * The mask is a Studio-page overlay: it is drawn from `selectionMaskOf` (the same pure selector the grading reads),
 * marked `data-capture-hide`, and never enters the film iframe — the desktop shell's one screenshot cut hides it so an
 * agent never mistakes the grey diagram for the picture. What is generated here is a plain SVG `feColorMatrix` /
 * `feFuncA type='table'` / `feComposite` chain in the same idiom as `color-key.ts:233-242`; the whole band is computed
 * in JS so the encoded data URL carries pure numbers and no parentheses (`clip-look.ts` splits on balanced parens).
 */
import { clamp01, round } from './color-tables.ts';
import { partOf } from './color-filter.ts';
import { selectionMaskOf, type HslSecondary, type Rgb } from './hsl-select.ts';

/** The mask's unique filter id, so two cards showing a mask cannot overwrite each other's reading. */
export const FX_HSL_MASK_ID = 'openfilm-fx-hsl-mask';
/** The number of samples in the `feFuncA` table (the same resolution the preview tables use). */
export const MASK_SAMPLES = 17;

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
 * The colour the table sample `t ∈ [0,1]` stands for: a grey at the middle of the L band rising to a fully saturated
 * pixel of the target hue. Its projection onto the target hue direction is exactly `t` (grey sums to zero on that
 * direction, the saturated pixel reads one), which is what lets a one-dimensional `feFuncA` table stand in for the
 * selection. The lightness dimension is carried by the grey level, so `selectionMaskOf` still sees the real L band.
 */
export function maskRampColor(t: number, sel: HslSecondary): Rgb {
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
 * The 17-point `feFuncA type='table'` the mask reads. Every value is `selectionMaskOf` applied to a ramp colour, so
 * the diagram and the arithmetic are the same selector by construction; the values are exactly 0 or 1.
 */
export function maskTableOf(sel: HslSecondary): number[] {
  return Array.from({ length: MASK_SAMPLES }, (_, i) =>
    selectionMaskOf(maskRampColor(i / (MASK_SAMPLES - 1), sel), sel));
}

/**
 * The mask as a filter part, or null for a selection that selects nothing. `feColorMatrix` projects the pixel onto
 * the target hue direction into alpha, `feFuncA` turns that projection into the black/white decision, a second
 * `feColorMatrix` copies alpha into R/G/B (white = selected, black = not), and `feComposite operator='in'` clips the
 * diagram to the source's own alpha. Not a picture effect: no caller in the preview or export composer consumes it.
 */
export function hslMaskPart(sel: HslSecondary): ReturnType<typeof partOf> | null {
  if (clamp01(sel.strength) <= 0 || sel.satMax <= sel.satMin || sel.lMax <= sel.lMin) return null;
  const centre = ((sel.hueCenter % 360) + 360) % 360;
  const radians = centre * Math.PI / 180;
  const direction = [0, 1, 2].map((i) => round(Math.cos(radians - i * 2 * Math.PI / 3), 6));
  const projection = [
    1, 0, 0, 0, 0,
    0, 1, 0, 0, 0,
    0, 0, 1, 0, 0,
    direction[0]!, direction[1]!, direction[2]!, 0, 0,
  ].join(' ');
  const table = maskTableOf(sel).join(' ');
  /* copy alpha into each of R/G/B, leave alpha as it is */
  const toGrey = '0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0';
  const inner = `<feColorMatrix in='SourceGraphic' type='matrix' values='${projection}' result='proj'/>`
    + `<feComponentTransfer in='proj' result='mask'><feFuncA type='table' tableValues='${table}'/></feComponentTransfer>`
    + `<feColorMatrix in='mask' type='matrix' values='${toGrey}' result='grey'/>`
    + `<feComposite in='grey' in2='SourceGraphic' operator='in'/>`;
  return partOf(FX_HSL_MASK_ID, inner);
}
