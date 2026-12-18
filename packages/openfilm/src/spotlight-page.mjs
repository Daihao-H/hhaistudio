/**
 * 录屏的聚光灯与点击波纹，画成一页可以当覆盖片段用的 HTML（`window.film.frame(t)`，见 SPEC.md）。
 *
 * 为什么不走关键帧：关键帧只能表达 transform 与 opacity，画不出「整屏压暗、中间留一个亮洞」和「点一下扩散一圈」。
 * 这一页自己用 canvas 画：先铺一层半透明黑，再用 `destination-out` 把洞挖空，最后在点击点画扩散环。预览与导出
 * 都跑同一页，所以两边看到的是同一张画。
 *
 * 页面用**自己的盒子**做坐标（0…1），元数据里的坐标按录制尺寸归一化，所以同一份元数据放在任何大小、任何位置的
 * 覆盖片段上都对得上。
 *
 * 本文件不碰 DOM：`spotlightShade` 与 `clickRings` 是纯函数，源码被原样写进 HTML（`toString()`），测试跑的就是
 * 页面里跑的同一段算法。因此这两个函数的默认值只能是字面量——页面里没有本模块的常量。
 */
import { readScreencast } from './screencast.mjs';

/** 压暗的浓度：0.55 在亮屏录屏上仍看得清周围，又足够把注意力压到洞里。 */
export const SPOTLIGHT_DIM = 0.55;
/** 洞的半径，占画面短边的比例：0.22 在 1920×1080 上是 238 px。 */
export const SPOTLIGHT_RADIUS = 0.22;
/** 聚光灯进出各用多久淡入淡出（毫秒）：太硬会闪，太软就没有「打开」的手感。 */
export const SPOTLIGHT_RAMP_MS = 160;
/** 点击波纹活多久（毫秒）与最多同时画几个。 */
export const RIPPLE_MS = 620;
export const RIPPLE_MAX = 6;

/**
 * 某时刻的压暗与洞：`{x, y, r, alpha}`，x/y/r 都是比例（位置按录制尺寸归一化，r 占短边），没有聚光灯时 alpha 为 0。
 * `spots` 是 `{fromMs, toMs, x, y}`，x/y 为录制像素。
 */
export function spotlightShade(spots, ms, width, height, dim = 0.55, radius = 0.22, ramp = 160) {
  if (!Array.isArray(spots) || !(width > 0) || !(height > 0)) return { x: 0.5, y: 0.5, r: radius, alpha: 0 };
  for (const one of spots) {
    if (!(ms >= one.fromMs && ms < one.toMs)) continue;
    const rise = ramp > 0 ? Math.min(1, (ms - one.fromMs) / ramp) : 1;
    const fall = ramp > 0 ? Math.min(1, (one.toMs - ms) / ramp) : 1;
    return {
      x: (typeof one.x === 'number' ? one.x : width / 2) / width,
      y: (typeof one.y === 'number' ? one.y : height / 2) / height,
      r: radius,
      alpha: dim * Math.min(rise, fall),
    };
  }
  return { x: 0.5, y: 0.5, r: radius, alpha: 0 };
}

/**
 * 此刻该画的波纹：`{x, y, u}`，u 是 0…1 的进度；坐标是比例。最多 `most` 个，新的在前。
 */
export function clickRings(clicks, ms, width, height, life = 620, most = 6) {
  if (!Array.isArray(clicks) || !(width > 0) || !(height > 0)) return [];
  const rings = [];
  for (let i = clicks.length - 1; i >= 0 && rings.length < most; i -= 1) {
    const one = clicks[i];
    const age = ms - one.atMs;
    if (!(age >= 0 && age < life)) continue;
    rings.push({ x: one.x / width, y: one.y / height, u: age / life });
  }
  return rings;
}

/**
 * 一页画聚光灯与波纹的 HTML；没有聚光灯也没有点击就是 null（不必给片子添一个什么都不画的片段）。
 * `json` 是那份 `timeline.json`（顶层带 `timeline` 包装也认）。
 */
export function spotlightPageHtml(json, title = '聚光灯与点击波纹') {
  const plan = readScreencast(json);
  if (!plan) return null;
  const { width, height } = plan.source;
  const spots = plan.spotlight.map((one) => ({ fromMs: one.fromMs, toMs: one.toMs, x: one.x, y: one.y }));
  const clicks = plan.clicks.map((one) => ({ atMs: one.ms, x: one.x, y: one.y }));
  if (!spots.length && !clicks.length) return null;
  const data = { width, height, spots, clicks, dim: SPOTLIGHT_DIM, radius: SPOTLIGHT_RADIUS, ramp: SPOTLIGHT_RAMP_MS, life: RIPPLE_MS, most: RIPPLE_MAX };
  /* 两个纯函数原样写进页面：算法只有一份，测试跑的就是页面里跑的那个 */
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}canvas{display:block;width:100%;height:100%}</style>
</head>
<body>
<canvas id="veil"></canvas>
<script>
const PLAN = ${JSON.stringify(data)};
const shadeAt = ${spotlightShade.toString()};
const ringsAt = ${clickRings.toString()};
const canvas = document.getElementById('veil');
const ctx = canvas.getContext('2d');
function fit() {
  const ratio = window.devicePixelRatio || 1;
  const want = Math.max(1, Math.round((canvas.clientWidth || 1) * ratio));
  const tall = Math.max(1, Math.round((canvas.clientHeight || 1) * ratio));
  if (canvas.width !== want || canvas.height !== tall) { canvas.width = want; canvas.height = tall; }
}
window.film = {
  frame(t) {
    fit();
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const ms = Math.max(0, t) * 1000;
    const shade = shadeAt(PLAN.spots, ms, PLAN.width, PLAN.height, PLAN.dim, PLAN.radius, PLAN.ramp);
    const rings = ringsAt(PLAN.clicks, ms, PLAN.width, PLAN.height, PLAN.life, PLAN.most);
    if (shade.alpha > 0) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0, 0, 0, ' + Math.min(1, shade.alpha).toFixed(3) + ')';
      ctx.fillRect(0, 0, w, h);
      /* 挖洞：中间的渐变让边缘不硬 */
      ctx.globalCompositeOperation = 'destination-out';
      const cx = shade.x * w;
      const cy = shade.y * h;
      const radius = Math.max(2, shade.r * Math.min(w, h));
      const ramp = ctx.createRadialGradient(cx, cy, radius * 0.62, cx, cy, radius);
      ramp.addColorStop(0, 'rgba(0, 0, 0, 1)');
      ramp.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.beginPath();
      ctx.fillStyle = ramp;
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    /* 点击波纹：一圈由小到大、由不透明到透明的白环 */
    for (const ring of rings) {
      const grow = Math.min(w, h) * 0.055;
      const radius = grow * (0.35 + 0.65 * ring.u);
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.85 * (1 - ring.u)).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.006 * (1 - ring.u * 0.5));
      ctx.arc(ring.x * w, ring.y * h, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  },
};
</script>
</body>
</html>
`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]);
}
