/**
 * The theme: light, dark, the system's, or ADX-like. The choice is kept in localStorage `openfilm.theme` and shown as
 * `<html data-theme>`; index.html applies it before the first paint, this keeps it current afterwards, in every page
 * of Studio that is open.
 *
 * `adx-like` is a third palette over the same semantic names (globals.css): it changes the values of the variables,
 * not the components, so the edit pages are not broken by it. It is a dark palette, so the window's own theme is told
 * `dark` for it.
 */
import React from 'react';

export type ThemeMode = 'light' | 'dark' | 'system' | 'adx-like';

const KEY = 'openfilm.theme';
const dark = () => window.matchMedia('(prefers-color-scheme: dark)');

/** The desktop window's own theme (preload's `openfilmNative.setTheme`): its system menus and native dropdown lists. */
function nativeTheme(theme: 'dark' | 'light') {
  (window as unknown as { openfilmNative?: { setTheme?: (theme: 'dark' | 'light') => void } }).openfilmNative?.setTheme?.(theme);
}

function saved(): ThemeMode {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'system' || value === 'adx-like' ? value : 'dark';
  } catch { return 'dark'; }
}

function apply(mode: ThemeMode) {
  const theme = mode === 'system' ? (dark().matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = theme;
  /* without this the window keeps the system's light theme, and every native <select> list (and menu) opens white */
  try { nativeTheme(theme === 'adx-like' ? 'dark' : theme); } catch { /* a browser has no native theme */ }
}

const listeners = new Set<() => void>();

/* "System" follows the system while Studio is open, not only when it starts */
if (typeof window !== 'undefined') dark().addEventListener('change', () => { if (saved() === 'system') apply('system'); });
/* a theme chosen in another of Studio's pages (another tab of the app, another window) is this one's too */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    apply(saved());
    for (const listener of listeners) listener();
  });
}
/* the theme the page opened with (index.html already set it): tell the window too, once this module is loaded */
if (typeof window !== 'undefined') apply(saved());

export function setThemeMode(mode: ThemeMode) {
  try { localStorage.setItem(KEY, mode); } catch { /* not kept past this page */ }
  apply(mode);
  for (const listener of listeners) listener();
}

/** The chosen theme and a way to change it; every user of it sees the change. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const mode = React.useSyncExternalStore((on) => { listeners.add(on); return () => listeners.delete(on); }, saved, () => 'dark' as ThemeMode);
  return [mode, setThemeMode];
}
