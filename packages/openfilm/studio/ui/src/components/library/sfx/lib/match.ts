/**
 * 框选→检索的纯函数层：只做内容/时长量化与候选映射，不发请求。
 * 融合分严格镜像 SOLUTION §4.7.3 冻结权重，与服务端 U-303 同输入同分。
 */
import type { SfxAsset, SfxPage } from './api.ts'

/** 框选区间（SOLUTION §3.3）：内存态，时间一律 ms。 */
export interface SfxRange {
  startMs: number
  endMs: number
  dMs: number
  fromLane: number
  toLane: number
  hitIds: string[]
  hitTitles: string[]
  anchor: { clientX: number; clientY: number }
}

/** 匹配候选（SOLUTION §3.3）：SfxAsset + 派生量，不新增后端字段。 */
export interface SfxCandidate {
  asset: SfxAsset
  durationDiff: number
  rank: number
  matchSource: 'semantic' | 'keyword'
  semanticScore: number | null
}

/** 选区内容→检索词（去重≤8、单个截断24字符、空格连接）+ 目标时长秒。 */
export function buildMatchQuery(range: SfxRange): { q: string; sec: number } {
  const seen = new Set<string>()
  const words: string[] = []
  for (const raw of range.hitTitles) {
    // 先截断再按结果去重，保证进 q 的词不重复（重复词会稀释语义查询向量）
    const word = raw.slice(0, 24).trim()
    if (!word || seen.has(word)) continue
    seen.add(word)
    words.push(word)
    if (words.length === 8) break
  }
  // sec 钳到服务端合法域（API-NEW-01：0<sec≤3600，超了 400）：超长选区钳到 3600，≤0 拦为 0（服务端 dur=0 走边界公式，不会 400）
  const sec = Math.min(Math.max(range.dMs, 0) / 1000, 3600)
  return { q: words.join(' '), sec }
}

/** 服务端已在 match 里算好分，前端直接取用；非语义模式无 match，按时长差兜底。 */
export function toCandidates(page: SfxPage, sec: number): SfxCandidate[] {
  return page.items.map((asset, rank) => ({
    asset,
    durationDiff: asset.match?.durationDiff ?? Math.abs(asset.duration - sec),
    rank,
    matchSource: asset.match?.matchSource ?? 'keyword',
    semanticScore: asset.match?.semanticScore ?? null,
  }))
}

/** 降级融合分（无语义，§4.7.3）：时长仍占 0.70 主导。 */
export function rankFallback(dur: number, kw: number): number {
  return 0.70 * dur + 0.30 * kw
}

/** 语义融合分（§4.7.3 冻结）：dur 0.55 为最大单项，语义 0.25 不得压过时长。 */
export function fuseScore(dur: number, kw: number, sem: number): number {
  return 0.55 * dur + 0.20 * kw + 0.25 * sem
}

/** §4.7.3 同分裁决：时长差↑ → sem↓ → id↑，使排序确定、可测试。 */
export function compareFuse(
  a: { score: number; durationDiff: number; sem: number; id: string },
  b: { score: number; durationDiff: number; sem: number; id: string },
): number {
  if (a.score !== b.score) return b.score - a.score
  if (a.durationDiff !== b.durationDiff) return a.durationDiff - b.durationDiff
  if (a.sem !== b.sem) return b.sem - a.sem
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
