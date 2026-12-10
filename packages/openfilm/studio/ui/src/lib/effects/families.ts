/**
 * M5-6 — the effect families, their adapter templates and the first batch of representative effects.
 *
 * What a "family" is here, and what it is not: the catalogue's categories are the families (`distort`, `perspective`,
 * `generate`, `stylize`, `temporal`), and this module records, per family, which adapter a later batch is expected to
 * use, which effects the first batch actually ships, and what is deliberately left for later. A family with an empty
 * `shipped` list still has a template and a backlog — that is how perspective and temporal are delivered in this
 * milestone without pretending they are done.
 *
 * The adapter template is the same one the shipped effects use: an inline SVG filter part (`url("data:image/svg+xml,…")`)
 * carrying the picture's own pixels, because the exported frames are the editor's CSS baked into the film document
 * (see `export-css.ts`). A part is therefore both the preview and the export — one source of truth, no second backend
 * implementation. The only exception is `negate`, whose exact job one CSS filter function (`invert`) already does.
 *
 * The two templates that are deliberately not shipped here:
 * - `perspective` needs a `transform` channel. Writing `transform` on the clip element collides with the clip's own
 *   motion/box channel, so it is a separate architectural decision, not a filter part.
 * - `temporal` needs frame history. A CSS filter paints one frame; an echo or a motion blur reads the previous ones, so
 *   neither the preview composer nor the CSS-baked export can carry it yet.
 */
import { svgData } from './color-filter.ts';
import { EFFECT_IDS } from './defaults.ts';
import { numberParam, stringParam } from './params.ts';
import type { EffectParamValue, FxFilterPart } from './model.ts';

/** The families M5-6 defines, in the order the catalogue shows them. */
export type FamilyId = 'distort' | 'perspective' | 'generate' | 'stylize' | 'temporal';

export const FAMILY_IDS: readonly FamilyId[] = ['distort', 'perspective', 'generate', 'stylize', 'temporal'];

/** Why an effect is not in the first batch. Stable codes, asserted by the tests and listed in the milestone evidence. */
export type BacklogReason =
  | 'needs-transform-channel'
  | 'needs-frame-history'
  | 'needs-radial-displacement-map'
  | 'duplicate-mechanism'
  | 'deferred-visual-review';

/** One effect the milestone names but does not ship. */
export type BacklogEntry = {
  id: string;
  family: FamilyId;
  /** A working name for the future card; not a shipped i18n key. */
  label: string;
  reason: BacklogReason;
};

/**
 * The rest of the families' catalogues. None of these is registered today: listing an id here is the opposite of
 * shipping it, and the test below proves the two lists cannot drift apart.
 */
export const FAMILY_BACKLOG: readonly BacklogEntry[] = [
  { id: 'distort.glass', family: 'distort', label: 'Glass', reason: 'duplicate-mechanism' },
  { id: 'distort.lens', family: 'distort', label: 'Lens distortion', reason: 'needs-radial-displacement-map' },
  { id: 'perspective.keystone', family: 'perspective', label: 'Keystone', reason: 'needs-transform-channel' },
  { id: 'perspective.mirror', family: 'perspective', label: 'Mirror', reason: 'needs-transform-channel' },
  { id: 'stylize.sketch', family: 'stylize', label: 'Sketch', reason: 'deferred-visual-review' },
  { id: 'temporal.echo', family: 'temporal', label: 'Echo', reason: 'needs-frame-history' },
  { id: 'temporal.motionBlur', family: 'temporal', label: 'Motion blur', reason: 'needs-frame-history' },
];

/** How a family's effects reach the picture. `none` means no adapter exists yet, and the family ships no effect. */
export type FamilyAdapter = 'svg-filter-part' | 'css-filter-function' | 'none';

/** One family's plan: the template, what shipped now, and what waits in `FAMILY_BACKLOG`. */
export type FamilyTemplate = {
  family: FamilyId;
  adapter: FamilyAdapter;
  /** The effect ids delivered in the first batch (empty for a templates-only family). */
  shipped: readonly string[];
  /** The adapter's shape, in one sentence, for the milestone evidence and the review. */
  note: string;
};

export const FAMILY_TEMPLATES: readonly FamilyTemplate[] = [
  {
    family: 'distort',
    adapter: 'svg-filter-part',
    shipped: [EFFECT_IDS.ripple],
    note: 'An SVG displacement filter part: turbulence drives a per-pixel offset of the picture.',
  },
  {
    family: 'perspective',
    adapter: 'none',
    shipped: [],
    note: 'Needs a transform channel beside the clip motion channel: not shipped, kept in the backlog. The four cards '
      + 'already in the perspective bucket (vignette, drop shadow, stroke, inner shadow) are unchanged and are not part '
      + 'of this batch.',
  },
  {
    family: 'generate',
    adapter: 'svg-filter-part',
    shipped: [EFFECT_IDS.grain, EFFECT_IDS.scanlines, EFFECT_IDS.lightLeak],
    note: 'An SVG filter part that paints a seeded texture over the picture and blends it back in.',
  },
  {
    family: 'stylize',
    adapter: 'svg-filter-part',
    shipped: [EFFECT_IDS.posterize, EFFECT_IDS.duotone, EFFECT_IDS.negate],
    note: 'An SVG transfer/matrix part; negate uses the one CSS filter function that already is exact.',
  },
  {
    family: 'temporal',
    adapter: 'none',
    shipped: [],
    note: 'Needs frame history: neither a one-frame CSS filter nor the CSS-baked export can carry echo or motion blur.',
  },
];

/** Escape through the house helper, so a data URL never carries a raw parenthesis or hash. */
function svgPart(
  id: string,
  inner: string,
  opts: { defs?: string; attrs?: string; filterAttrs?: string } = {},
): FxFilterPart {
  const defs = opts.defs ? `<defs>${opts.defs}</defs>` : '';
  const attrs = opts.attrs ? ` ${opts.attrs}` : '';
  const filterAttrs = opts.filterAttrs ?? "x='0' y='0' width='1' height='1'";
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'${attrs}>${defs}<filter id='${id}' ${filterAttrs} color-interpolation-filters='sRGB'>${inner}</filter></svg>`;
  return { name: 'url', args: `"data:image/svg+xml,${svgData(svg)}#${id}"` };
}

/** Filter ids are stable: a saved project's CSS names them, and the tests read them back. */
export const FAMILY_FILTER_IDS = {
  ripple: 'openfilm-fx-ripple',
  grain: 'openfilm-fx-grain',
  scanlines: 'openfilm-fx-scanlines',
  posterize: 'openfilm-fx-posterize',
  duotone: 'openfilm-fx-duotone',
  lightLeak: 'openfilm-fx-light-leak',
} as const;

const round = (n: number, digits = 3): number => Math.round(n * 10 ** digits) / 10 ** digits;

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
};

/** `#rrggbb` only: a gradient stop reads it as a colour, and anything else falls back to the default. */
const hexColor = (value: string, fallback: string): string =>
  /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;

/** A colour as three 0–1 channels. */
const channelsOf = (color: string): [number, number, number] => [
  parseInt(color.slice(1, 3), 16) / 255,
  parseInt(color.slice(3, 5), 16) / 255,
  parseInt(color.slice(5, 7), 16) / 255,
];

/**
 * Ripple: turbulence displaces the picture along the noise field. `wavelength` is the distance one wave crest is
 * separated from the next, converted to `baseFrequency`; the seed makes the pattern reproducible.
 */
export function ripplePart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const amount = clamp(numberParam(params, 'amount', 10), 0, 40, 10);
  if (amount <= 0) return null;
  const wavelength = clamp(numberParam(params, 'wavelength', 24), 4, 80, 24);
  const seed = Math.round(clamp(numberParam(params, 'seed', 7), 0, 99, 7));
  const frequency = round(1 / wavelength, 4);
  const inner = `<feTurbulence type='turbulence' baseFrequency='${frequency}' numOctaves='2' seed='${seed}' result='n'/>`
    + `<feDisplacementMap in='SourceGraphic' in2='n' scale='${round(amount, 2)}' xChannelSelector='R' yChannelSelector='G'/>`;
  return svgPart(FAMILY_FILTER_IDS.ripple, inner);
}

/**
 * Grain: seeded fractal noise, desaturated, clipped to the picture and overlaid. `size` is the grain's scale in
 * pixels; the frequency is its reciprocal, so a larger grain is a lower frequency.
 */
export function grainPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const amount = clamp(numberParam(params, 'amount', 35), 0, 100, 35);
  if (amount <= 0) return null;
  const size = clamp(numberParam(params, 'size', 1), 0.5, 4, 1);
  const seed = Math.round(clamp(numberParam(params, 'seed', 3), 0, 99, 3));
  const frequency = round(0.9 / size, 4);
  const inner = `<feTurbulence type='fractalNoise' baseFrequency='${frequency}' numOctaves='1' seed='${seed}' result='n'/>`
    + `<feColorMatrix in='n' type='saturate' values='0' result='m'/>`
    + `<feComponentTransfer in='m' result='a'><feFuncA type='linear' slope='${round(amount / 100, 3)}'/></feComponentTransfer>`
    + `<feComposite in='a' in2='SourceGraphic' operator='in' result='k'/>`
    + `<feBlend in='SourceGraphic' in2='k' mode='overlay'/>`;
  return svgPart(FAMILY_FILTER_IDS.grain, inner);
}

/**
 * Scanlines: a one-pixel line every `spacing` pixels, tiled across the picture and multiplied in. The filter document's
 * viewport is exactly one tile tall (or wide), which is what `feTile` repeats; the 300-pixel cross-axis is wide enough
 * for the tile to repeat without a seam on ordinary canvases.
 */
export function scanlinesPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const opacity = clamp(numberParam(params, 'opacity', 40), 0, 100, 40);
  if (opacity <= 0) return null;
  const spacing = Math.round(clamp(numberParam(params, 'spacing', 6), 2, 24, 6));
  const vertical = stringParam(params, 'direction', 'horizontal') === 'vertical';
  const line = vertical
    ? `<rect id='sl' width='1' height='100%' fill='#000000' fill-opacity='${round(opacity / 100, 3)}'/>`
    : `<rect id='sl' width='100%' height='1' fill='#000000' fill-opacity='${round(opacity / 100, 3)}'/>`;
  /* the explicit size is what keeps the one-line tile its own size; without it `feImage` stretches the image over the
     whole filter box and the line becomes a band */
  const imageSize = vertical ? `width='${spacing}' height='300'` : `width='300' height='${spacing}'`;
  const inner = `<feImage xlink:href='#sl' x='0' y='0' ${imageSize} result='i'/><feTile in='i' result='t'/>`
    + `<feComposite in='t' in2='SourceGraphic' operator='in' result='k'/>`
    + `<feBlend in='SourceGraphic' in2='k' mode='multiply'/>`;
  return svgPart(FAMILY_FILTER_IDS.scanlines, inner, {
    defs: line,
    attrs: vertical ? `width='${spacing}' height='300'` : `width='300' height='${spacing}'`,
  });
}

/** Posterize: each channel becomes one of `levels` even steps. */
export function posterizePart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const levels = Math.round(clamp(numberParam(params, 'levels', 6), 2, 32, 6));
  const table = Array.from({ length: levels }, (_, i) => round(i / (levels - 1), 4)).join(' ');
  const fn = (channel: 'R' | 'G' | 'B'): string => `<feFunc${channel} type='discrete' tableValues='${table}'/>`;
  return svgPart(FAMILY_FILTER_IDS.posterize, `<feComponentTransfer>${fn('R')}${fn('G')}${fn('B')}</feComponentTransfer>`);
}

/**
 * Duotone: the picture's luminance is read once, then each channel is one straight line between the shadow and the
 * highlight colour. `amount` mixes the result back over the original with one arithmetic composite, so 0 is the
 * untouched picture and 100 is the full mapping.
 */
export function duotonePart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const amount = clamp(numberParam(params, 'amount', 100), 0, 100, 100);
  if (amount <= 0) return null;
  const shadow = channelsOf(hexColor(stringParam(params, 'shadowColor', '#1b2a4a'), '#1b2a4a'));
  const highlight = channelsOf(hexColor(stringParam(params, 'highlightColor', '#f2c14e'), '#f2c14e'));
  const k = round(amount / 100, 3);
  const linear = (channel: 'R' | 'G' | 'B', index: 0 | 1 | 2): string => {
    const slope = highlight[index] - shadow[index];
    return `<feFunc${channel} type='linear' slope='${round(slope, 4)}' intercept='${round(shadow[index], 4)}'/>`;
  };
  const inner = `<feColorMatrix type='matrix' values='0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0 0 0 1 0' result='l'/>`
    + `<feComponentTransfer in='l' result='t'>${linear('R', 0)}${linear('G', 1)}${linear('B', 2)}</feComponentTransfer>`
    + `<feComposite in='t' in2='SourceGraphic' operator='arithmetic' k1='0' k2='${k}' k3='${round(1 - k, 3)}' k4='0'/>`;
  return svgPart(FAMILY_FILTER_IDS.duotone, inner);
}

/**
 * Light leak: a soft radial glow, drawn as SVG (a gradient is a paint, not a filter primitive, so it rides an `feImage`
 * element reference), clipped to the picture and screened back in. The filter is in object-bounding-box units, so the
 * glow fills any clip size instead of sitting in a fixed-size corner.
 */
export function lightLeakPart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const amount = clamp(numberParam(params, 'amount', 45), 0, 100, 45);
  if (amount <= 0) return null;
  const x = clamp(numberParam(params, 'x', 85), 0, 100, 85);
  const y = clamp(numberParam(params, 'y', 15), 0, 100, 15);
  const size = clamp(numberParam(params, 'size', 60), 10, 150, 60);
  const color = hexColor(stringParam(params, 'color', '#ff8a3d'), '#ff8a3d');
  const defs = `<radialGradient id='lg' cx='${round(x, 2)}%' cy='${round(y, 2)}%' r='${round(size, 2)}%'>`
    + `<stop offset='0' stop-color='${color}' stop-opacity='${round(amount / 100, 3)}'/>`
    + `<stop offset='1' stop-color='${color}' stop-opacity='0'/></radialGradient>`
    + `<rect id='lr' width='100%' height='100%' fill='url(#lg)'/>`;
  const inner = `<feImage xlink:href='#lr' x='0' y='0' width='1' height='1' preserveAspectRatio='none' result='i'/>`
    + `<feComposite in='i' in2='SourceGraphic' operator='in' result='k'/>`
    + `<feBlend in='SourceGraphic' in2='k' mode='screen'/>`;
  return svgPart(FAMILY_FILTER_IDS.lightLeak, inner, {
    defs,
    attrs: "width='300' height='150'",
    filterAttrs: "x='0' y='0' width='1' height='1' primitiveUnits='objectBoundingBox'",
  });
}

/** Negate: the one effect a CSS filter function already expresses exactly, so it writes no SVG. */
export function negatePart(params: Record<string, EffectParamValue>): FxFilterPart | null {
  const amount = clamp(numberParam(params, 'amount', 100), 0, 100, 100);
  if (amount <= 0) return null;
  return { name: 'invert', args: `${round(amount / 100, 3)}` };
}
