/**
 * 新增排序（最近用过 / 响度）的单测。
 *
 * 与 `libraryOrder.test.ts` 分开写，避免与并行会话在同一文件上的改动互相覆盖。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset } from './types.ts'
import { orderLibraryAssets } from './libraryOrder.ts'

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

const noDuration = (): number => 0

describe('最近用过排序（lastUsed）', () => {
  it('时间倒序：最近用过的排最前', () => {
    const assets = [
      makeAsset({ id: 'old', meta: { lastUsedAt: '2024-01-01T00:00:00.000Z' } }),
      makeAsset({ id: 'new', meta: { lastUsedAt: '2025-05-01T00:00:00.000Z' } }),
      makeAsset({ id: 'mid', meta: { lastUsedAt: '2024-09-01T00:00:00.000Z' } }),
    ]
    const sorted = orderLibraryAssets(assets, 'lastUsed', [], noDuration)
    assert.deepEqual(sorted.map((one) => one.id), ['new', 'mid', 'old'])
  })

  it('没有使用记录的排最后', () => {
    const assets = [
      makeAsset({ id: 'none' }),
      makeAsset({ id: 'used', meta: { lastUsedAt: '2024-01-01T00:00:00.000Z' } }),
    ]
    const sorted = orderLibraryAssets(assets, 'lastUsed', [], noDuration)
    assert.deepEqual(sorted.map((one) => one.id), ['used', 'none'])
  })

  it('时间一样时按名称稳定收尾（可复现）', () => {
    const at = '2024-01-01T00:00:00.000Z'
    const assets = [
      makeAsset({ id: 'b', meta: { lastUsedAt: at } }),
      makeAsset({ id: 'a', meta: { lastUsedAt: at } }),
    ]
    const sorted = orderLibraryAssets(assets, 'lastUsed', [], noDuration)
    assert.deepEqual(sorted.map((one) => one.id), ['a', 'b'])
  })

  it('坏时间戳按「没用过」处理，不排最前', () => {
    const assets = [
      makeAsset({ id: 'broken', meta: { lastUsedAt: 'not a date' } }),
      makeAsset({ id: 'good', meta: { lastUsedAt: '2020-01-01T00:00:00.000Z' } }),
    ]
    const sorted = orderLibraryAssets(assets, 'lastUsed', [], noDuration)
    assert.deepEqual(sorted.map((one) => one.id), ['good', 'broken'])
  })
})

describe('响度排序（loudness）', () => {
  const rmsOf = (value: number) => () => value

  it('RMS 从大到小', () => {
    const assets = [makeAsset({ id: 'a' }), makeAsset({ id: 'b' }), makeAsset({ id: 'c' })]
    const levels: Record<string, number> = { a: 0.1, b: 0.9, c: 0.5 }
    const sorted = orderLibraryAssets(assets, 'loudness', [], noDuration, undefined, (one) => levels[one.id])
    assert.deepEqual(sorted.map((one) => one.id), ['b', 'c', 'a'])
  })

  it('RMS 一样时按名称稳定收尾', () => {
    const assets = [makeAsset({ id: 'b' }), makeAsset({ id: 'a' })]
    const sorted = orderLibraryAssets(assets, 'loudness', [], noDuration, undefined, rmsOf(0.5))
    assert.deepEqual(sorted.map((one) => one.id), ['a', 'b'])
  })

  it('没给 rmsOf 时退化为按名称（不是「点了没反应」）', () => {
    const assets = [makeAsset({ id: 'b' }), makeAsset({ id: 'a' })]
    const sorted = orderLibraryAssets(assets, 'loudness', [], noDuration)
    assert.deepEqual(sorted.map((one) => one.id), ['a', 'b'])
  })

  it('置顶项仍然排在最前（置顶优先于排序）', () => {
    const assets = [makeAsset({ id: 'a' }), makeAsset({ id: 'b' })]
    const sorted = orderLibraryAssets(assets, 'loudness', ['D:/lib/b.wav'], noDuration, undefined, rmsOf(0.5))
    assert.equal(sorted[0].id, 'b')
  })
})
