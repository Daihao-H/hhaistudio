import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Asset } from './types.ts'
import {
  assetFolders,
  assetInFolder,
  buildFolderTree,
  flattenFolderRows,
  folderStats,
  primaryFolder,
  type FolderNode,
} from './assetFolderTree.ts'

function makeAsset(
  partial: Partial<Asset> & Pick<Asset, 'id' | 'name' | 'path'>,
): Asset {
  return {
    kind: 'audio',
    duration: 0,
    meta: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    ...partial,
  } as Asset
}

/** 造一条「单归属」素材（meta.folder，与 Eagle 单目录导入一致） */
function inFolder(folder: string, id = folder): Asset {
  return makeAsset({ id, name: id, path: `D:/lib/${id}.wav`, meta: { folder } })
}

/** 造一条「多归属」素材（meta.folders，Eagle 多文件夹引用） */
function inFolders(folders: string[], id = folders.join('|')): Asset {
  return makeAsset({ id, name: id, path: `D:/lib/${id}.wav`, meta: { folders } })
}

/** 把树拍成 'path:count' 的行文本，便于肉眼核对与快照断言 */
function sketch(nodes: readonly FolderNode[], depth = 0): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    lines.push(`${'  '.repeat(depth)}${node.path}:${node.count}`)
    lines.push(...sketch(node.children, depth + 1))
  }
  return lines
}

function countOf(nodes: readonly FolderNode[], path: string): number | undefined {
  for (const node of nodes) {
    if (node.path === path) return node.count
    const nested = countOf(node.children, path)
    if (nested !== undefined) return nested
  }
  return undefined
}

/**
 * 旧实现的逐字副本（原面板组件里 folderTree 的 useMemo，连同同文件的 assetFolder）。
 *
 * 复制到测试里而不是 import：那段代码是 React 组件，import 会拖进
 * 整个面板依赖树；而这段「旧算法」未来会被删掉，它的价值恰恰是作为
 * **冻结的参照物**存在 —— 只改计数口径、不改结构的证明全靠它。
 */
function legacyAssetFolder(asset: Asset): string {
  const folder = (asset.meta as Record<string, unknown> | null)?.folder
  return typeof folder === 'string' ? folder.replace(/^\/+|\/+$/g, '') : ''
}

function legacyBuildFolderTree(
  assets: readonly Asset[],
  libraryFolders: readonly string[],
  libraryFolderOrder: readonly string[] | undefined,
): FolderNode[] {
  const counts = new Map<string, number>()
  const paths = new Set<string>(libraryFolders)
  for (const asset of assets) {
    const folder = legacyAssetFolder(asset)
    if (!folder) continue
    paths.add(folder)
    const segments = folder.split('/')
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const sub = segments.slice(0, depth).join('/')
      counts.set(sub, (counts.get(sub) ?? 0) + 1)
    }
  }

  const nodes = new Map<string, FolderNode>()
  for (const path of paths) {
    const segments = path.split('/')
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const sub = segments.slice(0, depth).join('/')
      if (nodes.has(sub)) continue
      nodes.set(sub, {
        path: sub,
        name: segments[depth - 1],
        count: counts.get(sub) ?? 0,
        children: [],
      })
    }
  }

  const roots: FolderNode[] = []
  for (const node of nodes.values()) {
    const cut = node.path.lastIndexOf('/')
    const parent = cut > 0 ? node.path.slice(0, cut) : ''
    if (parent && nodes.has(parent)) nodes.get(parent)!.children.push(node)
    else roots.push(node)
  }
  const sortTree = (list: FolderNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    for (const node of list) sortTree(node.children)
  }
  sortTree(roots)
  const order = libraryFolderOrder ?? []
  const orderRank = new Map(order.map((path, index) => [path, index]))
  roots.sort((a, b) => {
    const ra = orderRank.has(a.path) ? orderRank.get(a.path)! : Number.MAX_SAFE_INTEGER
    const rb = orderRank.has(b.path) ? orderRank.get(b.path)! : Number.MAX_SAFE_INTEGER
    if (ra !== rb) return ra - rb
    return a.name.localeCompare(b.name, 'zh-Hans-CN')
  })
  return roots
}

describe('assetFolders 窄化规则', () => {
  it('meta.folders 数组：逐项 trim、去首尾斜杠、去重、丢空串', () => {
    const asset = inFolders([' A/B ', '/A/B', '', '   ', 'C//D', 'C'])
    // 逐字规则，不做额外归一化：C//D 中间的连续斜杠必须保留
    assert.deepEqual(assetFolders(asset), ['A/B', 'C//D', 'C'])
  })

  it('数组里非字符串项被丢弃，不抛错', () => {
    const asset = makeAsset({
      id: 'x',
      name: 'x',
      path: 'D:/x.wav',
      meta: { folders: [42, null, { path: 'A' }, 'A', ['B']] },
    })
    assert.deepEqual(assetFolders(asset), ['A'])
  })

  it('无 meta.folders 时回退 meta.folder', () => {
    assert.deepEqual(assetFolders(inFolder('/配乐音效/音效/')), ['配乐音效/音效'])
  })

  it('folders 是空数组时，按规则走「否则」分支回退 meta.folder', () => {
    // Array.isArray([]) 为 true → 进入数组分支 → 结果为空数组（与导入侧目录文本一致）
    const asset = makeAsset({
      id: 'x',
      name: 'x',
      path: 'D:/x.wav',
      meta: { folders: [], folder: 'A' },
    })
    assert.deepEqual(assetFolders(asset), [])
  })

  it('两者都空 / 类型不对 → []', () => {
    assert.deepEqual(assetFolders(makeAsset({ id: 'a', name: 'a', path: 'D:/a.wav' })), [])
    assert.deepEqual(
      assetFolders(makeAsset({ id: 'b', name: 'b', path: 'D:/b.wav', meta: { folder: '   ' } })),
      [],
    )
    assert.deepEqual(
      assetFolders(makeAsset({ id: 'c', name: 'c', path: 'D:/c.wav', meta: { folder: 7 } })),
      [],
    )
    assert.deepEqual(
      assetFolders(makeAsset({ id: 'd', name: 'd', path: 'D:/d.wav', meta: null })),
      [],
    )
  })

  it('primaryFolder = folders[0] ?? 空串（旧 assetFolder 单值语义）', () => {
    assert.equal(primaryFolder(inFolders(['A/B', 'C'])), 'A/B')
    assert.equal(primaryFolder(inFolder('A')), 'A')
    assert.equal(primaryFolder(makeAsset({ id: 'e', name: 'e', path: 'D:/e.wav' })), '')
  })
})

describe('buildFolderTree 计数口径', () => {
  it("两条素材属于 ['A/B','A/C'] → A 的 count = 2", () => {
    const tree = buildFolderTree({
      assets: [inFolder('A/B', '1'), inFolder('A/C', '2')],
      libraryFolders: [],
      folderOrder: undefined,
    })
    assert.equal(countOf(tree, 'A'), 2)
    assert.equal(countOf(tree, 'A/B'), 1)
    assert.equal(countOf(tree, 'A/C'), 1)
    assert.deepEqual(sketch(tree), ['A:2', '  A/B:1', '  A/C:1'])
  })

  it("一条素材多归属 ['A/B','A'] → A 的 count = 1（去重，不是 2）", () => {
    const tree = buildFolderTree({
      assets: [inFolders(['A/B', 'A'])],
      libraryFolders: [],
      folderOrder: undefined,
    })
    assert.equal(countOf(tree, 'A'), 1)
    assert.equal(countOf(tree, 'A/B'), 1)
    assert.deepEqual(sketch(tree), ['A:1', '  A/B:1'])
  })

  it('多归属素材与单归属素材混排：共同祖先只计一次', () => {
    const tree = buildFolderTree({
      assets: [
        inFolders(['A/B', 'A'], 'multi'),
        inFolder('A/B', 'single'),
        inFolders(['A/B', 'A/B/C'], 'nested'),
      ],
      libraryFolders: [],
      folderOrder: undefined,
    })
    assert.equal(countOf(tree, 'A'), 3)
    assert.equal(countOf(tree, 'A/B'), 3)
    assert.equal(countOf(tree, 'A/B/C'), 1)
  })

  it('空目录必须出现且 count = 0（含其全部祖先）', () => {
    const tree = buildFolderTree({
      assets: [],
      libraryFolders: ['A/B'],
      folderOrder: undefined,
    })
    assert.deepEqual(sketch(tree), ['A:0', '  A/B:0'])
  })

  it('libraryFolders 里的脏路径（首尾斜杠 / 空白）被规范化，不产生空名节点', () => {
    const tree = buildFolderTree({
      assets: [],
      libraryFolders: [' /A/B/ ', '', '   '],
      folderOrder: undefined,
    })
    assert.deepEqual(sketch(tree), ['A:0', '  A/B:0'])
  })

  it('folderOrder 决定顶层顺序，不在 order 里的按名称追加在末尾', () => {
    const tree = buildFolderTree({
      assets: [inFolder('甲'), inFolder('乙'), inFolder('丙')],
      libraryFolders: [],
      folderOrder: ['丙', '甲'],
    })
    assert.deepEqual(tree.map((node) => node.path), ['丙', '甲', '乙'])
  })

  it('folderOrder 不影响子层顺序（子层恒按名称）', () => {
    const tree = buildFolderTree({
      assets: [inFolder('A/乙'), inFolder('A/甲')],
      libraryFolders: [],
      folderOrder: ['A/甲', 'A/乙'],
    })
    // 子层恒按 name 的 localeCompare（中文按拼音），folderOrder 只管顶层
    assert.deepEqual(tree[0].children.map((node) => node.name), ['甲', '乙'])
  })

  it('文件名里的点号不会被当成层级，深度只由 / 决定', () => {
    const tree = buildFolderTree({
      assets: [inFolder('音效/v1.2/雨')],
      libraryFolders: [],
      folderOrder: undefined,
    })
    assert.deepEqual(sketch(tree), ['音效:1', '  音效/v1.2:1', '    音效/v1.2/雨:1'])
  })
})

describe('与旧实现等价性（只改计数口径，不改结构）', () => {
  /**
   * fixture：全部单归属素材（多归属才可能让口径分叉），带多层路径、
   * 含空目录、含中文名，覆盖「路径集合 ∪ 祖先」「父子挂载」「兄弟排序」
   * 「顶层 folderOrder」「libraryFolders 先入集合」五条结构规则。
   */
  const fixtureAssets: Asset[] = [
    inFolder('配乐音效/音效/音效FX', 'a1'),
    inFolder('配乐音效/音效/环境', 'a2'),
    inFolder('配乐音效/音乐/循环', 'a3'),
    inFolder('对白', 'a4'),
    inFolder('对白/ADR', 'a5'),
    inFolder('Ambience/Forest/Day', 'a6'),
    inFolder('Ambience/Forest/Night', 'a7'),
    inFolder('Ambience/Water', 'a8'),
    makeAsset({ id: 'a9', name: 'a9', path: 'D:/lib/a9.wav', meta: { folder: '' } }),
    makeAsset({ id: 'a10', name: 'a10', path: 'D:/lib/a10.wav', meta: null }),
  ]
  const fixtureFolders = ['配乐音效', '空目录/子目录', 'Ambience/Forest']

  it('folderOrder 为 undefined 时逐节点相等', () => {
    const actual = buildFolderTree({
      assets: fixtureAssets,
      libraryFolders: fixtureFolders,
      folderOrder: undefined,
    })
    const expected = legacyBuildFolderTree(fixtureAssets, fixtureFolders, undefined)
    assert.deepEqual(actual, expected)
    // 顺带锁住规模：节点数一致才说明祖先展开没多也没少
    assert.equal(sketch(actual).length, sketch(expected).length)
  })

  it('带 folderOrder 时逐节点相等', () => {
    const order = ['对白', 'Ambience', '配乐音效']
    const actual = buildFolderTree({
      assets: fixtureAssets,
      libraryFolders: fixtureFolders,
      folderOrder: order,
    })
    const expected = legacyBuildFolderTree(fixtureAssets, fixtureFolders, order)
    assert.deepEqual(actual, expected)
  })

  it('等价性快照：fixture 的树形与计数（人眼可读的回归锚点）', () => {
    const tree = buildFolderTree({
      assets: fixtureAssets,
      libraryFolders: fixtureFolders,
      folderOrder: ['对白', 'Ambience', '配乐音效'],
    })
    assert.deepEqual(sketch(tree), [
      '对白:2',
      '  对白/ADR:1',
      'Ambience:3',
      '  Ambience/Forest:2',
      '    Ambience/Forest/Day:1',
      '    Ambience/Forest/Night:1',
      '  Ambience/Water:1',
      '配乐音效:3',
      '  配乐音效/音乐:1',
      '    配乐音效/音乐/循环:1',
      '  配乐音效/音效:2',
      '    配乐音效/音效/环境:1',
      '    配乐音效/音效/音效FX:1',
      '空目录:0',
      '  空目录/子目录:0',
    ])
  })
})

describe('flattenFolderRows', () => {
  const tree = buildFolderTree({
    assets: [inFolder('A/B/C'), inFolder('A/D'), inFolder('E')],
    libraryFolders: [],
    folderOrder: undefined,
  })

  it('DFS 顺序，depth / siblingIndex / hasChildren 正确', () => {
    const rows = flattenFolderRows(tree, new Set(), null)
    assert.deepEqual(rows.map((row) => `${row.depth}:${row.key}:${row.siblingIndex}`), [
      '0:A:0',
      '1:A/B:0',
      '2:A/B/C:0',
      '1:A/D:1',
      '0:E:1',
    ])
    assert.equal(rows.every((row) => row.kind === 'folder'), true)
    assert.equal(rows[0].hasChildren, true)
    assert.equal(rows[2].hasChildren, false)
    assert.equal(rows.every((row) => row.isCollapsed === false), true)
  })

  it('折叠的子树整体跳过，但折叠节点的 isCollapsed 为 true', () => {
    const rows = flattenFolderRows(tree, new Set(['A']), null)
    assert.deepEqual(rows.map((row) => row.key), ['A', 'E'])
    assert.equal(rows[0].isCollapsed, true)
    assert.equal(rows[0].hasChildren, true)
  })

  it('行内新建行插在父节点行之后，depth = 父 + 1', () => {
    const rows = flattenFolderRows(tree, new Set(), 'A/B')
    const index = rows.findIndex((row) => row.key === 'A/B')
    const newRow = rows[index + 1]
    // 只比较 toMatchObject 原本点名的那几个字段
    assert.deepEqual(
      {
        key: newRow.key,
        kind: newRow.kind,
        parent: newRow.parent,
        depth: newRow.depth,
        siblingIndex: newRow.siblingIndex,
        hasChildren: newRow.hasChildren,
        isCollapsed: newRow.isCollapsed,
      },
      {
        key: 'new:A/B',
        kind: 'new',
        parent: 'A/B',
        depth: rows[index].depth + 1,
        siblingIndex: 0,
        hasChildren: false,
        isCollapsed: false,
      },
    )
    // 新建行不携带 node，渲染层据此走输入框分支
    assert.equal(newRow.node, undefined)
  })

  it('顶层新建（creatingIn = 空串）不由本函数负责，不产生行', () => {
    const rows = flattenFolderRows(tree, new Set(), '')
    assert.equal(rows.some((row) => row.kind === 'new'), false)
  })
})

describe('folderStats', () => {
  const assets: Asset[] = [
    makeAsset({ id: '1', name: '1', path: 'D:/1.wav', meta: { folder: 'A/B' }, size: 100 }),
    makeAsset({ id: '2', name: '2', path: 'D:/2.wav', meta: { folder: 'A' }, size: 200 }),
    // 多归属：A 与 X 都算它 —— 但 A 只计一次
    makeAsset({ id: '3', name: '3', path: 'D:/3.wav', meta: { folders: ['A/C', 'A'] }, size: 300 }),
    makeAsset({ id: '4', name: '4', path: 'D:/4.wav', meta: { folder: 'X' } }),
    makeAsset({ id: '5', name: '5', path: 'D:/5.wav', meta: null, size: 50 }),
  ]

  it('count 是「目录及子目录」的去重素材数，size 是这些素材的体积和', () => {
    assert.deepEqual(folderStats({ assets, path: 'A' }), { count: 3, size: 600, fileCount: 2 })
    assert.deepEqual(folderStats({ assets, path: 'A/B' }), { count: 1, size: 100, fileCount: 1 })
    assert.deepEqual(folderStats({ assets, path: 'A/C' }), { count: 1, size: 300, fileCount: 1 })
  })

  it('多归属素材不会在父目录里被重复计数', () => {
    // id=3 同时属 A/C 与 A：查 A 时 count 只 +1，size 只 +300
    const stats = folderStats({ assets, path: 'A' })
    assert.equal(stats.count, 3)
    assert.equal(stats.size, 100 + 200 + 300)
  })

  it('path 为 null / 空串按「全部素材」处理', () => {
    assert.deepEqual(folderStats({ assets, path: null }), { count: 5, size: 650, fileCount: 5 })
    assert.deepEqual(folderStats({ assets, path: '' }), { count: 5, size: 650, fileCount: 5 })
  })

  it('目录不存在时全 0；size 缺失按 0（不产生 NaN）', () => {
    assert.deepEqual(folderStats({ assets, path: 'NOPE' }), { count: 0, size: 0, fileCount: 0 })
    const partial = folderStats({ assets, path: 'X' })
    assert.equal(partial.count, 1)
    assert.equal(partial.size, 0)
    assert.equal(Number.isNaN(partial.size), false)
  })
})

describe('assetInFolder 筛选口径', () => {
  it('命中目录本身与任意子目录', () => {
    const asset = inFolders(['配乐音效/音效FX'])
    assert.equal(assetInFolder(asset, '配乐音效'), true)
    assert.equal(assetInFolder(asset, '配乐音效/音效FX'), true)
    assert.equal(assetInFolder(asset, '配乐音效/音乐'), false)
  })

  it('前缀相同但不是同一层级的目录不命中（不做裸 startsWith）', () => {
    const asset = inFolder('配乐音效FX')
    assert.equal(assetInFolder(asset, '配乐音效'), false)
  })

  it('null / 空串 = 不限目录', () => {
    const asset = inFolder('A')
    assert.equal(assetInFolder(asset, null), true)
    assert.equal(assetInFolder(asset, ''), true)
  })
})
