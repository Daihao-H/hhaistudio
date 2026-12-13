/**
 * The edit-point transition model (plan §4.4). A transition binds the two clips on either side of a cut, so an
 * overlap introduced by an automatic crossfade is a transition, not two clips sharing a track.
 *
 * Pure data: no DOM, no writes. Preview and ffmpeg mapping arrive in M2; this file fixes the shape and the duration
 * bound they share.
 */
import type { Easing } from '../animation/types.ts';
import { CROSSFADE_MAX_MS } from '../../../../../src/film-doc.mjs';

export type TransitionType = 'crossfade' | 'dissolve' | 'dip-black' | 'dip-white' | 'move' | 'wipe' | 'zoom' | 'push' | 'custom';

export interface Transition {
  id: string;
  leftClipId: string;
  rightClipId: string;
  /** Film milliseconds. */
  durationMs: number;
  type: TransitionType;
  easing: Easing;
  params: Record<string, string | number | boolean>;
  enabled: boolean;
}

export const DEFAULT_TRANSITION_MS = CROSSFADE_MAX_MS;

/**
 * A transition may take at most half of the shorter neighbour, so neither side is consumed whole, and at most
 * CROSSFADE_MAX_MS (ten seconds) — the cap a same-track stack is held to, since a transition is that overlap; 0 means
 * the cut has no room for one. Rounded to whole milliseconds.
 */
export function clampTransitionMs(durationMs: number, leftMs: number, rightMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const shorter = Math.min(Math.max(0, leftMs), Math.max(0, rightMs));
  return Math.max(0, Math.round(Math.min(durationMs, shorter / 2, CROSSFADE_MAX_MS)));
}
