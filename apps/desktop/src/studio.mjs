/**
 * Runs Studio for the window (src/studio-process.mjs, in a utility process) and keeps it running.
 *
 * One Studio per machine: when `openfilm open` already started one, it is asked to stop (`POST /api/quit`, after it
 * has written its history) and the app's takes its place, on the same port, so the address agents and bookmarks
 * know keeps working. When the port is held by something else, Studio takes any free one.
 *
 * Asked to stop only once nothing is being exported or made (`whenIdle`): either cut off is lost. While one runs, that
 * Studio says no; the window does not wait for it (an export can take many minutes) but starts its own on another
 * port, and the other one is asked again every few seconds until it has stopped. Its pages lose their Studio then;
 * the window, agents' `openfilm` commands and run.json are the app's from the start.
 */
import { utilityProcess } from 'electron';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requestPrompt } from './prompt-bridge.mjs';
import { createStopController } from './studio-restart.mjs';

const ENTRY = fileURLToPath(new URL('./studio-process.mjs', import.meta.url));
const QUIT_WAIT_MS = 10_000;
const START_WAIT_MS = 90_000;
const EXPORT_RETRY_MS = 5_000;

/** Credentials cross only the private utility-process channel, never Studio's HTTP API or renderer IPC. */
function readAccount(child, { fresh = false } = {}) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const finish = (error, account) => {
      clearTimeout(timer);
      child.removeListener('message', receive);
      child.removeListener('exit', exited);
      if (error) reject(error); else resolve(account);
    };
    const receive = (message) => {
      if (message?.type === 'account' && message.id === id) finish(message.error ? new Error(message.error) : null, message.account);
    };
    const exited = () => finish(new Error('Studio stopped while reading the HHAIStudio account.'));
    const timer = setTimeout(() => finish(new Error('Studio did not answer about the HHAIStudio account.')), 8000);
    child.on('message', receive);
    child.once('exit', exited);
    child.postMessage({ type: 'account:read', id, fresh });
  });
}

export { createRpcClient } from './studio-rpc.mjs';
import { createRpcClient } from './studio-rpc.mjs';

/** The Studio `openfilm open` started, if it answers. */
async function advertised(home) {
  let run;
  try { run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')); } catch { return null; }
  try {
    const health = await (await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(1500) })).json();
    return health.product === 'openfilm-studio' ? run : null;
  } catch { return null; }
}

/** Ask a Studio to stop once it is idle: 'exporting' when it says not now, else 'asked'. */
async function askToQuit(run) {
  const res = await fetch(`${run.origin}/api/quit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ whenIdle: true }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  return res?.status === 409 ? 'exporting' : 'asked';
}

/** Ask the machine's other Studio to stop, and wait until it has; while it exports, ask again later and go on. */
async function takeOver(home, log) {
  const run = await advertised(home);
  if (!run) return;
  if (await askToQuit(run) === 'exporting') {
    log(`the Studio at ${run.origin} is exporting: it is asked to stop once that is done; this one takes another port\n`);
    const again = () => setTimeout(async () => { if (await askToQuit(run) === 'exporting') again(); }, EXPORT_RETRY_MS);
    again();
    return;
  }
  const deadline = Date.now() + QUIT_WAIT_MS;
  while (Date.now() < deadline) {
    try { await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(500) }); } catch { return; }
    await new Promise((done) => setTimeout(done, 150));
  }
}

/**
 * @param {{ home: string, port: number, env: Record<string, string>, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onAsk?: AskHandler,
 *           onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 * @returns {Promise<{ origin: string, filmOrigin: string, key: string, child: Electron.UtilityProcess, readAccount: (options?: { fresh?: boolean }) => Promise<any>, prompt: (op: 'state' | 'install' | 'stop', opts?: { timeoutMs?: number }) => Promise<any>, rpc: (method: string, params?: any, opts?: { timeoutMs?: number }) => Promise<any> }>}
 */
function fork({ port, env, onOpen, onBrowser, onAsk, onRelease, log }) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(ENTRY, [], {
      serviceName: 'HHAIStudio Studio',
      /* 本版没有自动更新：Studio 不问 npm 要新版的 openfilm，窗口里也永远不出现上游的更新提醒
         （CLI 包装同样设这个变量，见 openfilm-command.mjs） */
      env: { ...env, OPENFILM_STUDIO_PORT: String(port), OPENFILM_NO_UPDATE_CHECK: '1' },
      stdio: 'pipe',
    });
    const rpcClient = createRpcClient(child);
    child.stdout?.on('data', (d) => log(String(d)));
    child.stderr?.on('data', (d) => log(String(d)));
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      /* 超时要杀整棵进程树（只 kill 父进程会留下占着端口的引擎/子进程），并置 settled 防止后续 exit/message 污染状态 */
      try {
        if (process.platform === 'win32' && child.pid) execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
        else child.kill();
      } catch { try { child.kill(); } catch { /* already dead */ } }
      log(`Studio child did not report ready within ${START_WAIT_MS / 1000}s; killed process tree (pid ${child.pid})\n`);
      reject(new Error(`Studio did not start in time (${START_WAIT_MS / 1000}s)`));
    }, START_WAIT_MS);
    child.on('message', (message) => {
      if (message?.type === 'ready' && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ origin: message.origin, filmOrigin: message.filmOrigin, key: message.key, child, readAccount: (options) => readAccount(child, options), prompt: (op, opts) => requestPrompt(child, op, opts), rpc: (method, params, opts) => rpcClient.call(method, params, opts) });
      } else if (message?.type === 'failed' && !settled) {
        settled = true;
        clearTimeout(timer);
        reject(Object.assign(new Error(message.message), { code: message.code }));
      } else if (settled) return;
      else if (message?.type === 'open') onOpen(message.url);
      else if (message?.type === 'browser' || message?.type === 'ffmpeg') onBrowser(message);
      else if (message?.type === 'ask' || message?.type === 'ask-cancel') onAsk?.(message, (answer) => child.postMessage(answer));
      /* a folder about to be renamed: what the app runs in it stops first (studio-process.mjs release) */
      else if (message?.type === 'release') {
        void Promise.resolve(onRelease?.(String(message.folder ?? ''))).catch(() => {}).then(() => child.postMessage({ type: 'released', id: message.id }));
      }
    });
    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Studio stopped as it started (${code})`));
    });
  });
}

/**
 * A question Studio asks the person's agent (`{ type: 'ask', id, text }`, or `{ type: 'ask-cancel', id }` to stop
 * it), and how its answer goes back: `{ type: 'answer', id, text }` or `{ type: 'answer', id, error, code? }`.
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} WritingModel
 * @typedef {{ mimeType: string, data: string }} WritingImage
 * @typedef {(message: { type: 'ask' | 'ask-cancel', id: string, text?: string, model?: WritingModel, images?: WritingImage[] }, reply: (answer: Record<string, unknown>) => void) => void} AskHandler
 */

/**
 * Start the window's Studio. `onExit` hears when it stops after it had started (a crash): `restart()` starts it again.
 * `onAsk` answers Studio's questions for the person's agent (studio-process.mjs askAgent). `onRelease` stops what the
 * app runs in a project folder about to be renamed (studio-process.mjs release).
 * @param {{ home: string, port: number, env: Record<string, string>, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onExit: (code: number) => void,
 *           onAsk?: AskHandler, onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 */
export async function startWindowStudio(options) {
  await takeOver(options.home, options.log);
  let studio;
  try {
    studio = await fork(options);
  } catch (e) {
    if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
    options.log(`port ${options.port} is taken; Studio takes another\n`);
    studio = await fork({ ...options, port: 0 });
  }
  const stopControl = createStopController({
    child: studio.child,
    quitWaitMs: QUIT_WAIT_MS,
    killTree: (proc, forRestart) => {
      /* 真退出整树收掉；重启只杀卡住的 Studio 本体（不带 /T），避免树杀连同重启后要保活的常驻引擎一起带走 */
      if (process.platform === 'win32' && proc.pid != null) execFileSync('taskkill', ['/pid', String(proc.pid), ...(forRestart ? [] : ['/T']), '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      else proc.kill();
    },
  });
  studio.child.once('exit', (code) => { if (!stopControl.isQuitting()) options.onExit(code); });
  return {
    ...studio,
    /** Stop Studio for good (app quit): it writes its history first and is not started again. */
    quit() {
      return stopControl.stop(false);
    },
    /** Stop Studio so `onExit` starts it again with the updated environment and reloads its pages. */
    restart() {
      return stopControl.stop(true);
    },
  };
}
