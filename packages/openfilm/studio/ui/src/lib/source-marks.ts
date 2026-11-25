/**
 * 素材预览里的入点 / 出点（I 与 O），按文件路径记着：切到别的文件再回来，标记还在。
 *
 * 预览组件用它画标记带，素材面板与预览本身拖拽时用它把区间带进时间线（resource-drag 的 inMs/outMs）：
 * 拖进去的就是截取的那一段，而不是整条素材。
 */

/** 一条素材的入点与出点（它自己的毫秒）；没标记的那一端为 null（从头 / 到结尾）。 */
export type SourceMarks = { inMs: number | null; outMs: number | null };

export const NO_MARKS: SourceMarks = { inMs: null, outMs: null };

const marksByPath = new Map<string, SourceMarks>();

/** 这条素材的标记；没有记录就是空的。 */
export function marksOf(path: string): SourceMarks {
  return marksByPath.get(path) ?? NO_MARKS;
}

/** 记下这条素材的标记。 */
export function setMarksOf(path: string, marks: SourceMarks): void {
  marksByPath.set(path, { inMs: marks.inMs, outMs: marks.outMs });
}

/**
 * 标记的区间，按素材的毫秒：一端没标记时取 0 / 素材长度；两端都空、或区间不成立（out <= in）时为 null，
 * 放入时间线就是整条。
 */
export function rangeOfMarks(marks: SourceMarks, durationMs: number): { inMs: number; outMs: number } | null {
  if (marks.inMs == null && marks.outMs == null) return null;
  const inMs = Math.round(marks.inMs ?? 0);
  const outMs = Math.round(marks.outMs ?? Math.max(0, durationMs));
  return outMs > inMs ? { inMs, outMs } : null;
}
