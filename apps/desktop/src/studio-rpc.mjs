import { randomUUID } from 'node:crypto';
// @ts-check
/**
 * 主进程 ↔ Studio utilityProcess 的通用 RPC 客户端（一个 child 只挂一个 message 监听，按 id 分发响应）。
 * 不 import Electron，可直接用 EventEmitter 假 child 跑单测。
 * @param {any} child @param {{ timeoutMs?: number }} [opts]
 */
export function createRpcClient(child, { timeoutMs = 15_000 } = {}) {
  /** @type {Map<string, { resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map();
  const onMessage = (message) => {
    if (message?.type !== 'rpc:reply' || typeof message.id !== 'string') return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(Object.assign(new Error(message.error || 'Studio RPC failed'), message.code ? { code: message.code } : {}));
  };
  const onExit = (code) => {
    child.removeListener('message', onMessage);
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`Studio stopped during RPC (exit ${code ?? 'unknown'})`));
    }
    pending.clear();
  };
  child.on('message', onMessage);
  child.once('exit', onExit);
  return {
    pendingCount: () => pending.size,
    call(method, params = {}, opts = {}) {
      return new Promise((resolvePromise, reject) => {
        const id = randomUUID();
        const limit = Number(opts?.timeoutMs) > 0 ? Number(opts.timeoutMs) : timeoutMs;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Studio RPC ${method} timed out after ${limit} ms`));
        }, limit);
        pending.set(id, { resolve: resolvePromise, reject, timer });
        try {
          child.postMessage({ type: 'rpc', id, method, params });
        } catch (e) {
          clearTimeout(timer);
          pending.delete(id);
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      });
    },
    dispose() {
      onExit('disposed');
    },
  };
}


