/**
 * Small rules of the Projects page: how long its list is waited for, and when a card asks again for a poster that is
 * still being drawn.
 */

/** How long the list is waited for before the page says it could not load it (and offers to try again). */
export const LIST_WAIT_MS = 15_000;

/** How long to wait before reading the list again after it could not be read; used up, the page says so. */
export const LOAD_RETRY_DELAYS = [400, 900, 1800, 3000] as const;

/** The wait after a failed read `tried` (0: the first); null: no more tries, the page says it could not load it. */
export function loadRetryDelay(tried: number): number | null {
  return tried < LOAD_RETRY_DELAYS.length ? LOAD_RETRY_DELAYS[tried] : null;
}

/** Back at the window: a list read this recently is not read again (focus and visibilitychange come together). */
export const FOCUS_REFRESH_MS = 1000;

/** What `promise` gives, or a failure once `ms` have passed without it. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`no answer within ${ms / 1000} s`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); done(value); },
      (error: unknown) => { clearTimeout(timer); fail(error); },
    );
  });
}

/**
 * A card's poster that did not come (still being drawn, which Studio answers at once rather than hold the browser's
 * connection): asked for again after this many ms, `tried` times so far; null: given up (the card keeps its face).
 */
export function posterRetryDelay(tried: number): number | null {
  return tried < 4 ? 4000 * 2 ** tried : null;
}

/** The poster's address for try `n` (0: the first), so the browser asks Studio again rather than its cache. */
export function posterTry(url: string, n: number): string {
  return n ? `${url}${url.includes('?') ? '&' : '?'}try=${n}` : url;
}

/**
 * Whether a click on a card opens it: not the second click of a double-click (`detail` 2 or more). The first click
 * opened something already, a folder say, and what stands under the pointer now was not aimed at. A key press (Enter,
 * Space: `detail` 0) opens.
 */
export function opensOnClick(event: { detail: number }): boolean {
  return event.detail < 2;
}
