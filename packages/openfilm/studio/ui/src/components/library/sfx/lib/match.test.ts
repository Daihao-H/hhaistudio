import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { SfxPage } from './api.ts'
import { buildMatchQuery, compareFuse, fuseScore, rankFallback, toCandidates, type SfxRange } from './match.ts'

/** 固定 sec 由 dMs 量化；这里只关心 hitTitles/dMs，其余字段给合法占位。 */
function range(hitTitles: string[], dMs = 2300): SfxRange {
  return { startMs: 0, endMs: dMs, dMs, fromLane: 0, toLane: 0, hitIds: [], hitTitles, anchor: { clientX: 0, clientY: 0 } }
}

describe('buildMatchQuery', () => {
  it('命中标题去重后用空格连接，sec = dMs/1000', () => {
    const got = buildMatchQuery(range(['门', '推', '门']))
    assert.deepEqual(got, { q: '门 推', sec: 2.3 })
  })

  it('空选区 → q 为空，sec 仍由 dMs 给出', () => {
    assert.deepEqual(buildMatchQuery(range([])), { q: '', sec: 2.3 })
  })

  it('单个标题截断 24 字符且总数不超过 8', () => {
    const titles = Array.from({ length: 10 }, (_, i) => `t${i}-${'x'.repeat(30)}`)
    const { q } = buildMatchQuery(range(titles))
    const words = q.split(' ')
    assert.equal(words.length, 8)
    assert.ok(words.every((w) => w.length === 24))
  })

  it('超长选区（>3600s）sec 钳到 3600，不再产生服务端 400 路径', () => {
    assert.equal(buildMatchQuery(range(['门'], 3_601_000)).sec, 3600)
    assert.equal(buildMatchQuery(range(['门'], 3_600_000)).sec, 3600)
  })

  it('dMs 非法（≤0）拦为 0：服务端 dur=0 走边界公式而非 400', () => {
    const got = buildMatchQuery(range(['门'], 0))
    assert.equal(got.sec, 0)
    assert.equal(got.q, '门')
  })
})

describe('fuseScore', () => {
  it('权重严格为 0.55 / 0.20 / 0.25（冻结公式）', () => {
    assert.ok(Math.abs(fuseScore(1, 0, 0) - 0.55) < 1e-12)
    assert.ok(Math.abs(fuseScore(0, 1, 0) - 0.20) < 1e-12)
    assert.ok(Math.abs(fuseScore(0, 0, 1) - 0.25) < 1e-12)
  })

  it('证明非恒真：kw/sem 相同时 dur 大者分高（时长主导 0.55 为最大单项）', () => {
    const hi = fuseScore(0.9, 0.3, 0.2)
    const mid = fuseScore(0.6, 0.3, 0.2)
    const lo = fuseScore(0.3, 0.3, 0.2)
    assert.ok(hi > mid && mid > lo, `${lo} < ${mid} < ${hi} 应成立`)
  })

  it('三组 (dur,kw,sem) 按融合分排序：时长优势压过次级项', () => {
    // A 时长最高但 kw/sem 最低仍排第一，说明语义 0.25 未压过时长 0.55
    const a = fuseScore(0.8, 0.2, 0.2)
    const b = fuseScore(0.6, 0.3, 0.3)
    const c = fuseScore(0.4, 0.4, 0.4)
    assert.ok(a > b && b > c, `${c} < ${b} < ${a} 应成立`)
  })
})

describe('compareFuse', () => {
  it('同分依次按 时长差↑ → sem↓ → id↑ 裁决', () => {
    const mk = (id: string, durationDiff: number, sem: number) => ({ score: 0.5, durationDiff, sem, id })
    const got = [mk('z', 0.8, 0.5), mk('z', 0.2, 0.5), mk('z', 0.2, 0.9), mk('a', 0.2, 0.9)].sort(compareFuse)
    assert.deepEqual(got.map((x) => x.id), ['a', 'z', 'z', 'z'])
    assert.deepEqual(got.map((x) => x.sem), [0.9, 0.9, 0.5, 0.5])
    assert.deepEqual(got.map((x) => x.durationDiff), [0.2, 0.2, 0.2, 0.8])
  })

  it('分数不同则分数降序优先', () => {
    const mk = (score: number, durationDiff: number) => ({ score, durationDiff, sem: 0, id: 'x' })
    assert.equal(compareFuse(mk(0.7, 0.9), mk(0.5, 0.1)) < 0, true)
  })
})

describe('rankFallback', () => {
  it('降级公式为 0.70*dur + 0.30*kw', () => {
    assert.ok(Math.abs(rankFallback(1, 0) - 0.70) < 1e-12)
    assert.ok(Math.abs(rankFallback(0, 1) - 0.30) < 1e-12)
  })
})

describe('toCandidates', () => {
  it('取服务端 match 字段；无 match 时按时长差兜底', () => {
    const page = {
      version: 1, roots: [], total: 2,
      items: [
        { id: 'a', name: 'a.wav', path: '/a.wav', folder: '', kind: 'audio', duration: 1.2, size: 1, tags: [], ext: 'wav',
          match: { score: 0.9, durationDiff: 0.2, matchSource: 'semantic', semanticScore: 0.6 } },
        { id: 'b', name: 'b.wav', path: '/b.wav', folder: '', kind: 'audio', duration: 3.0, size: 1, tags: [], ext: 'wav' },
      ],
    } as SfxPage
    const got = toCandidates(page, 1.0)
    assert.deepEqual(got.map((c) => c.rank), [0, 1])
    assert.equal(got[0].matchSource, 'semantic')
    assert.equal(got[0].semanticScore, 0.6)
    assert.equal(got[0].durationDiff, 0.2)
    assert.equal(got[1].matchSource, 'keyword')
    assert.equal(got[1].semanticScore, null)
    assert.ok(Math.abs(got[1].durationDiff - 2.0) < 1e-12)
  })
})
