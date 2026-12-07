/**
 * M3-6: a creative look — vibrance, a faded matte and a shadow/highlight tint — as the plain numbers the preview and
 * the export plan both read.
 *
 * Everything here is arithmetic: no DOM, no registry, no document. The same functions feed the SVG filter the editor
 * previews and the ffmpeg capability string the export plan carries, so the two cannot drift into two different looks.
 *
 * Three honest approximations live here, and the card says so in every language:
 * - **Vibrance** is a plain saturation multiplier. A real vibrance weights each pixel by how saturated it already is
 *   and lifts the muted colours more than the loud ones; SVG has one cross-channel matrix and no per-pixel branch.
 * - **Fade** draws the picture towards mid grey, channel by channel. ffmpeg's `eq=contrast` is **not** that curve: it
 *   scales in the luma/chroma domain and carries the chroma along with it, so the two agree on greys only. Measured at
 *   `eq=contrast=0.5`: `C08040` is 160,128,96 in the preview but 187,122,57 under `eq`, and `FF0000` is 191,64,64 against
 *   255,25,25 — so the export plan's fade is an approximation of the preview's, not the same fade.
 * - The **tints** use the colour wheels' own zone weights (`(1-x)²` for the shadows, `x²` for the highlights) and the
 *   wheels' own gain; ffmpeg's `colorbalance` splits the picture its own way, so its reading is close, not identical.
 */
import {
  CURVE_SAMPLES, WHEEL_GAIN, clamp01, clampRange, hueTint, isIdentity, round, sampleInput, type RgbTables,
} from './color-tables.ts';

/** The neutral tint: mid grey, which tints nothing at all. */
export const LOOK_NEUTRAL_TINT = '#808080';

/** How far a full-strength tint may move one channel: the colour wheels' own gain. */
export const LOOK_TINT_GAIN = WHEEL_GAIN;

/** The parameters one creative look carries. */
export type LookParams = {
  /** 0…100: how much of the look is applied at all. 0 is the picture as it was. */
  strength: number;
  /** -100…100: vibrance. Positive lifts the muted colours, negative pulls the saturated ones down. */
  vibrance: number;
  /** 0…100: how far the picture is faded towards mid grey — a matte, washed print. */
  fade: number;
  /** The colour the shadows are tinted with; a neutral grey tints nothing. */
  shadowTint: string;
  /** The colour the highlights are tinted with; a neutral grey tints nothing. */
  highlightTint: string;
};

/** One tint colour, read as the wheel's hue and how strongly it tints. */
export type LookTint = { hue: number; amount: number };

/**
 * One `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` colour as three channels in 0…1; anything else reads as no colour.
 *
 * The alpha is read separately (`lookAlphaOf`), because a tint's opacity is how strongly it tints — not part of its
 * hue. A colour the picker wrote with an alpha therefore still tints, only weaker.
 */
export function parseLookColor(value: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}(?:[0-9a-f]{2})?)$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  const digits = match[1]!;
  const full = digits.length <= 4
    ? [...digits.slice(0, 3)].map((digit) => digit + digit).join('')
    : digits.slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  ];
}

/** Whether a string is a colour a tint can be: a hex colour, with or without an alpha. */
export function isLookColor(value: string): boolean {
  return parseLookColor(value) !== null;
}

/** The colour's own opacity: 1 when it has none. */
export function lookAlphaOf(value: string): number {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}([0-9a-f]{2})?)$/i.exec(String(value ?? '').trim());
  if (!match) return 1;
  const digits = match[1]!;
  if (digits.length === 8) return parseInt(digits.slice(6, 8), 16) / 255;
  if (digits.length === 4) return parseInt(digits[3]! + digits[3]!, 16) / 255;
  return 1;
}

/** The HSL hue (degrees, red at 0°) and saturation (0…1) of an RGB triple. */
export function lookHsl(rgb: readonly [number, number, number]): { hue: number; saturation: number } {
  const max = Math.max(rgb[0], rgb[1], rgb[2]);
  const min = Math.min(rgb[0], rgb[1], rgb[2]);
  const chroma = max - min;
  const lightness = (max + min) / 2;
  if (chroma < 1e-12) return { hue: 0, saturation: 0 };
  let hue = 0;
  if (max === rgb[0]) hue = ((rgb[1] - rgb[2]) / chroma) % 6;
  else if (max === rgb[1]) hue = (rgb[2] - rgb[0]) / chroma + 2;
  else hue = (rgb[0] - rgb[1]) / chroma + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  const span = 1 - Math.abs(2 * lightness - 1);
  const saturation = span < 1e-12 ? 1 : chroma / span;
  return { hue: round(hue, 4), saturation: round(clamp01(saturation), 6) };
}

/**
 * What a tint colour asks for: its hue, and how strongly it tints.
 *
 * The strength is the colour's own saturation times its own opacity: a neutral grey tints nothing, and a half
 * transparent blue tints half as much as an opaque one.
 */
export function lookTintOf(value: string): LookTint {
  const rgb = parseLookColor(value);
  if (!rgb) return { hue: 0, amount: 0 };
  const { hue, saturation } = lookHsl(rgb);
  return { hue, amount: round(saturation * lookAlphaOf(value), 6) };
}

/** How much of the look is applied at all: 0…1, and 0 means the picture is left alone. */
export function lookStrengthOf(params: LookParams): number {
  return clampRange(params.strength, 0, 100) / 100;
}

/**
 * The saturation the vibrance asks for: a plain multiplier around 1.
 *
 * This is an **approximation** of a real vibrance (see the module header). The export plan's `vibrance` filter is the
 * real thing — it is measured to lift the muted colours more than the loud ones — so the preview is the approximate
 * half of the pair, and the card says which is which.
 */
export function lookSaturation(params: LookParams): number {
  const k = lookStrengthOf(params);
  const vibrance = clampRange(params.vibrance, -100, 100) / 100;
  return round(clampRange(1 + vibrance * k, 0, 2), 6);
}

/**
 * The contrast the fade leaves behind: a matte print, drawn towards mid grey.
 *
 * The number is the one the export plan writes into `eq=contrast`, so the preview and the plan read the same dial — but
 * the two curves are **not** the same. `eq` scales in the luma/chroma domain and carries the chroma with it, so it
 * agrees with this per-channel curve on greys only (measured at `contrast=0.5`: `808080` is 128,128,128 in both, while
 * `C08040` is 160,128,96 here and 187,122,57 under `eq`). The plan's fade is therefore an approximation, not an
 * equivalent.
 */
export function lookContrast(params: LookParams): number {
  const k = lookStrengthOf(params);
  const fade = clampRange(params.fade, 0, 100) / 100;
  return round(1 - fade * k * 0.5, 6);
}

/** The per-channel shift the two tints ask for, in colorbalance's own -1…1 units. */
export function lookTintBalances(params: LookParams): {
  shadows: [number, number, number];
  highlights: [number, number, number];
} {
  const k = lookStrengthOf(params);
  const shadow = lookTintOf(params.shadowTint);
  const highlight = lookTintOf(params.highlightTint);
  const shadowDirection = hueTint(shadow.hue);
  const highlightDirection = hueTint(highlight.hue);
  const channel = (direction: readonly [number, number, number], amount: number, c: 0 | 1 | 2): number =>
    /* `+ 0` turns a negative zero into a positive one, so a neutral tint reads 0 and never -0 in the export string */
    round(clampRange(direction[c] * amount * LOOK_TINT_GAIN * k, -1, 1), 6) + 0;
  return {
    shadows: [
      channel(shadowDirection, shadow.amount, 0),
      channel(shadowDirection, shadow.amount, 1),
      channel(shadowDirection, shadow.amount, 2),
    ],
    highlights: [
      channel(highlightDirection, highlight.amount, 0),
      channel(highlightDirection, highlight.amount, 1),
      channel(highlightDirection, highlight.amount, 2),
    ],
  };
}

/**
 * The look as one table per channel: the fade first, then the two tints.
 *
 * The fade is `out = (x - 0.5) * contrast + 0.5` — the blacks rise towards mid grey and the whites sink towards it,
 * which is what a faded print looks like. The tints are then added with the colour wheels' own zone weights: `(1-x)²`
 * for the shadows and `x²` for the highlights, so the two zones never fight over the same tone.
 */
export function lookTables(params: LookParams): RgbTables {
  const k = lookStrengthOf(params);
  const contrast = lookContrast(params);
  const shadow = lookTintOf(params.shadowTint);
  const highlight = lookTintOf(params.highlightTint);
  const shadowDirection = hueTint(shadow.hue);
  const highlightDirection = hueTint(highlight.hue);
  const channel = (c: 0 | 1 | 2): number[] => Array.from({ length: CURVE_SAMPLES }, (_, i) => {
    const x = sampleInput(i);
    const faded = (x - 0.5) * contrast + 0.5;
    const tint = shadow.amount * shadowDirection[c] * (1 - x) ** 2
      + highlight.amount * highlightDirection[c] * x ** 2;
    return round(clamp01(faded + LOOK_TINT_GAIN * k * tint));
  });
  return { r: channel(0), g: channel(1), b: channel(2) };
}

/**
 * Whether the look changes nothing at all.
 *
 * A strength of 0 is the picture as it was — not a filter that happens to do nothing — and an untouched card must not
 * add a filter at all (and must not cost a pixel of work when the frames are exported).
 */
export function lookIsNeutral(params: LookParams): boolean {
  if (lookStrengthOf(params) <= 0) return true;
  if (Math.abs(lookSaturation(params) - 1) > 1e-4) return false;
  const tables = lookTables(params);
  return isIdentity(tables.r) && isIdentity(tables.g) && isIdentity(tables.b);
}
