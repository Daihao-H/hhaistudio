// @ts-check
/**
 * Whether the disk a download would land on has room for it (D-05). The requirements ask for `size + reserve`
 * (500 MB for a CUDA archive, 300 MB for an update installer); a query that cannot answer is let through, because a
 * disk that cannot be asked is not a disk that is full, and the download itself is the next word.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { mkdirSync, statfsSync } from 'node:fs';
import { dirname, parse } from 'node:path';

/** What a full disk is reported as: a code the UI turns into its own words. */
export class DiskSpaceError extends Error {
  /** @param {string} path @param {number} needBytes @param {number | null} availableBytes */
  constructor(path, needBytes, availableBytes) {
    super(`Not enough disk space for ${path}: ${needBytes} bytes are needed.`);
    this.name = 'DiskSpaceError';
    this.code = 'no-space';
    this.path = path;
    this.needBytes = needBytes;
    this.availableBytes = availableBytes;
  }
}

/** The nearest folder that is there, so a not-yet-created cache folder can still be asked about its disk. @param {string} path */
function existingFolder(path) {
  let at = path;
  for (;;) {
    try {
      mkdirSync(at, { recursive: true });
      return at;
    } catch {
      const up = dirname(at);
      if (up === at || up === parse(at).root) return up;
      at = up;
    }
  }
}

/**
 * Free bytes for the person writing into `path`; null when the system will not say.
 * @param {string} path
 * @returns {number | null}
 */
export function availableBytes(path) {
  try {
    const stats = statfsSync(existingFolder(path));
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

/**
 * Throw `DiskSpaceError` unless `path`'s disk has `needBytes + reserveBytes` free. An unreadable disk is let through.
 * @param {string} path @param {number} needBytes @param {number} [reserveBytes]
 */
export function ensureSpace(path, needBytes, reserveBytes = 0) {
  const need = Math.max(0, Math.ceil(Number(needBytes) || 0)) + Math.max(0, Math.ceil(Number(reserveBytes) || 0));
  const free = availableBytes(path);
  if (free !== null && free < need) throw new DiskSpaceError(path, need, free);
  return { free, need };
}
