/**
 * The model's reserved extension points for track-level animation (plan M5-7).
 *
 * Every keyframe Studio reads today belongs to a clip: `keyframe-model.ts` turns a clip's motion, speed, volume curve,
 * pan and effect parameters into channels, and the timeline, the curve editor and export share those. A track has no
 * animatable value of its own — film.html's tracks are plain `<section>` elements (SPEC.md §1) — so a track's volume,
 * a track's opacity, and the spatial curve a clip's movement follows are not in the format.
 *
 * This module fixes the shape those two features will take and says at runtime that neither is implemented. It reads
 * and writes nothing: the clip-level channels `channelsOf` returns are exactly the same before and after importing it.
 *
 *   - Track control lines: `trackChannelsOf` is the reader and `withTrackChannel` the writer. Both are empty/null by
 *     construction because no stored model holds a track line, and a track may not even have an `id` to key one by.
 *   - Spatial motion paths: `motionPathOf` is the reader and `withMotionPath` the writer, both null. `translate` stays
 *     two scalar channels (`translate.x`, `translate.y`) whose segments interpolate independently; a path whose points
 *     carry spatial tangents is a different interpolation, not another reading of those two channels.
 *
 * Pure: no DOM, no React, no document writes.
 */
import { GAIN_DB_MAX, GAIN_DB_MIN } from '../../../../../src/volume-curve.mjs';
import type { Easing, Handle2D } from './types.ts';

/* ── a track's control lines ──────────────────────────────────────────────── */

/** What a track could animate: its volume fader and its opacity control line. */
export type TrackChannelProp = 'volume' | 'opacity';

/**
 * One point of a track control line. A track is laid on the film rather than on a clip, so its clock is the film's;
 * `easing` is the same segment vocabulary clip channels use.
 */
export interface TrackKeyframePoint {
  /** A film second. */
  t: number;
  value: number;
  easing: Easing;
}

/**
 * A track's control line, shaped like `KeyframeChannel` minus the clip: the values the timeline would draw, the curve
 * editor would edit and export would map. No reader returns one today; the fields fix what a reader must produce once
 * the format can carry it.
 */
export interface TrackChannel {
  /** The `<section>`'s `id`. A track without one cannot be named, which is one decision the format needs first. */
  trackId: string;
  prop: TrackChannelProp;
  enabled: boolean;
  min: number;
  max: number;
  unit: string;
  clock: 'film';
  /** Oldest first, on the film clock. */
  points: readonly TrackKeyframePoint[];
  valueAt(filmSeconds: number): number;
}

/** The range a track value stays in, the same the per-clip channel of that value keeps. */
export const TRACK_CHANNEL_RANGE: Readonly<Record<TrackChannelProp, { min: number; max: number; unit: string }>> =
  Object.freeze({
    volume: Object.freeze({ min: GAIN_DB_MIN, max: GAIN_DB_MAX, unit: 'dB' }),
    opacity: Object.freeze({ min: 0, max: 1, unit: '' }),
  });

/** The clock a track control line is keyed on. */
export const TRACK_CHANNEL_CLOCK = 'film' as const;

/** What a reader is given to find a track: film.html's `<section>` as the timeline modelled it. */
export interface TrackLike {
  id?: string;
  hidden?: boolean;
  muted?: boolean;
  locked?: boolean;
}

/**
 * The track-level channels of a film's tracks: none today. No stored model carries a track control line, and film.html
 * has no attribute for one, so the reader is empty by construction rather than by a missing call site — the timeline
 * calls this seam and gets the clip-only list it has always had.
 */
export function trackChannelsOf(_tracks: readonly TrackLike[]): TrackChannel[] {
  return [];
}

/** Write a track channel back into its track: null, because no field can carry one until the format defines it. */
export function withTrackChannel(_track: TrackLike, _channel: TrackChannel): null {
  return null;
}

/* ── a clip's spatial motion path ─────────────────────────────────────────── */

/** A position on the stage, in the coordinates `transform.ts` uses. */
export interface MotionPathValue {
  x: number;
  y: number;
}

/**
 * One point of a spatial path: where the clip's anchor is at a clip second, its temporal easing, and the spatial
 * tangents that make the path a curve. The tangents are the extension the two scalar translate channels cannot hold.
 */
export interface MotionPathPoint {
  /** A second on the clip's own clock, as `translate.x` / `translate.y` are. */
  t: number;
  value: MotionPathValue;
  easing: Easing;
  /** The spatial tangent arriving at this point, from the point before it. */
  in?: Handle2D;
  /** The spatial tangent leaving this point, towards the point after it. */
  out?: Handle2D;
}

/** A clip's whole spatial path: one channel of 2D values instead of two channels of one axis each. */
export interface MotionPathChannel {
  clipId: string;
  enabled: boolean;
  /** Oldest first, on the clip clock. */
  points: readonly MotionPathPoint[];
  positionAt(clipSeconds: number): MotionPathValue;
}

/** A clip's spatial path, if the model holds one: null, because nothing stores one today. */
export function motionPathOf(_clip: { id?: string }): MotionPathChannel | null {
  return null;
}

/** Write a spatial path back into its clip: null, because the format has no field for one. */
export function withMotionPath(_clip: { id?: string }, _path: MotionPathChannel): null {
  return null;
}

/* ── what is reserved, said at runtime ────────────────────────────────────── */

/** The features this module reserves. */
export type ReservedAnimationFeature = 'track-volume' | 'track-opacity' | 'spatial-motion-path';

/** Whether a reserved feature is implemented, and why not when it is not. */
export interface AnimationFeatureSupport {
  implemented: boolean;
  reason: string;
}

/**
 * The support matrix the UI, the docs and the tests read. Every entry is unimplemented in this version; a later change
 * flips one and must update the docs in the same commit, because the reason says what is missing.
 */
export const ANIMATION_FEATURE_SUPPORT: Readonly<Record<ReservedAnimationFeature, AnimationFeatureSupport>> =
  Object.freeze({
    'track-volume': Object.freeze({
      implemented: false,
      reason: 'film.html keys volume per clip (volume/volumecurve); a track is a plain <section> with no volume line and may have no id to key one by',
    }),
    'track-opacity': Object.freeze({
      implemented: false,
      reason: 'film.html keys opacity through a clip\'s own animation/style; a track has no opacity control line and Studio writes none',
    }),
    'spatial-motion-path': Object.freeze({
      implemented: false,
      reason: 'translate is keyed as two independent scalar channels (translate.x, translate.y); no model stores a path with spatial tangents, and preview CSS and the export map interpolate neither',
    }),
  });
