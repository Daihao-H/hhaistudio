import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset } from './types.ts'
import { orderLibraryAssets, sizeOf, sortKeyHasData, starOf } from './libraryOrder.ts'

/** 构造最小可用的 Asset 对象，其余字段按需覆盖 */
function makeAsset(partial: Partial<Asset> & Pick<Asset, 'id' | 'name' | 'path'>): Asset {
  return {
    kind: 'audio',
    duration: 0,
    meta: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    ...partial,
  } as Asset
}

const assets: Asset[] = [
  makeAsset({ id: 'a', name: 'Zeta', path: '/lib/z.mp3', createdAt: '2024-01-01T00:00:00.000Z' }),
  makeAsset({ id: 'b', name: 'alpha', path: '/lib/a.mp3', createdAt: '2024-02-01T00:00:00.000Z' }),
  makeAsset({ id: 'c', name: 'mid', path: '/lib/m.mp3', createdAt: '2024-03-01T00:00:00.000Z' }),
]

describe('orderLibraryAssets', () => {
  it('默认 / createdAt：按导入时间倒序（新在前）', () => {
    const out = orderLibraryAssets(assets, 'createdAt', [], () => 0)
    assert.deepEqual(out.map((a) => a.id), ['c', 'b', 'a'])
  })

  it('按名称升序（localeCompare）', () => {
    const out = orderLibraryAssets(assets, 'name', [], () => 0)
    assert.deepEqual(out.map((a) => a.id), ['b', 'c', 'a']) // alpha, mid, Zeta
  })

  it('按时长倒序，且仅在 duration 排序时读取 analyses', () => {
    const durationOf = (a: Asset) => (a.id === 'a' ? 30 : a.id === 'b' ? 10 : 20)
    const out = orderLibraryAssets(assets, 'duration', [], durationOf)
    assert.deepEqual(out.map((a) => a.id), ['a', 'c', 'b']) // 30, 20, 10
  })

  it('置顶路径优先于主排序', () => {
    // 即使按名称升序，被置顶的 Zeta 也要排到最前
    const out = orderLibraryAssets(assets, 'name', ['/lib/z.mp3'], () => 0)
    assert.equal(out[0].id, 'a')
    // 其余项仍保持名称升序
    assert.deepEqual(out.map((x) => x.id), ['a', 'b', 'c'])
  })

  it('多处置顶项按置顶列表顺序排', () => {
    const out = orderLibraryAssets(assets, 'createdAt', ['/lib/a.mp3', '/lib/m.mp3'], () => 0)
    assert.deepEqual(out.map((x) => x.id), ['b', 'c', 'a'])
  })

  it('主排序键相等时保持输入顺序（稳定排序）', () => {
    const same = assets.map((a) => ({ ...a, createdAt: '2024-01-01T00:00:00.000Z' }))
    const out = orderLibraryAssets(same, 'createdAt', [], () => 0)
    // 全等 createdAt，应按原数组顺序：a, b, c
    assert.deepEqual(out.map((x) => x.id), ['a', 'b', 'c'])
  })

  it('空列表不报错', () => {
    assert.deepEqual(orderLibraryAssets([], 'name', [], () => 0), [])
  })
})

describe('starOf / sizeOf（字段缺失容忍）', () => {
  it('star 从 meta 取，非数字 / 缺失按 0', () => {
    assert.equal(starOf(makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 3 } })), 3)
    assert.equal(starOf(makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 'x' } })), 0)
    assert.equal(starOf(makeAsset({ id: 'a', name: 'A', path: '/a', meta: null })), 0)
    assert.equal(starOf(makeAsset({ id: 'a', name: 'A', path: '/a', meta: {} })), 0)
  })

  it('size 从顶层字段取，缺失 / 非数字按 0', () => {
    assert.equal(sizeOf(makeAsset({ id: 'a', name: 'A', path: '/a', size: 1024 })), 1024)
    assert.equal(sizeOf(makeAsset({ id: 'a', name: 'A', path: '/a' })), 0)
    // @ts-expect-error 故意传非数字，验证运行时容忍
    assert.equal(sizeOf(makeAsset({ id: 'a', name: 'A', path: '/a', size: 'big' })), 0)
  })
})

describe('按体积排序（size）', () => {
  const sized: Asset[] = [
    makeAsset({ id: 's', name: 'small', path: '/s', size: 100 }),
    makeAsset({ id: 'l', name: 'large', path: '/l', size: 9000 }),
    makeAsset({ id: 'm', name: 'mid', path: '/m', size: 500 }),
  ]

  it('体积降序', () => {
    const out = orderLibraryAssets(sized, 'size', [], () => 0)
    assert.deepEqual(out.map((x) => x.id), ['l', 'm', 's'])
  })

  it('同体积按名称稳定收尾', () => {
    const same = [
      makeAsset({ id: 'b', name: 'B', path: '/b', size: 100 }),
      makeAsset({ id: 'a', name: 'A', path: '/a', size: 100 }),
    ]
    assert.deepEqual(orderLibraryAssets(same, 'size', [], () => 0).map((x) => x.id), ['a', 'b'])
  })

  it('缺失 size 的条目按 0 排最后', () => {
    const mixed = [
      makeAsset({ id: 'x', name: 'X', path: '/x', size: 50 }),
      makeAsset({ id: 'y', name: 'Y', path: '/y' }),
    ]
    assert.deepEqual(orderLibraryAssets(mixed, 'size', [], () => 0).map((x) => x.id), ['x', 'y'])
  })
})

describe('按星级排序（star）', () => {
  it('星级降序；同星级按名称', () => {
    const rated: Asset[] = [
      makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 1 } }),
      makeAsset({ id: 'c', name: 'C', path: '/c', meta: { star: 5 } }),
      makeAsset({ id: 'b', name: 'B', path: '/b', meta: { star: 1 } }),
    ]
    assert.deepEqual(orderLibraryAssets(rated, 'star', [], () => 0).map((x) => x.id), ['c', 'a', 'b'])
  })

  it('全 0 星级时不报错（真实 Eagle 库就是这种情况）', () => {
    const unrated = [
      makeAsset({ id: 'a', name: 'B', path: '/a', meta: { star: 0 } }),
      makeAsset({ id: 'b', name: 'A', path: '/b', meta: { star: 0 } }),
    ]
    assert.deepEqual(orderLibraryAssets(unrated, 'star', [], () => 0).map((x) => x.id), ['b', 'a'])
  })
})

describe('sortKeyHasData（防假功能：没数据的排序键不进下拉）', () => {
  it('全 0 星级 → star 无数据', () => {
    const unrated = [makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 0 } })]
    assert.equal(sortKeyHasData(unrated, 'star'), false)
  })

  it('有非 0 星级 → star 有数据', () => {
    const rated = [makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 2 } })]
    assert.equal(sortKeyHasData(rated, 'star'), true)
  })

  it('全缺失 size → size 无数据', () => {
    const noSize = [makeAsset({ id: 'a', name: 'A', path: '/a' })]
    assert.equal(sortKeyHasData(noSize, 'size'), false)
  })

  it('有 size → size 有数据', () => {
    const withSize = [makeAsset({ id: 'a', name: 'A', path: '/a', size: 1 })]
    assert.equal(sortKeyHasData(withSize, 'size'), true)
  })

  it('name / duration / createdAt 恒有数据', () => {
    const empty: Asset[] = []
    assert.equal(sortKeyHasData(empty, 'name'), true)
    assert.equal(sortKeyHasData(empty, 'duration'), true)
    assert.equal(sortKeyHasData(empty, 'createdAt'), true)
  })
})
