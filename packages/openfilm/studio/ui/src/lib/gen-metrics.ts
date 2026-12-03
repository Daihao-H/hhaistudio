/**
 * 「生成实测」那几个数：怎么从一条运行记录算出人读得懂的耗时与速度。
 *
 * 抽成纯函数是为了能被测（lib/gen-metrics.test.ts）：这三处最容易出错，也最不该出错 ——
 *  - 命中缓存的那次**不是一次生成**：不能显示成「30 毫秒极速生成」。
 *  - 冷启动要拆成两段：进程冷启动与「把权重搬进显存」不是一回事（12 GB 卡上后者常常是大头）。
 *  - 服务端还没给的字段一律缺省，**不拿旧字段凑**：旧版服务端只给 cold 与四段耗时。
 */
import type { MossMetrics } from '@/api';

export type Run = MossMetrics['runs'][number];

/** 毫秒 → 人读的时长（ms / s / min）。 */
export function msFormat(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value < 1000) return `${Math.round(value)} ms`;
  const s = value / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** 这一条是出图还是视频（服务端还没给 kind 时按出图算 —— 那是本地引擎的默认）。 */
export function kindOf(run: Run): 'image' | 'video' {
  return run.kind === 'video' ? 'video' : 'image';
}

/**
 * 这一次算不算「冷」：搬权重最贵，所以先看它；服务端没给就退回进程冷启动，再退回旧版的 cold。
 * 三态：true = 搬了权重；false = 量到了、没搬（热跑）；null = 量不到（`modelCold===false`
 * 且 `modelLoadMs===null`）—— 那是第三态，不能当热跑算（契约 §3.2 坑一）。
 */
export function coldOf(run: Run): boolean | null {
  /* 旧版服务端没有 modelCold：只能退回老的判据（那时也分不出「量不到」） */
  if (typeof run.modelCold !== 'boolean') {
    if (typeof run.processCold === 'boolean') return run.processCold;
    return Boolean(run.cold);
  }
  if (run.modelCold) return true;
  /* modelCold===false 有两种可能：真热跑，或者根本没量到。只有 modelLoadMs 是数字才算量到了。 */
  return typeof run.durations?.modelLoadMs === 'number' ? false : null;
}

/** 命中缓存：这一次没有重新生成。 */
export function cacheHitOf(run: Run): boolean {
  return run.cacheHit === true;
}

/** 这一条有没有跑完（失败或取消的不算一次生成）。 */
export function doneOf(run: Run): boolean {
  return run.state === 'done';
}

/** 一条记录用到的几个数（服务端没给的，就是空）。 */
export function runNumbers(run: Run) {
  const d = run.durations ?? ({} as Run['durations']);
  const total = typeof d.totalMs === 'number' ? d.totalMs : null;
  const load = typeof d.modelLoadMs === 'number' ? d.modelLoadMs : null;
  /* 权重搬进显存的那一段：服务端没给时退回到「进程启动」那一段（并标明这不是同一件事） */
  const startup = typeof d.startupMs === 'number' ? d.startupMs : null;
  const coldPart = load ?? startup;
  const sampling = typeof d.samplingMs === 'number' ? d.samplingMs : null;
  const steps = typeof run.steps === 'number' && run.steps > 0 ? run.steps : null;
  const secondsPerStep = sampling !== null && steps ? sampling / 1000 / steps : null;
  const megapixels = run.size && run.size.width > 0 && run.size.height > 0 ? (run.size.width * run.size.height) / 1_000_000 : null;
  const perMpx = megapixels !== null && sampling !== null && sampling > 0 ? megapixels / (sampling / 1000) : null;
  const share = coldPart !== null && total !== null && total > 0 ? Math.round((coldPart / total) * 100) : null;
  return { total, load, startup, coldPart, sampling, secondsPerStep, perMpx, share };
}

/**
 * 一眼看懂这台机器：上次冷启动多久、上次热跑多久、每步多少秒。
 *
 * 只算**跑完**的，且**命中缓存的那次不算** —— 那 30 毫秒是「没重画」的时间，
 * 混进来会把「热跑 30 毫秒」这种假话摆在速览上。
 *
 * 「冷/热」按三态挑：`coldOf()===true` 才是冷，`===false` 才是热；
 * `===null`（量不到）两条都不算 —— 宁可不显示，也不把「量不到」说成热跑（契约 §7.2 第 4 条）。
 */
export function overviewOf(list: Run[]) {
  const newest = (a: Run, b: Run) => b.endedAt - a.endedAt;
  const rows = list
    .filter((one) => doneOf(one) && !cacheHitOf(one))
    .sort(newest)
    .map((one) => ({ run: one, n: runNumbers(one) }));
  const cold = rows.find((one) => coldOf(one.run) === true) ?? null;
  const warm = rows.find((one) => coldOf(one.run) === false) ?? null;
  /* 秒/步只对出图成立：视频的一次采样是整段片子，按步数摊出来是另一个量纲（那边要看帧数，服务端还没给） */
  const sampled = rows.find((one) => one.n.sampling !== null && kindOf(one.run) === 'image') ?? null;
  return {
    cold: cold ? cold.n : null,
    warm: warm ? warm.n : null,
    step: sampled ? sampled.n.secondsPerStep : null,
  };
}
