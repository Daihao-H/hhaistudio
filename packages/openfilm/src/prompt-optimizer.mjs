// @ts-check
/**
 * 提示词优化助手：这台电脑上跑的一个小模型（Qwen2.5-1.5B-Instruct，Q4_K_M，约 940 MB），把用户写的一句话改写成一条
 * 更具体、更好用的生成提示词。它只在这台电脑上跑，问的东西不出机器。
 *
 * 为什么是 llama.cpp 的子进程，而不是 native 模块：
 *  - 主程序不因此多一个 native 依赖，模型崩了、显存不够，死的只是子进程，编辑器照常；
 *  - 二进制和权重都在用户目录里（`~/.hhai-studio/prompt`），随用随下，不塞进安装包；
 *  - 和 ffmpeg / 音频引擎一样走本地 HTTP，接口是标准 OpenAI 那套 `/v1/chat/completions`。
 *
 * 装了没装、装到哪儿了、跑起来没有，都只说事实：
 *   promptState()   → { platform, server, model, ready, running, phase, done, total, error }
 *   promptInstall() → 开始下载（llama.cpp 的 Windows 包 + 权重），立刻返回，进度看 promptState()
 *   promptChat()    → OpenAI 兼容 messages → 本机千问回答；没有模型/没下完/被取消都如实回 reason
 *   stop()          → 把子进程关掉（空闲十分钟自己也会关）
 *
 * 下载线路：权重走 hf-mirror（可用 HHAI_PROMPT_MODEL_URL 覆盖），二进制走 gh-proxy 转发；
 * 镜像只是传输通道，落盘前一律强制精确字节数 + 钉死的官方 SHA-256 校验。
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFile, cp, link, mkdir, rename, rm, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { isNetworkDrive } from '../studio/server/weight-cache.mjs';
import { globalResourceBroker } from './resource-broker.mjs';
import { assignToEngineJob } from './job-guard/job-guard.mjs';

/**
 * Studio 的 home 目录：与 Studio 其它模块一致先看 `OPENFILM_HOME`（正式版 / dev / preview 各用各的），
 * 兼容旧的 `HHAI_HOME`，最后才回退到 `~/.hhai-studio`。
 */
export function studioHomeDir() {
  return process.env.OPENFILM_HOME || process.env.HHAI_HOME || join(homedir(), '.hhai-studio');
}

/** 本机 `home` 里的提示词资产目录（也是本地安装与共享盘镜像的唯一落点）。 @returns {string} */
function homeRoot() {
  return join(studioHomeDir(), 'prompt');
}

/** 指向「提示词助手资产在哪」的那个小文件（与 prefs.json 同一个 home 目录）。 */
function pointerFile() {
  return join(studioHomeDir(), 'prompt-home.json');
}

const pathKey = (/** @type {string} */ p) => resolve(String(p)).toLowerCase();
const samePath = (/** @type {string} */ a, /** @type {string} */ b) => Boolean(a && b) && pathKey(a) === pathKey(b);

function isDirSync(/** @type {string} */ p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}
function isFileSync(/** @type {string} */ p) {
  try { return statSync(p).isFile(); } catch { return false; }
}

/** 指针文件里原样写的目录字符串（目录暂时离线也算它写过）。 */
function pointerFileRaw() {
  try {
    const said = JSON.parse(readFileSync(pointerFile(), 'utf8'));
    return said && typeof said.folder === 'string' ? said.folder.trim() : '';
  } catch {
    return '';
  }
}

/** 指针文件里写的目录；本地目录必须在、网络盘（UNC）即使暂时离线也保留指针，免得断网就把共享库来源忘掉。 */
export function promptHomePointer() {
  try {
    const folder = pointerFileRaw();
    if (folder && (isDirSync(folder) || isNetworkDrive(folder))) return folder;
  } catch { /* 没有这个文件或读不出来 */ }
  return '';
}

/**
 * 本机模型的目录：二进制在 bin/，权重在 models/。
 * `source` 说清是哪一份：`env`（环境变量指定）、`library`（扫描模型总目录认出的 `MX\llm`，换了电脑跟着库走）、
 * `home`（用户目录里自己下的一份，或本机 home 里的安装/镜像）。
 * @returns {{ folder: string, source: 'env' | 'library' | 'home' }}
 */
export function promptRootInfo() {
  if (process.env.HHAI_PROMPT_HOME) return { folder: process.env.HHAI_PROMPT_HOME, source: 'env' };
  const pointed = promptHomePointer();
  if (pointed) return { folder: pointed, source: samePath(pointed, homeRoot()) ? 'home' : 'library' };
  return { folder: homeRoot(), source: 'home' };
}

/** 现在的资产目录：本机盘库直接用库目录；网络盘库有就绪镜像用本地镜像，否则兜底库目录并后台准备镜像。 */
export function promptRoot() {
  const info = promptRootInfo();
  if (info.source === 'env' || !isNetworkDrive(info.folder)) return info.folder;
  const home = homeRoot();
  if (mirrorLocalReady(info.folder, home)) return home;
  void mirrorPromptAssets(info.folder, home).catch(() => {});
  return info.folder;
}

/** 镜像清单：记源目录与关键文件（server / 模型）的大小和 mtime，源换了目录或换了文件就不误用旧镜像。 */
const MIRROR_MARK = 'mirror-manifest.json';
/** 正在抄的那一次（只并同一份源→同一落点，避免两个调用各抄一遍）。 */
/** @type {{ key: string, promise: Promise<string> } | null} */
let mirroring = null;

function walkGgufSync(/** @type {string} */ at, /** @type {number} */ depth, /** @type {string[]} */ out) {
  /** @type {import('node:fs').Dirent[]} */
  let entries = [];
  try { entries = readdirSync(at, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(at, entry.name);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      if (depth > 0 && isDirSync(full)) walkGgufSync(full, depth - 1, out);
      continue;
    }
    if (entry.name.toLowerCase().endsWith('.gguf')) out.push(full);
  }
}

/** 指定目录自带的 llama-server（根目录、bin/、或 bin/ 与根目录下一层子目录）。只认目录本身，不看 PATH/环境变量。 */
function serverInDir(/** @type {string} */ root) {
  if (!root || !isDirSync(root)) return null;
  const name = serverName();
  for (const direct of [join(root, 'bin', name), join(root, name)]) {
    if (isFileSync(direct)) return direct;
  }
  for (const at of [join(root, 'bin'), root]) {
    /** @type {import('node:fs').Dirent[]} */
    let entries = [];
    try { entries = readdirSync(at, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const hit = join(at, entry.name, name);
      if (isFileSync(hit)) return hit;
    }
  }
  return null;
}

/** 指定目录自带的提示词模型：与运行时权重查找完全同一判据（只认 Qwen2.5-1.5B，不拿别的 gguf 顶替）。 */
function modelInDir(/** @type {string} */ root) {
  if (!root || !isDirSync(root)) return null;
  /** @type {string[]} */
  const found = [];
  walkGgufSync(join(root, 'models'), 2, found);
  if (!found.length) walkGgufSync(root, 1, found);
  const matches = found.filter((p) => PRIMARY_MODEL.test(p));
  if (!matches.length) return null;
  matches.sort((a, b) => {
    const ad = basename(a).toLowerCase() === DEFAULT_MODEL.file.toLowerCase() ? 0 : 1;
    const bd = basename(b).toLowerCase() === DEFAULT_MODEL.file.toLowerCase() ? 0 : 1;
    return ad - bd || a.localeCompare(b);
  });
  return matches[0];
}

/**
 * 判定某个目录自带的提示词资产（同步；不看 PATH、`HHAI_LLAMA_SERVER` 或指针文件）。
 * 供扫描接线判断库里的资产是否齐备（提示词优化固定用这份本机模型，不再需要选模型）；
 * `hasModel && !hasServer` 说明库里有权重缺二进制，仍可记录 `promptFolder` 供一键安装补齐。
 * @param {string} dir
 * @returns {{ hasServer: boolean, hasModel: boolean, ready: boolean }}
 */
export function promptAssetsStatus(dir) {
  if (!dir || typeof dir !== 'string' || !isDirSync(dir)) return { hasServer: false, hasModel: false, ready: false };
  const hasServer = Boolean(serverInDir(dir));
  const hasModel = Boolean(modelInDir(dir));
  return { hasServer, hasModel, ready: hasServer && hasModel };
}

function fileStamp(/** @type {string} */ root, /** @type {string} */ file) {
  try {
    const st = statSync(file);
    return st.isFile() ? { rel: relative(root, file), size: st.size, mtimeMs: Math.round(st.mtimeMs) } : null;
  } catch {
    return null;
  }
}

function sourceSignature(/** @type {string} */ shared) {
  const server = serverInDir(shared);
  const model = modelInDir(shared);
  return { server: server ? fileStamp(shared, server) : null, model: model ? fileStamp(shared, model) : null };
}

/**
 * 本地镜像自身就绪（只看本地文件与字符串比对，绝不同步 stat 网络路径——离线/睡着的 SMB 不会卡住调用线程）：
 * 清单属于这份源、本地文件大小对得上、且运行器判据（server + 1.5B gguf）在镜像目录里都满足。
 */
function mirrorLocalReady(/** @type {string} */ shared, /** @type {string} */ home) {
  try {
    if (!shared || !home || !isDirSync(home)) return false;
    const mark = JSON.parse(readFileSync(join(home, MIRROR_MARK), 'utf8'));
    if (!mark || typeof mark.source !== 'string' || !samePath(mark.source, shared)) return false;
    if (!mark.server?.rel || !mark.model?.rel) return false;
    if (!serverInDir(home) || !modelInDir(home)) return false;
    const localServer = statSync(join(home, mark.server.rel));
    const localModel = statSync(join(home, mark.model.rel));
    return Boolean(localServer.isFile() && localServer.size === mark.server.size && localModel.isFile() && localModel.size === mark.model.size);
  } catch {
    return false;
  }
}

function readMirrorManifest(/** @type {string} */ home) {
  try { return JSON.parse(readFileSync(join(home, MIRROR_MARK), 'utf8')); } catch { return null; }
}

function updateMirrorPointer(/** @type {string} */ shared, /** @type {string} */ home, /** @type {boolean} */ srcNet) {
  /* 只有源是网络盘才调用：当前指针指着网络盘（或还没有指针）时，镜像好了把指针切到本地镜像 */
  const cur = pointerFileRaw();
  if ((cur && isNetworkDrive(cur)) || (!cur && srcNet)) setPromptHome(home);
}

/** 复制文件到目标（同盘先试硬链接，跨盘或失败退回复制流），先写临时文件再改名，不留半截 gguf。 */
async function copyFileAtomic(/** @type {string} */ src, /** @type {string} */ dest) {
  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.part`;
  try {
    try {
      await link(src, tmp);
    } catch {
      await rm(tmp, { force: true });
      await copyFile(src, tmp);
    }
    await rm(dest, { force: true });
    await rename(tmp, dest);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

/** 把源目录里已有的 server（含 bin/ 与 exe 旁边的 DLL）复制到目标本地目录；不往源目录写任何东西。 */
async function copyServerFrom(/** @type {string} */ srcRoot, /** @type {string} */ destRoot) {
  if (isDirSync(join(srcRoot, 'bin'))) {
    await cp(join(srcRoot, 'bin'), join(destRoot, 'bin'), { recursive: true, force: true });
  }
  const srv = serverInDir(srcRoot);
  if (!srv) return;
  const rel = relative(srcRoot, srv);
  await copyFileAtomic(srv, join(destRoot, rel));
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(dirname(srv)); } catch { names = []; }
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.dll')) continue;
    const from = join(dirname(srv), name);
    if (!isFileSync(from)) continue;
    const to = join(destRoot, dirname(rel), name);
    try { if (isFileSync(to) && statSync(to).size === statSync(from).size) continue; } catch { /* 复制 */ }
    await copyFileAtomic(from, to);
  }
}

async function performMirror(/** @type {string} */ shared, /** @type {string} */ home, /** @type {boolean} */ srcNet) {
  try {
    const sig = sourceSignature(shared);
    const old = readMirrorManifest(home);
    const upToDate = mirrorLocalReady(shared, home) && sig.server && sig.model
      && old?.server?.size === sig.server.size && old?.server?.mtimeMs === sig.server.mtimeMs
      && old?.model?.size === sig.model.size && old?.model?.mtimeMs === sig.model.mtimeMs;
    if (upToDate) {
      updateMirrorPointer(shared, home, srcNet);
      return home;
    }
    if (!sig.server || !sig.model) {
      /* 源暂时读不到时：本地已有这份源的完整镜像就继续用，但不更新成残缺状态 */
      return mirrorLocalReady(shared, home) ? home : '';
    }
    try { rmSync(join(home, MIRROR_MARK), { force: true }); } catch { /* 写不进去时后面也会如实失败 */ }
    await mkdir(home, { recursive: true });
    await copyServerFrom(shared, home);
    const modelDest = join(home, sig.model.rel);
    /* 只抄运行时真正需要的那一个 1.5B gguf（绝不 robocopy 整个 models/ 把几十 GB 搬上 C 盘） */
    const already = isFileSync(modelDest) ? statSync(modelDest).size : 0;
    if (already !== sig.model.size) await copyFileAtomic(join(shared, sig.model.rel), modelDest);
    if (!serverInDir(home) || !modelInDir(home)) return '';
    const manifest = JSON.stringify({ version: 1, source: shared, at: new Date().toISOString(), server: sig.server, model: sig.model }, null, 2);
    try {
      const tmp = `${join(home, MIRROR_MARK)}.${process.pid}.tmp`;
      writeFileSync(tmp, `${manifest}\n`);
      renameSync(tmp, join(home, MIRROR_MARK));
    } catch {
      writeFileSync(join(home, MIRROR_MARK), `${manifest}\n`);
    }
    if (!mirrorLocalReady(shared, home)) return '';
    updateMirrorPointer(shared, home, srcNet);
    return home;
  } catch {
    return '';
  }
}

/**
 * 把**网络盘**上的提示词资产（bin 与运行时需要的那个 gguf）镜像到本机 `homeRoot()`。本机盘库或空目录直接返回 `''`，
 * 绝不复制/robocopy；后台调用也永远不会抛出未处理拒绝（抄不成只是返回空串）。
 * @param {string} shared @param {string} [home] @param {{ network?: boolean }} [options]
 * @returns {Promise<string>} 就绪的镜像目录，跳过或失败时返回空串
 */
export function mirrorPromptAssets(shared, home = homeRoot(), options = {}) {
  const srcNet = options?.network ?? isNetworkDrive(shared);
  if (process.platform !== 'win32' || !shared || !srcNet) return Promise.resolve('');
  const key = `${pathKey(shared)}->${pathKey(home)}`;
  if (mirroring?.key === key) return mirroring.promise;
  const prev = mirroring?.promise ?? Promise.resolve('');
  let tracked = /** @type {Promise<string>} */ (prev.then(() => performMirror(shared, home, srcNet), () => performMirror(shared, home, srcNet)));
  tracked = tracked.catch(() => '').finally(() => {
    if (mirroring?.promise === tracked) mirroring = null;
  });
  mirroring = { key, promise: tracked };
  return tracked;
}

/**
 * 把提示词助手的资产目录指到别处（扫描模型总目录认出 `MX\llm` 时调用）：写指针文件，
 * 不动资产本身。`null` 清掉指针，回到用户目录那一份。
 * @param {string | null} folder
 */
export function setPromptHome(folder) {
  const at = pointerFile();
  try {
    if (!folder) { rmSync(at, { force: true }); return true; }
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, `${JSON.stringify({ folder, at: new Date().toISOString() }, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/** llama-server 可执行文件在哪儿（环境变量优先，其次自己的目录，最后 PATH 里的）。 */
export function serverName() {
  return process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
}

/** 唯一的权重：Qwen2.5-1.5B-Instruct 的 Q4_K_M（Apache-2.0）。
 *  它不是推理模型，改写一句话不吐思考过程：实测同一句「一只猫…」本机 0.2 s 出答案（Qwen3-1.7B 要 6 s 上下），
 *  质量也够（不擅自换主体）。只认这一份：缺了就重新下，绝不悄悄退到更小的模型（0.6B 会吐英文、换主体）。 */
export const DEFAULT_MODEL = {
  id: 'Qwen2.5-1.5B-Instruct',
  file: 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
  /* 固定 HuggingFace 不可变 commit revision（不用会移动的 main），LFS sha256 与精确字节数经 HF API 与 X-Linked-ETag 双重核实 */
  revision: '9eadc66189c7641e1ddd226b8267a9119b2ce2d4',
  bytes: 986048768,
  sha256: '1adf0b11065d8ad2e8123ea110d1ec956dab4ab038eab665614adba04b6c3370',
  urls: [
    'https://hf-mirror.com/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/9eadc66189c7641e1ddd226b8267a9119b2ce2d4/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
    'https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/9eadc66189c7641e1ddd226b8267a9119b2ce2d4/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
  ],
};

/** 固定的 llama.cpp Windows 发行包（GitHub 官方 release digest 与 size，已实测 gh-proxy 拉取字节哈希一致）。
 *  钉死 tag 与哈希：即使第三方镜像或 release 列表接口被篡改，投来的包对不上哈希也不会被解压运行。 */
export const LLAMA_SERVER_RELEASE = Object.freeze({
  tag: 'b13708',
  name: 'llama-b13708-bin-win-vulkan-x64.zip',
  bytes: 31191924,
  sha256: '0a3da03bb171c3e587044b727765617c1822f0198318dd86b9f4476a761bb680',
});
const PRIMARY_MODEL = /qwen2[._]?5[-_. ]?1[._]?5b/i;

/** 下载线路：GitHub 原地，与一台中转（gh-proxy 只改前缀，路径照旧）。 */
const GH = 'https://github.com/ggml-org/llama.cpp';
const GH_MIRRORS = ['https://gh-proxy.com/', ''];

/** 一次装到一半的进度（`promptState()` 原样给页面看）。 */
/** @type {{ phase: 'server' | 'model' | 'unpack' | 'done' | 'failed' | 'idle', done: number, total: number, error?: string } | null} */
let job = null;

/** 跑着的那个子进程（adopt 的旧实例 child 为 null，用 pid 管理），和它的端口。 */
/** @type {{ child: import('node:child_process').ChildProcess | null, pid: number, port: number, log: string, ready: Promise<unknown>, adopted?: boolean } | null} */
let running = null;
/** Studio 重启 detach 时置 true：进程退出钩子不再杀 llama-server，留给新 Studio 接管。 */
let keepAliveOnExit = false;

/** 只有非测试注入（未传 deps.spawn / deps.fetch）才读写 llama-server.json，避免单测污染真实 home。 @param {Record<string, any>} [deps] */
function persistRuntime(deps = {}) {
  return Object.keys(deps).length === 0 && process.env.HHAI_PROMPT_NO_STATE !== '1';
}
function llamaRuntimeFile() {
  return join(studioHomeDir(), 'llama-server.json');
}
/** @param {any} entry */
function writeLlamaRuntime(entry) {
  try {
    mkdirSync(studioHomeDir(), { recursive: true });
    writeFileSync(llamaRuntimeFile(), `${JSON.stringify({ pid: entry.pid, port: entry.port, startedAt: Date.now() })}\n`);
  } catch { /* 写失败不影响运行 */ }
}
function clearLlamaRuntime() {
  try { rmSync(llamaRuntimeFile(), { force: true }); } catch { /* 无文件 */ }
}
/** 新 Studio 启动后尝试接管上一个 Studio 留下的 llama-server（健康检查通过才认，不然自己重新起）。 @param {Record<string, any>} deps @param {typeof fetch} fetchImpl */
async function adoptLlama(deps, fetchImpl) {
  if (!persistRuntime(deps)) return null;
  try {
    const saved = JSON.parse(readFileSync(llamaRuntimeFile(), 'utf8'));
    const pid = Number(saved?.pid), port = Number(saved?.port);
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port <= 0) return null;
    try { process.kill(pid, 0); } catch { return null; }
    const response = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const body = await response.json().catch(() => ({}));
    if (body?.status !== 'ok' && body?.status !== 'no slot available') return null;
    const entry = { child: null, pid, port, log: '', ready: Promise.resolve(), adopted: true };
    running = entry;
    globalResourceBroker()?.reportWarm('llama-prompt', 1800);
    ensureExitHook();
    return entry;
  } catch { return null; }
}
/** 空闲多久自己关掉（毫秒）：十分钟没人问就不占显存。 */
const IDLE_MS = 10 * 60 * 1000;
/** @type {NodeJS.Timeout | null} */
let idleTimer = null;

/** 环境变量 `HHAI_LLAMA_SERVER` 指定的 llama-server：必须是真实存在的文件才算。 */
function envServer() {
  const named = String(process.env.HHAI_LLAMA_SERVER ?? '').trim();
  return named && isFileSync(named) ? named : null;
}

/** `HHAI_LLAMA_SERVER`（校验存在）→ PATH 里的 llama-server（用户自己装过一份的话，直接用，不再下载）。 */
function pathServer() {
  const fromEnv = envServer();
  if (fromEnv) return fromEnv;
  const dirs = String(process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':');
  const name = serverName();
  return dirs.map((dir) => join(dir, name)).find((path) => isFileSync(path)) ?? null;
}

/** 现在的状态：有没有二进制、有没有权重、在不在跑、装到哪一步、资产是哪一份（页面照着说）。 */
export async function promptState() {
  const info = promptRootInfo();
  const root = promptRoot();
  const own = serverInDir(root);
  const server = envServer() || own || pathServer();
  const model = process.env.HHAI_PROMPT_MODEL || modelInDir(root);
  return {
    ok: true,
    platform: process.platform,
    server: server ?? null,
    model,
    modelId: DEFAULT_MODEL.id,
    /** 实际使用的资产目录（本机库就是库目录；网络盘镜像就绪后是本地镜像目录） */
    folder: root,
    /** 'library' = 扫描模型总目录认出的那一份，换电脑跟着库走 */
    source: info.source,
    ready: Boolean(server && model),
    running: Boolean(running),
    phase: job?.phase ?? 'idle',
    done: job?.done ?? 0,
    total: job?.total ?? 0,
    error: job?.error ?? '',
  };
}

/**
 * 从「哪个版本」里挑一个带 Windows 包的最新 release：资产名里找 `bin-win-<backend>-x64.zip`。
 * @param {any[]} releases
 * @param {string} [backend]
 */
export function pickWindowsAsset(releases, backend = 'vulkan') {
  for (const release of releases ?? []) {
    const assets = Array.isArray(release?.assets) ? release.assets : [];
    const hit = assets.find((/** @type {any} */ asset) => typeof asset?.name === 'string'
      && asset.name.includes(`bin-win-${backend}-x64`) && asset.name.endsWith('.zip'));
    if (hit) return { tag: String(release.tag_name ?? ''), name: String(hit.name), url: String(hit.browser_download_url ?? '') };
  }
  return null;
}

/** 一句话进、一条更好的提示词出：把模型爱加的客套、思考块、解释都剥掉，只留那一条。 */
export function cleanPromptOutput(/** @type {string} */ raw) {
  let text = String(raw ?? '');
  text = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
  text = text.replace(/^[\s\S]*?<\/think(?:ing)?>/i, '');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^```/.test(line));
  let cleaned = lines.join('\n');
  /* 开头那句客套 / 小标题：留着不算「更好的提示词」 */
  cleaned = cleaned.replace(/^(好的|当然|没问题|以下是|这里是|优化后的?(?:提示词|结果)|提示词)[:：,，。]?\s*/, '');
  cleaned = (cleaned || text).trim().replace(/^["“'](.*)["”']$/s, '$1').trim();
  return cleaned;
}

/** 起子进程的参数：上下文给够（4000 够一段提示词），显存全给（-ngl 99），不开自带的网页界面。 */
export function serverArgs(/** @type {string} */ model, /** @type {number} */ port) {
  return ['-m', model, '--host', '127.0.0.1', '--port', String(port), '-c', '4096', '-ngl', '99', '--no-webui', '--jinja'];
}

/**
 * 下载一个文件，边下边把进度记进 job。**断点续传**：文件已经有一部分（上次断了、网络抖了）就带 Range 接着下，
 * 不从头再来——一 GB 的权重在一台会断线的网络上，从头下三次就没人愿意等了。
 */
async function download(/** @type {string} */ url, /** @type {string} */ dest, /** @type {(done: number, total: number) => void} */ progress) {
  let offset = 0;
  try {
    offset = (await stat(dest)).size;
  } catch {
    offset = 0;
  }
  const response = await fetch(url, { redirect: 'follow', headers: offset > 0 ? { Range: `bytes=${offset}-` } : {} });
  /* 416：要的那一段已经在文件里了（上次刚好下完断在写盘前），当它下好了 */
  if (response.status === 416) return offset;
  if (!response.ok || !response.body) throw new Error(`${response.status} ${url}`);
  const resumed = response.status === 206;
  if (!resumed) offset = 0;
  const range = /bytes \d+-\d+\/(\d+)/.exec(response.headers.get('content-range') ?? '');
  const length = Number(response.headers.get('content-length')) || 0;
  const total = range ? Number(range[1]) : length;
  let done = offset;
  progress(done, total);
  const stream = createWriteStream(dest, resumed ? { flags: 'a' } : { flags: 'w' });
  await pipeline(Readable.fromWeb(/** @type {any} */ (response.body)), async function* (source) {
    for await (const chunk of source) {
      done += chunk.length;
      progress(done, total);
      yield chunk;
    }
  }, stream);
  return done;
}

/** 解 zip（Windows 自带的 tar 认 zip；别的平台走 unzip）。 */
async function unzip(/** @type {string} */ zip, /** @type {string} */ dest) {
  await mkdir(dest, { recursive: true });
  const [command, args] = process.platform === 'win32'
    ? ['tar', ['-xf', zip, '-C', dest]]
    : ['unzip', ['-o', '-q', zip, '-d', dest]];
  await new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error, _out, err) => (error ? reject(new Error(String(err || error.message))) : resolve(null)));
  });
}

/**
 * 换一条线路试，断了接着断点下：每条线路试两轮，一 GB 的权重在会断线的网络上也有下完的时候。
 * 第一个下完的算数；全都不行时抛最后一条线路的错。
 * @param {string[]} urls @param {string} dest @param {(done: number, total: number) => void} progress
 */
async function downloadFrom(urls, dest, progress) {
  /** @type {string | null} */
  let last = null;
  for (let round = 0; round < 2; round += 1) {
    for (const url of urls) {
      try {
        return await download(url, dest, progress);
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
    }
  }
  throw new Error(last ?? 'download failed');
}

/**
 * 校验已下载文件的精确字节数与 SHA-256（流式读盘，不把 1 GB 权重整块塞进内存）。
 * @param {string} file @param {{ bytes: number, sha256: string }} expected
 */
export async function verifyFileIntegrity(file, expected) {
  const got = (await stat(file)).size;
  if (got !== expected.bytes) throw new Error(`文件大小不符（${got} / 预期 ${expected.bytes} 字节）`);
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  const digest = hash.digest('hex');
  if (digest.toLowerCase() !== String(expected.sha256).toLowerCase()) {
    throw new Error(`SHA-256 校验失败（${digest.slice(0, 16)}… 不是预期的官方文件）`);
  }
  return true;
}

/**
 * 从镜像/官方线路下载到 `dest.part`（断点续传），**先过精确大小 + SHA-256 校验再原子改名成 `dest`**。
 * 校验失败或下载失败一律删掉 `.part` 半成品，避免损坏缓存下次被当成断点续传起点。
 * @param {string[]} urls @param {string} dest @param {{ bytes: number, sha256: string }} expected
 * @param {(done: number, total: number) => void} [progress]
 */
export async function downloadVerified(urls, dest, expected, progress = () => {}) {
  const part = `${dest}.part`;
  try {
    await downloadFrom(urls, part, progress);
    await verifyFileIntegrity(part, expected);
    await rm(dest, { force: true });
    await rename(part, dest);
    return dest;
  } catch (error) {
    await rm(part, { force: true }).catch(() => {});
    throw error;
  }
}

function prefsPromptFolder() {
  try {
    const raw = JSON.parse(readFileSync(join(studioHomeDir(), 'prefs.json'), 'utf8'));
    return raw && typeof raw.promptFolder === 'string' ? raw.promptFolder.trim() : '';
  } catch {
    return '';
  }
}

const failJob = (/** @type {unknown} */ error) => {
  job = { phase: 'failed', done: job?.done ?? 0, total: job?.total ?? 0, error: error instanceof Error ? error.message : String(error) };
};

/**
 * 装：二进制 + 权重。安装目录**永远**是本地 `studioHomeDir()/prompt`（绝不往模型库里写文件或解压）：
 * - 本地来源已经 server + 模型齐全：直接把指针指到那份本地目录，`done`（0 下载 0 复制）；
 * - 库里只有 gguf 缺二进制（或有二进制缺 gguf）：把已有那部分复制/硬链接到本地 home，只下载缺的那部分；
 * - 任何 mkdir / 解压 / 下载 / 复制异常都落到 `job.phase === 'failed'`，绝不让未处理拒绝逃逸到 Electron 主进程，
 *   失败后再点一次即可重试。
 */
export function promptInstall() {
  if (job && (job.phase === 'server' || job.phase === 'model' || job.phase === 'unpack')) return promptState();
  if (process.platform !== 'win32') {
    job = { phase: 'failed', done: 0, total: 0, error: '本地提示词助手安装目前仅支持 Windows' };
    return promptState();
  }
  job = { phase: 'server', done: 0, total: 0 };
  const workPromise = (async () => {
    try {
      const target = homeRoot();
      /** @type {string[]} */
      const sources = [];
      const addSource = (/** @type {string} */ dir) => {
        if (!dir || samePath(dir, target) || sources.some((one) => samePath(one, dir))) return;
        if (!isDirSync(dir)) return;
        sources.push(dir);
      };
      addSource(promptHomePointer());
      addSource(prefsPromptFolder());
      addSource(process.env.HHAI_PROMPT_HOME || '');

      /* 本地 home 已经齐了：指针指回本地 home 即可 */
      if (serverInDir(target) && modelInDir(target)) {
        setPromptHome(target);
        job = { phase: 'done', done: 1, total: 1 };
        return;
      }
      /* 来源是本机盘且已完整就绪：直接用那份源目录，0 下载（网络盘来源则继续把文件落到本地 target） */
      for (const src of sources) {
        if (!isNetworkDrive(src) && promptAssetsStatus(src).ready) {
          setPromptHome(src);
          job = { phase: 'done', done: 1, total: 1 };
          return;
        }
      }

      await mkdir(target, { recursive: true });
      await mkdir(join(target, 'bin'), { recursive: true });
      await mkdir(join(target, 'models'), { recursive: true });
      const work = join(target, 'tmp');
      await mkdir(work, { recursive: true });

      /* 二进制：先看 target 自己或 PATH/HHAI_LLAMA_SERVER 有没有；没有先从来源目录搬，最后才下载 Windows zip */
      if (!serverInDir(target) && !pathServer()) {
        for (const src of sources) {
          if (!serverInDir(src)) continue;
          await copyServerFrom(src, target);
          if (serverInDir(target)) break;
        }
      }
      if (!serverInDir(target) && !pathServer()) {
        job = { phase: 'server', done: 0, total: LLAMA_SERVER_RELEASE.bytes };
        const zip = join(work, LLAMA_SERVER_RELEASE.name);
        const official = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_SERVER_RELEASE.tag}/${LLAMA_SERVER_RELEASE.name}`;
        const urls = GH_MIRRORS.map((mirror) => (mirror ? `${mirror}${official}` : official));
        await downloadVerified(urls, zip, LLAMA_SERVER_RELEASE, (done, total) => { job = { phase: 'server', done, total: total || LLAMA_SERVER_RELEASE.bytes }; });
        job = { phase: 'unpack', done: 1, total: 1 };
        await unzip(zip, join(target, 'bin'));
        await rm(zip, { force: true });
        if (!serverInDir(target)) throw new Error('解压后仍找不到 llama-server');
      }

      /* 权重：target 已有就用；来源目录有 1.5B 权重就复制/硬链接到本地 target；都没有才下载 1.5B */
      job = { phase: 'model', done: modelInDir(target) ? 1 : 0, total: modelInDir(target) ? 1 : DEFAULT_MODEL.bytes };
      if (!modelInDir(target)) {
        for (const src of sources) {
          const mdl = modelInDir(src);
          if (!mdl) continue;
          await copyFileAtomic(mdl, join(target, relative(src, mdl)));
          if (modelInDir(target)) break;
        }
      }
      if (!modelInDir(target)) {
        job = { phase: 'model', done: 0, total: DEFAULT_MODEL.bytes };
        const urls = process.env.HHAI_PROMPT_MODEL_URL ? [process.env.HHAI_PROMPT_MODEL_URL] : DEFAULT_MODEL.urls;
        const dest = join(target, 'models', DEFAULT_MODEL.file);
        await mkdir(dirname(dest), { recursive: true });
        /* 精确字节数 + 钉死的 SHA-256 校验（镜像不豁免），不过校验绝不改名进 models/ */
        await downloadVerified(urls, dest, DEFAULT_MODEL, (done, total) => { job = { phase: 'model', done, total: total || DEFAULT_MODEL.bytes }; });
      }
      if (!serverInDir(target) && !pathServer()) throw new Error('安装后仍找不到可用的 llama-server');
      if (!modelInDir(target)) throw new Error('安装后仍找不到 Qwen2.5-1.5B 权重');
      setPromptHome(target);
      job = { phase: 'done', done: 1, total: 1 };
    } catch (error) {
      failJob(error);
    }
  })();
  void workPromise.catch(failJob);
  return promptState();
}

/** 一个空闲端口：从 39200 往上试（彻底避开 ComfyUI 默认 8188 端口段）。 */
async function freePort() {
  const net = await import('node:net');
  /* 旧端口段 8188–8230 与 ComfyUI 默认 8188 完全重叠：先起的 llama-server 把 8188 占掉后 ComfyUI 就起不来。
     改到独立高位段 39200–39399（调用方测试注入 deps.freePort 时仍走注入）。 */
  for (let port = 39200; port < 39400; port += 1) {
    const open = await new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.once('listening', () => server.close(() => resolve(true)));
      server.listen(port, '127.0.0.1');
    });
    if (open) return port;
  }
  throw new Error('no free port');
}

/** 正在启动的那一份共享 Promise：并发的 promptChat / start 只起一个 llama-server。 */
/** @type {Promise<{ child: import('node:child_process').ChildProcess | null, pid: number, port: number, log: string, ready: Promise<unknown>, adopted?: boolean }> | null} */
let starting = null;

/** @param {{ spawn?: typeof spawn, fetch?: typeof fetch, freePort?: () => Promise<number>, pollMs?: number, timeoutMs?: number }} deps */
async function launch(deps) {
  const state = await promptState();
  if (!state.server || !state.model) throw new Error('not-installed');
  const port = deps.freePort ? await deps.freePort() : await freePort();
  /** @type {import('node:child_process').ChildProcess} */
  let child;
  try {
    child = (deps.spawn ?? spawn)(/** @type {string} */ (state.server), serverArgs(/** @type {string} */ (state.model), port), {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`llama-server 启动失败：${error instanceof Error ? error.message : String(error)}`);
  }
  /** @type {{ child: import('node:child_process').ChildProcess | null, pid: number, port: number, log: string, ready: Promise<unknown>, adopted?: boolean }} */
  const entry = { child, pid: Number(child.pid) || 0, port, log: '', ready: Promise.resolve() };
  const keep = (/** @type {unknown} */ chunk) => { entry.log = (entry.log + String(chunk)).slice(-4000); };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const pollMs = deps.pollMs ?? 600;
  const timeoutMs = deps.timeoutMs ?? 300_000;
  let failEarly = (/** @type {Error} */ _error) => {};
  const early = new Promise((_, reject) => { failEarly = reject; });
  early.catch(() => {});
  /* spawn ENOENT 等错误走异步 error 事件：必须接住，否则 uncaughtException 会直接带走 Electron 主进程 */
  child.once('error', (err) => {
    entry.log = (entry.log + `\n${err?.message ?? err}`).slice(-4000);
    if (running === entry) running = null;
    failEarly(new Error(`llama-server 启动失败：${err?.message ?? err}`));
  });
  child.once('exit', (code) => {
    if (running === entry) running = null;
    failEarly(new Error(`llama-server 启动后退出了（代码 ${code}）${entry.log ? `：${entry.log.trim().split('\n').slice(-3).join(' / ')}` : ''}`));
  });
  running = entry;
  keepAliveOnExit = false;
  globalResourceBroker()?.reportWarm('llama-prompt', 1800);
  ensureExitHook();
  void assignToEngineJob(child);
  if (persistRuntime(deps)) writeLlamaRuntime(entry);
  const started = Date.now();
  const until = started + timeoutMs;
  const poll = (async () => {
    /* 首次加载要读近 1 GB 权重，碰上杀毒扫描 / 磁盘忙会慢到一两分钟（实测有过 121 s），给到 5 分钟；进程退了就立刻判失败 */
    while (Date.now() < until) {
      if (running !== entry) throw new Error('model did not start');
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) {
          const body = await response.json().catch(() => ({}));
          if (body?.status === 'ok' || body?.status === 'no slot available') return entry;
        }
      } catch {
        /* 还在起，接着等 */
      }
      if (running !== entry) throw new Error('model did not start');
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    stop();
    const waited = Math.round((Date.now() - started) / 1000);
    throw new Error(`model did not start（等了 ${waited} s）${entry.log ? `: ${entry.log.trim().split('\n').slice(-3).join(' / ')}` : ''}`);
  })();
  entry.ready = Promise.race([early, poll]).catch((error) => {
    if (running === entry) {
      running = null;
      try { child.kill(); } catch { /* 已经没了 */ }
    }
    throw error;
  });
  entry.ready.catch(() => {});
  await entry.ready;
  return entry;
}

function withStartSignal(/** @type {Promise<any>} */ promise, /** @type {AbortSignal | undefined} */ signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error('aborted'));
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => { cleanup(); reject(signal.reason ?? new Error('aborted')); };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}

/**
 * 把子进程起起来，等它说 health 好了（单飞：running 活着就等它；starting 在途就共享同一个 Promise）。
 * 单个调用方自己的 `signal` 只取消它这一份等待，不杀掉大家共享的启动，避免取消后状态卡死。
 * @param {{ signal?: AbortSignal, deps?: { spawn?: typeof spawn, fetch?: typeof fetch, freePort?: () => Promise<number>, pollMs?: number, timeoutMs?: number } }} [options]
 */
export function start(options = {}) {
  const signal = options?.signal;
  const deps = options?.deps ?? {};
  if (running) {
    return withStartSignal(running.ready.then(() => {
      if (!running) throw new Error('model did not start');
      return running;
    }), signal);
  }
  if (!starting) {
    const p = (async () => (await adoptLlama(deps, deps.fetch ?? globalThis.fetch)) ?? launch(deps))();
    starting = p;
    const clear = () => { if (starting === p) starting = null; };
    p.then(clear, clear);
  }
  return withStartSignal(starting, signal);
}

/** 杀子进程并带上它的子进程树（Windows 下 llama-server 可能带辅助进程；taskkill 失败退回 child.kill）。 */
/** @param {any} child */
function killProcessTree(child) {
  if (!child) return;
  try {
    if (process.platform === 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
      return;
    }
    child.kill('SIGKILL');
  } catch {
    try { child.kill(); } catch { /* 已经没了 */ }
  }
}

/* 进程退出兜底：process.exit()（如 uncaughtException 或 supervisor 退出）时同步收掉还挂着的 llama-server，不留孤儿进程占显存 */
let exitHookInstalled = false;
function ensureExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on('exit', () => {
    const entry = running;
    running = null;
    if (keepAliveOnExit || !entry) return;
    const target = entry.child ?? { pid: entry.pid, kill: (/** @type {any} */ sig) => process.kill(entry.pid, sig) };
    killProcessTree(target);
  });
}

/**
 * 关掉子进程（页面关窗、空闲超时、Studio shutDown 都走这里）。
 * 杀掉并尽量等它真正退出（最多约 2 s）再 resolve，调用方 `await stop()` 后显存已释放；假 child（无真实 pid）立即 resolve。
 */
export function stop() {
  keepAliveOnExit = false;
  clearLlamaRuntime();
  globalResourceBroker()?.clearWarm('llama-prompt');
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const entry = running;
  running = null;
  starting = null;
  if (!entry) return Promise.resolve({ ok: true });
  if (!entry.child) {
    if (Number.isInteger(entry.pid) && entry.pid > 0) {
      killProcessTree({ pid: entry.pid, kill: (/** @type {any} */ sig) => process.kill(entry.pid, sig) });
    }
    return Promise.resolve({ ok: true });
  }
  const child = entry.child;
  if (!Number.isInteger(child.pid) || child.exitCode != null || child.signalCode != null) {
    killProcessTree(child);
    return Promise.resolve({ ok: true });
  }
  const exited = new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
    if (typeof child.once !== 'function') { resolve(); return; }
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 2000);
    child.once('exit', done);
  });
  killProcessTree(child);
  return exited.then(() => ({ ok: true }));
}

/**
 * Studio 重启时脱离 llama-server 而不杀它（由 llama-server.json 供下一个 Studio adopt）。
 * 只有主进程真退出（keepEngines: false）才会走 stop() 或退出钩子把它清掉。
 */
export function detach() {
  keepAliveOnExit = true;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const port = running?.port ?? null;
  running = null;
  starting = null;
  return { ok: true, kept: port != null, port };
}

/** 空闲就自己关：下一次问的时候重新起（冷启动 2–4 秒，能接受，换来不常驻显存）。 */
function touchIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stop(), IDLE_MS);
  idleTimer.unref?.();
}

/** 提示词优化面向的生成类型；auto 保持原来的通用改写规则。 */
export const PROMPT_KINDS = Object.freeze(['music', 'sfx', 'image', 'video', 'auto']);

/** 改写器的共同底线：只改写、不发挥；用哪种语言，按用户原文来。
 *  小模型光说要求会跑英文、会多加主体，所以每一类都固定带一条示例（实测同一句「一只猫…」：不加示例输出英文，加了就是中文且更像一条提示词）。 */
const BASE_RULES = [
  '你是提示词改写器。用户给你一句话（中文或英文），你把它改写成一条更具体、可直接用于生成模型的提示词。',
  '要求：保留用户原意和主体，不要添加用户没提的主体；补细节不能和原文打架，原文已经明确的照原样保留。',
  '只输出改写后的那一条，不要解释、不要客套、不要列条目；用户写中文就输出简体中文。',
].join('\n');

/** 每一类只补这一类模型真正用得上的可执行维度，不串台（音乐别写镜头，图片别写运镜）。
 * @type {Readonly<Record<string, { label: string, focus: string, detail: string, example: string }>>} */
const KIND_PROMPTS = Object.freeze({
  music: {
    label: '音乐',
    focus: '补充音乐风格、配器、BPM、调性与情绪等可执行细节',
    detail: '这是音乐生成提示词：补上音乐风格/流派、配器与乐器编制、BPM 与节奏型、调性或情绪、人声与否、编曲层次与制作质感；不要写画面、镜头或场景。',
    example: '示例：用户「写一首伤感的歌」→「伤感的华语抒情流行，72 BPM，钢琴与弦乐铺底，稀疏鼓点，低沉男声，副歌叠一层和声，氛围安静克制」',
  },
  sfx: {
    label: '音效',
    focus: '补充声源、材质、动作、空间与时长等可执行细节',
    detail: '这是音效生成提示词：补上发声体与动作、材质与撞击方式、空间与混响、距离感、时长与动态变化、录音质感；不要写旋律、配器或歌词。',
    example: '示例：用户「关门声」→「厚重木门缓慢合上并咔哒落锁，近距实录，短促低频撞击，室内轻微混响，尾音约 1 秒」',
  },
  image: {
    label: '图片',
    focus: '补充场景细节、主体外观、构图、光线与材质',
    detail: '这是图片生成提示词：补上场景环境、主体外观细节、构图与机位、光线方向与色温、材质纹理和画风；不要写运镜、时间轴或连续动作。',
    example: '示例：用户「一只猫在窗台上晒太阳」→「一只橘猫趴在木窗台上晒太阳，午后侧光，暖色调，浅景深，写实摄影」',
  },
  video: {
    label: '视频',
    focus: '补充运镜方式、机位角度、镜头节奏与画面风格',
    detail: '这是视频生成提示词：补上运镜方式（推拉摇移跟、升降、环绕）、机位角度与景别、主体动作与运动节奏、画面风格与光线氛围；不要堆砌与动作无关的静态描写。',
    example: '示例：用户「一只猫在窗台上晒太阳」→「低机位缓慢推近木窗台上的橘猫，午后侧光斜入，猫轻轻眯眼，浅景深，写实电影感，4 秒」',
  },
  auto: {
    label: '图片或视频',
    focus: '更具体、更有画面感',
    detail: '补上画面/镜头/光线/风格/材质等可执行的细节；补细节不能和原文打架：原文是雨天就别写阳光，是夜里就别写正午，说好的色调不要反转。',
    example: '示例：用户「一只猫在窗台上晒太阳」→「一只橘猫趴在木窗台上晒太阳，午后侧光，暖色调，浅景深，写实摄影」',
  },
});

/** 按生成类型给本机小模型的系统提示词；未知类型退回 auto。
 * @param {string} [kind]
 */
export function systemPromptFor(kind) {
  const spec = KIND_PROMPTS[String(kind ?? '')] ?? KIND_PROMPTS.auto;
  return [BASE_RULES, `${spec.label}方向：${spec.detail}`, `重点：${spec.focus}。`, spec.example, '长度控制在 40–120 个汉字（英文 30–80 词）。'].join('\n');
}

/** 合并多个 AbortSignal（任一触发即触发），Node 18+ 通用。 @param {(AbortSignal | undefined)[]} signals */
export function combineSignals(signals) {
  const list = /** @type {AbortSignal[]} */ (signals.filter(Boolean));
  if (!list.length) return undefined;
  if (list.length === 1) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const ctrl = new AbortController();
  for (const s of list) {
    if (s.aborted) { ctrl.abort(s.reason); break; }
    s.addEventListener('abort', () => ctrl.abort(s.reason), { once: true });
  }
  return ctrl.signal;
}

/** 一句话版要求（兼容保留）；正式链路请用 systemPromptFor（带示例、语言与长度约束）。
 * @param {string} [kind]
 */
export function instructionFor(kind) {
  const spec = KIND_PROMPTS[String(kind ?? '')] ?? KIND_PROMPTS.auto;
  return `你是提示词助手。把这条用来生成${spec.label}的提示词改写得更好：${spec.focus}。保留原来的意思，只回答改写后的提示词本身，不要解释。`;
}

/**
 * 优化请求的用户消息拼装（唯一一份）：带风格倾向，中文原文点名要简体中文（1.5B 不点名时容易跑英文）。
 * 服务端 studio/server/ai/prompt.mjs 与测试共用，不再各抄一份正则与后缀。
 * @param {string} text @param {string} [tone]
 */
export function buildOptimizeUserContent(text, tone = '') {
  const style = String(tone ?? '').trim();
  const chinese = /[\u4e00-\u9fff]/.test(text);
  return `${text}${style ? `\n\n（风格倾向：${style}）` : ''}${chinese ? '\n\n（用简体中文输出）' : ''}`;
}

/**
 * 一段 OpenAI 兼容的 messages → 本机模型（Qwen2.5-1.5B）这一句回答。
 * 只有这一条推理入口：系统提示词由调用方（studio/server/ai/prompt.mjs）给，资产与 llama-server 进程统一在此管理。
 * @param {{ messages: { role: string, content: unknown }[], maxTokens?: number, temperature?: number, signal?: AbortSignal }} request
 * @returns {Promise<{ ok: boolean, text: string, reason: string, detail?: string }>}
 */
export async function promptChat(request) {
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  if (!messages.length) return { ok: false, text: '', reason: 'empty' };
  const state = await promptState();
  if (!state.server || !state.model) return { ok: false, text: '', reason: 'not-installed' };
  const callerSignal = request?.signal;
  const signal = combineSignals([callerSignal, AbortSignal.timeout(120_000)]);
  let entry;
  try {
    entry = await start({ signal: callerSignal });
  } catch (error) {
    if (callerSignal?.aborted) return { ok: false, text: '', reason: 'cancelled', detail: 'cancelled by caller' };
    return { ok: false, text: '', reason: 'start-failed', detail: error instanceof Error ? error.message : String(error) };
  }
  touchIdle();
  try {
    const response = await fetch(`http://127.0.0.1:${entry.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: 'local',
        messages,
        temperature: request?.temperature ?? 0.4,
        top_p: 0.9,
        max_tokens: request?.maxTokens ?? 512,
        chat_template_kwargs: { enable_thinking: false },
        stream: false,
      }),
    });
    if (!response.ok) throw new Error(`${response.status}`);
    const body = await response.json();
    const out = cleanPromptOutput(body?.choices?.[0]?.message?.content ?? '');
    return out ? { ok: true, text: out, reason: '' } : { ok: false, text: '', reason: 'empty-answer' };
  } catch (error) {
    if (callerSignal?.aborted) return { ok: false, text: '', reason: 'cancelled', detail: 'cancelled by caller' };
    return { ok: false, text: '', reason: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
}
