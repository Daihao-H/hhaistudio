/**
 * 「统一响度」的结果怎么写回时间轴：每个片段的音量要**设成**一个绝对的值，不是把它乘在现在的音量上。
 *
 * 量的是**文件**的响度（源文件在磁盘上是什么电平），所以基准是文件自己的电平；片段现在挂着多少音量与它无关。
 * 这就是为什么同一段再量一次、再写一次，音量必须还是同一个数 —— 早先的写法是「现在的音量 × 增益」，
 * 于是第二遍又加了一遍（1.799 → 3.236，实际响度从 −16 dB 跑到了 −10.9 dB）。
 *
 * 纯函数：算的部分不碰界面，也不碰时间轴（谁有多大音量由外面给进来）。
 */
import { normalizeVolume } from './loudness.ts';

/** One clip's loudness measurement and the volume it has now. */
export interface GainClip {
  /** the clip it is about */
  clipId: string;
  /** what its file measures now (RMS dB) */
  rmsDb: number;
  /** where it should be heard (RMS dB) */
  targetDb: number;
  /** the clip's volume now; null when the clip has no volume at all (a picture, a muted video) */
  current: number | null;
}

/** What to do with one clip. */
export type GainState =
  /** write this volume */
  | 'set'
  /** it is already at the target: nothing to write */
  | 'already'
  /** the clip has no volume to change */
  | 'no-volume'
  /** the file is silent: there is nothing to bring up */
  | 'silent'
  /** the target is past what a clip can have; it is set as loud as it goes */
  | 'capped';

/** What one clip's loudness result means for its volume. */
export interface GainPlan {
  clipId: string;
  state: GainState;
  /** the volume to write (only when there is one to write) */
  volume: number | null;
  /** how many dB it still misses when the volume is at its loudest (only when 'capped') */
  shortfallDb: number | null;
}

/** The volume to write for one clip, and why. */
export function planGain(clip: GainClip): GainPlan {
  if (clip.current == null) return { clipId: clip.clipId, state: 'no-volume', volume: null, shortfallDb: null };
  const plan = normalizeVolume(clip.rmsDb, clip.targetDb);
  if ('silent' in plan) return { clipId: clip.clipId, state: 'silent', volume: null, shortfallDb: null };
  if (plan.reached === false) {
    const shortfallDb = Math.round((clip.targetDb - plan.lufs) * 10) / 10;
    return { clipId: clip.clipId, state: 'capped', volume: plan.volume, shortfallDb };
  }
  const same = Math.round(plan.volume * 1000) / 1000 === Math.round(clip.current * 1000) / 1000;
  if (same) return { clipId: clip.clipId, state: 'already', volume: null, shortfallDb: null };
  return { clipId: clip.clipId, state: 'set', volume: plan.volume, shortfallDb: null };
}

/** What a batch of loudness results means: what to write, and what to tell the person about the rest. */
export function planGains(clips: readonly GainClip[]): {
  plans: GainPlan[];
  /** the volumes to write */
  writes: { clipId: string; volume: number }[];
  /** how many clips were already at the target */
  already: number;
  /** how many clips could not reach it (at their loudest) */
  capped: number;
  /** the dB they still miss (the worst of them) */
  shortfallDb: number | null;
  /** how many clips could not be changed at all */
  noVolume: number;
} {
  const plans = clips.map(planGain);
  const writes = plans
    .filter((one): one is GainPlan & { volume: number } => (one.state === 'set' || one.state === 'capped') && one.volume != null)
    .map((one) => ({ clipId: one.clipId, volume: one.volume }));
  const capped = plans.filter((one) => one.state === 'capped');
  const shortfalls = capped.map((one) => one.shortfallDb ?? 0);
  return {
    plans,
    writes,
    already: plans.filter((one) => one.state === 'already').length,
    capped: capped.length,
    shortfallDb: shortfalls.length ? Math.max(...shortfalls) : null,
    noVolume: plans.filter((one) => one.state === 'no-volume' || one.state === 'silent').length,
  };
}
