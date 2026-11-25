/**
 * The stage window (W2): where it opens, where it was left, and what it costs. The picture on a second screen is a
 * window of its own (W1's registry has it); this says which display it goes to and how much memory it may hold (W6),
 * all of it pure but for the small state file beside the main window's (window-state.mjs).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The stage window's least size (px): smaller, the picture has nowhere to be. */
const STAGE_MIN = { width: 320, height: 200 };
/** Its first size on a display of its own (px), within what that display has. */
const STAGE_FIRST = { width: 1280, height: 800 };
/** W6: the stage window's private memory may not pass this (MB)… */
export const STAGE_MEMORY_CAP_MB = 600;
/** …nor this share of the main window's. */
export const STAGE_MEMORY_RATIO = 0.4;
/** The file beside window.json where the stage window was left. */
const STAGE_FILE = 'stage-window.json';

/** The median of the values (0 for none): memory read three times is judged by its middle one (W6). */
export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * What the stage window costs, read as Electron's process memory (KB): its three samples' median, against the main
 * window's and the cap. `ok` when it holds both.
 */
export function memoryVerdict({ mainKB, stageSamplesKB, capMB = STAGE_MEMORY_CAP_MB, ratio = STAGE_MEMORY_RATIO }) {
  const stage = median(stageSamplesKB) / 1024;
  const main = Math.max(0, Number(mainKB) || 0) / 1024;
  const withinRatio = main > 0 ? stage <= main * ratio : null;
  const withinCap = stage <= capMB;
  return {
    stageMB: Math.round(stage),
    mainMB: Math.round(main),
    ratio: main > 0 ? Math.round((stage / main) * 100) / 100 : null,
    withinRatio,
    withinCap,
    ok: withinCap && withinRatio !== false,
  };
}

/** The display a box is on: the one holding its middle, else the nearest. */
function displayOf(displays, box) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  let best = null;
  let away = Infinity;
  for (const display of displays) {
    const area = display.workArea ?? display.bounds;
    if (!area) continue;
    const inside = cx >= area.x && cx < area.x + area.width && cy >= area.y && cy < area.y + area.height;
    const dx = cx - (area.x + area.width / 2);
    const dy = cy - (area.y + area.height / 2);
    const distance = inside ? -1 : dx * dx + dy * dy;
    if (distance < away) { away = distance; best = display; }
  }
  return best;
}

/** `bounds` made to fit `area` (its size first, then its place); the same box when there is no area. */
function fitInto(bounds, area) {
  if (!area) return bounds;
  const width = Math.max(STAGE_MIN.width, Math.min(bounds.width, area.width));
  const height = Math.max(STAGE_MIN.height, Math.min(bounds.height, area.height));
  return {
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    width,
    height,
  };
}

/**
 * Where the stage window opens: where it was left when that display is still there, else centered on a second display
 * when there is one (the point of it), else over the main window's display at its right edge. `mainBounds`: the main
 * window's; null on a first launch without one.
 */
export function placeStageWindow(displays, saved, mainBounds, preferred = null) {
  const list = Array.isArray(displays) ? displays : [];
  if (!list.length) {
    return { displayId: null, bounds: preferred ?? saved?.bounds ?? { ...STAGE_FIRST, x: 0, y: 0 } };
  }
  if (preferred || (saved?.bounds && Number.isFinite(saved.bounds.x) && Number.isFinite(saved.bounds.y))) {
    const bounds = preferred ?? saved.bounds;
    const display = (preferred ? displayOf(list, bounds) : null) ?? list.find((candidate) => candidate.id === saved.displayId) ?? displayOf(list, bounds);
    const area = display?.workArea ?? display?.bounds;
    return { displayId: display?.id ?? null, bounds: fitInto(bounds, area) };
  }
  const mainDisplay = mainBounds ? displayOf(list, mainBounds) : list[0];
  const second = list.find((display) => display.id !== mainDisplay?.id) ?? null;
  const display = second ?? mainDisplay ?? list[0];
  const area = display.workArea ?? display.bounds;
  const width = Math.min(area.width, STAGE_FIRST.width);
  const height = Math.min(area.height, STAGE_FIRST.height);
  const x = second
    ? area.x + Math.round((area.width - width) / 2)
    : area.x + area.width - width;
  const y = area.y + Math.round((area.height - height) / 2);
  return { displayId: display.id ?? null, bounds: { x, y, width, height } };
}

/** Where the stage window was left, or null (a first launch, a file gone or not readable). */
export function readStageState(dir) {
  try {
    const stored = JSON.parse(readFileSync(join(dir, STAGE_FILE), 'utf8'));
    const bounds = stored?.bounds;
    if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return null;
    return { displayId: Number.isFinite(stored.displayId) ? stored.displayId : null, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } };
  } catch { return null; }
}

/** Keeps where the stage window was left, for next time (a file not writable is no reason to stop). */
export function writeStageState(dir, state) {
  try { writeFileSync(join(dir, STAGE_FILE), JSON.stringify(state)); } catch { /* kept until next time */ }
}
