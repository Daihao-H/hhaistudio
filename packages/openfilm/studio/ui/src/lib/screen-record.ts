/**
 * The top bar's screen recorder, as words and as problems (components/ScreenRecordButton): how long a recording has run,
 * which sentence says why the button cannot be used, and whether a failure is the system refusing the screen (which the
 * person can allow, so the words say where) or anything else (which goes through as the recorder said it).
 */
import type { HostRecordRegion, HostScreenRecordReason } from './host';

/** Why the button cannot be used: no app behind the page, the system refusing it, or the app saying so. */
export type ScreenRecordWhy = HostScreenRecordReason | 'no-host' | 'denied';

/** The smallest side an area may have, in the recorder's pixels (below this a recording is a smear of colour). */
export const RECORD_REGION_MIN = 16;

/** One whole screen's picture: where the screen starts in the recorder's pixels, and the picture's own size. */
export interface ShotGeometry { left: number; top: number; width: number; height: number }

/**
 * The area under a drag on a screen's picture, in the recorder's own pixels.
 *
 * The picture is `shot.width` wide in pixels and is shown `shown.width` wide, so a drag measured on the screen is
 * scaled by that ratio (the two axes are scaled separately: a picture keeps its proportions, but this must not
 * depend on it). The drag may go in any direction. An area partly off the picture is cut to it, and one smaller than
 * `RECORD_REGION_MIN` on either side gives null — the panel says to drag a larger one rather than recording a smear.
 */
export function regionFromShot(
  shot: ShotGeometry,
  selection: { x: number; y: number; w: number; h: number },
  shown: { width: number; height: number },
): HostRecordRegion | null {
  if (!(shown.width > 0) || !(shown.height > 0)) return null;
  if (![shot.left, shot.top, shot.width, shot.height].every(Number.isFinite)) return null;
  if (!(shot.width > 0) || !(shot.height > 0)) return null;
  const scaleX = shot.width / shown.width;
  const scaleY = shot.height / shown.height;
  const left = Math.max(0, Math.min(selection.x, selection.x + selection.w));
  const top = Math.max(0, Math.min(selection.y, selection.y + selection.h));
  const right = Math.min(shown.width, Math.max(selection.x, selection.x + selection.w));
  const bottom = Math.min(shown.height, Math.max(selection.y, selection.y + selection.h));
  if (!(right > left) || !(bottom > top)) return null;
  let x = shot.left + Math.round(left * scaleX);
  let y = shot.top + Math.round(top * scaleY);
  let w = Math.round((right - left) * scaleX);
  let h = Math.round((bottom - top) * scaleY);
  /* never past the screen's own edge, whatever the picture's rounding did */
  x = Math.max(shot.left, Math.min(x, shot.left + shot.width - RECORD_REGION_MIN));
  y = Math.max(shot.top, Math.min(y, shot.top + shot.height - RECORD_REGION_MIN));
  w = Math.max(0, Math.min(w, shot.left + shot.width - x));
  h = Math.max(0, Math.min(h, shot.top + shot.height - y));
  if (w < RECORD_REGION_MIN || h < RECORD_REGION_MIN) return null;
  return { x, y, w, h };
}

/** The time a recording has run, as `m:ss` (the top bar's counter). */
export function elapsedLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * The sentence saying why the button is unavailable. `no-host`: a browser, where the app's recorder is not there;
 * `platform`: the recorder is a Windows program; `missing`: this build has no recorder; `denied`: the system refused
 * the screen, and the person is told where to allow it.
 */
export function screenRecordWhyKey(why: ScreenRecordWhy): string {
  if (why === 'no-host') return 'screenRecord.whyNoHost';
  if (why === 'platform') return 'screenRecord.whyPlatform';
  if (why === 'denied') return 'screenRecord.denied';
  return 'screenRecord.whyMissing';
}

/** Whether a failure is the system refusing the screen (its words, since the worker is another program). */
export function screenRecordProblemOf(error: string | null | undefined): 'denied' | 'failed' {
  return /permission|denied|access is denied|not (?:permitted|authorized|allowed)|screen recording|tcc|capture device|privacy/i
    .test(String(error ?? ''))
    ? 'denied'
    : 'failed';
}
