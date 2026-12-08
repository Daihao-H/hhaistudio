/**
 * 提示词资产（方案一 C26，方案二 D-S3）与提示词助手的技能选择：这个人自己留着的提示词，
 * 以及"哪种媒体的活儿用哪个技能来把提示词写好"。
 *
 * 数据在服务端（studio/server/prompts.mjs）——全局一份，跨项目共享，不进项目的 .film/：
 * `GET/POST /api/prompts`、`PUT/DELETE /api/prompts/:id`。前端只在这一层封装它：
 * 类型、纯逻辑（搜索/排序/校验/复制的形状）与读写；真正的请求走 api.ts 已有的
 * `prompts` / `promptCreate` / `promptUpdate` / `promptDelete`。
 *
 * 三个入口共用这一份数据：输入区星星工具条的「存为提示词」（components/ai/AIPage.tsx 的 savePrompt，
 * 阶段一已接 api.promptCreate）、Agent 回复区（同一份 api.promptCreate）、以及素材库的 prompt 类
 * （components/library/LibraryDrawer.tsx 的 cat === 'prompt' 分支）。三者都走服务端同一个 prompts.json。
 *
 * 这里只放纯函数与类型：不 import React、不 import api.ts（api.ts 会拉起浏览器的东西），
 * 所以 node --test 可以直接跑它（见 prompts.test.ts）。
 */

/** 一条提示词：与服务端 studio/server/prompts.mjs 的形状一致。 */
export interface PromptAsset {
  id: string;
  title?: string;
  content: string;
  tags: string[];
  favorite: boolean;
  /** 毫秒时间戳 */
  created: number;
  updated: number;
}

/** 新建/编辑一条提示词时送出去的东西（服务端的 PUT 只收这些）。 */
export interface PromptDraft {
  title?: string;
  content: string;
  tags?: string[];
}

/** 服务端 prompts.mjs 里的 PROMPT_CONTENT_MAX：正文最长这么多字。 */
export const PROMPT_CONTENT_MAX = 8000;

/** 一条提示词在列表里显示的名字：写了标题就是它，没写就是正文的第一行。 */
export function promptName(prompt: { title?: string; content: string }): string {
  const title = prompt.title?.trim();
  if (title) return title;
  const first = prompt.content.split('\n').map((line) => line.trim()).find((line) => line.length > 0);
  return first ?? '';
}

/** 列表里显示的一行摘要：正文压成一行，最多 max 个字。 */
export function promptExcerpt(prompt: { title?: string; content: string }, max = 140): string {
  const text = prompt.content.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** 搜索：标题、正文、标签里任意一处有这一段就算命中（不区分大小写）。 */
export function promptMatches(prompt: PromptAsset, needle: string): boolean {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  if (promptName(prompt).toLowerCase().includes(q)) return true;
  if (prompt.content.toLowerCase().includes(q)) return true;
  return prompt.tags.some((tag) => tag.toLowerCase().includes(q));
}

/** 搜索出来的那些：命中 needle 的那些，收藏的在前，其次最近改过的在前。 */
export function searchPrompts(prompts: PromptAsset[], needle: string): PromptAsset[] {
  return prompts
    .filter((prompt) => promptMatches(prompt, needle))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updated - a.updated);
}

/** 标签归一：去掉空的、去掉重复的、去掉首尾的空格。 */
export function normalizeTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.trim();
    if (!clean) continue;
    if (out.some((one) => one.toLowerCase() === clean.toLowerCase())) continue;
    out.push(clean);
  }
  return out;
}

/** 一条提示词能不能存：正文不能空，正文不能太长。 */
export function promptProblem(draft: PromptDraft): 'empty' | 'too-long' | null {
  if (!draft.content.trim()) return 'empty';
  if (draft.content.length > PROMPT_CONTENT_MAX) return 'too-long';
  return null;
}

/** 复制一条：内容与标签照抄，标题加一个「（副本）」，收藏不抄。 */
export function duplicatePrompt(prompt: PromptAsset, copyWord: string): PromptDraft {
  const title = promptName(prompt);
  return {
    ...(title ? { title: `${title}${copyWord}` } : {}),
    content: prompt.content,
    tags: [...prompt.tags],
  };
}

/**
 * 存之前先收拾一下：标题空着就不送（服务端会自己拿正文的第一行），
 * 标签归一，正文前后空白去掉。
 */
export function toDraft(draft: PromptDraft): PromptDraft {
  const title = draft.title?.trim();
  const tags = normalizeTags(draft.tags ?? []);
  return {
    ...(title ? { title } : {}),
    content: draft.content.trim(),
    ...(tags.length ? { tags } : {}),
  };
}

/* ── 读写：走 api.ts 已有的那四个方法，不另建存储 ───────────────────────────────── */

/** 提示词资产那一套接口（api.ts 的 prompts / promptCreate / promptUpdate / promptDelete）。 */
export interface PromptApi {
  prompts: (ask?: { q?: string; tag?: string; favorite?: boolean }) => Promise<PromptAsset[]>;
  promptCreate: (body: { title?: string; content: string; tags?: string[] }) => Promise<PromptAsset>;
  promptUpdate: (id: string, patch: { title?: string; content?: string; tags?: string[]; favorite?: boolean }) => Promise<PromptAsset>;
  promptDelete: (id: string) => Promise<{ ok: true }>;
}

/** 读：全部提示词（那个人自己的，跨项目共享）。 */
export function loadPrompts(api: PromptApi, ask: { q?: string; tag?: string; favorite?: boolean } = {}): Promise<PromptAsset[]> {
  return api.prompts(ask);
}

/** 写：新建一条。存之前收拾干净（空标题不送、标签去重、正文去空白）。 */
export function savePrompt(api: PromptApi, draft: PromptDraft): Promise<PromptAsset> {
  return api.promptCreate(toDraft(draft));
}

/** 改一条。 */
export function editPrompt(api: PromptApi, id: string, patch: { title?: string; content?: string; tags?: string[]; favorite?: boolean }): Promise<PromptAsset> {
  return api.promptUpdate(id, patch);
}

/** 删一条。 */
export function removePrompt(api: PromptApi, id: string): Promise<{ ok: true }> {
  return api.promptDelete(id);
}

/** 收藏/取消收藏：只改这一个字段。 */
export function setPromptFavorite(api: PromptApi, prompt: PromptAsset, favorite: boolean): Promise<PromptAsset> {
  return api.promptUpdate(prompt.id, { favorite });
}

/* ── 提示词助手的技能选择（方案一 C25b）：哪种媒体用哪个技能来把提示词写好 ─────── */

/** 优化的选择：'auto' 让它自己挑，'default' 不用技能，其余是那个技能的 uid。 */
export type OptimizeChoice = 'auto' | 'default' | string;

/** 按媒体分的技能选择（读侧是 Partial：没有的键表示"没设"，不是"自动"）。 */
export type OptimizeSkillChoice = Partial<Record<'image' | 'music' | 'video', OptimizeChoice>>;

/** 三种媒体：图片、音乐、视频。 */
export const OPTIMIZE_MEDIA: readonly ['image', 'music', 'video'] = ['image', 'music', 'video'];

/** 技能的分类（方案一 §2.6）：它管哪种媒体的活儿。 */
export type SkillCategory = 'image' | 'music' | 'video' | 'other';

/** 这个选择是"自动挑一个"，不是指名的某一个。 */
export function isAutoChoice(choice: OptimizeChoice | undefined): boolean {
  return choice === 'auto';
}

/** 这个选择是"不用技能"，连自动挑也不要。 */
export function isDefaultChoice(choice: OptimizeChoice | undefined): boolean {
  return choice === 'default';
}

/** 这个媒体有没有设（没设与设为 default 不是一回事）。 */
export function hasChoice(choice: OptimizeSkillChoice, media: 'image' | 'music' | 'video'): boolean {
  return choice[media] !== undefined;
}

/**
 * 给某个媒体改技能的选择：改一个，另一个不动（只送改了的那个）。
 */
export function withChoice(choice: OptimizeSkillChoice, media: 'image' | 'music' | 'video', next: OptimizeChoice): OptimizeSkillChoice {
  return { ...choice, [media]: next };
}

/**
 * 各分类的字：与服务端 studio/server/ai/skills.mjs 的 CATEGORY_WORDS **一模一样**。
 *
 * 两边必须一样：服务端给的分类（GET /api/ai/skills）是准的，前端这一份是**兜底**
 * （没有分类时自己猜），猜出来的得跟服务端一样，不然同一个技能在两个地方显示成两类。
 *
 * 这里**故意没有** 'film'（影片）：这个产品本身就叫 OpenFilm，技能说明里随口一句
 * "how a film is made" 不代表它是干视频的活儿 —— 把整个产品名当成一种媒体的信号，信号就没了。
 */
export const CATEGORY_WORDS: Record<'image' | 'music' | 'video', string[]> = {
  image: ['image', 'picture', 'photo', 'portrait', 'illustration', 'poster', 'camera', '图像', '图片', '照片', '插画', '绘画', '摄影', '海报', '镜头感'],
  video: ['video', 'clip', 'motion', 'animation', 'cinematic', '视频', '动画', '短片', '运镜', '分镜'],
  music: ['music', 'song', 'audio', 'sound', 'bgm', '音乐', '歌曲', '音效', '配乐', '音频', '节奏'],
};

/**
 * 一个技能管哪种媒体的活儿：按它自己说的（服务端组 E 的分类 GET /api/ai/skills），没有就按它的名字与说明猜。
 *
 * 猜的规矩与服务端 categoryOf 一样：哪一类的词沾得多就是哪一类；一样多或者一个都不沾，就是 other。
 * 名字与说明之外**不看 uid** —— uid 里带着 'openfilm' 这种到处都有的字，会把真正的信号冲掉。
 */
export function skillCategory(skill: { uid: string; name: string; description?: string; category?: SkillCategory }): SkillCategory {
  if (skill.category) return skill.category;
  const words = `${skill.name ?? ''} ${skill.description ?? ''}`.toLowerCase();
  const hits: Record<'image' | 'music' | 'video', number> = { image: 0, music: 0, video: 0 };
  for (const kind of ['image', 'music', 'video'] as const) {
    for (const word of CATEGORY_WORDS[kind]) {
      let at = words.indexOf(word);
      while (at !== -1) {
        hits[kind] += 1;
        at = words.indexOf(word, at + word.length);
      }
    }
  }
  let best: SkillCategory = 'other';
  let most = 0;
  /* same：跟最高的一样多的有几类。一样多就不猜了，算 other（猜错比不猜坏）。 */
  let same = 0;
  for (const kind of ['image', 'music', 'video'] as const) {
    if (hits[kind] > most) { most = hits[kind]; best = kind; same = 1; }
    else if (hits[kind] === most && most > 0) same += 1;
  }
  return same === 1 ? best : 'other';
}

/** 按分类把技能分开：图片、音乐、视频，还有别的（'other'）。 */
export function skillsByCategory<T extends { uid: string; name: string; description?: string; category?: SkillCategory }>(skills: readonly T[]): Record<SkillCategory, T[]> {
  const out: Record<SkillCategory, T[]> = { image: [], music: [], video: [], other: [] };
  for (const skill of skills) out[skillCategory(skill)].push(skill);
  return out;
}
