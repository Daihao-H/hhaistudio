// @ts-check
/**
 * Studio's own preferences, the same for every project (`prefs.json` in Studio's home): what the editor does on this
 * computer, not what a film is. A project's own settings are project-settings.mjs.
 *
 *   proxies       light copies of heavy footage for the preview (proxies.mjs): on, and how tall
 *   seenVersion   the version whose "what's new" was last shown (null: none yet, a new install shows none)
 *   projectsFolder   where the projects library is, when the person chose (null: the default; src/locations.mjs,
 *                 which the `openfilm` command reads too). Kept in the prefs.json of the home that holds the library
 *                 (OPENFILM_SHARED_HOME, else this one), so every OpenFilm on the computer shares it.
 *   keys          the keyboard shortcuts: the scheme in use and the custom ones (null: OpenFilm's). Kept as Studio's
 *                 page gives them, in shape only (keysOf); the page checks every action and key (ui/src/lib/keymap.ts).
 *   autoVersions  whether a project open in Studio saves versions of itself while it is worked on (auto-versions.mjs)
 *   showAutoVersions  legacy visibility hint for older clients; the current history dialog uses its type filter
 *   libraryCategories  the library drawer's categories as the person arranged them (Settings › Advanced): their order and
 *                 the ones turned off, by name (null: OpenFilm's order, all on); the media always first and on
 *   modelFoldersByKind  每类本地模型（tts/music/sfx，结构可扩展）各自的目录、添加文件夹与选中模型，互不干扰
 *                 （v04 B 批）：每个 kind 一份 { root, folders[], selected, runtime? }，selected 仅 scan: 前缀；
 *                 runtime 为将来「引擎/依赖随包」预留位，本期不写死任何具体路径
 *   breezeFolder  Breeze TTS 2 的 VoiceLab V3 根目录（breeze.mjs：python\python.exe 与 app\server\app.py 所在
 *                 的那一层）；null 时按默认位置探测，写的是绝对路径
 *   breezePort    VoiceLab 的端口（7870 起；被占用时可在 VoiceLab 里改）
 *   seedvcFolder  Seed-VC v2 的根目录（seedvc.mjs：app\server\app.py、seed-vc 与 runtime.json 所在的那一层）；
 *                 null 时按默认位置探测，写的是绝对路径
 *   seedvcPort    Seed-VC 的端口（7871 起；被占用时可以在设置里换）
 *   indexttsFolder  IndexTTS 2 的服务目录（indextts.mjs：server.py 与 start_server.bat 所在的那一层）；
 *                 null 时按默认位置探测，写的是绝对路径
 *   loadedModels  已在本机成功加载过的模型：键是 `verb:model`（未点名时 `verb:auto`），值是毫秒时间戳。
 *                 冷/热时限据此区分（src/local-limits.mjs）：有记录 = 热载，没有 = 冷载
 *   lastBackend   最近一次真正跑成的后端（`{ backend, model, at }`）：引擎自愈的证据，也给设置页看实际用的哪一个
 *   mossKeepWarm  MOSS-Image 的 ComfyUI 在两次生成之间是否保持模型热加载（true：保留，空闲到点再释放）
 *   mossIdleReleaseMs  空闲多久后卸载模型、把显存还回去（毫秒；0 表示从不自动释放，默认 15 分钟）
 *   releaseAfterJob  一次生成做完后怎么还显存（server/gpu-lease.mjs）：'always' 立刻卸载（默认，12 GB 卡上
 *                 出图与出歌互不挤占）/ 'idle' 空闲到 mossIdleReleaseMs 再卸 / 'never' 一直留着。
 *                 另一个引擎要用卡时，无论这一项怎么设都先把对方卸掉
 *   weightCacheGB  热权重缓存的预算（GB，server/weight-cache.mjs）：把总仓里出图常用的几个文件在系统盘
 *                 留一份，ComfyUI 先读它；默认 14（一套 MOSS 图权重 12.7 GB），0 表示关掉缓存层
 *   weightCacheDir  缓存放哪个目录（null：`~/.hhai-studio/weight-cache`，即系统盘；写的是绝对路径）
 *   libraryRoot     模型总库的根（`Z:\MX` 这一层）。扫描时写进来；服务、权重目录都记成它的子路径，
 *                   换机器换盘符后只要再扫一次那个 MX 文件夹，全部按子路径重新接上（library-wiring.mjs）
 *   promptFolder    提示词助手的 llama.cpp 与权重放在哪（null：`~/.hhai-studio/prompt`）；扫描认出 `llm/` 时写进来
 *   perfMode      性能档位：auto（按硬件自适应）/speed/balanced/quality/custom（src/perf-profile.mjs）
 *   perfManual    自定义档位下的手动参数（宽高、步数、cfg、CPU 线程数、显存模式等），只存白名单里的值
 *   previewAutoDegrade  性能预算偏紧时是否允许预览自动降级（代理 540p + 1/2 分辨率，src/preview-budget.mjs）；
 *                 默认 true，用户恢复原参数或手动改过代理高度后为 false，此后不再自动降级
 *   aiWorkspace   AI 功能页自己的状态（跨项目）：开没开、上次停在哪个页面（方案二 D-S4）
 *   ai            AI 页的设置：体检用的网盘链接、缩略图缓存条数、节点索引源（空数组 = 离线，只比对本机已装节点）
 *   optimizeSkill 按媒体（image/music/video）指定用哪个 Skill 优化提示词：'auto' / 'default' / Skill 的 uid
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { studioHome } from './projects.mjs';
import { chooseFolder, chosenFolder } from '../../src/locations.mjs';

/** @typedef {{ key: string, action: string, name?: string, keys: string[] }} KeyExtra */
/** @typedef {{ scheme: string, custom: Record<string, { base: string, keys: Record<string, string[]>, extra?: KeyExtra[] }> }} Keys */
/** @typedef {{ order: string[], off: string[] }} LibraryCategories */
/** @typedef {{ root: string | null, folders: string[], selected: string | null, runtime: string | null }} KindFolders */
/** @typedef {{ open: boolean, lastPage?: string }} AiWorkspace */
/** @typedef {{ netdiskUrl?: string, thumbnailCache?: { maxEntries: number }, workflowIndexSources: string[] }} AiPrefs */
/** @typedef {{ image?: string, music?: string, video?: string }} OptimizeSkill */
/* The AI page's four are optional on purpose: what is not set is not in the answer at all (prefsOf), so a prefs.json
   without them reads, and answers, exactly as it did before the AI page. */
/** @typedef {{ proxies: { on: boolean, height: 540 | 720 | 1080 }, seenVersion: string | null, projectsFolder: string | null, keys: Keys | null, autoVersions: boolean, showAutoVersions: boolean, libraryCategories: LibraryCategories | null, modelRoot: string | null, modelFolders: string[], modelChoice: string | null, modelFoldersByKind: Record<string, KindFolders>, breezeFolder: string | null, breezePort: number, seedvcFolder: string | null, seedvcPort: number, indexttsFolder: string | null, aceMusicDir: string | null, mossFolder: string | null, telaFolder: string | null, telaModelsDir: string | null, mossPort: number | null, mossWarmOnLaunch?: boolean, mossStayLaunched?: boolean, imageWeightRoots: string[], loadedModels: Record<string, number>, lastBackend: { backend: string, model: string, at: number } | null, mossKeepWarm: boolean, mossIdleReleaseMs: number, mossCkCuda: boolean, releaseAfterJob: 'always' | 'idle' | 'never', weightCacheGB: number, weightCacheDir: string | null, reserveVram: boolean, perfMode: string, perfManual: Record<string, number | boolean | string> | null, previewAutoDegrade: boolean, aceBits: 4 | 8, libraryRoot: string | null, promptFolder: string | null, bloodshotDir: string | null, aiWorkspace?: AiWorkspace | null, ai?: AiPrefs | null, optimizeSkill?: OptimizeSkill | null }} Prefs */

/** Proxies on by default, at 720p; versions saved by the person only, and only theirs listed; the preview may degrade itself once. */
export const DEFAULT_PREFS = /** @type {Prefs} */ ({ proxies: { on: true, height: 720 }, seenVersion: null, projectsFolder: null, keys: null, autoVersions: false, showAutoVersions: false, libraryCategories: null, modelRoot: null, modelFolders: [], modelChoice: null, modelFoldersByKind: {}, breezeFolder: null, breezePort: 7870, seedvcFolder: null, seedvcPort: 7871, indexttsFolder: null, aceMusicDir: null, mossFolder: null, telaFolder: null, telaModelsDir: null, mossPort: null, mossWarmOnLaunch: true, mossStayLaunched: false, imageWeightRoots: [], loadedModels: {}, lastBackend: null, mossKeepWarm: true, mossIdleReleaseMs: 15 * 60 * 1000, mossCkCuda: true, releaseAfterJob: 'idle', weightCacheGB: 14, weightCacheDir: null, reserveVram: false, perfMode: 'auto', perfManual: null, previewAutoDegrade: true, aceBits: 8, libraryRoot: null, promptFolder: null, bloodshotDir: null });
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;
const HEIGHTS = [540, 720, 1080];

const NAME = /^[\w-]{1,40}$/;
const SLOTS = ['custom1', 'custom2', 'custom3'];
/** 本地模型文件夹支持的 kind（tts/music/sfx 各有工作台与目录设置；image/video/3d 只由「扫描模型总目录」按用途记账）。 */
const MODEL_KIND = /^(tts|music|sfx|asr|cutout|clon|image|video|3d)$/;

/**
 * The keyboard shortcuts in shape: a scheme's name, and up to three custom schemes, each the scheme it came from, its
 * keys (an action's name, then up to 8 combinations of at most 40 characters), and the commands the person added
 * (`extra`, each with an id, the action it runs, an optional name of its own and keys of its own). Null when there is
 * no scheme.
 * @param {unknown} raw @returns {Keys | null}
 */
export function keysOf(raw) {
  const k = /** @type {{ scheme?: unknown, custom?: unknown } | null} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
  if (!k || typeof k.scheme !== 'string' || !NAME.test(k.scheme)) return null;
  /** @type {Keys['custom']} */
  const custom = {};
  const given = /** @type {Record<string, unknown>} */ (k.custom && typeof k.custom === 'object' ? k.custom : {});
  for (const slot of SLOTS) {
    const one = /** @type {{ base?: unknown, keys?: unknown, extra?: unknown } | undefined} */ (given[slot]);
    if (!one || typeof one !== 'object' || typeof one.base !== 'string' || !NAME.test(one.base)) continue;
    /** @type {Record<string, string[]>} */
    const keys = {};
    const list = Object.entries(one.keys && typeof one.keys === 'object' ? one.keys : {}).slice(0, 200);
    for (const [action, combos] of list) {
      if (!NAME.test(action) || !Array.isArray(combos)) continue;
      keys[action] = combos.filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 40).slice(0, 8);
    }
    /* the commands the person added, in shape too: an id and action of its own (an id twice is kept once), an optional
       name, and keys like the actions'. Nothing here on an old prefs.json reads exactly as it did. */
    /** @type {KeyExtra[]} */
    const extra = [];
    const givenExtra = Array.isArray(one.extra) ? one.extra : [];
    for (const raw of givenExtra.slice(0, 20)) {
      const it = /** @type {Record<string, unknown> | null} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
      if (!it || typeof it.key !== 'string' || !it.key || it.key.length > 40) continue;
      if (typeof it.action !== 'string' || !NAME.test(it.action)) continue;
      if (extra.some((kept) => kept.key === it.key)) continue;
      const name = typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 40) : undefined;
      const combos = Array.isArray(it.keys) ? it.keys.filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 40).slice(0, 8) : [];
      extra.push({ key: it.key, action: it.action, ...(name ? { name } : {}), keys: combos });
    }
    custom[slot] = { base: one.base, keys, ...(extra.length ? { extra } : {}) };
  }
  return { scheme: k.scheme, custom };
}

const CATEGORY = /^[a-z]{1,20}$/;
/**
 * The library's categories as arranged, in shape: names only, each once, at most 40; null when there is no order.
 * @param {unknown} raw @returns {LibraryCategories | null}
 */
export function libraryCategoriesOf(raw) {
  const c = /** @type {{ order?: unknown, off?: unknown } | null} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
  if (!c) return null;
  const names = (/** @type {unknown} */ v) => (Array.isArray(v) ? [...new Set(v.filter((n) => typeof n === 'string' && CATEGORY.test(n)))].slice(0, 40) : []);
  return { order: names(c.order), off: names(c.off) };
}

/** What is kept, each field checked; anything missing or wrong is its default. @param {unknown} raw @returns {Prefs} */
export function prefsOf(raw) {
  const p = /** @type {{ proxies?: { on?: unknown, height?: unknown }, seenVersion?: unknown, projectsFolder?: unknown, keys?: unknown, autoVersions?: unknown, showAutoVersions?: unknown, libraryCategories?: unknown, modelRoot?: unknown, modelFolders?: unknown, modelChoice?: unknown, modelFoldersByKind?: unknown, breezeFolder?: unknown, breezePort?: unknown, seedvcFolder?: unknown, seedvcPort?: unknown, indexttsFolder?: unknown, aceMusicDir?: unknown, mossFolder?: unknown, telaFolder?: unknown, telaModelsDir?: unknown, mossPort?: unknown, imageWeightRoots?: unknown, loadedModels?: unknown, lastBackend?: unknown, mossKeepWarm?: unknown, mossWarmOnLaunch?: unknown, mossStayLaunched?: unknown, mossIdleReleaseMs?: unknown, mossCkCuda?: unknown, releaseAfterJob?: unknown, weightCacheGB?: unknown, weightCacheDir?: unknown, libraryRoot?: unknown, promptFolder?: unknown, bloodshotDir?: unknown, reserveVram?: unknown, perfMode?: unknown, perfManual?: unknown, previewAutoDegrade?: unknown, aceBits?: unknown, aiWorkspace?: unknown, ai?: unknown, optimizeSkill?: unknown } | null} */ (raw && typeof raw === 'object' ? raw : null);
  const folder = (/** @type {unknown} */ v) => (typeof v === 'string' && isAbsolute(v) ? resolve(v) : null);
  const height = Number(p?.proxies?.height);
  /* VoiceLab 的端口：只认 1–65535 的整数，其余回落 7870（breeze.mjs 不再自己判） */
  const breezePort = Number(p?.breezePort);
  /* Seed-VC 的端口：同样只认 1–65535 的整数，其余回落 7871 */
  const seedvcPort = Number(p?.seedvcPort);
  /* 模型文件夹（v04）：每项要绝对路径，Windows 大小写不敏感去重（resolved 小写比较），至多 20 条 */
  const modelFolders = (/** @type {unknown} */ v) => {
    const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : null;
    if (!list) return [];
    /** @type {string[]} */
    const out = [];
    const seen = new Set();
    for (const one of list) {
      if (typeof one !== 'string' || !one.trim() || !isAbsolute(one.trim())) continue;
      const abs = resolve(one.trim());
      const key = abs.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(abs);
      if (out.length >= 20) break;
    }
    return out;
  };
  /* 按 kind 各自一份目录（v04 B 批）：与上面同样的绝对路径/resolve/去重/上限口径；selected 仅认 scan:；
     runtime 预留给将来随包引擎，本期若给了绝对路径就保留，否则空 */
  const kindFolders = (/** @type {unknown} */ v) => {
    /** @type {Record<string, KindFolders>} */
    const out = {};
    const src = v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {};
    for (const [kind, one] of Object.entries(src)) {
      if (!MODEL_KIND.test(kind) || !one || typeof one !== 'object' || Array.isArray(one)) continue;
      const item = /** @type {{ root?: unknown, folders?: unknown, selected?: unknown, runtime?: unknown }} */ (one);
      out[kind] = {
        root: folder(item.root),
        folders: modelFolders(item.folders),
        selected: typeof item.selected === 'string' && item.selected.startsWith('scan:') ? item.selected : null,
        runtime: folder(item.runtime),
      };
    }
    return out;
  };
  /* 已加载过的模型（冷/热时限用）：键至多 120 字符，值是毫秒时间戳；至多 200 条 */
  /** @type {Record<string, number>} */
  const loadedModels = {};
  const loadedRaw = p?.loadedModels && typeof p.loadedModels === 'object' && !Array.isArray(p.loadedModels)
    ? /** @type {Record<string, unknown>} */ (p.loadedModels) : {};
  for (const [key, at] of Object.entries(loadedRaw)) {
    const when = Number(at);
    if (!key || key.length > 120 || !Number.isFinite(when) || when <= 0) continue;
    loadedModels[key] = Math.trunc(when);
    if (Object.keys(loadedModels).length >= 200) break;
  }
  /* MOSS-Image（D-14）：ComfyUI 文件夹、端口、权重文件夹；只收绝对的字符串路径 */
  const mossPort = Number(p?.mossPort);
  const weightRoots = Array.isArray(p?.imageWeightRoots) ? p.imageWeightRoots : [];
  /* 最近一次真正跑成的后端：只认短字符串与正时间戳，其余当没有 */
  const last = p?.lastBackend && typeof p.lastBackend === 'object' && !Array.isArray(p.lastBackend)
    ? /** @type {{ backend?: unknown, model?: unknown, at?: unknown }} */ (p.lastBackend) : null;
  const lastAt = Number(last?.at);
  const lastBackend = typeof last?.backend === 'string' && last.backend.length > 0 && last.backend.length <= 20
    && typeof last?.model === 'string' && last.model.length <= 200 && Number.isFinite(lastAt) && lastAt > 0
    ? { backend: last.backend, model: last.model, at: Math.trunc(lastAt) }
    : null;
  /* 空闲释放：0 表示从不；其余钳到 1 分钟–24 小时，错误值回落默认 15 分钟 */
  const idleRaw = Number(p?.mossIdleReleaseMs);
  const mossIdleReleaseMs = idleRaw === 0 ? 0
    : Number.isFinite(idleRaw) && idleRaw > 0 ? Math.min(24 * 60 * 60 * 1000, Math.max(60_000, Math.round(idleRaw)))
      : DEFAULT_PREFS.mossIdleReleaseMs;
  /* 生成做完后怎么还显存（gpu-lease.mjs）：只认这三档，其余（含旧配置里没有这一项）按 idle——
     旧默认 always「跑完就卸」让 12 GB 卡上每次出图都要重付 5.4 GB DiT + 7 GB 编码器的加载（实测冷 146 s / 热 65 s）；
     换成 idle 后同类型连续生成保持常驻，另一侧引擎 claim 时会先把它卸掉（claimEngine），并不会两边同时占显存 */
  const releaseAfterJob = p?.releaseAfterJob === 'always' || p?.releaseAfterJob === 'never' ? p.releaseAfterJob : 'idle';
  /* 热权重缓存（weight-cache.mjs）：预算 0–200 GB 的整数，0 = 关掉；目录只认绝对路径，null = 系统盘默认位置 */
  const cacheGB = Number(p?.weightCacheGB);
  const weightCacheGB = Number.isFinite(cacheGB) && cacheGB >= 0 ? Math.min(200, Math.round(cacheGB)) : DEFAULT_PREFS.weightCacheGB;
  /* 为其他程序预留显存（设置页那一个开关）：只认布尔；旧配置里没有这一项、或值不是布尔，都按「关」——
     关闭时启动参数与出厂完全一致，不写 --reserve-vram */
  const reserveVram = typeof p?.reserveVram === 'boolean' ? p.reserveVram : DEFAULT_PREFS.reserveVram;
  /* 性能档位：只认 perf-profile.mjs 的五个档位；手动参数只留白名单里的数字/布尔与显存模式 */
  const PERF_MODES = ['auto', 'speed', 'balanced', 'quality', 'custom'];
  const perfMode = typeof p?.perfMode === 'string' && PERF_MODES.includes(p.perfMode) ? p.perfMode : DEFAULT_PREFS.perfMode;
  /** @type {Record<string, number | boolean | string> | null} */
  let perfManual = null;
  if (p?.perfManual && typeof p.perfManual === 'object' && !Array.isArray(p.perfManual)) {
    const raw = /** @type {Record<string, unknown>} */ (p.perfManual);
    /** @type {Record<string, number | boolean | string>} */
    const kept = {};
    for (const key of ['width', 'height', 'steps', 'cfg', 'cpuWorkers', 'hotKeep', 'idleReleaseMs', 'hardwareVideo', 'lowMemory', 'lowVram']) {
      const value = raw[key];
      if (typeof value === 'boolean') kept[key] = value;
      else if (typeof value === 'number' && Number.isFinite(value)) kept[key] = value;
    }
    if (typeof raw.vramMode === 'string' && ['low', 'balanced', 'high', 'off'].includes(raw.vramMode)) kept.vramMode = raw.vramMode;
    perfManual = Object.keys(kept).length ? kept : null;
  }
  /* 预览自动降级：只认布尔；没有这项（旧配置）按默认 true，与「预算紧就自动降一次」的出厂行为一致 */
  const previewAutoDegrade = typeof p?.previewAutoDegrade === 'boolean' ? p.previewAutoDegrade : DEFAULT_PREFS.previewAutoDegrade;
  /* ACE Music 语言模型的量化位宽：只认 4 与 8（16 = 不量化那条基线由 HHAI_ACE_LM_BACKEND 管，不进设置页） */
  const aceBitsAsked = Number(p?.aceBits);
  const aceBits = aceBitsAsked === 4 || aceBitsAsked === 8 ? aceBitsAsked : DEFAULT_PREFS.aceBits;
  /* AI 功能页（方案二 D-S4）：四个字段各自校验，错的整项当没有；旧配置里没有这些字段，读取不报错 */
  const thing = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : null);
  const word = (/** @type {unknown} */ v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const link = (/** @type {unknown} */ v) => { const s = word(v, 500); return s && /^https?:\/\/\S+$/.test(s) ? s : undefined; };
  const ws = thing(p?.aiWorkspace);
  const lastPage = word(ws?.lastPage, 100);
  const aiWorkspace = ws && typeof ws.open === 'boolean' ? { open: ws.open, ...(lastPage ? { lastPage } : {}) } : null;
  const aiRaw = thing(p?.ai);
  const cache = thing(aiRaw?.thumbnailCache);
  const maxEntries = Number(cache?.maxEntries);
  const netdiskUrl = link(aiRaw?.netdiskUrl);
  const ai = aiRaw ? {
    ...(netdiskUrl ? { netdiskUrl } : {}),
    ...(Number.isFinite(maxEntries) && maxEntries >= 0 ? { thumbnailCache: { maxEntries: Math.trunc(maxEntries) } } : {}),
    workflowIndexSources: (Array.isArray(aiRaw.workflowIndexSources) ? aiRaw.workflowIndexSources : [])
      .filter((one) => typeof one === 'string' && one.trim()).map((one) => String(one).trim().slice(0, 500)).slice(0, 20),
  } : null;
  /* only the keys that are there: what is written is what the page reads back, and nothing is null */
  const os = thing(p?.optimizeSkill);
  const osKept = /** @type {OptimizeSkill} */ ({ ...(word(os?.image) ? { image: word(os?.image) } : {}), ...(word(os?.music) ? { music: word(os?.music) } : {}), ...(word(os?.video) ? { video: word(os?.video) } : {}) });
  const optimizeSkill = os && Object.keys(osKept).length ? osKept : null;
  return {
    proxies: {
      on: typeof p?.proxies?.on === 'boolean' ? p.proxies.on : DEFAULT_PREFS.proxies.on,
      height: /** @type {540 | 720 | 1080} */ (HEIGHTS.includes(height) ? height : DEFAULT_PREFS.proxies.height),
    },
    seenVersion: typeof p?.seenVersion === 'string' && VERSION.test(p.seenVersion) ? p.seenVersion : null,
    projectsFolder: folder(p?.projectsFolder),
    keys: keysOf(p?.keys),
    autoVersions: p?.autoVersions === true,
    showAutoVersions: p?.showAutoVersions === true,
    libraryCategories: libraryCategoriesOf(p?.libraryCategories),
    modelRoot: folder(p?.modelRoot),
    modelFolders: modelFolders(p?.modelFolders),
    modelChoice: typeof p?.modelChoice === 'string' && p.modelChoice.startsWith('scan:') ? p.modelChoice : null,
    modelFoldersByKind: kindFolders(p?.modelFoldersByKind),
    breezeFolder: folder(p?.breezeFolder),
    breezePort: Number.isInteger(breezePort) && breezePort > 0 && breezePort < 65536 ? breezePort : DEFAULT_PREFS.breezePort,
    seedvcFolder: folder(p?.seedvcFolder),
    seedvcPort: Number.isInteger(seedvcPort) && seedvcPort > 0 && seedvcPort < 65536 ? seedvcPort : DEFAULT_PREFS.seedvcPort,
    indexttsFolder: folder(p?.indexttsFolder),
    aceMusicDir: folder(p?.aceMusicDir),
    mossFolder: folder(p?.mossFolder),
    /* Tela 的安装文件夹：与 mossFolder 同一套口径（只认绝对路径，换盘符就重扫一次） */
    telaFolder: folder(p?.telaFolder),
    /* 可选：用户显式指定 Tela 大权重所在目录（例如放 C 盘 SSD 的 C:\AI\tela-models）；null = 自动按优先级找 */
    telaModelsDir: folder(p?.telaModelsDir),
    /* 启动预热 ComfyUI（server.mjs warmEngines）：默认 true（显式 false 才不预热）。
       注意与 mossStayLaunched 分开：旧版把「启动预热」和「空闲后保留进程」混在一个键里，默认 false 反而把启动预热关了。 */
    mossWarmOnLaunch: typeof p?.mossWarmOnLaunch === 'boolean' ? p.mossWarmOnLaunch : DEFAULT_PREFS.mossWarmOnLaunch,
    /* 空闲释放到点后：false（默认）只卸模型留进程？见 moss.mjs 定时器语义 —— 这里表达「空闲后连 ComfyUI 进程一起保留常驻」。 */
    mossStayLaunched: p?.mossStayLaunched === true,
    mossPort: Number.isInteger(mossPort) && mossPort > 0 && mossPort < 65536 ? mossPort : null,
    imageWeightRoots: (/** @type {unknown[]} */ (weightRoots)).filter((one) => typeof one === 'string' && isAbsolute(one)).map((one) => resolve(/** @type {string} */ (one))).slice(0, 8),
    loadedModels,
    lastBackend,
    mossKeepWarm: typeof p?.mossKeepWarm === 'boolean' ? p.mossKeepWarm : DEFAULT_PREFS.mossKeepWarm,
    mossIdleReleaseMs,
    mossCkCuda: typeof p?.mossCkCuda === 'boolean' ? p.mossCkCuda : DEFAULT_PREFS.mossCkCuda,
    releaseAfterJob,
    weightCacheGB,
    weightCacheDir: folder(p?.weightCacheDir),
    /* 总库根与提示词助手目录：只认存在的绝对路径（不存在就当没配，下次扫描重新认） */
    libraryRoot: folder(p?.libraryRoot),
    promptFolder: folder(p?.promptFolder),
  bloodshotDir: folder(p?.bloodshotDir),
    reserveVram,
    perfMode,
    perfManual,
    previewAutoDegrade,
    aceBits,
    /* the AI page's four, only once they are set: an unset one is not in the answer at all, as it never was */
    ...(aiWorkspace ? { aiWorkspace } : {}),
    ...(ai ? { ai } : {}),
    ...(optimizeSkill ? { optimizeSkill } : {}),
  };
}

const file = () => join(studioHome(), 'prefs.json');

/**
 * What this version knows of each of the AI page's fields (`null` for a key whose value is not an object of its own).
 * A key not in here is one a newer OpenFilm keeps; a key in here is this one's to write.
 */
const AI_FIELDS = /** @type {Record<string, Record<string, any> | null>} */ ({
  aiWorkspace: { open: null, lastPage: null },
  ai: { netdiskUrl: null, thumbnailCache: { maxEntries: null }, workflowIndexSources: null },
  optimizeSkill: { image: null, music: null, video: null },
});

/**
 * What to write for one of the AI page's fields: the keys this version does not know (a newer OpenFilm's) as they were
 * in the file, and the keys it does know from what this one wrote — so one the page cleared, or one this one refused,
 * does not come back out of the file. An object it knows the keys of (ai.thumbnailCache) is merged the same way.
 *
 * Three things it does now (the first batch's review, leftovers 2/3/4):
 *  - a known container this one does not write keeps the keys of it this one does not know (a newer OpenFilm's): they
 *    used to go with the container, and a newer OpenFilm's data was lost on any write;
 *  - the object it builds has no prototype, so a key called `__proto__` is kept as a key of its own instead of being
 *    swallowed by the assignment;
 *  - a known key's own value is taken from the file only where this one knows the container it is in.
 * @param {any} was what the file holds @param {any} mine what this one writes @param {Record<string, any> | null} known
 * @returns {Record<string, any>}
 */
function unknownOf(was, mine, known) {
  if (!known || !was || typeof was !== 'object' || Array.isArray(was)) return mine && typeof mine === 'object' ? mine : {};
  /** @type {Record<string, any>} */
  const out = Object.create(null);
  const innerOf = (/** @type {string} */ key) => (Object.hasOwn(known, key) ? known[key] : undefined);
  for (const [key, value] of Object.entries(was)) if (!Object.hasOwn(known, key)) out[key] = value;
  for (const [key, value] of Object.entries(mine)) {
    const inner = innerOf(key);
    const before = was[key];
    out[key] = inner && value && typeof value === 'object' && !Array.isArray(value) && before && typeof before === 'object' && !Array.isArray(before)
      ? unknownOf(before, value, inner)
      : value;
  }
  /* a container this one knows but does not write (its own keys are ones it refused): the keys of it this one does not
   * know are a newer OpenFilm's, and they stay — they used to go with the container */
  for (const [key, inner] of Object.entries(known)) {
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) continue;
    if (Object.hasOwn(mine, key) || !Object.hasOwn(was, key)) continue;
    const before = was[key];
    if (!before || typeof before !== 'object' || Array.isArray(before)) continue;
    const kept = unknownOf(before, {}, inner);
    if (Object.keys(kept).length) out[key] = kept;
  }
  return out;
}

/**
 * 同进程内的写串行化：writePrefs 的「读 → 合并 → 写 tmp → rename」全程只用同步 fs API
 * （readFileSync / writeFileSync / renameSync），在单线程事件循环里不会被别的 JS 抢占，
 * 整段天然是一个原子临界区——同进程并发调用不会交错，后写者总是基于前一次已落盘的结果。
 * 这里再给临时文件加一个自增序号，杜绝「tmp 名按 pid 固定、重叠写互相覆盖同一 tmp」的隐患。
 * 刻意保持同步返回 Prefs：server.mjs 的 PATCH /prefs 与各调用方都直接使用返回值，改成 Promise 会破坏契约。
 */
let writeSeq = 0;

/** @returns {Prefs} */
export function readPrefs() {
  let own = null;
  try { own = JSON.parse(readFileSync(file(), 'utf8')); } catch { /* none yet */ }
  return { ...prefsOf(own), projectsFolder: chosenFolder('projectsFolder') };
}

/**
 * Change some of them (a field at a time); returns them all. The file is shared with every OpenFilm on this computer
 * (`npx openfilm`, the app), older or newer: what this one does not know of it is written back as it was.
 * @param {unknown} patch @returns {Prefs}
 */
export function writePrefs(patch) {
  const now = readPrefs();
  const asked = /** @type {{ proxies?: object, seenVersion?: unknown, projectsFolder?: unknown, keys?: unknown, autoVersions?: unknown, showAutoVersions?: unknown, libraryCategories?: unknown, modelRoot?: unknown, modelFolders?: unknown, modelChoice?: unknown, modelFoldersByKind?: unknown, breezeFolder?: unknown, breezePort?: unknown, seedvcFolder?: unknown, seedvcPort?: unknown, indexttsFolder?: unknown, loadedModels?: unknown, lastBackend?: unknown, mossKeepWarm?: unknown, mossWarmOnLaunch?: unknown, mossStayLaunched?: unknown, telaModelsDir?: unknown, mossIdleReleaseMs?: unknown, mossCkCuda?: unknown, releaseAfterJob?: unknown, perfMode?: unknown, perfManual?: unknown, previewAutoDegrade?: unknown, aceBits?: unknown, aiWorkspace?: unknown, ai?: unknown, optimizeSkill?: unknown }} */ (patch && typeof patch === 'object' ? patch : {});
  /* the AI page's own fields are changed one key at a time too: a patch of { optimize: … } keeps `translate`; null clears the whole field */
  const nest = (/** @type {unknown} */ was, /** @type {unknown} */ ask) => (ask === undefined ? was
    : ask === null || typeof ask !== 'object' || Array.isArray(ask) ? ask
      : { ...(was && typeof was === 'object' && !Array.isArray(was) ? was : {}), ...ask });
  const next = prefsOf({
    ...now, ...asked,
    proxies: { ...now.proxies, ...(asked.proxies ?? {}) },
    aiWorkspace: nest(now.aiWorkspace, asked.aiWorkspace),
    ai: nest(now.ai, asked.ai),
    optimizeSkill: nest(now.optimizeSkill, asked.optimizeSkill),
  });
  const at = file();
  let kept = {};
  try { const raw = JSON.parse(readFileSync(at, 'utf8')); if (raw && typeof raw === 'object' && !Array.isArray(raw)) kept = raw; } catch { /* none yet */ }
  const { projectsFolder, ...own } = next;
  /* a field the page cleared (null) is not in `own` any more: it is written as null, so what was kept in the file does not bring it back */
  /** @type {Record<string, null>} */
  const cleared = {};
  for (const key of /** @type {const} */ (['aiWorkspace', 'ai', 'optimizeSkill'])) if (asked[key] === null) cleared[key] = null;
  /* inside the AI page's own fields this one knows only some keys: a key it does not know (a newer OpenFilm's) is
   * written back as it was, as the top-level keys it does not know are; a key it does know comes from what this one
   * wrote, so one the page cleared, or one this one refused, does not come back out of the file */
  /** @type {Record<string, object>} */
  const inside = {};
  for (const key of /** @type {const} */ (['aiWorkspace', 'ai', 'optimizeSkill'])) {
    const was = /** @type {any} */ (kept)[key];
    const mine = /** @type {any} */ (own)[key];
    if (was && typeof was === 'object' && !Array.isArray(was) && mine && typeof mine === 'object' && !Array.isArray(mine)) inside[key] = unknownOf(was, mine, AI_FIELDS[key]);
  }
  mkdirSync(studioHome(), { recursive: true });
  /* 每次写用独立的 tmp 名（pid + 自增序号），重叠写不会落到同一个临时文件上 */
  const tmp = `${at}.${process.pid}.${++writeSeq}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ...kept, ...own, ...inside, ...cleared, proxies: { ...(/** @type {{ proxies?: object }} */ (kept).proxies ?? {}), ...next.proxies } }, null, 2)}\n`);
  renameSync(tmp, at);
  /* where the library is: in the home that holds it (src/locations.mjs) */
  if ('projectsFolder' in asked) chooseFolder('projectsFolder', projectsFolder);
  return next;
}
