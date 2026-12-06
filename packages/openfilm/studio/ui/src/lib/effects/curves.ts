/**
 * M3-3: RGB primary and per-channel grading curves.
 *
 * One curve is a small list of points in the unit square, encoded in a string parameter with ffmpeg's own point
 * syntax `x0/y0 x1/y1 …` (space separated) so a plan string can be read back without a second notation. Everything
 * here is pure arithmetic: decoding, normalising, a monotone cubic interpolation, and the 17-point tables the browser's
 * `feComponentTransfer` reads. The editor previews these tables and the export bakes the very same CSS (E-10b), so there
 * is no second, subtly different implementation to keep in step.
 *
 * The interpolation is Fritsch–Carlson PCHIP, the same family as ffmpeg's `curves=interp=pchip`: it is shape-preserving,
 * so a non-decreasing set of control points yields a non-decreasing curve with no overshoot. The preview samples it into
 * `CURVE_SAMPLES` points (a piecewise-linear approximation of the smooth curve); the note in the UI says so.
 */
import { clampRange, CURVE_SAMPLES, round, sampleInput, type RgbTables } from './color-tables.ts';

/** One control point in the unit square. */
export type CurvePoint = { x: number; y: number };

/** A curve's points, in strictly increasing x order after normalisation. */
export type CurvePoints = readonly CurvePoint[];

/** The curve that changes nothing: a straight diagonal. */
export const IDENTITY_CURVE: CurvePoints = [{ x: 0, y: 0 }, { x: 1, y: 1 }];

const EPS = 1e-9;

/** Whether a curve maps every input onto itself (within rounding tolerance). */
export function isIdentityCurve(points: CurvePoints): boolean {
  return points.every((point) => Math.abs(point.x - point.y) < EPS);
}

/**
 * Encode points as `x0/y0 x1/y1 …`. Four decimals are plenty for a curve a person drags on a small square, and keep the
 * document string short. An empty list encodes to the empty string, the registered default.
 */
export function encodeCurve(points: CurvePoints): string {
  return points.map((point) => `${round(clampRange(point.x, 0, 1), 4)}/${round(clampRange(point.y, 0, 1), 4)}`).join(' ');
}

/**
 * Read the point syntax. Null for anything malformed: an empty string, a token without `/`, an odd number of values, a
 * non-number, or a value outside the unit square. The empty string is a legitimate "none" and decodes to null, which
 * callers read as the identity (the same convention `decodeLut` uses for an absent import).
 */
export function decodeCurve(value: string): CurvePoint[] | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  const tokens = text.split(/\s+/);
  const points: CurvePoint[] = [];
  for (const token of tokens) {
    const cut = token.indexOf('/');
    if (cut <= 0 || cut !== token.lastIndexOf('/')) return null;
    const x = Number(token.slice(0, cut));
    const y = Number(token.slice(cut + 1));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    points.push({ x, y });
  }
  return points.length ? points : null;
}

/**
 * Make a hand-edited or older curve safe to evaluate and to hand to ffmpeg: clamp x and y into [0,1], sort by x, keep
 * only strictly increasing x (the last point at a duplicate x wins), force y non-decreasing, and make sure the two
 * endpoints (0,0) and (1,1) are present. A curve that comes back from this is always valid for `curves=interp=pchip`,
 * which rejects duplicate or decreasing x and any coordinate outside [0,1].
 */
export function normalizeCurve(points: CurvePoints): CurvePoint[] {
  const clamped = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: clampRange(point.x, 0, 1), y: clampRange(point.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);
  /* keep the last sample at each x: a drag that lands on a neighbour keeps the newest y */
  const unique: CurvePoint[] = [];
  for (const point of clamped) {
    if (unique.length && Math.abs(unique[unique.length - 1]!.x - point.x) < EPS) unique[unique.length - 1] = point;
    else unique.push(point);
  }
  /* the UI clamps y while dragging; normalising again here also repairs a hand-edited document */
  for (let i = 1; i < unique.length; i += 1) {
    if (unique[i]!.y < unique[i - 1]!.y) unique[i] = { x: unique[i]!.x, y: unique[i - 1]!.y };
  }
  if (!unique.length || unique[0]!.x > EPS) unique.unshift({ x: 0, y: 0 });
  else unique[0] = { x: 0, y: 0 };
  if (unique[unique.length - 1]!.x < 1 - EPS) unique.push({ x: 1, y: 1 });
  else unique[unique.length - 1] = { x: 1, y: 1 };
  /* forcing the endpoints can break monotonicity in the last segment; repair once more from the left */
  for (let i = 1; i < unique.length; i += 1) {
    if (unique[i]!.y < unique[i - 1]!.y) unique[i] = { x: unique[i]!.x, y: unique[i - 1]!.y };
  }
  return unique;
}

/** Secant slopes between consecutive points; non-negative for a monotone curve. */
function slopes(points: CurvePoint[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const dx = points[i + 1]!.x - points[i]!.x;
    out.push(dx > EPS ? (points[i + 1]!.y - points[i]!.y) / dx : 0);
  }
  return out;
}

/** Fritsch–Carlson tangents: a weighted harmonic mean of the two adjacent secants, or 0 at a sign change. */
function tangents(points: CurvePoint[]): number[] {
  const delta = slopes(points);
  const n = points.length;
  if (n <= 1) return [0];
  const m = new Array<number>(n).fill(0);
  m[0] = delta[0] ?? 0;
  m[n - 1] = delta[n - 2] ?? 0;
  for (let i = 1; i + 1 < n; i += 1) {
    const left = delta[i - 1]!;
    const right = delta[i]!;
    if (left <= 0 || right <= 0) { m[i] = 0; continue; }
    const hLeft = points[i]!.x - points[i - 1]!.x;
    const hRight = points[i + 1]!.x - points[i]!.x;
    const w1 = 2 * hRight + hLeft;
    const w2 = hRight + 2 * hLeft;
    m[i] = (w1 + w2) / (w1 / left + w2 / right);
  }
  return m;
}

/**
 * Evaluate a normalised curve at `x` with a shape-preserving cubic. The result is clamped to the two endpoint values of
 * the segment it falls in, which is what guarantees no overshoot even where a tangent had to be zeroed at a flat step.
 */
export function monotoneAt(points: CurvePoints, x: number): number {
  const curve = points.length >= 2 ? [...points] : [...IDENTITY_CURVE];
  const at = clampRange(x, 0, 1);
  const m = tangents(curve);
  let i = 0;
  while (i + 2 < curve.length && curve[i + 1]!.x < at) i += 1;
  const a = curve[i]!;
  const b = curve[i + 1] ?? IDENTITY_CURVE[1]!;
  const h = Math.max(EPS, b.x - a.x);
  const t = clampRange((at - a.x) / h, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  const value = h00 * a.y + h10 * h * m[i]! + h01 * b.y + h11 * h * m[i + 1]!;
  return clampRange(value, Math.min(a.y, b.y), Math.max(a.y, b.y));
}

/** Sample a curve into `samples` table values at evenly spaced inputs. */
export function curveTable(points: CurvePoints, samples = CURVE_SAMPLES): number[] {
  const curve = points.length >= 2 ? [...points] : [...IDENTITY_CURVE];
  return Array.from({ length: samples }, (_, i) => round(clampRange(monotoneAt(curve, sampleInput(i, samples)), 0, 1)));
}

/**
 * The four curves as RGB tables. Channels are applied first and the master last — `out = master(channel(x))` — which is
 * the order ffmpeg's `curves` filter uses. An absent or malformed curve reads as the identity, so an older project (or a
 * card with only a master curve) is graded exactly as its points say and nothing else.
 */
export function curvesTables(params: Record<string, string | undefined>): RgbTables {
  const decode = (key: string) => {
    const raw = params[key];
    if (typeof raw !== 'string' || !raw.trim()) return [...IDENTITY_CURVE];
    return normalizeCurve(decodeCurve(raw) ?? [...IDENTITY_CURVE]);
  };
  const master = decode('master');
  const channelOf = (key: string): number[] => {
    const channel = decode(key);
    return Array.from({ length: CURVE_SAMPLES }, (_, i) => {
      const x = sampleInput(i);
      const shaped = monotoneAt(channel, x);
      return round(clampRange(monotoneAt(master, shaped), 0, 1));
    });
  };
  return { r: channelOf('red'), g: channelOf('green'), b: channelOf('blue') };
}
