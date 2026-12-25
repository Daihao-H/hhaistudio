/**
 * 音频来源记录（`data-audio` 的 `origin`）的统一构造与本次会话内的结果索引。
 *
 * 片段落轨时带上这份记录，用户双击它才能准确回到做出它的那个工作台和输入内容。
 * 纯函数 + 一个有上限的内存 Map，不 import React，可直接跑 `node --test`。
 */
import type { AudioGenMode, AudioOrigin } from './audio-node-meta.ts';
import type { SeedAudioForm, SeedAudioMode } from '../seed-audio.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function originParams(origin: AudioOrigin | null | undefined): Record<string, unknown> {
  return isRecord(origin?.params) ? origin.params : {};
}

/** 工作台（音效 / 音乐 / 配音）一次运行的来源快照；`body` 是当时真正发出的参数，之后改表单不影响它。 */
export function workbenchAudioOrigin(input: {
  verb: 'sfx' | 'music' | 'tts';
  model?: unknown;
  prompt: string;
  body?: Record<string, unknown>;
  voiceId?: string;
}): AudioOrigin {
  const mode: AudioGenMode = input.verb === 'tts' ? 'tts' : input.verb === 'music' ? 'music' : 'generate';
  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : input.verb;
  const params = input.body ? { ...input.body } : { prompt: input.prompt };
  return {
    mode,
    model,
    prompt: input.prompt,
    ...(input.voiceId ? { voiceId: input.voiceId } : {}),
    params,
  };
}

/** Seed Audio 面板一次运行的来源快照：`seedMode` 存进 params，双击时原样回到 text / dub / translate 页签。 */
export function seedAudioOriginOf(mode: SeedAudioMode, form: SeedAudioForm): AudioOrigin {
  const params: Record<string, unknown> = { ...form, refAudio: [...form.refAudio], seedMode: mode };
  const originMode: AudioGenMode = mode === 'text' ? 'generate' : 'dub';
  return {
    mode: originMode,
    model: 'seed-audio',
    prompt: form.text,
    params,
  };
}

/* 会话内「生成文件 → 来源」索引：按文件名记（Saved 副本和项目原文件同名），上限 200 条防无限增长 */
const byName = new Map<string, AudioOrigin>();
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function rememberAudioOrigin(path: string | undefined | null, origin: AudioOrigin | undefined): void {
  if (!path || !origin) return;
  const key = baseName(path);
  if (!key) return;
  if (byName.has(key)) byName.delete(key);
  byName.set(key, origin);
  while (byName.size > 200) {
    const oldest = byName.keys().next().value;
    if (oldest == null) break;
    byName.delete(oldest);
  }
}

export function recallAudioOrigin(...paths: Array<string | undefined | null>): AudioOrigin | undefined {
  for (const path of paths) {
    if (!path) continue;
    const hit = byName.get(baseName(path));
    if (hit) return hit;
  }
  return undefined;
}
