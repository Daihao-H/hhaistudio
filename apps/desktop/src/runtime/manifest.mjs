// @ts-check
/**
 * The two manifests the static server publishes (D-02): the CUDA one at the root and the update one under `update/`.
 * They are read, checked and matched here; a manifest that does not say what the flow needs is refused whole rather
 * than half used (CUDA-06: a broken manifest is a logged fallback, never a crash).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { canUseCuda, normalizeArch } from './gpu.mjs';
import { safeUrl } from './log.mjs';

/** A manifest that cannot be used; `code` names why for the log and the UI. */
export class ManifestError extends Error {
  /** @param {string} message @param {{ code?: string, url?: string }} [details] */
  constructor(message, { code = 'manifest-invalid', url = '' } = {}) {
    super(message);
    this.name = 'ManifestError';
    this.code = code;
    this.url = url;
  }
}

/** A fetch that must answer within `timeoutMs`, as JSON. */
async function getJson(url, { fetch: fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: stop.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new ManifestError(`The manifest answered HTTP ${res.status}.`, { code: 'http', url: safeUrl(url) });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new ManifestError('The manifest is not JSON.', { code: 'json', url: safeUrl(url) });
    }
  } catch (error) {
    if (error instanceof ManifestError) throw error;
    if (stop.signal.aborted) throw new ManifestError('The manifest did not answer in time.', { code: 'timeout', url: safeUrl(url) });
    throw new ManifestError(`The manifest could not be fetched: ${error instanceof Error ? error.message : String(error)}`, { code: 'network', url: safeUrl(url) });
  } finally {
    clearTimeout(timer);
  }
}

/** A non-empty string field. */
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
/** A positive integer field. */
const positive = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : null);
/** A sha256, lower case, or null. */
const digest = (value) => {
  const found = String(value ?? '').trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(found) ? found : null;
};
/** A version like 0.5.0, or null. */
const version = (value) => {
  const found = text(value);
  return found && /^\d+(\.\d+){1,3}$/.test(found) ? found : null;
};
/** The integer the comparison uses, from a version string: maj*10000 + min*100 + patch (0.5.0 -> 500). */
const codeOf = (found) => found.split('.').slice(0, 3).reduce((sum, part, index) => sum + (Number(part) || 0) * [10000, 100, 1][index], 0);

/**
 * The CUDA manifest, with every package the flow may use; one malformed package is dropped (and named), the others
 * stay usable.
 * @param {unknown} raw @param {string} [url]
 */
export function validateCudaManifest(raw, url = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ManifestError('The CUDA manifest is not an object.', { code: 'shape', url });
  const said = /** @type {Record<string, unknown>} */ (raw);
  const packages = Array.isArray(said.packages) ? said.packages : null;
  if (!packages) throw new ManifestError('The CUDA manifest has no packages.', { code: 'shape', url });
  const dropped = [];
  const kept = [];
  for (const [index, item] of packages.entries()) {
    const pkg = item && typeof item === 'object' && !Array.isArray(item) ? /** @type {Record<string, unknown>} */ (item) : {};
    const one = {
      os: text(pkg.os),
      arch: text(pkg.arch),
      gpuArch: normalizeArch(pkg.gpuArch),
      name: text(pkg.name),
      cacheDirName: text(pkg.cacheDirName),
      archiveName: text(pkg.archiveName),
      size: positive(pkg.size),
      sha256: digest(pkg.sha256),
      downloadUrl: text(pkg.downloadUrl),
    };
    const missing = Object.entries(one).filter(([, value]) => value === null).map(([key]) => key);
    if (missing.length) dropped.push({ index, missing });
    else kept.push(one);
  }
  const minSupportedArch = normalizeArch(said.minSupportedArch) ?? '6.1';
  return {
    schemaVersion: text(said.schemaVersion) ?? '1.0',
    channel: text(said.channel) ?? '',
    cudaVersion: text(said.cudaVersion) ?? '',
    minSupportedArch,
    fallbackManifest: text(said.fallbackManifest),
    packages: kept,
    dropped,
  };
}

/**
 * The package for this card, and why not when there is none (the requirements' D-02 branches: not an NVIDIA card,
 * architecture unknown, architecture below the manifest's floor, no package for the architecture).
 * @param {ReturnType<typeof validateCudaManifest>} manifest
 * @param {import('./gpu.mjs').GpuInfo} gpu
 * @param {{ platform?: NodeJS.Platform, arch?: string }} [options]
 */
export function matchCudaPackage(manifest, gpu, { platform = process.platform, arch = process.arch } = {}) {
  const allowed = canUseCuda(gpu, manifest.minSupportedArch);
  if (!allowed.ok) return { pkg: null, reason: allowed.reason, gpuArch: gpu.gpuArch };
  const pkg = manifest.packages.find((one) => one.os === platform && one.arch === arch && one.gpuArch === gpu.gpuArch) ?? null;
  return { pkg, reason: pkg ? null : 'arch-unsupported', gpuArch: gpu.gpuArch };
}

/**
 * The update manifest (§3.2): `versionCode` decides what is newer, `latestVersion` is only what the dialog says.
 * The work order publishes `update.json` as `version` / `fileSize` and no code; those are read too, and the code is
 * derived from the version with the same maj*10000+min*100+patch rule the app uses (0.5.0 -> 500).
 * @param {unknown} raw @param {string} [url]
 */
export function validateUpdateManifest(raw, url = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ManifestError('The update manifest is not an object.', { code: 'shape', url });
  const said = /** @type {Record<string, unknown>} */ (raw);
  const latestVersion = text(said.latestVersion) ?? version(said.version);
  const statedCode = Number.isFinite(Number(said.versionCode)) ? Math.floor(Number(said.versionCode)) : null;
  const versionCode = statedCode ?? (latestVersion ? codeOf(latestVersion) : null);
  const sha256 = digest(said.sha256);
  const size = positive(said.size) ?? positive(said.fileSize);
  const downloadUrl = text(said.downloadUrl);
  const missing = Object.entries({ versionCode, latestVersion, sha256, size, downloadUrl }).filter(([, value]) => value === null).map(([key]) => key);
  if (missing.length) throw new ManifestError(`The update manifest is missing ${missing.join(', ')}.`, { code: 'shape', url });
  return {
    schemaVersion: text(said.schemaVersion) ?? '1.0',
    channel: text(said.channel) ?? 'stable',
    latestVersion,
    versionCode,
    releaseNote: text(said.releaseNote) ?? '',
    forceUpdate: said.forceUpdate === true,
    size,
    sha256,
    downloadUrl,
    publishedAt: text(said.publishedAt) ?? '',
  };
}

/** Fetch and check the CUDA manifest. @param {string} url @param {{ fetch?: typeof fetch, timeoutMs?: number }} [options] */
export async function fetchCudaManifest(url, options = {}) {
  return validateCudaManifest(await getJson(url, options), safeUrl(url));
}

/** Fetch and check the update manifest. @param {string} url @param {{ fetch?: typeof fetch, timeoutMs?: number }} [options] */
export async function fetchUpdateManifest(url, options = {}) {
  return validateUpdateManifest(await getJson(url, options), safeUrl(url));
}
