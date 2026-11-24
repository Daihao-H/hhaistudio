// @ts-check
/**
 * Where the engine is inside a runtime folder.
 *
 * The unpack itself belongs to the standalone CUDA installer now, so only the naming is kept here: the file a runtime
 * folder must carry for it to be usable.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { join } from 'node:path';

/**
 * The engine files a CUDA runtime folder carries.
 * @param {string} dir @param {{ platform?: NodeJS.Platform }} [options]
 */
export function engineFilesIn(dir, { platform = process.platform } = {}) {
  const exe = platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
  return { exe: join(dir, exe), cuda: join(dir, 'ggml-cuda.dll') };
}
