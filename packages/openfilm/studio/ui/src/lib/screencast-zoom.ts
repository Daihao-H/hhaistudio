/**
 * 录屏的「镜头段」在剪辑器里怎么改：把录制里的缩放段读成好懂的几列（源秒 + 焦点百分比 + 倍率），
 * 改完再换回缩放段，写进片段自己的 `scale` / `translate` / 运动模糊关键帧。
 *
 * 覆盖页（`screencast-overlay`）不烘缩放：它每帧从录屏片段自己的 transform 上读镜头（见那一页的 `cameraAt`），
 * 所以这里只要把关键帧写对，光标、波纹、聚光灯就跟着走 —— 改段不必重新生成任何文件。
 */
import { blurKeys, zoomKeys, type ScreencastPlan, type ZoomSegment } from '../../../../src/screencast.mjs';
import { EASES, animationsOf, motionPrefix, withAnimations, writeMotion } from '../../../../src/clip-motion.mjs';

/** 一个镜头段，给人看的单位：秒是**源**片子的秒（不是片段自己的秒），焦点是百分比。 */
export interface ZoomRow {
  fromS: number;
  toS: number;
  /** 0…1：焦点在画面宽/高的哪个比例上。 */
  x: number;
  y: number;
  /** 倍率，1…3。 */
  zoom: number;
}

/** 这一段能写进去的操作（与 `recorded-place` 同一种形状，Timeline 直接交给 `onEditOps`）。 */
export type ZoomOp =
  | { op: 'keyframes'; set: Record<string, string | null> }
  | { op: 'props'; edits: { clip: string; prop: string; value: string }[] };

export const ZOOM_ROW_MIN = 1;
export const ZOOM_ROW_MAX = 3;

const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** 计划里的缩放段 → 面板上的几行。 */
export function zoomRowsOf(plan: Pick<ScreencastPlan, 'zoom' | 'source'>): ZoomRow[] {
  const w = plan.source.width || 1;
  const h = plan.source.height || 1;
  return plan.zoom.map((one) => ({
    fromS: round(one.fromMs / 1000, 3),
    toS: round(one.toMs / 1000, 3),
    x: round(one.x / w, 4),
    y: round(one.y / h, 4),
    zoom: round(one.zoom, 2),
  }));
}

/**
 * 面板上的几行 → 新的缩放段。按起点排好，前一段压到后一段起点上为止（不给两条曲线同时往两个方向走的机会），
 * 太短或倒着的段直接丢掉 —— 与 `readScreencast` 处理录制元数据时同一套规矩。
 */
export function zoomSegmentsOf(rows: readonly ZoomRow[], plan: Pick<ScreencastPlan, 'source' | 'durationMs'>): ZoomSegment[] {
  const w = plan.source.width || 1;
  const h = plan.source.height || 1;
  const lastMs = Math.max(0, plan.durationMs || 0);
  const out: ZoomSegment[] = [];
  for (const row of [...rows].sort((a, b) => a.fromS - b.fromS)) {
    const fromMs = Math.max(0, Math.round(Number(row.fromS) * 1000));
    let toMs = Math.round(Number(row.toS) * 1000);
    if (lastMs > 0) toMs = Math.min(toMs, lastMs);
    if (!(toMs > fromMs)) continue;
    const prev = out[out.length - 1];
    const from = prev && prev.toMs > fromMs ? prev.toMs : fromMs;
    if (!(toMs > from)) continue;
    const x = Math.min(1, Math.max(0, Number(row.x))) * w;
    const y = Math.min(1, Math.max(0, Number(row.y))) * h;
    const zoom = Math.min(ZOOM_ROW_MAX, Math.max(ZOOM_ROW_MIN, Number(row.zoom)));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) continue;
    out.push({ fromMs: from, toMs, x: round(x, 2), y: round(y, 2), zoom: round(zoom, 4) });
  }
  return out;
}

/** 计划换一套缩放段（其余照旧）。 */
export function planWithZoom(plan: ScreencastPlan, rows: readonly ZoomRow[]): ScreencastPlan {
  return { ...plan, zoom: zoomSegmentsOf(rows, plan) };
}

export interface ApplyZoomInput {
  plan: ScreencastPlan;
  /** 要写关键帧的片段。 */
  clip: { id: string; style?: string };
  /** 片段在画面上的尺寸（不是源文件尺寸）。 */
  frame: { width: number; height: number };
  /** 片段从录制的第几秒开始、在条上多长、以几倍速在放。 */
  offsetS?: number;
  lengthS?: number;
  speed?: number;
}

/**
 * 一个片段要写进去的镜头：`scale` / `translate` 关键帧 + 运动模糊（录制开着才有）+ style。
 * 画面留画框时倍率乘进常态 `base`（`1 - 2·padding`），两头的键都回到 `base`，不会一开场跳一下。
 */
export function applyZoomOps({ plan, clip, frame, offsetS = 0, lengthS, speed = 1 }: ApplyZoomInput): ZoomOp[] {
  const base = Math.max(0.2, 1 - 2 * (plan.frame?.padding ?? 0));
  const keys = zoomKeys(plan, frame, { offsetS, lengthS, speed, base });
  if (!keys.scale.length) return [];
  /* 两头补齐：第一段之前、最后一段之后都要回到常态倍率 */
  const seconds = lengthS ?? (plan.durationMs / 1000 - offsetS) / (speed || 1);
  const span = Math.max(0.001, seconds);
  if (keys.scale[0].t > 0) keys.scale.unshift({ t: 0, v: base, ease: 'linear' });
  if (keys.scale[keys.scale.length - 1].t < span) keys.scale.push({ t: span, v: base });
  if (keys.translate[0].t > 0) keys.translate.unshift({ t: 0, v: [0, 0], ease: 'linear' });
  if (keys.translate[keys.translate.length - 1].t < span) keys.translate.push({ t: span, v: [0, 0] });

  const written = writeMotion({ id: clip.id, style: clip.style }, keys);
  const set: Record<string, string | null> = { ...written.keyframes };
  let style = written.style;
  const body = plan.motionBlur ? blurBody(blurKeys(plan, { offsetS, lengthS, speed }), span) : null;
  if (body) {
    const name = `${motionPrefix(clip.id)}--blur`;
    set[name] = body;
    style = withAnimations(style, [...animationsOf(style), `${name} ${round(span)}s linear both`]);
  }
  return [
    { op: 'keyframes', set },
    { op: 'props', edits: [{ clip: clip.id, prop: 'style', value: style }] },
  ];
}

/**
 * 运动模糊的关键帧体：首尾都在 0 上（不然动画的隐式 0% 会拿第一段的值，一开场就是糊的）。
 */
export function blurBody(keys: { t: number; v: number; ease?: string }[], seconds: number): string | null {
  if (!keys.length) return null;
  const list = keys.map((k) => ({ ...k })).sort((a, b) => a.t - b.t);
  if (list[0].t > 0) list.unshift({ t: 0, v: 0 });
  const last = list[list.length - 1];
  if (last.t < seconds) list.push({ t: seconds, v: 0 });
  const d = Math.max(list[list.length - 1].t, 0.001);
  return list.map((k) => {
    const ease = k.ease && k.ease !== 'linear' ? `; animation-timing-function: ${EASES[k.ease as keyof typeof EASES] ?? k.ease}` : '';
    return `${round((k.t / d) * 100, 4)}% { filter: blur(${k.v}px)${ease} }`;
  }).join(' ');
}
