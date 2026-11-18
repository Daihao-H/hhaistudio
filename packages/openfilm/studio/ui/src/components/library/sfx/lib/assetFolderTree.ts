/**
 * 素材库目录模型（纯函数）：Eagle 式「多归属文件夹」语义的唯一真相。
 *
 * 为什么从面板组件里抽出来：
 *  1. 原先建树 / 计数 / 拍平三段逻辑埋在组件 useMemo 里，没有任何单测能覆盖，
 *     「点父目录看不全子目录素材」这类回归只能靠肉眼；
 *  2. 旧口径只读单值 `meta.folder`，Eagle 导入的多归属（`meta.folders`）
 *     分支计数恒为 0 —— 结构对、数字错，是最难被用户信任的那种 bug；
 *  3. 目录层级是**编码在路径字符串里**的（`配乐音效/音效/音效FX`），
 *     后续检索（按目录名匹配）、移动、Eagle 回写都要用同一套切分规则，
 *     散在多处必然漂移。
 *
 * 本模块只读 `asset.meta` 与 `asset.size`，不写、不碰 store。
 */
import type { Asset } from './types.ts'
import { sizeOf } from './libraryOrder.ts'

/** 目录层级分隔符：与 `ui.libraryFolders` / `meta.folder` 的编码方式一致 */
const SEPARATOR = '/'

/** 兄弟节点排序口径：与旧实现逐字一致（中文按拼音，别改成默认 locale） */
const FOLDER_LOCALE = 'zh-Hans-CN'

/** 只削首尾斜杠：中间不动（连续斜杠也保留，见下方窄化规则注释） */
const PATH_EDGE_SLASHES = /^\/+|\/+$/g

export interface FolderNode {
  /** 完整路径，如 `配乐音效/音效`；同时是节点身份的稳定 key */
  path: string
  /** 末段名（展示用） */
  name: string
  /** 该目录**及子目录**下的素材数，按素材去重（多归属素材只算 1 次） */
  count: number
  children: FolderNode[]
}

/** 虚拟化文件夹树的单行数据（递归树按「可见行」拍平后的产物） */
export interface FlatFolderRow {
  /** 稳定 key：folder 行 = path，新建行 = new:<父路径> */
  key: string
  kind: 'folder' | 'new'
  /** folder 行的树节点 */
  node?: FolderNode
  /** 新建行的父级路径（'' = 顶层，输入框挂在树末尾） */
  parent?: string
  depth: number
  /** 在兄弟中的下标（depth=0 时用于拖拽排序） */
  siblingIndex: number
  hasChildren: boolean
  isCollapsed: boolean
}

/**
 * 规范单个目录路径：trim + 只去掉**首尾**斜杠。
 *
 * 注意这里刻意不做其它归一化（不转小写、不合并中间的连续斜杠、不按平台换
 * 反斜杠）：导入侧写目录文本时用的是同一套逐字规则，两边必须完全一致，
 * 否则「导入后目录多了 / 少了」这类差异会以「素材找不到」的形式暴露给用户。
 */
function normalizeFolderPath(raw: string): string {
  return raw.trim().replace(PATH_EDGE_SLASHES, '')
}

/** 把一条路径切成「从根到自身」的全部前缀：'A/B/C' -> ['A','A/B','A/B/C'] */
function splitPrefixes(path: string): string[] {
  const segments = path.split(SEPARATOR)
  const prefixes: string[] = []
  for (let depth = 1; depth <= segments.length; depth += 1) {
    prefixes.push(segments.slice(0, depth).join(SEPARATOR))
  }
  return prefixes
}

/**
 * 素材所属的**全部**目录（多归属）。
 *
 * 窄化规则（必须与导入侧的目录文本逐字一致，后续两个任务都依赖它）：
 * ```
 * meta.folders 是数组 → 取其中所有 string、trim、去首尾 '/'、去重、丢弃空串
 * 否则 meta.folder 是非空 string → [规范化后的一项]
 * 否则 → []
 * ```
 * 这条规则里**没有**额外归一化（不转小写、不合并中间连续斜杠），
 * 因为导入侧整理目录文本时也只做这几步。
 */
export function assetFolders(asset: Asset): string[] {
  const meta = asset.meta as Record<string, unknown> | null | undefined
  const many = meta?.folders
  if (Array.isArray(many)) {
    const result: string[] = []
    const seen = new Set<string>()
    for (const item of many) {
      if (typeof item !== 'string') continue
      const path = normalizeFolderPath(item)
      // 去重放在规范化之后：'A ' 与 'A' 是同一个目录
      if (!path || seen.has(path)) continue
      seen.add(path)
      result.push(path)
    }
    return result
  }
  const single = meta?.folder
  if (typeof single === 'string') {
    const path = normalizeFolderPath(single)
    if (path) return [path]
  }
  return []
}

/**
 * 主目录 = `folders[0] ?? ''`。
 *
 * 等价于旧面板里的 `assetFolder(asset)` 单值语义：
 * 移动素材时落进 `meta.folder` 的那一支就是第一个归属。
 */
export function primaryFolder(asset: Asset): string {
  const folders = assetFolders(asset)
  return folders.length > 0 ? folders[0] : ''
}

/** 目录命中判定：path 本身或其任意祖先等于 target */
function folderMatches(folder: string, target: string): boolean {
  return folder === target || folder.startsWith(`${target}${SEPARATOR}`)
}

/**
 * 素材是否落在某目录（含子目录）里。
 *
 * 与旧面板的单值 `folder === f || folder.startsWith(f + '/')` 同口径，
 * 只是把单值换成多归属 —— 抽成导出函数让筛选与统计共用，
 * 避免两处各写一遍 `startsWith` 再慢慢漂移。
 */
export function assetInFolder(asset: Asset, folder: string | null): boolean {
  if (folder === null) return true
  const target = normalizeFolderPath(folder)
  if (!target) return true
  return assetFolders(asset).some((owned) => folderMatches(owned, target))
}

/**
 * 建目录树。
 *
 * 路径集合 = `libraryFolders` ∪ 所有 `assetFolders(asset)`，逐段切出全部祖先；
 * 父节点按 `lastIndexOf('/')` 挂，兄弟按 name 排，顶层再按 `folderOrder` 重排。
 * `libraryFolders` 里有但没有素材的空目录**必须出现**（count = 0），
 * 否则用户新建完文件夹会以为没建成。
 *
 * 计数口径（与旧实现的唯一实质差异，也是最容易看错的地方）：
 * 对每条素材先算**去重前缀集合** `new Set(assetFolders(asset).flatMap(splitPrefixes))`，
 * 再对集合里每个 prefix +1。效果是单归属素材的计数与现状**完全一致**，
 * 而「同时属于 A/B 与 A」的素材对共同祖先 A 只计 1 次。
 */
export function buildFolderTree(input: {
  assets: readonly Asset[]
  libraryFolders: readonly string[]
  folderOrder: readonly string[] | undefined
}): FolderNode[] {
  const { assets, libraryFolders, folderOrder } = input
  const counts = new Map<string, number>()
  const paths = new Set<string>()

  // 手动建的本地分类先入集合：保持与旧实现相同的插入顺序，
  // 兄弟节点同名不同序时（localeCompare 打平）结果才与旧树逐节点相等。
  for (const folder of libraryFolders) {
    const path = normalizeFolderPath(folder)
    if (path) paths.add(path)
  }

  for (const asset of assets) {
    // 去重前缀集合：多归属素材对共同祖先只计 1 次
    const prefixes = new Set(assetFolders(asset).flatMap(splitPrefixes))
    for (const prefix of prefixes) {
      paths.add(prefix)
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
    }
  }

  const nodes = new Map<string, FolderNode>()
  for (const path of paths) {
    const segments = path.split(SEPARATOR)
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const sub = segments.slice(0, depth).join(SEPARATOR)
      if (nodes.has(sub)) continue
      nodes.set(sub, {
        path: sub,
        name: segments[depth - 1],
        count: counts.get(sub) ?? 0,
        // 目录名理论上可能含 '/'，但既然层级编码在路径里，这种情况无法表达，
        // 与旧实现保持一致：切段即层级。
        children: [],
      })
    }
  }

  const roots: FolderNode[] = []
  for (const node of nodes.values()) {
    // cut > 0：首段（'A' 这种）没有父级，lastIndexOf 返回 -1；'/A' 已在上层被削掉
    const cut = node.path.lastIndexOf(SEPARATOR)
    const parent = cut > 0 ? node.path.slice(0, cut) : ''
    const parentNode = parent ? nodes.get(parent) : undefined
    if (parentNode) parentNode.children.push(node)
    else roots.push(node)
  }

  const sortTree = (list: FolderNode[]): void => {
    list.sort((a, b) => a.name.localeCompare(b.name, FOLDER_LOCALE))
    for (const node of list) sortTree(node.children)
  }
  sortTree(roots)

  // 顶层按用户手动拖拽的顺序排；不在列表里的目录按名称追加在末尾
  const order = folderOrder ?? []
  const orderRank = new Map(order.map((path, index) => [path, index] as const))
  roots.sort((a, b) => {
    const rankA = orderRank.get(a.path)
    const rankB = orderRank.get(b.path)
    const ra = rankA === undefined ? Number.MAX_SAFE_INTEGER : rankA
    const rb = rankB === undefined ? Number.MAX_SAFE_INTEGER : rankB
    if (ra !== rb) return ra - rb
    return a.name.localeCompare(b.name, FOLDER_LOCALE)
  })
  return roots
}

/**
 * 把递归树拍平成「可见行」（深度优先，折叠的子树跳过）。
 *
 * 拍平是为了虚拟化：旧实现递归渲染整套树（实测约 5 万节点、其中 2.5 万个
 * 内联 SVG），拖面板分割条时整棵树跟着重排，一次拖拽阻塞主线程数秒。
 *
 * 行内新建输入也作为一行（kind='new'）插在父节点行之后，与旧递归渲染位置一致；
 * 顶层（parent=''）的新建输入仍由调用方挂在树末尾，本函数不负责。
 */
export function flattenFolderRows(
  tree: readonly FolderNode[],
  collapsed: ReadonlySet<string>,
  creatingIn: string | null,
): FlatFolderRow[] {
  const rows: FlatFolderRow[] = []
  const walk = (nodes: readonly FolderNode[], depth: number): void => {
    nodes.forEach((node, index) => {
      const hasChildren = node.children.length > 0
      const isCollapsed = collapsed.has(node.path)
      rows.push({
        key: node.path,
        kind: 'folder',
        node,
        depth,
        siblingIndex: index,
        hasChildren,
        isCollapsed,
      })
      if (creatingIn === node.path) {
        rows.push({
          key: `new:${node.path}`,
          kind: 'new',
          parent: node.path,
          depth: depth + 1,
          siblingIndex: 0,
          hasChildren: false,
          isCollapsed: false,
        })
      }
      if (hasChildren && !isCollapsed) walk(node.children, depth + 1)
    })
  }
  walk(tree, 0)
  return rows
}

/**
 * 目录统计：count 按素材去重（一条素材在多归属里只算 1 次），size 为字节和。
 *
 * - `count`：命中目录（含子目录）的**去重**素材数 —— 与树上的 count 徽标同口径，
 *   用户点进某个目录看到的数字必须和侧栏那个数字一致，否则就是 bug。
 * - `size`：上述素材 `asset.size ?? 0` 之和。
 * - `fileCount`：命中目录**直属**（不含子目录）的去重素材数，
 *   供详情页显示「本目录 N 个 / 含子目录共 M 个」。
 *   `path === null`（全部素材）时等同于 count。
 *
 * 注：`path` 传 `''` 与 `null` 同样按「全部素材」处理（顶层没有路径）。
 */
export function folderStats(input: {
  assets: readonly Asset[]
  path: string | null
}): { count: number; size: number; fileCount: number } {
  const target = input.path === null ? '' : normalizeFolderPath(input.path)
  const all = target === ''
  let count = 0
  let size = 0
  let fileCount = 0
  for (const asset of input.assets) {
    const folders = assetFolders(asset)
    const included = all || folders.some((folder) => folderMatches(folder, target))
    if (!included) continue
    count += 1
    size += sizeOf(asset)
    if (all || folders.includes(target)) fileCount += 1
  }
  return { count, size, fileCount }
}
