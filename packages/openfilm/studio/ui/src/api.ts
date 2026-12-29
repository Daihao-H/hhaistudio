/**
 * Studio's API, as the editor calls it (studio/server/server.mjs). Same origin, so the launch key travels as the
 * cookie `/open` set; writes are refused from any other origin.
 */
import type { ExportJob } from '@/lib/export-jobs';
import type { SubtitleStyle } from '@/lib/subtitles';
import type { EffectChain, EffectPresets } from './lib/effects/model.ts';
export type { ClipTimeRemap } from '../../../src/time-remap.mjs';
import type { ClipTimeRemap } from '../../../src/time-remap.mjs';
import { studioHost, type HostWritingModel } from '@/lib/host';
import { watchStudioVersion } from '@/lib/studio-version';
import type { AIWorkflow, MediaKind } from '@/lib/ai-workflows';

/** `working`: an agent of the app's chat is working in it right now (it cannot be deleted meanwhile). */
/** GET /api/version: this Studio's, and npm's latest (null when never learnt; `checking` false: never asked). */
export interface StudioVersion { version: string; latest: string | null; newer: boolean; checkedAt: number | null; checking: boolean; source: boolean;
  /** the update Studio runs from the top bar (lib/web-update), or one that failed */
  update?: { status: 'updating' | 'failed'; version: string; error?: string } }

/** `cover`: when the person set a cover of its own (studio/server/cover.mjs), absent when it has none. */
/** `warning`: the project opened, but its first film.html could not be written (studio/server/projects.mjs). */
export type ProjectWarning = { reason: string; code?: string; message: string; path?: string };
export type Project = { id: string; path: string; name: string; openedAt: number; missing: boolean; missingReason?: 'folder' | 'film'; working?: boolean; cover?: number; warning?: ProjectWarning };
/** One version of an AI music edit (src/music-edit/schema.mjs): which weighting chose it and the cuts it made. */
export type MusicEditVersion = {
  profile: string;
  strategy?: string;
  actualMs: number;
  segments: Array<{ atMs: number; fromMs: number; toMs: number; firstBar?: number; lastBar?: number }>;
  seams: Array<{ atMs: number; fadeMs: number; fromMs?: number; toMs?: number; kind?: string; bars?: number; likeness?: number }>;
  tail: { kind: 'natural' | 'fade'; fadeOutMs?: number };
};
/** What film.html's `musicedit` holds: one analysis, four versions, and the one in use. */
export type MusicEdit = {
  version: 1;
  engine?: string;
  targetMs: number;
  actualMs: number;
  durationMs?: number;
  bpm: number;
  meter: number;
  barMs: number;
  confidence?: number | { beat?: number; octave?: number; downbeat?: number };
  warnings?: string[];
  analysisId?: string;
  selected: number;
  versions: MusicEditVersion[];
};
export type MusicEditTask = {
  taskId: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  phase: 'analyze' | 'plan' | 'done' | string;
  progress: number;
  message?: string;
  analysisId?: string;
  summary?: Record<string, unknown>;
  plan?: Omit<MusicEdit, 'version' | 'selected' | 'analysisId'>;
  error?: string;
};
export type Clip = { src: string; id: string; at?: number; time?: [number] | [number, number]; disabled?: true;
  box?: { x: number; y: number; w?: number; h?: number; r?: number }; volume?: number; speed?: number;
  speedCurve?: { at: number; speed: number }[]; timeRemap?: ClipTimeRemap; overrides?: unknown[];
  /** a page that sets no size of its own: the px it is laid out at (the stage's without it) */
  size?: { w: number; h: number };
  /** a video's sound alone (an <audio> of its file) */
  sound?: true;
  /** its look: class names for the film's styles, and its own CSS */
  class?: string; style?: string; attrs?: Record<string, string>;
  /** UI mirror of FilmClip.fx in film-doc.d.mts: an ordered chain of user-added effects */
  fx?: EffectChain;
  /** reserved for P1: independent left/right levels, in linear gain */
  channelVolume?: { left?: number; right?: number };
  /** reserved for P1: stereo balance or pan */
  panner?: { balance?: number; mode?: 'balance' | 'pan' };
  /** an AI music edit: the analysis and the four cuts, and which of them this clip plays */
  musicEdit?: MusicEdit };
/** A caption track's `<track>` (SPEC §1 Captions): its WebVTT file on the film's time, its language and name. */
export type TrackCaptions = { src: string; kind: 'captions' | 'subtitles'; srclang?: string; label?: string };
export type Track = { clips: Clip[]; locked?: boolean; hidden?: boolean; muted?: boolean; attrs?: Record<string, string>; captions?: TrackCaptions };
/** `keyframes`: the film's @keyframes by name (its clips' own, Studio's: src/clip-motion.mjs).
 * `fxPresets`: E-11, the project's effect presets (a root field, not a clip's; saved in the head's meta). */
export type Film = { stage?: { w: number; h: number }; tracks: Track[]; keyframes?: Record<string, string>; fxPresets?: EffectPresets };
/** `value`: film.html as read, every clip named (a clip with no id takes its file's name, as the server and preview do). */
/** `filmMissing`: the folder is there but film.html is not (read as an empty film; see FolderEvent `film-missing`). */
/** `outer`: a compound clip's film is in that project (studio/server/parts.mjs), `folder` its own folder's name. */
export type ProjectFilm = { project: Project; folder: string; text: string; rev: string; value: Film | null; doc: Film | null; problems: string[]; filmMissing?: boolean; outer?: { id: string; name: string; folder: string } };
export type MediaFile = { path: string; kind: 'video' | 'image' | 'audio' | 'page' | 'other'; size: number; mtime: number; added?: number };
/** A project's editor settings (studio/server/project-settings.mjs). */
export type MotionBlur = { enabled: boolean; samples: number; shutter: number };
export type ProjectSettings = { fps?: number; trackNames?: { name: string; index: number; clips: string[] }[]; trackHeights?: { height: number; index: number; clips: string[] }[]; motionBlur?: MotionBlur };
export type Listing = { files: MediaFile[]; folders: string[]; pages: { path: string; size: number; mtime: number }[] };
export type Op =
  | { op: 'set'; clip: string; field: string; value?: unknown }
  | { op: 'move'; clip: string; at: number; track?: number; newTrack?: number; newTrackAttrs?: Track['attrs'] }
  | { op: 'insert'; clip?: Partial<Clip> & { src: string }; from?: string; at?: number; after?: string; track?: number | { insert: number }; newTrack?: number; newTrackAttrs?: Track['attrs']; link?: string | null }
  | { op: 'remove'; clip: string }
  | { op: 'split'; clip: string; at: number; time: [number, number]; restTime: [number, number] }
  | { op: 'split'; clip: string; left: Record<string, PropValue>; right: Record<string, PropValue>; rightId?: string }
  | { op: 'track'; track: number; field: 'locked' | 'hidden' | 'muted'; value: boolean }
  | { op: 'track-layout'; at: number; from: string[][]; to: string[][] }
  | { op: 'reorder'; from: number; to: number; clip?: string; below?: string; above?: string }
  /** a caption track put in at track `at`, known by its WebVTT file (SPEC §1 Captions); `uncaptions` takes one out */
  | { op: 'captions'; at: number; captions: { src: string; kind?: 'captions' | 'subtitles'; srclang?: string; label?: string } }
  | { op: 'uncaptions'; src: string }
  | { op: 'props'; edits: PropEdit[] }
  | { op: 'stage'; w: number; h: number }
  | { op: 'fields'; clip: string; fields: Record<string, unknown> }
  | { op: 'keyframes'; set: Record<string, string | null> }
  | { op: 'fxPresets'; presets: EffectPresets };

/** A value a clip's property takes (null removes it). */
export type PropValue = number | string | boolean | readonly number[] | readonly boolean[] | readonly { at: number; speed: number }[] | readonly { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[] | ClipTimeRemap | Record<string, unknown> | null;
/** One property of one clip, by the clip's id (see studio/server/ops.mjs). The fade's per-side `manual` is a boolean
 * pair, alongside the other props' values; it rides in the same `props` op as the fade it belongs to. */
export type PropEdit = { clip: string; prop: string; value: PropValue | [boolean, boolean] };

/** one of a project's canvases: the first is `main`; `nodes`, how many it has */
export interface CanvasBoard { id: string; name?: string; nodes: number }
/** one of the person's characters: its pictures by what they show */
export interface CanvasCharacter { id: string; name: string; about?: string; created: number; pictures: Array<{ role: 'face' | 'body' | 'expressions' | 'turnaround' | 'other'; url: string }> }
/** one thing a canvas made: in this project, or (`project`) another */
export interface CanvasMade { path: string; make: 'image' | 'video' | 'sfx' | 'music' | 'tts' | 'seed-audio'; prompt?: string; via?: string; model?: string; at: number; project?: string; projectName?: string }

/** The platforms an AI workflow card can run on: the one ComfyUI beside Studio, a mirror of it, or a cloud platform. */
export type AIPlatform = 'local-comfyui' | 'comfyui-mirror' | 'runninghub-cn' | 'runninghub-global';
/** Where a generation runs: a platform, or Studio's own API. */
export type AIChannel = AIPlatform | 'studio-api';
/** A batch of generations from one confirmation: `size` tasks, seeds derived from the first, a key each so none is submitted twice. */
export interface BatchSpec { size: number; seed: number; seedStep: number; keys: string[] }
/**
 * One generation of the AI page, as the server keeps it while it runs (studio/server/ai). `canceled` is the spelling
 * of the contract everywhere; a local run's own `cancelled` is translated to it. `progress` is only there while
 * sampling: null while loading or decoding (never a made-up 99%).
 */
export interface AITask {
  taskId: string;
  state: 'queued' | 'preparing' | 'running' | 'done' | 'failed' | 'canceled' | 'timeout';
  channel: AIChannel;
  workflowId: string;
  projectId: string;
  progress: number | null;
  stage: string | null;
  batch?: BatchSpec;
  /** project-relative paths, once the files are written and noted */
  resultPaths?: string[];
  error?: string;
  at: number;
  endedAt?: number;
}
/**
 * What one platform can do on this computer (studio/server/ai/engine.mjs `describe`): whether it is connected at
 * all, what it can make, and — when it cannot — why. The engine says so plainly; it never pretends.
 */
export interface AIPlatformStatus {
  platform: AIPlatform;
  name: string;
  connected: boolean;
  /** what it can make here: 'image' | 'video' (a platform that makes nothing has none) */
  kinds: string[];
  /** why it cannot run, when it cannot (empty when it can) */
  reason: string;
}
/** A model already on this computer that can stand in for one a workflow asks for. */
export interface LocalSimilar { path: string; name: string; size: number; reason: string }
/** What a workflow needs that this computer has not got (studio/server/ai/types.mjs). */
export interface DepReport {
  missingNodes: Array<{ name: string; source: 'workflow-meta' | 'builtin-map' | 'manager-index' | 'package-name'; repo?: string; cnrId?: string; alreadyInstalled?: boolean }>;
  missingModels: Array<{ fileName: string; url?: string; source: 'workflow-meta' | 'curated' | 'manifest'; localSimilar?: LocalSimilar }>;
  unsupportedApiNodes: string[];
  notice?: string;
  /** the same notice as a code, so the page can say it in its own language */
  noticeCode?: 'offline';
  indexStatus: { cachedAt: number | null; sources: string[] };
  /** where a model it cannot fetch is fetched by hand: the server's own answer, never a link written in a component */
  netdiskUrl?: string;
  /** the python packages the workflow says it needs: shown, never installed */
  requirements?: string[];
}
/** One step of putting right what a DepReport found; `pip-requirements` is only ever shown, never run. */
export type RepairStep =
  | { kind: 'install-node'; repo: string; name: string }
  | { kind: 'pip-requirements'; file: string }
  | { kind: 'bind-local-model'; from: string; to: string }
  | { kind: 'download-model'; url: string; dest: string; mirror: 'netdisk' | 'modelscope' | 'huggingface' }
  | { kind: 'restart-comfy' };
export interface RepairPlan { planId: string; steps: RepairStep[]; warnings: string[] }
/** How a step of a repair went: done by the server, left to the person, or failed. */
export interface RepairJobStep { kind: string; state: 'done' | 'needs-manual' | 'failed' | 'notice'; detail: string }
/** The repair as it goes: 'partial' means some steps are the person's to do (that is said, not hidden). */
export interface RepairJob { jobId: string; planId?: string; state: 'queued' | 'running' | 'done' | 'partial' | 'failed'; steps: RepairJobStep[]; error?: string; at?: number }
/** Where a clip can be cut by what is heard or seen in it (the detection is `src/detect-cuts.mjs`, read by the server's `ai/cuts.mjs`). */
export interface CutPreview {
  speech?: {startMs:number;endMs:number;text:string}[];
  taskId: string;
  mode: 'shots' | 'breaths' | 'beats' | 'bars';
  cuts: Array<{ at: number; source: 'scene' | 'silence' | 'beat' | 'bar'; confidence?: number }>;
  /** beats and bars: the tempo their spacing gives, 0 when there were too few beats to tell (shots and breaths: absent). */
  bpm?: number;
  /** The analysis stopped at the server's 600 s cap: a longer clip's later cuts are not in `cuts`. */
  truncated?: boolean;
  elapsedMs: number;
  engine: 'ffmpeg-native';
}
/** A prompt the person keeps (studio/server/prompts.mjs): theirs, not a project's. */
export interface PromptAsset { id: string; title?: string; content: string; tags: string[]; favorite: boolean; created: number; updated: number }

/** Seed-VC v2 的状态（studio/server/seedvc.mjs 的 GET /api/seedvc/status）：它的目录、运行/就绪/加载中与原因。 */
export interface SeedVcStatus {
  folder: string;
  configured: boolean;
  running: boolean;
  ready: boolean;
  loading: boolean;
  message: string;
  port: number;
  error?: string;
  license: string;
}

/** Breeze TTS 2 的状态（studio/server/breeze.mjs 的 GET /api/breeze/status）：它的目录、运行/就绪/加载中、进度与原因。 */
export interface BreezeStatus {
  folder: string;
  configured: boolean;
  running: boolean;
  ready: boolean;
  loading: boolean;
  progress: number | null;
  message: string;
  port: number;
  error?: string;
  license: string;
}
/** IndexTTS 2 的状态（studio/server/indextts.mjs 的 GET /api/local-indextts/status）：目录、运行/就绪、端口与原因。 */
export interface IndexTtsStatus {
  folder: string;
  configured: boolean;
  running: boolean;
  ready: boolean;
  loading: boolean;
  progress: number | null;
  message: string;
  port: number;
  error?: string;
  license: string;
}
/** ACE Music V1 Flash 的状态（studio/server/ace-music.mjs 的 GET /api/ace-music/status）：目录、运行/就绪、就绪阶段、端口与原因。 */
export interface AceMusicStatus {
  folder: string;
  configured: boolean;
  running: boolean;
  ready: boolean;
  loading: boolean;
  progress: number | null;
  message: string;
  port: number;
  /** ready | warming | failed | cold | unknown */
  readiness: string;
  error?: string;
  license: string;
}
/** 一首歌的反查结果（studio/server/ace-music.mjs 的 GET /api/ace-music/song，按落地文件名匹配）：编号、是否自带
 * 乐谱、时长与生成时间。`caption` 是原歌自己的描述，服务的会话还答得上来时顺手带回（record 不存它）——复刻的
 * 「新编曲风格」要预填它。 */
export interface AceSongInfo {
  id: string;
  hasScore: boolean;
  duration: number | null;
  at: string;
  seed: number | null;
  caption?: string;
}
/** MOSS-Image 的 ComfyUI 服务（studio/server/moss.mjs）：在哪、有没有起来、三个权重在不在。 */
export interface MossStatus {
  folder: string;
  configured: boolean;
  running: boolean;
  ready: boolean;
  loading: boolean;
  progress: number | null;
  message: string;
  port: number;
  license: string;
  weights: { dit: boolean; clip: boolean; vae: boolean };
  weightsRoot: string;
  missing?: string[];
  error?: string;
  /** 热加载与空闲释放：跑着几个任务、有没有排队中的释放、是否保持模型、空闲多久后释放 */
  idle: { activeRuns: number; pendingRelease: boolean; keepWarm: boolean; idleReleaseMs: number };
  /** 「为其他程序预留显存」此刻由谁定：外部环境变量 / 设置页开关 / 都没开（服务端 vramReserve()） */
  vramReserve?: { source: 'env' | 'pref' | 'off'; gb: number | null; envRaw: string | null; pref: boolean; envValid: boolean };
  /** 这个端口的引擎是不是本 Studio 起的：不是的话，显存预留设置管不到它（服务端 own.child） */
  engineOurs?: boolean;
  /** ComfyUI 运行时：这台电脑上有没有、装到哪、这一版钉的是哪个包（src/local-image-runtime.mjs） */
  runtime: { installed: boolean; target: string; version: string; bytes: number };
}
/**
 * Tela 引擎（settings → 本机服务）：H3 视频那一支的 C++/CUDA 实现，每个任务一个进程。
 * 没有「运行中」这回事，`ready` 就是「点下去能出片」。
 */
export interface TelaStatus {
  installed: boolean;
  folder: string;
  bin: string;
  models: string;
  version: string;
  ready: boolean;
  /** 缺哪几个文件（folder/file/name/bytes），齐全时为空 */
  missing: Array<{ file: string; folder: string; name: string; bytes: number }>;
  /** 已在盘上的权重字节数（不是全量） */
  bytes: number;
  /** 显卡租约此刻在谁手里：'' | 'comfy' | 'ace' | 'tela' */
  lease?: { holder: string; mode: string; bound: Record<string, boolean> };
  /** 实际参与 Tela 权重合并查找的全部候选目录（按优先级） */
  modelDirs?: string[];
  /** 各基座权重（DiT + 共享编码器/VAE）是否就绪 */
  bases?: { fl2va: boolean; ref2va: boolean };
  /** 编译内核与当前显卡架构不匹配时的说明（如 sm_75 的 bin 跑在 30 系 sm_86 上） */
  gpuIssue?: string | null;
}

/** 扫描命中的一个 Tela 安装。`weights`/`of` 是五个基础权重里齐了几个；`bases` 是这套权重撑得起的基座。 */
export interface TelaScanHit {
  folder: string;
  hasModels: boolean;
  weights: number;
  of: number;
  bases: string[];
}

/** 「扫描」的答复：扫了哪个根、找到几个、遍历了多少目录（到了上限 `truncated` 就是没扫完）。 */
export interface TelaScanResult {
  root: string;
  found: TelaScanHit[];
  visited: number;
  truncated: boolean;
}

/** 能扫的四个引擎。扫描是同一件事，命中判据各不相同（后端 engine-scan.mjs 一张表）。 */
export type EngineScanKind = 'tela' | 'ace' | 'voicelab' | 'indextts';

/** 一个候选目录。只有 Tela 带权重清单，另外三个引擎认一个目录就够。 */
export interface EngineScanHit {
  folder: string;
  hasModels?: boolean;
  weights?: number;
  of?: number;
  bases?: string[];
}

export interface EngineScanResult {
  kind: EngineScanKind;
  root: string;
  found: EngineScanHit[];
  visited: number;
  truncated: boolean;
}

/** 一次出图走到哪：阶段、采样百分比（只有采样阶段有）、以及冷/热标识。 */
export interface MossRun {
  state: 'queued' | 'loading' | 'sampling' | 'decoding' | 'saving' | 'done' | 'failed' | 'cancelled' | 'timeout';
  /** 旧字段，等同 percent；保留给已有调用方 */
  pct: number | null;
  /** 采样百分比；加载/解码阶段为 null（进度条应显示不确定状态，不要伪造 99%） */
  percent: number | null;
  stage: string | null;
  message?: string;
  cold?: boolean;
  timings?: Record<string, number>;
  at?: number;
}
/** 最近几次生成的分阶段耗时：冷/热各一条，以及空闲释放的当前状态。 */
export interface MossMetrics {
  runs: Array<{
    taskId: string; promptId: string; size: { width: number; height: number }; steps: number; cold: boolean;
    state: string; timings: Record<string, number>; endedAt: number;
    durations: {
      startupMs: number | null; waitMs: number | null; samplingMs: number | null; decodeMs: number | null; totalMs: number | null;
      /** 权重搬进显存的那一段（进程冷启动 ≠ 权重冷启动）；服务端还没给时为 null */
      modelLoadMs?: number | null;
    };
    /** 出图还是视频（服务端给；还没有这一版时按出图算） */
    kind?: string;
    /** 画质档位：出图 low..max、视频 speed|quality；没有就是空串（不是缺字段） */
    tier?: string;
    /** 这一次的种子：同一个种子 + 同一条提示词，本机引擎给同一份（命中缓存）；缓存没命中不承诺字节一致 */
    seed?: number | string | null;
    /** 这一次的提示词（没有这一版时为 null） */
    prompt?: string | null;
    /** 这次是不是新起了一个 ComfyUI 进程 */
    processCold?: boolean;
    /** 这次是不是要把权重搬进显存 */
    modelCold?: boolean;
    /** 命中缓存：没有重新生成 */
    cacheHit?: boolean;
  }>;
  idle: { activeRuns: number; pendingRelease: boolean; keepWarm: boolean; idleReleaseMs: number };
  cold: MossMetrics['runs'][number] | null;
  warm: MossMetrics['runs'][number] | null;
}
/** ComfyUI 运行时的安装任务：下载 → 校验 → 解压 → 完成，字节与百分比随任务走。 */
export interface MossRuntimeJob {
  phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'failed' | 'cancelled';
  got: number;
  total: number;
  pct: number;
  message?: string;
  folder?: string;
}
/** 运行时的安装状态：装到哪个文件夹、本会话的任务（没点过就是 null）、钉死的安装包、以及下载线路。 */
export interface MossRuntimeState {
  job: MossRuntimeJob | null;
  target: string;
  installed: boolean;
  folder?: string;
  expected: { version: string; file: string; bytes: number; sha256: string };
  /** 下载线路，按顺序逐条试（国内优先；设置页把这份清单显示出来） */
  sources: { id: string; label: string }[];
}
/** 运行时里的一个 Python 加速依赖：装没装、什么版本、能用的后端。 */
export interface MossDep {
  id: string;
  spec: string;
  label: string;
  why: string;
  bytes: number;
  installed: boolean;
  version: string | null;
  providers: string[];
}
/** 依赖安装任务：正在试第几条线路、最后一行输出。 */
export interface MossDepsJob {
  state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  dep: string;
  attempt: number;
  attempts: number;
  mirror: string;
  line: string;
  message?: string;
}
/** 依赖现状：哪个解释器、每个包装没装、线路表、随包 wheel、以及本会话的安装任务。 */
export interface MossDepsState {
  python: string;
  pythonOk: boolean;
  deps: MossDep[];
  mirrors: { id: string; label: string }[];
  wheels: { dir: string; count: number; bytes: number };
  job: MossDepsJob | null;
}
/** 一个权重文件的下载：已下字节、百分比、状态（running / verifying / done / failed / cancelled）。 */
export interface MossDownloadJob {
  key: string;
  file: string;
  got: number;
  total: number;
  pct: number;
  state: 'running' | 'verifying' | 'done' | 'failed' | 'cancelled';
  error?: string;
}
/** 一个可用的 Breeze 音色：内置的配音设计（instruction 说它的音色）、VoiceLab 里已存的预设（preset），
    或本机音色库里用 Breeze 复刻的音色（voice，生成时直接拿它的样本做零样本克隆）。 */
export interface BreezeVoice { id: string; name: string; lang: 'zh' | 'en' | 'clone'; kind: 'design' | 'preset' | 'voice'; instruction?: string }

/** 一个模型权重的下载（AI 音频分离）：进度 0..100 与它的状态（running / done / failed / cancelled）。 */
export interface SeparationDownload { pct: number; state: string; error?: string }
/** AI 音频分离（studio/server/separation.mjs）的一个模型：大小、许可证、装没装、在下载的进度。 */
export interface SeparationModel { id: string; name: string; license: string; bytes: number; installed: boolean; default: boolean; download: SeparationDownload | null }
/** 分离出来的一轨：`rel` 是它在这个工程内的相对路径，`duration` 是它的秒数。 */
export interface SeparationStem { key: string; rel: string; duration: number }
/** 一次分离任务：阶段、进度，以及分好的几轨（done 时）。 */
export interface SeparationTask {
  taskId: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  phase: 'decode' | 'infer' | 'mux' | 'done' | 'error';
  progress: number;
  message?: string;
  stems?: SeparationStem[];
  error?: string;
}

export type TrackingResult = { keys: Array<{ t: number; v: [number, number] }>; path: Array<{ t: number; v: [number, number] }>; lowConfidence: number; width: number; height: number };
export type TrackingProgress = { phase: 'idle' | 'analyse'; pct: number };

/** 声音转化的五档与它们各自要的数（studio/server/voice-transform.mjs）：面板照它画，不自己写死。 */
export interface VoiceTransformOptions {
  abilities: string[];
  /** 移调的半音范围（一个八度） */
  semitoneMin: number;
  semitoneMax: number;
  /** 实测误差在 0.3% 以内的半音范围（面板在这一段里说「准」） */
  semitonePrecise: number;
  /** 统一响度的默认目标（dB RMS） */
  defaultTargetDb: number;
  /** 降噪的三档强度（dB） */
  denoiseLevels: number[];
  /** 换音色 will be done by this engine: Breeze TTS 2 when this computer has VoiceLab, else null (the local ones). */
  cloneEngine: { id: string; name: string; license: string; licenseCode: string } | null;
}
/** 本机音色库里可以拿来念台词的音色：它的样本文件就是目标音色。 */
export interface VoiceTransformVoice { id: string; name: string; seconds: number | null; engine: string | null }
/** 声音转化的结果：做出了一个文件（kind 'file'），或量出了一个该加的增益（kind 'gain'）。 */
export type VoiceTransformResult =
  | { kind: 'file'; rel: string; duration: number }
  | { kind: 'gain'; gainDb: number; rmsDb: number; peakDb: number | null; targetDb: number };
/**
 * 工程级的一条声音转化预设：一种做法加上它要的数（studio/server/voice-transform.mjs 的 presets）。
 * 台词不是配方，所以预设里没有台词。
 */
export interface VoiceTransformPreset {
  id: string;
  name: string;
  /** 五档之一：isolate / pitch / loudness / denoise / voice */
  ability: string;
  params: Record<string, unknown>;
}
/** 一次声音转化任务：阶段、进度；done 时带着结果，error 时带着原因和它的码。 */
export interface VoiceTransformTask {
  taskId: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  phase: string;
  progress: number;
  message?: string;
  /** 第一个结果（只做一段时就是它那一条） */
  result?: VoiceTransformResult;
  /** 一次做多条时，每个目标一条（顺序与请求里的 targets 一样） */
  results?: VoiceTransformResult[];
  error?: string;
  errorCode?: string;
}

/** 「AI 音效」：一段画面送去做同步音效（studio/server/sfx-video.mjs）的答复。
 *  成功是路径与时长；失败是一个码（缺密钥 / 太长 / 正在做同一段…）与一句给人看的话。 */
export type SfxVideoAnswer =
  | { ok: true; requestId: string; path: string; dur: number; model: string; seconds: number; reused?: boolean }
  | { ok: false; code: string; error: string; requestId?: string };

/** 「查询已有结果」：一次请求做到哪一步了（只读记录，永远不触发云端调用）。 */
export type SfxVideoStatus =
  | { ok: true; requestId: string; status: 'running' | 'done' | 'failed' | 'cancelled' | 'unknown'; answer?: { path: string; dur: number; model: string; seconds: number } }
  | { ok: false; code: string; error: string };

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>) {
    super(message);
  }
  /* The server often says what to do next, in its own words, in the same reply (`body.action`): "选 ACE-Music-V1-Flash
     这一层文件夹。" The message alone carries only the first half, so a refusal that has a next step must be able to
     say both. Undefined when the server did not send one. */
  get action(): string | undefined {
    const said = this.body?.action;
    return typeof said === 'string' && said.trim() ? said : undefined;
  }
}

/** Writes on their way (edits, renames…): a reload for a new Studio waits for them (studioVersion). */
let writing = 0;

/** The query of the AI catalog's own endpoints: the media to filter by and the project it is about (方案一 组 A).
 *  The project is asked for by name so the server does not have to guess which project is open. */
function aiQuery(ask: { media?: string; projectId?: string }): string {
  const query = new URLSearchParams();
  if (ask.media) query.set('media', ask.media);
  if (ask.projectId) query.set('projectId', ask.projectId);
  const text = query.toString();
  return text ? `?${text}` : '';
}

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const write = (rest.method ?? 'GET') !== 'GET';
  if (write) writing += 1;
  try {
    const res = await fetch(`/api/${path}`, {
      ...rest,
      headers: json === undefined ? rest.headers : { 'content-type': 'application/json', ...rest.headers },
      body: json === undefined ? rest.body : JSON.stringify(json),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) markLocked();
    if (!res.ok) throw new ApiError(String(body.error ?? `Studio answered ${res.status}`), res.status, body);
    return body as T;
  } finally {
    if (write) writing -= 1;
  }
}

const p = (id: string) => `projects/${encodeURIComponent(id)}`;

/** Studio's own preferences, the same for every project (studio/server/prefs.mjs). */
export interface StudioPrefs {
  proxies: { on: boolean; height: 540 | 720 | 1080 };
  seenVersion: string | null;
  projectsFolder: string | null;
  /** the keyboard shortcuts: the scheme in use and the custom ones (lib/keymap `KeyPrefs`, checked there) */
  keys?: unknown;
  /** whether open projects save versions on their own (studio/server/auto-versions.mjs) */
  autoVersions?: boolean;
  /** the library drawer's categories as arranged in Settings › Advanced (lib/library-categories), null: OpenFilm's */
  libraryCategories?: { order: string[]; off: string[] } | null;
  /** MOSS-Image 的 ComfyUI 是否在两次生成之间保持模型热加载（studio/server/prefs.mjs） */
  mossKeepWarm?: boolean;
  /** 启动 Studio 时预热 ComfyUI（默认 true，显式 false 才不预热） */
  mossWarmOnLaunch?: boolean;
  /** 空闲到点后留着 ComfyUI 进程只卸模型（true）还是连进程一起停（false，默认） */
  mossStayLaunched?: boolean;
  /** 可选：用户指定的 Tela 权重目录（如 C:\AI\tela-models）；null 表示自动查找 */
  telaModelsDir?: string | null;
  /** 可选：Bloodshot 渲染运行时目录（影厅 films/ + DLL win/bin）；null 表示自动找（库根 → 随包） */
  bloodshotDir?: string | null;
  libraryRoot?: string | null;
  modelRoot?: string | null;
  modelFolders?: string[];
  /** 空闲多久后卸载模型、释放显存（毫秒；0 = 从不） */
  mossIdleReleaseMs?: number;
  /** 一次生成做完后怎么还显存（studio/server/gpu-lease.mjs）：always 立刻卸载 / idle 空闲到 mossIdleReleaseMs 再卸 / never 一直留着 */
  releaseAfterJob?: 'always' | 'idle' | 'never';
  /** 为其他程序预留显存（目标 2.5 GB）：设置页的开关，下一次启动内置引擎时生效；旧配置没有这一项＝关 */
  reserveVram?: boolean;
  /** 性能档位：auto 按硬件自适应；speed/balanced/quality/custom（src/perf-profile.mjs） */
  perfMode?: 'auto' | 'speed' | 'balanced' | 'quality' | 'custom';
  /** custom 档位的手动参数（宽高/步数/cfg/CPU 线程/显存模式等） */
  perfManual?: Record<string, number | boolean | string> | null;
  /** 性能预算偏紧时是否允许预览自动降级（代理 540p + 1/2 分辨率；src/preview-budget.mjs）；默认 true */
  previewAutoDegrade?: boolean;
  /** ACE Music 语言模型的量化位宽：8 = INT8（默认，音质优先），4 = INT4（更快，音质略降）；下一次「准备模型」加载时生效 */
  aceBits?: 4 | 8;
  /** the AI page's own state, the same for every project: whether it is open, and the page it was left on */
  aiWorkspace?: { open: boolean; lastPage?: string } | null;
  /** the AI page's settings: the netdisk link for models it cannot fetch, the thumbnail cache's size, the node index sources (empty: offline, only what is installed here) */
  ai?: { netdiskUrl?: string; thumbnailCache?: { maxEntries?: number }; workflowIndexSources?: string[] } | null;
    /** which skill writes a better prompt for each kind of media: 'auto', 'default', or a skill's uid — only the kinds one was set for (the server answers with the keys that are there) */
  optimizeSkill?: Partial<Record<'image' | 'music' | 'video', 'auto' | 'default' | string>> | null;
}

/** 这台电脑的硬件与推荐运行参数（studio/server/performance.mjs，src/hardware-probe.mjs + perf-profile.mjs）。 */
export interface PerformanceReport {
  tasks?: {active:string[];queued:string[]};
  hardware: {
    gpu: { vendor: string; name: string; totalVramGb: number | null; freeVramGb: number | null } | null;
    backend: string;
    backends: string[];
    cpu: { physicalCores: number | null; logicalCores: number | null };
    ram: { totalMb: number | null; freeMb: number | null };
    modelDisk: { path: string; totalGb: number | null; freeGb: number | null; type: string };
    unknown: string[];
    probedAt: number;
    fingerprint: string;
  };
  profile: {
    mode: string;
    image: { width: number; height: number; steps: number; cfg: number; hotKeep: number; idleReleaseMs: number };
    vramMode: string;
    cpuWorkers: number;
    ramCacheMb: number;
    hardwareVideo: boolean;
    lowMemory: boolean;
    reasons: Array<{ key: string; text: string }>;
  };
  tier: { key: string; cap: number; auto: number; steps: number } | null;
  modes: Array<{ id: string; preset: unknown }>;
  /** 预览的性能预算（src/preview-budget.mjs）：预算紧时预览降级，导出不受影响 */
  preview?: {
    budget: { vramGb: number | null; ramMb: number | null };
    overBudget: boolean;
    auto: boolean;
    degraded: boolean;
    reasons: Array<{ key: string; text: string }>;
    plan: { proxiesHeight: number; previewResolution: number } | null;
  } | null;
  probeAt: number;
  cached: boolean;
}
/** Where the projects library is (src/locations.mjs): the folder, its default, whether the person chose it, the free space on its disk, how many projects are in it. */
export interface StudioLocation { path: string; default: string; chosen: boolean; free: number | null; count: number }
export interface StudioLocations { projects: StudioLocation }
/** 混音链校验里的一个问题：位置与说明（合法值已回落到默认）。 */
export type MixProblem = { path: string; text: string };
/** 示波器请求：哪一帧、多大、按哪种色彩空间与 range 解读，以及片段的 CSS 调色。 */
export type ScopeAsk = {
  path: string;
  ms?: number;
  width?: number;
  colorSpace?: 'rec709' | 'hlg' | 'pq';
  inputRange?: 'full' | 'video';
  playing?: boolean;
  style?: string | null;
};
/** 一帧的示波器数据：计数数组按小端 base64 传，界面解码后直接画。 */
export type ScopeReport = {
  width: number;
  height: number;
  step: number;
  rowStep: number;
  sampled: number;
  columns: number;
  colorSpace: 'rec709' | 'hlg' | 'pq';
  inputRange: 'full' | 'video';
  reference: 'rec709';
  applied: string[];
  skipped: string[];
  elapsedMs: number;
  cached?: boolean;
  waveform: { bins: number; columns: number; data: string };
  rgbParade: { bins: number; columns: number; r: string; g: string; b: string };
  vectorscope: { size: number; data: string };
  histogram: { r: string; g: string; b: string; luma: string };
};
/** Said on the window when they change, for what plays by them (the preview's proxies). */
export const PREFS_EVENT = 'openfilm:prefs';
/** Said on the window when the library moved, for the Projects list. */
export const LIBRARY_EVENT = 'openfilm:library';

/** A problem as Studio keeps it (src/problems.mjs): when, what it was about, what it said. */
export interface StudioProblem {
  t: string;
  area: string;
  what: string;
  agent?: string;
  step?: string;
}

/**
 * `/api/get` answers with what the provider said while it worked, one line each, and then its receipt as JSON
 * (studio/server/get.mjs): take the receipt, which starts at the `{` of the last line block.
 * @param text what `api.make` gave back
 */
export function receiptOf(text: string): Record<string, unknown> {
  const at = text.lastIndexOf('\n{');
  const json = at >= 0 ? text.slice(at + 1) : text.trim().startsWith('{') ? text.trim() : '';
  if (!json) throw new Error(text.trim().slice(0, 200) || 'the provider said nothing');
  return JSON.parse(json) as Record<string, unknown>;
}

/** 3D 建模（studio/server/model3d.mjs）：两个任务、进度、产物与引擎状态。 */
export type Model3DTaskKind = 'image2mesh' | 'autorig';
export interface Model3DTaskOutput { file: string; kind: 'glb' | 'fbx'; bytes: number }
export interface Model3DTaskState {
  id: string;
  kind: Model3DTaskKind;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  stage: string;
  percent: number;
  startedAt: number;
  endedAt?: number;
  error?: string;
  errorCode?: string;
  detail?: string;
  outputs?: Model3DTaskOutput[];
}
export interface Model3DEngineStatus { engine: 'ready' | 'offline'; starting: boolean; port: number; folder: string }

/** 程序化影片（studio/server/bloodshot.mjs）：预编译的片、每片自己的参数、一次渲染的进度。 */
export interface BloodFilm { id: string; name: string; bytes: number }
/** 影片自己声明的参数（`--params` 的一行）：画质面板的滑块就是它。 */
export interface BloodFilmParam {
  name: string;
  kind: string;
  value: number;
  default: number;
  min: number;
  max: number;
  unit: string;
  durationMs: number | null;
  help: string;
}
export interface BloodRenderProgress { frame: number; total: number; percent: number; fps: number; elapsedMs: number }
/** 生成器记录（工程的 `assets/blood/generators.json`）：这次渲染的模板与参数，和产物一起记着。
    片段本身是普通视频片段，所以重开工程选中它还能把参数调回来重渲（film.html 的字段一个没加）。 */
export interface BloodGeneratorRecord {
  path: string;
  film: string;
  quality: string;
  size?: string;
  fps?: number;
  params?: Record<string, number>;
  ms?: number;
  at?: string;
  verifySkipped?: boolean;
}

export const api = {
  /** this Studio's version and the latest openfilm on npm; `check`: ask npm now */
  version: (check = false) => call<StudioVersion>(`version${check ? '?check=1' : ''}`),
  /** the newest openfilm, run in the background (`openfilm update`): Studio starts again on it; refused (ApiError, `body.code`) while busy */
  update: () => call<{ update: NonNullable<StudioVersion['update']> }>('update', { method: 'POST', json: {} }),
  /** `openfilm doctor`, run by this Studio: the report to paste into an issue (src/doctor.mjs) */
  doctor: () => call<{ ok: boolean; text: string }>('doctor'),
  /** what went wrong in the last two weeks, newest first (src/problems.mjs) */
  problems: () => call<{ problems: StudioProblem[] }>('diagnostics/problems').then((r) => r.problems),
  /** the diagnostic file (server/diagnostics.mjs): `report` and the rest, zipped into the exports folder and shown there */
  exportDiagnostics: (report: string, conversations: boolean) => call<{ path: string; files: string[]; conversations: boolean }>('diagnostics/export', { method: 'POST', json: { report, conversations } }),
  /** Breeze TTS 2（本机 VoiceLab 侧车，server/breeze.mjs）：它在哪、是否运行/就绪、加载到哪 */
  breezeStatus: () => call<BreezeStatus>('breeze/status'),
  /** VoiceLab 的目录（后端早就有 PUT breeze/folder，只是界面一直没给入口） */
  breezeSetFolder: (path: string) => call<BreezeStatus>('breeze/folder', { method: 'PUT', json: { path } }),
  /** 它能用的音色：内置的配音设计，加上 VoiceLab 里已存的预设（它没启动时只有内置的） */
  breezeVoices: () => call<{ voices: BreezeVoice[]; license: string }>('breeze/voices').then((r) => r.voices),
  /** 启动它（服务没起就起，等模型加载，最多 180 秒） */
  breezeStart: () => call<BreezeStatus & { ok: true }>('breeze/start', { method: 'POST', json: {} }),
  /** 停掉 Studio 自己启动的那一个（别人启动的不动） */
  breezeStop: () => call<{ ok: true; stopped: boolean; status: BreezeStatus }>('breeze/stop', { method: 'POST', json: {} }),
  /** Seed-VC v2（本机变声服务，server/seedvc.mjs）：它在哪、是否运行/就绪 */
  seedvcStatus: () => call<SeedVcStatus>('seedvc/status'),
  /** Seed-VC 的目录（换一台机器、换一个盘时用） */
  seedvcSetFolder: (path: string) => call<SeedVcStatus>('seedvc/folder', { method: 'PUT', json: { path } }),
  /** 启动它（服务没起就起，等模型加载） */
  seedvcStart: () => call<SeedVcStatus & { ok: true }>('seedvc/start', { method: 'POST', json: {} }),
  /** 停掉 Studio 自己启动的那一个（别人启动的不动） */
  seedvcStop: () => call<{ ok: true; stopped: boolean; status: SeedVcStatus }>('seedvc/stop', { method: 'POST', json: {} }),
  /** IndexTTS 2（本机服务，server/indextts.mjs）：它在哪、是否运行/就绪 */
  indexttsStatus: () => call<IndexTtsStatus>('local-indextts/status'),
  /** 启动它（服务没起就起，等它回应，最多 180 秒） */
  indexttsStart: () => call<IndexTtsStatus & { ok: true }>('local-indextts/start', { method: 'POST', json: {} }),
  /** 用它自己的 stop_server.bat 停止（只杀它自己的 server.py） */
  indexttsStop: () => call<{ ok: true; stopped: boolean; status: IndexTtsStatus }>('local-indextts/stop', { method: 'POST', json: {} }),
  /** 指定它的目录（校验 server.py 与 start_server.bat） */
  indexttsSetFolder: (path: string) => call<IndexTtsStatus>('local-indextts/folder', { method: 'PUT', json: { path } }),
  /** ACE Music V1 Flash（本机服务，server/ace-music.mjs）：它在哪、是否运行/就绪、端口 */
  /** 此刻机器上正在出图/出歌/转写（预览据此让出像素；空数组就是闲） */
  localModelsBusy: () => call<{ active: { taskId: string; phase: string; pct: number }[] }>('local-models/busy'),
  /** 一键卸载全部空闲引擎、把显存还回去（在跑任务的引擎返回 busy，不强杀）；回执含各引擎与账本空闲显存 */
  releaseAllVram: () => call<{
    holder: string;
    engines: { engine: string; released: boolean; reason: string | null }[];
    snapshot: { totalVramMb: number; usedVramMb: number; warmVramMb: number; freeVramMb: number } | null;
  }>('local-models/release-all', { method: 'POST', json: {} }),
  aceMusicStatus: () => call<AceMusicStatus>('ace-music/status'),
  /* 提前热：冷着且卡空着就后台起（action='start'，不等它）；已在跑/刚热过则 action='none' 并给出 reason */
  aceMusicPrepare: () => call<{ accepted: boolean; action?: 'wake' | 'start' | 'none'; reason?: string }>('ace-music/prepare', { method: 'POST', json: {} }),
  /** 启动它（服务没起就起，等 readiness=ready，最长 20 分钟：首次要联网自举约 2.2 GB） */
  aceMusicStart: () => call<AceMusicStatus & { ok: true }>('ace-music/start', { method: 'POST', json: {} }),
  /** 停掉 Studio 自己启动的那一个（走它的 /api/shutdown；别人启动的不动） */
  aceMusicStop: () => call<{ ok: true; stopped: boolean; status: AceMusicStatus }>('ace-music/stop', { method: 'POST', json: {} }),
  /** 指定它的目录（校验 acemusic-windows-amd64\acemusic.exe 与 models） */
  aceMusicSetFolder: (path: string) => call<AceMusicStatus>('ace-music/folder', { method: 'PUT', json: { path } }),
  /** 预热模型：服务没起就起，冷着的就唤醒，等到 ready 才回答（本机实测冷启约 90 s、INT8+nanovllm 之后；不等它也能生成） */
  aceMusicWake: () => call<{ ok: boolean; readiness: string; ms: number }>('ace-music/wake', { method: 'POST', json: {} }),
  /** SheetSage2（复刻无谱歌的转谱器）：装了没有、装在哪、用哪块卡 */
  aceMusicCoverStatus: () => call<{ ready: boolean; folder: string; device: string; error?: string }>('ace-music/cover'),
  /** 指定 SheetSage2 的目录（服务端校验 SheetSage2/、MERT-v2-FullSong/、.venv/）并记住；权重不内置分发（CC BY-NC 4.0 非商用，用户自备） */
  aceMusicCoverSetup: (folder: string) => call<{ ready: boolean; folder: string; device: string; error?: string }>('ace-music/cover', { method: 'PUT', json: { folder } }),
  /** 按落地路径反查一首歌的 ACE 编号（复刻/续写的源歌选择器用）：null 是「这首歌没有编号」，不是错误 */
  aceMusicSong: (path: string) => call<AceSongInfo | null>(`ace-music/song?path=${encodeURIComponent(path)}`),
  /** MOSS-Image 的 ComfyUI（studio/server/moss.mjs）：状态、启动、停止、指定 ComfyUI 与权重文件夹 */
  mossStatus: () => call<MossStatus>('local-image/status'),
  mossStart: () => call<MossStatus & { ok: true }>('local-image/start', { method: 'POST', json: {} }),
  mossStop: () => call<{ ok: true; stopped: boolean; external?: boolean; status: MossStatus }>('local-image/stop', { method: 'POST', json: {} }),
  mossFolder: (path: string) => call<MossStatus>('local-image/folder', { method: 'PUT', json: { path } }),
  mossWeights: (path: string) => call<MossStatus>('local-image/weights', { method: 'PUT', json: { path } }),
  /** 换 ComfyUI 的端口：写进偏好，自己起的 ComfyUI 会重启 */
  mossPort: (port: number) => call<{ port: number; restarted: boolean; status: MossStatus }>('local-image/port', { method: 'PUT', json: { port } }),
  mossRun: (taskId: string) => call<MossRun>(`local-image/runs/${encodeURIComponent(taskId)}`),
  /** 冷/热分阶段耗时与空闲释放状态（studio/server/moss.mjs 的 mossMetrics） */
  mossMetrics: () => call<MossMetrics>('local-image/metrics'),
  /** 立即卸载模型、把显存还回去（不动用户自己启动的 ComfyUI 进程） */
  mossRelease: () => call<{ ok: boolean; released: boolean; reason?: string; status: MossStatus }>('local-image/release', { method: 'POST', json: {} }),
  /** Tela 引擎（studio/server/tela.mjs）：H3 视频那一支，每个任务一个进程，所以只有状态与目录 */
  telaStatus: () => call<TelaStatus>('local-tela/status'),
  telaFolder: (path: string) => call<TelaStatus>('local-tela/folder', { method: 'PUT', json: { path } }),
  /** 扫一个根目录找所有 Tela 安装（后端限深度 3、6000 个目录；整盘在机械盘上约 2 秒起，SSD 更快） */
  telaScan: (root: string) => call<TelaScanResult>('local-tela/scan', { method: 'POST', json: { root } }),
  /** 扫描一个根目录，找某个引擎装在哪（四个引擎共用，只读；采用哪个由各引擎自己的接口写 prefs） */
  engineScan: (kind: EngineScanKind, root: string) =>
    call<EngineScanResult>('local-engines/scan', { method: 'POST', json: { kind, root } }),
  /** 跑一次 `tela doctor`：会加载 CUDA、要几秒，所以不进 status，只在点的时候问 */
  telaDoctor: () => call<{ ok: true; doctor: string; status: TelaStatus }>('local-tela/doctor', { method: 'POST', json: {} }),
  /** 收掉还挂着的 tela.exe（取消之后没跟着退的残留） */
  telaStop: () => call<{ released: boolean; killed: number; reason?: string; status: TelaStatus }>('local-tela/stop', { method: 'POST', json: {} }),
  /** 3D 建模：ComfyUI 是否在跑、启动它（不等启动完，页面轮询状态） */
  model3dStatus: () => call<Model3DEngineStatus>('model3d/status'),
  model3dStart: () => call<Model3DEngineStatus>('model3d/start', { method: 'POST', json: {} }),
  /** 上传原图到 ComfyUI 的 input/uploads（原始字节；不经过 JSON） */
  model3dUploadImage: (file: File) => call<{ id: string; upload: string; name: string; width: number; height: number }>('model3d/upload', {
    method: 'POST', body: file,
    headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
  }),
  /** 本地上传的 GLB 先放进项目的 assets/3d/uploads，绑骨时再从那里取 */
  model3dUploadMesh: (projectId: string, file: File) => call<{ path: string; name: string }>(`model3d/mesh?projectId=${encodeURIComponent(projectId)}`, {
    method: 'POST', body: file,
    headers: { 'content-type': 'model/gltf-binary', 'x-file-name': encodeURIComponent(file.name) },
  }),
  model3dImage2Mesh: (body: { projectId: string; taskId: string; upload: string; workflow: string; workflowName: string; params: { faces: number; texture: number; removeBg: boolean } }) =>
    call<Model3DTaskState>('model3d/image2mesh', { method: 'POST', json: body }),
  model3dAutoRig: (body: { projectId: string; source: { kind: 'fromMesh'; taskId: string } | { kind: 'local'; path: string }; mode: 'human' | 'generic'; workflow: string; workflowName: string }) =>
    call<Model3DTaskState>('model3d/autorig', { method: 'POST', json: body }),
  model3dTask: (id: string) => call<Model3DTaskState>(`model3d/tasks/${encodeURIComponent(id)}`),
  model3dCancelTask: (id: string) => call<Model3DTaskState>(`model3d/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST', json: {} }),
  /** 产物的地址：model-viewer 与下载都用它（同源 cookie 自动带上） */
  model3dAssetUrl: (projectId: string, target: { taskId: string; file: string } | { path: string }, download = false) => {
    const query = new URLSearchParams({ projectId });
    if ('taskId' in target) { query.set('taskId', target.taskId); query.set('file', target.file); }
    else query.set('path', target.path);
    if (download) query.set('download', '1');
    return `/api/model3d/asset?${query.toString()}`;
  },
  /** 程序化影片（studio/server/bloodshot.mjs）：预编译的片有哪些、每片的参数、渲一次、进度、取消。
      同一时刻只跑一个（GPU 独占），所以进度与取消没有 id，靠 `tag` 认出自己那一次。 */
  bloodshotFilms: () => call<{ ready: boolean; root: string; films: BloodFilm[] }>('bloodshot/films'),
  bloodshotParams: (id: string) => call<{ id: string; params: BloodFilmParam[] }>(`bloodshot/params/${encodeURIComponent(id)}`),
  bloodshotState: () => call<{ running: boolean; tag?: string; film?: string; out?: string; progress?: BloodRenderProgress | null; startedAt?: number }>('bloodshot/state'),
  bloodshotCancel: () => call<{ cancelled: boolean }>('bloodshot/cancel', { method: 'POST', json: {} }),
  /** 渲一次：给了 `projectId` 就落进它的 assets/blood/，回来的 `path` 是工程相对路径。
      参数面板给的是 `params`（名字→值），服务端收的是 `--set` 的 `sets`，在这里换名。 */
  bloodshotRender: (body: { projectId?: string; film: string; quality: string; params?: Record<string, number>; size?: string; fps?: number; tag?: string; name?: string }) =>
    call<{ out: string; path: string; ms: number; spp: number }>('bloodshot/render', { method: 'POST', json: { ...body, sets: body.params } }),
  /** 这个工程记着的生成器（新→旧）：检查器按片段的 `src` 反查出它是哪个模板、什么参数渲的 */
  bloodshotGenerators: (projectId: string) =>
    call<{ items: BloodGeneratorRecord[] }>(`bloodshot/generators?projectId=${encodeURIComponent(projectId)}`),
  /** 一版被重渲替换掉的成片：删它的参数记录；工程里没有片段再用这个文件时连文件一起删。
      只认工程的 `assets/blood/*.mp4`，其余路径一律不动（`removed: false`，`stillUsed` 说明还有片段在用它）。 */
  bloodshotDiscard: (projectId: string, path: string) =>
    call<{ removed: boolean; stillUsed?: boolean; why?: string }>('bloodshot/discard', { method: 'POST', json: { projectId, path } }),
  /** 这台电脑的硬件与自动性能档位（设置 › 性能） */
  performance: () => call<PerformanceReport>('performance'),
  /** 重新探测硬件（换显卡/加内存后不用重启 Studio） */
  performanceDetect: () => call<PerformanceReport>('performance/detect', { method: 'POST', json: {} }),
  /** 三个权重的按需下载：hf-mirror 优先、断点续传、sha256 校验后落位（src/local-image-download.mjs） */
  mossDownloads: () => call<{ jobs: MossDownloadJob[] }>('local-image/downloads'),
  mossDownload: (key: string) => call<{ jobs: MossDownloadJob[] }>('local-image/download', { method: 'POST', json: { key } }),
  mossCancelDownload: () => call<{ jobs: MossDownloadJob[] }>('local-image/download/cancel', { method: 'POST', json: {} }),
  /** ComfyUI 运行时：装到 Studio 自己的目录，下载 + 校验 + 解压都在服务端（src/local-image-runtime.mjs） */
  mossRuntime: () => call<MossRuntimeState>('local-image/runtime'),
  mossRuntimeInstall: () => call<MossRuntimeState>('local-image/runtime/download', { method: 'POST', json: {} }),
mossRuntimeCancel: () => call<MossRuntimeState>('local-image/runtime/cancel', { method: 'POST', json: {} }),
  /** 运行时的 Python 加速依赖（onnxruntime-gpu）：国内镜像优先，随包 wheel 兜底（src/local-python-deps.mjs） */
  mossDeps: () => call<MossDepsState>('local-image/deps'),
  mossDepsInstall: (id: string) => call<MossDepsState>('local-image/deps/install', { method: 'POST', json: { id } }),
  mossDepsCancel: () => call<MossDepsState>('local-image/deps/cancel', { method: 'POST', json: {} }),
  /** `signal`: the page asking went away (closed, switched to another project): the read is called off */
  projects: (signal?: AbortSignal) => call<{ projects: Project[] }>('projects', { signal }).then((r) => r.projects),
  prefs: () => call<StudioPrefs>('prefs'),
  /** where new projects and exports go, and the free space there */
  locations: () => call<StudioLocations>('locations'),
  /** move the library to `path` (null: the default); with `move`, its projects go too (those that could not are in `failed`) */
  /** `failed`: projects that stay where they were; `left`: moved across disks, their old folder left there (the trash would not take it) */
  moveLibrary: (path: string | null, move: boolean) => call<{ moved: number; failed: { name: string; error: string }[]; left: { name: string; path: string; error: string }[]; locations: StudioLocations }>('locations/projects', { method: 'PUT', json: { path, move } }).then((done) => {
    window.dispatchEvent(new Event(LIBRARY_EVENT));
    return done;
  }),
  /** a project's folder, shown in the system's file manager */
  revealProject: (id: string) => call<object>(`projects/${encodeURIComponent(id)}/reveal`, { method: 'POST', json: {} }),
  /** one of them in the system's file manager */
  openLocation: (which: keyof StudioLocations) => call<{ ok: true }>(`locations/${which}`, { method: 'POST', json: {} }),
  setPrefs: (patch: { proxies?: Partial<StudioPrefs['proxies']>; seenVersion?: string; projectsFolder?: string | null; keys?: unknown; autoVersions?: boolean; libraryCategories?: StudioPrefs['libraryCategories']; mossKeepWarm?: boolean; mossWarmOnLaunch?: boolean; mossStayLaunched?: boolean; telaModelsDir?: string | null; bloodshotDir?: string | null; mossIdleReleaseMs?: number; releaseAfterJob?: StudioPrefs['releaseAfterJob']; reserveVram?: boolean; perfMode?: StudioPrefs['perfMode']; perfManual?: StudioPrefs['perfManual']; previewAutoDegrade?: boolean; aceBits?: 4 | 8; aiWorkspace?: StudioPrefs['aiWorkspace']; ai?: StudioPrefs['ai']; optimizeSkill?: Partial<NonNullable<StudioPrefs['optimizeSkill']>> }) => call<StudioPrefs>('prefs', { method: 'PATCH', json: patch }).then((prefs) => {
    window.dispatchEvent(new Event(PREFS_EVENT));
    return prefs;
  }),
  /** the system's folder dialog, opened by Studio (a page in a browser cannot learn a path): the folder, or null when
      cancelled; throws (501) where this system has none */
  pickFolder: (title: string, at?: string) => call<{ path: string | null }>('pick-folder', { method: 'POST', json: { title, ...(at ? { at } : {}) } }).then((r) => r.path),
  /** files of this computer brought into a project's folder (studio/server/files.mjs bringIn): copied, or linked where
      the disk can; the paths given, as an absolute path is what a drag of the person's own sounds carries. { landed } */
  bring: (id: string, paths: string[], into = 'assets', mode: 'copy' | 'link' = 'copy') =>
    call<{ landed: string[] }>(`${p(id)}/files/bring`, { method: 'POST', json: { into, mode, paths } }).then((r) => r.landed),
  newProject: (name?: string, subtitleStyle?: SubtitleStyle) => call<{ project: Project }>('projects', { method: 'POST', json: { name, subtitleStyle } }).then((r) => r.project),
  duplicateProject: (id: string, name: string) => call<{ project: Project }>(`${p(id)}/duplicate`, { method: 'POST', json: { name } }).then((r) => r.project),
  /** open a folder (its full path) as a project: made one when it is not yet */
  openFolder: (path: string) => call<{ project: Project }>('projects', { method: 'POST', json: { path } }).then((r) => r.project),
  rename: (id: string, name: string) => call<{ project: Project }>(p(id), { method: 'PATCH', json: { name } }).then((r) => {
    studioHost?.projectChanged?.(r.project);
    return r.project;
  }),
  forget: (id: string) => call<object>(p(id), { method: 'DELETE' }),
  timelineSnapshot: (id:string)=>call<{snapshot:{rev:string;saved:string;at:number}|null}>(p(id)+'/timeline-recovery'),
  restoreTimeline: (id:string, snapshot:{rev:string;saved:string})=>call<{ok:true}>(p(id)+'/timeline-recovery',{method:'POST',json:snapshot}),
  film: async (id: string, signal?: AbortSignal) => {
    const film = await call<ProjectFilm>(p(id), { signal });
    if (typeof film?.rev !== 'string' || !film.project) throw new Error('Studio did not return the project film.');
    return film;
  },
  /** the person opened it here: the one `openfilm open` alone comes back to */
  opened: (id: string) => call<{ project: Project }>(`${p(id)}/opened`, { method: 'POST' }),
  /* `undo`: the edit puts back an earlier one (Studio keeps the person's edits over an agent's writes until then) */
  /** A compound clip's film written in a folder of its own under parts/ (studio/server/parts.mjs): that folder. */
  writePartFilm: (id: string, name: string, film: Film) => call<{ folder: string }>(`${p(id)}/films`, { method: 'POST', json: { name, film } }),
  /** A compound clip's film opened to edit: a project of its own, served from this one's folder. */
  openPartFilm: (id: string, folder: string) => call<{ project: Project }>(`${p(id)}/films/open`, { method: 'POST', json: { folder } }),
  /** A compound clip's film, as it says. */
  readPartFilm: (id: string, folder: string) => call<{ film: Film }>(`${p(id)}/films?folder=${encodeURIComponent(folder)}`),
  edit: (id: string, base: string | null, ops: Op[], undo = false, strictBase = false) => call<{ text: string; rev: string; value: Film; doc: Film; rebased: boolean }>(`${p(id)}/edit`, { method: 'POST', json: { base, ops, ...(undo ? { undo: true } : {}), ...(strictBase ? { strictBase: true } : {}) } }),
  files: (id: string) => call<Listing>(`${p(id)}/files`),
  /** the editor's settings of the project (`.film/settings.json`): its frame rate, its tracks' names */
  settings: (id: string) => call<{ settings: ProjectSettings }>(`${p(id)}/settings`).then((r) => r.settings),
  /** change some of them (null takes one away); answers them all as kept */
  patchSettings: (id: string, patch: { fps?: number | null; trackNames?: ProjectSettings['trackNames'] | null; trackHeights?: ProjectSettings['trackHeights'] | null; motionBlur?: MotionBlur | null }) => (
    call<{ settings: ProjectSettings }>(`${p(id)}/settings`, { method: 'PATCH', json: patch }).then((r) => r.settings)
  ),
  /* multicam groups of the project (studio/server/multicam-groups.mjs): the whole list, read and written */
  multicam: (id: string) => call<{ groups: unknown[] }>(`${p(id)}/multicam`).then((r) => r.groups),
  putMulticam: (id: string, groups: unknown[]) => call<{ groups: unknown[] }>(`${p(id)}/multicam`, { method: 'PUT', json: { groups } }).then((r) => r.groups),
  /** 项目的混音链（studio/server/mix-chain.mjs）：整份读写，非法值由服务端回落并报告 */
  mix: (id: string) => call<{ chain: unknown; problems: MixProblem[] }>(`${p(id)}/mix`),
  putMix: (id: string, chain: unknown, keepalive = false) => call<{ chain: unknown; problems: MixProblem[] }>(`${p(id)}/mix`, { method: 'PUT', keepalive: keepalive && new Blob([JSON.stringify({chain})]).size < 64000, json: { chain } }),
  /** 一帧的示波器数据（studio/server/scope-frame.mjs）：只读，不改动源文件或渲染结果 */
  scopes: (id: string, ask: ScopeAsk, signal?: AbortSignal) => {
    const query = new URLSearchParams({ what: 'scopes', path: ask.path, ms: String(Math.round(ask.ms ?? 0)), w: String(ask.width ?? 480), colorSpace: ask.colorSpace ?? 'rec709', range: ask.inputRange ?? 'full' });
    if (ask.playing) query.set('playing', '1');
    if (ask.style) query.set('style', ask.style);
    return call<ScopeReport>(`${p(id)}/media?${query.toString()}`, { signal });
  },
  /** its markers (`.film/markers.json`, lib/markers): the whole list, read and written */
  markers: (id: string) => call<{ markers: unknown }>(`${p(id)}/markers`).then((r) => r.markers),
  putMarkers: (id: string, markers: unknown[]) => call<{ markers: unknown }>(`${p(id)}/markers`, { method: 'PUT', json: { markers } }).then((r) => r.markers),
  /** its canvas (`.film/canvas.json`, components/canvas): the whole board, read and written */
  canvas: (id: string, board = 'main') => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas${board === 'main' ? '' : `/${encodeURIComponent(board)}`}`),
  putCanvas: (id: string, canvas: { nodes: unknown[]; edges: unknown[] }, board = 'main') =>
    call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas${board === 'main' ? '' : `/${encodeURIComponent(board)}`}`, { method: 'PUT', json: canvas }),
  /** a project's boards (studio/server/canvas.mjs): listed, made (empty or a copy), renamed, deleted into the trash */
  canvasBoards: (id: string) => call<{ boards: CanvasBoard[] }>(`${p(id)}/canvases`).then((r) => r.boards),
  newCanvasBoard: (id: string, body: { name?: string; from?: string }) => call<{ id: string; name?: string }>(`${p(id)}/canvases`, { method: 'POST', json: body }),
  renameCanvasBoard: (id: string, board: string, name: string) => call<{ id: string; name?: string }>(`${p(id)}/canvases/${encodeURIComponent(board)}`, { method: 'PATCH', json: { name } }),
  /** what the project's canvases made (studio/server/canvas-history.mjs), or every project's; one brought over from another */
  canvasMade: (id: string, all = false) => call<{ made: CanvasMade[] }>(`${p(id)}/canvas-made${all ? '?all=1' : ''}`).then((r) => r.made),
  canvasMadeFile: (id: string, made: CanvasMade) => `/api/${p(id)}/canvas-made/file?path=${encodeURIComponent(made.path)}${made.project ? `&project=${encodeURIComponent(made.project)}` : ''}`,
  bringMade: (id: string, made: CanvasMade) => call<{ path: string }>(`${p(id)}/canvas-made/bring`, { method: 'POST', json: { project: made.project, path: made.path } }).then((r) => r.path),
  /* ── the AI page (studio/server/ai): a token to confirm with, then the tasks it made ── */
  /** what a run is going to cost and warn about, and the token that confirms it; the token is bound to this tab and to these inputs, and dies in five minutes */
  aiPrepare: (workflowId: string, body: { projectId: string; tabId: string; platform?: AIPlatform; inputs: Record<string, unknown>; refs?: string[]; options?: { batchSize?: number; seed?: number; seedStep?: number } }) =>
    call<{ token: string; expiresAt: number; inputsHash: string; batch: BatchSpec; cost: null; warnings: string[] }>(`ai/workflows/${encodeURIComponent(workflowId)}/prepare`, { method: 'POST', json: body }),
  /** the person did not go on: the token is let go at once */
  aiCancelPrepare: (workflowId: string, body: { token: string; projectId: string; tabId: string }) =>
    call<{ ok: boolean }>(`ai/workflows/${encodeURIComponent(workflowId)}/prepare/cancel`, { method: 'POST', json: body }),
  /** the confirmed run: the token is spent, one task per batch entry is made (the first one's id is `taskId`) */
  aiGenerate: (body: { token: string; projectId: string; tabId: string; workflowId?: string; platform?: AIPlatform; inputs: Record<string, unknown>; refs?: string[]; options?: { batchSize?: number; seed?: number; seedStep?: number } }) =>
    call<{ taskId: string; taskIds: string[]; batch: BatchSpec }>('ai/generate', { method: 'POST', json: body }),
  /** this project's tasks as the server still has them (it keeps them in memory: after a restart there are none, and what was unfinished is gone) */
  aiTasks: (projectId: string) => call<{ tasks: AITask[] }>(`ai/tasks?projectId=${encodeURIComponent(projectId)}`).then((r) => r.tasks),
  aiTask: (taskId: string) => call<AITask>(`ai/tasks/${encodeURIComponent(taskId)}`),
  aiCancelTask: (taskId: string) => call<{ ok: boolean; task: AITask }>(`ai/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST', json: {} }),
  /** which platforms can run on this computer, and which cannot (and why): the engine says, it does not pretend */
  aiPlatforms: () => call<{ platforms: AIPlatformStatus[] }>('ai/platforms').then((r) => r.platforms),
  /* ── the workflow catalog (方案一 组 A; studio/server/ai/workflows.mjs): the server's own answer is the
       catalog; the built-in cards in lib/ai-workflows.ts are what the page shows when it cannot be reached ── */
  aiWorkflows: (media?: MediaKind, projectId?: string) => call<{ workflows: AIWorkflow[] }>(
    `ai/workflows${aiQuery({ media, projectId })}`,
  ).then((r) => r.workflows),
  aiWorkflow: (id: string, projectId?: string) => call<AIWorkflow>(`ai/workflows/${encodeURIComponent(id)}${aiQuery({ projectId })}`),
  aiWorkflowImport: (body: { file?: string; json?: string; category?: string; projectId?: string }) => call<{ workflow: AIWorkflow; warnings: string[] }>(
    'ai/workflows/import', { method: 'POST', json: body },
  ),
  aiWorkflowDelete: (id: string, projectId?: string) => call<{ ok: true }>(
    `ai/workflows/${encodeURIComponent(id)}${aiQuery({ projectId })}`, { method: 'DELETE' },
  ),
  /* a task run again: the server makes a new task out of the old one's own card and what is asked now
     (the server keeps no inputs of its own, so they travel with the ask) */
  aiRetryTask: (taskId: string, body: { inputs: Record<string, unknown>; platform?: string; refs?: string[]; seed?: number; seedStep?: number }) => call<{ taskId: string }>(
    `ai/tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST', json: body },
  ),
  /* ── 提示词优化（studio/server/ai/prompt.mjs）：固定走本机 Qwen2.5-1.5B-Instruct-Q4_K_M.gguf，不可在设置里改模型 ── */
  aiPromptOptimize: (body: { text: string; media: MediaKind | 'music' | 'sfx' | 'auto'; tone?: string; projectId?: string }, opts?: { signal?: AbortSignal }) => call<{ text: string; via: string }>(
    'ai/prompt/optimize', { method: 'POST', json: body, signal: opts?.signal },
  ),
  /** 看图反推提示词（仅图片）：走视觉模型通道（本机开源视觉服务优先，其次已配 Key 的视觉服务）；支持 AbortSignal 取消 */
  aiPromptReverse: (body: { refs: string[]; media?: 'image'; projectId?: string; model?: string }, opts?: { signal?: AbortSignal }) => call<{ text: string; via: string }>(
    'ai/prompt/reverse', { method: 'POST', json: body, signal: opts?.signal },
  ),
  /* ── the dependency check and the repair plan (方案一 组 D; studio/server/ai/repair.mjs) ── */
  /** what a workflow needs that this computer has not got: the report, and where the models are fetched by hand */
  aiDepsInspect: (body: { workflow: unknown; projectId: string }) => call<DepReport>('ai/deps/inspect', { method: 'POST', json: body }),
  /** the steps that would put it right: the local model that will do comes first, so nothing is downloaded needlessly */
  aiDepsRepairPlan: (body: { report: DepReport }) => call<RepairPlan>('ai/deps/repair-plan', { method: 'POST', json: body }),
  /** do it: the server binds what it can and says what is left to the person */
  aiDepsRepairExecute: (body: { planId: string; confirm: true }) => call<{ jobId: string }>('ai/deps/repair/execute', { method: 'POST', json: body }),
  /** how that repair is going */
  aiDepsRepairJob: (jobId: string) => call<RepairJob>(`ai/deps/repair/job/${encodeURIComponent(jobId)}`),
  /** ask the index sources again (there are none set: offline, only what is installed here) */
  aiDepsRefreshIndex: () => call<{ cachedAt: number | null; sources: string[] }>('ai/deps/refresh-index', { method: 'POST', json: {} }),
  /* ── the smart cut (方案一 组 F): where a clip can be cut by what is seen or heard in it ── */
  /**
   * The cut points of a clip: the server reads it with ffmpeg, nothing is written to the project.
   * `start` and `duration` are seconds of the file itself (a clip's own trim), `every` a least gap between cuts.
   */
  spectrum: (body:{projectId:string;src:string;start:number;duration:number;band:number[]|null},signal:AbortSignal)=>
    call<{data:string}>('ai/detect-cuts/spectrum',{method:'POST',json:body,signal}),
  rankDialogue: (query:string, lines:string[], signal:AbortSignal) =>
    call<{ranked:{index:number;score:number}[]}>('ai/detect-cuts/dialogue',{method:'POST',json:{query,lines},signal}),
  aiDetectCuts: (body: { folder?: string; projectId?: string; src: string; mode: CutPreview['mode']; threshold?: number; start?: number; duration?: number; every?: number; includeTranscript?: boolean }, signal?: AbortSignal) => call<CutPreview>(
    'ai/detect-cuts', { method: 'POST', json: body, signal },
  ),
  /** cut the timeline at those points: the server's own split path, one write per cut */
  aiApplyCuts: (body: { projectId: string; cuts: number[]; src?: string; track?: number }) => call<{ applied: number; track: number | null }>(
    'ai/detect-cuts/apply', { method: 'POST', json: body },
  ),
  /* ── the person's prompts, kept for every project (studio/server/prompts.mjs) ── */
  prompts: (ask: { q?: string; tag?: string; favorite?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (ask.q) query.set('q', ask.q);
    if (ask.tag) query.set('tag', ask.tag);
    if (ask.favorite) query.set('favorite', '1');
    const search = query.toString();
    return call<{ prompts: PromptAsset[] }>(`prompts${search ? `?${search}` : ''}`).then((r) => r.prompts);
  },
  promptCreate: (body: { title?: string; content: string; tags?: string[] }) => call<PromptAsset>('prompts', { method: 'POST', json: body }),
  promptUpdate: (id: string, patch: { title?: string; content?: string; tags?: string[]; favorite?: boolean }) => call<PromptAsset>(`prompts/${encodeURIComponent(id)}`, { method: 'PUT', json: patch }),
  promptDelete: (id: string) => call<{ ok: true }>(`prompts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** the person's characters (studio/server/canvas-characters.mjs): listed, kept from this project's pictures, changed, removed, brought in */
  canvasCharacters: () => call<{ characters: CanvasCharacter[] }>('canvas-characters').then((r) => r.characters),
  saveCanvasCharacter: (id: string, body: { name: string; about?: string; pictures: Array<{ role: string; path: string }> }) =>
    call<{ character: CanvasCharacter }>(`${p(id)}/canvas-characters`, { method: 'POST', json: body }).then((r) => r.character),
  updateCanvasCharacter: (id: string, body: { name?: string; about?: string }) => call<{ character: CanvasCharacter }>(`canvas-characters/${encodeURIComponent(id)}`, { method: 'PATCH', json: body }),
  removeCanvasCharacter: (id: string) => call<Record<string, never>>(`canvas-characters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  useCanvasCharacter: (project: string, id: string) => call<{ name: string; about?: string; pictures: Array<{ role: string; path: string }> }>(`${p(project)}/canvas-characters/${encodeURIComponent(id)}`, { method: 'POST' }),
  removeCanvasBoard: (id: string, board: string) => call<{ boards: CanvasBoard[] }>(`${p(id)}/canvases/${encodeURIComponent(board)}`, { method: 'DELETE' }).then((r) => r.boards),
  /** a text node's words written by the person's own agent (studio/server/canvas.mjs canvasWriteRoute); 409 without one */
  canvasWrite: (id: string, prompt: string, inputs: string[], model?: HostWritingModel, attachments: string[] = []) =>
    call<{ text: string }>(`${p(id)}/canvas-write`, { method: 'POST', json: { prompt, inputs, model, attachments } }),
  /** the person's canvas templates (studio/server/canvas-templates.mjs): listed, kept from a project's board, laid down on one, removed */
  canvasTemplates: () => call<{ templates: Array<{ id: string; name: string; nodes: number; created: number }> }>('canvas-templates').then((r) => r.templates),
  saveCanvasTemplate: (id: string, name: string, board: { nodes: unknown[]; edges: unknown[] }) =>
    call<{ template: { id: string; name: string; nodes: number } }>(`${p(id)}/canvas-templates`, { method: 'POST', json: { name, ...board } }).then((r) => r.template),
  useCanvasTemplate: (id: string, template: string) => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas-templates/${encodeURIComponent(template)}`, { method: 'POST' }),
  /** an example's canvas laid down on this project's: its files copied into assets/examples/<id>/, its board naming them */
  exampleCanvasInto: (id: string, example: string) => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/example-canvas/${encodeURIComponent(example)}`, { method: 'POST' }),
  removeCanvasTemplate: (template: string) => call<Record<string, never>>(`canvas-templates/${encodeURIComponent(template)}`, { method: 'DELETE' }),
  /** the loudness of a part of a file's sound (its own seconds): integrated LUFS (null: silent) and true peak */
  loudness: (id: string, path: string, from: number, to: number) => call<{ lufs: number | null; peak: number | null }>(
    `${p(id)}/media?what=loudness&path=${encodeURIComponent(path)}&from=${from}&to=${to}`,
  ),
  /** a video's frame (`ms` of its own time) made a still beside it; answers its path */
  freezeFrame: (id: string, path: string, ms: number) => call<{ path: string }>(`${p(id)}/files/still`, { method: 'POST', json: { path, ms } }).then((r) => r.path),
  /**
   * A video clip's cutout made here (studio/server/cutout.mjs): one frame at `at` (its own seconds) cut out by the
   * local model, or (`mask`) an already made one's alpha blurred by `feather` afresh. `folder`: the project's path.
   * Answers where the clipped picture shows, and how much of it was kept.
   */
  cutoutFrame: (folder: string, body: { src?: string; at?: number; mask?: string; region?: string; feather?: number; taskId?: string }, signal?: AbortSignal) =>
    call<{ src: string; kept: number; width: number; height: number; kind?: 'video' | 'image'; region?: boolean }>('cutout', { method: 'POST', signal, json: { folder, ...body } }),
  trackClip: (folder: string, body: { clip: string; roi: { x: number; y: number; w: number; h: number }; matrix?: [number, number, number, number]; stabilize?: boolean; taskId?: string }, signal?: AbortSignal) =>
    call<TrackingResult>('track', { method: 'POST', signal, json: { folder, ...body } }),
  trackProgress: (taskId: string) => call<TrackingProgress>(`track-progress/${encodeURIComponent(taskId)}`),
  /* AI 音频四轨分离（studio/server/separation.mjs）：模型与它们的下载，一次任务与它的几轨 */
  /** 可用的模型：大小、许可证、装没装、正在下载到哪 */
  separationModels: () => call<{ models: SeparationModel[] }>('separation/models').then((r) => r.models),
  /** 开始下载一个模型（服务端在后台下）：进度读 models 里它的 `download.pct` */
  separationInstall: (id: string) => call<{ ok: true }>(`separation/models/${encodeURIComponent(id)}/install`, { method: 'POST', json: {} }),
  /** 开始分离：`project` 是工程文件夹的绝对路径，`rel` 是素材在工程内的相对路径 */
  separationStart: (body: { project: string; rel: string; stems: string[]; model: string }) =>
    call<{ taskId: string }>('separation/start', { method: 'POST', json: body }),
  /** 问一次任务：阶段、进度，done 时还有分好的几轨 */
  separationTask: (taskId: string) => call<SeparationTask>(`separation/tasks/${encodeURIComponent(taskId)}`),
  /** 取消一次任务 */
  separationCancel: (taskId: string) => call<{ ok: true }>('separation/cancel', { method: 'POST', json: { taskId } }),
  /* AI 音乐编辑器（studio/server/music-edit.mjs）：分析一次，按目标长度规划四版 */
  /** 分析一首音频，结果留在服务端供改目标长度时复用；`vocal:false` 跳过 SCNet 人声能量 */
  musicEditAnalyze: (body: { project: string; rel: string; vocal?: boolean }) =>
    call<{ taskId: string }>('music-edit/analyze', { method: 'POST', json: body }),
  /** 规划四版；有 `analysisId` 时不再重新分析；`vocal:false` 即使有缓存也不用人声风险；`exact:true` 用原曲尾音补足目标 */
  musicEditPlan: (body: { project: string; rel: string; targetMs: number; vocal?: boolean; exact?: boolean } | { analysisId: string; targetMs: number; vocal?: boolean; exact?: boolean }) =>
    call<{ taskId: string }>('music-edit/plan', { method: 'POST', json: body }),
  /** 问一次任务：阶段、进度，done 时还有 summary 与四版 plan */
  musicEditTask: (taskId: string) => call<MusicEditTask>(`music-edit/tasks/${encodeURIComponent(taskId)}`),
  /** 取消一次音乐任务 */
  musicEditCancel: (taskId: string) => call<{ ok: true }>('music-edit/cancel', { method: 'POST', json: { taskId } }),
  /* 声音转化（studio/server/voice-transform.mjs）：五种做法与它们要的数，一次任务与它的结果 */
  /** 面板要画的东西：五档位、各自的取值范围 */
  voiceTransformOptions: () => call<VoiceTransformOptions>('voice-transform/options'),
  /** 本机音色库里可以拿来念台词的音色 */
  voiceTransformVoices: () => call<{ voices: VoiceTransformVoice[] }>('voice-transform/voices').then((r) => r.voices),
  /** 开始一次：`project` 是工程文件夹的绝对路径，`rel` 是素材在工程内的相对路径 */
  voiceTransformStart: (body: {
    project: string; rel: string; ability: string;
    /** 一次做多条：给的是好几段素材（工程里的相对路径）；给了它就不再看 rel。
        换音色时 `text` 是这一条自己的台词（人改了的那一份） */
    targets?: { rel: string; text?: string; segment?: { in: number; len: number } }[];
    semitones?: number; targetDb?: number; denoiseDb?: number;
    /** 变声：有多像目标音色（100 = 完全像）。 */
    strength?: number;
    text?: string; voiceId?: string; voiceSample?: string; emotion?: string; seed?: number;
    /** 描述式音色：一句话（这个声音像谁）。没有参考音频，也不克隆。 */
    instruction?: string;
    /** Breeze TTS 2 里存好的音色（它的预设编号）。 */
    presetId?: string;
  }) => call<{ taskId: string }>('voice-transform/start', { method: 'POST', json: body }),
  /** 问一次任务：阶段、进度，done 时还有结果 */
  voiceTransformTask: (taskId: string) => call<VoiceTransformTask>(`voice-transform/tasks/${encodeURIComponent(taskId)}`),
  /** 取消一次任务 */
  voiceTransformCancel: (taskId: string) => call<{ ok: true }>('voice-transform/cancel', { method: 'POST', json: { taskId } }),
  /** 一段素材的台词（它旁边的转写文件）：没有转写就是空串，不是错 */
  voiceTransformTranscript: (project: string, rel: string) => call<{ text: string }>(
    `voice-transform/transcript?project=${encodeURIComponent(project)}&rel=${encodeURIComponent(rel)}`,
  ).then((r) => r.text),
  /** 工程里的预设：做法加上它要的数 */
  voiceTransformPresets: (project: string) => call<{ presets: VoiceTransformPreset[] }>(
    `voice-transform/presets?project=${encodeURIComponent(project)}`,
  ).then((r) => r.presets),
  /** 存一条预设（不给 id 就是新的一条） */
  voiceTransformPresetSave: (body: { project: string; name: string; ability: string; params: Record<string, unknown> }) => call<{ preset: VoiceTransformPreset }>(
    'voice-transform/presets', { method: 'POST', json: body },
  ).then((r) => r.preset),
  /** 删掉一条预设 */
  voiceTransformPresetRemove: (project: string, id: string) => call<{ ok: true }>(
    `voice-transform/presets/${encodeURIComponent(id)}`, { method: 'DELETE', json: { project } },
  ),
  /** The project's own cover for its card (studio/server/cover.mjs): a picture from this computer, a picture of the project,
      the film at `ms`, or none (null: its film's poster again). Each answers when it was set. */
  setCover: (id: string, from: { file: Blob } | { path: string } | { ms: number }) => call<{ cover: number | null }>(`${p(id)}/cover`,
    'file' in from ? { method: 'PUT', body: from.file, headers: { 'content-type': 'application/octet-stream' } } : { method: 'POST', json: from }).then((r) => r.cover),
  clearCover: (id: string) => call<{ cover: null }>(`${p(id)}/cover`, { method: 'DELETE' }).then(() => null),
  /**
   * Something made with the person's services, as `openfilm get <verb>` makes it (studio/server/get.mjs): answered
   * once it is made, with its receipt (JSON, as text), or why not. A video asks the person first (SpendAsks), unless
   * `yes`: the person asked for it themselves (a node's Make). Not a write a reload waits for: it may take minutes,
   * and aborting it (`signal`) stops it. A run the service's account had too little for throws with `reason: 'balance'`.
   */
  make: async (folder: string, verb: string, args: Record<string, unknown>, pick: { via?: string; model?: string; yes?: boolean }, signal?: AbortSignal) => {
    const res = await fetch('/api/get', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder, verb, args, ...pick }) });
    if (res.status === 401) markLocked();
    const body = await res.json().catch(() => ({})) as { ok?: boolean; text?: string; error?: string; reason?: string };
    if (!res.ok || !body.ok) throw Object.assign(new Error(body.text ?? body.error ?? `Studio answered ${res.status}`), body.reason ? { reason: body.reason } : {});
    return body.text ?? '';
  },
  /**
   * 一段画面送去生成同步音效（studio/server/sfx-video.mjs）：`from` / `to` 是工程时间轴上的绝对秒。
   * 失败不抛异常：面板要拿 `code` 说人话（缺密钥、太长、同一段正在做…），抛出去只剩一句笼统的话。
   * 网络层没送到服务端的算 `offline`：那一次没有渲染，也没有计费。
   */
  sfxVideo: async (projectId: string, body: { revision?: string; from: number; to: number; text?: string; requestId: string }, signal?: AbortSignal): Promise<SfxVideoAnswer> => {
    try {
      const answer = await call<SfxVideoAnswer>('sfx-video', {
        method: 'POST', signal,
        json: { projectId, revision: body.revision, from: body.from, to: body.to, requestId: body.requestId, ...(body.text ? { text: body.text } : {}) },
      });
      if (answer && answer.ok === true) {
        return {
          ok: true, requestId: String(answer.requestId ?? body.requestId), path: answer.path,
          dur: answer.dur, model: answer.model, seconds: answer.seconds, reused: answer.reused === true,
        };
      }
      return {
        ok: false, code: String(answer?.code ?? 'failed'), error: String(answer?.error ?? 'Studio 没有回答'),
        ...(answer && typeof answer.requestId === 'string' ? { requestId: answer.requestId } : {}),
      };
    } catch (e) {
      if (e instanceof ApiError) {
        const said = e.body as { code?: unknown; error?: unknown };
        return {
          ok: false,
          code: typeof said.code === 'string' ? said.code : 'failed',
          error: typeof said.error === 'string' ? said.error : e.message,
        };
      }
      return { ok: false, code: 'offline', error: e instanceof Error ? e.message : String(e) };
    }
  },
  /**
   * 问一次请求做到哪一步了（只读记录，永远不触发云端调用）：断线重连、状态不明之后，
   * 用它去问「有没有已经做好的音效」，而不是重新发一次（重新发一次就是再计费一次）。
   */
  sfxVideoStatus: async (requestId: string): Promise<SfxVideoStatus> => {
    try {
      const answer = await call<SfxVideoStatus>('sfx-video/' + encodeURIComponent(requestId));
      if (answer && answer.ok === true) {
        return {
          ok: true, requestId: String(answer.requestId ?? requestId),
          status: answer.status,
          ...(answer.answer ? { answer: answer.answer } : {}),
        };
      }
      return { ok: false, code: String(answer?.code ?? 'unknown-request'), error: String(answer?.error ?? 'Studio 没有回答') };
    } catch (e) {
      if (e instanceof ApiError) {
        const said = e.body as { code?: unknown; error?: unknown };
        return {
          ok: false,
          code: typeof said.code === 'string' ? said.code : 'unknown-request',
          error: typeof said.error === 'string' ? said.error : e.message,
        };
      }
      return { ok: false, code: 'offline', error: e instanceof Error ? e.message : String(e) };
    }
  },
  answerAsk: (askId: string, allow: boolean) => call<{ answered: boolean }>(`get/asks/${encodeURIComponent(askId)}`, { method: 'POST', json: { allow } }),
  /** the provider's own page for its balance, opened in the person's browser */
  openBilling: (providerId: string) => call<Record<string, never>>(`providers/${encodeURIComponent(providerId)}/billing`, { method: 'POST' }),
  /** clips (by id), clips together (a group) and files (by path) of a project put in Saved (studio/server/saved.mjs):
      each one's place there */
  save: (id: string, what: { clips?: SavedAsk[]; groups?: Array<SavedAsk & { ids: string[] }>; files?: Array<SavedAsk & { path: string }>; into?: string }) => (
    call<{ paths: string[] }>(`${p(id)}/saved`, { method: 'POST', json: what }).then((r) => r.paths)
  ),
  /** a thing of Saved (its `saved/` path) used in the project: a file imported (its place), or a bundle's files brought in
      and the clip, a group's clips or the page to put on the timeline */
  takeSaved: (id: string, path: string) => call<{ clip: Record<string, unknown> & { src: string }; keyframes?: Record<string, string> } | { clips: SavedGroupClip[]; keyframes?: Record<string, string> } | { path: string }>(
    `${p(id)}/saved/take`, { method: 'POST', json: { path } },
  ),
  /** a page of the project as text, with its rev (studio/server/page-text.mjs) */
  readPage: (id: string, path: string) => call<{ text: string; rev: string }>(`${p(id)}/page?path=${encodeURIComponent(path)}`),
  /** a page written (text null: taken away) when it is still the page of rev `expect` (null: none there yet); its new
      rev. `undo`: the write takes back one of Studio's (a paste undone) */
  writePage: (id: string, path: string, text: string | null, expect: string | null, undo = false) => (
    call<{ rev: string | null }>(`${p(id)}/page`, { method: 'PUT', json: { path, text, expect, ...(undo ? { undo: true } : {}) } }).then((r) => r.rev)
  ),
  /** a clip of project `from` brought into this one with the files it needs (layers pasted from there): its src here */
  bringClip: (id: string, from: string, clip: Record<string, unknown> & { src: string }) => (
    call<{ clip: Record<string, unknown> & { src: string } }>(`${p(id)}/bring`, { method: 'POST', json: { from, clip } }).then((r) => r.clip)
  ),
};

/** A clip of a saved group: its track counted from the group's top one, its time in seconds from the group's start. */
export type SavedGroupClip = { track: number; at: number; clip: Record<string, unknown> & { src: string } };

/** What is said of a thing put in Saved: a clip's id (a file's path beside it), a name, and how long and big it is. */
export type SavedAsk = { id?: string; name?: string; durationMs?: number; w?: number; h?: number };

/** What an agent's `openfilm get` asks the person before it spends (studio/server/get.mjs). */
export type SpendAsk = {
  id: string; kind: 'video'; provider: string; model?: string; seconds?: number; prompt?: string;
};

/** What the person is told without a question (studio/server/get.mjs): a provider with no balance left for a run. */
export type StudioNotice = { id: string; kind: 'balance'; provider: string; providerId: string };

export type FolderEvent = { type: 'film'; rev: string } | { type: 'files'; paths?: string[] } | { type: 'history' } | { type: 'export'; job: ExportJob } | { type: 'open'; to: string }
  | { type: 'history-progress'; op: string; phase: string; done: number; total: number }
  | { type: 'ask'; ask: SpendAsk } | { type: 'asked'; id: string } | { type: 'notice'; notice: StudioNotice } | { type: 'project'; project: Project }
  /* an agent changed the canvas (`openfilm canvas apply`) */
  | { type: 'canvas', reset?: boolean }
  /* the AI page (studio/server/ai): a generation task as it is now, and a result that has been written into the
     project and noted in canvas-made.json (its task's id with it) */
  | { type: 'ai-task'; task: AITask } | { type: 'ai-made'; made: CanvasMade; taskId: string }
  /* its folder is there but film.html is not (an agent writing it again, or it lost): the project stays open and
     says so, until a `film` event says it is back */
  | { type: 'film-missing' }
  /* the project was deleted, or its folder is missing: its pages leave it */
  | { type: 'gone' };

/**
 * Listen to a stream of events (a WebSocket: a browser's six HTTP connections to Studio stay free for the page's
 * requests, however many pages are open); returns a function that stops listening. It reconnects on its own;
 * `onBack` runs when it does (Studio stopped and started again: what changed meanwhile was not told). `watch`: this
 * stream says whether Studio answers (studioConnection), and reloads the page when Studio comes back as another
 * version (lib/studio-version); the page's own one does. It also tells Studio whether the page is in sight, so
 * `openfilm open` opens a browser when no page is (a tab behind others, a minimized window).
 */
export function listen(path: string, on: (event: FolderEvent) => void, { onBack, watch = false, gone }: { onBack?: () => void; watch?: boolean; gone?: () => Promise<boolean> } = {}): () => void {
  const inSight = () => document.visibilityState === 'visible';
  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/${path}${watch ? `?visible=${inSight() ? 1 : 0}` : ''}`;
  const tell = () => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ visible: inSight() })); };
  if (watch) document.addEventListener('visibilitychange', tell);
  let socket: WebSocket | null = null;
  let stopped = false, lost = false, tries = 0;
  let again: ReturnType<typeof setTimeout> | null = null;
  const watcher = watch ? watchConnection() : null;
  if (watch) studioVersion ??= watchStudioVersion({
    version: () => fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => (typeof h?.version === 'string' ? h.version : null)),
    idle: () => writing === 0,
    reload: () => location.reload(),
    storage: (() => { try { return sessionStorage; } catch { return null; } })(),
  });
  const connect = () => {
    const s = new WebSocket(url());
    socket = s;
    s.onopen = () => {
      tries = 0;
      watcher?.up();
      if (lost) {
        lost = false;
        onBack?.();
        /* back as another version (a newer openfilm, or the desktop app's): this page's code is reloaded to match */
        if (watch) void studioVersion?.back();
      }
    };
    s.onmessage = (e) => { try { on(JSON.parse(String(e.data)) as FolderEvent); } catch { /* not ours */ } };
    s.onclose = () => {
      if (stopped) return;
      lost = true;
      watcher?.down();
      /* refused, not gone: Studio is there but this browser has no key (the stream says no reason, a request does) */
      if (watch && tries === 0) void fetch('/api/version', { cache: 'no-store' }).then((r) => { if (r.status === 401) markLocked(); }, () => {});
      /* soon at first, then every second: Studio restarting (`openfilm open` starts it afresh) is back within one
         or two, and waits a few for the pages before it */
      again = setTimeout(connect, Math.min(1000, 250 * 2 ** tries++));
      /* refused again and again while Studio answers: what it streams may be gone (a project deleted, its folder
         moved away), which reconnecting can't change; asked, and if so said once and left */
      if (gone && (tries === 3 || tries % 20 === 0)) {
        void gone().then((yes) => {
          if (!yes || stopped) return;
          stopped = true;
          if (again) clearTimeout(again);
          on({ type: 'gone' });
        }, () => {});
      }
    };
  };
  connect();
  return () => { stopped = true; if (again) clearTimeout(again); if (watch) document.removeEventListener('visibilitychange', tell); watcher?.stop(); socket?.close(); };
}

/** Which version of Studio served this page (see listen's `watch`). */
let studioVersion: ReturnType<typeof watchStudioVersion> | null = null;

/**
 * Whether Studio answers, for the notice when it does not: 'up', 'lost' (stopped a moment ago, reconnecting), 'gone'
 * (still not back), or 'locked': Studio answers but not this browser, which was never let in (its address was typed
 * or pasted without the key `openfilm open` prints, or its key is another launch's). Waiting does not fix that one.
 */
export type Connection = 'up' | 'lost' | 'gone' | 'locked';
let connection: Connection = 'up';
const connectionListeners = new Set<() => void>();
export const studioConnection = {
  get: () => connection,
  subscribe(fn: () => void) { connectionListeners.add(fn); return () => { connectionListeners.delete(fn); }; },
};
/** Studio answered this page 401: it was never let in (see Connection). */
export function markLocked() { setConnection('locked'); }
function setConnection(next: Connection) {
  if (next === connection || (connection === 'locked' && next !== 'up')) return;
  connection = next;
  for (const fn of [...connectionListeners]) fn();
}
/** A moment without Studio is said, a long one more plainly. */
function watchConnection() {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => { for (const timer of timers) clearTimeout(timer); timers = []; };
  return {
    down() {
      if (timers.length || connection !== 'up') return;
      /* a blip (the computer woke, the stream was cut and came straight back) is not worth a notice */
      timers = [setTimeout(() => setConnection('lost'), 2000), setTimeout(() => setConnection('gone'), 20_000)];
    },
    up() { clear(); setConnection('up'); },
    stop: clear,
  };
}
/* One stream per project, shared by everyone listening on the page. */
const streams = new Map<string, { stop: () => void; listeners: Set<(event: FolderEvent) => void> }>();
export function projectEvents(id: string, on: (event: FolderEvent) => void): () => void {
  let stream = streams.get(id);
  if (!stream) {
    const listeners = new Set<(event: FolderEvent) => void>();
    const tell = (event: FolderEvent) => {
      if (listeners.size && event.type === 'project') studioHost?.projectChanged?.(event.project);
      for (const fn of [...listeners]) fn(event);
    };
    /* back after Studio was away: the film, the files and the history may all have changed meanwhile */
    const stop = listen(`${p(id)}/events`, tell, {
      onBack: () => { tell({ type: 'film', rev: '' }); tell({ type: 'files' }); tell({ type: 'history' }); },
      /* off the list, or missing its folder: gone (an unreadable list says nothing). Missing only film.html is not */
      gone: () => call<{ projects: Project[] }>('projects').then((r) => { const found = r.projects.find((x) => x.id === id); return !found || (found.missing && found.missingReason !== 'film'); }),
    });
    stream = { stop, listeners };
    streams.set(id, stream);
  }
  stream.listeners.add(on);
  const mine = stream;
  return () => {
    mine.listeners.delete(on);
    if (!mine.listeners.size && streams.get(id) === mine) { mine.stop(); streams.delete(id); }
  };
}
