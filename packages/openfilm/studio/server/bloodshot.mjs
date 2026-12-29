// @ts-check
/**
 * 画布「程序化影片」节点背后的引擎：Bloodshot（MIT，code-first 的 GPU 影视引擎）。
 *
 * 它不是一个网页，也不是一个可内嵌的窗口，而是一族**编译好的原生影片程序**（一个 film = 一个 exe，约 6 MB），
 * 每帧是「纳秒时间戳 → 一帧」的纯函数，确定性渲染；所以我们只做「进程外调用」：
 *
 *   1. 定位运行时：`HHAI_BLOODSHOT_ROOT` → 随包 `resources/bloodshot` → 开发者机器的 checkout `target/win`；
 *   2. 列片：`<root>/films/*.exe`（没有 `films` 目录就扫 `<root>/*.exe`），每片的参数用 `--params` 问它自己，
 *      不需要编译器、不需要源码 —— 这就是「端用户机器不装编译链也能用」的支点；
 *   3. 渲染：`film.exe -o <out>.mp4 --size WxH --fps N --backend nvenc`，进度从 stderr 的
 *      `render: frame 45/60 (75%, ~0.1 fps, 302100 ms)` 逐行解析出来；取消就是 kill 子进程；
 *   4. 产物是普通 mp4，交给画布/时间轴那条既有的「素材落库」通道，和 BAE 动效一个模式。
 *
 * 实测（RTX 2060 12 GB / Win10，celadon 2 秒片）：
 *   1080p 48 spp 快门 auto ≈ 6.0 s/帧（0.1 fps）；1080p 16 spp ≈ 1.1–2.5 s/帧；720p 16 spp 快门 1 ≈ 0.55 s/帧；
 *   显存峰值 2053 MB、进程内存 602 MB。所以预览档要小、成片档要久，UI 上必须先把预计耗时说出来。
 *
 * 许可红线：FFmpeg 必须是 **lgpl** 构建（GPL 版含 libx264/libx265，违反本项目的依赖白名单），
 * 因此软件编码不可用，编码只能 `--backend nvenc`（N 卡）或 `mf`（Media Foundation）。
 *
 * @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';

import { json } from './http.mjs';
import { projectById } from './projects.mjs';

/** 工程里的落点：和生图、生片一样放 `assets/`，工程目录的监视器一有新文件就通知界面刷新素材列表。 */
const BLOOD_ASSETS = 'assets/blood';

/** 生成器记录的上限：工程里只留最近这么多条（渲染一次记一条；旧版本的文件不删，只是不再记它的参数）。 */
const GENERATORS_MAX = 200;

/**
 * 生成器索引文件（工程相对）：`assets/blood/.generators.json`。以 `.` 开头 —— 素材面板（files.mjs 的 listFiles）
 * 只列不带点的文件，索引就不会以「JSON」的样子混进用户的素材里；它是给界面读的参数旁挂表，不是素材。
 */
const GENERATOR_FILE = '.generators.json';

/** 早一版的索引名（不带点，会出现在素材列表里）：读到就照用，下一次写入随手删掉。 */
const GENERATOR_FILE_LEGACY = 'generators.json';

/**
 * 一次渲染的参数与产物绑在一起：**片段本身是普通视频片段**，参数旁挂在这个索引里。
 * 这样 film.html 的字段白名单一个字都不用改，老工程、CLI、导出、缩略图全部照旧。
 * @typedef {Object} GeneratorRecord
 * @property {string} path 产物（工程相对，`assets/blood/xxx.mp4`）
 * @property {string} film 模板 id
 * @property {string} quality `draft` / `preview` / `final`
 * @property {string} [size] `1280x720`
 * @property {number} [fps]
 * @property {Record<string, number>} [params] 面板上调的值（`--set` 的来源）
 * @property {number} [ms] 这次渲染用了多久
 * @property {string} [at] 什么时候渲的（ISO）
 * @property {boolean} [verifySkipped] 上游预检被跳过（自动重跑过一次）
 */

/** @param {string} projectPath */
export function generatorIndexPath(projectPath) {
  return join(projectPath, BLOOD_ASSETS, GENERATOR_FILE);
}

/** 早一版的名字，读的时候退一步用它（老工程不用迁移也能认出自己渲过什么）。 @param {string} projectPath */
function legacyGeneratorIndexPath(projectPath) {
  return join(projectPath, BLOOD_ASSETS, GENERATOR_FILE_LEGACY);
}

/**
 * 工程里记着的生成器，新→旧；文件没有、坏了都当空，不让索引挡住渲染。
 * @param {string} projectPath
 * @returns {Promise<GeneratorRecord[]>}
 */
export async function readGenerators(projectPath) {
  const parsed = await readIndex(generatorIndexPath(projectPath)) ?? await readIndex(legacyGeneratorIndexPath(projectPath));
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  return /** @type {GeneratorRecord[]} */ (items.filter((/** @type {any} */ one) => one && typeof one.path === 'string' && one.path));
}

/** One index file as JSON, or null when it is not there or not whole. @param {string} file */
async function readIndex(/** @type {string} */ file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 记一条（同路径覆盖）；先写临时文件再改名，进程被杀也读不到半截 JSON。
 * 写的是隐藏的新名，并清掉早一版那个会出现在素材列表里的 `generators.json`。
 * @param {string} projectPath
 * @param {GeneratorRecord} item
 * @returns {Promise<GeneratorRecord[]>} 记完的清单（新→旧）
 */
export async function rememberGenerator(projectPath, item) {
  const file = generatorIndexPath(projectPath);
  await mkdir(dirname(file), { recursive: true });
  const kept = (await readGenerators(projectPath)).filter((one) => one.path !== item.path);
  const next = [{ ...item }, ...kept].slice(0, GENERATORS_MAX);
  const temp = `${file}.tmp`;
  await writeFile(temp, JSON.stringify({ version: 1, items: next }, null, 1), 'utf8');
  await rename(temp, file);
  rmSync(legacyGeneratorIndexPath(projectPath), { force: true });
  return next;
}


/**
 * 一版被「按这些参数重渲」替换掉的成片：从索引里去掉它的参数记录，工程里没别的片段还在用它时把文件也删了。
 *
 * 替换（ProjectView 的 addBloodMade）只改片段已有的 `src`，旧 mp4 就此没有片段再用 —— 留着就是每次重渲多一份
 * 几百 KB 到几 MB 的孤儿。但**复制过片段**（同一个 src 出现在两条片段里）时它还在用，所以先看 film.html 里
 * 这个路径还出现几次：0 次才删文件；索引条目无论如何都删（那条片段已经是新成片了）。
 * @param {string} projectPath
 * @param {string} relPath 工程相对路径（`assets/blood/xxx.mp4`）
 * @returns {Promise<{ removed: boolean, stillUsed?: boolean, why?: string }>}
 */
export async function discardGenerator(projectPath, relPath) {
  const wanted = String(relPath ?? '').replace(/\\/g, '/').trim();
  /* 只认自己的产物目录：这个口子能删文件，越界的一律不碰 */
  if (!wanted.startsWith(`${BLOOD_ASSETS}/`) || wanted.includes('..') || !/\.mp4$/i.test(wanted)) {
    return { removed: false, why: 'not a bloodshot render' };
  }
  const file = generatorIndexPath(projectPath);
  const before = await readGenerators(projectPath);
  const kept = before.filter((one) => one.path !== wanted);
  /* 本来就没记过它：不凭空写一个空索引出来 */
  if (before.length !== kept.length) {
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await writeFile(temp, JSON.stringify({ version: 1, items: kept }, null, 1), 'utf8');
    await rename(temp, file);
    rmSync(legacyGeneratorIndexPath(projectPath), { force: true });
  }
  /* 还有片段在用这份文件吗（film.html 里 src 引用了它几次）：有就不删，别把工程里的画面弄黑 */
  const html = await readFile(join(projectPath, 'film.html'), 'utf8').catch(() => '');
  const quoted = new RegExp(`src=["']${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'g');
  const stillUsed = (html.match(quoted) ?? []).length > 0;
  if (stillUsed) return { removed: false, stillUsed: true };
  const onDisk = join(projectPath, wanted);
  if (!existsSync(onDisk)) return { removed: false, why: 'not on disk' };
  try {
    rmSync(onDisk, { force: true });
    return { removed: true };
  } catch {
    return { removed: false, why: 'could not delete' };
  }
}

/** 一份请求体（JSON；空/坏都是空对象）。 @param {Req} req */
function readJson(req) {
  return new Promise((done) => {
    let text = '';
    req.on('data', (chunk) => { text += chunk; if (text.length > 1 << 20) req.destroy(); });
    req.on('end', () => { try { done(JSON.parse(text || '{}')); } catch { done({}); } });
  });
}

/**
 * 渲染产物落在哪：给了 `projectId` 就落进那个工程的 `assets/blood/`，返回工程相对路径（界面按它取文件）；
 * 没有工程（命令行/冒烟测试）就落在 Studio 自己的 `blood-renders/`。
 * @param {{ projectId?: string, name?: string, film: string }} opts
 * @param {string} dataDir
 */
export async function planOutput(opts, dataDir) {
  /* 只洗掉文件名里不能有的字符（路径分隔符、Windows 保留字符、空白）；中文照留，人看得懂 */
  const clean = (/** @type {unknown} */ value) => String(value ?? '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '');
  const film = clean(opts.film).slice(0, 60) || 'film';
  const name = clean(opts.name).slice(0, 40);
  const file = `${name ? `${name}-` : ''}${film}-${Date.now().toString(36)}.mp4`;
  if (opts.projectId) {
    const project = await projectById(String(opts.projectId)).catch(() => null);
    if (project?.path) {
      const dir = join(project.path, BLOOD_ASSETS);
      await mkdir(dir, { recursive: true });
      /* 先写成点开头的半成品：影片自己还会在它后面挂 `.bloodshot-tmp.mp4`，两个名字都以点开头，工程的素材面板
         就不列半成品（files.mjs 不列点开头的名字）；渲完再改成正式名字，面板只看见成一整条的那一次。 */
      return { out: join(dir, `.${file}.part.mp4`), path: `${BLOOD_ASSETS}/${file}`, final: join(dir, file), projectPath: project.path };
    }
  }
  const dir = join(dataDir, 'blood-renders');
  await mkdir(dir, { recursive: true });
  return { out: join(dir, file), path: '' };
}

/** 编码后端：lgpl 的 FFmpeg 没有 libx264，所以只有硬编两条路。 */
export const BACKENDS = ['nvenc', 'mf', 'auto'];
/** 画质档：先把「多久出一帧」摆明，别让人以为点了就出。 */
export const QUALITY = {
  draft: { spp: 16, shutterSamples: 1 },
  preview: { spp: 24, shutterSamples: 2 },
  final: { spp: 48, shutterSamples: 'auto' }
};

/** 一条影片参数（`--params` 的一行解析出来的）。 */
/**
 * @typedef {Object} FilmParam
 * @property {string} name
 * @property {string} kind
 * @property {number} value
 * @property {number} default
 * @property {number} min
 * @property {number} max
 * @property {string} unit
 * @property {number | null} durationMs
 * @property {string} help
 */

/** 渲染一次的选项。 */
/**
 * @typedef {Object} RenderOpts
 * @property {string} out
 * @property {string} [size]
 * @property {number} [fps]
 * @property {number} [spp]
 * @property {number | string} [shutterSamples]
 * @property {string} [backend]
 * @property {Record<string, string | number>} [sets]
 */

/** 渲染进度。 */
/**
 * @typedef {Object} RenderProgress
 * @property {number} frame
 * @property {number} total
 * @property {number} percent
 * @property {number} fps
 * @property {number} elapsedMs
 */

/**
 * 解析 `--params` 的整段输出。
 * @param {string} text
 * @returns {FilmParam[]}
 */
export function parseFilmParams(text) {
  /** @type {FilmParam[]} */
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('usage') || line.startsWith('-')) continue;
    const m = /^([A-Za-z_][\w]*)=(-?[\d.]+)(ms)?\s*\((.*?)\)\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, name, value, unitMark, inside, help] = m;
    const parts = inside.split(';').map((one) => one.trim());
    const kind = (parts[0] ?? '').trim();
    /** @param {string} label */
    const pick = (label) => {
      const hit = parts.find((one) => one.startsWith(label));
      return hit ? Number(hit.slice(label.length).trim().replace(/ms$/, '')) : NaN;
    };
    const range = parts.find((one) => /^-?[\d.]+\.\.-?[\d.]+(ms)?$/.test(one));
    const [min, max] = range ? range.replace(/ms$/, '').split('..').map(Number) : [NaN, NaN];
    const duration = parts.find((one) => one.startsWith('duration'));
    out.push({
      name,
      kind,
      value: Number(value),
      default: pick('default'),
      min,
      max,
      unit: unitMark ? 'ms' : '',
      durationMs: duration ? Number(duration.replace(/[^\d.]/g, '')) : null,
      help: help.trim()
    });
  }
  return out;
}

/**
 * `film.exe -o` 的参数表。`--set` 改参数不需要重编译，这是「参数面板」能便宜做的原因。
 * @param {RenderOpts & { noVerify?: boolean }} opts
 * @returns {string[]}
 */
export function renderArgs(opts) {
  const args = ['-o', opts.out];
  if (opts.size) args.push('--size', opts.size);
  if (opts.fps) args.push('--fps', String(opts.fps));
  if (opts.backend && opts.backend !== 'auto') args.push('--backend', opts.backend);
  if (opts.shutterSamples != null && opts.shutterSamples !== 'auto') args.push('--shutter-samples', String(opts.shutterSamples));
  /* 上游的 CPU 预检（verify）会在「快镜头 / 绘制超出舞台」时报 clip_violation、blur_strobe_risk 直接拒绝渲染。
     copper_relay 这类片子在 720p 就会这样，不是画面真的坏了：预检不过时由下面重新起一次带 `--no-verify` 的渲染。 */
  if (opts.noVerify) args.push('--no-verify');
  /* spp 不是命令行开关，是环境变量 BLOODSHOT_SPP（实测 `--spp` 会被当成位置参数报错） */
  for (const [key, value] of Object.entries(opts.sets ?? {})) args.push('--set', `${key}=${value}`);
  return args;
}

/** 渲染时额外的环境变量（spp 在这里）。 */
/**
 * @param {{ spp?: number }} opts
 * @param {NodeJS.ProcessEnv} [base]
 */
export function renderEnv(opts, base = process.env) {
  const env = { ...base };
  if (opts.spp) env.BLOODSHOT_SPP = String(opts.spp);
  return env;
}

/**
 * `render: frame 45/60 (75%, ~0.1 fps, 302100 ms)` → 进度。
 * @param {string} line
 * @returns {RenderProgress | null}
 */
export function parseRenderLine(line) {
  const m = /frame\s+(\d+)\/(\d+)\s*\((\d+)%,\s*~([\d.]+)\s*fps,\s*(\d+)\s*ms\)/.exec(String(line ?? ''));
  if (!m) return null;
  return { frame: Number(m[1]), total: Number(m[2]), percent: Number(m[3]), fps: Number(m[4]), elapsedMs: Number(m[5]) };
}

/**
 * 找运行时。三处：环境变量、随包 resources、开发者 checkout。
 * 同时给出 DLL 所在目录（`bin` 或 `win/bin`）——影片 exe 靠它找 wgpu_native 与 FFmpeg，
 * 不塞进 PATH 就会 0xC0000135（STATUS_DLL_NOT_FOUND），这是实测踩到的坑。
 * @param {{ env?: NodeJS.ProcessEnv, resourcesPath?: string, extra?: string[] }} [opts]
 */
export function locateBloodshot(opts = {}) {
  const env = opts.env ?? process.env;
  const candidates = [
    env.HHAI_BLOODSHOT_ROOT,
    opts.resourcesPath ? join(opts.resourcesPath, 'bloodshot') : '',
    ...(opts.extra ?? [])
  ].filter((one) => one && String(one).trim());
  const noBin = { root: '', films: '', bin: '' };
  for (const root of candidates) {
    const dir = /** @type {string} */ (root);
    if (!existsSync(dir)) continue;
    if (!statSync(dir).isDirectory()) continue;
    const bin = [join(dir, 'bin'), join(dir, 'win', 'bin')].find((one) => existsSync(one)) ?? '';
    const filmsDir = join(dir, 'films');
    if (existsSync(filmsDir)) return { root: dir, films: filmsDir, bin };
    return { root: dir, films: dir, bin };
  }
  return noBin;
}

/**
 * 列片：一个 film 就是一个 exe（不认其它 exe，免得把 ffmpeg 之类当成片）。
 * @param {string} dir
 */
export function filmsIn(dir) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => extname(name).toLowerCase() === '.exe')
    .filter((name) => !/^(ffmpeg|ffprobe|blood|wgpu)/i.test(name))
    .map((name) => ({ name, id: basename(name, extname(name)), path: join(dir, name), bytes: statSync(join(dir, name)).size }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 跑一次渲染。进度回调逐行给，取消用 AbortSignal。
 * @param {{ exe: string, args: string[], env?: NodeJS.ProcessEnv, bin?: string, cwd?: string, timeoutMs?: number, signal?: AbortSignal, onProgress?: (p: ReturnType<typeof parseRenderLine>) => void, log?: (line: string) => void }} opts
 * @returns {Promise<{ code: number, log: string }>}
 */
export function runFilm(opts) {
  return new Promise((done, fail) => {
    /* DLL 目录进 PATH：不然影片 exe 起不来（0xC0000135） */
    const env = { ...(opts.env ?? process.env) };
    if (opts.bin) env.PATH = `${opts.bin};${env.PATH ?? ''}`;
    /* 影片程序自己的 stdout 整场都要读（中途关管道它可能写失败），所以两面都收到字符串里 */
    const child = spawn(opts.exe, opts.args, {
      cwd: opts.cwd ?? dirname(opts.exe),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let text = '';
    /* 整场输出也要留一份：行被拆掉分发了，失败时若只看残留（多半是空的），错误消息就成了
       「渲染失败（退出码 1）：」后面什么都没有 —— verify 拒绝的原因也就丢了，回退重渲还认不出来 */
    let all = '';
    /** @param {string | Buffer} chunk */
    const take = (chunk) => {
      const piece = String(chunk);
      all += piece;
      text += piece;
      const lines = text.split(/\r?\n/);
      text = /** @type {string} */ (lines.pop());
      for (const line of lines) {
        const progress = parseRenderLine(line);
        if (progress && opts.onProgress) opts.onProgress(progress);
        if (opts.log) opts.log(line);
      }
    };
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = opts.timeoutMs ? setTimeout(() => { child.kill(); fail(new Error('渲染超时')); }, opts.timeoutMs) : null;
    const abort = () => { child.kill(); fail(new Error('已取消')); };
    opts.signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => { if (timer) clearTimeout(timer); fail(error); });
    child.on('exit', (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', abort);
      const whole = all.trim();
      if (code === 0) done({ code: 0, log: whole });
      else fail(new Error(`渲染失败（退出码 ${code}）：${whole.slice(-600)}`));
    });
  });
}

/** 现在是哪一次渲染（页面轮询进度用；同一时刻只允许一个，由 GPU 独占决定）。 */
/** @type {RenderJob | null} */
let current = null;

/** 一次在跑的渲染。 */
/**
 * @typedef {Object} RenderJob
 * @property {string} id
 * @property {string} tag
 * @property {string} film
 * @property {string} out
 * @property {RenderProgress | null} progress
 * @property {number} startedAt
 * @property {AbortController} controller
 */

/**
 * 路由：`/api/bloodshot/...`。
 * @param {Req} req @param {Res} res @param {string[]} parts
 * @param {{ dataDir: string, log?: (line: string) => void, extra?: string[] }} deps
 */
export async function bloodshotRoute(req, res, parts, deps) {
  const found = locateBloodshot({ resourcesPath: /** @type {any} */ (process).resourcesPath, extra: deps.extra });
  const films = filmsIn(found.films);

  if (parts[0] === undefined || parts[0] === 'films') {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    return json(res, 200, {
      ready: Boolean(found.root) && films.length > 0,
      root: found.root,
      films: films.map((one) => ({ id: one.id, name: one.name, bytes: one.bytes }))
    });
  }

  if (parts[0] === 'params' && parts[1]) {
    const film = films.find((one) => one.id === decodeURIComponent(/** @type {string} */ (parts[1])));
    if (!film) return json(res, 404, { error: 'no such film' });
    const text = await new Promise((done) => {
      const child = spawn(film.path, ['--params'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      child.stdout?.on('data', (chunk) => { out += chunk; });
      child.stderr?.on('data', (chunk) => { out += chunk; });
      child.on('exit', () => done(out));
      child.on('error', () => done(''));
    });
    return json(res, 200, { id: film.id, params: parseFilmParams(text) });
  }

  /* 工程里记着的生成器（新→旧）：检查器按片段路径反查它，才知道这条片段是哪个模板、什么参数渲出来的 */
  if (parts[0] === 'generators') {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    const ask = new URL(String(req.url ?? ''), 'http://studio').searchParams.get('projectId') ?? '';
    const project = ask ? await projectById(ask).catch(() => null) : null;
    return json(res, 200, { items: project?.path ? await readGenerators(project.path) : [] });
  }

  /* 一版被替换掉的成片：删它的参数记录；工程里没人再用这个文件就删文件（见 discardGenerator） */
  if (parts[0] === 'discard') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const body = /** @type {{ projectId?: string, path?: string }} */ (await readJson(req));
    const project = body.projectId ? await projectById(String(body.projectId)).catch(() => null) : null;
    if (!project?.path) return json(res, 400, { error: 'no such project' });
    return json(res, 200, await discardGenerator(project.path, String(body.path ?? '')));
  }

  if (parts[0] === 'state') {    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    return json(res, 200, current
      ? { running: true, id: current.id, tag: current.tag, film: current.film, out: current.out, progress: current.progress, startedAt: current.startedAt }
      : { running: false });
  }

  if (parts[0] === 'cancel') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    if (!current) return json(res, 200, { cancelled: false });
    current.controller.abort();
    return json(res, 200, { cancelled: true });
  }

  if (parts[0] === 'render') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    /** @type {{ film?: string, out?: string, projectId?: string, tag?: string, name?: string, size?: string, fps?: number, quality?: keyof typeof QUALITY, spp?: number, shutterSamples?: number | 'auto', backend?: string, sets?: Record<string, number>, params?: Record<string, number>, remember?: boolean }} */
    const body = /** @type {any} */ (await new Promise((done) => {
      let text = '';
      req.on('data', (chunk) => { text += chunk; if (text.length > 1 << 20) req.destroy(); });
      req.on('end', () => { try { done(JSON.parse(text || '{}')); } catch { done({}); } });
    }));
    const film = films.find((one) => one.id === String(body.film ?? ''));
    if (!film) return json(res, 404, { error: 'no such film' });
    if (current) return json(res, 409, { error: 'busy', id: current.id });
    const preset = QUALITY[body.quality ?? 'preview'] ?? QUALITY.preview;
    const plan = body.out
      ? { out: resolve(String(body.out)), path: '' }
      : await planOutput({ projectId: body.projectId, name: body.name, film: film.id }, deps.dataDir);
    const out = plan.out;
    const controller = new AbortController();
    /** @type {RenderJob} */
    const job = { id: `${film.id}-${Date.now()}`, tag: String(body.tag ?? ''), film: film.id, out, progress: null, startedAt: Date.now(), controller };
    current = job;
    const started = Date.now();
    /** 一次渲染：`noVerify` 时跳过上游的 CPU 预检 */
    const runOnce = (/** @type {boolean} */ noVerify) => runFilm({
      exe: film.path,
      args: renderArgs({
        out,
        size: body.size,
        fps: body.fps,
        spp: body.spp ?? preset.spp,
        shutterSamples: body.shutterSamples ?? preset.shutterSamples,
        backend: body.backend ?? 'nvenc',
        sets: body.sets ?? body.params,
        noVerify
      }),
      env: renderEnv({ spp: body.spp ?? preset.spp }),
      bin: found.bin,
      signal: controller.signal,
      log: deps.log,
      onProgress: (progress) => { job.progress = progress; }
    });
    let verifySkipped = false;
    try {
      try {
        await runOnce(false);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        /* 预检自己判不合格（不是渲染挂了、也不是取消）：清掉半成品，跳过门禁再渲一遍。
           画面问题归画面，用户要的是能拿到成片；`verifySkipped` 会回给界面留个记号。 */
        if (verifySkipped || controller.signal.aborted || !/verify/i.test(text)) throw error;
        for (const half of [out, `${out}.bloodshot-tmp.mp4`]) rmSync(half, { force: true });
        job.progress = null;
        verifySkipped = true;
        await runOnce(true);
      }
      /* 半成品改成正式名字（同一块盘上是一次改名）：工程的素材面板这时才看见这一条 */
      if (plan.final) renameSync(out, plan.final);
      /* 参数跟着产物一起记下来（旁挂索引）：检查器选中这条片段时能原样调出来重渲，film.html 不动 */
      if (plan.projectPath && body.remember !== false) {
        const params = /** @type {Record<string, number>} */ ({});
        const sets = body.params && typeof body.params === 'object' ? body.params : body.sets && typeof body.sets === 'object' ? body.sets : {};
        for (const [key, value] of Object.entries(sets)) {
          const number = Number(value);
          if (Number.isFinite(number)) params[key] = number;
        }
        await rememberGenerator(plan.projectPath, {
          path: plan.path,
          film: film.id,
          quality: String(body.quality ?? 'preview'),
          size: typeof body.size === 'string' ? body.size : undefined,
          fps: Number.isFinite(Number(body.fps)) ? Number(body.fps) : undefined,
          params,
          ms: Date.now() - started,
          at: new Date().toISOString(),
          verifySkipped
        }).catch(() => {});
      }
      return json(res, 200, { out: plan.final ?? out, path: plan.path, ms: Date.now() - started, spp: body.spp ?? preset.spp, verifySkipped });
    } catch (error) {
      /* 取消或失败：把半成品（含影片自己挂的 `.bloodshot-tmp.mp4`）删掉，不在工程里留垃圾 */
      for (const half of [out, `${out}.bloodshot-tmp.mp4`]) rmSync(half, { force: true });
      return json(res, 500, { error: error instanceof Error ? error.message : String(error) });
    } finally {
      current = null;
    }
  }

  return json(res, 404, { error: 'not found' });
}
