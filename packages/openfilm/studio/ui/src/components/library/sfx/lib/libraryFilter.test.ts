import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset } from './types.ts'
import { colorBucketsOf } from './colors.ts'
import {
  EMPTY_LIBRARY_FILTER,
  buildLibraryFilter,
  byLastUsedDesc,
  filterResetKey,
  shuffleBySeed,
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

function makeDeps(
  opts: {
    tags?: Record<string, readonly string[]>
    favorites?: string[]
    hitIds?: ReadonlySet<string> | null
    now?: number
    searching?: boolean
  } = {},
): FilterDeps {
  const deps: FilterDeps = {
    hitIds: opts.hitIds ?? null,
    favoriteIds: new Set(opts.favorites ?? []),
    tagsOf: (assetId) => opts.tags?.[assetId] ?? [],
    colorBucketsOf,
    now: opts.now ?? NOW,
  }
  if (opts.searching !== undefined) deps.searching = opts.searching
  return deps
}

/** 以 EMPTY_LIBRARY_FILTER 为底，只覆盖关心的维度 */
function filterOf(patch: Partial<LibraryFilter> = {}): LibraryFilter {
  return { ...EMPTY_LIBRARY_FILTER, ...patch }
}

function keep(filter: LibraryFilter, asset: Asset, deps: FilterDeps = makeDeps()): boolean {
  return buildLibraryFilter(filter, deps)(asset)
}

describe('EMPTY_LIBRARY_FILTER', () => {
  it('冻结（含内部数组），空筛选对任何素材都放行', () => {
    assert.equal(Object.isFrozen(EMPTY_LIBRARY_FILTER), true)
    // 只冻外层挡不住 push，数组必须一起冻
    assert.equal(Object.isFrozen(EMPTY_LIBRARY_FILTER.colors), true)
    assert.equal(Object.isFrozen(EMPTY_LIBRARY_FILTER.tags), true)
    const asset = makeAsset({ id: 'a', meta: { folder: 'A/B' } })
    assert.equal(keep(EMPTY_LIBRARY_FILTER, asset), true)
  })
})

describe('颜色：OR 语义（不受 matchAllTags 影响）', () => {
  const red = makeAsset({ id: 'red', meta: { colors: ['#ff0000'] } })
  const green = makeAsset({ id: 'green', meta: { colors: ['#22c55e'] } })
  const colorless = makeAsset({ id: 'none', meta: null })

  it("colors: ['red','blue'] 命中 red，不命中 green / 无色素材", () => {
    const filter = filterOf({ colors: ['red', 'blue'] })
    assert.equal(keep(filter, red), true)
    assert.equal(keep(filter, green), false)
    assert.equal(keep(filter, colorless), false)
  })

  it('colors 与 matchAllTags 互不影响：标签 AND、颜色仍 OR', () => {
    const bothTags = makeAsset({ id: 'both', meta: { colors: ['#3b82f6'] } })
    const oneTag = makeAsset({ id: 'one', meta: { colors: ['#3b82f6'] } })
    const wrongColor = makeAsset({ id: 'wc', meta: { colors: ['#22c55e'] } })
    const deps = makeDeps({ tags: { both: ['雨', '夜晚'], one: ['雨'], wc: ['雨', '夜晚'] } })

    const andFilter = filterOf({ tags: ['雨', '夜晚'], matchAllTags: true, colors: ['blue'] })
    assert.equal(keep(andFilter, bothTags, deps), true)
    assert.equal(keep(andFilter, oneTag, deps), false) // 标签 AND 生效
    assert.equal(keep(andFilter, wrongColor, deps), false) // 颜色 OR 生效且不参与 AND

    // 把 matchAllTags 关掉，标签变 OR，颜色维度行为不变
    const orFilter = filterOf({ tags: ['雨', '夜晚'], matchAllTags: false, colors: ['blue'] })
    assert.equal(keep(orFilter, oneTag, deps), true)
    assert.equal(keep(orFilter, wrongColor, deps), false)
  })

  it('多数值颜色（一条素材多个主色）命中任一即通过', () => {
    const multi = makeAsset({ id: 'm', meta: { colors: ['#ff0000', '#22c55e'] } })
    assert.equal(keep(filterOf({ colors: ['green'] }), multi), true)
    assert.equal(keep(filterOf({ colors: ['purple'] }), multi), false)
  })
})

describe('评分：0 是合法档位（未评分），不能当成没选', () => {
  const unrated = makeAsset({ id: 'u', meta: {} })
  const five = makeAsset({ id: 'f', meta: { star: 5 } })
  const three = makeAsset({ id: 't', meta: { star: 3 } })

  it('ratings: [0] 只命中未评分', () => {
    const filter = filterOf({ ratings: [0] })
    assert.equal(keep(filter, unrated), true)
    assert.equal(keep(filter, five), false)
    assert.equal(keep(filter, three), false)
  })

  it('ratings: [5] 只命中 5 星', () => {
    const filter = filterOf({ ratings: [5] })
    assert.equal(keep(filter, five), true)
    assert.equal(keep(filter, unrated), false)
  })

  it('ratings: [0,5] 两档都中（OR），中间档不中', () => {
    const filter = filterOf({ ratings: [0, 5] })
    assert.equal(keep(filter, unrated), true)
    assert.equal(keep(filter, five), true)
    assert.equal(keep(filter, three), false)
  })
})

describe('格式：小写比较，meta.format 大小写混写也要命中', () => {
  const declared = makeAsset({ id: 'd', meta: { format: 'WAV' } })
  const fromPath = makeAsset({ id: 'p', path: 'D:/lib/x.MP3' })
  const noExt = makeAsset({ id: 'n', path: 'D:/lib/x' })

  it("formats: ['wav'] 只命中 wav（meta.format='WAV' 也算）", () => {
    const filter = filterOf({ formats: ['wav'] })
    assert.equal(keep(filter, declared), true)
    assert.equal(keep(filter, fromPath), false)
    assert.equal(keep(filter, noExt), false)
  })

  it('选择项写成大写 / 带点也能命中（输入侧再兜一次底）', () => {
    assert.equal(keep(filterOf({ formats: ['.WAV'] }), declared), true)
    assert.equal(keep(filterOf({ formats: ['MP3'] }), fromPath), true)
  })

  it('多格式是 OR', () => {
    const filter = filterOf({ formats: ['wav', 'mp3'] })
    assert.equal(keep(filter, declared), true)
    assert.equal(keep(filter, fromPath), true)
    assert.equal(keep(filter, noExt), false)
  })
})

describe('视角 quick：互斥、与搜索叠加', () => {
  const inFolder = makeAsset({ id: 'in', meta: { folder: 'A/B' } })
  const loose = makeAsset({ id: 'loose', meta: null })

  it('uncategorized 命中 assetFolders 为空的素材', () => {
    const filter = filterOf({ quick: 'uncategorized' })
    assert.equal(keep(filter, loose), true)
    assert.equal(keep(filter, inFolder), false)
  })

  it('untagged 不把 ucs: 系统标签当用户标签', () => {
    const onlySystem = makeAsset({ id: 'sys' })
    const withUserTag = makeAsset({ id: 'user' })
    const deps = makeDeps({
      tags: {
        sys: ['ucs:AIRBlow', 'ucs:DOORHdwr'],
        user: ['ucs:AIRBlow', '雨'],
      },
    })
    const filter = filterOf({ quick: 'untagged' })
    assert.equal(keep(filter, onlySystem, deps), true)
    assert.equal(keep(filter, withUserTag, deps), false)
  })

  it('uncategorized 与搜索叠加：只在未分类里搜', () => {
    const filter = filterOf({ quick: 'uncategorized' })
    const deps = makeDeps({ hitIds: new Set(['in', 'loose']) })
    assert.equal(keep(filter, loose, deps), true)
    // 命中但没有归属 → 仍然过；有归属 → 被 quick 挡掉，即使搜索命中
    assert.equal(keep(filter, inFolder, deps), false)
    assert.equal(keep(filter, loose, makeDeps({ hitIds: new Set() })), false)
  })

  it('recent 只留有用过记录的素材，未来时间（超容差）不算', () => {
    const used = makeAsset({ id: 'used', meta: { lastUsedAt: '2025-05-31T12:00:00.000Z' } })
    const never = makeAsset({ id: 'never', meta: {} })
    const fromFuture = makeAsset({ id: 'f', meta: { lastUsedAt: '2026-01-01T00:00:00.000Z' } })
    const broken = makeAsset({ id: 'b', meta: { lastUsedAt: 'not-a-date' } })
    const filter = filterOf({ quick: 'recent' })
    assert.equal(keep(filter, used), true)
    assert.equal(keep(filter, never), false)
    assert.equal(keep(filter, fromFuture), false)
    assert.equal(keep(filter, broken), false)
  })

  it('byLastUsedDesc 时间倒序，无记录的排最后', () => {
    const older = makeAsset({ id: 'older', meta: { lastUsedAt: '2025-05-01T00:00:00.000Z' } })
    const newer = makeAsset({ id: 'newer', meta: { lastUsedAt: '2025-05-31T00:00:00.000Z' } })
    const none = makeAsset({ id: 'none', meta: {} })
    const sorted = [none, older, newer].sort(byLastUsedDesc)
    assert.deepEqual(sorted.map((asset) => asset.id), ['newer', 'older', 'none'])
  })
})

describe('目录：搜索态豁免只作用于 folder', () => {
  const asset = makeAsset({ id: 'a', meta: { folder: '影视音效/打击乐' } })

  it('非搜索态：目录不匹配就不留', () => {
    assert.equal(keep(filterOf({ folder: '影视音效' }), asset), true)
    assert.equal(keep(filterOf({ folder: '环境声' }), asset), false)
  })

  it('搜索态（有 hitIds）：目录被豁免，素材仍然出来', () => {
    const deps = makeDeps({ hitIds: new Set(['a']) })
    assert.equal(keep(filterOf({ folder: '环境声' }), asset, deps), true)
  })

  it('搜索态（布尔表达式，无 hitIds 但 searching 显式传 true）同样豁免目录', () => {
    const deps = makeDeps({ hitIds: null, searching: true })
    assert.equal(keep(filterOf({ folder: '环境声' }), asset, deps), true)
  })
})

describe('其它维度', () => {
  it('UCS 多选是 OR，且空串是「未分类」虚拟键', () => {
    const air = makeAsset({ id: 'air', ucsCatId: 'AIRBlow' })
    const none = makeAsset({ id: 'none' })
    const filter = filterOf({ ucs: ['AIRBlow', ''] })
    assert.equal(keep(filter, air), true)
    assert.equal(keep(filter, none), true)
    assert.equal(keep(filterOf({ ucs: ['DOORHdwr'] }), air), false)
  })

  it('favoritesOnly 只留收藏', () => {
    const a = makeAsset({ id: 'a' })
    const b = makeAsset({ id: 'b' })
    const deps = makeDeps({ favorites: ['a'] })
    assert.equal(keep(filterOf({ favoritesOnly: true }), a, deps), true)
    assert.equal(keep(filterOf({ favoritesOnly: true }), b, deps), false)
  })

  it('不同维度之间是 AND', () => {
    const asset = makeAsset({ id: 'a', meta: { colors: ['#ff0000'], star: 5, format: 'wav' } })
    assert.equal(keep(filterOf({ colors: ['red'], ratings: [5], formats: ['wav'] }), asset), true)
    assert.equal(keep(filterOf({ colors: ['red'], ratings: [3] }), asset), false)
  })
})

describe('filterResetKey', () => {
  const extra = { view: 'grid', columns: 4, randomSeed: 7 }

  it('同内容不同数组顺序 → 同一串（顺序变化不该让列表跳回顶部）', () => {
    const a = filterResetKey(filterOf({ colors: ['red', 'blue'], tags: ['x', 'y'] }), extra)
    const b = filterResetKey(filterOf({ colors: ['blue', 'red'], tags: ['y', 'x'] }), extra)
    assert.equal(a, b)
  })

  it('改动任一维度 → 不同串', () => {
    const base = filterResetKey(filterOf({}), extra)
    assert.notEqual(filterResetKey(filterOf({ quick: 'uncategorized' }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ folder: 'A' }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ colors: ['red'] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ shapes: ['circle'] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ ratings: [0] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ formats: ['wav'] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ tags: ['x'] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ matchAllTags: true }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ ucs: ['AIRBlow'] }), extra), base)
    assert.notEqual(filterResetKey(filterOf({ favoritesOnly: true }), extra), base)
    // extra 也要参与
    assert.notEqual(filterResetKey(filterOf({}), { ...extra, columns: 5 }), base)
    assert.notEqual(filterResetKey(filterOf({}), { ...extra, randomSeed: 8 }), base)
    assert.notEqual(filterResetKey(filterOf({}), { ...extra, view: 'list' }), base)
  })

  it('内容相同但数组顺序不同、且元素是数字（评分）也同串', () => {
    assert.equal(
      filterResetKey(filterOf({ ratings: [5, 0] }), extra),
      filterResetKey(filterOf({ ratings: [0, 5] }), extra),
    )
  })
})

describe('shuffleBySeed', () => {
  const list = Array.from({ length: 20 }, (_, index) => index)

  it('同 seed 同结果', () => {
    assert.deepEqual(shuffleBySeed(list, 42), shuffleBySeed(list, 42))
  })

  it('不同 seed 结果不同（20 个元素下几乎必然不同）', () => {
    assert.notDeepEqual(shuffleBySeed(list, 42), shuffleBySeed(list, 43))
  })

  it('不修改入参，且是同一个多重集合（不丢不重）', () => {
    const input = [...list]
    const output = shuffleBySeed(input, 7)
    assert.deepEqual(input, list)
    assert.notEqual(output, input)
    assert.deepEqual([...output].sort((a, b) => a - b), list)
  })

  it('seed 为 0 也给出确定结果（不退化成正序）', () => {
    const once = shuffleBySeed(list, 0)
    assert.deepEqual(once, shuffleBySeed(list, 0))
    assert.notDeepEqual(once, list)
  })
})
