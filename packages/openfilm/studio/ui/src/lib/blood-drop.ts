/**
 * 生成器成片落到时间轴的落点（检查器「生成」重渲时用）。
 *
 * 「按这些参数重渲」改的是**手上这条片段**（ProjectView 的 addBloodMade 走 clip-replace 的替换），
 * 只有手上没有生成器片段、或者替换不了时，才作为一条新素材落到播放头处。而播放头常常正压在别的片段
 * 里面 —— 素材落轨的规则是「就落在播放头」，同轨裸重叠会按重叠长度自动交叉淡化（film-doc 的
 * autoCrossfadeFades），于是两版画面淡叠在一起、多出一个 X。所以落到播放头之前先问一句：这一刻空着吗？
 * 不空就落到这些片段之后（相接不算重叠）。
 */

/** 时间轴上一条片段占的区间（毫秒）。 */
export type Span = { startMs: number; endMs: number };

/** 最多推这么多次：链式相接的片段一段接一段，正常工程远用不到。 */
const PUSH_LIMIT = 64;

/**
 * `atMs` 落在任何一条片段里面（含它的起点、不含终点）就推到那条的末尾，再检查一次：
 * 相接的片段不算重叠（终点等于下一条起点是允许的），零长与倒置的区间当没有。
 */
export function clearOfClips(spans: readonly Span[], atMs: number): number {
  let at = Math.max(0, Math.round(atMs));
  for (let i = 0; i < PUSH_LIMIT; i += 1) {
    const hit = spans.find((one) => one.endMs > one.startMs && at >= one.startMs && at < one.endMs);
    if (!hit) return at;
    at = Math.round(hit.endMs);
  }
  return at;
}
