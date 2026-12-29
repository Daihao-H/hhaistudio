// @ts-check
/**
 * How much video memory this computer's NVIDIA GPU has, as `nvidia-smi` says, and whether a model that needs a given
 * amount fits on it.
 *
 * The check is fail-open by design: a machine whose memory cannot be read is let through, and the run itself is what
 * says whether it fit. A run that ran out of memory on CUDA is recorded in prefs (`lastBackend`) so the next one can
 * start on CPU (studio/server/local-models.mjs).
 *
 * A successful probe is persisted (src/hardware-cache.mjs); when nvidia-smi does not answer in time on a busy GPU,
 * the last known total is read back instead of being treated as an unknown 12 GB card.
 */
import { execFile } from 'node:child_process';
import { readCachedVramGb, writeCachedVramGb } from './hardware-cache.mjs';

/** How long the query may take. A busy GPU can make the first call slow; 3 s used to time out and read as unknown. */
export const PROBE_TIMEOUT_MS = 8000;

/**
 * The largest total memory `nvidia-smi` printed, in GiB, rounded to a tenth; null when it printed none (no NVIDIA GPU,
 * or a machine where it is not installed).
 * @param {unknown} said
 * @returns {number | null}
 */
export function parseVramGb(said) {
  const numbers = String(said ?? '').split(/\r?\n/)
    .map((line) => Number(line.trim().replace(/[^\d.]/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (!numbers.length) return null;
  return Math.round((Math.max(...numbers) / 1024) * 10) / 10;
}

/**
 * Pure probe resolution: a usable answer is cached and returned; a missing answer falls back to the persisted total.
 * Split out so the cache fallback can be tested without spawning `nvidia-smi`.
 * @param {string | null} stdout what the probe printed
 * @param {unknown} error the probe's error, if any
 * @param {() => number | null} readCache
 * @param {(gb: number) => void} writeCache
 * @returns {number | null}
 */
export function resolveVramGb(stdout, error, readCache, writeCache) {
  const gb = error ? null : parseVramGb(stdout);
  if (gb != null) {
    writeCache(gb);
    return gb;
  }
  return readCache();
}

/**
 * The total video memory on this computer, in GiB; null only when there is no NVIDIA GPU and no cached total either.
 * @param {{ timeoutMs?: number, readCache?: () => number | null, writeCache?: (gb: number) => void }} [options]
 * @returns {Promise<number | null>}
 */
export function vramGb({ timeoutMs = PROBE_TIMEOUT_MS, readCache = readCachedVramGb, writeCache = writeCachedVramGb } = {}) {
  return new Promise((done) => {
    execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
      done(resolveVramGb(stdout, error, readCache, writeCache));
    });
  });
}

/**
 * Whether a model that needs `needGb` fits on `hasGb`. Unknown memory is let through (fail-open): a machine that cannot
 * be asked is not a machine that cannot run.
 * @param {number} needGb @param {number | null} hasGb
 */
export function fits(needGb, hasGb) {
  if (!(needGb > 0)) return true;
  if (hasGb === null || !Number.isFinite(hasGb)) return true;
  return hasGb >= needGb;
}
