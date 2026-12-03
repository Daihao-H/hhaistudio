/**
 * 新增筛选维度的单测（时长 / 采样率 / 声道 / RMS / 峰值位置）。
 *
 * 与 `libraryFilter.test.ts` 分开写：不改既有测试文件，避免与并行会话
 * 在同一文件上的改动互相覆盖；断言的口径（空筛选放行、维度间 AND）沿用同一套。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset, AssetAnalysis } from './types.ts'
import { colorBucketsOf } from './colors.ts'
import {
  EMPTY_LIBRARY_FILTER,
  buildLibraryFilter,
  filterResetKey,
  type FilterDeps,
  type LibraryFilter,
} from './libraryFilter.ts'

const NOW = Date.parse('2025-06-01T00:00:00.000Z')

function makeAsset(partial: Partial<Asset> & Pick<Asset, 'id'>): Asset {
  return {
    name: partial.id,
    path: `D:/lib/${partial.id}.wav`,
    kind: 'audio',
    duration: 4,
    meta: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    ...partial,
  } as Asset
}

function makeAnalysis(partial: Partial<AssetAnalysis> & Pick<AssetAnalysis, 'assetId'>): AssetAnalysis {
  return {
    duration: 4,
    sampleRate: 48000,
    channels: 2,
    peaks: [],
    rms: 0.2,
    peakOffset: 1,
    analyzedAt: '2025-01-01T00:00:00.000Z',
    ...partial,
  } as AssetAnalysis
}

/**
 * 依赖：分析结果由 `analyses` 提供。
 *
 * 关键：`analysisOf` 传进去时，「没分析」的素材返回 undefined ——
 * 依赖分析的维度必须因此**不通过**，不能假装它符合。
 */
function makeDeps(analyses: Record<string, AssetAnalysis> = {}): FilterDeps {
  return {
    hitIds: null,
    favoriteIds: new Set<string>(),
    tagsOf: () => [],
    colorBucketsOf,
    now: NOW,
    analysisOf: (assetId) => analyses[assetId],
  }
}

function filterOf(patch: Partial<LibraryFilter> = {}): LibraryFilter {
  return { ...EMPTY_LIBRARY_FILTER, ...patch }
}

function keep(filter: LibraryFilter, asset: Asset, deps: FilterDeps): boolean {
  return buildLibraryFilter(filter, deps)(asset)
}

describe('时长区间', () => {
  const short = makeAsset({ id: 'short', duration: 0.4 })
  const mid = makeAsset({ id: 'mid', duration: 2 })
  const long = makeAsset({ id: 'long', duration: 40 })

  it('不设时长条件时不过滤', () => {
    const deps = makeDeps()
    assert.equal(keep(filterOf(), short, deps), true)
  })

  it('只有下界：短的被排除', () => {
    const deps = makeDeps()
    assert.equal(keep(filterOf({ durationMin: 1 }), short, deps), false)
    assert.equal(keep(filterOf({ durationMin: 1 }), mid, deps), true)
    assert.equal(keep(filterOf({ durationMin: 1 }), long, deps), true)
  })

  it('只有上界：长的被排除（边界含端点）', () => {
    const deps = makeDeps()
    assert.equal(keep(filterOf({ durationMax: 2 }), mid, deps), true, '恰好等于上界算命中')
    assert.equal(keep(filterOf({ durationMax: 2 }), long, deps), false)
  })

  it('区间两端同时给：只留区间内', () => {
    const deps = makeDeps()
    const filter = filterOf({ durationMin: 1, durationMax: 5 })
    assert.equal(keep(filter, short, deps), false)
    assert.equal(keep(filter, mid, deps), true)
    assert.equal(keep(filter, long, deps), false)
  })

  it('分析里有时长时以分析为准，分析没有才用素材自己的时长', () => {
    const asset = makeAsset({ id: 'a', duration: 40 })
    const deps = makeDeps({ a: makeAnalysis({ assetId: 'a', duration: 0.3 }) })
    assert.equal(keep(filterOf({ durationMax: 1 }), asset, deps), true, '分析时长 0.3s，在 1s 以内')
    assert.equal(keep(filterOf({ durationMax: 0.2 }), asset, deps), false, '分析时长 0.3s，超出 0.2s')
    const noAnalysis = makeDeps()
    assert.equal(keep(filterOf({ durationMax: 1 }), asset, noAnalysis), false, '素材自身 40s，超出 1s')
  })

  it('时长不需要分析就能筛（素材自带时长）', () => {
    const deps = makeDeps({})
    assert.equal(keep(filterOf({ durationMax: 1 }), short, deps), true)
  })
})

describe('采样率与声道：拿不到分析一律不通过', () => {
  const asset = makeAsset({ id: 'a', duration: 4 })
  const analyzed = makeAnalysis({ assetId: 'a', sampleRate: 48000, channels: 2 })

  it('采样率命中 / 不中', () => {
    const deps = makeDeps({ a: analyzed })
    assert.equal(keep(filterOf({ sampleRate: 48000 }), asset, deps), true)
    assert.equal(keep(filterOf({ sampleRate: 44100 }), asset, deps), false)
  })

  it('声道命中 / 不中', () => {
    const deps = makeDeps({ a: analyzed })
    assert.equal(keep(filterOf({ channels: 2 }), asset, deps), true)
    assert.equal(keep(filterOf({ channels: 1 }), asset, deps), false)
  })

  it('没有分析结果：两个维度都不通过（不能假装符合）', () => {
    const deps = makeDeps({})
    assert.equal(keep(filterOf({ sampleRate: 48000 }), asset, deps), false)
    assert.equal(keep(filterOf({ channels: 2 }), asset, deps), false)
  })

  it('没注入 analysisOf（连取分析的能力都没有）：同样不通过', () => {
    const deps: FilterDeps = {
      hitIds: null,
      favoriteIds: new Set<string>(),
      tagsOf: () => [],
      colorBucketsOf,
      now: NOW,
    }
    assert.equal(keep(filterOf({ sampleRate: 48000 }), asset, deps), false)
    assert.equal(keep(filterOf({ channels: 2 }), asset, deps), false)
  })
})

describe('响度（RMS）区间', () => {
  const asset = makeAsset({ id: 'a' })

  it('区间命中 / 不中', () => {
    const deps = makeDeps({ a: makeAnalysis({ assetId: 'a', rms: 0.25 }) })
    assert.equal(keep(filterOf({ rmsMin: 0.2 }), asset, deps), true)
    assert.equal(keep(filterOf({ rmsMin: 0.3 }), asset, deps), false)
    assert.equal(keep(filterOf({ rmsMax: 0.3 }), asset, deps), true)
    assert.equal(keep(filterOf({ rmsMax: 0.2 }), asset, deps), false)
  })

  it('没有分析：不过滤（区间没给时）；给了区间就不通过', () => {
    const deps = makeDeps({})
    assert.equal(keep(filterOf(), asset, deps), true)
    assert.equal(keep(filterOf({ rmsMin: 0 }), asset, deps), false)
    assert.equal(keep(filterOf({ rmsMax: 1 }), asset, deps), false)
  })
})

describe('峰值位置区间', () => {
  const asset = makeAsset({ id: 'a' })

  it('区间命中 / 不中', () => {
    const deps = makeDeps({ a: makeAnalysis({ assetId: 'a', peakOffset: 3 }) })
    assert.equal(keep(filterOf({ peakOffsetMin: 1 }), asset, deps), true)
    assert.equal(keep(filterOf({ peakOffsetMin: 5 }), asset, deps), false)
    assert.equal(keep(filterOf({ peakOffsetMax: 5 }), asset, deps), true)
    assert.equal(keep(filterOf({ peakOffsetMax: 1 }), asset, deps), false)
  })

  it('没有分析：给了区间就不通过', () => {
    const deps = makeDeps({})
    assert.equal(keep(filterOf({ peakOffsetMin: 0 }), asset, deps), false)
  })
})

describe('新维度之间是 AND，可叠加', () => {
  const asset = makeAsset({ id: 'a', duration: 2 })
  const deps = makeDeps({
    a: makeAnalysis({ assetId: 'a', duration: 2, sampleRate: 48000, channels: 2, rms: 0.3, peakOffset: 2 }),
  })

  it('时长 + 采样率 + 声道 + 响度 + 峰值位置同时给：全中才留', () => {
    const good = filterOf({
      durationMin: 1,
      durationMax: 5,
      sampleRate: 48000,
      channels: 2,
      rmsMin: 0.2,
      peakOffsetMax: 3,
    })
    assert.equal(keep(good, asset, deps), true)

    const bad = filterOf({ ...good, rmsMin: 0.5 })
    assert.equal(keep(bad, asset, deps), false, '一个维度不中就整体不中')
  })

  it('新维度与旧维度（颜色 / 评分 / 标签）也是 AND', () => {
    const tagged = makeAsset({ id: 'b', duration: 2, meta: { star: 3, colors: ['#ff0000'] } })
    const depsB: FilterDeps = {
      hitIds: null,
      favoriteIds: new Set<string>(),
      tagsOf: (id) => (id === 'b' ? ['雨声'] : []),
      colorBucketsOf,
      now: NOW,
      analysisOf: (id) => (id === 'b' ? makeAnalysis({ assetId: 'b' }) : undefined),
    }
    const filter = filterOf({ colors: ['red'], ratings: [3], tags: ['雨声'], matchAllTags: true, sampleRate: 48000 })
    assert.equal(keep(filter, tagged, depsB), true)
    assert.equal(keep(filterOf({ ...filter, sampleRate: 96000 }), tagged, depsB), false)
  })
})

describe('filterResetKey 纳入新维度', () => {
  const extra = { view: 'grid', columns: 3, randomSeed: 7 }

  it('改任一新维度 → 键都变（列表该重置时能重置）', () => {
    const base = filterOf()
    const key = filterResetKey(base, extra)
    const patches: Partial<LibraryFilter>[] = [
      { durationMin: 1 },
      { durationMax: 1 },
      { sampleRate: 48000 },
      { channels: 2 },
      { rmsMin: 0.1 },
      { rmsMax: 0.9 },
      { peakOffsetMin: 0.5 },
      { peakOffsetMax: 2.5 },
    ]
    for (const patch of patches) {
      assert.notEqual(filterResetKey({ ...base, ...patch }, extra), key, JSON.stringify(patch))
    }
  })

  it('没设（null）与旧值一致：不因为「补了默认值」就跳回顶部', () => {
    const base = filterOf()
    const legacy = {
      quick: 'all' as const,
      folder: null,
      colors: [],
      shapes: [],
      ratings: [],
      formats: [],
      tags: [],
      matchAllTags: false,
      ucs: [],
      favoritesOnly: false,
    } as LibraryFilter
    assert.equal(filterResetKey(legacy, extra), filterResetKey(base, extra))
  })

  it('空筛选自带 8 个新字段（都是 null / 不限）', () => {
    assert.equal(EMPTY_LIBRARY_FILTER.durationMin, null)
    assert.equal(EMPTY_LIBRARY_FILTER.durationMax, null)
    assert.equal(EMPTY_LIBRARY_FILTER.sampleRate, null)
    assert.equal(EMPTY_LIBRARY_FILTER.channels, null)
    assert.equal(EMPTY_LIBRARY_FILTER.rmsMin, null)
    assert.equal(EMPTY_LIBRARY_FILTER.rmsMax, null)
    assert.equal(EMPTY_LIBRARY_FILTER.peakOffsetMin, null)
    assert.equal(EMPTY_LIBRARY_FILTER.peakOffsetMax, null)
  })
})
