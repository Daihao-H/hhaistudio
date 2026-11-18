/**
 * 素材元数据分组：把散落在 `Asset.meta` 里的扁平键整理成 Inspector 能直接渲染的行。
 *
 * 为什么单独抽一层纯函数：
 *  - 这些键来自三路互不相关的生产者（BWF/iXML 解析、Eagle 字段导入、
 *    库里的 size 列），键名与「有没有值」的口径各不一样，判空、转单位、
 *    圈选布尔化这类琐碎规则堆在组件里会淹掉布局本身；
 *  - 「没值就不渲染」是这个分组的核心规则，抽成纯函数后可以单测锁死——
 *    真实素材里 BWF 字段普遍缺失，一条空行都不能留。
 */
import type { Asset } from './types.ts'
import { ucsLabel, type UcsIndex } from './ucs.ts'

/** 一行元数据。value 一定是已经格式化好的展示文本 */
export interface AssetMetaRow {
  /** React key，同时用于定位来源字段 */
  key: string
  label: string
  value: string
  /** 长文本（编码链）：渲染进限高滚动区，否则会顶破面板宽度 */
  long?: boolean
}

export interface AssetMetaGroup {
  key: string
  title: string
  rows: AssetMetaRow[]
}

/** meta 里的文本取值：非字符串 / 纯空白一律当没值 */
export function metaText(
  meta: Record<string, unknown> | null | undefined,
  key: string,
): string {
  const raw = meta?.[key]
  if (typeof raw === 'string') return raw.trim()
  // 数字型的 id / 条次也允许（解析侧统一写字符串，但旧库存量可能是数字）
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  return ''
}

/** meta 里的数值取值：数字或可解析的字符串都收，其余当没值 */
export function metaNumber(
  meta: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  const raw = meta?.[key]
  const value =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : Number.NaN
  return Number.isFinite(value) ? value : null
}

/** 字节 -> KB / MB / GB（1024 进制，一位小数）；不足 1KB 显示 B */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`
}

/**
 * 时长（秒）-> `m:ss` 或 `x.x s`。
 * 不复用时间线的 formatTimecode：那是 `mm:ss.mmm` 口径，
 * 这里面对的是「素材有多长」，分钟以上才需要分位，秒级给一位小数就够读。
 */
export function formatMetaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const total = Math.round(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/* ------------------------------------------------------------------ *
 * Eagle 筛选维度的窄化读值（颜色 / 形状 / 格式 / 评分 / 最近使用）
 *
 * 这五个值全部只存在于 `asset.meta`（`Record<string, unknown>`）里，
 * 写入方有多路（Eagle 导入、增量回填、用户操作），脏值形态五花八门：
 * 字符串、null、数字、数组里混进对象…… 所以**每个取值都必须窄化到
 * 「确定的类型 + 确定的空值」**，且永远不抛错——一个坏 meta 不该让
 * 整个素材栏白屏。
 *
 * 全部走 WeakMap 按 `Asset` 引用缓存：筛选每条素材都要读一遍这些字段，
 * 6 万条 × 每轮筛选重复解析是纯浪费；store 里换 meta 一定换 Asset 对象
 * （mergePatch 生成新对象），引用一变缓存自然失效。
 * ------------------------------------------------------------------ */

/** 窄化后的取值集合（惰性填充：只算实际被读到的字段） */
interface NarrowMeta {
  format?: string
  colors?: readonly string[]
  shapes?: readonly string[]
  rating?: number
  lastUsedAt?: string
}

const narrowCache = new WeakMap<Asset, NarrowMeta>()

function narrowEntry(asset: Asset): NarrowMeta {
  let entry = narrowCache.get(asset)
  if (!entry) {
    entry = {}
    narrowCache.set(asset, entry)
  }
  return entry
}

/** meta 里的字符串数组：非数组 → []，数组里非字符串 / 空白项逐项丢弃 */
function metaStringList(
  meta: Record<string, unknown> | null | undefined,
  key: string,
): readonly string[] {
  const raw = meta?.[key]
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const value = item.trim()
    if (value) result.push(value)
  }
  return result
}

/** 从磁盘文件名推扩展名：`/a/b/x.WAV` -> 'wav'；无扩展名 / 以点开头 -> '' */
function extensionOf(path: string): string {
  const text = typeof path === 'string' ? path : ''
  // 同时认 / 与 \：库里的 path 来自 Windows 扫描，但 fixture / 手工 meta 可能给正斜杠
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
  const base = cut >= 0 ? text.slice(cut + 1) : text
  const dot = base.lastIndexOf('.')
  // dot <= 0：没有点，或点是文件名首字符（.hidden）——都不算扩展名
  if (dot <= 0) return ''
  return base.slice(dot + 1).trim().toLowerCase()
}

/**
 * 素材格式（小写，不带点）：优先 `meta.format`（如 'wav'，导入时写入），
 * 否则由 `path` 扩展名推导，都没有返回 ''。
 *
 * 为什么不只信扩展名：Eagle 条目的原文件可能被改名 / 无扩展名，
 * 而导入时从 Eagle 元数据拿到的 `format` 才是权威；两者都缺才认栽。
 */
export function assetFormat(asset: Asset): string {
  const entry = narrowEntry(asset)
  if (entry.format !== undefined) return entry.format
  // 只认字符串：`metaText` 会把数字 7 变成 '7'，那不是格式而是脏数据
  const raw = asset.meta?.format
  const declared = typeof raw === 'string' ? raw.trim().replace(/^\.+/, '').toLowerCase() : ''
  const value = declared || extensionOf(asset.path)
  entry.format = value
  return value
}

/** 素材主色列表（`'#rrggbb'`）。非数组 / 非字符串项当空，不抛错 */
export function assetColors(asset: Asset): readonly string[] {
  const entry = narrowEntry(asset)
  if (entry.colors !== undefined) return entry.colors
  const value = metaStringList(asset.meta, 'colors')
  entry.colors = value
  return value
}

/** 素材形状列表（Eagle `shapes`，如 'circle' / 'square'） */
export function assetShapes(asset: Asset): readonly string[] {
  const entry = narrowEntry(asset)
  if (entry.shapes !== undefined) return entry.shapes
  const value = metaStringList(asset.meta, 'shapes')
  entry.shapes = value
  return value
}

/** 评分上限：与 `meta.star`（Eagle 5 星）一致 */
const RATING_MAX = 5

/**
 * 素材评分：`meta.star` 窄化为 0-5 的整数。
 *
 * 取值策略（非法值一律不抛错）：
 *  - 非数字（undefined / null / 字符串 / 对象）→ 0：字符串宁可当没评分，
 *    也不学 `metaNumber` 去 `parseFloat`——'3 星' 这种脏值能解析出 3，
 *    等于替用户编了一个他没打过的分；与既有 `starOf()` 只认 number 同口径。
 *  - 数字超范围 → **夹紧**到 [0,5]（9 → 5，-1 → 0）而不是归 0：
 *    9 明显是「高于 5 星」的意思，夹到 5 保留了「很好」的排序信息，
 *    归 0 会让它和未评分素材混在一起，反而更误导。
 *  - 小数 → 四舍五入（4.6 → 5）：星级筛选是整数档。
 */
export function assetRating(asset: Asset): number {
  const entry = narrowEntry(asset)
  if (entry.rating !== undefined) return entry.rating
  const raw = asset.meta?.star
  const value =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.min(RATING_MAX, Math.max(0, Math.round(raw)))
      : 0
  entry.rating = value
  return value
}

/**
 * 最近使用时间（ISO 字符串，由「把素材拖上时间线」时写入），缺失返回 ''。
 *
 * 这里**不校验日期合法性**：调用方拿它做的只是「是否晚于 N 天前」的比较，
 * 传 `Number.NaN` 给 `Date.parse` 比较天然为 false，等于按「没使用过」处理；
 * 在读取层做一次 `Date.parse` 只会给 6 万条素材加一次无谓解析。
 */
export function assetLastUsedAt(asset: Asset): string {
  const entry = narrowEntry(asset)
  if (entry.lastUsedAt !== undefined) return entry.lastUsedAt
  const raw = asset.meta?.lastUsedAt
  const value = typeof raw === 'string' ? raw.trim() : ''
  entry.lastUsedAt = value
  return value
}

/** iXML 的 Circled 是字符串 "TRUE" / "FALSE"，界面上要读成是 / 否 */
function circledText(raw: string): string {
  const upper = raw.trim().toUpperCase()
  if (upper === 'TRUE') return '是'
  if (upper === 'FALSE') return '否'
  return raw
}

/** 星级：满分 5，画实心 / 空心星，比单独一个数字更容易扫读 */
function starText(star: number): string {
  const filled = Math.min(5, Math.max(0, Math.round(star)))
  return '★'.repeat(filled) + '☆'.repeat(5 - filled)
}

/**
 * BWF / iXML 字段清单：解析侧写入 meta 的白名单键，顺序即展示顺序。
 * 只有 codingHistory 会很长（上限 512 字符 + 截断标注、含换行），单独标 long。
 */
const BWF_FIELDS: Array<{ key: string; label: string; long?: boolean }> = [
  { key: 'bwfDescription', label: '描述' },
  { key: 'bwfOriginator', label: '制作方' },
  { key: 'bwfOriginationDate', label: '录制日期' },
  { key: 'bwfCodingHistory', label: '编码链', long: true },
  { key: 'ixmlProject', label: '项目' },
  { key: 'ixmlScene', label: '场次' },
  { key: 'ixmlTake', label: '条次' },
  { key: 'ixmlCircled', label: '是否圈选' },
  { key: 'ixmlNote', label: '备注' },
]

/**
 * 组装元数据分组。
 *
 * 只返回「有值」的行与有行的分组：调用方拿到空数组就整个分组都不渲染，
 * 包括标题——避免素材没有元数据时面板里挂着一块空白区。
 *
 * @param ucsIndex 尚未拿到分类表时传 null，UCS 行降级显示 catId 原文
 */
export function buildAssetMetaGroups(
  asset: Asset,
  ucsIndex: UcsIndex | null,
): AssetMetaGroup[] {
  const meta = asset.meta ?? null
  const groups: AssetMetaGroup[] = []

  // —— UCS：ucsCatId 不在 meta 里，是 Asset 上的独立字段
  const catId = asset.ucsCatId?.trim()
  if (catId) {
    groups.push({
      key: 'ucs',
      title: 'UCS',
      rows: [
        {
          key: 'ucsCatId',
          label: '分类',
          // 索引没加载完（或 catId 不在表里）时先给原文，比空白有用
          value: (ucsIndex ? ucsLabel(ucsIndex, catId) : '') || catId,
        },
      ],
    })
  }

  // —— BWF / iXML：字段普遍缺失，逐键判空
  const bwfRows: AssetMetaRow[] = []
  for (const field of BWF_FIELDS) {
    const raw = metaText(meta, field.key)
    if (!raw) continue
    bwfRows.push({
      key: field.key,
      label: field.label,
      value: field.key === 'ixmlCircled' ? circledText(raw) : raw,
      long: field.long,
    })
  }
  if (bwfRows.length > 0) groups.push({ key: 'bwf', title: 'BWF / iXML', rows: bwfRows })

  // —— Eagle / 文件信息
  const fileRows: AssetMetaRow[] = []
  const star = metaNumber(meta, 'star')
  // 0 分 = 未评分，而 Eagle 导入会把 star 一律写成 0（含未评分），
  // 渲染「☆☆☆☆☆」只会制造噪音，所以 0 视同没值
  if (star !== null && star > 0) {
    fileRows.push({ key: 'star', label: '星级', value: starText(star) })
  }
  const annotation = metaText(meta, 'annotation')
  if (annotation) fileRows.push({ key: 'annotation', label: '注释', value: annotation })
  /**
   * 时长取 `asset.duration`（秒），**不读 meta.duration**。
   * 现网库 6.5 万条的 meta 里根本没有这个键（Eagle 导入把时长写在了
   * asset.duration 上），读 meta 永远渲染不出来；而且真有人写的话单位可能
   * 是毫秒，会显示成天文数字。取权威字段直接消歧。
   *
   * 同理这里不展示 width×height 与 bpm：它们是 Eagle 的图片字段，
   * 既没有代码把它们落进 meta（现网 0 条），对音频素材也没有意义。
   */
  const durationText = formatMetaDuration(asset.duration)
  if (durationText) fileRows.push({ key: 'duration', label: '时长', value: durationText })
  const bytes = formatBytes(asset.size ?? Number.NaN)
  if (bytes) fileRows.push({ key: 'size', label: '文件大小', value: bytes })

  if (fileRows.length > 0) groups.push({ key: 'file', title: 'Eagle / 文件', rows: fileRows })

  return groups
}
