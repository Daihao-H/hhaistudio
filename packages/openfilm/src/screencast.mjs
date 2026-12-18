// @ts-check
/**
 * 录屏元数据 → 时间轴关键帧（T4 的第一块）：Worker 录的时候会把光标轨迹、自动缩放段、点击、聚光灯段都写进
 * `timeline.json`，但它自己的合成器在 `--worker` 形态下不跑（见任务书 1.2）。这里把那份元数据读成一份计划的
 * 形状，并把「镜头跟随鼠标」的缩放段换算成片段自己的 `translate` / `scale` 关键帧 —— 换算是纯粹的算术，写进
 * film 用的是既有的 `writeMotion`（src/clip-motion.mjs），所以预览与导出走的是同一条渲染路径，不需要新的合成器。
 *
 * 坐标口径（本机实测，见任务书 T4 取证）：
 *   · 区域录制时 `regionX/regionY` 是框在桌面上的起点，`sourceWidth/Height` 是框本身的大小（800×600 录出 800×600 的文件）；
 *   · `cursorSamples`、`zoomSegments.focusX/focusY` 是**框内坐标**（框 (100,100)、光标实际 (250..750, 220..580) 时，
 *     记下的是 150..650 / 120..480），所以换算只用 sourceWidth/Height，不再减 regionX/Y。
 */

/** 一段自动缩放（镜头跟随），时间是录制开始起的毫秒，焦点是框内像素。 */
/** @typedef {{ fromMs: number, toMs: number, x: number, y: number, zoom: number }} ZoomSegment */
/** 一次点击：毫秒、框内像素、Worker 的样式码。 */
/** @typedef {{ ms: number, x: number, y: number, style: number }} ClickPoint */
/** 一段聚光灯（Worker 的热键段；自动录制时通常为空）。 */
/** @typedef {{ fromMs: number, toMs: number, x: number, y: number }} SpotlightSegment */

/**
 * @typedef {object} ScreencastPlan
 * @property {{ width: number, height: number }} source 录制文件自己的像素尺寸
 * @property {{ x: number, y: number }} region 录制框在桌面上的起点（框内坐标已经是相对的，这里只作记录）
 * @property {number} durationMs
 * @property {number} fps
 * @property {ZoomSegment[]} zoom
 * @property {ClickPoint[]} clicks
 * @property {SpotlightSegment[]} spotlight
 */

const finite = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const round = (/** @type {number} */ v, /** @type {number} */ d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** 缩放的上限：再大就是模糊的放大，Worker 自己的默认也只有 1.32。 */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;

/**
 * `timeline.json` 的内容 → 计划；读不成（不是对象、没有尺寸）就是 null，调用方按「这个文件没有元数据」处理。
 * 顶层既可能是 Worker 直接写的 `{ schemaVersion, timeline: {...} }`，也可能是 `timeline` 本身，两种都认。
 * @param {unknown} json
 * @returns {ScreencastPlan | null}
 */
export function readScreencast(json) {
  const top = json && typeof json === 'object' ? /** @type {Record<string, any>} */ (json) : null;
  const body = top && typeof top.timeline === 'object' && top.timeline ? top.timeline : top;
  if (!body || typeof body !== 'object') return null;
  const width = Math.round(body.sourceWidth);
  const height = Math.round(body.sourceHeight);
  if (!(width > 0) || !(height > 0)) return null;
  const durationMs = finite(body.durationMs) ? Math.max(0, Math.round(body.durationMs)) : 0;
  const fps = finite(body.fps) && body.fps > 0 ? body.fps : 30;
  /** @type {ZoomSegment[]} */
  const zoom = [];
  for (const raw of Array.isArray(body.zoomSegments) ? body.zoomSegments : []) {
    if (!raw || raw.enabled === false) continue;
    if (![raw.startMs, raw.endMs, raw.focusX, raw.focusY].every(finite)) continue;
    const fromMs = clamp(Math.round(raw.startMs), 0, durationMs || raw.endMs);
    const toMs = clamp(Math.round(raw.endMs), 0, durationMs || raw.endMs);
    if (!(toMs > fromMs)) continue;
    zoom.push({
      fromMs,
      toMs,
      x: clamp(raw.focusX, 0, width),
      y: clamp(raw.focusY, 0, height),
      zoom: clamp(finite(raw.targetZoom) ? raw.targetZoom : 1.32, ZOOM_MIN, ZOOM_MAX),
    });
  }
  zoom.sort((a, b) => a.fromMs - b.fromMs);
  /** @type {ClickPoint[]} */
  const clicks = [];
  for (const raw of Array.isArray(body.clickEvents) ? body.clickEvents : []) {
    /* 实测是 [ms, x, y, style] 这样的数组 */
    if (!Array.isArray(raw) || !finite(raw[0]) || !finite(raw[1]) || !finite(raw[2])) continue;
    clicks.push({ ms: Math.max(0, Math.round(raw[0])), x: raw[1], y: raw[2], style: finite(raw[3]) ? raw[3] : 0 });
  }
  /** @type {SpotlightSegment[]} */
  const spotlight = [];
  /* 聚光灯段常常只有时间（双 Ctrl 那段是我们自己听的，没有坐标）：用最近的光标采样补上位置 */
  const cursor = (Array.isArray(body.cursorSamples) ? body.cursorSamples : [])
    .filter((row) => Array.isArray(row) && finite(row[0]) && finite(row[1]) && finite(row[2]));
  const cursorAt = (ms) => {
    let best = null;
    let bestGap = Infinity;
    for (const row of cursor) {
      const gap = Math.abs(row[0] - ms);
      if (gap < bestGap) { bestGap = gap; best = row; }
    }
    return best;
  };
  for (const raw of Array.isArray(body.focusEvents) ? body.focusEvents : []) {
    if (!raw || !finite(raw.startMs) || !finite(raw.endMs)) continue;
    if (!(raw.endMs > raw.startMs)) continue;
    const at = cursorAt(raw.startMs);
    spotlight.push({
      fromMs: Math.round(raw.startMs),
      toMs: Math.round(raw.endMs),
      x: finite(raw.focusX) ? raw.focusX : finite(raw.centerX) ? raw.centerX : at ? at[1] : width / 2,
      y: finite(raw.focusY) ? raw.focusY : finite(raw.centerY) ? raw.centerY : at ? at[2] : height / 2,
    });
  }
  /* 两段叠在一起时收后一段的起点，保证一条曲线不会同时往两个方向走 */
  for (let i = 1; i < zoom.length; i += 1) {
    if (zoom[i].fromMs < zoom[i - 1].toMs) zoom[i].fromMs = zoom[i - 1].toMs;
    if (!(zoom[i].toMs > zoom[i].fromMs)) zoom.splice(i, 1), i -= 1;
  }
  return {
    source: { width, height },
    region: { x: finite(body.regionX) ? body.regionX : 0, y: finite(body.regionY) ? body.regionY : 0 },
    durationMs,
    fps,
    zoom,
    clicks,
    spotlight,
  };
}

/**
 * 镜头跟随的坡度：从整幅画面推到目标倍率用这么久，退出也用这么久；段比两倍坡度还短时各占一半。
 * @param {number} fromMs @param {number} toMs
 */
function rampsOf(fromMs, toMs) {
  const span = toMs - fromMs;
  const ramp = Math.min(450, span / 2);
  return { inMs: fromMs + ramp, outMs: toMs - ramp };
}

/**
 * 把缩放段换算成一段片段自己的关键帧（`translate` 与 `scale`，秒是片段自己的秒）。
 *
 * 算式：元素绕中心缩放 `z` 之后，框内 (u, v) 这一点落在 `中心 + z·((u-0.5)·W, (v-0.5)·H)`；要把它挪回中心，
 * 平移量就是它的相反数（CSS 的 `translate` 与 `scale` 是两个独立属性，先缩放后平移，原点在中心）。
 *
 * @param {ScreencastPlan} plan
 * @param {{ width: number, height: number }} frame 片段在画面上的尺寸（不是源文件尺寸）
 * @param {{ offsetS?: number, lengthS?: number, speed?: number }} [where] 片段从录制的第几秒（源秒）开始、在片子上有多长、
 * 	以几倍速在放（`speed` 是源毫秒对片子毫秒的比，与 film.html 的 `speed` 同一个意思；缺省 1）
 * @returns {{ translate: { t: number, v: [number, number], ease?: string }[], scale: { t: number, v: number, ease?: string }[] }}
 */
export function zoomKeys(plan, frame, where = {}) {
  /** @type {{ t: number, v: [number, number], ease?: string }[]} */
  const translate = [];
  /** @type {{ t: number, v: number, ease?: string }[]} */
  const scale = [];
  const offsetS = Math.max(0, where.offsetS ?? 0);
  const lengthS = where.lengthS;
  /* 变速的片段：段的时间是**源**时间，键要落在片段自己的钟上，所以先减起点再除以速度。
     有 speedCurve（非匀速）时换算是条曲线，这里不做——调用方看得到，会拒绝这一项。 */
  const speed = Number.isFinite(where.speed) && Number(where.speed) > 0 ? Number(where.speed) : 1;
  const fit = (/** @type {number} */ t) => {
    const at = round(Math.max(0, t), 3);
    return lengthS === undefined ? at : round(Math.min(at, Math.max(0, lengthS)), 3);
  };
  /* 源毫秒 → 片段自己的秒 */
  const localOf = (/** @type {number} */ ms) => (ms / 1000 - offsetS) / speed;
  for (const seg of plan.zoom) {
    const u = clamp(seg.x / plan.source.width, 0, 1);
    const v = clamp(seg.y / plan.source.height, 0, 1);
    const z = clamp(seg.zoom, ZOOM_MIN, ZOOM_MAX);
    const tx = round(-z * (u - 0.5) * frame.width, 2);
    const ty = round(-z * (v - 0.5) * frame.height, 2);
    const { inMs, outMs } = rampsOf(seg.fromMs, seg.toMs);
    const start = fit(localOf(seg.fromMs));
    const into = fit(localOf(inMs));
    const outOf = fit(localOf(outMs));
    const end = fit(localOf(seg.toMs));
    /* 段整段落在片段之外：跳过（不然会在 0 秒堆出一串同样的键） */
    if (end <= start && lengthS !== undefined && end <= 0) continue;
    if (lengthS !== undefined && start >= lengthS) continue;
    scale.push({ t: start, v: 1, ease: 'ease-in-out' });
    scale.push({ t: into, v: z });
    scale.push({ t: outOf, v: z, ease: 'ease-in-out' });
    scale.push({ t: end, v: 1 });
    translate.push({ t: start, v: [0, 0], ease: 'ease-in-out' });
    translate.push({ t: into, v: [tx, ty] });
    translate.push({ t: outOf, v: [tx, ty], ease: 'ease-in-out' });
    translate.push({ t: end, v: [0, 0] });
  }
  return { translate: dedupe(translate), scale: dedupe(scale) };
}

/** 同一秒上重复的键只留最后一个（相邻两段缩放首尾相接时会出现）。 */
function dedupe(/** @type {{ t: number, v: any, ease?: string }[]} */ keys) {
  /** @type {Map<number, { t: number, v: any, ease?: string }>} */
  const byTime = new Map();
  for (const key of keys.sort((a, b) => a.t - b.t)) byTime.set(key.t, key);
  return [...byTime.values()];
}

/**
 * 一段片段要写进去的东西：`writeMotion` 的入参（style 与 film 的 @keyframes），没有缩放段时是 null。
 * @param {{ id: string, style?: string }} clip
 * @param {ScreencastPlan} plan
 * @param {{ width: number, height: number }} frame
 * @param {{ offsetS?: number, lengthS?: number }} [where]
 * @param {(clip: { id: string, style?: string }, motion: any) => { style: string, keyframes: Record<string, string | null> }} write
 */
export function zoomWrite(clip, plan, frame, where, write) {
  const keys = zoomKeys(plan, frame, where);
  if (!keys.scale.length) return null;
  return write(clip, keys);
}
