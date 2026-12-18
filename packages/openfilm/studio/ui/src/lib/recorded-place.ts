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
import { blurKeys, readScreencast, zoomKeys, type ScreencastPlan } from '../../../../src/screencast.mjs';
import { EASES, animationsOf, motionPrefix, withAnimations, writeMotion } from '../../../../src/clip-motion.mjs';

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
 * 关键帧两头补上 `base`：有缩放段时第一段前面、最后一段后面都要回到常态倍率（不然动画的隐式 0% 是 1，
 * 一开场会"跳"一下）。
 */
function withBase(
  keys: { translate: { t: number; v: [number, number]; ease?: string }[]; scale: { t: number; v: number; ease?: string }[] },
  base: number,
  seconds: number,
) {
  const scale = [...keys.scale];
  const translate = [...keys.translate];
  if (!scale.length || scale[0].t > 0) scale.unshift({ t: 0, v: base, ease: 'linear' });
  if (!scale.length || scale[scale.length - 1].t < seconds) scale.push({ t: seconds, v: base });
  if (!translate.length || translate[0].t > 0) translate.unshift({ t: 0, v: [0, 0], ease: 'linear' });
  if (!translate.length || translate[translate.length - 1].t < seconds) translate.push({ t: seconds, v: [0, 0] });
  return { translate, scale };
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
    const keys = withBase(zoomKeys(plan, { width: stage.w, height: stage.h }, { offsetS: 0, lengthS: seconds, base }), base, seconds);
    const written = writeMotion({ id }, keys);
    const set: Record<string, string | null> = { ...written.keyframes };
    let style = written.style;
    /* 运动模糊：一条自己的动画（`<id>--blur`），坡度与镜头同一段——推到位最糊，停住就清楚 */
    const body = plan.motionBlur ? blurBody(blurKeys(plan, { offsetS: 0, lengthS: seconds }), seconds) : null;
    if (body) {
      const name = `${motionPrefix(id)}--blur`;
      set[name] = body;
      style = withAnimations(style, [...animationsOf(style), `${name} ${round(seconds)}s linear both`]);
    }
    ops.push({ op: 'keyframes', set });
    /* style 里原有的 `transform: scale(base)` 会被动画盖住（动画优先级更高），留着是为了没动画时也对 */
    ops.push({ op: 'props', edits: [{ clip: id, prop: 'style', value: style }] });
  }
  /* 画框 + 光标 + 聚光灯与点击：覆盖页压在上面的一条新轨上，盒子与录屏一致（这一页自己按录制像素画） */
  const needsOverlay = Boolean(plan && input.overlay && (pad > 0 || plan.cursor.length || plan.spotlight.length || (plan.frame.ripple && plan.clicks.length)));
  if (plan && input.overlay && needsOverlay) {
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

/**
 * 运动模糊的关键帧体：`0% { filter: blur(0px) } … 100% { filter: blur(0px) }`。首尾都要在 0 上，
 * 不然动画的隐式 0% 会拿第一段的值，一开场就是糊的。
 */
function blurBody(keys: { t: number; v: number; ease?: string }[], seconds: number): string | null {
  if (!keys.length) return null;
  const list = keys.map((k) => ({ ...k })).sort((a, b) => a.t - b.t);
  if (list[0].t > 0) list.unshift({ t: 0, v: 0 });
  const last = list[list.length - 1];
  if (last.t < seconds) list.push({ t: seconds, v: 0 });
  const d = Math.max(list[list.length - 1].t, 0.001);
  const lines = list.map((k) => {
    const ease = k.ease && k.ease !== 'linear' ? `; animation-timing-function: ${EASES[k.ease as keyof typeof EASES] ?? k.ease}` : '';
    return `${round((k.t / d) * 100)}% { filter: blur(${k.v}px)${ease} }`;
  });
  return lines.join(' ');
}

const round = (v: number) => Math.round(v * 10000) / 10000;
