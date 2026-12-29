/**
 * One unit of a music generation: ask the server for one song, then follow that one task to its end.
 *
 * A "batch" of N songs is N of these units submitted to `audioTaskQueue` (lib/audio-node/audio-task-queue.ts).
 * Nothing here knows about the panel: it takes a request, a signal and a progress callback, and returns one path.
 * `fetch`, the clock and the polling interval are injectable so the whole life cycle — success, a server refusal,
 * and a person cancelling — can be tested without a server or a real minute of waiting.
 *
 * The server's task result carries `seconds` measured from the file it made (not the requested target), which is
 * what the interface shows. When it is absent an optional probe can read the file's length instead.
 *
 * `createMusicResumer` follows a task id saved in sessionStorage without POSTing again: coming back to the panel
 * after switching pages must not start a second song.
 */
import type { DurationRequest } from './music-duration.ts';
import { cancelLocalModelRun, LOCAL_MODELS_PATHS } from '../local-models.ts';

export interface MusicRunRequest {
  folder: string;
  verb: 'music';
  model: string;
  prompt: string;
  taskId: string;
  /** The unique name chosen by the panel; the server lands the file under it. */
  out: string;
  seed: number;
  seconds?: number;
  maxSeconds?: number;
  lyrics?: string;
  style?: string;
  instrumental?: boolean;
  steps?: number;
}

export interface MusicRunOutcome {
  localPath: string;
  /** The song's real length in milliseconds, as measured on the made file. */
  durationMs?: number;
  seed: number;
  seconds?: number;
}

export type MusicRunFn = (
  request: MusicRunRequest,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
) => Promise<MusicRunOutcome>;

export type MusicResumeFn = (
  known: { taskId: string; seed: number; out?: string },
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
) => Promise<MusicRunOutcome>;

/** The shape the task endpoint answers, kept narrow: an unknown field is never guessed at. */
interface TaskAnswer {
  state?: string;
  result?: { path?: unknown; seconds?: unknown };
  error?: { message?: unknown; code?: unknown };
  /** 引擎真报的进度（服务端 `runs/<taskId>` 快照里的 progress；0 表示「在跑但没分步」） */
  progress?: { pct?: number; note?: string } | null;
}

export interface MusicRunDeps {
  /** Defaults to the page's fetch. */
  fetch?: (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  /** Defaults to Date.now(); a test may hold the clock still. */
  now?: () => number;
  /** Defaults to 2 s, as the panel has always polled. */
  intervalMs?: number;
  /** How many "task not found" answers to forgive while the server registers a just-started run. */
  missesAllowed?: number;
  /** Optional read of a file's real length, used when the task result has no measured seconds. */
  probe?: (path: string) => Promise<number | undefined>;
  /** Called once the POST has been answered, so a test can abort at a chosen point. */
  afterSubmit?: () => void;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((done, reject) => {
  if (signal.aborted) { reject(cancelled()); return; }
  const onAbort = () => { clearTimeout(timer); reject(cancelled()); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); done(); }, ms);
  signal.addEventListener('abort', onAbort, { once: true });
});

/** A cancellation is a settled outcome of its own, not a "task failed" with someone's error message. */
function cancelled(): Error {
  const e = new Error('这次生成被停下了。');
  e.name = 'AbortError';
  return e;
}

const say = (why: unknown) => (why instanceof Error && why.message ? why.message : String(why));

/** A request body assembled from the unit's own fields; duration fields are absent when not chosen. */
export function musicRunBody(request: MusicRunRequest): Record<string, unknown> {
  const duration: DurationRequest = {
    ...(request.seconds === undefined ? {} : { seconds: request.seconds }),
    ...(request.maxSeconds === undefined ? {} : { maxSeconds: request.maxSeconds }),
  };
  return {
    folder: request.folder,
    verb: 'music',
    prompt: request.prompt,
    model: request.model,
    taskId: request.taskId,
    /* unique per unit: two songs must never land under one name (R1) */
    out: request.out,
    seed: request.seed,
    ...duration,
    ...(request.lyrics ? { lyrics: request.lyrics } : {}),
    ...(request.style ? { style: request.style } : {}),
    ...(request.instrumental ? { instrumental: true } : {}),
    ...(request.steps === undefined ? {} : { steps: request.steps }),
  };
}

/** Everything that starts or resumes a song shares one poll loop and one cancel path. */
function makeFollower(deps: MusicRunDeps) {
  const http = deps.fetch ?? ((input, init) => fetch(input, init));
  const clock = deps.now ?? (() => Date.now());
  const interval = deps.intervalMs ?? 2000;
  const missesAllowed = deps.missesAllowed ?? 3;

  const post = async (url: string, body: unknown, signal: AbortSignal) => {
    const res = await http(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    const answer = await res.json().catch(() => ({})) as { error?: unknown; taskId?: unknown };
    if (!res.ok) throw new Error(say(answer.error ?? `HTTP ${res.status}`));
    return answer;
  };

  const follow = async (
    id: string, seed: number, signal: AbortSignal, onProgress: (fraction: number) => void,
  ): Promise<MusicRunOutcome> => {
    /* the person stopped it: tell the server too, using the same transport the test can see. Best effort — the
       server's own timeout ends the task anyway — so a lost cancel request never becomes a second error. */
    const tellServer = () => {
      void http(LOCAL_MODELS_PATHS.cancel, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId: id }),
      }).catch(() => {});
    };
    if (signal.aborted) { tellServer(); throw cancelled(); }
    signal.addEventListener('abort', tellServer, { once: true });
    onProgress(0.05);
    try {
      let misses = 0;
      /* a "gone" task right after submission can be the server still registering it; forgive a few misses */
      for (;;) {
        if (signal.aborted) throw cancelled();
        const res = await http(LOCAL_MODELS_PATHS.run(id), { signal, cache: 'no-store' } as RequestInit);
        const data = (await res.json().catch(() => ({}))) as TaskAnswer;
        if (data.state === 'running') {
          misses = 0;
          /* 真进度：ACE 自己报「已生成 3.5 / 10 s」，服务端把它放在快照的 progress.pct 里。
             以前这里只看到「在跑」就一直是 5%，歌曲卡片上的百分比是摆设。 */
          const seen = typeof data.progress?.pct === 'number' ? data.progress.pct : NaN;
          if (Number.isFinite(seen) && seen > 0) onProgress(Math.min(0.99, seen / 100));
        } else if (data.state === 'gone') {
          misses += 1;
        } else if (data.state === 'done') {
          const path = typeof data.result?.path === 'string' ? data.result.path : '';
          if (!path) throw new Error('服务端说做完了，却没有给文件路径。');
          const seconds = typeof data.result?.seconds === 'number' && Number.isFinite(data.result.seconds)
            ? data.result.seconds : undefined;
          const probed = seconds === undefined && deps.probe ? await deps.probe(path) : undefined;
          const durationMs = seconds !== undefined ? Math.round(seconds * 1000) : probed;
          onProgress(1);
          return { localPath: path, ...(durationMs === undefined ? {} : { durationMs }), seed,
            ...(seconds === undefined ? {} : { seconds }) };
        } else if (data.state === 'failed') {
          if (data.error?.code === 'cancelled') throw cancelled();
          throw new Error(say(data.error?.message ?? '生成失败。'));
        } else if (data.state === 'cancelled') {
          throw cancelled();
        } else if (!res.ok && !data.state) {
          throw new Error(say(`HTTP ${res.status}`));
        }
        if (misses >= missesAllowed && data.state === 'gone') throw new Error('那次运行已经结束，结果没有留下。');
        await sleep(interval, signal);
        void clock(); /* the clock stays injectable for tests that reason about elapsed time */
      }
    } finally {
      signal.removeEventListener('abort', tellServer);
    }
  };

  return { http, post, follow };
}

/** Make a runner with its own transport. The app uses the default one. */
export function createMusicRunner(deps: MusicRunDeps = {}): MusicRunFn {
  const { post, follow } = makeFollower(deps);
  return async (request, signal, onProgress) => {
    if (signal.aborted) throw cancelled();
    const body = musicRunBody(request);
    const answer = await post(LOCAL_MODELS_PATHS.generate, body, signal);
    if (signal.aborted) throw cancelled();
    /* the server's own id wins if it gave one; the panel keeps its own for the sessionStorage note */
    const id = typeof answer.taskId === 'string' && answer.taskId ? answer.taskId : request.taskId;
    deps.afterSubmit?.();
    return follow(id, request.seed, signal, onProgress);
  };
}

/** Follow a song that was already submitted, without making a second one (sessionStorage continuation). */
export function createMusicResumer(deps: MusicRunDeps = {}): MusicResumeFn {
  const { follow } = makeFollower(deps);
  return (known, signal, onProgress) => follow(known.taskId, known.seed, signal, onProgress);
}

/** The runner and resumer the panel uses. */
export const runMusicUnit: MusicRunFn = createMusicRunner();
export const resumeMusicUnit: MusicResumeFn = createMusicResumer();

/** Cancel a submitted task from the panel's own cancel button; idempotent and best effort. */
export async function cancelMusicTask(taskId: string): Promise<void> {
  await cancelLocalModelRun(taskId);
}
