// @ts-check
/**
 * 保存的筛选（音效库）：一套筛选条件存下来、命名、随时切回（计划书 §3.3 P1-5）。
 *
 * 存的是前端那个 `LibraryFilter` 对象本身（studio/ui/src/components/library/sfx/lib/libraryFilter.ts）：
 * 形状不变、字段不另造，前端拿回来直接用。
 *
 * **存哪**：与 `tags.json` / `ai-tags.json` 同级 —— 音效库的数据目录（`<sharedHome>/sfx-library/data/library/`）。
 * 两套库（我的音效 / 本地音乐）各存各的，跟 `roots.json` / `music-roots.json` 一个口径。
 *
 * **口径照 src/voice-presets.mjs**（工程级的声音转化预设）：
 *   - 坏 JSON 当没有、坏条目一条条跳过：一个坏文件不能把整个功能打挂；
 *   - 原子写：先写在一处，再改名换上去，中途断电也不会留下半个文件；
 *   - 名字与筛选不合，当场说清楚要做什么（`bad-request`），不留半条坏数据进去。
 *
 * **重复的名字是允许的**（预设也是）：每条有自己的 id；带同一个 id 存回来就是改那一条。
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LocalError } from './local-errors.mjs';

/**
 * 文件里的版本号：往后形状变了，靠它认出来。读的时候不看它——每一条都单独验过（谁写的都当别人写的）。
 */
export const SAVED_FILTERS_VERSION = 1;

/** id 的样子：短、稳定、能放进 URL（字母数字下划线短横线）。 */
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** 名字最长多少个字（与声音转化预设同一个口径）。 */
const NAME_MAX = 40;

/**
 * 一套筛选条件：前端 `LibraryFilter` 的形状（原样存，不另造结构）。
 * 前端那份是准的（studio/ui/src/components/library/sfx/lib/libraryFilter.ts）；这里只**验**认识的字段，
 * 不认识的字段照存——前端以后加维度，服务端不用跟着改。
 * @typedef {{
 *   quick: string, folder: string | null, colors: string[], shapes: string[], ratings: number[],
 *   formats: string[], tags: string[], matchAllTags: boolean, ucs: string[], favoritesOnly: boolean,
 *   [key: string]: unknown,
 * }} LibraryFilter
 */

/**
 * 存下来的一条：稳定且唯一的 id、人起的名字、这套筛选条件、存下来的时间。
 * @typedef {{ id: string, name: string, filter: LibraryFilter, createdAt: string }} SavedFilter
 */

/** 视角只有这五个（与前端 `LibraryQuickFilter` 同一个口径）。 */
const QUICKS = ['all', 'uncategorized', 'untagged', 'recent', 'random'];

/**
 * 认识的字段该是什么型：与前端 `LibraryFilter` 一一对应。
 * `strings` = 一串文字，`numbers` = 一串数字，`boolean` = 是/否，`folder` = 目录或不限，`quick` = 视角。
 * @type {Record<string, string | undefined>}
 */
const SHAPE = {
  quick: 'quick', folder: 'folder', colors: 'strings', shapes: 'strings', ratings: 'numbers',
  formats: 'strings', tags: 'strings', matchAllTags: 'boolean', ucs: 'strings', favoritesOnly: 'boolean',
};

/** 字段名给用户看的中文说法（报错时用，不给英文键名）。 @type {Record<string, string | undefined>} */
const LABEL = {
  quick: '视角', folder: '目录', colors: '颜色', shapes: '形状', ratings: '评分',
  formats: '格式', tags: '标签', matchAllTags: '标签要同时有', ucs: '分类', favoritesOnly: '只看收藏',
};

/**
 * 存哪：与 `tags.json` / `ai-tags.json` 同级。两套库各存各的（跟 roots.json / music-roots.json 一个口径）。
 * @param {string} libraryDir 音效库的数据目录
 * @param {'sfx' | 'music'} [scope]
 * @returns {string}
 */
export function savedFiltersFile(libraryDir, scope = 'sfx') {
  return join(libraryDir, scope === 'music' ? 'music-saved-filters.json' : 'saved-filters.json');
}

/**
 * 这套筛选条件是不是前端那个形状：认识的字段得是对的类型，视角得是五个之一。
 * 不认识的字段照存（前端以后加维度，服务端不用跟着改）。
 * @param {unknown} raw
 * @returns {LibraryFilter}
 */
export function savedFilterBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new LocalError('bad-request', '这些筛选条件看不懂。', '重新点一遍筛选再保存；或者先清空筛选，保存一个空的。');
  }
  const given = /** @type {Record<string, unknown>} */ (raw);
  for (const [key, value] of Object.entries(given)) {
    const kind = SHAPE[key];
    if (!kind) continue; /* 不认识的字段：照存 */
    const label = LABEL[key] ?? key;
    if (kind === 'quick') {
      if (!QUICKS.includes(String(value))) {
        throw new LocalError('bad-request', `这组筛选里的「${label}」不对。`, `可选：${QUICKS.join('、')}。`);
      }
      continue;
    }
    if (kind === 'folder') {
      if (value !== null && typeof value !== 'string') {
        throw new LocalError('bad-request', `这组筛选里的「${label}」不对。`, '目录要么是不限（null），要么是一个文件夹路径。');
      }
      continue;
    }
    if (kind === 'boolean') {
      if (typeof value !== 'boolean') {
        throw new LocalError('bad-request', `这组筛选里的「${label}」不对。`, '它应该是「是」或「否」；重新点一遍筛选再保存。');
      }
      continue;
    }
    if (kind === 'strings') {
      if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) {
        throw new LocalError('bad-request', `这组筛选里的「${label}」不对。`, '它应该是一串文字；重新点一遍筛选再保存。');
      }
      continue;
    }
    if (!Array.isArray(value) || value.some((one) => typeof one !== 'number' || !Number.isFinite(one))) {
      throw new LocalError('bad-request', `这组筛选里的「${label}」不对。`, '它应该是一串数字；重新点一遍筛选再保存。');
    }
  }
  return /** @type {LibraryFilter} */ (given);
}

/**
 * 读回来的一条：能用的那些。坏的那几条当没有（一个坏条目不该让人丢光别的）。
 * @param {unknown} item
 * @returns {SavedFilter | null}
 */
function usable(item) {
  if (!item || typeof item !== 'object') return null;
  const one = /** @type {Record<string, unknown>} */ (item);
  const id = String(one.id ?? '').trim();
  const name = String(one.name ?? '').trim();
  if (!ID.test(id) || !name || name.length > NAME_MAX) return null;
  const created = String(one.createdAt ?? '').trim();
  try {
    return {
      id,
      name,
      filter: savedFilterBody(one.filter),
      createdAt: Number.isFinite(Date.parse(created)) ? created : '',
    };
  } catch {
    return null;
  }
}

/**
 * 存下来的所有筛选条件。没有文件、文件坏了、里面写的不认识——都当没有。
 * @param {string} file
 * @returns {SavedFilter[]}
 */
export function readSavedFilters(file) {
  /** @type {unknown} */
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  const items = raw && typeof raw === 'object' && Array.isArray(/** @type {any} */ (raw).items)
    ? /** @type {any[]} */ (/** @type {any} */ (raw).items)
    : [];
  /** @type {SavedFilter[]} */
  const out = [];
  for (const item of items) {
    const one = usable(item);
    if (one) out.push(one);
  }
  return out;
}

/**
 * 写回去：整个文件换掉（先写在一处，再改名换上去，中途断电也不会留下半个文件）。
 * @param {string} file @param {SavedFilter[]} items
 */
function writeSavedFilters(file, items) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: SAVED_FILTERS_VERSION, items }, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (e) {
    /* 换名没成：临时的那个文件也不该留下 */
    try { rmSync(tmp, { force: true }); } catch { /* 换名都失败了，删也可能失败 */ }
    throw e;
  }
}

/**
 * 一个还没用过的 id：短、能放进 URL。
 * @param {readonly SavedFilter[]} items
 * @returns {string}
 */
function freshId(items) {
  const taken = new Set(items.map((one) => one.id));
  const stamp = Date.now().toString(36);
  let id = `sf-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
  let n = 2;
  while (taken.has(id)) {
    id = `sf-${stamp}-${n}`;
    n += 1;
  }
  return id;
}

/**
 * 存一条筛选条件。给了 id 就是改那一条，不给就是新的一条（名字可以重复，每条有自己的 id）。
 *
 * 名字与筛选条件都先验过：不合的当场说清楚要做什么（`bad-request`），不留半条坏数据进去。
 * @param {string} file
 * @param {{ id?: unknown, name?: unknown, filter?: unknown }} saved
 * @returns {SavedFilter} 存好之后的那一条
 */
export function saveSavedFilter(file, saved) {
  const name = String(saved?.name ?? '').trim();
  if (!name) {
    throw new LocalError('bad-request', '这组筛选还没有名字。', '给它起个名字（40 个字以内），再保存一次。');
  }
  if (name.length > NAME_MAX) {
    throw new LocalError('bad-request', '这组筛选的名字太长了。', '把名字缩到 40 个字以内，再保存一次。');
  }
  const filter = savedFilterBody(saved?.filter);
  const items = readSavedFilters(file);
  const given = String(saved?.id ?? '').trim();
  const id = ID.test(given) ? given : freshId(items);
  const at = items.findIndex((item) => item.id === id);
  const one = { id, name, filter, createdAt: at >= 0 ? items[at].createdAt || new Date().toISOString() : new Date().toISOString() };
  if (at >= 0) items[at] = one;
  else items.push(one);
  writeSavedFilters(file, items);
  return one;
}

/**
 * 删掉一条筛选条件（面板上的「一键清空」）。已经没有这条了就是没有。
 * @param {string} file @param {unknown} id
 * @returns {boolean} 删掉了没有
 */
export function removeSavedFilter(file, id) {
  const key = String(id ?? '').trim();
  if (!key) return false;
  const items = readSavedFilters(file);
  const next = items.filter((one) => one.id !== key);
  if (next.length === items.length) return false;
  writeSavedFilters(file, next);
  return true;
}
