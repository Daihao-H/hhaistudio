// A clip's own loudness through its source: keyframes in dB, so a voice can be lifted where a room is loud and left
// alone elsewhere. Preview, playback and export all read one curve from this file (`volumeAt`), and the mix builds its
// ffmpeg gain from the same points (`volumeCurveFilter`), so what is heard is what is written.
//
// Points are `{ at, gainDb, interp? }`: `at` is a second of the clip's source, counted from its source start (the same
// origin as `speedCurve`'s `at`), `gainDb` its gain there. Between points the gain is a straight line in dB — an even
// loudness change rather than an even amplitude one; outside them it holds the first or last point's gain. A point may
// also say `interp: 'hold'`: the gain stays at that point's value all the way to the next one, then jumps there — a
// step, for a cut that must not slide. The rule describes the segment leaving that point; without it the segment is
// linear, so a film written before holds existed reads exactly as it always did. A curve replaces the clip's constant
// `volume` (leaving that value as the base the curve is read against: delete the curve and the constant is back); a
// fade is applied on top, as a gain of its own, so the two multiply — never two curves of gain.

/** The quietest gain a point may ask for, in dB (−60 dB is silence to a metre, and to ffmpeg's 16-bit floor). */
export const GAIN_DB_MIN = -60;
/** The loudest gain a point may ask for, in dB: the mixer's own ceiling for a fader (see MixConsole's `gainDb`). */
export const GAIN_DB_MAX = 12;
/** The most points a curve may hold. */
export const VOLUME_CURVE_POINTS = 128;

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
 * @returns {{ at: number, gainDb: number, interp?: 'hold' }[] | null}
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
    if (row.interp != null && row.interp !== 'hold' && row.interp !== 'linear') {
      problems.push(`${at}interp has to be "hold" or "linear".`);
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
    /* only `hold` is written: `linear` is the default, and an old film gains no new bytes on a round trip */
    points.push({
      at: isFiniteNumber(row.at) ? toMs(row.at) : NaN,
      gainDb: isFiniteNumber(row.gainDb) ? row.gainDb : NaN,
      ...(row.interp === 'hold' ? { interp: /** @type {'hold'} */ ('hold') } : {}),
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
 * The gain a curve asks for at a second of its source, in dB. Between two points it is a straight line, except where
 * the earlier point says `interp: 'hold'`: there it is that point's gain all the way to the next one, which it reaches
 * at the next point's second — a step, with no slide. Before the first and after the last it holds that point's gain.
 * A curve of one point is that gain throughout.
 * @param {{ at: number, gainDb: number, interp?: 'hold' | 'linear' }[]} curve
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
      const k = span > 0 ? (t - a.at) / span : 0;
      return a.gainDb + (b.gainDb - a.gainDb) * k;
    }
  }
  return last.gainDb;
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
 * A curve as an ffmpeg gain expression over the stream's own seconds (`t`), straight lines in dB between the points
 * and the end values held outside them — the same envelope `volumeDbAt` gives, evaluated by ffmpeg frame by frame.
 * A point with `interp: 'hold'` gives a constant segment; the strict `lt` at its end makes the next frame jump to the
 * next point's gain, the very frame `volumeDbAt` switches on.
 * The points must already be on that clock (see volumeKnotsOf in shared.mjs for a clip's source seconds → the mix's).
 * @param {{ at: number, gainDb: number, interp?: 'hold' | 'linear' }[]} points
 * @returns {string} a `volume` filter, or '' for an empty curve
 */
export function volumeCurveFilter(points) {
  if (!Array.isArray(points) || !points.length) return '';
  const ps = points.map((point) => ({
    at: Number(point.at.toFixed(6)) || 0,
    gainDb: Number(point.gainDb.toFixed(4)) || 0,
    hold: point.interp === 'hold',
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
      const segment = a.hold ? num(a.gainDb)
        : span > 0 ? `${num(a.gainDb)}+(${num(b.gainDb - a.gainDb)})*(t-${num(a.at)})/${num(span)}` : num(b.gainDb);
      expr = `if(lt(t,${num(b.at)}),${segment},${expr})`;
    }
    expr = `if(lt(t,${num(ps[0].at)}),${num(ps[0].gainDb)},${expr})`;
  }
  return `volume=eval=frame:volume='pow(10,(${expr})/20)'`;
}
