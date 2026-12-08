/**
 * M3-8: the colour before/after comparison, and what the scopes read while it is on.
 *
 * One module, so the picture and the scopes cannot disagree:
 *   - `compareFrameMs` — the source second the player shows for a clip at a film second. It is the **player's own
 *     pair**: `clipSpan` + `sourceAt`, the very functions `src/timeline.mjs` seeks a clip with. So a retimed clip, a
 *     speed curve, a **time remap** and a clip cut from a source page are all read at the frame on screen — the
 *     player's `sourceAt` is what clamps a page clip inside its own `data-origin` seconds.
 *   - `composedLookOf` — the CSS the player's painter puts on a clip: its committed `style` with its chain composed
 *     over it at that second. `use-film.ts` paints through this very function, so there is no second composer.
 *   - `paintedLookOf` — what the player really paints right now: the committed style when the chain is bypassed (the
 *     "before" view) or is not painted at all, the composed look otherwise.
 *
 * Two clocks, and they are the repository's two clocks:
 *   - the **frame** clock: the player's (the trim, the speed, the curve, the remap, the source page's own seconds).
 *   - the **grade** clock: `sourceTimeOf`, the keyframe engine's own — "a keyframe's `t` is the clip's source second"
 *     (`lib/effects/keyframes.ts`) — which the preview, the export and the scopes all read. The picture and the
 *     scopes compose the look with the same function at the same film second, so the two never drift apart, even for
 *     a remapped clip: the frame follows the remap, the grade follows the keyframes, and both sides get the same pair.
 *
 * Nothing here writes. A comparison is a view: it never reaches `edit()`, never touches a parameter and never changes
 * the document (TR-M3-8.1).
 */
import { clipSpan, kindOf, sourceAt } from '../../../../../src/film-doc.mjs';
import type { ClipTimeRemap } from '../../../../../src/time-remap.mjs';
import { declared } from '../clip-look.ts';
import { filmClipKind } from '../film.ts';
import { chainAt, sourceTimeOf } from './keyframes.ts';
import { composeFxCss } from './preview-css.ts';
import { chainOf } from './serialize.ts';
import type { EffectChain, PreviewContext } from './model.ts';

/** Which side of the comparison the picture and the scopes are showing. */
export type CompareView = 'after' | 'before';
export const COMPARE_VIEWS: readonly CompareView[] = ['after', 'before'];
/** The other side: what the toggle does. */
export const otherCompareView = (view: CompareView): CompareView => (view === 'after' ? 'before' : 'after');

/** The document clip, as the player's own functions take it (`FilmTimeSpan` and the rest of film-doc.mjs's shape). */
type PlayerClip = Parameters<typeof clipSpan>[0];
/** The span the player's own functions build. */
type PlayerSpan = ReturnType<typeof clipSpan>;

/** A document clip, as far as the comparison and the scopes read it. */
export type CompareClip = {
  id?: string;
  src: string;
  style?: string;
  fx?: unknown;
  sound?: boolean;
  at?: number;
  time?: readonly number[];
  speed?: number;
  speedCurve?: readonly { at: number; speed: number }[];
  /** the clip's own time remap: the film plays other seconds of its source (M3-8: the scopes follow it) */
  timeRemap?: ClipTimeRemap;
  /** the clip's attributes: `data-source` and `data-origin` say which seconds of a source page it shows */
  attrs?: Record<string, string>;
};

/**
 * The source millisecond the player shows for `clip` at the film millisecond `filmMs` — the scopes' frame source.
 * `null` when there is no document clip to ask (the caller keeps its own reading for a block that has none).
 *
 * It is the player's own reading, on the player's own inputs: the same span the timeline builds for this clip
 * (`clipSpan`, which keeps the trim, the speed, the curve, the remap and the source page's own seconds) and the
 * same source second it seeks to (`sourceAt`) — so `nativeSec` is the **file's own length**, the `c.native` the
 * timeline holds (`src/timeline.mjs:1214`); without it an untrimmed clip cannot be timed at all, and the caller has
 * to say so rather than read a frame that is not on screen. A length that is not known stays unknown (`undefined`),
 * as it is on the player: a page with no duration of its own has no end to hold its last frame at. The app's length
 * is the player's own `c.native` **by the same source**, and it is handed over unrounded (`nativeSec`, from
 * `film-shape.ts`), so the two agree exactly: a length rounded down to whole milliseconds can fall a hair short of
 * a speed curve's last point, and then the player plays the clip while the scopes cannot time it (Q-M3-⑪ L4-01).
 *
 * A clip the player itself cannot time takes the player's own way out (`src/timeline.mjs:1215-1222`): a sound or a
 * video plays what it has, anything else takes no time. A clip we cannot time at all — no file length to play it by —
 * answers `null`, so the caller keeps its own reading; that reading does not follow a remap or a curve either (see
 * the app's caller).
 *
 * **It never throws.** The scopes are read inside a render (`ProjectView`'s `useMemo`), and the app has no error
 * boundary around it: a film the player itself refuses (a `speedCurve` the span builder rejects, a `timeRemap`
 * beside it) must leave the editor standing, as `filmShape` deliberately does. So every path here answers a number
 * or `null`, and nothing escapes.
 */
export function compareFrameMs(clip: CompareClip | null | undefined, filmMs: number, nativeSec?: number | null): number | null {
  try {
    if (!clip) return null;
    const filmSec = (Number.isFinite(filmMs) ? filmMs : 0) / 1000;
    const at = typeof clip.at === 'number' && Number.isFinite(clip.at) ? clip.at : 0;
    /* the file's own length, as the player holds it: a length that is not known is not zero */
    const native = typeof nativeSec === 'number' && Number.isFinite(nativeSec) && nativeSec > 0 ? nativeSec : undefined;
    const kind = kindOf(clip as { src: string; sound?: boolean });
    /* the source second the player seeks to, on a span it built */
    const seek = (span: PlayerSpan): number | null => {
      const source = sourceAt(span, filmSec - at, clip, native);
      /* a source second that is not a number is no frame: the caller keeps its own reading */
      if (!Number.isFinite(source)) return null;
      return Math.max(0, Math.round(source * 1000));
    };
    try {
      /* the document clip is the player's clip: the same fields, the same span */
      return seek(clipSpan(clip as unknown as PlayerClip, native as number, 'the scope frame'));
    } catch {
      if (native !== undefined && (kind === 'sound' || kind === 'video')) {
        try {
          /* SKIP_MISSING, the player's own way out: a sound or a video plays what it has */
          return seek(clipSpan({ ...clip, time: undefined } as unknown as PlayerClip, native, 'the scope frame'));
        } catch {
          /* the span builder refuses this clip even without its trim: the player would not load this film either,
             so there is no frame on screen to name — and nothing may be thrown at the reader */
          return null;
        }
      }
      if (kind === 'sound' || kind === 'video') {
        /* no file length to play it by: the caller keeps its own reading rather than a wrong one */
        return null;
      }
      /* a still or a page that cannot be timed takes no time, as on the player */
      return seek({ from: 0, to: 0, speed: 1, length: 0 });
    }
  } catch {
    /* nothing here may throw at the caller: the scopes are read in a render */
    return null;
  }
}

/**
 * The scopes' frame source as the app's one call site computes it: the block's own length first (the timeline's
 * `c.native`, in milliseconds), then the project's probed length, and with that length the frame the player shows.
 * When there is no frame to name, `fallbackMs` — the caller's own reading — stands.
 *
 * **The file's own length is taken as the player holds it** (`nativeSec`, seconds, unrounded) when the block carries
 * it; the millisecond lengths (`sourceDurMs`, `probedMs`) are the rounded-down ones, and the player's own check on a
 * speed curve's last point compares that point against the file's **real** length. A length rounded down to whole
 * milliseconds can therefore fall a hair short of the curve's end, and the player plays the clip while the scopes
 * cannot time it (Q-M3-⑪ L4-01). The unrounded length is the same number the player uses, so the two agree.
 *
 * It is here, and not only in the call site, so the **value** the app passes is covered by a test and not only by
 * the shape of the call (QA L3-02).
 */
export function scopeFrameMs(input: {
  clip: CompareClip | null | undefined;
  /** Where the playhead is, in film milliseconds. */
  filmMs: number;
  /** The block's own length in milliseconds (`TimelineBlock.sourceDurMs`) — the player's `c.native`, rounded down. */
  sourceDurMs?: number;
  /** The file's own length in seconds, as the player holds it (`TimelineBlock.nativeSec`) — the player's `c.native`. */
  nativeSec?: number;
  /** The file's probed length in milliseconds, used when the block has none of its own. */
  probedMs?: number;
  /** The caller's own reading, used when there is no frame to name. */
  fallbackMs: number;
}): number {
  const nativeSec = typeof input.nativeSec === 'number' && Number.isFinite(input.nativeSec) && input.nativeSec > 0
    ? input.nativeSec
    : nativeSecOf(input.sourceDurMs ?? input.probedMs);
  return compareFrameMs(input.clip, input.filmMs, nativeSec) ?? input.fallbackMs;
}

/** A length in milliseconds as the seconds the player times a clip by; undefined when there is none to time it by. */
function nativeSecOf(milliseconds: number | undefined): number | undefined {
  return typeof milliseconds === 'number' && Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : undefined;
}

/**
 * The CSS the painter puts on a clip for `chain` at the film second `at`: the committed style with the chain composed
 * over it. `null` when the chain adds nothing to what the clip already has (the painter is then told to put the
 * committed style back).
 */
export function composedLookOf(clip: CompareClip, chain: EffectChain, at?: number): string | null {
  const css = typeof clip.style === 'string' ? clip.style : '';
  const shown = typeof at === 'number' && Number.isFinite(at) ? chainAt(chain, sourceTimeOf(clip, at)) : chain;
  const patch = composeFxCss(shown, {
    css,
    read: (prop) => declared(css, prop),
    kind: filmClipKind(clip as { src: string; sound?: boolean }),
    clip: clip as unknown as PreviewContext['clip'],
  });
  return patch.changed ? patch.css : null;
}

/** The clip's own committed style, or null when it has none. */
const committedLookOf = (clip: CompareClip | null | undefined): string | null =>
  typeof clip?.style === 'string' && clip.style.trim() ? clip.style : null;

/**
 * What the player paints on a clip right now, which is what the scopes must read:
 *   - `painted: false` — the painter has no look of this clip on screen (it is not the clip in hand), so the picture
 *     shows the committed style and so does the scope;
 *   - `view: 'before'` — the comparison bypasses the chain: the committed style, never the composed one;
 *   - otherwise the composed look at the playhead, falling back to the committed style when the chain adds nothing.
 */
export function paintedLookOf(input: {
  clip: CompareClip | null | undefined;
  /** Where the playhead is, in film milliseconds. */
  filmMs: number;
  view: CompareView;
  /** Whether the player's painter has this clip's chain on screen right now. */
  painted: boolean;
}): string | null {
  const committed = committedLookOf(input.clip);
  if (!input.clip || !input.painted || input.view === 'before') return committed;
  return composedLookOf(input.clip, chainOf(input.clip), input.filmMs / 1000) ?? committed;
}
