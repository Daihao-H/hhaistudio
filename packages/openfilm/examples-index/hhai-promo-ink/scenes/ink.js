/* HHAIStudio · V4「墨彩纸片」版 · 手绘绘制库
   ------------------------------------------------------------------
   规则（见 SPEC.md）：
   · 纸纹一次性烘焙成 256×256 无缝 tile，平铺后固定在页面坐标系，不随镜头动。
   · 墨线 = 中线 × 压力曲线 × 宽度噪声 + 4 根鬃毛线 + 飞白断笔。
   · 水彩块面 = 平涂 + 边缘颜料积聚 + 内部深浅斑。
   · 所有抖动量由固定种子生成，同一 t 重复渲染逐像素一致。
   · 画面是时间的纯函数：没有计时器、没有循环推进、没有未播种随机。
   ------------------------------------------------------------------ */
const C = document.getElementById('c');
const X = C.getContext('2d', { alpha: !!window.PAGE_ALPHA });
const W = 1920, H = 1080, TAU = Math.PI * 2;

/* ---------- 调色板（无蓝紫） ----------
   这些值默认与 scenes/ink-vars.css 一致，但每帧会被 :root 上的同名变量覆盖 ——
   在 Studio 里改一个颜色变量，这一镜立刻变；改 ink-vars.css，全片 23 镜一起变。
   未改时逐像素与上一版一致（默认值相同）。 */
let INK  = '#241F1A';   // 墨
let INK2 = '#3D3630';
let INK3 = '#5A514A';
let INK4 = '#857C72';
let INK5 = '#B3AAA0';
let PAPER  = '#F1E7D4'; // 宣纸
let PAPER2 = '#F8F1E3'; // 纸片（比底纸亮）
let PAPER3 = '#E6DAC3'; // 纸片阴影侧
let CIN    = '#C2452C'; // 朱砂（主角色色）
let CIN2   = '#A0341F';
let IND    = '#2F6274'; // 靛青（次色）
let GAMB   = '#D9A441'; // 藤黄（点缀）
let SLATE  = '#6B6257';
let NIGHT  = '#141A1D'; // 墨夜（暗段底）
let NIGHT2 = '#1E272B';
let NIGHT3 = '#2C3A3F';
let NIGHTP = '#D8E0DE'; // 夜里的纸色字

/* ---------- 可改参数 ----------
   :root 上的 CSS 自定义属性 → 这里。Studio 把这些变量列成可编辑项，
   写回成该页的 override；host 在 frame(t) 之前先应用 override，
   所以每帧开头 syncInkParams() 读到的就是用户改过的值。 */
const INK_VAR_DEFAULTS = {
  paper:   ['--ink-paper',   '#F1E7D4'],
  paper2:  ['--ink-paper2',  '#F8F1E3'],
  night:   ['--ink-night',   '#141A1D'],
  night2:  ['--ink-night2',  '#1E272B'],
  nightp:  ['--ink-nightp',  '#D8E0DE'],
  ink:     ['--ink-ink',     '#241F1A'],
  ink2:    ['--ink-ink2',    '#3D3630'],
  ink3:    ['--ink-ink3',    '#5A514A'],
  cin:     ['--ink-cin',     '#C2452C'],
  gamb:    ['--ink-gamb',    '#D9A441'],
  ind:     ['--ink-ind',     '#2F6274'],
};
const INK_NUM_DEFAULTS = {
  breath:  ['--ink-breath',  1],
  zoom:    ['--ink-zoom',    2.30],
  swipeL:  ['--ink-swipe-l', 1950],
  swipeT:  ['--ink-swipe-t', 900],
  burst:   ['--ink-burst',   12],
  dots:    ['--ink-dots',    18],
};
const INK_PARAMS = {
  paper: '#F1E7D4', paper2: '#F8F1E3', night: '#141A1D', night2: '#1E272B',
  nightp: '#D8E0DE', ink: '#241F1A', ink2: '#3D3630', ink3: '#5A514A',
  cin: '#C2452C', gamb: '#D9A441', ind: '#2F6274',
  breath: 1, zoom: 2.30, swipeL: 1950, swipeT: 900, burst: 12, dots: 18,
};

/* 把 :root 上的变量读进调色板与数值参数。每帧开头调一次（一次样式重算，够便宜）。 */
function syncInkParams() {
  let cs;
  try { cs = getComputedStyle(document.documentElement); } catch { return; }
  if (!cs) return;
  const get = (name) => (cs.getPropertyValue(name) || '').trim();
  const num = (name, dflt) => { const v = parseFloat(get(name)); return isFinite(v) ? v : dflt; };
  for (const k in INK_VAR_DEFAULTS) {
    const v = get(INK_VAR_DEFAULTS[k][0]);
    if (v) INK_PARAMS[k] = v;
  }
  for (const k in INK_NUM_DEFAULTS) {
    INK_PARAMS[k] = num(INK_NUM_DEFAULTS[k][0], INK_NUM_DEFAULTS[k][1]);
  }
  /* 颜色变了 → 纸纹要重烘（纸纹的底色是宣纸色 / 墨夜色） */
  if (INK_PARAMS.paper !== PAPER || INK_PARAMS.night !== NIGHT) {
    TILE = null; TILE_NIGHT = null;
  }
  PAPER  = INK_PARAMS.paper;  PAPER2 = INK_PARAMS.paper2;
  NIGHT  = INK_PARAMS.night;  NIGHT2 = INK_PARAMS.night2;
  NIGHTP = INK_PARAMS.nightp;
  INK    = INK_PARAMS.ink;    INK2   = INK_PARAMS.ink2;  INK3 = INK_PARAMS.ink3;
  CIN    = INK_PARAMS.cin;    GAMB   = INK_PARAMS.gamb;
  IND    = INK_PARAMS.ind;
  ZMAX = INK_PARAMS.zoom; SWIPE_L = INK_PARAMS.swipeL; SWIPE_T = INK_PARAMS.swipeT;
}

/* 样式表（ink-vars.css）就绪后才算 ready —— 否则第一帧可能读到空值 */
const INK_CSS_READY = new Promise((res) => {
  const l = document.querySelector('link[rel="stylesheet"][href*="ink-vars.css"]');
  if (!l) return res();
  if (l.sheet) return res();
  l.addEventListener('load', () => res(), { once: true });
  l.addEventListener('error', () => res(), { once: true });
});

/* ---------- 字体 ---------- */
const FH = "'华文行楷','STXingkai','STXingKai','KaiTi',cursive";     // 手写标题
const FK = "'华文楷体','STKaiti','KaiTi','楷体',serif";               // 楷体
const FU = "'Microsoft YaHei','Segoe UI','PingFang SC',sans-serif";  // UI 小字

/* ---------- 数学 / 缓动 ---------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const p = (t, a, b) => clamp((t - a) / (b - a));
const lerp = (a, b, u) => a + (b - a) * u;
const eo = t => 1 - Math.pow(1 - clamp(t), 3);
const ei = t => Math.pow(clamp(t), 3);
const es = t => { t = clamp(t); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const sw = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const seg = (t, a, b, fi = .3, fo = .3) => sw(p(t, a, a + fi)) * (1 - sw(p(t, b - fo, b)));
const spring = (t, t0, freq = 2.2, zeta = .55) => {
  const x = Math.max(0, t - t0), w = TAU * freq, wd = w * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w * x) * (Math.cos(wd * x) + (zeta * w / wd) * Math.sin(wd * x));
};

/* 固定种子伪随机：同一 key 永远同一值 */
function hash2(i, k = 0) {
  let h = Math.imul(i ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul(k + 0x165667B1, 0xC2B2AE35);
  h ^= h >>> 15; h = Math.imul(h, 0x2545F491); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const rnd = (i, k = 0) => hash2(i, k);

/* ---------- 颜色工具 ---------- */
function hex2rgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
function rgb2hex(r, g, b) { return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
function shade(h, a) { const c = hex2rgb(h); return rgb2hex(c[0] * (1 - a), c[1] * (1 - a), c[2] * (1 - a)); }
function tint(h, a) { const c = hex2rgb(h); return rgb2hex(c[0] + (255 - c[0]) * a, c[1] + (255 - c[1]) * a, c[2] + (255 - c[2]) * a); }
function rgba(h, a) { const c = hex2rgb(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

/* ---------- 纸纹（一次性烘焙，无缝 tile） ---------- */
let TILE = null, TILE_NIGHT = null, PAPER_IMG = null;

function makeTile(size, base, dark) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const c = cv.getContext('2d');
  c.fillStyle = base; c.fillRect(0, 0, size, size);
  /* 低频斑驳：周期化 value noise（保证 tile 无缝） */
  const cell = 32, g = size / cell;
  const grid = [];
  for (let j = 0; j <= g; j++) { grid[j] = []; for (let i = 0; i <= g; i++) grid[j][i] = rnd(i * 31 + j * 7, j + 5); }
  const sm = u => { const s = u * u * (3 - 2 * u); return s; };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x / cell, fy = y / cell;
      const i0 = Math.floor(fx) % g, j0 = Math.floor(fy) % g;
      const i1 = (i0 + 1) % g, j1 = (j0 + 1) % g;
      const tx = sm(fx - Math.floor(fx)), ty = sm(fy - Math.floor(fy));
      const a = grid[j0][i0], b = grid[j0][i1], cc = grid[j1][i0], d = grid[j1][i1];
      const v = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty;
      if (v > .5) { c.fillStyle = dark ? `rgba(255,255,255,${(v - .5) * .055})` : `rgba(120,100,70,${(v - .5) * .075})`; c.fillRect(x, y, 1, 1); }
      else { c.fillStyle = dark ? `rgba(0,0,0,${(.5 - v) * .10})` : `rgba(255,250,235,${(.5 - v) * .16})`; c.fillRect(x, y, 1, 1); }
    }
  }
  /* 纤维：细短线，跨边界 wrap */
  c.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    const x = rnd(i, 11) * size, y = rnd(i, 12) * size;
    const a = rnd(i, 13) * TAU, len = 6 + rnd(i, 14) * 26;
    c.strokeStyle = dark ? `rgba(210,225,225,${.012 + rnd(i, 15) * .022})` : `rgba(150,128,96,${.020 + rnd(i, 16) * .040})`;
    c.lineWidth = .6 + rnd(i, 17) * 1.1;
    c.beginPath();
    c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    c.stroke();
  }
  /* 颗粒 */
  for (let i = 0; i < 4200; i++) {
    const x = rnd(i, 21) * size, y = rnd(i, 22) * size;
    c.fillStyle = dark ? `rgba(255,255,255,${rnd(i, 23) * .05})` : `rgba(90,72,48,${rnd(i, 24) * .10})`;
    c.fillRect(x, y, 1 + (rnd(i, 25) > .93 ? 1 : 0), 1);
  }
  return cv;
}

function paperTile() { if (!TILE) TILE = makeTile(256, PAPER, false); return TILE; }
function nightTile() { if (!TILE_NIGHT) TILE_NIGHT = makeTile(256, NIGHT, true); return TILE_NIGHT; }

/* 平铺纸纹：位置由 ox/oy 固定，永不随 t 变化 */
function layPaper(dark, ox = 0, oy = 0, alpha = 1) {
  const tile = dark ? nightTile() : paperTile();
  const pat = X.createPattern(tile, 'repeat');
  if (pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().translate(ox, oy));
  X.save(); X.globalAlpha = alpha; X.fillStyle = pat; X.fillRect(0, 0, W, H); X.restore();
}

/* ---------- 猫姆罗姆重采样 ---------- */
function resample(pts, step = 3) {
  if (pts.length < 2) return pts.slice();
  if (pts.length === 2) return [pts[0], pts[1]];
  const out = [], n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const m = Math.max(2, Math.ceil(len / step));
    for (let j = 0; j < m; j++) {
      const t = j / m, t2 = t * t, t3 = t2 * t;
      out.push([
        .5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        .5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      ]);
    }
  }
  out.push(pts[n - 1]);
  return out;
}

/* ---------- 墨线笔触 ----------
   o: {w, color, alpha, seed, bristle, dry, step}
   连续主干（两端细、中段粗）+ 4 根鬃毛线 + 飞白小缺口 + 起笔顿点 */
function inkStroke(c, pts, o = {}) {
  const w0 = o.w ?? 7, col = o.color ?? INK, al = o.alpha ?? 1, sd = o.seed ?? 1;
  const bristles = o.bristle ?? 4, dry = o.dry ?? .10, step = o.step ?? 3;
  if (!pts || pts.length < 2) return;
  const S = resample(pts, step), N = S.length;
  const half = w0 * .5;
  const normals = [], alive = new Array(N).fill(1);
  for (let i = 0; i < N; i++) {
    const a = S[Math.max(0, i - 1)], b = S[Math.min(N - 1, i + 1)];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const l = Math.hypot(nx, ny) || 1;
    normals.push([nx / l, ny / l]);
  }
  /* 飞白：跳过的点形成小缺口，而不是把线切成几段 */
  for (let i = 1; i < N - 1; i++) if (rnd(i, sd + 77) < dry) alive[i] = 0;

  c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = col;
  /* 主干 */
  const trace = (w, alpha, u0, u1, jit) => {
    c.beginPath(); let started = false;
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      if (u < u0 || u > u1) continue;
      if (!alive[i]) continue;
      const off = jit ? (rnd(i, sd + jit) - .5) * w0 * .05 : 0;
      const x = S[i][0] + normals[i][0] * off, y = S[i][1] + normals[i][1] * off;
      if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y);
    }
    c.globalAlpha = al * alpha; c.lineWidth = w; c.stroke();
  };
  trace(w0 * .58, .95, 0, 1, 0);        /* 全程 */
  trace(w0 * .46, .52, .10, .90, 3);    /* 中段加粗 → 两端自然收细 */
  /* 鬃毛 */
  for (let k = 0; k < bristles; k++) {
    const off = ((k + 1) / (bristles + 1) - .5) * half * .70;
    c.beginPath(); let started = false;
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      const j = (rnd(i, sd + 200 + k) - .5) * w0 * .05;
      const x = S[i][0] + normals[i][0] * (off + j), y = S[i][1] + normals[i][1] * (off + j);
      if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y);
    }
    c.globalAlpha = al * (.26 + .20 * rnd(k, sd)); c.lineWidth = Math.max(.5, w0 * .15);
    c.stroke();
  }
  /* 起笔顿点 */
  c.globalAlpha = al * .80; c.fillStyle = col;
  c.beginPath(); c.arc(S[0][0], S[0][1], w0 * .30, 0, TAU); c.fill();
  c.globalAlpha = 1;
}

/* ---------- 水彩块面 ----------
   pathFn(c) 构建闭合路径；色块平涂 + 边缘积聚 + 内部深浅斑 */
function wash(c, pathFn, color, o = {}) {
  const al = o.alpha ?? .82, sd = o.seed ?? 1, edge = o.edge ?? 6, pool = o.pool ?? .34;
  c.save();
  pathFn(c);
  c.fillStyle = rgba(color, al); c.fill();
  /* 内部深浅斑：小块平涂，不是渐变 */
  c.clip();
  for (let i = 0; i < 3; i++) {
    const bx = o.bx ?? 0, by = o.by ?? 0, bw = o.bw ?? 100, bh = o.bh ?? 100;
    const px = bx + rnd(i, sd) * bw, py = by + rnd(i, sd + 1) * bh;
    const rr = (.09 + rnd(i, sd + 2) * .17) * Math.max(bw, bh);
    c.fillStyle = rgba(shade(color, .18), pool * .38);
    inkBlob(c, px, py, rr, { seed: sd + 20 + i, wob: .22, n: 20 });
    c.fill();
  }
  c.restore();
  /* 边缘颜料积聚 */
  c.save();
  pathFn(c);
  c.strokeStyle = rgba(shade(color, .30), .40); c.lineWidth = edge; c.lineJoin = 'round';
  c.stroke();
  c.strokeStyle = rgba(shade(color, .12), .30); c.lineWidth = edge * .42;
  c.stroke();
  c.restore();
}

/* ---------- 柔和墨晕 ----------
   柔边来自「一次性烘焙的墨团 sprite」：sprite 用 ctx.filter='blur()' 烘焙一次就固定，
   之后每帧只是 drawImage —— 既有柔边，又逐帧完全确定
   （逐帧用 filter 会被 openfilm 判成 "the same t drew two different pictures"）。 */
const SPRITES = new Map();
function blobSprite(col) {
  if (SPRITES.has(col)) return SPRITES.get(col);
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d');
  c.filter = 'blur(22px)';
  c.fillStyle = col;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + .4;
    c.beginPath();
    c.arc(S / 2 + Math.cos(a) * S * .09, S / 2 + Math.sin(a) * S * .09, S * .25, 0, TAU);
    c.fill();
  }
  c.filter = 'none';
  SPRITES.set(col, cv);
  return cv;
}
function inkWash(c, x, y, r, o = {}) {
  const sd = o.seed ?? 1, col = o.color ?? INK, al = o.alpha ?? .10;
  const layers = o.layers ?? 3;
  const sp = blobSprite(col);
  c.save();
  for (let k = 0; k < layers; k++) {
    const ox = (rnd(k, sd) - .5) * r * .16, oy = (rnd(k, sd + 1) - .5) * r * .16;
    const rr = r * (1 - k * .13);
    c.globalAlpha = al * (1 + k * .5);
    c.drawImage(sp, x + ox - rr, y + oy - rr, rr * 2, rr * 2);
  }
  c.restore();
}

/* 圆角矩形周长采样点（用于手绘墨框） */
function roundRectPoints(x, y, w, h, r, n = 56, wob = 0, sd = 1) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const segs = [
    { t: 'l', a: [x + r, y], b: [x + w - r, y] },
    { t: 'a', c: [x + w - r, y + r], r, a0: -Math.PI / 2, a1: 0 },
    { t: 'l', a: [x + w, y + r], b: [x + w, y + h - r] },
    { t: 'a', c: [x + w - r, y + h - r], r, a0: 0, a1: Math.PI / 2 },
    { t: 'l', a: [x + w - r, y + h], b: [x + r, y + h] },
    { t: 'a', c: [x + r, y + h - r], r, a0: Math.PI / 2, a1: Math.PI },
    { t: 'l', a: [x, y + h - r], b: [x, y + r] },
    { t: 'a', c: [x + r, y + r], r, a0: Math.PI, a1: Math.PI * 1.5 }
  ];
  const lens = segs.map(s => s.t === 'l' ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : Math.abs(s.a1 - s.a0) * s.r);
  const P = lens.reduce((a, b) => a + b, 0);
  const pts = [];
  for (let i = 0; i < n; i++) {
    let d = (i / n) * P, px = x + w / 2, py = y + h / 2;
    for (let k = 0; k < segs.length; k++) {
      const L = lens[k], s = segs[k];
      if (d <= L || k === segs.length - 1) {
        const u = Math.min(1, d / L);
        if (s.t === 'l') { px = s.a[0] + (s.b[0] - s.a[0]) * u; py = s.a[1] + (s.b[1] - s.a[1]) * u; }
        else { const a = s.a0 + (s.a1 - s.a0) * u; px = s.c[0] + Math.cos(a) * s.r; py = s.c[1] + Math.sin(a) * s.r; }
        break;
      }
      d -= L;
    }
    const jx = wob ? (rnd(i, sd) - .5) * wob : 0, jy = wob ? (rnd(i, sd + 3) - .5) * wob : 0;
    pts.push([px + jx, py + jy]);
  }
  return pts;
}

/* ---------- 手绘形状 ---------- */
function skPath(c, pts, closed = true, jitter = 0, sd = 1) {
  c.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const jx = jitter ? (rnd(i, sd) - .5) * jitter : 0;
    const jy = jitter ? (rnd(i, sd + 9) - .5) * jitter : 0;
    const x = pts[i][0] + jx, y = pts[i][1] + jy;
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  if (closed) c.closePath();
}
function skRect(c, x, y, w, h, o = {}) {
  const j = o.jitter ?? 3, sd = o.seed ?? 1, r = o.r ?? 6;
  const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const out = pts.map((p, i) => [p[0] + (rnd(i, sd) - .5) * j, p[1] + (rnd(i, sd + 3) - .5) * j]);
  c.beginPath();
  const k = Math.min(r, w * .5, h * .5);
  c.moveTo(out[0][0] + k, out[0][1]);
  c.lineTo(out[1][0] - k, out[1][1]);
  c.quadraticCurveTo(out[1][0], out[1][1], out[1][0], out[1][1] + k);
  c.lineTo(out[2][0], out[2][1] - k);
  c.quadraticCurveTo(out[2][0], out[2][1], out[2][0] - k, out[2][1]);
  c.lineTo(out[3][0] + k, out[3][1]);
  c.quadraticCurveTo(out[3][0], out[3][1], out[3][0], out[3][1] - k);
  c.lineTo(out[0][0], out[0][1] + k);
  c.quadraticCurveTo(out[0][0], out[0][1], out[0][0] + k, out[0][1]);
  c.closePath();
}
function skCircle(c, x, y, r, o = {}) {
  const n = o.n ?? 22, j = o.jitter ?? 0, sd = o.seed ?? 1;
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const rr = r + (j ? (rnd(i, sd) - .5) * j : 0);
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
}
function skEllipse(c, x, y, rx, ry, o = {}) {
  const n = o.n ?? 22, j = o.jitter ?? 0, sd = o.seed ?? 1;
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (j ? (rnd(i, sd) - .5) * j : 0);
    const px = x + Math.cos(a) * rx * k, py = y + Math.sin(a) * ry * k;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
}

/* ---------- 文字 ---------- */
function text(c, s, x, y, size, color = INK, weight = 400, align = 'center', font = FU) {
  c.font = `${weight} ${size}px ${font}`;
  c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
  c.fillText(s, x, y);
}
function textW(c, s, size, weight = 400, font = FU) { c.font = `${weight} ${size}px ${font}`; return c.measureText(s).width; }
const hand = (c, s, x, y, size, color = INK, align = 'center') => text(c, s, x, y, size, color, 400, align, FH);
const kai  = (c, s, x, y, size, color = INK, align = 'center') => text(c, s, x, y, size, color, 400, align, FK);

/* 手写标题：每个字带轻微错位与旋转，模拟逐字落笔 */
function handTitle(c, s, x, y, size, color = INK, o = {}) {
  const sd = o.seed ?? 1, track = o.track ?? 0;
  const chars = [...s];
  c.font = `400 ${size}px ${FH}`;
  let total = 0;
  chars.forEach((ch) => { total += (c.measureText(ch).width || size) + track; });
  let cx = x - total / 2;
  if (o.align === 'left') cx = x;
  if (o.align === 'right') cx = x - total;
  chars.forEach((ch, i) => {
    const w = c.measureText(ch).width || size;
    const jx = (rnd(i, sd) - .5) * size * .035;
    const jy = (rnd(i, sd + 4) - .5) * size * .05;
    const rot = (rnd(i, sd + 8) - .5) * .035;
    c.save();
    c.translate(cx + w / 2 + jx, y + jy); c.rotate(rot);
    c.font = `400 ${size}px ${FH}`; c.fillStyle = color;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(ch, 0, 0);
    c.restore();
    cx += w + track;
  });
  return total;
}

/* ---------- 朱砂方印 ---------- */
function seal(c, x, y, size, chars, o = {}) {
  const al = o.alpha ?? .88, sd = o.seed ?? 1, col = o.color ?? CIN;
  c.save();
  c.globalAlpha = al;
  c.translate(x, y); c.rotate(o.rot ?? 0);
  /* 印底 */
  c.beginPath();
  const n = 40, half = size / 2;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (rnd(i, sd) - .5) * .07;
    const px = Math.cos(a) * half * k, py = Math.sin(a) * half * k;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
  c.fillStyle = col; c.fill();
  /* 斑驳缺口 */
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 10; i++) {
    const a = rnd(i, sd + 3) * TAU, rr = rnd(i, sd + 4) * half;
    c.beginPath(); c.arc(Math.cos(a) * rr, Math.sin(a) * rr, .5 + rnd(i, sd + 5) * 1.3, 0, TAU); c.fill();
  }
  c.globalCompositeOperation = 'source-over';
  /* 印文（反白） */
  const list = [...chars];
  const fs = size * (list.length > 2 ? .34 : .46);
  c.font = `400 ${fs}px ${FK}`;
  c.fillStyle = o.ink ?? PAPER;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  if (list.length <= 2) {
    list.forEach((ch, i) => c.fillText(ch, (i - (list.length - 1) / 2) * fs * 1.02, 1));
  } else {
    const g = size * .40;
    list.forEach((ch, i) => {
      const r = Math.floor(i / 2), cc = i % 2;
      c.fillText(ch, (cc - .5) * g, (r - .5) * g);
    });
  }
  c.restore();
}

/* ---------- 墨迹（转场用） ---------- */
function inkBlob(c, x, y, r, o = {}) {
  const n = o.n ?? 30, sd = o.seed ?? 1, wob = o.wob ?? .34;
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (rnd(i, sd) - .5) * wob + Math.sin(a * 3 + sd) * .07;
    const px = x + Math.cos(a) * r * k, py = y + Math.sin(a) * r * k;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
}

/* ---------- 纸片（贴在宣纸上的 UI 物件） ---------- */
function paperCard(c, x, y, w, h, o = {}) {
  const rot = o.rot ?? 0, fill = o.fill ?? PAPER2, sd = o.seed ?? 1;
  const shadow = o.shadow ?? .18;
  c.save();
  c.translate(x + w / 2, y + h / 2); c.rotate(rot); c.translate(-w / 2, -h / 2);
  if (shadow > 0) {
    c.save();
    c.shadowColor = `rgba(70,55,35,${shadow})`; c.shadowBlur = 26; c.shadowOffsetY = 12;
    skRect(c, 3, 5, w, h, { jitter: 3, seed: sd, r: o.r ?? 8 });
    c.fillStyle = 'rgba(90,70,45,.05)'; c.fill();
    c.restore();
  }
  skRect(c, 0, 0, w, h, { jitter: 3, seed: sd, r: o.r ?? 8 });
  c.fillStyle = fill; c.fill();
  if (o.edge !== false) {
    skRect(c, 0, 0, w, h, { jitter: 3, seed: sd, r: o.r ?? 8 });
    c.strokeStyle = rgba(INK3, .30); c.lineWidth = 1.6; c.stroke();
  }
  c.restore();
}

/* ---------- 桌面线（地平） ---------- */
function deskLine(y, o = {}) {
  const col = o.color ?? rgba(INK3, .30), sd = o.seed ?? 3;
  const pts = [];
  for (let i = 0; i <= 10; i++) pts.push([-40 + (W + 80) * i / 10, y + (rnd(i, sd) - .5) * 5]);
  inkStroke(X, pts, { w: 2.6, color: col, alpha: .9, seed: sd, taper: .12, bristle: 3, dry: .05 });
}

/* 纸面水痕：一次性烘焙成整幅图层，每帧只 drawImage —— 大模糊不能逐帧算 */
let WASH_LAYER = null;
function washLayer() {
  if (WASH_LAYER) return WASH_LAYER;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const blobs = [
    { x: 300, y: 210, r: 470, c: GAMB, a: .085 },
    { x: 1610, y: 850, r: 520, c: IND, a: .070 },
    { x: 1080, y: 120, r: 400, c: CIN, a: .050 }
  ];
  blobs.forEach((b, i) => {
    inkWash(c, b.x, b.y, b.r, { seed: 40 + i, color: b.c, alpha: b.a, blur: 96, layers: 2, wob: .18 });
  });
  WASH_LAYER = cv;
  return cv;
}

/* ---------- 背景 ---------- */
function paperBg(o = {}) {
  X.fillStyle = o.base ?? PAPER; X.fillRect(0, 0, W, H);
  layPaper(false, o.ox ?? 0, o.oy ?? 0, 1);
  /* 纸面晕染：柔和水痕（纯色模糊，无描边、无渐变、不画彩色轮廓） */
  if (o.wash !== false) X.drawImage(washLayer(), 0, 0);
  if (o.desk !== false) deskLine(o.deskY ?? 792, { color: rgba(INK3, .26) });
}
function nightBg(o = {}) {
  X.fillStyle = o.base ?? NIGHT; X.fillRect(0, 0, W, H);
  layPaper(true, o.ox ?? 0, o.oy ?? 0, 1);
  /* 手绘网格纸 */
  if (o.grid !== false) {
    const step = o.step ?? 80;
    for (let x = 0; x <= W; x += step) {
      const pts = []; for (let y = 0; y <= H; y += 60) pts.push([x + (rnd(y, x) - .5) * 3, y]);
      inkStroke(X, pts, { w: 1.1, color: rgba(NIGHTP, .10), alpha: 1, seed: x, taper: 0, bristle: 1, dry: .3 });
    }
    for (let y = 0; y <= H; y += step) {
      const pts = []; for (let x = 0; x <= W; x += 60) pts.push([x, y + (rnd(x, y) - .5) * 3]);
      inkStroke(X, pts, { w: 1.1, color: rgba(NIGHTP, .10), alpha: 1, seed: y + 7, taper: 0, bristle: 1, dry: .3 });
    }
  }
}

/* ---------- 章节标题（❶ + 手写标题，学自参考片的章节卡） ---------- */
function chapterTitle(c, num, title, x, y, o = {}) {
  const size = o.size ?? 74, col = o.color ?? INK, sd = o.seed ?? 5;
  const track = o.track ?? size * .05;
  const chars = [...title];
  c.font = `400 ${size}px ${FH}`;
  let tw = 0;
  chars.forEach(ch => { tw += (c.measureText(ch).width || size) + track; });
  tw = Math.max(0, tw - track);
  const r = size * .40;
  const tx = o.align === 'left' ? x + tw / 2 : x;   /* 标题中心 */
  const cx = tx - tw / 2 - r - 18;                 /* 编号圈在标题左侧 */
  c.save();
  /* 编号圆：手绘朱砂圈 */
  c.globalAlpha = o.alpha ?? 1;
  skCircle(c, cx, y, r, { jitter: 2.4, seed: sd });
  c.strokeStyle = o.numColor ?? CIN; c.lineWidth = 5.2; c.stroke();
  skCircle(c, cx, y, r * .97, { jitter: 2.4, seed: sd + 3 });
  c.strokeStyle = rgba(o.numColor ?? CIN, .35); c.lineWidth = 1.8; c.stroke();
  c.font = `400 ${size * .52}px ${FU}`;
  c.fillStyle = o.numColor ?? CIN; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(num), cx, y + 2);
  c.restore();
  handTitle(c, title, tx, y, size, col, { seed: sd + 1, track });
  return tw;
}

/* ---------- 手绘图标（抖动的矢量线稿） ---------- */
function skIcon(c, type, x, y, s, col = INK, lw = 3.2, sd = 1) {
  c.save();
  c.translate(x, y); c.scale(s, s);
  c.strokeStyle = col; c.fillStyle = col;
  c.lineWidth = lw / s; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  const J = (i, k) => (rnd(i * 7 + k, sd) - .5) * 1.6;
  switch (type) {
    case 'chat':
      c.moveTo(-18 + J(1, 1), -17 + J(1, 2)); c.lineTo(15 + J(2, 1), -17 + J(2, 2));
      c.quadraticCurveTo(19, -17, 19, -12); c.lineTo(19, 5); c.quadraticCurveTo(19, 10, 14, 10);
      c.lineTo(-2, 10); c.lineTo(-10, 19); c.lineTo(-9, 10); c.lineTo(-15, 10);
      c.quadraticCurveTo(-19, 10, -19, 5); c.lineTo(-19, -12); c.quadraticCurveTo(-19, -17, -14, -17);
      c.closePath(); c.stroke(); break;
    case 'music':
      c.moveTo(7 + J(1, 1), -19); c.lineTo(7, 9); c.moveTo(7, -19); c.lineTo(-11, -13); c.lineTo(-11, 11); c.stroke();
      c.beginPath(); c.ellipse(-15, 13, 6, 5, -.3, 0, TAU); c.fill();
      c.beginPath(); c.ellipse(3, 11, 6, 5, -.3, 0, TAU); c.fill(); break;
    case 'sfx':
      c.moveTo(-19, -6); c.lineTo(-9, -6); c.lineTo(2, -16); c.lineTo(2, 16); c.lineTo(-9, 6); c.lineTo(-19, 6); c.closePath(); c.stroke();
      c.moveTo(9, -8); c.quadraticCurveTo(17, 0, 9, 8); c.moveTo(13, -14); c.quadraticCurveTo(25, 0, 13, 14); c.stroke(); break;
    case 'image':
      c.moveTo(-19, -13); c.lineTo(19, -13); c.lineTo(19, 14); c.lineTo(-19, 14); c.closePath(); c.stroke();
      c.moveTo(-19, 7); c.lineTo(-6, -6); c.lineTo(4, 4); c.lineTo(11, -2); c.lineTo(19, 6); c.stroke();
      c.beginPath(); c.arc(8, -6, 3.4, 0, TAU); c.fill(); break;
    case 'video':
      c.moveTo(-20, -13); c.lineTo(7, -13); c.lineTo(7, 13); c.lineTo(-20, 13); c.closePath(); c.stroke();
      c.moveTo(7, -4); c.lineTo(20, -12); c.lineTo(20, 12); c.lineTo(7, 4); c.closePath(); c.stroke(); break;
    case 'canvas':
      c.moveTo(-20, -9); c.lineTo(-5, -9); c.lineTo(-5, 6); c.lineTo(-20, 6); c.closePath(); c.stroke();
      c.moveTo(6, -20); c.lineTo(21, -20); c.lineTo(21, -5); c.lineTo(6, -5); c.closePath(); c.stroke();
      c.moveTo(6, 6); c.lineTo(21, 6); c.lineTo(21, 21); c.lineTo(6, 21); c.closePath(); c.stroke();
      c.moveTo(-5, -1.5); c.lineTo(6, -12.5); c.moveTo(-5, 5.5); c.lineTo(6, 13.5); c.stroke(); break;
    case 'edit':
      c.moveTo(-17, -14); c.lineTo(17, 14); c.moveTo(-17, 14); c.lineTo(17, -14); c.stroke();
      c.beginPath(); c.arc(-15, -17, 5, 0, TAU); c.stroke();
      c.beginPath(); c.arc(-15, 17, 5, 0, TAU); c.stroke(); break;
    case 'chip':
      c.moveTo(-14, -14); c.lineTo(14, -14); c.lineTo(14, 14); c.lineTo(-14, 14); c.closePath(); c.stroke();
      for (let i = 0; i < 3; i++) { const o2 = -7 + i * 7;
        c.moveTo(o2, -14); c.lineTo(o2, -22); c.moveTo(o2, 14); c.lineTo(o2, 22);
        c.moveTo(-14, o2); c.lineTo(-22, o2); c.moveTo(14, o2); c.lineTo(22, o2); }
      c.stroke(); break;
    case 'cloud':
      c.arc(-26, 8, 24, Math.PI * .5, Math.PI * 1.5);
      c.arc(0, -14, 28, Math.PI * .95, Math.PI * 1.98);
      c.arc(30, 6, 20, Math.PI * 1.3, Math.PI * .5);
      c.closePath(); c.stroke(); break;
    case 'search':
      c.beginPath(); c.arc(-4, -4, 13, 0, TAU); c.stroke();
      c.moveTo(6, 6); c.lineTo(17, 17); c.stroke(); break;
    case 'check':
      c.moveTo(-11, 0); c.lineTo(-3, 9); c.lineTo(12, -10); c.stroke(); break;
    case 'play':
      c.moveTo(-8, -13); c.lineTo(13, 0); c.lineTo(-8, 13); c.closePath(); c.fill(); break;
    case 'send':
      c.moveTo(-13, 0); c.lineTo(13, 0); c.moveTo(5, -8); c.lineTo(13, 0); c.lineTo(5, 8); c.stroke(); break;
    case 'key':
      c.moveTo(-19, 0); c.lineTo(19, 0); c.stroke();
      [-12, -4, 4, 12].forEach((o2, i) => { c.moveTo(o2, -7); c.lineTo(o2 + 7, 0); c.lineTo(o2, 7); c.closePath(); c.fill(); }); break;
    case 'transition':
      c.moveTo(-17, -15); c.lineTo(-17, 15); c.lineTo(-2, 0); c.closePath(); c.fill();
      c.moveTo(17, -15); c.lineTo(17, 15); c.lineTo(2, 0); c.closePath(); c.fill(); break;
    case 'folder':
      c.moveTo(-19, -12); c.lineTo(-4, -12); c.lineTo(0, -7); c.lineTo(19, -7); c.lineTo(19, 13); c.lineTo(-19, 13); c.closePath(); c.stroke(); break;
    case 'timeline':
      c.moveTo(-19, -13); c.lineTo(19, -13); c.moveTo(-19, 0); c.lineTo(19, 0); c.moveTo(-19, 13); c.lineTo(19, 13); c.stroke();
      c.moveTo(-6, -13); c.lineTo(-6, 13); c.stroke(); break;
    case 'palette':
      c.beginPath(); c.arc(0, 0, 19, 0, TAU); c.stroke();
      c.beginPath(); c.arc(-7, -6, 3, 0, TAU); c.fill();
      c.beginPath(); c.arc(3, -8, 3, 0, TAU); c.fill();
      c.beginPath(); c.arc(9, 2, 3, 0, TAU); c.fill(); break;
    case 'caption':
      c.moveTo(-19, -11); c.lineTo(19, -11); c.lineTo(19, 11); c.lineTo(-19, 11); c.closePath(); c.stroke();
      c.moveTo(-13, 0); c.lineTo(-3, 0); c.moveTo(-8, -5); c.lineTo(-8, 5); c.stroke();
      c.moveTo(2, -4); c.lineTo(14, -4); c.moveTo(2, 3); c.lineTo(11, 3); c.stroke(); break;
    case 'agent':
      c.moveTo(-16, 10); c.lineTo(-16, -8); c.lineTo(16, -8); c.lineTo(16, 10); c.closePath(); c.stroke();
      c.moveTo(-6, -8); c.lineTo(-6, -16); c.lineTo(6, -16); c.lineTo(6, -8); c.stroke();
      c.beginPath(); c.arc(-7, 1, 2.4, 0, TAU); c.fill();
      c.beginPath(); c.arc(7, 1, 2.4, 0, TAU); c.fill(); break;
  }
  c.restore();
}

/* ---------- 吉祥物「墨人」 ----------
   比例学自参考片的方块小人：一体式方块身体 + 两只竖椭圆反白眼。
   朱砂围巾是它唯一的暖色 —— 对应参考片"主角用高饱和暖色、压住冷暗背景"的策略。
   o: {pose:'idle'|'walk'|'jump'|'peek'|'cheer', t, phase, face, body, cin, arm, item, squash} */
function inkMan(c, x, y, h, o = {}) {
  const pose = o.pose ?? 'idle', t = o.t ?? 0, ph = o.phase ?? 0;
  const face = o.face ?? PAPER, body = o.body ?? INK, cin = o.cin ?? CIN;
  let bounce = 0, tilt = 0, squash = o.squash ?? 1;
  if (pose === 'idle') bounce = Math.sin(t * 2.4 + ph) * h * .012;
  if (pose === 'walk') { bounce = Math.abs(Math.sin(t * 6.2 + ph)) * h * .026; tilt = Math.sin(t * 6.2 + ph) * .045; }
  if (pose === 'cheer') bounce = Math.sin(t * 5 + ph) * h * .020;

  const legH = h * .11;
  const bw = h * .52 * squash, bh = h * .70 * squash;
  const boxTop = y - legH - bh + bounce;
  const boxL = x - bw / 2, boxT = boxTop;

  c.save();
  c.translate(x, y); c.rotate(tilt); c.translate(-x, -y);

  /* 腿 */
  c.strokeStyle = body; c.lineWidth = h * .042; c.lineCap = 'round';
  const sw2 = pose === 'walk' ? Math.sin(t * 6.2 + ph) * h * .065 : h * .016;
  c.beginPath();
  c.moveTo(x - bw * .19, y - legH + 2); c.lineTo(x - bw * .19 + sw2, y);
  c.moveTo(x + bw * .19, y - legH + 2); c.lineTo(x + bw * .19 - sw2, y);
  c.stroke();

  /* 主体方块（手绘圆角 + 水彩积聚边） */
  wash(c, cc => {
    cc.beginPath();
    const r = bw * .17;
    cc.moveTo(boxL + r, boxT);
    cc.lineTo(boxL + bw - r, boxT);
    cc.quadraticCurveTo(boxL + bw, boxT, boxL + bw, boxT + r);
    cc.lineTo(boxL + bw, boxT + bh - r);
    cc.quadraticCurveTo(boxL + bw, boxT + bh, boxL + bw - r, boxT + bh);
    cc.lineTo(boxL + r, boxT + bh);
    cc.quadraticCurveTo(boxL, boxT + bh, boxL, boxT + bh - r);
    cc.lineTo(boxL, boxT + r);
    cc.quadraticCurveTo(boxL, boxT, boxL + r, boxT);
    cc.closePath();
  }, body, { alpha: .97, seed: 3, edge: 2.6, bx: boxL, by: boxT, bw, bh });

  /* 墨夜里的轮廓线：深墨身体画在深墨底上会糊掉，补一圈浅色边把角色托出来 */
  if (o.rim) {
    c.save();
    c.strokeStyle = rgba(o.rim, .44);
    c.lineWidth = Math.max(2, h * .013);
    c.lineJoin = 'round';
    c.beginPath();
    const r = bw * .17;
    c.moveTo(boxL + r, boxT);
    c.lineTo(boxL + bw - r, boxT);
    c.quadraticCurveTo(boxL + bw, boxT, boxL + bw, boxT + r);
    c.lineTo(boxL + bw, boxT + bh - r);
    c.quadraticCurveTo(boxL + bw, boxT + bh, boxL + bw - r, boxT + bh);
    c.lineTo(boxL + r, boxT + bh);
    c.quadraticCurveTo(boxL, boxT + bh, boxL, boxT + bh - r);
    c.lineTo(boxL, boxT + r);
    c.quadraticCurveTo(boxL, boxT, boxL + r, boxT);
    c.closePath();
    c.stroke();
    c.restore();
  }

  /* 眼睛：两只竖椭圆反白 */
  const eyeY = boxT + bh * .30;
  c.fillStyle = face;
  c.beginPath(); c.ellipse(x - bw * .21, eyeY, bw * .085, bh * .135, 0, 0, TAU); c.fill();
  c.beginPath(); c.ellipse(x + bw * .21, eyeY, bw * .085, bh * .135, 0, 0, TAU); c.fill();

  /* 朱砂腰带：唯一的高饱和色，压住冷暗背景
     （学自参考片「主角用高饱和暖色、背景压暗」的主角配色策略） */
  const scy = boxT + bh * .60;
  const sw3 = Math.sin(t * 3.1 + ph) * h * .010;
  inkStroke(c, [[boxL - bw * .04, scy], [x - bw * .10, scy + h * .016], [x + bw * .14, scy - h * .008], [boxL + bw * 1.04, scy + sw3]],
    { w: h * .050, color: cin, alpha: .95, seed: 9, bristle: 3, dry: .05 });

  /* 手臂 */
  const armUp = o.arm === 'up' || o.arm === 'cheer' || o.arm === 'carry';
  c.strokeStyle = body; c.lineWidth = h * .040; c.lineCap = 'round';
  if (pose === 'peek') {
    c.beginPath();
    c.moveTo(boxL - 2, boxT + bh * .34); c.lineTo(boxL - bw * .30, boxT + bh * .24);
    c.moveTo(boxL + bw + 2, boxT + bh * .34); c.lineTo(boxL + bw * 1.30, boxT + bh * .24);
    c.stroke();
  } else if (armUp) {
    c.beginPath();
    c.moveTo(boxL + 4, boxT + bh * .28); c.lineTo(boxL - bw * .16, boxT - bh * .10);
    c.moveTo(boxL + bw - 4, boxT + bh * .28); c.lineTo(boxL + bw * 1.16, boxT - bh * .10);
    c.stroke();
  } else {
    c.beginPath();
    c.moveTo(boxL + 3, boxT + bh * .32); c.lineTo(boxL - bw * .14, boxT + bh * .52);
    c.moveTo(boxL + bw - 3, boxT + bh * .32); c.lineTo(boxL + bw * 1.14, boxT + bh * .52);
    c.stroke();
  }
  c.restore();

  /* 手持物 */
  if (o.item) {
    const iy = armUp ? boxTop - bh * .16 : boxTop + bh * .52;
    o.item(c, x, iy, h);
  }
}

/* ---------- 手绘光标 ---------- */
function skCursor(c, x, y, s = 1, col = INK) {
  c.save(); c.translate(x, y); c.scale(s, s);
  const pts = [[0, 0], [1, 31], [8.5, 24], [14.5, 37], [20.5, 34], [14.5, 21.5], [24.5, 20.5]];
  wash(c, cc => {
    cc.beginPath();
    pts.forEach((p, i) => { const jx = (rnd(i, 3) - .5) * 1.2, jy = (rnd(i, 7) - .5) * 1.2; if (i === 0) cc.moveTo(p[0] + jx, p[1] + jy); else cc.lineTo(p[0] + jx, p[1] + jy); });
    cc.closePath();
  }, col, { alpha: .96, seed: 2, edge: 2.2, bx: 0, by: 0, bw: 26, bh: 38 });
  c.restore();
}

/* ---------- 打字机（逐字出现） ---------- */
function typed(c, s, n, x, y, size, col = INK, font = FK, align = 'left') {
  const sub = s.slice(0, Math.max(0, Math.floor(n)));
  text(c, sub, x, y, size, col, 400, align, font);
  return textW(c, sub, size, 400, font);
}

/* 把半透明像素（抗锯齿边缘）的 RGB 换成底色：
   logo 贴在纸上时边缘直接融进纸色，不再露出 1px 白边；不透明像素不受影响。 */
function flattenOn(bg, im) {
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const c = cv.getContext('2d');
  c.drawImage(im, 0, 0);
  const d = c.getImageData(0, 0, cv.width, cv.height);
  const px = d.data, br = hex2rgb(bg);
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    /* 官方 PNG 从 1536 缩到 1024 后，圆角板外还留着一层 alpha 1~23 的缩放噪点，
       叠在纸上会显出一块方形灰纱。这里直接清零。 */
    if (a < 24) { px[i + 3] = 0; continue; }
    if (a < 255) { px[i] = br[0]; px[i + 1] = br[1]; px[i + 2] = br[2]; }
  }
  c.putImageData(d, 0, 0);
  return cv;
}

/* 界面截图 → 铅笔稿 / 蓝图稿
   · 先把偏蓝紫的像素映射到墨青（彻底去掉蓝紫商务 AI 味）
   · 再灰度化 + 轻微暖调；invert=true 时反相，得到「深底浅线」的蓝图线稿 */
function sketchify(im, o = {}) {
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const c = cv.getContext('2d');
  c.drawImage(im, 0, 0);
  const d = c.getImageData(0, 0, cv.width, cv.height), px = d.data;
  const inv = !!o.invert, k = o.contrast ?? 1.0, dim = o.dim ?? 1;
  for (let i = 0; i < px.length; i += 4) {
    let r = px[i], g = px[i + 1], b = px[i + 2];
    if (b > r && b >= g && (b - Math.min(r, g)) > 14) {
      const l = .30 * r + .59 * g + .11 * b;
      r = l * .70; g = l * .88; b = l;
    }
    let gray = .30 * r + .59 * g + .11 * b;
    gray = 128 + (gray - 128) * k;
    gray = (gray < 0 ? 0 : gray > 255 ? 255 : gray) * dim;
    let R = gray * 1.03, G = gray * .995, B = gray * .95;
    if (inv) { R = 255 - R; G = 255 - G; B = 255 - B; }
    px[i] = R; px[i + 1] = G; px[i + 2] = B;
  }
  c.putImageData(d, 0, 0);
  return cv;
}

/* ---------- 图片预加载 ----------
   opt.bg    : 非空时把半透明像素（抗锯齿边缘）的 RGB 换成底色
               （官方 logo 圆角外沿 1px 白边就是这样消掉的）
   opt.sketch: 界面截图转铅笔稿；opt.invert 时转蓝图线稿 */
const IMGS = {};
function loadImg(key, src, opt = {}) {
  return new Promise(res => {
    const im = new Image();
    im.onload = () => {
      let out = im;
      if (opt.sketch) out = sketchify(im, { invert: opt.invert, contrast: opt.contrast });
      if (opt.bg) out = flattenOn(opt.bg, out);
      IMGS[key] = out;
      res(true);
    };
    im.onerror = () => res(false);
    im.src = src;
  });
}

/* ---------- 快速变焦遮挡（创意转场） ----------
   out：出场镜末段 —— 镜头冲进（1 → 2.3），墨色长带自右扫入盖满画面
   in ：入场镜首段 —— 墨带继续扫出画面，镜头拉回（2.3 → 1）
   切点两侧都是「墨带盖满」，所以剪辑点上完全看不到跳变。 */
let ZMAX = 2.30;            /* 变焦上限（:root --ink-zoom 可改） */
let SWIPE_L = 1950;         /* 墨带半长（沿长轴）（:root --ink-swipe-l 可改） */
let SWIPE_T = 900;          /* 墨带半厚（:root --ink-swipe-t 可改） */
const SWIPE_ROT = -0.19;      /* 墨带倾角（斜着扫，不呆板） */

/* 返回 {k, cx}；不在生效区间返回 null（= 这一镜不走变焦遮挡） */
function zoomGate(t, mode, o = {}) {
  const dur = o.dur ?? .30;
  const t0 = o.t0 ?? 0;
  if (mode === 'out' && t <= t0) return null;
  if (mode === 'in' && t >= t0 + dur) return null;
  const u = clamp((t - t0) / dur);
  if (mode === 'out') return { k: lerp(1, ZMAX, eo(u)), cx: lerp(3900, 1845, u) };
  return { k: lerp(ZMAX, 1, eo(u)), cx: lerp(60, -2060, u) };
}

/* 墨色横扫带：两端手绘毛边 + 朱砂细线 + 甩在前面的墨点。
   整条带自右向左扫：出场时左端（毛边）在扫，入场时右端（毛边）在扫。 */
function inkSwipe(c, cx, o = {}) {
  const sd = o.seed ?? 7;
  const lead = o.lead ?? -1;
  c.save();
  c.translate(cx, H / 2);
  c.rotate(SWIPE_ROT);
  const N = 26;
  const cap = (x0, sgn, salt) => {
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const y = -SWIPE_T + (2 * SWIPE_T) * (i / N);
      const tp = Math.pow(Math.abs(y) / SWIPE_T, 1.5);
      const j = (rnd(i, sd + salt) - .5) * 46 * (1 - tp * .45);
      pts.push([x0 + j * sgn, y]);
    }
    return pts;
  };
  const L = cap(-SWIPE_L, 1, 0);
  const R = cap(SWIPE_L, -1, 30);
  /* 带身 */
  c.beginPath();
  c.moveTo(L[0][0], L[0][1]);
  for (const q of L) c.lineTo(q[0], q[1]);
  for (let i = R.length - 1; i >= 0; i--) c.lineTo(R[i][0], R[i][1]);
  c.closePath();
  c.fillStyle = INK;
  c.fill();
  /* 带身里的一道枯笔 */
  c.save();
  c.clip();
  c.strokeStyle = rgba(INK2, .50); c.lineWidth = 30; c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-SWIPE_L * .8, -SWIPE_T * .34);
  c.bezierCurveTo(-SWIPE_L * .2, -SWIPE_T * .66, SWIPE_L * .4, -SWIPE_T * .20, SWIPE_L * .8, -SWIPE_T * .48);
  c.stroke();
  c.restore();
  /* 两端的朱砂毛边（必须在旋转上下文里画：点的坐标是墨带的局部坐标） */
  [L, R].forEach((pts, i) => {
    inkStroke(c, pts, { w: 9, color: rgba(CIN, .95), alpha: .95, seed: sd + 50 + i * 7, taper: .18, bristle: 3, dry: .10, step: 5 });
  });
  c.restore();
  /* 甩在前缘前面的墨点 */
  for (let i = 0; i < 8; i++) {
    const r = rnd(i, sd + 40);
    const dy = (rnd(i, sd + 60) - .5) * SWIPE_T * 1.7;
    const dx = lead * (SWIPE_L + 40 + r * 230);
    const px = cx + dx * Math.cos(SWIPE_ROT) - dy * Math.sin(SWIPE_ROT);
    const py = H / 2 + dx * Math.sin(SWIPE_ROT) + dy * Math.cos(SWIPE_ROT);
    c.save(); c.globalAlpha = .5 + r * .4;
    c.fillStyle = i % 3 === 0 ? CIN : INK;
    c.beginPath(); c.arc(px, py, 5 + r * 13, 0, TAU); c.fill();
    c.restore();
  }
}

/* 手绘蓝图网格（拆解图纸的底纹，极低透明度，只作纹理）
   drift：网格缓慢漂移的速度（px/s），让底子一直有呼吸，不至于死板 */
function blueprint(c, t, o = {}) {
  const a = (o.alpha ?? .085) * p(t, o.t0 ?? 0, o.t1 ?? .6);
  if (a <= .002) return;
  const step = o.step ?? 120;
  const drift = o.drift ? (t * o.drift) % step : 0;
  c.save();
  c.globalAlpha = a;
  c.strokeStyle = NIGHTP;
  c.lineWidth = 1.1;
  for (let x = -step + drift; x <= W + step; x += step) { c.beginPath(); c.moveTo(x + .5, 0); c.lineTo(x + .5, H); c.stroke(); }
  for (let y = -step + drift; y <= H + step; y += step) { c.beginPath(); c.moveTo(0, y + .5); c.lineTo(W, y + .5); c.stroke(); }
  c.restore();
}

/* 贴在界面角上的手写纸标签（像真的便签钉在截图上） */
function paperTag(c, s, x, y, o = {}) {
  const size = o.size ?? 52, padX = o.padX ?? 26, padY = o.padY ?? 19;
  const tw = textW(c, s, size, 400, FH) + padX * 2;
  const th = size + padY * 2;
  c.save();
  c.save();
  c.shadowColor = 'rgba(0,0,0,.50)'; c.shadowBlur = 18; c.shadowOffsetY = 8;
  skRect(c, x, y, tw, th, { jitter: 4, seed: o.seed ?? 3, r: 5 });
  c.fillStyle = PAPER2; c.fill();
  c.restore();
  skRect(c, x, y, tw, th, { jitter: 4, seed: o.seed ?? 3, r: 5 });
  c.strokeStyle = rgba(INK, .50); c.lineWidth = 2.4; c.stroke();
  hand(c, s, x + tw / 2, y + th - padY * .62, size, INK, 'center');
  c.restore();
  return { w: tw, h: th };
}
