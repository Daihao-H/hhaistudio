/**
 * 示波器读「渲染后的画面帧」：走真实服务端路径的端到端证据。
 *
 * 三件事在这里被钉住：
 *   1. **调色真的进了读数**：真实服务端（`/api/projects/:id/media?what=scopes`）对同一帧读两次——一次带片段的
 *      M3 调色（应用自己的合成器 `composeFxCss` 出的 CSS，和播放器画在画面上的是同一份），一次不带——两侧的
 *      读数不再逐字节相同。
 *   2. **方法自检成立**：示波器读到的像素，与「同一份 CSS 画在页面元素上、再读回来」的像素逐字节相同；把那份
 *      像素用同一把尺子（`analyzeFrame`，同样的宽度 / 色彩空间 / range）分析出来，就是示波器报出去的那些数。
 *      两条路（画布 `ctx.filter` 与页面元素 `style.filter`）在像素级上必须是同一幅画。
 *   3. **披露诚实**：报给界面的名字里没有 data URL 原文；读不到的东西（如 `opacity`）如实列出来。
 *
 * 素材是自己生成的色卡（`assets/card.png`，ffmpeg 从原始 RGBA 写成），不用任何付费素材。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from './server.mjs';
import { packScopes, saidNames, scopesOf } from './scope-frame.mjs';
import { closeScopeRenderer, renderLook } from './scope-render.mjs';
import { analyzeFrame } from '../../src/scopes.mjs';
import { launch } from '../../src/host.mjs';
import { composeFxCss } from '../ui/src/lib/effects/preview-css.ts';
import { EFFECT_IDS } from '../ui/src/lib/effects/defaults.ts';
import '../ui/src/lib/effects/builtins.ts';
import { encodeLut, parseCube } from '../ui/src/lib/effects/lut.ts';

/** 分析宽度：与播放时一致（≤256 列），也让每一格读数便宜。 */
const WIDTH = 256;

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

let studio, scratch, project;

/**
 * 一张自己做的色卡：四行灰阶 + 三行原色 + 一行渐变，八块 32×32 的方块。
 * 每块的颜色都不同，所以任何调色都一定会在读数上留下痕迹（读数逐字节不同，而不是"差不多"）。
 */
const CARD_W = 128;
const CARD_H = 64;
/** @returns {Buffer} the card as raw RGBA */
function cardPixels() {
  const patches = [
    [255, 255, 255], [192, 192, 192], [128, 128, 128], [64, 64, 64],
    [255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 0, 0],
  ];
  const out = Buffer.alloc(CARD_W * CARD_H * 4);
  for (let y = 0; y < CARD_H; y += 1) {
    for (let x = 0; x < CARD_W; x += 1) {
      const patch = patches[Math.floor((y / CARD_H) * 2) * 4 + Math.floor((x / CARD_W) * 4)];
      const at = (y * CARD_W + x) * 4;
      out[at] = patch[0];
      out[at + 1] = patch[1];
      out[at + 2] = patch[2];
      out[at + 3] = 255;
    }
  }
  return out;
}

/**
 * M3 的全部调色：基本校正、色轮、曲线、HSL、创意 Look、参数化晕影、色键、LUT。
 * 参数取的是能看得出来的值（不是中性值），所以每个 part 都真的画在画面上。
 */
const CUBE = `LUT_3D_SIZE 2
0.0 0.0 0.0
0.6 0.1 0.1
0.1 0.6 0.1
0.1 0.1 0.6
0.9 0.9 0.9
1.0 0.6 0.4
0.4 1.0 0.6
0.6 0.4 1.0
`;

/** @returns {string} the CSS the player paints for that chain — the app's own composer, not a hand-written look */
function composedLook() {
  const cube = parseCube(CUBE);
  assert.ok(cube, 'the test cube parses');
  const chain = {
    effects: [
      { id: 'primary', effectId: EFFECT_IDS.colorPrimary, params: { temperature: 25, tint: -8, exposure: 0.3, contrast: 15, saturation: 20, blackPoint: 0.03, whitePoint: 0.97, highlight: 12, shadow: -10 }, enabled: true },
      { id: 'wheels', effectId: EFFECT_IDS.colorWheels, params: { shadowHue: 30, shadowAmount: 15, midHue: 210, midAmount: 10, highHue: 45, highAmount: 12, shadowLuma: 4, midLuma: -3, highLuma: 5 }, enabled: true },
      { id: 'curves', effectId: EFFECT_IDS.colorCurves, params: { master: '0/0 0.25/0.2 0.75/0.8 1/1', red: '', green: '', blue: '' }, enabled: true },
      { id: 'hsl', effectId: EFFECT_IDS.colorHsl, params: { hueCenter: 120, hueWidth: 40, hueSoft: 10, satMin: 20, satMax: 80, satSoft: 10, strength: 80, shiftHue: 15, shiftSat: 10, lMin: 0, lMax: 100, lSoft: 0, denoiseLuma: 0, denoiseChroma: 0 }, enabled: true },
      { id: 'look', effectId: EFFECT_IDS.lookCreative, params: { strength: 80, vibrance: 35, fade: 15, shadowTint: '#5a6a8a', highlightTint: '#8a7a5a' }, enabled: true },
      { id: 'vignette', effectId: EFFECT_IDS.vignette, params: { amount: 45, centerX: 50, centerY: 50, roundness: 60, feather: 40, centerHighlight: 8 }, enabled: true },
      { id: 'key', effectId: EFFECT_IDS.colorKey, params: { keyColor: '#00ff00', tolerance: 40, softness: 10, spill: 50 }, enabled: true },
      { id: 'lut', effectId: EFFECT_IDS.colorLut, params: { lut: encodeLut('test cube', cube), strength: 60 }, enabled: true },
    ],
  };
  const patch = composeFxCss(chain, { css: '', read: () => undefined, kind: 'video' });
  assert.ok(patch.filter, 'the chain composes a filter');
  return patch.css ?? '';
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-scopes-graded-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
  const created = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Graded') } })).json();
  project = created.project;
  mkdirSync(join(project.path, 'assets'), { recursive: true });
  if (hasFfmpeg) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${CARD_W}x${CARD_H}`, '-i', '-', '-frames:v', '1', join(project.path, 'assets', 'card.png')], { input: cardPixels() });
  }
});

after(async () => {
  await closeScopeRenderer();
  await studio?.close();
});

/** @param {string} path @param {{ method?: string, body?: unknown }} [options] */
const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

/** The scopes of the card, asked for the way the app asks: with a look, or without one. @param {string | null} style */
async function scopesViaHttp(style, { playing = false } = {}) {
  const query = new URLSearchParams({ what: 'scopes', path: 'assets/card.png', ms: '0', w: String(WIDTH), colorSpace: 'rec709', range: 'full' });
  if (style) query.set('style', style);
  if (playing) query.set('playing', '1');
  const res = await api(`/api/projects/${project.id}/media?${query.toString()}`);
  assert.equal(res.status, 200, `the scopes answer (${res.status})`);
  return await res.json();
}

/** The card's frame, decoded exactly the way the server decodes it (the same ffmpeg command, the same bytes). */
function frameBytes() {
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', join(project.path, 'assets', 'card.png'), '-frames:v', '1', '-vf', `scale=${WIDTH}:-2`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 64 * 1024 * 1024 });
  const height = Math.floor(bytes.length / (WIDTH * 4));
  assert.ok(height > 0 && height * WIDTH * 4 === bytes.length, 'a whole RGBA frame');
  return { pixels: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), height };
}

/**
 * The picture as the player paints it: the same pixels with the same CSS, on a page element — and read back
 * through the browser's own PNG decoder. The scopes' own path (scope-render.mjs) is this road too, drawn by the
 * browser's compositor; the two must agree byte for byte.
 * @param {Uint8Array} pixels @param {number} width @param {number} height @param {string} filter
 * @returns {Promise<Uint8Array>}
 */
async function paintedOnPage(pixels, width, height, filter) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: width + 8, height: height + 8 }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000}canvas{display:block}</style><canvas id="c" width="${width}" height="${height}"></canvas>`);
    await page.evaluate(({ b64, width, height }) => {
      const bin = atob(b64);
      const px = new Uint8ClampedArray(bin.length);
      for (let i = 0; i < bin.length; i += 1) px[i] = bin.charCodeAt(i);
      document.getElementById('c').getContext('2d').putImageData(new ImageData(px, width, height), 0, 0);
    }, { b64: Buffer.from(pixels).toString('base64'), width, height });
    await page.evaluate((css) => { document.getElementById('c').style.filter = css; }, filter);
    const shot = await page.locator('#c').screenshot();
    const back = await page.evaluate(async ({ png, width, height }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData(0, 0, width, height).data);
    }, { png: shot.toString('base64'), width, height });
    await page.close();
    return Uint8Array.from(back);
  } finally {
    await browser.close();
  }
}

test('真实服务端路径：片段的 M3 调色进了读数，前后两侧不再逐字节相同', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const look = composedLook();
  const graded = await scopesViaHttp(look);
  const plain = await scopesViaHttp(null);

  /* 两侧读的不是同一幅画：直方图、波形、parade 三处都不同 */
  assert.notEqual(graded.histogram.luma, plain.histogram.luma, 'the graded reading is not the ungraded one');
  assert.notEqual(graded.histogram.r, plain.histogram.r);
  assert.notEqual(graded.waveform.data, plain.waveform.data);
  assert.notEqual(graded.rgbParade.r, plain.rgbParade.r);
  assert.notEqual(graded.vectorscope.data, plain.vectorscope.data);
  /* 两侧的采样口径一样（同一帧、同一把尺子），只有画面不同 */
  assert.equal(graded.sampled, plain.sampled);
  assert.equal(graded.width, plain.width);
  assert.equal(graded.height, plain.height);
  assert.equal(graded.columns, plain.columns);

  /* 调色的每一段都在：primary / wheels / curves / hsl / look / 晕影 / 色键 / LUT */
  assert.deepEqual(graded.applied, [
    'svg filter openfilm-fx-color',
    'svg filter openfilm-fx-wheels',
    'svg filter openfilm-fx-curves',
    'svg filter openfilm-fx-hsl',
    'svg filter openfilm-fx-look',
    'svg filter openfilm-fx-vignette',
    'svg filter openfilm-fx-color-key',
    'svg filter openfilm-fx-lut',
  ]);
  assert.deepEqual(graded.skipped, [], 'nothing was left unread');
  /* 未调色的那一侧没有滤镜可报 */
  assert.deepEqual(plain.applied, []);
  assert.deepEqual(plain.skipped, []);
});

test('披露诚实：报出去的是名字，不是 data URL 原文；读不到的东西如实列出', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const graded = await scopesViaHttp(composedLook());
  for (const name of [...graded.applied, ...graded.skipped]) {
    assert.ok(!name.includes('data:'), `no data URL in a name: ${name}`);
    assert.ok(name.length < 64, `a name is a name, not a paragraph: ${name}`);
  }
  /* 读不到却能改变画面的声明，如实说出来（`opacity` 不是 filter，这一帧不带它） */
  const withOpacity = await scopesViaHttp(`${composedLook()}; opacity: 0.8`);
  assert.ok(withOpacity.skipped.includes('opacity'), 'the opacity is said to be unread');
  assert.equal(withOpacity.applied.length, 8, 'the filter itself is still read');
});

test('方法自检：示波器的像素与「同一份 CSS 画在页面上」的像素逐字节相同，分析出来就是它报出去的数', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const look = composedLook();
  const filter = /filter:\s*([^;]+)/.exec(look)?.[1] ?? '';
  assert.ok(filter.startsWith('url('), 'the composed look is an SVG filter part');

  const { pixels, height } = frameBytes();
  /* 示波器读的那一幅：浏览器按同一份 CSS 画出来的那一幅（服务端自己的路径，走的是同一个合成器） */
  const drawn = await renderLook(pixels, WIDTH, height, filter);
  /* 浏览器自己的话：它要画的正是我们要它画的（它拒绝时会说 `none`） */
  assert.deepEqual(saidNames(drawn.said), [
    'svg filter openfilm-fx-color',
    'svg filter openfilm-fx-wheels',
    'svg filter openfilm-fx-curves',
    'svg filter openfilm-fx-hsl',
    'svg filter openfilm-fx-look',
    'svg filter openfilm-fx-vignette',
    'svg filter openfilm-fx-color-key',
    'svg filter openfilm-fx-lut',
  ], 'the browser says it will draw the very look we asked for');
  /* 画面上那一幅：页面元素上的 `style.filter`（播放器自己的路径） */
  const painted = await paintedOnPage(pixels, WIDTH, height, filter);
  assert.equal(painted.length, drawn.pixels.length, 'the same number of pixels');
  assert.deepEqual(Buffer.from(painted), Buffer.from(drawn.pixels), 'the scopes read the very picture the player paints');

  /* 同一把尺子分析那一幅，就是示波器报出去的那些数 */
  const analysis = packScopes(analyzeFrame(painted, { width: WIDTH, height, colorSpace: 'rec709', inputRange: 'full', playing: false }));
  const reported = await scopesViaHttp(look);
  for (const key of ['width', 'height', 'step', 'rowStep', 'sampled', 'columns', 'colorSpace', 'inputRange', 'reference']) {
    assert.deepEqual(reported[key], analysis[key], `the same ${key}`);
  }
  assert.deepEqual(reported.waveform, analysis.waveform, 'the same waveform');
  assert.deepEqual(reported.rgbParade, analysis.rgbParade, 'the same parade');
  assert.deepEqual(reported.vectorscope, analysis.vectorscope, 'the same vectorscope');
  assert.deepEqual(reported.histogram, analysis.histogram, 'the same histogram');
});

test('帧时点仍与播放器一致：同一帧读两次（暂停时走缓存），读数逐字节相同', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const look = composedLook();
  const first = await scopesViaHttp(look);
  const again = await scopesViaHttp(look);
  assert.equal(again.cached, true, 'the second read is the one kept');
  assert.equal(first.histogram.luma, again.histogram.luma);
  assert.equal(first.waveform.data, again.waveform.data);
  /* 播放中的一格（≤256 列、隔行采样）也是同一把尺子，只是更省 */
  const playing = await (await api(`/api/projects/${project.id}/media?${new URLSearchParams({ what: 'scopes', path: 'assets/card.png', ms: '0', w: '256', colorSpace: 'rec709', range: 'full', playing: '1', style: look })}`)).json();
  assert.ok(playing.columns <= 256, 'the playback reading stays within the column budget');
  assert.ok(playing.step >= 1 && playing.rowStep >= 1);
  assert.notEqual(playing.histogram.luma, plainLuma(look), 'the graded frame is read on the playback path too');
});

/** The ungraded reading of the same frame, for the playback path's comparison. */
async function plainLuma() {
  const plain = await scopesViaHttp(null);
  return plain.histogram.luma;
}

/* A filter the browser refuses: `blur()` wants a length, so `blur(3)` is not valid CSS. A browser that refuses a
   value keeps the one it had — the frame before's — so a renderer that does not clear it would read the previous
   frame's filter and call it applied (QA's I-1). */
const REFUSED = 'filter: blur(3)';
/* A data URL SVG with no fragment: it names no filter at all, so the browser keeps the declaration and paints the
   frame unfiltered — the scopes cannot read it (QA's I-2). */
const NO_FRAGMENT = 'filter: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E")';

test('I-1: 浏览器拒绝的滤镜值如实报「未读取」，读数是未调色的那一帧，上一帧的滤镜不泄漏', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  /* the first read: a look the browser takes */
  const gray = await scopesViaHttp('filter: grayscale(1)');
  assert.deepEqual(gray.applied, ['grayscale'], 'the first look was read');
  assert.deepEqual(gray.skipped, []);

  /* the second read, right after it: a value the browser refuses. It leaves the previous value in place, so the
     frame it paints is the one the player paints — without any filter */
  const refused = await scopesViaHttp(REFUSED);
  assert.deepEqual(refused.applied, [], 'the refused filter is not applied');
  assert.deepEqual(refused.skipped, ['blur'], 'and it is said to be unread');
  assert.ok(!refused.skipped.includes('grayscale'), 'the frame before’s filter did not leak into this one');

  /* the reading is the ungraded frame: not the frame before it */
  const plain = await scopesViaHttp(null);
  assert.notEqual(refused.histogram.luma, gray.histogram.luma, 'the refused look did not read the frame before');
  assert.equal(refused.histogram.luma, plain.histogram.luma, 'the refused look reads the ungraded frame');
  assert.equal(refused.waveform.data, plain.waveform.data, 'waveform for byte');
  assert.equal(refused.rgbParade.r, plain.rgbParade.r, 'parade for byte');
});

test('I-2: 没有 fragment 的 data URL SVG 读不到，如实报「未读取」，读数是未调色的那一帧', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const read = await scopesViaHttp(NO_FRAGMENT);
  assert.deepEqual(read.applied, [], 'no filter is applied');
  assert.deepEqual(read.skipped, ['svg filter'], 'and it is said to be unread');
  for (const name of read.skipped) assert.ok(!name.includes('data:'), `a name carries no data URL: ${name}`);

  const plain = await scopesViaHttp(null);
  assert.equal(read.histogram.luma, plain.histogram.luma, 'the reading is the ungraded frame');
  assert.equal(read.waveform.data, plain.waveform.data, 'waveform for byte');
  const graded = await scopesViaHttp(composedLook());
  assert.notEqual(read.histogram.luma, graded.histogram.luma, 'and not the graded one');
});
