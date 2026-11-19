// @ts-check
/**
 * Which graphics card this computer has, and whether CUDA is open to it (D-01).
 *
 * NVIDIA's own numbers come from NVML through `nvidia-smi`, which every driver installs: the card's name, driver
 * version, compute capability (major.minor, the `gpuArch` a manifest matches on) and its memory. A driver too old for
 * the `compute_cap` field still answers its name and memory — the architecture is then unknown and the person is
 * asked (the manual dialog the requirements ask for), never guessed.
 *
 * A machine with no `nvidia-smi` (AMD, Intel, no discrete card) is asked through Windows' own device list, which
 * names the vendor. An unreadable machine is `unknown`: the flow continues on the middle tier and the CPU, not a
 * crash.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile } from 'node:child_process';

/** How long a GPU query may take; a slow machine still opens its window. */
export const PROBE_TIMEOUT_MS = 15_000;
/** The architectures the manual dialog offers, as the requirements' §2.5-3 lists them. */
export const MANUAL_ARCHES = Object.freeze([
  { arch: '6.1', label: 'NVIDIA（10 系 / Pascal）' },
  { arch: '7.5', label: 'NVIDIA（20 系、16 系 / Turing）' },
  { arch: '8.6', label: 'NVIDIA（30 系 / Ampere）' },
  { arch: '8.9', label: 'NVIDIA（40 系 / Ada）' },
  { arch: '12.0', label: 'NVIDIA（50 系 / Blackwell）' },
]);

/**
 * One card, as the requirements' GpuInfo: `gpuArch` is `major.minor` for NVIDIA and null otherwise.
 * @typedef {{ vendor: 'nvidia' | 'amd' | 'intel' | 'unknown', name: string, driverVersion: string,
 *             gpuArch: string | null, memoryGb: number | null }} GpuInfo
 */

/** `8.6` from `8.6`, `8.6\n`, `8.6 (something)`. */
export function normalizeArch(value) {
  const found = String(value ?? '').match(/(\d+)\.(\d+)/);
  return found ? `${Number(found[1])}.${Number(found[2])}` : null;
}

/** Which vendor a card's name belongs to. @param {unknown} name */
export function vendorOf(name) {
  const text = String(name ?? '').toLowerCase();
  if (/nvidia|geforce|quadro|tesla|rtx|gtx/.test(text)) return 'nvidia';
  if (/amd|radeon|firepro|instinct/.test(text)) return 'amd';
  if (/intel|arc|iris|uhd graphics|hd graphics/.test(text)) return 'intel';
  return 'unknown';
}

/**
 * The cards `nvidia-smi --query-gpu=name,driver_version,compute_cap,memory.total --format=csv,noheader,nounits`
 * printed. The name is taken as everything before the last three fields, so a comma in it cannot shift them.
 * @param {unknown} text
 * @returns {{ name: string, driverVersion: string, gpuArch: string | null, memoryGb: number | null }[]}
 */
export function parseNvidiaSmi(text) {
  const devices = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cells = line.split(',').map((cell) => cell.trim());
    if (cells.length < 3 || !cells[0]) continue;
    const memory = Number(cells[cells.length - 1].replace(/[^\d.]/g, ''));
    const arch = normalizeArch(cells[cells.length - 2]);
    const driver = cells[cells.length - 3];
    const name = cells.slice(0, -3).join(',').trim();
    devices.push({
      name: name || 'NVIDIA GPU',
      driverVersion: driver && !/^n\/?a$/i.test(driver) ? driver : '',
      gpuArch: arch,
      memoryGb: Number.isFinite(memory) && memory > 0 ? Math.round((memory / 1024) * 10) / 10 : null,
    });
  }
  return devices;
}

/** Run a program and give its stdout; null when it cannot run. */
function run(program, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
      resolve(error ? null : String(stdout));
    });
  });
}

/**
 * NVIDIA's cards, first query with compute capability and a second without it for an older driver. Null when
 * `nvidia-smi` does not answer at all.
 * @param {{ timeoutMs?: number, run?: typeof run }} [options]
 */
export async function detectNvidia({ timeoutMs = PROBE_TIMEOUT_MS, run: runImpl = run } = {}) {
  const withArch = await runImpl('nvidia-smi', ['--query-gpu=name,driver_version,compute_cap,memory.total', '--format=csv,noheader,nounits'], timeoutMs);
  if (withArch) {
    const devices = parseNvidiaSmi(withArch);
    if (devices.length) return devices;
  }
  const without = await runImpl('nvidia-smi', ['--query-gpu=name,driver_version,memory.total', '--format=csv,noheader,nounits'], timeoutMs);
  if (!without) return null;
  const devices = [];
  for (const line of without.split(/\r?\n/)) {
    const cells = line.split(',').map((cell) => cell.trim());
    if (cells.length < 3 || !cells[0]) continue;
    const memory = Number(cells[cells.length - 1].replace(/[^\d.]/g, ''));
    const name = cells.slice(0, -2).join(',').trim();
    devices.push({
      name: name || 'NVIDIA GPU',
      driverVersion: cells[cells.length - 2] || '',
      gpuArch: null,
      memoryGb: Number.isFinite(memory) && memory > 0 ? Math.round((memory / 1024) * 10) / 10 : null,
    });
  }
  return devices.length ? devices : null;
}

/**
 * The names of the display adapters Windows lists, for a machine without `nvidia-smi`.
 * @param {{ timeoutMs?: number, run?: typeof run }} [options]
 */
export async function windowsAdapters({ timeoutMs = PROBE_TIMEOUT_MS, run: runImpl = run } = {}) {
  const script = '(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join "`n"';
  const said = await runImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], timeoutMs);
  return String(said ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/**
 * The main card, and every card seen (the requirements' GPU-10: a mixed machine keeps the NVIDIA one first and logs
 * them all).
 * @param {{ timeoutMs?: number, platform?: NodeJS.Platform, nvidia?: typeof detectNvidia, adapters?: typeof windowsAdapters }} [options]
 * @returns {Promise<{ gpu: GpuInfo, devices: GpuInfo[], source: 'nvml' | 'wmi' | 'none' }>}
 */
export async function detectGpu({ timeoutMs = PROBE_TIMEOUT_MS, platform = process.platform, nvidia = detectNvidia, adapters = windowsAdapters } = {}) {
  const cards = await nvidia({ timeoutMs }).catch(() => null);
  if (cards && cards.length) {
    const devices = cards.map((card) => /** @type {GpuInfo} */ ({
      vendor: 'nvidia', name: card.name, driverVersion: card.driverVersion, gpuArch: card.gpuArch, memoryGb: card.memoryGb,
    }));
    const primary = devices[0];
    /* a second query for the other vendors is not needed: the NVIDIA card is the one CUDA would use (GPU-10) */
    return { gpu: primary, devices, source: 'nvml' };
  }
  if (platform === 'win32') {
    const names = await adapters({ timeoutMs }).catch(() => []);
    const devices = names.map((name) => /** @type {GpuInfo} */ ({
      vendor: vendorOf(name), name, driverVersion: '', gpuArch: null, memoryGb: null,
    }));
    const primary = devices.find((device) => device.vendor === 'nvidia') ?? devices[0];
    if (primary) return { gpu: primary, devices, source: 'wmi' };
  }
  return { gpu: { vendor: 'unknown', name: '未知显卡', driverVersion: '', gpuArch: null, memoryGb: null }, devices: [], source: 'none' };
}

/**
 * A card the person chose in the manual dialog (the requirements' §2.5-3): the vendor is NVIDIA and the architecture
 * is the one they picked. Null for "AMD / Intel / other", which goes to the middle tier.
 * @param {string} arch
 * @returns {GpuInfo | null}
 */
export function manualGpu(arch) {
  const found = MANUAL_ARCHES.find((choice) => choice.arch === normalizeArch(arch));
  if (!found) return null;
  return { vendor: 'nvidia', name: `NVIDIA（手动选择 ${found.arch}）`, driverVersion: '', gpuArch: found.arch, memoryGb: null };
}

/** Whether `a` is at least `b`, both as `major.minor`. */
export function compareArch(a, b) {
  const left = normalizeArch(a);
  const right = normalizeArch(b);
  if (!left || !right) return null;
  const [lmaj, lmin] = left.split('.').map(Number);
  const [rmaj, rmin] = right.split('.').map(Number);
  const order = lmaj - rmaj || lmin - rmin;
  return order === 0 ? 0 : order > 0 ? 1 : -1;
}

/**
 * Whether CUDA may be tried for this card: an NVIDIA card whose architecture the manifest supports. An unknown
 * architecture is not refused here — it asks for the manual choice instead (the flow decides).
 * @param {GpuInfo} gpu @param {string} minSupportedArch
 */
export function canUseCuda(gpu, minSupportedArch) {
  if (gpu.vendor !== 'nvidia') return { ok: false, reason: 'not-nvidia' };
  if (!gpu.gpuArch) return { ok: false, reason: 'arch-unknown' };
  const order = compareArch(gpu.gpuArch, minSupportedArch);
  if (order === null) return { ok: false, reason: 'arch-unknown' };
  if (order < 0) return { ok: false, reason: 'arch-too-old' };
  return { ok: true, reason: null };
}
