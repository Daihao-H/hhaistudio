import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset } from './types.ts'
import { buildUcsIndex } from './ucs.ts'
import {
  buildAssetMetaGroups,
  formatBytes,
  formatMetaDuration,
  metaNumber,
  metaText,
  assetColors,
  assetFormat,
  assetLastUsedAt,
  assetRating,
  assetShapes,
} from './assetMeta.ts'

function makeAsset(partial: Partial<Asset> & Pick<Asset, 'id' | 'name' | 'path'>): Asset {
  return {
    kind: 'audio',
    duration: 0,
    meta: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    ...partial,
  } as Asset
}

/** catId -> 行的便捷读取 */
function rowOf(groups: ReturnType<typeof buildAssetMetaGroups>, key: string) {
  for (const group of groups) {
    for (const row of group.rows) {
      if (row.key === key) return row
    }
  }
  return undefined
}

const ucsIndex = buildUcsIndex({
  entries: [
    { category: 'DOORS', subcategory: 'HARDWARE', catId: 'DOORHdwr', catShort: 'DOOR' },
    { category: 'AIR', subcategory: '', catId: 'AIRBlow', catShort: 'BLOW' },
  ],
})

describe('formatBytes', () => {
  it('1024 进制，按量级切换单位并保留一位小数', () => {
    assert.equal(formatBytes(0), '0 B')
    assert.equal(formatBytes(512), '512 B')
    assert.equal(formatBytes(1024), '1.0 KB')
    assert.equal(formatBytes(1536), '1.5 KB')
    assert.equal(formatBytes(1024 * 1024), '1.0 MB')
    assert.equal(formatBytes(5 * 1024 * 1024 + 512 * 1024), '5.5 MB')
    assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.0 GB')
  })

  it('非法值返回空串（调用方据此不渲染该行）', () => {
    assert.equal(formatBytes(Number.NaN), '')
    assert.equal(formatBytes(-1), '')
  })
})

describe('formatMetaDuration', () => {
  it('不足 1 分钟给一位小数，超过给 m:ss', () => {
    assert.equal(formatMetaDuration(2.35), '2.4 s')
    assert.equal(formatMetaDuration(59.9), '59.9 s')
    assert.equal(formatMetaDuration(60), '1:00')
    assert.equal(formatMetaDuration(95.4), '1:35')
  })

  it('0 / 负数 / 非数字不渲染', () => {
    assert.equal(formatMetaDuration(0), '')
    assert.equal(formatMetaDuration(-3), '')
    assert.equal(formatMetaDuration(Number.NaN), '')
  })
})

describe('meta 取值', () => {
  it('文本：空白与非字符串都当没值，数字也要能读', () => {
    const meta = { a: '  x  ', b: '   ', c: 3, d: null }
    assert.equal(metaText(meta, 'a'), 'x')
    assert.equal(metaText(meta, 'b'), '')
    assert.equal(metaText(meta, 'c'), '3')
    assert.equal(metaText(meta, 'd'), '')
    assert.equal(metaText(null, 'a'), '')
  })

  it('数值：字符串数字可解析，垃圾值返回 null', () => {
    const meta = { a: 120.5, b: '1920', c: 'x', d: null }
    assert.equal(metaNumber(meta, 'a'), 120.5)
    assert.equal(metaNumber(meta, 'b'), 1920)
    assert.equal(metaNumber(meta, 'c'), null)
    assert.equal(metaNumber(meta, 'd'), null)
    assert.equal(metaNumber(undefined, 'a'), null)
  })
})

describe('buildAssetMetaGroups', () => {
  it('什么都没有 -> 空数组（连标题都不渲染）', () => {
    assert.deepEqual(buildAssetMetaGroups(makeAsset({ id: 'a', name: 'A', path: '/a' }), ucsIndex), [])
    // meta 里全是空值也不该留行
    assert.deepEqual(
      buildAssetMetaGroups(
        makeAsset({ id: 'a', name: 'A', path: '/a', meta: { star: 0, annotation: '' } }),
        ucsIndex,
      ),
      [],
    )
  })

  it('BWF / iXML 只渲染有值的键', () => {
    const groups = buildAssetMetaGroups(
      makeAsset({
        id: 'a',
        name: 'A',
        path: '/a',
        meta: { bwfDescription: 'Door creak', ixmlScene: 'SC12', ixmlTake: '3' },
      }),
      ucsIndex,
    )
    assert.deepEqual(groups.map((g) => g.key), ['bwf'])
    assert.deepEqual(groups[0].rows.map((r) => r.label), ['描述', '场次', '条次'])
    assert.equal(rowOf(groups, 'bwfOriginator'), undefined)
  })

  it('编码链标记为长文本，交给限高滚动区渲染', () => {
    const groups = buildAssetMetaGroups(
      makeAsset({ id: 'a', name: 'A', path: '/a', meta: { bwfCodingHistory: 'A=PCM\r\nB=24' } }),
      ucsIndex,
    )
    assert.equal(rowOf(groups, 'bwfCodingHistory')?.long, true)
  })

  it('圈选 TRUE / FALSE 显示成 是 / 否，其它原样', () => {
    const build = (circled: string) =>
      rowOf(
        buildAssetMetaGroups(
          makeAsset({ id: 'a', name: 'A', path: '/a', meta: { ixmlCircled: circled } }),
          ucsIndex,
        ),
        'ixmlCircled',
      )?.value
    assert.equal(build('TRUE'), '是')
    assert.equal(build('FALSE'), '否')
    assert.equal(build('true'), '是')
  })

  it('UCS 有索引时显示人类可读分类，没加载完时降级为 catId', () => {
    const asset = makeAsset({ id: 'a', name: 'A', path: '/a', ucsCatId: 'DOORHdwr' })
    assert.equal(rowOf(buildAssetMetaGroups(asset, ucsIndex), 'ucsCatId')?.value, 'DOORS · HARDWARE')
    assert.equal(rowOf(buildAssetMetaGroups(asset, null), 'ucsCatId')?.value, 'DOORHdwr')
    // 库里没有这个 catId（比如刚改过 UCS 版本）：同样降级原文
    assert.equal(
      rowOf(buildAssetMetaGroups(asset, buildUcsIndex({ entries: [] })), 'ucsCatId')?.value,
      'DOORHdwr',
    )
  })

  it('Eagle / 文件：星级、注释、时长、文件大小都按口径渲染', () => {
    const groups = buildAssetMetaGroups(
      makeAsset({
        id: 'a',
        name: 'A',
        path: '/a',
        duration: 95.4,
        meta: { star: 4, annotation: '开头用' },
        size: 5 * 1024 * 1024 + 512 * 1024,
      }),
      ucsIndex,
    )
    const file = groups.find((g) => g.key === 'file')
    assert.equal(file?.title, 'Eagle / 文件')
    assert.equal(rowOf(groups, 'star')?.value, '★★★★☆')
    assert.equal(rowOf(groups, 'annotation')?.value, '开头用')
    assert.equal(rowOf(groups, 'duration')?.value, '1:35')
    assert.equal(rowOf(groups, 'size')?.value, '5.5 MB')
  })

  it('时长取 asset.duration（秒），不读 meta.duration', () => {
    // 现网库 meta 里没有 duration 键；即使有人塞了毫秒也不能被采信
    const groups = buildAssetMetaGroups(
      makeAsset({
        id: 'a',
        name: 'A',
        path: '/a',
        duration: 2.35,
        meta: { duration: 95400 },
      }),
      ucsIndex,
    )
    assert.equal(rowOf(groups, 'duration')?.value, '2.4 s')
  })

  it('meta 里的 width / height / bpm 不渲染（现网 0 条，对音频无意义）', () => {
    const groups = buildAssetMetaGroups(
      makeAsset({
        id: 'a',
        name: 'A',
        path: '/a',
        meta: { width: 1920, height: 1080, bpm: 120.5 },
      }),
      ucsIndex,
    )
    assert.deepEqual(groups, [])
  })

  it('三块同时有值时顺序为 UCS -> BWF/iXML -> Eagle/文件', () => {
    const groups = buildAssetMetaGroups(
      makeAsset({
        id: 'a',
        name: 'A',
        path: '/a',
        ucsCatId: 'AIRBlow',
        duration: 8,
        meta: { bwfOriginator: 'HAISFX', star: 2 },
        size: 2048,
      }),
      ucsIndex,
    )
    assert.deepEqual(groups.map((g) => g.title), ['UCS', 'BWF / iXML', 'Eagle / 文件'])
    assert.equal(rowOf(groups, 'ucsCatId')?.value, 'AIR')
  })
})

describe('assetFormat', () => {
  it('优先用 meta.format（去点、小写）', () => {
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/x.mp3', meta: { format: 'wav' } })), 'wav')
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/x', meta: { format: '.FLAC' } })), 'flac')
  })

  it('没有 meta.format 时从 path 扩展名推导（小写）', () => {
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/x.WAV' })), 'wav')
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: 'D:\\lib\\x.Mp3' })), 'mp3')
  })

  it('无扩展名 / 隐藏文件 / 非法 meta.format → 空串', () => {
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/x' })), '')
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/.hidden' })), '')
    assert.equal(assetFormat(makeAsset({ id: 'a', name: 'a', path: '' })), '')
    assert.equal(
      assetFormat(makeAsset({ id: 'a', name: 'a', path: '/a/b/x.wav', meta: { format: 7 } })),
      'wav',
    )
  })
})

describe('assetColors / assetShapes', () => {
  it('窄化 string[]：非数组当空，非字符串项与空白项丢弃', () => {
    assert.deepEqual(
      assetColors(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { colors: ['#ff0000', ' #00ff00 ', ''] } })),
      ['#ff0000', '#00ff00'],
    )
    assert.deepEqual(assetColors(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { colors: 'red' } })), [])
    assert.deepEqual(assetColors(makeAsset({ id: 'a', name: 'a', path: '/a' })), [])
    assert.deepEqual(
      assetShapes(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { shapes: ['circle', 1, null] } })),
      ['circle'],
    )
    assert.deepEqual(assetShapes(makeAsset({ id: 'a', name: 'a', path: '/a', meta: null })), [])
  })

  it('同一 Asset 引用重复读取返回同一个数组实例（WeakMap 缓存）', () => {
    const asset = makeAsset({ id: 'a', name: 'a', path: '/a', meta: { colors: ['#ff0000'] } })
    assert.equal(assetColors(asset), assetColors(asset))
  })
})

describe('assetRating', () => {
  it('正常值原样返回（夹到 0-5 的整数）', () => {
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: 3 } })), 3)
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: 4.6 } })), 5)
  })

  it('非法值一律归 0：缺失 / 字符串 / null / NaN', () => {
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a' })), 0)
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: '3' } })), 0)
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: null } })), 0)
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: Number.NaN } })), 0)
  })

  it('超范围数字夹紧到 [0,5]，不归 0（保留强弱排序信息）', () => {
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: 9 } })), 5)
    assert.equal(assetRating(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { star: -1 } })), 0)
  })
})

describe('assetLastUsedAt', () => {
  it('返回 trim 过的字符串；缺失 / 非字符串 → 空串', () => {
    assert.equal(
      assetLastUsedAt(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { lastUsedAt: ' 2024-05-01T00:00:00.000Z ' } })),
      '2024-05-01T00:00:00.000Z',
    )
    assert.equal(assetLastUsedAt(makeAsset({ id: 'a', name: 'a', path: '/a' })), '')
    assert.equal(assetLastUsedAt(makeAsset({ id: 'a', name: 'a', path: '/a', meta: { lastUsedAt: 1714521600000 } })), '')
  })
})
