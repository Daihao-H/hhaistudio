// @ts-check
/**
 * How much video memory this computer's NVIDIA GPU has, as `nvidia-smi` says, and whether a model that needs a given
 * amount fits on it.
 *
 * The check is fail-open by design: a machine whose memory cannot be read is let through, and the run itself is what
 * says whether it fit. A run that ran out of memory on CUDA is recorded in prefs (`lastBackend`) so the next one can
 * start on CPU (studio/server/local-models.mjs).
 */
import { execFile } from 'node:child_process';

/** How long the query may take. */
export const PROBE_TIMEOUT_MS = 3000;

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
 * The total video memory on this computer, in GiB; null when there is no NVIDIA GPU or it did not answer in time.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<number | null>}
 */
export function vramGb({ timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  return new Promise((done) => {
    execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout) => {
      done(e ? null : parseVramGb(stdout));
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
