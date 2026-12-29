// @ts-check
/**
 * Last-known graphics card total VRAM, persisted between Studio runs.
 *
 * `nvidia-smi` occasionally does not answer in time when the GPU is busy (a cold engine or another heavy job): a 3 s
 * timeout that comes back empty used to read as "unknown memory", and every engine then fell to the conservative 12 GB
 * profile. The first successful probe writes the total here; a later transient failure reads this cached number back
 * instead of treating the card as unknown. The cache is overwritten on every successful probe, so swapping the card
 * is picked up the next time the probe answers.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { studioHomeDir } from './locations.mjs';

/** The cache file under the Studio home. @param {string} [home] */
export function hardwareCacheFile(home = studioHomeDir()) {
  return join(home, 'hardware-cache.json');
}

/**
 * The last known total VRAM in GiB, to a tenth; null when the cache is absent or unusable.
 * @param {string} [file]
 */
export function readCachedVramGb(file = hardwareCacheFile()) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const gb = Number(data && typeof data === 'object' ? data.vramGb : NaN);
    return Number.isFinite(gb) && gb > 0 ? Math.round(gb * 10) / 10 : null;
  } catch {
    return null;
  }
}

/**
 * Persist the total VRAM the probe last reported. A cache that cannot be written (read-only home, locked file) is
 * non-fatal: the next successful probe writes it again.
 * @param {number} gb
 * @param {string} [file]
 */
export function writeCachedVramGb(gb, file = hardwareCacheFile()) {
  try {
    const value = Math.round(Number(gb) * 10) / 10;
    if (!(value > 0)) return;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ vramGb: value, at: Date.now() }), 'utf8');
    renameSync(tmp, file);
  } catch {
    /* non-fatal: retry on the next successful probe */
  }
}
