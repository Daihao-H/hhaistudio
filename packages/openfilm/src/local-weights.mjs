// @ts-check
/**
 * Where the audio engines' weights and the engine itself are on this computer, and nothing else: every path this
 * package knows about is here, so nothing else holds a machine's own folder in it (no `F:\\` anywhere else).
 *
 *   HHAI_SFX_WEIGHTS     folders of weights, comma separated (it wins over everything)
 *   HHAI_AUDIOCPP_DIR    the folder audiocpp_cli is in
 *   prefs.json           Studio's own preferences: `sfxWeightRoots`, the folders the person kept
 *
 * The backend is not the person's to choose: a folder with `ggml-cuda.dll` beside the engine is the CUDA build, any
 * other the Vulkan one (src/local-audio.mjs passes it).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { scanLibrary, scanWeights } from '../studio/server/sfx-weights.mjs';

/** The weight folder named in the environment. */
const ENV_ROOTS = 'HHAI_SFX_WEIGHTS';
/** The engine's folder named in the environment. */
const ENV_ENGINE = 'HHAI_AUDIOCPP_DIR';
/** The engine's program. */
const EXE = process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
/** The library that says a build is the CUDA one. */
const CUDA_LIBS = ['ggml-cuda.dll', 'libggml-cuda.so', 'ggml-cuda.so'];
/**
 * The weights the engines were installed with, on the computer this was built for (the defaults, below any the person
 * names). These are the only two places in this package where this machine's own folder is written.
 */
const DEFAULT_ROOTS = ['F:\\HHAiAudio\\HHSFXMX', 'F:\\HHAiAudio\\deps\\audio.cpp\\gguf'];
/** 模型根目录的出厂默认（v04 批次拍板：默认值可改，不锁子目录）。 */
export const DEFAULT_MODEL_ROOT = 'F:\\HHMXK';
const DEFAULT_ENGINES = ['F:\\HHAiAudio\\deps\\audio.cpp\\cuda12.4', 'F:\\HHAiAudio\\deps\\audio.cpp'];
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

/** The folders the person kept in Studio's preferences: the sfx weight roots, and (v04) the model root and folders. */
function prefsRoots() {
  /* prefs.mjs keeps Studio's own fields and drops the ones it does not know, so its file is read as it is */
  const home = process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
  let prefs = null;
  try { prefs = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')); } catch { return { kept: [], modelRoot: null, folders: [] }; }
  const p = /** @type {{ sfxWeightRoots?: unknown, modelRoot?: unknown, modelFolders?: unknown } | null} */ (prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs : null);
  const paths = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => resolve(/** @type {string} */ (x).trim())) : []);
  return {
    kept: paths(p?.sfxWeightRoots),
    modelRoot: typeof p?.modelRoot === 'string' && isAbsolute(p.modelRoot) ? resolve(p.modelRoot) : null,
    folders: paths(p?.modelFolders),
  };
}

/**
 * The folders to look for weights in, first to last: the existing chain (the environment's, else the person's, else
 * this computer's own) — unchanged — then (v04) the model root (or its factory default) and the model folders appended
 * at the tail. `weightFor()` takes the first hit in order, so the new roots only fill what the old ones miss.
 * Only folders that are there.
 * @returns {string[]}
 */
export function weightRoots() {
  const named = String(process.env[ENV_ROOTS] ?? '').split(',').map((p) => p.trim()).filter(Boolean).map((p) => resolve(p));
  const { kept, modelRoot, folders } = prefsRoots();
  const existing = named.length ? named : kept.length ? kept : DEFAULT_ROOTS;
  return [...new Set([...existing, modelRoot ?? DEFAULT_MODEL_ROOT, ...folders])].filter(isFolder);
}

/**
 * Where the engine could be, first to last: the environment's folder, this computer's own builds (CUDA first), then
 * every folder of `PATH`.
 * @returns {{ dir: string, exe: string }[]}
 */
export function engineCandidates() {
  /** @type {string[]} */
  const dirs = [];
  const named = String(process.env[ENV_ENGINE] ?? '').trim();
  if (named) dirs.push(named);
  dirs.push(...DEFAULT_ENGINES);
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
 * @param {string} family @returns {{ abs: string, rel: string, family: string, bytes: number } | null}
 */
export function weightFor(family) {
  for (const root of weightRoots()) {
    const one = scanWeights(root).find((w) => w.family === family);
    if (one) return { abs: join(root, ...one.path.split('/')), rel: one.path, family, bytes: one.bytes };
  }
  return null;
}

/**
 * The weights of `family` as the engines that speak and clone voices need them: a file (a GGUF) or the model's own
 * folder (a Python model's checkpoints), whichever the weight folders hold. Null when this computer has none.
 * @param {string} family
 * @returns {{ abs: string, rel: string, family: string, bytes: number, files: number, folder: boolean } | null}
 */
export function familyWeights(family) {
  for (const root of weightRoots()) {
    const found = scanLibrary(root).filter((w) => w.family === family);
    if (!found.length) continue;
    const bytes = found.reduce((n, w) => n + w.bytes, 0);
    /* the model's own folder when its files share one (a Python model's checkpoints), else the file itself */
    const folders = new Set(found.map((w) => w.path.split('/').slice(0, -1).join('/')));
    if (folders.size === 1) {
      const rel = /** @type {string} */ ([...folders][0]);
      return { abs: rel ? join(root, ...rel.split('/')) : root, rel, family, bytes, files: found.length, folder: true };
    }
    const one = found[0];
    return { abs: join(root, ...one.path.split('/')), rel: one.path, family, bytes: one.bytes, files: found.length, folder: false };
  }
  return null;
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
  const { modelRoot, folders } = prefsRoots();
  const owned = [modelRoot ?? DEFAULT_MODEL_ROOT, ...folders].map((p) => p.toLowerCase());
  return EXTERNAL.flatMap(([family, id]) => {
    const weight = weightFor(family);
    if (!weight) return [];
    const abs = weight.abs.toLowerCase();
    if (owned.some((p) => abs.startsWith(`${p}\\`) || abs.startsWith(`${p}/`))) return [];
    return [{ id, external: /** @type {const} */ (true), files: [{ path: weight.abs, bytes: weight.bytes }] }];
  });
}
