/**
 * A clip's speed, as Studio sets it: by dragging its edges on the timeline (Speed in the clip's right-click menu turns
 * its edge handles into speed handles), or on the inspector's slider. The clip keeps the part of its source it
 * plays, so what changes is its length on the film, and its speed is that source over the new length.
 *
 * Written as the clip's `speed` (SPEC §1: SPEED_MIN to SPEED_MAX, 0.1× to 100×, its sound keeping its pitch), with
 * the edits a speed typed in the inspector makes (lib/timeline-edit planSpeed): one write, one undo step.
 *
 * Pure: the timeline and the inspector show the speed while the hand is on it, and write it on release.
 */
import { SPEED_MAX, SPEED_MIN, isStill, speedCurvePlayback } from '../../../../src/film-doc.mjs';
import { snapToFrame } from './timecode.ts';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';

/** A clip as a speed drag sees it: its place on the film and its speed now. */
export interface SpeedClip { startMs: number; endMs: number; speed?: number }

/** Whether a clip has a speed to change: a video or a sound with a part of its source on the film (not a still, not a page). */
export function canChangeSpeed(block: { kind: string; src?: string; anchor?: { trimFrom?: number; still?: boolean }; speedCurve?: readonly { at: number; speed: number }[]; timeRemap?: ClipTimeRemap }): boolean {
  return !block.speedCurve?.length && !block.timeRemap
    && (block.kind === 'video' || block.kind === 'voice' || block.kind === 'music' || block.kind === 'sfx')
    && block.anchor?.trimFrom != null && !block.anchor.still && !(block.src && isStill(block.src));
}

/**
 * The source the clip plays, in source ms: what stays while its speed changes. Whole ms, as film.html writes it: the
 * clip's length on the film is rounded, and times its speed it misses the source by a little.
 */
const sourceMsOf = (clip: SpeedClip): number => Math.round((clip.endMs - clip.startMs) * (clip.speed && clip.speed > 0 ? clip.speed : 1));

/** How much longer the clip can get at that edge before it is at the slowest speed (film ms; 0 when it is already). */
export function speedRoomMs(clip: SpeedClip): number {
  return Math.max(0, sourceMsOf(clip) / SPEED_MIN - (clip.endMs - clip.startMs));
}

/** A speed as people set it: three figures (`0.125×`, `1.6×`, `37.5×`), as fine at 0.1× as at 100×. */
export function roundSpeed(speed: number): number {
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, Number(speed.toPrecision(3))));
}

/** A speed typed in: as typed, to the ten-thousandth (`12.34×`), inside the speeds a clip can have. */
export function exactSpeed(speed: number): number {
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(speed * 1e4) / 1e4));
}

/**
 * The speed for the clip at `lengthMs` on the film, inside the speeds a clip can have. Let go anywhere it is a round
 * one (roundSpeed: `1.6×`); `exact`, when the edge snapped to something, the speed that lands it there, a hair faster
 * rather than slower so it never runs past what it snapped to.
 */
export function speedForLength(clip: SpeedClip, lengthMs: number, exact = false): number {
  if (!(lengthMs > 0)) return SPEED_MAX;
  const raw = sourceMsOf(clip) / lengthMs;
  return exact ? Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.ceil(raw * 1e4 - 1e-6) / 1e4)) : roundSpeed(raw);
}

/** The speed a clip `lengthMs` long on the film plays at `speed`: how long it lasts then (ms). */
export function lengthAtSpeed(clip: SpeedClip, speed: number): number {
  return sourceMsOf(clip) / speed;
}

/* ── speed curves ── */

export interface SpeedCurvePoint { at: number; speed: number }
export type SpeedCurvePreset = 'constant' | 'ease-in' | 'ease-out' | 's-curve';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The last writable curve point: source-local milliseconds, strictly before the trim end. */
export function curveEnd(sourceLength: number): number {
  const end = round3(sourceLength) - 0.001;
  return end >= 0.002 ? end : 0;
}

/** A three-point curve over the current source trim; the final rate is held to its end. */
export function makeSpeedCurve(preset: SpeedCurvePreset, sourceLength: number, speed: number): SpeedCurvePoint[] {
  const end = curveEnd(sourceLength);
  if (!(end > 0)) return [];
  const middle = round3(end / 2);
  const base = exactSpeed(speed);
  const rates = {
    constant: [base, base, base],
    'ease-in': [base, roundSpeed((base + Math.min(SPEED_MAX, base * 2)) / 2), Math.min(SPEED_MAX, base * 2)],
    'ease-out': [Math.max(SPEED_MIN, base / 2), roundSpeed((base + Math.max(SPEED_MIN, base / 2)) / 2), base],
    's-curve': [base, Math.min(SPEED_MAX, base * 2), base],
  }[preset];
  return [{ at: 0, speed: rates[0] }, { at: middle, speed: rates[1] }, { at: end, speed: rates[2] }];
}

/** The integrated film duration, using the same mapping as preview and export. */
export function curveDuration(curve: readonly SpeedCurvePoint[], sourceLength: number): number {
  return speedCurvePlayback({ from: 0, to: sourceLength, speedCurve: curve })
    .reduce((total, part) => total + part.length, 0);
}

/** The interpolated rate at a source-local second; the last point's rate is held. */
export function curveRateAt(curve: readonly SpeedCurvePoint[], at: number): number {
  if (at <= curve[0].at) return curve[0].speed;
  for (let i = 1; i < curve.length; i += 1) {
    if (at <= curve[i].at) {
      const a = curve[i - 1];
      const b = curve[i];
      return a.speed + (b.speed - a.speed) * (at - a.at) / (b.at - a.at);
    }
  }
  return curve.at(-1)!.speed;
}

/** Rebase a source window, holding the nearest edge rate when the window extends beyond the known curve. */
export function curveTrimWindow(curve: readonly SpeedCurvePoint[], sourceLength: number, from: number, to: number): SpeedCurvePoint[] | null {
  const length = to - from;
  const end = curveEnd(length);
  if (!(end > 0) || !Number.isFinite(sourceLength) || sourceLength <= 0 || to <= from) return null;
  const points = curve
    .filter((point) => point.at > from + 1e-9 && point.at < Math.min(to, sourceLength) - 0.001 - 1e-9)
    .map((point) => ({ at: round3(point.at - from), speed: point.speed }))
    .filter((point) => point.at > 0 && point.at < end);
  points.unshift({ at: 0, speed: curveRateAt(curve, from) });
  if (points.at(-1)!.at < end - 1e-9) points.push({ at: end, speed: curveRateAt(curve, Math.min(to, sourceLength)) });
  return points;
}

/** Rebase a curve window; a slip also fits its remaining rates to the clip's existing film duration. */
export function curveWindow(curve: readonly SpeedCurvePoint[], from: number, to: number, filmDuration?: number): SpeedCurvePoint[] | null {
  const length = to - from;
  const end = curveEnd(length);
  if (!(end > 0) || to <= from) return null;
  const points = curve
    .filter((point) => point.at > from + 1e-9 && point.at < to - 0.001 - 1e-9)
    .map((point) => ({ at: round3(point.at - from), speed: point.speed }))
    .filter((point, index, all) => index === 0 || point.at > all[index - 1].at);
  points.unshift({ at: 0, speed: curveRateAt(curve, from) });
  if (points.length === 1 || points.at(-1)!.at < end - 1e-9) {
    points.push({ at: end, speed: curveRateAt(curve, to - 0.001) });
  }
  if (filmDuration == null || !Number.isFinite(filmDuration) || filmDuration <= 0) return points;
  const duration = curveDuration(points, length);
  if (Math.abs(duration - filmDuration) < 1e-8) return points;
  const limit = filmDuration < duration ? SPEED_MAX : SPEED_MIN;
  let low = 0;
  let high = 1;
  let fitted = points;
  for (let i = 0; i < 60; i += 1) {
    const k = (low + high) / 2;
    fitted = points.map((point, index) => index === 0 ? point : {
      at: point.at,
      speed: Math.min(SPEED_MAX, Math.max(SPEED_MIN, point.speed + (limit - point.speed) * k)),
    });
    const next = curveDuration(fitted, length);
    if (Math.abs(next - filmDuration) < 1e-9) return fitted;
    if (filmDuration < duration ? next > filmDuration : next < filmDuration) low = k;
    else high = k;
  }
  return Math.abs(curveDuration(fitted, length) - filmDuration) < 1e-6 ? fitted : null;
}

/** Invert film seconds through the same source mapping used by preview and export. */
export function curveSourceAtTime(curve: readonly SpeedCurvePoint[], sourceLength: number, filmSeconds: number): number {
  const duration = curveDuration(curve, sourceLength);
  const target = Math.max(0, Math.min(duration, filmSeconds));
  let low = 0;
  let high = sourceLength;
  for (let i = 0; i < 32; i += 1) {
    const mid = (low + high) / 2;
    if (curveDuration(curve, mid) < target) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/** Move one graph point without crossing its neighbours or writing a point at the trim end. */
export function moveCurvePoint(curve: readonly SpeedCurvePoint[], index: number, at: number, speed: number, sourceLength: number): SpeedCurvePoint[] {
  const before = curve[index - 1]?.at ?? -0.001;
  const after = curve[index + 1]?.at ?? curveEnd(sourceLength) + 0.001;
  const x = index === 0 ? 0 : Math.min(after - 0.001, Math.max(before + 0.001, round3(at)));
  return curve.map((point, i) => i === index ? { at: x, speed: roundSpeed(speed) } : { ...point });
}

/* ── the slider ── */

/** The speeds marked under the inspector's slider. */
export const SPEED_STOPS: readonly number[] = [0.1, 1, 2, 5, 10, 100].filter((s) => s >= SPEED_MIN && s <= SPEED_MAX);

const LOG_MIN = Math.log10(SPEED_MIN);
const LOG_SPAN = Math.log10(SPEED_MAX) - LOG_MIN;

/** Where a speed sits along the slider, 0 to 1: on a log scale, so 0.1× to 1× takes as much room as 10× to 100×. */
export function speedPosition(speed: number): number {
  return Math.min(1, Math.max(0, (Math.log10(speed) - LOG_MIN) / LOG_SPAN));
}

/**
 * The speed at a place along the slider (0 to 1): a stop when it is within `snap` of one (the hand finds 1× and 2×
 * by feel), else a round one.
 */
export function speedAtPosition(pos: number, snap = 0.012): number {
  const p = Math.min(1, Math.max(0, pos));
  const stop = SPEED_STOPS.find((s) => Math.abs(speedPosition(s) - p) <= snap);
  return stop ?? roundSpeed(10 ** (LOG_MIN + p * LOG_SPAN));
}

/**
 * Which edge a speed handle's drag moves, and by how much: its own, but rippling (the main track with the magnet) the
 * start stays and what follows moves, as a magnet's trim of the head: the start knob then moves the end the other way,
 * left longer, right shorter.
 */
export function speedDragEdge(edge: 'start' | 'end', ripple: boolean, deltaMs: number): { edge: 'start' | 'end'; deltaMs: number } {
  return edge === 'start' && ripple ? { edge: 'end', deltaMs: -deltaMs } : { edge, deltaMs };
}

/**
 * Whether the edge stopped away from the hand (`handMs`, where the hand puts it): a neighbor, the film's start, a snap.
 * A free edge only goes to the nearest frame, and that is not held, however many pixels a frame is zoomed in.
 */
export function edgeHeld(edgeMs: number, handMs: number): boolean {
  return Math.abs(edgeMs - snapToFrame(handMs)) >= 0.5;
}

/**
 * Where a key moves the slider from `pos` (0 to 1): the arrows a step of the scale (⇧ five), Page Up / Down a tenth of
 * it, Home and End its ends. Null for any other key.
 */
export function sliderKeyPosition(key: string, pos: number, shift = false): number | null {
  const step = shift ? 0.05 : 0.01;
  switch (key) {
    case 'ArrowRight': case 'ArrowUp': return Math.min(1, pos + step);
    case 'ArrowLeft': case 'ArrowDown': return Math.max(0, pos - step);
    case 'PageUp': return Math.min(1, pos + 0.1);
    case 'PageDown': return Math.max(0, pos - 0.1);
    case 'Home': return 0;
    case 'End': return 1;
    default: return null;
  }
}
