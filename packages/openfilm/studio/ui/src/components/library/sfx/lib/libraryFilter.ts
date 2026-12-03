/**
 * 素材库筛选模型（纯函数）。
 *
 * 为什么把筛选从面板组件里抽出来：
 *  1. 原先筛选条件散在组件的 7 个 `useState`（activeTags / matchAll / activeUcs /
 *     showFavoritesOnly / activeFolder / searchIds / semanticMode）里，语义交织在
 *     一个 60 行的 useMemo 中，无法单独测试，也没法被「集合详情页」「自动匹配」
 *     这些别的入口复用；
 *  2. 新增颜色 / 形状 / 评分 / 格式 / quick 五个维度后，条件数从 5 个涨到 10 个，
 *     继续堆在组件里必然出现「某个维度在 A 路径生效、在 B 路径漏掉」的漂移；
 *  3. 纯函数 + 依赖注入（`FilterDeps`）后，这里**零 store 依赖**，可以在 node 下
 *     直接跑 6 万条规模的断言（见 `libraryFilter.test.ts`）。
 *
 * 语义总纲（改动前先读这段）：
 *  - `quick` 是**互斥的视角**，与搜索叠加（用户点了「未分类」再搜索，应只在未分类里搜）；
 *  - `folder` 单值，**搜索时豁免**（顶部搜索是全局的，保持既有抽屉行为）；
 *  - `colors` / `shapes` / `ratings` / `formats` 各自内部是 **OR**（「红或橙」是用户心智），
 *    且**不受 `matchAllTags` 影响**——标签的 AND 语义挪到颜色上会立刻得到空集；
 *  - `matchAllTags` **只作用于 `tags`**；
 *  - 不同维度之间是 **AND**。
 */
import type { Asset, AssetAnalysis } from './types.ts'
import { assetFolders, assetInFolder } from './assetFolderTree.ts'
import { assetFormat, assetLastUsedAt, assetRating, assetShapes } from './assetMeta.ts'
import type { ColorBucket } from './colors.ts'

export type LibraryQuickFilter = 'all' | 'uncategorized' | 'untagged' | 'recent' | 'random'

/** 左栏六个视角之外的全部筛选维度都收敛到这一个对象里 */
export interface LibraryFilter {
  /** 视角：与搜索叠加，不互斥于其余维度 */
  quick: LibraryQuickFilter
  /** 目录单选（null = 不限）；旧的 store.activeFolder 合并到这里 */
  folder: string | null
  /** 颜色桶，OR；空数组 = 不限 */
  colors: ColorBucket[]
  /** 形状名（小写比较），OR；空数组 = 不限 */
  shapes: string[]
  /** 评分 0..5，OR；0 = 未评分 */
  ratings: number[]
  /** 小写扩展名（不带点），OR；空数组 = 不限 */
  formats: string[]
  /** 标签（原 activeTags），OR；matchAllTags 为 true 时 AND */
  tags: string[]
  /** 标签是否 AND（原 matchAll，语义不变） */
  matchAllTags: boolean
  /** UCS 分类 id（原 activeUcs）；'' 表示「未分类」 */
  ucs: string[]
  /** 只看收藏（原 showFavoritesOnly） */
  favoritesOnly: boolean
  /** 时长区间（秒）：min / max 各自可空 = 不限 */
  durationMin?: number | null
  durationMax?: number | null
  /** 采样率（Hz）：单值 */
  sampleRate?: number | null
  /** 声道数：单值 */
  channels?: number | null
  /** 响度（RMS）区间 */
  rmsMin?: number | null
  rmsMax?: number | null
  /** 峰值位置区间（秒）：最响的那一瞬间落在哪儿 */
  peakOffsetMin?: number | null
  peakOffsetMax?: number | null
}

/**
 * 筛选所需的外部数据，由编排层注入。
 *
 * 全部走注入而不是在模块内 import store / 直接读缓存：
 *  - 单测可以构造最小依赖，不必起 zustand store；
 *  - `colorBucketsOf` 走注入，才能复用 `colors.ts` 的 WeakMap 缓存、
 *    同时在测试里用计数版替换（断言「筛选没有重复解析颜色」）。
 */
export interface FilterDeps {
  /** 关键词 / 语义检索命中的素材 id；null = 不限定（非搜索态） */
  hitIds: ReadonlySet<string> | null
  /** 收藏素材 id 集合 */
  favoriteIds: ReadonlySet<string>
  /** 素材 id -> 用户标签（含 `ucs:` 系统前缀的那些） */
  tagsOf: (assetId: string) => readonly string[]
  /** 素材命中的颜色桶（注入 `colors.ts` 的实现） */
  colorBucketsOf: (asset: Asset) => ReadonlySet<ColorBucket>
  /** 当前时间戳（ms）：判断 `meta.lastUsedAt` 是否是「未来时间」 */
  now: number
  /**
   * 是否处于搜索态。缺省按 `hitIds !== null` 判断。
   *
   * 为什么需要显式传：布尔表达式检索（`type:audio AND name:雨`）是**逐条求值**
   * （`query.matches`），没有命中 id 集合，但语义上仍是搜索态，此时 `folder`
   * 同样要豁免。不传这个字段时退回「有 hitIds 即搜索态」。
   */
  searching?: boolean
  /**
   * 素材的分析结果（时长 / 采样率 / 声道 / RMS / 峰值位置）。
   *
   * 没有它就查不了这几个维度：依赖注入而不是直接读缓存，筛选层因此仍然零 store 依赖。
   * 没给（undefined）时，**依赖分析的维度一律视为「该素材不符合」** —— 拿不到分析就不假装它符合。
   */
  analysisOf?: (assetId: string) => AssetAnalysis | undefined
}

/** UCS 系统标签前缀：`ucs:<cat_id>` */
export const UCS_TAG_PREFIX = 'ucs:'

/** 未来时间容差：系统时钟回拨 / 手工改工程可能造出「明天用过」的记录 */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000

/**
 * 空筛选（左栏「全部」）。
 *
 * **必须冻结**，两个原因：
 *  1. zustand selector 返回的是这个对象本身，`useStudio(s => s.libraryFilter)`
 *     靠引用比较决定是否重渲染；如果它可变，任一处 `filter.colors.push(...)`
 *     就会就地改掉 store 状态而不触发任何更新（界面「点了没反应」）；
 *  2. 它是 `resetLibraryFilter` 的复用常量，冻结能保证「重置」总是干净的全新语义。
 * 数组也要一并冻结——只冻外层对象挡不住 `push`。
 */
export const EMPTY_LIBRARY_FILTER: LibraryFilter = Object.freeze({
  quick: 'all' as LibraryQuickFilter,
  folder: null,
  colors: Object.freeze([]) as unknown as ColorBucket[],
  shapes: Object.freeze([]) as unknown as string[],
  ratings: Object.freeze([]) as unknown as number[],
  formats: Object.freeze([]) as unknown as string[],
  tags: Object.freeze([]) as unknown as string[],
  matchAllTags: false,
  ucs: Object.freeze([]) as unknown as string[],
  favoritesOnly: false,
  durationMin: null,
  durationMax: null,
  sampleRate: null,
  channels: null,
  rmsMin: null,
  rmsMax: null,
  peakOffsetMin: null,
  peakOffsetMax: null,
})

/** 标签里是否至少有一个「用户标签」（排除 `ucs:` 系统前缀） */
function hasUserTag(tags: readonly string[]): boolean {
  for (const tag of tags) {
    if (!tag.startsWith(UCS_TAG_PREFIX)) return true
  }
  return false
}

/**
 * 是否「用过」（`meta.lastUsedAt` 有可解析的时间戳）。
 *
 * 解析不出来 / 在未来（超出容差）一律当没有记录：否则「最近使用」里会挂着
 * 一条永远排最前、点进去什么都没有的鬼条目。
 */
function isRecentlyUsed(asset: Asset, now: number): boolean {
  const text = assetLastUsedAt(asset)
  if (!text) return false
  const at = Date.parse(text)
  return Number.isFinite(at) && at <= now + FUTURE_TOLERANCE_MS
}

/** 「最近使用」的排序：时间倒序；无记录 / 解析失败的排末尾（供 UI 复用同一规则） */
export function byLastUsedDesc(a: Asset, b: Asset): number {
  const at = Date.parse(assetLastUsedAt(a))
  const bt = Date.parse(assetLastUsedAt(b))
  const av = Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY
  const bv = Number.isFinite(bt) ? bt : Number.NEGATIVE_INFINITY
  if (av === bv) return 0
  return bv > av ? 1 : -1
}

/** 形状 / 格式的比较口径：trim + 小写（与 `assetFormat` 的输出对齐） */
function normalizeToken(value: string): string {
  return value.trim().replace(/^\.+/, '').toLowerCase()
}

/**
 * 造一个筛选谓词。
 *
 * 性能注意：这个谓词会在每次筛选时对全库逐条调用（现网 6.5 万条），所以
 * 数组维度在**闭包外**一次性转成 Set，谓词内只做 `has` / 短路，不再分配。
 */
export function buildLibraryFilter(
  filter: LibraryFilter,
  deps: FilterDeps,
): (asset: Asset) => boolean {
  const hitIds = deps.hitIds
  const searching = deps.searching ?? hitIds !== null
  const folder = filter.folder

  const colors = filter.colors.length ? new Set<ColorBucket>(filter.colors) : null
  const shapes = filter.shapes.length ? new Set(filter.shapes.map(normalizeToken)) : null
  const ratings = filter.ratings.length ? new Set(filter.ratings) : null
  const formats = filter.formats.length ? new Set(filter.formats.map(normalizeToken)) : null
  const tags = filter.tags.length ? filter.tags : null
  const ucs = filter.ucs.length ? new Set(filter.ucs) : null
  const quick = filter.quick
  const now = deps.now

  return (asset) => {
    // ① 关键词 / 语义命中初筛（null = 不限）
    if (hitIds && !hitIds.has(asset.id)) return false

    // ② 视角（quick）：与搜索叠加，也是本轮唯一的「互斥维度」
    if (quick === 'uncategorized' && assetFolders(asset).length > 0) return false
    if (quick === 'untagged' && hasUserTag(deps.tagsOf(asset.id))) return false
    if (quick === 'recent' && !isRecentlyUsed(asset, now)) return false
    // quick === 'random'：不改变集合，只影响排序（shuffleBySeed 由调用方做）

    // ③ 目录：搜索态豁免（顶部搜索是全局的）
    if (!searching && folder && !assetInFolder(asset, folder)) return false

    // ④ 颜色 OR：命中任意一个所选色桶即通过
    if (colors) {
      const buckets = deps.colorBucketsOf(asset)
      let hit = false
      for (const bucket of buckets) {
        if (colors.has(bucket)) {
          hit = true
          break
        }
      }
      if (!hit) return false
    }

    // ⑤ 形状 OR
    if (shapes) {
      const owned = assetShapes(asset)
      let hit = false
      for (const shape of owned) {
        if (shapes.has(normalizeToken(shape))) {
          hit = true
          break
        }
      }
      if (!hit) return false
    }

    // ⑥ 评分 OR（0 = 未评分，是合法档位，不能当成「没选」）
    if (ratings && !ratings.has(assetRating(asset))) return false

    // ⑦ 格式 OR（两边都小写，`meta.format = 'WAV'` 也能命中）
    if (formats && !formats.has(assetFormat(asset))) return false

    // ⑧ 标签：唯一受 matchAllTags 影响的维度
    if (tags) {
      const owned = deps.tagsOf(asset.id)
      const hit = filter.matchAllTags
        ? tags.every((tag) => owned.includes(tag))
        : tags.some((tag) => owned.includes(tag))
      if (!hit) return false
    }

    // ⑨ UCS 分类 OR（'' 是「未分类」虚拟键，与既有口径一致）
    if (ucs && !ucs.has(asset.ucsCatId ?? '')) return false

    // ⑩ 收藏
    if (filter.favoritesOnly && !deps.favoriteIds.has(asset.id)) return false

    // ⑪ 时长区间（分析里没有就用素材自带的时长；时长是素材自己的属性，不需要分析）
    if (filter.durationMin != null || filter.durationMax != null) {
      const analysis = deps.analysisOf?.(asset.id)
      const duration = analysis?.duration ?? asset.duration ?? 0
      if (filter.durationMin != null && duration < filter.durationMin) return false
      if (filter.durationMax != null && duration > filter.durationMax) return false
    }

    // ⑫ 采样率 / 声道：没有分析的素材一律不通过（拿不到就不能说它符合）
    if (filter.sampleRate != null || filter.channels != null) {
      const analysis = deps.analysisOf?.(asset.id)
      if (!analysis) return false
      if (filter.sampleRate != null && analysis.sampleRate !== filter.sampleRate) return false
      if (filter.channels != null && analysis.channels !== filter.channels) return false
    }

    // ⑬ 响度（RMS）区间
    if (filter.rmsMin != null || filter.rmsMax != null) {
      const analysis = deps.analysisOf?.(asset.id)
      if (!analysis) return false
      if (filter.rmsMin != null && analysis.rms < filter.rmsMin) return false
      if (filter.rmsMax != null && analysis.rms > filter.rmsMax) return false
    }

    // ⑭ 峰值位置区间：最响的那一瞬间落在哪儿（0~n 秒）
    if (filter.peakOffsetMin != null || filter.peakOffsetMax != null) {
      const analysis = deps.analysisOf?.(asset.id)
      if (!analysis) return false
      if (filter.peakOffsetMin != null && analysis.peakOffset < filter.peakOffsetMin) return false
      if (filter.peakOffsetMax != null && analysis.peakOffset > filter.peakOffsetMax) return false
    }

    return true
  }
}

/** 数组维度转成「顺序无关」的稳定文本：先排序再去重，保证同内容同 key */
function arrayKey(list: readonly (string | number)[]): string {
  if (!list.length) return ''
  const sorted = [...list].map((item) => String(item)).sort()
  return sorted.join(',')
}

/**
 * 列表滚动位置的「重置键」：键一变，虚拟列表回到顶部。
 *
 * 必须**顺序无关**：用户先勾「红」再勾「蓝」与反过来，是同一个筛选状态，
 * 列表不该因此跳回顶部（那会让刚滑到的素材瞬间消失）。所以数组维度先排序。
 */
export function filterResetKey(
  filter: LibraryFilter,
  extra: { view: string; columns: number; randomSeed: number },
): string {
  return [
    filter.quick,
    filter.folder ?? '',
    arrayKey(filter.colors),
    arrayKey(filter.shapes),
    arrayKey(filter.ratings),
    arrayKey(filter.formats),
    arrayKey(filter.tags),
    filter.matchAllTags ? '1' : '0',
    arrayKey(filter.ucs),
    filter.favoritesOnly ? '1' : '0',
    filter.durationMin == null ? '' : String(filter.durationMin),
    filter.durationMax == null ? '' : String(filter.durationMax),
    filter.sampleRate == null ? '' : String(filter.sampleRate),
    filter.channels == null ? '' : String(filter.channels),
    filter.rmsMin == null ? '' : String(filter.rmsMin),
    filter.rmsMax == null ? '' : String(filter.rmsMax),
    filter.peakOffsetMin == null ? '' : String(filter.peakOffsetMin),
    filter.peakOffsetMax == null ? '' : String(filter.peakOffsetMax),
    extra.view,
    String(extra.columns),
    String(extra.randomSeed),
  ].join('|')
}

/**
 * 按 seed 打乱（Fisher-Yates + mulberry32）。
 *
 * 为什么不用 `Math.random()` 排序：随机视角下每滑动一次就重排会让列表不停跳动，
 * 而且无法复现「我上次看到的那个顺序」。seed 由 store 持有，「重随机」按钮才换 seed。
 * 不修改入参：`filtered` 是 memo 的产物，就地打乱会让下游 memo 全部失效。
 */
export function shuffleBySeed<T>(list: readonly T[], seed: number): T[] {
  const result = [...list]
  let state = seed | 0
  if (state === 0) state = 0x9e3779b9
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1))
    const swap = result[i]
    result[i] = result[j]
    result[j] = swap
  }
  return result
}
