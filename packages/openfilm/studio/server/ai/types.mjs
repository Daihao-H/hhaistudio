// @ts-check
/**
 * What the AI page's generations are made of while they run (方案二 §1.2). None of it is written to disk: the only
 * record that outlives a run is `.film/canvas-made.json`, which addMade() notes when a result lands in the project.
 *
 * The same shapes are read by the pages as `AITask` / `BatchSpec` in ui/src/api.ts, and `MOSS_TO_AI` is written out
 * there too: the two must stay the same, as FolderEvent's two definitions do.
 */

/** @typedef {'queued' | 'preparing' | 'running' | 'done' | 'failed' | 'canceled' | 'timeout'} AIState */
/** @typedef {'local-comfyui' | 'comfyui-mirror' | 'runninghub-cn' | 'runninghub-global' | 'studio-api'} AIChannel */
/** @typedef {'local-comfyui' | 'comfyui-mirror' | 'runninghub-cn' | 'runninghub-global'} AIPlatform */
/** @typedef {{ size: number, seed: number, seedStep: number, keys: string[] }} BatchSpec */
/**
 * One generation. `progress` is only there while sampling: null while loading or decoding (never a made-up 99%).
 * `resultPaths` are project-relative, filled once the files are in the project and noted.
 * @typedef {{ taskId: string, state: AIState, channel: AIChannel, workflowId: string, projectId: string,
 *   progress: number | null, stage: string | null, batch?: BatchSpec, resultPaths?: string[], error?: string,
 *   at: number, endedAt?: number }} AITask
 */
/**
 * A run about to be confirmed (方案二 D-R3): one-time, in memory, five minutes. It is bound to the project, the browser
 * tab and the inputs (and the reference files with them), so the confirmation cannot change what was prepared.
 * @typedef {{ token: string, projectId: string, tabId: string, workflowId: string, platform: AIPlatform,
 *   inputsHash: string, refsHash: string, batch: BatchSpec, expiresAt: number, used: boolean }} RunToken
 */
/**
 * What a workflow needs that this computer has not got (方案二 D-R4). The check that fills it is written: `ai/repair.mjs`
 * inspects a workflow and says what is missing (offline by default: only what is installed here is compared).
 * @typedef {{ missingNodes: Array<{ name: string, source: 'workflow-meta' | 'builtin-map' | 'manager-index' | 'package-name', repo?: string, cnrId?: string, alreadyInstalled?: boolean }>,
 *   missingModels: Array<{ fileName: string, url?: string, source: 'workflow-meta' | 'curated' | 'manifest', localSimilar?: { path: string, name: string, size: number, reason: string } }>,
 *   unsupportedApiNodes: string[], notice?: string, indexStatus: { cachedAt: number | null, sources: string[] } }} DepReport
 */
/**
 * The steps that put right what a DepReport found (方案二 D-R4). `pip-requirements` is only ever shown, never run;
 * a local model that will do (`bind-local-model`) comes before any download. The plan is written: `ai/repair.mjs` puts the
 * steps in order, and only `bind-local-model` is ever run by the server.
 * @typedef {{ planId: string, steps: Array<{ kind: 'install-node', repo: string, name: string } | { kind: 'pip-requirements', file: string } | { kind: 'bind-local-model', from: string, to: string } | { kind: 'download-model', url: string, dest: string, mirror: 'netdisk' | 'modelscope' | 'huggingface' } | { kind: 'restart-comfy' }>, warnings: string[] }} RepairPlan
 */
/**
 * Where a clip can be cut by what is seen or heard in it (方案二 D-R5). The detection is written (`src/detect-cuts.mjs`,
 * read by `ai/cuts.mjs`); applied, its cuts become the timeline's own `split` ops.
 * @typedef {{ taskId: string, mode: 'shots' | 'breaths' | 'beats' | 'bars', cuts: Array<{ at: number, source: 'scene' | 'silence' | 'beat' | 'bar', confidence?: number }>, elapsedMs: number, engine: 'ffmpeg-native' }} CutPreview
 */

export const AI_STATES = /** @type {AIState[]} */ (['queued', 'preparing', 'running', 'done', 'failed', 'canceled', 'timeout']);
/** A task in one of these is over: nothing changes it any more (a retry is a new task). */
export const TERMINAL_STATES = /** @type {Set<AIState>} */ (new Set(['done', 'failed', 'canceled', 'timeout']));
export const AI_PLATFORMS = /** @type {AIPlatform[]} */ (['local-comfyui', 'comfyui-mirror', 'runninghub-cn', 'runninghub-global']);
export const AI_CHANNELS = /** @type {AIChannel[]} */ ([...AI_PLATFORMS, 'studio-api']);
/** What a made thing is noted as → the folder under `assets/` it lands in (a voice is audio, like the other sounds). */
export const MEDIA_FOLDER = /** @type {Record<string, string>} */ ({ image: 'image', video: 'video', sfx: 'audio', music: 'audio', tts: 'audio' });

/**
 * A local ComfyUI run's own states, as the AI page's contract (方案二 §2.3). `cancelled` there is `canceled` here:
 * one spelling, everywhere a page or an API sees it.
 * @type {Record<string, AIState>}
 */
export const MOSS_TO_AI = {
  queued: 'queued', loading: 'preparing', sampling: 'running', decoding: 'running',
  saving: 'running', done: 'done', failed: 'failed', cancelled: 'canceled', timeout: 'timeout',
};

/** The contract's state for a local run's state; null when it is not one of them. @param {unknown} state */
export function mossStateToAI(state) {
  /* of its own keys: `toString` and the rest of the prototype are not states of a run */
  return typeof state === 'string' && Object.hasOwn(MOSS_TO_AI, state) ? MOSS_TO_AI[state] : null;
}

const ORDER = /** @type {Record<string, number>} */ ({ queued: 0, preparing: 1, running: 2 });

/**
 * Whether a task may go from one state to another: forwards among the live states, to any end from a live one, and
 * never out of an end.
 * @param {AIState} from @param {AIState} to
 */
export function canMove(from, to) {
  if (from === to) return true;
  if (TERMINAL_STATES.has(from)) return false;
  if (TERMINAL_STATES.has(to)) return true;
  return (ORDER[to] ?? -1) > (ORDER[from] ?? -1);
}
