import type { Asset, AssetAnalysis } from './types.ts'

/** 余弦相似度：值域 -1~1，越大越相似 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index]
    normA += a[index] * a[index]
    normB += b[index] * b[index]
  }
  if (normA <= 1e-12 || normB <= 1e-12) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

/** 把余弦相似度（-1~1）映射到 0~100 的“音色相近度”，便于界面展示 */
export function similarityPercent(score: number): number {
  return Math.round(Math.max(0, Math.min(1, (score + 1) / 2)) * 100)
}

export interface SimilarItem {
  asset: Asset
  score: number
  percent: number
}

/**
 * 按音频指纹找出音色相近的素材。
 * 没有指纹时退化为“标签 + 时长”的近似判断，保证导入后立刻可用。
 */
export function findSimilarAssets(params: {
  assetId: string
  assets: Asset[]
  analyses: Record<string, AssetAnalysis>
  tags: Record<string, string[]>
  limit?: number
}): SimilarItem[] {
  const { assetId, assets, analyses, tags, limit = 12 } = params
  const base = analyses[assetId]
  const baseTags = new Set((tags[assetId] ?? []).map((tag) => tag.toLowerCase()))

  const scored: SimilarItem[] = []
  for (const asset of assets) {
    if (asset.id === assetId || asset.kind !== 'audio') continue
    const analysis = analyses[asset.id]
    const embeddingScore =
      base?.embedding?.length && analysis?.embedding?.length
        ? cosineSimilarity(base.embedding, analysis.embedding)
        : null

    let score = embeddingScore ?? fallbackScore(base, analysis, baseTags, tags[asset.id] ?? [])
    // 同一标签视为加分项（音色相近且用途一致）
    const shared = (tags[asset.id] ?? []).filter((tag) => baseTags.has(tag.toLowerCase())).length
    score += shared * 0.03

    scored.push({ asset, score, percent: similarityPercent(score) })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}

function fallbackScore(
  base: AssetAnalysis | undefined,
  candidate: AssetAnalysis | undefined,
  baseTags: Set<string>,
  candidateTags: string[],
): number {
  let score = 0
  const shared = candidateTags.filter((tag) => baseTags.has(tag.toLowerCase())).length
  score += Math.min(1, shared * 0.35)
  if (base && candidate) {
    const ratio =
      Math.min(base.duration, candidate.duration) / Math.max(base.duration, candidate.duration || 1)
    score += ratio * 0.2
    const loudnessDelta = Math.abs((base.rms ?? 0) - (candidate.rms ?? 0))
    score += Math.max(0, 0.15 - loudnessDelta)
  }
  return Math.max(0, Math.min(1, score)) * 0.6
}
