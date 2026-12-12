/**
 * The runtime's own channel for a person's changes to the elements inside a page clip: the overrides are put on the
 * elements after the page draws a frame (`src/overrides.mjs`).
 */

/** One override, as `film.html` holds it (see `film-doc.mjs`'s `OVERRIDE_FIELDS`). */
export interface OverrideEntry {
  /** The CSS selector of the element; absent on the clip's own entry (its fades). */
  at?: string;
  /** Which match, from 1 (every match when not written). */
  n?: number;
  t?: [number, number];
  s?: number | [number, number];
  r?: number;
  /** camelCase CSS properties; numbers get px where CSS wants a length. */
  style?: Record<string, string | number>;
  lock?: true;
  text?: string;
  src?: string | null;
  anim?: unknown;
  attrs?: Record<string, string | null>;
  fade?: [number, number];
  /** On the clip's own entry only: the `[in, out]` tensions that shape its fades. */
  curve?: [number, number];
}

/** What the runtime needs of the clip it is painting: its page's window and what it has touched. */
export interface OverrideClip {
  win?: {
    document: { querySelectorAll(selectors: string): ArrayLike<unknown> };
  };
  touched?: Map<unknown, unknown>;
  found?: unknown[];
}

/** Put the overrides on the elements of the clip's page. */
export function override(clip: OverrideClip, list?: readonly OverrideEntry[]): void;

/** Put back what the overrides changed. */
export function restore(clip: OverrideClip): void;

/** An element's words with a line break for each <br>. */
export function linesOf(el: unknown): string;
