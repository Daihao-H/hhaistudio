// @ts-check
/**
 * 提示词助手（方案一 组 E）的服务端：优化、翻译、反推三个动作，和它们各用哪个模型的配置。
 *
 *   GET  /api/ai/prompt/config                                  → { optimize, translate, vision }
 *   PUT  /api/ai/prompt/config { optimize?, translate?, vision? } → 同上
 *   POST /api/ai/prompt/optimize  { text, media, tone? }         → { text, via }
 *   POST /api/ai/prompt/translate { text, targetLang }           → { text, via }
 *   POST /api/ai/prompt/reverse   { refs, media }                → { text, via }
 *
 * 这里的推理是**纯文本往返**，不是媒体生成：既有的 provider 体系按媒体类型（verb）组织，没有「文本对话」这一类，
 * 所以**不套** chooseProvider（它选不出文本服务）。走的是 OpenAI 兼容的 chat/completions：请求的形状与鉴权
 * 沿用 providers/openai.mjs 的写法（同样的 `authorization: Bearer <key>`、同样的 JSON 体、同样用
 * providers/common.mjs 判定余额与限额的那几个函数）；取 fetch 的那一步做成可注入的依赖，测试因此能用假的
 * 服务驱动 —— 这是与 common.mjs 的 call() 唯一的差别，其余约定都一样。
 *
 * 配置存在既有的 prefs.promptAssistant 里（**不存密钥**，只存用哪个服务、哪个模型、哪个地址）。prefs 的清洗
 * 只留字符串（prefsOf 里的 word()，而且 200 字封顶），所以每个槽存的是一小段 JSON 文本：写得进去、读得出来，
 * 超长的当场报错（config-too-long），不留半截。
 *
 * 密钥从既有的 keys.mjs 取（providerKey 那一条路：文件里的、环境变量里的、被人关掉的，都一样）。
 *
 * **说实话**：没配模型、服务没有密钥、服务连不上、服务答了错 —— 都如实报错（带一个稳定的 code 和一句读得懂
 * 的话），**绝不**把原文原样还回去假装优化过。
 *
 * 没配的那一档，读出来是 null（不是空对象）：空对象看不出「没配」和「配了但没填」。
 *
 * 拒绝码：no-such-api(404)、bad-request(400)、no-prompt-model(400)、no-key(400)、unknown-provider(400)、
 *         config-too-long(400)、no-project(404)、balance(402)、provider-unavailable(502)、provider-failed(502)、
 *         empty-answer(502)。
 *
 * **页面那边存的是一个 id，服务端读它**：resolveConfig 把 prefs 里那三格读成「这一次用哪个服务、哪个模型、哪个
 * 地址」——服务 id 从它自己的清单里取模型，本地后端问它自己要，应用里自己的模型（密钥在应用里）服务端看不到，
 * 如实说没配模型，不假装。
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { HttpError, json, readJson } from '../http.mjs';
import { mimeOf, outOfBalance, serviceUrl } from '../providers/common.mjs';
import { providerKey, readSettings } from '../keys.mjs';
import { readPrefs, writePrefs } from '../prefs.mjs';
import { instructionsOf, optimizeSkillOf, readSkills, shapeOf, skillFor } from './skills.mjs';

/** 提示词助手认识的服务：都是 OpenAI 兼容的 chat/completions。地址与既有 provider 的一致。 */
const SERVICES = /** @type {Record<string, { name: string, base: () => string, path: string, env: string, local: boolean }>} */ ({
  openai: { name: 'OpenAI', base: () => `${serviceUrl('OPENAI', 'https://api.openai.com')}/v1`, path: '/chat/completions', env: 'OPENAI_API_KEY', local: false },
  openrouter: { name: 'OpenRouter', base: () => `${serviceUrl('OPENROUTER', 'https://openrouter.ai')}/api/v1`, path: '/chat/completions', env: 'OPENROUTER_API_KEY', local: false },
  ollama: { name: 'Ollama', base: () => 'http://127.0.0.1:11434/v1', path: '/chat/completions', env: '', local: true },
  lmstudio: { name: 'LM Studio', base: () => 'http://127.0.0.1:1234/v1', path: '/chat/completions', env: '', local: true },
  'comfyui-qwen': { name: 'ComfyUI (Qwen H3)', base: () => '', path: '/chat/completions', env: '', local: true },
  local: { name: '本地服务', base: () => '', path: '/chat/completions', env: '', local: true },
  /* 随 MX 模型库走的那个千问（MX\llm：llama.cpp 的 llama-server + Qwen3-1.7B-Q4_K_M.gguf）。
     它没有要人填的地址与模型名 —— 资产在哪、什么时候起、什么时候空闲关，全由 packages/openfilm/src/
     prompt-optimizer.mjs 管（与 AI 页「命令面板 → 提示词优化」那个弹窗是**同一个**后端，
     不会为了这里再起第二个进程）。所以这一档没有 base()，走的是 askLocalQwen 而不是 HTTP 表。 */
  'local-qwen': { name: '本机千问', base: () => '', path: '/chat/completions', env: '', local: true },
});

/** 本机千问那一档的 id（服务端自己认，页面存的就是它）。 */
const LOCAL_QWEN = 'local-qwen';

/**
 * 媒体的说法（写进提问里）。
 *
 * 键与前端的 MediaKind 一样：`image | video | audio`（studio/ui/src/lib/ai-workflows.ts）。
 * `music` 是它的一个别名：早期这里写的是 music，而页面那边是 audio，两边对不上，
 * 音频那一档就永远被拒。`other` 是兜底（素材）。
 */
const MEDIA_NAMES = /** @type {Record<string, string>} */ ({ image: '图片', video: '视频', audio: '音频', music: '音乐', sfx: '音效', auto: '素材', other: '素材' });
/** 媒体档 → 提示词专业方向（与命令面板弹窗共用 src/prompt-optimizer.mjs 的那套定义）。 */
const KIND_OF_MEDIA = /** @type {Record<string, string>} */ ({ image: 'image', video: 'video', music: 'music', audio: 'music', sfx: 'sfx', auto: 'auto', other: 'auto' });

/** prefs 里一个槽最多能放多少字（prefs 自己的上限：prefsOf 的清洗只留 200 字以内的字符串）。 */
const SLOT_MAX = 200;
/** 一张参考图最多多少字节。 */
const REF_MAX = 10 * 1024 * 1024;
/** 一次最多几张参考图。 */
const REFS_MAX = 8;

/**
 * 一段文字（只当字符串看）。
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * 一个地址（只当 http(s) 看）。
 * @param {unknown} value
 * @returns {string}
 */
const asUrl = (value) => {
  const one = asText(value);
  if (!one) return '';
  try {
    const at = new URL(one);
    return at.protocol === 'http:' || at.protocol === 'https:' ? at.href : '';
  } catch { return ''; }
};

/**
 * prefs 里那三个槽（optimize / translate / vision）现在是各用什么。槽里放的是一小段 JSON 文本。
 * @param {{ promptAssistant?: Record<string, string> | null }} [prefs]
 * @returns {{ optimize: Record<string, string> | null, translate: Record<string, string> | null, vision: Record<string, string> | null }}
 */
export function readConfig(prefs = {}) {
  const kept = prefs.promptAssistant ?? {};
  /** @param {string} slot */
  const one = (slot) => {
    const raw = kept[slot];
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      /** @type {Record<string, string>} */
      const out = {};
      for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string' && value.trim()) out[key] = value.trim();
      return Object.keys(out).length ? out : null;
    } catch {
      /* 不是 JSON：那就是一个服务名（页面那边存的就是这种） */
      const provider = raw.trim();
      return SERVICES[provider] ? { provider } : null;
    }
  };
  return { optimize: one('optimize'), translate: one('translate'), vision: one('vision') };
}

/**
 * 服务自己的模型清单里，那个人为这个动作选的那个（没有就用它的第一个）。
 * @param {{ id: string, models?: Record<string, { id: string }[]> } | null} provider
 * @param {any} settings @param {string} verb
 * @returns {string | null}
 */
const modelOf = (provider, settings, verb) => {
  const list = provider?.models?.[verb] ?? [];
  if (!list.length) return null;
  const wanted = settings?.model?.[verb];
  return list.find((m) => m.id === wanted)?.id ?? list[0]?.id ?? null;
};

/**
 * 那些 provider：动态要（那个模块拉进来的东西不少），测试可以给一份假的。
 * @param {{ providers?: any[] }} deps
 * @returns {Promise<any[]>}
 */
/** @type {any[] | null} */
let providerList = null;
/** @param {{ providers?: any[] }} deps */
const providersOf = async (deps) => {
  if (deps.providers) return deps.providers;
  if (!providerList) {
    const mod = await import('../providers/index.mjs');
    providerList = mod.listProviders();
  }
  return providerList;
};

/**
 * 本地后端自己说的模型（它没有别的清单）：问它要，它说的第一个就是。
 * @param {string} base @param {{ fetchImpl?: typeof fetch }} deps
 * @returns {Promise<string | null>}
 */
async function firstModelAt(base, deps) {
  const doFetch = deps.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${base.replace(/\/+$/, '')}/models`, { method: 'GET', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
    for (const one of list) {
      const id = typeof one?.id === 'string' ? one.id : typeof one?.name === 'string' ? one.name : '';
      if (id) return id;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 一个动作这一次用哪一组：服务、模型、地址（地址是那个人自己配的那个，没有就是服务自己的默认那个）。
 * @typedef {{ provider: string, modelId: string | null, baseUrl: string | null }} Target
 * @typedef {{ optimize: Target | null, translate: Target | null, vision: Target | null }} ResolvedConfig
 */

/**
 * prefs 里那一个 id → 这一次用哪个服务、哪个模型、哪个地址。
 *
 * 页面那边存的就是一个 **id**（设置 → 提示词助手那一节：那个人的服务、或者本地后端、或者他在应用里配的
 * 自己的模型）。这里把它读成服务端真的能用的那一组：
 *   · 一段 JSON（PUT /api/ai/prompt/config 写进来的）：照着它来；
 *   · 服务 id（openai / openrouter）：模型从它自己的清单里取（那个人选的那个，没有就它第一个），地址从上面那张表取；
 *   · 本地后端（ollama / lmstudio）：地址是它默认的那个，模型是问它自己要的；
 *   · 应用里自己的模型（byok）：**服务端看不到它**（密钥在应用里）—— 如实说没配模型，不假装。
 *
 * null：服务端用不了它。
 * @param {string} raw
 * @param {{ providers: any[], settings: any, fetchImpl?: typeof fetch }} ctx
 * @returns {Promise<Target | null>}
 */
async function resolveSlot(raw, ctx) {
  /* 一段 JSON（PUT 写进来的）：照着它来 */
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      /** @type {Record<string, string>} */
      const out = {};
      for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string' && value.trim()) out[key] = value.trim();
      /* ComfyUI 那一档存成 JSON 但地址与模型名两样都空：与裸 id 同一个判断，交给本机千问 */
      if (out.provider === 'comfyui-qwen' && !out.baseUrl && !out.modelId) return { provider: LOCAL_QWEN, modelId: null, baseUrl: null };
      /* 只有视觉投影器那一档可以不写服务（它多半跟语言模型同一个）：服务从另一档来 */
      return { provider: out.provider ?? '', modelId: out.modelId ?? null, baseUrl: out.baseUrl ?? null };
    }
  } catch {
    /* 不是 JSON：那就是一个 id */
  }

  const id = raw.trim();
  /* ComfyUI 的 Qwen H3 要人自己说清「地址 + 模型名」才跑得起来（ComfyUI 核心没有 /v1/chat/completions）。
     没说清的这一档就是不完整的配置 —— 不再拿「要它的地址」去拦人，改用随 MX 库的本机千问顶上；
     本机千问也没装好，askLocalQwen 会如实说 model-not-installed。 */
  if (id === 'comfyui-qwen') return { provider: LOCAL_QWEN, modelId: null, baseUrl: null };
  const service = SERVICES[id];
  const provider = ctx.providers.find((p) => p.id === id) ?? null;
  if (!service && !provider) return null;
  const modelId = modelOf(provider, ctx.settings, 'translate');
  /* 地址是它自己的默认那个（via 里不写出来：那是「自己配的地址」那一栏） */
  const baseUrl = null;
  /* 本地后端没有清单：问它自己 */
  if (!modelId && service?.local && service.base()) return { provider: id, modelId: await firstModelAt(service.base(), ctx), baseUrl };
  return { provider: id, modelId, baseUrl };
}

/**
 * prefs 里那三格 → 三个动作各自用哪一组。readConfig 读的是「写进去的样子」，这里读的是「真的能用的那一组」。
 * @param {any} [prefs]
 * @param {{ providers?: any[], settings?: any, keys?: { settings: () => any }, fetchImpl?: typeof fetch }} [deps]
 * @returns {Promise<ResolvedConfig>}
 */
export async function resolveConfig(prefs = {}, deps = {}) {
  const providers = await providersOf(deps);
  const settings = deps.settings ?? (deps.keys?.settings ? await deps.keys.settings() : {});
  const kept = prefs?.promptAssistant ?? {};
  /** @type {{ optimize: any, translate: any, vision: any }} */
  const out = { optimize: null, translate: null, vision: null };
  for (const slot of /** @type {const} */ (['optimize', 'translate', 'vision'])) {
    const raw = kept[slot];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    out[slot] = await resolveSlot(raw.trim(), { providers, settings, fetchImpl: deps.fetchImpl });
  }
  return out;
}

/**
 * 一个槽（optimize / translate / vision）写回去时的那段 JSON 文本。
 * @param {Record<string, string> | null} value
 * @returns {string}
 */
function encodeSlot(value) {
  if (!value) return '';
  const raw = JSON.stringify(value);
  if (raw.length > SLOT_MAX) throw new HttpError(400, `这段配置太长了（最多 ${SLOT_MAX} 字）`, { code: 'config-too-long' });
  return raw;
}

/**
 * 校验并整理一个槽：它是什么服务、哪个模型、哪个地址。
 * @param {unknown} value
 * @param {'optimize' | 'translate' | 'vision'} slot
 * @returns {Record<string, string> | null}
 */
function slotOf(value, slot) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, `${slot}: 要一个对象`, { code: 'bad-request' });
  const raw = /** @type {Record<string, unknown>} */ (value);
  /** @type {Record<string, string>} */
  const out = {};
  if ('provider' in raw) {
    const provider = asText(raw.provider);
    if (!provider) throw new HttpError(400, `${slot}: 要哪个服务`, { code: 'bad-request' });
    if (!SERVICES[provider]) throw new HttpError(400, `${slot}: 不认识的服务 ${provider}`, { code: 'unknown-provider' });
    out.provider = provider;
  }
  if ('modelId' in raw) {
    const modelId = asText(raw.modelId);
    if (modelId) out.modelId = modelId;
  }
  if ('baseUrl' in raw) {
    const baseUrl = asUrl(raw.baseUrl);
    if (asText(raw.baseUrl) && !baseUrl) throw new HttpError(400, `${slot}: baseUrl 要是 http(s) 的地址`, { code: 'bad-request' });
    if (baseUrl) out.baseUrl = baseUrl;
  }
  if (slot !== 'vision' && !out.provider) throw new HttpError(400, `${slot}: 要哪个服务`, { code: 'bad-request' });
  return Object.keys(out).length ? out : null;
}

/**
 * 这个动作这一次用哪个服务、哪个模型、哪个地址。vision 落在 optimize 那一档上（视觉投影器多半跟语言模型
 * 同一个服务）；都没有，就是没配模型 —— 如实说。
 * @param {ResolvedConfig} config
 * @param {'optimize' | 'translate' | 'vision'} slot
 * @returns {{ provider: string, modelId: string, baseUrl: string | null }}
 */
function targetOf(config, slot) {
  const own = slot === 'vision' ? config.vision : config[slot];
  const other = config.optimize;
  /* 视觉投影器多半跟语言模型同一个服务：那一档没写服务，就用另一档的 */
  const provider = own?.provider || (slot === 'vision' ? other?.provider : undefined);
  const modelId = own?.modelId || (slot === 'vision' ? other?.modelId : undefined);
  const baseUrl = own?.baseUrl || (slot === 'vision' ? other?.baseUrl : undefined);
  if (!provider) throw new HttpError(400, '提示词助手还没配模型：设置 → 提示词助手', { code: 'no-prompt-model' });
  /* 本机千问没有要人填的东西：地址、模型名、什么时候起，都在 prompt-optimizer.mjs 里 */
  if (provider === LOCAL_QWEN) {
    /* 它只带语言权重（Qwen3-1.7B），没有视觉投影器：看图反推这件事它做不了，如实说 */
    if (slot === 'vision') throw new HttpError(400, '本机千问不会看图：设置 → 提示词助手 里给「从参考图反推」另选一个能看图的', { code: 'no-vision-model' });
    return { provider, modelId: modelId ?? 'qwen3-1.7b', baseUrl: null };
  }
  const service = SERVICES[provider];
  if (!service) throw new HttpError(400, `不认识的服务 ${provider}`, { code: 'unknown-provider' });
  /* 一个本地后端若自己没地址（ComfyUI 没有），又没有人为它配了地址：说清楚缺的是哪两样 */
  if (service.local && !service.base() && !baseUrl && !modelId) {
    throw new HttpError(400, `${provider}: 要它的地址与模型名（设置 → 提示词助手）`, { code: 'no-local-address' });
  }
  if (!modelId) throw new HttpError(400, '提示词助手还没配模型：设置 → 提示词助手', { code: 'no-prompt-model' });
  if (service.local && !baseUrl && !service.base()) throw new HttpError(400, `${provider}: 要它的地址（baseUrl）`, { code: 'bad-request' });
  return { provider, modelId, baseUrl: baseUrl ?? null };
}

/**
 * 问随 MX 库的那个千问：资产与进程都在 packages/openfilm/src/prompt-optimizer.mjs（`MX\llm` 的
 * llama-server + Qwen3 gguf），这里只把 messages 交给它。它不需要密钥，换机器换盘符也不改路径。
 * 测试可以给 deps.localChat 顶掉它（否则单测会真的去起一个 llama-server）。
 * @param {any[]} messages @param {{ localChat?: (messages: any[]) => Promise<{ ok: boolean, text: string, reason: string, detail?: string }> }} deps
 * @returns {Promise<string>}
 */
async function askLocalQwen(messages, deps) {
  let chat = deps.localChat;
  if (!chat) {
    try {
      const mod = await import('../../../src/prompt-optimizer.mjs');
      chat = (/** @type {any[]} */ list) => mod.promptChat({ messages: list, maxTokens: 700 });
    } catch (e) {
      throw new HttpError(501, `本机千问的模块没带上（${e instanceof Error ? e.message : String(e)}）`, { code: 'no-such-api' });
    }
  }
  const answer = await chat(messages);
  if (answer.ok && answer.text) return answer.text;
  if (answer.reason === 'not-installed') {
    throw new HttpError(400, '本机千问的资产没找到：先扫描模型总目录（MX\\llm 里的 bin 与 gguf），或在 设置 → 提示词助手 里换一个模型', { code: 'model-not-installed' });
  }
  throw new HttpError(502, `本机千问没答上来（${answer.reason}${answer.detail ? `：${answer.detail}` : ''}）`, { code: answer.reason === 'empty-answer' ? 'empty-answer' : 'provider-failed' });
}

/**
 * 问一个服务一句话。答不回来就说答不回来。
 * @param {{ provider: string, modelId: string, baseUrl: string | null }} target
 * @param {any[]} messages
 * @param {{ fetchImpl?: typeof fetch, keys: { settings: () => any, providerKey: (provider: any, settings: any) => any } }} deps
 * @returns {Promise<string>}
 */
async function askService(target, messages, deps) {
  /* 本机千问：不是 HTTP 表里的服务，走 prompt-optimizer 那一份（同一个 llama-server、同一份 MX\llm 资产） */
  if (target.provider === LOCAL_QWEN) return askLocalQwen(messages, /** @type {any} */ (deps));
  const service = SERVICES[target.provider];
  const base = target.baseUrl ?? service.base();
  const url = `${base.replace(/\/+$/, '')}${service.path}`;
  /** @type {string} */
  let key = '';
  if (!service.local) {
    const settings = await deps.keys.settings();
    const found = deps.keys.providerKey({ id: target.provider, name: service.name, env: service.env }, settings);
    key = typeof found?.key === 'string' ? found.key : '';
    if (!key) throw new HttpError(400, `${service.name} 没有密钥：设置 → 服务`, { code: 'no-key' });
  }
  /** @type {Record<string, string>} */
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const doFetch = deps.fetchImpl ?? fetch;
  let res;
  try {
    res = await doFetch(url, { method: 'POST', headers, body: JSON.stringify({ model: target.modelId, messages }), signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new HttpError(502, `${service.name} 连不上（${e instanceof Error ? e.message : String(e)}）`, { code: 'provider-unavailable' });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (outOfBalance(res.status, body)) throw new HttpError(402, `${service.name} 的余额不够了`, { code: 'balance' });
    if (res.status === 401 || res.status === 403) throw new HttpError(400, `${service.name} 没有接受这个密钥（${res.status}）`, { code: 'no-key' });
    throw new HttpError(502, `${service.name} 答了 ${res.status}${body ? `：${body.slice(0, 200)}` : ''}`, { code: 'provider-failed' });
  }
  const answer = await res.json().catch(() => null);
  const content = answer?.choices?.[0]?.message?.content;
  const out = typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((/** @type {any} */ part) => (typeof part?.text === 'string' ? part.text : '')).join('')
      : '';
  if (!out.trim()) throw new HttpError(502, `${service.name} 没有答出内容`, { code: 'empty-answer' });
  return out.trim();
}

/**
 * 这个动作是谁答的：服务与模型，外加自己配的地址（默认地址不算）。
 * @param {{ provider: string, modelId: string, baseUrl: string | null }} target
 */
const viaOf = (target) => `${target.provider}/${target.modelId}${target.baseUrl ? `@${target.baseUrl}` : ''}`;

/**
 * 读一张参考图（项目里的文件）：读不出来就说读不出来。
 * @param {string} ref @param {string | null} root
 * @returns {Promise<string>}
 */
async function refToDataUri(ref, root) {
  if (/^https?:\/\//i.test(ref)) return ref;
  if (!root) throw new HttpError(404, '参考图要在这个项目里', { code: 'no-project' });
  const at = isAbsolute(ref) ? resolve(ref) : resolve(root, ref);
  const inside = relative(root, at);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new HttpError(400, '参考图不在这个项目里', { code: 'bad-request' });
  let bytes;
  try {
    bytes = await readFile(at);
  } catch (e) {
    throw new HttpError(400, `读不了这张参考图（${e instanceof Error ? e.message : String(e)}）`, { code: 'bad-request' });
  }
  if (bytes.length > REF_MAX) throw new HttpError(400, '这张参考图太大了', { code: 'bad-request' });
  return `data:${mimeOf(at)};base64,${bytes.toString('base64')}`;
}

/**
 * `/api/ai/prompt*`。总是有回答：这里没有的路径是它自己的 404。
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string[]} rest
 * @param {{ prefs?: { read: () => any, write: (patch: any) => any },
 *   keys?: { settings: () => any, providerKey: (provider: any, settings: any) => any },
 *   fetchImpl?: typeof fetch, skills?: () => any[],
 *   project?: (id: string) => Promise<{ path: string } | null>, currentProject?: () => Promise<{ path: string } | null> }} [deps]
 */
export async function promptRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  /* 接线的人给的是 ['prompt', …] 还是 ['config'] 都认（两种都试过） */
  const tail = rest[0] === 'prompt' ? rest.slice(1) : rest;
  const prefs = deps.prefs ?? { read: () => readPrefs(), write: (patch) => writePrefs(patch) };
  const keys = deps.keys ?? { settings: () => readSettings(), providerKey: (provider, settings) => providerKey(provider, settings) };
  const rootOf = async (/** @type {string} */ id) => {
    const asked = id.trim();
    if (!asked) {
      const open = deps.currentProject ? await deps.currentProject().catch(() => null) : null;
      return open?.path ?? null;
    }
    const found = deps.project ? await deps.project(asked).catch(() => null) : null;
    if (!found?.path) throw new HttpError(404, '没有这个项目', { code: 'no-project' });
    return found.path;
  };

  if (tail.length === 1 && tail[0] === 'config' && method === 'GET') {
    return json(res, 200, readConfig(prefs.read()));
  }

  if (tail.length === 1 && tail[0] === 'config' && method === 'PUT') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    for (const key of Object.keys(body)) if (!['optimize', 'translate', 'vision'].includes(key)) throw new HttpError(400, `${key}: 不认识`, { code: 'bad-request' });
    /** @type {Record<string, string>} */
    const patch = {};
    for (const slot of /** @type {const} */ (['optimize', 'translate', 'vision'])) {
      if (!(slot in body)) continue;
      patch[slot] = encodeSlot(slotOf(body[slot], slot));
    }
    if (Object.keys(patch).length) prefs.write({ promptAssistant: patch });
    return json(res, 200, readConfig(prefs.read()));
  }

  if (tail.length === 1 && tail[0] === 'optimize' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const text = asText(body.text);
    if (!text) throw new HttpError(400, '要优化的提示词呢', { code: 'bad-request' });
    const media = body.media === undefined ? 'image' : asText(body.media);
    if (!Object.keys(MEDIA_NAMES).includes(media)) throw new HttpError(400, 'media: 图片、视频、音乐、音效还是 auto', { code: 'bad-request' });
    const tone = asText(body.tone).slice(0, 30);
    const config = await resolveConfig(prefs.read(), { ...deps, keys });
    const target = targetOf(config, 'optimize');
    /* 技能按这个项目找（找不着就只用这个人有的那些 —— 优化一句提示词不因为没有项目就不做） */
    const project = await rootOf(asText(body.projectId)).catch(() => null);
    const skills = (await readSkills({ skills: deps.skills, project })).map(shapeOf);
    const skill = skillFor(skills, optimizeSkillOf(prefs.read()), media);
    const { instructionFor } = await import('../../../src/prompt-optimizer.mjs');
    const instruction = instructionFor(KIND_OF_MEDIA[media] ?? 'auto');
    const messages = [
      { role: 'system', content: skill ? `${instruction}\n\n按这个技能的要求来：\n${instructionsOf(skill)}` : instruction },
      { role: 'user', content: tone ? `${text}\n\n（风格倾向：${tone}）` : text },
    ];
    return json(res, 200, { text: await askService(target, messages, { ...deps, keys }), via: viaOf(target) });
  }

  if (tail.length === 1 && tail[0] === 'translate' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const text = asText(body.text);
    if (!text) throw new HttpError(400, '要翻译的文字呢', { code: 'bad-request' });
    const targetLang = asText(body.targetLang);
    if (!targetLang) throw new HttpError(400, '要翻成哪种语言', { code: 'bad-request' });
    const config = await resolveConfig(prefs.read(), { ...deps, keys });
    const target = targetOf(config, 'translate');
    const messages = [
      { role: 'system', content: `你是提示词助手。把下面这段话翻译成${targetLang}。只回答译文本身，不要解释。` },
      { role: 'user', content: text },
    ];
    return json(res, 200, { text: await askService(target, messages, { ...deps, keys }), via: viaOf(target) });
  }

  if (tail.length === 1 && tail[0] === 'reverse' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const refs = Array.isArray(body.refs) ? body.refs.map(asText).filter(Boolean) : [];
    if (!refs.length) throw new HttpError(400, '参考图呢', { code: 'bad-request' });
    if (refs.length > REFS_MAX) throw new HttpError(400, `参考图最多 ${REFS_MAX} 张`, { code: 'bad-request' });
    const media = body.media === undefined ? 'image' : asText(body.media);
    if (!Object.keys(MEDIA_NAMES).includes(media)) throw new HttpError(400, 'media: 图片、视频还是音乐', { code: 'bad-request' });
    const config = await resolveConfig(prefs.read(), { ...deps, keys });
    const target = targetOf(config, 'vision');
    const root = await rootOf(asText(body.projectId));
    const pictures = await Promise.all(refs.map((ref) => refToDataUri(ref, root)));
    const instruction = `你是提示词助手。看着这些参考，写出能做出它们的${MEDIA_NAMES[media]}提示词。只回答提示词本身，不要解释。`;
    /** @type {any[]} */
    const content = [{ type: 'text', text: instruction }];
    for (const picture of pictures) content.push({ type: 'image_url', image_url: { url: picture } });
    const messages = [{ role: 'user', content }];
    return json(res, 200, { text: await askService(target, messages, { ...deps, keys }), via: viaOf(target) });
  }

  throw new HttpError(404, '没有这个提示词助手 API', { code: 'no-such-api' });
}
