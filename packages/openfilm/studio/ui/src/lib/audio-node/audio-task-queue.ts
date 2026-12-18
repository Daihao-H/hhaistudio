/**
 * The one queue every long audio job goes through: a SeedAudio generation, a stem separation, an analysis pass.
 *
 * Submitting never blocks the editor — a job is queued, run when a slot is free, and can be cancelled while it is
 * waiting or while it runs. Two slots are open at once by default (1–4 are settable); jobs that need the video card
 * (a stem separation, a local model) take the one card slot, so they never run two at a time even when the other
 * slots are free.
 *
 * The queue itself knows nothing about HTTP or a local process: a job's `run` is handed a signal and reports
 * progress, so the real SeedAudio call, the real separation call and the tests' deterministic stand-in all fit the
 * same shape.
 */

/** What kind of work a job is; shown in the queue list and used to decide whether it needs the card. */
export type AudioTaskKind = 'generate' | 'stem' | 'analyze' | 'storyboard' | 'export' | 'library' | 'sfx-video';

export type AudioTaskState = 'pending' | 'running' | 'done' | 'error' | 'canceled';

/** Why a job failed, as the interface shows it (SPEC §10: 鉴权 / 额度 / 超时 / 内容审核 / 服务异常). */
export type AudioTaskErrorKind = 'auth' | 'quota' | 'timeout' | 'moderation' | 'service' | 'network' | 'unknown';

export interface AudioTaskError {
  kind: AudioTaskErrorKind;
  message: string;
  /** Whether offering "retry" makes sense: a moderation refusal wants a reworded prompt, not the same one. */
  retryable: boolean;
}

/** What a job produced, as each kind of job reports it. */
export interface AudioTaskResult {
  /** Where the sound was written, when the job made one. */
  localPath?: string;
  duration?: number;
  /** Anything else the job wants to hand back (a task id from the service, a measured loudness…). */
  data?: unknown;
}

export interface AudioTask {
  id: string;
  kind: AudioTaskKind;
  /** Shown in the queue list; also what makes two submissions "the same request". */
  label: string;
  state: AudioTaskState;
  progress: number;
  /** 0-based place in the queue while it waits; -1 once it has started or finished. */
  position: number;
  /** Whether the job needs the video card, and so runs alone. */
  exclusive: boolean;
  error?: AudioTaskError;
  result?: AudioTaskResult;
  /** What the job was asked to do, kept so a failed job can be run again without retyping it. */
  params: unknown;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
}

/** How a job reports how far it has got, 0–1. */
export type AudioTaskProgress = (fraction: number) => void;

/** The work itself. It settles when done; throwing fails the job; `signal.aborted` cancels it. */
export type AudioTaskRun = (signal: AbortSignal, progress: AudioTaskProgress) => Promise<AudioTaskResult>;

export interface AudioTaskInput {
  kind: AudioTaskKind;
  label: string;
  params: unknown;
  run: AudioTaskRun;
  /** Takes the card slot: it runs alone, after whatever already holds it. */
  exclusive?: boolean;
}

/** The most jobs run at once, and the narrowest and widest a person may set it to. */
export const DEFAULT_CONCURRENCY = 2;
export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 4;

interface Entry {
  task: AudioTask;
  input: AudioTaskInput;
  controller: AbortController;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.round(value)));
}

/** A thrown thing as the interface needs it: a kind it can show, and whether running it again would help. */
export function taskErrorOf(cause: unknown): AudioTaskError {
  const message = cause instanceof Error && cause.message ? cause.message : String(cause);
  const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code?: unknown }).code) : '';
  const kind: AudioTaskErrorKind = code === 'auth' || code === 'quota' || code === 'timeout' || code === 'moderation'
    || code === 'service' || code === 'network' ? code : 'unknown';
  /* a refusal by content review asks for different words, not the same request again */
  return { kind, message, retryable: kind !== 'moderation' && kind !== 'auth' };
}

export class AudioTaskQueue {
  private entries = new Map<string, Entry>();
  private order: string[] = [];
  private listeners = new Set<() => void>();
  private running = 0;
  private exclusiveRunning = 0;
  private concurrency = DEFAULT_CONCURRENCY;
  private nextId = 1;
  private now: () => number;

  /** `now` is settable so a test can say when things happened without waiting for the clock. */
  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /** How many jobs run at once; a number outside 1–4 is pulled to the nearest end. */
  setConcurrency(value: number): void {
    this.concurrency = clampConcurrency(value);
    this.pump();
    this.emit();
  }

  getConcurrency(): number {
    return this.concurrency;
  }

  /** Every job, newest first. */
  list(): AudioTask[] {
    return this.order.map((id) => this.entries.get(id)?.task).filter((t): t is AudioTask => Boolean(t)).reverse();
  }

  get(id: string): AudioTask | null {
    return this.entries.get(id)?.task ?? null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** Whether the same request is already waiting or running — the interface keeps the button out of that case. */
  isQueued(kind: AudioTaskKind, params: unknown): boolean {
    const key = `${kind}:${JSON.stringify(params ?? null)}`;
    return this.order.some((id) => {
      const entry = this.entries.get(id);
      return entry && (entry.task.state === 'pending' || entry.task.state === 'running')
        && `${entry.task.kind}:${JSON.stringify(entry.task.params ?? null)}` === key;
    });
  }

  submit(input: AudioTaskInput): AudioTask {
    const id = `audio-task-${this.nextId++}`;
    const task: AudioTask = {
      id, kind: input.kind, label: input.label, state: 'pending', progress: 0, position: -1,
      exclusive: input.exclusive === true, params: input.params, createdAt: this.now(),
    };
    this.entries.set(id, { task, input, controller: new AbortController() });
    this.order.push(id);
    this.reflow();
    this.pump();
    this.emit();
    return { ...task };
  }

  /** Stop a job that is waiting or running. A job that already finished stays as it is. */
  cancel(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.task.state !== 'pending' && entry.task.state !== 'running') return false;
    entry.controller.abort();
    if (entry.task.state === 'pending') this.finish(entry, 'canceled');
    return true;
  }

  /** Run a finished job again with the request it kept; it goes to the back of the queue. */
  retry(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || (entry.task.state !== 'error' && entry.task.state !== 'canceled')) return false;
    entry.controller = new AbortController();
    entry.task.state = 'pending';
    entry.task.progress = 0;
    entry.task.position = -1;
    entry.task.error = undefined;
    entry.task.result = undefined;
    entry.task.startedAt = undefined;
    entry.task.endedAt = undefined;
    this.order = [...this.order.filter((one) => one !== id), id];
    this.reflow();
    this.pump();
    this.emit();
    return true;
  }

  /** Drop the jobs that have finished; the ones still waiting or running stay. */
  clearFinished(): void {
    for (const id of [...this.order]) {
      const state = this.entries.get(id)?.task.state;
      if (state === 'done' || state === 'error' || state === 'canceled') {
        this.entries.delete(id);
        this.order = this.order.filter((one) => one !== id);
      }
    }
    this.emit();
  }

  private reflow(): void {
    let place = 0;
    for (const id of this.order) {
      const task = this.entries.get(id)?.task;
      if (task && task.state === 'pending') task.position = place++;
    }
  }

  private finish(entry: Entry, state: 'done' | 'error' | 'canceled'): void {
    const { task } = entry;
    if (task.state !== 'running' && task.state !== 'pending') return;
    const wasRunning = task.state === 'running';
    task.state = state;
    task.position = -1;
    task.endedAt = this.now();
    if (wasRunning) {
      this.running -= 1;
      if (task.exclusive) this.exclusiveRunning -= 1;
    }
  }

  private pump(): void {
    for (const id of this.order) {
      if (this.running >= this.concurrency) return;
      const entry = this.entries.get(id);
      if (!entry || entry.task.state !== 'pending') continue;
      /* the card slot: one job holds it at a time, and nothing else starts while it is held */
      if (this.exclusiveRunning > 0) continue;
      this.start(entry);
    }
  }

  private start(entry: Entry): void {
    const { task, input, controller } = entry;
    task.state = 'running';
    task.position = -1;
    task.startedAt = this.now();
    this.running += 1;
    if (task.exclusive) this.exclusiveRunning += 1;
    const progress: AudioTaskProgress = (fraction) => {
      if (task.state !== 'running') return;
      task.progress = clamp01(fraction);
      this.emit();
    };
    this.emit();
    void Promise.resolve()
      .then(() => input.run(controller.signal, progress))
      .then((result) => {
        if (controller.signal.aborted) { this.finish(entry, 'canceled'); return; }
        task.result = result;
        task.progress = 1;
        this.finish(entry, 'done');
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) { this.finish(entry, 'canceled'); return; }
        task.error = taskErrorOf(cause);
        this.finish(entry, 'error');
      })
      .finally(() => {
        this.reflow();
        this.pump();
        this.emit();
      });
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

/**
 * The queue the app uses. One instance, so a job submitted from the panel and one submitted from the toolbar
 * wait for the same two slots — a test makes its own instead, with its own clock.
 */
export const audioTaskQueue = new AudioTaskQueue();
