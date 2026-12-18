// A clip's own loudness through its source: keyframes in dB, so a voice can be lifted where a room is loud and left
// alone elsewhere. Preview, playback and export all read one curve from this file (`volumeAt`), and the mix builds its
// ffmpeg gain from the same points (`volumeCurveFilter`), so what is heard is what is written.
//
// Points are `{ at, gainDb, interp? }`: `at` is a second of the clip's source, counted from its source start (the same
// origin as `speedCurve`'s `at`), `gainDb` its gain there. Between points the gain is a straight line in dB — an even
// loudness change rather than an even amplitude one; outside them it holds the first or last point's gain. A point may
// also say `interp: 'hold'`: the gain stays at that point's value all the way to the next one, then jumps there — a
// step, for a cut that must not slide — or `easeIn` / `easeOut` / `easeInOut` for a quadratic approach to the next
// point. The rule describes the segment leaving that point; without it the segment is linear, so a film written before
// holds or eases existed reads exactly as it always did. A curve replaces the clip's constant
// `volume` (leaving that value as the base the curve is read against: delete the curve and the constant is back); a
// fade is applied on top, as a gain of its own, so the two multiply — never two curves of gain.

/** The quietest gain a point may ask for, in dB (−60 dB is silence to a metre, and to ffmpeg's 16-bit floor). */
export const GAIN_DB_MIN = -60;
/** The loudest gain a point may ask for, in dB: the mixer's own ceiling for a fader (see MixConsole's `gainDb`). */
export const GAIN_DB_MAX = 12;
/** The most points a curve may hold. */
export const VOLUME_CURVE_POINTS = 128;
/**
 * How a point's segment travels to the next one: a straight dB line, a hold then a jump, or a quadratic ease in,
 * out, or both. `linear` is the default and is never written; the rest are the whole vocabulary, shared with the UI.
 */
export const VOLUME_INTERPS = /** @type {const} */ (['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut']);

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** Seconds, to the millisecond (as every time in a film is kept). */
const toMs = (s) => Math.round(s * 1000) / 1000 || 0;

/**
 * A volume curve as a film may write it, checked; null when it is not one (with why, in `problems`). Every message
 * names the point it is about (`volumeCurve[3].at`), so a person or an agent can go to it.
 * @param {unknown} value
 * @param {string} where
 * @param {string[]} problems
 * @param {number | undefined} sourceLength the clip's source seconds, when its trim says them
 * @returns {{ at: number, gainDb: number, interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[] | null}
 */
export function checkVolumeCurve(value, where, problems, sourceLength) {
  if (!Array.isArray(value) || value.length < 2 || value.length > VOLUME_CURVE_POINTS) {
    problems.push(`${where}volumeCurve has to be a list of at least 2 points, at most ${VOLUME_CURVE_POINTS}.`);
    return null;
  }
  const before = problems.length;
  const points = [];
  let previous = -1;
  let valid = true;
  for (const [index, raw] of value.entries()) {
    const at = `${where}volumeCurve[${index}] `;
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)
      || Object.keys(raw).some((key) => key !== 'at' && key !== 'gainDb' && key !== 'interp')) {
      problems.push(`${at}takes at, gainDb and interp only.`);
      valid = false;
      continue;
    }
    const row = /** @type {{ at?: unknown, gainDb?: unknown, interp?: unknown }} */ (raw);
    if (row.interp != null && !VOLUME_INTERPS.includes(/** @type {typeof VOLUME_INTERPS[number]} */ (row.interp))) {
      problems.push(`${at}interp has to be one of ${VOLUME_INTERPS.map((v) => `"${v}"`).join(', ')}.`);
      valid = false;
    }
    if (!isFiniteNumber(row.at) || row.at < 0) {
      problems.push(`${at}at has to be seconds from the source start, 0 or more.`);
      valid = false;
    } else if (toMs(row.at) <= previous) {
      problems.push(`${at}at values have to be strictly increasing.`);
      valid = false;
    }
    if (!isFiniteNumber(row.gainDb) || row.gainDb < GAIN_DB_MIN || row.gainDb > GAIN_DB_MAX) {
      problems.push(`${at}gainDb has to be a number from ${GAIN_DB_MIN} to ${GAIN_DB_MAX} dB.`);
      valid = false;
    }
    if (isFiniteNumber(row.at)) previous = Math.max(previous, toMs(row.at));
    /* only a non-default rule is written: `linear` is the default, and an old film gains no new bytes on a round trip */
    points.push({
      at: isFiniteNumber(row.at) ? toMs(row.at) : NaN,
      gainDb: isFiniteNumber(row.gainDb) ? row.gainDb : NaN,
      ...(row.interp != null && row.interp !== 'linear' ? { interp: /** @type {'hold' | 'easeIn' | 'easeOut' | 'easeInOut'} */ (row.interp) } : {}),
    });
  }
  if (!valid) return null;
  if (points[0].at !== 0) problems.push(`${where}volumeCurve first point has to be at 0.`);
  if (sourceLength != null && points.at(-1).at >= sourceLength) {
    problems.push(`${where}volumeCurve last point has to be before the clip's source end (${toMs(sourceLength)} s).`);
  }
  return problems.length === before ? points : null;
}

/**
 * The fraction of a segment travelled at `u` (0 at its start, 1 at its end). Quadratic eases, so the two ends are
 * exact and the approach is smooth; `linear` is the identity, `hold` never calls this. One function for the preview
 * and the mix expression builder to share — the ffmpeg form below is its literal transcription.
 * @param {'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | undefined} interp
 * @param {number} u 0…1
 */
export function easeFraction(interp, u) {
  const k = Math.max(0, Math.min(1, u));
  if (interp === 'easeIn') return k * k;
  if (interp === 'easeOut') return 1 - (1 - k) * (1 - k);
  if (interp === 'easeInOut') return k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
  return k;
}

/**
 * The gain a curve asks for at a second of its source, in dB. Between two points it is a straight line, except where
 * the earlier point says `interp: 'hold'`: there it is that point's gain all the way to the next one, which it reaches
 * at the next point's second — a step, with no slide — or an ease: a quadratic approach that still lands on the next
 * point. Before the first and after the last it holds that point's gain. A curve of one point is that gain throughout.
 * @param {{ at: number, gainDb: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} curve
 * @param {number} sourceTime
 * @returns {number}
 */
export function volumeDbAt(curve, sourceTime) {
  const t = isFiniteNumber(sourceTime) ? sourceTime : 0;
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (t <= first.at) return first.gainDb;
  if (t >= last.at) return last.gainDb;
  for (let i = 1; i < curve.length; i += 1) {
    const a = curve[i - 1];
    const b = curve[i];
    if (t <= b.at) {
      /* at the next point's own second the step has landed: that point's gain, not the one before it */
      if (a.interp === 'hold') return t < b.at ? a.gainDb : b.gainDb;
      const span = b.at - a.at;
      const u = span > 0 ? (t - a.at) / span : 0;
      return a.gainDb + (b.gainDb - a.gainDb) * easeFraction(a.interp, u);
    }
  }
  return last.gainDb;
}

/**
 * The part of a curve inside source window `[from, to)`, rebased to start at 0. A trim keeps the value and the segment
 * rule at the new head; a tail cut gains a point just before its end so the curve remains valid and holds the shape
 * up to the cut. Negative `from` extends the head with the first value held.
 *
 * Null when the window cannot name a legal curve: a curve needs two points at least a millisecond apart, so a window of
 * one millisecond or less has none (the caller drops the curve and the clip falls back to its constant `volume`, which
 * is what the file holds for a clip with no curve — never a curve whose points share a second, which no reader takes).
 * @param {readonly { at: number, gainDb: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} curve
 * @param {number} from @param {number} to
 * @returns {{ at: number, gainDb: number, interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[] | null}
 */
export function volumeCurveWindow(curve, from, to) {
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
  /** @type {{ at: number, gainDb: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[]} */
  const out = [];
  const push = (/** @type {{ at: number, gainDb: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }} */ point) => {
    const at = toMs(point.at);
    const prior = out.at(-1);
    if (prior && at - prior.at < 0.001) {
      if (at === 0) out[out.length - 1] = { ...point, at: 0 };
      else out[out.length - 1] = { ...point, at };
      return;
    }
    out.push({ ...point, at });
  };
  const startInterp = interpAt(from);
  push({ at: 0, gainDb: Math.round(volumeDbAt(curve, from) * 1000) / 1000, ...(startInterp && startInterp !== 'linear' ? { interp: startInterp } : {}) });
  for (const point of curve) {
    const at = toMs(point.at - from);
    if (at > 0 && at < endAt) push({ ...point, at });
  }
  if (out.length < 2 || to <= last.at + 0.0005) {
    push({ at: endAt, gainDb: Math.round(volumeDbAt(curve, to - 0.001) * 1000) / 1000 });
  }
  /* A window can add two boundary points to a full 128-point curve. Keep both ends and thin the closest interior
     points until the file's limit is met, rather than writing a curve the reader would reject. */
  while (out.length > VOLUME_CURVE_POINTS) {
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
  return checkVolumeCurve(out, '', problems, length);
}

/**
 * A clip's gain at a second of its source, as a linear multiplier: its `volumeCurve` read there (in dB, made linear),
 * or its constant `volume` when it has no curve (1 when it has neither). The same function the preview, the player and
 * the mix use; a fade is a gain of its own, applied on top of this one.
 * @param {{ volume?: number, volumeCurve?: { at: number, gainDb: number }[] } | null | undefined} clip
 * @param {number} sourceTime
 * @returns {number}
 */
export function volumeAt(clip, sourceTime) {
  const curve = clip?.volumeCurve;
  if (Array.isArray(curve) && curve.length && isFiniteNumber(curve[0]?.at) && isFiniteNumber(curve[0]?.gainDb)) {
    return 10 ** (volumeDbAt(curve, sourceTime) / 20);
  }
  const volume = clip?.volume;
  return isFiniteNumber(volume) && volume >= 0 ? volume : 1;
}

/** A number as ffmpeg's expression parser reads it, without float noise. */
const num = (v) => String(Number(v.toFixed(6)) || 0);

/**
 * The ffmpeg transcription of `easeFraction`, on `u` already written as an expression. Multiplication, not `pow`, so a
 * rounding that nudges `u` a hair outside 0…1 cannot make ffmpeg evaluate a fractional power of a negative number.
 * @param {'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | undefined} interp
 * @param {string} u an ffmpeg expression for the fraction travelled
 */
const easeExpr = (interp, u) => {
  const k = `(${u})`;
  /* the whole shape is parenthesized: it is multiplied by (gainDb difference) in the caller, and an unbracketed
     `1-(1-k)*(1-k)` there binds the product to the 1 alone — a wrong curve that still looks plausible */
  if (interp === 'easeIn') return `(${k}*${k})`;
  if (interp === 'easeOut') return `(1-(1-${k})*(1-${k}))`;
  if (interp === 'easeInOut') return `(if(lt(${k},0.5),2*${k}*${k},1-2*(1-${k})*(1-${k})))`;
  return k;
};

/**
 * A curve as an ffmpeg expression over the stream's own seconds (`t`), straight lines in dB between the points
 * and the end values held outside them — the same envelope `volumeDbAt` gives.
 * A point with `interp: 'hold'` gives a constant segment; the strict `lt` at its end makes the next sample jump to
 * the next point's gain, the very moment `volumeDbAt` switches on.
 * The points must already be on that clock (see volumeKnotsOf in shared.mjs for a clip's source seconds → the mix's).
 * @param {{ at: number, gainDb: number, interp?: 'hold' | 'linear' }[]} points
 * @returns {string} the gain in dB as ffmpeg reads it, '' for an empty curve
 */
export function volumeCurveExpression(points) {
  if (!Array.isArray(points) || !points.length) return '';
  const ps = points.map((point) => ({
    at: Number(point.at.toFixed(6)) || 0,
    gainDb: Number(point.gainDb.toFixed(4)) || 0,
    interp: point.interp,
  }));
  let expr;
  if (ps.length === 1) expr = num(ps[0].gainDb);
  else {
    /* from the last segment back: at each point, the segment before it or the rest of the curve */
    expr = num(ps[ps.length - 1].gainDb);
    for (let i = ps.length - 2; i >= 0; i -= 1) {
      const a = ps[i];
      const b = ps[i + 1];
      const span = b.at - a.at;
      const segment = a.interp === 'hold' ? num(a.gainDb)
        : span > 0 ? `${num(a.gainDb)}+(${num(b.gainDb - a.gainDb)})*${easeExpr(a.interp, `(t-${num(a.at)})/${num(span)}`)}`
          : num(b.gainDb);
      expr = `if(lt(t,${num(b.at)}),${segment},${expr})`;
    }
    expr = `if(lt(t,${num(ps[0].at)}),${num(ps[0].gainDb)},${expr})`;
  }
  return expr;
}

/**
 * A curve as a gain filter over the stream's own seconds, read for every sample: the gain a sample gets is the one
 * the curve has at that sample's own second — not the one its frame had at the frame's first second. On a steep
 * curve (18 dB inside a second) a per-frame gain leaves the export a step behind the curve the preview draws.
 *
 * The `volume` filter reads its expression once per frame, and ffmpeg has no per-sample mode for it. So the frames
 * are cut to a single sample first (`asetnsamples=n=1`): a frame of one sample is read once per sample, and the
 * gain each sample gets is its own. The expression itself is unchanged, so what it says stays what it said.
 *
 * The points must already be on that clock (see volumeKnotsOf in shared.mjs for a clip's source seconds → the mix's).
 * @param {{ at: number, gainDb: number, interp?: 'hold' | 'linear' }[]} points
 * @returns {string} a gain filter, or '' for an empty curve
 */
export function volumeCurveFilter(points) {
  const expr = volumeCurveExpression(points);
  if (!expr) return '';
  return `asetnsamples=n=1:p=0,volume=eval=frame:volume='pow(10,(${expr})/20)'`;
}
