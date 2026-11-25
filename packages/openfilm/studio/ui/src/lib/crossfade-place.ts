/**
 * Whether a clip newly added on a track should stay there and overlap the clip before it, so the overlap
 * becomes a crossfade. The playback and render path already derives that fade from any bare same-track
 * overlap (film-doc.autoCrossfadeFades, applied by timeline.crossfades); the editing side only has to stop
 * opening a new track for the overlaps that path will actually fade.
 *
 * The decision asks film-doc's function itself instead of repeating its rules here: a "yes" from this helper
 * is a fade the play/render path is guaranteed to apply, and the two cannot drift into disagreeing.
 */
import { autoCrossfadeFades } from '../../../../src/film-doc.mjs';
import type { FadeMs } from './clip-fade.ts';
import type { FilmTransition } from './transitions.ts';

/** The authored state of a clip: the fade it wrote itself (ms) and whether it carries a cut motion. */
export interface CrossfadeFacts {
  fade?: readonly [number, number] | null;
  motion?: boolean;
}
export type CrossfadeFactsOf = (id: string) => CrossfadeFacts | undefined;

/** Shortest overlap that reads as a transition: film-doc's autoCrossfadeFades default, in ms. */
export const CROSSFADE_MIN_MS = 200;

export interface CrossfadeSpan {
  id: string;
  startMs: number;
  endMs: number;
}

/**
 * The overlap in ms when a clip added as [startMs, endMs) would crossfade with the clip before it on this
 * track, or null when it must keep the original landing rules (no overlap, too short an overlap, the new
 * clip contained in the one before it, or an authored fade / cut motion on either side).
 *
 * `facts` describes the clips already there; `added` describes the incoming clip (a fresh file has neither
 * an authored fade nor a motion, a clip of Saved may). Both are optional — with none supplied every clip
 * counts as bare, which is how the runtime sees a clip that wrote no fade.
 */
export function crossfadeOverlapOf(
  clips: readonly CrossfadeSpan[],
  startMs: number,
  endMs: number,
  facts?: CrossfadeFactsOf,
  added?: CrossfadeFacts,
  minMs = CROSSFADE_MIN_MS,
): number | null {
  if (!(endMs > startMs)) return null;
  const of = (f: CrossfadeFacts | undefined) => {
    const fade = f?.fade;
    return {
      ...(fade && (fade[0] > 0 || fade[1] > 0) ? { fade: [fade[0] / 1000, fade[1] / 1000] as [number, number] } : {}),
      ...(f?.motion ? { motion: true } : {}),
    };
  };
  const items = [
    ...clips.map((c) => ({ at: c.startMs / 1000, end: c.endMs / 1000, ...of(facts?.(c.id)) })),
    { at: startMs / 1000, end: endMs / 1000, ...of(added) },
  ];
  const order = items.map((_, i) => i).sort((a, b) => items[a]!.at - items[b]!.at || items[a]!.end - items[b]!.end);
  const derived = autoCrossfadeFades(order.map((i) => items[i]!), minMs / 1000);
  /* only a fade-IN on the incoming clip means it is the rear half of a crossfade (not the front half of one) */
  const fade = derived[order.indexOf(items.length - 1)];
  return fade && fade[0] > 0 ? Math.round(fade[0] * 1000) : null;
}

/**
 * The authored state the runtime sees, read from what the editor already knows: a clip's own fades (ms) and the
 * cut moves of a move transition. A freshly added file passes no facts to crossfadeOverlapOf and counts as bare.
 */
export function crossfadeFactsOf(
  fades?: ReadonlyMap<string, FadeMs> | null,
  transitions?: readonly FilmTransition[] | null,
): CrossfadeFactsOf {
  const moved = new Set<string>();
  for (const tr of transitions ?? []) {
    if (tr.kind !== 'move') continue;
    moved.add(tr.a);
    moved.add(tr.b);
    if (tr.rest) moved.add(tr.rest);
  }
  return (id) => {
    const fade = fades?.get(id);
    return {
      ...(fade ? { fade } : {}),
      ...(moved.has(id) ? { motion: true } : {}),
    };
  };
}
