// @ts-check
/**
 * 权重目录的「摊平」：把一个人点名的总和目录，展开成真正放着 ComfyUI 类别目录的那几层。
 *
 * 为什么需要它：Studio 的每个引擎都按「一个根目录 + 固定类别子目录」找权重（MOSS 的
 * `diffusion_models` / `text_encoders` / `vae`、视频的同一套、超分的 `latent_upscale_models`、
 * Ideogram 的 `Ideogram-4.6`）。可人记事的时候只有一个总仓（本机是 `F:\HAIM`），里面按模型家族
 * 分文件夹：`HHMX\image`、`video\minimax-h3`、`3D`、`超分模型`、`Ideogram-4.6`……
 * 换一台电脑时，让他在设置里一层层点到 `HHMX\image` 是把内部布局暴露给人；点总仓一次就该够。
 *
 * 规则（与 `moss.mjs` 里挂 extra_model_paths 的 `modelSections` 同一套深度）：
 *   - 目录自己就摆着类别目录 → 它自己就是权重根，不再往下走；
 *   - 否则往下最多两层找「摆着类别目录」的子目录（`HAIM\video\minimax-h3` 正好两层）；
 *   - 一个都没找到 → 把它自己交回去（调用方仍会给出「缺哪几个文件」的说明，而不是空列表）。
 * 只看目录名，不读文件内容；不跟随符号链接/目录联接，免得把别处的权重算进来。
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { isServiceInstall } from './sfx-weights.mjs';
import { join, resolve } from 'node:path';

/** ComfyUI 认的类别目录（`models` 下面那一层），也是 Studio 判断「这是不是权重根」的依据。 */
export const COMFY_CATEGORIES = Object.freeze(['checkpoints', 'diffusion_models', 'unet', 'text_encoders', 'clip',
  'clip_vision', 'vae', 'loras', 'latent_upscale_models', 'upscale_models', 'controlnet', 'embeddings',
  'audio_encoders', 'gligen', 'style_models', 'diffusers', 'geometry_estimation', 'background_removal',
  'model_patches', 'vae_approx', 'frame_interpolation', 'detection', 'optical_flow']);

/** 走到这里也不再往下看的目录：别人的包、Python 的垃圾、虚拟环境。 */
const SKIP = new Set(['node_modules', '__pycache__', 'site-packages', 'venv', '.git', '$recycle.bin', 'system volume information']);

/**
 * 这个目录自己是不是一个权重根：下面直接摆着哪怕一个类别目录。
 * @param {string} dir
 * @returns {boolean}
 */
export function looksLikeWeightsRoot(dir) {
  try {
    const names = new Set(readdirSync(dir, { withFileTypes: true })
      .filter((one) => one.isDirectory()).map((one) => one.name.toLowerCase()));
    return COMFY_CATEGORIES.some((cat) => names.has(cat));
  } catch { return false; }
}

/**
 * 把 `root` 摊平成权重根列表。只有「自己摆着类别目录」的目录才算根；一个都没有时交回 `root` 自己，
 * 让调用方照旧说清缺哪几个文件（而不是给出空列表，让它以为没配）。
 * @param {string} root @param {number} [depth] 还能往下看几层（默认 2）
 * @returns {string[]}
 */
export function expandWeightRoots(root, depth = 2) {
  if (typeof root !== 'string' || !root) return [];
  let at = '';
  try { at = resolve(root); } catch { return []; }
  if (!existsSync(at)) return [at];
  const found = collect(at, depth);
  return found.length ? found : [at];
}

/** 往下找真正的权重根（只看目录名）。
 * @param {string} dir @param {number} depth @returns {string[]} */
function collect(dir, depth) {  if (looksLikeWeightsRoot(dir)) return [dir];
  if (depth <= 0) return [];
  /** @type {string[]} */
  const out = [];
  /** @type {import('node:fs').Dirent[]} */
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // IndexTTS 的 checkpoints 装的是语音权重，不能当作 ComfyUI 模型目录。
    if (/^indextts(?:2)?(?:[._-]|$)/i.test(entry.name)) continue;
    if (entry.name.startsWith('.') || SKIP.has(entry.name.toLowerCase())) continue;
    try { if (isServiceInstall(join(dir, entry.name))) continue; } catch { /* keep */ }
    const child = join(dir, entry.name);
    /* 目录联接/符号链接指向的是别处的东西：那不是这个总仓里的权重 */
    try { if (lstatSync(child).isSymbolicLink()) continue; } catch { continue; }
    out.push(...collect(child, depth - 1));
  }
  return out;
}
