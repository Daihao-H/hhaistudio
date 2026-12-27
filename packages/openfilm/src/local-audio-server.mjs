// @ts-check
/**
 * Resident `audiocpp_server` transport for audio.cpp sound effects and music.
 *
 * Why: `local-run.mjs` runs in a fresh worker process per request, and `audiocpp_cli` then reloads the
 * 5.76 GB `ace_step` GGUF from the HDD on every song. Measured on an RTX 2060 12 GB (2026-12-27):
 *   CLI (`--task gen --family ace_step ...`) 30 s song: 13.44 s with warm page cache, 19.74 s next,
 *   40–99 s after another engine evicted the page cache.
 *   Resident `audiocpp_server` (same weights, same prompt/steps, 8 steps): 6.42–6.73 s per 30 s song.
 *
 * The server is spawned detached (outlives the worker), recorded in `<studioHome>/audiocpp-server.json`,
 * and reclaimed by later workers through `/health` + `/v1/models`. Model weights stay resident between
 * songs; Studio's GPU lease (`gpu-lease.mjs`, holder `'audiocpp-local'`) unloads them via `/v1/models/unload`
 * whenever another engine claims the card (measured 9343 MiB → 675 MiB on unload).
 *
 * Safety boundaries (single-sided, never run two GPU jobs by accident):
 * - Falls back to `audiocpp_cli` ONLY before a run is accepted by the server (server spawn/health/list/load
 *   failure) or after a completed HTTP response (non-2xx or malformed body — server task slot is finished),
 *   and NEVER when the user aborted (`signal.aborted`).
 * - An in-flight transport failure (timeout / socket drop mid-generation) does NOT fall back to CLI while the
 *   server may still be computing; it best-effort unloads and reports `fallbackOk: false`.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';

/** Families whose text-only generation request shape was measured against `/v1/tasks/run`. */
const SERVER_FAMILIES = new Set(['ace_step', 'stable_audio']);

/** Idle milliseconds inside `audiocpp_server` after which it unloads weights from VRAM itself (help: `--idle-unload-ms`). */
const SERVER_IDLE_UNLOAD_MS = 10 * 60 * 1000;
const HEALTH_TIMEOUT_MS = 2500;
const SPAWN_READY_MS = 45_000;
const LOAD_TIMEOUT_MS = 240_000;
const RUN_TIMEOUT_MS = 240_000;
/** HTTP 503 from audiocpp_server = model slot busy with another request; wait & retry, never run CLI alongside it. */
const BUSY_RETRY_MAX = 30;
const BUSY_RETRY_DELAY_MS = 2000;

/**
 * @param {string} message
 * @param {boolean} fallbackOk
 * @param {string} [cause]
 */
export class ServerRunError extends Error {
  /**
   * @param {string} message
   * @param {boolean} fallbackOk
   * @param {string} [cause]
   */
  constructor(message, fallbackOk, cause = '') {
    super(message);
    this.name = 'ServerRunError';
    this.fallbackOk = fallbackOk;
    if (cause) this.cause = cause;
  }
}

/** Default Studio home (same convention as `local-log.mjs` and `studio-home.mjs`). */
export function defaultAudioServerHome() {
  return process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
}

/**
 * The `audiocpp_server` binary sitting next to `audiocpp_cli` (empty string when either is absent).
 * @param {{ exe?: string } | null | undefined} found
 */
export function serverBinaryFor(found) {
  if (!found || !found.exe) return '';
  const dir = dirname(found.exe);
  const base = process.platform === 'win32' ? 'audiocpp_server.exe' : 'audiocpp_server';
  const at = join(dir, base);
  return existsSync(at) ? at : '';
}

/**
 * Whether this request is a plain text-only sound/music generation that we can safely send to the resident server.
 * Cover / clone / continue / style modes, reference audio (`refs`), repaint and two-pass yue2 instrumentals stay on the
 * battle-tested CLI path until their artifact mapping is separately verified.
 * @param {Record<string, any>} o @param {{ exe?: string } | null} found
 * @param {{ env?: Record<string, string | undefined> }} [opts]
 */
export function canRunOnServer(o, found, opts = {}) {
  const env = opts.env ?? process.env;
  if (env.HHAI_AUDIOCPP_SERVER === '0') return false;
  if (!o || !SERVER_FAMILIES.has(String(o.family))) return false;
  if (o.mode && o.mode !== 'generate') return false;
  if (o.route && String(o.route).trim() && String(o.route).trim() !== 'text2music') return false;
  if (o.instrumental === true) return false;
  if (o.repaint) return false;
  if (Array.isArray(o.refs) && o.refs.length > 0) return false;
  if (!String(o.prompt ?? '').trim()) return false;
  return Boolean(serverBinaryFor(found));
}

const num = (/** @type {unknown} */ v) => {
  if (v === undefined || v === null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Build the exact `/v1/models/load` and `/v1/tasks/run` bodies for a text-only run.
 * Pure — no I/O — so option mapping is unit-testable on boundary values.
 * Note from server binary: `text` is the top-level request field that populates `text_input`;
 * `options.text` / `options.text_input` / top-level `text_input` are NOT read by the server.
 * @param {Record<string, any>} o
 * @param {{ abs: string }} weight
 */
export function serverRunSpec(o, weight) {
  const abs = String(weight?.abs ?? '');
  const id = `w_${createHash('sha1').update(abs.toLowerCase()).digest('hex').slice(0, 16)}`;
  /** @type {Record<string, string | number | boolean>} */
  const options = {};
  const seconds = num(o.seconds);
  if (seconds !== null && seconds > 0) options.duration_sec = seconds;
  const steps = num(o.steps);
  if (steps !== null && steps >= 1) {
    options.num_inference_steps = o.family === 'ace_step' ? Math.min(8, Math.round(steps)) : Math.round(steps);
  }
  const seed = num(o.seed);
  if (seed !== null) options.seed = Math.trunc(seed);
  const productMode = String(o.mode ?? '').trim();
  const route = String(o.route ?? '').trim()
    || (productMode && productMode !== 'generate' ? ({ clone: 'cover', continue: 'cover', style: 'cover' })[productMode] ?? '' : '')
    || (o.family === 'ace_step' ? 'text2music' : '');
  if (route) options.route = route;
  const lyrics = String(o.lyrics ?? '').trim();
  if (lyrics) options.lyrics = lyrics;
  const style = String(o.style ?? '').trim();
  if (style) options.style = style;
  const language = String(o.language ?? '').trim();
  if (language) options.language = language;
  const guidance = num(o.guidanceScale);
  if (guidance !== null) options.guidance_scale = guidance;
  const temperature = num(o.temperature);
  if (temperature !== null) options.temperature = temperature;
  const topK = num(o.topK);
  if (topK !== null) options.top_k = Math.trunc(topK);
  const chunk = num(o.textChunkSize);
  if (chunk !== null && chunk > 0) options.text_chunk_size = Math.trunc(chunk);
  for (const [key, value] of Object.entries(o.options ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    options[key] = value;
  }
  return {
    id,
    text: String(o.prompt ?? ''),
    route,
    loadBody: { id, path: abs, family: String(o.family), task: 'gen' },
    runBody: { model: id, task: 'gen', text: String(o.prompt ?? ''), options },
  };
}

/** @param {string} homeDir */
function statePath(homeDir) {
  return join(homeDir, 'audiocpp-server.json');
}

/** @param {string} homeDir */
function readState(homeDir) {
  try {
    const raw = JSON.parse(readFileSync(statePath(homeDir), 'utf8'));
    if (raw && typeof raw === 'object' && Number.isInteger(raw.port) && raw.port > 0 && raw.port < 65536) return raw;
  } catch { /* missing or corrupt state: start fresh */ }
  return null;
}

/** @param {string} homeDir @param {Record<string, unknown>} state */
function writeState(homeDir, state) {
  try {
    mkdirSync(homeDir, { recursive: true });
    const tmp = `${statePath(homeDir)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state), 'utf8');
    renameSync(tmp, statePath(homeDir));
  } catch { /* a stale state file only costs one extra health probe next time */ }
}

/** @param {string | number | undefined} port */
function baseUrlOf(port) {
  return `http://127.0.0.1:${Number(port)}`;
}

/**
 * Fetch JSON with a timeout and an optional caller signal linked into it.
 * @param {Function} fetchImpl
 * @param {string} url
 * @param {{ method?: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, json: any, networkError: boolean }>}
 */
async function fetchJson(fetchImpl, url, opts = {}) {
  const ctrl = new AbortController();
  let timer = null;
  const caller = opts.signal;
  const onCallerAbort = () => { try { ctrl.abort(caller?.reason); } catch { ctrl.abort(); } };
  if (caller) {
    if (caller.aborted) onCallerAbort();
    else caller.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timeoutMs = opts.timeoutMs ?? 5000;
  if (timeoutMs > 0) {
    timer = setTimeout(() => { try { ctrl.abort(new Error('timeout')); } catch { ctrl.abort(); } }, timeoutMs);
    timer.unref?.();
  }
  try {
    const init = /** @type {RequestInit} */ ({
      method: opts.method ?? 'GET',
      signal: ctrl.signal,
    });
    if (opts.body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetchImpl(url, init);
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { ok: Boolean(res.ok), status: Number(res.status) || 0, json: parsed, networkError: false };
  } catch (e) {
    return { ok: false, status: 0, json: { error: { message: e instanceof Error ? e.message : String(e) } }, networkError: true };
  } finally {
    if (timer) clearTimeout(timer);
    if (caller) caller.removeEventListener('abort', onCallerAbort);
  }
}

/** Ask the OS for a free loopback port. */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/**
 * Probe whether a running `audiocpp_server` answers on `baseUrl` with a usable model-management API.
 * @param {Function} fetchImpl @param {string} baseUrl
 */
async function probeServer(fetchImpl, baseUrl) {
  const h = await fetchJson(fetchImpl, `${baseUrl}/health`, { timeoutMs: HEALTH_TIMEOUT_MS });
  if (!h.ok || h.json?.status !== 'ok') return null;
  const list = await fetchJson(fetchImpl, `${baseUrl}/v1/models`, { timeoutMs: HEALTH_TIMEOUT_MS });
  if (!list.ok || !Array.isArray(list.json?.data)) return null;
  return { health: h.json, models: list.json.data };
}

/* A timer being awaited must keep a ref, or an idle worker with no other handles can exit before it fires. */
const delay = (/** @type {number} */ ms) => new Promise((done) => { setTimeout(done, ms); });

/** Abortable wait: resolves false when the caller signal fires before ms elapses, true on normal completion. */
function sleepAbortable(/** @type {number} */ ms, /** @type {AbortSignal | undefined} */ signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { cleanup(); resolve(true); }, ms);
    const onAbort = () => { clearTimeout(timer); cleanup(); resolve(false); };
    const cleanup = () => { signal?.removeEventListener('abort', onAbort); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Is a local process id currently alive? */
function processAlive(/** @type {number} */ pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return /** @type {any} */ (e)?.code === 'EPERM'; }
}

/** Confirm the pid's executable really is `audiocpp_server` before ever killing it (PID reuse safety). */
function isAudioServerImage(/** @type {number} */ pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 4000, windowsHide: true });
      return out.trim().toLowerCase().startsWith('"audiocpp_server.exe"');
    }
    const comm = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    return comm.startsWith('audiocpp_server');
  } catch { return false; }
}

/** Kill a verified audio server process and wait until the OS has reaped it (which deterministically frees its VRAM). */
async function killAudioServer(/** @type {number} */ pid) {
  if (!isAudioServerImage(pid)) return false;
  try { process.kill(pid); } catch { return false; }
  for (let i = 0; i < 20; i++) {
    if (!processAlive(pid)) return true;
    await delay(200);
  }
  return false;
}

/** Remove stale state file (best-effort). @param {string} homeDir */
function removeState(homeDir) {
  try { rmSync(statePath(homeDir), { force: true }); } catch { /* ignore */ }
}

/** Reap a leftover recorded process before starting a replacement server (prevents orphan processes holding VRAM). */
async function reapRecordedPid(/** @type {any} */ saved) {
  const pid = Number(saved?.pid);
  if (Number.isInteger(pid) && pid > 0 && processAlive(pid)) await killAudioServer(pid);
}

/* In-process serialization of server bring-up: two concurrent calls with no healthy saved server share one spawn. */
/** @type {Map<string, Promise<{ baseUrl: string, reused: boolean }>>} */
const ensureLocks = new Map();

/**
 * Find or start a detached `audiocpp_server` that survives this worker process.
 * @param {string} serverExe @param {string} backend
 * @param {{ homeDir: string, fetchImpl: Function, spawnImpl: Function, freePortImpl: Function, say?: (line: string) => void, reapImpl?: (saved: any) => Promise<void> }} ctx
 */
function ensureServer(serverExe, backend, ctx) {
  const key = `${ctx.homeDir}\0${backend}\0${serverExe}`;
  const running = ensureLocks.get(key);
  if (running) return running;
  const task = ensureServerLocked(serverExe, backend, ctx).finally(() => {
    if (ensureLocks.get(key) === task) ensureLocks.delete(key);
  });
  ensureLocks.set(key, task);
  return task;
}

/** @param {string} serverExe @param {string} backend @param {Parameters<typeof ensureServer>[2]} ctx */
async function ensureServerLocked(serverExe, backend, ctx) {
  const saved = readState(ctx.homeDir);
  if (saved && (!saved.backend || saved.backend === backend)) {
    const found = await probeServer(ctx.fetchImpl, baseUrlOf(saved.port));
    if (found && String(found.health.backend || backend) === backend) {
      return { baseUrl: baseUrlOf(saved.port), reused: true };
    }
  }
  /* Stale state points at a server that did not answer (or wrong backend). Reap that leftover process BEFORE
     spawning a new one so a crashed port / changed homeDir never strands an old GPU process. */
  const reap = ctx.reapImpl ?? reapRecordedPid;
  await reap(saved);
  removeState(ctx.homeDir);

  const port = /** @type {number} */ (await ctx.freePortImpl());
  const baseUrl = baseUrlOf(port);
  const serverArgs = [
    '--ui', '--ui-management', '--host', '127.0.0.1', '--port', String(port),
    '--backend', backend, '--max-loaded-models', '1',
    '--idle-unload-ms', String(SERVER_IDLE_UNLOAD_MS), '--busy-timeout-ms', '300000',
  ];
  /** @type {any} */
  let child;
  try {
    child = ctx.spawnImpl(serverExe, serverArgs, {
      cwd: dirname(serverExe), detached: true, windowsHide: true, stdio: 'ignore',
    });
  } catch (e) {
    throw new ServerRunError(`audiocpp_server 启动失败：${e instanceof Error ? e.message : String(e)}`, true);
  }
  if (typeof child?.on === 'function') child.on('error', () => {});
  child?.unref?.();
  const t0 = Date.now();
  while (Date.now() - t0 < SPAWN_READY_MS) {
    if (child && typeof child.exitCode === 'number' && child.exitCode !== null) {
      throw new ServerRunError(`audiocpp_server 启动即退出（exit ${child.exitCode}）`, true);
    }
    const found = await probeServer(ctx.fetchImpl, baseUrl);
    if (found) {
      writeState(ctx.homeDir, { port, pid: child?.pid ?? 0, backend, startedAt: Date.now() });
      return { baseUrl, reused: false };
    }
    await delay(300);
  }
  throw new ServerRunError(`audiocpp_server 在 ${Math.round(SPAWN_READY_MS / 1000)} 秒内没有就绪`, true);
}

/**
 * Unload all resident model weights from a previously started `audiocpp_server` without killing its process.
 * Used by Studio's GPU lease (`unloadAudiocppLocal`). Never throws.
 * Invariant: returns `released: true` ONLY when the server confirmed weights unloaded OR the recorded server
 * process is confirmed dead/exited (or never existed). A live-but-unresponsive server is NEVER reported released.
 * @param {{ homeDir?: string, fetchImpl?: Function, deps?: { processAliveImpl?: (pid: number) => boolean, isImageImpl?: (pid: number) => boolean, killImpl?: (pid: number) => Promise<boolean> } }} [opts]
 */
export async function unloadLocalAudioModels(opts = {}) {
  const homeDir = opts.homeDir ?? defaultAudioServerHome();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const isAlive = opts.deps?.processAliveImpl ?? processAlive;
  const isImage = opts.deps?.isImageImpl ?? isAudioServerImage;
  const doKill = opts.deps?.killImpl ?? killAudioServer;
  try {
    const saved = readState(homeDir);
    if (!saved) return { released: true, reason: 'not-running' };
    const pid = Number(saved.pid);
    const baseUrl = baseUrlOf(saved.port);
    const found = await probeServer(fetchImpl, baseUrl);
    if (found) {
      let allOk = true;
      for (const m of found.models) {
        if (!m || m.loaded !== true || typeof m.id !== 'string') continue;
        const r = await fetchJson(fetchImpl, `${baseUrl}/v1/models/unload`, {
          method: 'POST', body: { id: m.id }, timeoutMs: 60_000,
        });
        if (!r.ok && r.json?.loaded !== false) allOk = false;
      }
      if (allOk) return { released: true };
      /* HTTP refused unload (e.g. stuck slot): if we own a verifiable audio server process, last-resort kill frees VRAM. */
      if (Number.isInteger(pid) && pid > 0 && isAlive(pid) && isImage(pid)) {
        const killed = await doKill(pid);
        if (killed || !isAlive(pid)) { removeState(homeDir); return { released: true, reason: 'killed-after-refuse' }; }
      }
      return { released: false, reason: 'unload-refused' };
    }
    /* Server did not answer /health + /v1/models: only safe to hand over GPU if its process is actually gone. */
    if (Number.isInteger(pid) && pid > 0 && isAlive(pid)) {
      if (isImage(pid)) {
        const killed = await doKill(pid);
        if (killed || !isAlive(pid)) { removeState(homeDir); return { released: true, reason: 'unresponsive-killed' }; }
      }
      return { released: false, reason: 'server-unresponsive' };
    }
    removeState(homeDir);
    return { released: true, reason: 'process-exited' };
  } catch (e) {
    return { released: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * POST a server endpoint and, on HTTP 503 (model slot busy with another job), wait and retry.
 * Returns the last response when retries are exhausted — caller decides fallbackOk by status.
 * @param {Function} fetchImpl @param {string} url @param {Record<string, any>} body
 * @param {{ signal?: AbortSignal, timeoutMs: number, say: (line: string) => void, maxBusyRetries?: number, busyDelayMs?: number }} opts
 */
async function fetchWithBusyRetry(fetchImpl, url, body, opts) {
  const max = opts.maxBusyRetries ?? BUSY_RETRY_MAX;
  const waitMs = opts.busyDelayMs ?? BUSY_RETRY_DELAY_MS;
  let attempt = 0;
  let res = await fetchJson(fetchImpl, url, { method: 'POST', body, timeoutMs: opts.timeoutMs, signal: opts.signal });
  while (res.status === 503 && attempt < max) {
    attempt += 1;
    if (opts.signal?.aborted) return res;
    opts.say(`audiocpp server 正忙（HTTP 503），等待槽位…（第 ${attempt}/${max} 次）`);
    const finished = await sleepAbortable(waitMs, opts.signal);
    if (!finished) return res;
    res = await fetchJson(fetchImpl, url, { method: 'POST', body, timeoutMs: opts.timeoutMs, signal: opts.signal });
  }
  return res;
}

/**
 * Generate one sound/music file through the resident `audiocpp_server` and write a PCM16 WAV to `o.out`.
 * Throws `ServerRunError` — inspect `.fallbackOk` and `o.signal.aborted` before falling back to CLI.
 * @param {Record<string, any>} o
 * @param {{ found: { exe: string }, weight: { abs: string }, backend: string, homeDir?: string, deps?: Partial<{ spawnImpl: Function, fetchImpl: Function, freePortImpl: Function, reapImpl: (saved: any) => Promise<void>, busyRetryMax: number, busyDelayMs: number }> }} ctx
 */
export async function runViaAudiocppServer(o, ctx) {
  const homeDir = ctx.homeDir ?? defaultAudioServerHome();
  const fetchImpl = ctx.deps?.fetchImpl ?? globalThis.fetch;
  const spawnImpl = ctx.deps?.spawnImpl ?? spawn;
  const freePortImpl = ctx.deps?.freePortImpl ?? freePort;
  const serverExe = serverBinaryFor(ctx.found);
  if (!serverExe) throw new ServerRunError('audiocpp_server 不在引擎目录里', true);
  const spec = serverRunSpec(o, ctx.weight);
  const say = typeof o.say === 'function' ? o.say : () => {};
  const signal = o.signal;

  if (signal?.aborted) throw new ServerRunError('这次生成被停掉了。', false);
  const { baseUrl } = await ensureServer(serverExe, ctx.backend, {
    homeDir, fetchImpl, spawnImpl, freePortImpl, say,
    ...(ctx.deps?.reapImpl ? { reapImpl: ctx.deps.reapImpl } : {}),
  });

  /* Make sure this exact weight file is the resident model. With `--max-loaded-models 1` the server itself
     evicts a different least-recently-used model before loading this one. */
  const list = await fetchJson(fetchImpl, `${baseUrl}/v1/models`, { timeoutMs: 10_000, signal });
  if (list.networkError) {
    if (signal?.aborted) throw new ServerRunError('这次生成被停掉了。', false);
    throw new ServerRunError('连不上常驻音频服务（模型列表读取失败），回退单进程模式', true);
  }
  const entry = Array.isArray(list.json?.data) ? list.json.data.find((/** @type {any} */ m) => m && m.id === spec.id) : null;
  const already = Boolean(entry && entry.loaded === true
    && (!entry.path || String(entry.path).toLowerCase() === String(ctx.weight.abs).toLowerCase()));
  if (!already) {
    say(`audiocpp server: 加载常驻模型 ${o.family}（${ctx.weight.abs}）`);
    const load = await fetchWithBusyRetry(fetchImpl, `${baseUrl}/v1/models/load`, spec.loadBody, {
      timeoutMs: LOAD_TIMEOUT_MS, signal, say,
      maxBusyRetries: ctx.deps?.busyRetryMax, busyDelayMs: ctx.deps?.busyDelayMs,
    });
    if (load.networkError) {
      if (signal?.aborted) throw new ServerRunError('这次生成被停掉了。', false);
      /* Load might still be running on server; never start a second GPU loader concurrently. */
      throw new ServerRunError(`常驻模型加载连接中断：${String(load.json?.error?.message ?? '未知')}`, false);
    }
    if (!load.ok) {
      /* 503 = server still busy with another job: never fall back to CLI alongside an active GPU task. */
      throw new ServerRunError(`常驻模型加载失败（HTTP ${load.status}）：${String(load.json?.error?.message ?? '')}`.trim(), load.status !== 503);
    }
  }

  /* Request accepted by server: once fetch resolves with an HTTP response, the non-streaming endpoint has finished
     its slot. Before that, a network failure leaves the task possibly running on the GPU → do NOT spawn CLI alongside. */
  say(`audiocpp server: ${o.family} 常驻生成中`);
  const run = await fetchWithBusyRetry(fetchImpl, `${baseUrl}/v1/tasks/run`, spec.runBody, {
    timeoutMs: RUN_TIMEOUT_MS, signal, say,
    maxBusyRetries: ctx.deps?.busyRetryMax, busyDelayMs: ctx.deps?.busyDelayMs,
  });
  if (run.networkError) {
    if (signal?.aborted) {
      void fetchJson(fetchImpl, `${baseUrl}/v1/models/unload`, { method: 'POST', body: { id: spec.id }, timeoutMs: 15_000 });
      throw new ServerRunError('这次生成被停掉了。', false);
    }
    void fetchJson(fetchImpl, `${baseUrl}/v1/models/unload`, { method: 'POST', body: { id: spec.id }, timeoutMs: 15_000 });
    throw new ServerRunError(`常驻生成请求中断（未确认服务端已结束，不回退并发重跑）：${String(run.json?.error?.message ?? '')}`, false);
  }
  if (!run.ok) {
    throw new ServerRunError(`常驻生成失败（HTTP ${run.status}）：${String(run.json?.error?.message ?? '无错误说明')}`, run.status !== 503);
  }
  const b64 = typeof run.json?.audio === 'string' ? run.json.audio : '';
  const buf = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
  const isWav = buf.length > 1000
    && buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WAVE';
  if (!isWav) {
    throw new ServerRunError('常驻生成返回的不是有效 WAV（服务端槽位已结束，可安全回退）', true);
  }
  mkdirSync(dirname(o.out), { recursive: true });
  const tmpOut = `${o.out}.srv-${process.pid}.part`;
  try {
    writeFileSync(tmpOut, buf);
    rmSync(o.out, { force: true });
    renameSync(tmpOut, o.out);
  } finally {
    rmSync(tmpOut, { force: true });
  }
  return { path: o.out, bytes: buf.length, route: spec.route, backend: ctx.backend, via: 'server' };
}
