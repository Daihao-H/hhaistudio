/**
 * M3-7: the parametric vignette.
 *
 * The card is the old `perspective.vignette` with more parameters, not a new effect: `amount` still says how dark the
 * edges get, and five new ones say *where* that darkness sits and how it falls off — `centerX`/`centerY` (the centre
 * in percent of the frame), `roundness` (the ellipse's width), `feather` (how soft the falloff is) and
 * `centerHighlight` (a glow in the middle).
 *
 * ## Two channels, and why
 *
 * A clip's element **is** the media element (`<img>`/`<video>`/`<iframe>`, `object-fit: contain`), and a replaced
 * element paints its own content over its background: measured in Chromium, neither `box-shadow: inset` nor
 * `background-image` shows on it (a `<div>` control shows both). The only channel that paints on a media element is
 * `filter: url("data:image/svg+xml,…#id")` — the filter-part mechanism this repo already uses for the grading cards
 * (M3-1…M3-6). The parametric ramp therefore rides that channel, as an SVG filter whose `feImage` pulls in the ramp.
 *
 * That has one consequence for the old cards: a project that still carries **only** `amount` keeps the old inset
 * shadow, byte for byte, so a migrated project renders exactly as it did (TR-M3-7.1). The ramp takes over as soon as one
 * of the five new parameters moves. The old shadow is also the only channel CSS can interpolate, which is why `amount`
 * stays animatable and the five new ones do not.
 *
 * ## The ramp
 *
 * The ramp is a nested SVG document: a radial gradient (dark at the rim, transparent at the centre) plus an optional
 * white glow, drawn in a square of its own and stretched into the clip's box by `preserveAspectRatio='none'`. The
 * nested document is percent-encoded once (so it survives the outer document's decoding) and the outer document is
 * escaped once by the house rule (`color-filter.ts`'s `svgData`), so the whole filter string carries no `(` or `)` for
 * `clip-look.ts`'s balanced splitter to mistake for a CSS call.
 */
import { EFFECT_IDS, defaultOf } from './defaults.ts';
import { svgData } from './color-filter.ts';
import type { EffectParamValue, FxFilterPart } from './model.ts';

/** The inline SVG filter the parametric vignette rides on. */
export const FX_VIGNETTE_ID = 'openfilm-fx-vignette';

/** The ramp is drawn in a square of its own and stretched into the clip's box. */
const RAMP_SIZE = 256;

/** The vignette's own parameters: the amount plus the five that place and shape the falloff. */
export type VignetteParams = {
  amount: number;
  centerX: number;
  centerY: number;
  roundness: number;
  feather: number;
  centerHighlight: number;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** A number for the CSS/SVG, with the trailing zeros trimmed (no `1.500000`). */
const num = (value: number): string => {
  const rounded = Math.round(value * 10000) / 10000;
  return String(rounded);
};

/** The registered default of one vignette parameter. */
const def = (key: string): number => {
  const value = defaultOf(EFFECT_IDS.vignette, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

/** The vignette's parameters as they are read from the document, clamped to the registered range. */
export function vignetteParamsOf(params: Record<string, EffectParamValue>): VignetteParams {
  const read = (key: string): number => {
    const value = params[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : def(key);
  };
  return {
    amount: clamp(read('amount'), 0, 100),
    centerX: clamp(read('centerX'), 0, 100),
    centerY: clamp(read('centerY'), 0, 100),
    roundness: clamp(read('roundness'), 0, 100),
    feather: clamp(read('feather'), 0, 100),
    centerHighlight: clamp(read('centerHighlight'), 0, 100),
  };
}

/**
 * Whether this card is still the legacy one: every new parameter at its registered default. A project written before
 * M3-7 carries only `amount`, so it reads as legacy and renders exactly as it did — the migration changes no pixel.
 */
export function isLegacyVignette(params: VignetteParams): boolean {
  return params.centerX === def('centerX')
    && params.centerY === def('centerY')
    && params.roundness === def('roundness')
    && params.feather === def('feather')
    && params.centerHighlight === def('centerHighlight');
}

/**
 * The legacy vignette as one inset shadow — the shape E-16 wrote, unchanged, so an older project's CSS is byte for byte
 * the CSS it had before M3-7.
 */
export function vignetteShadowCss(amount: number): string {
  const a = Math.max(0, Math.min(100, Number.isFinite(amount) ? amount : 0));
  const blur = Math.round(20 + a * 1.2);
  const spread = Math.round(a * 0.5);
  return `inset 0px 0px ${blur}px ${spread}px #000000`;
}

/**
 * The ellipse's width, as a factor of the frame's own inscribed ellipse: 50 % (the default) is the classic ellipse
 * inscribed in the frame, higher widens it, lower narrows it. The factor is clamped so the ramp never degenerates.
 */
export const roundnessFactor = (roundness: number): number => clamp(roundness / 50, 0.1, 2);

/** The feather's two stops: the transparent plateau's end, and the point where the falloff reaches full darkness. */
export const featherStops = (feather: number): readonly [number, number] => {
  const f = clamp(feather, 0, 100) / 100;
  const from = 0.3 * (1 - f);
  return [from, from + (1 - from) * (0.12 + 0.88 * f)];
};

/**
 * The ramp document: the dark falloff and the centre glow, both centred where the card says.
 *
 * `gradientUnits="userSpaceOnUse"` keeps the geometry in the ramp's own square, so the numbers below are plain
 * fractions of the ramp's size; `preserveAspectRatio="none"` on the outer `feImage` then stretches the square into
 * the clip's box, which is what makes the falloff an ellipse that follows the frame.
 */
function rampSvg(params: VignetteParams): string {
  const cx = (params.centerX / 100) * RAMP_SIZE;
  const cy = (params.centerY / 100) * RAMP_SIZE;
  const r = RAMP_SIZE / 2;
  const k = roundnessFactor(params.roundness);
  const shape = `translate(${num(cx)} ${num(cy)}) scale(${num(k)} 1) translate(${num(-cx)} ${num(-cy)})`;
  const [from, to] = featherStops(params.feather);
  const dark = params.amount / 100;
  const glow = params.centerHighlight / 100;
  const stops = `<stop offset="${num(from)}" stop-color="#000000" stop-opacity="0"/>`
    + `<stop offset="${num(to)}" stop-color="#000000" stop-opacity="${num(dark)}"/>`;
  const highlight = glow > 0
    ? `<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${num(r * 0.4)}" gradientTransform="${shape}">`
      + `<stop offset="0" stop-color="#ffffff" stop-opacity="${num(glow)}"/>`
      + `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>`
    : '';
  const highlightRect = glow > 0 ? `<rect x="0" y="0" width="${RAMP_SIZE}" height="${RAMP_SIZE}" fill="url(#g)"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RAMP_SIZE}" height="${RAMP_SIZE}" viewBox="0 0 ${RAMP_SIZE} ${RAMP_SIZE}">`
    + `<defs><radialGradient id="v" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" gradientTransform="${shape}">${stops}</radialGradient>${highlight}</defs>`
    + `<rect x="0" y="0" width="${RAMP_SIZE}" height="${RAMP_SIZE}" fill="url(#v)"/>`
    + highlightRect
    + `</svg>`;
}

/**
 * A nested document as a data URL: every character outside the unreserved set is percent-encoded, so the nested URL
 * survives the outer document's own decoding unchanged — and holds no quote that could end the outer attribute.
 */
const nestedDataUrl = (svg: string): string => {
  const encoded = Array.from(svg)
    .map((ch) => (/[A-Za-z0-9\-_.~]/.test(ch)
      ? ch
      : Array.from(new TextEncoder().encode(ch))
        .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
        .join('')))
    .join('');
  return `data:image/svg+xml,${encoded}`;
};

/**
 * The parametric vignette as one filter part: the ramp is pulled in by `feImage` and laid over the picture.
 *
 * `feImage` takes the ramp's own geometry — the extra `primitiveUnits`/`preserveAspectRatio` combination makes
 * Chromium drop the whole filter (measured), so only `preserveAspectRatio='none'` is written, which is what stretches
 * the ramp into the clip's box.
 */
export function vignettePart(params: VignetteParams): FxFilterPart | null {
  if (params.amount <= 0 && params.centerHighlight <= 0) return null;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'>`
    + `<filter id='${FX_VIGNETTE_ID}' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB'>`
    + `<feImage xlink:href='${nestedDataUrl(rampSvg(params))}' preserveAspectRatio='none' result='ramp'/>`
    + `<feComposite in='ramp' in2='SourceGraphic' operator='over'/>`
    + `</filter></svg>`;
  return { name: 'url', args: `"data:image/svg+xml,${svgData(svg)}#${FX_VIGNETTE_ID}"` };
}
