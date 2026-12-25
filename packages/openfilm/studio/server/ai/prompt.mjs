// @ts-check
/**
 * 提示词优化的服务端路由（唯一入口）：只跑本机固定权重 Qwen2.5-1.5B-Instruct-Q4_K_M.gguf。
 *
 *   POST /api/ai/prompt/optimize  { text, media, tone? } → { text, via }
 *
 * 刻意不提供「在设置里换优化模型」的配置：
 *  - 底层直接调 `src/prompt-optimizer.mjs` 的 `promptChat()`，它只加载 Qwen2.5-1.5B（优先 Q4_K_M 这一份）；
 *  - 即使老的 prefs.json 里还留着 `promptAssistant.optimize = 'openai'` 之类字段，这里也完全不读、不影响模型选择；
 *  - 按媒体配的优化技能（`prefs.optimizeSkill`，设置 → 技能 里配）仍然生效，因为它只改写法规则、不换模型。
 *
 * 如实报错：资产没找到回 `model-not-installed`（页面据此给出本机模型安装入口），答空了回 `empty-answer`，
 * 绝不把原文原样退回去假装优化过。
 */

import { HttpError, json, readJson } from '../http.mjs';
import { readPrefs } from '../prefs.mjs';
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

    const { instructionFor } = await import('../../../src/prompt-optimizer.mjs');
    const base = instructionFor(KIND_OF_MEDIA[media] ?? 'auto');
    const instruction = skill ? `${base}\n\n按这个技能的要求来：\n${instructionsOf(skill)}` : base;
    /* 与 prompt-optimizer.mjs 的 promptOptimize 同一套用户消息：带风格倾向，中文原文点名要简体中文 */
    const chinese = /[一-鿿]/.test(text);
    const user = `${text}${tone ? `\n\n（风格倾向：${tone}）` : ''}${chinese ? '\n\n（用简体中文输出）' : ''}`;
    const messages = [
      { role: 'system', content: instruction },
      { role: 'user', content: user },
    ];
    return json(res, 200, {
      text: await askLocalModel(messages, deps),
      via: `${LOCAL_PROVIDER}/${LOCAL_MODEL_FILE}`,
    });
  }

  throw new HttpError(404, '没有这个提示词优化 API', { code: 'no-such-api' });
}
