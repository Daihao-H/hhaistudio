// @ts-check
/**
 * Unpack a `.tar.zst` into a folder (D-06), streaming: Node's own zstd decoder (Node 25's `zlib`) feeds the system's
 * tar, which writes the entries. Nothing is held whole in memory, and nothing becomes visible until the last entry is
 * out: the archive is unpacked into a sibling folder and renamed into place, so a half-unpacked runtime is never
 * loaded.
 *
 * A failure removes the sibling folder it was writing (no half files stay behind) and names itself with
 * `ExtractError.code = 'extract'`.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';

/** A failed extraction. */
export class ExtractError extends Error {
  /** @param {string} message @param {{ code?: string, archive?: string, cause?: unknown }} [details] */
  constructor(message, { code = 'extract', archive = '', cause = null } = {}) {
    super(message);
    this.name = 'ExtractError';
    this.code = code;
    this.archive = archive;
    this.cause = cause;
  }
}

/** The tar Windows and macOS ship (bsdtar on Windows, bsdtar on macOS). */
export const TAR = process.platform === 'win32' ? 'tar.exe' : 'tar';

/**
 * Unpack `archive` into `destDir`, replacing what is there only once every entry is out.
 * @param {string} archive @param {string} destDir
 * @param {{ tar?: string, spawn?: typeof spawn, zstd?: () => NodeJS.ReadWriteStream, now?: () => number }} [options]
 */
export async function extractTarZst(archive, destDir, options = {}) {
  const { tar = TAR, spawn: spawnImpl = spawn, zstd = () => createZstdDecompress(), now = () => Date.now() } = options;
  if (!existsSync(archive)) throw new ExtractError(`The archive is not there: ${archive}`, { code: 'missing-archive', archive });
  const staging = `${destDir}.partial-${process.pid}-${now()}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  mkdirSync(dirname(destDir), { recursive: true });
  try {
    const child = spawnImpl(tar, ['-x', '-f', '-', '-C', staging], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    /** @type {Buffer[]} */
    const errors = [];
    child.stderr?.on('data', (chunk) => { if (errors.reduce((n, one) => n + one.length, 0) < 64 * 1024) errors.push(Buffer.from(chunk)); });
    const exited = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });
    try {
      await pipeline(createReadStream(archive), zstd(), /** @type {import('node:stream').Writable} */ (child.stdin));
    } catch (error) {
      /* the tar may have stopped first (a bad entry), and the pipe then reports it too: its own words are better */
      const said = Buffer.concat(errors).toString('utf8').trim();
      child.kill();
      throw new ExtractError(said || `The archive could not be decompressed: ${error instanceof Error ? error.message : String(error)}`, { archive, cause: error });
    }
    const code = await exited;
    if (code !== 0) {
      const said = Buffer.concat(errors).toString('utf8').trim();
      throw new ExtractError(said || `tar stopped with code ${code}.`, { archive });
    }
    rmSync(destDir, { recursive: true, force: true });
    renameSync(staging, destDir);
    return { dir: destDir, archive };
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (error instanceof ExtractError) throw error;
    throw new ExtractError(`The archive could not be unpacked: ${error instanceof Error ? error.message : String(error)}`, { archive, cause: error });
  }
}

/**
 * The engine a CUDA archive carries, checked to be there after extraction.
 * @param {string} dir @param {{ platform?: NodeJS.Platform }} [options]
 */
export function engineFilesIn(dir, { platform = process.platform } = {}) {
  const exe = platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
  return { exe: join(dir, exe), cuda: join(dir, 'ggml-cuda.dll') };
}
