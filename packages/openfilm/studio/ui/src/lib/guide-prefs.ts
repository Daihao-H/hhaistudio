/**
 * The guides over the picture (components/StageGuides): the title safe area, the action safe area and the rule of
 * thirds. They are on by default — the picture a film is framed on should say where a broadcast's title and action
 * stay — and what the person turns off or on is kept on this machine across projects (`openfilm.preview.guides.v1`).
 *
 * A choice already kept is read back as it is, `false` included: only a set that was never stored, or a field that is
 * not a boolean, takes the default. The guides are the viewer's, never the film's: an export carries none of them.
 */
import { useSyncExternalStore } from 'react';

/** Which guides are drawn. */
export type GuideSet = {
  /** The 90% title safe area. */
  title: boolean;
  /** The 93% action safe area. */
  action: boolean;
  /** The rule of thirds. */
  thirds: boolean;
};

/** What is drawn until the person says otherwise: all the guides. */
export const DEFAULT_GUIDES: GuideSet = { title: true, action: true, thirds: true };

/** Where the set is kept; its own key, so an older Studio's settings are not read as one. */
const KEY = 'openfilm.preview.guides.v1';

const listeners = new Set<() => void>();
/** The set read once and kept: the same object for `useSyncExternalStore`, and this session's choice without storage. */
let current: GuideSet | null = null;

/**
 * A stored set: every field the person has is kept as it was stored, `false` included; only a field that is missing
 * or not a boolean takes the default. A value that is not a set at all is null (the default set).
 */
export function guidesFromStored(parsed: unknown): GuideSet | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const stored = parsed as Record<string, unknown>;
  const one = (key: keyof GuideSet) => (typeof stored[key] === 'boolean' ? stored[key] as boolean : DEFAULT_GUIDES[key]);
  return { title: one('title'), action: one('action'), thirds: one('thirds') };
}

export function readGuides(): GuideSet {
  if (current) return current;
  let stored: GuideSet | null = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw != null) stored = guidesFromStored(JSON.parse(raw));
  } catch { /* no localStorage, or a value that is not JSON: the default */ }
  current = stored ?? DEFAULT_GUIDES;
  return current;
}

/** Keep this set: it is what the viewer draws from now on, and what it opens with next time. */
export function writeGuides(next: GuideSet): void {
  current = { title: !!next.title, action: !!next.action, thirds: !!next.thirds };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* not stored: `current` has it */ }
  for (const fn of listeners) fn();
}

/** The guides to draw and a way to change them; every viewer of the picture sees the change. */
export function useGuides(): [GuideSet, (next: GuideSet) => void] {
  const value = useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readGuides, () => DEFAULT_GUIDES);
  return [value, writeGuides];
}
