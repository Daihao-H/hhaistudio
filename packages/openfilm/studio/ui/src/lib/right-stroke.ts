/**
 * The right button on the timeline's empty space: it is a brush from the first pixel (2026-12-23), and the same press
 * that does not travel is still an ordinary right click whose menu opens.
 *
 * The two brushes are written here as pure decisions so the timeline can be checked without a browser:
 *
 *   · **delete** — the first press; dragging it over clips deletes them (one edit).
 *   · **mute**   — a second press inside the double window; over a sound it mutes or brings it back (a toggle), over a
 *                  picture it hides the track.
 *
 * Nothing waits for a hold any more: the old `LONG_PRESS_MS` gate (450 ms before the brush armed) was what made the
 * brush feel dead on a normal right click. What a press paints is decided per clip it travels over, so a press that
 * travels nowhere edits nothing and leaves the menus alone.
 */

/** How soon after a short right press a second one counts as a double press (its own brush). */
export const DOUBLE_RIGHT_MS = 300;

export type RightStroke = 'delete' | 'mute';

/**
 * Which brush a press would be: the second press of a double picks mute, the first picks delete. `prevReleaseAt` is
 * when the last short right press on empty space let go (null when there was none).
 */
export function strokeOf(prevReleaseAt: number | null, now: number): RightStroke {
  if (prevReleaseAt == null) return 'delete';
  const gap = now - prevReleaseAt;
  return gap >= 0 && gap <= DOUBLE_RIGHT_MS ? 'mute' : 'delete';
}

/**
 * Whether a press that has painted `painted` clips owns the release's menu. A brush paints per clip under the pointer,
 * so a press that painted none was a click: its menu opens as it always did.
 */
export function strokeOwnsMenu(painted: number): boolean {
  return painted > 0;
}

/**
 * What the mute brush does to a clip it is dragged over, from what the clip is now: a sound toggles, a picture's track
 * hides. `muted` is the clip's own state (linear volume 0, or a curve at the floor).
 */
export function muteBrushOf(kind: string, muted: boolean): 'unmute' | 'mute' | 'hide' {
  if (kind === 'video' || kind === 'mg') return 'hide';
  return muted ? 'unmute' : 'mute';
}
