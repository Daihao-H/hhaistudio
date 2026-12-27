// @ts-check
import { availableParallelism, freemem } from 'node:os';
import { createScheduler } from './task-budget.mjs';

/**
 * Admission shares, not measurements of a model's peak usage. The budget is
 * normalized so probes can change between launches without resetting permits.
 * @param {string} kind
 * @param {{freeGpu?:number|null, freeMb?:number, cores?:number, low?:boolean}} [hardware]
 */
export function allocation(kind, {freeGpu,freeMb=freemem()/1048576,cores=availableParallelism(),low} = {}) {
  const heavy = ['video','image','music','clon','export'].includes(kind);
  const serial = heavy || low || cores < 6 || freeMb < 6144 || (freeGpu ?? 0) < 6;
  return {vramGb: serial ? 1 : 0.5, ramMb: serial ? 1 : 0.5};
}

/** Let host overrides win. Reserve capacity for playback, FFmpeg and the OS. */
export function inferenceEnv(cores = availableParallelism(), env = process.env) {
  const cap = String(Math.max(1,Math.min(8,Math.floor((cores - 1) / 2))));
  return { ...env, OMP_NUM_THREADS: env.OMP_NUM_THREADS || cap,
    MKL_NUM_THREADS: env.MKL_NUM_THREADS || cap, OPENBLAS_NUM_THREADS: env.OPENBLAS_NUM_THREADS || cap };
}

export function createInferenceGate() {
  const budget = createScheduler({ totalVramGb:1, totalRamMb:1 });
  /** @type {Map<string,()=>void>} */
  const waiting = new Map();
  let seq = 0;
  const wake = () => {
    for (const permit of budget.drain()) waiting.get(permit.id)?.();
  };
  /** @param {string} kind @param {ReturnType<typeof allocation>} cost @param {AbortSignal} [signal] */
  function enter(kind,cost,signal) {
    const id = 'local-' + (++seq);
    /** @type {Promise<() => void>} */
    const ready = new Promise((resolve,reject) => {
      const cancel = () => {
        waiting.delete(id);
        budget.cancel(id);
        reject(signal?.reason ?? new Error('cancelled'));
        wake();
      };
      const start = () => {
        waiting.delete(id);
        signal?.removeEventListener('abort',cancel);
        resolve(() => { if (budget.release(id)) wake(); });
      };
      if (signal?.aborted) { cancel(); return; }
      if (budget.acquire({id,kind,...cost}).ok) start();
      else {
        waiting.set(id,start);
        signal?.addEventListener('abort',cancel,{once:true});
      }
    });
    return ready;
  }
  /** @template T
   * @param {string} kind @param {ReturnType<typeof allocation>} cost
   * @param {AbortSignal} signal @param {()=>Promise<T>} task
   */
  async function run(kind,cost,signal,task) {
    const release=await enter(kind,cost,signal);
    try {
      signal.throwIfAborted();
      return await task();
    } finally { release(); }
  }
  return {enter,run,snapshot:budget.snapshot};
}
import { globalResourceBroker } from './resource-broker.mjs';

const localInferenceGate = createInferenceGate();
export const inferenceGate = {
  /** @param {string} kind @param {ReturnType<typeof allocation>} [cost] @param {AbortSignal} [signal] @param {string} [keepWarm] 本任务要保留的 broker 常驻热模型 holder */
  enter(kind, cost = allocation(kind), signal, keepWarm) {
    const broker = globalResourceBroker();
    if (broker) return broker.acquire(kind, cost, { signal, ...(keepWarm ? { keepWarm } : {}) }).then((release) => release);
    return localInferenceGate.enter(kind, cost, signal);
  },
  /** @template T @param {string} kind @param {ReturnType<typeof allocation>} cost @param {AbortSignal | undefined} signal @param {() => Promise<T>} task */
  run(kind, cost, signal, task) {
    const effective = cost ?? allocation(kind);
    const broker = globalResourceBroker();
    if (broker) return broker.acquire(kind, effective, { signal }).then(async (release) => { try { return await task(); } finally { release(); } });
    return localInferenceGate.run(kind, effective, /** @type {AbortSignal} */ (signal), task);
  },
  snapshot() {
    return (globalResourceBroker() ?? localInferenceGate).snapshot();
  },
};
