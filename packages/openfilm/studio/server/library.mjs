// @ts-check
/**
 * OpenFilm's library: the transitions, effects, text, stickers, looks and sounds that come with OpenFilm (library/ in
 * this package), read-only, shown in the assets drawer beside the project's media and Saved.
 *
 *   library/index.json   what is in it: each thing's id (its place in library/), its category and group, its name in
 *                        each language, and what it is —
 *                          page   a bundle as Saved keeps one (saved.json, files/, poster.jpg, preview.mp4)
 *                          sound  a file (sounds/<name>.m4a), its waveform in sounds/waves/<name>.png
 *                          look   a CSS `filter`, written into a clip's style
 *                          fade   one of Studio's transitions (ui lib/transitions), made of fades
 *                        and, for a thing someone sent to the library, `by`: their GitHub name (the drawer shows it
 *                        as the community's; without it, a thing is OpenFilm's own)
 *   library/<id>/…       the things themselves
 *   library/stickers.json  emoji stickers, each a bundle under stickers/emoji/ (published with the library likewise)
 *   library/audio.json   more sounds and music, as index.json says its own (`audio/<sfx|music>/<name>.mp3`, each with its
 *                        waveform beside it in waves/), the files published with the library rather than kept in git
 *                        (fetchLibrary: fetched on first use, like the voices' samples and the emoji stickers)
 *   library/voices.json  the voices to speak a voice-over in: the ready-made voices of the voice-over services OpenFilm
 *                        offers, each with its service's own sample (voices/<service>/<voice>.m4a); made by
 *                        scripts/library-voices.mjs from those services' own lists
 *
 * The things the person starred are kept in the shared prefs.json (`libraryFavorites`, their ids), so every OpenFilm on
 * this computer shows the same ones.
 *
 * A thing is taken into a project as a thing of Saved is (saved.mjs takeSaved), by its path `openfilm/<id>`: copied,
 * a bundle's files to `saved/openfilm/<id as one name>/` there (`effects-snow`), a file into assets/. Nothing here is
 * ever written.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { communityCatalog, communityReady, fetchCommunity, isCommunity, refreshCommunity } from './community-library.mjs';
import { setSharedPref, sharedHome, sharedPref } from '../../src/locations.mjs';
import { SKILL_UID } from '../../src/skills.mjs';

export { refreshCommunity };

/** What a path names the library by (`openfilm/<id>`), as `saved/` names Saved. */
export const BUILT_IN = 'openfilm';

/** The library's folder. */
export const builtInRoot = () => process.env.OPENFILM_BUILT_IN_LIBRARY || fileURLToPath(new URL('../../library', import.meta.url));

/**
 * The library's parts too big to come with the package (git-ignored, left out of npm): its sounds and music (`audio/`),
 * its voices' samples (`voices/`), its emoji stickers (`stickers/emoji/`), the models Local services runs (`models/`,
 * src/local-models.mjs), each template's example with its music (`examples/`). The e5 semantic model under
 * `models/multilingual-e5-small/` comes with the package and is used in place (builtInRoot); the rest are fetched on
 * first use from a host named by OPENFILM_LIBRARY_URL and kept in the shared home, once for every OpenFilm on this
 * computer; a bundle (a sticker) comes with the list of its files, `files.json` beside it there, written when the
 * library is published.
 */
const PUBLISHED = ['audio/', 'voices/', 'stickers/emoji/', 'models/', 'examples/'];
/** A place in the library: names of letters, digits, dots, dashes and underscores, between slashes. */
const SAFE_PLACE = /^[\w.-]+(?:\/[\w.-]+)*$/;

/**
 * Where the published parts come from: only the hosts the environment names, in order (comma separated). There is no
 * built-in upstream any more. The e5 model needs no host: builtInRoot() finds it under this package's
 * `models/multilingual-e5-small/`, so located() returns before any fetch is attempted.
 */
const libraryHosts = () => (process.env.OPENFILM_LIBRARY_URL || '')
  .split(',').map((host) => host.trim().replace(/\/+$/, '')).filter(Boolean);

/**
 * The weights' own fallback (the files under `models/`): the hosts the environment names, in order (comma separated).
 * Empty by default: there is no built-in upstream, and a host that is gone answers 404 rather than anything usable.
 * @see NO_WEIGHT_SOURCE
 */
const modelFallbackHosts = () => (process.env.OPENFILM_LIBRARY_FALLBACK_URL || '')
  .split(',').map((host) => host.trim().replace(/\/+$/, '')).filter(Boolean);

/** What is said when a weight has nowhere to come from: what to do, not a 404 from a host that is gone. */
const NO_WEIGHT_SOURCE = 'no weight source is configured: set OPENFILM_LIBRARY_URL (the library host) or '
  + 'OPENFILM_LIBRARY_FALLBACK_URL (the fallback for the weights under models/)';

/**
 * 权重的内置取源（2026-12-18）：`models/whisper-…` 是 transformers.js 的 ONNX 版 Whisper，文件与
 * onnx-community 的仓库一一对应（config.json、onnx/encoder_model_quantized.onnx…），所以按仓库名从国内镜像
 * hf-mirror.com 取。为什么不直连 huggingface.co：这台机器上直连超时（见 local-image-download.mjs 的同一结论），
 * 而 hf-mirror 实测可达、布局一致、sha256 与清单一致（下完仍按清单校验，不一致就不用）。
 * 只映射这几个 ONNX 模型：运行时文件（onnxruntime-web、transformers.js）随包分发，库里没有的不猜地址。
 */
const HF_MIRROR = 'https://hf-mirror.com';
/** @param {string} rel @returns {string | null} */
export const mirroredWeight = (rel) => {
  const m = /^models\/(whisper-[a-z0-9.-]+)\/(.+)$/.exec(rel);
  return m ? `${HF_MIRROR}/onnx-community/${m[1]}/resolve/main/${m[2]}` : null;
};

/** Where the fetched ones are kept. */
export const libraryCache = () => process.env.OPENFILM_LIBRARY_CACHE || join(sharedHome(), 'library');

/**
 * A place under one of the library's folders, as a path: never one that leaves it (`..`, an absolute path, a link out
 * of it). Not files.mjs's `inside`, whose project rules (and what it loads) a search has no need of.
 * @param {string} root @param {string} rel
 */
function inside(root, rel) {
  if (!rel || rel.includes('\0')) throw new Error('which file?');
  const at = resolve(root, normalize(rel.split('/').join(sep)));
  const back = relative(root, at);
  const out = (/** @type {string} */ path) => !path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
  if (out(back) || (existsSync(at) && out(relative(realpathSync(root), realpathSync(at))))) throw new Error(`${rel} is not in the library`);
  return at;
}

/** A place of the library on this computer: in the package, else among the fetched ones; null for neither. */
function located(/** @type {string} */ rel) {
  for (const root of [builtInRoot(), libraryCache()]) {
    let at;
    try { at = inside(root, rel); } catch { return null; }
    if (existsSync(at)) {
      /* A failed bundle stays resumable, but is not offered as complete. Older complete caches need no marker. */
      if (root === libraryCache() && statSync(at).isDirectory() && existsSync(join(at, '.partial'))) continue;
      return at;
    }
  }
  return null;
}

/** @type {Map<string, Promise<string | null>>} */
const fetching = new Map();
/** @type {Map<string, Promise<void>>} A bundle and its card's poster can ask for the same file concurrently. */
const filesFetching = new Map();
/** @type {Map<string, AbortController>} 正在下的文件们：用来叫停。 */
const fetchControllers = new Map();
/** @type {Map<string, { at: number, message: string }>} 最后一次失败：用来说清「为什么没下成」。 */
const fetchFailures = new Map();

/**
 * @param {string} rel @param {{ check?: { bytes?: number, sha256?: string }, signal?: AbortSignal }} [options]
 */
function fetchFile(rel, options = {}) {
  const pending = filesFetching.get(rel);
  if (pending) return pending;
  if (located(rel)) return Promise.resolve();
  const job = downloadFile(rel, options.check ?? {}, { signal: options.signal }).finally(() => filesFetching.delete(rel));
  filesFetching.set(rel, job);
  return job;
}

/* ── 下载：断点续传、分片并发、心跳超时、多源回落 ────────────────────────────────────────────────
 *
 * 为什么不用「总时长超时」：5.76 GiB 的权重在 56 KB/s 的单连接下要 30 小时，任何固定总时长都会把它拦腰砍断。
 * 真正该判死的是「线不动了」，不是「下得久」——所以计时器只在**收到新字节**时重置（心跳）。
 *
 * 为什么用 Range + 偏移写：单连接实测 56 KB/s，16 连接 2.4 MiB/s（44×）。各分片自己 `pwrite` 到 .part 的
 * 对应区间，最后按字节数 + sha256 验；偏移写错是本改造最容易出的 bug，所以每一片都必须校验回执的 Content-Range。
 *
 * 为什么半成品不删：中断（进程被杀、断网）是常态，.part 留着，下次从缺的区间继续。
 */

/** 心跳：多久没有收到任何新字节才判定这条线死了（毫秒）。这是「卡住」与「只是慢」的分界，不是总时长。 */
const idleMs = () => Number(process.env.OPENFILM_LIBRARY_IDLE_MS || 60_000);
/** 同一个文件同时开几条连接。 */
const laneCount = () => Math.max(1, Number(process.env.OPENFILM_LIBRARY_LANES || 4));
/**
 * 一条连接一次要多少字节。它不只是一个速度参数：本地的进度是按 .part 文件的大小读的
 * （src/local-models.mjs 的 modelBytesHere），分片各写各的偏移时文件大小 ≈ 最远的偏移，
 * 所以片越小越准，但也越多次请求。按总量定：总量的三十分之一上下，且落在 1 MiB ~ 16 MiB 之间。
 * @param {number} total
 */
const laneSize = (total) => Math.min(16 << 20, Math.max(1 << 20, Math.ceil(total / (laneCount() * 8))));
/** 第一条连接要多少字节：它同时是「整个文件多大」的探针，所以取最小的片。 */
const FIRST_LANE = 1 << 20;

/* ── 预算：按体积算，不按固定 30 秒 ────────────────────────────────────────────────────────────
 *
 * 原来的 30 秒是「一次请求多久」的量纲，套到 139 MB 上就等于要求 4.6 MB/s 的带宽——家用宽带达不到，
 * 于是每次首用都超时，留下一堆半成品。预算应当由体积决定：这个体积至少要多久，才配给它这么久。
 */

/**
 * 目标速率（字节/秒）：**1 MiB/s**，家用宽带的保守下限。
 *
 * 依据：低于 1 MiB/s 的家庭链路至今仍很常见（139 MB ÷ 1 MiB/s ≈ 2 分 19 秒），而按实测「139 MB 必须在
 * 30 s 内下完」反推出的门槛是 4.6 MB/s——那等于把多数家用网络判死。宁可给宽：宽了只是多等一会儿，
 * 窄了会把一次正常的下载砍断、留下一堆半成品（见 P1-4）。真要按实测速率调，用 OPENFILM_LIBRARY_RATE。
 */
const TARGET_RATE = () => Number(process.env.OPENFILM_LIBRARY_RATE || 1 << 20);
/** 小文件的总时长预算（毫秒）：30 秒，与旧行为一致。 */
const BASE_BUDGET_MS = () => Number(process.env.OPENFILM_LIBRARY_BUDGET_MS || 30_000);
/** 多大算「大文件」：≥ 64 MiB 不设总时长上限，只靠心跳（线不动才判死）+ 可取消 + 断点续传。 */
const LARGE_FILE_BYTES = () => Number(process.env.OPENFILM_LIBRARY_LARGE_BYTES || 64 << 20);

/**
 * 一个体积该给多久（毫秒）：`max(基础预算, 体积 / 目标速率)`；大文件不限时（null）。
 *
 *   5 MiB   → max(30 s, 5 s)  = 30 s   （小文件：旧行为）
 *   139 MiB → 不限时（≥ 64 MiB）：心跳 60 s 无新字节才判死，人可随时取消，断了下次接着下
 *
 * @param {number | null} total 体积（字节）；不知道时按基础预算
 * @returns {{ ms: number | null, unlimited: boolean, expectedMs: number }}
 */
export function downloadBudget(total) {
  const rate = TARGET_RATE();
  const expectedMs = total == null ? BASE_BUDGET_MS() : Math.ceil((total / rate) * 1000);
  if (total != null && total >= LARGE_FILE_BYTES()) return { ms: null, unlimited: true, expectedMs };
  return { ms: Math.max(BASE_BUDGET_MS(), expectedMs), unlimited: false, expectedMs };
}

/** 半成品多久算过期（毫秒）：过了它就没人续了，清掉，免得占着磁盘像装好了。默认 24 小时。 */
const STALE_PART_MS = () => Number(process.env.OPENFILM_LIBRARY_STALE_MS || 24 * 3600_000);

/**
 * 半成品：数据在 `<文件>.part-download`（名字以 `.part-` 开头，进度照旧由它的字节数读出，
 * 见 src/local-models.mjs 的 modelBytesHere），旁边的 `.part.json` 记 url / 总大小 / 已下字节 / 已写完的区间，
 * 所以进程重启后还能接着下。
 */
const partOf = (/** @type {string} */ at) => `${at}.part-download`;
const noteOf = (/** @type {string} */ at) => `${at}.part.json`;

/**
 * 一次没下完留下的记录。`done` 是已经完整落盘的区间（闭区间），续传只补它没盖住的那些。
 * @typedef {{ url: string, total: number | null, bytes: number, done: [number, number][], rate: number, etaMs: number | null }} PartNote
 */

/** @param {string} file @returns {PartNote | null} */
function readNote(file) {
  try {
    const note = JSON.parse(readFileSync(file, 'utf8'));
    return note && Array.isArray(note.done) ? note : null;
  } catch { return null; }
}

/**
 * 把区间排好并合并重叠的，免得重复的字节被算两遍。
 * @param {[number, number][]} done @param {number} total
 * @returns {[number, number][]}
 */
function tidy(done, total) {
  /** @type {[number, number][]} */
  const out = [];
  for (const [s, e] of [...done].filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e >= s && e < total).sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s <= last[1] + 1) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/**
 * 还没下的区间：已写完的那些之外的部分。
 * @param {[number, number][]} done @param {number} total
 * @returns {[number, number][]}
 */
function gaps(done, total) {
  /** @type {[number, number][]} */
  const out = [];
  let next = 0;
  for (const [s, e] of done) {
    if (s > next) out.push([next, s - 1]);
    next = e + 1;
  }
  if (next < total) out.push([next, total - 1]);
  return out;
}

/** 同时最多 width 个在跑；一个出错，其余的把手上的这一片跑完就停。 */
async function pool(/** @type {[number, number][]} */ items, /** @type {number} */ width, /** @type {(one: [number, number]) => Promise<void>} */ job) {
  let next = 0;
  /** @type {unknown} */
  let failed = null;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length && !failed) {
      const one = items[next++];
      try { await job(one); } catch (e) { failed = e; }
    }
  }));
  if (failed) throw failed;
}

/** 一次写完。位置由调用方给：分片写到错的偏移上，文件长度对、内容全错。 */
async function put(/** @type {import('node:fs/promises').FileHandle} */ fh, /** @type {Uint8Array} */ bytes, /** @type {number} */ pos) {
  for (let done = 0; done < bytes.length;) {
    const { bytesWritten } = await fh.write(bytes, done, bytes.length - done, pos + done);
    if (!bytesWritten) throw new Error('the disk took no bytes');
    done += bytesWritten;
  }
}

/**
 * 两个 url 说的是同一个文件吗：看的是路径，不是域名。库的几个源是同一份内容的镜像（自有源、公共源、
 * 换了端口的测试源），换源不等于换了文件；路径不同才是换了文件，那批字节来路不明。
 * @param {string} a @param {string} b
 */
function sameFile(a, b) {
  try { return new URL(a).pathname === new URL(b).pathname; }
  catch { return String(a) === String(b); }
}

/**
 * 半成品能不能信：不能信的清掉，免得占着磁盘像装好了。
 *
 * 四种情形都清：太久没人续（过期）、记录读不出来（那批字节来路不明）、记录里的不是这个文件
 * （路径不同）、记录说的大小与清单对不上。清掉之后重新下，绝不与旧字节混在一起（混了长度对、
 * 内容全错）。**清的是半成品，不是下完的文件。**
 * @param {string} at @param {string} url @param {{ bytes?: number }} [check]
 * @returns {Promise<'none' | 'expired' | 'unreadable' | 'other-source' | 'size-mismatch' | 'short'>}
 */
async function cleanPart(/** @type {string} */ at, /** @type {string} */ url, /** @type {{ bytes?: number }} */ check = {}) {
  const part = partOf(at);
  const note = noteOf(at);
  if (!existsSync(part)) {
    await rm(note, { force: true });
    return 'none';
  }
  const saved = readNote(note);
  const drop = async (/** @type {'expired' | 'unreadable' | 'other-source' | 'size-mismatch' | 'short'} */ why) => {
    await rm(part, { force: true });
    await rm(note, { force: true });
    return why;
  };
  if (!saved) return drop('unreadable');
  if (!sameFile(saved.url, url)) return drop('other-source');
  if (check.bytes != null && Number.isInteger(saved.total) && saved.total !== check.bytes) return drop('size-mismatch');
  if (Date.now() - statSync(part).mtimeMs > STALE_PART_MS()) return drop('expired');
  /* 记录说写到了哪儿，文件却没有那么多字节：这批字节来路不明 */
  const maxEnd = saved.done.reduce((n, [s, e]) => Math.max(n, e), -1);
  if (maxEnd >= 0 && statSync(part).size < maxEnd + 1) return drop('short');
  return 'none';
}

/**
 * 一条带心跳的连接：idleMs 内没有收到任何新字节就 abort——大文件下半小时没新字节才是故障，慢不算。
 * 总时长另有预算（按体积算，见 downloadBudget）：大文件不限时，只靠这条心跳与外部的取消。
 * @param {string} url @param {number | null} s @param {number | null} e
 * @param {{ deadline?: number | null, signal?: AbortSignal }} [options]
 */
async function connect(/** @type {string} */ url, /** @type {number | null} */ s, /** @type {number | null} */ e, /** @type {{ deadline?: number | null, signal?: AbortSignal }} */ options = {}) {
  const controller = new AbortController();
  let deadline = options.deadline ?? null;
  /** @type {string} */
  let why = '';
  const stop = (/** @type {string} */ reason) => {
    if (reason && !why) why = reason;
    if (!controller.signal.aborted) controller.abort();
  };
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const arm = () => {
    if (timer) clearTimeout(timer);
    const idle = idleMs();
    const left = deadline == null ? idle : Math.min(idle, Math.max(0, deadline - Date.now()));
    timer = setTimeout(() => { stop(deadline != null && Date.now() >= deadline ? 'deadline' : 'idle'); }, left);
  };
  arm();
  const onCancel = () => stop('cancelled');
  options.signal?.addEventListener('abort', onCancel, { once: true });
  const off = () => options.signal?.removeEventListener('abort', onCancel);
  try {
    const res = await fetch(url, {
      headers: s == null ? {} : { Range: `bytes=${s}-${e}` },
      signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
    });
    return {
      res,
      beat: arm,
      stop: () => { clearTimeout(timer); off(); },
      aborted: () => controller.signal.aborted,
      why: () => why,
      setDeadline: (/** @type {number | null} */ ms) => { deadline = ms; arm(); },
    };
  } catch (error) {
    clearTimeout(timer);
    off();
    if (why === 'cancelled') throw new Error('the download was stopped');
    if (why === 'deadline') throw new Error(`${url} did not finish within the time its size allows`);
    if (controller.signal.aborted) throw new Error(`${url} sent nothing for ${idleMs()} ms`);
    throw error;
  }
}

/**
 * 把一条连接的字节按顺序写进 .part 的 pos 处，边写边喂心跳。返回写完后的位置。
 * @param {{ res: Response, beat: () => void, stop: () => void, aborted: () => boolean, why?: () => string }} c
 * @param {import('node:fs/promises').FileHandle} fh @param {number} pos
 */
async function drain(c, fh, pos) {
  let at = pos;
  try {
    if (!c.res.body) throw new Error('no body');
    for await (const chunk of c.res.body) {
      c.beat();
      await put(fh, /** @type {Uint8Array} */ (chunk), at);
      at += chunk.length;
    }
  } catch (error) {
    const why = c.why?.() ?? '';
    if (why === 'cancelled') throw new Error('the download was stopped');
    if (why === 'deadline') throw new Error('the download did not finish within the time its size allows');
    if (c.aborted()) throw new Error(`sent nothing for ${idleMs()} ms`);
    throw error;
  } finally { c.stop(); }
  return at;
}

/**
 * 取一段（含两端）写到 .part 里它自己那段的位置。
 * 回执的 Content-Range 与要的对不上就报错：偏移差一点，文件长度对、内容全错。
 * @param {string} url @param {import('node:fs/promises').FileHandle} fh @param {number} s @param {number} e
 * @param {{ deadline?: number | null, signal?: AbortSignal }} [options]
 */
async function lane(/** @type {string} */ url, /** @type {import('node:fs/promises').FileHandle} */ fh, /** @type {number} */ s, /** @type {number} */ e, /** @type {{ deadline?: number | null, signal?: AbortSignal }} */ options = {}) {
  const c = await connect(url, s, e, options);
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(c.res.headers.get('content-range') || '');
  if (c.res.status !== 206 || !range) {
    await c.res.body?.cancel(); c.stop();
    throw new Error(`asked for bytes ${s}-${e} of ${url}, got ${c.res.status}`);
  }
  const to = Number(range[2]);
  if (Number(range[1]) !== s || to !== Math.min(e, Number(range[3]) - 1)) {
    await c.res.body?.cancel(); c.stop();
    throw new Error(`asked for bytes ${s}-${e} of ${url}, got ${range[0]}`);
  }
  const end = await drain(c, fh, s);
  if (end !== to + 1) throw new Error(`${url} stopped at byte ${end} of ${s}-${to}`);
}

/** 一个文件是不是就是清单说的那个：大小对不上立刻否；sha256 只在真下完之后算一次。 */
async function matches(/** @type {string} */ file, /** @type {{ bytes?: number, sha256?: string }} */ check) {
  if (!existsSync(file)) return false;
  if (check.bytes != null && statSync(file).size !== check.bytes) return false;
  if (!check.sha256) return true;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(/** @type {Buffer} */ (chunk));
  return hash.digest('hex') === check.sha256;
}

/** 下完的：对得上清单才放到最终位置；对不上就扔掉半成品，好让下一个源重来。 */
async function settle(/** @type {string} */ at, /** @type {string} */ part, /** @type {string} */ note, /** @type {{ bytes?: number, sha256?: string }} */ check) {
  if (!(await matches(part, check))) {
    await rm(part, { force: true });
    await rm(note, { force: true });
    throw new Error(`${at} is not what its list says`);
  }
  await rename(part, at);
  await rm(note, { force: true });
}

/**
 * 从一个源下到 at：能续就续、能分片就分片、卡住才判死。半成品留在原地，换源重来时接着下。
 * @param {string} url @param {string} at @param {{ bytes?: number, sha256?: string }} check
 * @param {{ signal?: AbortSignal }} [options]
 */
async function fromOne(/** @type {string} */ url, /** @type {string} */ at, /** @type {{ bytes?: number, sha256?: string }} */ check, /** @type {{ signal?: AbortSignal }} */ options = {}) {
  const part = partOf(at);
  const note = noteOf(at);
  /* 两轮：第一轮信上次的记录，若源上的文件换了样（总大小不同）就作废重来一次 */
  for (let attempt = 0; attempt < 2; attempt++) {
    /* 续传之前先验一遍半成品：不能信的清掉（过期、记录读不出、源不是这个、大小对不上） */
    if (attempt === 0) await cleanPart(at, url, check);
    const saved = attempt === 0 ? readNote(note) : null;
    /* 上次的记录只在「总大小说得通、数据文件也还在」时才算数：否则那片字节来路不明 */
    const known = saved && Number.isInteger(saved.total) && /** @type {number} */ (saved.total) > 0 && existsSync(part) ? /** @type {number} */ (saved.total) : null;
    const resumed = known == null ? null : tidy(/** @type {PartNote} */ (saved).done, known);
    const done = resumed ?? [];
    const total0 = known;
    const have = done.reduce((n, [s, e]) => n + (e - s + 1), 0);
    if (total0 != null && have === total0) return settle(at, part, note, check);
    const start = total0 != null ? (gaps(done, total0)[0]?.[0] ?? total0) : 0;

    /* 第一条连接兼作探针：206 的 Content-Range 里就带着整个文件多大，不必再单发一次 HEAD 或 0-0。
       它只取最小的一片——片的大小要先知道总量才定得准，而这一条已经能开工了。 */
    const first = await connect(url, start, start + FIRST_LANE - 1, { deadline: Date.now() + (downloadBudget(null).ms ?? 0), signal: options.signal });
    if (first.res.status === 200) {
      /* 这个源不认 Range（回 200）：它给的是整份，从 0 写，之前的半成品作废 */
      const fh = await open(part, 'w');
      let end;
      try { end = await drain(first, fh, 0); } finally { await fh.close(); }
      if (check.bytes != null && end !== check.bytes) throw new Error(`${url} came to ${end} bytes, not the ${check.bytes} listed`);
      return settle(at, part, note, check);
    }
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(first.res.headers.get('content-range') || '');
    if (first.res.status !== 206 || !range || Number(range[1]) !== start) {
      await first.res.body?.cancel(); first.stop();
      throw new Error(`the library's ${at} came back ${first.res.status}${range ? ` for ${range[0]}` : ''}`);
    }
    const total = Number(range[3]);
    if (total0 != null && total0 !== total) {
      /* 源上的文件换了（大小不同）：旧的字节不是这个文件的前半段，作废重来 */
      await first.res.body?.cancel(); first.stop();
      await rm(part, { force: true });
      await rm(note, { force: true });
      continue;
    }
    if (check.bytes != null && total !== check.bytes) {
      await first.res.body?.cancel(); first.stop();
      throw new Error(`${url} has ${total} bytes, not the ${check.bytes} listed`);
    }
    const to = Number(range[2]);
    /* 这一条要的是最小的一片（见上），它给回的必须正好是这一段，不多不少 */
    if (to !== Math.min(start + FIRST_LANE - 1, total - 1)) {
      await first.res.body?.cancel(); first.stop();
      throw new Error(`asked for bytes ${start}-${start + FIRST_LANE - 1} of ${url}, got ${range[0]}`);
    }

    /* 续传用 r+（保住已有的前缀）；从头来用 w（丢掉上一次不完整/不匹配的字节） */
    const fh = await open(part, resumed ? 'r+' : 'w');
    let bytes = have;
    const began = Date.now();
    /* 总时长预算现在才算得准：体积知道了，预算按体积给（大文件不限时，只靠心跳与取消） */
    const budget = downloadBudget(total);
    const deadline = budget.ms == null ? null : Date.now() + budget.ms;
    first.setDeadline(deadline);
    /* 速率只算「这一次」下的字节：续传来的旧字节算进去会让一开始的速率虚高 */
    const remember = () => {
      const rate = (bytes - have) / Math.max(0.001, (Date.now() - began) / 1000);
      return writeFile(note, JSON.stringify(/** @type {PartNote} */ ({
        url, total, bytes, done, rate: Math.round(rate), etaMs: rate > 0 ? Math.round((total - bytes) / rate) : null,
      })));
    };
    try {
      /* 先落下「这是哪个文件、它多大」再去搬字节：此刻被杀，下次至少知道该下的是什么 */
      await remember();
      const end = await drain(first, fh, start);
      if (end !== to + 1) throw new Error(`${url} stopped at byte ${end} of ${start}-${to}`);
      /* 这一片落盘之后才记它：记早了，崩溃时会把没写完的当写完 */
      done.push([start, to]);
      bytes += to - start + 1;
      await remember();
      const size = laneSize(total);
      const todo = [];
      for (const [s, e] of gaps(tidy(done, total), total)) {
        for (let from = s; from <= e; from += size) todo.push(/** @type {[number, number]} */ ([from, Math.min(e, from + size - 1)]));
      }
      await pool(todo, laneCount(), async ([s, e]) => {
        await lane(url, fh, s, e, { deadline, signal: options.signal });
        done.push([s, e]);
        bytes += e - s + 1;
        await remember();
      });
    } finally { await fh.close(); }
    if (statSync(part).size !== total) throw new Error(`${at} came to ${statSync(part).size} bytes, not ${total}`);
    return settle(at, part, note, check);
  }
  throw new Error(`${url} changed under us`);
}

/**
 * 把一个文件下到 at：源按顺序回落，一个不行换下一个。清单里 `https://<自有源>` 这类域名还没定的占位符跳过，
 * 而不是当一个必然失败的源去试。
 * @param {string} at @param {string[]} sources @param {{ bytes?: number, sha256?: string }} [check]
 * @param {{ signal?: AbortSignal }} [options]
 */
async function downloadTo(/** @type {string} */ at, /** @type {string[]} */ sources, /** @type {{ bytes?: number, sha256?: string }} */ check = {}, /** @type {{ signal?: AbortSignal }} */ options = {}) {
  const urls = (sources || []).filter((url) => typeof url === 'string' && url && !/<[^>]*>/.test(url));
  if (!urls.length) throw new Error(`no source to download ${at} from`);
  /** @type {unknown} */
  let lastError = new Error(`no source to download ${at} from`);
  for (const url of urls) {
    if (options.signal?.aborted) throw new Error('the download was stopped');
    try { await fromOne(url, at, check, options); return at; } catch (e) { lastError = e; }
  }
  throw lastError;
}

/**
 * 一个发布的文件进缓存：引擎（`models/` 下的模型文件）和权重都走 downloadTo 这一条路。
 * `check` 是清单里这个文件的大小与 sha256：下完要过这一关才算数。
 *
 * 权重另有一个自己的源（OPENFILM_LIBRARY_FALLBACK_URL），在整个库的那些源之后才试。没有内置的上游：什么都没配时，
 * 失败说的是该配什么，而不是去问一个已经不在的地址、把它回的 404 当成结果。
 * @param {string} rel @param {{ bytes?: number, sha256?: string }} [check] @param {{ signal?: AbortSignal }} [options]
 */
async function downloadFile(/** @type {string} */ rel, /** @type {{ bytes?: number, sha256?: string }} */ check = {}, /** @type {{ signal?: AbortSignal }} */ options = {}) {
  const at = inside(libraryCache(), rel);
  await mkdir(dirname(at), { recursive: true });
  const path = rel.split('/').map(encodeURIComponent).join('/');
  const urls = libraryHosts().map((host) => `${host}/${path}`);
  const weights = rel.startsWith('models/');
  if (weights) {
    urls.push(...modelFallbackHosts().map((host) => `${host}/${path}`));
    /* 然后才是内置的镜像源：自有源都在前面，镜像兜底，最后仍按清单的 bytes/sha256 验 */
    const mirrored = mirroredWeight(rel);
    if (mirrored) urls.push(mirrored);
  }
  /* 没地方可问：说清该配什么，而不是去试一个地址、再把它回的 404 当成结果 */
  if (!urls.length) throw new Error(weights ? NO_WEIGHT_SOURCE : `no source to download ${rel} from: set OPENFILM_LIBRARY_URL`);
  await downloadTo(at, urls, check, options);
}

/* ── 权重：清单里的那几个，带许可文件 ──────────────────────────────────────────────────────── */

/** The engines' weights as studio/server/weights-manifest.json lists them (a contract made by ops-license). */
const weightList = () => {
  try { return /** @type {{ sourcePlaceholder?: string, licenseSourceHeader?: Record<string, string>, models: WeightEntry[] }} */ (JSON.parse(readFileSync(new URL('./weights-manifest.json', import.meta.url), 'utf8'))); }
  catch { return { models: [] }; }
};

/**
 * @typedef {{ id: string, family: string, fileName: string, path: string, bytes: number, sha256: string,
 *   license: string, commercialUse: string, status: string,
 *   licenseFiles?: { name: string, sources: string[] }[], sources: string[] }} WeightEntry
 */

/** One weight the manifest lists, or null. @param {string} id */
export const weightEntry = (id) => weightList().models.find((m) => m.id === id) ?? null;

/** A weight of the manifest on this computer by its id (null when it is not here, or not listed). @param {string} id */
export function weightFile(/** @type {string} */ id) {
  const entry = weightEntry(id);
  return entry ? located(entry.path) : null;
}

/**
 * A licence file beside the weight: GitHub's contents API hands back a JSON envelope unless the raw media type is
 * asked for, so `Accept: application/vnd.github.raw` goes with every request; raw.githubusercontent.com is the
 * fallback (ops-audio measured it failing whole-machine for a while). A licence that cannot be had does not fail the
 * weight: the file itself is what makes the engine run.
 * @param {string} to @param {string[]} sources
 */
async function licence(/** @type {string} */ to, /** @type {string[]} */ sources) {
  if (existsSync(to)) return true;
  const header = weightList().licenseSourceHeader ?? { Accept: 'application/vnd.github.raw' };
  for (const url of sources.filter((one) => one && !/<[^>]*>/.test(one))) {
    try {
      const res = await fetch(url, { headers: new URL(url).hostname === 'api.github.com' ? header : {}, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const body = Buffer.from(await res.arrayBuffer());
      if (!body.length) continue;
      await writeFile(to, body);
      return true;
    } catch { /* 换下一个源 */ }
  }
  return false;
}

/**
 * One weight and its licences into the cache, from the first of its sources that has it, checked against the
 * manifest's bytes and sha256 (a file that does not check is not used, and the next source is tried).
 * @param {unknown} id
 */
export async function fetchWeight(/** @type {unknown} */ id) {
  const entry = typeof id === 'string' ? weightEntry(id) : null;
  if (!entry) return null;
  const at = inside(libraryCache(), entry.path);
  await mkdir(dirname(at), { recursive: true });
  if (!(existsSync(at) && await matches(at, { bytes: entry.bytes, sha256: entry.sha256 }))) {
    try { await downloadTo(at, entry.sources, { bytes: entry.bytes, sha256: entry.sha256 }); }
    catch { return null; }
  }
  for (const file of entry.licenseFiles ?? []) await licence(join(dirname(at), file.name), file.sources);
  return at;
}

/**
 * A bundle's list of files (`files.json` beside it on the host), from the first host that has it; null for none.
 * @param {string[]} hosts @param {string} rel
 */
async function bundleFiles(hosts, rel) {
  const path = rel.split('/').map(encodeURIComponent).join('/');
  for (const host of hosts) {
    try {
      const res = await fetch(`${host}/${path}/files.json`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const files = /** @type {unknown} */ (await res.json());
      if (Array.isArray(files)) return files;
    } catch { /* 换下一个源 */ }
  }
  return null;
}

/**
 * A place of the library on this computer (a file, or a bundle's folder), fetched first when it is a published part
 * not fetched yet; null when it is neither here nor fetchable (offline, or no such thing).
 */
/**
 * 一个库文件此刻的状态：不在（没下过）/ 在下（可以停）/ 失败（可以重试）/ 就绪。
 * 前端据此区分「还没下载」「正在下载」「下载失败」「已经能用」，而不是都显示成一条「暂不可用」。
 * @typedef {{ state: 'absent' | 'downloading' | 'failed' | 'ready', bytes: number, total: number | null, error: string | null }} FileState
 */

/**
 * 一个库文件此刻的状态。
 * @param {unknown} rel
 * @returns {FileState}
 */
export function libraryFileState(/** @type {unknown} */ rel) {
  /** @type {FileState} */
  const state = { state: 'absent', bytes: 0, total: null, error: null };
  if (typeof rel !== 'string' || !rel) return state;
  let at;
  try { at = inside(libraryCache(), rel); } catch { return state; }
  const part = partOf(at);
  const note = noteOf(at);
  if (existsSync(at) && statSync(at).isFile()) {
    state.state = 'ready';
    state.bytes = statSync(at).size;
    state.total = state.bytes;
    return state;
  }
  if (existsSync(part)) {
    state.bytes = statSync(part).size;
    const saved = readNote(note);
    state.total = saved && Number.isInteger(saved.total) ? saved.total : null;
  }
  if (fetchControllers.has(String(rel))) { state.state = 'downloading'; return state; }
  const failure = fetchFailures.get(String(rel));
  if (failure) { state.state = 'failed'; state.error = failure.message; return state; }
  return state;
}

/**
 * 停掉一个正在下的文件：半成品留着（下次接着下），状态变成失败（可重试）。
 * @param {unknown} rel
 * @returns {boolean} whether there was one to stop
 */
export function cancelLibraryFetch(/** @type {unknown} */ rel) {
  const controller = fetchControllers.get(String(rel));
  if (!controller) return false;
  controller.abort();
  return true;
}

export function fetchLibrary(/** @type {unknown} */ rel, /** @type {{ check?: { bytes?: number, sha256?: string }, signal?: AbortSignal }} */ options = {}) {
  if (typeof rel !== 'string' || !rel || !SAFE_PLACE.test(rel) || rel.split('/').some((part) => part === '..' || part === '.')) return Promise.resolve(null);
  if (isCommunity(rel)) return fetchCommunity(libraryCache(), rel);
  const was = fetching.get(rel);
  if (was) return was;
  const here = located(rel);
  if (here || !PUBLISHED.some((part) => rel.startsWith(part))) return Promise.resolve(here);
  /* 人可以随时叫停：叫停之后半成品留着，下次接着下 */
  const controller = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  const job = (async () => {
    /* 新的一次尝试开始：上一次失败的原因不再是「此刻的状态」 */
    fetchFailures.delete(rel);
    try {
      /* a file has a name with a dot; a bundle is a folder, its files listed beside it */
      if (/\.[a-z0-9]+$/i.test(rel)) await fetchFile(rel, { check: options.check, signal: controller.signal });
      else {
        const files = await bundleFiles(libraryHosts(), rel);
        if (!files) return null;
        const folder = inside(libraryCache(), rel);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, '.partial'), '');
        for (const file of files) if (typeof file === 'string') await fetchFile(`${rel}/${file}`);
        await rm(join(folder, '.partial'), { force: true });
      }
      fetchFailures.delete(rel);
      return located(rel);
    } catch (e) {
      /* 失败要说得清：谁失败了、为什么，下次好重试 */
      fetchFailures.set(rel, { at: Date.now(), message: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      fetching.delete(rel);
      fetchControllers.delete(rel);
    }
  })();
  fetchControllers.set(rel, controller);
  fetching.set(rel, job);
  return job;
}

/**
 * What of the library a thing needs here before it can be put in: its own file or bundle when that is a published part
 * (a sound, a piece of music, an emoji), and a template's music. None for what comes with the package.
 * @param {{ id: string, music?: string }} item
 */
export function partsOf(item) {
  return [...((isCommunity(item.id) || PUBLISHED.some((part) => item.id.startsWith(part))) ? [item.id] : []), ...(typeof item.music === 'string' ? [item.music] : [])];
}

/** Of the things `ids`, those not all here yet (to be fetched before they are put in). @param {unknown} ids */
export function notHere(ids) {
  if (!Array.isArray(ids)) return [];
  const byId = new Map((/** @type {{ items: { id: string, music?: string }[] }} */ (libraryIndex())).items.map((i) => [i.id, i]));
  return ids.filter((id) => {
    if (typeof id !== 'string') return false;
    const item = byId.get(id);
    if (item) return partsOf(item).some((rel) => isCommunity(rel) ? !communityReady(libraryCache(), rel) : !located(rel));
    /* The samples and examples are played directly and are not items in the add-to-project index. */
    return /^(voices|examples)\//.test(id) && SAFE_PLACE.test(id) && !id.split('/').some((part) => part === '..' || part === '.') && !located(id);
  });
}

/** Fetch an indexed asset's dependencies or a template's published preview. @param {unknown} id */
export async function fetchItem(id) {
  if (typeof id !== 'string') return false;
  if (isCommunity(id)) await refreshCommunity();
  const items = /** @type {{ items: { id: string, kind?: string, music?: string }[] }} */ (libraryIndex()).items;
  if (id.startsWith('examples/') && id.endsWith('.mp4')) {
    const template = items.find((item) => item.id === id.slice('examples/'.length, -'.mp4'.length) && item.kind === 'group');
    return Boolean(template && await fetchLibrary(id));
  }
  const item = items.find((i) => i.id === id);
  if (!item) return false;
  for (const rel of partsOf(item)) if (!(await fetchLibrary(rel))) return false;
  return true;
}

/** @type {Map<string, { mtime: number, value: unknown }>} */
const kept = new Map();

/** A JSON file of the library as it is (`empty` when there is none); read again when it changes. @param {string} name @param {unknown} empty */
function read(name, empty) {
  const file = join(builtInRoot(), name);
  if (!existsSync(file)) return empty;
  const mtime = statSync(file).mtimeMs;
  const was = kept.get(file);
  if (was?.mtime === mtime) return was.value;
  const value = JSON.parse(readFileSync(file, 'utf8'));
  kept.set(file, { mtime, value });
  return value;
}

/**
 * The library's other catalogs, each written by its script or by hand: its things shown with the index's own. The
 * sounds and music (audio.json), the emoji (stickers.json), and each catalog in catalogs/ (stickers, effects,
 * transitions, text, templates made as pages), by its name.
 */
export const catalogFiles = () => ['audio.json', 'stickers.json',
  ...(existsSync(join(builtInRoot(), 'catalogs')) ? readdirSync(join(builtInRoot(), 'catalogs')).filter((f) => f.endsWith('.json')).sort().map((f) => `catalogs/${f}`) : [])];

/** @type {{ parts: unknown[], index: unknown } | null} */
let merged = null;

/**
 * The library's index: library/index.json, and the things of each other catalog with it (the sounds and music of
 * audio.json, the emoji of stickers.json): their groups after its own, their things after its own.
 */
export function libraryIndex() {
  const own = /** @type {{ version: number, groups: Record<string, unknown[]>, items: unknown[] }} */ (read('index.json', { version: 1, groups: {}, items: [] }));
  const more = /** @type {({ groups?: Record<string, { id: string }[]>, items?: unknown[] } | null)[]} */ (catalogFiles().map((name) => read(name, null)));
  more.push(communityCatalog());
  const parts = [own, ...more];
  if (merged && merged.parts.length === parts.length && merged.parts.every((p, i) => p === parts[i])) return merged.index;
  const groups = { ...own.groups };
  const items = [...own.items];
  for (const catalog of more) {
    if (!catalog) continue;
    for (const [cat, list] of Object.entries(catalog.groups ?? {})) {
      const have = new Set((/** @type {{ id: string }[]} */ (groups[cat] ?? [])).map((g) => g.id));
      groups[cat] = [...(groups[cat] ?? []), ...list.filter((g) => !have.has(g.id))];
    }
    items.push(...(catalog.items ?? []));
  }
  merged = { parts, index: { ...own, groups, items } };
  return merged.index;
}

/** The voices as library/voices.json has them: the services (each with its voice-over models) and their voices. */
export const libraryVoices = () => read('voices.json', { version: 1, providers: [], voices: [] });

/** A voice's id among the starred things: `voice:<service>/<its id there>`. */
export const voiceKey = (/** @type {{ provider: string, id: string }} */ v) => `voice:${v.provider}/${v.id}`;

/** Every id a star can be on: the index's things and the voices. */
function starrable() {
  return new Set([
    ...(/** @type {{ items: { id: string }[] }} */ (libraryIndex())).items.map((item) => item.id),
    ...(/** @type {{ voices: { provider: string, id: string }[] }} */ (libraryVoices())).voices.map(voiceKey),
  ]);
}

/** A file of the library on this computer by its place there (a poster, a preview, a page, a sound), or null when there is none. */
export function libraryFile(/** @type {unknown} */ rel) {
  if (typeof rel !== 'string' || !rel) return null;
  const file = located(rel);
  return file && statSync(file).isFile() ? file : null;
}

/** libraryFile, fetching it first when it is a published part not here yet (fetchLibrary). */
export async function libraryFileFetched(/** @type {unknown} */ rel, /** @type {{ check?: { bytes?: number, sha256?: string }, signal?: AbortSignal }} */ options = {}) {
  const file = await fetchLibrary(rel, options);
  return file && statSync(file).isFile() ? file : null;
}

/** Where the starred things are kept in the shared prefs.json. */
const FAVORITES = 'libraryFavorites';

/** Skill stars outlive a catalog refresh or a change of project; they are shown when that uid is available again. */
const skillFavorite = (/** @type {string} */ id) => id.startsWith('skill:') && SKILL_UID.test(id.slice(6));

/** The ids the person starred, in order: available library things and voices, and skills by their uid. */
export function libraryFavorites() {
  const starred = sharedPref(FAVORITES);
  const ids = starrable();
  return Array.isArray(starred) ? [...new Set(starred.filter((id) => typeof id === 'string' && (ids.has(id) || skillFavorite(id))))] : [];
}

/** Keep valid skill ids and available library things as favorites. Returns them as kept. */
export function setLibraryFavorites(/** @type {unknown} */ ids) {
  const known = starrable();
  const next = Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && (known.has(id) || skillFavorite(id))))] : [];
  setSharedPref(FAVORITES, next);
  return next;
}

