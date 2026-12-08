// @ts-check
/**
 * The AI page's tasks, as the server keeps them while they run (方案二 §1.2 D-R1/D-R2): in memory, one table for every
 * channel, gone when Studio stops. A task in a mirror, a cloud platform or Studio's own API is only here; a local
 * ComfyUI run is here too, under the id the engine is given, so its progress is read from one place.
 */
import { createHash, randomUUID } from 'node:crypto';
import { AI_STATES, TERMINAL_STATES, canMove } from './types.mjs';

/** @typedef {import('./types.mjs').AITask} AITask */
/** @typedef {import('./types.mjs').AIState} AIState */
/** @typedef {import('./types.mjs').AIChannel} AIChannel */
/** @typedef {import('./types.mjs').BatchSpec} BatchSpec */

/** The most tasks one confirmation can make. */
export const MAX_BATCH = 16;

/**
 * The seed of the i-th task of a batch: `seed + i * seedStep * size` (方案二 D-R2).
 * @param {BatchSpec} batch @param {number} i
 */
export const seedOf = (batch, i) => batch.seed + i * batch.seedStep * batch.size;

/**
 * A batch from one confirmation: how many tasks, from which seed, by which step, and a key for each — the same
 * request asked twice makes the same keys, so the second ask finds the tasks of the first instead of making more.
 * A seed that is not a number, or is negative (the page's "any"), is drawn here, once.
 * @param {{ fingerprint: string, size?: unknown, seed?: unknown, seedStep?: unknown }} asked
 * @returns {BatchSpec}
 */
export function deriveBatch({ fingerprint, size = 1, seed = -1, seedStep = 1 }) {
  const count = Math.min(MAX_BATCH, Math.max(1, Math.trunc(Number(size) || 1)));
  const asked = Number(seed);
  const start = Number.isFinite(asked) && asked >= 0 ? Math.trunc(asked) : Math.floor(Math.random() * 2 ** 31);
  const step = Number(seedStep);
  const stride = Number.isFinite(step) && step > 0 ? Math.trunc(step) : 1;
  const batch = /** @type {BatchSpec} */ ({ size: count, seed: start, seedStep: stride, keys: [] });
  batch.keys = Array.from({ length: count }, (_, i) => createHash('sha256').update(`${fingerprint}\n${seedOf(batch, i)}`).digest('hex').slice(0, 32));
  return batch;
}

/**
 * @param {{ now?: () => number, id?: () => string }} [o]
 */
export function createTaskTable({ now = () => Date.now(), id = () => randomUUID() } = {}) {
  /** @type {Map<string, AITask>} */
  const tasks = new Map();
  /** idempotency key → the task holding it, while that task is not over @type {Map<string, string>} */
  const held = new Map();
  /** taskId → its key, to let it go when it ends @type {Map<string, string>} */
  const keyOf = new Map();
  const copy = (/** @type {AITask} */ task) => ({ ...task, ...(task.batch ? { batch: { ...task.batch, keys: [...task.batch.keys] } } : {}), ...(task.resultPaths ? { resultPaths: [...task.resultPaths] } : {}) });
  return {
    /**
     * A task, queued. With a `key` that an unfinished task already holds, that task is returned instead (`fresh: false`):
     * the same run is never submitted twice.
     * @param {{ taskId?: string, key?: string, channel: AIChannel, workflowId: string, projectId: string, batch?: BatchSpec }} asked
     * @returns {{ fresh: boolean, task: AITask }}
     */
    create({ taskId, key, channel, workflowId, projectId, batch }) {
      const already = key ? held.get(key) : undefined;
      const there = already ? tasks.get(already) : undefined;
      if (there && !TERMINAL_STATES.has(there.state)) return { fresh: false, task: copy(there) };
      const task = /** @type {AITask} */ ({
        taskId: taskId ?? id(), state: 'queued', channel, workflowId, projectId, progress: null, stage: null,
        ...(batch ? { batch } : {}), at: now(),
      });
      tasks.set(task.taskId, task);
      if (key) { held.set(key, task.taskId); keyOf.set(task.taskId, key); }
      return { fresh: true, task: copy(task) };
    },
    /** @param {string} taskId @returns {AITask | null} */
    get(taskId) { const task = tasks.get(taskId); return task ? copy(task) : null; },
    /** A project's tasks, newest first (every project's when no id is given). @param {string} [projectId] */
    list(projectId) {
      return [...tasks.values()].filter((task) => projectId === undefined || task.projectId === projectId)
        .sort((a, b) => b.at - a.at).map((task) => copy(task));
    },
    /**
     * A task as it is now. A state it cannot go to is refused and changes nothing; what is not a state, a progress, a
     * stage, an error or a list of paths is left out.
     * @param {string} taskId @param {{ state?: unknown, progress?: unknown, stage?: unknown, error?: unknown, resultPaths?: unknown }} patch
     * @returns {{ ok: true, task: AITask } | { ok: false, code: 'no-task' | 'bad-transition' | 'bad-state', task?: AITask }}
     */
    update(taskId, patch) {
      const task = tasks.get(taskId);
      if (!task) return { ok: false, code: 'no-task' };
      /* an ended task is over: not its state, not its progress, not its paths */
      if (TERMINAL_STATES.has(task.state)) return { ok: false, code: 'bad-transition', task: copy(task) };
      const next = { ...task };
      if (patch.state !== undefined) {
        const state = /** @type {AIState} */ (patch.state);
        if (!AI_STATES.includes(state)) return { ok: false, code: 'bad-state', task: copy(task) };
        if (!canMove(task.state, state)) return { ok: false, code: 'bad-transition', task: copy(task) };
        next.state = state;
        if (TERMINAL_STATES.has(state)) {
          next.endedAt ??= now();
          const key = keyOf.get(taskId);
          if (key) { if (held.get(key) === taskId) held.delete(key); keyOf.delete(taskId); }
        }
      }
      if (patch.progress === null || (typeof patch.progress === 'number' && Number.isFinite(patch.progress))) next.progress = /** @type {number | null} */ (patch.progress);
      if (patch.stage === null || typeof patch.stage === 'string') next.stage = patch.stage === null ? null : String(patch.stage).slice(0, 40);
      if (typeof patch.error === 'string' && patch.error.trim()) next.error = patch.error.trim().slice(0, 500);
      if (Array.isArray(patch.resultPaths)) next.resultPaths = patch.resultPaths.filter((one) => typeof one === 'string' && one).map((one) => String(one).slice(0, 1024)).slice(0, 64);
      tasks.set(taskId, next);
      return { ok: true, task: copy(next) };
    },
    /** How many tasks are in the table. */
    size: () => tasks.size,
  };
}
