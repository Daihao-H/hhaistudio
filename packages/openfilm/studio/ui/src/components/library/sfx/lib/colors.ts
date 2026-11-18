/**
 * 颜色桶（「按颜色找素材」的数据层）。
 *
 * 为什么需要这一层：
 *  1. Eagle 的 `palettes` 是「主色 + 占比」的浮点列表，直接做精确 RGB 相等
 *     筛选在真实库里几乎命中不了任何东西（同一张图的两次导出平均色都能差 2-3）；
 *  2. 用户要的是「找蓝色的雨声」，不是「找 #3b82f6」——所以先把颜色归到
 *     数量有限的标准色桶，筛选变成集合运算；
 *  3. 分桶要跑在 6 万条素材上：`colorBucketsOf` 用 `WeakMap<Asset, Set>` 按
 *     引用缓存（与 `query.ts` 里已验证的引用缓存同一手法），素材对象
 *     在 store 里是稳定引用，引用一变缓存自然失效。
 *
 * 数据来源是 `asset.meta.colors`（`string[]`，`'#rrggbb'`，由导入 / 回填任务写入）；
 * 本模块只读，不写 meta。
 *
 * 移植说明：只带过来筛选实际要用的部分（色桶常量 + 分桶 + 按素材缓存），
 * Eagle palette 的归一化（`parseEaglePalettes`）属于导入侧，留在了原项目。
 */
import type { Asset } from './types.ts'
import { assetColors } from './assetMeta.ts'

/** 标准色桶。顺序即色板展示顺序（暖 → 冷 → 中性） */
export const COLOR_BUCKETS = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'purple',
  'magenta',
  'pink',
  'brown',
  'gray',
  'black',
  'white',
] as const

export type ColorBucket = (typeof COLOR_BUCKETS)[number]

/**
 * 饱和度低于此值视为「无色相」，改按明度分灰/黑/白。
 * 取值来自 oklch/hsl 常用判据（chroma ≈ 0.02 一档）；0.12 能吃掉
 * JPEG 压缩白底常见的 #f2f1f0 这类带色偏的灰，又不会误伤粉彩。
 */
const ACHROMATIC_MAX_SATURATION = 0.12

/** 明度 ≥ 此值且无色相 → white（#f5f5f5 = 0.961、#e0e0e0 = 0.878 归灰） */
const WHITE_MIN_LIGHTNESS = 0.88

/** 明度 ≤ 此值且无色相 → black（#1a1a1a = 0.102 归黑、#333 = 0.2 归灰） */
const BLACK_MAX_LIGHTNESS = 0.12

/**
 * 棕色 = 暗的橙黄。色相取 [15, 50)（橙 / 琥珀区间），明度上限 0.42。
 * 好处：#8b4513（saddlebrown, L=0.31）与 #a0522d（sienna, L=0.402）都归棕，
 * 而 #f97316（orange-500, L=0.53）仍是橙——浅的土黄本来就是土黄，不该叫棕。
 */
const BROWN_MIN_HUE = 15
const BROWN_MAX_HUE = 50
const BROWN_MAX_LIGHTNESS = 0.42

/**
 * 色相 → 色桶的**上界**表（升序，左闭右开）。
 * 红跨 0 度，单独处理：[345,360) 与 [0,15) 都归 red。
 *
 * 边界取值（改这里必须同步改筛选单测，用例锁死了这些点）：
 * - H=15 是 red / orange 的分界（[0,15) red，[15,42) orange）
 * - H=42 是 orange / amber（#ffa500 CSS orange 的 H≈38.8 仍在 orange）
 * - H=50 是 amber / yellow（#ffbf00 H=45 归 amber，#ffeb3b H≈54 归 yellow）
 * - H=115 lime / green，#157 green / teal，#182 teal / cyan
 * - H=205 cyan / blue，#232 blue / indigo（#6366f1 H≈238.7 归 indigo）
 * - H=262 indigo / purple（#a855f7 H≈270.7 归 purple）
 * - H=290 purple / magenta（#d946ef H≈292 归 magenta）
 * - H=320 magenta / pink，#345 pink / red（#ec4899 H≈330.4 归 pink）
 */
const HUE_STOPS: ReadonlyArray<readonly [number, ColorBucket]> = [
  [42, 'orange'],
  [50, 'amber'],
  [75, 'yellow'],
  [115, 'lime'],
  [157, 'green'],
  [182, 'teal'],
  [205, 'cyan'],
  [232, 'blue'],
  [262, 'indigo'],
  [290, 'purple'],
  [320, 'magenta'],
  [345, 'pink'],
]

/** 把任意数值夹到 [min, max] 并四舍五入；非有限数返回 min */
function clampRound(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** '#rrggbb' / '#rgb' / 'rgb(r,g,b)' / 'rgba(...)' → RGB；解析不了返回 null */
export function parseHexColor(raw: string): [number, number, number] | null {
  const text = raw.trim().toLowerCase()
  const short = /^#?([0-9a-f]{3})$/.exec(text)
  if (short) {
    const [r, g, b] = short[1]
    return [Number.parseInt(r + r, 16), Number.parseInt(g + g, 16), Number.parseInt(b + b, 16)]
  }
  const long = /^#?([0-9a-f]{6})$/.exec(text)
  if (long) {
    const value = long[1]
    return [
      Number.parseInt(value.slice(0, 2), 16),
      Number.parseInt(value.slice(2, 4), 16),
      Number.parseInt(value.slice(4, 6), 16),
    ]
  }
  const functional = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/.exec(text)
  if (functional) {
    return [
      clampRound(Number.parseFloat(functional[1]), 0, 255),
      clampRound(Number.parseFloat(functional[2]), 0, 255),
      clampRound(Number.parseFloat(functional[3]), 0, 255),
    ]
  }
  return null
}

/** RGB → HSL：H 0-360，S / L 0-1 */
export function rgbToHsl(rgb: readonly [number, number, number]): {
  h: number
  s: number
  l: number
} {
  const r = clampRound(rgb[0], 0, 255) / 255
  const g = clampRound(rgb[1], 0, 255) / 255
  const b = clampRound(rgb[2], 0, 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const l = (max + min) / 2
  // 纯灰：色相无定义，统一给 0；分桶会走无色相分支，不影响结果
  if (delta === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h: number
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / delta + 2) * 60
  else h = ((r - g) / delta + 4) * 60
  return { h, s, l }
}

/** 色相 → 色桶（调用方保证 s ≥ ACHROMATIC_MAX_SATURATION）；边界见 HUE_STOPS */
function hueBucket(h: number): ColorBucket {
  if (h < 15 || h >= 345) return 'red'
  for (const [upper, bucket] of HUE_STOPS) {
    if (h < upper) return bucket
  }
  return 'red'
}

/**
 * RGB(0-255) → 色桶。
 *
 * 规则：
 *  1. 饱和度 `s < 0.12` 视为无色相 → 按明度分 gray / black / white；
 *     另外在**色极**（`l ≥ 0.88` 或 `l ≤ 0.12`）追加 chroma 判据，见下方注释；
 *  2. 有饱和度但落在暗橙区间（H ∈ [15,50)、L ≤ 0.42）→ brown；
 *  3. 其余按 `HUE_STOPS` 分 13 个色相桶。
 */
export function bucketOfRgb(rgb: readonly [number, number, number]): ColorBucket {
  const { h, s, l } = rgbToHsl(rgb)
  const r = clampRound(rgb[0], 0, 255) / 255
  const g = clampRound(rgb[1], 0, 255) / 255
  const b = clampRound(rgb[2], 0, 255) / 255
  // chroma（max-min）是 HSL 的 s 在色极处会虚高的补丁：
  // #faf8f6 这种白底微偏色的 HSL s ≈ 0.29（分母 2-max-min 极小），
  // 只按 s 判会把白底判成 orange；它的 chroma 只有 0.016，显然该进 white。
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  const atExtreme = l >= WHITE_MIN_LIGHTNESS || l <= BLACK_MAX_LIGHTNESS
  const achromatic = s < ACHROMATIC_MAX_SATURATION || (atExtreme && chroma < ACHROMATIC_MAX_SATURATION)
  if (achromatic) {
    if (l >= WHITE_MIN_LIGHTNESS) return 'white'
    if (l <= BLACK_MAX_LIGHTNESS) return 'black'
    return 'gray'
  }
  if (h >= BROWN_MIN_HUE && h < BROWN_MAX_HUE && l <= BROWN_MAX_LIGHTNESS) return 'brown'
  return hueBucket(h)
}

/**
 * 颜色集合 → 色桶集合（同一份 meta.colors 可能被多个素材共享，故不缓存这里）。
 * 解析不了的项静默跳过。
 */
export function bucketsOfColors(colors: readonly string[]): Set<ColorBucket> {
  const buckets = new Set<ColorBucket>()
  for (const color of colors) {
    const rgb = parseHexColor(color)
    if (!rgb) continue
    buckets.add(bucketOfRgb(rgb))
  }
  return buckets
}

/**
 * 素材命中哪些色桶。
 *
 * 按 `Asset` 引用缓存（`WeakMap<Asset, Set<ColorBucket>>`）：同一个 Asset
 * 引用第二次调用直接返回同一个 Set 实例，**零计算**——筛选在每次 memo
 * 失效时都会对全库跑一遍，这里省的是 6 万次 HSL 转换。
 *
 * 缓存安全的理由与 `query.ts` 的 lowerNamePathCache 相同：store 里换
 * meta 一定是换 Asset 对象（mergePatch 生成新对象），引用一变缓存自动失效。
 * 若某处就地改 `asset.meta.colors`，缓存会读到旧值——这是个已知取舍。
 */
const bucketCache = new WeakMap<Asset, ReadonlySet<ColorBucket>>()

export function colorBucketsOf(asset: Asset): ReadonlySet<ColorBucket> {
  const cached = bucketCache.get(asset)
  if (cached) return cached
  const buckets = bucketsOfColors(assetColors(asset))
  bucketCache.set(asset, buckets)
  return buckets
}
