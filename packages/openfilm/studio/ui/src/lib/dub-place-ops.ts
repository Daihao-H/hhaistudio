/**
 * 「多人脚本」批量铺轨的纯函数计划器：给一组已生成好的句子构造一次 `edit` 的 Op 列表。
 *
 * - 有未锁音轨时复用第一根；一根音轨都没有时在文档末尾开一根；只有锁定音轨时返回 `all-tracks-locked` 交给调用方提示。
 * - 数字 `track` 直接索引 `value.tracks`，第一句 `{ insert: n }` 新建轨道与后续数字 `track: n` 指向同一根，不漂移。
 * - 字幕 `captions` op 放在所有音频 insert 之后（其 `at: 0` 是轨道插入下标而非时间偏移）。
 * - 每个片段写各自的 `data-audio` 来源快照，双击可回到配音工作台预填该句台词与音色。
 * - 整批返回一个 `ops` 数组，由调用方一次 `edit` 提交，因此只需一次撤销。
 */
import type { Op } from '../api.ts';
import { audioMetaFor, withAudioMetaOps } from './audio-node/audio-gen-place.ts';
import type { EditTrack } from './timeline-edit.ts';
import type { DubScriptPlaceInput } from './dub-script-api.ts';

export type DubPlacePlan =
  | { ok: true; ops: Op[] }
  | { ok: false; code: 'empty' | 'all-tracks-locked' };

export function buildDubScriptPlaceOps(
  model: readonly EditTrack[],
  input: DubScriptPlaceInput,
  metaIdFor?: (index: number) => string,
): DubPlacePlan {
  if (!input.items.length) return { ok: false, code: 'empty' };
  const soundTracks = model.filter((tr) => tr.role === 'audio' && !tr.locked && !tr.captions);
  if (!soundTracks.length && model.some((tr) => tr.role === 'audio')) return { ok: false, code: 'all-tracks-locked' };
  const reuseIndex = soundTracks.length ? soundTracks[0].index : null;
  const docTrackCount = model.reduce((max, tr) => Math.max(max, tr.index + 1), 0);
  const ops: Op[] = [];
  input.items.forEach((item, index) => {
    const durSec = Math.max(0.05, Math.round(item.durationMs) / 1000);
    const atSec = Math.max(0, Math.round(item.startMs) / 1000);
    const base: Op = reuseIndex != null
      ? { op: 'insert', track: reuseIndex, at: atSec, clip: { src: item.path, time: [0, durSec] } }
      : index === 0
        ? { op: 'insert', track: { insert: docTrackCount }, at: atSec, clip: { src: item.path, time: [0, durSec] } }
        : { op: 'insert', track: docTrackCount, at: atSec, clip: { src: item.path, time: [0, durSec] } };
    const metaId = metaIdFor ? metaIdFor(index) : `dub-${Date.now().toString(36)}-${index.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    ops.push(...withAudioMetaOps([base], audioMetaFor(metaId, item.origin)));
  });
  if (input.withCaptions && input.vttSrc) {
    ops.push({ op: 'captions', at: 0, captions: { src: input.vttSrc, kind: 'captions', label: input.label } });
  }
  return { ok: true, ops };
}
