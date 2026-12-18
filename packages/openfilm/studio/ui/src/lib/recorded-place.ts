/**
 * 录完「直接放到时间轴」那一组操作：录屏片段落条新轨，镜头跟随写成它自己的关键帧，聚光灯覆盖页压在它上面。
 *
 * 一次 `edit()` 提交：插入时就把片段的 id 写死（ops 认可一个没被占用的 id），后面的关键帧与覆盖页才能在同一批里
 * 指向它，撤销一步就全退回去。
 */
import { readScreencast, zoomKeys, type ScreencastPlan } from '../../../../src/screencast.mjs';
import { writeMotion } from '../../../../src/clip-motion.mjs';

export type PlaceOp =
  | { op: 'stage'; w: number; h: number }
  | { op: 'insert'; clip: Record<string, unknown>; at: number; track: { insert: number } }
  | { op: 'keyframes'; set: unknown }
  | { op: 'props'; edits: unknown[] };

export interface RecordedPlaceInput {
  /** 录屏进工程后的路径（`assets/screen.mp4`）。 */
  src: string;
  /** `record.screencast()` 交回的元数据原文。 */
  json: unknown;
  /** 覆盖页在工程里的路径（`assets/spotlight.html`），没有就 null。 */
  overlay?: string | null;
  /** 片子现在的舞台；空片子传 null，会按录制尺寸立一个。 */
  stage: { w: number; h: number } | null;
  /** 放在时间轴的哪一秒。 */
  atS: number;
  /** 已经用掉的片段 id：新 id 不能撞上。 */
  taken?: readonly string[];
}

/** 文件名 → 一个能当 id 的尾巴（只留字母数字与连字符）。 */
function stemOf(src: string): string {
  const name = String(src).replace(/\\/g, '/').split('/').pop() ?? 'recording';
  const stem = name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return stem || 'recording';
}

/** 一个没被占用的 id。 */
function freeId(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let i = 2; i < 100; i += 1) if (!taken.includes(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${taken.length + 1}`;
}

/**
 * 这一次「放到时间轴」要提交的操作；元数据读不成也要能放（只是没有镜头跟随与覆盖页），所以只有 `src` 是必需的。
 */
export function recordedPlaceOps(input: RecordedPlaceInput): PlaceOp[] {
  const plan: ScreencastPlan | null = readScreencast(input.json);
  const taken = input.taken ?? [];
  const stage = input.stage ?? (plan ? { w: plan.source.width, h: plan.source.height } : null);
  /* a clip has to know the length it plays: the recording's own, else what the metadata says */
  const seconds = Math.max(0.05, Number(((plan?.durationMs ?? 0) / 1000).toFixed(3)) || 0.05);
  const id = freeId(`screen-${stemOf(input.src)}`, taken);
  const box = stage ? { x: 0, y: 0, w: stage.w, h: stage.h } : undefined;
  const ops: PlaceOp[] = [];
  if (!input.stage && stage) ops.push({ op: 'stage', w: stage.w, h: stage.h });
  ops.push({
    op: 'insert',
    clip: { id, src: input.src, time: [0, seconds], ...(box ? { box } : {}) },
    at: Math.max(0, Number(input.atS) || 0),
    track: { insert: 0 },
  });
  /* 镜头跟随：键写在片段自己的秒上；舞台就是它的盒子，所以 frame 就是舞台尺寸 */
  if (plan && plan.zoom.length && stage) {
    const keys = zoomKeys(plan, { width: stage.w, height: stage.h }, { offsetS: 0, lengthS: seconds });
    if (keys.scale.length) {
      const written = writeMotion({ id }, keys);
      ops.push({ op: 'keyframes', set: written.keyframes });
      ops.push({ op: 'props', edits: [{ clip: id, prop: 'style', value: written.style }] });
    }
  }
  /* 聚光灯与点击：覆盖页压在上面的一条新轨上，盒子与录屏一致 */
  if (plan && input.overlay && (plan.spotlight.length || plan.clicks.length)) {
    ops.push({
      op: 'insert',
      clip: {
        id: freeId(`${id}-marks`, [...taken, id]),
        src: input.overlay,
        time: [0, seconds],
        ...(box ? { box, size: { w: box.w, h: box.h } } : {}),
      },
      at: Math.max(0, Number(input.atS) || 0),
      track: { insert: 1 },
    });
  }
  return ops;
}
