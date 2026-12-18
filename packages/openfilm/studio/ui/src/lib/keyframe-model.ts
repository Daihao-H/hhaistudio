/**
 * One model for every keyframed value a clip has (plan 7.1–7.2): the timeline, the inspector and a curve editor draw
 * `KeyframeChannel`s, whatever the file stores them as. It is an adapter, never a second document — each channel reads
 * and writes a model that is already there, and nothing here changes what film.html says:
 *
 *   kind        stored as                                                      clock
 *   transform   `motion`: the clip's CSS animations `<id>--<property>`          clip
 *   speed       `speedCurve` (a rate per clip-local source second)               source-local
 *               `timeRemap` (a source second per output second)                 clip
 *   volume      `volumeCurve` (dB per clip-local source second)                  source-local
 *   pan         `panner.balance` (one value: the format keys no pan today)      clip
 *   effect      `fx.effects[].keyframes` (a value per source second)            source
 *
 * **Clocks are the whole point of this module.** A key's `at` means a different second in each model, so a channel says
 * which clock it is on, and every change of clock happens here, at the boundary: `filmSecondsOf` / `channelSecondsOf`.
 * A caller never adds a clip's `at` to a keyframe itself, and never mixes two channels' seconds on one axis.
 *
 *   clock          `at` is                                  written by
 *   source         an absolute second of the source         effect keyframes
 *   source-local   a second from the clip's source in point volumeCurve, speedCurve
 *   clip           a second from the clip's start           motion, timeRemap
 *   film           a second of the film                     (the playhead: no channel stores one today)
 *
 * Pure: no DOM, no React, no writes — the same functions the timeline shows and the server writes from.
 */
import { MOTION_PROPS, readMotion, readMotionOff, valueAt as motionAt, writeMotion, type Key, type Motion, type MotionProp } from '../../../../src/clip-motion.mjs';
import { SPEED_MAX, SPEED_MIN } from '../../../../src/film-doc.mjs';
import { easeFraction, GAIN_DB_MAX, GAIN_DB_MIN } from '../../../../src/volume-curve.mjs';
import { sampleTimeRemap, timeRemapDuration, type ClipTimeRemap, type TimeRemapKeyframe } from '../../../../src/time-remap.mjs';
import { bezierAt, clearKeyframes, EASE_CURVES, filmTimeOf, isKeyframeOff, keyframeEntries, localSourceFilmTimeOf, localSourceTimeOf, sourceTimeOf, type KeyframeClip } from './effects/keyframes.ts';
import type { EaseCurve, EffectInstance, Keyframe } from './effects/model.ts';
import { effectDefOf } from './effects/registry.ts';

/** Which second a key's `at` names: absolute source, clip-local source, clip time, or film time. */
export type KeyframeClock = 'source' | 'source-local' | 'clip' | 'film';

/** What a channel keys. `transform` and `effect` are one channel per value; `speed` and `volume` one per model. */
export type KeyframeKind = 'transform' | 'speed' | 'volume' | 'pan' | 'effect';

/** One stored loudness point, as `volumeCurve` writes it (src/volume-curve.mjs). */
export type VolumePoint = { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' };
/** One stored pan point, as `panCurve` writes it (src/pan-curve.mjs): the same clock and vocabulary, −1…1. */
export type PanPoint = { at: number; value: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' };

/** One keyframe, on its channel's clock. */
export interface KeyframePoint {
  /** The second the value is at, on the channel's own clock. */
  at: number;
  value: number;
  /**
   * The rule of the segment leaving this point, in one vocabulary for every model: `hold`, `ease-in`, `ease-out`,
   * `ease-in-out`, or `linear` (which is also what an absent rule means). A model that writes a curve of its own keeps
   * it as written (`cubic-bezier(…)`), so nothing is lost on a round trip. Absent = linear.
   */
  ease?: string;
}

export interface KeyframeChannel {
  /** The clip's id in film.html: the only lasting name a clip has. */
  clipId: string;
  kind: KeyframeKind;
  /**
   * Which value of the clip within its kind, stable across reads: `translate.x`, `scale`, `rotate`, `opacity`,
   * `speed`, `timeRemap`, `gainDb`, `balance`, `effect.<instance id>.<param key>`. The UI finds a channel by it.
   */
  key: string;
  /** A short name for the value (`scale`, `volume`…), or the parameter's own label when its model has one. */
  label: string;
  /** The range a value is kept in: a write clamps to it (`min`..`max`), a stored value outside it is read as it is. */
  min: number;
  max: number;
  /** The unit shown beside the value: `px`, `deg`, `dB`, `×`, `s`, or none. */
  unit: string;
  clock: KeyframeClock;
  /**
   * The animation switch (plan M1-4): false keeps the points, so they can be switched back on and lose nothing, and
   * stops them driving the value. A model with no switch of its own reads as on.
   */
  enabled?: boolean;
  /** Oldest first, on the channel's own clock. */
  points: readonly KeyframePoint[];
}

/**
 * A clip as the channels see it: the timing that turns a film second into a source second (`effects/keyframes.ts`
 * reads it), plus the fields that hold the keyframes. Structural, so a `TimelineBlock` and a `film.html` clip both
 * fit without a conversion.
 */
export interface ChannelClip extends KeyframeClip {
  id?: string;
  style?: string;
  volumeCurve?: readonly VolumePoint[];
  /** Its pan through the source (film.html's `panCurve`): same clock, same vocabulary, −1…1. */
  panCurve?: readonly PanPoint[];
  /** Constant loudness fallback used when a pen volume curve is created. */
  gainDb?: number;
  volume?: number;
  timeRemap?: ClipTimeRemap;
  fx?: { effects: readonly EffectInstance[] };
  panner?: { balance?: number; mode?: 'balance' | 'pan' };
}

/** What a channel writes: the clip's own fields, and the film's root `@keyframes` when it is a motion channel. */
export interface ChannelWrite {
  clip: Partial<ChannelClip>;
  /** The film's root `@keyframes` to set, by name (null takes one away): exactly what `clip-motion.mjs` writes. */
  keyframes?: Record<string, string | null>;
}

/* ── the clocks (plan 7.2) ─────────────────────────────────────────────────── */

/** Where the clip starts on the film, in seconds. */
export function clipStartOf(clip: KeyframeClip): number {
  return typeof clip.at === 'number' && Number.isFinite(clip.at) ? clip.at : 0;
}

/**
 * A channel second on the film's clock: what the timeline draws it at, and where the playhead has to be for it to show.
 * The only place the three clocks meet — a `source` second goes through the trim and the speed, a `clip` second only
 * adds where the clip starts.
 */
export function filmSecondsOf(clip: KeyframeClip, clock: KeyframeClock, at: number): number {
  const second = Number.isFinite(at) ? at : 0;
  if (clock === 'film') return second;
  if (clock === 'clip') return clipStartOf(clip) + second;
  if (clock === 'source-local') return localSourceFilmTimeOf(clip, second);
  return filmTimeOf(clip, second);
}

/** The inverse: the channel second a film second names (`source` before the clip's in point reads as its first frame). */
export function channelSecondsOf(clip: KeyframeClip, clock: KeyframeClock, filmSeconds: number): number {
  const second = Number.isFinite(filmSeconds) ? filmSeconds : 0;
  if (clock === 'film') return second;
  if (clock === 'clip') return second - clipStartOf(clip);
  if (clock === 'source-local') return localSourceTimeOf(clip, second);
  return sourceTimeOf(clip, second);
}

/** A channel's points on the film's clock, for drawing them against the timeline's own axis. */
export function pointsOnFilm(clip: KeyframeClip, channel: KeyframeChannel): KeyframePoint[] {
  return channel.points.map((point) => ({ ...point, at: filmSecondsOf(clip, channel.clock, point.at) }));
}

/** Visible keyframes on the film clock, including only enabled channels inside the trimmed clip. */
export function keyframeTimes(clip: ChannelClip, startMs: number, endMs: number, keyframes?: Record<string, string>): number[] {
  const times = new Set<number>();
  for (const channel of channelsOf(clip, keyframes)) {
    if (channel.enabled === false) continue;
    for (const point of pointsOnFilm(clip, channel)) {
      const ms = Math.round(point.at * 1000);
      if (ms >= Math.round(startMs) && ms <= Math.round(endMs)) times.add(ms);
    }
  }
  return [...times].sort((a, b) => a - b);
}

/** The named or hand-shaped easing of a channel point, in the effect model's cubic-bezier vocabulary. */
function easeCurveOf(ease: string | undefined): readonly [number, number, number, number] {
  if (ease?.startsWith('cubic-bezier(')) {
    const numbers = ease.slice(ease.indexOf('(') + 1, -1).split(',').map((n) => Number.parseFloat(n.trim()));
    if (numbers.length === 4 && numbers.every(Number.isFinite)) return numbers as unknown as readonly [number, number, number, number];
  }
  return EASE_CURVES[ease ?? ''] ?? EASE_CURVES.linear!;
}

/** A channel's interpolated value at one of its own seconds; NaN when it has no points. */
export function channelValueAt(channel: KeyframeChannel, at: number, clip?: ChannelClip): number {
  const points = channel.points;
  if (!points.length) return Number.NaN;
  const moment = Number.isFinite(at) ? at : points[0]!.at;
  if (channel.key === 'timeRemap' && clip?.timeRemap) {
    const time = clip.time ?? [];
    const sourceLength = time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!) ? time[1]! - time[0]! : 1;
    return sampleTimeRemap(clip.timeRemap, moment, sourceLength).srcTime;
  }
  if (moment <= points[0]!.at) return points[0]!.value;
  const last = points[points.length - 1]!;
  if (moment >= last.at) return last.value;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (moment > b.at) continue;
    if (a.ease === 'hold') return moment < b.at ? a.value : b.value;
    const span = b.at - a.at;
    const p = span > 0 ? (moment - a.at) / span : 1;
    const fraction = channel.kind === 'volume'
      ? easeFraction(a.ease === 'ease-in' ? 'easeIn' : a.ease === 'ease-out' ? 'easeOut' : a.ease === 'ease-in-out' ? 'easeInOut' : 'linear', p)
      : bezierAt(easeCurveOf(a.ease), p);
    return a.value + (b.value - a.value) * fraction;
  }
  return last.value;
}

/* ── reading ──────────────────────────────────────────────────────────────── */

/** What a motion value is kept in, and what it is called. */
const MOTION_RANGE: Record<MotionProp, { min: number; max: number; unit: string }> = {
  translate: { min: -10_000, max: 10_000, unit: 'px' },
  scale: { min: 0, max: 10, unit: '' },
  rotate: { min: -3600, max: 3600, unit: 'deg' },
  opacity: { min: 0, max: 1, unit: '' },
};

/** Every channel a clip has, in the order a curve editor shows them: pictures, then sound, then effects. */
export function channelsOf(clip: ChannelClip, keyframes?: Record<string, string>): KeyframeChannel[] {
  const out = motionChannels(clip, keyframes);
  for (const each of [speedChannelOf(clip), timeRemapChannelOf(clip), volumeChannelOf(clip), panChannelOf(clip)]) {
    if (each) out.push(each);
  }
  out.push(...effectChannels(clip));
  return out;
}

/** The motion channels of a clip: one per value it keys, on the clip's own clock. A switched-off animation is a channel
 *  with `enabled: false`, so its frames stay drawn and editable and only stop moving the picture. */
export function motionChannels(clip: ChannelClip, keyframes?: Record<string, string>): KeyframeChannel[] {
  const clipId = clip.id ?? '';
  /* an animation is named `<clip id>--<property>`: without an id nothing can name one */
  if (!clipId) return [];
  const motion = readMotion({ id: clipId, style: clip.style }, keyframes);
  const off = readMotionOff({ id: clipId, style: clip.style }, keyframes);
  const out: KeyframeChannel[] = [];
  const push = (prop: MotionProp, key: string, label: string, points: KeyframePoint[], enabled = true): void => {
    if (!points.length) return;
    const range = MOTION_RANGE[prop];
    out.push({ clipId, kind: 'transform', key, label, min: range.min, max: range.max, unit: range.unit, clock: 'clip', enabled, points });
  };
  for (const prop of ['translate', 'scale', 'rotate', 'opacity'] as const) {
    const keys = motion[prop] ?? off[prop] ?? [];
    if (!keys.length) continue;
    const enabled = !off[prop];
    if (prop === 'translate') {
      /* the two axes are one animation: each is a channel of its own, so a value stays a number */
      const axis = (index: 0 | 1): KeyframePoint[] => keys.map((key) => {
        const value = Array.isArray(key.v) ? key.v[index] : 0;
        return { at: key.t, value, ...(key.ease ? { ease: key.ease } : {}) };
      });
      push(prop, 'translate.x', 'translate x', axis(0), enabled);
      push(prop, 'translate.y', 'translate y', axis(1), enabled);
      continue;
    }
    push(prop, prop, prop, keys.map((key) => ({
      at: key.t,
      value: Array.isArray(key.v) ? key.v[0] : key.v,
      ...(key.ease ? { ease: key.ease } : {}),
    })), enabled);
  }
  return out;
}

/** The clip's speed as a curve of the source (`speedCurve`), on the source's clock. */
export function speedChannelOf(clip: ChannelClip): KeyframeChannel | null {
  const curve = clip.speedCurve;
  if (!curve?.length) return null;
  const points = curve.map((point) => ({ at: point.at, value: point.speed }));
  if (points.length < 2) return null;
  return {
    clipId: clip.id ?? '', kind: 'speed', key: 'speed', label: 'speed',
    min: SPEED_MIN, max: SPEED_MAX, unit: '\u00d7', clock: 'source-local', points,
  };
}

/** The clip's time remap as the source second shown at each output second, on the clip's clock (`outTime` is one). */
export function timeRemapChannelOf(clip: ChannelClip): KeyframeChannel | null {
  const remap = clip.timeRemap;
  if (!remap?.keyframes?.length) return null;
  const points = [...remap.keyframes]
    .filter((key) => Number.isFinite(key.outTime) && Number.isFinite(key.srcTime))
    .sort((a, b) => a.outTime - b.outTime)
    .map((key) => ({ at: key.outTime, value: key.srcTime }));
  if (points.length < 2) return null;
  const end = clip.time?.[1];
  return {
    clipId: clip.id ?? '', kind: 'speed', key: 'timeRemap', label: 'time remap',
    min: 0, max: typeof end === 'number' && Number.isFinite(end) ? end : Number.POSITIVE_INFINITY, unit: 's', clock: 'clip', points,
  };
}

/** The clip's curve slot key for the speed view of its time remap; its values are percentages (100 = real time). */
export const TIME_REMAP_SPEED_KEY = 'timeRemapSpeed';

/** The top of the speed band's axis, in percent: 100 sits in the middle of the plot, and a faster clip raises the top. */
export const SPEED_BAND_MAX = 200;

/**
 * The clip's time remap as the speed it plays at, on the clip's clock (`at` is an output second, `value` a percentage of
 * real time). A clip with no remap reads as the one speed it plays at, so its band is a line at that speed; a remapped
 * clip reads what `sampleTimeRemap` — the authority — plays at each of its output keyframes. Null when the clip has no
 * length to play over. This is the same `timeRemap` model `timeRemapChannelOf` reads, seen as speed instead of source
 * seconds; both are adapters, neither is a second place the film is stored.
 */
export function timeRemapSpeedChannelOf(clip: ChannelClip): KeyframeChannel | null {
  const remap = clip.timeRemap;
  const keys = [...(remap?.keyframes ?? [])]
    .filter((key) => Number.isFinite(key.outTime) && Number.isFinite(key.srcTime))
    .sort((a, b) => a.outTime - b.outTime)
    .filter((key, index, all) => index === 0 || key.outTime - all[index - 1]!.outTime >= 0.001);
  const span = sourceLengthOfClip(clip) ?? Math.max(0.001, ...keys.map((key) => key.srcTime));
  const still = typeof clip.speed === 'number' && Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  let points: KeyframePoint[];
  let duration: number;
  if (remap && keys.length >= 2) {
    duration = timeRemapDuration(remap, span);
    points = keys.map((key) => ({
      at: key.outTime,
      value: Math.abs(sampleTimeRemap(remap, key.outTime, span).speedPercent),
    }));
  } else {
    duration = span / still;
    points = [{ at: 0, value: still * 100 }, { at: duration, value: still * 100 }];
  }
  if (points.length < 2 || !(duration > 0)) return null;
  const top = Math.max(SPEED_BAND_MAX, ...points.map((point) => Math.ceil(point.value / 100) * 100));
  return {
    clipId: clip.id ?? '', kind: 'speed', key: TIME_REMAP_SPEED_KEY, label: 'speed',
    min: 0, max: top, unit: '%', clock: 'clip', points,
  };
}

/** The clip's keyframed loudness (`volumeCurve`), on the source's clock. */
export function volumeChannelOf(clip: ChannelClip): KeyframeChannel | null {
  const curve = clip.volumeCurve;
  if (!curve?.length) return null;
  const points = curve.map((point) => ({ at: point.at, value: point.gainDb, ...(point.interp ? { ease: VOLUME_EASE_OF_INTERP[point.interp] } : {}) }));
  if (points.length < 2) return null;
  return {
    clipId: clip.id ?? '', kind: 'volume', key: 'gainDb', label: 'volume',
    min: GAIN_DB_MIN, max: GAIN_DB_MAX, unit: 'dB', clock: 'source-local', points,
  };
}

/**
 * The clip's pan, on its source's clock: its `panCurve` keyframes (film.html's own pan keyframes, the same shape and
 * clock as `volumeCurve`), else the one `panner.balance` it keeps — a channel of one point, at the head: a curve editor
 * draws it flat and the first point a hand adds turns it into a curve. A clip at the centre and with no curve says
 * nothing: the slot draws its own flat line there.
 */
export function panChannelOf(clip: ChannelClip): KeyframeChannel | null {
  const curve = clip.panCurve;
  if (Array.isArray(curve) && curve.length >= 2) {
    const points = curve.map((point) => ({
      at: point.at,
      value: point.value,
      ...(point.interp ? { ease: VOLUME_EASE_OF_INTERP[point.interp] } : {}),
    }));
    return {
      clipId: clip.id ?? '', kind: 'pan', key: 'balance', label: 'pan',
      min: -1, max: 1, unit: '', clock: 'source-local', points,
    };
  }
  const balance = clip.panner?.balance;
  if (typeof balance !== 'number' || !Number.isFinite(balance) || balance === 0) return null;
  return {
    clipId: clip.id ?? '', kind: 'pan', key: 'balance', label: 'pan',
    min: -1, max: 1, unit: '', clock: 'clip', points: [{ at: 0, value: balance }],
  };
}

/**
 * The channels of the clip's effects: one per keyframed number, each on the source's clock (`fx` keyframes are seconds
 * of the source). A parameter's range, unit and name are the effect's own, as the registry declares them; an effect this
 * build does not know still gets a channel — its keyframes are in the film and would otherwise be invisible and
 * uneditable — with a range wide enough to hold any of its values.
 */
export function effectChannels(clip: ChannelClip): KeyframeChannel[] {
  const out: KeyframeChannel[] = [];
  for (const inst of clip.fx?.effects ?? []) {
    for (const [param, keys] of keyframeEntries(inst as EffectInstance)) {
      const points: KeyframePoint[] = [];
      for (const key of keys) {
        if (typeof key.value !== 'number' || !Number.isFinite(key.value)) continue;
        const ease = easeOfEffectKey(key);
        points.push({ at: key.t, value: key.value, ...(ease ? { ease } : {}) });
      }
      if (!points.length) continue;
      const spec = effectDefOf(inst.effectId)?.params.find((each) => each.key === param);
      out.push({
        clipId: clip.id ?? '',
        kind: 'effect',
        key: `effect.${inst.id}.${param}`,
        label: `${inst.label ?? inst.effectId} · ${spec?.label ?? param}`,
        min: spec?.min ?? -Number.MAX_VALUE,
        max: spec?.max ?? Number.MAX_VALUE,
        unit: spec?.unit ?? '',
        clock: 'source',
        enabled: !isKeyframeOff(inst as EffectInstance, param),
        points,
      });
    }
  }
  return out;
}

/* ── writing ──────────────────────────────────────────────────────────────── */

/**
 * The clip's fields with one channel's points written back into the model that holds them, or null when they cannot be
 * written (a channel whose model needs points it does not have, or one this build does not write). Nothing else on the
 * clip changes: a value the channel does not own is carried over as it was.
 */
export function withChannel(
  clip: ChannelClip, keyframes: Record<string, string> | undefined, channel: KeyframeChannel,
): ChannelWrite | null {
  if (channel.kind === 'transform') return writeMotionChannel(clip, keyframes, channel);
  if (channel.kind === 'volume') return writeVolumeChannel(clip, channel);
  if (channel.kind === 'pan') return writePanChannel(clip, channel);
  if (channel.kind === 'speed') {
    if (channel.key === 'timeRemap') return writeTimeRemapChannel(clip, channel);
    if (channel.key === TIME_REMAP_SPEED_KEY) return writeTimeRemapSpeedChannel(clip, channel);
    return writeSpeedChannel(clip, channel);
  }
  if (channel.kind === 'effect') return writeEffectChannel(clip, channel);
  return null;
}

/** The rule a stored volume point's segment follows, in the one vocabulary (plan: `interp` is the file's). */
const VOLUME_EASE_OF_INTERP: Record<string, string> = {
  hold: 'hold', easeIn: 'ease-in', easeOut: 'ease-out', easeInOut: 'ease-in-out', linear: 'linear',
};
const INTERP_OF_VOLUME_EASE: Record<string, VolumePoint['interp'] & string> = {
  hold: 'hold', 'ease-in': 'easeIn', 'ease-out': 'easeOut', 'ease-in-out': 'easeInOut',
};
const EFFECT_EASES = ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const;

/** A stored effect point's rule: its named ease, or its own curve (E-15) as CSS spells it. */
function easeOfEffectKey(key: Keyframe): string | undefined {
  if (key.curve) return `cubic-bezier(${key.curve.join(', ')})`;
  return key.ease && key.ease !== 'linear' ? key.ease : undefined;
}

/** A rule read back as an effect point wants it: a named ease, or a curve of four numbers. */
function effectEaseOf(ease: string | undefined): { ease?: Keyframe['ease']; curve?: EaseCurve } | null {
  if (!ease || ease === 'linear') return { ease: 'linear' };
  if ((EFFECT_EASES as readonly string[]).includes(ease)) return { ease: ease as Keyframe['ease'] };
  const m = /^cubic-bezier\(([^)]+)\)$/.exec(ease.trim());
  if (!m) return null;
  const numbers = m[1]!.split(',').map((n) => Number.parseFloat(n.trim()));
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) return null;
  return { curve: numbers as unknown as EaseCurve };
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Points as a stored curve takes them: whole milliseconds, oldest first, one point per millisecond, inside the value's
 * range, and the first at 0 (a film's curve names the source from its in point, so its first point is there). Null when
 * fewer than two points are left: a curve of one point is not a curve the format reads.
 */
function curvePointsOf(points: readonly KeyframePoint[], min: number, max: number, endLimit?: number): KeyframePoint[] | null {
  const kept = points
    .filter((point) => Number.isFinite(point.at) && Number.isFinite(point.value))
    .map((point) => ({
      at: Math.round(Math.max(0, point.at) * 1000) / 1000,
      value: clamp(point.value, min, max),
      ...(point.ease && point.ease !== 'linear' ? { ease: point.ease } : {}),
    }))
    .sort((a, b) => a.at - b.at)
    .filter((point, index, all) => index === 0 || point.at - all[index - 1]!.at >= 0.001);
  if (kept.length < 2 || endLimit != null && kept.at(-1)!.at >= endLimit) return null;
  kept[0] = { ...kept[0]!, at: 0 };
  while (kept.length > 128) {
    let best = 1;
    let gap = Infinity;
    for (let i = 1; i < kept.length - 1; i += 1) {
      const nearest = Math.min(kept[i]!.at - kept[i - 1]!.at, kept[i + 1]!.at - kept[i]!.at);
      if (nearest < gap) { gap = nearest; best = i; }
    }
    kept.splice(best, 1);
  }
  return kept;
}

const sourceLengthOfClip = (clip: ChannelClip): number | undefined => {
  const time = clip.time ?? [];
  return time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!) ? time[1]! - time[0]! : undefined;
};

function writeVolumeChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  if (channel.points.some((point) => point.ease?.startsWith('cubic-bezier('))) return null;
  const points = curvePointsOf(channel.points, channel.min, channel.max, sourceLengthOfClip(clip));
  if (!points) return null;
  const volumeCurve: VolumePoint[] = points.map((point) => ({
    at: point.at,
    gainDb: point.value,
    ...(point.ease && INTERP_OF_VOLUME_EASE[point.ease] ? { interp: INTERP_OF_VOLUME_EASE[point.ease] } : {}),
  }));
  return { clip: { id: channel.clipId, volumeCurve } };
}

function writeSpeedChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  if (channel.points.some((point) => point.ease && point.ease !== 'linear')) return null;
  const points = curvePointsOf(channel.points, channel.min, channel.max, sourceLengthOfClip(clip));
  if (!points) return null;
  return { clip: { id: channel.clipId, speedCurve: points.map((point) => ({ at: point.at, speed: point.value })) } };
}

/**
 * A pan: its whole curve when the points name one (film.html's `panCurve`, equal power as the curve is read), else the
 * one balance the format also holds — a static pan, written as `pan` mode so it sounds as the curve's flat line does.
 */
function writePanChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  if (channel.points.some((point) => point.ease?.startsWith('cubic-bezier('))) return null;
  const points = curvePointsOf(channel.points, channel.min, channel.max, sourceLengthOfClip(clip));
  if (!points) return null;
  /* more than two points (or two at different values) is a curve; two equal values are one static pan */
  const flat = points.length === 2 && Math.abs(points[0]!.value - points[1]!.value) < 1e-9;
  if (!flat) {
    const panCurve: PanPoint[] = points.map((point) => ({
      at: point.at,
      value: Math.round(clamp(point.value, channel.min, channel.max) * 1000) / 1000,
      ...(point.ease && INTERP_OF_VOLUME_EASE[point.ease] ? { interp: INTERP_OF_VOLUME_EASE[point.ease] } : {}),
    }));
    return { clip: { id: channel.clipId, panCurve } };
  }
  const balance = clamp(points[0]!.value, channel.min, channel.max);
  return {
    clip: {
      id: channel.clipId,
      /* null takes the curve away: a flat pan is the constant panner's, not a curve of two equal points */
      panCurve: null as unknown as undefined,
      panner: { balance, mode: clip.panner?.mode ?? 'pan' },
    },
  };
}

/**
 * A time remap from the channel's points: each point is an output second (`at`) and the source second shown at it.
 * A point at an output second the remap already has keeps that key's handles and interpolation — they say how the curve
 * travels, which a point of a channel does not — and a new one is linear with both handles at rest.
 */
function writeTimeRemapChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  const points = [...channel.points]
    .filter((point) => Number.isFinite(point.at) && Number.isFinite(point.value))
    .sort((a, b) => a.at - b.at)
    .filter((point, index, all) => index === 0 || point.at - all[index - 1]!.at >= 0.001)
    .map((point) => ({ at: Math.round(Math.max(0, point.at) * 1000) / 1000, value: Math.max(0, point.value) }));
  if (points.length < 2) return null;
  const before = clip.timeRemap;
  const keyframes: TimeRemapKeyframe[] = points.map((point, index) => {
    const kept = before?.keyframes?.find((key) => Math.abs(key.outTime - point.at) <= 0.001);
    if (kept) return { ...kept, outTime: point.at, srcTime: point.value };
    return {
      id: `k${index + 1}`,
      outTime: point.at,
      srcTime: point.value,
      inHandle: { dx: 0, dy: 0 },
      outHandle: { dx: 0, dy: 0 },
      inType: 'linear',
      outType: 'linear',
    };
  });
  return {
    clip: {
      id: channel.clipId,
      timeRemap: {
        clipId: before?.clipId ?? channel.clipId,
        enable: before?.enable ?? true,
        interpMode: before?.interpMode ?? 'nearest',
        reverse: before?.reverse ?? false,
        audioFollow: before?.audioFollow ?? false,
        keyframes,
      },
    },
  };
}

/**
 * A time remap from a speed channel: each point is an output second (`at`) and the speed played there (`value`, percent
 * of real time). Between two points the source travels the trapezoid of the two speeds — speed ramps straight from one
 * to the next — and each key keeps that ramp's tangents as its handles, so `sampleTimeRemap` reads the same speeds back
 * instead of an approximation. A reversed remap keeps running backwards from the source's end. Speeds clamp to the
 * format's own range and the source's length; a ramp that asks for source past the end is cut there, which the next read
 * shows as the slower speed it really plays.
 */
function writeTimeRemapSpeedChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  const points = [...channel.points]
    .filter((point) => Number.isFinite(point.at) && Number.isFinite(point.value))
    .sort((a, b) => a.at - b.at)
    .filter((point, index, all) => index === 0 || point.at - all[index - 1]!.at >= 0.001)
    .slice(0, 128)
    .map((point) => ({
      at: roundMs(Math.max(0, point.at)),
      speed: clamp(point.value, 0, SPEED_MAX * 100) / 100,
    }));
  if (points.length < 2) return null;
  const before = clip.timeRemap;
  const length = sourceLengthOfClip(clip);
  const end = length && length > 0 ? length : Math.max(0.001, ...points.map((point) => point.at));
  const reverse = before?.reverse === true;
  const src: number[] = [reverse ? end : 0];
  for (let index = 1; index < points.length; index += 1) {
    const span = points[index]!.at - points[index - 1]!.at;
    const travelled = (points[index - 1]!.speed + points[index]!.speed) / 2 * span;
    src.push(clamp(src[index - 1]! + (reverse ? -travelled : travelled), 0, end));
  }
  const keyframes: TimeRemapKeyframe[] = points.map((point, index) => {
    const beforeSpan = index > 0 ? point.at - points[index - 1]!.at : 0;
    const afterSpan = index < points.length - 1 ? points[index + 1]!.at - point.at : 0;
    const inDx = beforeSpan / 3;
    const outDx = afterSpan / 3;
    const direction = reverse ? -1 : 1;
    return {
      id: `k${index + 1}`,
      outTime: point.at,
      srcTime: roundMs(src[index]!),
      inHandle: { dx: roundMs(inDx), dy: roundMs(index > 0 ? direction * point.speed * inDx : 0) },
      outHandle: { dx: roundMs(outDx), dy: roundMs(index < points.length - 1 ? direction * point.speed * outDx : 0) },
      inType: index > 0 ? 'bezier' : 'linear',
      outType: index < points.length - 1 ? 'bezier' : 'linear',
    };
  });
  return {
    clip: {
      id: channel.clipId,
      timeRemap: {
        clipId: before?.clipId ?? channel.clipId,
        enable: before?.enable ?? true,
        interpMode: before?.interpMode ?? 'nearest',
        reverse,
        audioFollow: before?.audioFollow ?? false,
        keyframes,
      },
    },
  };
}

const roundMs = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * A motion channel written back into the clip's CSS: the keys of that property at the channel's seconds, its other
 * properties as they were (`writeMotion` rewrites only Studio's own animations and the film's `@keyframes`).
 */
function writeMotionChannel(
  clip: ChannelClip, keyframes: Record<string, string> | undefined, channel: KeyframeChannel,
): ChannelWrite | null {
  const clipId = channel.clipId;
  if (!clipId) return null;
  const [prop, axis] = channel.key.split('.') as [MotionProp, 'x' | 'y' | undefined];
  const before = readMotion({ id: clipId, style: clip.style }, keyframes);
  const off = readMotionOff({ id: clipId, style: clip.style }, keyframes);
  /* every property the clip keys, switched off or not, so a write of one leaves the others exactly as they were */
  const motion: Motion = { ...before, ...off };
  const old = motion[prop] ?? [];
  const range = MOTION_RANGE[prop];
  const keys: Key[] = [];
  for (const point of [...channel.points].sort((a, b) => a.at - b.at)) {
    if (!Number.isFinite(point.at) || !Number.isFinite(point.value)) continue;
    const at = Math.round(Math.max(0, point.at) * 1000) / 1000;
    if (keys.length && at - keys[keys.length - 1]!.t < 0.001) continue;
    const value = clamp(point.value, range.min, range.max);
    /* the axis this channel does not own keeps the value it already had there, so a pair of channels round-trips */
    let written: number | [number, number] = value;
    if (prop === 'translate') {
      const pair = motionAt('translate', old, at);
      const kept: [number, number] = Array.isArray(pair) ? [pair[0], pair[1]] : [0, 0];
      kept[axis === 'y' ? 1 : 0] = value;
      written = kept;
    }
    keys.push({ t: at, v: written, ...(point.ease && point.ease !== 'linear' ? { ease: point.ease } : {}) });
  }
  if (keys.length) motion[prop] = keys;
  else delete motion[prop];
  /* the switch: a property off stays off (its frames kept), one switched on is an animation again, a cleared one is neither */
  const offProps = MOTION_PROPS.filter((each) => each !== prop && Boolean(off[each]) && Boolean(motion[each]?.length));
  if (keys.length && channel.enabled === false) offProps.push(prop);
  /* only the clip's style and the film's @keyframes change: the rest of the clip is the caller's to keep */
  const written = writeMotion({ id: clipId, style: clip.style }, motion, offProps);
  return { clip: { id: clipId, style: written.style }, keyframes: written.keyframes };
}

/**
 * An effect parameter written back into its instance's keyframes (the value at each of the channel's source seconds,
 * its rule, and every other parameter as it was). A parameter the chain no longer carries, or one whose effect has
 * gone, writes nothing.
 */
function writeEffectChannel(clip: ChannelClip, channel: KeyframeChannel): ChannelWrite | null {
  const parts = channel.key.split('.');
  if (parts.length < 3 || parts[0] !== 'effect') return null;
  const instId = parts[1]!;
  const param = parts.slice(2).join('.');
  const effects = clip.fx?.effects;
  const instance = effects?.find((inst) => inst.id === instId);
  if (!effects || !instance) return null;
  const points = [...channel.points]
    .filter((point) => Number.isFinite(point.at) && Number.isFinite(point.value))
    .sort((a, b) => a.at - b.at)
    .filter((point, index, all) => index === 0 || point.at - all[index - 1]!.at > 0.0005)
    .map((point) => ({ at: Math.max(0, point.at), value: point.value, ease: effectEaseOf(point.ease) }));
  if (!points.length) {
    /* clearing a channel: the parameter loses its frames (and its switch), which one undo puts back */
    const cleared = clearKeyframes(instance, param);
    if (cleared === instance) return null;
    return { clip: { id: channel.clipId, fx: { effects: effects.map((each) => (each.id === instId ? cleared : each)) } } };
  }
  const keyframes: Keyframe[] = points.map((point) => ({
    t: Math.round(point.at * 1000) / 1000,
    value: point.value,
    ...(point.ease?.curve ? { curve: point.ease.curve } : { ease: point.ease?.ease ?? 'linear' }),
  }));
  /* the animation switch, kept beside the frames: off keeps them and only stops them driving the value */
  const off = new Set(instance.keyframesOff ?? []);
  if (channel.enabled === false) off.add(param);
  else off.delete(param);
  const next: EffectInstance = {
    ...instance,
    keyframes: { ...(instance.keyframes ?? {}), [param]: keyframes },
    keyframesOff: off.size ? [...off].sort() : undefined,
  };
  return { clip: { id: channel.clipId, fx: { effects: effects.map((each) => (each.id === instId ? next : each)) } } };
}
