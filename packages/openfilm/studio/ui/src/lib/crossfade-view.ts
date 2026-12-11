/**
 * The crossfades the player actually applies, read for the timeline to draw them.
 *
 * `timeline.crossfades` (src/timeline.mjs) is the only authority, and its rule now lives in film-doc's
 * `effectiveFades`: the clips that are neither hidden, disabled nor missing, an overlap's fade from
 * `autoCrossfadeFades` stacked on each clip's own and fitted to its length. This module asks the very same function
 * instead of repeating its rules, so a ramp drawn here is a fade the play and render paths are guaranteed to apply —
 * and the two cannot drift.
 *
 * The exclusions therefore are film-doc's own: an authored fade (an explicit `[0, 0]` included), a cut motion
 * (`motion-cut-in/out-*`), a clip wholly inside the one before it, an overlap under 200 ms, and a chain of overlaps
 * where the middle clip fades out into the next while it fades in from the last. A pair that wrote a fade on both
 * sides is the other way round: the runtime leaves it alone, and the ramps are the editor's own (`manual`) — they stay
 * drawn, so the hands that shape them do not vanish under the pointer.
 *
 * Rows of one film track are grouped: the timeline splits overlapping clips into extra rows, but the runtime still
 * crossfades them on their track. Pure: no DOM, no React, no writes.
 */
import { autoCrossfadeFades, effectiveFades } from '../../../../src/film-doc.mjs';
import { fadeEdits, fadeFromPointer, type FadeEdge, type FadeMs } from './clip-fade.ts';
import { CROSSFADE_MIN_MS } from './crossfade-place.ts';

/** What the selector needs of one drawn clip. */
export interface CrossfadeClipView {
  /** Its id in film.html; a block without one (a caption cue) takes no part. */
  clipId?: string;
  startMs: number;
  endMs: number;
  /** Its own switch: the runtime's `disabled`. */
  disabled?: boolean;
  /** Its file is gone: the runtime's `missing`. */
  missing?: boolean;
  /** Its CSS as film.html writes it: a cut move (`motion-cut-in/out-<name>`) leaves the pair authored. */
  style?: string;
}

/** One drawn row (TimelineTrack's own shape, narrowed to what a crossfade reads). */
export interface CrossfadeTrackView {
  /** The film.html track index: rows spread by overlap share it. Absent for a row not on film.html. */
  docIndex?: number;
  /** The row's lane (rows of one track differ by a `#n` suffix). */
  lane: string;
  /** The track is hidden: none of its clips takes part, as in the runtime. */
  hidden?: boolean;
  blocks: readonly CrossfadeClipView[];
}

/** One crossfade the runtime applies: the overlap of two clips on one track, drawn on the incoming clip's row. */
export interface TrackCrossfade {
  /** `a|b`, the two clips it is between. */
  key: string;
  /** The film.html track it is on, when the row names one. */
  track: number | null;
  /** The outgoing clip (it fades out). */
  a: string;
  /** The incoming clip (it fades in). */
  b: string;
  /** The clip whose row draws it: the incoming one, as transition marks do. */
  on: string;
  /** The overlap, film ms. */
  startMs: number;
  endMs: number;
  /** How long the overlap is, ms. */
  fadeMs: number;
  /** The fade-in the incoming clip plays with, fitted to its length (ms). */
  inMs: number;
  /** The fade-out the outgoing clip plays with, fitted to its length (ms). */
  outMs: number;
  /** Both sides wrote their own fade entry here (an explicit `[0, 0]` too): the editor's crossfade, not the runtime's bare overlap. */
  manual: boolean;
  /* The two clips' places and authored fades (ms): a ramp handle sits where its authored fade ends, and a drag writes
     both sides from them. */
  aStartMs: number;
  aEndMs: number;
  /** The outgoing clip's authored fades: its in one is the other edge, kept while the out one is dragged. */
  aInMs: number;
  aOutMs: number;
  bStartMs: number;
  bEndMs: number;
  /** The incoming clip's authored fades: its out one is the other edge, kept while the in one is dragged. */
  bInMs: number;
  bOutMs: number;
}

interface Group {
  docIndex?: number;
  hidden: boolean;
  blocks: CrossfadeClipView[];
}

/**
 * Every automatic crossfade on these rows, in track then time order. `fades` is the editor's authored-fade aggregate
 * (ms, clip id → [in, out]); a clip with an entry is never crossfaded automatically, exactly as in the runtime.
 */
export function trackCrossfades(
  tracks: readonly CrossfadeTrackView[],
  fades?: ReadonlyMap<string, FadeMs> | null,
  minMs = CROSSFADE_MIN_MS,
): TrackCrossfade[] {
  const groups = new Map<string, Group>();
  for (const row of tracks) {
    const key = row.docIndex != null ? `t:${row.docIndex}` : `l:${row.lane.split('#')[0]}`;
    const group = groups.get(key) ?? { docIndex: row.docIndex, hidden: false, blocks: [] };
    group.hidden = group.hidden || Boolean(row.hidden);
    group.blocks.push(...row.blocks);
    groups.set(key, group);
  }

  const out: TrackCrossfade[] = [];
  for (const group of groups.values()) {
    if (group.hidden) continue;
    const live = group.blocks
      .filter((block) => block.clipId && !block.disabled && !block.missing && block.endMs > block.startMs)
      .sort((x, y) => x.startMs - y.startMs || x.endMs - y.endMs);
    if (live.length < 2) continue;
    /* each clip as the runtime's rule sees it: its authored fade (ms here), its cut motion, its track shown */
    const clips = live.map((block) => {
      const fade = fades?.get(block.clipId!) ?? null;
      return {
        at: block.startMs / 1000,
        end: block.endMs / 1000,
        fade: fade ? [fade[0] / 1000, fade[1] / 1000] as [number, number] : null,
        motion: /\bmotion-cut-(in|out)-/.test(block.style ?? ''),
        hidden: group.hidden,
      };
    });
    /* the fade each clip plays with: its own raised by the overlap, shortened alike to fit — film-doc's one rule */
    const effective = effectiveFades(clips, minMs / 1000);
    /* the overlaps themselves (which pair, where): the same rule's automatic fades, read again for the drawing */
    const auto = autoCrossfadeFades(clips, minMs / 1000);
    for (let i = 1; i < live.length; i++) {
      const after = live[i]!;
      /* the earlier clip it is faded with: the nearest one that reaches into it, film-doc's own partner rule */
      let j = -1;
      for (let k = i - 1; k >= 0; k--) if (live[k]!.endMs > after.startMs) { j = k; break; }
      if (j < 0) continue;
      const before = live[j]!;
      /* a clip wholly inside the one before it is a layer, not a transition */
      if (after.endMs < before.endMs) continue;
      const fade = auto[i];
      /* the authored fades at the overlap: a side that wrote one is left to the editor, not to film-doc's rule */
      const aFade = fades?.get(before.clipId!) ?? null;
      const bFade = fades?.get(after.clipId!) ?? null;
      const [aInMs, aOutMs] = aFade ?? [0, 0];
      const [bInMs, bOutMs] = bFade ?? [0, 0];
      const automatic = Boolean(fade && fade[0] > 0);
      /* both sides wrote their own entry, a zero-length one (`[0, 0]`) included: the crossfade is the editor's own,
         and keeps its ramps and hands. A cut motion still owns its look, so it is no crossfade to draw. */
      const manual = aFade != null && bFade != null;
      if (!automatic && !(manual && !clips[j]!.motion && !clips[i]!.motion)) continue;
      const startMs = Math.max(before.startMs, after.startMs);
      const endMs = Math.min(before.endMs, after.endMs);
      out.push({
        key: `${before.clipId}|${after.clipId}`,
        track: group.docIndex ?? null,
        a: before.clipId!,
        b: after.clipId!,
        on: after.clipId!,
        startMs,
        endMs,
        fadeMs: endMs - startMs,
        inMs: Math.round((effective[i] ?? [0, 0])[0] * 1000),
        outMs: Math.round((effective[j] ?? [0, 0])[1] * 1000),
        manual,
        aStartMs: before.startMs,
        aEndMs: before.endMs,
        aInMs,
        aOutMs,
        bStartMs: after.startMs,
        bEndMs: after.endMs,
        bInMs,
        bOutMs,
      });
    }
  }
  return out.sort((x, y) => (x.track ?? 0) - (y.track ?? 0) || x.startMs - y.startMs);
}

/** The narrowest overlap, px, that still has room for the two ramp handles (below it the overlap band is the hand). */
export const RAMP_HANDLE_MIN_PX = 26;

/** Which ramp a hand shapes: one side's, or a narrow overlap's whole band (both sides at once). */
export type RampEdge = FadeEdge | 'both';

/** How far in from an overlap's ends a band hand starts, px, so the clips' trim edges keep their own press. */
const BAND_EDGE_PX = 4;
/** The narrowest band hand, px: on an overlap 15 px wide it is still this wide. */
const BAND_MIN_PX = 6;

/**
 * Where a crossfade's two ramp handles sit, px from the row's left: the outgoing one where its authored fade-out
 * ends, the incoming one where its fade-in does (a bare overlap: its two ends). None when the overlap is too narrow
 * to hit, or when an authored transition mark already owns the pair (two draggable targets side by side is one too
 * many).
 */
export function rampHandlesOf(
  crossfade: TrackCrossfade,
  pxPerMs: number,
  opts: { marked?: boolean } = {},
): { edge: FadeEdge; x: number }[] {
  if (opts.marked || !(pxPerMs > 0)) return [];
  if ((crossfade.endMs - crossfade.startMs) * pxPerMs < RAMP_HANDLE_MIN_PX) return [];
  return [
    { edge: 'out', x: (crossfade.aEndMs - crossfade.aOutMs) * pxPerMs },
    { edge: 'in', x: (crossfade.bStartMs + crossfade.bInMs) * pxPerMs },
  ];
}

/**
 * The single hand a narrow overlap gets instead of the two ramp handles: the whole overlap band, px from the row's
 * left, a few px in from its ends so the clips' trim edges (which are the overlap's ends) keep their own press. Null
 * when the overlap is wide enough for the two ramp handles, or when an authored transition mark owns the pair.
 */
export function rampBandOf(
  crossfade: TrackCrossfade,
  pxPerMs: number,
  opts: { marked?: boolean } = {},
): { x: number; width: number } | null {
  if (opts.marked || !(pxPerMs > 0)) return null;
  const width = (crossfade.endMs - crossfade.startMs) * pxPerMs;
  if (!(width > 0) || width >= RAMP_HANDLE_MIN_PX) return null;
  const guard = Math.min(BAND_EDGE_PX, Math.max(0, (width - BAND_MIN_PX) / 2));
  return { x: crossfade.startMs * pxPerMs + guard, width: Math.max(1, width - guard * 2) };
}

/** The fade both sides get when a ramp handle is dragged to `pointerMs`, on the frame grid and fitted to its clip. */
export function rampMsAt(crossfade: TrackCrossfade, edge: FadeEdge, pointerMs: number, frameMs: number): number {
  const dragged = edge === 'out'
    ? { startMs: crossfade.aStartMs, endMs: crossfade.aEndMs, other: crossfade.aInMs }
    : { startMs: crossfade.bStartMs, endMs: crossfade.bEndMs, other: crossfade.bOutMs };
  return fadeFromPointer(edge, pointerMs, dragged, dragged.other, frameMs);
}

/** The fade both sides get when a narrow overlap's band is dragged to `pointerMs`: from the overlap's start, on the
 * frame grid, never past the overlap. */
export function bandMsAt(crossfade: TrackCrossfade, pointerMs: number, frameMs: number): number {
  const room = crossfade.fadeMs;
  const raw = pointerMs - crossfade.startMs;
  const snapped = frameMs > 0 ? Math.round(raw / frameMs) * frameMs : raw;
  const fit = snapped > room && frameMs > 0 ? Math.floor(room / frameMs) * frameMs : snapped;
  return Math.round(Math.max(0, Math.min(room, fit)) * 1000) / 1000;
}

/**
 * The fades a ramp handle dragged to `pointerMs` writes: the outgoing clip's fade-out and the incoming clip's
 * fade-in, both the same length, each fitted to its clip and keeping its other edge (one edit each, in one op —
 * `fadeOp`). Dragged back to its end (or start) the length is 0, and both entries are written as `[0, 0]` rather than
 * dropped: the person has authored a hard crossfade there, and deleting the entries would let the runtime's automatic
 * fade come back next frame. (The clip's own fade dot still deletes its entry — see `fadeEdits`.)
 */
export function rampFadeEdits(
  crossfade: TrackCrossfade,
  edge: FadeEdge,
  pointerMs: number,
  frameMs: number,
): { clip: string; prop: 'fade'; value: [number, number] }[] {
  return rampEditsAt(crossfade, rampMsAt(crossfade, edge, pointerMs, frameMs));
}

/** The same edits for a narrow overlap's band dragged to `pointerMs`: both sides get the length the pointer marks. */
export function bandFadeEdits(
  crossfade: TrackCrossfade,
  pointerMs: number,
  frameMs: number,
): { clip: string; prop: 'fade'; value: [number, number] }[] {
  return rampEditsAt(crossfade, bandMsAt(crossfade, pointerMs, frameMs));
}

function rampEditsAt(
  crossfade: TrackCrossfade,
  ms: number,
): { clip: string; prop: 'fade'; value: [number, number] }[] {
  return [
    ...fadeEdits('out', ms, {
      id: crossfade.a, startMs: crossfade.aStartMs, endMs: crossfade.aEndMs, fade: [crossfade.aInMs, crossfade.aOutMs],
    }),
    ...fadeEdits('in', ms, {
      id: crossfade.b, startMs: crossfade.bStartMs, endMs: crossfade.bEndMs, fade: [crossfade.bInMs, crossfade.bOutMs],
    }),
  ].map((edit) => ({ ...edit, value: edit.value ?? ([0, 0] as [number, number]) }));
}
