// @ts-check
/**
 * One place for every address and folder the runtime channel uses (D-11): where the CUDA manifest and the update
 * manifest live, where downloads are cached, and where installers are kept. Nothing else in the app writes an
 * http address of its own; a LAN and an online base are both configured here, and `HHAI_LAN_DEBUG` picks one.
 *
 * Environment overrides (an operator's choice wins over the built-in defaults):
 *   HHAI_LAN_DEBUG=0|1        false: the online base
 *   HHAI_LAN_BASE             e.g. http://192.168.1.100:3000
 *   HHAI_ONLINE_BASE          e.g. https://cdn.example.com/hhaistudio
 *   UPDATE_MANIFEST_URL       the update manifest's full address, when it is not <base>/update/update-manifest.json
 *                             (the work order's `update.json` at a server root); HHAI_UPDATE_MANIFEST_URL also works
 *   HHAI_CACHE_ROOT           where CUDA archives and runtimes are kept
 *   HHAI_UPDATE_DIR           where update installers are downloaded
 *   HHAI_DATA_DIR             the app's data folder when no Electron dataDir is given
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { join } from 'node:path';

/** The LAN static server the requirements' appendix uses. */
export const DEFAULT_LAN_BASE = 'http://192.168.1.100:3000';
/** The online base a release switches to: replacing this one value moves everything. */
export const DEFAULT_ONLINE_BASE = 'https://cdn.example.com/hhaistudio';
/** The comment reserved for the next channel: only `stable` is served this phase. */
export const DEFAULT_CHANNEL = 'stable';

/** A base URL without a trailing slash, so one slash joins it to a path. */
const base = (value, fallback) => String(value ?? '').trim().replace(/\/+$/, '') || fallback;

/**
 * The runtime's configuration: the two bases, the two manifests, the cache and the update folder.
 * @param {{ env?: Record<string, string | undefined>, dataDir?: string }} [options]
 */
export function runtimeConfig({ env = process.env, dataDir = '' } = {}) {
  const lanDebug = String(env.HHAI_LAN_DEBUG ?? '1') !== '0';
  const lanBase = base(env.HHAI_LAN_BASE, DEFAULT_LAN_BASE);
  const onlineBase = base(env.HHAI_ONLINE_BASE, DEFAULT_ONLINE_BASE);
  const activeBase = lanDebug ? lanBase : onlineBase;
  const data = String(dataDir || env.HHAI_DATA_DIR || join(env.APPDATA || process.cwd(), 'HHAIStudio'));
  const cacheRoot = base(env.HHAI_CACHE_ROOT, join(data, 'cache'));
  const updateDir = base(env.HHAI_UPDATE_DIR, join(data, 'updates'));
  /* an explicit address wins: the work order publishes `update.json` straight at a server root */
  const updateManifestUrl = String(env.UPDATE_MANIFEST_URL ?? env.HHAI_UPDATE_MANIFEST_URL ?? '').trim()
    || `${activeBase}/update/update-manifest.json`;
  return Object.freeze({
    lanDebug,
    lanBase,
    onlineBase,
    activeBase,
    channel: DEFAULT_CHANNEL,
    cudaManifestUrl: `${activeBase}/manifest.json`,
    updateManifestUrl,
    cacheRoot,
    updateDir,
    dataDir: data,
    /** the CUDA archive download gets this much room beyond its size before it starts */
    cudaReserveBytes: 500 * 1024 * 1024,
    /** the update installer gets this much room beyond its size before it starts */
    updateReserveBytes: 300 * 1024 * 1024,
  });
}

/**
 * The two manifests a base serves, for a test or a diagnostic page: the CUDA one at the root, the update one under
 * `update/` (the requirements' §1.4 layout).
 * @param {string} activeBase
 */
export function manifestUrls(activeBase) {
  const root = base(activeBase, DEFAULT_LAN_BASE);
  return { cuda: `${root}/manifest.json`, update: `${root}/update/update-manifest.json` };
}
