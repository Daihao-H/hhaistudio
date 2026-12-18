/**
 * 「AI 音效」的范围解析、请求拼装与落位规则（V3.6 任务书 D2）。
 *
 * 这一份全是纯函数：画面这一段是怎么来的、送给服务端的请求长什么样、这一段能不能生成、
 * 做出来的音效和画面差多少、能不能落位——都在这里算好，面板与接线只照着画。
 * 放在这里是为了不用浏览器就能验这些规矩（video-sfx-range.test.ts）。
 *
 * 为什么范围分三档：人心里想的那一段，多半先是「我标出来的那段」（入出点）；没有标，就是
 * 「我选中的那段画面」；都没有，就看「播放头下面那一段」。三档都取不到，才说「请选取视频」——
 * 绝不悄悄把整个工程送去生成（那是钱，也是没有意义的一段）。
 *
 * 画面本身有没有音轨都不影响：音效是照着画面做的，原声在不在由它自己决定。
 */

/** 时间轴上的一段画面（时间轴的一个块）。 */
export interface VideoSfxPicture {
  id: string;
  /** 块的种类：画面（video / image）。 */
  kind: string;
  startMs: number;
  endMs: number;
  /** 片段的文件（工程内相对路径）：缩略图与试听都靠它。 */
  src?: string;
  /** film.html 里的片段 id。 */
  clipId?: string;
  /** film.html 的轨道号（画面所在的那条）：音效落位时优先找它下面的空闲音轨。 */
  track?: number;
  /** 片段自己的入点（源文件里的毫秒）：缩略图取的是它那一帧。 */
  inMs?: number;
  title?: string;
}

/** 这一段是怎么来的：面板照它说明白，免得人以为范围是自己定的。 */
export type VideoSfxRangeSource = 'in-out' | 'selection' | 'playhead';

export interface VideoSfxRangeOk {
  ok: true;
  /** 时间轴上的绝对毫秒。 */
  fromMs: number;
  toMs: number;
  source: VideoSfxRangeSource;
  /** 多选时没有明确的范围：面板要摆出拟采用的范围，并允许改时间码。 */
  proposed: boolean;
  /** 这一段画面（入出点或播放头那一段才有）。 */
  picture: VideoSfxPicture | null;
}

export interface VideoSfxRangeEmpty {
  ok: false;
  /** 没有可用的画面：请人先选一段，不要自动上传整个工程。 */
  reason: 'no-picture';
}

export type VideoSfxRange = VideoSfxRangeOk | VideoSfxRangeEmpty;

/** 时间轴交给面板的东西：算出来的范围，和它依据的那几段画面（缩略图从这儿来）。 */
export interface VideoSfxFacts {
  range: VideoSfxRange;
  pictures: VideoSfxPicture[];
}

/** 算范围要知道的：入出点、选中的片段、播放头、看得见的那一段、全部片段。 */
export interface VideoSfxRangeInput {
  /** 入出点（I / O）：时间轴上标出的一段。 */
  inOut?: { startMs: number; endMs: number } | null;
  /** 当前选中的片段。 */
  selected?: readonly VideoSfxPicture[];
  /** 播放头所在的位置。 */
  playheadMs?: number;
  /** 现在看得见的那一段（毫秒）：播放头那一段要看得见才算。 */
  visible?: { fromMs: number; toMs: number } | null;
  /** 时间轴上的全部片段。 */
  pictures?: readonly VideoSfxPicture[];
}

/** 能当「画面」的块：视频与图片。 */
const PICTURE_KINDS = new Set(['video', 'image']);

const isPicture = (block: VideoSfxPicture): boolean =>
  PICTURE_KINDS.has(block.kind) && Number.isFinite(block.startMs) && Number.isFinite(block.endMs)
  && block.endMs > block.startMs;

/** 两段有没有重叠（半开区间）。 */
const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number): boolean => aStart < bEnd && bStart < aEnd;

/** 这一段画面在看得见的范围里吗（没有给定可见范围时，都算看得见）。 */
const isVisible = (visible: { fromMs: number; toMs: number } | null | undefined, block: VideoSfxPicture): boolean => {
  if (!visible) return true;
  return overlaps(block.startMs, block.endMs, visible.fromMs, visible.toMs);
};

/** 这一段里有的那一块画面（入出点可能罩住好几块，取第一块罩住的）。 */
function pictureInside(pictures: readonly VideoSfxPicture[], fromMs: number, toMs: number): VideoSfxPicture | null {
  return pictures.find((block) => overlaps(block.startMs, block.endMs, fromMs, toMs)) ?? null;
}

/**
 * 那一段画面是给谁做的：入出点 → 选中的画面 → 播放头所在（看得见的）画面。
 *
 * 入出点这一段里如果没有画面，就当没有画面（不做「悄悄换成别的范围」的事）：送过去也是空的，
 * 而空的一段会让人以为做出来了。
 */
export function resolveVideoSfxRange(input: VideoSfxRangeInput): VideoSfxRange {
  const pictures = (input.pictures ?? []).filter(isPicture);
  const inOut = input.inOut ?? null;
  if (inOut && Number.isFinite(inOut.startMs) && Number.isFinite(inOut.endMs)
    && inOut.endMs > inOut.startMs && inOut.startMs >= 0) {
    const picture = pictureInside(pictures, inOut.startMs, inOut.endMs);
    if (!picture) return { ok: false, reason: 'no-picture' };
    return { ok: true, fromMs: inOut.startMs, toMs: inOut.endMs, source: 'in-out', proposed: false, picture };
  }
  const selected = (input.selected ?? []).filter(isPicture);
  if (selected.length) {
    const fromMs = Math.min(...selected.map((block) => block.startMs));
    const toMs = Math.max(...selected.map((block) => block.endMs));
    /* 多选：这是「拟采用」的范围，面板要摆出来让人改 */
    return {
      ok: true, fromMs, toMs, source: 'selection', proposed: selected.length > 1,
      picture: selected.length === 1 ? selected[0]! : null,
    };
  }
  const at = input.playheadMs ?? 0;
  const picture = pictures.find((block) => at >= block.startMs && at < block.endMs && isVisible(input.visible, block));
  if (picture) return { ok: true, fromMs: picture.startMs, toMs: picture.endMs, source: 'playhead', proposed: false, picture };
  return { ok: false, reason: 'no-picture' };
}

/** 人改了时间码：还是那一段，只是起止变了（拟采用的标记去掉：它已经是人定的了）。 */
export function videoSfxAdjusted(range: VideoSfxRangeOk, fromMs: number, toMs: number): VideoSfxRangeOk {
  const start = Math.max(0, Math.round(Math.min(fromMs, toMs)));
  const end = Math.max(start + 1, Math.round(Math.max(fromMs, toMs)));
  return { ...range, fromMs: start, toMs: end, proposed: false };
}

/** 这一段有多长（秒）。 */
export function videoSfxSeconds(range: { fromMs: number; toMs: number }): number {
  return Math.max(0, (range.toMs - range.fromMs) / 1000);
}

/** 方舟收的时长：短了没有东西可听，长了它不收（与服务端同一组数）。 */
export const VIDEO_SFX_MIN_SECONDS = 4;
export const VIDEO_SFX_MAX_SECONDS = 360;

export type VideoSfxLimit =
  | { ok: true }
  | { ok: false; code: 'too-long' | 'too-short'; seconds: number };

/** 这一段能不能送去做：超了要人自己缩短，不静默截断，也不拆成多次（多次就是多次计费）。 */
export function videoSfxLimit(range: { fromMs: number; toMs: number }): VideoSfxLimit {
  const seconds = videoSfxSeconds(range);
  if (seconds > VIDEO_SFX_MAX_SECONDS) return { ok: false, code: 'too-long', seconds };
  if (seconds < VIDEO_SFX_MIN_SECONDS) return { ok: false, code: 'too-short', seconds };
  return { ok: true };
}

/** 人补的一句要求：留空也能生成，所以空的就是没有（不是一句空提示词）。 */
export function videoSfxExtraText(text: string | null | undefined): string | undefined {
  const trimmed = (text ?? '').trim();
  return trimmed ? trimmed : undefined;
}

/**
 * 送去做的那次请求：from / to 是工程时间轴上的绝对秒；requestId 是这一次用户动作的号。
 * 同一个动作的重试（断线了、刷新了页面）用同一个号——服务端认它，不会再上一次云；
 * 主动「重新生成」是另一个动作，用新的号（那是一次新的生成，也是一次新的计费）。
 */
export interface VideoSfxRequestBody {
  projectId: string;
  from: number;
  to: number;
  text?: string;
  requestId: string;
}

/** 一次用户动作的请求号：字母数字与短横线（服务端照这个样子收）。 */
export function videoSfxRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return 'req-' + c.randomUUID();
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function videoSfxRequest(
  projectId: string,
  range: { fromMs: number; toMs: number },
  text: string | null | undefined,
  requestId: string,
): VideoSfxRequestBody {
  const body: VideoSfxRequestBody = {
    projectId,
    from: Math.round(range.fromMs / 10) / 100,
    to: Math.round(range.toMs / 10) / 100,
    requestId,
  };
  const extra = videoSfxExtraText(text);
  if (extra) body.text = extra;
  return body;
}

/** 做出来的音效与画面这一段差多少：差多少要看得见，绝不静默变速、循环填满或截断。 */
export interface VideoSfxDurationDiff {
  soundMs: number;
  rangeMs: number;
  diffMs: number;
  same: boolean;
}

export function videoSfxDurationDiff(rangeMs: number, soundSeconds: number): VideoSfxDurationDiff {
  const soundMs = Math.max(0, Math.round(soundSeconds * 1000));
  const diffMs = soundMs - Math.round(rangeMs);
  return { soundMs, rangeMs: Math.round(rangeMs), diffMs, same: diffMs === 0 };
}

/** 生成开始时的工程与范围：结果回来时对一下。 */
export interface VideoSfxStarted {
  projectId: string;
  fromMs: number;
  toMs: number;
}

/** 之间的漂移：工程换了（结果不许写进别的工程），或画面变了（要人核对）。 */
export type VideoSfxDrift = 'project' | 'range' | null;

export function videoSfxDrift(started: VideoSfxStarted | null, now: VideoSfxStarted | null): VideoSfxDrift {
  if (!started || !now) return null;
  if (started.projectId !== now.projectId) return 'project';
  if (started.fromMs !== now.fromMs || started.toMs !== now.toMs) return 'range';
  return null;
}

/**
 * 这一条能不能落位：同一条音效不插两次（重复插入会叠出声）。
 * 在飞的和已经落位的都算：按钮点两下也只落一次。
 */
export function videoSfxCanInsert(inFlight: ReadonlySet<string>, inserted: ReadonlySet<string>, path: string): boolean {
  if (!path) return false;
  return !inFlight.has(path) && !inserted.has(path);
}


/**
 * 这一次生成的画面凭据（V3.7 E1-03）：结果回来时对一遍。
 * 工程、区间、画面片段、来源都变了，就不是同一次画面了：那一条结果只留着给人看，
 * 不许静默落位，也不许盖掉现在这一次的任务。
 */
export interface VideoSfxPictureToken {
  projectId: string;
  fromMs: number;
  toMs: number;
  source: VideoSfxRangeSource;
  pictureId: string | null;
  pictureSrc: string | null;
  track: number | null;
}

/** 现在这一刻的画面凭据（没有范围时是一份空凭据：它跟任何一份都对不上）。 */
export function videoSfxPictureToken(projectId: string, range: VideoSfxRange | null): VideoSfxPictureToken {
  const ok = range && range.ok === true ? range : null;
  return {
    projectId,
    fromMs: ok ? ok.fromMs : -1,
    toMs: ok ? ok.toMs : -1,
    source: ok ? ok.source : 'playhead',
    pictureId: ok?.picture?.id ?? null,
    pictureSrc: ok?.picture?.src ?? null,
    track: ok?.picture?.track ?? null,
  };
}

/** 两份凭据是不是同一次画面。 */
export function videoSfxTokenSame(a: VideoSfxPictureToken | null, b: VideoSfxPictureToken | null): boolean {
  if (!a || !b) return false;
  return a.projectId === b.projectId && a.fromMs === b.fromMs && a.toMs === b.toMs
    && a.source === b.source && a.pictureId === b.pictureId
    && a.pictureSrc === b.pictureSrc && a.track === b.track;
}
