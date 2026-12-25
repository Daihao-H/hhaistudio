/**
 * 新生成音频落轨时的来源元数据（`data-audio`）。
 *
 * 记录挂在片段属性上（`film.html` 的 `data-[a-z0-9-]+` 规则会保留，服务端 `ops.mjs` 插入片段也会原样复制），
 * 双击片段时由 `audio-jump.ts` 的 `audioClipJumpIntent` 读取并跳到唯一生成工作台预填。
 *
 * 旧的独立 Seed Audio 弹窗表单/插入方式/字幕切分助手已随弹窗合一退役删除，这里只保留生产在用的两个纯函数。
 */
import type { Op } from '../../api.ts';
import { audioMetaAttrs, type AudioNodeMeta, type AudioOrigin } from './audio-node-meta.ts';

/** 片段的来源记录：本次生成任务 id、来源标识与生成请求快照。 */
export function audioMetaFor(taskId: string, origin: AudioOrigin): AudioNodeMeta {
  return { id: taskId, source: 'seedaudio', origin };
}

/**
 * 给计划里每个 `insert` 片段附上来源记录；片段已有的其它属性原样保留，也不修改传入的 plan 本身。
 */
export function withAudioMetaOps(ops: readonly Op[], meta: AudioNodeMeta): Op[] {
  const attrs = audioMetaAttrs(meta);
  return ops.map((op) => (op.op === 'insert' && op.clip
    ? { ...op, clip: { ...op.clip, attrs: { ...(op.clip.attrs ?? {}), ...attrs } } }
    : op));
}
