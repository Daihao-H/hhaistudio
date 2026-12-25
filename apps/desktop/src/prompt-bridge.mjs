/**
 * Local prompt model control, owned by the process that runs `promptChat` (Studio's server process), not Electron's
 * main process. Pure module (no Electron imports) so `node --test` exercises the exact request/reply protocol and
 * operation dispatch without launching the desktop shell.
 */
import { randomUUID } from 'node:crypto';

export const PROMPT_OPS = Object.freeze(['state', 'install', 'stop']);

/**
 * Run one prompt-model operation against the `prompt-optimizer` module instance loaded inside this process.
 * Whitelist `op`: never execute arbitrary method names sent over a message channel.
 * @param {string} op @param {() => Promise<typeof import('hhai-studio/prompt-optimizer')>} loadOptimizer
 */
export async function runPromptOperation(op, loadOptimizer) {
  if (!PROMPT_OPS.includes(op)) throw new Error(`unknown prompt operation: ${String(op)}`);
  const mod = await loadOptimizer();
  if (op === 'state') return mod.promptState();
  if (op === 'install') return mod.promptInstall();
  return mod.stop();
}

/**
 * Ask the Studio utility process to run one prompt-model operation. Correlates replies by `id`; rejects when Studio
 * exits, the operation times out, or the child channel is already gone.
 * @param {{ on: Function, once: Function, removeListener: Function, postMessage: Function, killed?: boolean, pid?: number | null }} child
 * @param {'state' | 'install' | 'stop'} op
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<any>}
 */
export function requestPrompt(child, op, { timeoutMs = 20_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!child || child.killed || !PROMPT_OPS.includes(op)) {
      reject(new Error('Studio prompt model is not reachable'));
      return;
    }
    const id = randomUUID();
    const finish = (error, result) => {
      clearTimeout(timer);
      child.removeListener('message', receive);
      child.removeListener('exit', exited);
      if (error) reject(error); else resolve(result);
    };
    const receive = (message) => {
      if (message?.type !== 'prompt:reply' || message.id !== id) return;
      finish(message.error ? new Error(String(message.error)) : null, message.result);
    };
    const exited = () => finish(new Error('Studio stopped before the prompt model answered.'));
    const timer = setTimeout(() => finish(new Error('Studio did not answer about the prompt model in time.')), timeoutMs);
    child.on('message', receive);
    child.once('exit', exited);
    try {
      child.postMessage({ type: 'prompt', id, op });
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
