// @ts-check
/** @typedef {'download' | 'analyse'} TaskPhase */
/** @typedef {{ phase: TaskPhase, pct: number, at: number }} TaskProgress */
/** @type {Map<string, TaskProgress>} */
const running = new Map();
/** @type {Map<string, NodeJS.Timeout>} */
const expiry = new Map();
const KEEP_MS = 60_000;

/** @param {unknown} taskId @returns {taskId is string} */
const named = (taskId) => typeof taskId === 'string' && taskId.length > 0 && taskId.length <= 200;

/** @param {unknown} taskId @param {TaskPhase} [phase] */
export function beginTask(taskId, phase = 'analyse') {
  if (!named(taskId)) return;
  const timer = expiry.get(taskId);
  if (timer) clearTimeout(timer);
  expiry.delete(taskId);
  running.set(taskId, { phase, pct: 0, at: Date.now() });
}

/** @param {unknown} taskId @param {TaskPhase} phase @param {number} pct */
export function reportTask(taskId, phase, pct) {
  if (!named(taskId)) return;
  const held = running.get(taskId);
  const value = Number.isFinite(pct) ? pct : 0;
  running.set(taskId, { phase, pct: Math.max(held?.pct ?? 0, Math.min(100, Math.max(0, Math.round(value)))), at: Date.now() });
}

/** @param {unknown} taskId */
export function endTask(taskId) {
  if (!named(taskId)) return;
  const timer = setTimeout(() => { running.delete(taskId); expiry.delete(taskId); }, KEEP_MS);
  timer.unref?.();
  expiry.set(taskId, timer);
}

/** @param {string} taskId @returns {TaskProgress | null} */
export function taskProgress(taskId) {
  return running.get(taskId) ?? null;
}
