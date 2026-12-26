// @ts-check
/**
 * Windows Job Object 引擎守护（跨 Studio 重启保活，主进程退出/硬杀仍全清，不残留显存）：
 * - 常驻守护器 `hhai-job-guard.exe` 用系统自带 .NET Framework `csc.exe` 现场编译一次并缓存到 `<home>/runtime/job-guard-v1/`（避开 asar 里不能直接跑 exe 的问题）。
 * - 守护器监听主进程 PID（桌面版由 `main.mjs` 传 `OPENFILM_MAIN_PID`；独立 CLI 退回 Studio 自身 PID），Job 开启 `KILL_ON_JOB_CLOSE`。
 * - 引擎 spawn 后调用 `assignToEngineJob(child)`：异步、绝不阻塞引擎启动，失败自动退回原有 taskkill 清理逻辑。
 * - 环境变量 `HHAI_JOB_GUARD=0` 可整体关闭；`node --test` 测试进程默认关闭（避免测试临时 home 下的守护器 exe/log 占住导致目录删不掉），专门测 Job Guard 时显式设 `HHAI_JOB_GUARD=1`。
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GUARD_VERSION = '1';
/** @type {Map<string, Promise<{ ok: boolean, pipe?: string, pipePath?: string, reason?: string }>>} */
const ensuring = new Map();

/** Job Guard 是否可用（Windows 且未被环境变量关闭）。 */
export function jobGuardEnabled() {
  if (process.platform !== 'win32' || process.env.HHAI_JOB_GUARD === '0') return false;
  if (process.env.NODE_TEST_CONTEXT && process.env.HHAI_JOB_GUARD !== '1') return false;
  return true;
}

/** 计算守护器缓存路径与命名管道名（按 ownerPid 隔离，多个 HHAIStudio 实例互不抢管）。 @param {{ homeDir?: string, ownerPid?: number }} [opts] */
export function jobGuardPaths(opts = {}) {
  const homeDir = resolve(opts.homeDir || process.env.OPENFILM_HOME || process.env.HHAI_HOME || join(homedir(), '.hhai-studio'));
  const ownerPid = Number(opts.ownerPid || process.env.OPENFILM_MAIN_PID || process.ppid || process.pid);
  const pipe = `hhai-job-guard-engines-${ownerPid}`;
  const dir = join(homeDir, 'runtime', `job-guard-v${GUARD_VERSION}`);
  return {
    homeDir, ownerPid, pipe, pipePath: `\\\\.\\pipe\\${pipe}`, dir,
    exe: join(dir, 'hhai-job-guard.exe'),
    src: join(dir, 'job-guard.cs'),
    log: join(dir, 'guard.log'),
  };
}

/** 找系统自带 csc.exe（Windows 10/11 自带 .NET Framework 4.x，不需要装 Visual Studio / node-gyp）。 @param {string} [windir] */
export function findCscPath(windir = process.env.windir || 'C:\\Windows') {
  const candidates = [
    join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

/** 通过命名管道给守护器发一行命令并等回一行（超时自动放弃，绝不挂起引擎启动）。 @param {string} pipePath @param {string} line @param {number} [timeoutMs] */
export function sendPipeLine(pipePath, line, timeoutMs = 1500) {
  return new Promise((resolvePromise) => {
    let settled = false;
    /** @param {any} result */
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* 已关 */ }
      resolvePromise(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);
    let text = '';
    const sock = createConnection({ path: pipePath });
    sock.setEncoding('utf8');
    sock.on('connect', () => { sock.write(`${line}\n`); });
    sock.on('data', (chunk) => {
      text += chunk;
      if (text.includes('\n')) finish({ ok: text.trim() === 'ok', reply: text.trim() });
    });
    sock.on('error', (err) => finish({ ok: false, reason: err?.message || 'pipe-error' }));
    sock.on('end', () => { if (!settled) finish({ ok: text.trim() === 'ok', reply: text.trim() }); });
  });
}

/** 编译守护器 exe（已编译且版本一致则直接复用）。 @param {string} src @param {string} exe @param {string} cscPath */
async function compileGuard(src, exe, cscPath) {
  const marker = `${exe}.v${GUARD_VERSION}`;
  if (existsSync(exe) && existsSync(marker)) return;
  mkdirSync(resolve(exe, '..'), { recursive: true });
  const tmpExe = `${exe}.${process.pid}.tmp.exe`;
  await execFileAsync(cscPath, ['/nologo', '/target:winexe', '/optimize+', `/out:${tmpExe}`, src], { windowsHide: true, timeout: 30_000 });
  try {
    renameSync(tmpExe, exe);
  } catch {
    /* 旧 exe 正被占用：旧 exe 已可用则不强换 */
    if (!existsSync(exe)) throw new Error('job-guard exe 改名失败');
  }
  writeFileSync(marker, `${Date.now()}\n`);
}

/** 确保主进程对应的 Job 守护器已启动并响应 noop。 @param {{ homeDir?: string, ownerPid?: number }} [opts] @returns {Promise<{ ok: boolean, pipe?: string, pipePath?: string, reason?: string }>} */
export function ensureEngineJobGuard(opts = {}) {
  const paths = jobGuardPaths(opts);
  if (!jobGuardEnabled()) return Promise.resolve({ ok: false, reason: 'disabled' });
  const existing = ensuring.get(paths.pipePath);
  if (existing) return existing;
  /** @type {Promise<{ ok: boolean, pipe?: string, pipePath?: string, reason?: string }>} */
  const work = (async () => {
    try {
      const csSourcePath = fileURLToPath(new URL('./job-guard.cs', import.meta.url));
      if (!existsSync(csSourcePath)) return { ok: false, reason: 'source-missing' };
      const csc = findCscPath();
      if (!csc) return { ok: false, reason: 'csc-missing' };
      mkdirSync(paths.dir, { recursive: true });
      writeFileSync(paths.src, readFileSync(csSourcePath, 'utf8'));
      await compileGuard(paths.src, paths.exe, csc);

      // 先看旧守护器（同 ownerPid）是否已在跑
      const noop = await sendPipeLine(paths.pipePath, 'noop', 600);
      if (!noop.ok) {
        const outFd = openSync(paths.log, 'a');
        try {
          const child = spawn(paths.exe, ['--owner', String(paths.ownerPid), '--pipe', paths.pipe], {
            detached: true, stdio: ['ignore', outFd, outFd], windowsHide: true,
          });
          child.on('error', () => {});
          child.unref();
        } finally {
          closeSync(outFd);
        }
      }
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        const r = await sendPipeLine(paths.pipePath, 'noop', 600);
        if (r.ok) return { ok: true, pipe: paths.pipe, pipePath: paths.pipePath };
        await new Promise((done) => setTimeout(done, 120));
      }
      return { ok: false, reason: 'pipe-timeout' };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  })();
  ensuring.set(paths.pipePath, work);
  // 失败允许下一次重试（例如杀毒短暂拦截 csc.exe）
  void work.then((r) => { if (!r.ok) ensuring.delete(paths.pipePath); });
  return work;
}

/** 把一个真实引擎子进程纳管进 Job：失败只返回 `{ ok: false }`，绝不抛错影响任务。 @param {any} target @param {{ homeDir?: string, ownerPid?: number }} [opts] */
export async function assignToEngineJob(target, opts = {}) {
  if (!jobGuardEnabled()) return { ok: false, skipped: true };
  let pid = 0;
  if (typeof target === 'number') {
    pid = target;
  } else if (target && typeof target === 'object') {
    // 单测里的 mock child（EventEmitter + pid + kill）没有 spawnfile，跳过真实系统调用
    if (typeof target.spawnfile !== 'string' && !Array.isArray(target.spawnargs)) return { ok: false, skipped: true };
    pid = Number(target.pid);
  }
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, skipped: true };
  const ensured = await ensureEngineJobGuard(opts);
  if (!ensured.ok || !ensured.pipePath) return { ok: false, reason: ensured.reason };
  return sendPipeLine(ensured.pipePath, `assign ${pid}`, 2000);
}
