// @ts-check
/**
 * The one downloader the runtime channel uses (D-03): CUDA archives and update installers both come through here.
 *
 * Its promises, from the requirements:
 *   · a `.tmp` beside the target keeps what was already fetched; the next attempt asks with `Range: bytes=<n>-`;
 *   · a server that answers `200` to a Range request is not asked twice: the `.tmp` is dropped and the file starts over;
 *   · `206` appends; `416` means the `.tmp` is already the whole file;
 *   · no bytes for `stallMs` is a stalled download: it is stopped and tried again, from where it got;
 *   · `retries` attempts in all, and `beforeRetry` runs first (the caller re-fetches the manifest, so an expired URL is
 *     replaced and the checksum still decides what may be kept);
 *   · the target itself is only written by the caller, after the checksum passes (`commitDownload`).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createWriteStream, existsSync, mkdirSync, rmSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { once } from 'node:events';

/** A download that failed; `code` is what the UI shows and the log records. */
export class DownloadError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, status?: number | null, received?: number, total?: number, url?: string, cause?: unknown }} [details]
   */
  constructor(message, { code = 'download-failed', status = null, received = 0, total = 0, url = '', cause = null } = {}) {
    super(message);
    this.name = 'DownloadError';
    this.code = code;
    this.status = status;
    this.received = received;
    this.total = total;
    this.url = url;
    this.cause = cause;
  }
}

/** The size of a file, or 0 when it is not there. @param {string} file */
const sizeOf = (file) => { try { return statSync(file).size; } catch { return 0; } };

/**
 * Fetch the rest of a file into `temp`, appending to what is there.
 * @param {string} url @param {string} temp
 * @param {{ start: number, totalSize: number, stallMs: number, onProgress: (received: number, total: number) => void,
 *           fetchImpl: typeof fetch, headers: Record<string, string>, signal?: AbortSignal | null }} options
 */
async function fetchRest(url, temp, { start, totalSize, stallMs, onProgress, fetchImpl, headers, signal }) {
  if (signal?.aborted) throw new DownloadError('The download was stopped.', { code: 'aborted', url });
  const stop = new AbortController();
  const stopOnCaller = () => stop.abort();
  signal?.addEventListener('abort', stopOnCaller, { once: true });
  let timer = null;
  const alive = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), stallMs);
  };
  alive();
  try {
    const range = start > 0 ? { ...headers, Range: `bytes=${start}-` } : headers;
    const res = await fetchImpl(url, { headers: range, signal: stop.signal });
    if (res.status === 416 && totalSize && start >= totalSize) {
      onProgress(start, totalSize);
      return { received: start, total: totalSize, resumed: start > 0, restarted: false };
    }
    if (!res.ok || (res.status !== 200 && res.status !== 206) || !res.body) {
      throw new DownloadError(`Downloading ${url.split('/').pop()} failed (HTTP ${res.status}).`, { code: 'http', status: res.status, url, received: start });
    }
    /* the server ignored Range: start over rather than write the whole file after a prefix */
    const restarted = start > 0 && res.status === 200;
    if (restarted) {
      rmSync(temp, { force: true });
      start = 0;
    }
    const length = Number(res.headers.get('content-length')) || 0;
    const total = totalSize || (start + length);
    const out = createWriteStream(temp, { flags: start > 0 ? 'a' : 'w' });
    let received = start;
    try {
      for await (const chunk of Readable.fromWeb(/** @type {any} */ (res.body))) {
        alive();
        received += chunk.length;
        if (!out.write(chunk)) await once(out, 'drain');
        onProgress(received, total);
      }
    } finally {
      await new Promise((resolve, reject) => out.end((/** @type {Error | null} */ error) => (error ? reject(error) : resolve(null))));
    }
    if (total && received < total) {
      throw new DownloadError(`Downloading ${url.split('/').pop()} stopped early (${received} of ${total} bytes).`, { code: 'incomplete', url, received, total });
    }
    return { received, total: total || received, resumed: start > 0, restarted };
  } catch (error) {
    if (stop.signal.aborted) {
      const aborted = signal?.aborted === true;
      throw new DownloadError(aborted ? 'The download was stopped.' : 'The download stalled: no data for a while.', {
        code: aborted ? 'aborted' : 'stalled', url, received: start, cause: error,
      });
    }
    if (error instanceof DownloadError) throw error;
    throw new DownloadError(`Downloading ${url.split('/').pop()} failed: ${error instanceof Error ? error.message : String(error)}`, { code: 'network', url, received: start, cause: error });
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', stopOnCaller);
  }
}

/**
 * Download `url` into `savePath + '.tmp'`, resuming what is already there; returns the temporary file, which the
 * caller checks and only then turns into `savePath`.
 * @param {string} url @param {string} savePath
 * @param {{
 *   totalSize?: number, stallMs?: number, retries?: number,
 *   onProgress?: (received: number, total: number) => void,
 *   beforeRetry?: null | ((attempt: number) => Promise<{ url?: string, totalSize?: number } | void>),
 *   fetch?: typeof fetch, headers?: Record<string, string>, signal?: AbortSignal | null,
 * }} [options]
 */
export async function downloadWithResume(url, savePath, options = {}) {
  const {
    totalSize = 0, stallMs = 30_000, retries = 3, onProgress = () => {}, beforeRetry = null,
    fetch: fetchImpl = fetch, headers = {}, signal = null,
  } = options;
  mkdirSync(dirname(savePath), { recursive: true });
  const temp = `${savePath}.tmp`;
  let target = url;
  let total = Math.max(0, Math.floor(Number(totalSize) || 0));
  let received = sizeOf(temp);
  if (total && received === total) {
    onProgress(received, total);
    return { path: temp, received, total, resumed: true, complete: true, temp };
  }
  if (total && received > total) {
    rmSync(temp, { force: true });
    received = 0;
  }
  /** @type {DownloadError | null} */
  let last = null;
  for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
    if (attempt > 0 && beforeRetry) {
      try {
        const next = await beforeRetry(attempt);
        if (next && typeof next === 'object') {
          if (typeof next.url === 'string' && next.url) target = next.url;
          if (Number.isFinite(Number(next.totalSize))) total = Math.max(0, Number(next.totalSize));
        }
      } catch (error) {
        last = new DownloadError('The manifest could not be refreshed before trying again.', { code: 'manifest-refresh', url: target, cause: error });
      }
    }
    if (signal?.aborted) throw new DownloadError('The download was stopped.', { code: 'aborted', url: target });
    try {
      const done = await fetchRest(target, temp, {
        start: sizeOf(temp), totalSize: total, stallMs, onProgress, fetchImpl, headers, signal,
      });
      return { path: temp, received: done.received, total: done.total, resumed: done.resumed, complete: true, temp };
    } catch (error) {
      last = error instanceof DownloadError ? error : new DownloadError(String(error), { url: target, cause: error });
      if (last.code === 'aborted') throw last;
      received = sizeOf(temp);
      if (total && received === total) return { path: temp, received, total, resumed: true, complete: true, temp };
      if (attempt + 1 >= Math.max(1, retries)) break;
    }
  }
  throw last ?? new DownloadError('The download failed.', { url: target, received: sizeOf(temp), total });
}

/**
 * Turn a verified `.tmp` into the target the app loads, replacing an older file atomically.
 * @param {string} tempPath @param {string} finalPath
 */
export function commitDownload(tempPath, finalPath) {
  mkdirSync(dirname(finalPath), { recursive: true });
  rmSync(finalPath, { force: true });
  renameSync(tempPath, finalPath);
  return finalPath;
}

/** Whether a temporary file is already the whole download. @param {string} savePath @param {number} totalSize */
export function tempComplete(savePath, totalSize) {
  return Boolean(totalSize) && existsSync(`${savePath}.tmp`) && sizeOf(`${savePath}.tmp`) === totalSize;
}
