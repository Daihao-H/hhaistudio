// @ts-check
/**
 * 这台电脑的 NVIDIA 驱动是多少，够不够 AI 引擎用 —— 一处读，四处同一句话。
 *
 * 为什么门槛写在 580：随包的 torch 是 cu128 / cu130 两条线，CUDA 13.x 要驱动 ≥ 580，12.x 要 ≥ 525
 * （NVIDIA CUDA 13.0 Release Notes, Table 2）。2026-12-29 一台新装机（Quadro RTX 8000）装的是
 * R515 时代的驱动（CUDA 11.7，`found version 11070`），ComfyUI 的 torch 连设备都拿不到、启动即退，
 * ACE 报「看不到可用的显卡」，Tela 读到 `sm_0`，Breeze 退回 CPU —— 四个引擎一起坏，说的却是四句不相干的话。
 *
 * 所以这里只做两件事：**读出本机驱动号**（`nvidia-smi`，60 秒内复用），以及**把「本机多少、要求多少、
 * 为什么」说成一句**。各引擎把这个句子接进自己的报错里，人就不用猜是权重、端口还是显卡的问题。
 */
import { execFileSync } from 'node:child_process';

/** HHAIStudio 整条 AI 链路按 CUDA 13 线要的驱动版本（ComfyUI 那套内核按 13 线编）。 */
export const MIN_DRIVER_MAJOR = 580;
/** `nvidia-smi` 的两列：驱动版本、它支持的 CUDA 版本（没装驱动时是 N/A）。 */
export const DRIVER_QUERY_ARGS = ['--query-gpu=driver_version,cuda_version', '--format=csv,noheader,nounits'];
/** 驱动号 60 秒内算一次就够：它不是会变的东西，而每次生成都去 spawn 一次 nvidia-smi 是白等。 */
export const DRIVER_CACHE_MS = 60_000;

/**
 * `nvidia-smi --query-gpu=driver_version,cuda_version` 的一行（多卡时取第一张）：
 * `516.94, 11.7` → `{ driver: '516.94', cuda: '11.7' }`。读不出数字时返回 null（当作没问到，不瞎猜）。
 * @param {unknown} text
 * @returns {{ driver: string, cuda: string } | null}
 */
export function parseDriverAnswer(text) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    const [driverRaw, cudaRaw] = row.split(',').map((field) => field.trim());
    const driver = String(driverRaw ?? '');
    if (!/^\d+(\.\d+){1,3}$/.test(driver)) continue;
    const cuda = String(cudaRaw ?? '');
    return { driver, cuda: /^\d+(\.\d+)?$/.test(cuda) ? cuda : '' };
  }
  return null;
}

/**
 * `516.94` → `516`。不是数字返回 0（当作没读到，调用方据此不说话）。
 * @param {unknown} version
 */
export function driverMajor(version) {
  const said = String(version ?? '').trim();
  if (!/^\d+/.test(said)) return 0;
  const major = Number(said.split('.')[0]);
  return Number.isFinite(major) && major > 0 ? major : 0;
}

/** @type {{ at: number, info: { driver: string, cuda: string } | null } | null} */
let cache = null;

/**
 * 问一次本机的 NVIDIA 驱动，60 秒内复用上一次的答案。问不到（没有 N 卡、nvidia-smi 不在 PATH、
 * 被超时打断）返回 null —— 宁可不说话，也不猜一个驱动号出来。
 * @param {{ fresh?: boolean, run?: (cmd: string, args: string[]) => string | null }} [options]
 * @returns {{ driver: string, cuda: string } | null}
 */
export function nvidiaDriver({ fresh = false, run } = {}) {
  if (!fresh && cache && Date.now() - cache.at < DRIVER_CACHE_MS) return cache.info;
  const said = (run ?? runNvidiaSmi)(`nvidia-smi`, DRIVER_QUERY_ARGS);
  const info = parseDriverAnswer(said);
  cache = { at: Date.now(), info };
  return info;
}

/** 忘掉缓存（换驱动、换机器、单测用）。 */
export function resetDriverCache() {
  cache = null;
}

/**
 * 跑一次 nvidia-smi 拿它的 stdout；失败、超时、没这个命令都返回 null。
 * 同步是故意的：只在**报错的那条路上**问一次（那时已经在等一句人话），并且有 60 秒缓存挡着。
 * @param {string} cmd @param {string[]} args
 * @returns {string | null}
 */
function runNvidiaSmi(cmd, args) {
  try {
    return String(execFileSync(cmd, args, { timeout: 3000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}

/**
 * 一句话说清「本机驱动多少、要求多少、为什么引擎拿不到卡」。驱动够新、或压根问不到时返回空串
 * （没有显卡的机器不该被塞一句 NVIDIA 的话）。
 * @param {{ driver: string, cuda: string } | null} [info]
 * @param {{ need?: number }} [options]
 * @returns {string}
 */
export function driverShortfallNote(info, { need = MIN_DRIVER_MAJOR } = {}) {
  if (!info || !info.driver) return '';
  const major = driverMajor(info.driver);
  if (!major || major >= need) return '';
  const cuda = info.cuda ? `（只支持 CUDA ${info.cuda}）` : '';
  return `本机 NVIDIA 驱动 ${info.driver}${cuda}，低于 HHAIStudio 引擎要的 ${need}（CUDA 13）；到 nvidia.com 按显卡型号（如 Quadro RTX 8000）下载 RTX Enterprise / Studio 驱动，装完重启 Studio 再试。`;
}

/**
 * 报错正文里已经在说「驱动太旧」时，把本机驱动号补上；没提这件事就不插嘴。
 * @param {unknown} said @param {{ driver: string, cuda: string } | null} [info]
 * @returns {string} 要追加的句子（含前面一个空格），不需要时是空串
 */
export function driverNoteForSaid(said, info = nvidiaDriver()) {
  const text = String(said ?? '');
  if (!/driver on your system is too old|found version \d{4,5}|CUDA driver version is insufficient/i.test(text)) return '';
  const note = driverShortfallNote(info);
  return note ? ` ${note}` : '';
}
