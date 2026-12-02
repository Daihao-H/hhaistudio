/**
 * A clip's fades on the timeline: the handles at its ends, on the bottom of its picture or the top of its waveform,
 * dragged inward. Where a handle sits is where its fade ends; nothing else is drawn for them.
 *
 * A fade is kept in film.html as the clip's own entry of its `overrides` (`{ "fade": [in, out] }`, seconds; see
 * SPEC §1): the timeline writes it with the `fade` prop (studio/server/ops.mjs), one edit for the clip and the clips
 * linked to it, so a picture and the sound taken off it fade together.
 *
 * Pure: the timeline draws a drag's fade from here while the hand is still on the handle, and writes it on release.
 */
import type { Op } from '../api.ts';
import { clipFade } from '../../../../src/film-doc.mjs';

/** In and out, in ms. */
export type FadeMs = readonly [number, number];
export type FadeEdge = 'in' | 'out';

/** A clip's authored fades in ms, or null when it has no fade entry (an explicit `[0, 0]` is kept). */
export function authoredFadeMsOf(clip: { overrides?: readonly unknown[] } | null | undefined): FadeMs | null {
  const fade = clipFade(clip);
  return fade ? [Math.round(fade[0] * 1000), Math.round(fade[1] * 1000)] : null;
}

/** A clip's fades in ms (`[0, 0]` without any), from its film.html row. */
export function fadeMsOf(clip: { overrides?: readonly unknown[] } | null | undefined): FadeMs {
  return authoredFadeMsOf(clip) ?? [0, 0];
}

/**
 * The fade a handle dragged to `pointerMs` sets on a clip over `[startMs, endMs)`: from its start (in) or back from
 * its end (out), on the frame grid (`frameMs` a frame), never past where the other fade begins, never below 0.
 */
export function fadeFromPointer(edge: FadeEdge, pointerMs: number, clip: { startMs: number; endMs: number }, other: number, frameMs: number): number {
  const room = Math.max(0, clip.endMs - clip.startMs - other);
  const raw = edge === 'in' ? pointerMs - clip.startMs : clip.endMs - pointerMs;
  const snapped = frameMs > 0 ? Math.round(raw / frameMs) * frameMs : raw;
  /* a whole frame less when the frame nearest does not fit, so it stays on the grid */
  const fit = snapped > room && frameMs > 0 ? Math.floor(room / frameMs) * frameMs : snapped;
  /* to the microsecond: frames of 33.33… ms gather float noise */
  return Math.round(Math.max(0, Math.min(room, fit)) * 1000) / 1000;
}

/**
 * A clip's fade gain at `localMs` into its `lengthMs`, 0…1: the same straight ramps the player schedules
 * (`player.fadeSteps`) and the mix draws, so the waveform's curve shows what is heard. No fade (or no length): 1.
 */
export function fadeGainAt(localMs: number, lengthMs: number, fade: FadeMs | null | undefined): number {
  if (!fade || !(lengthMs > 0)) return 1;
  const u = Math.max(0, Math.min(lengthMs, localMs));
  let gain = 1;
  if (fade[0] > 0) gain = Math.min(gain, u / fade[0]);
  if (fade[1] > 0) gain = Math.min(gain, (lengthMs - u) / fade[1]);
  return Math.max(0, Math.min(1, gain));
}

/**
 * Where a fade's handle sits in a clip `widthPx` wide: px from its left edge, where the fade ends, but never nearer
 * either end than `insetPx`, so the handle stays inside the clip (a short fade ends under it).
 */
export function fadeHandleX(edge: FadeEdge, fadeMs: number, widthPx: number, pxPerMs: number, insetPx = 0): number {
  const inset = Math.min(insetPx, widthPx / 2);
  const px = Math.max(inset, Math.min(widthPx - inset, fadeMs * pxPerMs));
  return edge === 'in' ? px : widthPx - px;
}

/** A clip as a fade edit sees it. */
export interface FadeClip { id: string; startMs: number; endMs: number; fade: FadeMs; locked?: boolean }

/**
 * One fade set on a clip and on the clips going with it (`with`: those linked to it, unless ⌥), each that has the same
 * edge within `tolMs` of the clip's: a picture and its sound end together, so they fade together. Fitted to each one's
 * length; none on a locked track. The edits film.html takes, by clip id.
 */
export function fadeEdits(edge: FadeEdge, ms: number, clip: FadeClip, others: readonly FadeClip[] = [], tolMs = 1): { clip: string; prop: 'fade'; value: [number, number] | null }[] {
  const at = (c: FadeClip) => (edge === 'in' ? c.startMs : c.endMs);
  const all = [clip, ...others.filter((c) => c.id !== clip.id && Math.abs(at(c) - at(clip)) <= tolMs)];
  return all.filter((c) => !c.locked).flatMap((c) => {
    const len = c.endMs - c.startMs;
    const other = edge === 'in' ? c.fade[1] : c.fade[0];
    const own = Math.max(0, Math.min(ms, len - other));
    const next: [number, number] = edge === 'in' ? [own, c.fade[1]] : [c.fade[0], own];
    if (Math.round(next[0]) === Math.round(c.fade[0]) && Math.round(next[1]) === Math.round(c.fade[1])) return [];
    return [{ clip: c.id, prop: 'fade' as const, value: next[0] === 0 && next[1] === 0 ? null : [secs(next[0]), secs(next[1])] }];
  });
}

/** The edit of fades as an operation (one write, one undo step); null when nothing changes. */
export function fadeOp(edits: ReturnType<typeof fadeEdits>): Op | null {
  return edits.length ? { op: 'props', edits } : null;
}

/**
 * A default fade at both ends of each clip (⇧⌘D, as Premiere's audio transition): `ms` where the clip is long enough,
 * halved so neither crosses the other on a short one. One edit each; the caller writes them together.
 */
export function defaultFadeEdits(clips: readonly FadeClip[], ms: number): { clip: string; prop: 'fade'; value: [number, number] | null }[] {
  return clips.filter((c) => !c.locked).flatMap((c) => {
    const len = Math.max(0, c.endMs - c.startMs);
    const inMs = Math.min(ms, len / 2);
    const outMs = Math.min(ms, len - inMs);
    if (Math.round(inMs) === Math.round(c.fade[0]) && Math.round(outMs) === Math.round(c.fade[1])) return [];
    return [{ clip: c.id, prop: 'fade' as const, value: inMs === 0 && outMs === 0 ? null : [secs(inMs), secs(outMs)] as [number, number] }];
  });
}

/** ms → seconds to the millisecond, as film.html keeps them. */
export const secs = (ms: number): number => Math.round(ms) / 1000;
