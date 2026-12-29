/**
 * The models that run on this computer, as Settings → Services → Local services shows them
 * (studio/server/local-models.mjs): each installed or not, an installed one on or off, and one coming with how much of
 * it is here.
 */
import React from 'react';

/** What a local model is for, wherever they are grouped. */
export type LocalKind = 'asr' | 'cutout' | 'image' | 'music' | 'sfx' | 'tts' | 'clon';
export const LOCAL_KINDS: LocalKind[] = ['asr', 'cutout', 'image', 'music', 'sfx', 'tts', 'clon'];

export interface LocalModel {
  id: string;
  kind: LocalKind;
  name: string;
  /** who made it, and where they publish it */
  by: string;
  site: string;
  license: string;
  /** its files, and about how much memory it takes while it runs */
  bytes: number;
  memoryMb: number;
  /** ready: downloaded from the release library and checked, or its weights already found on this computer */
  installed: boolean;
  on: boolean;
  /** found on this computer rather than downloaded from the release library (nothing to install, and nothing to remove) */
  external?: boolean;
  /** part of this checkout (a source checkout's): it cannot be removed */
  builtIn: boolean;
  /** coming: how much of it is here */
  installing?: { bytes: number };
  /** its last download failed (offline, or a file that did not check): Install tries again */
  failed?: boolean;
  /** why it cannot be used, as a code (`engine-missing`: a service of its own whose folder is not here) */
  code?: string;
  /** the same, in a sentence: the server's own words, saying what is missing and where to point it */
  reason?: string;
}

async function call(path: string, method = 'GET', body?: unknown): Promise<LocalModel[]> {
  const res = await fetch(`/api/local-models${path}`, {
    method, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({})) as { models?: LocalModel[]; error?: string };
  if (!res.ok || !data.models) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.models;
}

/* ── 本地模型任务与进度请求：全软件只在这里拼 URL 和读响应，各面板不再各自裸 fetch ── */

/** 路由路径单一真源：需要自带 transport 注入的模块（如 music-run.ts）也用这些常量，不再手写字符串。 */
export const LOCAL_MODELS_PATHS = {
  generate: '/api/local-models/generate',
  cancel: '/api/local-models/generate/cancel',
  run: (taskId: string) => `/api/local-models/runs/${encodeURIComponent(taskId)}`,
  extend: (taskId: string) => `/api/local-models/runs/${encodeURIComponent(taskId)}/extend`,
  cutoutProgress: (taskId: string) => `/api/local-models/cutout-progress/${encodeURIComponent(taskId)}`,
  progress: (taskId: string) => `/api/local-models/transcribe-progress/${encodeURIComponent(taskId)}`,
} as const;

/** 一条进度：`pct` 只有引擎真给了比例才不是 0（0 表示「在跑但不知道分几步」，画流动条）；`note` 是阶段文案。 */
export interface GenerationProgress {
  pct: number;
  phase?: string;
  note?: string;
  at?: number;
}

/** 服务端 `GET /api/local-models/runs/<taskId>` 的回答（studio/server/local-models.mjs 的 runStatusRoute）。 */
export interface LocalRunSnapshot {
  taskId?: string;
  state?: string;
  deadlineAt?: number;
  extended?: number;
  extendMax?: number;
  result?: { path?: unknown; saved?: unknown; warnings?: unknown };
  error?: { message?: unknown; code?: unknown };
  /** 引擎真报出来的进度（图片/视频/音乐/音效/配音都有） */
  progress?: GenerationProgress | null;
}

export interface LocalRunWait {
  deadlineAt: number;
  extended: number;
  extendMax: number;
}

/** 把快照里「还在等」的期限信息提出来；不在跑或没有期限时返回 null。 */
export function localRunWaitOf(data: LocalRunSnapshot): LocalRunWait | null {
  return data.state === 'running' && typeof data.deadlineAt === 'number'
    ? { deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 }
    : null;
}

/** 查一次本机任务状态（问不到/非 2xx 会抛错，由调用方决定下次再问还是报错）。 */
export async function fetchLocalModelRun(taskId: string, signal?: AbortSignal): Promise<LocalRunSnapshot> {
  const res = await fetch(LOCAL_MODELS_PATHS.run(taskId), { cache: 'no-store', signal });
  const data = await res.json().catch(() => ({})) as LocalRunSnapshot;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return data;
}

/**
 * 查一次进度（`/api/local-models/transcribe-progress/<taskId>`：转写、出图、出视频、出歌、音效、配音共用一条）。
 * 问不到就返回 null —— 进度条退回「只看已用时间」，不因一次网络抖动把画面弄崩。
 */
export async function fetchLocalProgress(taskId: string, signal?: AbortSignal): Promise<GenerationProgress | null> {
  const res = await fetch(LOCAL_MODELS_PATHS.progress(taskId), { cache: 'no-store', signal }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null) as (GenerationProgress & { phase?: string }) | null;
  if (!data || typeof data !== 'object') return null;
  if (data.phase === 'idle') return null;
  const pct = Number(data.pct);
  return { pct: Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0, phase: data.phase, note: typeof data.note === 'string' ? data.note : '' };
}

/** 继续等待：服务端每次 +600s，最多到 extendMax 次。 */
export async function extendLocalModelRun(taskId: string, signal?: AbortSignal): Promise<LocalRunWait | null> {
  const res = await fetch(LOCAL_MODELS_PATHS.extend(taskId), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal,
  });
  const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; deadlineAt?: number; extended?: number; extendMax?: number };
  /* HTTP 失败不能只看 body 假装成功：非 2xx 直接抛错，交给调用方既有的 catch 按原时限收尾 */
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return res.ok && data.ok && typeof data.deadlineAt === 'number'
    ? { deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 }
    : null;
}

/** 提交本机生成任务（202 登记后立即返回 taskId；结果由 fetchLocalModelRun 轮询取走）。 */
export async function startLocalModelRun(
  body: Record<string, unknown>, signal?: AbortSignal,
): Promise<{ taskId: string }> {
  const res = await fetch(LOCAL_MODELS_PATHS.generate, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const answer = await res.json().catch(() => ({})) as { error?: string; taskId?: string };
  if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`);
  /* 2xx 但没有非空 taskId 属于服务端契约破坏：必须抛错暴露，不能返回空串让面板拿 'task' 兜底假装已提交 */
  const taskId = typeof answer.taskId === 'string' ? answer.taskId.trim() : '';
  if (!taskId) throw new Error(answer.error || `local-models generate answered HTTP ${res.status} without a taskId`);
  return { taskId };
}

/**
 * 请服务端停下本机生成任务（best-effort：网络断开不抛给界面，但返回真实 HTTP 是否成功）。
 * 注意服务端路由是 `POST /api/local-models/generate/cancel`；返回 false 表示服务端拒绝了取消（如 404/500），调用方可据此提示。
 */
export async function cancelLocalModelRun(taskId: string, signal?: AbortSignal): Promise<boolean> {
  if (!taskId) return false;
  try {
    const res = await fetch(LOCAL_MODELS_PATHS.cancel, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId }), signal,
    });
    return res.ok;
  } catch { /* best effort：网络断开不抛给界面 */ return false; }
}

/** 抠图进度（CanvasView 与 CutoutStudio 共用）；支持 AbortSignal，问不到或已取消返回 null。 */
export async function fetchCutoutProgress(taskId: string, signal?: AbortSignal): Promise<{ phase?: string; pct?: number } | null> {
  try {
    const r = await fetch(LOCAL_MODELS_PATHS.cutoutProgress(taskId), { cache: 'no-store', signal });
    if (!r.ok) return null;
    return await r.json() as { phase?: string; pct?: number };
  } catch {
    return null;
  }
}

/* One shared models snapshot for Settings and every workbench instance: read once, seen everywhere, and one poll
   while a model is coming instead of one per panel (the bar, the settings page and a drawer all ask for the same). */
interface ModelsStore { models: LocalModel[] | null; problem: string | null }
let modelsSnapshot: ModelsStore = { models: null, problem: null };
let modelsReading: Promise<void> | null = null;
let modelsPoll: number | undefined;
let modelsPolling = false;
const modelsSubscribers = new Set<() => void>();
const modelsCurrent = () => modelsSnapshot;
const modelsPublish = (patch: Partial<ModelsStore>) => {
  modelsSnapshot = { ...modelsSnapshot, ...patch };
  for (const notify of modelsSubscribers) notify();
};
const modelsComing = () => Boolean(modelsSnapshot.models?.some((m) => m.installing));
function followComing() {
  const wanted = modelsPolling && modelsComing();
  if (wanted && modelsPoll === undefined) modelsPoll = window.setInterval(() => { void readModels(); }, 1000);
  else if (!wanted && modelsPoll !== undefined) { window.clearInterval(modelsPoll); modelsPoll = undefined; }
}
/** Ask the server again, one read at a time; what it answers is published to everyone. */
function readModels(): Promise<void> {
  if (modelsReading) return modelsReading;
  modelsReading = call('').then(
    (models) => modelsPublish({ models, problem: null }),
    (e: Error) => modelsPublish({ problem: e.message }),
  ).finally(() => { modelsReading = null; followComing(); });
  return modelsReading;
}
function modelsSubscribe(notify: () => void) {
  modelsSubscribers.add(notify);
  if (modelsSubscribers.size === 1) { modelsPolling = true; void readModels(); }
  return () => {
    modelsSubscribers.delete(notify);
    if (modelsSubscribers.size) return;
    modelsPolling = false;
    followComing();
  };
}

/** The models, kept current (asked again every second while one is coming), and what can be done with each. */
export function useLocalModels() {
  const { models, problem } = React.useSyncExternalStore(modelsSubscribe, modelsCurrent, modelsCurrent);
  const run = (job: Promise<LocalModel[]>) => job.then((next) => { modelsPublish({ models: next, problem: null }); followComing(); }, (e: Error) => modelsPublish({ problem: e.message }));
  return {
    models,
    problem,
    /* ask the server again: a folder pointed at (ACE Music's, or a model's own), a service started, and the list the
       workbench shows is a different one than a moment ago */
    refresh: () => readModels(),
    install: (id: string) => run(call(`/${encodeURIComponent(id)}/install`, 'POST')),
    turn: (id: string, on: boolean) => run(call(`/${encodeURIComponent(id)}`, 'PUT', { on })),
    remove: (id: string) => run(call(`/${encodeURIComponent(id)}`, 'DELETE')),
  };
}

export type LocalModelsHook = ReturnType<typeof useLocalModels>;

/** 一个本地模型的许可事实，不取决于它是否已安装（D-16「模型与许可」页）。 */
export interface LocalLicense {
  id: string;
  kind: LocalKind;
  name: string;
  by: string;
  site: string;
  license: string;
}

/** 设置 → 模型与许可：每个本地模型的作者、来源与协议。 */
export async function localLicenses(): Promise<LocalLicense[]> {
  const res = await fetch('/api/local-models/licenses', { cache: 'no-store' });
  const data = await res.json().catch(() => ({})) as { models?: LocalLicense[]; error?: string };
  if (!res.ok || !data.models) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.models;
}

/** A model the scan found in one of the roots (Settings → Services → Model folder): its id carries its root and the
    path inside it (`scan:` + `root|rel`, URL-encoded), never a machine path of its own, so the same folder moved to
    another computer is still recognised. `folder`/`rel` are the parts, for showing. */
export interface ScanModel {
  id: string;
  /** which kind it can make: the scan families now cover voice (tts) as well as music and sound effects */
  kind: LocalKind;
  family: string;
  name: string;
  folder: string;
  rel: string;
  bytes: number;
}

/** One kind's roots, what the scan found in them, and the model chosen for that kind. */
export interface KindFolders {
  root: string;
  folders: string[];
  models: ScanModel[];
  selected: string | null;
  /** the model chosen last time is gone (its folder removed or the file moved): the server fell back to the default */
  selectedLost?: boolean;
  rootExists: boolean;
}

/** What GET `/api/local-models/folders?kind=<k>` answers, for every kind (extensible as the kinds grow). */
export type ModelFolders = Partial<Record<LocalKind, KindFolders>>;

/** The kinds with their own folder configuration in this release (extensible as more kinds get one). */
export type FolderKind = 'tts' | 'music' | 'sfx';
export const FOLDER_KINDS: FolderKind[] = ['tts', 'music', 'sfx'];

/** The result of one folder action, so the caller can put a refusal in the person's own language. */
export interface FolderActionResult { ok: boolean; code?: string; error?: string }

/* One shared folders snapshot for Settings and every workbench instance, in the same module-level snapshot +
   subscribers shape as providers.ts: read once, changed anywhere, seen everywhere without reopening a drawer. */
interface FoldersStore {
  data: ModelFolders | null;
  problem: string | null;
  /** a full re-scan of all kinds is under way */
  refreshing: boolean;
}
let foldersSnapshot: FoldersStore = { data: null, problem: null, refreshing: false };
let foldersRevision = 0;
const foldersSubscribers = new Set<() => void>();
const foldersCurrent = () => foldersSnapshot;
const foldersPublish = (patch: Partial<FoldersStore>) => {
  foldersSnapshot = { ...foldersSnapshot, ...patch };
  for (const notify of foldersSubscribers) notify();
};

const withKind = (kind: FolderKind) => `kind=${encodeURIComponent(kind)}`;

/** GET one kind's folders. The write routes carry the same `kind` query, so the three never share a store. */
async function readFolders(kind: FolderKind, fresh = false): Promise<KindFolders> {
  const res = await fetch(`/api/local-models/folders?${withKind(kind)}${fresh ? '&fresh=1' : ''}`, { cache: 'no-store' });
  const body = await res.json().catch(() => ({})) as KindFolders & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

/** Re-read the given kinds and publish them together; a write started meanwhile makes this answer stale.
    refreshing = 用户点“全部刷新”：显式要求服务端 fresh=1 重扫索引；平时只读缓存索引，不自动重复扫描。 */
function reload(kinds: readonly FolderKind[], refreshing = false): Promise<boolean> {
  const started = foldersRevision;
  if (refreshing) foldersPublish({ refreshing: true });
  return Promise.all(kinds.map((kind) => readFolders(kind, refreshing))).then((answers) => {
    if (started !== foldersRevision) return false;
    const next: ModelFolders = { ...foldersSnapshot.data };
    kinds.forEach((kind, i) => { next[kind] = answers[i]!; });
    foldersPublish({ data: next, problem: null, refreshing: false });
    return true;
  }, (e: Error) => {
    if (started !== foldersRevision) return false;
    foldersPublish({ problem: e.message, refreshing: false });
    return false;
  });
}

/** One folders API write; the server answers with that kind's fresh state, published at once so every view follows. */
async function foldersWrite(kind: FolderKind, path: string, method: string, body?: unknown): Promise<FolderActionResult> {
  foldersRevision++;
  const started = foldersRevision;
  try {
    const res = await fetch(path, {
      method, cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const answer = await res.json().catch(() => ({})) as KindFolders & { code?: string; error?: string };
    if (!res.ok) return { ok: false, code: answer.code, error: answer.error };
    if (started === foldersRevision) {
      /* a server that answers with the kind's state saves a read; otherwise ask for it again */
      const data = Array.isArray(answer.models)
        ? { ...foldersSnapshot.data, [kind]: answer as KindFolders }
        : foldersSnapshot.data;
      foldersPublish({ data, problem: null });
      if (!Array.isArray(answer.models)) void reload([kind]);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : String(e) };
  }
}

function foldersSubscribe(notify: () => void) {
  foldersSubscribers.add(notify);
  if (foldersSubscribers.size === 1) void reload(FOLDER_KINDS);
  return () => { foldersSubscribers.delete(notify); };
}

export interface FoldersHook {
  data: ModelFolders | null;
  problem: string | null;
  refreshing: boolean;
  /** re-scan every kind together; resolves whether all reads succeeded */
  refreshAll: () => Promise<boolean>;
  /** re-read one kind, or all of them when none is given */
  refresh: (kinds?: FolderKind[]) => void;
  setRoot: (kind: FolderKind, path: string | null) => Promise<FolderActionResult>;
  addFolder: (kind: FolderKind, path: string) => Promise<FolderActionResult>;
  removeFolder: (kind: FolderKind, path: string) => Promise<FolderActionResult>;
  select: (kind: FolderKind, id: string | null) => Promise<FolderActionResult>;
}

/** The folders, shared by Settings and every workbench: one snapshot, one refresh, seen everywhere. */
export function useLocalModelFolders(): FoldersHook {
  const { data, problem, refreshing } = React.useSyncExternalStore(foldersSubscribe, foldersCurrent, foldersCurrent);
  return {
    data, problem, refreshing,
    refreshAll: () => reload(FOLDER_KINDS, true),
    refresh: (kinds) => { void reload(kinds ?? FOLDER_KINDS); },
    setRoot: (kind, path) => foldersWrite(kind, `/api/local-models/folders/root?${withKind(kind)}`, 'PUT', { path }),
    addFolder: (kind, path) => foldersWrite(kind, `/api/local-models/folders?${withKind(kind)}`, 'POST', { path }),
    removeFolder: (kind, path) => foldersWrite(kind, `/api/local-models/folders?${withKind(kind)}&path=${encodeURIComponent(path)}`, 'DELETE'),
    select: (kind, id) => foldersWrite(kind, `/api/local-models/folders/selected?${withKind(kind)}`, 'PUT', { id }),
  };
}

/**
 * The model each kind falls back to while the server's list has not been read (or has none): the one this kind is
 * made with, so the panel can say which model it means before the server has answered.
 */
export const ALONE_MODEL: Partial<Record<LocalKind, { id: string; name: string }>> = {
  music: { id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo' },
  sfx: { id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small' },
  cutout: { id: 'birefnet-lite', name: 'BiRefNet Lite' },
  /* a ComfyUI beside Studio with the person's own weights (studio/server/moss.mjs), not a library download */
  image: { id: 'moss_image_int8', name: 'MOSS-Image INT8' },
  /* the voice engines are not in the models' list: they are asked of the server on their own (useVoiceEngines) */
  tts: { id: 'indextts2', name: 'IndexTTS 2' },
  clon: { id: 'indextts2', name: 'IndexTTS 2' },
};

/** Where a kind's model stands: ready, coming, not there, or not to be used (and why). */
export type LocalStatus = 'ready' | 'installing' | 'missing' | 'unavailable' | 'unknown';

/**
 * Why a model is not to be used: a kind of reason, so it can be said in the person's language. The last two are a voice
 * engine's own (it is not a weight file that can be downloaded but an engine that has to be on this computer).
 */
export type LocalReason = 'none' | 'notListed' | 'noWeights' | 'failed' | 'off' | 'notRead' | 'engineMissing' | 'runtimeMissing' | 'engineFolder';

export interface LocalStatusView {
  status: LocalStatus;
  /** the model it is about (the one the server lists, else the one this kind is made with) */
  id: string;
  name: string;
  reason?: LocalReason;
  /** how far it is coming, 0..1 */
  progress?: number;
}

/**
 * Where the model of a kind stands, as the server says of it: on (ready), coming (how far), not installed, or not to
 * be used (its weights are not on this computer, its last download failed, it is turned off, or the server has not
 * said of one). The list not read yet is its own case: nothing is claimed before the server has answered.
 *
 * `chosen` is the model this kind is set to (Settings → Services): a kind can have several on — ACE-Step and ACE
 * Music are both music — and the one chosen is the one to ask about, not the first the server happens to list.
 */
export function localStatusOf(models: LocalModel[] | null, kind: LocalKind, chosen?: string | null): LocalStatusView {
  const alone = ALONE_MODEL[kind];
  if (!models) return { status: 'unknown', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notRead' };
  const found = models.filter((m) => m.kind === kind);
  if (!found.length) {
    /* the server has no model of this kind: the one it is made with is said, and it is not there */
    return alone
      ? { status: 'missing', id: alone.id, name: alone.name, reason: 'none' }
      : { status: 'unavailable', id: '', name: '', reason: 'notListed' };
  }
  const model = (chosen ? found.find((m) => m.id === chosen) : undefined) ?? found[0]!;
  const at = { id: model.id, name: model.name };
  if (model.installing) return { ...at, status: 'installing', progress: Math.min(1, model.installing.bytes / model.bytes) };
  if (!model.installed) {
    /* a service of its own (ACE Music V1 Flash): there is nothing to download — its folder has to be pointed at, and
       the panel offers that here. Said as "point at its folder", not as "not installed". */
    if (model.code === 'engine-missing') return { ...at, status: 'unavailable', reason: 'engineFolder' };
    return model.external
      ? { ...at, status: 'unavailable', reason: 'noWeights' }
      : { ...at, status: 'missing', reason: model.failed ? 'failed' : 'none' };
  }
  if (!model.on) return { ...at, status: 'missing', reason: 'off' };
  return { ...at, status: 'ready' };
}

/** A size as people read it: 139 MB, 1.2 GB. */
export function sizeText(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * One of the engines that speak and clone voices here (studio/server/local-models.mjs `GET /api/local-models/voices`,
 * from src/local-engines.mjs): what it is called, the kinds it answers to, and whether it can run now.
 */
export interface VoiceEngine {
  id: string;
  name: string;
  engine: string;
  kinds: string[];
  available: boolean;
  /** why it cannot run here, as a code: `weights-missing`, `engine-missing`, `runtime-missing` */
  code?: string;
  /** the same, in a sentence (the server's own words, in Chinese) */
  reason?: string;
}

/* Shared too: the engine list changes only when something is installed or started, so one answer serves every
   workbench for a short while instead of one request per panel. */
let voiceSnapshot: VoiceEngine[] | null = null;
let voiceAskedAt = 0;
let voiceReading: Promise<void> | null = null;
const voiceSubscribers = new Set<() => void>();
const FRESH_VOICES_MS = 30_000;
const voiceCurrent = () => voiceSnapshot;
function voicePublish(next: VoiceEngine[]) {
  voiceSnapshot = next;
  voiceAskedAt = Date.now();
  for (const notify of voiceSubscribers) notify();
}
function readVoices(): Promise<void> {
  if (voiceReading) return voiceReading;
  voiceReading = fetch('/api/local-models/voices', { cache: 'no-store' })
    .then((res) => res.json().catch(() => null) as Promise<{ models?: VoiceEngine[] } | null>)
    .then((body) => voicePublish(body?.models ?? []), () => voicePublish([]))
    .finally(() => { voiceReading = null; });
  return voiceReading;
}
function voiceSubscribe(notify: () => void) {
  voiceSubscribers.add(notify);
  if (voiceSubscribers.size === 1 || Date.now() - voiceAskedAt > FRESH_VOICES_MS) void readVoices();
  return () => { voiceSubscribers.delete(notify); };
}

/**
 * The voice engines, asked of the server on their own: they are not the library's models (nothing to download here),
 * so they are not in the models' list. They come and go with what is installed on this computer, so the answer is
 * taken again each time a workbench is opened, after a short while.
 */
export function useVoiceEngines(): VoiceEngine[] | null {
  return React.useSyncExternalStore(voiceSubscribe, voiceCurrent, voiceCurrent);
}

/** The server's code for why a voice engine cannot run, as a kind of reason the interface has words for. */
function voiceReason(code: string | undefined): LocalReason {
  if (code === 'engine-missing') return 'engineMissing';
  if (code === 'runtime-missing') return 'runtimeMissing';
  return 'noWeights';
}

/**
 * Where the engine of a voice kind stands: ready when one can run here, unavailable with the reason the server gave when
 * none can, and not known yet before the server has answered.
 */
export function voiceStatusOf(engines: VoiceEngine[] | null, kind: 'tts' | 'clon'): LocalStatusView {
  const alone = ALONE_MODEL[kind];
  if (!engines) return { status: 'unknown', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notRead' };
  const found = engines.filter((e) => e.kinds.includes(kind));
  if (!found.length) return { status: 'unavailable', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notListed' };
  const can = found.find((e) => e.available);
  if (can) return { status: 'ready', id: can.id, name: can.name };
  const first = found[0]!;
  return { status: 'unavailable', id: first.id, name: first.name, reason: voiceReason(first.code) };
}
