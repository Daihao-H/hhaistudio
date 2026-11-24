// @ts-check
/**
 * The folders the runtime channel uses. There is no server address any more: the CUDA runtime comes from its own
 * installer and updates are distributed by hand, so nothing here is fetched.
 *
 * Environment overrides (an operator's choice wins over the built-in defaults):
 *   HHAI_CUDA_DIR   where the standalone CUDA runtime installs to (default %LOCALAPPDATA%\HHAIStudio\cuda)
 *   HHAI_DATA_DIR   the app's data folder when no Electron dataDir is given
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { join } from 'node:path';

/** A folder without a trailing separator, so one separator joins it to a name. */
const folder = (value, fallback) => String(value ?? '').trim().replace(/[\\/]+$/, '') || fallback;

/**
 * The runtime's configuration: the data folder, the CUDA runtime's folder, and the cache.
 * @param {{ env?: Record<string, string | undefined>, dataDir?: string }} [options]
 */
export function runtimeConfig({ env = process.env, dataDir = '' } = {}) {
  const data = String(dataDir || env.HHAI_DATA_DIR || join(env.APPDATA || process.cwd(), 'HHAIStudio'));
  const localAppData = String(env.LOCALAPPDATA ?? '').trim();
  const cudaRoot = folder(env.HHAI_CUDA_DIR, localAppData ? join(localAppData, 'HHAIStudio', 'cuda') : join(data, 'cuda'));
  return Object.freeze({
    cudaRoot,
    cacheRoot: folder(env.HHAI_CACHE_ROOT, join(data, 'cache')),
    dataDir: data,
  });
}
