/**
 * The value/rate graph's arithmetic (plan M1-6): the one place a channel's points become graph coordinates and back, so
 * a drag is one edit whichever view drew it, and a test can pin the mapping without a browser.
 *
 * A rate is sampled (the channel contract is values at seconds, not a derivative): a straight segment reads its slope,
 * a hold reads zero away from its step, and an eased segment reads the slope of the curve the preview follows.
 */
import { channelValueAt, type KeyframeChannel } from '../keyframe-model.ts';

export type GraphMode = 'value' | 'rate';

/** The window a graph draws: the channel's own seconds across, a value (or rate) range up. */
export interface GraphRange {
  from: number;
  to: number;
  min: number;
  max: number;
}

export interface GraphPoint {
  index: number;
  at: number;
  value: number;
  x: number;
  y: number;
}

export interface GraphSample {
  at: number;
  value: number;
  x: number;
  y: number;
}

/** The step a rate is sampled over: one film frame, so the graph reads the curve the preview draws. */
const RATE_STEP = 1 / 60;
const SAMPLES = 80;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const round = (value: number, digits = 4): number => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * The value's slope at a second, in value units per second. Sampled either side of `at`, inside the channel's own span:
 * the ends read the one side they have, and a channel with no span reads zero.
 */
export function rateAt(channel: KeyframeChannel, at: number, step = RATE_STEP): number {
  const points = channel.points;
  if (!points.length) return 0;
  const first = points[0]!.at;
  const last = points[points.length - 1]!.at;
  const lo = Math.max(first, at - step);
  const hi = Math.min(last, at + step);
  if (hi - lo < 1e-6) return 0;
  return (channelValueAt(channel, hi) - channelValueAt(channel, lo)) / (hi - lo);
}

/** Where a second sits across the graph, and a value sits up it (SVG: y grows down). */
export function graphX(range: GraphRange, at: number, width: number): number {
  const span = range.to - range.from || 1;
  return ((at - range.from) / span) * width;
}

export function graphY(range: GraphRange, value: number, height: number): number {
  const span = range.max - range.min || 1;
  return height - ((value - range.min) / span) * height;
}

/** The window the graph draws: the frames' own seconds, and the values (or the sampled rates) with a tenth of padding. */
export function graphRangeOf(channel: KeyframeChannel, mode: GraphMode): GraphRange {
  const points = channel.points;
  const first = points[0]?.at ?? 0;
  const last = points[points.length - 1]?.at ?? first + 1;
  const to = Math.max(last, first + 0.001);
  const values = mode === 'value'
    ? points.map((point) => point.value)
    : Array.from({ length: SAMPLES + 1 }, (_, index) => rateAt(channel, first + ((to - first) * index) / SAMPLES));
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
  /* A near-flat channel still gets a window to draw in: the span it has is noise (a sampled rate jitters by far less
     than the value it is taken from), so it is read against the numbers themselves, not as an absolute epsilon. */
  if (max - min <= Math.max(1e-6, Math.abs(min) * 1e-3, Math.abs(max) * 1e-3)) { min -= 1; max += 1; }
  const pad = (max - min) * 0.1;
  return { from: first, to, min: min - pad, max: max + pad };
}

/** The samples the graph draws: a value or rate at even seconds across the window, ends included. */
export function graphSamples(
  channel: KeyframeChannel, mode: GraphMode, range: GraphRange, width: number, height: number, count = SAMPLES,
): GraphSample[] {
  const out: GraphSample[] = [];
  for (let index = 0; index <= count; index += 1) {
    const at = range.from + ((range.to - range.from) * index) / count;
    const value = mode === 'value' ? channelValueAt(channel, at) : rateAt(channel, at);
    out.push({ at, value, x: graphX(range, at, width), y: graphY(range, value, height) });
  }
  return out;
}

/** The frames as graph points: a drag starts from these, and they are the only things a person moves. A rate graph
 *  draws a frame where its rate sits, not where its value does: the value axis is a derivative there. */
export function graphPoints(
  channel: KeyframeChannel, mode: GraphMode, range: GraphRange, width: number, height: number,
): GraphPoint[] {
  return channel.points.map((point, index) => {
    const value = mode === 'value' ? point.value : rateAt(channel, point.at);
    return {
      index,
      at: point.at,
      value: point.value,
      x: graphX(range, point.at, width),
      y: graphY(range, value, height),
    };
  });
}

/**
 * One frame moved by a pointer's offset: its second stays between its neighbours (and inside the clip when the caller
 * gives bounds), its value stays inside the channel's own range. On a rate graph the vertical axis is the slope, not a
 * value a frame holds, so a drag there moves the frame in time only. Pure: the caller draws the result and commits it
 * once on release, so a drag is one undo. A pointer offset that changes nothing gives the channel back as it was.
 */
export function dragGraphPoint(
  channel: KeyframeChannel, index: number, dx: number, dy: number, range: GraphRange, width: number, height: number,
  bounds: { minAt?: number; maxAt?: number; mode?: GraphMode } = {},
): KeyframeChannel {
  const point = channel.points[index];
  if (!point) return channel;
  const span = range.to - range.from || 1;
  const dt = width > 0 ? (dx / width) * span : 0;
  const dv = bounds.mode === 'rate' || height <= 0 ? 0 : -(dy / height) * (range.max - range.min);
  const previous = channel.points[index - 1]?.at;
  const next = channel.points[index + 1]?.at;
  const lo = Math.max(bounds.minAt ?? 0, previous != null ? previous + 0.001 : -Infinity);
  const hi = Math.min(bounds.maxAt ?? Infinity, next != null ? next - 0.001 : Infinity);
  const at = hi >= lo ? round(clamp(point.at + dt, lo, hi), 3) : point.at;
  const value = round(clamp(point.value + dv, channel.min, channel.max), 4);
  if (at === point.at && value === point.value) return channel;
  return {
    ...channel,
    points: channel.points.map((each, i) => (i === index ? { ...each, at, value } : each)),
  };
}

/** The SVG path through samples or points, in the graph's own pixels. */
export function graphPath(series: readonly { x: number; y: number }[]): string {
  return series.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
}
