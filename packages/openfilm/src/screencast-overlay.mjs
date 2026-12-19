/**
 * 录屏的"镜头层"：一页覆盖在录屏片段上面的 HTML，画三样东西 —— 画框（内边距 + 圆角 + 阴影）、自绘光标、
 * 点击波纹与聚光灯。用 `window.film.frame(t)`（SPEC.md），预览与导出跑的是同一页、同一份算法。
 *
 * 为什么是一页覆盖，而不是给视频片段加关键帧：
 *   · 画框要在镜头推近时**不动**（内容缩放、边框不动），关键帧只能整块缩放，做不到；
 *   · 光标要跟着画面一起缩放、还要平滑，关键帧只有 transform/opacity，画不出箭头与光晕；
 *   · 缩放段的缓动得与视频那条 `scale` 曲线**完全同形**，所以两边共用 `zoomStateAt`（screencast.mjs）。
 *
 * 视频片段自己只写 `scale`/`translate`（倍率里已经乘进了 `base = 1 - 2·padding`），这一页把同一份
 * 缩放段算一遍，用来摆光标、波纹、聚光灯；画框用反变换画回来，所以它在屏幕坐标里是固定的。
 *
 * 本文件不碰 DOM：`cursorPointAt` 是纯函数，源码被原样写进页面（`toString()`），测试跑的就是页面里跑的那段。
 */
import { easeInOut, readScreencast, zoomStateAt } from './screencast.mjs';
import { SPOTLIGHT_DIM, SPOTLIGHT_RADIUS, SPOTLIGHT_RAMP_MS, RIPPLE_MS, RIPPLE_MAX, clickRings, spotlightShade } from './spotlight-page.mjs';

/** 光标占画面短边的比例（1080p 上约 30 px，乘上元数据里的 cursorScale 1.35 就是录屏软件的大小）。 */
export const CURSOR_SIZE = 0.027;
/** 光标箭头的形状（Windows 的指针），以 18 × 18 为单位。 */
export const CURSOR_PATH = Object.freeze([[0, 0], [0, 16.4], [4.3, 12.4], [6.9, 18], [9.4, 16.8], [6.9, 11.3], [12.2, 11.1]]);

/**
 * 某一刻光标在哪（框内像素）：取前后两个采样线性插值，段外贴住最近的一个。
 * **自足**（会被写进页面）。
 * @param {{ ms: number, x: number, y: number }[]} samples @param {number} ms
 * @returns {{ x: number, y: number, found: boolean }}
 */
export function cursorPointAt(samples, ms) {
  const list = Array.isArray(samples) ? samples : [];
  if (!list.length) return { x: 0, y: 0, found: false };
  if (ms <= list[0].ms) return { x: list[0].x, y: list[0].y, found: true };
  const last = list[list.length - 1];
  if (ms >= last.ms) return { x: last.x, y: last.y, found: true };
  for (let i = 1; i < list.length; i += 1) {
    const b = list[i];
    if (b.ms < ms) continue;
    const a = list[i - 1];
    const span = Math.max(1, b.ms - a.ms);
    const u = Math.min(1, Math.max(0, (ms - a.ms) / span));
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, found: true };
  }
  return { x: last.x, y: last.y, found: true };
}

/**
 * 一页画画框、光标、波纹与聚光灯的 HTML。没有光标、没有点击、没有聚光灯、也没有画框时是 null
 * （不必给片子添一个什么都不画的片段）。`json` 是那份 `timeline.json`。
 * @param {unknown} json @param {{ drawFrame?: boolean }} [o] `drawFrame: false`：只画光标与波纹，不画框
 * @returns {string | null}
 */
export function screenOverlayHtml(json, { drawFrame = true } = {}) {
  const plan = readScreencast(json);
  if (!plan) return null;
  const { width, height } = plan.source;
  const short = Math.min(width, height);
  const pad = drawFrame ? plan.frame.padding : 0;
  const base = Math.max(0.2, 1 - 2 * pad);
  const data = {
    w: width,
    h: height,
    pad,
    base,
    corner: Math.max(0, plan.frame.corner * short),
    shadow: plan.frame.shadow,
    cursorScale: plan.frame.cursor,
    cursorSize: CURSOR_SIZE,
    halo: plan.frame.halo,
    ripple: plan.frame.ripple && plan.clicks.length > 0,
    zoom: plan.zoom,
    cursor: plan.cursor,
    clicks: plan.clicks.map((one) => ({ atMs: one.ms, x: one.x, y: one.y })),
    spots: plan.spotlight.map((one) => ({ fromMs: one.fromMs, toMs: one.toMs, x: one.x, y: one.y })),
    dim: SPOTLIGHT_DIM,
    radius: SPOTLIGHT_RADIUS,
    ramp: SPOTLIGHT_RAMP_MS,
    life: RIPPLE_MS,
    most: RIPPLE_MAX,
    path: CURSOR_PATH.map(([x, y]) => [x, y]),
  };
  /* 什么都没得画（无框、无光标、无点击、无聚光灯）：不生成这一页 */
  if (!pad && !plan.cursor.length && !plan.clicks.length && !plan.spotlight.length) return null;
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>录屏镜头层</title>
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}canvas{display:block;width:100%;height:100%}</style>
</head>
<body>
<canvas id="veil"></canvas>
<script>
const PLAN = ${JSON.stringify(data)};
/* 名字要与 zoomStateAt 源码里引用的对上（它就是按 easeInOut 这个名字调用的） */
const easeInOut = ${easeInOut.toString()};
const zoomAt = ${zoomStateAt.toString()};
const pointAt = ${cursorPointAt.toString()};
const shadeAt = ${spotlightShade.toString()};
const ringsAt = ${clickRings.toString()};
/* 镜头从录屏片段自己身上读：这一页与它用的是同一份 scale/translate 动画，所以改了镜头段、拖了关键帧，
   光标与波纹也跟着走，不必重新生成这一页。读不到（不在一页里、被跨源挡住）就退回烘进来的缩放段。 */
function shotElement() {
  try {
    const doc = window.parent && window.parent !== window ? window.parent.document : null;
    if (!doc) return null;
    let self = null;
    const frames = doc.querySelectorAll('iframe');
    for (let i = 0; i < frames.length; i += 1) if (frames[i].contentWindow === window) { self = frames[i]; break; }
    const id = self ? self.getAttribute('data-shot') || '' : '';
    return id ? doc.getElementById(id) : null;
  } catch (err) { return null; }
}
/* 片段自己的镜头：clip-motion 写的是独立的 scale / translate 属性（不并进 transform），
   写成 transform: scale() 的也认。返回 CSS 像素下的 { scale, tx, ty }。 */
function matrixOf(el) {
  try {
    const style = getComputedStyle(el);
    let scale = null;
    let tx = 0;
    let ty = 0;
    const own = style.scale || 'none';
    if (own !== 'none') {
      const parts = own.split(/[\\s,]+/).filter(Boolean).map(parseFloat);
      if (parts.length && isFinite(parts[0])) scale = Math.abs(parts[0]);
    }
    const tr = style.translate || 'none';
    if (tr !== 'none') {
      const parts = tr.split(/[\\s,]+/).filter(Boolean).map(parseFloat);
      if (isFinite(parts[0])) tx = parts[0];
      if (isFinite(parts[1])) ty = parts[1];
    }
    /* 老写法（或外面又套了 transform 的）：矩阵里的 scale 与位移补进去 */
    const raw = style.transform;
    if (raw && raw !== 'none') {
      let n = null;
      if (raw.indexOf('matrix3d(') === 0) n = raw.slice(9, -1).split(',').map(Number);
      else { const m = /matrix\\(([^)]+)\\)/.exec(raw); n = m ? m[1].split(',').map(Number) : null; }
      if (n && n.length === 16) { if (scale === null) scale = Math.sqrt(n[0] * n[0] + n[1] * n[1]); tx += n[12]; ty += n[13]; }
      else if (n && n.length === 6) { if (scale === null) scale = Math.sqrt(n[0] * n[0] + n[1] * n[1]); tx += n[4]; ty += n[5]; }
    }
    return scale === null || !isFinite(scale) ? null : { scale, tx, ty };
  } catch (err) { return null; }
}
let shot = null;
let shotLookedAt = -1e9;
/* 这一帧的镜头是从片段身上读到的（而不是退回烘进来的值）：导出时要补画一次，见下面 frame() */
let liveShot = false;
function cameraAt(ms) {
  const baked = zoomAt(PLAN.zoom, ms, { width: PLAN.w, height: PLAN.h }, PLAN.base);
  const now = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;
  if ((!shot || !shot.isConnected) && now - shotLookedAt > 500) { shotLookedAt = now; shot = shotElement(); }
  const m = shot ? matrixOf(shot) : null;
  liveShot = Boolean(m);
  if (!m) return baked;
  const base = PLAN.base > 0 ? PLAN.base : 1;
  /* 元素的 translate 是它自己的布局像素，这一页按录制像素画：按两者的宽高比搬过来（布局尺寸不受预览缩放影响） */
  const w = shot.clientWidth || 0;
  const h = shot.clientHeight || 0;
  const kx = w > 0 ? PLAN.w / w : 1;
  const ky = h > 0 ? PLAN.h / h : 1;
  return { scale: m.scale, tx: m.tx * kx, ty: m.ty * ky, zoom: m.scale / base };
}
const canvas = document.getElementById('veil');
const ctx = canvas.getContext('2d');
function fit() {
  const ratio = window.devicePixelRatio || 1;
  const want = Math.max(1, Math.round((canvas.clientWidth || 1) * ratio));
  const tall = Math.max(1, Math.round((canvas.clientHeight || 1) * ratio));
  if (canvas.width !== want || canvas.height !== tall) { canvas.width = want; canvas.height = tall; }
}
/* 圆角矩形：旧 Chromium 没有 ctx.roundRect 时不至于整页报错 */
function roundRect(x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + k);
  ctx.lineTo(x + w, y + h - k);
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
  ctx.lineTo(x + k, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - k);
  ctx.lineTo(x, y + k);
  ctx.quadraticCurveTo(x, y, x + k, y);
  ctx.closePath();
}
function paint(t) {
    fit();
    const W = PLAN.w;
    const H = PLAN.h;
    const cw = canvas.width;
    const ch = canvas.height;
    /* 一切都按录制像素算，最后整体缩到画布：同一份元数据放在任何尺寸的片段上都对得上 */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(cw / W, 0, 0, ch / H, 0, 0);

    const ms = Math.max(0, t) * 1000;
    const state = cameraAt(ms);
    const innerX = PLAN.pad * W;
    const innerY = PLAN.pad * H;
    const innerW = W - innerX * 2;
    const innerH = H - innerY * 2;
    const radius = PLAN.corner;

    /* 1. 画框：除了内框之外一律遮住。镜头推近时画面会长出内框，这一层把它裁在框里 */
    if (PLAN.pad > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-W, -H, W * 3, H * 3);
      /* 内框用相反的方向画，evenodd 之后就是一个"洞" */
      const k = Math.max(0, Math.min(radius, Math.min(innerW, innerH) / 2));
      ctx.moveTo(innerX + k, innerY);
      ctx.lineTo(innerX + innerW - k, innerY);
      ctx.quadraticCurveTo(innerX + innerW, innerY, innerX + innerW, innerY + k);
      ctx.lineTo(innerX + innerW, innerY + innerH - k);
      ctx.quadraticCurveTo(innerX + innerW, innerY + innerH, innerX + innerW - k, innerY + innerH);
      ctx.lineTo(innerX + k, innerY + innerH);
      ctx.quadraticCurveTo(innerX, innerY + innerH, innerX, innerY + innerH - k);
      ctx.lineTo(innerX, innerY + k);
      ctx.quadraticCurveTo(innerX, innerY, innerX + k, innerY);
      ctx.closePath();
      ctx.fillStyle = '#0b0d12';
      ctx.fill('evenodd');
      ctx.restore();
      /* 框的阴影：贴着内框的一圈渐变，让画面"浮"在背景上 */
      if (PLAN.shadow > 0) {
        ctx.save();
        const how = Math.max(2, PLAN.h * 0.004);
        const shade = ctx.createRadialGradient(W / 2, H / 2, Math.min(innerW, innerH) * 0.4, W / 2, H / 2, Math.max(innerW, innerH) * 0.78);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,' + (0.55 * PLAN.shadow).toFixed(3) + ')');
        ctx.fillStyle = shade;
        ctx.fillRect(-W, -H, W * 3, H * 3);
        /* 再沿内框描一条软边，免得阴影盖住画面 */
        ctx.globalCompositeOperation = 'destination-out';
        roundRect(innerX - how, innerY - how, innerW + how * 2, innerH + how * 2, radius + how);
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.restore();
      }
    }

    /* 2. 框里的东西：聚光灯压暗、点击波纹 —— 都跟着镜头一起缩放 */
    ctx.save();
    if (PLAN.pad > 0) {
      roundRect(innerX, innerY, innerW, innerH, radius);
      ctx.clip();
    }
    const cx = W / 2;
    const cy = H / 2;
    const put = (x, y) => ({ x: cx + state.scale * (x - cx) + state.tx, y: cy + state.scale * (y - cy) + state.ty });

    const shade = shadeAt(PLAN.spots, ms, W, H, PLAN.dim, PLAN.radius, PLAN.ramp);
    if (shade.alpha > 0) {
      const at = put(shade.x * W, shade.y * H);
      ctx.fillStyle = 'rgba(0,0,0,' + Math.min(1, shade.alpha).toFixed(3) + ')';
      ctx.fillRect(-W, -H, W * 3, H * 3);
      ctx.globalCompositeOperation = 'destination-out';
      const r = Math.max(2, shade.r * Math.min(W, H) * state.scale);
      const ramp = ctx.createRadialGradient(at.x, at.y, r * 0.62, at.x, at.y, r);
      ramp.addColorStop(0, 'rgba(0,0,0,1)');
      ramp.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.beginPath();
      ctx.fillStyle = ramp;
      ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    if (PLAN.ripple) {
      for (const ring of ringsAt(PLAN.clicks, ms, W, H, PLAN.life, PLAN.most)) {
        const at = put(ring.x * W, ring.y * H);
        const grow = Math.min(W, H) * 0.055 * state.scale;
        const rr = grow * (0.35 + 0.65 * ring.u);
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.85 * (1 - ring.u)).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.2, Math.min(W, H) * 0.006 * (1 - ring.u * 0.5) * state.scale);
        ctx.arc(at.x, at.y, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    /* 3. 光标：元数据里是框内像素，跟着镜头缩放、放大 —— 这就是"镜头跟着鼠标走"的那一半 */
    const point = pointAt(PLAN.cursor, ms);
    if (point.found) {
      const at = put(point.x, point.y);
      const size = Math.min(W, H) * PLAN.cursorSize * PLAN.cursorScale * state.zoom;
      if (PLAN.halo) {
        const glow = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, size * 1.15);
        glow.addColorStop(0, 'rgba(255,255,255,0.34)');
        glow.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.beginPath();
        ctx.fillStyle = glow;
        ctx.arc(at.x, at.y, size * 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
      const k = size / 18;
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.scale(k, k);
      ctx.beginPath();
      PLAN.path.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = 'rgba(10,12,16,0.92)';
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
}

/* 宿主（host 的 seek）是「先调 frame(t) 画这一帧、再把动画 settle 到 t」：画的时候片段还停在上一帧，
   读到的镜头落后一格，光标与波纹会慢半拍。所以真读到活镜头时，下一次 rAF 按同一帧再画一遍（那时已经 settle）。 */
let wantRedraw = null;
window.film = {
  frame(t) {
    paint(t);
    if (!liveShot) return;
    if (wantRedraw === t) return;
    wantRedraw = t;
    requestAnimationFrame(() => {
      if (wantRedraw !== t) return;
      wantRedraw = null;
      paint(t);
    });
  },
  /* 调试用：这一刻画的是哪个镜头（live 表示从片段身上读到的，false 表示退回烘进来的段） */
  camera(t) {
    const state = cameraAt(Math.max(0, t) * 1000);
    return { scale: state.scale, tx: state.tx, ty: state.ty, zoom: state.zoom, live: liveShot };
  },
};
</script>
</body>
</html>
`;
}

