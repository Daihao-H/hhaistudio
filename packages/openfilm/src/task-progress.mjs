// @ts-check
/** @typedef {'download' | 'analyse'} TaskPhase */
/** @typedef {{ phase: TaskPhase, pct: number, at: number }} TaskProgress */
/** @type {Map<string, TaskProgress>} */
const running = new Map();
/** @type {Map<string, NodeJS.Timeout>} */
const expiry = new Map();
/** 已经结束、还在 60 秒保留期里的任务：它们仍是 `running` 里的条目（进度还能读），但不再是「在跑」。 */
const finished = new Set();
const KEEP_MS = 60_000;

/** @param {unknown} taskId @returns {taskId is string} */
const named = (taskId) => typeof taskId === 'string' && taskId.length > 0 && taskId.length <= 200;

/** @param {unknown} taskId @param {TaskPhase} [phase] */
export function beginTask(taskId, phase = 'analyse') {
  if (!named(taskId)) return;
  const timer = expiry.get(taskId);
  if (timer) clearTimeout(timer);
  expiry.delete(taskId);
  finished.delete(taskId);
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
  finished.add(taskId);
  const timer = setTimeout(() => { running.delete(taskId); expiry.delete(taskId); finished.delete(taskId); }, KEEP_MS);
  timer.unref?.();
  expiry.set(taskId, timer);
}

/** @param {string} taskId @returns {TaskProgress | null} */
export function taskProgress(taskId) {
  return running.get(taskId) ?? null;
}

/**
 * 还在跑的任务（进度看 `taskProgress`，这里只回答「此刻有几件事在占机器」）。
 *
 * 预览降级用它：出图/出歌/转写/抠像时 GPU 与磁盘都在忙，预览要少画一些像素，否则拖时间轴会卡；
 * 结束的任务虽然还留在 `running` 里（60 秒的保留期，给界面把进度收尾），但不算忙。
 * @returns {{ taskId: string, phase: TaskPhase, pct: number }[]}
 */
export function activeTasks() {
  /** @type {{ taskId: string, phase: TaskPhase, pct: number }[]} */
  const out = [];
  for (const [taskId, one] of running) if (!finished.has(taskId)) out.push({ taskId, phase: one.phase, pct: one.pct });
  return out;
}
