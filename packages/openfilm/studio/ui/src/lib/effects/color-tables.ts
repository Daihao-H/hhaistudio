/**
 * Grading curves, as the numbers an SVG `feComponentTransfer` needs.
 *
 * Everything here is pure arithmetic: a colour wheel and a primary correction both end up as one table per channel,
 * sampled at `CURVE_SAMPLES` evenly spaced inputs. The same tables feed the editor preview and the exported frames
 * (the renderer bakes the preview's own CSS), so there is no second, subtly different implementation to keep in step.
 */

/** Curve resolution: the same 17 points grade.ts writes for a library filter's tone curve. */
export const CURVE_SAMPLES = 17;

/** One table per output channel, each holding `CURVE_SAMPLES` outputs over 0–1 inputs. */
export type RgbTables = { r: number[]; g: number[]; b: number[] };

/**
 * The three wheels, each a hue (degrees) and how strongly it tints its zone. M3-2 adds one luma offset per zone; older
 * projects omit them and read the neutral 0.
 */
export type WheelParams = {
  shadowHue: number; shadowAmount: number;
  midHue: number; midAmount: number;
  highHue: number; highAmount: number;
  shadowLuma?: number; midLuma?: number; highLuma?: number;
};

/**
 * The primary correction's per-channel parameters (saturation is a matrix, not a table).
 * M3-1 adds input black/white points and a two-sided tone split; older projects omit them and read the neutral values.
 */
export type PrimaryParams = {
  temperature: number; tint: number; exposure: number; contrast: number;
  blackPoint?: number; whitePoint?: number; highlight?: number; shadow?: number;
};

/** A normalised input range: the same black and white are written to every channel. */
export type ColorPoints = { black: number; white: number };

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export const clampRange = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

/** Four decimals at most: an SVG argument, not a float's full expansion. */
export const round = (v: number, digits = 4): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/**
 * M3-1: keep a usable input range even when a hand-edited document writes a white below its black. The black is
 * bounded to 0…0.9, the white to 0.1…1, and the white is pushed at least 0.01 above the black. The same pair feeds the
 * preview table and the ffmpeg capability string, so neither can invent a different number.
 */
export function colorPointsOf(blackPoint: number, whitePoint: number): ColorPoints {
  const black = clampRange(blackPoint, 0, 0.9);
  const wanted = clampRange(whitePoint, 0.1, 1);
  const white = Math.min(1, Math.max(wanted, black + 0.01));
  return { black: round(black), white: round(white) };
}

/** The input of sample `i`, 0 at the first point and 1 at the last. */
export const sampleInput = (i: number, samples = CURVE_SAMPLES): number => i / (samples - 1);

/** A table that changes nothing: 0…1 over 0…1. */
export function identityTable(samples = CURVE_SAMPLES): number[] {
  return Array.from({ length: samples }, (_, i) => round(sampleInput(i, samples)));
}

/** Whether a table is the identity (within a rounding tolerance). */
export function isIdentity(table: readonly number[]): boolean {
  const last = Math.max(1, table.length - 1);
  return table.every((value, i) => Math.abs(value - i / last) < 1e-4);
}

/** Mix two tables of the same length; `k` is how far towards `to`. */
export function lerpTables(from: readonly number[], to: readonly number[], k: number): number[] {
  return from.map((value, i) => round(value + ((to[i] ?? value) - value) * k));
}

/** A table as the `tableValues` attribute ffmpeg-agnostic SVG expects (space separated). */
export function tableAttr(table: readonly number[]): string {
  return table.map((value) => String(round(value))).join(' ');
}

/**
 * The RGB direction of a hue: HSL(hue, 1, 0.5) less 0.5 per channel, so a neutral pixel moved along it takes the
 * wheel's colour. Red is `[0.5, -0.5, -0.5]`, and every component stays in -0.5…0.5.
 */
export function hueTint(hue: number): [number, number, number] {
  const degrees = ((Number.isFinite(hue) ? hue : 0) % 360 + 360) % 360;
  const sector = Math.floor(degrees / 60) % 6;
  const rise = degrees / 60 - Math.floor(degrees / 60);
  const fall = 1 - rise;
  const rgb: [number, number, number] = [0, 0, 0];
  switch (sector) {
    case 0: rgb[0] = 1; rgb[1] = rise; break;
    case 1: rgb[0] = fall; rgb[1] = 1; break;
    case 2: rgb[1] = 1; rgb[2] = rise; break;
    case 3: rgb[1] = fall; rgb[2] = 1; break;
    case 4: rgb[0] = rise; rgb[2] = 1; break;
    default: rgb[0] = 1; rgb[2] = fall;
  }
  return [rgb[0] - 0.5, rgb[1] - 0.5, rgb[2] - 0.5];
}

/** How far a full-strength wheel may move a channel: half of the direction's own range. */
export const WHEEL_GAIN = 0.5;

/**
 * M3-2: how far a full-strength luma may lift or sink its zone. The same weight as the tint (so the three zones still
 * sum to 1 and a neutral grade stays the identity), but the offset is the same on every channel: it is brightness, not
 * colour. A luma of 0 adds nothing at all.
 */
const LUMA_GAIN = 0.5;

/** A point on a colour wheel: x right, y down, both bounded to the unit circle. */
export type HuePadPoint = { x: number; y: number };

/** The two parameters one wheel position controls. */
export type HuePadValue = { hue: number; amount: number };

/** Convert a wheel position to hue degrees and strength percent; the centre is neutral. */
export function huePadValue(x: number, y: number): HuePadValue {
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  const radius = Math.hypot(px, py);
  if (radius < 1e-9) return { hue: 0, amount: 0 };
  const scale = Math.min(1, radius) / radius;
  const hue = ((Math.atan2(-py * scale, px * scale) * 180 / Math.PI) + 360) % 360;
  return { hue: round(hue, 1), amount: round(Math.min(1, radius) * 100, 1) };
}

/** Place a hue and strength on the wheel, wrapping hue and clamping strength to its rim. */
export function huePadPoint(hue: number, amount: number): HuePadPoint {
  const degrees = ((Number.isFinite(hue) ? hue : 0) % 360 + 360) % 360;
  const radius = clampRange(amount, 0, 100) / 100;
  const radians = degrees * Math.PI / 180;
  return { x: round(Math.cos(radians) * radius), y: round(-Math.sin(radians) * radius) };
}

/**
 * Three wheels as per-channel tables. Each zone's weight is a bell over the input — `(1-x)²` for shadows,
 * `4x(1-x)` for midtones and `x²` for highlights — and the three weights sum to 1, so a neutral grade is the identity.
 * A wheel is expressed by its hue and strength; the editor's two-dimensional pad converts its position to this pair.
 *
 * M3-2 adds a luma offset per zone: it moves every channel by the same amount (brightness, not colour) and is clamped
 * to its own -1…1 reading before the shared weights apply, so it cannot break the sum-to-one property.
 */
export function wheelTables(params: WheelParams): RgbTables {
  const zones = [
    { direction: hueTint(params.shadowHue), strength: clampRange(params.shadowAmount, 0, 100) / 100, luma: clampRange(params.shadowLuma ?? 0, -100, 100) / 100, weight: (x: number) => (1 - x) ** 2 },
    { direction: hueTint(params.midHue), strength: clampRange(params.midAmount, 0, 100) / 100, luma: clampRange(params.midLuma ?? 0, -100, 100) / 100, weight: (x: number) => 4 * x * (1 - x) },
    { direction: hueTint(params.highHue), strength: clampRange(params.highAmount, 0, 100) / 100, luma: clampRange(params.highLuma ?? 0, -100, 100) / 100, weight: (x: number) => x ** 2 },
  ];
  const channel = (c: 0 | 1 | 2): number[] => Array.from({ length: CURVE_SAMPLES }, (_, i) => {
    const x = sampleInput(i);
    let out = x;
    for (const zone of zones) out += zone.strength * WHEEL_GAIN * zone.direction[c] * zone.weight(x);
    /* M3-2: the luma is the same on every channel, so it is added after the per-channel tint */
    for (const zone of zones) out += zone.luma * LUMA_GAIN * zone.weight(x);
    return round(clamp01(out));
  });
  return { r: channel(0), g: channel(1), b: channel(2) };
}

/**
 * The primary correction as per-channel tables: exposure is a gain, temperature/tint are channel gains, and contrast
 * pivots the result around mid grey. M3-1 first remaps the input by black/white point, then applies a two-sided tone
 * split (highlights use an x² zone, shadows a (1−x)² zone) before those channel gains. Saturation is cross-channel, so
 * it stays a `feColorMatrix` (`primarySaturation`). With 0/1 and 0/0 the new terms are exactly the identity.
 */
export function primaryTables(params: PrimaryParams): RgbTables {
  const temperature = clampRange(params.temperature, -100, 100) / 100;
  const tint = clampRange(params.tint, -100, 100) / 100;
  const gain = 2 ** clampRange(params.exposure, -3, 3);
  const contrast = 1 + clampRange(params.contrast, -100, 100) / 100;
  const { black, white } = colorPointsOf(params.blackPoint ?? 0, params.whitePoint ?? 1);
  const highlight = clampRange(params.highlight ?? 0, -100, 100) / 100;
  const shadow = clampRange(params.shadow ?? 0, -100, 100) / 100;
  const gains: [number, number, number] = [
    gain * (1 + 0.25 * temperature) * (1 + 0.1 * tint),
    gain * (1 - 0.2 * tint),
    gain * (1 - 0.25 * temperature) * (1 + 0.1 * tint),
  ];
  const channel = (channelGain: number): number[] => Array.from({ length: CURVE_SAMPLES }, (_, i) => {
    const x = sampleInput(i);
    const levelled = clamp01((x - black) / (white - black));
    const shaped = clamp01(levelled
      + highlight * 0.25 * levelled * levelled
      + shadow * 0.25 * (1 - levelled) * (1 - levelled));
    return round(clamp01((shaped * channelGain - 0.5) * contrast + 0.5));
  });
  return { r: channel(gains[0]), g: channel(gains[1]), b: channel(gains[2]) };
}

/** The saturation multiplier a `feColorMatrix type='saturate'` takes: 0…2, 1 as the picture is. */
export function primarySaturation(params: { saturation: number }): number {
  return round(clampRange(1 + clampRange(params.saturation, -100, 100) / 100, 0, 2));
}
