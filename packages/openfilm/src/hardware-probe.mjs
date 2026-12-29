// @ts-check
/**
 * What this computer has: the graphics card and the memory on it, the backend that may be used, the CPU cores and the
 * system memory, and whether the folder models are kept in is on a known kind of disk.
 *
 * The probe never throws and never asks a machine to prove itself: an external tool that fails, a platform that is not
 * recognised, a disk whose kind cannot be read — each is recorded in `unknown` and the probe carries on with what it
 * does know. Every external command goes through the injected `run`, so a test never runs `nvidia-smi`.
 */
import { execFile } from 'node:child_process';
import os from 'node:os';
import { statfs } from 'node:fs/promises';

/** How long any one external command may take. */
export const PROBE_TIMEOUT_MS = 8000;
/** The backends the probe can name, in the order they are tried. */
export const BACKEND_ORDER = /** @type {const} */ (['cuda', 'rocm', 'metal', 'directml', 'cpu', 'unknown']);

/**
 * A command runner: `run('nvidia-smi', ['--query-gpu=...'])` resolves with its stdout, rejects when it fails. The default
 * is `execFile` with a timeout, the same shape the rest of this package uses (src/vram.mjs).
 * @param {string} cmd @param {string[]} [args] @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<string>}
 */
export function defaultRun(cmd, args = [], { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout ?? ''));
    });
  });
}

/**
 * The stdout of whatever a runner answered, whether it answered a string or a child-process result.
 * @param {unknown} answer
 */
function said(answer) {
  if (typeof answer === 'string') return answer;
  if (answer && typeof answer === 'object' && typeof (/** @type {{ stdout?: unknown }} */ (answer).stdout) === 'string') {
    return /** @type {{ stdout: string }} */ (answer).stdout;
  }
  return '';
}

/**
 * Runs a probe command, answering null when it failed — synchronously or not.
 * @param {(cmd: string, args?: string[]) => Promise<unknown>} run
 * @param {string} cmd @param {string[]} args
 * @returns {Promise<string | null>}
 */
async function tryRun(run, cmd, args) {
  try {
    return said(await run(cmd, args));
  } catch {
    return null;
  }
}

/** @param {unknown} value @returns {number | null} */
function numberOrNull(value) {
  const n = Number(String(value ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** MiB to GiB, to a tenth. @param {number | null} mb */
function gbFromMb(mb) {
  if (!(mb != null && mb > 0)) return null;
  return Math.round((mb / 1024) * 10) / 10;
}

/** Bytes to GiB, to a tenth. @param {number | null} bytes */
function gbFromBytes(bytes) {
  if (!(bytes != null && bytes > 0)) return null;
  return Math.round((bytes / 1024 ** 3) * 10) / 10;
}

/** @param {string} field */
function isNumberField(field) {
  return /^\d+(?:\.\d+)?\s*(?:MiB|MB|GiB|GB)?$/i.test(field.trim());
}

/**
 * The cards `nvidia-smi` printed, each with its name and total/free memory in MiB, plus the compute capability when the
 * query asked for it. Two shapes are accepted:
 *  - `name,total[,free]` — what this module used to ask, and what older machines' own scripts print;
 *  - `name,compute_cap,total,free` — the query this module now asks (2026-12-29: 精度档要看架构，所以把计算能力一起问回来).
 * A line with no number is skipped.
 * @param {unknown} text
 * @returns {{ name: string, totalMb: number, freeMb: number | null, computeCap?: number }[]}
 */
export function parseNvidiaSmi(text) {
  /** @type {{ name: string, totalMb: number, freeMb: number | null, computeCap?: number }[]} */
  const cards = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    const fields = row.split(',').map((field) => field.trim());
    /* 四段且后三段都是数：新查询（name,计算能力,总量,剩余），计算能力在第二位 */
    if (fields.length === 4 && fields.slice(1).every(isNumberField)) {
      const cap = numberOrNull(fields[1]);
      const totalMb = numberOrNull(fields[2]);
      if (totalMb == null) continue;
      /** @type {{ name: string, totalMb: number, freeMb: number | null, computeCap?: number }} */
      const card = { name: fields[0]?.trim() ?? '', totalMb, freeMb: numberOrNull(fields[3]) };
      if (cap != null) card.computeCap = cap;
      cards.push(card);
      continue;
    }
    /** @type {string[]} */
    const tail = [];
    while (fields.length > 1 && isNumberField(fields[fields.length - 1] ?? '')) {
      tail.unshift(/** @type {string} */ (fields.pop()));
    }
    if (!tail.length) continue;
    const totalMb = numberOrNull(tail[0]);
    if (totalMb == null) continue;
    const freeMb = tail.length > 1 ? numberOrNull(tail[1]) : null;
    cards.push({ name: fields.join(',').trim(), totalMb, freeMb });
  }
  return cards;
}

/**
 * The first card in `rocm-smi --showproductname --showmeminfo vram --json`, when it named one.
 * @param {unknown} text
 * @returns {{ vendor: 'amd', name: string, totalVramGb: number | null, freeVramGb: number | null } | null}
 */
export function parseRocmSmi(text) {
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(String(text ?? ''));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  for (const value of Object.values(data)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    /** @type {Record<string, unknown>} */
    const card = value;
    const total = numberOrNull(card['VRAM Total Memory (B)']);
    const used = numberOrNull(card['VRAM Total Used Memory (B)']);
    if (total == null) continue;
    const name = String(card['Card Series'] ?? card['Card model'] ?? card['Card SKU'] ?? 'AMD GPU').trim();
    const freeBytes = used == null ? null : Math.max(0, total - used);
    return { vendor: 'amd', name, totalVramGb: gbFromBytes(total), freeVramGb: gbFromBytes(freeBytes) };
  }
  return null;
}

/**
 * The GPU this machine has, asked of `nvidia-smi` first and then `rocm-smi` on Linux; null when neither named a card.
 *
 * One card is the working one — the largest — but every card is kept in `cards`: 多卡合计不能当成一张卡，本软件还没有跨卡
 * 切模型，按合计放开只会每张卡各自 OOM（2026-12-29）。`aggregate` 只是把这台机器有几张卡说清楚。
 * @param {(cmd: string, args?: string[]) => Promise<unknown>} run @param {string} platform
 * @returns {Promise<{
 *   vendor: string, name: string, totalVramGb: number | null, freeVramGb: number | null, computeCap: number | null,
 *   count: number, sumVramGb: number | null, aggregate: boolean,
 * } | null>}
 */
async function probeGpu(run, platform) {
  const nvidia = await tryRun(run, 'nvidia-smi', [
    '--query-gpu=name,compute_cap,memory.total,memory.free',
    '--format=csv,noheader,nounits',
  ]);
  if (nvidia) {
    const cards = parseNvidiaSmi(nvidia);
    if (cards.length) {
      const card = cards.reduce((best, one) => (one.totalMb > best.totalMb ? one : best));
      const total = cards.reduce((sum, one) => sum + one.totalMb, 0);
      return {
        vendor: 'nvidia',
        name: card.name || 'NVIDIA GPU',
        totalVramGb: gbFromMb(card.totalMb),
        freeVramGb: gbFromMb(card.freeMb),
        computeCap: card.computeCap ?? null,
        count: cards.length,
        sumVramGb: gbFromMb(total),
        aggregate: cards.length > 1,
      };
    }
  }
  if (platform === 'linux') {
    const rocm = await tryRun(run, 'rocm-smi', ['--showproductname', '--showmeminfo', 'vram', '--json']);
    if (rocm) {
      const card = parseRocmSmi(rocm);
      if (card) {
        return {
          ...card,
          computeCap: null,
          count: 1,
          sumVramGb: card.totalVramGb,
          aggregate: false,
        };
      }
    }
  }
  return null;
}

/**
 * Which backend a card on this platform would use. A recognised NVIDIA card is CUDA, a recognised AMD card is ROCm on
 * Linux and DirectML on Windows, macOS is Metal; anything else is unknown, and `cpu` is always possible on top.
 * @param {string} platform @param {{ vendor: string } | null} gpu
 * @returns {'cuda' | 'rocm' | 'metal' | 'directml' | 'unknown'}
 */
export function backendFor(platform, gpu) {
  if (gpu?.vendor === 'nvidia') return 'cuda';
  if (gpu?.vendor === 'amd') return platform === 'linux' ? 'rocm' : 'directml';
  if (platform === 'darwin') return 'metal';
  if (platform === 'win32' && gpu) return 'directml';
  return 'unknown';
}

/**
 * The physical cores the platform reports, or an estimate from the logical ones when it will not say. A machine with two
 * threads per core is the usual case; a single-threaded CPU stays at one.
 * @param {(cmd: string, args?: string[]) => Promise<unknown>} run
 * @param {string} platform @param {number} logical
 * @returns {Promise<number>}
 */
async function probePhysicalCores(run, platform, logical) {
  /** @type {number | null} */
  let cores = null;
  if (platform === 'win32') {
    const out = await tryRun(run, 'wmic', ['cpu', 'get', 'NumberOfCores', '/value']);
    if (out) {
      const found = [...out.matchAll(/NumberOfCores\s*=\s*(\d+)/gi)].map((match) => Number(match[1]));
      const sum = found.reduce((total, one) => total + one, 0);
      if (sum > 0) cores = sum;
    }
  } else if (platform === 'linux') {
    const out = await tryRun(run, 'lscpu', []);
    if (out) {
      const perSocket = Number(out.match(/Core\(s\) per socket:\s*(\d+)/i)?.[1] ?? 0);
      const sockets = Number(out.match(/Socket\(s\):\s*(\d+)/i)?.[1] ?? 0);
      if (perSocket > 0) cores = perSocket * Math.max(1, sockets || 1);
    }
  } else if (platform === 'darwin') {
    const out = await tryRun(run, 'sysctl', ['-n', 'hw.physicalcpu']);
    const found = numberOrNull(out);
    if (found) cores = Math.round(found);
  }
  if (cores != null && cores > 0) return Math.min(cores, Math.max(1, logical));
  return Math.max(1, Math.ceil(logical / 2));
}

/**
 * Whether the folder models are kept in is readable, and how much room it has. Its kind (SSD or spinning disk) cannot be
 * told from Node, so it stays `unknown` until something else says otherwise.
 * @param {(path: string) => Promise<unknown>} statfsFn @param {string} path
 */
async function probeDisk(statfsFn, path) {
  try {
    /** @type {Record<string, unknown>} */
    const info = /** @type {Record<string, unknown>} */ (await statfsFn(path));
    if (numberOrNull(info.totalGb) != null) {
      return { path, totalGb: numberOrNull(info.totalGb), freeGb: numberOrNull(info.freeGb), type: 'unknown' };
    }
    const bsize = numberOrNull(info.bsize) ?? 0;
    const blocks = numberOrNull(info.blocks) ?? 0;
    const available = numberOrNull(info.bavail) ?? numberOrNull(info.bfree) ?? 0;
    return {
      path,
      totalGb: gbFromBytes(bsize * blocks),
      freeGb: gbFromBytes(bsize * available),
      type: 'unknown',
    };
  } catch {
    return { path, totalGb: null, freeGb: null, type: 'unknown' };
  }
}

/**
 * A stable name for the hardware, so a cached profile can be reused until the graphics card or the CPU changes:
 * `NVIDIA GeForce RTX 2060|12GB|6c/12t`. A missing card or memory reads `no-gpu` / `vram-unknown`, never throws.
 * @param {unknown} hardware
 * @returns {string}
 */
export function hardwareFingerprint(hardware) {
  /** @type {Record<string, any>} */
  const hw = hardware && typeof hardware === 'object' ? /** @type {Record<string, any>} */ (hardware) : {};
  const gpu = hw.gpu && typeof hw.gpu === 'object' ? hw.gpu : null;
  const name = String(gpu?.name ?? '').trim().replace(/\s+/g, ' ').replace(/\|/g, '/') || 'no-gpu';
  const vram = numberOrNull(gpu?.totalVramGb);
  const vramText = vram == null ? 'vram-unknown' : `${Math.round(vram * 10) / 10}GB`;
  /* 计算能力决定精度档，所以进了指纹：同一张卡换了架构（或探测结果变了）就要重算档案 */
  const cc = numberOrNull(gpu?.computeCap);
  const smText = cc == null ? '' : `|sm${cc}`;
  const cpu = hw.cpu && typeof hw.cpu === 'object' ? hw.cpu : {};
  const physical = numberOrNull(cpu.physicalCores);
  const logical = numberOrNull(cpu.logicalCores);
  return `${name}|${vramText}${smText}|${physical == null ? '?' : Math.round(physical)}c/${logical == null ? '?' : Math.round(logical)}t`;
}

/**
 * Everything the performance profile needs to know about this computer, in one go.
 *
 * Pass `run` to answer for the external tools instead of calling them (tests do), `platform` to act as another system,
 * and `memory`/`cpus`/`statfsFn`/`now` to pin the rest. Failure is never an exception: an unrecognised item is left
 * null, named in `unknown`, and the result is still a complete, usable object.
 *
 * @param {{
 *   run?: (cmd: string, args?: string[]) => Promise<unknown>,
 *   platform?: string,
 *   cpus?: unknown[],
 *   memory?: { totalMb?: number, freeMb?: number },
 *   statfsFn?: (path: string) => Promise<unknown>,
 *   modelPath?: string,
 *   now?: () => number,
 * }} [options]
 * @returns {Promise<{
 *   gpu: { vendor: string, name: string, totalVramGb: number | null, freeVramGb: number | null } | null,
 *   backend: 'cuda' | 'rocm' | 'metal' | 'directml' | 'unknown',
 *   backends: string[],
 *   cpu: { physicalCores: number, logicalCores: number },
 *   ram: { totalMb: number | null, freeMb: number | null },
 *   modelDisk: { path: string, totalGb: number | null, freeGb: number | null, type: string },
 *   unknown: string[],
 *   probedAt: number,
 *   fingerprint: string,
 * }>}
 */
export async function probeHardware(options = {}) {
  const run = typeof options.run === 'function' ? options.run : defaultRun;
  const platform = options.platform ?? process.platform;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const statfsFn = typeof options.statfsFn === 'function' ? options.statfsFn : statfs;
  const modelPath = options.modelPath ?? process.cwd();
  /** @type {string[]} */
  const unknown = [];

  try {
    const cpuList = Array.isArray(options.cpus) ? options.cpus : os.cpus();
    const logicalCores = Math.max(1, cpuList.length);
    const physicalCores = await probePhysicalCores(run, platform, logicalCores);
    const gpu = await probeGpu(run, platform);
    const backend = backendFor(platform, gpu);
    const totalMb = numberOrNull(options.memory?.totalMb) ?? mbFromBytes(os.totalmem());
    const freeMb = numberOrNull(options.memory?.freeMb) ?? mbFromBytes(os.freemem());
    const modelDisk = await probeDisk(statfsFn, modelPath);

    if (!gpu) {
      unknown.push('gpu', 'gpu.vendor', 'gpu.vram');
    } else {
      if (!gpu.name) unknown.push('gpu.name');
      if (gpu.totalVramGb == null) unknown.push('gpu.vram');
      if (gpu.freeVramGb == null) unknown.push('gpu.vram.free');
      if (gpu.computeCap == null) unknown.push('gpu.computeCap');
    }
    if (backend === 'unknown') unknown.push('backend');
    if (modelDisk.type === 'unknown') unknown.push('modelDisk.type');
    if (modelDisk.totalGb == null) unknown.push('modelDisk.space');

    /** @type {{
     *   vendor: string, name: string, totalVramGb: number | null, freeVramGb: number | null,
     *   computeCap: number | null, count: number, sumVramGb: number | null,
     * } | null} */
    const card = gpu
      ? { vendor: gpu.vendor, name: gpu.name, totalVramGb: gpu.totalVramGb, freeVramGb: gpu.freeVramGb,
        computeCap: gpu.computeCap, count: gpu.count, sumVramGb: gpu.sumVramGb }
      : null;
    const hardware = {
      gpu: card,
      backend,
      backends: backend === 'unknown' ? ['cpu'] : [backend, 'cpu'],
      /* 多卡：只标出来，档位仍按最大的单卡算（hardware-profile.mjs 的约定） */
      aggregate: Boolean(gpu?.aggregate),
      cpu: { physicalCores, logicalCores },
      ram: { totalMb, freeMb },
      modelDisk,
      unknown,
      probedAt: now(),
      fingerprint: '',
    };
    hardware.fingerprint = hardwareFingerprint(hardware);
    return hardware;
  } catch {
    /* nothing above should throw, but a probe must never be the reason a run cannot start */
    const hardware = {
      gpu: null,
      /** @type {'unknown'} */ backend: 'unknown',
      backends: ['cpu'],
      aggregate: false,
      cpu: { physicalCores: 1, logicalCores: 1 },
      ram: { totalMb: null, freeMb: null },
      modelDisk: { path: modelPath, totalGb: null, freeGb: null, type: 'unknown' },
      unknown: ['probe'],
      probedAt: now(),
      fingerprint: '',
    };
    hardware.fingerprint = hardwareFingerprint(hardware);
    return hardware;
  }
}

/** Bytes to MiB, rounded. @param {number} bytes */
function mbFromBytes(bytes) {
  const mb = Math.round(bytes / 1024 / 1024);
  return Number.isFinite(mb) && mb > 0 ? mb : null;
}
