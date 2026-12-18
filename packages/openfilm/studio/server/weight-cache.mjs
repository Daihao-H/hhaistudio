// @ts-check
/**
 * 热权重的 NVMe 缓存层。
 *
 * 为什么要有它：权重总仓 `F:\HAIM` 在机械盘上（ST2000，顺序读约 114 MB/s），一张 640×640 / 4 步的图，
 * 采样只要 1.6 秒，其余 100 秒全在读权重——文本编码器 6.84 GB 约 31 秒、DiT 5.04 GB 的 `Model Initializing`
 * 45 秒、VAE 解码 23 秒。把这些**常用的几个文件**在系统盘（本机是致态 Ti600 NVMe）留一份，ComfyUI 先读缓存，
 * 出图就从 100 秒级掉到 20 秒级。总仓仍然是唯一的事实来源：缓存只是它的一份局部副本，删掉随时能重建。
 *
 * 规则：
 *   - 缓存目录按 ComfyUI 的类别布局摆（`diffusion_models/…`、`text_encoders/…`、`vae/…`、`loras/…`），
 *     于是它就是一个普通的权重根，挂进 extra_model_paths 的最前面即可（`comfy/folder_paths.py` 的
 *     `get_full_path` 按注册顺序取第一个存在的文件，先注册的赢）；
 *   - 复制先写 `<名字>.partial` 再改名：ComfyUI 永远看不到半截文件（否则会拿半截权重去加载）；
 *   - 有预算（`prefs.weightCacheGB`，默认 14 GB）：放不下就跳过并记一行日志，绝不删总仓的东西；
 *   - 已经有同尺寸副本就跳过（不重复搬 12.7 GB）。
 */
import { copyFile, mkdir, readdir, rename, rm, stat, statfs, utimes } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 缓存里的一份文件名后缀：写到一半的东西不叫正式名字。 */
const PARTIAL = '.partial';
/** 默认预算：本机 C 盘只剩 31 GB，留 14 GB 给缓存（一套 MOSS 图权重 12.7 GB 正好装下）。 */
export const DEFAULT_BUDGET_GB = 14;

/**
 * 出图要用的那几个热文件（MOSS-Image 通路，`src/local-image-engines.mjs` 的 WEIGHTS 与两条 LoRA）。
 * 类别名 + 文件名，和 ComfyUI 的目录布局一致；来源由调用方按引擎自己的根顺序去找。
 * @type {[string, string][]}
 */
export const HOT_IMAGE = [
  ['diffusion_models', 'moss_image_sft_int8_convrot.safetensors'],
  ['text_encoders', 'qwen3.5_9b_w4a8_gptq.safetensors'],
  ['vae', 'flux2-vae_small.safetensors'],
  ['loras', 'moss_image_edit_lora_rank_64_bf16.safetensors'],
  ['loras', 'moss_image_color_depth_control.safetensors'],
];

/** 缓存目录：偏好里点名的，否则 `~/.hhai-studio/weight-cache`（不指定盘符就落在系统盘）。 @param {{ weightCacheDir?: string | null }} [prefs] */
export function cacheDir(prefs) {
  const named = typeof prefs?.weightCacheDir === 'string' ? prefs.weightCacheDir.trim() : '';
  return named || join(homedir(), '.hhai-studio', 'weight-cache');
}

/** 预算（字节）：`weightCacheGB` 为 0 表示关掉缓存层。 @param {{ weightCacheGB?: number | null }} [prefs] */
export function cacheBudgetBytes(prefs) {
  const gb = Number(prefs?.weightCacheGB);
  const used = Number.isFinite(gb) && gb >= 0 ? gb : DEFAULT_BUDGET_GB;
  return Math.round(used * 1024 ** 3);
}

/** 一个文件在不在、多大；读不到就是 0。 @param {string} at */
async function sizeOf(at) {
  try { const seen = await stat(at); return seen.isFile() ? seen.size : 0; } catch { return 0; }
}

/** 这个目录所在的盘还剩多少字节（拿不到就返回 0，当作不知道）。 @param {string} at */
export async function freeBytes(at) {
  try {
    const seen = await statfs(at);
    return Number(seen.bavail) * Number(seen.bsize);
  } catch { return 0; }
}

/** 系统盘永远留这么多空：缓存是奢侈品，装不下就不装，绝不把 C 盘写满。 */
export const RESERVE_BYTES = 3 * 1024 ** 3;

/** 缓存目录里现有哪些类别（有文件才算），给 extra_model_paths 用。 @param {string} dir */
export function cachedCategories(dir) {
  /** @type {string[]} */
  const out = [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let files;
    try { files = readdirSync(join(dir, entry.name)); } catch { continue; }
    if (files.some((name) => !name.endsWith(PARTIAL))) out.push(entry.name);
  }
  return out;
}

/**
 * 缓存这一层挂给 ComfyUI 的段：有内容的类别才列（空目录不挂，免得权重下拉里多出一堆空组）。
 * 一个类别都没有时返回空数组——缓存没建好时，行为与没有缓存层完全一致。
 * @param {string} dir @returns {Array<{ at: string, cats: string[] }>}
 */
export function cacheSections(dir) {
  if (!dir || !existsSync(dir)) return [];
  const cats = cachedCategories(dir);
  return cats.length ? [{ at: dir, cats }] : [];
}

/** 缓存现状：文件数、字节数、每条的名字与大小（给日志与测试看）。 @param {string} dir */
export async function cacheStatus(dir) {
  /** @type {{ path: string, bytes: number }[]} */
  const files = [];
  /** @param {string} at @param {string} rel */
  const walk = async (at, rel) => {
    let entries;
    try { entries = await readdir(at, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const next = join(at, entry.name);
      const where = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(next, where); continue; }
      if (!entry.name.endsWith(PARTIAL)) files.push({ path: where, bytes: await sizeOf(next) });
    }
  };
  await walk(dir, '');
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { dir, files, bytes: files.reduce((sum, one) => sum + one.bytes, 0) };
}

/** 在给定的权重根里找这个文件，返回第一条真实存在的路径（与引擎的根顺序一致）。 @param {string[]} sources @param {string} cat @param {string} file */
export function findSource(sources, cat, file) {
  for (const root of sources) {
    const at = join(root, cat, file);
    if (existsSync(at)) return at;
  }
  return '';
}

/**
 * 把热文件搬进缓存（缺什么补什么）。返回这次补了哪些、跳过了哪些。
 *
 * @param {{ sources: string[], entries?: [string, string][], dir: string, budgetBytes: number,
 *   log?: (line: string) => void, dryRun?: boolean }} asked
 * @returns {Promise<{ copied: string[], kept: string[], skipped: { file: string, why: string }[] }>}
 */
export async function warmCache({ sources, entries = HOT_IMAGE, dir, budgetBytes, log = () => {}, dryRun = false }) {
  /** @type {string[]} */
  const copied = [];
  /** @type {string[]} */
  const kept = [];
  /** @type {{ file: string, why: string }[]} */
  const skipped = [];
  const now = await cacheStatus(dir);
  let used = now.bytes;
  await mkdir(dir, { recursive: true });
  for (const [cat, file] of entries) {
    const dest = join(dir, cat, file);
    const had = await sizeOf(dest);
    if (had) {
      /* 缓存里已有：把访问时间往后推，将来按需要淘汰时它就是"最近用过" */
      try { const t = new Date(); await utimes(dest, t, t); } catch { /* 时间戳只是记账 */ }
      kept.push(`${cat}/${file}`);
      continue;
    }
    const src = findSource(sources, cat, file);
    if (!src) { skipped.push({ file: `${cat}/${file}`, why: '总仓里没有这个文件' }); continue; }
    const bytes = await sizeOf(src);
    if (!bytes) { skipped.push({ file: `${cat}/${file}`, why: '总仓里的文件读不到' }); continue; }
    if (budgetBytes > 0 && used + bytes > budgetBytes) {
      skipped.push({ file: `${cat}/${file}`, why: `超出预算（还剩 ${((budgetBytes - used) / 1024 ** 3).toFixed(1)} GB，需要 ${(bytes / 1024 ** 3).toFixed(2)} GB）` });
      continue;
    }
    /* 预算之外再看一眼真实剩余空间：预算设得比盘还大时不至于把系统盘写满 */
    const free = await freeBytes(dir);
    if (free && free - bytes < RESERVE_BYTES) {
      skipped.push({ file: `${cat}/${file}`, why: `盘上只剩 ${(free / 1024 ** 3).toFixed(1)} GB，装下它就要少于 ${(RESERVE_BYTES / 1024 ** 3).toFixed(0)} GB 余量` });
      continue;
    }
    if (dryRun) { copied.push(`${cat}/${file}`); used += bytes; continue; }
    log(`cache: copying ${cat}/${file} (${(bytes / 1024 ** 3).toFixed(2)} GB) from ${src}`);
    await mkdir(join(dir, cat), { recursive: true });
    const part = `${dest}${PARTIAL}`;
    try {
      await copyFile(src, part);
      const got = await sizeOf(part);
      if (got !== bytes) throw new Error(`副本 ${got} 字节，与源 ${bytes} 字节不符`);
      await rename(part, dest);
      copied.push(`${cat}/${file}`);
      used += bytes;
      log(`cache: ready ${cat}/${file}`);
    } catch (e) {
      /* 半截文件绝不留成正式名字：删掉，下次再试 */
      try { await rm(part, { force: true }); } catch { /* 已经没了 */ }
      skipped.push({ file: `${cat}/${file}`, why: e instanceof Error ? e.message : String(e) });
      log(`cache: failed ${cat}/${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { copied, kept, skipped };
}

/** 清掉上次中断留下的 `.partial`（换机器/断电后可能有一两个）。 @param {string} dir */
export async function sweepPartials(dir) {
  /** @param {string} at */
  const walk = async (at) => {
    let entries;
    try { entries = await readdir(at, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const next = join(at, entry.name);
      if (entry.isDirectory()) { await walk(next); continue; }
      if (entry.name.endsWith(PARTIAL)) { try { await rm(next, { force: true }); } catch { /* 无所谓 */ } }
    }
  };
  await walk(dir);
}
