// @ts-check
/**
 * Where a picture's background being taken out has got to, for the Studio that asked (providers/local.mjs starts it,
 * the UI polls it through `/api/local-models/cutout-progress/<taskId>`). Kept in this process: the run is a child
 * process of the Studio's, and its progress lines reach here as it prints them.
 */

/** @typedef {{ phase: 'download' | 'analyse', pct: number, at: number }} CutoutProgress */
/** @type {Map<string, CutoutProgress>} */
const running = new Map();
/** How long a finished run is still answered (a poll may be in flight when it ends). */
const KEEP_MS = 60_000;

/** A run starting: at the model, nothing done yet. @param {unknown} taskId */
export function beginCutout(taskId) {
  if (typeof taskId !== 'string' || !taskId) return;
  running.set(taskId, { phase: 'download', pct: 0, at: Date.now() });
}

/** Where it is now, never going back. @param {unknown} taskId @param {'download' | 'analyse'} phase @param {number} pct */
export function reportCutout(taskId, phase, pct) {
  if (typeof taskId !== 'string' || !taskId) return;
  const held = running.get(taskId);
  const next = Math.max(held?.pct ?? 0, Math.min(100, Math.max(0, Math.round(pct))));
  running.set(taskId, { phase, pct: next, at: Date.now() });
}

/** It ended (made or failed): the last state stays answerable for a while. @param {unknown} taskId */
export function endCutout(taskId) {
  if (typeof taskId !== 'string' || !taskId) return;
  const timer = setTimeout(() => running.delete(taskId), KEEP_MS);
  timer.unref?.();
}

/** @param {string} taskId @returns {CutoutProgress | null} */
export function cutoutProgress(taskId) {
  return running.get(taskId) ?? null;
}
