/**
 * 录完「直接放到时间轴」那一组操作：录屏片段落条新轨，镜头跟随写成它自己的关键帧，画框 + 光标 + 聚光灯压成
 * 一页覆盖在它上面。
 *
 * 一次 `edit()` 提交：插入时就把片段的 id 写死（ops 认可一个没被占用的 id），后面的关键帧与覆盖页才能在同一批里
 * 指向它，撤销一步就全退回去。
 *
 * 画框的做法：画面按 `1 - 2·padding` 缩进（`base`），镜头倍率乘在这上面；覆盖页用同一份缩放段把光标摆到位，
 * 并把内框之外遮住 —— 所以镜头推近时内容放大、边框不动，和录屏软件本体一样。
 */
import { readScreencast, type ScreencastPlan } from '../../../../src/screencast.mjs';
import { applyZoomOps } from './screencast-zoom.ts';

export type PlaceOp =
  | { op: 'stage'; w: number; h: number }
  | { op: 'insert'; clip: Record<string, unknown>; at: number; track: { insert: number } }
  | { op: 'keyframes'; set: Record<string, string | null> }
  | { op: 'props'; edits: { clip: string; prop: string; value: string }[] };

export interface RecordedPlaceInput {
  /** 录屏进工程后的路径（`assets/screen.mp4`）。 */
  src: string;
  /** `record.screencast()` 交回的元数据原文。 */
  json: unknown;
  /** 覆盖页在工程里的路径（`assets/screencast.html`），没有就 null。 */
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
  /* 画框的内边距：画面自己缩进这么多，镜头在它上面再乘 */
  const pad = plan?.frame?.padding ?? 0;
  const base = Math.max(0.2, 1 - 2 * pad);
  const ops: PlaceOp[] = [];
  if (!input.stage && stage) ops.push({ op: 'stage', w: stage.w, h: stage.h });
  ops.push({
    op: 'insert',
    clip: { id, src: input.src, time: [0, seconds], ...(box ? { box } : {}), ...(base < 1 ? { style: `scale: ${round(base)}` } : {}) },
    at: Math.max(0, Number(input.atS) || 0),
    track: { insert: 0 },
  });
  /* 镜头跟随：键写在片段自己的秒上；舞台就是它的盒子，所以 frame 就是舞台尺寸 */
  if (plan && stage) {
    ops.push(...applyZoomOps({ plan, clip: { id }, frame: { width: stage.w, height: stage.h }, offsetS: 0, lengthS: seconds }));
  }
  /* 画框 + 光标 + 聚光灯与点击：覆盖页压在上面的一条新轨上，盒子与录屏一致（这一页自己按录制像素画）。
     `data-shot` 指向下面这条录屏：覆盖页每帧到它身上读镜头，所以之后改镜头段，光标与框不用重新生成也跟得上。 */
  const needsOverlay = Boolean(plan && input.overlay && (pad > 0 || plan.cursor.length || plan.spotlight.length || (plan.frame.ripple && plan.clicks.length)));
  if (plan && input.overlay && needsOverlay) {
    ops.push({
      op: 'insert',
      clip: {
        id: freeId(`${id}-marks`, [...taken, id]),
        src: input.overlay,
        time: [0, seconds],
        ...(box ? { box, size: { w: box.w, h: box.h } } : {}),
        attrs: { 'data-shot': id },
      },
      at: Math.max(0, Number(input.atS) || 0),
      track: { insert: 1 },
    });
  }
  return ops;
}

const round = (v: number) => Math.round(v * 10000) / 10000;
