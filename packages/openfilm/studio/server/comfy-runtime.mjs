/**
 * ComfyUI 运行时（python_embeded + ComfyUI）在本机的那一份副本。
 *
 * 为什么要有它：库根在共享盘上时，启动 ComfyUI 读的是 SMB —— 7 GB 里几千个 .py/.pyd/.dll，每个小文件的往返
 * 都要几十毫秒。本机实测（2026-12-24，RTX 2060 / Z: 为 \\Andaserver1 共享）：spawn 到 8188 应答 **165 s**，其中
 * 约 54 s 是 import torch、其余 110 s 是 custom_nodes 逐个 import（日志里有单个节点 8.5 s 的记录）。同一份文件
 * 放本机盘上读，这一段是纯磁盘顺序读，与网络往返无关。
 *
 * 做法照 ACE Music 的可搬运行时（ace-music.mjs 的 prepareAceRuntime）：**不阻塞启动**。
 *   - 第一次：找不到本机副本，照旧从共享盘起 ComfyUI，同时在后台 robocopy 一份到本机盘；
 *   - 拷完写戳（源路径 + 文件数 + 字节数）；
 *   - 下次启动：戳对得上就用本机副本，共享盘只当模型的来源（权重仍旧走 extra-model-paths，不拷）。
 * 拷不了（没有够大的本机盘、非 Windows、人用 HHAI_COMFY_LOCAL=0 关掉）时，永远退回共享盘那一份：只是慢，不会坏。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { volumeOf, isNetworkDrive } from './weight-cache.mjs';

/** 记在副本根上的戳：源是谁、什么时候拷完、拷了多少。 */
const MARK = '.hhai-runtime.json';
/** 7.04 GB 实测（python_embeded 6.01 + ComfyUI 1.03），留 2 GB 余量给复制过程中的临时开销。 */
const NEED_BYTES = 9 * 1024 ** 3;
/** 戳读得太勤没有意义：这个目录每次状态查询都会被问到。 */
const LOOK_TTL_MS = 30_000;

/**
 * 本机副本里 torch 的「CUDA 代数」。MX 那份 ComfyUI 运行时自带的是 `torch 2.9.1+cu130`，而 CUDA 13 要求 NVIDIA 驱动 ≥ 580
 * （NVIDIA CUDA 13.0 Release Notes, Table 2：13.x ≥ 580，12.x ≥ 525）。驱动 525–579 的机器（例如 RTX 3060 + 576.52）
 * 用它只能掉到 CPU，生图就是「ComfyUI 180 秒没回应」。所以本机副本拷完后再叠一份 `<MX>\runtime\torch-cu128`（同版本、
 * cu128 编译）覆盖 site-packages 里的 torch/torchvision/torchaudio —— 共享盘那份原样不动（还有机器直接从那儿起）。
 */
export const TORCH_TAG = 'cu128';

/** MX 里那份 cu128 torch 池（`<runtime>\torch-cu128`），没有就返回空串。 @param {string} shared @returns {string} */
export function torchPool(shared) {
  const at = join(dirname(shared), 'torch-cu128');
  return existsSync(join(at, 'torch', '__init__.py')) ? at : '';
}

/** 人明确关掉本机副本时（排查、或本机盘要留给别的东西）。 */
const off = () => process.env.HHAI_COMFY_LOCAL === '0';

/** 已经问过的答案记一会儿，免得每次状态查询都读一遍戳。 */
/** @type {{ key: string, at: number, value: string } | null} */
let looked = null;

/** Free bytes on the volume that holds `at`, 0 when it cannot be asked. @param {string} at */
function freeBytes(at) {
  try {
    const s = statfsSync(at);
    return Number(s.bavail) * Number(s.bsize);
  } catch { return 0; }
}

/**
 * 本机放得下运行时的盘，空间大的排前面：C 盘常常只剩几个 GB，运行时不该抢系统盘。
 * @returns {string[]}
 */
function localRoots() {
  /** @type {{ at: string, free: number }[]} */
  const list = [];
  for (const letter of ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']) {
    const at = `${letter}:\\`;
    if (!existsSync(at)) continue;
    if (isNetworkDrive(at)) continue;
    const free = freeBytes(at);
    if (free >= NEED_BYTES) list.push({ at, free });
  }
  return list.sort((a, b) => b.free - a.free).map((one) => one.at);
}

/** The copy of `shared` that already sits on this computer, or '' when it is not (or no longer) there. @param {string} shared */
export function copiedRuntime(shared) {
  const key = shared.toLowerCase();
  if (looked && looked.key === key && Date.now() - looked.at < LOOK_TTL_MS) return looked.value;
  let found = '';
  /** 总仓里有 cu128 池时，老副本（cu130）不算数：它在这台机器上可能根本用不了显卡。 */
  const want = torchPool(shared) ? TORCH_TAG : '';
  for (const root of localRoots()) {
    /* 本机副本一律放在任意盘的 HHAIStudio\runtime\comfyui 下，和同级的 weight-cache 一个习惯 */
    const at = join(root, 'HHAIStudio', 'runtime', 'comfyui');
    try {
      const mark = JSON.parse(readFileSync(join(at, MARK), 'utf8'));
      if (String(mark.source ?? '').toLowerCase() !== key) continue;
      if (want && mark.torch !== want) continue;
      if (!existsSync(join(at, 'python_embeded', 'python.exe')) || !existsSync(join(at, 'ComfyUI', 'main.py'))) continue;
      found = at;
      break;
    } catch { /* 没有戳：那份不算数 */ }
  }
  looked = { key, at: Date.now(), value: found };
  return found;
}

/**
 * 把总仓里的 cu128 torch 叠到本机副本的 site-packages 上（robocopy /MIR：连 cu130 独有的 DLL 一起清掉，
 * 免得两份 torch 的 DLL 混在一起 import 就 WinError 126）。没有池就什么都不做。
 * @param {string} shared @param {string} at @param {(line: string) => void} log
 * @returns {Promise<boolean>} 叠上了没有
 */
async function overlayTorch(shared, at, log) {
  const pool = torchPool(shared);
  if (!pool) return true;
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(pool, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name); } catch { return false; }
  if (!names.includes('torch')) return true;
  const sp = join(at, 'python_embeded', 'Lib', 'site-packages');
  log(`[comfy-runtime] 叠 cu128 torch：${pool} -> ${sp}`);
  /* 一个个串着跑：并行 robocopy 写同一个 site-packages 会互相抢文件 */
  for (const name of names) {
    const ok = await new Promise((done) => {
      const child = spawn('robocopy', [join(pool, name), join(sp, name), '/MIR', '/MT:8', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
      child.on('error', () => done(false));
      child.on('exit', (code) => done(code !== null && code <= 7));
    });
    if (!ok) {
      log(`[comfy-runtime] 叠 ${name} 没做成，这份副本先不用`);
      return false;
    }
  }
  return true;
}

/** The copy being made right now, so that a second ask joins it instead of starting another one. */
/** @type {Promise<string> | null} */
let copying = null;

/**
 * 把共享盘上的运行时复制到本机盘，拷完写戳。**不阻塞调用方**：返回的是这次的 promise，
 * 失败也只是没有本机副本（下次启动照旧从共享盘起）。
 * @param {string} shared @param {(line: string) => void} [log]
 * @returns {Promise<string>} the local folder, or '' when it could not be made
 */
export function copyRuntimeInBackground(shared, log = () => {}) {
  if (copying) return copying;
  if (off() || process.platform !== 'win32') return Promise.resolve('');
  const roots = localRoots();
  if (!roots.length) {
    log(`[comfy-runtime] 本机没有装得下运行时的盘（需要 ${Math.round(NEED_BYTES / 1024 ** 3)} GB 空闲），继续用共享盘`);
    return Promise.resolve('');
  }
  const at = join(roots[0], 'HHAIStudio', 'runtime', 'comfyui');
  log(`[comfy-runtime] 开始把运行时复制到本机：${shared} -> ${at}`);
  copying = new Promise((resolve) => {
    let said = 0;
    /* robocopy 是 Windows 自带的：/MT 多线程、/NFL /NDL 少刷屏；退出码 0-7 都算成功（1 = 有文件被复制） */
    const child = spawn('robocopy', [shared, at, '/E', '/MT:8', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1'], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', () => { said += 1; if (said % 40 === 0) log(`[comfy-runtime] 复制中… ${said} 行`); });
    child.stderr.on('data', () => {});
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; copying = null; resolve(value); };
    child.on('error', (e) => {
      log(`[comfy-runtime] 复制没有做成：${e instanceof Error ? e.message : String(e)}`);
      finish('');
    });
    child.on('exit', async (code) => {
      copying = null;
      if (code === null || code > 7) {
        log(`[comfy-runtime] 复制没有做成（robocopy exit ${code}），继续用共享盘`);
        finish('');
        return;
      }
      if (!existsSync(join(at, 'python_embeded', 'python.exe'))) {
        log('[comfy-runtime] 复制完但 python.exe 不在，忽略这份副本');
        finish('');
        return;
      }
      let overlaid = false;
      try {
        /* 拷完再叠 cu128：这台机器驱动不到 580 时，共享盘那份 cu130 用不了显卡（见 TORCH_TAG） */
        overlaid = await overlayTorch(shared, at, log);
      } catch (e) {
        log(`[comfy-runtime] 显卡库适配失败：${e instanceof Error ? e.message : String(e)}`);
        finish('');
        return;
      }
      try {
        mkdirSync(at, { recursive: true });
        writeFileSync(join(at, MARK), JSON.stringify({
          source: shared,
          at: new Date().toISOString(),
          torch: overlaid && torchPool(shared) ? TORCH_TAG : '',
        }, null, 2), 'utf8');
      } catch { /* 戳写不下去也不致命：只是下次会再拷一遍 */ }
      looked = null;
      if (!overlaid) {
        finish('');
        return;
      }
      log(`[comfy-runtime] 本机副本就绪：${at}（下次启动 ComfyUI 用它）`);
      finish(at);
    });
  });
  return copying;
}

/**
 * 该用哪一份运行时：本机有就对得上就用本机，没有就在后台拷一份，这次仍用共享盘那份。
 * @param {string} shared @param {(line: string) => void} [log]
 */
export function preferLocalRuntime(shared, log = () => {}) {
  if (off() || !shared) return shared;
  /* 共享盘上的才值得拷：本机盘上的那份本来就是本机读 */
  if (!isNetworkDrive(shared)) return shared;
  const local = copiedRuntime(shared);
  if (local) return local;
  void copyRuntimeInBackground(shared, log);
  return shared;
}
