/**
 * Seed Audio / AI audio 入口合一（去重批次 3）：
 * 时间线与音频页不再弹第二套生成弹窗（旧 `SeedAudioPanelHost` + `SeedAudioGenPanel` 已退役），
 * 而是统一预填参数并跳到素材库抽屉里已有的唯一工作台：
 *   - 音效 / 未标注来源的音频片段 → `sfx`（`AudioWorkbench domain="sfx"`）
 *   - 配音（tts）→ `voice`（`AudioWorkbench domain="tts"` 的 speak 模式）
 *   - 音乐（music）→ `music`（`AudioWorkbench domain="music"` 的风格输入）
 *   - Seed Audio 生成入口 / 配音脚本（dub）→ `seed-audio`（唯一的 `SeedAudioPanel`，支持文生音频 / 参考配音 / 视频翻配）
 *
 * 纯函数，不 import React，方便直接跑 `node --test` 验证入口到面板的映射。
 */

import type { AudioOrigin } from './audio-node-meta.ts';
import type { SeedAudioMode } from '../seed-audio.ts';

export type AudioJumpTarget = 'sfx' | 'voice' | 'music' | 'seed-audio';

/** 交给 `LibraryDrawer` 的一次跳转请求；`n` 用来区分内容相同但先后发起的两次跳转。 */
export interface AudioJumpRequest {
  target: AudioJumpTarget;
  /** 预填进提示词 / 台词 / 风格 / 配音脚本的文字 */
  prompt?: string;
  /** 仅当 `target === 'seed-audio'` 时指定其内部 tab */
  seedMode?: SeedAudioMode;
  n: number;
}

/** 不带序号的一次跳转意图，序号由 `ProjectView` 统一递增分配。 */
export type AudioJumpIntent = Omit<AudioJumpRequest, 'n'>;

/** 时间线工具条「AI 音效」：去唯一的音效生成工作台。 */
export function timelineSfxJumpIntent(): AudioJumpIntent {
  return { target: 'sfx' };
}

/** 音频页「AI 音频生成」：去唯一的 Seed Audio 工作台（文生音频页签）。 */
export function audioPageSeedAudioJumpIntent(): AudioJumpIntent {
  return { target: 'seed-audio', seedMode: 'text' };
}

/**
 * 双击音频片段：按它自己的 `data-audio` 来源记录回到能重做的那个工作台，并把原提示词/台词预填进去。
 * 没有来源记录的外部导入音频回到音效工作台。
 */
export function audioClipJumpIntent(origin?: AudioOrigin | null): AudioJumpIntent {
  const text = typeof origin?.prompt === 'string' ? origin.prompt.trim() : '';
  const withWords = (base: AudioJumpIntent): AudioJumpIntent => (text ? { ...base, prompt: text } : base);
  switch (origin?.mode) {
    case 'tts':
      return withWords({ target: 'voice' });
    case 'music':
      return withWords({ target: 'music' });
    case 'dub':
      return withWords({ target: 'seed-audio', seedMode: 'dub' });
    default:
      return withWords({ target: 'sfx' });
  }
}
