// @ts-check
/**
 * 提示词优化的服务端路由：
 *   POST /api/ai/prompt/optimize  { text, media, tone?, projectId? } → { text, via }  文本优化：只跑本机固定权重 Qwen2.5-1.5B
 *   POST /api/ai/prompt/reverse   { refs, media?: 'image', projectId?, model? } → { text, via }  看图反推：视觉模型
 *
 * 文本优化的刻意约束：
 *  - 底层直接调 `src/prompt-optimizer.mjs` 的 `promptChat()`，它只加载 Qwen2.5-1.5B（Q4_K_M）；
 *  - 即使老的 prefs.json 里还留着 `promptAssistant.optimize = 'openai'` 之类字段，这里也完全不读、不影响模型选择；
 *  - 优化技能支持项目级（`<项目>/skills/`）：显式 `projectId` 走 `project(id)`，未传时回退 `currentProject()`（最近打开的项目）；
 *  - 系统提示词统一用带 few-shot 示例与长度约束的 `systemPromptFor`，叠加按媒体配的 `prefs.optimizeSkill`（只改写法不换模型）。
 *
 * 看图反推为什么单独一条视觉通道：Qwen2.5-1.5B-Instruct 是纯文本权重、没有视觉投影器，物理上读不了图片。
 * 反推模型按以下顺序解析（不读废弃的 prefs.promptAssistant）：
 *  1. 环境变量 OPENFILM_VISION_BASE_URL 显式指定的 OpenAI 兼容视觉端点——独占通道，失败直接报错，绝不外发云端；
 *  2. 本机正在运行的开源视觉服务（Ollama 11434 / LM Studio 1234）——内容不出本机，本地有候选就只走本地；
 *  3. 设置里已连接（未 `off` 断开）的云端视觉服务：火山引擎 Ark（优先）与 OpenAI（跨 provider 降级候选都会进入尝试序列）。
 * 接口只收 `media: 'image'`（视频不伪称支持，明确回 400 `unsupported-media`，由前端先抽帧成图片再反推）。
 *
 * 取消与预算：客户端断连（响应 close 且未写完）会立即中止图片下载、模型推理与后续降级；反推整条链路有 95s 总预算，
 * 单次视觉请求最多 60s，不再出现 3 次降级叠加 6 分钟的失控等待。
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isAbsolute, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError, json, readJson } from '../http.mjs';
import { readable } from '../files.mjs';
import { readPrefs } from '../prefs.mjs';
import { readSettings } from '../keys.mjs';
import { outOfBalance, serviceUrl } from '../providers/common.mjs';
import { instructionsOf, optimizeSkillOf, readSkills, shapeOf, skillFor } from './skills.mjs';
import { ffmpegPrograms } from '../../../src/ffmpeg-bin.mjs';

/** 本机模型在 via 里亮出的文件名（与 src/prompt-optimizer.mjs 的 DEFAULT_MODEL.file 一致）。 */
const LOCAL_MODEL_FILE = 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf';
const LOCAL_PROVIDER = 'local-qwen';

/** 文本优化输入上限：llama 上下文 4096，留足系统提示词与输出空间。 */
export const OPTIMIZE_TEXT_MAX = 2000;
/** 反推整条路由的总预算（含图片读取、模型发现与全部降级尝试）。 */
const REVERSE_TOTAL_TIMEOUT_MS = 95_000;
/** 文本优化整条路由的总预算（略大于 llama 单次推理 120s 超时）。 */
const OPTIMIZE_TOTAL_TIMEOUT_MS = 125_000;
const VISION_CHAT_TIMEOUT_MS = 60_000;
const REVERSE_MAX_ATTEMPTS = 4;
const MODEL_LIST_TTL_MS = 45_000;

const MEDIA_NAMES = /** @type {Record<string, string>} */ ({ image: '图片', video: '视频', audio: '音频', music: '音乐', sfx: '音效', auto: '素材', other: '素材' });
/** 媒体档 → 提示词专业方向（src/prompt-optimizer.mjs 里的 music/sfx/image/video/auto）。 */
const KIND_OF_MEDIA = /** @type {Record<string, string>} */ ({ image: 'image', video: 'video', music: 'music', audio: 'music', sfx: 'sfx', auto: 'auto', other: 'auto' });

/** @param {unknown} value */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/** @param {(AbortSignal | undefined)[]} signals */
function combineSignals(signals) {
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

function cancelledError() {
  return new HttpError(499, '请求已取消', { code: 'cancelled' });
}

/** @param {AbortSignal | undefined} signal */
function throwIfAborted(signal) {
  if (signal?.aborted) throw cancelledError();
}

/** 不取消共享的底层 Promise，只让当前调用方在自身 signal 触发时立刻脱身。 @param {Promise<any>} promise @param {AbortSignal | undefined} signal */
function withAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(cancelledError());
  return new Promise((resolveP, rejectP) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => { cleanup(); rejectP(cancelledError()); };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((v) => { cleanup(); resolveP(v); }, (e) => { cleanup(); rejectP(e); });
  });
}

/**
 * 路由级取消信号：响应连接提前断开（`close` 且 `writableEnded` 为假）即中止，叠加整条路由的总超时预算。
 * 注意不能裸听 `req.on('close')`——Node 在请求体读完时也会触发它。
 */
/** @param {any} res @param {number} timeoutMs */
function routeSignal(res, timeoutMs) {
  const ctrl = new AbortController();
  const onClose = () => { if (!res.writableEnded) ctrl.abort(new Error('client closed connection')); };
  if (typeof res?.on === 'function') res.on('close', onClose);
  const signal = combineSignals([ctrl.signal, AbortSignal.timeout(timeoutMs)]);
  return {
    signal,
    dispose: () => { if (typeof res?.off === 'function') res.off('close', onClose); },
  };
}

/**
 * 问本机那份固定千问：资产与 llama-server 进程全归 packages/openfilm/src/prompt-optimizer.mjs 管。
 * 测试传 deps.localChat 顶掉真实进程调用。
 * @param {any[]} messages
 * @param {{ localChat?: (messages: any[], opts?: { signal?: AbortSignal }) => Promise<{ ok: boolean, text: string, reason: string, detail?: string }> }} deps
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<string>}
 */
async function askLocalModel(messages, deps, signal) {
  let chat = deps.localChat;
  if (!chat) {
    try {
      const mod = await import('../../../src/prompt-optimizer.mjs');
      chat = (/** @type {any[]} */ list, /** @type {{ signal?: AbortSignal } | undefined} */ opts) => mod.promptChat({ messages: list, maxTokens: 512, signal: opts?.signal });
    } catch (e) {
      throw new HttpError(501, `本机提示词模型模块没带上（${e instanceof Error ? e.message : String(e)}）`, { code: 'no-such-api' });
    }
  }
  const answer = await /** @type {NonNullable<typeof chat>} */ (chat)(messages, { signal });
  if (signal?.aborted || answer.reason === 'cancelled') throw cancelledError();
  if (answer.ok && answer.text) return answer.text.trim();
  if (answer.reason === 'not-installed') {
    throw new HttpError(400, `本机提示词模型（${LOCAL_MODEL_FILE}）没找到：请先安装本机提示词模型`, { code: 'model-not-installed' });
  }
  if (answer.reason === 'empty' || answer.reason === 'empty-answer') {
    throw new HttpError(502, '本机提示词模型没有答出内容', { code: 'empty-answer' });
  }
  throw new HttpError(502, `本机提示词模型没答上来（${answer.reason}${answer.detail ? `：${answer.detail}` : ''}）`, { code: 'provider-failed' });
}

/**
 * `/api/ai/prompt*`。只认 `POST optimize` 与 `POST reverse`（media 仅 image），其余一律 404。
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string[]} rest
 * @param {{ prefs?: { read: () => any },
 *   skills?: () => any[], localChat?: (messages: any[], opts?: { signal?: AbortSignal }) => Promise<{ ok: boolean, text: string, reason: string, detail?: string }>,
 *   project?: (id: string) => Promise<{ path: string } | null>, currentProject?: () => Promise<{ path: string } | null>,
 *   fetchImpl?: typeof fetch, readSettings?: () => Promise<any>, env?: Record<string, string | undefined>,
 *   localVisionBases?: string[], lookupImpl?: Function, overrideModel?: string,
 *   compressImage?: (bytes: Buffer, mime: string) => Promise<{ bytes: Buffer, mime: string } | null> }} [deps]
 */
export async function promptRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  /* 接线的人给的是 ['prompt', …] 还是 ['optimize'] 都认 */
  const tail = rest[0] === 'prompt' ? rest.slice(1) : rest;

  if (tail.length === 1 && tail[0] === 'optimize' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const text = asText(body.text);
    if (!text) throw new HttpError(400, '要优化的提示词呢', { code: 'bad-request' });
    if (text.length > OPTIMIZE_TEXT_MAX) {
      throw new HttpError(400, `要优化的提示词超过 ${OPTIMIZE_TEXT_MAX} 字上限（当前 ${text.length} 字），请先精简后再试`, { code: 'text-too-long' });
    }
    const media = body.media === undefined ? 'image' : asText(body.media);
    if (!Object.keys(MEDIA_NAMES).includes(media)) throw new HttpError(400, 'media: 图片、视频、音乐、音效还是 auto', { code: 'bad-request' });
    const tone = asText(body.tone).slice(0, 30);
    const prefs = deps.prefs ?? { read: () => readPrefs() };

    const project = await (async () => {
      const id = asText(body.projectId);
      if (!id) return (await deps.currentProject?.().catch(() => null))?.path ?? null;
      return (await deps.project?.(id).catch(() => null))?.path ?? null;
    })();
    const skills = (await readSkills({ skills: deps.skills, project })).map(shapeOf);
    const skill = skillFor(skills, optimizeSkillOf(prefs.read()), media);

    const { systemPromptFor, buildOptimizeUserContent } = await import('../../../src/prompt-optimizer.mjs');
    const base = systemPromptFor(KIND_OF_MEDIA[media] ?? 'auto');
    const instruction = skill ? `${base}\n\n按这个技能的要求来：\n${instructionsOf(skill)}` : base;
    const user = buildOptimizeUserContent(text, tone);
    const messages = [
      { role: 'system', content: instruction },
      { role: 'user', content: user },
    ];
    const { signal, dispose } = routeSignal(res, OPTIMIZE_TOTAL_TIMEOUT_MS);
    try {
      const out = await askLocalModel(messages, deps, signal);
      throwIfAborted(signal);
      return json(res, 200, { text: out, via: `${LOCAL_PROVIDER}/${LOCAL_MODEL_FILE}` });
    } finally {
      dispose();
    }
  }

  if (tail.length === 1 && tail[0] === 'reverse' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const refs = Array.isArray(body.refs) ? body.refs.map(asText).filter(Boolean) : [];
    if (!refs.length) throw new HttpError(400, '反推提示词需要一张图片', { code: 'bad-request' });
    if (refs.length > REFS_MAX) throw new HttpError(400, `一次最多反推 ${REFS_MAX} 张参考图`, { code: 'bad-request' });
    const media = body.media === undefined ? 'image' : asText(body.media);
    if (media !== 'image') {
      throw new HttpError(400, '反推目前只支持图片（media: image）；视频请先在画布抽取关键帧图片后再反推', { code: 'unsupported-media' });
    }

    const projectId = asText(body.projectId);
    const root = projectId
      ? (await deps.project?.(projectId).catch(() => null))?.path ?? null
      : (await deps.currentProject?.().catch(() => null))?.path ?? null;
    if (refs.some((r) => !/^https?:\/\//i.test(r) && !r.startsWith('data:image/')) && !root) {
      throw new HttpError(400, '反推本地图片需要知道当前项目（projectId）', { code: 'no-project' });
    }

    const { signal, dispose } = routeSignal(res, REVERSE_TOTAL_TIMEOUT_MS);
    const runDeps = { ...deps, signal };
    try {
      const pictures = await Promise.all(refs.map((ref) => refToVisionDataUri(ref, root, runDeps)));
      throwIfAborted(signal);

      const overrideModel = asText(body.model).slice(0, 120);
      const candidates = await withAbort(resolveVisionTargets({ ...runDeps, overrideModel }), signal);
      if (!candidates.length) {
        throw new HttpError(400, '反推提示词需要能看图的模型：本机未发现视觉模型（可启动带 Qwen-VL/LLaVA 等模型的 Ollama 或 LM Studio），或在 设置 → 服务 里连接火山引擎 Ark / OpenAI 的 Key', { code: 'no-vision-model' });
      }
      const instruction = '你是提示词反推助手。仔细观察图片，写出一条能高度还原它的图片生成提示词，自然融入：主体及外观细节、场景环境与背景、构图与机位视角、光线方向与色温、色彩基调、材质纹理与画风质感。只输出这一条提示词本身，不要解释、不要列条目、不要加任何前缀。';
      /** @type {any[]} */
      const content = [{ type: 'text', text: instruction }];
      for (const url of pictures) content.push({ type: 'image_url', image_url: { url } });

      const answer = await reverseWithFallback(candidates, [{ role: 'user', content }], runDeps);
      throwIfAborted(signal);
      return json(res, 200, answer);
    } finally {
      dispose();
    }
  }

  throw new HttpError(404, '没有这个提示词优化 API', { code: 'no-such-api' });
}

/* ── 看图反推（视觉通道）：与上面的本机文本 1.5B 完全隔离，不共用模型进程 ── */

const REF_MAX = 10 * 1024 * 1024;
const REFS_MAX = 4;
const VISION_SCALE_FILTER = "scale='if(gt(iw,ih),min(iw,1568),-2)':'if(gt(iw,ih),-2,min(ih,1568))'";

/** 模型名里一眼能认出是视觉对话模型的特征（排除 embedding 向量模型）。 */
const LOCAL_VLM_NAME = /(?:\bvl\b|vision|llava|minicpm-?v|smolvlm|moondream|internvl|pixtral|qwen[\d.]*-?vl|gemma3)/i;

/** 按魔数识别真实图片格式（不信 content-type 头、扩展名或 data: 前缀自报的类型）。 */
/** @param {Buffer} buf */
function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  const head6 = buf.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp' && ['avif', 'avis'].includes(buf.subarray(8, 12).toString('ascii'))) return 'image/avif';
  return null;
}

/** @param {Buffer} bytes */
function checkedImage(bytes) {
  if (!bytes?.length || bytes.length > REF_MAX) throw new HttpError(400, '参考图为空或超过 10MB 上限', { code: 'bad-request' });
  const mime = sniffImageMime(bytes);
  if (!mime) throw new HttpError(400, '参考图不是支持的图片格式（支持 PNG / JPEG / WebP / GIF / BMP / AVIF）', { code: 'bad-request' });
  return { bytes, mime };
}

/** 流式限量读：累计一超上限立刻中断流并抛错，绝不把超大响应整块读进内存。 */
/** @param {any} stream @param {number} max */
async function readStreamCapped(stream, max) {
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > max) throw new HttpError(400, '参考图超过 10MB 上限', { code: 'bad-request' });
      chunks.push(buf);
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks, total);
}

/** 环回、私网、link-local（含云元数据 169.254.169.254）、CGNAT、未指定与组播地址一律视为内网。 */
/** @param {string | null | undefined} rawIp */
function isPrivateIp(rawIp) {
  let ip = String(rawIp ?? '').trim().toLowerCase();
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (isIP(tail) === 4) ip = tail;
    else {
      const groups = tail.split(':').map((g) => parseInt(g || '0', 16));
      if (groups.length === 2 && groups.every((n) => n >= 0 && n <= 0xffff)) {
        ip = [(groups[0] >> 8) & 255, groups[0] & 255, (groups[1] >> 8) & 255, groups[1] & 255].join('.');
      }
    }
  }
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (ip === '::' || ip === '::1') return true;
  return /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || ip.startsWith('ff');
}

function ssrfRefusal() {
  return new HttpError(400, '参考图 URL 不允许指向本机或内网地址', { code: 'bad-request' });
}

/** 远程参考图每一跳（初始 URL 与每次重定向目标）都必须过协议 + 主机名 + DNS 解析结果的公网校验。 */
/** @param {string} raw @param {any} deps */
async function assertPublicImageUrl(raw, deps) {
  let url;
  try { url = new URL(raw); } catch { throw new HttpError(400, '参考图地址不是合法 URL', { code: 'bad-request' }); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw ssrfRefusal();
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw ssrfRefusal();
  if (isIP(host)) {
    if (isPrivateIp(host)) throw ssrfRefusal();
  } else {
    const lookupImpl = deps.lookupImpl ?? lookup;
    const addrs = await lookupImpl(host, { all: true, verbatim: true }).catch(() => []);
    throwIfAborted(deps.signal);
    if (!Array.isArray(addrs) || !addrs.length || addrs.some((a) => isPrivateIp(a?.address ?? a))) throw ssrfRefusal();
  }
  return url.href;
}

/** @param {string} ref @param {any} deps */
async function remoteImageBytes(ref, deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  let current = ref;
  const MAX_REDIRECTS = 3;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    throwIfAborted(deps.signal);
    const target = await assertPublicImageUrl(current, deps);
    let res;
    try {
      res = await doFetch(target, {
        redirect: 'manual',
        headers: { accept: 'image/*' },
        signal: combineSignals([deps.signal, AbortSignal.timeout(15_000)]),
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throwIfAborted(deps.signal);
      throw new HttpError(400, '参考图地址下载不到', { code: 'bad-request' });
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (res.body) await res.body.cancel().catch(() => {});
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) throw new HttpError(400, '参考图下载重定向过多或缺少目标地址', { code: 'bad-request' });
      try { current = new URL(location, target).href; } catch { throw new HttpError(400, '参考图重定向地址无效', { code: 'bad-request' }); }
      continue;
    }
    if (!res.ok) throw new HttpError(400, `参考图下载失败（HTTP ${res.status}）`, { code: 'bad-request' });
    const length = Number(res.headers.get('content-length') ?? 0);
    if (Number.isFinite(length) && length > REF_MAX) {
      if (res.body) await res.body.cancel().catch(() => {});
      throw new HttpError(400, '参考图超过 10MB 上限', { code: 'bad-request' });
    }
    if (!res.body) throw new HttpError(400, '参考图响应没有内容', { code: 'bad-request' });
    try {
      const bytes = await readStreamCapped(Readable.fromWeb(/** @type {any} */ (res.body)), REF_MAX);
      return checkedImage(bytes);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throwIfAborted(deps.signal);
      throw new HttpError(400, '参考图读取不完整', { code: 'bad-request' });
    }
  }
  throw new HttpError(400, '参考图下载失败', { code: 'bad-request' });
}

/**
 * 参考图读成已校验魔数的图片字节。
 * 安全边界：本地走 files.mjs 的 `readable()`（与项目其它读文件接口同一套防穿越/防符号链接逃逸/防工具目录规则）；
 * 远程手动跟随重定向并逐跳做防 SSRF 校验；读取全程限量（≤10MB）；MIME 只按图片魔数判定。
 * @param {string} ref @param {string | null} root
 * @param {{ fetchImpl?: typeof fetch, lookupImpl?: Function, signal?: AbortSignal }} deps
 */
async function refToImage(ref, root, deps) {
  throwIfAborted(deps.signal);
  if (ref.startsWith('data:')) {
    const match = /^data:[^;,]*;base64,([^]*)$/i.exec(ref);
    if (!match || !match[1] || match[1].length > Math.ceil(REF_MAX / 3) * 4 + 64) {
      throw new HttpError(400, '参考图 data 格式不正确或超过 10MB 上限', { code: 'bad-request' });
    }
    return checkedImage(Buffer.from(match[1].replace(/\s+/g, ''), 'base64'));
  }
  if (/^https?:\/\//i.test(ref)) return remoteImageBytes(ref, deps);
  if (!root) throw new HttpError(400, '参考图必须位于当前项目目录内', { code: 'bad-request' });
  let rel = ref;
  if (isAbsolute(ref)) {
    rel = relative(resolve(root), resolve(ref));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new HttpError(400, '参考图必须位于当前项目目录内', { code: 'bad-request' });
    }
  }
  let at;
  try {
    at = readable(root, rel);
  } catch {
    throw new HttpError(400, '参考图必须位于当前项目目录内', { code: 'bad-request' });
  }
  let bytes;
  try {
    const info = await stat(at);
    if (!info.isFile() || !info.size || info.size > REF_MAX) {
      throw new HttpError(400, '参考图为空或超过 10MB 上限', { code: 'bad-request' });
    }
    bytes = await readStreamCapped(createReadStream(at), REF_MAX);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throwIfAborted(deps.signal);
    throw new HttpError(400, '读不了这张参考图（文件不存在或不可读）', { code: 'bad-request' });
  }
  return checkedImage(bytes);
}

/** 用仓库自带的 ffmpeg 等比压到长边 ≤1568 的 JPEG（失败/无 ffmpeg 退回 null，由调用方用原图兜底）。 */
/** @param {Buffer} bytes @param {AbortSignal} [signal] */
function compressWithFfmpeg(bytes, signal) {
  return new Promise((resolveOut) => {
    let ffmpeg = '';
    try { ffmpeg = ffmpegPrograms().ffmpeg; } catch { resolveOut(null); return; }
    let child;
    try {
      child = execFile(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', 'pipe:0',
        '-vf', VISION_SCALE_FILTER, '-frames:v', '1',
        '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '3', 'pipe:1',
      ], { encoding: 'buffer', maxBuffer: 24 * 1024 * 1024, timeout: 20_000, windowsHide: true, signal }, (error, stdout) => {
        if (error || !stdout || !stdout.length) resolveOut(null);
        else resolveOut(Buffer.from(stdout));
      });
    } catch {
      resolveOut(null);
      return;
    }
    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(bytes);
    }
  });
}

/** 读取并压成适合视觉模型的 data URI（压不动就保留原格式字节）。 */
/** @param {any} ref @param {any} root @param {any} deps */
async function refToVisionDataUri(ref, root, deps) {
  const original = await refToImage(ref, root, deps);
  throwIfAborted(deps.signal);
  let chosen = original;
  try {
    const compressed = deps.compressImage
      ? await deps.compressImage(original.bytes, original.mime)
      : await compressWithFfmpeg(original.bytes, deps.signal);
    throwIfAborted(deps.signal);
    const outBytes = Buffer.isBuffer(compressed) ? compressed : compressed?.bytes;
    if (outBytes?.length) {
      const sniffed = sniffImageMime(outBytes);
      if (sniffed) chosen = { bytes: outBytes, mime: sniffed };
    }
  } catch (e) {
    throwIfAborted(deps.signal);
    /* 压缩异常不阻塞反推，用原图兜底 */
  }
  return `data:${chosen.mime};base64,${chosen.bytes.toString('base64')}`;
}

/**
 * `/models` 列表缓存（TTL 45s）+ 并发单飞。
 * 缓存挂在 `WeakMap<fetchImpl, Map>` 上：默认全局 fetch 共享缓存；测试各自传 fetchImpl 时互不污染。
 * 只缓存非空结果——空列表（本机服务刚启动前探测过）不缓存，用户开了 Ollama 马上就能搜到。
 */
const MODEL_CACHE = new WeakMap();
/** @param {string} baseUrl @param {string} key @param {number} timeoutMs @param {any} deps */
function cachedModels(baseUrl, key, timeoutMs, deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  let bucket = MODEL_CACHE.get(doFetch);
  if (!bucket) { bucket = new Map(); MODEL_CACHE.set(doFetch, bucket); }
  const mapKey = `${baseUrl}|${key}`;
  const now = Date.now();
  const hit = bucket.get(mapKey);
  if (hit?.models && now - hit.at < MODEL_LIST_TTL_MS) return Promise.resolve(hit.models);
  if (hit?.inflight) return hit.inflight;

  const p = (async () => {
    const headers = key ? { authorization: `Bearer ${key}` } : {};
    try {
      const res = await doFetch(`${baseUrl.replace(/\/+$/, '')}/models`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return [];
      const body = await res.json().catch(() => null);
      const models = Array.isArray(body?.data) ? body.data.map((/** @type {any} */ m) => String(m?.id ?? '')).filter(Boolean) : [];
      if (models.length) bucket.set(mapKey, { at: Date.now(), models, inflight: null });
      else bucket.delete(mapKey);
      return models;
    } catch {
      bucket.delete(mapKey);
      return [];
    }
  })();
  bucket.set(mapKey, { at: 0, models: null, inflight: p });
  void p.then(() => { if (bucket.get(mapKey)?.inflight === p) bucket.delete(mapKey); }, () => { if (bucket.get(mapKey)?.inflight === p) bucket.delete(mapKey); });
  return p;
}

/**
 * 解析可用的视觉服务候选（按优先级排好序返回）。
 * 云端：Ark 与 OpenAI 的候选都会进入列表（不再「有 Ark 就不列 OpenAI」），且 OpenAI 交错排在第二位，
 * 避免 Ark 的 3 个候选把跨 provider 降级名额挤光。
 * @param {{ fetchImpl?: typeof fetch, overrideModel?: string, readSettings?: () => Promise<any>, env?: Record<string, string | undefined>, localVisionBases?: string[], signal?: AbortSignal }} deps
 */
async function resolveVisionTargets(deps) {
  const env = deps.env ?? process.env;
  const override = asText(deps.overrideModel) || asText(env.OPENFILM_VISION_MODEL);
  const listModels = (/** @type {string} */ baseUrl, /** @type {string} */ key, /** @type {number} */ timeoutMs) =>
    cachedModels(baseUrl, key, timeoutMs, deps);

  // 1. 显式环境变量指定的 OpenAI 兼容视觉端点：独占通道——连不上或没配模型时宁可报错，绝不降级发云端
  const explicitRaw = asText(env.OPENFILM_VISION_BASE_URL);
  const explicitBase = explicitRaw.replace(/\/+$/, '');
  if (explicitRaw) {
    if (!/^https?:\/\//i.test(explicitBase)) {
      throw new HttpError(400, 'OPENFILM_VISION_BASE_URL 必须是 http(s):// 地址', { code: 'bad-request' });
    }
    const apiKey = asText(env.OPENFILM_VISION_API_KEY);
    if (override) return [{ name: 'openai-compatible', baseUrl: explicitBase, apiKey, model: override, localOnly: true }];
    const models = await listModels(explicitBase, apiKey, 3000).catch(() => []);
    throwIfAborted(deps.signal);
    if (!Array.isArray(models) || !models.length) {
      throw new HttpError(502, 'OPENFILM_VISION_BASE_URL 指定的视觉端点连不上或拒绝了 /models，图片没有发往云端', { code: 'local-vision-unavailable' });
    }
    const model = models.find((m) => LOCAL_VLM_NAME.test(m) && !/embed/i.test(m)) || models[0] || '';
    if (!model) {
      throw new HttpError(400, 'OPENFILM_VISION_BASE_URL 端点没有可用模型（可设 OPENFILM_VISION_MODEL 指定模型名），图片没有发往云端', { code: 'local-vision-unavailable' });
    }
    return [{ name: 'openai-compatible', baseUrl: explicitBase, apiKey, model, localOnly: true }];
  }

  // 2. 本机开源视觉服务（Ollama / LM Studio）：本地一旦找到就只走本地候选，不混云端；找到即停不再探第二个端口
  const bases = deps.localVisionBases ?? [
    'http://127.0.0.1:11434/v1', // Ollama
    'http://127.0.0.1:1234/v1',  // LM Studio
  ];
  const localTargets = [];
  for (const baseUrl of bases) {
    throwIfAborted(deps.signal);
    const models = /** @type {string[]} */ (await withAbort(listModels(baseUrl, '', 1500).catch(() => []), deps.signal));
    const visionModels = override
      ? models.filter((m) => m === override)
      : models.filter((m) => LOCAL_VLM_NAME.test(m) && !/embed/i.test(m));
    for (const model of visionModels.slice(0, 2)) {
      const name = baseUrl.includes('11434') ? 'ollama' : baseUrl.includes('1234') ? 'lmstudio' : 'local-vlm';
      localTargets.push({ name, baseUrl, apiKey: '', model, localOnly: true });
    }
    if (localTargets.length) break;
  }
  if (localTargets.length) return localTargets;

  // 3. 已配置且未断开的云端视觉服务：火山引擎 Ark、OpenAI
  const settings = await (deps.readSettings ? deps.readSettings() : readSettings()).catch(() => ({ keys: {}, off: [] }));
  const off = Array.isArray(settings?.off) ? settings.off : [];
  const keys = settings?.keys ?? {};
  const arkBase = `${serviceUrl('ARK', 'https://ark.cn-beijing.volces.com').replace(/\/+$/, '')}/api/v3`;
  /* 用户在 设置 → 服务 里点了断开（off）的服务，环境变量里的 Key 也不能绕过（与 keys.mjs providerKey 同一规则） */
  const arkKey = off.includes('doubao-ark') ? '' : (asText(keys['doubao-ark']) || asText(env.ARK_API_KEY));
  /** @type {{ name: string, baseUrl: string, apiKey: string, model: string }[]} */
  const arkTargets = [];
  if (arkKey) {
    const arkModels = /** @type {string[]} */ (await withAbort(listModels(arkBase, arkKey, 8000).catch(() => []), deps.signal));
    throwIfAborted(deps.signal);
    /* 覆盖 doubao-seed-*、doubao-1.5-vision-*、*-vision-* 以及常见开源视觉模型命名；排除视频/绘图/语音/向量/角色模型 */
    const NON_CHAT = /seedance|seedream|seed3d|video|tts|asr|audio|speech|music|translation|embed|character|image|paint|diffusion/i;
    const isChatVision = (/** @type {string} */ id) => !NON_CHAT.test(id) && (
      /^doubao-seed-\d/i.test(id) || /^doubao-[\d.]+-vision/i.test(id) || /-vision(?:-|$)/i.test(id) || LOCAL_VLM_NAME.test(id)
    );
    const candidates = override ? [override] : arkModels.filter(isChatVision).sort((a, b) => {
      const rank = (/** @type {string} */ s) => (/lite|flash/i.test(s) ? 0 : /pro/i.test(s) ? 2 : 1);
      return rank(a) - rank(b) || b.localeCompare(a); // 同级里日期新（版本号大）的在前
    });
    for (const model of (candidates.length ? candidates : ['doubao-seed-2-0-lite']).slice(0, 3)) {
      arkTargets.push({ name: 'doubao-ark', baseUrl: arkBase, apiKey: arkKey, model });
    }
  }

  const openaiKey = off.includes('openai') ? '' : (asText(keys.openai) || asText(env.OPENAI_API_KEY));
  /** @type {{ name: string, baseUrl: string, apiKey: string, model: string }[]} */
  const openaiTargets = openaiKey
    ? [{ name: 'openai', baseUrl: `${serviceUrl('OPENAI', 'https://api.openai.com').replace(/\/+$/, '')}/v1`, apiKey: openaiKey, model: override || 'gpt-4o-mini' }]
    : [];

  /* 交错排列：Ark 首选 → OpenAI（若有）→ Ark 其余备选，跨 provider 冗余不会被 Ark 单个 provider 占满名额 */
  if (openaiTargets.length && arkTargets.length > 1) {
    return [arkTargets[0], openaiTargets[0], ...arkTargets.slice(1)];
  }
  return [...arkTargets, ...openaiTargets];
}

/** 向 OpenAI 兼容 chat/completions 发一次多模态请求（messagesJson 已预序列化，降级重试不重复 stringify 大图 base64）。 */
/** @param {{ name: string, baseUrl: string, apiKey: string, model: string }} target @param {string} messagesJson @param {any} deps */
async function askVision(target, messagesJson, deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const headers = /** @type {Record<string, string>} */ ({ 'content-type': 'application/json' });
  if (target.apiKey) headers.authorization = `Bearer ${target.apiKey}`;
  const bodyJson = `{"model":${JSON.stringify(target.model)},"messages":${messagesJson},"max_tokens":700}`;
  let res;
  try {
    res = await doFetch(`${target.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST', headers,
      body: bodyJson,
      signal: combineSignals([deps.signal, AbortSignal.timeout(VISION_CHAT_TIMEOUT_MS)]),
    });
  } catch (e) {
    if (deps.signal?.aborted) throw cancelledError();
    throw new HttpError(502, `${target.name} 视觉服务连不上（${e instanceof Error ? e.message : String(e)}）`, { code: 'provider-unavailable' });
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    throwIfAborted(deps.signal);
    if (outOfBalance(res.status, raw)) throw new HttpError(402, `${target.name} 的余额不够了`, { code: 'balance' });
    let detail = raw.slice(0, 240);
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.error?.message === 'string') detail = parsed.error.message;
    } catch { /* 不是 JSON 就用原文截断 */ }
    throw new HttpError(res.status === 401 || res.status === 403 ? 400 : 502, `${target.name} 视觉模型答了 ${res.status}${detail ? `：${detail}` : ''}`, {
      code: res.status === 401 || res.status === 403 ? 'no-key' : 'provider-failed',
    });
  }
  const answer = await res.json().catch(() => null);
  throwIfAborted(deps.signal);
  const content = answer?.choices?.[0]?.message?.content;
  const text = (typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((/** @type {any} */ p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '').trim();
  if (!text) throw new HttpError(502, `${target.name} 视觉模型没有答出内容`, { code: 'empty-answer' });
  return text;
}

/** 跨 provider / 同 provider 多模型依次降级（最多 4 个候选）：首个成功即返回；取消、余额不足、密钥无效立即抛出不再降级。 */
/** @param {Array<{ name: string, baseUrl: string, apiKey: string, model: string, localOnly?: boolean }>} targets @param {any} messages @param {any} deps */
async function reverseWithFallback(targets, messages, deps) {
  const messagesJson = JSON.stringify(messages);
  let lastError = /** @type {any} */ (null);
  for (const target of targets.slice(0, REVERSE_MAX_ATTEMPTS)) {
    throwIfAborted(deps.signal);
    try {
      const text = await askVision(target, messagesJson, deps);
      return { text, via: `${target.name}/${target.model}` };
    } catch (e) {
      lastError = e;
      const code = e instanceof HttpError ? e.extra?.code : undefined;
      if (deps.signal?.aborted || code === 'cancelled') throw cancelledError();
      /* 余额不足或密钥无效是账号级问题，换模型也没用，直接如实抛出 */
      if (code === 'balance' || code === 'no-key') throw e;
    }
  }
  if (lastError instanceof HttpError && targets.every((t) => t.localOnly) && lastError.extra?.code !== 'local-vision-unavailable') {
    throw new HttpError(lastError.status, `${lastError.message}（本机视觉服务未答出，图片没有发往云端）`, { code: lastError.extra?.code });
  }
  if (lastError instanceof HttpError) throw lastError;
  throw new HttpError(502, `反推失败（${lastError instanceof Error ? lastError.message : String(lastError ?? '')}）`, { code: 'provider-failed' });
}
