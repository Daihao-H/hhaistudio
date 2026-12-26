/**
 * record-zoom.mjs — 自动推镜段：从光标轨迹 + 点击算出"镜头该往哪儿推"
 *
 * 为什么我们自己算：这套元数据原先由 Tools3000 Worker（GPL）算好塞进 timeline.json，换成 wgc-capture 以后
 * 采集进程只给画面，推镜得自己造，否则 readScreencast 读到的 zoomSegments 是空的，自动推镜这个能力就丢了。
 *
 * 算法（都是可解释的阈值，不是模型）：
 *   1. 停留：光标连续 holdMs 毫秒没离开某个半径（radius）范围，就记一段——镜头往它停的地方推
 *      （前提：整段里光标确实动过。光标从头到尾没挪窝时没有"在看哪儿"，不推镜——满片长的推镜会裁掉一圈画面）
 *   2. 点击：一次点击若没落在任何停留段里，自己成为一段（镜头推到点的地方，波纹也在那儿）
 *   3. 合并：重叠或间隔小于 gapMs 的相邻段并成一段，每段前后各留一点余量（preMs/postMs），太短的丢掉
 *   4. 焦点取这段的形心；倍率固定 ZOOM_DEFAULT——和上游 Worker 的默认一致，面板上还能手改
 *
 * 输出与 Worker 的 zoomSegments 同形（startMs/endMs/focusX/focusY/targetZoom，坐标是**框内像素**）。
 */

/** 推镜倍率：上游 Worker 的默认值，也是"能看清又不太糊"的常用档。 */
export const ZOOM_DEFAULT = 1.32;
/** 一段停留要被认成"镜头该过来"的最短时长。 */
export const HOLD_MS = 1200;
/** 停留半径：短边的这个比例，再小就是手抖，再大就分不清在看哪。 */
export const RADIUS_RATIO = 0.07;
/** 一段在时间轴上最少占多长，短过这个的推镜只会让画面抖一下。 */
export const MIN_SEGMENT_MS = 700;
/** 相邻两段隔得比这个近就并起来，免得镜头来回抽。 */
export const MERGE_GAP_MS = 400;
/** 每段前后留的余量：镜头要早一点动、晚一点回。 */
export const PRE_MS = 250;
export const POST_MS = 600;

const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * @param {{ cursor?: unknown[][], clicks?: unknown[][], width: number, height: number, durationMs: number, holdMs?: number, radius?: number }} input
 * @returns {Array<{startMs: number, endMs: number, focusX: number, focusY: number, targetZoom: number}>}
 */
export function suggestZoomSegments({ cursor = [], clicks = [], width, height, durationMs, holdMs = HOLD_MS, radius }) {
  const w = Math.max(1, Math.round(num(width) ?? 1));
  const h = Math.max(1, Math.round(num(height) ?? 1));
  const total = Math.max(0, Math.round(num(durationMs) ?? 0));
  /* 片长未知（0）时不当成"立刻就结束了"：那是元数据缺项，不是 0 毫秒的片 */
  const horizon = total > 0 ? total : Infinity;
  const near = Math.max(40, Math.round(num(radius) ?? Math.min(w, h) * RADIUS_RATIO));

  const points = [];
  for (const row of Array.isArray(cursor) ? cursor : []) {
    if (!Array.isArray(row)) continue;
    const ms = num(row[0]);
    const x = num(row[1]);
    const y = num(row[2]);
    if (ms === null || x === null || y === null) continue;
    points.push({ ms, x, y });
  }
  points.sort((a, b) => a.ms - b.ms);

  /** @type {Array<{startMs: number, endMs: number, x: number, y: number}>} */
  const raw = [];

  /* 0) 光标整段都没挪出过自己的方圆：没有"在看哪儿"这回事，别推镜。
     旧 Worker 在这种静止光标上给的 zoomSegments 是空的；而推一段满片长的 1.32 倍会让整段画面被裁掉一圈边框
     （screencast.mjs 的 zoomStateAt 直接拿它当缩放关键帧），所以这里必须空着——点击仍然单独成段（下面第 2 步）。 */
  const moved = points.some((one) => Math.abs(one.x - points[0].x) > near || Math.abs(one.y - points[0].y) > near);

  /* 1) 停留段：从每个点往后看，还在同一个方圆 near 像素里就算同一次停留 */
  for (let i = 0; moved && i < points.length; i += 1) {
    const first = points[i];
    let sumX = first.x;
    let sumY = first.y;
    let count = 1;
    let lastMs = first.ms;
    for (let j = i + 1; j < points.length; j += 1) {
      const next = points[j];
      if (Math.abs(next.x - first.x) > near || Math.abs(next.y - first.y) > near) break;
      if (next.ms - first.ms > horizon || next.ms - lastMs > HOLD_MS * 2) break; // 中间断太久的采样不算连续
      sumX += next.x;
      sumY += next.y;
      count += 1;
      lastMs = next.ms;
      i = j; // 已经吃进来的点不用再当起点
    }
    if (lastMs - first.ms >= holdMs) raw.push({ startMs: first.ms, endMs: lastMs, x: sumX / count, y: sumY / count });
  }

  /* 2) 点击：没落在任何停留段里的，自己开一段 */
  for (const row of Array.isArray(clicks) ? clicks : []) {
    if (!Array.isArray(row)) continue;
    const ms = num(row[0]);
    const x = num(row[1]);
    const y = num(row[2]);
    if (ms === null || x === null || y === null) continue;
    if (raw.some((one) => ms >= one.startMs - POST_MS && ms <= one.endMs + POST_MS)) continue;
    raw.push({ startMs: ms - PRE_MS, endMs: ms + POST_MS + 300, x, y });
  }
  if (!raw.length) return [];

  /* 3) 合并、留余量、夹在片长里 */
  raw.sort((a, b) => a.startMs - b.startMs);
  /** @type {Array<{startMs: number, endMs: number, x: number, y: number}>} */
  const merged = [];
  for (const one of raw) {
    const last = merged.at(-1);
    if (last && one.startMs - last.endMs <= MERGE_GAP_MS) {
      /* 并起来时焦点按时长加权，长的停留说了算 */
      const spanA = Math.max(1, last.endMs - last.startMs);
      const spanB = Math.max(1, one.endMs - one.startMs);
      last.x = (last.x * spanA + one.x * spanB) / (spanA + spanB);
      last.y = (last.y * spanA + one.y * spanB) / (spanA + spanB);
      last.endMs = Math.max(last.endMs, one.endMs);
      last.startMs = Math.min(last.startMs, one.startMs);
      continue;
    }
    merged.push({ ...one });
  }

  /** @type {Array<{startMs: number, endMs: number, focusX: number, focusY: number, targetZoom: number}>} */
  const out = [];
  for (const one of merged) {
    const startMs = Math.max(0, Math.round(one.startMs - PRE_MS));
    const endMs = total > 0 ? Math.min(total, Math.round(one.endMs + POST_MS)) : Math.round(one.endMs + POST_MS);
    if (endMs - startMs < MIN_SEGMENT_MS) continue;
    out.push({
      startMs,
      endMs,
      focusX: Math.round(Math.min(w, Math.max(0, one.x))),
      focusY: Math.round(Math.min(h, Math.max(0, one.y))),
      targetZoom: ZOOM_DEFAULT,
    });
  }
  /* 首尾相接的两段（合并阈值内没并掉但被余量拼上了）收一下后一段的起点，读侧也会做一次同样的修正 */
  for (let i = 1; i < out.length; i += 1) {
    if (out[i].startMs < out[i - 1].endMs) out[i].startMs = out[i - 1].endMs;
  }
  return out.filter((one) => one.endMs > one.startMs);
}

