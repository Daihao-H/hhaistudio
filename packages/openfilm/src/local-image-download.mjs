// @ts-check
/**
 * The three MOSS-Image weights, downloaded into a folder of the person's (never into the install: they are 5–8 GB
 * each, and the install may be on a small disk). The download:
 *
 *   - tries hf-mirror.com first, then huggingface.co (直连在这台机器上超时);
 *   - continues a half-written file with `Range` instead of starting over (`.part` beside the file);
 *   - checks the whole file's sha256 before it is renamed into place, so a torn download never looks installed;
 *   - reports bytes and percent while it runs, and can be cancelled (the `.part` is kept for next time).
 *
 * One download at a time: three files of this size at once would fight for the disk and the connection.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { LocalError } from './local-errors.mjs';
import { WEIGHTS, weightUrl } from './local-image-engines.mjs';

/** @typedef {{ key: string, file: string, got: number, total: number, pct: number, state: 'running' | 'verifying' | 'done' | 'failed' | 'cancelled', error?: string }} Job */

/** Where the one download is, by weight key. */
const jobs = new Map();
/** @type {AbortController | null} */
let running = null;

/** Every download this run of Studio has done, as the page shows them. */
export const downloadStates = () => [...jobs.values()];

/** Stop the one running download; its `.part` stays. */
export function cancelDownload() {
  running?.abort();
}

/** @param {string} key @param {Partial<Job>} patch */
function mark(key, patch) {
  const held = jobs.get(key);
  if (held) jobs.set(key, { ...held, ...patch });
}

/** A file's sha256, read in chunks (a 7 GB file is not held in memory). @param {string} at */
async function digest(at) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(at, { highWaterMark: 8 << 20 })) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * One weight, into `root`. Throws a LocalError saying what to do when it cannot.
 * @param {string} key @param {string} root
 */
export async function downloadWeight(key, root) {
  const weight = WEIGHTS.find((one) => one.key === key);
  if (!weight) throw new LocalError('bad-request', '没有这个权重。', '三个文件是 DiT、文本编码器、VAE。');
  if (running) {
    const busy = jobs.get(key);
    if (busy?.state === 'running' || busy?.state === 'verifying') return;
    throw new LocalError('busy', '已经有一个文件在下载。', '等它下完，或先取消它。');
  }
  const at = join(root, weight.folder, weight.file);
  jobs.set(key, { key, file: weight.file, got: 0, total: weight.bytes, pct: 0, state: 'running' });
  const controller = new AbortController();
  running = controller;
  try {
    await downloadToFile({
      urls: ['https://hf-mirror.com', 'https://huggingface.co'].map((mirror) => weightUrl(weight, mirror)),
      at,
      bytes: weight.bytes,
      sha256: weight.sha256,
      name: weight.name,
      signal: controller.signal,
      onProgress: (got) => mark(key, { got, pct: Math.min(100, Math.round((got / weight.bytes) * 100)) }),
      onVerify: () => mark(key, { state: 'verifying', pct: 100 }),
    });
    mark(key, { state: 'done', got: weight.bytes, pct: 100 });
  } catch (e) {
    const err = e instanceof LocalError ? e : new LocalError('download-failed', `下载失败：${e instanceof Error ? e.message : String(e)}`, '检查网络后重试；已下载的部分会保留。');
    mark(key, { state: controller.signal.aborted ? 'cancelled' : 'failed', error: err.message });
    throw err;
  } finally {
    if (running === controller) running = null;
  }
}

/**
 * One file into `at`, from the first of `urls` that answers: resumed from `at.part`, its whole size and `sha256` checked
 * before it is renamed into place (a torn or altered file never looks installed). Progress is reported as the bytes
 * land; a `.part` left by a cancel is picked up next time. Shared by the weights and the ComfyUI runtime.
 * @param {{ urls: string[], at: string, bytes: number, sha256: string, name?: string, signal?: AbortSignal,
 *   onProgress?: (got: number) => void, onVerify?: () => void }} asked
 */
export async function downloadToFile({ urls, at, bytes, sha256, name = '', signal, onProgress, onVerify }) {
  const part = `${at}.part`;
  mkdirSync(dirname(at), { recursive: true });
  let got = existsSync(part) ? statSync(part).size : 0;
  onProgress?.(got);
  for (const url of urls) {
    if (got >= bytes) break;
    try {
      await fetchInto(url, part, got, bytes, signal, onProgress);
      got = existsSync(part) ? statSync(part).size : 0;
    } catch (e) {
      if (signal?.aborted) throw e;
      /* a mirror that cannot be reached is tried only after the next one; a broken stream is resumed there */
      got = existsSync(part) ? statSync(part).size : 0;
      if (url === urls[urls.length - 1]) throw e;
    }
  }
  if (signal?.aborted) throw new LocalError('cancelled', '下载被停掉了。', '已下载的部分保留着，再点下载会接着下。');
  if (!existsSync(part) || statSync(part).size !== bytes) {
    throw new LocalError('download-short', `下载不完整（${existsSync(part) ? statSync(part).size : 0} / ${bytes} 字节）。`, '再点一次下载，会接着下。');
  }
  onVerify?.();
  const seen = await digest(part);
  if (seen !== sha256) {
    rmSync(part, { force: true });
    throw new LocalError('checksum', `${name ? `${name} ` : ''}下载后校验不符（文件可能被改动或没下完）。`, '删掉后重新下载；如果总是不符，换一个网络再试。');
  }
  renameSync(part, at);
  return at;
}

/**
 * Fetch into `part`, appending when it already has bytes. Progress is reported, not printed.
 * @param {string} url @param {string} part @param {number} from @param {number} total @param {AbortSignal | undefined} signal
 * @param {((got: number) => void) | undefined} report
 */
async function fetchInto(url, part, from, total, signal, report) {
  const res = await fetch(url, { signal, headers: from > 0 ? { range: `bytes=${from}-` } : {}, redirect: 'follow' });
  if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
  /* a server that ignores `Range` answers 200 with the whole file: keep that whole file from 0 instead of appending it */
  const startAt = from > 0 && res.status === 200 ? 0 : from;
  if (!res.body) throw new Error('没有响应内容');
  const stream = Readable.fromWeb(/** @type {any} */ (res.body));
  let got = startAt;
  let last = 0;
  stream.on('data', (chunk) => {
    got += chunk.length;
    const now = Date.now();
    if (now - last < 400) return;
    last = now;
    report?.(Math.min(total, got));
  });
  await pipeline(stream, createWriteStream(part, { flags: startAt > 0 ? 'a' : 'w' }), { signal });
  report?.(existsSync(part) ? statSync(part).size : got);
}
