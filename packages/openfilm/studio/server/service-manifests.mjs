// @ts-check
/**
 * The third-party speech packs this computer may hold, read from their own manifests: Breeze TTS 2 (a VoiceLab folder)
 * and IndexTTS 2. Their real identity is "a service with its own Python, launcher and HTTP API", not a weight file, so
 * the folder is recognised by what the pack says about itself first (`portable.profile.json`, `BUILD_INFO.json`) and by
 * the old file layout only second — a pack that predates its manifest still works.
 *
 * Read only: nothing here starts a service, writes a file, or touches a weight. A manifest that is there but whose
 * layout is broken is still recognised as that service (its checkpoints belong to it, never to the model list); whether
 * it can run is the engine's own question (breeze.mjs, indextts.mjs).
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Said of Breeze when its profile names no offline variables. */
const BREEZE_OFFLINE = { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false' };

/** @typedef {'breeze' | 'indextts2'} ServiceId */
/**
 * @typedef {{ id: 'breeze', folder: string, appDir: string, entry: string, python: string, pythonPathDirs: string[],
 *   healthPath: string, portEnv: string, offlineVars: Record<string, string>, weightDir: string,
 *   version: string | null, precision: string | null }} BreezeManifest
 */
/**
 * @typedef {{ id: 'indextts2', folder: string, entry: string, launcher: string, python: string, healthPath: string,
 *   loadPath: string, version: string | null, precision: string | null }} IndexttsManifest
 */

/** @param {string} path */
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** @param {string} path @returns {any} */
function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

/** A torch dtype as a person reads it: `bfloat16` → `bf16`, `float16` → `fp16`. @param {unknown} raw */
function dtypeText(raw) {
  const said = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (!said) return null;
  if (said.includes('bfloat16') || said === 'bf16') return 'bf16';
  if (said.includes('float16') || said === 'fp16' || said === 'half') return 'fp16';
  if (said.includes('float32') || said === 'fp32') return 'fp32';
  return null;
}

/** The pack's version as BUILDINFO.txt names it (`BreezeTTS2_V3_update` → `V3`). @param {string} folder */
function breezeVersion(folder) {
  try {
    const said = readFileSync(join(folder, 'BUILDINFO.txt'), 'utf8');
    const name = /^\s*name\s*:\s*(.+)$/im.exec(said)?.[1] ?? '';
    const found = /_v(\d+)/i.exec(name);
    return found ? `V${found[1]}` : null;
  } catch { return null; }
}

/** The offline variables a profile names, keeping only the plain string pairs. @param {unknown} raw */
function offlineOf(raw) {
  /** @type {Record<string, string>} */
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
      if (typeof value === 'string') out[key] = value;
    }
  }
  return Object.keys(out).length ? out : { ...BREEZE_OFFLINE };
}

/**
 * Breeze TTS 2's own manifest, or null when the folder is not that pack.
 * @param {string} folder
 * @returns {BreezeManifest | null}
 */
export function breezeManifest(folder) {
  if (typeof folder !== 'string' || !folder) return null;
  const profile = readJson(join(folder, 'portable.profile.json'));
  if (profile?.packageName !== 'breeze-tts-portable') return null;
  const server = profile?.server && typeof profile.server === 'object' ? profile.server : {};
  const appDir = join(folder, 'app');
  const weightDir = join(appDir, 'weights', 'breeze-tts-2');
  const config = readJson(join(weightDir, 'config.json'));
  return {
    id: 'breeze',
    folder,
    appDir,
    entry: typeof profile.entryScript === 'string' && profile.entryScript ? profile.entryScript : 'server/app.py',
    python: join(folder, 'python', 'python.exe'),
    pythonPathDirs: Array.isArray(profile.pythonPathDirs) && profile.pythonPathDirs.length
      ? profile.pythonPathDirs.filter((/** @type {unknown} */ one) => typeof one === 'string')
      : ['repo'],
    healthPath: typeof server.healthPath === 'string' ? server.healthPath : '/api/status',
    portEnv: typeof server.portEnv === 'string' ? server.portEnv : 'BREEZE_PORT',
    offlineVars: offlineOf(profile.offlineVars),
    weightDir,
    version: breezeVersion(folder),
    precision: dtypeText(config?.torch_dtype),
  };
}

/** The precision `model_config.json` asks of IndexTTS: all four fp16 flags, none, or a mix. @param {any} config */
function indexttsPrecision(config) {
  if (!config || typeof config !== 'object') return null;
  const flags = ['fp16', 's2mel_fp16', 'w2v_fp16', 'qwen_fp16'].map((key) => config[key]);
  if (flags.every((one) => one === true)) return 'fp16';
  if (flags.every((one) => one === false)) return 'fp32';
  return flags.some((one) => one === true) ? 'mixed' : null;
}

/**
 * IndexTTS 2's own manifest, or null when the folder is not that pack.
 * @param {string} folder
 * @returns {IndexttsManifest | null}
 */
export function indexttsManifest(folder) {
  if (typeof folder !== 'string' || !folder) return null;
  const build = readJson(join(folder, 'BUILD_INFO.json'));
  if (build?.schema !== 'indextts-portable-build/1') return null;
  return {
    id: 'indextts2',
    folder,
    entry: 'server.py',
    launcher: 'start_server.bat',
    python: join(folder, 'runtime', 'python.exe'),
    healthPath: '/api/v1/health',
    loadPath: '/api/v1/model/load',
    version: typeof build.version === 'string' && build.version ? build.version : null,
    precision: indexttsPrecision(readJson(join(folder, 'model_config.json'))),
  };
}

/**
 * Which service, if any, a folder is: its manifest first, the old file layout second. A folder whose manifest is there
 * but whose launcher or Python is missing is still that service — its checkpoints must never be listed as models.
 * @param {string} folder
 * @returns {ServiceId | null}
 */
export function detectService(folder) {
  if (typeof folder !== 'string' || !folder) return null;
  if (breezeManifest(folder)) return 'breeze';
  if (indexttsManifest(folder)) return 'indextts2';
  if (isFile(join(folder, 'python', 'python.exe')) && isFile(join(folder, 'app', 'server', 'app.py'))) return 'breeze';
  if (isFile(join(folder, 'server.py')) && isFile(join(folder, 'start_server.bat'))) return 'indextts2';
  return null;
}
