/**
 * A local ComfyUI run's own states, as the AI page's contract has them (方案二 §2.3). A run made beside Studio keeps
 * its own spelling — `cancelled`, `loading`, `sampling`… — while everything the AI page shows and sends says
 * `canceled`, `preparing`, `running`…; this is the one place that translates, and it must stay the same as
 * `MOSS_TO_AI` in studio/server/ai/types.mjs (a test holds the two together).
 */
import type { MossRun } from '../api.ts';

export type AIState = 'queued' | 'preparing' | 'running' | 'done' | 'failed' | 'canceled' | 'timeout';

export const MOSS_TO_AI: Record<MossRun['state'], AIState> = {
  queued: 'queued',
  loading: 'preparing',
  sampling: 'running',
  decoding: 'running',
  saving: 'running',
  done: 'done',
  failed: 'failed',
  cancelled: 'canceled',
  timeout: 'timeout',
};

/** The AI page's state for a local run's state; null when it is not one of them. */
export function aiStateOf(state: unknown): AIState | null {
  /* of its own keys: `toString` and the rest of the prototype are not states of a run */
  return typeof state === 'string' && Object.hasOwn(MOSS_TO_AI, state) ? MOSS_TO_AI[state as MossRun['state']] : null;
}

/**
 * How far along a local run is: its percentage while sampling, and null at every other stage — loading and decoding
 * have no number to show, and a made-up 99% is worse than none.
 */
export function aiProgressOf(run: Pick<MossRun, 'state' | 'percent' | 'pct'>): number | null {
  if (run.state !== 'sampling') return null;
  if (typeof run.percent === 'number') return run.percent;
  return typeof run.pct === 'number' ? run.pct : null;
}
