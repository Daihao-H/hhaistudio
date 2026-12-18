/**
 * 本机搜索的页面这一半（纯函数）：素材面板的放大镜用它把主进程问回来的结果收拾成人能看的一列。
 *
 * 口径（用户拍板）：默认列出来的只有图片、音频、视频，别的类型不显示——三个 chip 默认全开，
 * 「其他」这种 chip 根本不出现；关掉的只是这三类里的一类，不会冒出第四类。
 */
import type { HostSearchAnswer, HostSearchHit } from './host';

/** 本机搜索能列的三类。 */
export type SearchKind = 'image' | 'audio' | 'video';

/** chip 的顺序：图片、音频、视频。 */
export const SEARCH_KINDS: readonly SearchKind[] = ['image', 'audio', 'video'];

/** 默认全开（也就是「默认搜出来是图片、音频、视频」）。 */
export function allSearchKinds(): SearchKind[] {
  return [...SEARCH_KINDS];
}

/** 点一下 chip：开着就关，关着就开；三类全关时也照做（列出来会写明「没有选中任何一类」）。 */
export function toggleSearchKind(on: readonly SearchKind[], kind: SearchKind): SearchKind[] {
  return on.includes(kind) ? on.filter((one) => one !== kind) : SEARCH_KINDS.filter((one) => one === kind || on.includes(one));
}

/** 结果里留给这三类的那些（主进程已经滤过一遍，这里是第二道，页面不给第四类留口子）。 */
export function visibleHits(hits: readonly HostSearchHit[], on: readonly SearchKind[]): HostSearchHit[] {
  return (hits ?? []).filter((hit) => Boolean(hit?.kind) && on.includes(hit.kind));
}

/** 一类有多少条：从 `counts` 来（主进程数好的），没有就自己数。 */
export function countOf(answer: HostSearchAnswer | null, kind: SearchKind): number {
  const fromAnswer = answer?.counts?.[kind];
  if (typeof fromAnswer === 'number') return fromAnswer;
  return (answer?.items ?? []).filter((hit) => hit.kind === kind).length;
}

/** 字节数给人看：`—`（不知道）、`812 KB`、`1.4 MB`、`2.3 GB`。 */
export function sizeText(bytes: number | null | undefined): string {
  /* 不知道就是不知道：null / undefined 不能顺着 Number() 变成 0 B */
  if (bytes == null) return '—';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

/**
 * 没有结果时该说哪一句：i18n 里 `media.searchMachine*` 的后半截。
 * `''` 表示有结果（不用说）；查不动的原因照主进程的原话转，不含糊成「出错了」。
 */
export function machineNoteKey(answer: HostSearchAnswer | null): string {
  if (!answer) return 'loading';
  if (answer.ok && answer.items.length) return '';
  if (answer.ok) return 'empty';
  if (answer.reason === 'no-es') return 'noEverything';
  if (answer.reason === 'not-running') return 'notRunning';
  if (answer.reason === 'unsupported') return 'unsupported';
  if (answer.reason === 'denied') return 'denied';
  if (answer.reason === 'timeout') return 'timeout';
  return 'failed';
}

/** 一条结果的两行字：名字一行、文件夹一行（文件夹太长时由样式截断，这里不裁）。 */
export function hitLines(hit: HostSearchHit): { name: string; where: string } {
  return { name: hit?.name || hit?.path || '', where: hit?.folder || '' };
}
