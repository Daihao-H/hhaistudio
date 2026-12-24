/**
 * The colours a clip's keyframe curve is drawn in — one per property, chosen by the person (Settings › General ›
 * Curve colours, 2026-12-21: the old fixed palette read too close to the clip's own picture).
 *
 * Like the timeline's other display choices these live in localStorage (no document, no project file) and reach every
 * mounted overlay through `useCurveColors`, so a colour changed in Settings repaints the timeline at once. A property
 * with no entry falls back to the built-in colour for its channel; a channel outside this list draws in the theme's
 * accent.
 */
import * as React from 'react';

/** The properties whose curve colour can be chosen: the clip slot's own channels. */
export const CURVE_COLOR_KEYS = [
  'opacity', 'gainDb', 'balance', 'timeRemap', 'translate.x', 'translate.y', 'scale', 'rotate',
] as const;

export type CurveColorKey = (typeof CURVE_COLOR_KEYS)[number];

export type CurveColors = Record<CurveColorKey, string>;

/** The colours the curves have always been drawn in, brightened so they read over a thumbnail. */
export const DEFAULT_CURVE_COLORS: CurveColors = {
  opacity: '#4cc9f0',
  gainDb: '#ffb020',
  balance: '#c77dff',
  timeRemap: '#3ddc97',
  'translate.x': '#ff7ab6',
  'translate.y': '#ff9f6b',
  scale: '#9bf6ff',
  rotate: '#f4d35e',
};

const STORAGE_KEY = 'openfilm.curves.colors';
/** Where a channel with no colour of its own draws. */
export const CURVE_COLOR_FALLBACK = 'var(--accent)';

let memory: Partial<CurveColors> = {};
let current: CurveColors | null = null;
const listeners = new Set<() => void>();

const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** The stored colours, merged over the defaults; a key that is not a hex colour is ignored. */
export function readCurveColors(): CurveColors {
  if (current) return current;
  let stored: Partial<CurveColors> = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw != null) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of CURVE_COLOR_KEYS) {
          const value = (parsed as Record<string, unknown>)[key];
          if (isHex(value)) stored[key] = value.toLowerCase();
        }
      }
    }
  } catch { /* no localStorage, or a value that is not an object: the defaults */ }
  current = { ...DEFAULT_CURVE_COLORS, ...memory, ...stored };
  memory = {};
  return current;
}

/** One property's colour, written at once (every overlay redraws through `useCurveColors`). */
export function writeCurveColor(key: CurveColorKey, color: string): void {
  const next: CurveColors = { ...readCurveColors(), [key]: isHex(color) ? color.toLowerCase() : DEFAULT_CURVE_COLORS[key] };
  try {
    const stored: Record<string, string> = {};
    for (const each of CURVE_COLOR_KEYS) {
      if (next[each] !== DEFAULT_CURVE_COLORS[each]) stored[each] = next[each];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch { /* not stored: `memory` has it */ }
  current = next;
  for (const fn of listeners) fn();
}

/** Every property back to the colour it shipped with (the whole key is removed, so a fresh read is the defaults). */
export function resetCurveColors(): void {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* not stored */ }
  current = { ...DEFAULT_CURVE_COLORS };
  for (const fn of listeners) fn();
}

/** Whether anything has been changed from the shipped palette (the settings group greys out its reset). */
export function curveColorsChanged(colors: CurveColors = readCurveColors()): boolean {
  return CURVE_COLOR_KEYS.some((key) => colors[key] !== DEFAULT_CURVE_COLORS[key]);
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The colours in use, re-read whenever Settings writes one. */
export function useCurveColors(): CurveColors {
  return React.useSyncExternalStore(subscribe, readCurveColors, () => DEFAULT_CURVE_COLORS);
}

/** The colour a channel draws in: its own, or the theme's accent for a channel outside the list. */
export function curveColorOf(colors: CurveColors, key: string): string {
  return (colors as Record<string, string | undefined>)[key] ?? CURVE_COLOR_FALLBACK;
}
