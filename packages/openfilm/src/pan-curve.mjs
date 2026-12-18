// A clip's own pan through its source: keyframes in −1…1, so a sound can travel from one side to the other inside a
// single clip (FL Studio's "pan automation"). Preview, playback and export all read one curve from this file
// (`panAt`), and the mix builds its ffmpeg stage from the same points (`panCurveFilter`), so what is heard is what is
// written.
//
// Points are `{ at, value, interp? }`: `at` is a second of the clip's source, counted from its source start (the same
// origin as `volumeCurve` and `speedCurve`), `value` its pan there (−1 hard left, 0 centre, 1 hard right). Between
// points the pan is a straight line in that unit; outside them it holds the first or last point's value. A point may
// also say `interp: 'hold'` (a step: the pan stays until the next point, then jumps), or `easeIn` / `easeOut` /
// `easeInOut` for a quadratic approach. The rule describes the segment leaving that point, exactly as a volume curve's
// does — this is the same vocabulary, read at the same clock.
//
// A curve replaces the clip's constant `panner.balance` (leaving it as the base a deleted curve falls back to), and it
// speaks the panner's `pan` mode: equal power, cos/sin of (pan + 1)·π/4, one gain per side — the player's numbers
// (studio/ui/src/editor/player.ts `sideGainsOf`), so an export sounds as the preview does.
import { easeFraction } from './volume-curve.mjs';

/** The most points a curve may hold, as a volume curve's. */
export const PAN_CURVE_POINTS = 128;
/** The pan range: hard left to hard right. */
export const PAN_MIN = -1;
export const PAN_MAX = 1;
/** How a pan point's segment travels to the next one: the volume curve's whole vocabulary. */
export const PAN_INTERPS = /** @type {const} */ (['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut']);

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** Seconds, to the millisecond (as every time in a film is kept). */
const toMs = (s) => Math.round(s * 1000) / 1000 || 0;

/**
 * A pan curve as a film may write it, checked; null when it is not one (with why, in `problems`). Every message names
 * the point it is about (`panCurve[3].at`), so a person or an agent can go to it.
 * @param {unknown} value
 * @param {string} where
 * @param {string[]} problems
 * @param {number | undefined} sourceLength the clip's source seconds, when its trim says them
 * @returns {{ at: number, value: number, interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[] | null}
 */
export function checkPanCurve(value, where, problems, sourceLength) {
  if (!Array.isArray(value) || value.length < 2 || value.length > PAN_CURVE_POINTS) {
    problems.push(`${where}panCurve has to be a list of at least 2 points, at most ${PAN_CURVE_POINTS}.`);
    return null;
  }
  const before = problems.length;
  /** @type {{ at: number, value: number, interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} */
  const points = [];
  let previous = -1;
  let valid = true;
  for (const [index, raw] of value.entries()) {
    const at = `${where}panCurve[${index}] `;
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)
      || Object.keys(raw).some((key) => key !== 'at' && key !== 'value' && key !== 'interp')) {
      problems.push(`${at}takes at, value and interp only.`);
      valid = false;
      continue;
    }
    const row = /** @type {{ at?: unknown, value?: unknown, interp?: unknown }} */ (raw);
    if (row.interp != null && !PAN_INTERPS.includes(/** @type {typeof PAN_INTERPS[number]} */ (row.interp))) {
      problems.push(`${at}interp has to be one of ${PAN_INTERPS.map((v) => `"${v}"`).join(', ')}.`);
      valid = false;
    }
    if (!isFiniteNumber(row.at) || row.at < 0) {
      problems.push(`${at}at has to be seconds from the source start, 0 or more.`);
      valid = false;
    } else if (toMs(row.at) <= previous) {
      problems.push(`${at}at values have to be strictly increasing.`);
      valid = false;
    }
    if (!isFiniteNumber(row.value) || row.value < PAN_MIN || row.value > PAN_MAX) {
      problems.push(`${at}value has to be a number from ${PAN_MIN} (left) to ${PAN_MAX} (right).`);
      valid = false;
    }
    if (isFiniteNumber(row.at)) previous = Math.max(previous, toMs(row.at));
    /* only a non-default rule is written: `linear` is the default, and an old film gains no new bytes on a round trip */
    points.push({
      at: isFiniteNumber(row.at) ? toMs(row.at) : NaN,
      value: isFiniteNumber(row.value) ? row.value : NaN,
      ...(row.interp != null && row.interp !== 'linear' ? { interp: /** @type {'hold' | 'easeIn' | 'easeOut' | 'easeInOut'} */ (row.interp) } : {}),
    });
  }
  if (!valid) return null;
  if (points[0].at !== 0) problems.push(`${where}panCurve first point has to be at 0.`);
  if (sourceLength != null && points.at(-1).at >= sourceLength) {
    problems.push(`${where}panCurve last point has to be before the clip's source end (${toMs(sourceLength)} s).`);
  }
  return problems.length === before ? points : null;
}

/**
 * The pan a curve asks for at a second of its source. Between two points it is a straight line, except where the
 * earlier point says `interp: 'hold'` (a step to the next point's value) or an ease; before the first and after the last
 * it holds that point's value. A curve of one point is that pan throughout.
 * @param {{ at: number, value: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} curve
 * @param {number} sourceTime
 * @returns {number}
 */
export function panAt(curve, sourceTime) {
  const t = isFiniteNumber(sourceTime) ? sourceTime : 0;
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (t <= first.at) return first.value;
  if (t >= last.at) return last.value;
  for (let i = 1; i < curve.length; i += 1) {
    const a = curve[i - 1];
    const b = curve[i];
    if (t <= b.at) {
      if (a.interp === 'hold') return t < b.at ? a.value : b.value;
      const span = b.at - a.at;
      const u = span > 0 ? (t - a.at) / span : 0;
      return a.value + (b.value - a.value) * easeFraction(a.interp, u);
    }
  }
  return last.value;
}

/**
 * The part of a curve inside source window `[from, to)`, rebased to start at 0 — what a split or a trim keeps, read
 * exactly as `volumeCurveWindow` reads a gain curve (the same boundary points, the same thinning at the limit).
 * Null when the window cannot name a legal curve (one millisecond or less: the caller drops the curve, and the clip
 * falls back to its constant panner, which is what a clip with no curve holds).
 * @param {readonly { at: number, value: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} curve
 * @param {number} from @param {number} to
 * @returns {{ at: number, value: number, interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[] | null}
 */
export function panCurveWindow(curve, from, to) {
  if (!Array.isArray(curve) || !curve.length || !isFiniteNumber(from) || !isFiniteNumber(to)) return null;
  const length = to - from;
  if (!(length > 0.001)) return null;
  const first = curve[0];
  const last = curve[curve.length - 1];
  const endAt = toMs(length - 0.001);
  if (!(endAt > 0)) return null;
  const interpAt = (/** @type {number} */ t) => {
    if (t <= first.at) return first.interp;
    for (let i = 1; i < curve.length; i += 1) {
      if (t < curve[i].at) return curve[i - 1].interp;
      if (Math.abs(t - curve[i].at) < 1e-9) return curve[i].interp;
    }
    return last.interp;
  };
  /** @type {{ at: number, value: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} */
  const out = [];
  const push = (/** @type {{ at: number, value: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }} */ point) => {
    const at = toMs(point.at);
    const prior = out.at(-1);
    if (prior && at - prior.at < 0.001) {
      out[out.length - 1] = { ...point, at: at === 0 ? 0 : at };
      return;
    }
    out.push({ ...point, at });
  };
  const startInterp = interpAt(from);
  push({ at: 0, value: Math.round(panAt(curve, from) * 1000) / 1000, ...(startInterp && startInterp !== 'linear' ? { interp: startInterp } : {}) });
  for (const point of curve) {
    const at = toMs(point.at - from);
    if (at > 0 && at < endAt) push({ ...point, at });
  }
  if (out.length < 2 || to <= last.at + 0.0005) {
    push({ at: endAt, value: Math.round(panAt(curve, to - 0.001) * 1000) / 1000 });
  }
  while (out.length > PAN_CURVE_POINTS) {
    let best = 1;
    let gap = Infinity;
    for (let i = 1; i < out.length - 1; i += 1) {
      const nearest = Math.min(out[i].at - out[i - 1].at, out[i + 1].at - out[i].at);
      if (nearest < gap) { gap = nearest; best = i; }
    }
    out.splice(best, 1);
  }
  /** @type {string[]} */
  const problems = [];
  return checkPanCurve(out, '', problems, length);
}

/** A number as ffmpeg's expression parser reads it, without float noise. */
const num = (v) => String(Number(v.toFixed(6)) || 0);

/**
 * The ffmpeg transcription of `easeFraction` on `u`, already an expression (the volume curve's, kept beside it so the
 * two curves travel the same way at the same clock).
 * @param {'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | undefined} interp
 * @param {string} u
 */
const easeExpr = (interp, u) => {
  const k = `(${u})`;
  if (interp === 'easeIn') return `(${k}*${k})`;
  if (interp === 'easeOut') return `(1-(1-${k})*(1-${k}))`;
  if (interp === 'easeInOut') return `(if(lt(${k},0.5),2*${k}*${k},1-2*(1-${k})*(1-${k})))`;
  return k;
};

/**
 * A curve as an ffmpeg expression over the stream's own seconds (`t`), straight lines between the points and the end
 * values held outside them — the same envelope `panAt` gives. A `hold` point gives a constant segment; the strict `lt`
 * at its end makes the next sample jump to the next point's pan.
 * The points must already be on that clock (see panKnotsOf in shared.mjs for a clip's source seconds → the mix's).
 * @param {{ at: number, value: number, interp?: 'hold' | 'linear' }[]} points
 * @returns {string} the pan position as ffmpeg reads it, '' for an empty curve
 */
export function panCurveExpression(points) {
  if (!Array.isArray(points) || !points.length) return '';
  const ps = points.map((point) => ({
    at: Number(point.at.toFixed(6)) || 0,
    value: Number(point.value.toFixed(4)) || 0,
    interp: point.interp,
  }));
  let expr;
  if (ps.length === 1) expr = num(ps[0].value);
  else {
    expr = num(ps[ps.length - 1].value);
    for (let i = ps.length - 2; i >= 0; i -= 1) {
      const a = ps[i];
      const b = ps[i + 1];
      const span = b.at - a.at;
      const segment = a.interp === 'hold' ? num(a.value)
        : span > 0 ? `${num(a.value)}+(${num(b.value - a.value)})*${easeExpr(a.interp, `(t-${num(a.at)})/${num(span)}`)}`
          : num(b.value);
      expr = `if(lt(t,${num(b.at)}),${segment},${expr})`;
    }
    expr = `if(lt(t,${num(ps[0].at)}),${num(ps[0].value)},${expr})`;
  }
  return expr;
}

/**
 * A curve as a stereo stage over the stream's own seconds: each side's sample is read at its own second, so a pan that
 * travels inside a second is heard travelling (a per-frame gain would step). `aeval` reads both input channels and
 * writes both output channels, one expression each: `val(0)` / `val(1)` are the left and right samples going in, so the
 * equal-power pair is cos/sin of (pan + 1)·π/4 — the player's formula.
 *
 * A mono signal reaches this stage already on both sides (the mix upmixes before a channel treatment), so `val(1)` is
 * always there.
 * The points must already be on that clock (see panKnotsOf in shared.mjs).
 * @param {{ at: number, value: number, interp?: 'hold' | 'linear' }[]} points
 * @returns {string} a filter, or '' for an empty curve
 */
export function panCurveFilter(points) {
  const expr = panCurveExpression(points);
  if (!expr) return '';
  const angle = `((${expr})+1)*PI/4`;
  return `aeval=exprs='val(0)*cos(${angle})|val(1)*sin(${angle})':c=same`;
}
