// @ts-check
/**
 * 余弦相似度（server 侧）：值域 -1~1，越大越相似；空向量、长度不等、任一范数近零时返回 0。
 *
 * 这是 UI 同名实现的**服务端副本**。UI 那份在
 * `studio/ui/src/components/library/sfx/lib/similarity.ts`；打包只带 `studio/ui/dist`，不带 `ui/src`，
 * 所以 server 绝不能 import `ui/src`（装完会 ERR_MODULE_NOT_FOUND、Studio 起不来）。
 * 两份实现由 `cosine.test.mjs` 逐组对拍，保证算法与阈值不漂移。
 *
 * @param {number[]} a @param {number[]} b @returns {number}
 */
export function cosineSimilarity(a, b) {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (normA <= 1e-12 || normB <= 1e-12) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
