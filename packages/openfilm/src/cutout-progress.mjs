// @ts-check
import { beginTask, endTask, reportTask, taskProgress } from './task-progress.mjs';

/** @param {unknown} taskId */
export function beginCutout(taskId) {
  beginTask(taskId, 'download');
}

/** @param {unknown} taskId @param {'download' | 'analyse'} phase @param {number} pct */
export function reportCutout(taskId, phase, pct) {
  reportTask(taskId, phase, pct);
}

/** @param {unknown} taskId */
export function endCutout(taskId) {
  endTask(taskId);
}

/** @param {string} taskId */
export function cutoutProgress(taskId) {
  return taskProgress(taskId);
}
