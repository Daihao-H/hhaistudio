// @ts-check
/**
 * @typedef {'download' | 'analyse' | 'prepare' | 'load' | 'run' | 'write'} TaskPhase
 * @typedef {{ phase: TaskPhase, pct: number, note?: string, at: number }} TaskProgress
 */
/** @type {Map<string, TaskProgress>} */
const running = new Map();
/** @type {Map<string, NodeJS.Timeout>} */
const expiry = new Map();
/** 已经结束、还在 60 秒保留期里的任务：它们仍是 `running` 里的条目（进度还能读），但不再是「在跑」。 */
const finished = new Set();
const KEEP_MS = 60_000;

/** @param {unknown} taskId @returns {taskId is string} */
const named = (taskId) => typeof taskId === 'string' && taskId.length > 0 && taskId.length <= 200;

/** 阶段文案：界面在进度条上方显示它，不显示英文 phase。 */
const NOTES = /** @type {Record<TaskPhase, string>} */ ({
  download: '正在下载',
  analyse: '正在生成',
  prepare: '正在准备引擎',
  load: '正在加载模型',
  run: '正在生成',
  write: '正在写入文件',
});

/** @param {unknown} taskId @param {TaskPhase} [phase] */
export function beginTask(taskId, phase = 'analyse') {
  if (!named(taskId)) return;
  const timer = expiry.get(taskId);
  if (timer) clearTimeout(timer);
  expiry.delete(taskId);
  finished.delete(taskId);
  running.set(taskId, { phase, pct: 0, note: NOTES[phase], at: Date.now() });
}

/**
 * 报一次进度。`pct` 只有引擎真给了比例才传（eg. ACE 的 audio.end/planned），没有就仍然是 0 —— 界面据此画
 * 「不确定进度」的流动条，而不是编一个假百分比。`note` 是该阶段的短文案（「加载模型 7.0 GB」之类）。
 * @param {unknown} taskId @param {TaskPhase} phase @param {number} pct @param {string} [note]
 */
export function reportTask(taskId, phase, pct, note) {
  if (!named(taskId)) return;
  const held = running.get(taskId);
  const value = Number.isFinite(pct) ? pct : 0;
  running.set(taskId, {
    phase,
    pct: Math.max(held?.pct ?? 0, Math.min(100, Math.max(0, Math.round(value)))),
    note: typeof note === 'string' && note.trim() ? note.trim() : NOTES[phase] ?? held?.note,
    at: Date.now(),
  });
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

/** 这件事是不是已经结束了（仍可读进度，但不再占机器）。 @param {string} taskId */
export function taskFinished(taskId) {
  return finished.has(taskId);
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
