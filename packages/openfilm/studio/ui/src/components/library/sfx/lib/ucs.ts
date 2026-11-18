/**
 * UCS 分类体系（Universal Category System）的最小索引层。
 *
 * 只保留筛选 / 排序 / 元数据展示真正需要的部分：索引形状、`buildUcsIndex`
 * （把调用方给到的条目表建索引）和 `ucsLabel`（cat_id → `分类 · 子类`）。
 *
 * 为什么**不**带数据表过来：官方 753 条 / 82 个顶层分类的 json 是原项目
 * 随包分发的静态数据，目标项目没有这套分类树，也不该在这里凭空引入一份。
 * 需要显示分类名时，由调用方把后端 / 配置给的条目喂给 `buildUcsIndex`；
 * 拿不到就走 `ucsIndex = null` 的降级路径（显示 cat_id 原文）。
 */

/** UCS 单条分类（schema vault-ucs-taxonomy/v1） */
export interface UcsEntry {
  category: string
  subcategory: string
  /** 全局唯一分类 id，如 'AIRBlow'；这是落库与筛选用的键 */
  catId: string
  /** 短名，UI 上行显示用 */
  catShort: string
  /** 官方释义，做 tooltip */
  explanation: string
  /** 同义词表（原始为字符串，这里切成数组） */
  synonyms: string[]
}

/** 顶层分类节点：一个 category 下的所有叶子 */
export interface UcsCategoryNode {
  category: string
  /** 该分类下的条目数 */
  count: number
  children: UcsEntry[]
}

export interface UcsIndex {
  /** cat_id → entry，O(1) */
  byId: Map<string, UcsEntry>
  /** 顶层分类，按分类名排序 */
  tree: UcsCategoryNode[]
  /** 全部条目数（守恒校验用：应等于 tree 展开后的叶子总数） */
  total: number
}

/** 未分类的虚拟 cat_id：库里 `ucsCatId` 为空 / 缺失的素材归这里 */
export const UCS_UNCATEGORIZED = ''

/** 取字符串字段，非字符串给空串 */
function str(raw: unknown): string {
  return typeof raw === 'string' ? raw : ''
}

/** 同义词原始字段可能是字符串或数组，统一成数组 */
function toSynonyms(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((s): s is string => typeof s === 'string')
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

/**
 * 把条目表解析成索引（`{ entries: [...] }`）。
 *
 * 导出为纯函数以便单测：树深度、条目守恒、cat_id 唯一性都可断言，
 * 不需要真的去读一份数据文件。
 *
 * ⚠️ 字段名是 **snake_case**（`cat_id` / `cat_short`）：静态数据文件原样，
 * 不经过 serde 的 camelCase 转换，和 `Asset.ucsCatId` 那种字段不是一套命名。
 * 两种写法都接受，但以 snake_case 为准。
 */
export function buildUcsIndex(raw: unknown): UcsIndex {
  const doc = raw as { entries?: unknown } | null
  const list = Array.isArray(doc?.entries) ? doc!.entries : []

  const byId = new Map<string, UcsEntry>()
  const grouped = new Map<string, UcsEntry[]>()

  for (const item of list) {
    const rec = item as Record<string, unknown>
    const catId = str(rec.catId ?? rec.cat_id)
    const category = str(rec.category)
    // 缺 cat_id 或 category 的条目无法参与筛选，直接丢弃
    if (!catId || !category) continue
    // cat_id 重复时保留首条：重复键会让筛选结果不确定
    if (byId.has(catId)) continue

    const entry: UcsEntry = {
      category,
      subcategory: str(rec.subcategory),
      catId,
      catShort: str(rec.catShort ?? rec.cat_short) || category,
      explanation: str(rec.explanation),
      synonyms: toSynonyms(rec.synonyms),
    }
    byId.set(catId, entry)
    const bucket = grouped.get(category)
    if (bucket) bucket.push(entry)
    else grouped.set(category, [entry])
  }

  const tree: UcsCategoryNode[] = [...grouped.entries()]
    .map(([category, children]) => ({
      category,
      count: children.length,
      // 叶子按 subcategory 排序，同 subcategory 按 catId，保证渲染稳定
      children: [...children].sort(
        (a, b) => a.subcategory.localeCompare(b.subcategory) || a.catId.localeCompare(b.catId),
      ),
    }))
    .sort((a, b) => a.category.localeCompare(b.category))

  return { byId, tree, total: byId.size }
}

/** cat_id 的可读名：`分类 · 子类`，未命中返回空串 */
export function ucsLabel(index: UcsIndex, catId: string | undefined | null): string {
  if (!catId) return ''
  const entry = index.byId.get(catId)
  if (!entry) return ''
  return entry.subcategory ? `${entry.category} · ${entry.subcategory}` : entry.category
}
