/**
 * The preview's switches, kept on this machine across projects:
 *   · `fitPages` (on by default): pages draw their canvas and 3D at the size the viewer shows them (their
 *     devicePixelRatio is the viewer's, see editor/Preview), not at the film's full size scaled down: the same picture
 *     in the viewer, for a fraction of the drawing. Exports always draw at full size.
 *   · `renders` (on by default): a stretch that plays late is rendered in the background once the film stops, and
 *     played from that render from then on (studio/server/preview-cache.mjs, editor/use-preview-renders).
 *   · `stats` (off by default, Settings → Developer): the viewer's corner says how playing goes.
 *
 * And the preview's own resolution (`resolution`): how many of the film's pixels the viewer draws — the whole picture,
 * half of it or a quarter of it. It is a preview's switch only: it is read by the viewer (editor/Preview) and never
 * by an export, which always draws the film at its full size.
 *
 * The server may say the preview is over its performance budget (studio/server/performance.mjs, src/preview-budget.mjs):
 * then the preview draws at half. That is a default, not a lock — once the person picks a level themselves, their choice
 * is kept (`openfilm.preview.resolution.user.v1`) and the budget no longer overrides it.
 */
import { useSyncExternalStore } from 'react';

export type PreviewPrefs = { fitPages: boolean; renders: boolean; stats: boolean };
type Pref = keyof PreviewPrefs;

const DEFAULTS: PreviewPrefs = { fitPages: true, renders: true, stats: false };
const KEY: Record<Pref, string> = { fitPages: 'openfilm.preview.fitPages', renders: 'openfilm.preview.renders', stats: 'openfilm.preview.stats' };

/**
 * How much of the picture the preview draws: all of it, half of it or a quarter of it. The levels are the ones the
 * viewer offers (editor/Preview): a smaller one draws fewer pixels and plays more smoothly on a slow machine.
 */
export type PreviewResolution = 1 | 0.5 | 0.25;

/** The levels, from the sharpest to the smallest. */
export const PREVIEW_RESOLUTIONS: readonly PreviewResolution[] = [1, 0.5, 0.25];

/** Where the level is kept; its own key, so an older Studio's settings are not read as one. */
const RESOLUTION_KEY = 'openfilm.preview.resolution.v1';
/** Whether the person has picked a level themselves: after that, the server's budget leaves it alone. */
const RESOLUTION_USER_KEY = 'openfilm.preview.resolution.user.v1';
/** The level the server's budget asks for when it is tight (src/preview-budget.mjs). */
const DEGRADED_RESOLUTION: PreviewResolution = 0.5;

/** Without localStorage (private window), the choices last this session. */
const memory: Partial<PreviewPrefs> = {};
const listeners = new Set<() => void>();
let current: PreviewPrefs | null = null;
let resolution: PreviewResolution | null = null;
/** What the server last said of the preview's budget: tight enough to draw at half. */
let serverDegraded = false;
/** 此刻机器上正在出图/出歌/转写（/api/local-models/busy）：预览让出像素，拖时间轴才不跟生成抢。 */
let generationBusy = false;
let pressureLevel=0;
export function setPlaybackPressure(level:number) {
  if (pressureLevel===level) return;
  pressureLevel=level;
  if (!chosenByPerson()) for (const fn of listeners) fn();
}
/** Whether the person picked a level in this session (kept in a private window too, where localStorage refuses). */
let userChosen = false;

function read(pref: Pref): boolean {
  try {
    const raw = localStorage.getItem(KEY[pref]);
    if (raw != null) return raw !== '0';
  } catch { /* no localStorage: this session's choice */ }
  return memory[pref] ?? DEFAULTS[pref];
}

export function readPreviewPrefs(): PreviewPrefs {
  current ??= { fitPages: read('fitPages'), renders: read('renders'), stats: read('stats') };
  return current;
}

export function writePreviewPref(pref: Pref, on: boolean): void {
  memory[pref] = on;
  try { localStorage.setItem(KEY[pref], on ? '1' : '0'); } catch { /* not stored: `memory` has it */ }
  current = { ...readPreviewPrefs(), [pref]: on };
  for (const fn of listeners) fn();
}

/**
 * The level a number names: the largest of the levels that is not above it. A number that is not one of them is
 * brought to the nearest one below it (0.3 → a quarter, 0.75 → a half), and anything larger than the whole picture
 * is the whole picture — the viewer never draws more than the film has.
 */
export function previewResolutionOf(value: number): PreviewResolution {
  if (!Number.isFinite(value)) return 1;
  let level: PreviewResolution = PREVIEW_RESOLUTIONS[PREVIEW_RESOLUTIONS.length - 1]!;
  for (const one of PREVIEW_RESOLUTIONS) if (one <= value + 1e-9 && one > level) level = one;
  return level;
}

/** The level the person stored (the whole picture until it is changed). */
function storedResolution(): PreviewResolution {
  if (resolution != null) return resolution;
  let stored: number | null = null;
  try {
    const raw = localStorage.getItem(RESOLUTION_KEY);
    if (raw != null) stored = Number(raw);
  } catch { /* no localStorage: this session's choice */ }
  resolution = stored != null && Number.isFinite(stored) ? previewResolutionOf(stored) : 1;
  return resolution;
}

/** Whether a level was picked by the person, rather than only by the budget. */
function chosenByPerson(): boolean {
  if (userChosen) return true;
  try { return localStorage.getItem(RESOLUTION_USER_KEY) === '1'; } catch { return false; }
}

/**
 * Tell the preview what the server's budget says: tight (half) or not. Called by the viewer when it reads
 * `/api/performance`; it does not touch the person's own choice, which wins.
 */
export function setPreviewDegraded(degraded: boolean): void {
  if (serverDegraded === degraded) return;
  serverDegraded = degraded;
  for (const fn of listeners) fn();
}

/**
 * Tell the preview whether something is being generated on this machine right now (出图/出歌/转写/抠像).
 * It is the same kind of default as the budget's: the person's own pick still wins.
 */
export function setGenerationBusy(on: boolean): void {
  if (generationBusy === on) return;
  generationBusy = on;
  for (const fn of listeners) fn();
}

/**
 * The level the preview draws at now: the server's half when the budget is tight and the person has not picked one,
 * else the person's own level (the whole picture until it is changed).
 */
export function readPreviewResolution(): PreviewResolution {
  if (chosenByPerson()) return storedResolution();
  const base=serverDegraded || generationBusy ? DEGRADED_RESOLUTION : storedResolution();
  return previewResolutionOf(base/(2**pressureLevel));
}

/** Draw the preview at this level; the level it settles on is the one that was stored, and it is the person's own from now on. */
export function writePreviewResolution(value: number): PreviewResolution {
  const next = previewResolutionOf(value);
  resolution = next;
  userChosen = true;
  try {
    localStorage.setItem(RESOLUTION_KEY, String(next));
    localStorage.setItem(RESOLUTION_USER_KEY, '1');
  } catch { /* not stored: the level lasts this session */ }
  for (const fn of listeners) fn();
  return next;
}

/** The switches, kept up to date wherever one is changed. */
export function usePreviewPrefs(): PreviewPrefs {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readPreviewPrefs, () => DEFAULTS);
}

/** The level the preview draws at, kept up to date wherever it is changed. */
export function usePreviewResolution(): PreviewResolution {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readPreviewResolution, () => 1);
}
