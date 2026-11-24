import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import type { AssetAnalysis } from './types.ts'
import { createPeaksLoader, peekAnalysis, requestAnalyses, resetPeaksLoader, type PeaksLoader } from './peaksLoader.ts'

/**
 * 波形按需加载器的单测：去重 / 缓存 / 优先级。
 *
 * 为什么测这里：这三条都是"纯逻辑但错了很难发现"的行为 ——
 * 重复请求只是多花一次请求（用户无感），优先级失效则是快速滚动时
 * 波形迟迟不出现（用户明显感知）。而它们都依赖加载器内部状态，
 * 手改代码极易回归。
 *
 * 移植说明：原实现用 vitest 的 `vi.mock` 替换掉 IPC 模块；这里改成
 * 直接给 `createPeaksLoader` 注入一个记请求的批量加载器。
 */

/** 每一批被请求的 id（按批次分组） */
const calls: string[][] = []

function fakeLoad(ids: string[]): Promise<Record<string, AssetAnalysis>> {
  calls.push([...ids])
  const out: Record<string, AssetAnalysis> = {}
  for (const id of ids) {
    out[id] = {
      assetId: id,
      duration: 1,
      sampleRate: 48000,
      channels: 1,
      peaks: [0.5, 1, 0.5],
      rms: 0.3,
      peakOffset: 0.2,
      analyzedAt: '2026-01-01T00:00:00Z',
    }
  }
  return Promise.resolve(out)
}

let loader: PeaksLoader

/** 让 drain 内部的 await 链跑完（每轮一个宏任务，多让几次覆盖多批） */
async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

beforeEach(() => {
  loader = createPeaksLoader({ load: fakeLoad })
  calls.length = 0
})

describe('去重', () => {
  it('同一批重复的 id 只请求一次', async () => {
    await loader.request(['a', 'a', 'b'])
    await flush()
    const requested = calls.flat()
    assert.equal(requested.filter((id) => id === 'a').length, 1)
    assert.ok(requested.includes('b'))
  })

  it('已缓存的 id 不再发请求', async () => {
    await loader.request(['a'])
    await flush()
    assert.equal(calls.length, 1)

    await loader.request(['a'])
    await flush()
    assert.equal(calls.length, 1)
    assert.notEqual(loader.peek('a'), null)
  })

  it('飞行中的 id 被 prioritize 命中时不应重复入队', async () => {
    // 场景：虚拟列表刚请求了 a，滚动时又把 a 标为高优先级。
    // a 此刻已出队、正在等这一批返回 —— 正确行为是忽略（它马上就回来了），
    // 重复入队会导致同一条素材被拉两次。
    void loader.request(['a'])
    // drain 已经同步执行到 await load(...)，此时 a 在飞行中
    loader.prioritize(['a'])
    await flush()
    assert.equal(calls.flat().filter((id) => id === 'a').length, 1)
  })
})

describe('缓存', () => {
  it('request 等到这一条真正回来才 resolve，行才能立刻画上波形', async () => {
    let finish: (value: Record<string, AssetAnalysis>) => void = () => {}
    const slow = createPeaksLoader({ load: () => new Promise((resolve) => { finish = resolve }) })
    let done = false
    const waiting = slow.request(['late']).then(() => { done = true })
    await flush()
    assert.equal(done, false)
    assert.equal(slow.peek('late'), null)
    finish({ late: { assetId: 'late', duration: 1, sampleRate: 48000, channels: 1, peaks: [1], rms: 0, peakOffset: 0, analyzedAt: 'x' } })
    await waiting
    assert.equal(done, true)
    assert.deepEqual(slow.peek('late')?.peaks, [1])
  })

  it('primeAnalysis 直接写入缓存，不触发请求', async () => {
    loader.prime({
      assetId: 'x',
      duration: 1,
      sampleRate: 48000,
      channels: 1,
      peaks: [1],
      rms: 0.2,
      peakOffset: 0.1,
      analyzedAt: '2026-01-01T00:00:00Z',
    })
    await flush()
    assert.equal(loader.peek('x')?.assetId, 'x')
    assert.equal(calls.length, 0)
  })

  it('resetPeaksLoader 清空缓存', async () => {
    await loader.request(['a'])
    await flush()
    assert.equal(loader.size(), 1)
    loader.reset()
    assert.equal(loader.size(), 0)
    assert.equal(loader.peek('a'), null)
  })

  it('LRU 上限生效：超出后缓存不再无限增长', async () => {
    const ids = Array.from({ length: 3010 }, (_, index) => `id_${index}`)
    await loader.request(ids)
    await flush(60)
    assert.ok(loader.size() <= 3000)
  })
})

describe('暂停 / 恢复', () => {
  it('pause 后不再起新批次，resume 继续（面板收起时省通道）', async () => {
    loader.pause()
    const ids = Array.from({ length: 205 }, (_, index) => `p${index + 1}`)
    void loader.request(ids)
    await flush()
    assert.equal(calls.length, 0)

    loader.resume()
    await flush()
    // 恢复后按原队列顺序补上：第一批 200 条，第二批剩 5 条
    assert.equal(calls[0][0], 'p1')
    assert.equal(calls.flat().length, 205)
  })
})

describe('优先级', () => {
  it('prioritize 让后请求的素材先被服务', async () => {
    const many = Array.from({ length: 205 }, (_, index) => `a${index + 1}`)
    void loader.request(many)
    loader.prioritize(['zz'])
    await flush()
    /* 同一帧里先攒批再发：最新可见的一条被插到这一批最前，仍按 200 条一批 */
    assert.equal(calls[0][0], 'zz')
    assert.equal(calls[0].length, 200)
    assert.equal(calls[1][0], 'a200')
    const flat = calls.flat()
    assert.ok(flat.indexOf('zz') < flat.indexOf('a200'))
  })
})

describe('音乐 / 音效作用域隔离', () => {
  it('相同 asset id 分别请求自己的接口，缓存互不覆盖', async () => {
    const originalFetch = globalThis.fetch
    const urls: string[] = []
    resetPeaksLoader()
    globalThis.fetch = async (input) => {
      const url = String(input)
      urls.push(url)
      const music = url.startsWith('/api/music-library')
      const analysis: AssetAnalysis = {
        assetId: 'shared', duration: 1, sampleRate: 48000, channels: 1,
        peaks: [music ? 0.8 : 0.2], rms: 0.3, peakOffset: 0.2,
        analyzedAt: '2026-01-01T00:00:00Z',
      }
      return new Response(JSON.stringify({ analyses: { shared: analysis } }), { status: 200 })
    }
    try {
      await requestAnalyses(['shared'], 'sfx')
      await flush()
      await requestAnalyses(['shared'], 'music')
      await flush()
      assert.ok(urls.some((url) => url.startsWith('/api/sfx-library/peaks')))
      assert.ok(urls.some((url) => url.startsWith('/api/music-library/peaks')))
      assert.equal(peekAnalysis('shared', 'sfx')?.peaks[0], 0.2)
      assert.equal(peekAnalysis('shared', 'music')?.peaks[0], 0.8)
    } finally {
      globalThis.fetch = originalFetch
      resetPeaksLoader()
    }
  })
})
