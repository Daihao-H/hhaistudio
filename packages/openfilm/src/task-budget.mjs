// @ts-check
/**
 * One budget for every engine: video memory and system memory are finite, and two models that each fit do not always fit
 * together. The scheduler answers whether a task may start now, or where it stands in the queue — it never waits on its
 * own, so a caller (and a test) can decide when to look again with `drain()`.
 *
 * Foreground work — a voice-over audition, a cutout — goes before background batches; within a priority the order is the
 * order they asked. A model may stay hot only inside the same budget: keeping one warm is allowed to push an older idle
 * one out (LRU), never a model a running task is using. `evictIdle()` names the hot models that have not been touched for
 * long enough and lets go of them.
 *
 * No child process is ever started here. `now` is injected, so all times are testable.
 */

/** Floating-point noise while adding memory figures. */
const EPSILON = 1e-9;
/** The task kinds that are foreground by default: what a person is waiting on. */
export const FOREGROUND_KINDS = new Set(['tts', 'voice', 'clon', 'cutout', 'preview', 'asr']);

/** @param {number} value */
function round(value) {
  return Math.round(value * 100) / 100;
}

/** @param {unknown} value @returns {number} */
function nonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * A request's priority as 1 (foreground) or 0 (background). A named priority wins; otherwise the kind decides, so a
 * voice-over audition queued without ceremony still goes before a batch.
 * @param {unknown} priority @param {unknown} kind
 * @returns {0 | 1}
 */
export function normalizePriority(priority, kind) {
  if (priority === 'foreground' || priority === 'high' || priority === true) return 1;
  if (priority === 'background' || priority === 'low' || priority === false) return 0;
  if (typeof priority === 'number' && Number.isFinite(priority)) return priority > 0 ? 1 : 0;
  return FOREGROUND_KINDS.has(String(kind ?? '')) ? 1 : 0;
}

/**
 * A budget and a queue over it. Every task asks for a little video memory and a little system memory; anything that does
 * not fit waits, in priority order.
 *
 * @param {{ totalVramGb?: number, totalRamMb?: number, now?: () => number }} [options]
 */
export function createScheduler(options = {}) {
  const vramBudget = nonNegative(options.totalVramGb);
  const ramBudget = nonNegative(options.totalRamMb);
  const now = typeof options.now === 'function' ? options.now : Date.now;

  /** @type {Map<string, { id: string, kind: string, vramGb: number, ramMb: number, priority: 0 | 1, startedAt: number }>} */
  const active = new Map();
  /** @type {{ id: string, kind: string, vramGb: number, ramMb: number, priority: 0 | 1, seq: number, askedAt: number }[]} */
  const queued = [];
  /** @type {Map<string, { vramGb: number, ramMb: number, lastUsed: number, loadedAt: number }>} */
  const hot = new Map();
  let seq = 0;

  /** @returns {{ vramGb: number, ramMb: number }} */
  function used() {
    let vramGb = 0;
    let ramMb = 0;
    for (const task of active.values()) {
      vramGb += task.vramGb;
      ramMb += task.ramMb;
    }
    return { vramGb: round(vramGb), ramMb: round(ramMb) };
  }

  /** @param {{ vramGb: number, ramMb: number }} need */
  function fits(need) {
    const taken = used();
    return taken.vramGb + need.vramGb <= vramBudget + EPSILON && taken.ramMb + need.ramMb <= ramBudget + EPSILON;
  }

  /** @param {{ id: string, kind: string, vramGb: number, ramMb: number, priority: 0 | 1, startedAt: number }} task */
  function permitFor(task) {
    return {
      id: task.id,
      kind: task.kind,
      vramGb: task.vramGb,
      ramMb: task.ramMb,
      priority: task.priority,
      startedAt: task.startedAt,
      release: () => release(task.id),
    };
  }

  /** @param {typeof queued[number]} request */
  function reasonFor(request) {
    const taken = used();
    if (taken.vramGb + request.vramGb > vramBudget + EPSILON) {
      return `显存不足：需要 ${round(request.vramGb)}GB，剩余 ${round(Math.max(0, vramBudget - taken.vramGb))}GB`;
    }
    if (taken.ramMb + request.ramMb > ramBudget + EPSILON) {
      return `内存不足：需要 ${Math.round(request.ramMb)}MB，剩余 ${Math.round(Math.max(0, ramBudget - taken.ramMb))}MB`;
    }
    return '前面还有更高优先级的任务';
  }

  /** @param {string} id */
  function positionOf(id) {
    sortQueue();
    const index = queued.findIndex((request) => request.id === id);
    return index < 0 ? 0 : index + 1;
  }

  function sortQueue() {
    queued.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
  }

  /** @param {typeof queued[number]} request */
  function start(request) {
    const task = {
      id: request.id,
      kind: request.kind,
      vramGb: request.vramGb,
      ramMb: request.ramMb,
      priority: request.priority,
      startedAt: now(),
    };
    active.set(task.id, task);
    return permitFor(task);
  }

  /**
   * Ask for room for one task. If it fits at the front of the queue it starts at once; otherwise it waits, with its
   * position among the tasks already waiting.
   * @param {{ id: unknown, kind?: unknown, vramGb?: unknown, ramMb?: unknown, priority?: unknown }} request
   * @returns {{ ok: true, permit: ReturnType<typeof permitFor> } | { ok: false, queued: boolean, position: number, reason: string }}
   */
  function acquire(request = { id: undefined }) {
    const id = typeof request.id === 'string' ? request.id.trim() : '';
    if (!id) return { ok: false, queued: false, position: 0, reason: '缺少任务 id' };
    if (active.has(id)) return { ok: false, queued: false, position: 0, reason: '同 id 的任务已在运行' };
    const waiting = queued.find((one) => one.id === id);
    if (waiting) return { ok: false, queued: true, position: positionOf(id), reason: '同 id 的任务已在队列中' };

    const task = {
      id,
      kind: String(request.kind ?? 'task'),
      vramGb: nonNegative(request.vramGb),
      ramMb: nonNegative(request.ramMb),
      priority: normalizePriority(request.priority, request.kind),
      seq: ++seq,
      askedAt: now(),
    };
    queued.push(task);
    sortQueue();
    if (queued[0] === task && fits(task)) {
      queued.shift();
      return { ok: true, permit: start(task) };
    }
    return { ok: false, queued: true, position: positionOf(id), reason: reasonFor(task) };
  }

  /**
   * Starts waiting tasks from the front of the queue for as long as the next one fits. Stops at the first that does not,
   * so a large foreground task is never passed over by a small background one.
   * @returns {ReturnType<typeof permitFor>[]}
   */
  function drain() {
    sortQueue();
    /** @type {ReturnType<typeof permitFor>[]} */
    const started = [];
    while (queued.length) {
      const next = queued[0];
      if (!next || !fits(next)) break;
      queued.shift();
      started.push(start(next));
    }
    return started;
  }

  /**
   * A task ended. Its memory returns to the budget; a hot model with the same id is touched, not unloaded.
   * @param {unknown} id
   */
  function release(id) {
    const key = typeof id === 'string' ? id.trim() : '';
    if (!key) return false;
    const ended = active.delete(key);
    const kept = hot.get(key);
    if (kept) hot.set(key, { ...kept, lastUsed: now() });
    return ended;
  }

  /**
   * A task is abandoned, active or waiting. Its memory returns to the budget at once.
   * @param {unknown} id
   */
  function cancel(id) {
    const key = typeof id === 'string' ? id.trim() : '';
    if (!key) return false;
    const wasActive = active.delete(key);
    const index = queued.findIndex((request) => request.id === key);
    if (index >= 0) queued.splice(index, 1);
    return wasActive || index >= 0;
  }

  /** @returns {{ active: { id: string, kind: string, vramGb: number, ramMb: number, priority: 0 | 1, startedAt: number }[], queued: { id: string, kind: string, vramGb: number, ramMb: number, priority: 0 | 1, position: number }[], usedVramGb: number, usedRamMb: number, freeVramGb: number, freeRamMb: number, hot: { id: string, vramGb: number, ramMb: number, lastUsed: number }[] }} */
  function snapshot() {
    const taken = used();
    sortQueue();
    return {
      active: [...active.values()].map((task) => ({ ...task })),
      queued: queued.map((request, index) => ({
        id: request.id,
        kind: request.kind,
        vramGb: request.vramGb,
        ramMb: request.ramMb,
        priority: request.priority,
        position: index + 1,
      })),
      usedVramGb: taken.vramGb,
      usedRamMb: taken.ramMb,
      freeVramGb: round(Math.max(0, vramBudget - taken.vramGb)),
      freeRamMb: Math.round(Math.max(0, ramBudget - taken.ramMb)),
      hot: [...hot.entries()].map(([id, model]) => ({ id, vramGb: model.vramGb, ramMb: model.ramMb, lastUsed: model.lastUsed })),
    };
  }

  /** The video and system memory the hot models hold. */
  function hotTotals() {
    let vramGb = 0;
    let ramMb = 0;
    for (const model of hot.values()) {
      vramGb += model.vramGb;
      ramMb += model.ramMb;
    }
    return { vramGb: round(vramGb), ramMb: round(ramMb) };
  }

  /** The least recently used hot model that no running task is using. */
  function evictable() {
    let choice = null;
    for (const [id, model] of hot) {
      if (active.has(id)) continue;
      if (!choice || model.lastUsed < choice.lastUsed) choice = { id, lastUsed: model.lastUsed };
    }
    return choice?.id ?? null;
  }

  /**
   * Keeps a model hot, inside the budget. If keeping it means pushing out older idle ones, they are named in `evicted`
   * and let go; a running task's model is never pushed out. A model that alone exceeds the budget is refused.
   * @param {{ id?: unknown, vramGb?: unknown, ramMb?: unknown }} [model]
   * @returns {{ ok: boolean, evicted: string[], reason?: string }}
   */
  function markHot(model = {}) {
    const id = typeof model.id === 'string' ? model.id.trim() : '';
    if (!id) return { ok: false, evicted: [], reason: '缺少模型 id' };
    const need = { vramGb: nonNegative(model.vramGb), ramMb: nonNegative(model.ramMb) };
    if (need.vramGb > vramBudget + EPSILON || need.ramMb > ramBudget + EPSILON) {
      return { ok: false, evicted: [], reason: '模型本身超出总预算' };
    }
    const before = new Map(hot);
    hot.delete(id);
    /** @type {string[]} */
    const evicted = [];
    for (;;) {
      const kept = hotTotals();
      if (kept.vramGb + need.vramGb <= vramBudget + EPSILON && kept.ramMb + need.ramMb <= ramBudget + EPSILON) break;
      const victim = evictable();
      if (!victim) {
        hot.clear();
        for (const [key, value] of before) hot.set(key, value);
        return { ok: false, evicted: [], reason: '预算不足且没有可释放的空闲模型' };
      }
      hot.delete(victim);
      evicted.push(victim);
    }
    const at = now();
    hot.set(id, { vramGb: need.vramGb, ramMb: need.ramMb, lastUsed: at, loadedAt: at });
    return { ok: true, evicted };
  }

  /**
   * Marks a hot model as just used, so LRU does not take it next.
   * @param {unknown} id
   */
  function touch(id) {
    const key = typeof id === 'string' ? id.trim() : '';
    const model = key ? hot.get(key) : undefined;
    if (!model) return false;
    hot.set(key, { ...model, lastUsed: now() });
    return true;
  }

  /**
   * The hot models that have gone untouched for `idleMs`: they are let go and their ids returned. A model being used by a
   * running task is never returned.
   * @param {number | (() => number)} [at] @param {number} [idleMs]
   * @returns {string[]}
   */
  function evictIdle(at = now, idleMs = 0) {
    const moment = typeof at === 'function' ? at() : Number(at);
    const limit = nonNegative(idleMs);
    /** @type {string[]} */
    const gone = [];
    for (const [id, model] of hot) {
      if (active.has(id)) continue;
      if (moment - model.lastUsed >= limit) gone.push(id);
    }
    for (const id of gone) hot.delete(id);
    return gone;
  }

  /** The models currently kept hot. */
  function hotModels() {
    return [...hot.entries()].map(([id, model]) => ({ id, vramGb: model.vramGb, ramMb: model.ramMb, lastUsed: model.lastUsed }));
  }

  return { acquire, drain, release, cancel, snapshot, markHot, touch, evictIdle, hotModels };
}
