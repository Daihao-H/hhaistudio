// @ts-check
/**
 * Where ffmpeg and ffprobe are on this computer.
 *
 * The packaged app brings its own: the installer puts them in the app's own `runtime\ffmpeg` (release.mjs copies
 * `runtime` into the app's resources), so a person never installs anything. A build from source has none of its own
 * until it downloads one (apps/desktop/src/ffmpeg-runtime.mjs puts it under the app's data folder as
 * `runtime\ffmpeg-<version>`), and a developer machine usually has one on the PATH.
 *
 * All three are looked for here, in this order:
 *   1. what the caller names (`dir`), then `OPENFILM_FFMPEG_DIR`
 *   2. the packaged app's own: `<resources>\runtime\ffmpeg`
 *   3. the app's data folder: `%APPDATA%\HHAIStudio\runtime\ffmpeg-<version>` (the download)
 *   4. whatever is on the PATH
 *
 * Reads no Electron module, so `node --test` can use it. (In the packaged app `process.resourcesPath` is set by
 * Electron itself, so the second one lands without the app telling us anything.)
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The program's own name on this platform. @param {string} name @param {string} platform */
const exe = (name, platform) => (platform === 'win32' ? `${name}.exe` : name);

/**
 * The folder that holds both programs, or null when it is not there.
 * @param {{ dir?: string, env?: Record<string, string | undefined>, platform?: string, resourcesPath?: string }} [options]
 * @returns {string | null}
 */
export function ffmpegDir({ dir = '', env = process.env, platform = process.platform, resourcesPath = '' } = {}) {
  const named = dir || (env.OPENFILM_FFMPEG_DIR ?? '').trim();
  /** every folder that may hold the two programs, most specific first */
  const bases = [];
  if (named) bases.push(named);
  const resources = resourcesPath || (typeof process.resourcesPath === 'string' ? process.resourcesPath : '');
  if (resources) bases.push(join(resources, 'runtime', 'ffmpeg'));
  const appData = (env.APPDATA ?? '').trim();
  if (appData) {
    for (const name of ['HHAIStudio', 'HHAIStudio Preview', 'HHAIStudio Dev']) {
      bases.push(join(appData, name, 'runtime'));
    }
  }
  for (const base of bases) {
    /* the folder itself may hold them, or a `ffmpeg-<version>` folder inside it may (the download's shape) */
    const dirs = [base];
    try {
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith('ffmpeg')) dirs.push(join(base, entry.name));
      }
    } catch { /* not there */ }
    for (const d of dirs) {
      if (existsSync(join(d, exe('ffmpeg', platform))) && existsSync(join(d, exe('ffprobe', platform)))) return d;
    }
  }
  return null;
}

/**
 * The two programs to run: the app's own when it has them, the PATH's otherwise.
 * @param {{ dir?: string, env?: Record<string, string | undefined>, platform?: string, resourcesPath?: string }} [options]
 * @returns {{ ffmpeg: string, ffprobe: string, dir: string | null }}
 */
export function ffmpegPrograms(options = {}) {
  const platform = options.platform ?? process.platform;
  const dir = ffmpegDir({ ...options, platform });
  if (dir) {
    return { ffmpeg: join(dir, exe('ffmpeg', platform)), ffprobe: join(dir, exe('ffprobe', platform)), dir };
  }
  return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', dir: null };
}
