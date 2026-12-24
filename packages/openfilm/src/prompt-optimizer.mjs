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
 *   state()    → { platform, server, model, ready, running, phase, done, total, error }
 *   install()  → 开始下载（llama.cpp 的 Windows 包 + 权重），立刻返回，进度看 state()
 *   optimize() → 一句话 → 一条更好的提示词；没有模型/没下完就如实回 reason，不假装
 *   stop()     → 把子进程关掉（空闲十分钟自己也会关）
 *
 * 下载线路（这台机器上实测）：GitHub 本体时通时不通，权重走 hf-mirror，二进制走 gh-proxy 转发；
 * 两条都可以用环境变量换成自己的（HHAI_LLAMA_URL / HHAI_PROMPT_MODEL_URL）。
 */
import { execFile, spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

/**
 * 本机模型的目录：二进制在 bin/，权重在 models/。
 * `source` 说清是哪一份：`env`（环境变量指定）、`library`（扫描模型总目录认出的 `MX\llm`，换了电脑跟着库走）、
 * `home`（用户目录里自己下的一份）。
 * @returns {{ folder: string, source: 'env' | 'library' | 'home' }}
 */
export function promptRootInfo() {
  if (process.env.HHAI_PROMPT_HOME) return { folder: process.env.HHAI_PROMPT_HOME, source: 'env' };
  /* 搬过家的情况：扫描模型总目录认出 `MX\llm` 时，把新位置写进 prompt-home.json（setPromptHome），
     这里先认它 —— 资产在模型库里，换电脑跟着库走，不再只认用户目录那一份 */
  const pointed = promptHomePointer();
  if (pointed) return { folder: pointed, source: 'library' };
  return { folder: join(process.env.HHAI_HOME || join(homedir(), '.hhai-studio'), 'prompt'), source: 'home' };
}

/** 现在的资产目录（`promptRootInfo().folder`；只要路径的地方用它）。 */
export function promptRoot() {
  const info = promptRootInfo();
  /* 资产在共享盘（扫出来的 `MX\llm`）时：本机镜像好了就用镜像。llama-server 要从 SMB 读 1.1 GB 权重，
     冷启动实测 136 s；同一份在本机盘上，起进程只要十几秒。镜像没好就在后台抄一份，这一次仍用共享盘。 */
  if (info.source !== 'library') return info.folder;
  /* 库根就在本机盘上（比如 F:\HMXK）时不再抄一份到用户目录：那份镜像只是给共享盘（SMB，读 1.1 GB 要两分钟）提速用的，
     本机盘再抄一份既白占空间，又会让「库里换了小模型」被旧镜像挡住。 */
  if (!/^\\\\/.test(info.folder)) return info.folder;
  const home = homeRoot();
  if (mirrorReady(info.folder, home)) return home;
  void mirrorPromptAssets(info.folder, home);
  return info.folder;
}

/** 镜像的戳：抄的是谁、什么时候抄完的。 */
const MIRROR_MARK = '.hhai-prompt.json';
/** 正在抄的那一次，免得两个调用各抄一遍。 */
/** @type {Promise<string> | null} */
let mirroring = null;

/** 用户目录那一份资产（`~/.hhai-studio/prompt`）：从共享盘抄过来的镜像就放这儿。 */
function homeRoot() {
  return join(process.env.HHAI_HOME || join(homedir(), '.hhai-studio'), 'prompt');
}

/** 镜像能不能用：戳指向这份共享盘，且 llama-server 与至少一个 gguf 都在。 @param {string} shared @param {string} home */
function mirrorReady(shared, home) {
  try {
    const mark = JSON.parse(readFileSync(join(home, MIRROR_MARK), 'utf8'));
    if (String(mark.source ?? '').toLowerCase() !== String(shared).toLowerCase()) return false;
    if (!existsSync(join(home, 'bin', serverName()))) return false;
    return readdirSync(join(home, 'models')).some((one) => one.toLowerCase().endsWith('.gguf'));
  } catch {
    return false;
  }
}

/**
 * 把共享盘上的资产（bin 与 models，不含 tmp）抄到本机盘，抄完写戳。不阻塞调用方：抄不成只是没有镜像。
 * @param {string} shared @param {string} [home]
 * @returns {Promise<string>} 镜像目录，抄不成时空串
 */
export function mirrorPromptAssets(shared, home = homeRoot()) {
  if (mirroring) return mirroring;
  if (process.platform !== 'win32' || !shared) return Promise.resolve('');
  if (mirrorReady(shared, home)) return Promise.resolve('');
  mirroring = (async () => {
    let failed = false;
    for (const part of ['bin', 'models']) {
      const ok = await new Promise((done) => {
        const child = spawn('robocopy', [join(shared, part), join(home, part), '/E', '/MT:8', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1'], {
          windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
        });
        child.on('error', () => done(false));
        child.on('exit', (code) => done(code !== null && code <= 7));
      });
      if (!ok) failed = true;
    }
    mirroring = null;
    if (failed) return '';
    try {
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, MIRROR_MARK), `${JSON.stringify({ source: shared, at: new Date().toISOString() }, null, 2)}\n`);
    } catch { /* 戳写不下去：下次再抄一遍 */ }
    return home;
  })();
  return mirroring;
}

/** 指向「提示词助手资产在哪」的那个小文件（与 prefs.json 同一个 home 目录）。 */
function pointerFile() {
  return join(process.env.HHAI_HOME || join(homedir(), '.hhai-studio'), 'prompt-home.json');
}

/** 指针文件里写的目录；没有、坏了、或那个目录已经不在了，都当没写。 */
export function promptHomePointer() {
  try {
    const said = JSON.parse(readFileSync(pointerFile(), 'utf8'));
    const folder = said && typeof said.folder === 'string' ? said.folder : '';
    if (folder && existsSync(join(folder, 'bin')) || folder && existsSync(join(folder, 'models'))) return folder;
  } catch { /* 没有这个文件 */ }
  return '';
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
  bytes: 986000000,
  urls: [
    'https://hf-mirror.com/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
    'https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
  ],
};
const PRIMARY_MODEL = /qwen2[._]?5[-_. ]?1[._]?5b/i;

/** 下载线路：GitHub 原地，与一台中转（gh-proxy 只改前缀，路径照旧）。 */
const GH = 'https://github.com/ggml-org/llama.cpp';
const GH_MIRRORS = ['https://gh-proxy.com/', ''];

/** 一次装到一半的进度（`promptState()` 原样给页面看）。 */
/** @type {{ phase: 'server' | 'model' | 'unpack' | 'done' | 'failed' | 'idle', done: number, total: number, error?: string } | null} */
let job = null;

/** 跑着的那个子进程，和它的端口。 */
/** @type {{ child: import('node:child_process').ChildProcess, port: number, log: string, ready: Promise<unknown> } | null} */
let running = null;
/** 空闲多久自己关掉（毫秒）：十分钟没人问就不占显存。 */
const IDLE_MS = 10 * 60 * 1000;
/** @type {NodeJS.Timeout | null} */
let idleTimer = null;

/**
 * 问一个路径在不在（文件）。
 * @param {string} path
 */
async function fileAt(path) {
  try {
    return (await stat(path)).isFile() ? path : null;
  } catch {
    return null;
  }
}

/** 自己的目录里那个 llama-server（先找 bin/，再找 bin/ 下面一层、资产目录下面一层，zip 解出来的层级不固定）。 */
async function findOwnServer() {
  const root = promptRoot();
  const direct = await fileAt(join(root, 'bin', serverName()));
  if (direct) return direct;
  for (const at of [join(root, 'bin'), root]) {
    let entries = [];
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const hit = await fileAt(join(at, entry.name, serverName()));
      if (hit) return hit;
    }
  }
  return null;
}

/** PATH 里的 llama-server（用户自己装过一份的话，直接用，不再下载）。 */
function pathServer() {
  if (process.env.HHAI_LLAMA_SERVER) return process.env.HHAI_LLAMA_SERVER;
  const dirs = String(process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':');
  const name = serverName();
  return dirs.map((dir) => join(dir, name)).find((path) => existsSync(path)) ?? null;
}

/**
 * 权重：环境变量 → `models/` 里那份 Qwen2.5-1.5B（两层内都找，文件名大小写/分隔符随意）；
 * 没有就返回 null，让上层去下这一份。别的 .gguf 一概不认——宁可重下，也不静默降级。
 * 谁把权重按型号分了子目录，也照样认。
 */
async function findModel() {
  if (process.env.HHAI_PROMPT_MODEL) return process.env.HHAI_PROMPT_MODEL;
  const root = promptRoot();
  /** @type {string[]} */
  const found = [];
  /** @param {string} at @param {number} depth */
  const walk = async (at, depth) => {
    let entries = [];
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (depth > 0) await walk(join(at, entry.name), depth - 1);
        continue;
      }
      if (entry.name.toLowerCase().endsWith('.gguf')) found.push(join(at, entry.name));
    }
  };
  await walk(join(root, 'models'), 2);
  if (!found.length) await walk(root, 1);
  if (!found.length) return null;
  return found.find((path) => PRIMARY_MODEL.test(path)) ?? null;
}

/** 现在的状态：有没有二进制、有没有权重、在不在跑、装到哪一步、资产是哪一份（页面照着说）。 */
export async function promptState() {
  const info = promptRootInfo();
  const own = await findOwnServer();
  const server = process.env.HHAI_LLAMA_SERVER && await fileAt(process.env.HHAI_LLAMA_SERVER) || own || pathServer();
  const model = await findModel();
  return {
    ok: true,
    platform: process.platform,
    server: server ?? null,
    model,
    modelId: DEFAULT_MODEL.id,
    /** 资产目录（模型库里那一份就是 `MX\llm`） */
    folder: info.folder,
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

/** 问 llama.cpp 最新的 release 列表（走中转，GitHub 的 API 容易限流）。 */
async function releases() {
  /** @type {string | null} */
  let last = null;
  for (const mirror of GH_MIRRORS) {
    try {
      const response = await fetch(`${mirror}https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8`, {
        headers: { 'User-Agent': 'HHAIStudio', Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`${response.status}`);
      return await response.json();
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(last ?? 'release list failed');
}

/** 装：二进制 + 权重。同一时间只跑一个；装好了再点就是重装。 */
export function promptInstall() {
  if (job && job.phase !== 'done' && job.phase !== 'failed') return promptState();
  job = { phase: 'server', done: 0, total: 0 };
  void (async () => {
    const root = promptRoot();
    const work = join(root, 'tmp');
    await mkdir(join(root, 'bin'), { recursive: true });
    await mkdir(join(root, 'models'), { recursive: true });
    await mkdir(work, { recursive: true });
    try {
      if (!(await findOwnServer()) && !pathServer()) {
        const list = await releases();
        const asset = pickWindowsAsset(list, process.platform === 'win32' ? 'vulkan' : 'cpu');
        if (!asset) throw new Error('no windows build in the latest releases');
        const zip = join(work, asset.name);
        const urls = GH_MIRRORS.map((mirror) => (mirror ? `${mirror}https://github.com/ggml-org/llama.cpp/releases/download/${asset.tag}/${asset.name}` : asset.url));
        await downloadFrom(urls, zip, (done, total) => { job = { phase: 'server', done, total }; });
        job = { phase: 'unpack', done: 1, total: 1 };
        await unzip(zip, join(root, 'bin'));
        await rm(zip, { force: true });
        if (!(await findOwnServer())) throw new Error('llama-server not found after unpack');
      }
      const model = await findModel();
      if (!model) {
        const urls = process.env.HHAI_PROMPT_MODEL_URL ? [process.env.HHAI_PROMPT_MODEL_URL] : DEFAULT_MODEL.urls;
        const dest = join(root, 'models', DEFAULT_MODEL.file);
        const part = `${dest}.part`;
        await downloadFrom(urls, part, (done, total) => { job = { phase: 'model', done, total: total || DEFAULT_MODEL.bytes }; });
        /* 下下来的比清单上少一截就是没下完（断在半路又被当成下完了）：宁可报错，也不拿一个残废的权重去跑 */
        const got = (await stat(part)).size;
        if (got < DEFAULT_MODEL.bytes * 0.9) throw new Error(`model incomplete: ${got} of ${DEFAULT_MODEL.bytes} bytes`);
        await rm(dest, { force: true });
        await rename(part, dest);
      }
      job = { phase: 'done', done: 1, total: 1 };
    } catch (error) {
      job = { phase: 'failed', done: job?.done ?? 0, total: job?.total ?? 0, error: error instanceof Error ? error.message : String(error) };
    }
  })();
  return promptState();
}

/** 一个空闲端口：从 8188 往上试（和 ComfyUI 的默认端口错开）。 */
async function freePort() {
  const net = await import('node:net');
  for (let port = 8188; port < 8230; port += 1) {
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

/** 把子进程起起来，等它说 health 好了。 */
async function start() {
  /* 已经起着的：等它这一份加载完再用。以前这里直接返回，对话框一开就 warm、人紧接着点「优化」时，
     后来的人拿着一个还在加载的进程就去请求，会被判成失败 —— 明明再等十几秒就能出结果 */
  if (running) {
    await running.ready;
    if (!running) throw new Error('model did not start');
    return running;
  }
  const state = await promptState();
  if (!state.server || !state.model) throw new Error('not-installed');
  const port = await freePort();
  const child = spawn(/** @type {string} */ (state.server), serverArgs(/** @type {string} */ (state.model), port), {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  /** @type {{ child: import('node:child_process').ChildProcess, port: number, log: string, ready: Promise<unknown> }} */
  const entry = { child, port, log: '', ready: Promise.resolve() };
  const keep = (/** @type {unknown} */ chunk) => { entry.log = (entry.log + String(chunk)).slice(-4000); };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  child.once('exit', () => { if (running === entry) running = null; });
  running = entry;
  /* 就绪的这一份同时给后来的人等（warm 与「优化」不打架）；失败就把这一份收掉，下一次重新起 */
  entry.ready = (async () => {
    /* 首次加载要读近 1 GB 权重，碰上杀毒扫描 / 磁盘忙会慢到一两分钟（实测有过 121 s），
       所以给到 5 分钟；进程自己退了就立刻判失败，不干等 */
    const started = Date.now();
    const until = started + 300_000;
    while (Date.now() < until) {
      if (!running) break;
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) {
          const body = await response.json().catch(() => ({}));
          if (body?.status === 'ok' || body?.status === 'no slot available') return entry;
        }
      } catch {
        /* 还在起，接着等 */
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    stop();
    const waited = Math.round((Date.now() - started) / 1000);
    throw new Error(`model did not start（等了 ${waited} s）${entry.log ? `: ${entry.log.trim().split('\n').slice(-3).join(' / ')}` : ''}`);
  })();
  await entry.ready;
  return entry;
}

/** 关掉子进程（页面关窗、空闲超时都走这里）。 */
export function stop() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const entry = running;
  running = null;
  if (!entry) return { ok: true };
  try {
    entry.child.kill();
  } catch {
    /* 已经没了 */
  }
  return { ok: true };
}

/** 空闲就自己关：下一次问的时候重新起（冷启动 2–4 秒，能接受，换来不常驻显存）。 */
function touchIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stop(), IDLE_MS);
  idleTimer.unref?.();
}

/** 系统提示词：只改写，不发挥；用哪种语言，按用户原文来。
 *  0.6B 这一档光说要求会跑英文、会多加主体，所以固定带一条示例（实测同一句「一只猫…」：不加示例输出英文，加了就是中文且更像一条提示词）。 */
const SYSTEM = [
  '你是视频/图片生成提示词的改写器。用户给你一句话（中文或英文），你把它改写成一条更具体、可直接用于生成模型的提示词。',
  '要求：保留用户原意和主体，补上画面/镜头/光线/风格/材质等可执行的细节；不要添加用户没提的主体；',
  '补细节不能和原文打架：原文是雨天就别写阳光，是夜里就别写正午，说好的色调不要反转；原文已经明确的，照原样保留。',
  '只输出改写后的那一条，不要解释、不要客套、不要列条目；用户写中文就输出简体中文。',
  '示例：用户「一只猫在窗台上晒太阳」→「一只橘猫趴在木窗台上晒太阳，午后侧光，暖色调，浅景深，写实摄影」',
  '长度控制在 40–120 个汉字（英文 30–80 词）。',
].join('\n');

/**
 * 先把它叫醒：对话框一打开就开始加载，用户还在打字的时候模型已经在显卡里了（第一次改写不用等十来秒）。
 * 叫不醒也不报错——真正的错在 optimize() 里说清楚。
 */
export async function promptWarm() {
  try {
    const state = await promptState();
    if (!state.ready) return { ok: false, reason: 'not-installed' };
    await start();
    touchIdle();
    return { ok: true, reason: '' };
  } catch (error) {
    return { ok: false, reason: 'start-failed', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 一段 OpenAI 兼容的 messages → 模型这一句回答。
 *
 * 与 promptOptimize 走同一个 llama-server（同一个模型、同一份资产、同一个别的空闲关停），
 * 区别只在系统提示词由调它的人给：AI 页的「提示词助手」（studio/server/ai/prompt.mjs 的
 * `local-qwen` 那一档）要把自己的技能要求（skills.mjs 的优化技能）当系统提示词，
 * 翻译与反推也各有各的说法 —— 那几件事不能用写死的那一条 SYSTEM。
 * @param {{ messages: { role: string, content: unknown }[], maxTokens?: number, temperature?: number }} request
 * @returns {Promise<{ ok: boolean, text: string, reason: string, detail?: string }>}
 */
export async function promptChat(request) {
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  if (!messages.length) return { ok: false, text: '', reason: 'empty' };
  const state = await promptState();
  if (!state.server || !state.model) return { ok: false, text: '', reason: 'not-installed' };
  let entry;
  try {
    entry = await start();
  } catch (error) {
    return { ok: false, text: '', reason: 'start-failed', detail: error instanceof Error ? error.message : String(error) };
  }
  touchIdle();
  try {
    const response = await fetch(`http://127.0.0.1:${entry.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120_000),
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
    return { ok: false, text: '', reason: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 一句话 → 一条更好的提示词。
 * @param {{ text?: string, tone?: string }} [request]
 */
export async function promptOptimize(request) {
  const text = String(request?.text ?? '').trim();
  if (!text) return { ok: false, text: '', reason: 'empty' };
  const state = await promptState();
  if (!state.server || !state.model) return { ok: false, text: '', reason: 'not-installed' };
  let entry;
  try {
    entry = await start();
  } catch (error) {
    return { ok: false, text: '', reason: 'start-failed', detail: error instanceof Error ? error.message : String(error) };
  }
  touchIdle();
  const style = String(request?.tone ?? '').trim();
  /* 中文原文就点名要中文：这一档的模型不点名时有一半会跑英文 */
  const chinese = /[\u4e00-\u9fff]/.test(text);
  const user = `${text}${style ? `\n\n（风格倾向：${style}）` : ''}${chinese ? '\n\n（用简体中文输出）' : ''}`;
  try {
    const response = await fetch(`http://127.0.0.1:${entry.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        model: 'local',
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
        temperature: 0.4,
        top_p: 0.9,
        max_tokens: 512,
        chat_template_kwargs: { enable_thinking: false },
        stream: false,
      }),
    });
    if (!response.ok) throw new Error(`${response.status}`);
    const body = await response.json();
    const raw = body?.choices?.[0]?.message?.content ?? '';
    const out = cleanPromptOutput(raw);
    return out ? { ok: true, text: out, reason: '' } : { ok: false, text: '', reason: 'empty-answer' };
  } catch (error) {
    return { ok: false, text: '', reason: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
}
