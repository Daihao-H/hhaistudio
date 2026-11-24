/**
 * 波形数据（peaks）按需加载器。
 *
 * 背景：6 万条素材的库里，每条 peaks 是 256 个 f32 的数组（约 2.4KB），
 * 全量就是 ~147MB。启动时列表根本不需要波形，只有真正滚进视口的
 * 波形卡片才要。所以库列表只回摘要，peaks 走这里按需补。
 *
 * 设计对标：
 * - **Adobe Audition 的 .pkf 峰值文件**：波形是可弃置重建的派生缓存，不塞主库全量加载
 * - **Eagle 自研的资源加载优先级调度**：支持「中断 / 暂停 / 插队」。快速滚动时
 *   如果还按「谁先请求谁先加载」排队，用户视线已经到底端了，上面滚出屏幕的项
 *   还在占着通道 —— 这里实现了同样的三项能力：
 *     · 插队：滚动时把新进入视口的 id 顶到队首（`prioritize`）
 *     · 中断：一批发完立刻重新看队首，不守着旧批次跑完
 *     · 暂停：面板收起 / 切走时 `pause()`，手上这一批做完就不再起新的
 *
 * 移植说明：原实现的批量取数是一次 Electron IPC，这里改成**注入** ——
 * `createPeaksLoader({ load })` 收一个 `(ids) => Promise<Record<id, 分析>>`，
 * 默认实现走服务端 `/api/sfx-library/peaks`。这样单测不需要起网络，
 * 也能防止「同一条素材被拉两遍」这类只在 IPC 版本里才看得出的回归。
 */
import type { AssetAnalysis } from './types.ts'
import { loadPeaks, loadPeaksOf, type LibraryScope } from './api.ts'

/** 单个请求的解析函数 */
type Resolver = (analysis: AssetAnalysis | null) => void

/** 一批 id → 这批里有的分析结果（缺失的 id 表示库里还没有它的波形） */
export type PeaksBatchLoader = (ids: string[]) => Promise<Record<string, AssetAnalysis>>

/** 一次批量请求最多带多少条：太多会让单条慢素材拖住整批 */
const BATCH = 200

/** LRU 上限：波形是纯展示数据，随时可重新拉，不需要无限缓存 */
const CACHE_LIMIT = 3000

export interface PeaksLoader {
  /** 请求一批素材的完整分析（含 peaks）。去重：已缓存直接命中，飞行中只挂等待者 */
  request(assetIds: string[]): Promise<void>
  /** 同步读取：仅当已缓存时返回，否则 null（不触发加载） */
  peek(assetId: string): AssetAnalysis | null
  /** 外部（如解析完成、拖拽起手）直接写入缓存，省掉一次请求 */
  prime(analysis: AssetAnalysis): void
  /** 清空缓存与队列：切工程 / 删除素材时调用，避免看到上一个库的波形 */
  reset(): void
  /** 当前缓存条数（诊断用） */
  size(): number
  /** 把一批 assetId 插到队列最前面（最高优先级） */
  prioritize(assetIds: string[]): void
  /** 订阅波形数据到达。返回取消订阅函数 */
  subscribe(listener: () => void): () => void
  /** 不再起新的批次（飞行中的那批照常收尾） */
  pause(): void
  /** 重新起批次 */
  resume(): void
}

export function createPeaksLoader(options: { load?: PeaksBatchLoader } = {}): PeaksLoader {
  const load = options.load ?? loadFromApi

  /** 数据到达时的订阅者（组件用它触发重渲染） */
  const listeners = new Set<() => void>()
  /** 已加载并缓存的 peaks（assetId -> 完整分析） */
  const cache = new Map<string, AssetAnalysis>()
  /** 正在飞行中的请求：assetId -> 等待中的 resolver 列表 */
  const inflight = new Map<string, Resolver[]>()
  /** 等待执行的请求（优先级队列，见 prioritize） */
  const queue: string[] = []

  let draining = false
  let paused = false

  function notify(): void {
    for (const listener of listeners) listener()
  }

  /** 把 assetId 移到缓存末尾（Map 保持插入序，末尾 = 最近使用） */
  function touch(assetId: string): void {
    const value = cache.get(assetId)
    if (value === undefined) return
    cache.delete(assetId)
    cache.set(assetId, value)
  }

  /** 超出上限时从最久未使用的头部淘汰 */
  function evict(): void {
    while (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next()
      if (oldest.done) return
      cache.delete(oldest.value)
    }
  }

  /**
   * 执行队列。
   *
   * 关键点：**每次 drain 都从头取**，因为 `queue` 本身已经是优先级序
   * （调用方通过 request 的入队顺序表达优先级，prioritize 把新请求插到最前）。
   * 这样快速滚动时，最新可见区间的请求总是最先被服务，
   * 上一屏遗留的请求会被自然插队到后面——对应 Eagle 调度器的「插队」。
   *
   * 「中断」的体现：一次只发当前攒下的一批（见 BATCH），发完立刻重新检查
   * 队列头部；如果期间又来了更高优先级的请求，下一轮立刻服务它，
   * 不会守着旧批次跑完。
   */
  async function drain(): Promise<void> {
    // 暂停只拦「起新的批次」，飞行中的那批在下面的 await 里自然收尾
    if (draining || paused) return
    draining = true
    try {
      while (!paused && queue.length > 0) {
        const batch: string[] = []
        while (batch.length < BATCH && queue.length > 0) {
          const next = queue.shift()
          if (next !== undefined) batch.push(next)
        }
        if (!batch.length) continue

        try {
          const result = await load(batch)
          for (const assetId of batch) {
            const analysis = result[assetId] ?? null
            if (analysis) {
              cache.set(assetId, analysis)
            }
            const waiting = inflight.get(assetId)
            inflight.delete(assetId)
            // 库里没有这条分析（未解析）：用 null 唤醒，调用方走骨架屏
            waiting?.forEach((fn) => fn(analysis))
          }
          evict()
          // 数据到了：让订阅者重渲染（波形从骨架屏变成真实波形）
          notify()
        } catch {
          // 失败也要唤醒等待者，否则组件会永远停在骨架屏
          for (const assetId of batch) {
            const waiting = inflight.get(assetId)
            inflight.delete(assetId)
            waiting?.forEach((fn) => fn(null))
          }
        }
      }
    } finally {
      draining = false
    }
  }

  return {
    request(assetIds) {
      let added = false
      const waits: Promise<void>[] = []
      for (const assetId of assetIds) {
        if (cache.has(assetId)) {
          touch(assetId)
          continue
        }
        if (inflight.has(assetId)) {
          /* some other row already asked: this one joins that answer instead of making a second request */
          waits.push(new Promise<void>((resolve) => {
            inflight.get(assetId)?.push(() => resolve())
          }))
          continue
        }
        let settle!: () => void
        waits.push(new Promise<void>((resolve) => { settle = resolve }))
        inflight.set(assetId, [settle])
        queue.push(assetId)
        added = true
      }
      /* every row in the same frame gets into this one batch before the request goes out */
      if (added) queueMicrotask(() => { void drain() })
      return Promise.all(waits).then(() => undefined)
    },

    peek(assetId) {
      const value = cache.get(assetId)
      if (value === undefined) return null
      touch(assetId)
      return value
    },

    prime(analysis) {
      cache.set(analysis.assetId, analysis)
      evict()
    },

    reset() {
      cache.clear()
      inflight.clear()
      queue.length = 0
    },

    size() {
      return cache.size
    },

    /**
     * 把一批 assetId 插到队列最前面（最高优先级）。
     *
     * 虚拟列表滚动时应调用它：新进入视口的素材比上一屏的残留请求更重要。
     */
    prioritize(assetIds) {
      const bumped: string[] = []
      for (const assetId of assetIds) {
        if (cache.has(assetId)) continue
        const index = queue.indexOf(assetId)
        if (index === 0) continue // 已经在队首，不用动
        if (index > 0) {
          queue.splice(index, 1)
          bumped.push(assetId)
          continue
        }
        // index < 0 有两种情况：从未入队，或已出队、正在等这一批返回。
        // 后者必须跳过 —— 它马上就有结果了，再排一次会让同一条素材被拉两遍
        // （虚拟列表快速滚动时这个分支很常见：刚请求过的项又被标为高优先级）。
        if (inflight.has(assetId)) continue
        bumped.push(assetId)
      }
      // 保持给定顺序插到最前
      for (let i = bumped.length - 1; i >= 0; i -= 1) {
        queue.unshift(bumped[i])
      }
      void drain()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    pause() {
      paused = true
    },

    resume() {
      paused = false
      void drain()
    },
  }
}

/**
 * 默认批量取数：一批一个请求（`?ids=a,b,c`，后端一次读这些素材所在的分片），
 * 批量失败时退回一条一个请求，单条失败只让那一条走骨架屏，不连累同批其它素材。
 */
async function loadFromApi(ids: string[], scope: LibraryScope = 'sfx'): Promise<Record<string, AssetAnalysis>> {
  try {
    return await loadPeaksOf(ids, scope)
  } catch {
    // 批量端点不可用（旧版服务端）：退回逐条
  }
  const out: Record<string, AssetAnalysis> = {}
  await Promise.all(
    ids.map(async (id) => {
      try {
        out[id] = await loadPeaks(id, scope)
      } catch {
        // 没有波形 / 请求失败：这条保持"未解析"，由调用方渲染骨架屏
      }
    }),
  )
  return out
}

/** Each library has its own loader: an id is unique inside a library, not across music and sfx. */
const loaders: Record<LibraryScope, PeaksLoader> = {
  sfx: createPeaksLoader(),
  music: createPeaksLoader({ load: (ids) => loadFromApi(ids, 'music') }),
}
const loaderOf = (scope: LibraryScope = 'sfx') => loaders[scope]

/** Kept for callers that explicitly need the sfx loader. */
export const peaksLoader = loaders.sfx

/** 订阅波形数据到达。返回取消订阅函数 */
export function subscribePeaks(listener: () => void, scope: LibraryScope = 'sfx'): () => void {
  return loaderOf(scope).subscribe(listener)
}

/** 请求一批素材的完整分析（含 peaks） */
export function requestAnalyses(assetIds: string[], scope: LibraryScope = 'sfx'): Promise<void> {
  return loaderOf(scope).request(assetIds)
}

/** 同步读取：仅当已缓存时返回，否则 null（不触发加载） */
export function peekAnalysis(assetId: string, scope: LibraryScope = 'sfx'): AssetAnalysis | null {
  return loaderOf(scope).peek(assetId)
}

/** 外部直接写入缓存，省掉一次请求 */
export function primeAnalysis(analysis: AssetAnalysis, scope: LibraryScope = 'sfx'): void {
  loaderOf(scope).prime(analysis)
}

/** 清空缓存与队列；不传 scope 时同时清空两套库。 */
export function resetPeaksLoader(scope?: LibraryScope): void {
  if (scope) loaderOf(scope).reset()
  else {
    loaders.sfx.reset()
    loaders.music.reset()
  }
}

/** 当前缓存条数（诊断用） */
export function peaksCacheSize(scope: LibraryScope = 'sfx'): number {
  return loaderOf(scope).size()
}

/** 把一批 assetId 插到队列最前面（最高优先级） */
export function prioritize(assetIds: string[], scope: LibraryScope = 'sfx'): void {
  loaderOf(scope).prioritize(assetIds)
}

/** 不再起新的批次（面板收起 / 切走时调用） */
export function pausePeaksLoading(): void {
  loaders.sfx.pause()
  loaders.music.pause()
}

/** 重新起批次（面板展开时调用） */
export function resumePeaksLoading(): void {
  loaders.sfx.resume()
  loaders.music.resume()
}
