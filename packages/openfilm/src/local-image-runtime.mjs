// @ts-check
/**
 * ComfyUI's portable Windows runtime, fetched and unpacked on demand: the piece MOSS-Image cannot start without, and
 * the one thing a new computer has not got. The archive is the official portable release (Python, ComfyUI and the CUDA
 * build of torch in one folder), pinned by version, size and sha256 so that a later release cannot change what is
 * installed behind the person's back.
 *
 * The run, in four phases the page shows as they happen:
 *
 *   downloading (0–90% of the bar, by bytes; resumed from `.part` after a cancel)
 *   verifying   (the whole file's sha256, or it is deleted and asked for again)
 *   extracting  (7za from 7zip-min; no percentage — 7-Zip reports none that is worth a bar)
 *   done        (the archive is deleted, the folder is `root/ComfyUI_windows_portable`)
 *
 * Only the download can be cancelled: 7-Zip has no half-way stop that leaves a usable folder, so a cancel is offered
 * while the bytes still run and refused after.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LocalError } from './local-errors.mjs';
import { downloadToFile } from './local-image-download.mjs';

/** The archive this build installs: ComfyUI's official portable release, v0.46.0 (2026-11-18). */
export const COMFY_RUNTIME = {
  version: 'v0.46.0',
  file: 'ComfyUI_windows_portable_nvidia.7z',
  bytes: 2_085_169_944,
  sha256: '6a5255c7ec01fdc54bdbd8e4507073cf6acda2fbeea74ae1829a50681af5fac6',
  url: 'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.46.0/ComfyUI_windows_portable_nvidia.7z',
};

/**
 * 下载线路，按顺序逐条试（都试到底：连不上、传一半断、下完校验不符，就换下一条）。
 *
 * 国内优先：SourceForge 上的 ComfyUI 镜像仓库实测能直连（本机约 14–17 MB/s，2 GB 约 2–3 分钟），
 * 之后才是 GitHub 加速代理（gh-proxy 对这么大的 release 资产经常只回一张网页），GitHub 直连垫底
 * （国内多数网络直接超时）。整份文件的 sha256 照旧校验，镜像给错文件就换下一条重下。
 */
export const RUNTIME_MIRRORS = [
  { id: 'sf', label: 'SourceForge 镜像（国内可直连）', url: 'https://downloads.sourceforge.net/project/comfyui.mirror/v0.46.0/ComfyUI_windows_portable_nvidia.7z' },
  { id: 'sf-page', label: 'SourceForge 镜像（备用入口）', url: 'https://sourceforge.net/projects/comfyui.mirror/files/v0.46.0/ComfyUI_windows_portable_nvidia.7z/download' },
  { id: 'gh-proxy', label: 'GitHub 加速 gh-proxy', url: `https://gh-proxy.com/${COMFY_RUNTIME.url}` },
  { id: 'hk', label: 'GitHub 加速 hk.gh-proxy', url: `https://hk.gh-proxy.com/${COMFY_RUNTIME.url}` },
  { id: 'direct', label: 'GitHub 直连（国内多数网络不通）', url: COMFY_RUNTIME.url },
];

/** 只给下载用的地址表。 */
export const RUNTIME_URLS = RUNTIME_MIRRORS.map((one) => one.url);

/** 设置页要显示的线路清单（id 与给人看的名字；不暴露内部字段）。 */
export const runtimeSources = () => RUNTIME_MIRRORS.map(({ id, label }) => ({ id, label }));

/** Free space the install needs: the 2 GB archive plus what it unpacks to (about 6 GB), with room to spare. */
export const NEEDED_BYTES = 8 * 1024 ** 3;

/**
 * @typedef {{ phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'failed' | 'cancelled',
 *   got: number, total: number, pct: number, message?: string, folder?: string }} RuntimeJob
 */

/** Where the one install is. */
/** @type {RuntimeJob | null} */
let job = null;
/** @type {AbortController | null} */
let running = null;
/** Whether an install is under way (the job outlives it: the page reads `done` or the reason after). */
let busy = false;

/** The job as the page reads it, or null before anything ran this session. */
export const runtimeState = () => job;

/** Stop the download; the `.part` stays for next time. A no-op while 7-Zip is unpacking. */
export function cancelRuntime() {
  if (job?.phase === 'downloading' || job?.phase === 'verifying') running?.abort();
}

/** @param {Partial<RuntimeJob>} patch */
function mark(patch) {
  if (job) job = { ...job, ...patch };
}

/** @param {string} at */
const isFile = (at) => {
  try { return statSync(at).isFile(); } catch { return false; }
};

/** Whether a folder is a ComfyUI root: its own Python, and ComfyUI/main.py. @param {string} dir */
export function isComfyRoot(dir) {
  if (!dir) return false;
  const python = isFile(join(dir, 'python_embeded', 'python.exe')) || isFile(join(dir, 'python', 'python.exe'));
  return python && isFile(join(dir, 'ComfyUI', 'main.py'));
}

/**
 * The ComfyUI root inside a folder 7-Zip unpacked into: the folder itself, or the one child that carries Python and
 * ComfyUI. Empty when there is none (or when several children look like one and there is no telling which).
 * @param {string} dir
 */
export function comfyRootIn(dir) {
  if (isComfyRoot(dir)) return dir;
  /** @type {string[]} */
  let children = [];
  try { children = readdirSync(dir, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => join(dir, one.name)); }
  catch { return ''; }
  const found = children.filter(isComfyRoot);
  return found.length === 1 ? found[0] : '';
}

/** The free bytes on the disk `at` is (or will be) on. @param {string} at */
async function freeBytes(at) {
  let probe = at;
  for (;;) {
    if (existsSync(probe)) break;
    const up = dirname(probe);
    if (up === probe) break;
    probe = up;
  }
  const seen = await statfs(probe);
  return seen.bavail * seen.bsize;
}

/** Unpack with the 7-Zip that comes with 7zip-min (its `7za.exe`), loaded only when something is really unpacked.
 * @param {string} archive @param {string} dir */
async function unpackArchive(archive, dir) {
  const { unpack } = await import('7zip-min');
  await unpack(archive, dir);
}

/**
 * Download and unpack the runtime into `root`. Resolves with the ComfyUI root (the folder `mossFolder` should point at);
 * rejecting with a LocalError that says what to do. `download` and `extract` are injectable so tests need neither a
 * network nor 7-Zip.
 * @param {{ root: string, signal?: AbortSignal,
 *   download?: (asked: { urls: string[], at: string, bytes: number, sha256: string, name: string, signal?: AbortSignal,
 *     onProgress?: (got: number) => void, onVerify?: () => void }) => Promise<string>,
 *   extract?: (archive: string, dir: string) => Promise<void>,
 *   free?: (at: string) => Promise<number> }} asked
 */
export async function installRuntime({ root, signal, download = downloadToFile, extract = unpackArchive, free = freeBytes }) {
  if (!root) throw new LocalError('bad-request', '还不知道把 ComfyUI 装到哪个文件夹。', '重开设置页再试一次。');
  if (busy) throw new LocalError('busy', '上一次安装还没结束。', '等它结束，或先取消它。');
  const archive = join(root, COMFY_RUNTIME.file);
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  busy = true;
  running = controller;
  const part = `${archive}.part`;
  job = {
    phase: 'downloading', got: existsSync(part) ? statSync(part).size : 0, total: COMFY_RUNTIME.bytes, pct: 0,
  };
  try {
    const have = await free(root);
    if (have < NEEDED_BYTES) {
      const shortGb = Math.ceil((NEEDED_BYTES - have) / 1024 ** 3);
      throw new LocalError('disk-full', `磁盘空间不够：装 ComfyUI 运行时还差约 ${shortGb} GB。`,
        '清理磁盘，腾出 8 GB 以上（2 GB 安装包 + 约 6 GB 解压）再装。');
    }
    mkdirSync(root, { recursive: true });
    /* a complete archive from a failed unpack is reused: 7-Zip runs on it again instead of downloading 2 GB once more */
    if (!(existsSync(archive) && statSync(archive).size === COMFY_RUNTIME.bytes)) {
      await download({
        urls: RUNTIME_URLS, at: archive, bytes: COMFY_RUNTIME.bytes, sha256: COMFY_RUNTIME.sha256, name: COMFY_RUNTIME.file,
        signal: controller.signal,
        onProgress: (got) => mark({ got, pct: Math.min(90, Math.round((got / COMFY_RUNTIME.bytes) * 90)) }),
        onVerify: () => mark({ phase: 'verifying', pct: 90 }),
      });
    }
    if (controller.signal.aborted) throw new LocalError('cancelled', '安装被停掉了。', '已下载的部分保留着，再点安装会接着下。');
    mark({ phase: 'extracting', got: COMFY_RUNTIME.bytes, pct: 95 });
    await extract(archive, root);
    const folder = comfyRootIn(root);
    if (!folder) {
      throw new LocalError('extract-failed', '解压完没有找到 ComfyUI 的文件。',
        '删掉安装目录里解压出来的内容，再点一次安装；反复失败时检查磁盘和杀毒软件。');
    }
    rmSync(archive, { force: true });
    mark({ phase: 'done', got: COMFY_RUNTIME.bytes, total: COMFY_RUNTIME.bytes, pct: 100, folder });
    return folder;
  } catch (e) {
    const cancelled = controller.signal.aborted || (e instanceof LocalError && e.code === 'cancelled');
    const err = e instanceof LocalError ? e
      : new LocalError('extract-failed', `安装失败：${e instanceof Error ? e.message : String(e)}`, '检查磁盘空间与网络后重试；已下载的安装包会保留。');
    mark({ phase: cancelled ? 'cancelled' : 'failed', message: err.message });
    throw err;
  } finally {
    busy = false;
    if (running === controller) running = null;
    signal?.removeEventListener('abort', stop);
  }
}
