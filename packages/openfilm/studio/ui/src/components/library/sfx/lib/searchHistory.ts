/**
 * 搜索历史与标签前缀补全（纯函数 + 可注入存储）。
 *
 * 为什么单独一层：
 *  1. 「最近搜过什么」是**跨会话**的状态，存在这台电脑的 localStorage 里；
 *     但读写存储是唯一有副作用的部分，其余（去重、截断、补全）都该能单测。
 *     所以存储一律**注入**，本模块自己不碰 `window`（node 下可直接跑）。
 *  2. 补全的词表有两个来源（`tags.json` 与 `ai-tags.json`），它们都以
 *     `ucs:` 前缀存系统分类标签；系统标签不该出现在「用户搜过什么」里，
 *     否则历史会被几百条分类名占满 —— 这里统一排除。
 *  3. 补全只补**前缀**：`雨` → `雨声`、`雨天街道`，不做模糊匹配。
 *     音效库的人心里是「标签前缀」（同一个标签词族），模糊匹配反而会
 *     给出「室内」「室外」这种毫不相干的结果。
 */

/** 存储键。与仓库里其它本地存储一致用 `openfilm.` 前缀 */
export const SEARCH_HISTORY_KEY = 'openfilm.sfx.searchHistory'

/** 历史最多留几条 */
export const SEARCH_HISTORY_MAX = 10

/** 系统标签前缀：`ucs:<cat_id>`，由分类任务写入，不是用户自己打的标签 */
export const SYSTEM_TAG_PREFIX = 'ucs:'

/** 够用的存储接口（localStorage 满足它；测试里给个内存版即可） */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 拿这台电脑上的存储；没有（node / 隐私模式）时返回 null */
function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

/**
 * 读历史（最近的在最前）。
 *
 * 读不出来（没有存储 / 存的不是 JSON / 不是数组）一律当空历史：
 * 一个坏的历史不该让搜索框打不开。
 */
export function readSearchHistory(storage: StorageLike | null = defaultStorage()): string[] {
  if (!storage) return []
  let raw: string | null = null
  try {
    raw = storage.getItem(SEARCH_HISTORY_KEY)
  } catch {
    return []
  }
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: string[] = []
  for (const item of parsed) {
    if (typeof item !== 'string') continue
    const term = item.trim()
    if (!term) continue
    out.push(term)
    if (out.length >= SEARCH_HISTORY_MAX) break
  }
  return out
}

/**
 * 把一条搜索词记进历史，返回新的历史列表。
 *
 * 规则：
 *  - 空串不记（用户只是按了回车没打字）；
 *  - 同一条词**不重复**：按「忽略大小写」判重，新的放最前，旧的删掉
 *    （保留用户最新那次的大小写写法）；
 *  - 超过 10 条的丢最旧的。
 */
export function pushSearchHistory(term: string, history: readonly string[]): string[] {
  const value = term.trim()
  if (!value) return [...history]
  const lower = value.toLowerCase()
  const kept = history.filter((one) => {
    const text = typeof one === 'string' ? one.trim() : ''
    return text && text.toLowerCase() !== lower
  })
  return [value, ...kept].slice(0, SEARCH_HISTORY_MAX)
}

/** 写历史。写失败（配额满 / 隐私模式）不抛错：历史只是锦上添花 */
export function writeSearchHistory(
  history: readonly string[],
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history.slice(0, SEARCH_HISTORY_MAX)))
  } catch {
    /* 存不下就算了，搜索本身不受影响 */
  }
}

/** 清空历史 */
export function clearSearchHistory(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return
  try {
    storage.removeItem(SEARCH_HISTORY_KEY)
  } catch {
    /* 同上 */
  }
}

/** 词表项：字符串，或服务端 `{ tag, count }` 的形状 */
export type TagLike = string | { tag: string }

/** 取一个词表项的标签名；形状不对就当没有 */
export function tagNameOf(one: TagLike): string {
  if (typeof one === 'string') return one.trim()
  if (one && typeof one === 'object' && typeof one.tag === 'string') return one.tag.trim()
  return ''
}

/** 是不是系统分类标签（`ucs:` 前缀）——这类不进历史、不做补全 */
export function isSystemTag(tag: string): boolean {
  return tag.startsWith(SYSTEM_TAG_PREFIX)
}

/**
 * 标签前缀补全。
 *
 * 返回**原文标签**（不是小写化后的）：用户搜的是中文标签，改了大小写会搜不到。
 * 规则：
 *  - 前缀为空 → 不补全（一个空前缀会给出全部标签，没意义）；
 *  - 排除系统标签（`ucs:`）；
 *  - 与前缀完全相同的（忽略大小写）不给出（那已经是搜过的词）；
 *  - 按传入顺序（服务端给的是按使用次数排的）去重，最多 `limit` 条。
 */
export function suggestFromTags(
  prefix: string,
  tags: readonly TagLike[],
  limit = 8,
): string[] {
  const needle = prefix.trim().toLowerCase()
  if (!needle) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const one of tags) {
    const name = tagNameOf(one)
    if (!name || isSystemTag(name)) continue
    const lower = name.toLowerCase()
    if (!lower.startsWith(needle)) continue
    if (lower === needle) continue
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(name)
    if (out.length >= limit) break
  }
  return out
}

/**
 * 输入框里「正在打的半截词」：光标前那一段（遇到空格或括号就停）。
 *
 * 补全只作用在这半截上：`雨 AND (街` 的半截词是 `街`，
 * 补成 `雨 AND (街道` —— 前面的表达式不动。
 */
export function partialTermOf(input: string): string {
  const match = /([^\s()（）]+)$/.exec(input)
  return match ? match[1] : ''
}

/**
 * 把半截词换成补全词，别的部分原样保留。
 *
 * - 输入末尾没有半截词（以空格结尾）→ 直接追加补全词；
 * - 输入里有括号 → 只替换最后一个括号之后的那半截。
 */
export function applyCompletion(input: string, completion: string): string {
  const value = completion.trim()
  if (!value) return input
  const term = partialTermOf(input)
  if (!term) return `${input}${value}`
  return `${input.slice(0, input.length - term.length)}${value}`
}
