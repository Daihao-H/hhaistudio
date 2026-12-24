/**
 * The AI page's own logic, kept out of the components so that it can be tested without a browser: the page's
 * layout, what the task events and the reconnects leave behind, and what a run is made from (方案一 §1.3 C12–C18,
 * 方案二 §1.3 D-V1, §2.3, §2.6).
 *
 * Nothing here talks to Studio: the components do that and hand this module plain values. What comes in from
 * outside is checked here, so a page can trust what it draws.
 */
import type { AITask, CanvasMade, FolderEvent } from '../api.ts';
import { BUILTIN_WORKFLOWS, aiStorageKeys, workflowsFor, type AIWorkflow, type MediaKind, type Platform } from './ai-workflows.ts';

export type { AIWorkflow, MediaKind, Platform };

/** The AI page's own tabs: the three kinds of media it makes, and 3D modelling (its own section). */
export type MediaTab = MediaKind | '3d';
export const AI_MEDIA_TABS: readonly MediaTab[] = ['image', 'video', 'audio', '3d'];

/** The page's three columns: the catalog on the left, the input in the middle, the preview on the right. */
export interface AIWorkspaceLayout {
  /** the film is not edited here: no timeline, no inspector, no chat, no library */
  timeline: boolean;
  inspector: boolean;
  chat: boolean;
  library: boolean;
  /** how much of the width the catalog column takes (0..1) */
  catalogSplit: number;
  /** how much of the width the input column takes (0..1); the preview takes the rest */
  inputSplit: number;
}

/**
 * The AI page's own layout (C02): like the canvas's, the film is not here — no timeline, no inspector — and the
 * preview takes the room that is left. The catalog is a narrow column of cards; the input is where the words and
 * the numbers go.
 */
export const DEFAULT_AI_WORKSPACE: AIWorkspaceLayout = {
  timeline: false,
  inspector: false,
  chat: false,
  library: false,
  catalogSplit: 0.24,
  inputSplit: 0.38,
};

/** The narrowest the catalog column may get, and the narrowest the input column may get (px). */
export const AI_MIN_CATALOG = 200;
export const AI_MIN_INPUT = 320;
/** The narrowest the preview may get (px): a picture smaller than this cannot be looked at. */
export const AI_MIN_PREVIEW = 280;

/** The states a task does not come back from. */
export const AI_END_STATES = ['done', 'failed', 'canceled', 'timeout'] as const;
export type AIEndState = (typeof AI_END_STATES)[number];

/** Whether a task is over: nothing changes it any more (a retry is a new task). */
export function aiTaskEnded(task: Pick<AITask, 'state'>): boolean {
  return (AI_END_STATES as readonly string[]).includes(task.state);
}

/**
 * The tasks after a reconnect (方案二 §2.6): the server's own answer wins, and a task the server no longer
 * knows — its table is in memory, and a restart empties it — is marked `timeout`, so the page says the run did
 * not finish instead of leaving it running for ever.
 */
export function aiTasksFrom(pulled: readonly AITask[], previous: readonly AITask[] = []): AITask[] {
  const known = new Set(pulled.map((task) => task.taskId));
  const out = [...pulled];
  for (const task of previous) {
    if (known.has(task.taskId)) continue;
    /* a task that is over stays as it is: it happened, and the server forgetting it does not undo it */
    if (aiTaskEnded(task)) { out.push(task); continue; }
    out.push({ ...task, state: 'timeout' });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** What the AI page knows: the tasks that ran, and the results that landed in the project (方案二 D-V1). */
export interface AIPageState {
  tasks: AITask[];
  results: CanvasMade[];
}

/** A page that has not heard of anything yet. */
export const EMPTY_AI_STATE: AIPageState = { tasks: [], results: [] };

/**
 * What an event does to the page's state (方案二 §2.3): a task as it is now, and a result that has landed in the
 * project and been noted. An event that is not about the AI page changes nothing.
 */
export function aiEventReduce(state: AIPageState, event: FolderEvent): AIPageState {
  if (event.type === 'ai-task') {
    const task = event.task;
    const at = state.tasks.findIndex((one) => one.taskId === task.taskId);
    if (at < 0) return { ...state, tasks: [task, ...state.tasks] };
    const tasks = [...state.tasks];
    tasks[at] = task;
    return { ...state, tasks };
  }
  if (event.type === 'ai-made') {
    const made = event.made;
    /* the same file noted twice is still one result */
    if (state.results.some((one) => one.path === made.path)) return state;
    return { ...state, results: [made, ...state.results] };
  }
  return state;
}

/**
 * The cards of one tab (C07): the built-in cards always, and the server's own catalog beside them — the catalog
 * API is the server's answer (方案一 组 A); when it cannot be reached, the page still shows its own cards.
 */
export function aiCatalogFrom(server: readonly AIWorkflow[] | null, media: MediaKind): AIWorkflow[] {
  const merged = [...BUILTIN_WORKFLOWS];
  for (const one of server ?? []) {
    if (!merged.some((known) => known.id === one.id)) merged.push(one);
  }
  return workflowsFor(media, merged);
}

/** The categories that have cards in one tab, in the order the cards are listed. */
export function aiCategoriesFor(media: MediaKind, workflows: readonly AIWorkflow[]): string[] {
  const out: string[] = [];
  for (const one of workflows) {
    if (one.media !== media) continue;
    if (!out.includes(one.category)) out.push(one.category);
  }
  return out;
}

/** The platforms a card can run on; a card that says nothing runs beside Studio. */
export function aiPlatformsOf(workflow: AIWorkflow | undefined): Platform[] {
  return workflow?.platforms?.length ? [...workflow.platforms] : ['local-comfyui'];
}

/**
 * The card a task was made from, in the cards the page has: the task says which card it was, and the page's own
 * list (the built-in ones and the ones the server has) is where that card is found.
 */
export function aiCardOfTask(task: Pick<AITask, 'workflowId'>, catalog: readonly AIWorkflow[]): AIWorkflow | null {
  return catalog.find((one) => one.id === task.workflowId) ?? null;
}

/** One parameter of a run, as the input column draws it. The label is a word key: the page says it in its own language. */
export interface AIParamField {
  key: string;
  kind: 'text' | 'number' | 'select';
  labelKey: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}

/**
 * 超分的两张卡（图片超分 / 视频超分）：不吃提示词，吃带进来的源文件，参数是引擎、倍数、内核。
 * @param {AIWorkflow | undefined} workflow
 */
export function aiIsUpscale(workflow: AIWorkflow | undefined): boolean {
  return Boolean(workflow && (workflow.category === 'image-upscale' || workflow.category === 'video-upscale'));
}

/** 下拉里写的名字 → 后端认的模型 id（写成好看的短名，别让人对着 relayvsr_int8 发愣） */
export const AI_UPSCALE_MODEL_NAMES = ['Kandinsky SR 2.0', 'RelayVSR'] as const;
export const AI_UPSCALE_SCALES = ['2×', '4×'] as const;

/** 超分参数：引擎、倍数、内核（内核只有 Kandinsky 认，RelayVSR 会忽略） */
const UPSCALE_FIELDS: AIParamField[] = [
  { key: 'model', kind: 'select', labelKey: 'ai.input.upscaleModel', options: [...AI_UPSCALE_MODEL_NAMES] },
  { key: 'scale', kind: 'select', labelKey: 'ai.input.upscaleScale', options: [...AI_UPSCALE_SCALES] },
  { key: 'kernels', kind: 'select', labelKey: 'ai.input.upscaleKernels', options: ['exact', 'fast'] },
];

/**
 * Ideogram 4.6 那张卡（category 'ideogram'）：比例、画质档、以及官方那两个开关。
 * 它不吃「尺寸」——官方的尺寸就是比例 × 画质档（providers/local.mjs 的 spec 里写着）。
 * @param {AIWorkflow | undefined} workflow
 */
export function aiIsIdeogram(workflow: AIWorkflow | undefined): boolean {
  return workflow?.category === 'ideogram';
}

/** Ideogram 4.6 的参数：官方的五种比例、三档画质、Magic Prompt 与 Snapback（改图时才有意义） */
const IDEOGRAM_FIELDS: AIParamField[] = [
  { key: 'ratio', kind: 'select', labelKey: 'ai.input.ratio', options: ['1:1', '4:3', '3:4', '16:9', '9:16'] },
  { key: 'quality', kind: 'select', labelKey: 'ai.input.quality', options: ['medium', 'low', 'high'] },
  { key: 'magic', kind: 'select', labelKey: 'ai.input.magic', options: ['off', 'on'] },
  { key: 'snapback', kind: 'select', labelKey: 'ai.input.snapback', options: ['off', 'on'] },
  { key: 'seed', kind: 'number', labelKey: 'ai.input.seed' },
];

/** 开关的写法：下拉给的是 off/on，后端认布尔 */
function aiOn(value: unknown): boolean {
  return value === true || value === 'on' || value === 'true' || value === 1;
}

/**
 * The parameters each kind of media asks for (C12): a picture wants a size and a count, a video wants a length
 * and a shape as well, a sound only a length. An upscale card wants neither: its engine and its factor.
 */
export function aiParamsFor(media: MediaKind, workflow?: AIWorkflow): AIParamField[] {
  if (aiIsUpscale(workflow)) return UPSCALE_FIELDS;
  if (aiIsIdeogram(workflow)) return IDEOGRAM_FIELDS;
  if (media === 'video') return [
    { key: 'size', kind: 'select', labelKey: 'ai.input.size', options: ['480p', '720p', '1080p'] },
    { key: 'ratio', kind: 'select', labelKey: 'ai.input.ratio', options: ['16:9', '9:16', '1:1'] },
    { key: 'seconds', kind: 'number', labelKey: 'ai.input.seconds', min: 1, max: 60, step: 1 },
    { key: 'batch', kind: 'number', labelKey: 'ai.input.batch', min: 1, max: 16, step: 1 },
    { key: 'seed', kind: 'number', labelKey: 'ai.input.seed' },
  ];
  if (media === 'audio') return [
    { key: 'seconds', kind: 'number', labelKey: 'ai.input.seconds', min: 1, max: 60, step: 1 },
    { key: 'batch', kind: 'number', labelKey: 'ai.input.batch', min: 1, max: 16, step: 1 },
    { key: 'seed', kind: 'number', labelKey: 'ai.input.seed' },
  ];
  return [
    { key: 'size', kind: 'select', labelKey: 'ai.input.size', options: ['1024x1024', '1024x1536', '1536x1024'] },
    { key: 'batch', kind: 'number', labelKey: 'ai.input.batch', min: 1, max: 16, step: 1 },
    { key: 'seed', kind: 'number', labelKey: 'ai.input.seed' },
  ];
}

/** What a parameter the card says nothing about starts from. */
export function aiParamDefault(field: AIParamField): string | number {
  if (field.kind === 'select') return field.options?.[0] ?? '';
  if (field.kind === 'number') return field.min ?? 1;
  return '';
}

/** The parameters a card starts from: its own defaults first, then the tab's fields. */
export function aiParamsOf(workflow: AIWorkflow | undefined, media: MediaKind): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of aiParamsFor(media, workflow)) {
    const own = workflow?.defaults?.[field.key];
    /* 超分卡片的默认值是后端口径（模型 id、数字倍数），下拉里显示的是短名 */
    if (field.key === 'model' && typeof own === 'string') {
      out[field.key] = own.startsWith('kandinsky') ? AI_UPSCALE_MODEL_NAMES[1] : AI_UPSCALE_MODEL_NAMES[0];
      continue;
    }
    if (field.key === 'scale' && own !== undefined) {
      out[field.key] = Number(own) === 4 ? AI_UPSCALE_SCALES[1] : AI_UPSCALE_SCALES[0];
      continue;
    }
    /* 卡片默认值里 magic/snapback 是布尔，下拉的写法是 off/on */
    if ((field.key === 'magic' || field.key === 'snapback') && typeof own === 'boolean') {
      out[field.key] = own ? 'on' : 'off';
      continue;
    }
    out[field.key] = own === undefined ? aiParamDefault(field) : own;
  }
  return out;
}

/**
 * What a run is made from (方案一 §2.3): the prompt, the parameters, and whatever the card's own defaults say
 * that the page did not set. 超分的三样参数换回后端口径：模型 id、数字倍数。
 */
export function aiInputsFor(workflow: AIWorkflow, params: Record<string, unknown>, prompt: string): Record<string, unknown> {
  const inputs: Record<string, unknown> = { prompt, ...params };
  for (const [key, value] of Object.entries(workflow.defaults ?? {})) {
    if (inputs[key] === undefined) inputs[key] = value;
  }
  if (aiIsUpscale(workflow)) {
    const shown = String(inputs.model ?? '');
    inputs.model = shown.startsWith('Kandinsky') ? 'kandinsky_sr2_int8' : 'relayvsr_int8';
    inputs.scale = Math.round(Number(String(inputs.scale ?? '').replace(/[^0-9]/g, '')) || 2) === 4 ? 4 : 2;
  }
  /* Ideogram 4.6：下拉的 off/on 换回布尔，模型 id 固定写死（这张卡只会是它） */
  if (aiIsIdeogram(workflow)) {
    inputs.model = workflow.id;
    inputs.magic = aiOn(inputs.magic);
    inputs.snapback = aiOn(inputs.snapback);
  }
  return inputs;
}

/**
 * The seed of the i-th task of a batch: `seed + i * seedStep * size` (方案二 D-R2). The server derives it the
 * same way; this is what the page shows next to the batch size.
 */
export function aiSeedOf(batch: { size: number; seed: number; seedStep: number }, index: number): number {
  return batch.seed + index * batch.seedStep * batch.size;
}

/** The seeds of a whole batch, in order. */
export function aiSeedsOf(batch: { size: number; seed: number; seedStep: number }): number[] {
  return Array.from({ length: Math.max(0, Math.trunc(batch.size)) }, (_, index) => aiSeedOf(batch, index));
}

/**
 * Why a prompt assistant call did not come back (方案一 组 E): the server answers with a code, and the page
 * says **that** — 没有配模型、没有密钥、连不上，都不是一句「没答出来」盖过去的。
 */
export function aiAssistantError(why: unknown): 'not-connected' | 'no-model' | 'no-key' | 'no-assets' | 'no-vision' | 'failed' {
  const status = (why as { status?: unknown } | null | undefined)?.status;
  const code = (why as { body?: { code?: unknown } } | null | undefined)?.body?.code;
  if (status === 404 || status === 501) return 'not-connected';
  if (code === 'no-prompt-model') return 'no-model';
  if (code === 'no-key') return 'no-key';
  /* 本机千问那一档（随 MX 库）：资产没扫到，或它的语言模型做不了看图 */
  if (code === 'model-not-installed') return 'no-assets';
  if (code === 'no-vision-model') return 'no-vision';
  return 'failed';
}

/** The tab a made thing belongs to: a picture, a video, a sound (a voice is a sound too). */
export function aiMediaOfMake(make: CanvasMade['make']): MediaKind | null {
  if (make === 'image') return 'image';
  if (make === 'video') return 'video';
  if (make === 'sfx' || make === 'music' || make === 'tts') return 'audio';
  return null;
}

/**
 * The browser tab's own id: a run's token is bound to the tab that prepared it, so another tab cannot confirm it
 * (方案二 D-R3).
 */
export function aiTabId(): string {
  try {
    const KEY = 'openfilm.ai.tabId';
    const found = sessionStorage.getItem(KEY);
    if (found) return found;
    const made = `t_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    sessionStorage.setItem(KEY, made);
    return made;
  } catch {
    return 't_without-storage';
  }
}

/** What the page remembers of a project in this browser (方案二 D-S5): the tab, the card and the split. */
export interface AIPrefs {
  media: MediaTab;
  workflowId: string | null;
  /** the input column's share of the width (0..1); the preview takes the rest */
  inputSplit: number;
}

const localStore = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

/**
 * What the page was left like (方案二 D-S5): the tab, the card and the split between the input and the preview.
 * The catalog's own width is not kept — the table has no key for it, and a width that is not remembered is a
 * width the person can drag again.
 */
export function aiPrefsRead(projectId: string, storage: Pick<Storage, 'getItem'> | null = localStore()): AIPrefs {
  const keys = aiStorageKeys(projectId);
  const read = (key: string) => { try { return storage?.getItem(key) ?? null; } catch { return null; } };
  const tab = read(keys.tab);
  const split = Number(read(keys.previewSplit));
  return {
    media: AI_MEDIA_TABS.includes(tab as MediaTab) ? (tab as MediaTab) : 'image',
    workflowId: read(keys.workflow) || null,
    inputSplit: Number.isFinite(split) && split > 0 && split < 1
      ? Math.min(Math.max(1 - split, 0.2), 0.7)
      : DEFAULT_AI_WORKSPACE.inputSplit,
  };
}

/** What the page is left like (方案二 D-S5). */
export function aiPrefsWrite(projectId: string, prefs: Partial<AIPrefs>, storage: Pick<Storage, 'setItem'> | null = localStore()): void {
  const keys = aiStorageKeys(projectId);
  try {
    if (prefs.media) storage?.setItem(keys.tab, prefs.media);
    if (prefs.workflowId !== undefined) storage?.setItem(keys.workflow, prefs.workflowId ?? '');
    if (prefs.inputSplit !== undefined) {
      storage?.setItem(keys.previewSplit, String(Math.round((1 - prefs.inputSplit) * 1000) / 1000));
    }
  } catch { /* for this launch only */ }
}
