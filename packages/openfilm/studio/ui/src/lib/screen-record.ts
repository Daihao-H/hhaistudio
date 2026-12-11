/**
 * The top bar's screen recorder, as words and as problems (components/ScreenRecordButton): how long a recording has run,
 * which sentence says why the button cannot be used, and whether a failure is the system refusing the screen (which the
 * person can allow, so the words say where) or anything else (which goes through as the recorder said it).
 */
import type { HostScreenRecordReason } from './host';

/** Why the button cannot be used: no app behind the page, the system refusing it, or the app saying so. */
export type ScreenRecordWhy = HostScreenRecordReason | 'no-host' | 'denied';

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
