/* HHAIStudio · V4「墨彩纸片」版 · 各镜绘制
   ------------------------------------------------------------------
   每镜一个函数，签名 f(t)，t 是本镜本地时间（0..SHOT_DUR）。
   画面只依赖 t：没有计时器、没有状态推进、没有未播种随机。
   ------------------------------------------------------------------ */

/* 每镜在全片里的起点：摄影机推移用它换算成全片统一时钟，跨切点连续 */
const SHOT_AT = { s01: 0, s02: 2.5, s03: 5, s04: 8, s05: 11, s06: 14, s07: 17, s08: 20, s08m: 20,
  s09: 23.5, s10: 26.5, s11: 32, s12: 35, s13: 38, s14: 41, s15: 44.5, s16: 47.5, s17: 50.5,
  s18: 54, s19: 57, s20: 62, s21: 65, s22: 68, s23: 70 };

const IMG_LOGO = '../assets/logo.png';
const IMG_NODE = '../assets/ui-captures/02b-画布节点-放大.png';
const IMG_TIMELINE = '../assets/ui-captures/01-剪辑-多轨时间线.png';
const IMG_MIXER = '../assets/ui-captures/05-音频-混音台.png';
const IMG_EXPORT = '../assets/ui-captures/06-交付-导出成片.png';
const IMG_CANVAS_DRAG = '../assets/ui-captures/04-画布-节点拖动.png';
const IMG_PLAYHEAD = '../assets/ui-captures/07-剪辑-播放头拖动.png';

/* ---------- 通用零件 ---------- */

/* 两个颜色之间插值（调色动画用） */
function mixHex(a, b, u) {
  const ca = hex2rgb(a), cb = hex2rgb(b), k = clamp(u);
  return rgb2hex(lerp(ca[0], cb[0], k), lerp(ca[1], cb[1], k), lerp(ca[2], cb[2], k));
}

/* 二次贝塞尔采样成点列（画连接线用） */
function curvePts(x0, y0, cx, cy, x1, y1, n = 26) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, iu = 1 - u;
    out.push([iu * iu * x0 + 2 * iu * u * cx + u * u * x1, iu * iu * y0 + 2 * iu * u * cy + u * u * y1]);
  }
  return out;
}

/* 手绘虚线：短线段 + 笔触 */
function inkDash(c, x0, y0, x1, y1, o = {}) {
  const col = o.color ?? INK, al = o.alpha ?? 1, lw = o.w ?? 3;
  const seg = o.seg ?? 24, gap = o.gap ?? 15, sd = o.seed ?? 1;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
  let d = 0, k = 0;
  while (d < len) {
    const e = Math.min(len, d + seg);
    if (k % 2 === 0) {
      inkStroke(c, [[x0 + ux * d, y0 + uy * d], [x0 + ux * e, y0 + uy * e]],
        { w: lw, color: col, alpha: al, seed: sd + k, taper: .30, bristle: 1, dry: .12, step: 6 });
    }
    d = e + gap; k++;
  }
}

/* 手绘箭头 */
function inkArrow(c, x0, y0, x1, y1, o = {}) {
  const col = o.color ?? INK, al = o.alpha ?? 1, lw = o.w ?? 3.4, sd = o.seed ?? 1;
  inkStroke(c, [[x0, y0], [x1, y1]], { w: lw, color: col, alpha: al, seed: sd, taper: .16, bristle: 2, dry: .10, step: 6 });
  const a = Math.atan2(y1 - y0, x1 - x0), hl = o.head ?? 20;
  inkStroke(c, [[x1 - Math.cos(a - .40) * hl, y1 - Math.sin(a - .40) * hl], [x1, y1],
    [x1 - Math.cos(a + .40) * hl, y1 - Math.sin(a + .40) * hl]],
    { w: lw, color: col, alpha: al, seed: sd + 3, taper: .30, bristle: 2, dry: .08, step: 6 });
}

/* 画布上的手绘节点卡片（界面即道具） */
function canvasNode(c, x, y, w, h, o = {}) {
  const sd = o.seed ?? 1, col = o.color ?? NIGHTP, acc = o.accent ?? GAMB;
  c.save();
  c.translate(x + w / 2, y + h / 2); c.rotate(o.rot ?? 0); c.translate(-w / 2, -h / 2);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 22; c.shadowOffsetY = 9;
  skRect(c, 0, 0, w, h, { jitter: 4, seed: sd, r: 10 }); c.fillStyle = NIGHT2; c.fill();
  c.restore();
  /* 头部条 */
  skRect(c, 0, 0, w, 46, { jitter: 3, seed: sd + 1, r: 10 });
  c.fillStyle = rgba(acc, .14); c.fill();
  skIcon(c, o.icon, 32, 24, .82, rgba(acc, .95), 3, sd + 2);
  text(c, o.title, 58, 25, 24, rgba(col, .86), 500, 'left', FU);
  /* 内容行 */
  for (let i = 0; i < 3; i++) {
    const w2 = (w - 56) * (.45 + rnd(i, sd + 3) * .48);
    c.fillStyle = rgba(col, .17); c.fillRect(28, 80 + i * 26, w2, 6);
  }
  /* 左右端口 */
  c.strokeStyle = rgba(col, .42); c.lineWidth = 2.4;
  skCircle(c, 0, h / 2, 7, { jitter: 1.4, seed: sd + 4 }); c.stroke();
  skCircle(c, w, h / 2, 7, { jitter: 1.4, seed: sd + 5 }); c.stroke();
  c.restore();
}

/* 从真实界面截图里裁一块贴到纸上（保持像素，不重绘） */
function uiCrop(c, key, x, y, w, h, o = {}) {
  const im = IMGS[key]; if (!im) return;
  const sw = o.sw ?? im.width, sh = o.sh ?? im.height;
  const s = Math.min(w / sw, h / sh);
  const dw = sw * s, dh = sh * s;
  c.save();
  c.translate(x + w / 2, y + h / 2); c.rotate(o.rot ?? 0); c.translate(-dw / 2, -dh / 2);
  c.drawImage(im, o.sx ?? 0, o.sy ?? 0, sw, sh, 0, 0, dw, dh);
  c.globalCompositeOperation = 'screen';
  c.globalAlpha = o.lift ?? .10;
  c.fillStyle = NIGHTP; c.fillRect(0, 0, dw, dh);
  c.restore();
}

/* 官方 logo 从墨晕里显影（原图贴上，不改色、不立体化） */
function logoReveal(c, cx, cy, size, t, o = {}) {
  const sd = o.seed ?? 3;
  const grow = eo(p(t, 0, .55));
  const show = p(t, .30, 1);
  if (grow > 0) {
    inkWash(c, cx, cy, size * .82 * grow, { seed: sd, color: INK, alpha: .050, blur: 44, layers: 3, wob: .20 });
  }
  const im = IMGS.logo;
  if (im && show > 0) {
    c.save();
    c.globalAlpha = show;
    const s = size * lerp(.955, 1, eo(show));
    c.translate(cx, cy); c.scale(s / im.width, s / im.height);
    c.drawImage(im, -im.width / 2, -im.height / 2);
    c.restore();
  }
  /* 手绘墨框：像用毛笔在 logo 外勾了一圈，替掉生硬的贴纸感 */
  if (im && show > .55) {
    const fk = p(show, .55, 1);
    c.save();
    c.globalAlpha = fk * .92;
    const s = size * lerp(.955, 1, eo(show));
    const m = size * .020, r = s * .19 + m;
    const pts = roundRectPoints(cx - s / 2 - m, cy - s / 2 - m, s + m * 2, s + m * 2, r, 64, size * .010, sd + 13);
    inkStroke(c, pts, { w: size * .024, color: INK, alpha: .88, seed: sd + 11, taper: .20, bristle: 4, dry: .10, step: 5 });
    c.restore();
  }
  /* 墨滴飞溅 */
  const sp = p(t, .12, .75);
  if (sp > 0 && sp < 1) {
    c.save();
    for (let i = 0; i < 9; i++) {
      const a = rnd(i, sd) * TAU;
      const d = size * (.62 + rnd(i, sd + 1) * .42) * sp;
      const r = (2.5 + rnd(i, sd + 2) * 6) * (1 - sp * .55);
      c.beginPath(); c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d * .8, r, 0, TAU);
      c.fillStyle = rgba(INK, .55 * (1 - sp * .3)); c.fill();
    }
    c.restore();
  }
}

/* 纸上贴一张真实截图（保持像素，不重绘；mode 决定它是铅笔稿还是蓝图稿） */
function shotCard(c, key, x, y, w, h, o = {}) {
  const im = IMGS[key];
  const rot = o.rot ?? 0, dark = !!o.dark;
  const fill = dark ? NIGHT2 : PAPER2;
  const edge = dark ? rgba(NIGHTP, .30) : rgba(INK3, .34);
  c.save();
  c.translate(x + w / 2, y + h / 2); c.rotate(rot); c.translate(-w / 2, -h / 2);
  /* 纸片阴影 */
  c.save();
  c.shadowColor = dark ? 'rgba(0,0,0,.45)' : 'rgba(70,55,35,.22)';
  c.shadowBlur = 24; c.shadowOffsetY = 10;
  skRect(c, 0, 0, w, h, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.fillStyle = fill; c.fill();
  c.restore();
  skRect(c, 0, 0, w, h, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.fillStyle = fill; c.fill();
  c.strokeStyle = edge; c.lineWidth = 1.6; c.stroke();
  if (im) {
    c.save();
    skRect(c, 10, 10, w - 20, h - 20, { jitter: 2, seed: (o.seed ?? 2) + 5, r: 5 });
    c.clip();
    const s = Math.min((w - 20) / im.width, (h - 20) / im.height);
    const dw = im.width * s, dh = im.height * s;
    c.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
    /* 纸上的截图再提亮一点，像铅笔稿；夜里的只微微提亮 */
    c.globalCompositeOperation = 'screen';
    c.globalAlpha = dark ? .08 : .26;
    c.fillStyle = dark ? NIGHTP : PAPER;
    c.fillRect(0, 0, w, h);
    c.restore();
  }
  c.restore();
}

/* 手绘标签条 */
function label(c, s, x, y, size = 34, o = {}) {
  const col = o.color ?? INK;
  const w = textW(c, s, size, 400, FH) + size * .9;
  c.save();
  c.globalAlpha = o.alpha ?? 1;
  const bx = o.align === 'center' ? x - w / 2 : x;
  inkStroke(c, [[bx + 4, y], [bx + w - 4, y - 2]], { w: size * .22, color: o.underline ?? rgba(CIN, .55), alpha: .8, seed: 2, taper: .5, bristle: 2, dry: .12 });
  hand(c, s, bx + w / 2, y - size * .70, size, col, 'center');
  c.restore();
  return w;
}

/* 章节卡（编号圆 + 手写标题），学自参考片的顶部章节条 */
function chap(c, num, title, o = {}) {
  chapterTitle(c, num, title, o.x ?? 960, o.y ?? 150, {
    size: o.size ?? 66, color: o.color ?? INK,
    numColor: o.numColor ?? CIN, alpha: o.alpha ?? 1, titleW: o.titleW ?? 460
  });
}

/* ---------- S01 · 片头：墨里显影 ---------- */
function s01(t) {
  paperBg({ deskY: 866 });
  /* 左下角洇进来的一片墨（柔边，不抢主体） */
  const grow = eo(p(t, 0, .70));
  if (grow > 0) {
    inkWash(X, 120, 960, 420 * grow, { seed: 20, color: INK, alpha: .075, blur: 60, layers: 3, wob: .28 });
  }
  logoReveal(X, 960, 396, 300, t, { seed: 6 });

  /* 手写品牌名，逐字落笔 */
  const name = 'HHAIStudio';
  const appear = p(t, .62, 1.45);
  if (appear > 0) {
    const n = name.length * appear;
    handTitle(X, name, 960, 700, 104, INK, { seed: 8, track: 4 });
    /* 覆盖未写出的部分用纸色遮罩 → 简化为按字符裁剪 */
    X.save();
    X.beginPath();
    const total = textW(X, name, 104, 400, FH) + 4 * (name.length - 1);
    let cx = 960 - total / 2;
    const idx = Math.floor(n);
    const chars = [...name];
    for (let i = 0; i < chars.length; i++) {
      const w = X.measureText(chars[i]).width || 104;
      if (i >= idx) { X.rect(cx - 4, 640, w + 8, 130); }
      cx += w + 4;
    }
    X.clip();
    X.fillStyle = PAPER; X.fillRect(760, 630, 420, 150);
    /* 但纸纹会被盖住 → 重新叠一层 */
    X.restore();
    /* 重画被遮区域的纸纹 */
    X.save();
    X.beginPath();
    cx = 960 - total / 2;
    for (let i = 0; i < chars.length; i++) {
      const w = X.measureText(chars[i]).width || 104;
      if (i >= idx) X.rect(cx - 4, 630, w + 8, 140);
      cx += w + 4;
    }
    X.clip();
    layPaper(false, 0, 0, 1);
    X.restore();
  }

  /* 朱砂落款 */
  const sk = p(t, 1.30, 1.75);
  if (sk > 0) {
    X.save(); X.globalAlpha = sk;
    seal(X, 1652, 792, 84, '墨彩', { seed: 11, rot: -.06 });
    X.restore();
  }
  /* 收尾沉入下一镜的纸色（不爆白） */
  const out = p(t, 2.05, 2.5);
  if (out > 0) { X.fillStyle = rgba(PAPER, out * .55); X.fillRect(0, 0, W, H); }
}

/* ---------- S02 · 一个想法就够了 ---------- */
function s02(t) {
  paperBg({ deskY: 866 });
  chap(X, 1, '对话入口', { y: 132, alpha: p(t, .05, .35) * .9 });

  /* 对话纸条 */
  const inK = eo(p(t, .12, .55));
  if (inK > 0) {
    const bx = 170, by = 268, bw = 940, bh = 240;
    X.save();
    X.globalAlpha = inK;
    X.translate(bx + bw / 2, by + bh / 2); X.scale(lerp(.97, 1, inK), lerp(.97, 1, inK)); X.translate(-bw / 2, -bh / 2);
    paperCard(X, 0, 0, bw, bh, { fill: PAPER2, seed: 3, shadow: .20, r: 10 });
    /* 引号 */
    X.save(); X.globalAlpha = .20;
    X.font = `400 120px ${FH}`; X.fillStyle = INK; X.textAlign = 'left'; X.textBaseline = 'middle';
    X.fillText('「', 34, 62);
    X.restore();
    /* 逐字打字 */
    const typedN = p(t, .42, 1.55) * 8;
    typed(X, '做一支产品宣传片', 8, 96, 118, 62, INK, FH, 'left');
    /* 覆盖未打出的字 */
    X.save();
    X.beginPath();
    const full = '做一支产品宣传片';
    const shown = Math.floor(typedN);
    let cx = 96;
    X.font = `400 62px ${FH}`;
    for (let i = 0; i < full.length; i++) {
      const w = X.measureText(full[i]).width;
      if (i >= shown) X.rect(cx - 3, 78, w + 6, 84);
      cx += w;
    }
    X.clip(); X.fillStyle = PAPER2; X.fillRect(90, 70, 860, 100);
    X.restore();
    /* 光标 */
    if (typedN > 0 && typedN < 8) {
      const cw = X.measureText(full.slice(0, shown)).width;
      X.save(); X.globalAlpha = .55 + .45 * Math.abs(Math.sin(t * 6));
      X.fillStyle = CIN; X.fillRect(96 + cw + 6, 86, 5, 66);
      X.restore();
    }
    /* 落款小字 */
    X.globalAlpha = .55;
    hand(X, 'HHAIStudio', bw - 44, bh - 42, 30, SLATE, 'right');
    X.restore();
    X.restore();
  }

  /* 右侧真实界面截图纸片 */
  const ck = eo(p(t, .70, 1.15));
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    shotCard(X, 'node', 1218, 236, 540, 430, { rot: .035, seed: 6 });
    X.restore();
  }

  /* 墨人从纸片后探头（先画人，再画纸片遮挡下半身） */
  const pk = p(t, 1.25, 1.75);
  if (pk > 0) {
    const h = 430 * pk;
    inkMan(X, 1498, 528, h, { pose: 'peek', t, phase: 1.2, face: PAPER, body: INK });
  }
  /* 纸片盖住墨人下半身 */
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    shotCard(X, 'node', 1218, 236, 540, 430, { rot: .035, seed: 6 });
    X.restore();
  }

  /* 底部手写句 */
  const qk = p(t, 1.7, 2.15);
  if (qk > 0) {
    X.save(); X.globalAlpha = qk;
    hand(X, '一个想法，就够了。', 640, 706, 56, INK, 'center');
    X.restore();
  }
}

/* ---------- S03 · 意图识别：拆成六件事 ---------- */
function s03(t) {
  paperBg({ deskY: 866 });
  chap(X, 2, '意图识别 · 自动拆解', { y: 132, alpha: p(t, .05, .35) * .9 });

  /* 引言 */
  const qk = p(t, .10, .40);
  if (qk > 0) {
    X.save(); X.globalAlpha = qk;
    hand(X, '「做一支产品宣传片」', 960, 268, 54, INK2, 'center');
    X.restore();
  }

  /* 六张便签，沿一条弧排开 */
  const items = [
    { icon: 'chat', label: '对话', col: CIN },
    { icon: 'music', label: '音乐', col: IND },
    { icon: 'sfx', label: '音效', col: IND },
    { icon: 'image', label: '图像', col: GAMB },
    { icon: 'video', label: '视频', col: CIN },
    { icon: 'edit', label: '剪辑', col: IND }
  ];
  const cx = 960, cy = 940, R = 520;
  const span = 1.62;
  items.forEach((it, i) => {
    const a = -Math.PI / 2 + (i - (items.length - 1) / 2) * (span / (items.length - 1));
    const px = cx + Math.cos(a) * R * 1.42;
    const py = cy + Math.sin(a) * R * .80;
    const st = .28 + i * .11;
    const k = eo(p(t, st, st + .55));
    if (k <= 0) return;
    const w = 200, h = 158;
    X.save();
    X.globalAlpha = k;
    X.translate(px, py); X.rotate(lerp(.16, 0, k) * (i % 2 ? 1 : -1)); X.translate(-w / 2, -h / 2);
    X.scale(lerp(.86, 1, k), lerp(.86, 1, k));
    /* 便签阴影 */
    X.save(); X.shadowColor = 'rgba(70,55,35,.22)'; X.shadowBlur = 20; X.shadowOffsetY = 9;
    skRect(X, 0, 0, w, h, { jitter: 4, seed: i + 2, r: 6 }); X.fillStyle = PAPER2; X.fill();
    X.restore();
    /* 便签色块（淡）+ 手绘描边 */
    skRect(X, 0, 0, w, h, { jitter: 6, seed: i + 2, r: 6 });
    X.fillStyle = rgba(it.col, .10); X.fill();
    const bp = roundRectPoints(0, 0, w, h, 6, 44, 5, i + 2);
    inkStroke(X, bp, { w: 2.6, color: rgba(INK3, .62), alpha: .95, seed: i + 5, bristle: 2, dry: .08, step: 5 });
    /* 图标 */
    skIcon(X, it.icon, w / 2, h * .40, 1.05, rgba(it.col, .92), 3.4, i + 4);
    /* 标签 */
    hand(X, it.label, w / 2, h - 32, 40, INK, 'center');
    X.restore();
  });

  /* 墨人在便签下方巡视 */
  const wk = p(t, .95, 1.35);
  if (wk > 0) {
    const hx = 960 - 300 + Math.sin(t * 1.5) * 90;
    inkMan(X, hx, 866, 268 * wk, { pose: 'walk', t, phase: .4, face: PAPER, body: INK });
  }
}

/* ---------- S08 · 视频大模型 API（墨夜 + 真的开窗） ---------- */
function s08(t) {
  nightBg({ step: 90 });
  chap(X, 7, '视频大模型 API', { y: 128, color: NIGHTP, numColor: GAMB, alpha: p(t, .05, .35) * .9 });

  /* 左：静态图小纸片 */
  const lk = eo(p(t, .10, .50));
  if (lk > 0) {
    X.save(); X.globalAlpha = lk;
    shotCard(X, 'export', 150, 360, 420, 280, { rot: -.04, seed: 7, dark: true });
    X.restore();
    hand(X, '静态图', 360, 700, 38, NIGHTP, 'center');
  }

  /* 中：云印章 */
  const ck = eo(p(t, .35, .75));
  if (ck > 0) {
    const cx = 810, cy = 500, r = 118;
    X.save(); X.globalAlpha = ck;
    skCircle(X, cx, cy, r, { jitter: 6, seed: 12 });
    X.fillStyle = rgba(GAMB, .13); X.fill();
    X.strokeStyle = rgba(GAMB, .85); X.lineWidth = 5; X.stroke();
    skIcon(X, 'cloud', cx, cy - 16, 1.25, rgba(GAMB, .95), 3.6, 3);
    text(X, 'API', cx, cy + 52, 40, rgba(GAMB, .95), 700, 'center', FU);
    hand(X, '视频大模型', cx, cy + 158, 34, NIGHTP, 'center');
    X.restore();
  }

  /* 墨人推图 */
  const mk = p(t, .55, .95);
  if (mk > 0) {
    inkMan(X, 600, 700, 220 * mk, { pose: 'walk', t, phase: 2.0, face: NIGHTP, body: '#0E1417' });
  }

  /* 物件串连：手绘墨线（学参考片把界面做成道具、再用路径串起来） */
  const lnk = eo(p(t, .45, .95));
  if (lnk > 0) {
    X.save(); X.globalAlpha = lnk * .85;
    inkStroke(X, [[578, 478], [638, 466], [690, 460]], { w: 4, color: rgba(NIGHTP, .55), alpha: .95, seed: 41, bristle: 2, dry: .10, step: 5 });
    inkStroke(X, [[934, 460], [1000, 450], [1066, 436]], { w: 4, color: rgba(NIGHTP, .55), alpha: .95, seed: 42, bristle: 2, dry: .10, step: 5 });
    X.restore();
  }

  /* 右：窗口（真的开窗，透出下方轨道 2 的画面） */
  const wx = 1075, wy = 250, ww = 690, wh = 500;
  const wk = eo(p(t, .80, 1.15));
  if (wk > 0) {
    X.save(); X.globalAlpha = wk;
    /* 窗框 */
    skRect(X, wx, wy, ww, wh, { jitter: 4, seed: 9, r: 12 });
    X.strokeStyle = rgba(NIGHTP, .55); X.lineWidth = 3.4; X.stroke();
    hand(X, '动态镜头', wx + ww / 2, wy - 34, 40, NIGHTP, 'center');
    X.restore();
  }
  /* 进度环 */
  const pr = p(t, 1.25, 2.55);
  if (pr > 0 && pr < 1) {
    const ccx = wx + ww - 92, ccy = wy + wh - 88;
    X.save();
    skCircle(X, ccx, ccy, 40, { jitter: 3, seed: 4 }); X.strokeStyle = rgba(NIGHTP, .22); X.lineWidth = 6; X.stroke();
    X.beginPath(); X.arc(ccx, ccy, 40, -Math.PI / 2, -Math.PI / 2 + TAU * pr);
    X.strokeStyle = GAMB; X.lineWidth = 6; X.lineCap = 'round'; X.stroke();
    X.restore();
  }
  /* 真的开窗：擦掉画布，让下方轨道透出来 */
  const cut = p(t, 1.15, 1.55);
  if (cut > 0) {
    X.save();
    X.globalCompositeOperation = 'destination-out';
    X.beginPath();
    const iw = ww - 26, ih = wh - 26;
    X.roundRect(wx + 13, wy + 13, iw, ih, 8);
    X.fill();
    X.restore();
    /* 窗内加一层极淡的冷色雾，避免纯透 */
    X.save();
    X.globalCompositeOperation = 'source-over';
    X.globalAlpha = .10 * (1 - p(t, 2.6, 3.2));
    X.fillStyle = NIGHTP; X.fillRect(wx + 13, wy + 13, iw, ih);
    X.restore();
  }
}

/* ---------- S11 · HHAIStudio 软件爆炸拆解 ----------
   四个工作区的真实界面纸片：从画面外聚到中心叠成一叠，再沿四向炸开落位。 */
function s11(t) {
  nightBg({ step: 90 });
  blueprint(X, t, { alpha: .085, step: 120, t0: .05, t1: .70, drift: 14 });

  /* 四块纸片：home=落位中心 / fan=聚拢中心 / dir=飞入方向 */
  const P = [
    { key: 'node4_p',    home: [400, 356],  rot: -.050, dir: [-.80, -.60], fan: [860, 470],  fr: -.22,  sr: -.470, seed: 201 },
    { key: 'cards_p',    home: [1355, 372], rot: .045,  dir: [.85, -.52],  fan: [1060, 500], fr: .14,   sr: .445,  seed: 202 },
    { key: 'timeline_e', home: [570, 790],  rot: -.018, dir: [-.75, .66],  fan: [920, 700],  fr: .07,   sr: -.400, seed: 203 },
    { key: 'wave_e',     home: [1520, 775], rot: .022,  dir: [.90, .44],   fan: [1020, 820], fr: -.12,  sr: .470,  seed: 204 }
  ];
  const D0 = 1250;
  const uA = eo(p(t, .10, .92));          /* 聚拢 */
  const uB = p(t, .92, 1.78);             /* 炸开 */
  const ob = uB <= 0 ? 0 : 1 + 2.2 * Math.pow(uB - 1, 3) + 1.2 * Math.pow(uB - 1, 2);

  const posAt = (q, ua, ub) => {
    const sx = q.home[0] + q.dir[0] * D0, sy = q.home[1] + q.dir[1] * D0;
    if (ub <= 0) return [lerp(sx, q.fan[0], ua), lerp(sy, q.fan[1], ua), lerp(q.sr, q.fr, ua)];
    return [lerp(q.fan[0], q.home[0], ub), lerp(q.fan[1], q.home[1], ub), lerp(q.fr, q.rot, eo(ub))];
  };

  /* 中心：HHAIStudio 手写标（聚拢前占住画面中心，叠上后被盖住） */
  const wk = p(t, .14, .48) * (1 - p(t, .86, .96));
  if (wk > 0) {
    X.save(); X.globalAlpha = wk;
    skCircle(X, 960, 540, 296, { jitter: 8, seed: 231 });
    X.strokeStyle = rgba(GAMB, .34); X.lineWidth = 3.4; X.stroke();
    handTitle(X, 'HHAIStudio', 960, 512, 104, NIGHTP, { seed: 233, track: 2 });
    hand(X, '一个软件 · 四个工作区', 960, 596, 40, rgba(NIGHTP, .70), 'center');
    X.restore();
  }

  /* 残影（先画一遍残影，再画本体） */
  if (uB > .02 && uB < .999) {
    P.forEach(q => {
      const g1 = posAt(q, uA, Math.max(0, uB - .07));
      const g2 = posAt(q, uA, Math.max(0, uB - .14));
      X.save(); X.globalAlpha = .18; uiSheet(X, q.key, g2[0], g2[1], g2[2], { seed: q.seed + 7 }); X.restore();
      X.save(); X.globalAlpha = .34; uiSheet(X, q.key, g1[0], g1[1], g1[2], { seed: q.seed + 7 }); X.restore();
    });
  } else if (uA > .02 && uA < .999) {
    P.forEach(q => {
      const g1 = posAt(q, Math.max(0, uA - .09), 0);
      X.save(); X.globalAlpha = .22; uiSheet(X, q.key, g1[0], g1[1], g1[2], { seed: q.seed + 7 }); X.restore();
    });
  }

  /* 爆炸瞬间：朱砂冲击线 + 墨圈 + 墨点 */
  const bu = p(t, .92, 1.54);
  if (bu > 0) {
    const a = 1 - bu;
    X.save();
    for (let i = 0; i < INK_PARAMS.burst; i++) {
      const ang = (i / INK_PARAMS.burst) * TAU + .18;
      const r0 = 120 + rnd(i, 221) * 90;
      const r1 = r0 + 260 + rnd(i, 231) * 340;
      inkStroke(X, [[960 + Math.cos(ang) * r0, 540 + Math.sin(ang) * r0],
        [960 + Math.cos(ang) * r1, 540 + Math.sin(ang) * r1]],
        { w: 5 + rnd(i, 241) * 9, color: i % 3 === 0 ? rgba(GAMB, .92) : rgba(CIN, .88), alpha: a * .92, seed: 250 + i, taper: .55, bristle: 3, dry: .10, step: 6 });
    }
    X.restore();
    X.save();
    const rr = lerp(70, 640, eo(bu));
    skCircle(X, 960, 540, rr, { jitter: 9, seed: 255 });
    X.strokeStyle = rgba(NIGHTP, .38 * a); X.lineWidth = lerp(20, 2, bu); X.stroke();
    X.restore();
    X.save();
    for (let i = 0; i < INK_PARAMS.dots; i++) {
      const ang = (i / INK_PARAMS.dots) * TAU + .31;
      const d = 150 + eo(bu) * (420 + rnd(i, 261) * 380);
      X.globalAlpha = a * .9;
      X.fillStyle = i % 4 === 0 ? CIN : INK;
      X.beginPath(); X.arc(960 + Math.cos(ang) * d, 540 + Math.sin(ang) * d, 4 + rnd(i, 271) * 12, 0, TAU); X.fill();
    }
    X.restore();
  }

  /* 四块纸片本体 */
  P.forEach(q => {
    const m = posAt(q, uA, ob);
    uiSheet(X, q.key, m[0], m[1], m[2], { seed: q.seed });
  });

  /* 标签：贴在各自纸片上方（屏幕固定位，落位后才出现） */
  const TAGS = [
    { s: '画布', x: 90,   y: 29,  seed: 211 },
    { s: '交付', x: 905,  y: 28,  seed: 212 },
    { s: '剪辑', x: 40,   y: 603, seed: 213 },
    { s: '音频', x: 1160, y: 642, seed: 214 }
  ];
  TAGS.forEach((tg, i) => {
    const at = 1.78 + i * .10;
    const k = eo(p(t, at, at + .40));
    if (k <= 0) return;
    X.save(); X.globalAlpha = k;
    X.translate(0, lerp(-16, 0, k));
    const sz = paperTag(X, tg.s, tg.x, tg.y, { seed: tg.seed, size: 46 });
    /* 朱砂引线：标签 → 纸片 */
    const cx = tg.x + sz.w / 2;
    inkStroke(X, [[cx, tg.y + sz.h + 3], [cx, tg.y + sz.h + 13]],
      { w: 2.4, color: rgba(CIN, .80), alpha: .9, seed: tg.seed + 4, taper: .30, bristle: 2, dry: .10, step: 5 });
    X.restore();
  });

  /* 一句话：四个工作区 */
  const tk = eo(p(t, 2.10, 2.55));
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    hand(X, '一个软件，四个工作区', 1500, 960, 42, rgba(NIGHTP, .92), 'center');
    X.restore();
  }

  /* 朱砂印章 */
  const sk = eo(p(t, 2.32, 2.72));
  if (sk > 0) {
    X.save(); X.globalAlpha = sk;
    stamp(X, 1230, 1012, 96, '一体', { seed: 215, rot: -.04, alpha: sk * .92 });
    X.restore();
  }

  /* 墨人（角色贯穿全片） */
  const mk = eo(p(t, 2.20, 2.72));
  if (mk > 0) {
    nightMan(X, 1782, 1044, 232 * mk, { pose: 'idle', t, phase: .8 });
  }
}

/* ---------- S17 · 时间轴语义搜索 ---------- */
function s17(t) {
  nightBg({ step: 90 });
  chap(X, 15, '时间轴语义搜索', { y: 128, color: NIGHTP, numColor: GAMB, alpha: p(t, .05, .35) * .9 });

  /* 搜索纸条 */
  const sk = eo(p(t, .15, .50));
  if (sk > 0) {
    const bx = 520, by = 250, bw = 880, bh = 110;
    X.save(); X.globalAlpha = sk;
    skRect(X, bx, by, bw, bh, { jitter: 4, seed: 21, r: 10 });
    X.fillStyle = NIGHT2; X.fill();
    X.strokeStyle = rgba(GAMB, .55); X.lineWidth = 2.6; X.stroke();
    skIcon(X, 'search', bx + 52, by + bh / 2, 1.0, rgba(GAMB, .9), 3.4, 6);
    const q = '产品特写镜头';
    const n = p(t, .42, 1.75) * q.length;
    typed(X, q, n, bx + 96, by + bh / 2 + 2, 44, NIGHTP, FH, 'left');
    /* 未打出的字用面板底色遮住 */
    X.save();
    X.beginPath();
    X.font = `400 44px ${FH}`;
    let cx = bx + 96;
    const shown = Math.floor(n);
    for (let i = 0; i < q.length; i++) {
      const w = X.measureText(q[i]).width;
      if (i >= shown) X.rect(cx - 2, by + 24, w + 4, 62);
      cx += w;
    }
    X.clip(); X.fillStyle = NIGHT2; X.fillRect(bx + 90, by + 20, 790, 72);
    X.restore();
    if (n > 0 && n < q.length) {
      const cw = X.measureText(q.slice(0, shown)).width;
      X.save(); X.globalAlpha = .5 + .5 * Math.abs(Math.sin(t * 6));
      X.fillStyle = GAMB; X.fillRect(bx + 96 + cw + 4, by + 32, 4, 46);
      X.restore();
    }
    X.restore();
  }

  /* 时间线 */
  const tk = eo(p(t, .30, .70));
  if (tk > 0) {
    const tx = 140, ty = 560, tw = 1640, th = 320;
    X.save(); X.globalAlpha = tk;
    skRect(X, tx, ty, tw, th, { jitter: 3, seed: 23, r: 8 });
    X.fillStyle = NIGHT2; X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 2.2; X.stroke();
    const lanes = [['视频', 0], ['音频', 1], ['文字', 2]];
    lanes.forEach((ln, i) => {
      const ly = ty + 56 + i * 84;
      text(X, ln[0], tx + 28, ly + 20, 26, rgba(NIGHTP, .5), 400, 'left', FU);
      for (let j = 0; j < 10; j++) {
        const cl = 150 + j * 156;
        const cw2 = 120 + rnd(j, i) * 46;
        const hit = [1, 4, 6].includes(j);
        const hk = hit ? p(t, 1.95 + (j % 3) * .22, 2.35 + (j % 3) * .22) : 0;
        skRect(X, cl, ly - 16, cw2, 56, { jitter: 5, seed: j + i * 7, r: 6 });
        X.fillStyle = hit ? rgba(CIN, .30) : rgba(NIGHTP, .13);
        X.fill();
        const cp = roundRectPoints(cl, ly - 16, cw2, 56, 6, 34, 3, j + i * 7 + 1);
        if (hk > 0) {
          X.save(); X.globalAlpha = hk;
          inkStroke(X, cp, { w: 3.2, color: CIN, alpha: .95, seed: j + i * 11, bristle: 2, dry: .08, step: 5 });
          X.restore();
        } else {
          inkStroke(X, cp, { w: 1.8, color: rgba(NIGHTP, .32), alpha: .9, seed: j + i * 11, bristle: 1, dry: .14, step: 5 });
        }
      }
    });
    X.restore();
  }
  /* 命中计数 */
  const ck = p(t, 2.55, 3.0);
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    hand(X, '找到 3 个相关镜头', 960, 940, 46, GAMB, 'center');
    X.restore();
  }
}

/* ---------- S20 · 两条线合流 ---------- */
function s20(t) {
  paperBg({ deskY: 866 });
  const mix = eo(p(t, .10, .70));
  if (mix > 0) {
    /* 两条墨带从左右向中央拧 */
    const twist = mix * 1.5;
    for (let side = 0; side < 2; side++) {
      const sgn = side ? 1 : -1;
      const col = side ? IND : CIN;
      const pts = [];
      for (let i = 0; i <= 22; i++) {
        const u = i / 22;
        const x = lerp(sgn < 0 ? -120 : W + 120, 960, u);
        const y = 470 + Math.sin(u * Math.PI * 1.6 + twist * 2) * 130 * (1 - u * .3);
        pts.push([x, y]);
      }
      inkStroke(X, pts, { w: 26, color: col, alpha: .88, seed: 31 + side, taper: .18, bristle: 5, dry: .05, step: 6 });
    }
    /* 中央拧结：柔和墨团（墨带真正交会的位置，团要够大才透得出角色） */
    if (mix > 0) {
      inkWash(X, 960, 560, 232 * mix, { seed: 33, color: CIN, alpha: .34, blur: 46, layers: 3, wob: .18 });
      wash(X, cc => { inkBlob(cc, 960, 560, 158 * mix, { seed: 34, wob: .16, n: 34 }); },
        CIN, { alpha: .80, seed: 34, edge: 7, bx: 960 - 166, by: 560 - 166, bw: 332, bh: 332 });
    }
  }
  /* 墨人破纸而出 */
  const out = p(t, 1.05, 1.70);
  if (out > 0) {
    const h = 470 * eo(out);
    const sq = out > .82 ? lerp(1.12, 1, p(out, .82, 1)) : 1;
    inkMan(X, 960, 866, h, { pose: 'jump', t, phase: 0, face: PAPER, body: INK, squash: sq });
    /* 冲击墨圈 */
    const ring = p(t, 1.05, 1.75);
    if (ring > 0) {
      X.save();
      const rr3 = lerp(60, 420, eo(ring));
      skCircle(X, 960, 846, rr3, { jitter: 7, seed: 35 });
      X.strokeStyle = rgba(INK, .55 * (1 - ring)); X.lineWidth = lerp(16, 2, ring); X.stroke();
      X.restore();
    }
  }
  /* 合流文字 */
  const tk = p(t, 1.55, 2.05);
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    handTitle(X, 'AI 生成  ×  人工精修', 960, 200, 76, INK, { seed: 37, track: 3 });
    X.restore();
  }
}

/* ---------- S22 · 品牌定版 ---------- */
function s22(t) {
  paperBg({ deskY: 866 });
  logoReveal(X, 960, 392, 268, t, { seed: 41 });
  const k = p(t, .55, 1.15);
  if (k > 0) {
    X.save(); X.globalAlpha = k;
    handTitle(X, 'HHAIStudio', 960, 664, 96, INK, { seed: 43, track: 4 });
    X.restore();
  }
  const k2 = p(t, .95, 1.6);
  if (k2 > 0) {
    X.save(); X.globalAlpha = k2;
    hand(X, '让 AI 做辅助，把更多时间留给你的想法和创意', 960, 782, 44, INK2, 'center');
    X.restore();
  }
  const k3 = p(t, 1.35, 1.8);
  if (k3 > 0) {
    X.save(); X.globalAlpha = k3;
    seal(X, 1660, 792, 78, '匠造', { seed: 45, rot: .05 });
    X.restore();
  }
}

/* ---------- S23 · CTA ---------- */
function s23(t) {
  const seqT = 2 + t;            /* 与 S22 共用一条片尾时间轴 */
  paperBg({ deskY: 866 });
  logoReveal(X, 960, 330, 216, seqT, { seed: 41 });
  const k = p(t, .35, .85);
  if (k > 0) {
    X.save(); X.globalAlpha = k;
    handTitle(X, 'HHAIStudio', 960, 552, 78, INK, { seed: 43, track: 4 });
    X.restore();
  }
  /* 印章按钮 */
  const bk = p(t, .55, 1.05);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    const bx = 960, by = 700, bw = 300, bh = 92;
    skRect(X, bx - bw / 2, by - bh / 2, bw, bh, { jitter: 4, seed: 47, r: 46 });
    X.fillStyle = CIN; X.fill();
    X.strokeStyle = rgba(CIN2, .8); X.lineWidth = 3; X.stroke();
    hand(X, '立即体验', bx, by + 2, 46, PAPER, 'center');
    X.restore();
  }
  const u2 = p(t, .95, 1.4);
  if (u2 > 0) {
    X.save(); X.globalAlpha = u2;
    text(X, 'HHAIStudio', 960, 800, 32, SLATE, 400, 'center', FU);
    X.restore();
  }
  /* 墨人举官方 logo 牌（左下） */
  const hk = p(t, .25, .8);
  if (hk > 0) {
    inkMan(X, 300, 980, 300 * eo(hk), {
      pose: 'cheer', t, phase: .7, face: PAPER, body: INK, arm: 'up',
      item: (c, bx, by, h) => {
        const im = IMGS.logo; if (!im) return;
        const s = h * .42;
        c.save();
        c.translate(bx, by);
        c.rotate(-.10);
        c.shadowColor = 'rgba(60,45,25,.35)'; c.shadowBlur = 18; c.shadowOffsetY = 7;
        skRect(c, -s / 2, -s / 2, s, s, { jitter: 3, seed: 51, r: s * .18 });
        c.fillStyle = PAPER2; c.fill();
        c.restore();
        c.save();
        c.translate(bx, by); c.rotate(-.10);
        c.drawImage(im, -s / 2, -s / 2, s, s);
        c.restore();
      }
    });
  }
  /* 收尾沉入纸色 */
  const out = p(t, 1.7, 2.0);
  if (out > 0) { X.fillStyle = rgba(PAPER, out * .85); X.fillRect(0, 0, W, H); }
}

/* ---------- S10 · 自动成片：素材匣开匣，便签飞进时间线 ---------- */
function s10(t) {
  paperBg({ deskY: 866 });
  chap(X, 9, '自动成片', { y: 118, alpha: p(t, .05, .35) * .9 });

  /* 「镜头拉远」：素材匣缩小挪到左上角，时间线由窄条展开成多轨 */
  const pull = eo(p(t, 2.70, 4.30));
  const bs = lerp(1, .62, pull);
  const bx = lerp(790, 296, pull);
  const by = lerp(196, 182, pull);
  const bw = 400 * bs, bh = 224 * bs;

  const boxK = eo(p(t, .18, .60));
  if (boxK > 0) {
    X.save(); X.globalAlpha = boxK;
    X.translate(bx + bw / 2, by + bh / 2);
    X.scale(bs, bs);
    X.translate(-200, -112);
    /* 匣内暖光 */
    wash(X, cc => { inkBlob(cc, 200, 112, 170 * boxK, { seed: 81, wob: .18, n: 30 }); },
      GAMB, { alpha: .40, seed: 81, edge: 6, bx: 22, by: -66, bw: 356, bh: 356 });
    /* 匣身 */
    skRect(X, 0, 0, 400, 224, { jitter: 5, seed: 82, r: 10 });
    X.fillStyle = PAPER2; X.fill();
    X.strokeStyle = rgba(INK3, .46); X.lineWidth = 2.6; X.stroke();
    /* 匣口 */
    skRect(X, 24, 18, 352, 40, { jitter: 4, seed: 83, r: 5 });
    X.fillStyle = rgba(INK, .62); X.fill();
    /* 翻开的盖子 */
    X.save();
    X.translate(200, 4);
    X.rotate(lerp(0, -.55, eo(p(t, .38, .86))));
    X.translate(-200, 0);
    skRect(X, 0, -32, 400, 42, { jitter: 4, seed: 84, r: 8 });
    X.fillStyle = PAPER3; X.fill();
    X.strokeStyle = rgba(INK3, .40); X.lineWidth = 2.2; X.stroke();
    X.restore();
    X.restore();
    /* 匣子标签（画在缩放外面，字号永远够大） */
    hand(X, '素材匣', bx + bw / 2, by + bh + 42, 34, INK2, 'center');
  }

  /* 下方多轨时间线：随「拉远」由窄条展开成多轨 */
  const tlK = eo(p(t, 1.05, 1.55));
  const tlY = lerp(950, 790, eo(p(t, 1.30, 3.10)));
  if (tlK > 0) {
    const tx = 180, tw = 1560;
    X.save(); X.globalAlpha = tlK;
    const lanes = [['视频', 0], ['音频', 1], ['文字', 2]];
    lanes.forEach((ln, i) => {
      const ly = tlY + 30 + i * 66;
      if (ly > 1046) return;
      text(X, ln[0], tx + 16, ly + 14, 26, rgba(INK3, .80), 400, 'left', FU);
      X.strokeStyle = rgba(INK4, .38); X.lineWidth = 1.6;
      X.beginPath(); X.moveTo(tx + 84, ly + 26); X.lineTo(tx + tw - 20, ly + 26); X.stroke();
    });
    X.restore();
  }

  /* 六张便签从匣里飞出，落到时间线对应轨道 */
  const tags = [
    { icon: 'chat', label: '对话', col: CIN, lane: 0, x: 300 },
    { icon: 'music', label: '音乐', col: IND, lane: 1, x: 480 },
    { icon: 'sfx', label: '音效', col: IND, lane: 1, x: 690 },
    { icon: 'image', label: '图像', col: GAMB, lane: 0, x: 900 },
    { icon: 'video', label: '视频', col: CIN, lane: 0, x: 1110 },
    { icon: 'edit', label: '剪辑', col: IND, lane: 2, x: 1330 }
  ];
  const sx0 = bx + bw / 2, sy0 = by + 26 * bs;
  tags.forEach((tg, i) => {
    const st = .85 + i * .24;
    const u = eo(p(t, st, st + .60));
    if (u <= 0) return;
    const land = eo(p(t, st + .58, st + .95));
    const ex = tg.x, ey = tlY + 30 + tg.lane * 66;
    const path = curvePts(sx0, sy0, (sx0 + ex) / 2, sy0 - 210, ex, ey, 24);
    const n = Math.max(2, Math.round(path.length * u));
    const pos = path[Math.min(n - 1, path.length - 1)];
    /* 飞行中：便签卡 */
    if (land < .98) {
      const tw = 150, th = 62;
      X.save();
      X.globalAlpha = Math.min(1, u * 1.6) * (1 - land);
      X.translate(pos[0], pos[1]); X.rotate(lerp(.22, 0, u) * (i % 2 ? 1 : -1));
      X.save();
      X.shadowColor = 'rgba(70,55,35,.24)'; X.shadowBlur = 16; X.shadowOffsetY = 7;
      skRect(X, -tw / 2, -th / 2, tw, th, { jitter: 4, seed: 90 + i, r: 7 }); X.fillStyle = PAPER2; X.fill();
      X.restore();
      skRect(X, -tw / 2, -th / 2, tw, th, { jitter: 4, seed: 90 + i, r: 7 });
      X.strokeStyle = rgba(INK3, .55); X.lineWidth = 2.2; X.stroke();
      skIcon(X, tg.icon, -tw / 2 + 32, 0, .78, rgba(tg.col, .95), 3, 90 + i);
      hand(X, tg.label, 18, 2, 34, INK, 'center');
      X.restore();
    }
    /* 落定后变成时间线上的片段块 */
    if (land > 0) {
      X.save(); X.globalAlpha = land * .9;
      skRect(X, ex - 48, ey - 22, 96, 44, { jitter: 4, seed: 96 + i, r: 6 });
      X.fillStyle = rgba(tg.col, .26); X.fill();
      X.strokeStyle = rgba(INK3, .45); X.lineWidth = 1.6; X.stroke();
      skIcon(X, tg.icon, ex - 30, ey, .46, rgba(tg.col, .95), 2.6, 96 + i);
      X.restore();
    }
  });

  /* 自动成片：时间线逐层铺满，片段卡上拍点 */
  const fillRows = [
    { lane: 0, n: 9, col: IND, seed: 130 },
    { lane: 1, n: 7, col: GAMB, seed: 140 },
    { lane: 2, n: 6, col: CIN, seed: 150 }
  ];
  fillRows.forEach((row, ri) => {
    for (let j = 0; j < row.n; j++) {
      const st = 2.40 + ri * .20 + j * .12;
      const k = eo(p(t, st, st + .38));
      if (k <= 0) continue;
      const bw2 = 76 + rnd(j, row.seed) * 64;
      const bx2 = 262 + j * 172;
      const by2 = tlY + 8 + row.lane * 66;
      X.save(); X.globalAlpha = k * .82;
      skRect(X, bx2, by2, Math.max(6, bw2 * k), 44, { jitter: 4, seed: row.seed + j, r: 6 });
      X.fillStyle = rgba(row.col, .22); X.fill();
      X.strokeStyle = rgba(INK3, .38); X.lineWidth = 1.5; X.stroke();
      X.restore();
    }
  });

  /* 中段：一句结论 */
  const tk = p(t, 4.30, 5.05);
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    hand(X, '一条想法 → 一支成片', 1160, 420, 56, INK, 'center');
    hand(X, '素材自动落位，逐段卡上拍点', 1160, 486, 34, INK2, 'center');
    seal(X, 1160, 566, 78, '成片', { seed: 97, rot: .05, alpha: tk * .9 });
    X.restore();
  }

  /* 墨人在右侧指挥 */
  const manK = eo(p(t, 1.05, 1.45));
  if (manK > 0) {
    inkMan(X, 1636, 706, 352 * manK, { pose: 'cheer', t, phase: .9, face: PAPER, body: INK, arm: 'up' });
  }
}

/* ---------- S12 · 自由画布 · 节点编排（墨夜） ---------- */
function s12(t) {
  nightBg({ step: 90 });
  chap(X, 10, '自由画布 · 节点编排', { y: 126, color: NIGHTP, numColor: GAMB, alpha: p(t, .05, .35) * .9 });

  const A = { x: 268, y: 322, w: 400, h: 250 };
  const B = { x: 1252, y: 292, w: 400, h: 250 };

  const kA = eo(p(t, .16, .56));
  if (kA > 0) {
    X.save(); X.globalAlpha = kA;
    canvasNode(X, A.x, A.y, A.w, A.h, { seed: 61, icon: 'chat', title: '文本节点', accent: CIN, rot: -.016 });
    X.restore();
  }
  const kB = eo(p(t, .38, .78));
  if (kB > 0) {
    X.save(); X.globalAlpha = kB;
    canvasNode(X, B.x, B.y, B.w, B.h, { seed: 63, icon: 'video', title: '视频节点', accent: GAMB, rot: .018 });
    X.restore();
  }

  /* 节点之间自动连出的墨线 */
  const link = curvePts(A.x + A.w + 8, A.y + A.h / 2, 960, 396, B.x - 8, B.y + B.h / 2, 28);
  const lk = eo(p(t, .72, 1.30));
  if (lk > 0) {
    const n = Math.max(2, Math.round(link.length * lk));
    X.save(); X.globalAlpha = .95;
    inkStroke(X, link.slice(0, n), { w: 6.5, color: rgba(GAMB, .82), alpha: .95, seed: 64, taper: .10, bristle: 3, dry: .07, step: 6 });
    X.restore();
  }
  /* 连线起点的朱砂小圆点 */
  const dk = eo(p(t, 1.05, 1.40));
  if (dk > 0) {
    X.save(); X.globalAlpha = dk;
    skCircle(X, A.x + A.w + 8, A.y + A.h / 2, 11, { jitter: 2, seed: 71 });
    X.fillStyle = GAMB; X.fill();
    X.restore();
  }

  /* 墨人拖着新节点进场 */
  const manK = eo(p(t, .85, 1.20));
  const walkU = eo(p(t, 1.05, 2.05));
  const settle = eo(p(t, 1.95, 2.35));
  const manX = lerp(430, 620, walkU) + settle * 170;
  const manY = 920, manH = 340 * manK;
  const cx = manX + 200, cy = manY - 344 + settle * 22;

  if (manK > 0) {
    X.save(); X.globalAlpha = manK;
    canvasNode(X, cx - 130, cy - 84, 260, 168, { seed: 67, icon: 'image', title: '图像节点', accent: IND, rot: -.03 });
    X.restore();
    if (settle > 0) {
      X.save(); X.globalAlpha = settle;
      skRect(X, cx - 130, cy - 84, 260, 168, { jitter: 4, seed: 67, r: 10 });
      X.strokeStyle = rgba(CIN, .92); X.lineWidth = 4.2; X.stroke();
      X.restore();
    }
    /* 自动连线：新节点 → 视频节点 */
    const auto = curvePts(cx + 130, cy, 1230, 640, B.x + 10, B.y + B.h / 2, 24);
    const ak = eo(p(t, 2.25, 2.80));
    if (ak > 0) {
      const n = Math.max(2, Math.round(auto.length * ak));
      X.save(); X.globalAlpha = .95;
      inkStroke(X, auto.slice(0, n), { w: 6, color: rgba(CIN, .88), alpha: .95, seed: 68, taper: .10, bristle: 3, dry: .07, step: 6 });
      X.restore();
      /* 数据点沿连线跑一趟（线走完后再跑，一来一回） */
      const run = p(t, 2.55, 3.35);
      if (run > 0) {
        const rr = run < .5 ? run * 2 : (1 - run) * 2;
        const idx = Math.min(auto.length - 1, Math.max(0, Math.round(rr * (auto.length - 1))));
        const pt = auto[idx];
        X.save(); X.globalAlpha = .9;
        skCircle(X, pt[0], pt[1], 9, { jitter: 1.6, seed: 68 });
        X.fillStyle = GAMB; X.fill();
        X.strokeStyle = rgba(NIGHTP, .85); X.lineWidth = 2; X.stroke();
        X.restore();
      }
    }
    inkMan(X, manX, manY, manH, { pose: 'walk', t, phase: .3, face: NIGHTP, body: '#0E1417', arm: 'carry', rim: NIGHTP });
  }

  /* 画布可以一直延展（底部提示） */
  const ek = p(t, 1.20, 1.70);
  if (ek > 0) {
    X.save(); X.globalAlpha = ek * .9;
    inkDash(X, 600, 1008, 1320, 1008, { color: rgba(NIGHTP, .38), alpha: ek * .9, w: 2.4, seg: 18, gap: 13, seed: 72 });
    hand(X, '画布，想多大就多大', 960, 1054, 36, rgba(NIGHTP, .74), 'center');
    X.restore();
  }

  /* 落款 */
  const tk = p(t, 2.55, 3.0);
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    hand(X, '拖一下，就连起来了', 420, 706, 42, NIGHTP, 'center');
    seal(X, 1748, 908, 76, '自动', { seed: 69, rot: .05, alpha: tk * .9, color: CIN });
    X.restore();
  }
}

/* ---------- S13 · 画布 · 时间线 双向联动（墨夜） ---------- */
function s13(t) {
  nightBg({ step: 90 });
  chap(X, 11, '画布 · 时间线 双向联动', { y: 118, color: NIGHTP, numColor: GAMB, alpha: p(t, .05, .35) * .9 });

  /* 上：真实画布界面（截图裁切，节点区完整） */
  const uk = eo(p(t, .12, .50));
  if (uk > 0) {
    X.save(); X.globalAlpha = uk;
    skRect(X, 414, 158, 1092, 348, { jitter: 4, seed: 101, r: 10 });
    X.fillStyle = NIGHT2; X.fill();
    X.strokeStyle = rgba(NIGHTP, .24); X.lineWidth = 2.2; X.stroke();
    X.save();
    X.beginPath(); X.rect(420, 164, 1080, 336); X.clip();
    uiCrop(X, 'canvasDrag', 420, 164, 1080, 336, { sx: 640, sy: 340, sw: 1280, sh: 400, lift: .12 });
    X.restore();
    X.restore();
    hand(X, '画布', 960, 542, 32, rgba(NIGHTP, .70), 'center');
  }

  /* 下：真实多轨时间线 */
  const tk = eo(p(t, .30, .68));
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    skRect(X, 300, 618, 1320, 232, { jitter: 4, seed: 103, r: 10 });
    X.fillStyle = NIGHT2; X.fill();
    X.strokeStyle = rgba(NIGHTP, .24); X.lineWidth = 2.2; X.stroke();
    X.save();
    X.beginPath(); X.rect(306, 624, 1308, 220); X.clip();
    uiCrop(X, 'timeline', 306, 624, 1308, 220, { sx: 130, sy: 852, sw: 1400, sh: 224, lift: .10 });
    X.restore();
    X.restore();
    hand(X, '时间线', 960, 892, 32, rgba(NIGHTP, .70), 'center');
  }

  /* 双向联动：虚线 + 双箭头 */
  const lk = eo(p(t, .80, 1.45));
  if (lk > 0) {
    const y0 = 566, y1 = 604, lx = 676;
    inkDash(X, lx, y0, lx, y1, { color: rgba(GAMB, .85), alpha: lk, w: 3.4, seg: 20, gap: 13, seed: 104 });
    if (lk > .55) {
      const ak = (lk - .55) / .45;
      inkArrow(X, lx, y1, lx, y0 - 4, { color: rgba(GAMB, .92), alpha: ak, w: 3.2, head: 17, seed: 105 });
      inkArrow(X, lx, y0, lx, y1 + 4, { color: rgba(CIN, .92), alpha: ak, w: 3.2, head: 17, seed: 106 });
    }
  }

  /* 上方被选中的节点 */
  const nk = eo(p(t, 1.55, 2.05));
  if (nk > 0) {
    X.save(); X.globalAlpha = nk;
    skRect(X, 530, 173, 292, 319, { jitter: 4, seed: 107, r: 8 });
    X.strokeStyle = rgba(CIN, .92); X.lineWidth = 4; X.stroke();
    X.restore();
  }
  /* 下方对应的片段 */
  const fk = eo(p(t, 1.25, 1.75));
  if (fk > 0) {
    X.save(); X.globalAlpha = fk;
    skRect(X, 530, 650, 292, 92, { jitter: 4, seed: 108, r: 6 });
    X.strokeStyle = rgba(CIN, .92); X.lineWidth = 4; X.stroke();
    X.restore();
  }

  /* 墨人操作 */
  const mk = eo(p(t, .55, .95));
  if (mk > 0) {
    inkMan(X, 1742, 952, 290 * mk, { pose: 'walk', t, phase: 1.5, face: NIGHTP, body: '#0E1417', rim: NIGHTP });
  }

  /* 落款 */
  const ok = p(t, 1.50, 2.05);
  if (ok > 0) {
    X.save(); X.globalAlpha = ok;
    hand(X, '改一处，两边一起动', 960, 1006, 42, NIGHTP, 'center');
    seal(X, 1586, 986, 72, '联动', { seed: 109, rot: -.05, alpha: ok * .9, color: CIN });
    X.restore();
  }
}

/* ---------- S19 · 专业调色 · 字幕包装（墨夜） ---------- */
function s19(t) {
  nightBg({ step: 90 });
  chap(X, 17, '专业调色 · 字幕包装', { y: 122, color: NIGHTP, numColor: GAMB, alpha: p(t, .05, .35) * .9 });

  /* 左：真实录屏（剪辑页预览区里的真实画面），再被调成暖调 */
  const fx = 150, fy = 190, fw = 760, fh = 428;
  const pk = eo(p(t, .18, .55));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    /* 真实录屏：剪辑页预览区里正在播的那段视频画面。
       调色已离线烘焙进帧序列（冷紫 → 暖砂），这里只做 1:1 绘制。 */
    recPanel(X, 'grade', fx, fy, fw, fh, { t: t - .60, seed: 91 });
    /* 右上角：整屏录屏缩略（证明这是真实界面，不是画出来的） */
    const R = REC['grade'];
    if (R) {
      const n = R.b.length;
      const idx = 1 + Math.min(n - 1, Math.floor(Math.max(0, t - .60) * REC_FPS));
      const imFull = R.b[idx - 1];
      if (imFull) {
        const tw = 176, th = 99;
        const tx = fx + fw - tw - 30, ty = fy + 30;
        skRect(X, tx - 7, ty - 7, tw + 14, th + 14, { jitter: 3, seed: 94, r: 6 });
        X.fillStyle = '#070B0D'; X.fill();
        X.strokeStyle = rgba(NIGHTP, .40); X.lineWidth = 2; X.stroke();
        X.drawImage(imFull, tx, ty);
      }
    }
    /* 字幕叠在画面上 —— 这就是「字幕包装」 */
    const subs = ['一次对话', '一支成片', '每一步，都看得见'];
    subs.forEach((s, i) => {
      const k = p(t, 2.65 + i * .40, 3.25 + i * .40);
      if (k <= 0) return;
      X.save(); X.globalAlpha = k;
      X.fillStyle = 'rgba(6,10,12,.46)';
      X.fillRect(fx + 46, 452 + i * 50 - 25, fw - 92, 46);
      hand(X, s, fx + fw / 2, 452 + i * 50, 40, PAPER, 'center');
      X.restore();
    });
    X.restore();
    hand(X, '真实录屏 · 剪辑页', fx + 16, fy - 26, 28, rgba(NIGHTP, .72), 'left');
    hand(X, '整屏录屏', fx + fw - 26, fy - 26, 24, rgba(NIGHTP, .70), 'right');
  }

  /* 右：色彩面板滑入 */
  const ck = eo(p(t, .48, 1.02));
  if (ck > 0) {
    const cx = 1120, cy = 190, cw = 620, ch = 430;
    X.save();
    X.globalAlpha = ck;
    X.translate(cx + cw / 2, cy + ch / 2);
    X.scale(lerp(.93, 1, ck), lerp(.93, 1, ck));
    X.translate(-cw / 2, -ch / 2);
    skRect(X, 0, 0, cw, ch, { jitter: 4, seed: 94, r: 10 });
    X.fillStyle = NIGHT2; X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 2.4; X.stroke();
    hand(X, '调色', 42, 46, 36, NIGHTP, 'left');
    const sliders = [['色相', GAMB], ['饱和', CIN], ['亮度', NIGHTP]];
    sliders.forEach((sl, i) => {
      const y = 122 + i * 108;
      text(X, sl[0], 46, y, 30, rgba(NIGHTP, .66), 400, 'left', FU);
      /* 轨道 */
      X.strokeStyle = rgba(NIGHTP, .20); X.lineWidth = 9; X.lineCap = 'round';
      X.beginPath(); X.moveTo(148, y); X.lineTo(cw - 56, y); X.stroke();
      const u = eo(p(t, 1.02 + i * .38, 1.48 + i * .38));
      /* 已推动的一段 */
      if (u > 0) {
        X.strokeStyle = rgba(sl[1], .55);
        X.beginPath(); X.moveTo(148, y); X.lineTo(lerp(158, cw - 66, u), y); X.stroke();
      }
      const kx = lerp(158, cw - 66, u);
      skCircle(X, kx, y, 14, { jitter: 2, seed: 95 + i });
      X.fillStyle = sl[1]; X.fill();
      X.strokeStyle = rgba(NIGHTP, .55); X.lineWidth = 2.2; X.stroke();
    });
    X.restore();
  }

  /* 字幕排版对齐线 */
  const ak = p(t, 3.55, 4.05);
  if (ak > 0) {
    X.save(); X.globalAlpha = ak * .8;
    inkDash(X, fx + 90, 718, fx + fw - 90, 718, { color: rgba(GAMB, .75), alpha: ak * .8, w: 2.6, seg: 16, gap: 11, seed: 110 });
    hand(X, '对齐', fx + fw - 58, 724, 30, GAMB, 'left');
    X.restore();
  }

  /* 批注与印章 */
  const bk = p(t, 3.60, 4.30);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '不改原片', 1240, 716, 40, NIGHTP, 'center');
    hand(X, '只改这一层', 1240, 772, 40, NIGHTP, 'center');
    seal(X, 1570, 742, 78, '调色', { seed: 112, rot: .06, alpha: bk * .9, color: CIN });
    X.restore();
  }

  /* 墨人 */
  const mk = eo(p(t, .80, 1.20));
  if (mk > 0) {
    inkMan(X, 1744, 962, 280 * mk, { pose: 'idle', t, phase: 2.2, face: NIGHTP, body: '#0E1417', rim: NIGHTP });
  }

  const tk = p(t, 3.60, 4.20);
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    hand(X, '字幕，也能手绘排版', 590, 790, 38, rgba(NIGHTP, .80), 'center');
    X.restore();
  }
}

/* ---------- 真实录屏 / 真实界面镜的通用零件 ----------
   v6：每帧已是「显示尺寸的 1:1 像素」，所以纸片里直接 1:1 画，不缩放。 */

/* 把一段真实录屏按原尺寸贴进纸片（1:1 绘制，不缩放）。返回当前帧序号 */
function recPanel(c, seg, x, y, w, h, o = {}) {
  const R = REC[seg]; if (!R) return 0;
  const n = R.a.length;
  const idx = 1 + Math.min(n - 1, Math.floor(Math.max(0, o.t ?? 0) * REC_FPS));
  const im = R.a[idx - 1]; if (!im) return 0;
  panelFrame(c, x, y, w, h, o, (cc, iw, ih) => cc.drawImage(im, (iw - im.width) / 2, (ih - im.height) / 2));
  return idx;
}

/* 静态截图素材（rec-v6 的 *_p），单帧 */
function recPng(c, key, x, y, w, h, o = {}) {
  const R = REC[key]; if (!R || !R.a[0]) return;
  const im = R.a[0];
  panelFrame(c, x, y, w, h, o, (cc, iw, ih) => cc.drawImage(im, (iw - im.width) / 2, (ih - im.height) / 2));
}

/* 真实界面纸片（爆炸拆解用）：以 (cx,cy) 为中心 1:1 画素材，一个像素都不裁，
   外面手工描一圈纸边。素材已是显示尺寸，所以这里只做平移+旋转，不做缩放。 */
function uiSheet(c, key, cx, cy, rot, o = {}) {
  const R = REC[key]; if (!R || !R.a[0]) return null;
  const im = R.a[0];
  const w = im.width, h = im.height;
  c.save();
  c.translate(cx, cy); c.rotate(rot); c.translate(-w / 2, -h / 2);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.58)'; c.shadowBlur = 30; c.shadowOffsetY = 13;
  skRect(c, -9, -9, w + 18, h + 18, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.fillStyle = '#0C1114'; c.fill();
  c.restore();
  c.drawImage(im, 0, 0);
  skRect(c, -9, -9, w + 18, h + 18, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.strokeStyle = rgba(NIGHTP, .30); c.lineWidth = 2.2; c.stroke();
  c.restore();
  return { w, h };
}

/* 纸片框：手绘圆角矩形 + 阴影 + 内部裁切区 */
function panelFrame(c, x, y, w, h, o = {}, draw) {
  c.save();
  c.translate(x + w / 2, y + h / 2); c.rotate(o.rot ?? 0); c.translate(-w / 2, -h / 2);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 26; c.shadowOffsetY = 11;
  skRect(c, 0, 0, w, h, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.fillStyle = '#0C1114'; c.fill();
  c.restore();
  skRect(c, 0, 0, w, h, { jitter: 3, seed: o.seed ?? 2, r: 8 });
  c.strokeStyle = rgba(NIGHTP, .28); c.lineWidth = 2.2; c.stroke();
  c.save();
  skRect(c, 5, 5, w - 10, h - 10, { jitter: 2, seed: (o.seed ?? 2) + 5, r: 5 });
  c.clip();
  if (draw) draw(c, w - 10, h - 10);
  c.restore();
  c.restore();
}

/* 在录屏画面上圈一处（rx/ry/rw/rh 是画面内的 0..1 相对坐标） */
function recMark(c, x, y, w, h, rx, ry, rw, rh, o = {}) {
  c.save();
  c.globalAlpha = o.alpha ?? 1;
  skRect(c, x + rx * w, y + ry * h, rw * w, rh * h, { jitter: 4, seed: o.seed ?? 7, r: 5 });
  c.strokeStyle = rgba(o.color ?? CIN, .95); c.lineWidth = o.lw ?? 4; c.stroke();
  c.restore();
}

/* 整屏录屏缩略（证明「这是真实界面，不是画出来的」） */
function recThumb(c, seg, x, y, w, h, o = {}) {
  const R = REC[seg]; if (!R || !R.b.length) return;
  const n = R.b.length;
  const idx = 1 + Math.min(n - 1, Math.floor(Math.max(0, o.t ?? 0) * REC_FPS));
  const im = R.b[idx - 1]; if (!im) return;
  c.save();
  c.globalAlpha = o.alpha ?? 1;
  skRect(c, x - 7, y - 7, w + 14, h + 14, { jitter: 3, seed: o.seed ?? 94, r: 6 });
  c.fillStyle = '#070B0D'; c.fill();
  c.strokeStyle = rgba(NIGHTP, .42); c.lineWidth = 2; c.stroke();
  c.save();
  skRect(c, x, y, w, h, { jitter: 2, seed: (o.seed ?? 94) + 3, r: 4 });
  c.clip();
  c.drawImage(im, x, y, w, h);
  c.restore();
  c.restore();
}

/* 章节条（墨夜版）：编号圆 + 手写标题 */
function nightChap(c, num, title, y, o = {}) {
  chapterTitle(c, num, title, o.x ?? 960, y, {
    size: o.size ?? 62, color: NIGHTP, numColor: GAMB,
    alpha: o.alpha ?? 1, titleW: o.titleW ?? 520
  });
}

/* 手写批注行（带引线） */
function noteLine(c, s, x, y, size, o = {}) {
  const col = o.color ?? NIGHTP;
  const al = o.alpha ?? 1;
  c.save(); c.globalAlpha = al;
  if (o.leader) {
    inkStroke(c, [[o.leader[0], o.leader[1]], [x - (o.align === 'right' ? -18 : 18) * 1, y - size * .55]],
      { w: 2.4, color: rgba(GAMB, .70), alpha: .9, seed: o.seed ?? 61, taper: .3, bristle: 2, dry: .1, step: 6 });
  }
  hand(c, s, x, y, size, col, o.align ?? 'center');
  c.restore();
}

/* 朱砂印章 */
function stamp(c, x, y, size, chars, o = {}) {
  seal(c, x, y, size, chars, { seed: o.seed ?? 97, rot: o.rot ?? .05, alpha: o.alpha ?? .9, color: CIN });
}

/* 墨人（墨夜版：加 rim 描边，否则深墨身体会融进深墨底） */
function nightMan(c, x, y, h, o = {}) {
  inkMan(c, x, y, h, {
    pose: o.pose ?? 'idle', t: o.t ?? 0, phase: o.phase ?? .5,
    face: NIGHTP, body: '#0E1417', rim: NIGHTP
  });
}

/* ---------- S04 · 技能编排 · 自动执行（真实画布节点卡） ---------- */
function s04(t) {
  nightBg({ step: 90 });
  nightChap(X, 3, '技能编排 · 自动执行', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：真实录屏的节点卡（600×600 像素级清晰），四个生成按钮都在 */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'node4', 132, 186, 600, 600, { t: t - .22, seed: 101 });
    X.restore();
  }
  /* 朱砂圈住四个生成按钮那一排
     （node4 内四颗按钮在 x 248..474 / y 318..390，纸片内区起点 137,191） */
  const mk = eo(p(t, 1.00, 1.50));
  if (mk > 0) {
    recMark(X, 137, 191, 590, 590, .185, .48, .41, .135, { alpha: mk, seed: 103 });
    noteLine(X, '四个出口', 500, 848, 34, { color: GAMB, align: 'center', alpha: mk, seed: 105 });
  }

  /* 右：技能链 —— 一条指令拆成四步，手绘卡片竖排 */
  const steps = [['自己编写内容', 1], ['文生图片', 0], ['文生音乐', 0], ['文生视频', 0]];
  steps.forEach((st, i) => {
    const at = .52 + i * .30;
    const k = eo(p(t, at, at + .42));
    if (k <= 0) return;
    const y = 232 + i * 132;
    X.save(); X.globalAlpha = k;
    /* 引线：卡片 → 右侧条目 */
    const hx = 700 + i * 22;
    inkStroke(X, [[hx, y + 26], [hx + 54, y + 26]],
      { w: 2.6, color: rgba(GAMB, .75), alpha: .95, seed: 110 + i, taper: .3, bristle: 2, dry: .1, step: 6 });
    skRect(X, hx + 54, y - 24, 236, 52, { jitter: 3, seed: 120 + i, r: 8 });
    X.fillStyle = rgba(NIGHT2, .92); X.fill();
    X.strokeStyle = rgba(NIGHTP, .32); X.lineWidth = 2; X.stroke();
    skCircle(X, hx + 84, y + 2, 15, { jitter: 1.6, seed: 130 + i });
    X.fillStyle = st[1] ? GAMB : rgba(NIGHTP, .28); X.fill();
    if (st[1]) { X.fillStyle = '#141A1D'; X.font = `700 17px ${FU}`; X.textAlign = 'center'; X.textBaseline = 'middle'; X.fillText(String(i + 1), hx + 84, y + 3); }
    text(X, st[0], hx + 112, y + 3, 27, rgba(NIGHTP, .92), 400, 'left', FU);
    X.restore();
  });

  /* 底部批注 + 印章 + 墨人 */
  const bk = p(t, 1.85, 2.40);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '一条指令，自己跑完', 1250, 908, 42, rgba(NIGHTP, .88), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.05, 2.55);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1520, 848, 76, '自动', { seed: 141, rot: .06 }); X.restore(); }

  const mk2 = eo(p(t, .70, 1.14));
  if (mk2 > 0) nightMan(X, 1770, 962, 286 * mk2, { pose: 'walk', t, phase: .4 });
}

/* ---------- S05 · 本地 AI · 音乐生成（真实 Stable Audio 面板） ---------- */
function s05(t) {
  nightBg({ step: 90 });
  nightChap(X, 4, '本地 AI · 音乐生成', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：真实录屏的 Stable Audio 3 Small 生成面板（竖版 560×910） */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'audiogen', 132, 156, 560, 910, { t: t - .22, seed: 103 });
    X.restore();
  }

  /* 右：波形条（真实截图）—— 生成的 BGM 直接铺在时间线上 */
  const wk = eo(p(t, .78, 1.12));
  if (wk > 0) {
    X.save(); X.globalAlpha = wk;
    recPng(X, 'wave_p', 760, 250, 1140, 110, { seed: 105 });
    X.restore();
    hand(X, 'HHAIStudio-music.wav', 1330, 232, 28, rgba(NIGHTP, .70), 'center');
  }

  /* 右中：本地生成的三个证据 */
  const facts = [['Stable Audio 3 Small', '模型已就位'], ['在这台电脑上运行', '内网不离开电脑'], ['120 BPM', '掐着拍点长出来']];
  facts.forEach((f, i) => {
    const at = 1.20 + i * .34;
    const k = eo(p(t, at, at + .42));
    if (k <= 0) return;
    const y = 452 + i * 96;
    X.save(); X.globalAlpha = k;
    skRect(X, 762, y - 26, 1136, 62, { jitter: 3, seed: 140 + i, r: 8 });
    X.fillStyle = rgba(NIGHT2, .90); X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 1.8; X.stroke();
    skCircle(X, 792, y + 5, 9, { jitter: 1.4, seed: 150 + i });
    X.fillStyle = GAMB; X.fill();
    text(X, f[0], 818, y + 5, 30, rgba(NIGHTP, .92), 500, 'left', FU);
    text(X, f[1], 1880, y + 5, 27, rgba(NIGHTP, .62), 400, 'right', FU);
    X.restore();
  });

  /* 印章 + 墨人 */
  const sk2 = p(t, 2.20, 2.70);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1560, 838, 78, '本地', { seed: 161, rot: -.05 }); X.restore(); }

  const mk = eo(p(t, .68, 1.10));
  if (mk > 0) nightMan(X, 1800, 972, 268 * mk, { pose: 'cheer', t, phase: .9 });
}

/* ---------- S06 · 本地 AI · 音效生成（真实交付页音效列表） ---------- */
function s06(t) {
  nightBg({ step: 90 });
  nightChap(X, 5, '本地 AI · 音效生成', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：真实录屏 —— 交付页左侧已生成的 7 条音效 */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'sfxlist', 128, 196, 520, 715, { t: t - .22, seed: 105 });
    X.restore();
    hand(X, '已生成 7 条', 388, 176, 32, rgba(NIGHTP, .78), 'center');
  }

  /* 右：写一句话 → 跑出音效 的手绘流程 */
  const steps = [
    ['写一句话', '一扇门被关上，夜里的城市街道'],
    ['本地跑一遍', 'Stable Audio 3 Small，不联网'],
    ['拿到音效', 'sfx-2026… 直接进时间线']
  ];
  steps.forEach((st, i) => {
    const at = .60 + i * .48;
    const k = eo(p(t, at, at + .46));
    if (k <= 0) return;
    const y = 250 + i * 226;
    X.save(); X.globalAlpha = k;
    /* 步骤序号 */
    skCircle(X, 762, y, 30, { jitter: 2, seed: 170 + i });
    X.fillStyle = rgba(GAMB, .16); X.fill();
    X.strokeStyle = rgba(GAMB, .85); X.lineWidth = 2.6; X.stroke();
    X.fillStyle = GAMB; X.font = `700 26px ${FU}`; X.textAlign = 'center'; X.textBaseline = 'middle';
    X.fillText(String(i + 1), 762, y + 1);
    /* 标题 + 说明 */
    text(X, st[0], 822, y - 20, 40, rgba(NIGHTP, .95), 500, 'left', FU);
    hand(X, st[1], 822, y + 30, 31, rgba(NIGHTP, .70), 'left');
    /* 连到下一级的竖线 */
    if (i < 2) {
      inkStroke(X, [[762, y + 34], [762, y + 190]],
        { w: 2.4, color: rgba(GAMB, .60), alpha: .85, seed: 180 + i, taper: .3, bristle: 2, dry: .1, step: 6 });
    }
    X.restore();
  });

  /* 底部一句话 + 印章 + 墨人 */
  const bk = p(t, 2.15, 2.70);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '一句话，七八条音效', 1180, 906, 40, rgba(NIGHTP, .88), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.35, 2.85);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1560, 842, 76, '本地', { seed: 191, rot: .05 }); X.restore(); }

  const mk = eo(p(t, .74, 1.16));
  if (mk > 0) nightMan(X, 1790, 966, 280 * mk, { pose: 'walk', t, phase: 1.3 });
}

/* ---------- S07 · 本地 AI · 图像生成（真实节点卡 + 四个生成出口） ---------- */
function s07(t) {
  nightBg({ step: 90 });
  nightChap(X, 6, '本地 AI · 图像生成', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：真实截图 —— 节点卡（已裁掉下方空输入区），四个生成按钮都在，文字最清楚 */
  const ck = eo(p(t, .14, .58));
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    recPng(X, 'node4_p', 140, 214, 620, 458, { seed: 109 });
    X.restore();
  }
  /* 朱砂圈住「文生图片」那一颗按钮
     （node4_p 内该按钮在 x 319..464 / y 333..382，纸片内区起点 145,219） */
  const mk = eo(p(t, .85, 1.30));
  if (mk > 0) {
    recMark(X, 145, 219, 610, 448, .508, .725, .251, .121, { alpha: mk, seed: 107 });
    /* 手写批注写进节点输入区那片空白：
       不往真实 UI 里塞假文字，用影片自己的手写语言把它变成信息。 */
    X.save(); X.globalAlpha = mk;
    hand(X, '点它，出图', 450, 336, 40, rgba(GAMB, .95), 'center');
    X.restore();
    /* 朱砂箭头：从批注落到被圈住的那颗按钮 */
    inkArrow(X, 470, 358, 520, 530, { color: rgba(CIN, .92), alpha: mk, w: 3.6, head: 22, seed: 107 });
  }

  /* 右：四个生成出口（每个都有各自的去向） */
  const outs = [
    ['自己编写内容', '你写prompt，它照着做'],
    ['文生图片', 'Stable Diffusion，本地跑'],
    ['文生音乐', 'Stable Audio，本地跑'],
    ['文生视频', 'Seedance，出动态镜头']
  ];
  outs.forEach((o, i) => {
    const at = .70 + i * .34;
    const k = eo(p(t, at, at + .38));
    if (k <= 0) return;
    const y = 250 + i * 160;
    X.save(); X.globalAlpha = k;
    /* 序号 */
    skCircle(X, 806, y, 26, { jitter: 2, seed: 200 + i });
    X.fillStyle = rgba(GAMB, .16); X.fill();
    X.strokeStyle = rgba(GAMB, .85); X.lineWidth = 2.4; X.stroke();
    X.fillStyle = GAMB; X.font = `700 24px ${FU}`; X.textAlign = 'center'; X.textBaseline = 'middle';
    X.fillText(String(i + 1), 806, y + 1);
    /* 标题 + 说明 */
    text(X, o[0], 858, y - 18, 38, rgba(NIGHTP, .95), 500, 'left', FU);
    hand(X, o[1], 858, y + 28, 29, rgba(NIGHTP, .70), 'left');
    /* 连到下一级 */
    if (i < 3) {
      inkStroke(X, [[806, y + 30], [806, y + 126]],
        { w: 2.4, color: rgba(GAMB, .58), alpha: .85, seed: 210 + i, taper: .3, bristle: 2, dry: .1, step: 6 });
    }
    X.restore();
  });

  /* 手写批注（左下收口，填住卡片下方那块空） */
  const bk = p(t, 2.10, 2.60);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '四个出口，一个都不联网', 450, 920, 38, rgba(NIGHTP, .86), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.25, 2.75);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1560, 842, 76, '本地', { seed: 211, rot: -.04 }); X.restore(); }

  const mk2 = eo(p(t, .70, 1.12));
  if (mk2 > 0) nightMan(X, 1790, 966, 280 * mk2, { pose: 'cheer', t, phase: .5 });
}

/* ---------- S09 · 统一素材库（真实多轨时间线） ---------- */
function s09(t) {
  nightBg({ step: 90 });
  nightChap(X, 8, '统一素材库', 116, { alpha: p(t, .05, .35) * .9 });

  /* 上：静态截图 —— 三轨时间线（V1 视频 / A1 音乐 / A2 音效） */
  const tk = eo(p(t, .14, .58));
  if (tk > 0) {
    X.save(); X.globalAlpha = tk;
    recPng(X, 'timeline_p', 132, 236, 1400, 235, { seed: 109 });
    X.restore();
  }

  /* 三轨标签（真实轨道名）+ 朱砂引线 */
  const tracks = [['V1', '视频', 0], ['A1', '音乐', 1], ['A2', '音效', 2]];
  tracks.forEach((tr, i) => {
    const at = .74 + i * .30;
    const k = eo(p(t, at, at + .40));
    if (k <= 0) return;
    const y = 560 + i * 118;
    X.save(); X.globalAlpha = k;
    /* 引线指向时间线上的对应轨 */
    const ty = 236 + [30, 100, 168][i];
    inkStroke(X, [[470, y - 14], [470, ty + 20]],
      { w: 2.4, color: rgba(GAMB, .62), alpha: .9, seed: 220 + i, taper: .3, bristle: 2, dry: .1, step: 6 });
    skRect(X, 300, y - 34, 340, 68, { jitter: 3, seed: 230 + i, r: 8 });
    X.fillStyle = rgba(NIGHT2, .92); X.fill();
    X.strokeStyle = rgba(NIGHTP, .30); X.lineWidth = 2; X.stroke();
    text(X, tr[0], 336, y, 34, GAMB, 500, 'center', FU);
    text(X, tr[1], 424, y, 30, rgba(NIGHTP, .88), 400, 'left', FU);
    X.restore();
  });

  /* 右：三类素材收进同一个库 */
  const libs = [['素材', '图片 · 视频 · 音频'], ['成片', '每一支都在库里'], ['一库', '不用到处找']];
  libs.forEach((l, i) => {
    const at = 1.66 + i * .26;
    const k = eo(p(t, at, at + .34));
    if (k <= 0) return;
    const y = 566 + i * 108;
    X.save(); X.globalAlpha = k;
    skRect(X, 760, y - 30, 1000, 62, { jitter: 3, seed: 240 + i, r: 8 });
    X.fillStyle = rgba(NIGHT2, .90); X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 1.8; X.stroke();
    text(X, l[0], 796, y, 32, GAMB, 500, 'left', FU);
    text(X, l[1], 916, y, 28, rgba(NIGHTP, .82), 400, 'left', FU);
    X.restore();
  });

  /* 底部 + 印章 + 墨人 */
  const bk = p(t, 2.35, 2.85);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '素材、音频、成片，收进同一个库', 960, 940, 40, rgba(NIGHTP, .88), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.40, 2.90);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1556, 846, 78, '一库', { seed: 251, rot: .05 }); X.restore(); }

  const mk = eo(p(t, .70, 1.12));
  if (mk > 0) nightMan(X, 1786, 964, 278 * mk, { pose: 'walk', t, phase: 1.7 });
}

/* ---------- S14 · 专业剪辑 · 帧级掌控（真实播放头 + 检查器） ---------- */
function s14(t) {
  nightBg({ step: 90 });
  nightChap(X, 12, '专业剪辑 · 帧级掌控', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：静态截图 —— 右侧检查器（画布 16:9 / 1920×1080 / 30fps） */
  const ck = eo(p(t, .14, .58));
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    recPng(X, 'inspector_p', 136, 250, 470, 721, { seed: 111 });
    X.restore();
    hand(X, '检查器', 371, 226, 30, rgba(NIGHTP, .76), 'center');
  }

  /* 右：真实录屏 —— 带播放头的时间线，播放头从左走到右 */
  const pk = eo(p(t, .42, .82));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'playhead', 640, 300, 1240, 235, { t: t - .42, seed: 113, rot: 0 });
    X.restore();
  }

  /* 播放头（手绘朱砂竖线）+ 帧号读数 */
  const hk = p(t, .70, 1.05);
  if (hk > 0) {
    const hx = 652 + 1228 * (.06 + .80 * hk);
    X.save(); X.globalAlpha = hk;
    inkStroke(X, [[hx, 282], [hx + 3, 556]],
      { w: 3.2, color: rgba(CIN, .95), alpha: .95, seed: 113, taper: .12, bristle: 2, dry: .05, step: 6 });
    skCircle(X, hx, 272, 9, { jitter: 1.4, seed: 114 });
    X.fillStyle = CIN; X.fill();
    hand(X, '00:12:14', hx + 66, 588, 30, rgba(CIN, .95), 'left');
    X.restore();
  }

  /* 手写批注 */
  const bk = p(t, 1.90, 2.45);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '一帧一帧地看，一帧一帧地调', 1350, 700, 40, rgba(NIGHTP, .88), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.10, 2.60);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1564, 846, 76, '帧级', { seed: 113, rot: .05 }); X.restore(); }

  const mk = eo(p(t, .68, 1.10));
  if (mk > 0) nightMan(X, 1790, 966, 280 * mk, { pose: 'idle', t, phase: .3 });
}

/* ---------- S15 · 转场 · 关键帧（真实节点参数条） ---------- */
function s15(t) {
  nightBg({ step: 90 });
  nightChap(X, 13, '转场 · 关键帧', 116, { alpha: p(t, .05, .35) * .9 });

  /* 上：真实录屏 —— 节点参数条（去设置连接服务 / 文生视频 / 16:9·5秒·1个） */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'param', 380, 262, 880, 264, { t: t - .22, seed: 113 });
    X.restore();
    hand(X, '文生视频 · 16:9 · 5秒', 820, 236, 30, rgba(NIGHTP, .76), 'center');
  }

  /* 下：手绘关键帧曲线 —— 点 + 贝塞尔曲线 */
  const ck = eo(p(t, .68, 1.05));
  if (ck > 0) {
    X.save(); X.globalAlpha = ck;
    const bx = 320, by = 700, bw = 880, bh = 230;
    skRect(X, bx, by, bw, bh, { jitter: 3, seed: 115, r: 8 });
    X.fillStyle = rgba(NIGHT2, .88); X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 1.8; X.stroke();
    /* 网格 */
    for (let i = 1; i < 4; i++) {
      inkStroke(X, [[bx + bw * i / 4, by + 12], [bx + bw * i / 4, by + bh - 12]],
        { w: 1.2, color: rgba(NIGHTP, .14), alpha: 1, seed: 116 + i, taper: 0, bristle: 1, dry: .3 });
    }
    /* 曲线：起点低 → 抬升 → 落回 */
    const pts = curvePts(bx + 70, by + bh - 44, bx + 300, by + 24, bx + 470, by + bh - 54, 40);
    pts.push([bx + 640, by + bh - 60]);
    inkStroke(X, pts, { w: 4.2, color: rgba(GAMB, .92), alpha: 1, seed: 120, taper: .18, bristle: 3, dry: .08, step: 6 });
    /* 关键帧点 */
    [[70, bh - 44], [300, 24], [470, bh - 54], [640, bh - 60]].forEach((p, i) => {
      skCircle(X, bx + p[0], by + p[1], 9, { jitter: 1.4, seed: 122 + i });
      X.fillStyle = CIN; X.fill();
      X.strokeStyle = rgba(NIGHTP, .8); X.lineWidth = 2; X.stroke();
    });
    /* 中间那颗关键帧在呼吸 */
    const pul = .5 + .5 * Math.sin(t * 4.2);
    X.save(); X.globalAlpha = .30 + .40 * pul;
    skCircle(X, bx + 300, by + 24, 14 + pul * 9, { jitter: 2, seed: 124 });
    X.strokeStyle = rgba(GAMB, .9); X.lineWidth = 2.6; X.stroke();
    X.restore();
    /* 一个光点沿曲线跑一趟，把「过渡自己长出来」演出来 */
    const run = p(t, 1.20, 2.90);
    if (run > 0) {
      const idx = Math.min(pts.length - 1, Math.max(0, Math.round(run * (pts.length - 1))));
      const pt = pts[idx];
      X.save(); X.globalAlpha = .92;
      skCircle(X, pt[0], pt[1], 10, { jitter: 1.8, seed: 126 });
      X.fillStyle = GAMB; X.fill();
      X.strokeStyle = rgba(NIGHTP, .9); X.lineWidth = 2.2; X.stroke();
      X.restore();
    }
    hand(X, '拖一条曲线，过渡自己长出来', bx + bw / 2, by + bh + 44, 38, rgba(NIGHTP, .88), 'center');
    X.restore();
  }

  /* 右：关键帧的手绘说明 */
  const nk = p(t, 1.90, 2.45);
  if (nk > 0) {
    X.save(); X.globalAlpha = nk;
    hand(X, '不挑预设', 1360, 380, 42, rgba(NIGHTP, .90), 'center');
    hand(X, '自己拉曲线', 1360, 436, 42, rgba(GAMB, .92), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.15, 2.65);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1564, 846, 76, '曲线', { seed: 114, rot: -.05 }); X.restore(); }

  const mk = eo(p(t, .66, 1.08));
  if (mk > 0) nightMan(X, 1790, 966, 280 * mk, { pose: 'walk', t, phase: 2.1 });
}

/* ---------- S16 · 框选区域（真实画布节点拖动） ---------- */
function s16(t) {
  nightBg({ step: 90 });
  nightChap(X, 14, '框选区域', 116, { alpha: p(t, .05, .35) * .9 });

  /* 左：真实录屏 —— 画布上的节点（900×726 像素级清晰） */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'drag', 132, 214, 900, 726, { t: t - .22, seed: 115 });
    X.restore();
  }

  /* 朱砂框选：框住画布上这片节点区域 */
  const mk = eo(p(t, .95, 1.42));
  if (mk > 0) {
    X.save(); X.globalAlpha = mk;
    /* 素材纸片在 (132,214,900,726)，节点卡在素材内 x 210..710 / y 80..600 */
    const pts = roundRectPoints(132 + 200, 214 + 70, 512, 530, 10, 48, 3, 117);
    inkStroke(X, pts, { w: 4.6, color: rgba(CIN, .95), alpha: 1, seed: 118, taper: .16, bristle: 3, dry: .07, step: 6 });
    X.restore();
    noteLine(X, '框住这一片', 440, 792, 38, { color: GAMB, align: 'center', alpha: mk, seed: 119, leader: [332, 284] });
  }

  /* 右：框选后能做的事 */
  const acts = [['整片移动', '框住一起挪'], ['批量改', '一次改一整片'], ['局部重生成', '只重画这一块']];
  acts.forEach((a, i) => {
    const at = .85 + i * .30;
    const k = eo(p(t, at, at + .38));
    if (k <= 0) return;
    const y = 400 + i * 116;
    X.save(); X.globalAlpha = k;
    skRect(X, 1096, y - 30, 700, 64, { jitter: 3, seed: 240 + i, r: 8 });
    X.fillStyle = rgba(NIGHT2, .90); X.fill();
    X.strokeStyle = rgba(NIGHTP, .26); X.lineWidth = 1.8; X.stroke();
    text(X, a[0], 1128, y, 30, GAMB, 500, 'left', FU);
    text(X, a[1], 1320, y, 27, rgba(NIGHTP, .80), 400, 'left', FU);
    X.restore();
  });

  const sk2 = p(t, 2.35, 2.85);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1564, 846, 76, '框选', { seed: 116, rot: .05 }); X.restore(); }

  const mk2 = eo(p(t, .70, 1.12));
  if (mk2 > 0) nightMan(X, 1790, 966, 280 * mk2, { pose: 'idle', t, phase: 1.2 });
}

/* ---------- S18 · 批量操作 · 智能重排（真实时间线多片段） ---------- */
function s18(t) {
  nightBg({ step: 90 });
  nightChap(X, 16, '批量操作 · 智能重排', 116, { alpha: p(t, .05, .35) * .9 });

  /* 上：真实录屏 —— 时间线多片段（1400×235） */
  const pk = eo(p(t, .14, .58));
  if (pk > 0) {
    X.save(); X.globalAlpha = pk;
    recPanel(X, 'batch', 260, 250, 1400, 235, { t: t - .22, seed: 117 });
    X.restore();
  }

  /* 朱砂大括号：一次选中整排 */
  const bk = eo(p(t, .88, 1.34));
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    /* 上沿横线 + 两端下折，像手画的选区括号 */
    inkStroke(X, [[300, 210], [1620, 206]],
      { w: 4.4, color: rgba(CIN, .95), alpha: 1, seed: 118, taper: .2, bristle: 3, dry: .08, step: 6 });
    inkStroke(X, [[300, 210], [296, 258]],
      { w: 4.4, color: rgba(CIN, .95), alpha: 1, seed: 119, taper: .2, bristle: 3, dry: .08, step: 6 });
    inkStroke(X, [[1620, 206], [1624, 254]],
      { w: 4.4, color: rgba(CIN, .95), alpha: 1, seed: 120, taper: .2, bristle: 3, dry: .08, step: 6 });
    hand(X, '整排选中', 960, 190, 36, GAMB, 'center');
    X.restore();
  }

  /* 下：重排前后 —— 手绘卡片阵列 */
  const rk = eo(p(t, 1.30, 1.68));
  if (rk > 0) {
    X.save(); X.globalAlpha = rk;
    const rows = [['before', 0], ['after', 1]];
    rows.forEach((r, ri) => {
      const y = 580 + ri * 168;
      hand(X, r[0] === 'before' ? '手动拖' : '自动让位', 210, y + 30, 32, rgba(NIGHTP, .74), 'center');
      for (let i = 0; i < 6; i++) {
        const w = 150, h = 62, gap = 22;
        const bx = 320 + i * (w + gap);
        const by = y - h / 2 + (ri === 1 ? [0, 0, 22, 22, 0, 0][i] : 0);
        skRect(X, bx, by, w, h, { jitter: 3, seed: 240 + ri * 10 + i, r: 6 });
        X.fillStyle = rgba(ri === 1 ? GAMB : NIGHTP, ri === 1 ? .30 : .16); X.fill();
        X.strokeStyle = rgba(ri === 1 ? GAMB : NIGHTP, .45); X.lineWidth = 2; X.stroke();
      }
    });
    /* 中间箭头 */
    inkArrow(X, 1290, 664, 1330, 664, { color: rgba(GAMB, .9), w: 4, seed: 245, head: 22 });
    X.restore();
  }

  const bk2 = p(t, 2.35, 2.85);
  if (bk2 > 0) {
    X.save(); X.globalAlpha = bk2;
    hand(X, '一次选中，整排自动让位', 760, 950, 40, rgba(NIGHTP, .88), 'center');
    X.restore();
  }
  const sk2 = p(t, 2.40, 2.90);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1564, 846, 76, '批量', { seed: 118, rot: -.05 }); X.restore(); }

  const mk = eo(p(t, .68, 1.10));
  if (mk > 0) nightMan(X, 1790, 966, 280 * mk, { pose: 'cheer', t, phase: .7 });
}

/* ---------- S21 · 成片绽放（真实三张成片卡） ---------- */
function s21(t) {
  nightBg({ step: 90 });
  nightChap(X, 19, '成片绽放', 116, { alpha: p(t, .05, .35) * .9 });

  /* 主画面：真实录屏 —— 三张成片卡（900×492），暖砂调已烘焙进素材 */
  const pk = eo(p(t, .14, .62));
  if (pk > 0) {
    const R = REC.cards;
    const im = R && R.a.length
      ? R.a[Math.min(R.a.length - 1, 1 + Math.floor(Math.max(0, t - .22) * REC_FPS))]
      : null;
    if (im) {
      const dw = 900 / 3, dx0 = 510, dy = 300;
      /* 三张卡逐张入场（各自裁自己那一段源图，不拉伸） */
      for (let i = 0; i < 3; i++) {
        const at = .14 + i * .16;
        const k = eo(p(t, at, at + .40));
        if (k <= 0) continue;
        X.save();
        X.globalAlpha = pk * k;
        X.beginPath();
        X.rect(dx0 + i * dw, dy, dw, 492);
        X.clip();
        X.drawImage(im, i * dw, 0, dw, 492, dx0 + i * dw, dy + (1 - k) * 26, dw, 492);
        X.restore();
      }
    }
    /* 纸片外框 */
    X.save(); X.globalAlpha = pk;
    skRect(X, 505, 295, 910, 502, { jitter: 4, seed: 119, r: 10 });
    X.strokeStyle = rgba(NIGHTP, .30); X.lineWidth = 2.4; X.stroke();
    X.restore();
  }

  /* 手写批注：导出，就这一支 */
  const bk = p(t, 1.30, 1.85);
  if (bk > 0) {
    X.save(); X.globalAlpha = bk;
    hand(X, '导出，就这一支', 960, 862, 44, rgba(NIGHTP, .90), 'center');
    X.restore();
  }

  /* 三张卡下方的手写名字 */
  const names = [['开场', '一扇门被关上'], ['中段', '夜里的城市街道'], ['收尾', '灯光亮起来']];
  names.forEach((n, i) => {
    const at = 1.60 + i * .22;
    const k = eo(p(t, at, at + .34));
    if (k <= 0) return;
    const x = 660 + i * 300;
    X.save(); X.globalAlpha = k;
    hand(X, n[0], x, 916, 30, GAMB, 'center');
    hand(X, n[1], x, 956, 26, rgba(NIGHTP, .74), 'center');
    X.restore();
  });

  const sk2 = p(t, 2.30, 2.80);
  if (sk2 > 0) { X.save(); X.globalAlpha = sk2 * .9; stamp(X, 1564, 846, 76, '成片', { seed: 120, rot: .05 }); X.restore(); }

  const mk = eo(p(t, .70, 1.12));
  if (mk > 0) nightMan(X, 1790, 966, 280 * mk, { pose: 'cheer', t, phase: .4 });
}

/* ---------- 待重绘镜的占位（保持 24 镜结构完整） ---------- */
/* 23 镜全部已实现（原 PH_INFO 占位表已清空） */
function ph(shot) {
  return function (t) {
    paperBg({ deskY: 866 });
    const info = PH_INFO[shot] || [3, ''];
    const k = p(t, .05, .4);
    X.save(); X.globalAlpha = k;
    chap(X, info[0], info[1], { y: 140, alpha: k * .55 });
    X.globalAlpha = k * .35;
    hand(X, '本镜待重绘', 960, 560, 60, INK4, 'center');
    X.restore();
    inkMan(X, 960, 880, 240 * k, { pose: 'idle', t, phase: 1.1, face: PAPER, body: INK });
  };
}

/* ---------- S08 媒体层（占位伪动态，轨道 2） ----------
   画面落在 S08 窗口挖出来的区域（中心约 1420,500），窗口里不能是空的。 */
function s08m(t) {
  const k = eo(p(t, 0, .35));
  X.fillStyle = NIGHT; X.fillRect(0, 0, W, H);
  layPaper(true, 0, 0, 1);
  const cx = 1420, cy = 500, w = 560, h = 400;
  X.save(); X.globalAlpha = .92 * k;
  const fp = roundRectPoints(cx - w / 2, cy - h / 2, w, h, 14, 48, 5, 3);
  inkStroke(X, fp, { w: 3.4, color: rgba(NIGHTP, .50), alpha: 1, seed: 4, bristle: 3, dry: .10, step: 6 });
  skIcon(X, 'play', cx, cy - 6, 1.8, rgba(NIGHTP, .62), 4, 5);
  hand(X, '视频大模型生成中', cx, cy + h / 2 + 42, 36, rgba(NIGHTP, .58), 'center');
  /* 扫描线 */
  const sy = cy - h / 2 + ((t * 190) % h);
  X.globalAlpha = .55 * k;
  inkStroke(X, [[cx - w / 2 + 16, sy], [cx + w / 2 - 16, sy]], { w: 5, color: rgba(GAMB, .55), alpha: 1, seed: 6, bristle: 2, dry: .05 });
  X.restore();
}

/* ---------- 分发 ---------- */
const SHOTS = {
  s01, s02, s03, s04, s05, s06, s07, s08, s08m, s09, s10, s11, s12, s13,
  s14, s15, s16, s17, s18, s19, s20, s21, s22, s23
};
/* 自检：每镜页面都会被分发到。漏注册一个 key = 那一镜画出空白画面。
   （s09 就漏过一次，整镜全黑才发现） */
{
  const need = ['s01','s02','s03','s04','s05','s06','s07','s08','s09','s10',
    's11','s12','s13','s14','s15','s16','s17','s18','s19','s20','s21','s22','s23'];
  const missing = need.filter(k => typeof SHOTS[k] !== 'function');
  if (missing.length) console.error('[shots] 未注册的镜：' + missing.join(', '));
}

/* 真实录屏片段：预先抽成帧序列，渲染时只 drawImage。
   （逐帧路径里不能用 <video> + seek：headless Chromium 下异步且可能取到空帧，
     同一 t 会画出不同的画面。） */
/* 真实录屏片段：每镜只加载自己需要的那一段
   （每个镜头是独立页面，不会把 8 段全塞进内存）。
   片段清单与处理约定见 分镜静帧索引.md「真实录屏片段的处理约定」。 */
/* v6 素材：先在原生 1920×1080 上裁到语义区域，再缩到最终显示尺寸。
   v4 的做法是整屏缩到 760 宽（0.4×），UI 小字全糊、淡紫预览区缩成大色块；
   v6 每帧都是「显示尺寸的 1:1 像素」，文字可读。 */
const REC_BASE = '../assets/ui-captures/rec-v6/';
const REC = {};
const REC_SEGS = {
  node4: 13, audiogen: 15, sfxlist: 13, imgbtn: 13,
  timeline: 17, playhead: 12, param: 13, drag: 19,
  batch: 12, cards: 21, grade: 26, full: 22
};
const REC_FPS = 12;
/* 每镜要用哪一段录屏 */
const SHOT_SEGS = {
  s04: ['node4'], s05: ['audiogen'], s06: ['sfxlist'], s07: [],
  s09: ['timeline'], s14: ['playhead'], s15: ['param'], s16: ['drag'],
  s18: ['batch'], s19: ['grade'], s21: ['cards']
};
/* 静态截图素材（rec-v6 里 *_p 段，各一张） */
const REC_PNG = {
  node4_p: 1, audiogen_p: 1, sfxlist_p: 1, cards_p: 1,
  timeline_p: 1, inspector_p: 1, wave_p: 1,
  timeline_e: 1, wave_e: 1
};
/* 每镜要额外加载的静态截图 */
const SHOT_PNGS = {
  s04: ['node4_p'], s05: ['audiogen_p', 'wave_p'], s06: ['sfxlist_p'],
  s07: ['node4_p'], s09: ['timeline_p'], s11: ['node4_p', 'cards_p', 'timeline_e', 'wave_e'],
  s14: ['inspector_p'], s16: [], s18: [], s21: ['cards_p']
};

/* ---------- 快速变焦遮挡（创意转场） ----------
   出场镜：末段镜头冲进 + 墨色长带扫入盖满画面
   入场镜：首段墨带扫出 + 镜头拉回
   两镜在剪辑点上都是「墨带盖满」，所以看不出跳变。 */
const ZOOM_OUT = { s10: 5.5, s19: 5.0, s21: 3.0 };   /* 镜长 → 末段起冲 */
const ZOOM_IN = { s11: 3.0, s20: 3.0, s22: 2.0 };    /* 首段起拉回 */
const ZOOM_DUR = .30;

function loadSeg(seg, n) {
  const pa = [], pb = [];
  for (let i = 1; i <= n; i++) {
    const s = String(i).padStart(3, '0');
    pa.push(loadImg('recA' + seg + i, REC_BASE + seg + '/A/a' + s + '.jpg'));
    pb.push(loadImg('recB' + seg + i, REC_BASE + seg + '/B/b' + s + '.jpg'));
  }
  return Promise.all(pa.concat(pb)).then(() => {
    REC[seg] = { a: bakeFrames('recA' + seg, n), b: bakeFrames('recB' + seg, n) };
  });
}

/* 静态截图素材：单帧，同样烘焙成离屏 canvas，保证 1:1 确定性绘制 */
function loadPngSeg(key) {
  return loadImg('recA' + key + 1, REC_BASE + key + '/A/a001.jpg').then(() => {
    REC[key] = { a: bakeFrames('recA' + key, 1), b: [] };
  });
}

/* 一次性把 Image 烘焙成离屏 canvas：运行时只做 canvas→canvas 的 1:1 绘制。
   直接 drawImage(<img>) 在 headless GPU 上会因纹理上传路径不同而产生
   同一 t 画出两张不同图的问题（openfilm 确定性检查会判 FAIL）。 */
function bakeFrames(prefix, n) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const im = IMGS[prefix + i];
    if (!im) { out.push(null); continue; }
    const cv = document.createElement('canvas');
    cv.width = im.naturalWidth; cv.height = im.naturalHeight;
    cv.getContext('2d').drawImage(im, 0, 0);
    out.push(cv);
  }
  return out;
}

/* 图片预加载 */
const IMG_KEYS = { logo: IMG_LOGO, node: IMG_NODE, timeline: IMG_TIMELINE, mixer: IMG_MIXER, export: IMG_EXPORT, canvasDrag: IMG_CANVAS_DRAG, playhead: IMG_PLAYHEAD };
/* 截图处理：logo 只换边缘底色；界面截图转铅笔稿（宣纸镜）或蓝图线稿（墨夜镜） */
const IMG_OPT = {
  logo: { bg: PAPER },
  node: { sketch: true },
  timeline: { sketch: true, invert: true, dim: .62 },
  export: { sketch: true, invert: true },
  mixer: { sketch: true },
  canvasDrag: { sketch: true, invert: true, dim: .70 },
  playhead: { sketch: true, invert: true, dim: .72 }
};
const ready = Promise.all([
  document.fonts.ready,
  INK_CSS_READY,
  ...Object.keys(IMG_KEYS).map(k => loadImg(k, IMG_KEYS[k], IMG_OPT[k] || {})),
  ...(SHOT_SEGS[window.SHOT] || []).map(s => loadSeg(s, REC_SEGS[s])),
  ...(SHOT_PNGS[window.SHOT] || []).map(k => loadPngSeg(k))
]).then(() => true);

window.film = {
  width: W, height: H, duration: window.SHOT_DUR || 3, ready,
  frame(t) {
    t = clamp(t, 0, (window.SHOT_DUR || 3) - .001);
    /* 先把 :root 上的参数读进调色板（Studio 里改过的值在这一刻生效） */
    syncInkParams();
    X.clearRect(0, 0, W, H);
    const fn = SHOTS[window.SHOT];
    /* 全片统一的摄影机呼吸（周期 8s，跨切点连续） */
    const gt = t + (SHOT_AT[window.SHOT] || 0);
    /* 快速变焦遮挡 */
    const zin = !!ZOOM_IN[window.SHOT];
    const zg = zin ? zoomGate(t, 'in', { dur: ZOOM_DUR })
      : ZOOM_OUT[window.SHOT] ? zoomGate(t, 'out', { dur: ZOOM_DUR, t0: ZOOM_OUT[window.SHOT] - ZOOM_DUR })
        : null;
    X.save();
    /* 摄影机呼吸：幅度受 :root --ink-breath 控制（默认 1 = 原值） */
    const k = 1 + .013 * INK_PARAMS.breath * (.5 - .5 * Math.cos(gt * Math.PI / 4));
    X.translate(W / 2 + Math.sin(gt * .58) * 5, H / 2 + Math.cos(gt * .44) * 3);
    X.scale(k, k); X.translate(-W / 2, -H / 2);
    if (zg) { X.translate(W / 2, H / 2); X.scale(zg.k, zg.k); X.translate(-W / 2, -H / 2); }
    if (fn) fn(t);
    X.restore();
    /* 墨带画在画面层（不随镜头缩放），永远是全屏遮挡。
       出场时左端毛边在前，入场时右端毛边在前。 */
    if (zg) inkSwipe(X, zg.cx, { seed: 7, lead: zin ? 1 : -1 });
  }
};
