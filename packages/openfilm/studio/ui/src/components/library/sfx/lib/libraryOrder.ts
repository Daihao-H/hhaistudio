import type { Asset, LibrarySort } from './types.ts'
import { byLastUsedDesc } from './libraryFilter.ts'

/**
 * 取素材星级（Eagle `star`，未评分时为 0 或缺失）。
 *
 * 实测：真实 Eagle 库里这个字段 **100% 是 0**——Eagle 原生有 star 但
 * 未评分时不落盘（直读 metadata.json 抽样 0 命中；DB meta 抽样也全是 0）。
 * 所以星级排序在这个库上是 no-op，UI 要按数据有无决定是否暴露该选项，
 * 别做成「点了没反应」的假功能。
 */
export function starOf(asset: Asset): number {
  const raw = asset.meta?.star
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

/** 取素材体积（字节）。来自库里的 size 列，缺失按 0 */
export function sizeOf(asset: Asset): number {
  return typeof asset.size === 'number' && Number.isFinite(asset.size) ? asset.size : 0
}

/**
 * 把筛选后的素材按指定方式排序，并对「置顶」路径做二次稳定排序。
 *
 * 为什么抽成纯函数：
 * 1. 可单测 —— 排序 / 置顶逻辑一旦回归很难在 6 万条库里肉眼发现。
 * 2. 让 UI 只在该依赖真正影响结果时才重排列表。原本面板的 orderedAssets
 *    把整个 `analyses` 对象放进依赖数组，导致任何一次 analyses 变更
 *    （例如语义检索补齐指纹、分类写回）都会对 6 万条列表重新做
 *    O(n·log n) 排序，即使当时根本不是按「时长」排序。
 *    这里把 duration 取值作为参数传入，UI 端可只在 sort==='duration'
 *    时才把 analyses 纳入依赖，避免无谓的重排。
 */
export function orderLibraryAssets(
  assets: readonly Asset[],
  sortKey: LibrarySort,
  pinnedPaths: readonly string[],
  durationOf: (asset: Asset) => number,
  ucsRankOf?: (asset: Asset) => number,
  rmsOf?: (asset: Asset) => number,
): Asset[] {
  const bySort = (a: Asset, b: Asset): number => {
    if (sortKey === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN')
    if (sortKey === 'duration') return durationOf(b) - durationOf(a)
    /* 最近用过：时间倒序；没有记录的排末尾（与 libraryFilter.byLastUsedDesc 同一口径） */
    if (sortKey === 'lastUsed') {
      const diff = byLastUsedDesc(a, b)
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-Hans-CN')
    }
    /* 响度：RMS 由大到小；没有 RMS 的排末尾 */
    if (sortKey === 'loudness') {
      const av = rmsOf ? rmsOf(a) : 0
      const bv = rmsOf ? rmsOf(b) : 0
      const diff = bv - av
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-Hans-CN')
    }
    if (sortKey === 'ucs') {
      // 按 UCS 分类树序：序号小的排前，未分类/未知排最后，同序按名称稳定收尾。
      // ucsRankOf 必须由调用方传入（依赖 UCS 索引，纯函数本身拿不到），
      // 没传时降级为按名称排，避免「选了分类序却不动」的假功能。
      if (ucsRankOf) {
        const diff = ucsRankOf(a) - ucsRankOf(b)
        return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-Hans-CN')
      }
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    }
    if (sortKey === 'star') {
      // 星级降序，同星级按名称稳定收尾
      const diff = starOf(b) - starOf(a)
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-Hans-CN')
    }
    if (sortKey === 'size') {
      // 体积降序，同体积按名称稳定收尾
      const diff = sizeOf(b) - sizeOf(a)
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-Hans-CN')
    }
    // 默认按导入时间倒序：新导入的排前面，符合「刚放进去的先用」的直觉。
    // 字典序而非 localeCompare：createdAt 是 toISOString 产出的定长 UTC 串
    // （YYYY-MM-DDTHH:mm:ss.sssZ），字典序即时间序；6 万条全量排序时
    // localeCompare 每次都要进 ICU（实测 ~75ms），字典序是纯 JS 比较（~5ms）。
    if (a.createdAt === b.createdAt) return 0
    return a.createdAt < b.createdAt ? 1 : -1
  }
  const sorted = [...assets].sort(bySort)
  if (!pinnedPaths.length) return sorted
  // 二次稳定排序：置顶项提前，非置顶项保持上面的排序结果
  const rank = new Map(pinnedPaths.map((path, index) => [path, index]))
  return sorted.sort(
    (a, b) =>
      (rank.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.path) ?? Number.MAX_SAFE_INTEGER),
  )
}

/**
 * 某个排序键在当前数据集上是否有意义（UI 据此决定是否暴露该选项）。
 *
 * `star` 在未评分的库里全是 0，`size` 在旧存档里可能全缺失——
 * 两种情况下面下拉里出现该选项都是「点了没反应」的假功能。
 */
export function sortKeyHasData(assets: readonly Asset[], sortKey: LibrarySort): boolean {
  if (sortKey === 'star') return assets.some((asset) => starOf(asset) > 0)
  if (sortKey === 'size') return assets.some((asset) => sizeOf(asset) > 0)
  return true
}
