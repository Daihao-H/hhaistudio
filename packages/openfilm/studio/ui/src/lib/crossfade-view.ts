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
import { autoCrossfadeFades, effectiveFades, fadeRamp } from '../../../../src/film-doc.mjs';
import { fadeEdits, fadeFromPointer, secs, type FadeEdit, type FadeEdge, type FadeMs } from './clip-fade.ts';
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
  /** The tensions shaping the two ramps: `[in, out]` — the incoming clip's fade-in, the outgoing clip's fade-out. */
  curve: readonly [number, number];
  /** The outgoing clip's authored curve `[in, out]`: its fade-in side belongs to whatever came before it. */
  aCurve: readonly [number, number];
  /** The incoming clip's authored curve: its fade-out side belongs to whatever comes after it. */
  bCurve: readonly [number, number];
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
 * (ms, clip id → [in, out]); `manuals` says which side of it the author set (film-doc's `manual`, per handle — absent:
 * a clip with a fade is the author's on both sides, an older film). A side the author set is never crossfaded
 * automatically, exactly as in the runtime; the other side still is. `curves` is the same aggregate for the tensions
 * that shape them (film-doc's `curve`, −1…1, 0 linear): the pair's two ramps read their own side of each clip's curve.
 */
export function trackCrossfades(
  tracks: readonly CrossfadeTrackView[],
  fades?: ReadonlyMap<string, FadeMs> | null,
  curves?: ReadonlyMap<string, readonly [number, number]> | null,
  minMs = CROSSFADE_MIN_MS,
  manuals?: ReadonlyMap<string, readonly [boolean, boolean]> | null,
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
    /* each clip as the runtime's rule sees it: its authored fade (ms here), its curve, its cut motion, its track shown */
    const clips = live.map((block) => {
      const fade = fades?.get(block.clipId!) ?? null;
      return {
        at: block.startMs / 1000,
        end: block.endMs / 1000,
        fade: fade ? [fade[0] / 1000, fade[1] / 1000] as [number, number] : null,
        manual: manuals?.get(block.clipId!) ?? null,
        curve: curves?.get(block.clipId!) ?? null,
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
      const aCurve = curves?.get(before.clipId!) ?? [0, 0];
      const bCurve = curves?.get(after.clipId!) ?? [0, 0];
      const [aInMs, aOutMs] = aFade ?? [0, 0];
      const [bInMs, bOutMs] = bFade ?? [0, 0];
      const automatic = Boolean(fade && fade[0] > 0);
      /* per handle (film-doc's `manual`): the author's fade-out of the outgoing clip, or their fade-in of the incoming
         one, is the editor's own side and keeps its ramp and hand. An older film wrote no `manual`: a fade on either
         side takes the whole pair out of the automatic rule, and what is drawn is a crossfade of the editor's only
         when both sides wrote a fade — one side alone is left as authored, with no second ramp to cross it. A cut
         motion still owns its look, so it is no crossfade to draw. */
      const aManual = manuals?.get(before.clipId!) ?? null;
      const bManual = manuals?.get(after.clipId!) ?? null;
      const manual = aManual || bManual
        ? Boolean((aManual?.[1] ?? false) || (bManual?.[0] ?? false))
        : Boolean(aFade && bFade);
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
        inMs: Math.round((effective[i]?.in ?? 0) * 1000),
        outMs: Math.round((effective[j]?.out ?? 0) * 1000),
        manual,
        /* the outgoing clip's fade-out tension, the incoming clip's fade-in one: each side reads its own */
        curve: [bCurve[0] ?? 0, aCurve[1] ?? 0],
        aCurve: [aCurve[0] ?? 0, aCurve[1] ?? 0],
        bCurve: [bCurve[0] ?? 0, bCurve[1] ?? 0],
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
 * fade come back next frame. The clip's own fade dot writes the same hard fade the same way — see `fadeEdits`.
 */
export function rampFadeEdits(
  crossfade: TrackCrossfade,
  edge: FadeEdge,
  pointerMs: number,
  frameMs: number,
): FadeEdit[] {
  return rampEditsAt(crossfade, rampMsAt(crossfade, edge, pointerMs, frameMs));
}

/** A neighbouring clip's edge a shifted crossfade must not pass (the row's other blocks, from the timeline). */
export interface ShiftBounds {
  /** Earliest the incoming clip's start may go: the end of the clip before it on its film track. */
  minStartMs?: number;
}

/** One clip's timing edit from moving a crossfade along the time axis, in film seconds. */
export type ShiftEdit = { clip: string; prop: 'start' | 'end'; value: number };

/**
 * Move a crossfade along the time axis: the outgoing clip's end and the incoming clip's start shift by the same
 * amount, so the overlap keeps its length and only its place changes. The authored fades ride with their edges (their
 * lengths do not change), and the pair is drawn afresh from the same rule. The hand is snapped to the frame grid; the
 * move is held to the room the two clips have — the outgoing one must still hold both its fades, the incoming one must
 * still hold both of its, and neither may pass a neighbouring clip. Where there is no room, or the grid rounds back to
 * where it started, nothing is written: a failed drag never guesses a position. One edit per clip, for one op.
 */
export function shiftCrossfadeEdits(
  crossfade: TrackCrossfade,
  deltaMs: number,
  frameMs: number,
  bounds: ShiftBounds = {},
): ShiftEdit[] {
  if (!Number.isFinite(deltaMs) || !(crossfade.endMs > crossfade.startMs)) return [];
  const snap = frameMs > 0 ? Math.round(deltaMs / frameMs) * frameMs : deltaMs;
  if (!Number.isFinite(snap) || Math.round(snap) === 0) return [];
  const { a, aStartMs, aEndMs, b, bStartMs, bEndMs } = crossfade;
  /* a trim may not leave either clip shorter than its own two fades; B may not start before A, nor may A's new end
     pass B's end (that would turn the overlap into a layer, not a transition) */
  const aLeast = aStartMs + crossfade.aInMs + crossfade.aOutMs;
  const bMost = bEndMs - crossfade.bInMs - crossfade.bOutMs;
  const roomLeft = Math.min(
    Math.max(0, aEndMs - aLeast),
    Math.max(0, bStartMs - Math.max(aStartMs, bounds.minStartMs ?? -Infinity)),
  );
  const roomRight = Math.min(
    Math.max(0, bMost - bStartMs),
    Math.max(0, bEndMs - aEndMs),
  );
  const shifted = Math.max(-roomLeft, Math.min(roomRight, snap));
  if (Math.round(shifted) === 0) return [];
  return [
    { clip: a, prop: 'end', value: secs(aEndMs + shifted) },
    { clip: b, prop: 'start', value: secs(bStartMs + shifted) },
  ];
}

/** The same edits for a narrow overlap's band dragged to `pointerMs`: both sides get the length the pointer marks. */
export function bandFadeEdits(
  crossfade: TrackCrossfade,
  pointerMs: number,
  frameMs: number,
): FadeEdit[] {
  return rampEditsAt(crossfade, bandMsAt(crossfade, pointerMs, frameMs));
}

function rampEditsAt(
  crossfade: TrackCrossfade,
  ms: number,
): FadeEdit[] {
  return [
    ...fadeEdits('out', ms, {
      id: crossfade.a, startMs: crossfade.aStartMs, endMs: crossfade.aEndMs, fade: [crossfade.aInMs, crossfade.aOutMs],
    }),
    ...fadeEdits('in', ms, {
      id: crossfade.b, startMs: crossfade.bStartMs, endMs: crossfade.bEndMs, fade: [crossfade.bInMs, crossfade.bOutMs],
    }),
  ];
}

/* ── the tension of the ramps: the dot at a ramp's middle, and what dragging it writes ── */

/** Clamped to the field both ends stay inside (a dot dragged to a ramp's very end has no finite tension). */
const inside = (v: number) => Math.max(1e-6, Math.min(1 - 1e-6, v));

/**
 * The stretch of the clip's fade this overlap shows, as progress through the fade (0 its start, 1 its end): an authored
 * fade longer than the overlap is only partly seen, and a longer overlap than the fade shows it whole. Null when that
 * fade has no length (a hard crossfade: no ramp to shape).
 */
export function rampDomain(crossfade: TrackCrossfade, edge: FadeEdge): { from: number; to: number } | null {
  const length = edge === 'in' ? crossfade.inMs : crossfade.outMs;
  if (!(length > 0)) return null;
  const seen = Math.min(1, crossfade.fadeMs / length);
  return edge === 'in' ? { from: 0, to: seen } : { from: 1 - seen, to: 1 };
}

/** A ramp's gain at progress `u` of its fade: the incoming side rises, the outgoing side falls, both by film-doc's ramp. */
export function rampGain(crossfade: TrackCrossfade, edge: FadeEdge, u: number): number {
  const ti = edge === 'in' ? crossfade.curve[0] : crossfade.curve[1];
  return edge === 'in' ? fadeRamp(u, ti) : 1 - fadeRamp(u, ti);
}

/**
 * A ramp as the overlay draws it: `t` across the overlap (0 left, 1 right) and the gain there, sampled from the curve
 * (`steps` segments). Straight (`tension 0`) is still sampled, so the drawing has one shape to follow; a hard crossfade
 * (no length on that side) has no ramp: null, and the drawing keeps its plain line.
 */
export function rampPointsOf(crossfade: TrackCrossfade, edge: FadeEdge, steps = 16): { t: number; gain: number }[] | null {
  const domain = rampDomain(crossfade, edge);
  if (!domain) return null;
  const pts: { t: number; gain: number }[] = [];
  for (let i = 0; i <= Math.max(1, steps); i++) {
    const t = i / Math.max(1, steps);
    const u = domain.from + (domain.to - domain.from) * t;
    pts.push({ t, gain: rampGain(crossfade, edge, u) });
  }
  return pts;
}

/** The dot at a ramp's middle: its `t` across the overlap, its progress `u` through the fade, and its gain there. */
export function rampDotOf(crossfade: TrackCrossfade, edge: FadeEdge): { t: number; u: number; gain: number } | null {
  const domain = rampDomain(crossfade, edge);
  if (!domain) return null;
  const u = (domain.from + domain.to) / 2;
  return { t: 0.5, u, gain: rampGain(crossfade, edge, u) };
}

/**
 * The tension a ramp needs to sit at `gain` at progress `u`: the inverse of film-doc's `fadeRamp` (`u ** (2 ** (2 ti))`).
 * A gain that is the straight ramp's own (u) is tension 0; the result is clamped to −1…1, the field the file keeps.
 */
export function tensionAtGain(gain: number, u: number): number {
  const k = Math.log(inside(gain)) / Math.log(inside(u));
  if (!(k > 0) || !Number.isFinite(k)) return 0;
  return Math.max(-1, Math.min(1, Math.log2(k) / 2));
}

/** The two tensions a crossfade's ramps carry, by side of the overlap: `in` the incoming ramp's, `out` the outgoing's. */
export interface RampTensions { in: number; out: number }

/**
 * The tensions a dot dragged to `gain` writes. While the two tensions agree the dots are linked (the plain drag), and
 * both ramps get one tension — mirrored, so the two clips keep complementary ramps; Shift keeps them crossing at the
 * overlap's middle and moves that crossing up or down (a level the pair shares there); ⌃ (unlink) — or a drag on a pair
 * whose tensions already differ — shapes that one ramp alone, so the pair may stop being complementary (the dashed ramp
 * the timeline draws). The dot's progress through its fade is what the drag maps to a tension.
 */
export function draggedTensions(
  crossfade: TrackCrossfade,
  edge: FadeEdge,
  gain: number,
  opts: { shift?: boolean; unlink?: boolean } = {},
): RampTensions {
  const current: RampTensions = { in: crossfade.curve[0], out: crossfade.curve[1] };
  const dot = rampDotOf(crossfade, edge);
  const level = Math.max(0.02, Math.min(0.98, gain));
  /* a ramp's gain is its fadeRamp value on the way in and its complement on the way out */
  const value = edge === 'in' ? level : 1 - level;
  /* two equal tensions are linked: the pair is complementary and both dots move as one. Unequal ones are already
     unlinked (⌃, or the menu's single curve), and a drag keeps them that way: only the dot in hand moves. */
  if (opts.unlink || current.in !== current.out) {
    const ti = dot ? tensionAtGain(value, dot.u) : 0;
    return edge === 'in' ? { ...current, in: ti } : { ...current, out: ti };
  }
  if (opts.shift) {
    /* the crossing sits at the overlap's middle for both ramps: each reaches the same level there */
    const inDomain = rampDomain(crossfade, 'in');
    const outDomain = rampDomain(crossfade, 'out');
    if (!inDomain || !outDomain) return current;
    return {
      in: tensionAtGain(level, (inDomain.from + inDomain.to) / 2),
      out: tensionAtGain(1 - level, (outDomain.from + outDomain.to) / 2),
    };
  }
  const ti = dot ? tensionAtGain(value, dot.u) : 0;
  return { in: ti, out: ti };
}

/** One write of a tension drag: a clip's fade (only when it had none) or its curve. */
export interface CurveEdit { clip: string; prop: 'fade' | 'fadeCurve'; value: [number, number] | null }

/**
 * The edits a tension write makes: each clip's own entry keeps the side of its curve this crossfade does not own (the
 * outgoing clip's fade-in belongs to the crossfade before it, and the incoming clip's fade-out to the one after), and
 * takes the side this pair shapes. A curve of `[0, 0]` is written as `null` — linear is the absence of a curve. A bare
 * overlap (no authored fade on either side) is given the fades it effectively plays, so authoring its curve also makes
 * the pair the editor's own, exactly as dragging a ramp does.
 */
export function rampCurveEdits(crossfade: TrackCrossfade, tensions: RampTensions): CurveEdit[] {
  const round = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 1000) / 1000;
  const a: [number, number] = [crossfade.aCurve[0], round(tensions.out)];
  const b: [number, number] = [round(tensions.in), crossfade.bCurve[1]];
  const edits: CurveEdit[] = [];
  const side = (clip: string, curve: [number, number], had: readonly [number, number], fade: readonly [number, number]) => {
    if (curve[0] === had[0] && curve[1] === had[1]) return;
    if (!crossfade.manual) edits.push({ clip, prop: 'fade', value: [secs(fade[0]), secs(fade[1])] });
    edits.push({ clip, prop: 'fadeCurve', value: curve[0] || curve[1] ? [curve[0], curve[1]] : null });
  };
  side(crossfade.a, a, crossfade.aCurve, [crossfade.aInMs, crossfade.outMs]);
  side(crossfade.b, b, crossfade.bCurve, [crossfade.inMs, crossfade.bOutMs]);
  return edits;
}

/**
 * The tensions the menu's two curves mean, for the ramp whose dot was right-clicked: a smooth (S) crossfade, both dots
 * set alike; or a single curve, only this ramp shaped and the other straight (the pair no longer complementary, which
 * the timeline marks with a dashed ramp).
 */
export function menuTensions(edge: FadeEdge, kind: 'smooth' | 'single'): RampTensions {
  if (kind === 'smooth') return { in: 0.5, out: 0.5 };
  return edge === 'in' ? { in: 0.5, out: 0 } : { in: 0, out: 0.5 };
}
