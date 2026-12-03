/**
 * 本地音频库的客户端页缓存（纯数据结构，不碰网络、不碰 React）。
 *
 * 为什么要它：库是 80 条一页从服务端读的（见 api.libraryPage），来回切文件夹 / 清空搜索时
 * 每次都重新请求，切回去要等一次往返才出内容。Eagle 的「切分类即时」本质就是把这层结果
 * 留在手边——这里用一个小 LRU 做同一件事：
 *  - 键只由「只读的查询形状」决定（scope + 目录 + 标签 + 搜索词 + 偏移 + 页大小），
 *    与请求先后无关；标签顺序不同是同一个视图，所以键里要排序去重。
 *  - 容量很小：几页而已，大库也只占几十 KB。
 *  - 写操作（移动 / 导入 / 删除 / 打标签 / 重扫）由调用方 `clear()`，不做自动失效——
 *    缓存里只有「读到的页」，服务端 `version` 变化时由调用方保守清空。
 */

/** 一页数据的查询形状（只含只读参数） */
export interface PageRequest {
  folder: string
  tags: readonly string[]
  query: string
  offset: number
  limit: number
  /**
   * 筛选状态（A2-15）：由 `filterResetKey` 之类算出的稳定文本。
   * 缺省时键与旧版逐字相同——只有真的用了筛选才多出这一段。
   */
  filterKey?: string
  /** 排序键（A2-16）；缺省 = 既有顺序 */
  sortKey?: string
  /** 随机排序种子（A2-16） */
  seed?: number
  /** 是否语义融合（影响同 q 下的顺序） */
  semantic?: boolean
}

/** 标签里的分隔符：用不可见字符，避免和用户标签内容相撞 */
const TAG_SEPARATOR = '\u0001'
const KEY_SEPARATOR = '\u0000'

/**
 * 稳定的缓存键：标签去空、去重、排序后拼接，所以勾选顺序不同不会造成两份缓存。
 * 目录与搜索词按原样参与（搜索词首尾空白不影响结果，顺手 trim）。
 */
export function pageKey(scope: string, request: PageRequest): string {
  const tags: string[] = []
  for (const raw of request.tags) {
    const tag = String(raw ?? '').trim()
    if (tag && !tags.includes(tag)) tags.push(tag)
  }
  tags.sort()
  const parts = [
    scope,
    request.folder,
    tags.join(TAG_SEPARATOR),
    request.query.trim(),
    String(request.offset),
    String(request.limit),
  ]
  /* 可选段按固定次序追加：默认（无筛选 / 无排序 / 非语义）时与旧键完全一致 */
  if (request.filterKey) parts.push(`f${KEY_SEPARATOR}${request.filterKey}`)
  if (request.sortKey) parts.push(`s${KEY_SEPARATOR}${request.sortKey}`)
  if (request.seed != null) parts.push(`r${KEY_SEPARATOR}${String(request.seed)}`)
  if (request.semantic) parts.push('semantic')
  return parts.join(KEY_SEPARATOR)
}

export interface PageCache<T> {
  get(key: string): T | undefined
  set(key: string, value: T): void
  clear(): void
  readonly size: number
}

/**
 * 小 LRU：命中即提到最新，超出容量淘汰最旧。
 * 容量按「页」计，默认 12 页（约 960 条），足够覆盖「切走再切回」的常见路径。
 */
export function createPageCache<T>(capacity = 12): PageCache<T> {
  const limit = Math.max(1, Math.floor(capacity) || 1)
  const entries = new Map<string, T>()
  return {
    get(key) {
      const value = entries.get(key)
      if (value === undefined) return undefined
      // 提到最新：Map 的迭代顺序就是淘汰顺序
      entries.delete(key)
      entries.set(key, value)
      return value
    },
    set(key, value) {
      if (entries.has(key)) entries.delete(key)
      entries.set(key, value)
      while (entries.size > limit) {
        const oldest = entries.keys().next()
        if (oldest.done) break
        entries.delete(oldest.value)
      }
    },
    clear() {
      entries.clear()
    },
    get size() {
      return entries.size
    },
  }
}
