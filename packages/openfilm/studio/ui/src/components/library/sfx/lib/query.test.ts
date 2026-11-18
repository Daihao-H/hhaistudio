import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildQuery, matchesMetadata, parseQuery, tokenizeQuery } from './query.ts'
import { EMPTY_FILTER, type QueryContext } from './query.ts'
import type { Asset, AssetAnalysis } from './types.ts'

/**
 * 检索表达式与元数据筛选的单测。
 *
 * 为什么测这里：这套表达式是素材库 6 万条逐条跑的（见面板的筛选），
 * 一旦隐式 AND 或优先级判定回归，用户会看到「明明写了 NOT 却还出现在结果里」
 * 这类很难归因的问题。
 */

function asset(name: string, path: string, meta: Record<string, unknown> | null = null): Asset {
  return {
    id: `ast_${name}`,
    name,
    path,
    kind: 'audio',
    duration: 1,
    meta,
    createdAt: '2026-01-01T00:00:00Z',
  }
}

function context(assetItem: Asset, tags: string[] = [], analysis?: AssetAnalysis): QueryContext {
  return { asset: assetItem, tags, analysis }
}

describe('tokenizeQuery', () => {
  it('空格分隔的两个词之间自动补 AND', () => {
    // 这是最容易回归的地方：用户习惯写「转场 重击」而不是「转场 AND 重击」
    const tokens = tokenizeQuery('转场 重击')
    assert.equal(tokens?.filter((t) => t.kind === 'and').length, 1)
    assert.equal(tokens?.filter((t) => t.kind === 'term').length, 2)
  })

  it('识别中英文操作符', () => {
    assert.equal(tokenizeQuery('a AND b')?.some((t) => t.kind === 'and'), true)
    assert.equal(tokenizeQuery('a 且 b')?.some((t) => t.kind === 'and'), true)
    assert.equal(tokenizeQuery('a OR b')?.some((t) => t.kind === 'or'), true)
    assert.equal(tokenizeQuery('a 或 b')?.some((t) => t.kind === 'or'), true)
    assert.equal(tokenizeQuery('NOT a')?.[0].kind, 'not')
    assert.equal(tokenizeQuery('a 不含 b')?.some((t) => t.kind === 'not'), true)
  })

  it('括号保留为独立 token', () => {
    const tokens = tokenizeQuery('(a OR b)')
    assert.equal(tokens?.[0].kind, 'open')
    assert.equal(tokens?.[tokens.length - 1].kind, 'close')
  })

  it('引号内的空格不切分', () => {
    const tokens = tokenizeQuery('"big hit"')
    assert.equal(tokens?.filter((t) => t.kind === 'term').length, 1)
  })

  it('引号未闭合时判定为非法', () => {
    assert.equal(tokenizeQuery('"未闭合'), null)
  })
})

describe('parseQuery', () => {
  it('括号不匹配时返回 null', () => {
    assert.equal(parseQuery('(a OR b'), null)
    assert.equal(parseQuery('a OR b)'), null)
  })

  it('末尾多余操作符时返回 null', () => {
    assert.equal(parseQuery('a AND'), null)
    assert.equal(parseQuery('NOT'), null)
  })

  it('OR 优先级低于 AND：a OR b AND c 等价于 a OR (b AND c)', () => {
    // 只验证能被解析且结构不是把 OR 当最外层右结合的错误树
    const node = parseQuery('a OR b AND c')
    assert.notEqual(node, null)
    assert.equal(node?.kind, 'or')
  })

  it('括号可改变优先级', () => {
    const node = parseQuery('(a OR b) AND c')
    assert.equal(node?.kind, 'and')
  })
})

describe('buildQuery', () => {
  it('空表达式合法且不筛选', () => {
    const result = buildQuery('   ')
    assert.equal(result.valid, true)
    assert.equal(result.matches(context(asset('x.wav', '/x'))), true)
  })

  it('非法表达式 valid=false 且不筛选（不让整个库消失）', () => {
    const result = buildQuery('(未闭合')
    assert.equal(result.valid, false)
    assert.equal(result.matches(context(asset('x.wav', '/x'))), true)
  })

  it('命中素材名 / 路径 / 标签任一即匹配', () => {
    const whoosh = asset('whoosh_soft.wav', '/sfx/transition/whoosh_soft.wav')
    assert.equal(buildQuery('whoosh').matches(context(whoosh)), true)
    assert.equal(buildQuery('transition').matches(context(whoosh)), true) // 路径命中
    assert.equal(buildQuery('转场').matches(context(whoosh, ['转场'])), true) // 标签命中
  })

  it('目录名也算命中（导入后目录名不再写进 tags，必须靠 meta.folders 搜到）', () => {
    const assetInFolder = asset('foo.wav', '/lib/foo.wav', { folders: ['爆炸音效'] })
    assert.equal(buildQuery('爆炸').matches(context(assetInFolder)), true)
    // 嵌套目录：按完整路径拼接，父级与子级名都能命中
    const nested = asset('bar.wav', '/lib/bar.wav', { folders: ['配乐音效/转场'] })
    assert.equal(buildQuery('配乐').matches(context(nested)), true)
    assert.equal(buildQuery('转场').matches(context(nested)), true)
    // 单值老字段 meta.folder 同样生效（与 assetFolders 同规则）
    const legacy = asset('baz.wav', '/lib/baz.wav', { folder: '环境声/雨' })
    assert.equal(buildQuery('雨').matches(context(legacy)), true)
    // 布尔语法路径也走同一套：AND / NOT 组合按目录名判断
    assert.equal(buildQuery('foo AND 爆炸').matches(context(assetInFolder)), true)
    assert.equal(buildQuery('foo NOT 爆炸').matches(context(assetInFolder)), false)
  })

  it('无目录数据的素材不会因为目录分支误命中', () => {
    assert.equal(buildQuery('爆炸').matches(context(asset('foo.wav', '/lib/foo.wav'))), false)
    assert.equal(buildQuery('爆炸').matches(context(asset('foo.wav', '/lib/foo.wav', {}))), false)
    // 不变量：meta.folders 是空数组时不回退 meta.folder（与导入侧目录文本一致）
    const conflict = asset('q.wav', '/lib/q.wav', { folders: [], folder: '爆炸音效' })
    assert.equal(buildQuery('爆炸').matches(context(conflict)), false)
  })

  it('大小写不敏感', () => {
    assert.equal(buildQuery('WHOOSH').matches(context(asset('whoosh.wav', '/a'))), true)
  })

  it('NOT 排除命中项', () => {
    const hit = context(asset('impact_hit.wav', '/sfx/impact_hit.wav'))
    assert.equal(buildQuery('impact').matches(hit), true)
    assert.equal(buildQuery('impact NOT hit').matches(hit), false)
  })

  it('AND 要求同时命中', () => {
    const hit = context(asset('impact_hit.wav', '/sfx/impact_hit.wav'))
    assert.equal(buildQuery('impact AND whoosh').matches(hit), false)
    assert.equal(buildQuery('impact AND hit').matches(hit), true)
  })

  it('OR 命中任一', () => {
    const hit = context(asset('impact_hit.wav', '/sfx/impact_hit.wav'))
    assert.equal(buildQuery('whoosh OR impact').matches(hit), true)
  })
})

describe('matchesMetadata', () => {
  const analysis: AssetAnalysis = {
    assetId: 'ast_1',
    duration: 2.5,
    sampleRate: 48000,
    channels: 2,
    peaks: [],
    rms: 0.3,
    peakOffset: 0.5,
    analyzedAt: '2026-01-01T00:00:00Z',
  }

  it('时长区间筛选', () => {
    const item = asset('a.wav', '/a')
    assert.equal(matchesMetadata({ ...EMPTY_FILTER, minDuration: 2 }, item, analysis), true)
    assert.equal(matchesMetadata({ ...EMPTY_FILTER, minDuration: 3 }, item, analysis), false)
    assert.equal(matchesMetadata({ ...EMPTY_FILTER, maxDuration: 2 }, item, analysis), false)
  })

  it('analyzedOnly 排除未解析素材', () => {
    const item = asset('a.wav', '/a')
    assert.equal(matchesMetadata({ ...EMPTY_FILTER, analyzedOnly: true }, item, analysis), true)
    assert.equal(matchesMetadata({ ...EMPTY_FILTER, analyzedOnly: true }, item, undefined), false)
  })

  it('未解析素材在要求采样率时应被排除（不能假装通过）', () => {
    const item = asset('a.wav', '/a')
    assert.equal(
      matchesMetadata({ ...EMPTY_FILTER, sampleRate: 48000 }, item, undefined),
      false,
    )
  })

  it('未设置筛选条件时全部通过', () => {
    const item = asset('a.wav', '/a')
    assert.equal(matchesMetadata(EMPTY_FILTER, item, undefined), true)
  })
})
