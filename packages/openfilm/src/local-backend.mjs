// @ts-check
/**
 * Which backend audio.cpp runs on, and the order it falls back in.
 *
 * The backend is what the engine itself reports (`audiocpp_cli --version` prints `backends: cpu,vulkan,cuda`), not what
 * a file beside it suggests; a probe that does not answer within 15 s leaves the engine's own folder as the answer
 * (src/local-weights.mjs reads it), so a slow machine still runs and a start is never blocked.
 *
 *   cuda → vulkan → cpu
 *
 * A voice-codec model takes about 12 GB at its peak (measured: 11.9 GB of 12 GB), so a machine whose NVIDIA GPU reports
 * less does not get CUDA for those families — it runs Vulkan, or CPU. Memory that cannot be read is let through.
 */
import { execFile } from 'node:child_process';
import { fits, vramGb } from './vram.mjs';

/** The order backends are tried in. */
export const ORDER = /** @type {const} */ (['cuda', 'vulkan', 'cpu']);
/** How long the engine is given to report its backends. */
export const PROBE_TIMEOUT_MS = 15_000;
/** How long a reported list is believed. */
const PROBE_TTL_MS = 15 * 60_000;
/** The video memory a voice-codec model takes at its peak (T2T3: 11.9 GB of 12 GB). */
export const VOICE_CODEC_GB = 12;
/** The families that run the voice codec: below that much memory they do not get CUDA. */
export const VOICE_CODEC_FAMILIES = new Set(['index_tts2', 'moss_tts_nano']);

/**
 * The backends an engine's own words name, in the order they are tried; empty when it named none.
 * @param {unknown} said
 * @returns {string[]}
 */
export function parseBackends(said) {
  const line = String(said ?? '').match(/backends?\s*:\s*([^\r\n]+)/i)?.[1] ?? '';
  const named = new Set(line.toLowerCase().split(/[\s,;]+/).filter(Boolean));
  return ORDER.filter((one) => named.has(one));
}

/** The last answer of an engine, and when it was given. */
let probed = { at: 0, exe: '', value: /** @type {string[] | null} */ (null) };

/**
 * What backends this engine reports, asked at most once in a while; null when it did not answer.
 * @param {string} exe @param {{ timeoutMs?: number, force?: boolean }} [options]
 * @returns {Promise<string[] | null>}
 */
export function probeBackends(exe, { timeoutMs = PROBE_TIMEOUT_MS, force = false } = {}) {
  if (!force && probed.exe === exe && Date.now() - probed.at < PROBE_TTL_MS) return Promise.resolve(probed.value);
  return new Promise((done) => {
    execFile(exe, ['--version'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout, stderr) => {
      const value = e ? null : parseBackends(`${stdout}\n${stderr}`);
      probed = { at: Date.now(), exe, value };
      done(value);
    });
  });
}

/** The answer is forgotten: what a test needs, and what "重新探测" does. */
export function forgetBackends() {
  probed = { at: 0, exe: '', value: null };
}

/**
 * The backends this engine may be tried on, first to last: what it reports (or, when it does not answer, what its own
 * folder says), without CUDA when a voice-codec model needs more memory than the GPU has.
 * @param {{ dir: string, exe: string, backend: 'cuda' | 'vulkan' }} found
 * @param {{ needGb?: number, probe?: typeof probeBackends, vram?: typeof vramGb }} [options]
 * @returns {Promise<string[]>}
 */
export async function backendsFor(found, { needGb = 0, probe = probeBackends, vram = vramGb } = {}) {
  const reported = await probe(found.exe).catch(() => null);
  /* no answer: the engine's own files (a CUDA build beside its libs, any other the Vulkan one) */
  const available = reported && reported.length ? reported : (found.backend === 'cuda' ? ['cuda', 'vulkan', 'cpu'] : ['vulkan', 'cpu']);
  const order = ORDER.filter((one) => available.includes(one));
  if (!order.includes('cuda') || !(needGb > 0)) return order;
  const gb = await vram().catch(() => null);
  return fits(needGb, gb) ? order : order.filter((one) => one !== 'cuda');
}

/**
 * Whether a failed run is worth another backend: the engine crashed, or it blamed the GPU, its driver, or its memory.
 * A refused request (a bad prompt, a missing reference) is not — it would fail the same way everywhere.
 * @param {number | null} code @param {unknown} said
 */
export function worthFallback(code, said) {
  if (code === 0xC0000005 || code === 0xC000001D) return true;
  return /cuda|vulkan|driver|out of memory|显存|backend/i.test(String(said ?? ''));
}
