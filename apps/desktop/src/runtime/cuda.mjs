// @ts-check
/**
 * The CUDA runtime, fetched on demand and loaded beside the engine (D-06/D-07).
 *
 * What happens, in the requirements' order (§2.5): the card is matched against the manifest, a runtime that is
 * already cached and still the same bytes is used as it is, the disk must have room, the archive is resumed,
 * checksummed, unpacked into `%APPDATA%\HHAIStudio\cache\<cacheDirName>`, marked with a `runtime.json`, and finally
 * tried: the engine in it is asked for its backends. Only an engine that answers `cuda` is used; anything else is a
 * logged fallback to the middle tier and then the CPU, never a crash.
 *
 * The package is a whole engine (its exe, its ggml backends, the CUDA runtime DLLs), so `HHAI_AUDIOCPP_DIR` points at
 * the cache folder: nothing is written into the installation folder (the requirements forbid it, and UAC agrees).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitDownload, downloadWithResume } from './downloader.mjs';
import { ensureSpace } from './disk.mjs';
import { extractTarZst, engineFilesIn } from './extract.mjs';
import { normalizeArch, manualGpu } from './gpu.mjs';
import { verifySha256 } from './hash.mjs';
import { fetchCudaManifest, matchCudaPackage } from './manifest.mjs';
import { safeUrl } from './log.mjs';

/** How many download+checksum rounds before the flow gives up on CUDA (CUDA-03: three failed checksums). */
export const HASH_ROUNDS = 3;
/** The file that says a cache folder holds a runtime the manifest still describes. */
export const META_FILE = 'runtime.json';

/** Where a package is unpacked: `cacheRoot/<cacheDirName>`. */
export const runtimeDirOf = (config, pkg) => join(config.cacheRoot, pkg.cacheDirName);
/** Where a package's archive is kept: `cacheRoot/<archiveName>`. */
export const archivePathOf = (config, pkg) => join(config.cacheRoot, pkg.archiveName);

/** The runtime.json a cache folder holds, or null. @param {string} dir */
export function readRuntimeMeta(dir) {
  try {
    const said = JSON.parse(readFileSync(join(dir, META_FILE), 'utf8'));
    return said && typeof said === 'object' ? said : null;
  } catch {
    return null;
  }
}

/**
 * Mark a cache folder as a runtime: what it is, for which card, from which checksum.
 * @param {string} dir @param {{ gpuArch: string, cudaVersion: string, vendor: string, sha256: string, package: string, installedAt?: string }} meta
 */
export function writeRuntimeMeta(dir, meta) {
  const said = { ...meta, installedAt: meta.installedAt ?? new Date().toISOString() };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, META_FILE), `${JSON.stringify(said, null, 2)}\n`);
  return said;
}

/**
 * Whether the cache already holds this package's runtime: the same architecture and checksum, and the engine there.
 * @param {string} dir @param {{ gpuArch: string, sha256: string }} pkg
 */
export function cacheHit(dir, pkg) {
  const meta = readRuntimeMeta(dir);
  if (!meta || meta.gpuArch !== pkg.gpuArch || String(meta.sha256).toLowerCase() !== pkg.sha256) return false;
  const files = engineFilesIn(dir, { platform: 'win32' });
  return existsSync(files.exe);
}

/** Ask the engine in a runtime folder what backends it has; only `cuda` in the answer counts as loaded. */
export function probeRuntime(dir, { timeoutMs = 15_000, run = runProgram } = {}) {
  const files = engineFilesIn(dir, { platform: 'win32' });
  if (!existsSync(files.exe)) return Promise.resolve({ ok: false, reason: 'engine-missing', said: '' });
  return run(files.exe, ['--version'], timeoutMs).then((said) => {
    if (said === null) return { ok: false, reason: 'probe-failed', said: '' };
    const backends = String(said).match(/backends?\s*:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
    const names = backends.toLowerCase().split(/[\s,;]+/).filter(Boolean);
    if (!names.includes('cuda')) return { ok: false, reason: 'cuda-not-reported', said: backends };
    return { ok: true, reason: null, said: backends };
  });
}

/** Run a program, giving its combined words; null when it cannot run in time. */
function runProgram(program, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      resolve(error && !stdout && !stderr ? null : `${stdout ?? ''}\n${stderr ?? ''}`);
    });
  });
}

/**
 * The environment that makes the engine use a downloaded runtime: its folder is the engine, and its DLLs come first
 * on the PATH.
 * @param {NodeJS.ProcessEnv} env @param {string} runtimeDir
 */
export function withCudaRuntime(env, runtimeDir) {
  const sep = process.platform === 'win32' ? ';' : ':';
  const next = { ...env };
  next.HHAI_AUDIOCPP_DIR = runtimeDir;
  next.HHAI_CUDA_RUNTIME_DIR = runtimeDir;
  next.PATH = [runtimeDir, next.PATH ?? next.Path ?? ''].filter(Boolean).join(sep);
  delete next.Path;
  return next;
}

/**
 * The whole CUDA step: detect's result in, a backend decision out.
 *
 * Returns one of
 *   { needsManual: true, reason: 'arch-unknown', devices }
 *   { backend: 'cuda', runtimeDir, cached, package, gpuArch, said }
 *   { backend: 'dml', reason, detail, gpuArch, devices }   (the middle tier; the UI labels it DML/Vulkan)
 *
 * `download`, `extract`, `verify` and `probe` may be replaced by a test; the defaults are the real ones.
 * @param {{
 *   config: ReturnType<typeof import('./config.mjs').runtimeConfig>,
 *   gpu: import('./gpu.mjs').GpuInfo,
 *   devices?: import('./gpu.mjs').GpuInfo[],
 *   manualArch?: string | null,
 *   log?: { info: Function, warn: Function, error: Function },
 *   fetch?: typeof fetch,
 *   onProgress?: (received: number, total: number) => void,
 *   download?: typeof downloadWithResume,
 *   extract?: typeof extractTarZst,
 *   verify?: typeof verifySha256,
 *   probe?: typeof probeRuntime,
 * }} options
 */
export async function ensureCudaRuntime({
  config, gpu, devices = [], manualArch = null, log = { info() {}, warn() {}, error() {} },
  fetch: fetchImpl = fetch, onProgress = () => {},
  download = downloadWithResume, extract = extractTarZst, verify = verifySha256, probe = probeRuntime,
}) {
  const fallback = (/** @type {string} */ reason, /** @type {string} */ detail, extra = {}) => ({
    backend: /** @type {const} */ ('dml'), reason, detail, gpuArch: gpu.gpuArch, devices, ...extra,
  });
  if (gpu.vendor !== 'nvidia') {
    log.info('cuda.skipped', { reason: 'not-nvidia', vendor: gpu.vendor });
    return fallback('not-nvidia', 'This computer has no NVIDIA card.');
  }
  let card = gpu;
  if (!card.gpuArch) {
    const chosen = manualArch ? manualGpu(manualArch) : null;
    if (!chosen) {
      log.warn('cuda.manual-required', { devices: devices.map((one) => one.name) });
      return { needsManual: true, reason: 'arch-unknown', devices };
    }
    card = chosen;
    log.info('gpu.manual', { arch: card.gpuArch });
  }

  /** @type {Awaited<ReturnType<typeof fetchCudaManifest>> | null} */
  let manifest = null;
  try {
    manifest = await fetchCudaManifest(config.cudaManifestUrl, { fetch: fetchImpl });
    log.info('manifest.cuda', { url: safeUrl(config.cudaManifestUrl), packages: manifest.packages.length, dropped: manifest.dropped.length, cudaVersion: manifest.cudaVersion });
  } catch (error) {
    const said = /** @type {any} */ (error);
    log.warn('manifest.cuda-failed', { url: safeUrl(config.cudaManifestUrl), code: said?.code ?? 'unknown', message: said?.message ?? String(error) });
    return fallback(said?.code ?? 'manifest-failed', said?.message ?? 'The CUDA manifest could not be read.');
  }

  const matched = matchCudaPackage(manifest, card);
  if (!matched.pkg) {
    log.info('cuda.no-package', { reason: matched.reason, gpuArch: matched.gpuArch, minSupportedArch: manifest.minSupportedArch });
    return fallback(matched.reason ?? 'no-package', matched.reason === 'arch-too-old'
      ? `The ${card.gpuArch} architecture is below this runtime's floor (${manifest.minSupportedArch}).`
      : `There is no CUDA package for architecture ${card.gpuArch ?? 'unknown'}.`);
  }
  let pkg = matched.pkg;
  log.info('cuda.matched', { package: pkg.name, gpuArch: pkg.gpuArch, size: pkg.size, url: safeUrl(pkg.downloadUrl) });

  const dir = runtimeDirOf(config, pkg);
  if (cacheHit(dir, pkg)) {
    const tried = await probe(dir);
    if (tried.ok) {
      log.info('cuda.cache-hit', { dir, backends: tried.said });
      return { backend: /** @type {const} */ ('cuda'), runtimeDir: dir, cached: true, package: pkg.name, gpuArch: pkg.gpuArch, said: tried.said };
    }
    log.warn('cuda.cache-unusable', { dir, reason: tried.reason, said: tried.said });
    rmSync(join(dir, META_FILE), { force: true });
  } else {
    log.info('cuda.cache-miss', { dir });
  }

  const archive = archivePathOf(config, pkg);
  const temp = `${archive}.tmp`;
  try {
    ensureSpace(config.cacheRoot, pkg.size, config.cudaReserveBytes);
    mkdirSync(config.cacheRoot, { recursive: true });
  } catch (error) {
    const said = /** @type {any} */ (error);
    log.warn('download.no-space', { code: said?.code ?? 'no-space', need: said?.needBytes ?? pkg.size, available: said?.availableBytes ?? null });
    return fallback(said?.code ?? 'no-space', said?.message ?? 'There is not enough disk space for the CUDA runtime.');
  }

  for (let round = 1; round <= HASH_ROUNDS; round++) {
    try {
      await download(pkg.downloadUrl, archive, {
        totalSize: pkg.size,
        onProgress,
        /* each retry asks the manifest again: an expired address is replaced, and the checksum still decides */
        beforeRetry: async () => {
          const fresh = await fetchCudaManifest(config.cudaManifestUrl, { fetch: fetchImpl });
          const next = matchCudaPackage(fresh, card).pkg;
          if (next && next.name === pkg.name) {
            pkg = next;
            return { url: next.downloadUrl, totalSize: next.size };
          }
          return { url: pkg.downloadUrl, totalSize: pkg.size };
        },
      });
      const okay = await verify(temp, pkg.sha256);
      if (!okay) {
        rmSync(temp, { force: true });
        log.warn('hash.mismatch', { round, package: pkg.name, expected: pkg.sha256 });
        if (round === HASH_ROUNDS) return fallback('checksum', 'The CUDA package did not match its checksum three times.');
        continue;
      }
      log.info('hash.ok', { package: pkg.name, sha256: pkg.sha256 });
      commitDownload(temp, archive);

      await extract(archive, dir, {});
      const meta = writeRuntimeMeta(dir, {
        gpuArch: pkg.gpuArch, cudaVersion: manifest.cudaVersion, vendor: card.vendor, sha256: pkg.sha256, package: pkg.name,
      });
      log.info('extract.done', { dir, gpuArch: meta.gpuArch, cudaVersion: meta.cudaVersion });
      const tried = await probe(dir);
      if (!tried.ok) {
        log.error('cuda.init-failed', { dir, reason: tried.reason, said: tried.said });
        return fallback('init-failed', 'The CUDA runtime was downloaded but its engine did not start on CUDA.');
      }
      log.info('backend.cuda', { dir, backends: tried.said });
      return { backend: /** @type {const} */ ('cuda'), runtimeDir: dir, cached: false, package: pkg.name, gpuArch: pkg.gpuArch, said: tried.said };
    } catch (error) {
      const said = /** @type {any} */ (error);
      log.warn('cuda.attempt-failed', { round, code: said?.code ?? 'unknown', message: said?.message ?? String(error) });
      if (round === HASH_ROUNDS) return fallback(said?.code ?? 'cuda-failed', said?.message ?? 'The CUDA runtime could not be prepared.');
    }
  }
  return fallback('cuda-failed', 'The CUDA runtime could not be prepared.');
}
