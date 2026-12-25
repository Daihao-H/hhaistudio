/**
 * Seed Audio / AI audio 入口合一（去重批次 3，P1 修复）：
 * 时间线与音频页不再弹第二套生成弹窗（旧 `SeedAudioPanelHost` + `SeedAudioGenPanel` 已退役），
 * 而是统一预填参数并跳到素材库抽屉里已有的唯一工作台：
 *   - 音效 / 未标注来源的音频片段 → `sfx`（`AudioWorkbench domain="sfx"`）
 *   - 配音（tts）→ `voice`（`AudioWorkbench domain="tts"` 的 speak 模式）
 *   - 音乐（music）→ `music`（`AudioWorkbench domain="music"` 的 `generate` 模式风格输入）
 *   - Seed Audio 生成入口 / 配音脚本（dub）→ `seed-audio`（唯一的 `SeedAudioPanel`）
 *
 * 纯函数，不 import React，方便直接跑 `node --test` 验证入口到面板的映射。
 */

import type { AudioOrigin } from './audio-node-meta.ts';
import { originParams } from './audio-origin.ts';
import type { SeedAudioMode } from '../seed-audio.ts';

export type AudioJumpTarget = 'sfx' | 'voice' | 'music' | 'seed-audio';

/** 交给 `LibraryDrawer` 的一次跳转请求；`n` 用来区分内容相同但先后发起的两次跳转。 */
export interface AudioJumpRequest {
  target: AudioJumpTarget;
  /** 预填进提示词 / 台词 / 风格 / 配音脚本的文字 */
  prompt?: string;
  /** 仅当 `target === 'seed-audio'` 时指定其内部 tab */
  seedMode?: SeedAudioMode;
  video?: string;
  videoUrl?: string;
  refAudio?: string[];
  targetLanguage?: string;
  voiceId?: string;
  n: number;
}

/** 不带序号的一次跳转意图，序号由 `ProjectView` 统一递增分配。 */
export type AudioJumpIntent = Omit<AudioJumpRequest, 'n'>;

/** 音乐复刻 / 续写 / 翻新请求（纯数据结构，与 AudioWorkbenchInitial 对应但可在纯 node 测试中引用）。 */
export interface AudioModeJumpRequest {
  kind: 'mode';
  domain: 'music';
  mode: 'remix' | 'continue' | 'refresh';
  source: string;
  sourceName?: string;
  stylePrompt?: string;
  n: number;
}

export type AudioPrefillJumpRequest = AudioJumpRequest & { kind: 'prefill' };

/**
 * 进入素材库音频工作台的**唯一外部请求通道**（判别联合 + 单一递增序号）：
 *  - `mode`：右键「复刻 / 续写 / 翻新」带源音频进入音乐工作台特定模式；
 *  - `prefill`：时间线/音频页/双击片段跳转唯一生成面板并预填提示词、脚本或来源参数。
 * 取代过去 `musicAsk` 与 `audioJump` 两套并行 state / 序号 / effect，杜绝两条通道互相覆盖或重复消费。
 */
export type AudioExternalRequest = AudioModeJumpRequest | AudioPrefillJumpRequest;

/** 一次外部音频请求该落到抽屉的哪个分类页签。 */
export function audioRequestCategory(request: AudioExternalRequest): 'music' | 'sfx' | 'voice' | 'seed-audio' {
  return request.kind === 'mode' ? 'music' : request.target;
}

/** 老片段没记录配音源视频时，由调用方按片段位置从时间线上挑一个上下文画面。 */
export interface AudioJumpContext {
  videoPath?: string;
  videoUrl?: string;
}

/** 工作台预填落在哪个内部 mode：音乐/音效一律回 `generate`（经 AiGeneratePanel），配音回 `speak`（写 words）。 */
export function workbenchPrefillTarget(domain: 'music' | 'sfx' | 'tts'): { modeId: string; viaPanel: boolean } {
  return domain === 'tts' ? { modeId: 'speak', viaPanel: false } : { modeId: 'generate', viaPanel: true };
}

/** 时间线工具条「AI 音效」：去唯一的音效生成工作台。 */
export function timelineSfxJumpIntent(): AudioJumpIntent {
  return { target: 'sfx' };
}

/** 音频页「AI 音频生成」：去唯一的 Seed Audio 工作台（文生音频页签）。 */
export function audioPageSeedAudioJumpIntent(): AudioJumpIntent {
  return { target: 'seed-audio', seedMode: 'text' };
}

const nonEmpty = (value: unknown): string =>
  typeof value === 'string' && value.trim() ? value.trim() : '';

const strList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && Boolean(one.trim())) : [];

const textValue = (value: unknown): string =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string' && one.trim()).join('\n\n') : nonEmpty(value);

const secondText = (value: number): string => String(Number(value.toFixed(3)));

/** 旧配音记录里的 `segments` 还原成 Seed Audio 1.5 时间标记脚本：`[0s:2.5s]“台词”`。 */
export function dubScriptFromSegments(segments: unknown): string {
  if (!Array.isArray(segments)) return '';
  const lines = segments.flatMap((one) => {
    if (!one || typeof one !== 'object') return [];
    const part = one as { text?: unknown; start?: unknown; end?: unknown };
    const text = nonEmpty(part.text);
    if (!text) return [];
    const { start, end } = part;
    const timed = typeof start === 'number' && Number.isFinite(start) && start >= 0
      && typeof end === 'number' && Number.isFinite(end) && end > start;
    return [timed ? `[${secondText(start)}s:${secondText(end)}s]“${text}”` : text];
  });
  return lines.join(' ');
}

/** 旧音乐来源没存顶层 prompt 时，把 genre/mood/bpm/key/structure 组合成音乐风格提示词。 */
export function musicStyleFromOrigin(origin: AudioOrigin): string {
  const direct = nonEmpty(origin.prompt);
  if (direct) return direct;
  const params = originParams(origin);
  const style = nonEmpty(params.style);
  if (style) return style;
  const pieces: string[] = [];
  for (const key of ['genre', 'mood', 'key'] as const) {
    const value = nonEmpty(params[key]);
    if (value && !pieces.includes(value)) pieces.push(value);
  }
  if (typeof params.bpm === 'number' && Number.isFinite(params.bpm) && params.bpm > 0) pieces.push(`${Math.round(params.bpm)} BPM`);
  const structure = strList(params.structure);
  if (structure.length) pieces.push(structure.join(' / '));
  return pieces.join(', ');
}

function isSeedMode(value: unknown): value is SeedAudioMode {
  return value === 'text' || value === 'dub' || value === 'translate';
}

export interface ClipJumpTrackLike {
  blocks: ReadonlyArray<{ id?: string; clipId?: string; kind?: string; src?: string; startMs: number; endMs: number }>;
}

/**
 * 给没有记录源视频的旧配音片段挑一个时间线画面：优先与音频片段重叠最多的画面，否则时间线上第一个画面。
 */
export function contextVideoForAudioClip(tracks: readonly ClipJumpTrackLike[], clipId?: string): string | undefined {
  const all = tracks.flatMap((track) => track.blocks);
  const source = clipId ? all.find((block) => (block.clipId ?? block.id) === clipId) : undefined;
  const videos = all.filter((block) => block.kind === 'video' && block.src && block.endMs > block.startMs);
  if (!videos.length) return undefined;
  if (source) {
    const overlap = (video: (typeof videos)[number]) => Math.max(0, Math.min(video.endMs, source.endMs) - Math.max(video.startMs, source.startMs));
    const ranked = [...videos].sort((a, b) => overlap(b) - overlap(a));
    if (ranked[0] && overlap(ranked[0]) > 0) return ranked[0].src!.split('#')[0]!;
  }
  return videos[0]!.src!.split('#')[0]!;
}

/**
 * 双击音频片段：按它自己的 `data-audio` 来源记录回到能重做的那个工作台，并把原提示词/台词/脚本预填进去。
 * 兼容两类真实来源：
 *  - 新工作台 / SeedAudioPanel 写的记录（含 params.seedMode，或 prompt/style）；
 *  - 旧弹窗 `originOf()` 写的记录（music 只有 params.genre 等，dub 只有 params.segments，均无顶层 prompt）。
 * 没有来源记录的外部导入音频回到音效工作台。
 */
export function audioClipJumpIntent(origin?: AudioOrigin | null, context: AudioJumpContext = {}): AudioJumpIntent {
  const params = originParams(origin);
  const video = nonEmpty(params.video) || nonEmpty(context.videoPath);
  const videoUrl = nonEmpty(params.videoUrl) || nonEmpty(context.videoUrl);

  /* SeedAudioPanel 自己产出的记录：精确回到原页签，不带 dub 的“补视频”猜测逻辑改写文字 */
  if (isSeedMode(params.seedMode)) {
    const seedMode = params.seedMode;
    const text = origin ? nonEmpty(origin.prompt) || textValue(params.text) : '';
    return {
      target: 'seed-audio',
      seedMode,
      ...(text ? { prompt: text } : {}),
      ...(seedMode !== 'text' && video ? { video } : {}),
      ...(seedMode !== 'text' && videoUrl ? { videoUrl } : {}),
      ...(seedMode === 'dub' && strList(params.refAudio).length ? { refAudio: strList(params.refAudio) } : {}),
      ...(seedMode === 'translate' && nonEmpty(params.targetLanguage) ? { targetLanguage: nonEmpty(params.targetLanguage) } : {}),
    };
  }

  switch (origin?.mode) {
    case 'tts': {
      const text = nonEmpty(origin.prompt) || textValue(params.text);
      const voiceId = nonEmpty(origin.voiceId) || nonEmpty(params.voiceId);
      return { target: 'voice', ...(text ? { prompt: text } : {}), ...(voiceId ? { voiceId } : {}) };
    }
    case 'music': {
      const style = musicStyleFromOrigin(origin);
      return { target: 'music', ...(style ? { prompt: style } : {}) };
    }
    case 'dub': {
      const script = dubScriptFromSegments(params.segments) || nonEmpty(origin.prompt) || textValue(params.text);
      const refAudio = strList(params.refAudio);
      return {
        target: 'seed-audio',
        seedMode: 'dub',
        ...(script ? { prompt: script } : {}),
        ...(video ? { video } : {}),
        ...(videoUrl ? { videoUrl } : {}),
        ...(refAudio.length ? { refAudio } : {}),
      };
    }
    default: {
      const text = nonEmpty(origin?.prompt) || nonEmpty(params.prompt);
      return { target: 'sfx', ...(text ? { prompt: text } : {}) };
    }
  }
}
