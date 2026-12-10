/**
 * The personified cursors an agent's edits draw on the timeline, as a pure queue.
 *
 * An agent writes film.html as text: one Write/Edit/MultiEdit per tool call, in order. There is no parallel worker
 * pool here (that belongs to an in-memory timeline), so a cursor is a *view* of a step, not a second editor. This
 * module turns the tool events of `agent-shadow` into a small, bounded set of cursor tracks: each event takes the
 * next free slot (up to `count`), plays `begin` (fly in) then `land` (mark the target), and ends when the turn ends
 * or its animation is done. People can switch the whole thing off and choose how many cursors they want; the edit
 * itself never depends on any of it.
 */

import type { AgentShadowEvent, ShadowTool } from './agent-shadow';

export type CursorPhase = 'begin' | 'land' | 'end';

/** One cursor's animation at one moment. `worker` is stable for the life of a step, 0-based. */
export interface CursorFrame {
  /** The step's id, stable across its begin/land/end frames. */
  id: string;
  worker: number;
  label: string;
  phase: CursorPhase;
  /** 0..1, where in the fly-in the cursor is; only meaningful for `begin`. */
  progress: number;
  /** The text of the write, for a caller that wants to locate the changed clip. */
  tool: ShadowTool;
}

export interface CursorSettings {
  enabled: boolean;
  /** How many cursors may animate at once (clamped 1..6). */
  count: number;
}

export const MIN_CURSORS = 1;
export const MAX_CURSORS = 6;
export const DEFAULT_CURSORS = 3;

/** The label shown on a cursor: what the agent did, in a few words, without reading the whole file. */
export function cursorLabel(tool: ShadowTool): string {
  if (tool.tool === 'write') return 'write';
  if (tool.tool === 'edit') return 'edit';
  return tool.edits.length === 1 ? 'edit' : `edit ×${tool.edits.length}`;
}

export function clampCount(count: number): number {
  if (!Number.isFinite(count)) return DEFAULT_CURSORS;
  return Math.max(MIN_CURSORS, Math.min(MAX_CURSORS, Math.round(count)));
}

interface Step {
  id: string;
  worker: number;
  label: string;
  tool: ShadowTool;
  born: number;
}

/**
 * A queue of cursor steps driven by shadow events and sampled at a time `now`.
 *
 * `push(event)` is called for every shadow event; `frames(now, durationMs, settings)` is called on a timer to paint.
 * Two steps never share a worker at once. When all workers are busy the earliest step is replaced, so the cursor
 * follows the newest edit instead of falling behind a long turn. `end` is emitted once when a step leaves, so a
 * caller can remove exactly that DOM node.
 */
export class AgentCursorQueue {
  private readonly steps = new Map<string, Step>();
  private readonly now: () => number;
  private turn: string | null = null;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /** The events to show: none when turned off or from another turn; tool events get a step. */
  push(event: AgentShadowEvent, settings: CursorSettings): CursorFrame[] {
    if (!settings.enabled) return [];
    if (event.kind === 'turn-start') {
      this.steps.clear();
      this.turn = event.turnId;
      return [];
    }
    if (event.kind === 'turn-end') {
      if (event.turnId !== this.turn) return [];
      this.turn = null;
      return this.drain(this.now());
    }
    if (event.turnId !== this.turn) return [];
    const count = clampCount(settings.count);
    if (this.steps.size >= count) {
      const oldest = [...this.steps.entries()].sort((a, b) => a[1].born - b[1].born)[0];
      if (oldest) this.steps.delete(oldest[0]);
    }
    const used = new Set([...this.steps.values()].map((s) => s.worker));
    let worker = 0;
    while (used.has(worker)) worker += 1;
    if (worker >= count) worker = 0;
    const step: Step = {
      id: event.callId || `seq-${event.seq}`,
      worker,
      label: cursorLabel(event),
      tool: toolOf(event),
      born: this.now(),
    };
    this.steps.set(step.id, step);
    return [{ id: step.id, worker, label: step.label, phase: 'begin', progress: 0, tool: step.tool }];
  }

  private drain(now: number): CursorFrame[] {
    const out = [...this.steps.values()].map((s) => ({ id: s.id, worker: s.worker, label: s.label, phase: 'end' as const, progress: 1, tool: s.tool }));
    this.steps.clear();
    void now;
    return out;
  }

  /**
   * The current frames of every live step. `durationMs` is one step's whole life: `begin` until 0.78, `land` after.
   * A frame's `end` is emitted by `push(turn-end)` or the caller when the step's node is removed.
   */
  frames(now: number, durationMs: number, settings: CursorSettings): CursorFrame[] {
    if (!settings.enabled) {
      this.steps.clear();
      return [];
    }
    const out: CursorFrame[] = [];
    for (const [id, s] of [...this.steps]) {
      const age = now - s.born;
      if (age >= durationMs) {
        this.steps.delete(id);
        out.push({ id: s.id, worker: s.worker, label: s.label, phase: 'end', progress: 1, tool: s.tool });
        continue;
      }
      if (age < durationMs * 0.78) {
        out.push({ id: s.id, worker: s.worker, label: s.label, phase: 'begin', progress: age / (durationMs * 0.78), tool: s.tool });
      } else {
        out.push({ id: s.id, worker: s.worker, label: s.label, phase: 'land', progress: 1, tool: s.tool });
      }
    }
    return out;
  }

  /** Drop all steps (project switch, turn cancelled outside the event stream). */
  clear(): CursorFrame[] {
    return this.drain(this.now());
  }
}

function toolOf(event: AgentShadowEvent): ShadowTool {
  if (event.kind !== 'tool') throw new Error('toolOf called with a non-tool event');
  return event;
}
