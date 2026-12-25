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
import fs, { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, statfsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { studioHome } from './studio-home.mjs';
import { dirname, join, resolve } from 'node:path';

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

/**
 * 一个路径在哪块「卷」上：`Z:`、`\\server\share`、`/`。缓存与权重同卷就没意义（还得从同一个位置读）。
 * @param {string} path
 * @returns {string}
 */
export function volumeOf(path) {
  const at = String(path ?? '');
  const unc = /^(\\\\[^\\]+\\[^\\]+)/.exec(at);
  if (unc) return unc[1].toLowerCase();
  const drive = /^([A-Za-z]):/.exec(at);
  if (drive) return `${drive[1].toUpperCase()}:`;
  return '/';
}

/** 映射成盘符的网络共享（`net use` 里那几行），进程内只问一次：缓存绝不能落在共享盘上，否则等于没缓存。
 *  @type {Set<string> | null} */
let networkDrives = null;
/** @returns {Set<string>} */
function networkVolumes() {  if (networkDrives) return networkDrives;
  networkDrives = new Set();
  if (process.platform === 'win32') {
    try {
      const said = spawnSync('net', ['use'], { encoding: 'utf8', timeout: 4000, windowsHide: true }).stdout ?? '';
      for (const line of said.split(/\r?\n/)) {
        const hit = /^\s*(?:OK|New|Unavailable)?\s*([A-Za-z]):\s+(\\\\\S+)/i.exec(line);
        if (hit) networkDrives.add(`${hit[1].toUpperCase()}:`);
      }
    } catch { /* 问不到就按「都是本地盘」处理，下面的空盘过滤仍能兜住 */ }
  }
  return networkDrives;
}

/**
 * 这个盘（盘符或 UNC 路径）是不是网络共享：运行时副本、权重缓存都只认本机盘。
 * @param {string} at 盘符（`Z:` / `Z:\`）或路径
 */
export function isNetworkDrive(at) {
  const vol = volumeOf(at);
  return vol.startsWith('\\\\') || networkVolumes().has(vol);
}

/** 同步的空闲空间（缓存目录每两秒被问一次，异步不值当）。 @param {string} at */
function freeBytesSync(at) {
  try {
    const seen = statfsSync(at);
    return Number(seen.bavail) * Number(seen.bsize);
  } catch { return 0; }
}

/**
 * 本机能放缓存的那块盘：C 盘（Studio 自己的 home）优先，装不下就找一块**不是权重所在卷**的本地盘，
 * 挑空闲最多的那块，留 {@link RESERVE_BYTES} 的空。
 * @param {number} need 预算字节
 * @param {Set<string>} avoid 不要选的卷（权重就在这上面）
 * @returns {string} 缓存根目录
 */
function localCacheRoot(need, avoid) {
  const home = join(studioHome(), 'weight-cache');
  if (freeBytesSync(studioHome()) >= need + RESERVE_BYTES) return home;
  /** @type {{ root: string, free: number }[]} */
  const found = [];
  if (process.platform === 'win32') {
    const shared = networkVolumes();
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      if (avoid.has(`${letter}:`) || shared.has(`${letter}:`)) continue;
      const root = `${letter}:\\`;
      const free = freeBytesSync(root);
      if (free >= need + RESERVE_BYTES) found.push({ root: join(root, 'HHAiStudio', 'weight-cache'), free });
    }
  }
  /* 按盘符顺序取第一块装得下的本地盘（通常是 D:），不按空闲最多挑：空闲最多那块经常是机械仓库盘，
     缓存要的是「读得快」，不是「放得下」。 */
  if (process.env.HHAI_CACHE_DEBUG) console.log('[cache] need', (need / 2 ** 30).toFixed(1), 'avoid', [...avoid], 'found', found.map((one) => `${one.root} ${(one.free / 2 ** 30).toFixed(0)}G`));
  return found[0]?.root ?? home;
}

/** 这个缓存目录里已经有缓存文件了吗（有才值得继续用，空的等于没缓存）。 @param {string} at */
export function cacheHasFiles(at) {
  try {
    return readdirSync(at, { withFileTypes: true }).some((entry) => entry.isDirectory()
      && (() => { try { return readdirSync(join(at, entry.name)).length > 0 } catch { return false } })());
  } catch { return false; }
}

/** 已经放着缓存文件的那块本地盘（盘符顺序）。缓存目录一旦搬好就不再换，免得两份缓存互相顶。 */

/** Follow the active Studio profile unless the user selected a dedicated cache. @param {{ weightCacheDir?: string | null, weightCacheGB?: number | null, modelRoot?: string | null, libraryRoot?: string | null, imageWeightRoots?: unknown }} [prefs] */
export function cacheDir(prefs) {
  const named = typeof prefs?.weightCacheDir === 'string' ? prefs.weightCacheDir.trim() : '';
  const budget = cacheBudgetBytes(prefs);
  /** 权重所在的卷：配置的模型根、库根、各类权重根 */
  const weights = [prefs?.modelRoot, prefs?.libraryRoot,
    ...(Array.isArray(prefs?.imageWeightRoots) ? prefs.imageWeightRoots : [])]
    .filter((one) => typeof one === 'string' && one).map((one) => volumeOf(/** @type {string} */ (one)));
  const avoid = new Set(weights);
  /* 2026-12-24 实测：本机 prefs 把缓存指到 `Z:\MX\_weight-cache`，而权重也在 `Z:\MX` —— 缓存层等于没有，
     一张 1024² 的图要 217 秒（全在读同一个共享盘）。缓存必须落在**另一块盘**上才有意义，
     所以和权重同卷的配置一律改成本地盘。 */
  const declaredLocal = Boolean(named) && !avoid.has(volumeOf(named));
  if (declaredLocal) {
    /* 记下来的那份还在（有文件）就继续用；它是个空目录、而别处已经搬好一份，就用搬好的那份
       —— 否则 ComfyUI 的 extra_model_paths 指到空目录，每次出图退回共享盘读 12.7 GB。 */
    if (cacheHasFiles(named)) return named;
    const room = localCacheRoot(budget, avoid);
    return cacheHasFiles(room) ? room : named;
  }
  /* 没记过位置时：按预算与空闲算一处。缓存目录只在这台电脑自己的 home 与本地盘之间选，**不去扫别的 Studio
     profile 里的缓存**（测试与「另一个 Studio」各用各的，扫全盘的旧写法会把别人那份认成自己的）。 */
  return localCacheRoot(budget, avoid);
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
    const seen = await fs.statfs(at);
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

/**
 * 一段 `extra_model_paths` 的 YAML 行。`preferred` 的段要写 `is_default: true`：
 * ComfyUI 的 `utils/extra_config.py` 把每一段交给 `folder_paths.add_model_folder_path(..., is_default)`，
 * 只有 is_default 的那一段才**插到最前**（`folder_paths.py`：`if is_default: paths.insert(0, …)`），
 * 否则只是追加在它自带 `extra_model_paths.yaml` 之后——而那份里已经登记了总仓，缓存永远轮不到。
 * @param {number} index @param {{ at: string, cats: string[], preferred?: boolean }} section @returns {string[]}
 */
export function yamlSection(index, section) {
  const lines = [`hhai_${index}:`, `  base_path: ${section.at.replace(/\\/g, '/')}`];
  if (section.preferred) lines.push('  is_default: true');
  const cats = new Set(section.cats);
  for (const cat of section.cats) lines.push(`  ${cat}: ${cat}`);
  /* 老自定义节点读 `unet`/`clip`，新节点读 `diffusion_models`/`text_encoders`：两种名字都指到同一个文件夹，
     避免换机器只靠默认 extra_model_paths.yaml 而内置 yaml 没写别名时找不到模型 */
  if (cats.has('diffusion_models') && !cats.has('unet')) lines.push('  unet: diffusion_models');
  if (cats.has('text_encoders') && !cats.has('clip')) lines.push('  clip: text_encoders');
  lines.push('');
  return lines;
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
      /* 清单自己不是权重，别把它算成缓存内容（否则它会被自己校验一次，还占预算字节） */
      if (entry.name === MANIFEST) continue;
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
 * `beforeCopy` 每搬一个文件之前都会被 await 一次：调用方拿它等引擎空闲（搬运和出图抢同一块盘），
 * 也可以在里面抛错来中止这次搬运。`onProgress` 只报告进度，不参与判定。
 *
 * @param {{ sources: string[], entries?: [string, string][], dir: string, budgetBytes: number,
 *   log?: (line: string) => void, dryRun?: boolean,
 *   beforeCopy?: ((one: { file: string, bytes: number }) => Promise<void>) | null,
 *   onProgress?: ((one: { phase: 'copy' | 'done', file: string, bytes: number }) => void) | null }} asked
 * @returns {Promise<{ copied: string[], kept: string[], skipped: { file: string, why: string }[] }>}
 */
export async function warmCache({ sources, entries = HOT_IMAGE, dir, budgetBytes, log = () => {}, dryRun = false,
  beforeCopy = null, onProgress = null }) {
  /** @type {string[]} */
  const copied = [];
  /** @type {string[]} */
  const kept = [];
  /** @type {{ file: string, why: string }[]} */
  const skipped = [];
  const now = await cacheStatus(dir);
  /* B-4 闭环：清单里被判了"内容不对"的文件，哪怕尺寸一样也不能继续交出去，当旧副本换掉。
     换完/确认完必须同步回写清单（清 condemned、重置新副本的 sha256 让审计重算），否则下次审计仍拿旧哈希判它坏，无限重拷。 */
  const beforeManifest = await readManifest(dir);
  const { condemned } = beforeManifest;
  const nextEntries = { ...beforeManifest.entries };
  const nextCondemned = { ...condemned };
  let manifestDirty = false;
  let used = now.bytes;
  if (!dryRun) {
    /* 缓存目录建不了（路径被一个文件占了、盘是只读的、权限不够）：整层当没配，别把生成流程带崩 */
    try { await mkdir(dir, { recursive: true }); }
    catch (e) {
      const why = `缓存目录建不了（${e instanceof Error ? e.message : String(e)}）`;
      log(`cache: ${why}`);
      return { copied, kept, skipped: /** @type {{ file: string, why: string }[]} */ ([{ file: '*', why }]) };
    }
  }
  let probe=resolve(dir);
  while (dryRun && !existsSync(probe) && dirname(probe)!==probe) probe=dirname(probe);
  let planned=0;
  for (const [cat, file] of entries) {
    const dest = join(dir, cat, file);
    const had = await sizeOf(dest);
    const src = findSource(sources, cat, file);
    const bytes = src ? await sizeOf(src) : 0;
    const why = condemned[`${cat}/${file}`];
    /* 总仓离线 / 读不到时，缓存就是唯一的一份：尺寸对得上就照常交出去 */
    if (had && (!bytes || had === bytes) && !why) {
      // A hit must not change the weight's mtime or invalidate loader caches.
      kept.push(`${cat}/${file}`);
      if (src && nextEntries[`${cat}/${file}`]?.bytes !== bytes) {
        nextEntries[`${cat}/${file}`] = { bytes, sha256: nextEntries[`${cat}/${file}`]?.sha256 ?? '', from: src, at: Date.now() };
        manifestDirty = true;
      }
      continue;
    }
    if (had) {
      /* 同名但大小不符：半截文件、旧版本或者放错的副本。缓存排在最前面，留着它等于让引擎读错权重 */
      log(why
        ? `cache: condemned ${cat}/${file} (${why}) — replacing`
        : `cache: stale ${cat}/${file} (${had} bytes, source ${bytes}) — replacing`);
      try {
        await rm(dest, { force: true });
        used -= had;
      } catch (e) {
        skipped.push({ file: `${cat}/${file}`, why: `旧副本删不掉：${e instanceof Error ? e.message : String(e)}` });
        continue;
      }
    }
    if (!src) { skipped.push({ file: `${cat}/${file}`, why: '总仓里没有这个文件' }); continue; }
    if (!bytes) { skipped.push({ file: `${cat}/${file}`, why: '总仓里的文件读不到' }); continue; }
    if (budgetBytes > 0 && used + bytes > budgetBytes) {
      skipped.push({ file: `${cat}/${file}`, why: `超出预算（还剩 ${((budgetBytes - used) / 1024 ** 3).toFixed(1)} GB，需要 ${(bytes / 1024 ** 3).toFixed(2)} GB）` });
      continue;
    }
    /* 预算之外再看一眼真实剩余空间：预算设得比盘还大时不至于把系统盘写满 */
    const free = await freeBytes(probe) - planned;
    if (!Number.isFinite(free) || free <= 0) {
      skipped.push({file: `${cat}/${file}`, why:'缓存盘空间不足或无法读取剩余空间'});
      continue;
    }
    if (free - bytes < RESERVE_BYTES) {
      skipped.push({ file: `${cat}/${file}`, why: `盘上只剩 ${(free / 1024 ** 3).toFixed(1)} GB，装下它就要少于 ${(RESERVE_BYTES / 1024 ** 3).toFixed(0)} GB 余量` });
      continue;
    }
    if (dryRun) { copied.push(`${cat}/${file}`); used += bytes; planned += bytes; continue; }
    /* 真搬之前给调用方一次机会把盘让出来（引擎正在出图就别搬），也把当前文件报给进度 */
    if (beforeCopy) await beforeCopy({ file: `${cat}/${file}`, bytes });
    onProgress?.({ phase: 'copy', file: `${cat}/${file}`, bytes });
    log(`cache: copying ${cat}/${file} (${(bytes / 1024 ** 3).toFixed(2)} GB) from ${src}`);
    await mkdir(join(dir, cat), { recursive: true });
    const part = `${dest}${PARTIAL}`;
    try {
      await copyFile(src, part);
      const got = await sizeOf(part);
      if (got !== bytes) throw new Error(`副本 ${got} 字节，与源 ${bytes} 字节不符`);
      await rename(part, dest);
      copied.push(`${cat}/${file}`);
      /* sha256 先留空：下次 auditCache 见到没有 sha256 会重算并填上，不会因为继承旧哈希再判坏 */
      nextEntries[`${cat}/${file}`] = { bytes, sha256: '', from: src, at: Date.now() };
      delete nextCondemned[`${cat}/${file}`];
      manifestDirty = true;
      used += bytes;
      log(`cache: ready ${cat}/${file}`);
      onProgress?.({ phase: 'done', file: `${cat}/${file}`, bytes });
    } catch (e) {
      /* 半截文件绝不留成正式名字：删掉，下次再试 */
      try { await rm(part, { force: true }); } catch { /* 已经没了 */ }
      skipped.push({ file: `${cat}/${file}`, why: e instanceof Error ? e.message : String(e) });
      log(`cache: failed ${cat}/${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!dryRun && manifestDirty) {
    try { await writeManifest(dir, { version: 1, verifiedAt: Date.now(), entries: nextEntries, condemned: nextCondemned }); }
    catch (e) { log(`cache: manifest write failed: ${e instanceof Error ? e.message : String(e)}`); }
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

/* ── 内容级校验（B-4）──────────────────────────────────────────────────────────────────────────
 * 尺寸对得上不代表内容对：手工替换、半截复制、杀毒软件"修复"过的文件都可能同尺寸不同内容。
 * 所以缓存目录里放一份 `manifest.json`（每个文件的 SHA-256、字节数、来源、写入时间），
 * 启动后台核对一次；清单是"命中时只读清单、不重算"的那份底账。
 */

/** 清单文件名（放在缓存根里，ComfyUI 只按类别目录找模型，不会把它当权重）。 */
const MANIFEST = 'manifest.json';

/** 清单一律用 24 小时为默认保鲜期：过了就再算一遍，没过就先比尺寸。 */
export const MANIFEST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 流式算一个文件的 SHA-256（大写十六进制，与 `02-hashes.json` 同口径）。
 * @param {string} at @returns {Promise<string>}
 */
export function hashFile(at) {
  return new Promise((ok, no) => {
    const h = createHash('sha256');
    createReadStream(at, { highWaterMark: 8 * 1024 * 1024 })
      .on('data', (one) => h.update(one))
      .on('error', no)
      .on('end', () => ok(h.digest('hex').toUpperCase()));
  });
}

/** 读清单；没有或坏了就是空清单（坏清单不该挡住缓存本身）。 @param {string} dir */
export async function readManifest(dir) {
  try {
    const said = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
    if (!said || typeof said !== 'object' || typeof said.entries !== 'object' || !said.entries) throw new Error('shape');
    return {
      version: 1,
      verifiedAt: Number(said.verifiedAt) || 0,
      entries: /** @type {Record<string, { bytes: number, sha256: string, from: string, at: number }>} */ (said.entries),
      condemned: /** @type {Record<string, string>} */ (said.condemned && typeof said.condemned === 'object' ? said.condemned : {}),
    };
  } catch {
    return {
      version: 1,
      verifiedAt: 0,
      entries: /** @type {Record<string, { bytes: number, sha256: string, from: string, at: number }>} */ ({}),
      condemned: /** @type {Record<string, string>} */ ({}),
    };
  }
}

/** 写清单：先写 `.partial` 再改名，读的人永远看到完整一份。 @param {string} dir @param {{ version: number, verifiedAt: number, entries: Record<string, { bytes: number, sha256: string, from: string, at: number }>, condemned?: Record<string, string> }} manifest */
export async function writeManifest(dir, manifest) {
  await mkdir(dir, { recursive: true });
  const at = join(dir, MANIFEST);
  await writeFile(`${at}${PARTIAL}`, JSON.stringify(manifest, null, 2), 'utf8');
  await rename(`${at}${PARTIAL}`, at);
}

/**
 * 后台核对一遍缓存：补齐没有哈希的条目、发现同尺寸但内容变了的文件、报告清单里有但盘上没了的文件。
 *
 * `maxAgeMs` 之内且没有新增/尺寸变化的条目**不重算**（命中时只读清单），过期才整体重算。
 * 只读 + 只写 `manifest.json`，绝不改动缓存里的权重本身。对不上账的条目会记进清单的 `condemned`，
 * 下一次 `warmCache` 把那些文件当成"旧副本"换掉（缓存只是副本，坏的那份留着比删掉更危险）。
 * @param {string} dir @param {{ maxAgeMs?: number, sources?: string[], log?: (line: string) => void }} [options]
 * @returns {Promise<{ files: number, hashed: number, ok: number, bad: { rel: string, why: string }[], verifiedAt: number }>}
 */
export async function auditCache(dir, { maxAgeMs = MANIFEST_MAX_AGE_MS, sources = [], log = () => {} } = {}) {
  const status = await cacheStatus(dir);
  const before = await readManifest(dir);
  const fresh = Date.now() - before.verifiedAt < maxAgeMs;
  const entries = { ...before.entries };
  /** @type {Record<string, string>} */
  const condemned = { ...before.condemned };
  /** @type {{ rel: string, why: string }[]} */
  const bad = [];
  let hashed = 0;
  let ok = 0;
  for (const one of status.files) {
    const had = entries[one.path];
    const drifted = !had || had.bytes !== one.bytes || !had.sha256;
    if (!drifted && fresh && !condemned[one.path]) { ok += 1; continue; }
    const at = join(dir, one.path);
    const sha = await hashFile(at);
    hashed += 1;
    if (!drifted && had && had.sha256 && had.sha256 !== sha) {
      /* 尺寸没变、内容变了：可能是同尺寸的另一份权重被手工换进来，也可能是损坏 */
      bad.push({ rel: one.path, why: `内容与清单不符（清单 ${had.sha256.slice(0, 12)}，盘上 ${sha.slice(0, 12)}）` });
      condemned[one.path] = bad[bad.length - 1].why;
      log(`cache: audit ${one.path} differs from the manifest`);
      continue;
    }
    const from = had?.from || findSource(sources, dirname(one.path), one.path.split('/').pop() || '');
    entries[one.path] = { bytes: one.bytes, sha256: sha, from, at: Date.now() };
    delete condemned[one.path];
    ok += 1;
  }
  /* 清单里有、盘上没了：缓存被手工删过，或者盘出问题 */
  for (const rel of Object.keys(entries)) {
    if (!status.files.some((one) => one.path === rel)) {
      bad.push({ rel, why: '清单里有，缓存里没有' });
      delete entries[rel];
      delete condemned[rel];
    }
  }
  const verifiedAt = Date.now();
  await writeManifest(dir, { version: 1, verifiedAt, entries, condemned });
  const summary = { files: status.files.length, hashed, ok, bad, verifiedAt };
  log(`cache: audit ${summary.files} files, ${hashed} hashed, ${bad.length} bad (${dir})`);
  return summary;
}

