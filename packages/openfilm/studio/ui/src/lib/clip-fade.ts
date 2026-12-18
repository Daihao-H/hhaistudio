/**
 * A clip's fades on the timeline: the handles at its ends, on the bottom of its picture or the top of its waveform,
 * dragged inward. Where a handle sits is where its fade ends; nothing else is drawn for them.
 *
 * A fade is kept in film.html as the clip's own entry of its `overrides` (`{ "fade": [in, out] }`, seconds; see
 * SPEC §1): the timeline writes it with the `fade` prop (studio/server/ops.mjs), one edit for the clip and the clips
 * linked to it, so a picture and the sound taken off it fade together.
 *
 * A fade dragged to zero is written as `[0, 0]` with its `manual` side set: the author asked for a hard cut there,
 * not for the fade to be taken back (a `null` would let the runtime's automatic crossfade come back next frame).
 * Only an explicit deletion writes `null`.
 *
 * Pure: the timeline draws a drag's fade from here while the hand is still on the handle, and writes it on release.
 */
import type { Op } from '../api.ts';
import { clipFade, clipFadeCurve, clipFadeManual, CROSSFADE_MAX_MS } from '../../../../src/film-doc.mjs';

/** In and out, in ms. Ten seconds, the same cap a crossfade has: one measure for a fade and for a transition. */
export const MAX_CLIP_FADE_MS = CROSSFADE_MAX_MS;
export type FadeMs = readonly [number, number];
export type FadeEdge = 'in' | 'out';

/** A clip's authored fades in ms, or null when it has no fade entry (an explicit `[0, 0]` is kept). */
export function authoredFadeMsOf(clip: { overrides?: readonly unknown[] } | null | undefined): FadeMs | null {
  const fade = clipFade(clip);
  return fade ? [Math.round(fade[0] * 1000), Math.round(fade[1] * 1000)] : null;
}

/** A clip's authored fade tensions `[in, out]` (−1…1), or null when it shaped none. */
export function authoredCurveOf(clip: { overrides?: readonly unknown[] } | null | undefined): [number, number] | null {
  const curve = clipFadeCurve(clip);
  return curve ? [curve[0], curve[1]] : null;
}

/**
 * Which sides of a clip's own fade the author set (`manual`, per handle; see film-doc clipFadeManual), or null when the
 * film says nothing — an older one, whose authored fade is the author's on both sides.
 */
export function authoredFadeManualOf(clip: { overrides?: readonly unknown[] } | null | undefined): [boolean, boolean] | null {
  const manual = clipFadeManual(clip);
  return manual ? [manual[0], manual[1]] : null;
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
  const room = Math.max(0, Math.min(MAX_CLIP_FADE_MS, clip.endMs - clip.startMs - other));
  const raw = edge === 'in' ? pointerMs - clip.startMs : clip.endMs - pointerMs;
  const snapped = frameMs > 0 ? Math.round(raw / frameMs) * frameMs : raw;
  /* a whole frame less when the frame nearest does not fit, so it stays on the grid */
  const fit = snapped > room && frameMs > 0 ? Math.floor(room / frameMs + 1e-9) * frameMs : snapped;
  /* to the microsecond: frames of 33.33… ms gather float noise */
  return Math.round(Math.max(0, Math.min(room, fit)) * 1000) / 1000;
}

/**
 * Where a fade's handle sits in a clip `widthPx` wide: px from its left edge, where the fade ends, but never nearer
 * either end than `insetPx`, so the handle stays inside the clip (a short fade ends under it).
 */
export function fadeDotX(edge: FadeEdge, fade: FadeMs, width: number, scale: number, inset: number): number {
  const left = fadeHandleX('in', fade[0], width, scale, inset);
  const right = fadeHandleX('out', fade[1], width, scale, inset);
  const gap = Math.min(14, Math.max(0, width - 2 * inset));
  if (right - left >= gap) return edge === 'in' ? left : right;
  const first = Math.max(inset, Math.min(width - inset - gap, (left + right - gap) / 2));
  return edge === 'in' ? first : first + gap;
}

export function fadeHandleX(edge: FadeEdge, fadeMs: number, widthPx: number, pxPerMs: number, insetPx = 0): number {
  const inset = Math.min(insetPx, widthPx / 2);
  const px = Math.max(inset, Math.min(widthPx - inset, fadeMs * pxPerMs));
  return edge === 'in' ? px : widthPx - px;
}

/** A clip as a fade edit sees it: `manual` says which side the author already set (null/absent: only the fade can say). */
export interface FadeClip { id: string; startMs: number; endMs: number; fade: FadeMs; manual?: readonly [boolean, boolean] | null; locked?: boolean }

/** One write of a fade, or of which sides of it the author set — the two ride in the clip's own overrides entry. */
export type FadeEdit =
  | { clip: string; prop: 'fade'; value: [number, number] | null }
  | { clip: string; prop: 'fadeManual'; value: [boolean, boolean] };

/**
 * Which sides the author owns after `edge` was dragged: the side that was dragged is theirs (a drag to 0 is a fade they
 * set to 0, not a fade taken back — `[0, 0]` says "do not fade this cut here"), and the other side keeps what it had
 * (the film's `manual`, else a side with a fade on it).
 */
export function manualAfter(clip: FadeClip, edge: FadeEdge, next: FadeMs): [boolean, boolean] {
  const prior = clip.manual ?? null;
  const other = edge === 'in' ? next[1] : next[0];
  const otherManual = prior ? prior[edge === 'in' ? 1 : 0] : other > 0;
  return edge === 'in' ? [true, otherManual] : [otherManual, true];
}

/**
 * One fade set on a clip and on the clips going with it (`with`: those linked to it, unless ⌥), each that has the same
 * edge within `tolMs` of the clip's: a picture and its sound end together, so they fade together. Fitted to each one's
 * length; none on a locked track. The edits film.html takes, by clip id: the fade, then which sides the author now owns.
 * A fade dragged to nothing is written as `[0, 0]` — the cut is marked as not to be faded, not left to the rule.
 */
export function fadeEdits(edge: FadeEdge, ms: number, clip: FadeClip, others: readonly FadeClip[] = [], tolMs = 1): FadeEdit[] {
  const at = (c: FadeClip) => (edge === 'in' ? c.startMs : c.endMs);
  const all = [clip, ...others.filter((c) => c.id !== clip.id && Math.abs(at(c) - at(clip)) <= tolMs)];
  return all.filter((c) => !c.locked).flatMap((c): FadeEdit[] => {
    const len = c.endMs - c.startMs;
    const other = edge === 'in' ? c.fade[1] : c.fade[0];
    const own = Math.max(0, Math.min(MAX_CLIP_FADE_MS, ms, len - other));
    const next: FadeMs = edge === 'in' ? [own, c.fade[1]] : [c.fade[0], own];
    if (Math.round(next[0]) === Math.round(c.fade[0]) && Math.round(next[1]) === Math.round(c.fade[1])) return [];
    return [
      { clip: c.id, prop: 'fade', value: [secs(next[0]), secs(next[1])] },
      { clip: c.id, prop: 'fadeManual', value: manualAfter(c, edge, next) },
    ];
  });
}

/** The edit of fades as an operation (one write, one undo step); null when nothing changes. */
export function fadeOp(edits: FadeEdit[]): Op | null {
  return edits.length ? { op: 'props', edits } : null;
}

/**
 * A default fade at both ends of each clip (⇧⌘D, as Premiere's audio transition): `ms` where the clip is long enough,
 * halved so neither crosses the other on a short one; at `ms = 0` both ends are written as a hard `[0, 0]` rather than
 * dropped. A fade and a `manual` edit per clip; the caller writes them together. Both ends were asked for, so both
 * are the author's from here on.
 */
export function defaultFadeEdits(clips: readonly FadeClip[], ms: number): FadeEdit[] {
  return clips.filter((c) => !c.locked).flatMap((c): FadeEdit[] => {
    const len = Math.max(0, c.endMs - c.startMs);
    const inMs = Math.min(MAX_CLIP_FADE_MS, ms, len / 2);
    const outMs = Math.min(MAX_CLIP_FADE_MS, ms, len - inMs);
    if (Math.round(inMs) === Math.round(c.fade[0]) && Math.round(outMs) === Math.round(c.fade[1])) return [];
    return [
      { clip: c.id, prop: 'fade', value: [secs(inMs), secs(outMs)] },
      { clip: c.id, prop: 'fadeManual', value: [true, true] },
    ];
  });
}

/** ms → seconds to the millisecond, as film.html keeps them. */
export const secs = (ms: number): number => Math.round(ms) / 1000;
