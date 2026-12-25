// @ts-check
/**
 * 提示词优化的服务端路由：
 *   POST /api/ai/prompt/optimize  { text, media, tone? }       → { text, via }  文本优化：只跑本机固定权重 Qwen2.5-1.5B
 *   POST /api/ai/prompt/reverse   { refs, media?, projectId? }  → { text, via }  看图反推：视觉模型（看不了图纯属硬要求）
 *
 * 文本优化的刻意约束：
 *  - 底层直接调 `src/prompt-optimizer.mjs` 的 `promptChat()`，它只加载 Qwen2.5-1.5B（优先 Q4_K_M 这一份）；
 *  - 即使老的 prefs.json 里还留着 `promptAssistant.optimize = 'openai'` 之类字段，这里也完全不读、不影响模型选择；
 *  - 按媒体配的优化技能（`prefs.optimizeSkill`，设置 → 技能 里配）仍然生效，因为它只改写法规则、不换模型。
 *
 * 看图反推为什么单独一条视觉通道：Qwen2.5-1.5B-Instruct 是纯文本权重、没有视觉投影器，物理上读不了图片。
 * 反推模型按以下顺序解析（不读废弃的 prefs.promptAssistant）：
 *  1. 环境变量 OPENFILM_VISION_BASE_URL 显式指定的 OpenAI 兼容视觉端点（本地 vLLM / llama-server --mmproj 等）；
 *  2. 本机正在运行的开源视觉服务（Ollama 11434 / LM Studio 1234 的 /models 里带视觉特征的模型）——内容不出本机；
 *  3. 设置里已连接（未断开）的云端视觉服务：火山引擎 Ark（ARK_API_KEY / providers.json，自动挑已列出的 doubao-seed-* 多模态模型并降级）、OpenAI（OPENAI_API_KEY）。
 * 找到本地视觉模型就只走本地（不把图片偷偷发到云端）；本地没有才用已配 Key 的云端服务，via 如实标明谁答的。
 *
 * 如实报错：文本优化缺资产回 `model-not-installed`，没有可用视觉模型回 `no-vision-model`，答空回 `empty-answer`，
 * 绝不把原文原样退回去假装改写或反推过。
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { HttpError, json, readJson } from '../http.mjs';
import { readPrefs } from '../prefs.mjs';
import { readSettings } from '../keys.mjs';
import { mimeOf, outOfBalance, serviceUrl } from '../providers/common.mjs';
import { instructionsOf, optimizeSkillOf, readSkills, shapeOf, skillFor } from './skills.mjs';

/** 本机模型在 via 里亮出的文件名（与 src/prompt-optimizer.mjs 的 DEFAULT_MODEL.file 一致）。 */
const LOCAL_MODEL_FILE = 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf';
const LOCAL_PROVIDER = 'local-qwen';

const MEDIA_NAMES = /** @type {Record<string, string>} */ ({ image: '图片', video: '视频', audio: '音频', music: '音乐', sfx: '音效', auto: '素材', other: '素材' });
/** 媒体档 → 提示词专业方向（src/prompt-optimizer.mjs 里的 music/sfx/image/video/auto）。 */
const KIND_OF_MEDIA = /** @type {Record<string, string>} */ ({ image: 'image', video: 'video', music: 'music', audio: 'music', sfx: 'sfx', auto: 'auto', other: 'auto' });

/** @param {unknown} value */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * 问本机那份固定千问：资产与 llama-server 进程全归 packages/openfilm/src/prompt-optimizer.mjs 管。
 * 测试传 deps.localChat 顶掉真实进程调用。
 * @param {any[]} messages
 * @param {{ localChat?: (messages: any[]) => Promise<{ ok: boolean, text: string, reason: string, detail?: string }> }} deps
 * @returns {Promise<string>}
 */
async function askLocalModel(messages, deps) {
  let chat = deps.localChat;
  if (!chat) {
    try {
      const mod = await import('../../../src/prompt-optimizer.mjs');
      chat = (/** @type {any[]} */ list) => mod.promptChat({ messages: list, maxTokens: 512 });
    } catch (e) {
      throw new HttpError(501, `本机提示词模型模块没带上（${e instanceof Error ? e.message : String(e)}）`, { code: 'no-such-api' });
    }
  }
  const answer = await chat(messages);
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
 * `/api/ai/prompt*`。只认 `POST optimize`，其余一律 404。
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string[]} rest
 * @param {{ prefs?: { read: () => any },
 *   skills?: () => any[], localChat?: (messages: any[]) => Promise<{ ok: boolean, text: string, reason: string, detail?: string }>,
 *   project?: (id: string) => Promise<{ path: string } | null>, currentProject?: () => Promise<{ path: string } | null> }} [deps]
 */
export async function promptRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  /* 接线的人给的是 ['prompt', …] 还是 ['optimize'] 都认 */
  const tail = rest[0] === 'prompt' ? rest.slice(1) : rest;

  if (tail.length === 1 && tail[0] === 'optimize' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const text = asText(body.text);
    if (!text) throw new HttpError(400, '要优化的提示词呢', { code: 'bad-request' });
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

    const { instructionFor, buildOptimizeUserContent } = await import('../../../src/prompt-optimizer.mjs');
    const base = instructionFor(KIND_OF_MEDIA[media] ?? 'auto');
    const instruction = skill ? `${base}\n\n按这个技能的要求来：\n${instructionsOf(skill)}` : base;
    const user = buildOptimizeUserContent(text, tone);
    const messages = [
      { role: 'system', content: instruction },
      { role: 'user', content: user },
    ];
    return json(res, 200, {
      text: await askLocalModel(messages, deps),
      via: `${LOCAL_PROVIDER}/${LOCAL_MODEL_FILE}`,
    });
  }

  if (tail.length === 1 && tail[0] === 'reverse' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const refs = Array.isArray(body.refs) ? body.refs.map(asText).filter(Boolean) : [];
    if (!refs.length) throw new HttpError(400, '反推提示词需要一张图片', { code: 'bad-request' });
    if (refs.length > REFS_MAX) throw new HttpError(400, `一次最多反推 ${REFS_MAX} 张参考图`, { code: 'bad-request' });
    const media = body.media === undefined ? 'image' : asText(body.media);
    if (!['image', 'video'].includes(media)) throw new HttpError(400, '反推 media 只支持 image 或 video', { code: 'bad-request' });

    const projectId = asText(body.projectId);
    const root = projectId
      ? (await deps.project?.(projectId).catch(() => null))?.path ?? null
      : (await deps.currentProject?.().catch(() => null))?.path ?? null;
    if (refs.some((r) => !/^https?:\/\//i.test(r) && !r.startsWith('data:image/')) && !root) {
      throw new HttpError(400, '反推本地图片需要知道当前项目（projectId）', { code: 'no-project' });
    }
    const pictures = await Promise.all(refs.map((ref) => refToDataUri(ref, root, deps)));

    const overrideModel = asText(body.model).slice(0, 120);
    const candidates = await resolveVisionTargets({ ...deps, overrideModel });
    if (!candidates.length) {
      throw new HttpError(400, '反推提示词需要能看图的模型：本机未发现视觉模型（可启动带 Qwen-VL/LLaVA 等模型的 Ollama 或 LM Studio），或在 设置 → 服务 里连接火山引擎 Ark / OpenAI 的 Key', { code: 'no-vision-model' });
    }
    const instruction = media === 'video'
      ? '你是提示词反推助手。观察这些画面，写出能做出它的视频生成提示词，涵盖主体动作、场景、机位与运镜方式、光线与色彩基调、整体风格。只输出提示词本身，不要解释、不要列条目。'
      : '你是提示词反推助手。仔细观察图片，写出一条能高度还原它的图片生成提示词，自然融入：主体及外观细节、场景环境与背景、构图与机位视角、光线方向与色温、色彩基调、材质纹理与画风质感。只输出这一条提示词本身，不要解释、不要列条目、不要加任何前缀。';
    /** @type {any[]} */
    const content = [{ type: 'text', text: instruction }];
    for (const url of pictures) content.push({ type: 'image_url', image_url: { url } });

    return json(res, 200, await reverseWithFallback(candidates, [{ role: 'user', content }], deps));
  }

  throw new HttpError(404, '没有这个提示词优化 API', { code: 'no-such-api' });
}

/* ── 看图反推（视觉通道）：与上面的本机文本 1.5B 完全隔离，不共用模型进程 ── */

const REF_MAX = 10 * 1024 * 1024;
const REFS_MAX = 4;

/** 模型名里一眼能认出是视觉对话模型的特征（排除 embedding 向量模型）。 */
const LOCAL_VLM_NAME = /(?:\bvl\b|vision|llava|minicpm-?v|smolvlm|moondream|internvl|pixtral|qwen[\d.]*-?vl|gemma3)/i;

/**
 * 参考图统一读成 data URI（云端视觉服务拉不到页面的 127.0.0.1 图片地址，所以本地项目文件必须转成 base64）。
 * @param {string} ref @param {string | null} root
 * @param {{ fetchImpl?: typeof fetch }} deps
 */
async function refToDataUri(ref, root, deps) {
  if (ref.startsWith('data:image/')) return ref;
  if (/^https?:\/\//i.test(ref)) {
    const doFetch = deps.fetchImpl ?? fetch;
    let res;
    try {
      res = await doFetch(ref, { signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new HttpError(400, '参考图地址下载不到', { code: 'bad-request' });
    }
    if (!res.ok) throw new HttpError(400, `参考图下载失败（HTTP ${res.status}）`, { code: 'bad-request' });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length || bytes.length > REF_MAX) throw new HttpError(400, '参考图为空或超过 10MB 上限', { code: 'bad-request' });
    const type = (res.headers.get('content-type') || mimeOf(ref)).split(';')[0];
    return `data:${type.startsWith('image/') ? type : 'image/png'};base64,${bytes.toString('base64')}`;
  }
  const at = isAbsolute(ref) ? resolve(ref) : resolve(root ?? '', ref);
  const inside = relative(root ?? '', at);
  if (!root || !inside || inside.startsWith('..') || isAbsolute(inside)) {
    throw new HttpError(400, '参考图必须位于当前项目目录内', { code: 'bad-request' });
  }
  let bytes;
  try {
    bytes = await readFile(at);
  } catch {
    throw new HttpError(400, '读不了这张参考图（文件不存在或不可读）', { code: 'bad-request' });
  }
  if (!bytes.length || bytes.length > REF_MAX) throw new HttpError(400, '参考图为空或超过 10MB 上限', { code: 'bad-request' });
  return `data:${mimeOf(at)};base64,${bytes.toString('base64')}`;
}

/**
 * 解析可用的视觉服务候选（按优先级排好序返回）。
 * @param {{ fetchImpl?: typeof fetch, overrideModel?: string, readSettings?: () => Promise<any>, env?: Record<string, string | undefined>, localVisionBases?: string[] }} deps
 */
async function resolveVisionTargets(deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const env = deps.env ?? process.env;
  const override = asText(deps.overrideModel) || asText(env.OPENFILM_VISION_MODEL);

  const listModels = async (/** @type {string} */ baseUrl, /** @type {string} */ key, /** @type {number} */ timeoutMs) => {
    const headers = key ? { authorization: `Bearer ${key}` } : {};
    const res = await doFetch(`${baseUrl.replace(/\/+$/, '')}/models`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.data) ? body.data.map((/** @type {any} */ m) => String(m?.id ?? '')).filter(Boolean) : [];
  };

  /** @type {{ name: string, baseUrl: string, apiKey: string, model: string }[]} */
  const targets = [];

  // 1. 显式环境变量指定的 OpenAI 兼容视觉端点（例如自己起的开源 VLM 服务）
  const explicitBase = asText(env.OPENFILM_VISION_BASE_URL);
  if (explicitBase && /^https?:\/\//i.test(explicitBase)) {
    let model = override;
    if (!model) {
      const models = await listModels(explicitBase, asText(env.OPENFILM_VISION_API_KEY), 3000).catch(() => []);
      model = models.find((m) => LOCAL_VLM_NAME.test(m) && !/embed/i.test(m)) || models[0] || '';
    }
    if (model) targets.push({ name: 'openai-compatible', baseUrl: explicitBase, apiKey: asText(env.OPENFILM_VISION_API_KEY), model });
  }

  // 2. 本机开源视觉服务（Ollama / LM Studio）：本地一旦找到就只走本地候选，不混云端
  if (!targets.length) {
    const bases = deps.localVisionBases ?? [
      'http://127.0.0.1:11434/v1', // Ollama
      'http://127.0.0.1:1234/v1',  // LM Studio
    ];
    for (const baseUrl of bases) {
      const models = await listModels(baseUrl, '', 1500).catch(() => []);
      const visionModels = override
        ? models.filter((m) => m === override)
        : models.filter((m) => LOCAL_VLM_NAME.test(m) && !/embed/i.test(m));
      for (const model of visionModels.slice(0, 2)) {
        const name = baseUrl.includes('11434') ? 'ollama' : baseUrl.includes('1234') ? 'lmstudio' : 'local-vlm';
        targets.push({ name, baseUrl, apiKey: '', model });
      }
      if (targets.length) break; // 找到一个本地视觉服务就够用，不再多探另一个端口
    }
    if (targets.length) return targets;
  }

  // 3. 已配置且未断开的云端视觉服务：火山引擎 Ark、OpenAI
  const settings = await (deps.readSettings ? deps.readSettings() : readSettings()).catch(() => ({ keys: {}, off: [] }));
  const off = Array.isArray(settings?.off) ? settings.off : [];
  const keys = settings?.keys ?? {};
  const arkBase = `${serviceUrl('ARK', 'https://ark.cn-beijing.volces.com').replace(/\/+$/, '')}/api/v3`;
  const arkKey = (!off.includes('doubao-ark') && asText(keys['doubao-ark'])) || asText(env.ARK_API_KEY);
  if (arkKey) {
    const arkModels = await listModels(arkBase, arkKey, 8000).catch(() => []);
    const isChatVision = (/** @type {string} */ id) => /^doubao-seed-\d/i.test(id)
      && !/seedance|seedream|seed3d|audio|translation|embedding|character/i.test(id);
    const candidates = override ? [override] : arkModels.filter(isChatVision).sort((a, b) => {
      const rank = (/** @type {string} */ s) => (/lite|flash/i.test(s) ? 0 : /pro/i.test(s) ? 2 : 1);
      return rank(a) - rank(b) || b.localeCompare(a); // 同级里日期新（版本号大）的在前
    });
    for (const model of (candidates.length ? candidates : ['doubao-seed-2-0-lite']).slice(0, 3)) {
      targets.push({ name: 'doubao-ark', baseUrl: arkBase, apiKey: arkKey, model });
    }
  }

  const openaiKey = (!off.includes('openai') && asText(keys.openai)) || asText(env.OPENAI_API_KEY);
  if (openaiKey && (!targets.length || !arkKey)) {
    const model = override || 'gpt-4o-mini';
    targets.push({ name: 'openai', baseUrl: `${serviceUrl('OPENAI', 'https://api.openai.com').replace(/\/+$/, '')}/v1`, apiKey: openaiKey, model });
  }
  return targets;
}

/** 向 OpenAI 兼容 chat/completions 发一次多模态请求，返回文本。 */
async function askVision(target, messages, deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const headers = { 'content-type': 'application/json' };
  if (target.apiKey) headers.authorization = `Bearer ${target.apiKey}`;
  let res;
  try {
    res = await doFetch(`${target.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST', headers,
      body: JSON.stringify({ model: target.model, messages, max_tokens: 700 }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    throw new HttpError(502, `${target.name} 视觉服务连不上（${e instanceof Error ? e.message : String(e)}）`, { code: 'provider-unavailable' });
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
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
  const content = answer?.choices?.[0]?.message?.content;
  const text = (typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((/** @type {any} */ p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '').trim();
  if (!text) throw new HttpError(502, `${target.name} 视觉模型没有答出内容`, { code: 'empty-answer' });
  return text;
}

/** 同一服务下可能有多个候选模型（例如 Ark 里某个未开通）：前几个依次降级，首个成功即返回。 */
async function reverseWithFallback(targets, messages, deps) {
  let lastError = /** @type {any} */ (null);
  for (const target of targets.slice(0, 3)) {
    try {
      const text = await askVision(target, messages, deps);
      return { text, via: `${target.name}/${target.model}` };
    } catch (e) {
      lastError = e;
      /* 余额不足或密钥无效是账号级问题，换模型也没用，直接如实抛出 */
      const code = e instanceof HttpError ? e.extra?.code : undefined;
      if (code === 'balance' || code === 'no-key') throw e;
    }
  }
  if (lastError instanceof HttpError) throw lastError;
  throw new HttpError(502, `反推失败（${lastError instanceof Error ? lastError.message : String(lastError ?? '')}）`, { code: 'provider-failed' });
}
