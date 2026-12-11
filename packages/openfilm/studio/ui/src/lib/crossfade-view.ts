/**
 * The crossfades the player actually applies, read for the timeline to draw them.
 *
 * `timeline.crossfades` (src/timeline.mjs) is the only authority: it takes each track's clips that are neither hidden,
 * disabled nor missing, hands their places and authored fades to film-doc's `autoCrossfadeFades`, and stacks that
 * overlap fade on the clip's own (`fittedFade`). This module asks the very same functions instead of repeating their
 * rules, so a ramp drawn here is a fade the play and render paths are guaranteed to apply — and the two cannot drift.
 *
 * The exclusions therefore are film-doc's own: an authored fade (an explicit `[0, 0]` included), a cut motion
 * (`motion-cut-in/out-*`), a clip wholly inside the one before it, an overlap under 200 ms, and a chain of overlaps
 * where the middle clip fades out into the next while it fades in from the last.
 *
 * Rows of one film track are grouped: the timeline splits overlapping clips into extra rows, but the runtime still
 * crossfades them on their track. Pure: no DOM, no React, no writes.
 */
import { autoCrossfadeFades, fittedFade } from '../../../../src/film-doc.mjs';
import type { FadeMs } from './clip-fade.ts';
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
    const lengthMs = (block: CrossfadeClipView): number => block.endMs - block.startMs;
    /* the fade a clip wrote itself, fitted to its length the way timeline.crossfades fits it */
    const own = live.map((block) => {
      const fade = fades?.get(block.clipId!) ?? null;
      return fade ? fittedFade([fade[0] / 1000, fade[1] / 1000], lengthMs(block) / 1000) : null;
    });
    const auto = autoCrossfadeFades(live.map((block, i) => ({
      at: block.startMs / 1000,
      end: block.endMs / 1000,
      fade: own[i],
      motion: /\bmotion-cut-(in|out)-/.test(block.style ?? ''),
    })), minMs / 1000);
    /* the fade each clip plays with: its own raised by the overlap, shortened alike to fit its length */
    const effective = live.map((block, i) => {
      const extra = auto[i];
      const written = own[i];
      const merged: [number, number] | null = extra
        ? [Math.max(written?.[0] ?? 0, extra[0]), Math.max(written?.[1] ?? 0, extra[1])]
        : written;
      return fittedFade(merged, lengthMs(block) / 1000) ?? [0, 0];
    });
    for (let i = 1; i < live.length; i++) {
      const fade = auto[i];
      /* only the incoming side of a pair carries the fade-in; the outgoing side gets the same overlap as a fade-out */
      if (!fade || !(fade[0] > 0)) continue;
      const after = live[i]!;
      /* the earlier clip it is faded with: the nearest one that reaches into it, film-doc's own partner rule */
      let j = -1;
      for (let k = i - 1; k >= 0; k--) if (live[k]!.endMs > after.startMs) { j = k; break; }
      if (j < 0) continue;
      const before = live[j]!;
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
        inMs: Math.round(effective[i]![0] * 1000),
        outMs: Math.round(effective[j]![1] * 1000),
      });
    }
  }
  return out.sort((x, y) => (x.track ?? 0) - (y.track ?? 0) || x.startMs - y.startMs);
}
