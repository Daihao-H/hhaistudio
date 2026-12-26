// @ts-check
/**
 * Persistent Worker client for the music editor's background thread.
 * Idle worker is `unref()`ed so it never keeps Studio or a CLI script from exiting; a running
 * job `ref()`s it. Aborting a job terminates the whole worker (rebuilt on next use), which is
 * the only way to interrupt a synchronous DSP or native ONNX call immediately.
 */
import { Worker } from 'node:worker_threads';

/** @typedef {{ resolve: (v: any) => void, reject: (e: any) => void, onProgress?: (p: number, m: string) => void, signal?: AbortSignal, cleanup: () => void }} Pending */
/** @type {{ worker: Worker, pending: Map<number, Pending>, next: number } | null} */
let shared = null;

/** @param {any} err */
function drop(err) {
  const cur = shared;
  if (!cur) return;
  shared = null;
  for (const p of cur.pending.values()) {
    p.cleanup();
    p.reject(err);
  }
  cur.pending.clear();
  try { void cur.worker.terminate(); } catch { /* already gone */ }
}

function ensure() {
  if (shared) return shared;
  const worker = new Worker(new URL('./task-worker.mjs', import.meta.url));
  const state = { worker, pending: /** @type {Map<number, Pending>} */ (new Map()), next: 1 };
  shared = state;
  worker.unref();
  worker.on('message', (/** @type {any} */ msg) => {
    const job = state.pending.get(msg?.id);
    if (!job) return;
    if (msg.type === 'progress') {
      try { job.onProgress?.(msg.progress, msg.message); } catch { /* UI callback must not kill worker */ }
      return;
    }
    if (msg.type === 'result') {
      state.pending.delete(msg.id);
      job.cleanup();
      if (!state.pending.size) worker.unref();
      if (msg.ok) job.resolve(msg.result);
      else {
        const err = new Error(msg.error || 'music worker failed');
        if (msg.code) /** @type {any} */ (err).code = msg.code;
        job.reject(err);
      }
    }
  });
  worker.on('error', (err) => {
    if (shared === state) drop(err instanceof Error ? err : new Error(String(err)));
  });
  worker.on('exit', (code) => {
    if (shared === state) drop(new Error(`music worker exited (${code})`));
  });
  return state;
}

/**
 * Run one job on the worker thread. Cancelling `signal` terminates the worker at once.
 * @param {'analyze'|'vocal'|'plan'} op @param {Record<string, any>} payload
 * @param {{ signal?: AbortSignal, onProgress?: (progress: number, message: string) => void }} [options]
 */
export function runMusicWorker(op, payload, options = {}) {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) { reject(signal.reason ?? new Error('已取消')); return; }
    const state = ensure();
    const id = state.next++;
    const cleanup = () => { signal?.removeEventListener('abort', onAbort); };
    const onAbort = () => {
      drop(signal?.reason ?? new Error('已取消'));
    };
    state.pending.set(id, {
      resolve: (v) => { cleanup(); resolve(v); },
      reject: (e) => { cleanup(); reject(e); },
      onProgress: options.onProgress,
      signal,
      cleanup,
    });
    state.worker.ref();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      state.worker.postMessage({ id, op, ...payload });
    } catch (e) {
      state.pending.delete(id);
      cleanup();
      reject(e);
    }
  });
}

/** Terminate any running worker immediately (server shutdown). */
export function disposeMusicWorker() {
  if (!shared) return;
  drop(new Error('已取消'));
}
