/**
 * P3：多层原生合成。
 *
 * 只处理「同一时间片上有多条纯视频层」的情况：层与层的边界已经在 `expandedPicturePlan` 的切点集合里，
 * 所以一个时间片内每层的入点、速度、几何、透明度、混合模式都是常量，整片可以在一个 FFmpeg
 * filter_complex 里叠出来，不必逐帧回浏览器截图。
 *
 * 每层先铺成一张**全画布、盒内留白透明**的 RGBA 图层，再按顺序 overlay / blend 到黑底上，
 * 语义和页面里「video 元素 object-fit 之后叠在舞台上」一致。
 * 页面层（自带页面的素材、CSS 动画、关键帧、遮罩、裁形）不在这里——那是烘焙层的活。
 */
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { ffmpeg } from './shared.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);


/** CSS `mix-blend-mode` → FFmpeg `blend=all_mode`。名字不同的几个按 FFmpeg 的枚举改写，无对应的返回 null（要烘焙）。 */
export const BLEND_MODES = {
  normal: 'normal',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  difference: 'difference',
  exclusion: 'exclusion',
  'color-dodge': 'dodge',
  'color-burn': 'burn',
  'hard-light': 'hardlight',
  'soft-light': 'softlight',
};

/** 一条样式里我们认得的属性（其余一律交给页面）。 */
export function composeStyle(style) {
  const text = String(style ?? '');
  let inset = [0, 0, 0, 0];
  let opacity = 1;
  let blend = 'normal';
  /** @type {{kind: string, v: number}[]} */
  const effects = [];
  if (text.trim()) {
    for (const part of text.split(';')) {
      const decl = part.trim();
      if (!decl) continue;
      const at = decl.indexOf(':');
      if (at <= 0) return null;
      const name = decl.slice(0, at).trim().toLowerCase();
      const value = decl.slice(at + 1).trim();
      if (name === 'clip-path') {
        const m = /^inset\(\s*([\d.]+)%\s*(?:([\d.]+)%\s*)?(?:([\d.]+)%\s*)?(?:([\d.]+)%\s*)?\)$/i.exec(value);
        if (!m) return null;
        const top = Number(m[1]);
        const right = m[2] !== undefined ? Number(m[2]) : top;
        const bottom = m[3] !== undefined ? Number(m[3]) : top;
        const left = m[4] !== undefined ? Number(m[4]) : right;
        if ([top, right, bottom, left].some((n) => !Number.isFinite(n) || n < 0 || n >= 100)) return null;
        if (top + bottom >= 100 || left + right >= 100) return null;
        inset = [top, right, bottom, left];
      } else if (name === 'opacity') {
        const n = Number(value.replace(/%$/, ''));
        const pct = value.endsWith('%');
        if (!Number.isFinite(n)) return null;
        opacity = Math.min(1, Math.max(0, pct ? n / 100 : n));
      } else if (name === 'mix-blend-mode') {
        const mode = BLEND_MODES[value.toLowerCase()];
        if (!mode) return null;
        blend = mode;
      } else if (name === 'filter') {
        const parsed = parseFilter(value);
        if (!parsed) return null;
        effects.push(...parsed);
      } else return null;
    }
  }
  return { inset, opacity, blend, effects };
}

/** CSS `filter:` 里我们能落成 FFmpeg 的那几个；有任何一个认不出就整条交回页面。 */
function parseFilter(value) {
  const out = [];
  for (const piece of value.split(/\s+(?=[a-z-]+\()/)) {
    const m = /^([a-z-]+)\(\s*([\d.]+)(px|%|deg)?\s*\)$/i.exec(piece.trim());
    if (!m) return null;
    const kind = m[1].toLowerCase();
    const v = Number(m[2]);
    const unit = (m[3] ?? '').toLowerCase();
    if (!Number.isFinite(v)) return null;
    if (kind === 'blur' && (!unit || unit === 'px')) out.push({ kind, v });
    else if (kind === 'brightness' && (!unit || unit === '%')) out.push({ kind, v: unit === '%' ? v / 100 : v });
    else if (kind === 'contrast' && (!unit || unit === '%')) out.push({ kind, v: unit === '%' ? v / 100 : v });
    else if (kind === 'saturate' && (!unit || unit === '%')) out.push({ kind, v: unit === '%' ? v / 100 : v });
    else if (kind === 'grayscale' && (!unit || unit === '%')) out.push({ kind, v: unit === '%' ? v / 100 : v });
    else return null;
  }
  return out;
}

/**
 * 把认得的 filter 落成 FFmpeg 滤镜段。`k` 是舞台→输出的缩放（CSS px 的模糊半径要按输出像素走）。
 */
export function effectChain(effects, k = 1) {
  if (!effects?.length) return '';
  const eq = [];
  const parts = [];
  for (const { kind, v } of effects) {
    if (kind === 'blur') parts.push(`gblur=sigma=${Math.max(0.1, v * k).toFixed(2)}`);
    else if (kind === 'brightness') eq.push(`brightness=${(v - 1).toFixed(4)}`);
    else if (kind === 'contrast') eq.push(`contrast=${v.toFixed(4)}`);
    else if (kind === 'saturate') eq.push(`saturation=${v.toFixed(4)}`);
    else if (kind === 'grayscale') eq.push(`saturation=${(1 - Math.min(1, v)).toFixed(4)}`);
  }
  if (eq.length) parts.push(`eq=${eq.join(':')}`);
  return parts.length ? `,${parts.join(',')}` : '';
}

/**
 * 一段淡入/淡出的透明度斜坡：两端增益已知时用 `geq` 的 alpha 表达式按帧线性插值；
 * 整段从 0 到 1（或 1 到 0）时用更快的 `fade=alpha=1`。
 */
export function alphaChain(from, to, frames, fps) {
  if (Math.abs(from - to) < 1e-3 && from > 0.999) return '';
  if (from < 1e-3 && to > 0.999) return `,fade=t=in:st=0:d=${(frames / fps).toFixed(4)}:alpha=1`;
  if (from > 0.999 && to < 1e-3) return `,fade=t=out:st=0:d=${(frames / fps).toFixed(4)}:alpha=1`;
  const k = (to - from) / Math.max(1, frames);
  const expr = `clip(alpha(X,Y)*(${from.toFixed(4)}+${k.toFixed(6)}*N),0,1)`;
  return `,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${expr}'`;
}


const evenInt = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * 单层几何：与 `pictureGeomFilter` 同源的盒子算法，但盒子内留白、盒子外画布留白都是**透明**，
 * 结果是一张全画布 RGBA 图，供 overlay/blend 直接叠。
 */
export function layerGeom(at, inset, stage, size, fit = 'contain') {
  const kx = size.w / stage.w, ky = size.h / stage.h;
  const boxW = evenInt(at.w * kx), boxH = evenInt(at.h * ky);
  const boxX = Math.round(at.x * kx), boxY = Math.round(at.y * ky);
  if (!(boxW > 0 && boxH > 0)) return null;
  let scale;
  if (fit === 'fill') scale = `scale=${boxW}:${boxH}:flags=lanczos`;
  else if (fit === 'cover') scale = `scale=${boxW}:${boxH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${boxW}:${boxH}`;
  else scale = `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease:flags=lanczos`;
  const [t, r, b, l] = inset;
  const cx = Math.round((boxW * l) / 100), cy = Math.round((boxH * t) / 100);
  const rw = boxW - cx - Math.round((boxW * r) / 100), rh = boxH - cy - Math.round((boxH * b) / 100);
  if (rw <= 0 || rh <= 0) return null;
  const px = boxX + cx, py = boxY + cy;
  if (px < 0 || py < 0 || px + rw > size.w || py + rh > size.h) return null;
  const parts = [scale, 'format=rgba'];
  if (fit === 'contain') parts.push(`pad=${boxW}:${boxH}:floor((ow-iw)/2):floor((oh-ih)/2):color=black@0`);
  if (cx || cy || rw !== boxW || rh !== boxH) parts.push(`crop=${rw}:${rh}:${cx}:${cy}`);
  if (px || py || rw !== size.w || rh !== size.h) parts.push(`pad=${size.w}:${size.h}:${px}:${py}:color=black@0`);
  return parts.join(',');
}

/** 把一个多层时间片编成一个文件。段形如 {a,b,size,layers:[{path,offset,speed,vf,opacity,blend,frames}]}。 */
export async function encodeComposed(plan, chunk, file, fps, format, signal) {
  const seg = plan.find((p) => p.a <= chunk.a && p.b >= chunk.b && Array.isArray(p.layers));
  if (!seg) throw Error('compose: chunk is not covered by a layered segment');
  const count = chunk.b - chunk.a;
  const tail = format.pix.match(/scale=out_color_matrix=[^,]+,.*$/)?.[0] ?? 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
  const inputs = [['-f', 'lavfi', '-t', String(count / fps), '-i', `color=c=black:s=${seg.size.w}x${seg.size.h}:r=${fps}`]];
  const chain = ['[0:v]format=rgba[b0]'];
  let base = 'b0';
  let index = 0;
  for (const layer of seg.layers) {
    index += 1;
    const speed = layer.speed ?? 1;
    const first = chunk.a * speed + layer.offset;
    const start = Number.isFinite(layer.frames) && layer.frames > 0 ? Math.min(first, Math.max(0, layer.frames - 1)) : first;
    inputs.push(['-ss', String(Math.floor(start) / fps), '-i', layer.path]);
    const hold = Number.isFinite(layer.frames) && layer.frames > 0 && start + count * speed > layer.frames
      ? `,tpad=stop_mode=add:stop_duration=${((count / fps) + 1).toFixed(3)}:color=black@0` : '';
    const fx = layer.effects?.length ? effectChain(layer.effects, seg.stage?.w ? seg.size.w / seg.stage.w : 1) : '';
    const ramp = layer.alpha ? alphaChain(layer.alpha.from, layer.alpha.to, count, fps) : '';
    const alpha = layer.opacity != null && layer.opacity < 1 ? `,colorchannelmixer=aa=${layer.opacity.toFixed(4)}` : '';
    chain.push(`[${index}:v]${layer.vf}${hold}${fx}${ramp}${alpha}[l${index}]`);
    const mode = layer.blend && layer.blend !== 'normal' ? layer.blend : null;
    chain.push(mode
      ? `[${base}][l${index}]blend=all_mode=${mode}[b${index}]`
      : `[${base}][l${index}]overlay=0:0:format=auto[b${index}]`);
    base = `b${index}`;
  }
  chain.push(`[${base}]${tail}[out]`);
  const job = ffmpeg([...inputs.flat(),
    '-filter_complex', chain.join(';'), '-map', '[out]', '-an', '-sn', '-dn',
    '-map_metadata', '-1', '-map_chapters', '-1', '-frames:v', String(count), '-r', String(fps),
    ...format.video, file], { signal });
  await job.done;
  const { stdout } = await run(ffmpegPrograms().ffprobe, ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', file], { windowsHide: true, timeout: 5000, signal });
  if (Number(stdout.trim()) !== count) throw Error('composed picture frame count mismatch');
}

