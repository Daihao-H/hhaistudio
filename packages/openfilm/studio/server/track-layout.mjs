// @ts-check
import { kindOf } from '../../src/film-doc.mjs';

/** Tracks with settings, section attributes or captions are boundaries for automatic organization.
 * @param {{ locked?: boolean, hidden?: boolean, muted?: boolean, attrs?: Record<string, string>, captions?: unknown }} track
 */
export function plainTrack(track) {
  return !track.locked && !track.hidden && !track.muted && !track.captions && !Object.keys(track.attrs ?? {}).length;
}

/** Studio's row kind, including audio-only uses of video files.
 * @param {{ clips: readonly { src: string, sound?: boolean }[] }} track
 * @returns {'mg' | 'video' | 'audio'}
 */
export function trackKind(track) {
  const kinds = new Set(track.clips.map((clip) => {
    const kind = kindOf(clip);
    return kind === 'page' ? 'mg' : kind === 'sound' ? 'audio' : 'video';
  }));
  return kinds.size === 1 ? /** @type {'mg' | 'video' | 'audio'} */ ([...kinds][0]) : 'video';
}

/** Whether a track is a sound row: all it holds is sound (a video's sound alone counts). A track with no clip is not. */
function soundTrack(/** @type {{ clips?: readonly { src: string, sound?: boolean }[] }} */ track) {
  return trackKind({ clips: Array.isArray(track.clips) ? track.clips : [] }) === 'audio';
}

/**
 * Studio's one order for a film's tracks: every picture row above every sound row — V rows first, A rows after.
 *
 * film.html's track list is a stacking order, top first, and the timeline draws it as written. Any edit can put a
 * sound row between two picture rows (dragging a track head, opening a track where a sound was let go, an agent
 * writing the film), and the timeline then reads V-A-V: a row that looks like it lies over the film but only carries
 * sound. The list is kept in one order instead — pictures first, sounds after, each group keeping its own relative
 * order, so no picture comes to cover a different one and no two sounds swap places.
 *
 * Returns the very list given when it already stands in that order, so callers can tell without diffing.
 * @template {{ clips?: readonly { src: string, sound?: boolean }[] }} T
 * @param {readonly T[]} tracks
 * @returns {T[]}
 */
export function settleTracks(tracks) {
  const sounds = tracks.filter(soundTrack);
  if (!sounds.length) return /** @type {T[]} */ (/** @type {unknown} */ (tracks));
  const pictures = tracks.filter((track) => !soundTrack(track));
  const settled = [...pictures, ...sounds];
  const same = settled.every((track, i) => track === tracks[i]);
  return same ? /** @type {T[]} */ (/** @type {unknown} */ (tracks)) : settled;
}

/** V for picture rows (pages too), counted bottom up; A for sound rows, top down.
 * @param {readonly string[]} kinds
 */
export function rowBadges(kinds) {
  const prefixes = kinds.map((kind) => kind === 'audio' ? 'A' : 'V');
  const total = new Map();
  for (const prefix of prefixes) total.set(prefix, (total.get(prefix) ?? 0) + 1);
  const seen = new Map();
  return prefixes.map((prefix) => {
    const nth = (seen.get(prefix) ?? 0) + 1;
    seen.set(prefix, nth);
    return `${prefix}${prefix === 'A' ? nth : total.get(prefix) - nth + 1}`;
  });
}

/** Greedy rows in milliseconds; one millisecond of overlap is rounding at a shared edge.
 * @template {{ startMs: number, endMs: number }} T
 * @param {readonly T[]} blocks
 * @param {(a:T,b:T)=>boolean} [together]
 * @returns {T[][]}
 */
export function layerBlocks(blocks, together) {
  /** @type {T[][]} */
  const rows = [];
  for (const block of [...blocks].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)) {
    const row = rows.find((r) => together
      ? r.every(b => b.endMs <= block.startMs + 1 || block.endMs <= b.startMs + 1 || together(b,block))
      : (r.at(-1)?.endMs ?? 0) <= block.startMs + 1);
    if (row) row.push(block); else rows.push([block]);
  }
  return rows;
}
