// @ts-check
/**
 * Where the audio engines' weights and the engine itself are on this computer, and nothing else: every path this
 * package knows about is here, so nothing else holds a machine's own folder in it (no `F:\\` anywhere else).
 *
 *   HHAI_SFX_WEIGHTS     folders of weights, comma separated (it wins over everything)
 *   HHAI_AUDIOCPP_DIR    the folder audiocpp_cli is in
 *   prefs.json           Studio's own preferences: `sfxWeightRoots`, the folders the person kept
 *   <resources>/runtime/audiocpp  the engine the installer brought, when no folder is named
 *
 * The backend is not the person's to choose: a folder with `ggml-cuda.dll` beside the engine is the CUDA build, any
 * other the Vulkan one (src/local-audio.mjs passes it).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanLibrary, scanWeights } from '../studio/server/sfx-weights.mjs';
import { createLibraryLocator } from './library-locator.mjs';

/** The weight folder named in the environment. */
const ENV_ROOTS = 'HHAI_SFX_WEIGHTS';
/** The engine's folder named in the environment. */
const ENV_ENGINE = 'HHAI_AUDIOCPP_DIR';
/** The engine's program. */
const EXE = process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
/** Where the installer puts the engine, under Electron's `resources` (beside `runtime/ffmpeg`). */
const PACKAGED_ENGINE = join('runtime', 'audiocpp');
/** Where the installer puts the bundled weights (MOSS-TTS-Nano 等), under Electron's `resources` —
 *  app.asar.unpacked/node_modules/hhai-studio/library/models（release.mjs 的 2e3 段随包，bytes+sha256 双校验）。
 *  排在 weightRoots() 链尾：用户自己点名的目录永远优先，包内只是装完即用的兜底。 */
const PACKAGED_WEIGHTS = ['hhai-studio','openfilm'].map(name=>join('app.asar.unpacked','node_modules',name,'library','models'));
/** 这个包自己的目录：dev（没有 Electron 的 resources）时，随包的权重就在它旁边的 `library/models`。 */
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The library that says a build is the CUDA one. */
const CUDA_LIBS = ['ggml-cuda.dll', 'libggml-cuda.so', 'ggml-cuda.so'];
/**
 * The weights and the engine this computer was installed with. These are the last resort and only when the folder is
 * still there: a new computer, or an install that was moved, simply has none of them, and the folders the person picks
 * (else the home folder) are used instead. Never assume one of these exists.
 */
const LEGACY_ROOTS = ['F:\\HHAiAudio\\deps\\audio.cpp\\gguf'];
/** 这台机器原来的出厂模型根（F 盘的公共库，名字从 HHMXK 改成过 HMXK）：两个都认，先新的。 */
const LEGACY_MODEL_ROOTS = ['F:\\HMXK', 'F:\\HHMXK'];
const LEGACY_ENGINES = ['F:\\HHAiAudio\\deps\\audio.cpp\\cuda12.4', 'F:\\HHAiAudio\\deps\\audio.cpp'];
/** The ones of `paths` that are there now. @param {string[]} paths @returns {string[]} */
const stillThere = (paths) => paths.filter(isFolder);
/** 模型根目录的出厂默认：这台机器原来的出厂目录还在就用它，否则用 home 里的模型目录（任何电脑都成立）。 @returns {string} */
export function defaultModelRoot() {
  const legacy = stillThere(LEGACY_MODEL_ROOTS);
  return legacy.length ? legacy[0] : homeModelsRoot();
}
/** The families whose weights an engine runs as a model of its own, and the id Studio lists them by. */
const EXTERNAL = /** @type {[string, string][]} */ ([['ace_step', 'ace-step-1.5-turbo'], ['stable_audio', 'stable-audio-3-small-sfx']]);
/**
 * The family of the weights a listed model runs (audio.cpp's name for it), by the id Studio lists it by. The voice
 * models are families of their own: audio.cpp runs them from files here, and IndexTTS 2's service keeps its model
 * inside itself.
 *
 * The id is the engine's own loader name (src/local-engines.mjs), so it has to match what the scanner finds
 * (studio/server/sfx-weights.mjs NEEDLES) or `weightFor()` would look for a family nothing is ever filed under.
 */
const FAMILY_OF = /** @type {Record<string, string>} */ ({
  'ace-step-1.5-turbo': 'ace_step',
  'stable-audio-3-small-sfx': 'stable_audio',
  index_tts2: 'index_tts2',
  qwen3_tts: 'qwen3_tts',
  kugelaudio: 'kugelaudio',
  inflect_v2: 'inflect_v2',
  moss_tts_nano: 'moss_tts_nano',
  voxcpm1: 'voxcpm1',
  voxcpm2: 'voxcpm2',
  cosyvoice3: 'cosyvoice3',
  indextts2: 'indextts2',
});

/**
 * The family of the weights a listed model runs, or null when it is not a model of a family (a service's own model,
 * a model that is fetched).
 * @param {string} id
 * @returns {string | null}
 */
export function familyFor(id) {
  return FAMILY_OF[String(id ?? '')] ?? null;
}

/** Whether `path` is a folder that is there. @param {string} path */
const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };
/** Whether `path` is a file that is there. @param {string} path */
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** The folders the person kept in Studio's preferences: the sfx weight roots, the (old) model root/folders, and (v04 B) each kind's own root/folders. */
/** @type {ReturnType<typeof createLibraryLocator> | null} */
let locatorForHome = null;
let locatorHome = '';
/** @param {string} home */
function weightsLocator(home) {
  if (locatorForHome && locatorHome === home) return locatorForHome;
  locatorHome = home;
  locatorForHome = createLibraryLocator({ stateFile: join(home, 'library-locator.json') });
  return locatorForHome;
}

function prefsRoots() {
  /* prefs.mjs keeps Studio's own fields and drops the ones it does not know, so its file is read as it is */
  const home = process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
  const loc = weightsLocator(home);
  let prefs = null;
  try { prefs = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')); } catch { return { kept: [], modelRoot: null, folders: [], byKind: /** @type {Record<string, { root: string | null, folders: string[] }>} */ ({}) }; }
  const p = /** @type {{ sfxWeightRoots?: unknown, modelRoot?: unknown, modelFolders?: unknown, modelFoldersByKind?: unknown } | null} */ (prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs : null);
  const paths = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => resolve(loc.resolveExisting(/** @type {string} */ (x).trim()))) : []);
  const abs = (/** @type {unknown} */ v) => (typeof v === 'string' && isAbsolute(v) ? resolve(loc.resolveExisting(v)) : null);
  /** @type {Record<string, { root: string | null, folders: string[] }>} */
  const byKind = {};
  const raw = p?.modelFoldersByKind;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [kind, one] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
      if (!one || typeof one !== 'object' || Array.isArray(one)) continue;
      const item = /** @type {{ root?: unknown, folders?: unknown }} */ (one);
      byKind[kind] = { root: abs(item.root), folders: paths(item.folders) };
    }
  }
  return {
    kept: paths(p?.sfxWeightRoots),
    modelRoot: abs(p?.modelRoot),
    folders: paths(p?.modelFolders),
    byKind,
  };
}

/**
 * 模型文件夹的兜底位置：`~/.hhai-studio/models`（换机器后把权重放进这里也认，E3 §3.3-3 的链尾）。
 * @returns {string}
 */
export function homeModelsRoot() {
  return join(process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio'), 'models');
}

/**
 * The folders to look for weights in, first to last, whether or not they are there: the environment's, else the
 * person's kept ones; then the kind's explicit folders, the global modelFolders, the kind's own root, the global
 * modelRoot and defaultModelRoot() (all kinds' own folders also join the kind-less chain); then the weights the
 * installer brought; and last the home folder (`~/.hhai-studio/models`). A `source` says where each came from, so a
 * folder that is gone can be reported without stopping the chain (E3-c).
 * @param {string} [kind] 只要某一类的链（与 weightRootsFor 同口径）；省略为通用链
 * @returns {{ root: string, source: string }[]}
 */
export function weightRootChain(kind) {
  const named = String(process.env[ENV_ROOTS] ?? '').split(',').map((p) => p.trim()).filter(Boolean).map((p) => resolve(p));
  const { kept, modelRoot, folders, byKind } = prefsRoots();
  /* 人自己配过的（环境变量 / 设置里 kept）排最前；都没有时**不再**先看老目录 —— 见下面 legacy 那一段 */
  const existing = named.length ? named : kept;
  const one = kind ? byKind[kind] : null;
  /* v04 B：某一类的配置只是比通用链多几个靠前的目录（该类 folders / root），不能挤掉全局 modelFolders /
     modelRoot / defaultModelRoot —— 否则自检（带 kind）和实际生成（不带 kind）看的核心库根就不一致了。
     defaultModelRoot 排在真实配置的目录后面，不压过人扫描/配置出来的库。 */
  const globalFolders = folders.map((root) => ({ root, source: 'prefs' }));
  const globalRoot = modelRoot ? [{ root: modelRoot, source: 'prefs' }] : [];
  const fallback = [{ root: defaultModelRoot(), source: 'prefs' }];
  const allKindFolders = Object.values(byKind).flatMap((each) => each.folders.map((root) => ({ root, source: 'kind' })));
  const allKindRoots = Object.values(byKind).flatMap((each) => (each.root ? [{ root: each.root, source: 'kind' }] : []));
  const scoped = one
    ? [
      ...one.folders.map((root) => ({ root, source: 'kind' })),
      ...globalFolders,
      ...(one.root ? [{ root: one.root, source: 'kind' }] : []),
      ...globalRoot,
      ...fallback,
    ]
    : [...globalFolders, ...globalRoot, ...fallback, ...allKindFolders, ...allKindRoots];
  /* 安装器随包的权重（链尾兜底）：打包后从 resources 取；dev 从本包的 library/models 取（同一份文件） */
  const resources = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  const bundled = resources ? PACKAGED_WEIGHTS.map(path=>join(resolve(resources),path)).filter(existsSync) : [join(PACKAGE_ROOT, 'library', 'models')];
  const chain = [
    ...existing.map((root) => ({ root, source: 'named' })),
    ...scoped,
    /* 老目录最后才看：库里（modelRoot，例如 F:\HMXK）已经有同一份时，不该再从旧安装目录里拿一份出来 */
    ...stillThere(LEGACY_ROOTS).map((root) => ({ root, source: 'legacy' })),
    ...bundled.map(root=>({root,source:'bundled'})),
    { root: homeModelsRoot(), source: 'home' },
  ];
  const seen = new Set();
  return chain.filter(({ root }) => {
    const key = resolve(root).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The folders to look for weights in, first to last: the existing chain (the environment's, else the person's, else
 * this computer's own) — unchanged — then (v04) the model root (or its factory default) and the model folders appended
 * at the tail. `weightFor()` takes the first hit in order, so the new roots only fill what the old ones miss.
 * Only folders that are there.
 * @returns {string[]}
 */
export function weightRoots() {
  return weightRootChain().map(({ root }) => root).filter(isFolder);
}

/**
 * 某一类的权重根目录链：老的 env/用户 kept 链在前，再接该类自己的添加文件夹、全局 modelFolders、该类 root、
 * 全局 modelRoot 与 defaultModelRoot（与不带 kind 的链共享同一套核心库根；其他类的专属 folders 不串进来）。
 * @param {string} kind @returns {string[]}
 */
export function weightRootsFor(kind) {
  return weightRootChain(kind).map(({ root }) => root).filter(isFolder);
}

/**
 * Where the engine could be, first to last: the environment's folder, the engine the installer brought, this
 * computer's own builds (CUDA first), **总仓（MX）里可搬的那份**, then every folder of `PATH`.
 * 总仓那份是为「别的电脑只挂一个 MX 就能用音效」准备的：`<MX>\runtime\audiocpp`（见 runtime\README.txt）。
 * @returns {{ dir: string, exe: string }[]}
 */
export function engineCandidates() {
  /** @type {string[]} */
  const dirs = [];
  const named = String(process.env[ENV_ENGINE] ?? '').trim();
  if (named) dirs.push(named);
  /* 总仓/库里那份：模型根（例如 F:\HMXK）下的 runtime\audiocpp，以及它下面按显卡分的子目录（cuda12.4 / vulkan）。 */
  const { modelRoot, folders } = prefsRoots();
  /** @type {string[]} */
  const library = [];
  for (const root of [modelRoot ?? defaultModelRoot(), ...folders]) {
    if (!root) continue;
    library.push(join(root, 'runtime', 'audiocpp'));
    library.push(join(root, 'runtime', 'audiocpp', 'cuda12.4'));
    library.push(join(root, 'runtime', 'audiocpp', 'vulkan'));
  }
  /* **库里的 CUDA 那份排在安装包自带的引擎之前**（2026-12-27）：安装包只随了一个 CPU/Vulkan 版 cli，
     CUDA 版靠「按需 CUDA 包」另下。新电脑只做「装包 + 扫模型库」两步时没有按需包，本来会先用包里的 Vulkan ——
     有 N 卡却退到 Vulkan，音乐/音效慢一截。库里的 runtime\audiocpp 只要带 ggml-cuda.dll 就直接用它
     （它同目录还有配套的 audiocpp_server.exe，见 local-audio-server.mjs 的 serverBinaryFor）。
     库内没有 CUDA 版、或这台机器没有 N 卡时，顺序与老版一致：包里那份 → 库里其它（Vulkan）→ 老目录 → PATH。 */
  const hasCuda = (/** @type {string} */ dir) => CUDA_LIBS.some((lib) => existsSync(join(resolve(dir), lib)));
  dirs.push(...library.filter(hasCuda));
  const resources = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  if (resources) dirs.push(join(resources, PACKAGED_ENGINE));
  dirs.push(...library.filter((dir) => !hasCuda(dir)));
  dirs.push(...stillThere(LEGACY_ENGINES));
  dirs.push(...String(process.env.PATH ?? '').split(delimiter).map((d) => d.trim()).filter(Boolean));
  return [...new Set(dirs)].map((dir) => ({ dir: resolve(dir), exe: join(resolve(dir), EXE) }));
}

/**
 * The engine on this computer, with the backend its own files say it is; null when there is none.
 * @returns {{ dir: string, exe: string, backend: 'cuda' | 'vulkan' } | null}
 */
export function engine() {
  for (const spot of engineCandidates()) {
    if (!isFile(spot.exe)) continue;
    return { ...spot, backend: CUDA_LIBS.some((lib) => existsSync(join(spot.dir, lib))) ? 'cuda' : 'vulkan' };
  }
  return null;
}

/**
 * The first weight of `family` in the weight folders, as an absolute path and as the scanner found it; null when this
 * computer has none.
 * @param {string} family @param {string} [kind] 限定到某一类配置的根目录（v04 B 批），省略时走通用链
 * @returns {{ abs: string, rel: string, family: string, bytes: number } | null}
 */
export function weightFor(family, kind) {
  for (const root of (kind ? weightRootsFor(kind) : weightRoots())) {
    const one = scanWeights(root).find((w) => w.family === family);
    if (one) return { abs: join(root, ...one.path.split('/')), rel: one.path, family, bytes: one.bytes };
  }
  return null;
}

/**
 * The files an engine reads from a family's own folder (relative to the model's root), taken from audio.cpp's own model
 * spec (`model_specs/index_tts2.json`, its `sources[].files`; docs/AUDIO-DOMAIN-PLAN-2026-11-17.md §2.2). A model that
 * is one `.gguf` is not in this table: its tensors are the file, and nothing else is read. Missing one of these, the
 * engine fails halfway instead of at the start.
 */
const FOLDER_FILES = /** @type {Record<string, string[]>} */ ({
  index_tts2: [
    'w2v-bert-2.0/config.json',
    'w2v-bert-2.0/preprocessor_config.json',
    'bigvgan/config.json',
    'qwen0.6bemo4-merge/config.json',
    'qwen0.6bemo4-merge/generation_config.json',
    'qwen0.6bemo4-merge/tokenizer.json',
    'qwen0.6bemo4-merge/tokenizer_config.json',
    'qwen0.6bemo4-merge/vocab.json',
    'qwen0.6bemo4-merge/merges.txt',
  ],
});

/**
 * Which of `needed` are not under `dir` (a folder relative to `root`; '' is the root itself).
 * @param {string} root @param {string} dir @param {string[]} needed
 */
function missingUnder(root, dir, needed) {
  return needed.filter((rel) => !isFile(join(root, ...(dir ? dir.split('/') : []), ...rel.split('/'))));
}

/**
 * The weights of `family`, and whether they are whole. A `.gguf` is whole (its tensors are the file); a folder layout
 * must hold every file the engine reads from it — the ones missing are `missing`, in the spec's own order. A family
 * with no such list is taken as whole, as before. `weight` is null when this computer has none (and `missing` empty
 * when nothing of the family was found at all).
 * @param {string} family @param {string} [kind] 限定到某一类配置的根目录（v04 B 批），省略时走通用链
 * @returns {{ weight: { abs: string, rel: string, family: string, bytes: number, files: number, folder: boolean } | null, missing: string[] }}
 */
export function familyModel(family, kind) {
  const roots = kind ? weightRootsFor(kind) : weightRoots();
  /* a .gguf first, as weightFor does: the tensors are in the file, and nothing else is read */
  for (const root of roots) {
    const one = scanWeights(root).find((w) => w.family === family);
    if (one) return { weight: { abs: join(root, ...one.path.split('/')), rel: one.path, family, bytes: one.bytes, files: 1, folder: false }, missing: [] };
  }
  const needed = FOLDER_FILES[family] ?? [];
  /** the closest to whole seen so far: the layer with the fewest files missing says what a person is short of */
  let gap = /** @type {string[]} */ ([]);
  for (const root of roots) {
    const found = scanLibrary(root).filter((w) => w.family === family);
    if (!found.length) continue;
    const bytes = found.reduce((n, w) => n + w.bytes, 0);
    const folders = new Set(found.map((w) => w.path.split('/').slice(0, -1).join('/')));
    if (!needed.length) {
      /* the model's own folder when its files share one (a Python model's checkpoints), else the file itself */
      if (folders.size === 1) {
        const rel = /** @type {string} */ ([...folders][0]);
        return { weight: { abs: rel ? join(root, ...rel.split('/')) : root, rel, family, bytes, files: found.length, folder: true }, missing: [] };
      }
      const one = found[0];
      return { weight: { abs: join(root, ...one.path.split('/')), rel: one.path, family, bytes: one.bytes, files: found.length, folder: false }, missing: [] };
    }
    /* 候选模型根：含该家族文件的每一层，以及它的祖先（到扫描根为止）——快照把子模型放在子文件夹里，
       而引擎从模型根找 `w2v-bert-2.0/config.json` 这样的相对路径 */
    const layers = [...new Set([...folders].flatMap((dir) => {
      /** @type {string[]} */
      const out = [];
      for (let one = dir; ; one = one.split('/').slice(0, -1).join('/')) { out.push(one); if (!one) break; }
      return out;
    }))];
    /** @type {{ directory: string, missing: string[] } | null} */
    let best = null;
    for (const dir of layers) {
      const missing = missingUnder(root, dir, needed);
      if (!missing.length) {
        return { weight: { abs: dir ? join(root, ...dir.split('/')) : root, rel: dir, family, bytes, files: found.length, folder: true }, missing: [] };
      }
      if (!best || missing.length < best.missing.length) best = { directory: dir, missing };
    }
    if (best && (!gap.length || best.missing.length < gap.length)) gap = best.missing;
  }
  return { weight: null, missing: gap };
}

/**
 * The weights of `family` as the engines that speak and clone voices need them: a file (a GGUF) or the model's own
 * folder, whichever the weight folders hold — and only when they are whole (familyModel). Null when this computer has
 * none, or only an incomplete copy of them.
 * @param {string} family @param {string} [kind] 限定到某一类配置的根目录（v04 B 批），省略时走通用链
 * @returns {{ abs: string, rel: string, family: string, bytes: number, files: number, folder: boolean } | null}
 */
export function familyWeights(family, kind) {
  return familyModel(family, kind).weight;
}

/**
 * The models that are the person's own weights on this computer, out of the library's downloads: what Studio lists
 * beside the models it fetches, ready while the file is there (src/local-models.mjs).
 * @returns {{ id: string, external: true, files: { path: string, bytes: number }[] }[]}
 */
export function externalModels() {
  /* v04：模型根目录与手动添加的文件夹是分组 B（studio/server/local-models.mjs 的扫描清单）的地盘，这里不再
     认领它们 —— 否则同一份权重两边都不显示：externalModels 认领后 scanModels 的 claimed 又把它排除。链尾之前的
     老权重照旧出现在「已下载」里；引擎发现（weightFor/familyWeights）仍吃这些新根目录，不受影响。 */
  const { modelRoot, folders, byKind } = prefsRoots();
  /* v04 B：各类自己的目录也算「本地文件夹」的地盘，externalModels 不认领，否则同一份权重两边都不显示 */
  const owned = [modelRoot ?? defaultModelRoot(), defaultModelRoot(), ...folders,
    ...Object.values(byKind).flatMap((one) => [one.root ?? defaultModelRoot(), ...one.folders])].map((p) => p.toLowerCase());
  return EXTERNAL.flatMap(([family, id]) => {
    const weight = weightFor(family);
    if (!weight) return [];
    const abs = weight.abs.toLowerCase();
    if (owned.some((p) => abs.startsWith(`${p}\\`) || abs.startsWith(`${p}/`))) return [];
    return [{ id, external: /** @type {const} */ (true), files: [{ path: weight.abs, bytes: weight.bytes }] }];
  });
}
