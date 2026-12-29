/* @ts-check */
/**
 * P5 烘焙层：把 film 页面上的**一层**单独画出来，带透明背景交给 FFmpeg 叠加。
 *
 * 页面路径慢在「整页重画」：一部片子里所有片段、所有 iframe 内容都要 Chromium 逐帧重绘，而合成关心的是
 * 一层一个画面。`render(..., { alpha: true, only: '<clipId>' })` 已经能画出带 alpha 的 webm；这里只做两件事：
 * 给出「只留这一层」的样式，以及把烘焙结果按（工程、片段、区间、尺寸、帧率）缓存起来，第二次导出直接复用。
 *
 * 不给页面的 `film.html` 加任何参数：隐藏别的片段用一条注入的 CSS（`addStyleTag`），所以工程文件字节不变，
 * `filmHtml()` 的整片身份校验、缓存键都不受影响。
 */
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** 烘焙产品的编码：整帧 RGBA 的 PNG 进 .mov，像素无损、alpha 完整（webm 装不下 PNG）。 */
export const CLEAR_PNG = Object.freeze({ video: Object.freeze(['-c:v', 'png', '-compression_level', '1', '-pred', 'sub']), pix: 'format=rgba' });

/**
 * 只让一层可见的 CSS。
 *
 * 片段是 track 段（`<section>`）的直接子元素，`id` 就是片段 id（`film.html` 的写法）。这里按属性选择器精确取，
 * 不是「第几个孩子」：页面重写后顺序会变。其余直接子元素用 `visibility: hidden`（不画，但保留布局与动画时钟），
 * 再让舞台及 body 透明——`render` 的 alpha 路径已经处理了 html/body 的背景，这里只管片段自己。
 * @param {string} clipId
 */
export function onlyClipCss(clipId) {
  const id = String(clipId ?? '');
  if (!id) throw new Error('onlyClipCss: a clip id is required');
  /* 写进 CSS 字符串的 id 里，只有双引号和反斜杠需要转义（属性选择器用双引号包） */
  const quoted = id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `section > * { visibility: hidden !important; }\n`
    + `section > [id="${quoted}"] { visibility: visible !important; }\n`;
}

/** 烘焙缓存的键：同工程、同片段、同区间、同输出尺寸与帧率，才是同一份画面。 */
export function bakeKey({ root, clipId, from, to, fps, size }) {
  const h = createHash('sha256');
  h.update(String(root));
  h.update('\0'); h.update(String(clipId));
  h.update('\0'); h.update(`${from}-${to}`);
  h.update('\0'); h.update(`${fps}`);
  h.update('\0'); h.update(`${size?.w}x${size?.h}`);
  return h.digest('hex').slice(0, 24);
}

/** 缓存文件路径；`cacheDir` 由调用方给（工程的 `.film/cache/bake`）。 */
export function bakePath(cacheDir, key) {
  return join(cacheDir, `${key}.mov`);
}

/** 缓存里已经有一份画完的（非空）文件吗。 */
export function bakedReady(cacheDir, key) {
  const file = bakePath(cacheDir, key);
  if (!existsSync(file)) return null;
  const { size } = statSync(file);
  return size > 512 ? file : null;
}

/**
 * 烘焙一层：调 `render` 的 alpha 路径，输出带透明通道的 webm。
 *
 * `render` 由调用方传进来（`render.mjs` 的 `render`），这里不 import 它——`render.mjs` 反过来要 import 本模块的
 * 样式，直接互相 import 会绕成环。
 * @param {(args: string[], opts: object) => Promise<unknown>} render
 * @param {{ root: string, clipId: string, from: number, to: number, out: string, fps: number, signal?: AbortSignal }} how
 */
export async function bakeClip(render, { root, clipId, from, to, out, fps, signal }) {
  /* `clear`: 面上真的有像素透出来时，改用它再画一遍——PNG + rgba 是带 alpha 的那份 */
  await render([root, `${from}-${to}`], { alpha: true, only: clipId, out, fps, signal, format: CLEAR_PNG });
  return out;
}
