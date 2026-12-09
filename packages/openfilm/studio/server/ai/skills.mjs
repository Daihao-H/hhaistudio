// @ts-check
/**
 * 技能（方案一 组 E）：AI 功能页设置里的「技能」那一节 —— 有哪些技能、按媒体（image/music/video）指定用哪个
 * 技能来优化提示词。
 *
 *   GET /api/ai/skills                              → { skills: [{ uid, name, category, instructions, refs }], optimizeSkill: { image, music, video } }
 *   PUT /api/ai/skills/optimize { image?, music?, video?, audio? } → 同上（audio 是 music 的别名：页面的 MediaKind 说 audio）
 *
 * 技能本身**不另建存储**：来自既有的技能来源（../../src/skills.mjs 的 offeredSkills —— 自己的、装好的、
 * Discover 里可以试用的那些）。分类是**推出来的**：技能的文件里没有「这是给图片还是给视频用的」这一项，
 * 所以按它的名字与说明里出现的词算（图像/视频/音乐各一组词），沾得多的那一类就是它的分类，一个词都不沾
 * 就是 other。这个推断只在本文件里，别处当它是既有事实。
 *
 * 「按媒体用哪个技能优化提示词」存在既有的 prefs.optimizeSkill 里（'auto' 自动选一个 / 'default' 用内置的
 * 那一套 / 某个技能的 uid），不另建存储。
 *
 * 拒绝码：no-such-api(404)、bad-request(400)、no-such-skill(400)、no-project(404)。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { HttpError, json, readJson } from '../http.mjs';
import { readPrefs, writePrefs } from '../prefs.mjs';
import { offeredSkills, parseSkillFile } from '../../../src/skills.mjs';

/**
 * 一个技能在这条路上是什么样子：既有的来源（src/skills.mjs 的 Skill）读出来的那些字段，这里用得到几个；
 * 自己塞进来的（测试、别的线）也可以少几个字段 —— 所以每个都是可选的。
 * @typedef {{ uid?: string, name?: string, description?: string, folder?: string, file?: string, scripts?: string[],
 *   source?: string, shown?: { title?: Record<string, string>, summary?: Record<string, string> },
 *   category?: string, instructions?: string }} SkillLike
 */

/** 一个技能在 API 里是什么样子：它的名字、它管哪一类媒体、它的话、它带来的文件。 */
export const CATEGORIES = /** @type {const} */ (['image', 'music', 'video', 'other']);

/**
 * 一段文字（只当字符串看）。
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * 各分类的字：技能的名字与说明里沾上哪个词多，就算哪一类。中文英文都算。
 *
 * 这里**故意没有** 'film'（影片）这个词：这个产品本身就叫 OpenFilm，技能说明里随口一句
 * "how a film is made" 不代表它是干视频的活儿 —— 把整个产品名当成一种媒体的信号，信号就没了。
 * 视频那一类看 'video' / 'clip' / 'cinematic' 这些更准的词；'camera' 归图片（摄影那一路）。
 *
 * 前端也有一份同样的表（studio/ui/src/lib/prompts.ts 的 skillCategory）—— 两边必须一样，
 * 不然同一个技能在服务端算出来是一类、在前端兜底时算成另一类。
 */
const CATEGORY_WORDS = /** @type {Record<string, string[]>} */ ({
  image: ['image', 'picture', 'photo', 'portrait', 'illustration', 'poster', 'camera', '图像', '图片', '照片', '插画', '绘画', '摄影', '海报', '镜头感'],
  video: ['video', 'clip', 'motion', 'animation', 'cinematic', '视频', '动画', '短片', '运镜', '分镜'],
  music: ['music', 'song', 'audio', 'sound', 'bgm', '音乐', '歌曲', '音效', '配乐', '音频', '节奏'],
});

/** 技能的话最长留多少字（太长的技能说明对优化提示词没有帮助）。 */
const INSTRUCTIONS_MAX = 8000;
/** 技能带来的文件最多列多少个。 */
const REFS_MAX = 20;

/** 各媒体能用哪几个分类来选技能（与 prefs.optimizeSkill 的三个键一致）。 */
const OPTIMIZABLE = /** @type {const} */ (['image', 'music', 'video']);

/**
 * 这个技能是给哪一类媒体用的：它的名字与说明里，哪一类的词沾得多就是哪一类；一样多或者都不沾，就是 other。
 * @param {SkillLike} skill
 * @returns {'image' | 'music' | 'video' | 'other'}
 */
export function categoryOf(skill) {
  /* 技能自己说了是哪一类（自己带的那一项），就信它 */
  const said = asText(skill.category);
  if (CATEGORIES.includes(/** @type {any} */ (said))) return /** @type {'image' | 'music' | 'video' | 'other'} */ (said);
  const shown = skill.shown ?? {};
  const words = [skill.name ?? '', skill.description ?? '', ...Object.values(shown.title ?? {}), ...Object.values(shown.summary ?? {})]
    .join(' \n ').toLowerCase();
  /** @type {Record<string, number>} */
  const hits = { image: 0, music: 0, video: 0 };
  for (const [kind, list] of Object.entries(CATEGORY_WORDS)) {
    for (const word of list) {
      let at = words.indexOf(word);
      while (at !== -1) {
        hits[kind] += 1;
        at = words.indexOf(word, at + word.length);
      }
    }
  }
  /** @type {'image' | 'music' | 'video' | 'other'} */
  let best = 'other';
  let most = 0;
  /* same：有多少类跟最高的一样多。一样多就不猜了，算 other（猜错比不猜坏）。 */
  let same = 0;
  for (const kind of /** @type {const} */ (['image', 'music', 'video'])) {
    if (hits[kind] > most) { most = hits[kind]; best = kind; same = 1; }
    else if (hits[kind] === most && most > 0) same += 1;
  }
  return same === 1 ? best : 'other';
}

/**
 * 技能的话：它 SKILL.md 里正文的那一段（前面那几行说明是给列表看的，不是给模型看的）。技能自带的这句话
 * （instructions）算数 —— 那是别人给的技能本来的样子。
 * @param {SkillLike} skill
 * @returns {string}
 */
export function instructionsOf(skill) {
  const given = asText(skill.instructions);
  if (given) return given.slice(0, INSTRUCTIONS_MAX);
  const file = skill.file;
  if (!file) return '';
  try {
    const body = parseSkillFile(readFileSync(file, 'utf8')).body;
    return body.trim().slice(0, INSTRUCTIONS_MAX);
  } catch { return ''; }
}

/**
 * 技能带来的文件：它文件夹里除了 SKILL.md 与隐藏文件以外的东西，加上它自己带着的脚本。
 * @param {SkillLike} skill
 * @returns {string[]}
 */
export function refsOf(skill) {
  /** @type {Set<string>} */
  const refs = new Set();
  const folder = skill.folder;
  if (folder) {
    try {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (entry.name.startsWith('.') || entry.name === 'SKILL.md') continue;
        refs.add(entry.name);
      }
    } catch { /* 没有文件夹就没有文件 */ }
  }
  for (const script of Array.isArray(skill.scripts) ? skill.scripts : []) {
    if (typeof script === 'string' && script.trim()) refs.add(script.trim());
  }
  return [...refs].slice(0, REFS_MAX);
}

/**
 * 一个技能在 API 里的样子。
 * @param {SkillLike} skill
 */
export function shapeOf(skill) {
  return {
    uid: String(skill.uid ?? ''),
    name: String(skill.name ?? ''),
    category: categoryOf(skill),
    instructions: instructionsOf(skill),
    refs: refsOf(skill),
  };
}

/**
 * 现在有哪些技能：给的那些就是全部（测试用它），不给就读既有来源里这个人有的（自己的、装好的、能试的）。
 * @param {{ skills?: () => SkillLike[] | Promise<SkillLike[]>, project?: string | null }} [deps]
 * @returns {Promise<SkillLike[]>}
 */
export async function readSkills(deps = {}) {
  if (deps.skills) {
    const given = await deps.skills();
    return Array.isArray(given) ? given : [];
  }
  try {
    return offeredSkills({ project: deps.project ?? null }).named;
  } catch {
    return [];
  }
}

/**
 * prefs 里现在按媒体指定的是哪个技能（没有就是 auto：自动选一个）。
 * @param {{ optimizeSkill?: Record<string, string> | null }} [prefs]
 * @returns {Record<string, string>}
 */
export function optimizeSkillOf(prefs = {}) {
  const kept = prefs.optimizeSkill ?? {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const media of OPTIMIZABLE) {
    const one = typeof kept[media] === 'string' ? String(kept[media]).trim() : '';
    out[media] = one || 'auto';
  }
  return out;
}

/**
 * 按媒体优化提示词时用哪个技能：auto 是这一类里自动挑一个（没有就谁也不用），default 是用内置的那一套，
 * 其余是某个技能的 uid（找不到就是没有 —— 不拿别的顶替）。
 *
 * **audio 走 music 那一档**：页面的 MediaKind 是 `image | video | audio`（studio/ui/src/lib/ai-workflows.ts），
 * 而技能的分类里声音那一类叫 `music`（categoryOf 永远不会返回 'audio'）。不映射的话，AI 页音频档的提示词优化
 * 永远套不上任何技能 —— auto 挑不到（找不到 category 为 'audio' 的技能），指定的那个也查不到。
 * @param {SkillLike[]} skills
 * @param {Record<string, string>} optimizeSkill
 * @param {string} media
 * @returns {SkillLike | null}
 */
export function skillFor(skills, optimizeSkill, media) {
  const key = media === 'audio' ? 'music' : media;
  const choice = optimizeSkill[key] ?? 'auto';
  if (choice === 'default') return null;
  if (choice === 'auto') return skills.find((one) => categoryOf(one) === key) ?? null;
  return skills.find((one) => String(one.uid) === choice) ?? null;
}

/**
 * `/api/ai/skills*`。总是有回答：这里没有的路径是它自己的 404。
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string[]} rest
 * @param {{ skills?: () => SkillLike[] | Promise<SkillLike[]>, prefs?: { read: () => any, write: (patch: any) => any },
 *   project?: (id: string) => Promise<{ path: string } | null>, currentProject?: () => Promise<{ path: string } | null> }} [deps]
 */
export async function skillsRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  /* 接线的人给的是 ['skills', …] 还是 ['optimize'] 都认（两种都试过） */
  const tail = rest[0] === 'skills' ? rest.slice(1) : rest;
  const url = new URL(req.url ?? '/', 'http://studio');
  const prefs = deps.prefs ?? { read: () => readPrefs(), write: (patch) => writePrefs(patch) };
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

  if (tail.length === 0 && method === 'GET') {
    const project = await rootOf((url.searchParams.get('project') ?? url.searchParams.get('projectId') ?? '').trim());
    const skills = await readSkills({ skills: deps.skills, project });
    return json(res, 200, { skills: skills.map(shapeOf), optimizeSkill: optimizeSkillOf(prefs.read()) });
  }

  if (tail.length === 1 && tail[0] === 'optimize' && method === 'PUT') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const project = await rootOf((url.searchParams.get('project') ?? url.searchParams.get('projectId') ?? '').trim());
    const skills = await readSkills({ skills: deps.skills, project });
    const uids = new Set(skills.map((one) => String(one.uid)));
    /** @type {Record<string, unknown>} */
    const asked = { ...body };
    /* audio 是 music 的别名（页面的 MediaKind 说 audio，技能的分类叫 music）：说 audio 的人指的是同一档。
       两个都给了而且不一样，就照实拒 —— 不替人猜要哪一个。 */
    if ('audio' in asked) {
      if ('music' in asked && String(asked.music ?? '') !== String(asked.audio ?? '')) {
        throw new HttpError(400, 'music 与 audio 是同一档：只给其中一个', { code: 'bad-request' });
      }
      asked.music = asked.audio;
      delete asked.audio;
    }
    /** @type {Record<string, string>} */
    const patch = {};
    for (const media of OPTIMIZABLE) {
      if (!(media in asked)) continue;
      const value = asked[media];
      if (value === null) { patch[media] = 'auto'; continue; }
      const one = typeof value === 'string' ? value.trim() : '';
      if (!one) { patch[media] = 'auto'; continue; }
      if (one !== 'auto' && one !== 'default' && !uids.has(one)) throw new HttpError(400, `没有这个技能：${one}`, { code: 'no-such-skill' });
      patch[media] = one;
    }
    if (Object.keys(patch).length) prefs.write({ optimizeSkill: patch });
    return json(res, 200, { skills: skills.map(shapeOf), optimizeSkill: optimizeSkillOf(prefs.read()) });
  }

  throw new HttpError(404, '没有这个技能 API', { code: 'no-such-api' });
}
