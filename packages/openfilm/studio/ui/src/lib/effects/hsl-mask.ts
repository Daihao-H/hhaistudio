/**
 * M3-5: the black/white selection mask the editor shows, and only the editor shows.
 *
 * The mask is a Studio-page overlay: it is drawn from `selectionMaskOf` (the same pure selector the grading reads),
 * marked `data-capture-hide`, and never enters the film iframe — the desktop shell's one screenshot cut hides it so an
 * agent never mistakes the grey diagram for the picture.
 *
 * M3-5 fix (I-M3-5-05): the SVG is a **self-contained document**, not a bare `<filter>` definition. It carries its own
 * source graphic — a `<rect>` filled with the selection ramp (`rampColorOf`, the same ramp the picture preview reads)
 * — and the filter turns that ramp into the black/white diagram: the ramp's projection is the table's input, and the
 * table is `selectionMaskOf` itself, so the diagram cannot drift from the grade. The output is **opaque**: the alpha
 * decision is copied into R/G/B and the alpha channel is forced to 1, so "not selected" is *black*, not transparent
 * (the old `feComposite operator='in'` made it transparent, which is why the note's "black is not selected" never held).
 *
 * The band is computed in JS so the encoded data URL carries pure numbers and no parentheses (`clip-look.ts` splits on
 * balanced parens).
 */
import { clamp01 } from './color-tables.ts';
import { partOf, svgData } from './color-filter.ts';
import { hueProjectionOf, rampColorOf, selectionMaskOf, type HslSecondary, type Rgb } from './hsl-select.ts';

/** The mask's unique filter id, so two cards showing a mask cannot overwrite each other's reading. */
export const FX_HSL_MASK_ID = 'openfilm-fx-hsl-mask';
/** The number of samples in the `feFuncA` table (the same resolution the preview tables use). */
export const MASK_SAMPLES = 17;

/**
 * The colour the table sample `t ∈ [0,1]` stands for. It now lives in `hsl-select.ts` (as `rampColorOf`), because the
 * picture preview reads the very same ramp; the name is kept here so the mask's own callers do not change.
 */
const maskRampColor = rampColorOf;
export { maskRampColor };

/**
 * The 17-point `feFuncA type='table'` the mask reads. Every value is `selectionMaskOf` applied to a ramp colour, so
 * the diagram and the arithmetic are the same selector by construction; the values are exactly 0 or 1.
 */
export function maskTableOf(sel: HslSecondary): number[] {
  return Array.from({ length: MASK_SAMPLES }, (_, i) =>
    selectionMaskOf(maskRampColor(i / (MASK_SAMPLES - 1), sel), sel));
}

/** An RGB triple as the `#rrggbb` a gradient stop wants (eight bits per channel, no parentheses for clip-look.ts). */
function stopColor(rgb: Rgb): string {
  const hex = rgb.map((value) => Math.round(clamp01(value) * 255).toString(16).padStart(2, '0')).join('');
  return `#${hex}`;
}

/**
 * The mask as a filter part, or null for a selection that selects nothing.
 *
 * The part is an **image**, not a filter to be applied to the page: `args` is the quoted data URL of the whole SVG
 * document, which the editor paints as a `background-image`. `feColorMatrix` projects each pixel of the ramp onto the
 * target hue direction into the alpha channel, `feFuncA` turns that projection into the black/white decision
 * (`maskTableOf`), and a second `feColorMatrix` copies the decision into R/G/B while forcing the alpha to 1 — white
 * where the selection takes, black where it does not. Not a picture effect: no caller in the preview or export
 * composer consumes it.
 *
 * Q-M3 I-1: the direction is `hueProjectionOf`, the normalised one, so a ramp sample `t` is read at table sample `t`
 * and the diagram is its own table at every hue. The same function feeds `hslPart`, so the picture cannot drift from
 * the diagram again.
 */
export function hslMaskPart(sel: HslSecondary): ReturnType<typeof partOf> | null {
  if (clamp01(sel.strength) <= 0 || sel.satMax <= sel.satMin || sel.lMax <= sel.lMin) return null;
  const direction = hueProjectionOf(sel.hueCenter);
  const projection = [
    1, 0, 0, 0, 0,
    0, 1, 0, 0, 0,
    0, 0, 1, 0, 0,
    direction[0]!, direction[1]!, direction[2]!, 0, 0,
  ].join(' ');
  const table = maskTableOf(sel).join(' ');
  /* copy the decision into each of R/G/B and force the alpha opaque: unselected is black, not transparent */
  const toGrey = '0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 1';
  const filter = `<filter id='${FX_HSL_MASK_ID}' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB'>`
    + `<feColorMatrix in='SourceGraphic' type='matrix' values='${projection}' result='proj'/>`
    + `<feComponentTransfer in='proj' result='mask'><feFuncA type='table' tableValues='${table}'/></feComponentTransfer>`
    + `<feColorMatrix in='mask' type='matrix' values='${toGrey}'/></filter>`;
  /* the source graphic: the ramp itself, so the picture the diagram talks about is on the canvas */
  const ramp = `<linearGradient id='${FX_HSL_MASK_ID}-ramp' x1='0' y1='0' x2='1' y2='0'>`
    + `<stop offset='0' stop-color='${stopColor(maskRampColor(0, sel))}'/>`
    + `<stop offset='1' stop-color='${stopColor(maskRampColor(1, sel))}'/></linearGradient>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1' preserveAspectRatio='none'>`
    + `<defs>${filter}${ramp}</defs>`
    + `<rect x='0' y='0' width='1' height='1' fill='url(#${FX_HSL_MASK_ID}-ramp)' filter='url(#${FX_HSL_MASK_ID})'/>`
    + `</svg>`;
  return { name: 'url', args: `"data:image/svg+xml,${svgData(svg)}"` };
}
