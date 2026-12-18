/**
 * The right button on the timeline's empty space: a short press opens the place's menu, a long press turns into a
 * brush, and a second press inside the double window picks the other brush.
 *
 * The two brushes are written here as pure decisions so the timeline can be checked without a browser:
 *
 *   · **delete** — the first press, held still; dragging it over clips deletes them (one edit).
 *   · **mute**   — a second press inside the double window, held the same way; over a sound it mutes or brings it back
 *                  (a toggle), over a picture it hides the track.
 *
 * Nothing is armed by a press alone: the hold has to reach `LONG_PRESS_MS`, so the same button still opens menus.
 */

/** How long a right press has to stay still before it becomes a brush. */
export const LONG_PRESS_MS = 450;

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

/** Whether a press held for `heldMs` has become its brush yet. */
export function strokeArmed(heldMs: number): boolean {
  return heldMs >= LONG_PRESS_MS;
}

/**
 * What the mute brush does to a clip it is dragged over, from what the clip is now: a sound toggles, a picture's track
 * hides. `muted` is the clip's own state (linear volume 0, or a curve at the floor).
 */
export function muteBrushOf(kind: string, muted: boolean): 'unmute' | 'mute' | 'hide' {
  if (kind === 'video' || kind === 'mg') return 'hide';
  return muted ? 'unmute' : 'mute';
}
