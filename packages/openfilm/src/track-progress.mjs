// @ts-check
import { beginTask, endTask, reportTask, taskProgress } from './task-progress.mjs';

/** @param {unknown} taskId */
export function beginTrack(taskId) {
  beginTask(taskId, 'analyse');
}

/** @param {unknown} taskId @param {number} pct */
export function reportTrack(taskId, pct) {
  reportTask(taskId, 'analyse', pct);
}

/** @param {unknown} taskId */
export function endTrack(taskId) {
  endTask(taskId);
}

/** @param {string} taskId */
export function trackProgress(taskId) {
  return taskProgress(taskId);
}
