/**
 * Satellite windows (P3): the mixer, the scopes and the library can each live in a window of their own, on a second
 * screen. Where such a window opens is remembered per panel (beside the stage's state), its first size suits the
 * panel, and the same display rules as the stage window apply (a display unplugged, the window comes back).
 * Pure but for the small state files (stage-window.mjs keeps the placement itself).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { placeStageWindow } from './stage-window.mjs';

/** The panels that may be shown in a window of their own. */
export const SATELLITE_PANELS = ['mixer', 'scopes', 'library'];
/** W6: a satellite window's private memory may not pass this (MB). */
export const SATELLITE_MEMORY_CAP_MB = 320;

/** Each panel's least size and the size it opens at the first time (px). */
const SIZES = {
  mixer: { min: { width: 480, height: 220 }, first: { width: 960, height: 360 } },
  scopes: { min: { width: 320, height: 240 }, first: { width: 560, height: 420 } },
  library: { min: { width: 360, height: 320 }, first: { width: 720, height: 640 } },
};

const sizesOf = (panel) => SIZES[SATELLITE_PANELS.includes(panel) ? panel : 'mixer'];
const fileOf = (panel) => `satellite-${SATELLITE_PANELS.includes(panel) ? panel : 'mixer'}-window.json`;

/** The least size of a satellite window, for the panel it shows. */
export function satelliteMinimum(panel) {
  return sizesOf(panel).min;
}

/** The display a box is on: the one holding its middle (stage-window.mjs's rule, kept here for the first placement). */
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

/**
 * Where a satellite window opens: the stage window's placement (a remembered spot when its display is still here,
 * else a second display, else the main window's right edge), sized to the panel on a first launch.
 */
export function placeSatelliteWindow(displays, saved, mainBounds, panel = 'mixer') {
  const placed = placeStageWindow(displays, saved, mainBounds);
  if (saved?.bounds) return placed;
  const list = Array.isArray(displays) ? displays : [];
  const first = sizesOf(panel).first;
  const display = list.find((d) => d.id === placed.displayId) ?? list[0];
  const area = display?.workArea ?? display?.bounds;
  if (!area) return { ...placed, bounds: { ...placed.bounds, width: first.width, height: first.height } };
  const width = Math.min(area.width, first.width);
  const height = Math.min(area.height, first.height);
  /* the same place the stage picks: centered on a display of its own, at the right edge of the main one */
  const mainDisplay = mainBounds ? displayOf(list, mainBounds) : list[0];
  const onSecond = display && display.id !== mainDisplay?.id;
  const x = onSecond ? area.x + Math.round((area.width - width) / 2) : area.x + area.width - width;
  const y = area.y + Math.round((area.height - height) / 2);
  return { ...placed, bounds: { x, y, width, height } };
}

/** Where a panel's satellite window was left, or null (a first launch, a file gone or not readable). */
export function readSatelliteState(dir, panel) {
  try {
    const stored = JSON.parse(readFileSync(join(dir, fileOf(panel)), 'utf8'));
    const bounds = stored?.bounds;
    if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return null;
    return { displayId: Number.isFinite(stored.displayId) ? stored.displayId : null, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } };
  } catch { return null; }
}

/** Keeps where the panel's satellite window was left, for next time (a file not writable is no reason to stop). */
export function writeSatelliteState(dir, panel, state) {
  try { writeFileSync(join(dir, fileOf(panel)), JSON.stringify(state)); } catch { /* kept until next time */ }
}
