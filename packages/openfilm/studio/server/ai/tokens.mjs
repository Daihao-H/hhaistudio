// @ts-check
/**
 * The tokens that confirm a run of the AI page (方案二 D-R3): one-time, in memory only, five minutes. A token is bound
 * to the project, the browser tab and the inputs (with the reference files); confirming spends it, and it is gone at
 * once, so the same confirmation cannot be sent twice.
 *
 * There is no timer: an expired token is dropped whenever the store is touched, which is the same answer to every
 * question about it and leaves nothing running in a Studio that is idle.
 */
import { randomBytes } from 'node:crypto';

/** @typedef {import('./types.mjs').RunToken} RunToken */
/** @typedef {import('./types.mjs').AIPlatform} AIPlatform */
/** @typedef {import('./types.mjs').BatchSpec} BatchSpec */

/** How long a prepared run can be confirmed. */
export const TOKEN_TTL_MS = 5 * 60 * 1000;

/**
 * @param {{ ttlMs?: number, now?: () => number, random?: () => string }} [o]
 */
export function createTokenStore({ ttlMs = TOKEN_TTL_MS, now = () => Date.now(), random = () => randomBytes(32).toString('hex') } = {}) {
  /** @type {Map<string, RunToken>} */
  const tokens = new Map();
  const sweep = () => { const at = now(); for (const [key, one] of tokens) if (one.expiresAt <= at) tokens.delete(key); };
  return {
    /**
     * A token for a prepared run.
     * @param {{ projectId: string, tabId: string, workflowId: string, platform: AIPlatform, inputsHash: string, refsHash: string, batch: BatchSpec }} bound
     * @returns {RunToken}
     */
    issue(bound) {
      sweep();
      const token = /** @type {RunToken} */ ({ token: random(), ...bound, expiresAt: now() + ttlMs, used: false });
      tokens.set(token.token, token);
      return { ...token };
    },
    /** What a token is bound to, without spending it; null when it is not there (never was, spent, or expired). */
    peek(/** @type {unknown} */ token) {
      sweep();
      const one = typeof token === 'string' ? tokens.get(token) : undefined;
      return one ? { ...one } : null;
    },
    /**
     * Spend a token: what it is bound to must be what is asked now (project, tab, inputs, reference files), else it is
     * refused and stays unspent; spent, it is deleted at once.
     * @param {unknown} token @param {{ projectId: string, tabId: string, inputsHash: string, refsHash: string }} asked
     * @returns {{ ok: true, token: RunToken } | { ok: false, code: 'token-unknown' | 'token-mismatch' }}
     */
    consume(token, asked) {
      sweep();
      const one = typeof token === 'string' ? tokens.get(token) : undefined;
      if (!one) return { ok: false, code: 'token-unknown' };
      if (one.projectId !== asked.projectId || one.tabId !== asked.tabId || one.inputsHash !== asked.inputsHash || one.refsHash !== asked.refsHash) {
        return { ok: false, code: 'token-mismatch' };
      }
      tokens.delete(one.token);
      return { ok: true, token: { ...one, used: true } };
    },
    /**
     * The person did not go on: the token is let go, if it is this tab's and this project's.
     * @param {unknown} token @param {{ projectId: string, tabId: string }} asked
     * @returns {boolean} whether there was one to let go
     */
    release(token, asked) {
      sweep();
      const one = typeof token === 'string' ? tokens.get(token) : undefined;
      if (!one || one.projectId !== asked.projectId || one.tabId !== asked.tabId) return false;
      tokens.delete(one.token);
      return true;
    },
    /** How many are waiting to be confirmed (expired ones do not count). */
    size() { sweep(); return tokens.size; },
  };
}
