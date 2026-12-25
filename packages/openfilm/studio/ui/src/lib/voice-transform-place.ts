/**
 * 声音转化的结果落到时间轴的哪里（ProjectView.tsx 用它）：
 *
 *   新增一轨 —— 老样子：原片段不动，结果落在它下面的一条新轨上。
 *   替换原片段 —— 达芬奇那样：把原片段自己的声音换掉，一步撤销，原文件还在工程里。
 *
 * 纯算术，不碰 React：这样它能被 node --test 直接验（改坏了会当场红）。
 */

/** 一条结果（服务端给的）：rel 是它落在工程里的相对路径。 */
export interface VoicePlaceFile {
  /** 它在工程里的相对路径（assets/audio/xxx.wav） */
  rel: string;
  /** 它有多长（秒） */
  duration: number;
}

/** 一条目标（时间轴上的那个片段）：位置与它在源文件里的那一段。 */
export interface VoicePlaceTarget {
  /** 它在时间轴上的 clip id */
  clipId: string;
  /** 它在第几条轨道 */
  track: number;
  startMs: number;
  endMs: number;
  /** 它在源文件里的入点（ms） */
  inMs?: number;
  /** 它在源文件里的那一段（秒）：换音色做出来的是这一段 */
  segment?: { in: number; len: number };
}

/** 一条结果与它对应的那一条目标。 */
export interface VoicePlacePair { target: VoicePlaceTarget; file: VoicePlaceFile }

/** props 编辑：换片段的一个字段（studio/server/ops.mjs 的 PropEdit）。 */
export interface VoicePlaceEdit { clip: string; prop: string; value: unknown }

/** 插入一条新轨的编辑（ops.mjs 的 insert）。 */
export interface VoicePlaceInsert {
  op: 'insert';
  clip: { src: string; at: number; time?: [number, number] };
  track: { insert: number };
}

/** 秒，四舍五入到毫秒（film.html 就是这么写的）。 */
const secs = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * 这一档做出来的是「这一段」还是「整段源文件」：换音色与变声都是这一段
 * （变声先把片段那一段剪出来再换音色，长度就是那一段的长）；别的档是整段源文件。
 * @param {string} ability
 * @returns {boolean}
 */
const makesSegment = (ability: string): boolean => ability === 'voice' || ability === 'convert';

/**
 * 原地替换要改的那些字段：换掉源文件；换音色那一档还要换裁剪（新文件正好是这一段）。
 *
 * 别的档做出来的是整段源文件，裁剪不动（只换文件）。
 * @param {readonly VoicePlacePair[]} pairs
 * @param {string} ability
 * @returns {VoicePlaceEdit[]}
 */
export function replaceEdits(pairs: readonly VoicePlacePair[], ability: string): VoicePlaceEdit[] {
  const edits: VoicePlaceEdit[] = [];
  for (const one of pairs) {
    edits.push({ clip: one.target.clipId, prop: 'src', value: one.file.rel });
    const len = makesSegment(ability) ? one.target.segment?.len : null;
    if (len != null && len > 0) {
      edits.push({ clip: one.target.clipId, prop: 'start', value: 0 });
      edits.push({ clip: one.target.clipId, prop: 'end', value: secs(len) });
      /* 新声音已经按屏幕上的长度配好了：片段自己的变速要去掉（不然会再变速一次） */
      edits.push({ clip: one.target.clipId, prop: 'speed', value: 1 });
    }
  }
  return edits;
}

/**
 * 新增一轨：每条结果一条轨，插在它原来那条的下面（前面插过的轨会把后面的往后推）。
 *
 * 换音色做出来的是「这一段」（它已经正好是这一段），所以整段放上去就好；别的档是整段源文件，
 * 按它原来的入点与长度裁一段。
 * @param {readonly VoicePlacePair[]} pairs
 * @param {string} ability
 * @returns {VoicePlaceInsert[]}
 */
export function newTrackInserts(pairs: readonly VoicePlacePair[], ability: string): VoicePlaceInsert[] {
  const inserted: number[] = [];
  const onTrack = new Map<number, number>();
  const ordered = [...pairs].sort((a, b) => a.target.track - b.target.track || a.target.startMs - b.target.startMs);
  return ordered.map((one) => {
    const k = onTrack.get(one.target.track) ?? 0;
    onTrack.set(one.target.track, k + 1);
    /* 原轨道现在的下标：前面插过的轨把它往后推了 */
    let current = one.target.track;
    for (const at of inserted) if (at <= current) current += 1;
    const index = current + 1 + k;
    inserted.push(index);
    const at = Math.max(0, Math.round(one.target.startMs)) / 1000;
    const segment = makesSegment(ability) ? one.target.segment : null;
    if (segment) {
      /* 新文件正好是这一段：整段放上去（它自己就是这个长度） */
      return { op: 'insert', clip: { src: one.file.rel, at }, track: { insert: index } };
    }
    const inSec = Math.max(0, Math.round(one.target.inMs ?? 0)) / 1000;
    const lenSec = Math.max(0.04, (one.target.endMs - one.target.startMs) / 1000);
    const end = one.file.duration > 0 ? Math.min(inSec + lenSec, one.file.duration) : inSec + lenSec;
    const time: [number, number] = [Math.round(inSec * 1000) / 1000, Math.round(end * 1000) / 1000];
    return {
      op: 'insert',
      clip: { src: one.file.rel, at, ...(time[1] > time[0] ? { time } : {}) },
      track: { insert: index },
    };
  });
}