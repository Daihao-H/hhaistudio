/**
 * The sounds in this person's own folders: a folder (or several) on this computer, walked into an index, browsed,
 * searched and played in Studio. It is kept apart from OpenFilm's published library (library.mjs), which is read only:
 * its own folders, its own index, its own place on disk.
 *
 * The HTTP surface (see `sfxLibraryRoute` at the end, registered in server.mjs):
 *
 *   GET    /api/sfx-library?offset&limit&q&folder&tag   a page of the index: { version, roots, items, total }
 *   GET    /api/sfx-library/roots                       its folders: { roots }
 *   POST   /api/sfx-library/roots     { path, recursive }  add one: { roots }
 *   DELETE /api/sfx-library/roots/<path>                drop one: { roots }
 *   GET    /api/sfx-library/folders?root=               its subfolders, empty ones too: { folders: [{ path, name, depth }] }
 *   GET    /api/sfx-library/folders/stats?root&path=    one folder's size: { files, bytes, indexed }
 *   POST   /api/sfx-library/folders   { root, path }    make a folder inside one: { ok, folder, path }
 *   POST   /api/sfx-library/folders/rename { root, path, name }  rename one: { ok, folder, path }
 *   DELETE /api/sfx-library/folders   { root, path, mode? }  drop one: mode 'index' (entries only) or 'delete' (files too);
 *                                                       no mode: only an empty one, as before
 *   POST   /api/sfx-library/move      { root, from, to }  move a sound into a folder: { ok, item, from, to }
 *   POST   /api/sfx-library/move-many { root, froms[], to }  move several: { moved, failed[] }
 *   POST   /api/sfx-library/import    { root, folder, paths[], keepStructure, onDuplicate }
 *                                                       copy sounds into the library: { imported, skipped, failed[] }
 *   POST   /api/sfx-library/delete    { paths[], ids[], trash? }  drop entries from the index (files stay): { removed }
 *   POST   /api/sfx-library/scan                        walk them now, in the background: { started: true }
 *   GET    /api/sfx-library/file?path=                  a sound's bytes, for playing it
 *   GET    /api/sfx-library/peaks?id=                   its waveform's peaks (one shard of them, not all)
 *   GET    /api/sfx-library/peaks?ids=a,b,c             a page's peaks in one answer: { analyses }
 *   GET    /api/sfx-library/semantic                     语义模型此刻的状态: { state, model, bytes, total, error, files }
 *   POST   /api/sfx-library/semantic/cancel             停掉正在下的模型下载: { ok, stopped, state }
 *   GET    /api/sfx-library/saved-filters               保存的筛选（命名的一套条件，随时切回）: { filters: [{ id, name, filter, createdAt }] }
 *   POST   /api/sfx-library/saved-filters  { name, filter }  存一条: { ok, filter: { id, name, filter, createdAt } }
 *   DELETE /api/sfx-library/saved-filters/<id> { root? }     删一条（面板上的「一键清空」）: { ok, removed }
 *
 * The index itself is the one HAISFX kept; the code below is that code, moved here whole.
 */

/**
 * 全局素材库（JSON 版）。
 *
 * 落盘结构（`<appDir>/data/library/`）：
 *   assets.json            { assetId: {id,name,path,kind,duration,meta,createdAt,ucsCatId,size,mtime} }
 *   tags.json              { assetId: ["标签", ...] }
 *   ai-tags.json           { assetId: ["AI 标签", ...] }
 *   analyses.json          { assetId: {duration,sampleRate,channels,rms,peakOffset,analyzedAt} }  ← 摘要，启动必读
 *   failures.json          { assetId: {error,failedAt} }
 *   roots.json             [{path,recursive,lastScanAt,lastRootMtime,createdAt}]
 *   detail/00.json … ff.json   { assetId: {peaks: base64(f32), embedding: [...]} }              ← 按需加载
 *
 * 为什么不把 peaks 塞进 analyses.json：
 *   65,136 条素材的波形是 66.7MB 二进制，JSON 数字数组会膨胀到 400MB+；
 *   转 base64 分 256 片存，每次只读用得到的那几片（约 0.5MB/片）。
 *
 * 全文检索不再维护 FTS5 倒排表：素材库本来就整份在内存里，
 * 直接做「全词命中 + 字段加权」的线性扫描（6.5 万条约 20~50ms），
 * 省掉了原来 6.5 万行的索引表与 80 分钟级的重建风险。
 *
 * 目录 / 标签筛选是另一条路，也是原来最贵的一条：外壳那边只能「把整库翻 33 页
 * 读进来，再本地筛」（侧车没有 folder/tag 查询）。这里按 revision 记忆化两张
 * 倒排（目录 → id、标签 → id，目录含每一级祖先），筛选变成一次 id 取回；
 * 失效口径与检索缓存同一个（`bump()`）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

import { JournaledMap, JsonFile, readJsonSync, registerStoreProvider, writeJsonAtomicSync } from './lib/json-store.mjs'
import {
  fileFingerprint,
  walkMediaFiles,
  isAudioPath,
  isVideoPath,
  extensionOf,
  belongsToRoot,
} from './lib/media-files.mjs'
import { HttpError, json, readJson } from './http.mjs'
import { planImport } from './lib/sfx-import-plan.mjs'
import { isEagleLibrary, readEagleFolders, scanEagleLibraryCached, scanEagleLibraryParallel, invalidateEagleLibraryCache, createEagleFolder } from './lib/eagle-library.mjs'
import { sendMedia } from './media.mjs'
import { waveformOfFile } from './derived.mjs'
import { readSettings } from './keys.mjs'
import { backfillTextEmbeddings, cancelSemanticModel, cos, embedQuery, semanticState } from './sfx-semantic.mjs'
import { sharedHome } from '../../src/locations.mjs'
import { LocalError } from '../../src/local-errors.mjs'
import { readSavedFilters, removeSavedFilter, saveSavedFilter, savedFiltersFile } from '../../src/library-saved-filters.mjs'

/** 分析详情分片数（每片约 254 条素材） */
const DETAIL_SHARDS = 256
/** 常驻内存的分片上限：时间线可见片段通常只跨几片 */
const DETAIL_CACHE_LIMIT = 24

/* 两套库共用同一套扫描 / 索引代码与面板，但各有自己的源文件夹与可见数据：
   sfx = 我的音效，music = 本地音乐库。异步上下文跟随请求，不会在 await 之间串库。 */
const scopeStore = new AsyncLocalStorage()
const currentScope = () => scopeStore.getStore() ?? 'sfx'
const rootsFile = () => (currentScope() === 'music' ? state.musicRoots : state.roots)
/** 保存的筛选存在哪：跟 tags.json 同级，两套库各存各的（跟 roots.json 一个口径） */
const savedFiltersAt = () => savedFiltersFile(state.dirs.library, currentScope())

const state = {
  ready: false,
  dirs: { root: '', library: '', detail: '' },
  assets: null,
  tags: null,
  aiTags: null,
  analyses: null,
  failures: null,
  roots: null,
  musicRoots: null,
  /** 每次素材 / 标签改动自增，用于让派生缓存失效 */
  revision: 0,
  searchCache: null,
  signatureCache: null,
  filterIndex: null,
  pathIndex: null,
  detailStores: new Map(),
  detailClock: 0,
}

// ---------------------------------------------------------------- 初始化

function init(root) {
  const dataRoot = path.join(root, 'data')
  const library = path.join(dataRoot, 'library')
  const detail = path.join(library, 'detail')
  state.dirs = { root: dataRoot, library, detail }
  fs.mkdirSync(detail, { recursive: true })
  // 分析分片是懒创建 + LRU 淘汰的：淘汰过一次的实例会退出 json-store 的全局
  // 名单，靠这条旁路保证「当前仍在缓存里的分片」一定能被退出收尾 flushAll 照顾到
  if (!state.unregisterStoreProvider) {
    state.unregisterStoreProvider = registerStoreProvider(() => [...state.detailStores.values()])
  }

  state.assets = new JournaledMap(path.join(library, 'assets.json'))
  state.tags = new JournaledMap(path.join(library, 'tags.json'))
  state.aiTags = new JournaledMap(path.join(library, 'ai-tags.json'))
  state.analyses = new JournaledMap(path.join(library, 'analyses.json'))
  state.failures = new JournaledMap(path.join(library, 'failures.json'))
  state.roots = new JsonFile(path.join(library, 'roots.json'), [])
  state.musicRoots = new JsonFile(path.join(library, 'music-roots.json'), [])
  state.ready = true
}

function ensureReady() {
  if (!state.ready) throw new Error('素材库尚未初始化（init 未执行）')
}

function bump() {
  state.revision++
  state.searchCache = null
  state.signatureCache = null
  state.filterIndex = null
  state.pathIndex = null
}

function dataDir() {
  return state.dirs.root
}

// ---------------------------------------------------------------- 工具

function nowIso() {
  return new Date().toISOString()
}

function parseJsonOrNull(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** RFC 7396 merge-patch（等价 SQLite json_patch(target, patch)） */
function mergePatch(target, patch) {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return patch
  if (typeof target !== 'object' || target === null || Array.isArray(target)) target = {}
  const out = { ...target }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key]
    else out[key] = mergePatch(out[key], value)
  }
  return out
}

function parseAssetKind(raw) {
  return ['audio', 'video', 'image', 'other'].includes(raw) ? raw : 'other'
}

function sameList(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** 素材对外结构（**不含 mtime**：内部指纹字段不往外送，与 SQLite 版返回结构一致） */
function toPublicAsset(row) {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    kind: parseAssetKind(row.kind),
    duration: row.duration ?? 0,
    meta: row.meta ?? null,
    createdAt: row.createdAt,
    ucsCatId: row.ucsCatId ?? '',
    size: row.size ?? 0,
  }
}

// ---------------------------------------------------------------- 分析详情分片

function shardKeyOf(assetId) {
  let h = 0x811c9dc5
  for (let i = 0; i < assetId.length; i++) {
    h ^= assetId.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h & 0xff).toString(16).padStart(2, '0')
}

/**
 * 取分片（LRU 淘汰：超上限的片先压缩落盘再释放）。
 *
 * 顺序很关键：**先登记 + 打时间戳，再淘汰**。旧代码在新建分支里先 `set` 进 map
 * 就调 `evictDetailStore()`，此时新片的 `__touched` 还是 undefined（按 0 算），
 * 会被判成「最旧」——刚创建的片把自己淘汰并 dispose 掉，紧接着又被塞回 map，
 * 于是缓存只增不减（6.5 万库实测 256 个分片全部常驻，上限常量形同虚设）。
 */
function detailStore(key) {
  let store = state.detailStores.get(key)
  if (!store) {
    store = new JournaledMap(path.join(state.dirs.detail, `${key}.json`))
    store.load()
    state.detailStores.set(key, store)
    store.__touched = ++state.detailClock
    if (state.detailStores.size > DETAIL_CACHE_LIMIT) evictDetailStore()
    return store
  }
  store.__touched = ++state.detailClock
  return store
}

function evictDetailStore() {
  let oldestKey = null
  let oldest = Infinity
  for (const [key, store] of state.detailStores) {
    const touched = store.__touched ?? 0
    // 刚刚被访问的那一篇永不淘汰：调用者马上就要用它
    if (touched >= state.detailClock) continue
    if (touched < oldest) {
      oldest = touched
      oldestKey = key
    }
  }
  if (oldestKey === null) return
  const store = state.detailStores.get(oldestKey)
  state.detailStores.delete(oldestKey)
  store.dispose()
}

/**
 * 顺着分片走一遍每条分析详情：同一片只 load 一次。
 *
 * 为什么不能按 id 小批地取：256 片、常驻上限 24 片，一批 32 个 id 几乎横跨几十片，
 * 每批都在 LRU 里反复换入换出，等于每批重读重解析几十 MB JSON（6 万素材库实测：
 * 空载 1 核、400MB/s 读盘、1GB 常驻）。先按片归组再逐片走，磁盘只碰一次。
 * @param {(store: JournaledMap, ids: string[]) => void | Promise<void>} visit
 */
async function forEachAnalysesShard(visit) {
  ensureReady()
  /** @type {Map<string, string[]>} */
  const byShard = new Map()
  for (const id of state.analyses.keys()) {
    const key = shardKeyOf(id)
    const group = byShard.get(key)
    if (group) group.push(id)
    else byShard.set(key, [id])
  }
  for (const [key, ids] of byShard) {
    if (!ids.length) continue
    await visit(detailStore(key), ids)
  }
}

/** 素材总条数（两套库合计）：文本向量补齐的「有没有新东西」只按它判断，不必读分片 */
function assetCount() {
  ensureReady()
  return state.assets.size
}

/** 文本向量全量补齐跑完的记号：素材条数没变就不再逐片扫一遍 */
function textBackfillMarkFile() {
  return path.join(state.dirs.library, 'text-backfill.json')
}

function readTextBackfillMark() {
  ensureReady()
  const mark = readJsonSync(textBackfillMarkFile(), null)
  return mark && typeof mark.assets === 'number' ? mark : null
}

function writeTextBackfillMark(assets) {
  ensureReady()
  try {
    writeJsonAtomicSync(textBackfillMarkFile(), { assets, at: new Date().toISOString() })
  } catch {
    /* 记号写不下只是下次多扫一遍 */
  }
}

function encodePeaks(peaks) {
  if (!Array.isArray(peaks) || !peaks.length) return ''
  const f32 = Float32Array.from(peaks)
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString('base64')
}

function decodePeaks(base64) {
  if (!base64) return []
  const buf = Buffer.from(base64, 'base64')
  const count = buf.length >> 2
  const out = new Array(count)
  for (let i = 0; i < count; i++) out[i] = buf.readFloatLE(i * 4)
  return out
}

/**
 * 批量写入分析详情（peaks + embedding）。按分片归组后一次写一片，
 * 首刷几万条时不会变成几万次同步 IO。
 */
function writeDetailMany(items) {
  /** @type {Map<string, Array<[string, object]>>} */
  const writes = new Map()
  /** @type {Map<string, string[]>} */
  const removes = new Map()
  for (const item of items) {
    const assetId = item.assetId
    const hasPeaks = Array.isArray(item.peaks) && item.peaks.length > 0
    const hasEmbedding = Array.isArray(item.embedding) && item.embedding.length > 0
    const hasTextEmbedding = Array.isArray(item.textEmbedding) && item.textEmbedding.length > 0
    const key = shardKeyOf(assetId)
    if (!hasPeaks && !hasEmbedding && !hasTextEmbedding) {
      const list = removes.get(key) ?? []
      list.push(assetId)
      removes.set(key, list)
      continue
    }
    // setMany 整条替换：补写一种向量时必须带上另一种，否则音色指纹/文本向量互相抹掉
    const entry = { ...(detailStore(key).get(assetId) ?? {}) }
    if (hasPeaks) entry.peaks = encodePeaks(item.peaks)
    if (hasEmbedding) entry.embedding = item.embedding
    if (hasTextEmbedding) entry.textEmbedding = item.textEmbedding
    const list = writes.get(key) ?? []
    list.push([assetId, entry])
    writes.set(key, list)
  }
  for (const [key, list] of writes) detailStore(key).setMany(list)
  for (const [key, list] of removes) detailStore(key).deleteMany(list)
}

/** 写入一条分析详情 */
function writeDetail(assetId, detail) {
  writeDetailMany([{ assetId, ...detail }])
}

function deleteDetail(assetId) {
  const store = detailStore(shardKeyOf(assetId))
  store.delete(assetId)
}

// ---------------------------------------------------------------- 读

const sortedCaches = { sfx: null, music: null }
const sortedRevs = { sfx: -1, music: -1 }

/** 这套库自己的素材：建索引时打上来源库；老条目没有 scope，一直是「我的音效」 */
function inScope(row) {
  return (row?.scope ?? 'sfx') === currentScope()
}

function sortedAssets() {
  ensureReady()
  const scope = currentScope()
  if (sortedCaches[scope] && sortedRevs[scope] === state.revision) return sortedCaches[scope]
  const list = [...state.assets.values()].filter((row) => inScope(row))
  list.sort((a, b) => {
    const ca = a.createdAt ?? ''
    const cb = b.createdAt ?? ''
    if (ca !== cb) return ca < cb ? -1 : 1
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  })
  sortedCaches[scope] = list
  sortedRevs[scope] = state.revision
  return list
}

function readTagMap(store) {
  const map = {}
  for (const [id, list] of store.entries()) {
    if (Array.isArray(list) && list.length) map[id] = list
  }
  return map
}

function readAnalysesSummary() {
  const map = {}
  for (const [id, row] of state.analyses.entries()) {
    map[id] = {
      assetId: id,
      duration: row.duration ?? 0,
      sampleRate: row.sampleRate ?? 0,
      channels: row.channels ?? 0,
      peaks: [],
      rms: row.rms ?? 0,
      peakOffset: row.peakOffset ?? 0,
      embedding: [],
      analyzedAt: row.analyzedAt,
    }
  }
  return map
}

function readLibrary() {
  ensureReady()
  return {
    assets: sortedAssets().map(toPublicAsset),
    tags: readTagMap(state.tags),
    aiTags: readTagMap(state.aiTags),
    analyses: readAnalysesSummary(),
    failedAnalyses: readFailures(),
  }
}

/** load_library 默认每页条数：单帧 < 8MB（D-26 消灭 68MB 大帧） */
const DEFAULT_LIBRARY_PAGE = 2000

/** 只取给定 id 集合的标签映射（保证分页帧只包含本页条目，单帧不膨胀） */
function readTagMapForIds(store, ids) {
  const map = {}
  for (const id of ids) {
    const list = store.get(id)
    if (Array.isArray(list) && list.length) map[id] = list
  }
  return map
}

/** 只取给定 id 集合的分析摘要（同 readAnalysesSummary 的口径，但按 id 过滤） */
function readAnalysesSummaryForIds(ids) {
  const map = {}
  for (const id of ids) {
    const row = state.analyses.get(id)
    if (!row) continue
    map[id] = {
      assetId: id,
      duration: row.duration ?? 0,
      sampleRate: row.sampleRate ?? 0,
      channels: row.channels ?? 0,
      peaks: [],
      rms: row.rms ?? 0,
      peakOffset: row.peakOffset ?? 0,
      embedding: [],
      analyzedAt: row.analyzedAt,
    }
  }
  return map
}

/** 只取给定 id 集合的解析失败记录 */
function readFailuresForIds(ids) {
  const map = {}
  for (const id of ids) {
    const row = state.failures.get(id)
    if (row) map[id] = { error: row.error, failedAt: row.failedAt }
  }
  return map
}

/**
 * 分页读取全局素材库（D-26：消灭 68MB 大帧）。
 *
 * 旧 `readLibrary()` 一次返回全量（assets+tags+aiTags+analyses+failedAnalyses），
 * 实测 6.5 万条单帧 68MB，触发 Qt 侧 >64MB 缓冲丢弃 + bridge 60s 超时，
 * 导致素材库面板「尚未导入素材」、6.5 万条全部不可见。
 *
 * 改为分页：传 `{offset, limit}`，返回
 *   { items, total, hasMore, tags, aiTags, analyses, failedAnalyses }
 * 其中 items 是本页 asset 切片；maps 只含本页 asset 的键（语义与整库一致，
 * 键 = assetId），保证单帧 < 8MB。不传参 / 非法参数时 offset=0、limit=2000。
 * 翻页拼合（items 拼接 + maps 合并）后等价于旧 `readLibrary()`。
 */
function readLibraryPage(offset, limit) {
  ensureReady()
  const offsetN = Number.isInteger(offset) && offset >= 0 ? offset : 0
  const limitN = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_LIBRARY_PAGE
  const all = sortedAssets()
  const total = all.length
  const slice = all.slice(offsetN, offsetN + limitN)
  const items = slice.map(toPublicAsset)
  const ids = slice.map((asset) => asset.id)
  return {
    items,
    total,
    hasMore: offsetN + items.length < total,
    tags: readTagMapForIds(state.tags, ids),
    aiTags: readTagMapForIds(state.aiTags, ids),
    analyses: readAnalysesSummaryForIds(ids),
    failedAnalyses: readFailuresForIds(ids),
  }
}

/**
 * 按 id 精确读取素材（含 tags/aiTags/analyses/failedAnalyses 摘要），
 * 返回结构与 readLibraryPage 一致（items + 四张按 id 的 map）。
 *
 * 用途：分页载入后，全文/语义检索命中的 id 可能落在尚未载入的页里——
 * LibraryPanel 只按页把素材并进 project.assets，回填完成前，直接拿命中 id 与
 * 已载入集合求交会漏掉未载入页的命中。用本命令把「命中的那批」补齐，
 * 保证搜索结果在回填完成前也完整。未登记的 id 静默跳过（与其它读一致）。
 */
function readAssetsByIds(ids) {
  ensureReady()
  const wanted = (Array.isArray(ids) ? ids : []).filter((id) => state.assets.has(id))
  return {
    items: wanted.map((id) => toPublicAsset(state.assets.get(id))),
    total: wanted.length,
    hasMore: false,
    tags: readTagMapForIds(state.tags, wanted),
    aiTags: readTagMapForIds(state.aiTags, wanted),
    analyses: readAnalysesSummaryForIds(wanted),
    failedAnalyses: readFailuresForIds(wanted),
  }
}

function readFailures() {
  const map = {}
  for (const [id, row] of state.failures.entries()) {
    map[id] = { error: row.error, failedAt: row.failedAt }
  }
  return map
}

/** 按 id 批量取完整分析（peaks / embedding 可选），分片按需加载 */
function readAnalysesByIds(assetIds, { withPeaks, withEmbedding, withTextEmbedding } = {}) {
  ensureReady()
  const out = {}
  const byShard = new Map()
  for (const id of assetIds ?? []) {
    if (!state.analyses.has(id)) continue
    const key = shardKeyOf(id)
    let group = byShard.get(key)
    if (!group) {
      group = []
      byShard.set(key, group)
    }
    group.push(id)
  }
  for (const [key, ids] of byShard) {
    const store = detailStore(key)
    for (const id of ids) {
      const summary = state.analyses.get(id) ?? {}
      const detail = store.get(id) ?? {}
      out[id] = {
        assetId: id,
        duration: summary.duration ?? 0,
        sampleRate: summary.sampleRate ?? 0,
        channels: summary.channels ?? 0,
        peaks: withPeaks ? decodePeaks(detail.peaks) : [],
        rms: summary.rms ?? 0,
        peakOffset: summary.peakOffset ?? 0,
        embedding: withEmbedding && Array.isArray(detail.embedding) ? detail.embedding : [],
        textEmbedding: withTextEmbedding && Array.isArray(detail.textEmbedding) ? detail.textEmbedding : [],
        analyzedAt: summary.analyzedAt,
      }
    }
  }
  return out
}

/**
 * The peaks of a sound that has only its duration summary (Eagle imports carry duration from `metadata.json`, not a
 * waveform): worked out once from its own file with ffmpeg, then kept in the same detail shard every other waveform
 * lives in. Requests for the same sound share one reading.
 */
const generatingPeaks = new Map()

function analysisWithPeaks(assetId) {
  const held = readAnalysesByIds([assetId], { withPeaks: true, withEmbedding: false })[assetId]
  if (held?.peaks?.length) return Promise.resolve(held)
  let pending = generatingPeaks.get(assetId)
  if (!pending) {
    pending = (async () => {
      const row = state.assets.get(assetId)
      if (!row?.path || !isAudioPath(row.path) || !fs.existsSync(row.path)) return held ?? null
      const wave = await waveformOfFile(row.path)
      if (!wave.peaks?.length) return held ?? null
      const previous = state.analyses.get(assetId) ?? {}
      const duration = wave.duration > 0 ? wave.duration : (previous.duration || row.duration || 0)
      writeAnalysis({
        assetId,
        duration,
        sampleRate: previous.sampleRate || 8000,
        channels: previous.channels || 1,
        rms: previous.rms ?? 0,
        peakOffset: previous.peakOffset ?? 0,
        peaks: wave.peaks,
        analyzedAt: new Date().toISOString(),
      })
      return readAnalysesByIds([assetId], { withPeaks: true, withEmbedding: false })[assetId] ?? null
    })().catch(() => held ?? null).finally(() => generatingPeaks.delete(assetId))
    generatingPeaks.set(assetId, pending)
  }
  return pending
}

/** Read a page's analyses, filling the waveforms an import left out (only for the ids actually asked for). */
async function analysesWithPeaks(ids) {
  const found = readAnalysesByIds(ids, { withPeaks: true, withEmbedding: false })
  const missing = ids.filter((id) => !found[id]?.peaks?.length)
  if (!missing.length) return found
  const added = await Promise.all(missing.map((id) => analysisWithPeaks(id)))
  for (const analysis of added) {
    if (analysis?.peaks?.length) found[analysis.assetId] = analysis
  }
  return found
}

// ---------------------------------------------------------------- 写

/**
 * 增量写入全局素材库。保留 SQLite 版的三条非覆盖语义：
 * - meta 走 merge-patch（后台补写的 thumbnail / BWF 键不被抹掉）
 * - ucsCatId 空串不覆盖既有分类
 * - `ucs:` 前缀标签是系统命名空间，覆盖式标签同步时不清掉
 */
function upsertLibrary(data) {
  ensureReady()
  const list = data.assets ?? []
  const tagMap = data.tags ?? {}
  const aiMap = data.aiTags ?? {}
  const analysisMap = data.analyses ?? {}
  if (!list.length) return

  const assetRows = []
  for (const asset of list) {
    if (!asset || !asset.id) continue
    // 指纹现采：前端拿不到任意路径的 mtime
    const [mtime, size] = fileFingerprint(asset.path ?? '')
    const existing = state.assets.get(asset.id)
    const meta = mergePatch(existing?.meta ?? {}, asset.meta ?? null)
    // ucs 空串保护
    let ucs = asset.ucsCatId ?? ''
    if (!ucs && existing) ucs = existing.ucsCatId ?? ''
    assetRows.push([asset.id, {
      id: asset.id,
      name: asset.name,
      path: asset.path,
      kind: asset.kind,
      duration: asset.duration ?? 0,
      meta,
      createdAt: asset.createdAt,
      ucsCatId: ucs,
      size,
      mtime,
    }])
  }
  state.assets.setMany(assetRows)

  const tagWrites = []
  const tagRemoves = []
  const aiWrites = []
  const aiRemoves = []
  for (const asset of list) {
    if (!asset || !asset.id) continue
    // 覆盖式写标签：旧的普通标签删掉，ucs: 系统标签保留
    const prev = state.tags.get(asset.id) ?? []
    const next = prev.filter((tag) => typeof tag === 'string' && tag.startsWith('ucs:'))
    for (const raw of tagMap[asset.id] ?? []) {
      const tag = String(raw).trim()
      if (!tag || next.includes(tag)) continue
      next.push(tag)
    }
    if (next.length) {
      if (!sameList(prev, next)) tagWrites.push([asset.id, next])
    } else if (prev.length) {
      tagRemoves.push(asset.id)
    }

    const aiNext = []
    for (const raw of aiMap[asset.id] ?? []) {
      const tag = String(raw).trim()
      if (tag && !aiNext.includes(tag)) aiNext.push(tag)
    }
    const aiPrev = state.aiTags.get(asset.id) ?? []
    if (aiNext.length) {
      if (!sameList(aiPrev, aiNext)) aiWrites.push([asset.id, aiNext])
    } else if (aiPrev.length) {
      aiRemoves.push(asset.id)
    }
  }
  state.tags.setMany(tagWrites)
  state.tags.deleteMany(tagRemoves)
  state.aiTags.setMany(aiWrites)
  state.aiTags.deleteMany(aiRemoves)

  writeAnalyses(Object.values(analysisMap))

  bump()
}

/**
 * 批量写分析：摘要进 analyses.json、peaks / embedding 进分片。
 * 首刷几千条时按批写（每条都同步写一次日志会明显拖慢导入）。
 */
function writeAnalyses(list) {
  const summaries = []
  const details = []
  const durationUpdates = []
  for (const analysis of list) {
    if (!analysis || !analysis.assetId) continue
    const id = analysis.assetId
    summaries.push([id, {
      duration: analysis.duration ?? 0,
      sampleRate: analysis.sampleRate ?? 0,
      channels: analysis.channels ?? 0,
      rms: analysis.rms ?? 0,
      peakOffset: analysis.peakOffset ?? 0,
      analyzedAt: analysis.analyzedAt,
    }])
    details.push(analysis)
    // 解析出来的时长回填素材行，避免下次启动再判断「要不要解析」。
    // 只在真解析出时长（>0）时回填：工程里合并进来的摘要条目 duration 可能是 0，
    // 无脑覆盖会把已经知道时长的素材重置成 0。
    const row = state.assets.get(id)
    const duration = analysis.duration
    if (row && typeof duration === 'number' && duration > 0 && row.duration !== duration) {
      durationUpdates.push([id, { ...row, duration }])
    }
  }
  if (!summaries.length) return 0
  state.analyses.setMany(summaries)
  writeDetailMany(details)
  if (durationUpdates.length) state.assets.setMany(durationUpdates)
  bump()
  return summaries.length
}

/** 写一条分析 */
function writeAnalysis(analysis) {
  return writeAnalyses([analysis]) > 0
}

/** 批量写分析（media.cjs 的解析结果落盘走这条） */
function upsertAnalyses(analyses) {
  ensureReady()
  return writeAnalyses(analyses)
}

/** 只合并传入的键，不动既有字段；素材未登记时静默跳过，绝不新增行 */
function patchAssetsMeta(patches) {
  ensureReady()
  let touched = 0
  for (const [assetId, patch] of patches) {
    if (!patch || !Object.keys(patch).length) continue
    const row = state.assets.get(assetId)
    if (!row) continue
    state.assets.set(assetId, { ...row, meta: { ...(row.meta ?? {}), ...patch } })
    touched++
  }
  if (touched) bump()
  return touched
}

function updateAssetDurations(durations) {
  ensureReady()
  let touched = 0
  for (const [assetId, duration] of durations) {
    const row = state.assets.get(assetId)
    if (!row || row.duration === duration) continue
    state.assets.set(assetId, { ...row, duration })
    touched++
  }
  if (touched) bump()
  return touched
}

function recordAnalysisFailures(failures) {
  ensureReady()
  const failedAt = Math.floor(Date.now() / 1000)
  let touched = 0
  for (const [assetId, error] of failures) {
    state.failures.set(assetId, { error, failedAt })
    touched++
  }
  if (touched) bump()
  return touched
}

function clearAnalysisFailures() {
  ensureReady()
  const ids = [...state.failures.keys()]
  for (const id of ids) state.failures.delete(id)
  if (ids.length) bump()
  return ids.length
}

/**
 * 批量打 / 改 UCS 分类：写字段 + 双写 `ucs:<cat_id>` 标签。
 * 空串 = 取消分类。返回实际发生变化的条目数。
 */
function setAssetsUcs(items) {
  ensureReady()
  let changed = 0
  for (const item of items ?? []) {
    const assetId = item.assetId
    const catId = item.catId ?? ''
    const row = state.assets.get(assetId)
    if (row && (row.ucsCatId ?? '') !== catId) {
      state.assets.set(assetId, { ...row, ucsCatId: catId })
      changed++
    }
    const prev = state.tags.get(assetId) ?? []
    const next = prev.filter((tag) => !String(tag).startsWith('ucs:'))
    if (catId) next.unshift(`ucs:${catId}`)
    if (!sameList(prev, next)) {
      if (next.length) state.tags.set(assetId, next)
      else state.tags.delete(assetId)
    }
  }
  if (changed) bump()
  return changed
}

/** 手动标签的规矩：单条最长 64 字、每个素材最多 32 个（Eagle 的重标签用户也够用，异常输入不至于撑爆索引） */
const TAG_MAX_LENGTH = 64
const TAGS_PER_ASSET_MAX = 32

/**
 * 手动标签的窄化：trim、丢空、去重、截断超长。
 * `ucs:` 是 UCS 分类的系统标签，只能由 setAssetsUcs 写，手动入口一律丢弃。
 */
function cleanTags(rawList) {
  const out = []
  for (const raw of Array.isArray(rawList) ? rawList : []) {
    const tag = String(raw ?? '').trim()
    if (!tag || tag.startsWith('ucs:')) continue
    const clipped = tag.length > TAG_MAX_LENGTH ? tag.slice(0, TAG_MAX_LENGTH) : tag
    if (out.includes(clipped) || out.length >= TAGS_PER_ASSET_MAX) continue
    out.push(clipped)
  }
  return out
}

/**
 * 给一批素材加 / 去 / 覆盖标签（Eagle 式的自定义标签）。
 *
 * mode：`add`（缺省，追加）、`remove`（去掉给定标签）、`replace`（整体覆盖用户标签）。
 * `ucs:` 系统标签在任何模式下都原样保留在数组最前面，与本文件既有「标签双写」口径一致。
 * 不存在的 id、别的 scope 的 id 静默跳过：批量打标时一条坏 id 不该让整批失败。
 *
 * @param {{ids?: unknown, tags?: unknown, mode?: unknown}} body
 */
function setAssetTags(body) {
  ensureReady()
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id) => typeof id === 'string' && id) : []
  const incoming = cleanTags(body?.tags)
  const mode = body?.mode === 'remove' || body?.mode === 'replace' ? body.mode : 'add'
  let changed = 0
  for (const id of ids) {
    const row = state.assets.get(id)
    if (!row || !inScope(row)) continue
    const prev = state.tags.get(id) ?? []
    const system = prev.filter((tag) => String(tag).startsWith('ucs:'))
    const mine = prev.filter((tag) => !String(tag).startsWith('ucs:'))
    let user
    if (mode === 'replace') {
      user = [...incoming]
    } else if (mode === 'remove') {
      user = mine.filter((tag) => !incoming.includes(tag))
    } else {
      user = [...mine]
      for (const tag of incoming) if (!user.includes(tag)) user.push(tag)
    }
    const next = [...system, ...user]
    if (sameList(prev, next)) continue
    if (next.length) state.tags.set(id, next)
    else state.tags.delete(id)
    changed += 1
  }
  if (changed) bump()
  return { changed, version: state.revision }
}

function dropAsset(assetId) {
  state.assets.delete(assetId)
  state.tags.delete(assetId)
  state.aiTags.delete(assetId)
  state.analyses.delete(assetId)
  state.failures.delete(assetId)
  deleteDetail(assetId)
}

function deleteLibraryAssets(assetIds) {
  ensureReady()
  if (!assetIds || !assetIds.length) return 0
  for (const id of assetIds) dropAsset(id)
  bump()
  return assetIds.length
}

/** 按路径删除素材（增量同步「文件被删了」走这条），返回被删的 asset id */
function deleteLibraryAssetsByPaths(paths) {
  ensureReady()
  if (!paths || !paths.length) return []
  const index = pathIndex()
  const removed = []
  for (const p of paths) {
    const id = index.get(p)
    if (!id) continue
    dropAsset(id)
    removed.push(id)
  }
  if (removed.length) bump()
  return removed
}

function pathIndex() {
  if (state.pathIndex) return state.pathIndex
  const map = new Map()
  for (const [id, row] of state.assets.entries()) {
    if (row && row.path) map.set(row.path, id)
  }
  state.pathIndex = map
  return map
}

// ---------------------------------------------------------------- 源文件夹 / 增量同步

function readLibraryRoots() {
  ensureReady()
  return rootsFile().load().map((row) => ({
    path: row.path,
    recursive: row.recursive !== false,
    lastScanAt: row.lastScanAt ?? '',
    lastRootMtime: row.lastRootMtime ?? 0,
    eagle: isEagleLibrary(row.path),
  }))
}

function upsertLibraryRoot(rootPath, recursive) {
  ensureReady()
  rootsFile().update((list) => {
    const found = list.find((row) => row.path === rootPath)
    if (found) {
      found.recursive = recursive !== false
      return
    }
    list.push({
      path: rootPath,
      recursive: recursive !== false,
      lastScanAt: '',
      lastRootMtime: 0,
      createdAt: nowIso(),
    })
  })
}

function deleteLibraryRoot(rootPath) {
  ensureReady()
  rootsFile().update((list) => {
    const at = list.findIndex((row) => row.path === rootPath)
    if (at >= 0) list.splice(at, 1)
  })
}

function touchLibraryRoot(rootPath) {
  const [mtime] = fileFingerprint(rootPath)
  rootsFile().update((list) => {
    const found = list.find((row) => row.path === rootPath)
    if (!found) return
    found.lastScanAt = nowIso()
    found.lastRootMtime = mtime
  })
}

/** 路径 → [mtime, size]，供增量同步判断「新增 / 改动」 */
function readLibraryFileIndex() {
  ensureReady()
  const map = new Map()
  for (const row of state.assets.values()) {
    if (row && row.path) map.set(row.path, [row.mtime ?? 0, row.size ?? 0])
  }
  return map
}

/** 目录确实存在且可读（stat 失败 / 不是目录都算不可达） */
function directoryExists(p) {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * 人选中的文件夹，按它实际的样子归一：Explorer「复制文件地址」带的外层引号、Windows 偶尔给的 `\\?\`（含 `\\?\UNC\`）
 * 前缀、正斜杠与末尾分隔符都去掉，再 resolve。不是一段像路径的文字时返回 ''。
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeRootPath(raw) {
  let text = typeof raw === 'string' ? raw.trim() : ''
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim()
  }
  if (/^\\\\\?\\UNC\\/i.test(text)) text = `\\\\${text.slice(8)}`
  else if (text.startsWith('\\\\?\\')) text = text.slice(4)
  if (!text || /^[a-zA-Z]:$/.test(text)) return ''
  return path.resolve(text.replace(/[\\/]+$/, ''))
}

/** 同步结果空值（含 skippedRoots，保证返回结构恒定） */
function emptySyncDiff() {
  return { added: [], changed: [], removed: [], scanned: 0, skippedRoots: [] }
}

/**
 * 增量同步：扫描已登记的源文件夹，返回新增 / 改动 / 删除。快速路径全跳过。
 *
 * **不可达的源文件夹绝不参与删除检测**（数据丢失事故的根因）：
 * 移动硬盘 / U 盘 / 网络盘没挂载，或盘符变了，`statSync` 对根下每个文件都失败，
 * `fileFingerprint` 一律返回 `[0, 0]`；旧代码把「mtime === 0」当成「文件被删」，
 * 于是一次拔盘就把整库素材从 assets.json 抹掉，而且没有备份、不可恢复。
 * 现在这些根会进 `skippedRoots`，调用方拿去提示用户「盘没插好」，数据一条不动。
 */
/** Eagle rows read during the most recent walk, handed straight to `indexLibrary` (no second metadata pass). */
let eagleRowsOfLastSync = new Map()

function syncLibraryRoots(force) {
  ensureReady()
  eagleRowsOfLastSync = new Map()
  const roots = readLibraryRoots()
  if (!force) {
    let unchanged = roots.length > 0
    for (const root of roots) {
      const [currentMtime] = fileFingerprint(root.path)
      if (root.lastScanAt === '' || currentMtime > root.lastRootMtime) {
        unchanged = false
        break
      }
    }
    if (unchanged) {
      // 快速路径也要推进 lastScanAt：本轮确已逐根核对过「无变化」，不 touch 会让
      // 协调器拿「lastScanAt 没动」误判成目录不可达（无变化刷新是最常见场景）。
      // 但不可达的根不打时间戳（与完整路径同一原则）：盘掉了 fingerprint 返回 [0,0]
      // 照样过 mtime 检查，touch 它等于谎报已同步，协调器就再也看不出盘掉了
      for (const root of roots) {
        if (directoryExists(root.path)) touchLibraryRoot(root.path)
      }
      return emptySyncDiff()
    }
  }

  const index = readLibraryFileIndex()
  const added = []
  const changed = []
  const removed = []
  const skippedRoots = []
  let scanned = 0
  const seen = new Set()

  for (const root of roots) {
    const reachable = directoryExists(root.path)
    if (!reachable) {
      // 盘没插 / 网盘掉线 / 盘符变了：这一轮对它的索引一个字都不改
      skippedRoots.push(root.path)
      console.warn(`[haisfx:library] 源文件夹不可达，本轮跳过（不参与删除检测）：${root.path}`)
      continue
    }
    /* Eagle already knows every audio file beside its `.info/metadata.json`.
       Walking the whole `.library` as a generic tree made one import read the
       same 60k items twice and stat every thumbnail and metadata file too.
       Read the Eagle index once and let it supply paths, names and categories. */
    if (root.eagle) {
      let scannedEagle
      try {
        scannedEagle = scanEagleLibraryCached(root.path)
      } catch (error) {
        /* A broken/unreadable metadata.json must not look like "all files
           were deleted": keep that root's existing index untouched. */
        skippedRoots.push(root.path)
        console.warn(`[haisfx:library] Eagle 元数据不可读，本轮跳过：${root.path}`, error?.message ?? error)
        continue
      }
      for (const item of scannedEagle.items) {
        scanned++
        seen.add(item.path)
        eagleRowsOfLastSync.set(pathKey(item.path), item)
        const fp = index.get(item.path)
        if (!fp) {
          const [, size] = fileFingerprint(item.path)
          added.push({ path: item.path, name: item.name, kind: 'audio', size })
        } else {
          const [mtime, size] = fileFingerprint(item.path)
          if (fp[0] !== mtime || fp[1] !== size) changed.push(item.path)
        }
      }
      continue
    }
    const files = walkMediaFiles(root.path, root.recursive ? 12 : 1)
    for (const f of files) {
      if (!isAudioPath(f.path) && !isVideoPath(f.path)) continue
      scanned++
      seen.add(f.path)
      const fp = index.get(f.path)
      if (!fp) added.push({ path: f.path, name: f.name, kind: f.kind, size: f.size })
      else if (fp[0] !== f.mtime || fp[1] !== f.size) changed.push(f.path)
    }
  }

  // 删除检测：只清理「属于**本轮真正扫到过**的源文件夹、且磁盘上确实没了」的索引项
  const activeRoots = roots.filter((root) => !skippedRoots.includes(root.path))
  for (const p of index.keys()) {
    if (seen.has(p) || !belongsToRoot(p, activeRoots)) continue
    const [mtime] = fileFingerprint(p)
    if (mtime === 0) removed.push(p)
  }

  if (removed.length) deleteLibraryAssetsByPaths(removed)
  // 不可达的根不打时间戳：它这轮根本没被扫过，记 lastScanAt 等于谎报已同步
  for (const root of activeRoots) touchLibraryRoot(root.path)

  return { added, changed, removed, scanned, skippedRoots }
}

// ---------------------------------------------------------------- 检索

/** 只削首尾斜杠，中间一律不动（与 assetFolderTree.normalizeFolderPath 逐字一致） */
const FOLDER_EDGE_SLASHES = /^\/+|\/+$/g

/** 目录路径规范化：trim + 只去掉首尾斜杠 */
function normalizeFolderPath(raw) {
  return String(raw).trim().replace(FOLDER_EDGE_SLASHES, '')
}

/**
 * 素材所属的目录（多归属，**数组形态**）。
 *
 * 窄化规则必须与渲染层 `src/renderer/lib/assetFolderTree.ts` 的 `assetFolders`
 * **逐字一致**（trim / 削首尾 `/` / 规范化后去重 / 丢空串）。两边不一致会导致
 * 同一个库在前后端算出不同目录，表现就是「导入后目录多了 / 少了」，或者签名
 * 永远对不上（每次同步都判定「全变了」）。
 *
 * 必须保持的不变量（渲染层单测已锁死）：
 * ```
 * meta.folders 是数组      → 只走数组分支，**不回退** meta.folder
 * 否则 meta.folder 非空串  → [该项]
 * 否则                     → []
 * ```
 * 也就是说 `{ folders: [], folder: 'X' }` 判成「无归属」。这里刻意**不去修复**
 * 这个组合，否则前后端算出的目录会不一样。
 *
 * 目录倒排（`filterIndex`）用的就是这份数组，所以两边天然同口径：一个库在检索
 * 里出现哪些目录，筛出来就是哪些。
 */
function folderList(meta) {
  if (!meta || typeof meta !== 'object') return []
  const many = meta.folders
  if (Array.isArray(many)) {
    const result = []
    const seen = new Set()
    for (const item of many) {
      if (typeof item !== 'string') continue
      const normalized = normalizeFolderPath(item)
      // 去重放在规范化之后：'A ' 与 'A' 是同一个目录
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      result.push(normalized)
    }
    return result
  }
  const single = meta.folder
  if (typeof single === 'string') {
    const normalized = normalizeFolderPath(single)
    if (normalized) return [normalized]
  }
  return []
}

/** 素材所属目录的检索文本（空格连接，**不转小写**：签名用原样，检索用 toLowerCase）。 */
function folderText(meta) {
  return folderList(meta).join(' ')
}

/**
 * 索引签名：`name|path|tags|folders` **四段**，用 `|` 分隔。
 *
 * 必须与渲染层 `src/renderer/store/studio.ts::searchSignatureFor()` 逐字一致
 * （那边是 `` `${asset.name}|${asset.path}|${(tags ?? []).join(' ')}|${assetFolders(asset).join(' ')}` ``）。
 * 两边算出来一旦不同，后果不是「搜不到东西」，而是签名永远对不上：每轮同步都
 * 判定「全库都变了」，6 万条素材被反复提交一遍（`index_assets_search` 现在是
 * no-op，所以是白跑 IPC + 日志噪音，不是数据损坏，但同样不能留）。
 *
 * 目录段是 T07 引入的：导入不再把目录名写进 tags（消除双份真相），目录名改由
 * 索引侧独立提供，所以它一变就必须触发重新索引——这也正是把目录放进签名、
 * 而不是只放进检索字段的原因。
 *
 * 抽成独立函数并导出：签名是 **cjs ↔ ts 的跨侧约定**，只有让它能被两侧直接
 * 调用，跨侧黄金用例才测得动（否则测试只能抄一份字符串字面量，抄错了也不知道）。
 *
 * @param {{name?: unknown, path?: unknown, meta?: unknown}} row 素材行
 * @param {string} tagsText 标签用空格 join 后的文本（原样，不转小写）
 */
function signatureOf(row, tagsText) {
  const name = row && row.name != null ? row.name : ''
  const assetPath = row && row.path != null ? row.path : ''
  return `${name}|${assetPath}|${tagsText}|${folderText(row && row.meta)}`
}

/**
 * 全库签名：**直接从内存里的素材 + 标签 + 目录算**，不再单独维护签名表。
 * 因此首次同步读回来就是「零差异」，不会再出现「6 万条全量重灌」。
 */
function readSearchSignatures() {
  ensureReady()
  if (state.signatureCache && state.signatureCache.rev === state.revision) {
    return state.signatureCache.pairs
  }
  const pairs = []
  for (const [id, row] of state.assets.entries()) {
    const tagText = (state.tags.get(id) ?? []).join(' ')
    pairs.push([id, signatureOf(row, tagText)])
  }
  state.signatureCache = { rev: state.revision, pairs }
  return pairs
}

function buildSearchCache() {
  if (state.searchCache && state.searchCache.rev === state.revision) return state.searchCache.map
  const map = new Map()
  for (const [id, row] of state.assets.entries()) {
    const tagText = (state.tags.get(id) ?? []).join(' ').toLowerCase()
    map.set(id, {
      name: String(row.name ?? '').toLowerCase(),
      path: String(row.path ?? '').toLowerCase(),
      tags: tagText,
      // 目录名独立成一个字段：目录不是标签（标签侧只留 Eagle 自己的标签），
      // 但它在音效库是强分类信号，必须能被搜到
      folders: folderText(row.meta).toLowerCase(),
      rawName: row.name,
      scope: row.scope ?? 'sfx',
    })
  }
  state.searchCache = { rev: state.revision, map }
  return map
}

function tokenize(keyword) {
  return String(keyword ?? '')
    .split(/\s+/)
    .map((t) => t.replace(/^["']+|["']+$/g, '').replaceAll('*', '').trim().toLowerCase())
    .filter(Boolean)
}

/**
 * 全文检索：所有词都必须命中，按字段加权排序（名称 > 标签 = 目录 > 路径）。
 * 名称前缀命中给最高分，符合「打前两个字就要出结果」的直觉。
 *
 * 目录名与标签同档（4）：目录是音效库最强的分类信号之一，但它是「位置」不是
 * 「描述」，不该压过名称；同时目录名按完整路径拼接，'配乐音效/转场' 里的
 * '转场' 也能命中。
 */
function searchScored(projectKey, keyword, limit) {
  ensureReady()
  const terms = tokenize(keyword)
  if (!terms.length) return []
  const cap = Math.min(Math.max(Math.floor(limit) || 1, 1), 50000)
  const cache = buildSearchCache()
  const scope = currentScope()
  const hits = []
  for (const [id, entry] of cache) {
    if (entry.scope !== scope) continue
    let score = 0
    let matched = true
    for (const term of terms) {
      let s = 0
      if (entry.name.startsWith(term)) s = 10
      else if (entry.name.includes(term)) s = 7
      if (!s) {
        if (entry.tags.includes(term)) s = 4
        else if (entry.folders.includes(term)) s = 4
        else if (entry.path.includes(term)) s = 2
      }
      if (!s) {
        matched = false
        break
      }
      score += s
    }
    if (matched) hits.push([id, score, entry.rawName ?? ''])
  }
  hits.sort((a, b) => b[1] - a[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0))
  return hits.slice(0, cap)
}

function searchAssets(projectKey, keyword, limit) {
  return searchScored(projectKey, keyword, limit).map((hit) => hit[0])
}

// ---------------------------------------------------------------- 布尔检索

/**
 * 布尔表达式（与 `ui/.../lib/query.ts` 同一套语法与优先级）：
 *   转场 AND 重击 NOT 长 / whoosh OR impact / (转场 OR 划过) AND NOT 长
 * 空格默认 AND，支持引号、括号、中英文操作符。这里只做求值，不做打分：
 * 命中集合由 UI 的排序键（或默认 createdAt→name）决定顺序。
 */
const BOOL_AND = new Set(['and', '&&', '且', '并且'])
const BOOL_OR = new Set(['or', '||', '或'])
const BOOL_NOT = new Set(['not', '!', '非', '不含'])

function tokenizeBoolean(input) {
  const tokens = []
  let buffer = ''
  let quoted = false
  const flush = () => {
    const word = buffer.trim()
    buffer = ''
    if (!word) return
    const lower = word.toLowerCase()
    if (BOOL_AND.has(lower)) tokens.push({ kind: 'and' })
    else if (BOOL_OR.has(lower)) tokens.push({ kind: 'or' })
    else if (BOOL_NOT.has(lower)) tokens.push({ kind: 'not' })
    else tokens.push({ kind: 'term', value: lower })
  }
  for (const char of String(input ?? '')) {
    if (char === '"' || char === '“' || char === '”') { quoted = !quoted; continue }
    if (!quoted && (char === ' ' || char === '　' || char === '\t')) { flush(); continue }
    if (!quoted && char === '(') { flush(); tokens.push({ kind: 'open' }); continue }
    if (!quoted && char === ')') { flush(); tokens.push({ kind: 'close' }); continue }
    buffer += char
  }
  flush()
  if (quoted) return null
  /* 相邻 term 之间补 AND（「转场 重击」= 「转场 AND 重击」），与界面解析器逐条一致 */
  const out = []
  for (const token of tokens) {
    const previous = out[out.length - 1]
    const needsAnd = previous && (
      (previous.kind === 'term' && (token.kind === 'term' || token.kind === 'not' || token.kind === 'open'))
      || (previous.kind === 'close' && (token.kind === 'term' || token.kind === 'not' || token.kind === 'open'))
    )
    if (needsAnd) out.push({ kind: 'and' })
    out.push(token)
  }
  return out
}

/** 这串字是不是布尔写法（带 AND/OR/NOT 或括号）；普通词仍走关键词检索 */
function hasBooleanSyntax(input) {
  const tokens = tokenizeBoolean(input)
  /* 引号没闭合（tokenize 返回 null）是坏表达式：交给 parseBoolean 报 400，
     不能降级成普通词搜索 —— 那会静默搜不到，和界面「错误提示」的口径不一致 */
  if (!tokens) return true
  return tokens.some((token) => token.kind !== 'term')
}

/** 递归下降：or → and → not → primary。语法不合法返回 null。 */
function parseBoolean(input) {
  const tokens = tokenizeBoolean(input)
  if (!tokens) return null
  let position = 0
  const peek = () => tokens[position]
  const parsePrimary = () => {
    const token = peek()
    if (!token) return null
    if (token.kind === 'open') {
      position += 1
      const inner = parseOr()
      if (!inner || peek()?.kind !== 'close') return null
      position += 1
      return inner
    }
    if (token.kind === 'not') {
      position += 1
      const child = parsePrimary()
      return child ? { kind: 'not', child } : null
    }
    if (token.kind === 'term') {
      position += 1
      return { kind: 'term', value: token.value }
    }
    return null
  }
  const parseAnd = () => {
    let left = parsePrimary()
    while (left && peek()?.kind === 'and') {
      position += 1
      const right = parsePrimary()
      if (!right) return null
      left = { kind: 'and', left, right }
    }
    return left
  }
  const parseOr = () => {
    let left = parseAnd()
    while (left && peek()?.kind === 'or') {
      position += 1
      const right = parseAnd()
      if (!right) return null
      left = { kind: 'or', left, right }
    }
    return left
  }
  const root = parseOr()
  if (!root || position !== tokens.length) return null
  return root
}

function booleanMatches(node, entry) {
  if (node.kind === 'term') {
    return entry.name.includes(node.value) || entry.path.includes(node.value)
      || entry.tags.includes(node.value) || entry.folders.includes(node.value)
  }
  if (node.kind === 'not') return !booleanMatches(node.child, entry)
  if (node.kind === 'and') return booleanMatches(node.left, entry) && booleanMatches(node.right, entry)
  return booleanMatches(node.left, entry) || booleanMatches(node.right, entry)
}

/** 布尔检索命中的 id：顺序按 `sortedAssets()`（与未筛选列表同一口径） */
function searchBoolean(root, limit) {
  ensureReady()
  const cap = Math.min(Math.max(Math.floor(limit) || 1, 1), 50000)
  const cache = buildSearchCache()
  const scope = currentScope()
  const hits = []
  for (const row of sortedAssets()) {
    const entry = cache.get(row.id)
    if (!entry || entry.scope !== scope) continue
    if (!booleanMatches(root, entry)) continue
    hits.push(row.id)
    if (hits.length >= cap) break
  }
  return hits
}

/** 检索入口：布尔写法走表达式求值，普通词仍走关键词打分。表达式非法直接 400（不静默降级）。 */
function searchIds(keyword, limit) {
  const text = String(keyword ?? '').trim()
  if (!text) return null
  if (!hasBooleanSyntax(text)) return searchAssets('', text, limit)
  const root = parseBoolean(text)
  if (!root) throw new HttpError(400, 'invalid boolean query')
  return searchBoolean(root, limit)
}

// ---------------------------------------------------------------- 筛选维度（颜色）

const COLOR_BUCKETS = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'teal', 'cyan', 'blue', 'indigo',
  'purple', 'magenta', 'pink', 'brown', 'gray', 'black', 'white',
]
const COLOR_BUCKET_SET = new Set(COLOR_BUCKETS)
const ACHROMATIC_MAX_SATURATION = 0.12
const WHITE_MIN_LIGHTNESS = 0.88
const BLACK_MAX_LIGHTNESS = 0.12
const BROWN_MIN_HUE = 15
const BROWN_MAX_HUE = 50
const BROWN_MAX_LIGHTNESS = 0.42
const HUE_STOPS = [
  [42, 'orange'], [50, 'amber'], [75, 'yellow'], [115, 'lime'], [157, 'green'], [182, 'teal'],
  [205, 'cyan'], [232, 'blue'], [262, 'indigo'], [290, 'purple'], [320, 'magenta'], [345, 'pink'],
]

function clampRound(value, min, max) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

function parseHexColor(raw) {
  const text = String(raw ?? '').trim().toLowerCase()
  const short = /^#?([0-9a-f]{3})$/.exec(text)
  if (short) {
    const [r, g, b] = short[1]
    return [Number.parseInt(r + r, 16), Number.parseInt(g + g, 16), Number.parseInt(b + b, 16)]
  }
  const long = /^#?([0-9a-f]{6})$/.exec(text)
  if (long) {
    return [
      Number.parseInt(long[1].slice(0, 2), 16),
      Number.parseInt(long[1].slice(2, 4), 16),
      Number.parseInt(long[1].slice(4, 6), 16),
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

function rgbToHsl(rgb) {
  const r = clampRound(rgb[0], 0, 255) / 255
  const g = clampRound(rgb[1], 0, 255) / 255
  const b = clampRound(rgb[2], 0, 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const l = (max + min) / 2
  if (delta === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / delta + 2) * 60
  else h = ((r - g) / delta + 4) * 60
  return { h, s, l }
}

function hueBucket(h) {
  if (h < 15 || h >= 345) return 'red'
  for (const [upper, bucket] of HUE_STOPS) {
    if (h < upper) return bucket
  }
  return 'red'
}

function bucketOfRgb(rgb) {
  const { h, s, l } = rgbToHsl(rgb)
  const r = clampRound(rgb[0], 0, 255) / 255
  const g = clampRound(rgb[1], 0, 255) / 255
  const b = clampRound(rgb[2], 0, 255) / 255
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  const atExtreme = l >= WHITE_MIN_LIGHTNESS || l <= BLACK_MAX_LIGHTNESS
  if (s < ACHROMATIC_MAX_SATURATION || (atExtreme && chroma < ACHROMATIC_MAX_SATURATION)) {
    if (l >= WHITE_MIN_LIGHTNESS) return 'white'
    if (l <= BLACK_MAX_LIGHTNESS) return 'black'
    return 'gray'
  }
  if (h >= BROWN_MIN_HUE && h < BROWN_MAX_HUE && l <= BROWN_MAX_LIGHTNESS) return 'brown'
  return hueBucket(h)
}

/** meta.colors → 色桶集合；按 meta 对象引用缓存（改了 meta 就是新对象） */
const colorBucketCache = new WeakMap()
function colorBucketsOfMeta(meta) {
  if (!meta || typeof meta !== 'object') return new Set()
  const cached = colorBucketCache.get(meta)
  if (cached) return cached
  const out = new Set()
  const list = Array.isArray(meta.colors) ? meta.colors : []
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const rgb = parseHexColor(raw)
    if (!rgb) continue
    out.add(bucketOfRgb(rgb))
  }
  colorBucketCache.set(meta, out)
  return out
}

// ---------------------------------------------------------------- 目录 / 标签倒排

/**
 * 一次筛选最多回多少个 id。
 *
 * 不像检索可以「剩下的靠更窄的词再问」，筛到一个顶级文件夹就是全部：截断等于
 * 用户的文件夹凭空少了几千条（正是 `folder_tree` 那边写下来防的那个 bug）。
 * 所以这个上限只当护栏，不当分页：6.5 万条全库的 id 帧约 1.3MB，远在 8MB 单帧
 * 守卫之内。与 Rust 侧 `MAX_FILTER_IDS` 同口径。
 */
const FILTER_LIMIT_MAX = 100000

/** 目录路径拆成「自身 + 每一级祖先」：`A/B/C` → `A`、`A/B`、`A/B/C`。 */
function folderAncestors(folder) {
  const out = []
  let acc = ''
  for (const segment of folder.split('/')) {
    if (acc) acc += '/'
    acc += segment
    out.push(acc)
  }
  return out
}

function pushIds(map, key, assetId) {
  let bucket = map.get(key)
  if (!bucket) {
    bucket = new Set()
    map.set(key, bucket)
  }
  bucket.add(assetId)
}

/**
 * 目录倒排用的归属数组。
 *
 * 与 `folderList` 差一个边角：`folders` 是**数组但筛完为空**（`[]`、`['', '/']`）
 * 且 `meta.folder` 非空时，回退到后者。
 *
 * 为什么这里回退、检索文本那边不回退：外壳判目录用的是
 * `folder_tree.rs::asset_folders`，它拿的是 serde 默认值 —— 空数组和「没有这个
 * 键」在它手里分不出彼此，所以它一律回退。倒排少了这一条，用户点进那个文件夹
 * 就是**看不到**这条素材；多一条只会被外壳的本地判定滤掉。少比多难发现得多，
 * 所以这一处按外壳的口径，宁可和 `folderText` 差一个边角。
 */
function indexedFolders(meta) {
  const listed = folderList(meta)
  if (listed.length) return listed
  const single = normalizeFolderPath((meta && typeof meta === 'object' && meta.folder) || '')
  return single ? [single] : []
}

/**
 * 目录 → id、标签 → id 两张倒排，按 revision 记忆化（与检索缓存同一失效口径）。
 *
 * 整张重建而不是增量维护：增量要同时处理改名、换目录、删素材三种「旧键消失」，
 * 漏一种就是筛选态凭空少素材——「结构对、数字错」最难被用户发现的那类 bug。
 * 全库遍历一次几十毫秒，而且只在真的改动后发生。
 *
 * 目录把每一级**祖先**也建上键，这样点父目录能拿到子目录的素材（点「配乐音效」
 * 只看直属几条，是 HSFX 修过的原 bug），且「同时属于 A/B 与 A」的素材对 A
 * 只落一次（Set 去重）—— 与 Rust 侧 `asset_in_folder` 的前缀判定等价。
 *
 * 标签是**原样精确匹配**、不转小写、去 AI 标签并入 —— 外壳的 `row_matches`
 * 就是 `seen == tag`，两边差一个大小写就是筛出来比实际少。
 */
function filterIndex() {
  const scope = currentScope()
  if (state.filterIndex && state.filterIndex.rev === state.revision && state.filterIndex.scope === scope) return state.filterIndex
  const folders = new Map()
  const tags = new Map()
  for (const [id, row] of state.assets.entries()) {
    if (!inScope(row)) continue
    for (const folder of indexedFolders(row.meta)) {
      for (const node of folderAncestors(folder)) pushIds(folders, node, id)
    }
    for (const list of [state.tags.get(id), state.aiTags.get(id)]) {
      if (!Array.isArray(list)) continue
      for (const tag of list) {
        if (typeof tag !== 'string' || !tag) continue
        pushIds(tags, tag, id)
      }
    }
  }
  state.filterIndex = { rev: state.revision, scope, folders, tags }
  return state.filterIndex
}

/**
 * 目录 / 标签筛选 → 素材 id 数组（与 `searchAssets` 同形状，外壳拿 id 再取卡）。
 *
 * 两个条件都给就是交集；都不给返回空数组 —— 「全部」不是一种筛选，外壳该走
 * 分页列表，而不是把 6.5 万个 id 灌进一帧。
 *
 * 顺序走 `sortedAssets()`（createdAt → name），与未筛选的列表同一口径：换一次
 * 文件夹不该让同一批卡片换一次排法。这是一次纯内存遍历（无 IO），6.5 万条
 * 几毫秒；省掉的正是外壳为此把整库翻 33 页读进来的那笔代价。
 */
function filterAssetIds(args) {
  ensureReady()
  const folder = normalizeFolderPath((args && args.folder) || '')
  const tags = tagListOf(args)
  /* 标签维度：缺省 AND（重复 tag 求交集）；`anyTag: true`（界面「包含任一」）改求并集 */
  const anyTag = args?.anyTag === true
  if (!folder && !tags.length) return []
  const index = filterIndex()
  const byFolder = folder ? index.folders.get(folder) : null
  const byTag = tags.map((tag) => index.tags.get(tag) ?? null)
  if (folder && !byFolder) return []
  /* AND：任一标签没有命中素材，交集必为空；OR：全都命不中才是空 */
  if (anyTag ? tags.length && byTag.every((set) => !set) : byTag.some((set) => !set)) return []
  const raw = args && args.limit
  const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, FILTER_LIMIT_MAX) : FILTER_LIMIT_MAX
  const out = []
  for (const asset of sortedAssets()) {
    if (byFolder && !byFolder.has(asset.id)) continue
    if (anyTag) {
      if (tags.length && !byTag.some((set) => set && set.has(asset.id))) continue
    } else if (byTag.some((set) => !set.has(asset.id))) {
      continue
    }
    out.push(asset.id)
    if (out.length >= limit) break
  }
  if (out.length >= FILTER_LIMIT_MAX) {
    console.warn(
      `[haisfx:library] 筛选结果触到 ${FILTER_LIMIT_MAX} 上限，后面的没送出：folder=${folder} tags=${tags.join(',')}`,
    )
  }
  return out
}

/**
 * 筛选用的标签列表：`tags`（数组，多个按 AND 取交集）与旧 `tag`（单值）都收，
 * trim / 去空 / 去重后原样比较（不转小写，与外壳 `seen == tag` 同口径）。
 */
function tagListOf(args) {
  const raw = Array.isArray(args?.tags) ? [...args.tags] : []
  raw.push(args?.tag)
  const out = []
  for (const item of raw) {
    const tag = String(item ?? '').trim()
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

/** 标签清单最多回多少条：异常库（几十万脏标签）不该把一帧撑爆 */
const TAG_LIST_MAX = 5000

/**
 * 当前库的标签清单（普通标签 + AI 标签），带命中素材数 —— 侧栏标签区与标签检索都用它。
 * 顺序：素材数降序 → 标签名（中文按拼音）。计数与筛选同源（filterIndex），
 * 因此点一个标签看到的条数与侧栏上的数字必然一致。
 */
function listTags() {
  ensureReady()
  if (state.tagListCache && state.tagListCache.rev === state.revision
    && state.tagListCache.scope === currentScope()) {
    return { tags: state.tagListCache.tags }
  }
  const index = filterIndex()
  const out = []
  for (const [tag, ids] of index.tags) {
    if (!ids.size) continue
    out.push({ tag, count: ids.size })
  }
  out.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-Hans-CN'))
  const tags = out.slice(0, TAG_LIST_MAX)
  state.tagListCache = { rev: state.revision, scope: currentScope(), tags }
  return { tags }
}

// ---------------------------------------------------------------- 存储信息

function counts() {
  ensureReady()
  let assetCount = 0
  for (const row of state.assets.values()) if (inScope(row)) assetCount++
  return { assetCount, analysisCount: state.analyses.size }
}

// ---------------------------------------------------------------- 走这些文件夹，把声音建成索引

/** 一条声音的 id 由它的路径定下来：同一个文件每次扫描都是同一条，重复扫描不会多出东西。 */
function assetIdOf(filePath) {
  return `sfx-${createHash('sha1').update(filePath).digest('hex').slice(0, 16)}`
}

/** 声音在它所属文件夹里的位置（`Jingles/Bells`），用来分组；根目录下的就是空的。 */
function folderOf(filePath, roots) {
  const root = roots.find((one) => belongsToRoot(filePath, [one]))
  if (!root) return ''
  const rel = path.relative(path.resolve(root.path), path.dirname(filePath)).replace(/\\/g, '/')
  return rel === '' || rel === '.' || rel.startsWith('..') ? '' : rel
}

function indexLibrary(force = false) {
  ensureReady()
  const diff = syncLibraryRoots(force)
  const roots = readLibraryRoots()
  const found = new Map(diff.added.map((entry) => [entry.path, entry]))
  const touched = [...diff.added.map((entry) => entry.path), ...diff.changed]
  if (!touched.length) return { ...diff, indexed: 0 }
  const eagleRows = eagleRowsOfLastSync
  const now = nowIso()
  const assets = []
  const tags = {}
  for (const filePath of touched) {
    const id = assetIdOf(filePath)
    const prev = state.assets.get(id)
    const entry = found.get(filePath)
    const eagle = eagleRows.get(pathKey(filePath))
    const physicalFolder = folderOf(filePath, roots)
    const folders = eagle?.folders?.length ? eagle.folders : (physicalFolder ? [physicalFolder] : [])
    assets.push({
      id,
      name: eagle?.name ?? entry?.name ?? path.basename(filePath, path.extname(filePath)),
      path: filePath,
      kind: entry?.kind ?? (isAudioPath(filePath) ? 'audio' : 'video'),
      duration: eagle?.duration ?? prev?.duration ?? 0,
      createdAt: prev?.createdAt ?? now,
      /* 这条素材属于哪套库：扫描它的那次请求在哪个 scope，就记哪个（音效 / 本地音乐） */
      scope: currentScope(),
      meta: {
        ...(eagle ? {
          source: 'eagle',
          eagleId: eagle.id,
          eagleLibrary: eagle.library,
          star: eagle.star,
          annotation: eagle.annotation,
        } : {}),
        folders,
      },
    })
    if (eagle?.tags?.length) tags[id] = eagle.tags
  }
  upsertLibrary({ assets, tags })
  return { ...diff, indexed: assets.length }
}

/**
 * Read Eagle roots in parallel first, then run the normal index pass. Kept
 * separate from `indexLibrary` so unit tests and small folders stay synchronous;
 * server scans (startup, import, 「重新扫描」) go through this.
 */
async function indexLibraryReady(force = false) {
  ensureReady()
  for (const root of readLibraryRoots()) {
    if (!root.eagle) continue
    const [mtime] = fileFingerprint(root.path)
    if (!force && root.lastScanAt && mtime <= root.lastRootMtime) continue
    if (force) invalidateEagleLibraryCache(root.path)
    try {
      await scanEagleLibraryParallel(root.path)
    } catch (error) {
      console.warn(`[sfx-library] Eagle 并行读取失败：${root.path}`, error?.message ?? error)
    }
  }
  return indexLibrary(force)
}

// ---------------------------------------------------------------- 这一页：浏览、搜索、筛选

const PAGE_DEFAULT = 80
const PAGE_MAX = 200

/** A whole number from a query, or the default. */
function numberFrom(raw, fallback, max) {
  const n = Number.parseInt(String(raw ?? ''), 10)
  if (!Number.isFinite(n) || n < 0) return fallback
  return Math.min(n, max)
}

/** 一条素材给页面用的样子：名字、路径、它所在的文件夹、时长、标签、扩展名。 */
function itemOf(row, rich = false) {
  const tags = state.tags.get(row.id) ?? []
  const item = {
    id: row.id,
    name: row.name ?? '',
    path: row.path ?? '',
    folder: folderList(row.meta)[0] ?? '',
    kind: parseAssetKind(row.kind),
    duration: row.duration ?? 0,
    size: row.size ?? 0,
    tags: Array.isArray(tags) ? [...tags] : [],
    ext: extensionOf(row.path ?? ''),
  }
  if (!rich) return item
  /* 筛选 / 排序要用的字段：meta（颜色/形状/评分/最近使用）、UCS、分析摘要。
     只在调用方要 meta=1 时带上，老调用方看到的页面形状一个字段都不变。 */
  const analysis = state.analyses.get(row.id)
  return {
    ...item,
    meta: row.meta ?? null,
    createdAt: row.createdAt ?? '',
    ucsCatId: row.ucsCatId ?? '',
    ...(analysis ? {
      analysis: {
        duration: analysis.duration ?? 0,
        sampleRate: analysis.sampleRate ?? 0,
        channels: analysis.channels ?? 0,
        rms: analysis.rms ?? 0,
        peakOffset: analysis.peakOffset ?? 0,
      },
    } : {}),
  }
}

/** 界面传来的筛选条件（与 `lib/libraryFilter.ts` 的维度一一对应） */
function filterSpecOf(query) {
  const quickRaw = String(query.quick ?? '').trim()
  const quick = ['uncategorized', 'untagged', 'recent', 'random'].includes(quickRaw) ? quickRaw : 'all'
  const token = (value) => String(value ?? '').trim().replace(/^\.+/, '').toLowerCase()
  const numbers = (key) => listFrom(query, key)
    .map((one) => Number.parseInt(one, 10))
    .filter((one) => Number.isInteger(one) && one >= 0 && one <= 5)
  return {
    quick,
    colors: listFrom(query, 'color').map(token).filter((one) => COLOR_BUCKET_SET.has(one)),
    shapes: listFrom(query, 'shape').map(token).filter(Boolean),
    ratings: numbers('rating'),
    formats: listFrom(query, 'format').map(token).filter(Boolean),
    ucs: ucsListOf(query),
    anyTag: tagsAnyOf(query),
    durationMin: numberOrNull(query.durationMin),
    durationMax: numberOrNull(query.durationMax),
    sampleRate: numberOrNull(query.sampleRate),
    channels: numberOrNull(query.channels),
    rmsMin: numberOrNull(query.rmsMin),
    rmsMax: numberOrNull(query.rmsMax),
    peakOffsetMin: numberOrNull(query.peakOffsetMin),
    peakOffsetMax: numberOrNull(query.peakOffsetMax),
  }
}

/** 重复参数（`?color=red&color=blue`）或逗号串都收；去空去重 */
function listFrom(query, key) {
  const raw = query[key]
  const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw]
  const out = []
  for (const item of values) {
    for (const piece of String(item).split(',')) {
      const value = piece.trim()
      if (value && !out.includes(value)) out.push(value)
    }
  }
  return out
}

/**
 * `ucs` 维度的取值：`''` 是合法值（未分类），不能被 `listFrom` 当空串丢掉。
 * `?ucs=` 单独出现 = 只看未分类；`ucs=IMPACT,FOLEY` 仍按逗号拆；完全没给参数才是「不限」。
 */
function ucsListOf(query) {
  const raw = query.ucs
  const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw]
  const out = []
  for (const item of values) {
    for (const piece of String(item).split(',')) {
      const value = piece.trim()
      if (!out.includes(value)) out.push(value)
    }
  }
  return out
}

/**
 * 标签维度是否「包含任一」。
 * 只有显式 `matchAll=0/false` 才是 OR；缺省与旧调用方一致按 AND（重复 tag 求交集）。
 */
function tagsAnyOf(query) {
  const raw = String(query?.matchAll ?? '').trim().toLowerCase()
  return raw === '0' || raw === 'false'
}

function numberOrNull(raw) {
  if (raw == null || String(raw).trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function rowAnalysis(row) {
  return state.analyses.get(row.id)
}

/** 与模型层 `assetMeta.assetRating` 同口径：只认数字，夹到 0..5 并四舍五入 */
function rowRating(row) {
  const raw = row.meta?.star
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(5, Math.max(0, Math.round(raw))) : 0
}

/** 与模型层 `assetFormat` 同口径：meta.format 优先，否则扩展名 */
function rowFormat(row) {
  const raw = row.meta?.format
  const declared = typeof raw === 'string' ? raw.trim().replace(/^\.+/, '').toLowerCase() : ''
  return declared || extensionOf(row.path ?? '')
}

/** 与模型层 `assetShapes` 同口径：meta.shapes 里的字符串，trim + 小写 */
function rowShapes(row) {
  const raw = row.meta?.shapes
  if (!Array.isArray(raw)) return []
  return raw.filter((one) => typeof one === 'string')
    .map((one) => one.trim().replace(/^\.+/, '').toLowerCase())
    .filter(Boolean)
}

function rowDuration(row) {
  return rowAnalysis(row)?.duration ?? row.duration ?? 0
}

function rowLastUsedAt(row) {
  const raw = row.meta?.lastUsedAt
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 「未来时间」容差，与模型层一致：系统时钟回拨不该造出永远排最前的鬼条目 */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000

/**
 * 一行的筛选判定：目录 / 标签已在 id 阶段取过交集，这里只判其余维度。
 * 语义必须与 `lib/libraryFilter.ts` 的 `buildLibraryFilter` 逐条一致
 * （颜色 / 形状 / 评分 / 格式 / UCS / 时长 / 采样率 / 声道 / RMS / 峰值）。
 */
function rowPassesFilter(row, spec, now) {
  if (spec.quick === 'uncategorized' && indexedFolders(row.meta).length > 0) return false
  if (spec.quick === 'untagged') {
    const tags = state.tags.get(row.id) ?? []
    if (tags.some((tag) => !String(tag).startsWith('ucs:'))) return false
  }
  if (spec.quick === 'recent') {
    const at = Date.parse(rowLastUsedAt(row))
    if (!Number.isFinite(at) || at > now + FUTURE_TOLERANCE_MS) return false
  }
  if (spec.colors.length) {
    const owned = colorBucketsOfMeta(row.meta)
    if (!spec.colors.some((one) => owned.has(one))) return false
  }
  if (spec.shapes.length) {
    const owned = rowShapes(row)
    if (!spec.shapes.some((one) => owned.includes(one))) return false
  }
  if (spec.ratings.length && !spec.ratings.includes(rowRating(row))) return false
  if (spec.formats.length && !spec.formats.includes(rowFormat(row))) return false
  if (spec.ucs.length && !spec.ucs.includes(row.ucsCatId ?? '')) return false

  const needsAnalysis = spec.sampleRate != null || spec.channels != null
    || spec.rmsMin != null || spec.rmsMax != null
    || spec.peakOffsetMin != null || spec.peakOffsetMax != null
  const analysis = needsAnalysis || spec.durationMin != null || spec.durationMax != null ? rowAnalysis(row) : undefined
  if (spec.durationMin != null || spec.durationMax != null) {
    const duration = analysis?.duration ?? row.duration ?? 0
    if (spec.durationMin != null && duration < spec.durationMin) return false
    if (spec.durationMax != null && duration > spec.durationMax) return false
  }
  if (needsAnalysis && !analysis) return false
  if (analysis) {
    if (spec.sampleRate != null && analysis.sampleRate !== spec.sampleRate) return false
    if (spec.channels != null && analysis.channels !== spec.channels) return false
    if (spec.rmsMin != null && analysis.rms < spec.rmsMin) return false
    if (spec.rmsMax != null && analysis.rms > spec.rmsMax) return false
    if (spec.peakOffsetMin != null && analysis.peakOffset < spec.peakOffsetMin) return false
    if (spec.peakOffsetMax != null && analysis.peakOffset > spec.peakOffsetMax) return false
  }
  return true
}

/** 名称序：与 UI 的 `localeCompare(name, 'zh-Hans-CN')` 同一口径 */
function nameCompare(a, b) {
  return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-Hans-CN')
}

/** Fisher-Yates + mulberry32（与 `shuffleBySeed` 同算法），随机视角可复现 */
function shuffleRows(rows, seed) {
  const result = [...rows]
  let s = Number(seed) | 0
  if (s === 0) s = 0x9e3779b9
  const next = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1))
    const swap = result[i]
    result[i] = result[j]
    result[j] = swap
  }
  return result
}

/**
 * 排序键（与 `lib/libraryOrder.ts` 的 `orderLibraryAssets` 同口径）。
 * 不给 sort 时保留既有顺序（检索分→名称 或 createdAt→名称）；
 * 给了 sec 且没有 sort 时仍按 |duration−sec| 升序（老行为）。
 */
function sortRows(rows, sortKey, seed, sec, sortBySec) {
  if (!sortKey) {
    if (!sortBySec) return rows
    return rows
      .map((row, index) => ({ row, index, distance: (row.duration ?? 0) > 0 ? Math.abs(row.duration - sec) : Infinity }))
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .map((entry) => entry.row)
  }
  if (sortKey === 'random') return shuffleRows(rows, seed)
  const sortedRows = [...rows]
  if (sortKey === 'name') sortedRows.sort(nameCompare)
  else if (sortKey === 'duration') sortedRows.sort((a, b) => rowDuration(b) - rowDuration(a) || nameCompare(a, b))
  else if (sortKey === 'createdAt') {
    sortedRows.sort((a, b) => {
      const ca = String(a.createdAt ?? '')
      const cb = String(b.createdAt ?? '')
      if (ca !== cb) return ca < cb ? 1 : -1
      return nameCompare(a, b)
    })
  } else if (sortKey === 'lastUsed') {
    sortedRows.sort((a, b) => {
      const at = Date.parse(rowLastUsedAt(a))
      const bt = Date.parse(rowLastUsedAt(b))
      const av = Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY
      const bv = Number.isFinite(bt) ? bt : Number.NEGATIVE_INFINITY
      return bv - av || nameCompare(a, b)
    })
  } else if (sortKey === 'loudness') {
    sortedRows.sort((a, b) => (rowAnalysis(b)?.rms ?? 0) - (rowAnalysis(a)?.rms ?? 0) || nameCompare(a, b))
  } else if (sortKey === 'star') {
    const starOf = (row) => {
      const raw = row.meta?.star
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
    }
    sortedRows.sort((a, b) => starOf(b) - starOf(a) || nameCompare(a, b))
  } else if (sortKey === 'size') {
    sortedRows.sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || nameCompare(a, b))
  } else if (sortKey === 'ucs') {
    /* 没有 UCS 分类表就不假装按树序：降级为名称（与模型层「没传 rank 就按名称」一致） */
    sortedRows.sort(nameCompare)
  }
  return sortedRows
}

/**
 * 一页素材：搜索词、目录、标签三样都给就取交集；都不给就是按 createdAt → name 的整库。
 * 布尔写法（AND/OR/NOT/括号）走表达式求值，普通词仍走关键词打分。
 * 筛选维度与排序键见 `filterSpecOf` / `sortRows`；`meta=1` 时每条多带筛选所需的
 * meta / createdAt / ucsCatId / 分析摘要。
 * 给了 sec 且没有 sort 时按 |duration − sec| 升序（时长为主），未知时长排末尾。
 * @param {{offset?: unknown, limit?: unknown, q?: unknown, folder?: unknown, tag?: unknown, sec?: unknown,
 *          sort?: unknown, seed?: unknown, meta?: unknown, quick?: unknown}} [query]
 */
function libraryPage(query = {}) {
  ensureReady()
  const offset = numberFrom(query.offset, 0, Number.MAX_SAFE_INTEGER)
  const limit = numberFrom(query.limit, PAGE_DEFAULT, PAGE_MAX) || PAGE_DEFAULT
  const q = String(query.q ?? '').trim()
  const folder = String(query.folder ?? '').trim()
  const tags = tagListOf(query)
  const secRaw = String(query.sec ?? '').trim()
  // 空 sec 完全走老路；给了就必须是 (0,3600] 的有限数，非法直接 400
  const sortBySec = secRaw !== ''
  const sec = Number(secRaw)
  if (sortBySec && (!Number.isFinite(sec) || sec <= 0 || sec > 3600)) {
    throw new HttpError(400, 'sec must be seconds between 0 and 3600')
  }
  const sortKey = String(query.sort ?? '').trim()
  const seed = Number(query.seed ?? 0) || 0
  const rich = String(query.meta ?? '') === '1' || query.meta === true
  const spec = filterSpecOf(query)

  /** @type {string[] | null} */
  let ids = searchIds(q, FILTER_LIMIT_MAX)
  if (folder || tags.length) {
    const chosen = new Set(filterAssetIds({ folder, tags, anyTag: spec.anyTag }))
    ids = ids ? ids.filter((id) => chosen.has(id)) : [...chosen]
  }
  // rows 此刻已是「既有」顺序（关键词分→名称 或 createdAt→名称），拿它当同差的次级序
  let rows = ids
    ? ids.map((id) => state.assets.get(id)).filter(Boolean)
    : sortedAssets()
  const now = Date.now()
  if (spec.quick !== 'all' || spec.colors.length || spec.shapes.length || spec.ratings.length
    || spec.formats.length || spec.ucs.length || spec.durationMin != null || spec.durationMax != null
    || spec.sampleRate != null || spec.channels != null || spec.rmsMin != null || spec.rmsMax != null
    || spec.peakOffsetMin != null || spec.peakOffsetMax != null) {
    rows = rows.filter((row) => rowPassesFilter(row, spec, now))
  }
  rows = sortRows(rows, sortKey, seed, sec, sortBySec)
  const total = rows.length
  return {
    version: state.revision,
    roots: readLibraryRoots(),
    items: rows.slice(offset, offset + limit).map((row) => itemOf(row, rich)),
    total,
  }
}

/** 语义查询等待上限：模型下载/冷启动超过它就本请求降级关键词（契约"不阻塞请求"），下载继续、下次查询自动恢复 */
const SEMANTIC_WAIT_MS = 2000

/**
 * 语义融合排序页（API-NEW-02，semantic=1 且 q 非空才走）：候选池 = q 打分 ∩ folder/tag，绝不对全库。
 * 冻结公式 §4.7.3：score=0.55*dur+0.20*kw+0.25*sem，dur 0.55 最大单项、同分首 tiebreak 是时长差（A-P3-10）；
 * dur=0（无 sec 或未知时长）重归一为 0.45*kw+0.55*sem。降级 §4.7.4：0.70*dur+0.30*kw（dur=0 时纯 kw）。
 * @param {{offset?: unknown, limit?: unknown, q?: unknown, folder?: unknown, tag?: unknown, sec?: unknown}} [query]
 */
async function libraryPageSemantic(query = {}) {
  ensureReady()
  const offset = numberFrom(query.offset, 0, Number.MAX_SAFE_INTEGER)
  const limit = numberFrom(query.limit, PAGE_DEFAULT, PAGE_MAX) || PAGE_DEFAULT
  const q = String(query.q ?? '').trim()
  const folder = String(query.folder ?? '').trim()
  const tags = tagListOf(query)
  const secRaw = String(query.sec ?? '').trim()
  const sec = secRaw !== '' ? Number(secRaw) : 0
  if (secRaw !== '' && (!Number.isFinite(sec) || sec <= 0 || sec > 3600)) {
    throw new HttpError(400, 'sec must be seconds between 0 and 3600')
  }
  // 候选池（§4.7.2）：searchScored 带出关键词分做 kw 归一化的分子
  const scored = searchScored('', q, FILTER_LIMIT_MAX)
  const scoreOf = new Map(scored.map(([id, score]) => [id, score]))
  let ids = scored.map(([id]) => id)
  /* 语义检索也吃同一套筛选维度与标签语义（AND / OR），否则「语义 + 评分 4 星」会返回没评分的素材 */
  const spec = filterSpecOf(query)
  if (folder || tags.length) {
    const chosen = new Set(filterAssetIds({ folder, tags, anyTag: spec.anyTag }))
    ids = ids.filter((id) => chosen.has(id))
  }
  const rich = String(query.meta ?? '') === '1' || query.meta === true
  const now = Date.now()
  const filterActive = spec.quick !== 'all' || spec.colors.length || spec.shapes.length || spec.ratings.length
    || spec.formats.length || spec.ucs.length || spec.durationMin != null || spec.durationMax != null
    || spec.sampleRate != null || spec.channels != null || spec.rmsMin != null || spec.rmsMax != null
    || spec.peakOffsetMin != null || spec.peakOffsetMax != null
  const rows = (filterActive
    ? ids.map((id) => state.assets.get(id)).filter(Boolean).filter((row) => rowPassesFilter(row, spec, now))
    : ids.map((id) => state.assets.get(id)).filter(Boolean))
  ids = rows.map((row) => row.id)
  // kw 归一化分母是「池内最高分」（§4.7.3）：folder/tag 收窄后以最终池为准
  const maxScore = rows.reduce((max, row) => Math.max(max, scoreOf.get(row.id) ?? 0), 0)
  // 查询向量：等待上限内拿不到（下载中/失败/无 q）就降级；embedQuery 自吞错误，下载在单例里继续
  let libraryOff = false
  try { libraryOff = (await readSettings()).libraryOff === true } catch { /* 读不到设置不算关 */ }
  const queryVec = libraryOff ? null : await Promise.race([
    embedQuery(q).catch(() => null),
    new Promise((done) => setTimeout(done, SEMANTIC_WAIT_MS)),
  ])
  const analyses = readAnalysesByIds(ids, { withTextEmbedding: true })
  const usable = Boolean(queryVec) && rows.some((row) => {
    const text = analyses[row.id]?.textEmbedding
    return Array.isArray(text) && text.length > 0
  })
  const entries = rows.map((row) => {
    const duration = row.duration ?? 0
    const durationDiff = Math.abs(duration - sec)
    const hasDur = sec > 0 && duration > 0
    const dur = hasDur ? 1 / (1 + durationDiff) : 0
    const kw = maxScore > 0 ? (scoreOf.get(row.id) ?? 0) / maxScore : 0
    const text = analyses[row.id]?.textEmbedding
    const semanticScore = usable && Array.isArray(text) && text.length ? cos(queryVec, text) : null
    const sem = semanticScore === null ? 0 : (semanticScore + 1) / 2
    const score = usable
      ? (hasDur ? 0.55 * dur + 0.20 * kw + 0.25 * sem : 0.45 * kw + 0.55 * sem)
      : (hasDur ? 0.70 * dur + 0.30 * kw : kw)
    return { row, score, durationDiff, sem, semanticScore }
  })
  // score↓ → 时长差↑ → sem↓ → id↑（与 UI match.ts compareFuse 逐字一致）
  entries.sort((a, b) => b.score - a.score || a.durationDiff - b.durationDiff || b.sem - a.sem
    || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0))
  const matchSource = usable ? 'semantic' : 'keyword'
  return {
    version: state.revision,
    roots: readLibraryRoots(),
    items: entries.slice(offset, offset + limit).map(({ row, score, durationDiff, semanticScore }) => ({
      ...itemOf(row, rich),
      match: { score, durationDiff, matchSource, semanticScore },
    })),
    total: entries.length,
  }
}

// ---------------------------------------------------------------- 文件夹：新建、移动、删空目录

/**
 * 这一节是 R7「左侧自定义新建文件夹」的服务端：**真实磁盘目录**，不是索引里的虚拟分类。
 * 因此扫描（indexLibrary）不会和它打架：文件夹是什么样，磁盘上就是什么样。
 *
 * 所有入口只认「已登记的根目录」，root / from / to 一律 resolve 后按路径段判前缀，
 * `..`、绝对路径、盘符穿越、指向根外的符号链接都拒（400），不抛未捕获异常。
 */

/** Windows 保留名：这些名字建出来在资源管理器里打不开 */
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
/** Windows 文件名里不能出现的字符（含控制字符） */
const WINDOWS_ILLEGAL_NAME = /[<>:"|?*\u0000-\u001f]/

/** 同一路径的比较口径：resolve 后统一正斜杠，Windows 下不分大小写 */
function pathKey(p) {
  const resolved = path.resolve(p).replace(/\\/g, '/')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** 已登记的根目录，规范化成绝对路径；没登记过就 400 */
function registeredRoot(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) throw new HttpError(400, 'root：请给出已登记的音效根目录')
  const at = path.resolve(text)
  const found = readLibraryRoots().find((root) => pathKey(root.path) === pathKey(at))
  if (!found) throw new HttpError(400, `root 不在已登记的音效根目录里：${text}`)
  return path.resolve(found.path)
}

/** 一段文件夹名的规矩：非空、不是 . 或 ..、无非法字符、不以空格 / 点结尾、不是保留名 */
function checkFolderName(name) {
  if (!name) throw new HttpError(400, '文件夹路径里不能有空的一段（连续的 /）')
  if (name === '.' || name === '..') throw new HttpError(400, '文件夹名不能是 . 或 ..（不能用它跳出根目录）')
  if (WINDOWS_ILLEGAL_NAME.test(name)) throw new HttpError(400, '文件夹名不能包含 < > : " | ? * 或控制字符')
  if (/[ .]$/.test(name)) throw new HttpError(400, '文件夹名不能以空格或点结尾')
  if (WINDOWS_RESERVED_NAME.test(name)) throw new HttpError(400, `“${name}”是 Windows 保留名，请换一个`)
}

/** 相对根目录的子路径 → 逐段校验后的段数组；绝对路径、盘符、.. 一律 400 */
function relativeFolderSegments(raw, label) {
  const text = typeof raw === 'string' ? raw.replace(/\\/g, '/') : ''
  if (!text.trim()) throw new HttpError(400, `${label}不能为空`)
  if (path.isAbsolute(text) || /^[a-zA-Z]:/.test(text)) {
    throw new HttpError(400, `${label}必须是相对根目录的子路径，不能是绝对路径或盘符`)
  }
  const segments = text.split('/')
  for (const segment of segments) checkFolderName(segment)
  return segments
}

/** target 是否落在 root 里面（含 root 本身）；按路径段判前缀，不是字符串前缀 */
function insideOf(rootPath, target) {
  const root = pathKey(rootPath).replace(/\/+$/, '') || '/'
  const at = pathKey(target).replace(/\/+$/, '') || '/'
  return at === root || at.startsWith(root.endsWith('/') ? root : `${root}/`)
}

/** realpath；本身不存在就往上找最近的存在的祖先（用于「目标还没建出来」的校验） */
function realPathOfNearest(p) {
  let probe = path.resolve(p)
  for (;;) {
    try {
      return fs.realpathSync(probe)
    } catch {
      const up = path.dirname(probe)
      if (up === probe) return null
      probe = up
    }
  }
}

/**
 * 写操作前的最终校验：resolve 后必须在根目录内；再拿 realpath 判一次，
 * 防止根里一个指向外面的符号链接把新建 / 移动 / 删除带出根目录。
 */
function confinedUnderRoot(rootPath, target, label) {
  if (!insideOf(rootPath, target)) throw new HttpError(400, `${label}越出了根目录`)
  const realRoot = realPathOfNearest(rootPath)
  const realTarget = realPathOfNearest(target)
  if (realRoot && realTarget && !insideOf(realRoot, realTarget)) {
    throw new HttpError(400, `${label}越出了根目录（符号链接指向根目录之外）`)
  }
  return path.resolve(target)
}

/** 索引里按路径找一条素材（索引里的 path 统一是正斜杠，这里两边都规范化再比） */
function assetRowAt(target) {
  const key = pathKey(target)
  for (const row of state.assets.values()) {
    if (row && typeof row.path === 'string' && pathKey(row.path) === key) return row
  }
  return null
}

/** 在根目录下新建文件夹（已存在 / 非法名 / 越界一律 400），返回相对路径与绝对路径 */
function createLibraryFolder(rootRaw, pathRaw) {
  const rootPath = registeredRoot(rootRaw)
  const segments = relativeFolderSegments(pathRaw, '文件夹路径')
  const target = confinedUnderRoot(rootPath, path.join(rootPath, ...segments), '文件夹路径')
  if (fs.existsSync(target)) {
    let isDir = false
    try { isDir = fs.statSync(target).isDirectory() } catch { /* 竞态：按「已存在」这一面报 */ }
    throw new HttpError(400, isDir ? `文件夹已存在：${segments.join('/')}` : `已存在同名文件：${segments.join('/')}`)
  }
  try {
    fs.mkdirSync(target, { recursive: true })
  } catch (error) {
    throw new HttpError(400, `新建文件夹失败：${error.message}`)
  }
  return { folder: segments.join('/'), path: target.replace(/\\/g, '/') }
}

/**
 * 把一条已索引的音效移动到 to 文件夹（to 为空 = 根目录）。
 * 同盘 rename，跨盘（EXDEV）copy + unlink；移动后重扫该批根目录，返回更新后的条目。
 */
function moveLibraryAsset(rootRaw, fromRaw, toRaw) {
  const rootPath = registeredRoot(rootRaw)
  const fromText = typeof fromRaw === 'string' ? fromRaw.trim() : ''
  if (!fromText) throw new HttpError(400, 'from：请给出要移动的音效路径')
  if (!path.isAbsolute(fromText)) throw new HttpError(400, 'from 必须是音效的完整路径')
  const fromAbs = confinedUnderRoot(rootPath, fromText, 'from 路径')
  let realFrom
  try { realFrom = fs.realpathSync(fromAbs) } catch { throw new HttpError(400, `找不到这条音效：${fromText}`) }
  confinedUnderRoot(rootPath, realFrom, 'from 路径')
  try {
    if (!fs.statSync(realFrom).isFile()) throw new HttpError(400, 'from 不是一个文件')
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, `找不到这条音效：${fromText}`)
  }
  const row = assetRowAt(fromAbs) ?? assetRowAt(realFrom)
  if (!row) throw new HttpError(400, '这条音效还没有进索引，请先扫描一次再移动')

  const toText = typeof toRaw === 'string' ? toRaw : ''
  const toSegments = toText.trim() ? relativeFolderSegments(toText, '目标文件夹') : []
  const toDir = confinedUnderRoot(
    rootPath,
    toSegments.length ? path.join(rootPath, ...toSegments) : rootPath,
    '目标文件夹',
  )
  if (!directoryExists(toDir)) {
    throw new HttpError(400, toSegments.length ? `目标文件夹不存在：${toSegments.join('/')}（请先新建）` : '目标根目录不存在')
  }
  if (pathKey(path.dirname(realFrom)) === pathKey(toDir)) {
    throw new HttpError(400, '这条音效已经在目标文件夹里了')
  }
  const dest = path.join(toDir, path.basename(realFrom))
  if (fs.existsSync(dest)) throw new HttpError(400, `目标文件夹里已有同名文件：${path.basename(realFrom)}`)
  try {
    fs.renameSync(realFrom, dest)
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      /* 跨盘：先复制过去再删原件，失败时原件仍在 */
      try {
        fs.copyFileSync(realFrom, dest)
        fs.unlinkSync(realFrom)
      } catch (fallback) {
        throw new HttpError(400, `移动失败：${fallback.message}`)
      }
    } else {
      throw new HttpError(400, `移动失败：${error.message}`)
    }
  }
  /* 重扫：旧路径那条会按「磁盘上没了」清掉，新路径按所在文件夹重新入索引（folder 随之变化） */
  indexLibrary(true)
  const moved = assetRowAt(dest)
  if (!moved) throw new HttpError(500, '移动已完成，但索引里没有找到它，请重新扫描一次')
  return {
    item: itemOf(moved),
    from: realFrom.replace(/\\/g, '/'),
    to: dest.replace(/\\/g, '/'),
  }
}

/** 只删空目录：里面还有东西就 400 并说清还有几个 */
function deleteLibraryFolder(rootRaw, pathRaw) {
  const rootPath = registeredRoot(rootRaw)
  const segments = relativeFolderSegments(pathRaw, '文件夹路径')
  const target = confinedUnderRoot(rootPath, path.join(rootPath, ...segments), '文件夹路径')
  if (!directoryExists(target)) throw new HttpError(400, `文件夹不存在：${segments.join('/')}`)
  let entries
  try { entries = fs.readdirSync(target) } catch (error) { throw new HttpError(400, `读不了这个文件夹：${error.message}`) }
  if (entries.length) throw new HttpError(400, `文件夹里还有 ${entries.length} 个文件，请先清空或移走`)
  try {
    fs.rmdirSync(target)
  } catch (error) {
    throw new HttpError(400, `删除失败：${error.message}`)
  }
  return { folder: segments.join('/'), path: target.replace(/\\/g, '/') }
}

/** 文件夹下所有已索引的素材 id（含更深层；按前缀判所在目录，不是字符串前缀） */
function folderAssetIds(target) {
  const ids = []
  for (const row of state.assets.values()) {
    if (!row || !row.path || !inScope(row)) continue
    if (insideOf(target, row.path)) ids.push(row.id)
  }
  return ids
}

/** 递归数一个文件夹里的文件与字节数（符号链接与垃圾文件不算）；读不到的目录跳过 */
function folderFileTally(target) {
  let files = 0
  let bytes = 0
  const walk = (dir, depth) => {
    if (depth > 64) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      let size = 0
      try { size = fs.statSync(full).size } catch { /* 竞态：按 0 字节计 */ }
      files += 1
      bytes += size
    }
  }
  walk(target, 0)
  return { files, bytes }
}

/** 一个文件夹的规模（删除确认里写「将永久删除 N 个文件」用） */
function folderStats(rootRaw, pathRaw) {
  const rootPath = registeredRoot(rootRaw)
  const segments = relativeFolderSegments(pathRaw, '文件夹路径')
  const target = confinedUnderRoot(rootPath, path.join(rootPath, ...segments), '文件夹路径')
  if (!directoryExists(target)) throw new HttpError(400, `文件夹不存在：${segments.join('/')}`)
  const tally = folderFileTally(target)
  return {
    folder: segments.join('/'),
    path: target.replace(/\\/g, '/'),
    files: tally.files,
    bytes: tally.bytes,
    indexed: folderAssetIds(target).length,
  }
}

/**
 * 删一个文件夹，两种口径：
 *   mode: 'index'  只把库里的条目去掉，磁盘文件原样保留（下次扫描会重新出现）
 *   mode: 'delete' 连同文件永久删除（确认框在前端，服务端只认明确的 mode）
 * 不带 mode 时仍是老行为：只删空目录。
 */
function removeLibraryFolder(rootRaw, pathRaw, options = {}) {
  const mode = options.mode === 'delete' ? 'delete' : options.mode === 'index' ? 'index' : ''
  if (!mode) return deleteLibraryFolder(rootRaw, pathRaw)
  const rootPath = registeredRoot(rootRaw)
  const segments = relativeFolderSegments(pathRaw, '文件夹路径')
  const target = confinedUnderRoot(rootPath, path.join(rootPath, ...segments), '文件夹路径')
  if (!directoryExists(target)) throw new HttpError(400, `文件夹不存在：${segments.join('/')}`)
  const ids = folderAssetIds(target)
  if (mode === 'index') {
    deleteLibraryAssets(ids)
    return { folder: segments.join('/'), path: target.replace(/\\/g, '/'), removed: ids.length, deleted: 0 }
  }
  const tally = folderFileTally(target)
  try {
    fs.rmSync(target, { recursive: true, force: false })
  } catch (error) {
    throw new HttpError(400, `删除文件夹失败：${error.message}`)
  }
  if (ids.length) deleteLibraryAssets(ids)
  indexLibrary(true)
  return {
    folder: segments.join('/'),
    path: target.replace(/\\/g, '/'),
    removed: ids.length,
    deleted: tally.files,
  }
}

/** 文件夹改名：同一层里换一个名字，重扫一次索引让条目的 folder 跟着变 */
function renameLibraryFolder(rootRaw, pathRaw, nameRaw) {
  const rootPath = registeredRoot(rootRaw)
  const segments = relativeFolderSegments(pathRaw, '文件夹路径')
  const target = confinedUnderRoot(rootPath, path.join(rootPath, ...segments), '文件夹路径')
  if (!directoryExists(target)) throw new HttpError(400, `文件夹不存在：${segments.join('/')}`)
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : ''
  if (!name) throw new HttpError(400, 'name：请给出新的文件夹名')
  checkFolderName(name)
  if (segments[segments.length - 1] === name) {
    return { folder: segments.join('/'), path: target.replace(/\\/g, '/') }
  }
  const dest = confinedUnderRoot(rootPath, path.join(path.dirname(target), name), '新文件夹名')
  if (fs.existsSync(dest)) throw new HttpError(400, `同一层里已经有“${name}”了`)
  try {
    fs.renameSync(target, dest)
  } catch (error) {
    throw new HttpError(400, `重命名失败：${error.message}`)
  }
  indexLibrary(true)
  return {
    folder: [...segments.slice(0, -1), name].join('/'),
    path: dest.replace(/\\/g, '/'),
  }
}

/** 同盘 rename，跨盘（EXDEV）复制后删原件；失败时原件仍在 */
function relocateFile(from, dest) {
  try {
    fs.renameSync(from, dest)
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      try {
        fs.copyFileSync(from, dest)
        fs.unlinkSync(from)
      } catch (fallback) {
        throw new HttpError(400, `移动失败：${fallback.message}`)
      }
      return
    }
    throw new HttpError(400, `移动失败：${error.message}`)
  }
}

/**
 * 批量移动：把多条素材挪进同一个文件夹（to 为空 = 根目录），只重扫一次索引。
 * 单条失败不影响其余，返回 { moved, failed: [{ from, error }] }。
 */
function moveLibraryAssets(rootRaw, fromsRaw, toRaw) {
  const rootPath = registeredRoot(rootRaw)
  if (!Array.isArray(fromsRaw) || !fromsRaw.length) throw new HttpError(400, 'froms：请给出要移动的音效路径')
  const toSegments = typeof toRaw === 'string' && toRaw.trim() ? relativeFolderSegments(toRaw, '目标文件夹') : []
  const toDir = confinedUnderRoot(
    rootPath,
    toSegments.length ? path.join(rootPath, ...toSegments) : rootPath,
    '目标文件夹',
  )
  if (!directoryExists(toDir)) {
    throw new HttpError(400, toSegments.length ? `目标文件夹不存在：${toSegments.join('/')}（请先新建）` : '目标根目录不存在')
  }
  let moved = 0
  const failed = []
  for (const fromRaw of fromsRaw) {
    const fromText = typeof fromRaw === 'string' ? fromRaw.trim() : ''
    try {
      if (!fromText) throw new HttpError(400, '路径为空')
      if (!path.isAbsolute(fromText)) throw new HttpError(400, '必须是完整路径')
      const fromAbs = confinedUnderRoot(rootPath, fromText, 'from 路径')
      let realFrom
      try { realFrom = fs.realpathSync(fromAbs) } catch { throw new HttpError(400, `找不到这条音效：${fromText}`) }
      confinedUnderRoot(rootPath, realFrom, 'from 路径')
      if (!fs.statSync(realFrom).isFile()) throw new HttpError(400, '不是一个文件')
      if (!assetRowAt(fromAbs) && !assetRowAt(realFrom)) throw new HttpError(400, '还没有进索引')
      if (pathKey(path.dirname(realFrom)) === pathKey(toDir)) throw new HttpError(400, '已经在目标文件夹里了')
      const dest = path.join(toDir, path.basename(realFrom))
      if (fs.existsSync(dest)) throw new HttpError(400, `目标文件夹里已有同名文件：${path.basename(realFrom)}`)
      relocateFile(realFrom, dest)
      moved += 1
    } catch (error) {
      failed.push({ from: fromText, error: error.message })
    }
  }
  if (moved) indexLibrary(true)
  return { moved, failed, version: state.revision }
}

/**
 * 把整个文件夹移到另一个文件夹下（to 为空 = 根目录）—— 侧栏拖拽文件夹的服务端。
 *
 * 拒绝：源不存在、目标不存在、移到自身 / 自己的子目录、目标下有同名文件夹。
 * 同盘 rename；跨盘（EXDEV）cpSync + rmSync。移动后重扫一次，索引里的 folder 随之更新。
 */
function moveLibraryFolder(rootRaw, fromRaw, toRaw) {
  const rootPath = registeredRoot(rootRaw)
  const fromSegments = relativeFolderSegments(fromRaw, '源文件夹')
  const fromDir = confinedUnderRoot(rootPath, path.join(rootPath, ...fromSegments), '源文件夹')
  if (!directoryExists(fromDir)) throw new HttpError(400, `文件夹不存在：${fromSegments.join('/')}`)
  const toText = typeof toRaw === 'string' ? toRaw.trim() : ''
  const toSegments = toText ? relativeFolderSegments(toRaw, '目标文件夹') : []
  const toDir = confinedUnderRoot(
    rootPath,
    toSegments.length ? path.join(rootPath, ...toSegments) : rootPath,
    '目标文件夹',
  )
  if (!directoryExists(toDir)) {
    throw new HttpError(400, toSegments.length ? `目标文件夹不存在：${toSegments.join('/')}（请先新建）` : '目标根目录不存在')
  }
  const name = fromSegments[fromSegments.length - 1]
  if (pathKey(fromDir) === pathKey(toDir)) throw new HttpError(400, '文件夹已经在目标位置里了')
  if (insideOf(fromDir, toDir)) throw new HttpError(400, '不能把文件夹移动到它自己或它的子目录里')
  const dest = path.join(toDir, name)
  /* 原地不动：拖回同一个父目录，按成功处理，不做任何磁盘操作 */
  if (pathKey(dest) === pathKey(fromDir)) {
    return {
      from: fromSegments.join('/'),
      to: fromSegments.join('/'),
      folder: fromSegments.join('/'),
      path: fromDir.replace(/\\/g, '/'),
      version: state.revision,
    }
  }
  if (fs.existsSync(dest)) {
    throw new HttpError(400, `目标位置已有同名文件夹：${toSegments.length ? `${toSegments.join('/')}/` : ''}${name}`)
  }
  try {
    fs.renameSync(fromDir, dest)
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      try {
        fs.cpSync(fromDir, dest, { recursive: true })
        fs.rmSync(fromDir, { recursive: true, force: false })
      } catch (fallback) {
        throw new HttpError(400, `移动文件夹失败：${fallback.message}`)
      }
    } else {
      throw new HttpError(400, `移动文件夹失败：${error.message}`)
    }
  }
  indexLibrary(true)
  return {
    from: fromSegments.join('/'),
    to: [...toSegments, name].join('/'),
    folder: [...toSegments, name].join('/'),
    path: dest.replace(/\\/g, '/'),
    version: state.revision,
  }
}

// ---------------------------------------------------------------- 导入与移出库

/** 导入走目录时最多看多深、最多收多少个文件（一次拖进一颗盘的根也不至于把服务端拖死） */
const IMPORT_MAX_DEPTH = 12
const IMPORT_FILE_CAP = 5000
const IMPORT_CONCURRENCY = 4

/** 把要导入的目录走一遍，收音频 / 视频（跳过隐藏目录与符号链接） */
function walkImportFolder(dir, rel, depth, out) {
  if (depth > IMPORT_MAX_DEPTH || out.length >= IMPORT_FILE_CAP) return
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (out.length >= IMPORT_FILE_CAP) return
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
    const full = path.join(dir, entry.name)
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      walkImportFolder(full, childRel, depth + 1, out)
      continue
    }
    if (!entry.isFile()) continue
    const forward = full.replace(/\\/g, '/')
    if (!isAudioPath(forward) && !isVideoPath(forward)) continue
    out.push({ source: forward, name: entry.name, rel: childRel })
  }
}

/** 固定并发地跑一组异步任务（导入复制用 4 路；盘是瓶颈，再多只添乱） */
async function poolEach(items, limit, fn) {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      await fn(items[index], index)
    }
  })
  await Promise.all(workers)
}

/** 索引里已有的「同名同大小」指纹：索引没有 hash 字段，这就是不读盘的去重口径 */
function indexedIdentity(name, size) {
  return `${String(name).toLowerCase()}|${size}`
}

/**
 * 导入：把磁盘上别处的文件复制进某个已登记的根目录（toolbar / 拖入 / 右键都走这里）。
 *
 * 复制用 fs.copyFile、并发 4；索引里没有 hash 字段（已确认），去重按「同名 + 同大小」：
 * 库里已经有同样名字和字节数的文件就跳过，同一批里重复的也只留第一份。
 * 复制完成后只 indexLibrary(true) 一次，返回 { imported, skipped, failed }。
 *
 * @param {{ root?: unknown, folder?: unknown, paths?: unknown, keepStructure?: unknown, onDuplicate?: unknown }} body
 */
async function importLibraryFiles(body) {
  const rootPath = registeredRoot(body.root)
  const folderText = typeof body.folder === 'string' ? body.folder.trim() : ''
  const segments = folderText ? relativeFolderSegments(folderText, '目标文件夹') : []
  const destDir = confinedUnderRoot(
    rootPath,
    segments.length ? path.join(rootPath, ...segments) : rootPath,
    '目标文件夹',
  )
  if (!directoryExists(destDir)) {
    throw new HttpError(400, segments.length ? `目标文件夹不存在：${segments.join('/')}（请先新建）` : '目标根目录不存在')
  }
  const rawPaths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === 'string' && p.trim()) : []
  if (!rawPaths.length) throw new HttpError(400, 'paths：请给出要导入的文件或文件夹')
  const keepStructure = body.keepStructure === true
  const onDuplicate = ['skip', 'rename', 'overwrite'].includes(body.onDuplicate) ? body.onDuplicate : 'skip'

  const files = []
  const failed = []
  for (const raw of rawPaths.slice(0, 200)) {
    const source = raw.trim()
    if (!path.isAbsolute(source)) throw new HttpError(400, `导入路径必须是完整路径：${source}`)
    let stat
    try { stat = fs.statSync(source) } catch { throw new HttpError(400, `找不到要导入的路径：${source}`) }
    if (stat.isDirectory()) {
      const base = path.basename(path.resolve(source))
      const found = []
      walkImportFolder(path.resolve(source).replace(/\\/g, '/'), '', 0, found)
      for (const entry of found) {
        files.push({
          source: entry.source,
          name: entry.name,
          rel: keepStructure ? `${base}/${entry.rel}` : entry.name,
        })
      }
      continue
    }
    if (!stat.isFile()) continue
    const forward = path.resolve(source).replace(/\\/g, '/')
    if (!isAudioPath(forward) && !isVideoPath(forward)) {
      failed.push({ path: forward, error: '不是音频或视频文件' })
      continue
    }
    files.push({ source: forward, name: path.basename(source), rel: path.basename(source) })
  }

  const overflow = Math.max(0, files.length - IMPORT_FILE_CAP)
  /* 索引里已有的路径与「同名 + 同大小」指纹各扫一遍：导入几千个文件时不能每条都全表比 */
  const indexedPaths = new Set()
  const identities = new Set()
  for (const row of state.assets.values()) {
    if (!row || !row.path || !inScope(row)) continue
    indexedPaths.add(pathKey(row.path))
    identities.add(indexedIdentity(path.basename(row.path), row.size ?? 0))
  }
  const taken = (target) => fs.existsSync(target) || indexedPaths.has(pathKey(target))
  const skipped = []
  const fresh = []
  const seen = new Set()
  for (const file of files.slice(0, IMPORT_FILE_CAP)) {
    const identity = indexedIdentity(file.name, (() => {
      try { return fs.statSync(file.source).size } catch { return -1 }
    })())
    /* 库里已有同样一份（同名同大小）就跳过；rename / overwrite 是用户明确要再落一份 / 覆盖，交给下面的计划 */
    if (seen.has(identity) || (onDuplicate === 'skip' && identities.has(identity))) {
      skipped.push({ source: file.source, reason: 'duplicate' })
      continue
    }
    seen.add(identity)
    fresh.push(file)
  }
  if (overflow) skipped.push({ source: '', reason: `超过单次上限 ${IMPORT_FILE_CAP} 个` })

  const plan = planImport({
    files: fresh,
    dest: destDir.replace(/\\/g, '/'),
    keepStructure,
    onDuplicate,
    taken,
  })
  skipped.push(...plan.skipped)

  let imported = 0
  await poolEach(plan.copies, IMPORT_CONCURRENCY, async (copy) => {
    try {
      await fs.promises.mkdir(path.dirname(copy.path), { recursive: true })
      await fs.promises.copyFile(copy.source, copy.path)
      imported += 1
    } catch (error) {
      failed.push({ path: copy.source, error: error.message })
    }
  })
  if (imported) indexLibrary(true)
  return { imported, skipped: skipped.length, failed, version: state.revision }
}

/**
 * 从库里移出若干条（按 id 或路径）。**只动索引，不动磁盘文件**：这里是浏览器 / 服务端的删除，
 * 没有回收站可去；要求的「Shift+Delete 进回收站」在没有桌面回收站桥时降级为同一个动作，
 * 由 note 告诉前端「文件仍在磁盘上」。
 * @param {{ ids?: unknown, paths?: unknown, trash?: unknown }} body
 */
function deleteLibraryFiles(body) {
  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string') : []
  const paths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === 'string') : []
  const chosen = new Set()
  for (const id of ids) {
    const row = state.assets.get(id)
    if (row && inScope(row)) chosen.add(id)
  }
  for (const p of paths) {
    const row = assetRowAt(p)
    if (row && inScope(row)) chosen.add(row.id)
  }
  if (!chosen.size) return { removed: 0, note: null, version: state.revision }
  deleteLibraryAssets([...chosen])
  const trash = body.trash === true
  return {
    removed: chosen.size,
    note: trash ? 'trash-unavailable' : null,
    version: state.revision,
  }
}


/** 左侧树最多画到根下第 4 层；再深就没有入口，靠搜索找，避免一次读出巨型目录 */
const FOLDER_TREE_MAX_DEPTH = 4

/**
 * 某个根目录下的子文件夹，**空目录也在内**（左侧树要能把刚建的空文件夹画出来）。
 * 递归、跳过隐藏目录（以 `.` 开头）与符号链接、最多 4 层，按路径排序后返回相对路径。
 * 根目录不在磁盘上（移动硬盘没插）时给空清单，不报错：登记过不等于此刻可达。
 */
function listLibraryFolders(rootRaw) {
  const rootPath = registeredRoot(rootRaw)
  /* Eagle's categories are logical: `images/<id>.info` is storage, not a
     category the person ever made. Read its own folder tree instead. */
  if (isEagleLibrary(rootPath)) {
    try {
      const folders = readEagleFolders(rootPath).map((one) => ({
        path: one,
        name: one.split('/').pop() ?? one,
        depth: one.split('/').length,
      }))
      return { folders }
    } catch (error) {
      console.warn(`[sfx-library] Eagle 分类读取失败：${rootPath}`, error?.message ?? error)
      return { folders: [] }
    }
  }
  const folders = []
  const walk = (dir, rel, depth) => {
    if (depth >= FOLDER_TREE_MAX_DEPTH) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || !entry.isDirectory()) continue
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      folders.push({ path: childRel, name: entry.name, depth: depth + 1 })
      walk(path.join(dir, entry.name), childRel, depth + 1)
    }
  }
  walk(rootPath, '', 0)
  folders.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { folders }
}

// ---------------------------------------------------------------- 路由

/** 还没 init 过就先按这个人的共享目录建起来：Studio 起来后的第一个请求会把目录建好。 */
function ensureInit() {
  if (!state.ready) init(path.join(sharedHome(), 'sfx-library'))
}

/**
 * A path a sound may be played from: one inside a folder this person added, and nothing else. `..` is resolved away
 * first, and a symlink that leads out is refused by the same test on the real path; outside all of them: 403.
 * @param {string} wanted
 */
function fileInRoots(wanted) {
  ensureInit()
  if (!wanted || !path.isAbsolute(wanted)) throw new HttpError(403, 'not a path in your sound folders')
  const resolved = path.resolve(wanted)
  if (!belongsToRoot(resolved, readLibraryRoots())) throw new HttpError(403, 'not a path in your sound folders')
  let real
  try { real = fs.realpathSync(resolved) } catch { throw new HttpError(404, 'no such file'); }
  const realRoots = readLibraryRoots().map((root) => {
    let rootReal = root.path
    try { rootReal = fs.realpathSync(root.path) } catch { /* a folder not there is no place to play from */ }
    return { ...root, path: rootReal };
  });
  if (!belongsToRoot(real, realRoots)) throw new HttpError(403, 'not a path in your sound folders')
  return real
}

/** 一次只扫一份：上一次还没走完就再点一次，第二次并进去而不是并行走两遍。 */
let scanning = false
/* whether this Studio has walked the folders once of its own accord (the first ask of the drawer), per library */
const walked = { sfx: false, music: false }

/**
 * 启动时扫一次（server.mjs 的 startStudio 调）：没有登记过根目录就什么都不做，
 * 否则后台增量走一遍——目录 mtime 没动的会被跳过，所以重复启动的代价接近零。
 * 返回 false 表示没有可扫的目录。
 */
function sfxLibraryStart() {
  ensureInit()
  /* 两套库各自按自己的源文件夹判断要不要启动扫描 */
  const due = ['sfx', 'music'].filter((scope) => scopeStore.run(scope, () => readLibraryRoots().length > 0))
  if (!due.length) return false
  if (scanning) return true
  scanning = true
  for (const scope of due) walked[scope] = true
  setImmediate(() => {
    void (async () => {
      try {
        for (const scope of due) {
          await scopeStore.run(scope, () => indexLibraryReady())
        }
      } catch (e) {
        console.error(`[sfx-library] startup walk failed`, e)
      } finally { scanning = false }
    })()
  })
  return true
}

async function handleLibraryRoute(req, res, parts) {
  ensureInit()
  const scope = currentScope()
  const url = new URL(req.url ?? '/', 'http://studio')
  const query = url.searchParams
  const roots = () => readLibraryRoots().map((root) => ({ id: root.path, ...root }))
  /* the first time the drawer asks, the folders are walked once in the background: a folder someone added last time is
     brought up to date without their asking (each walk skips a folder whose own mtime has not moved) */
  if (!walked[scope] && readLibraryRoots().length) {
    walked[scope] = true
    setImmediate(() => {
      void indexLibraryReady().catch((e) => console.error('[sfx-library] walk failed', e))
    })
  }
  if (!parts.length && req.method === 'GET') {
    /* tag 可重复：`?tag=a&tag=b` 是「同时有 a 和 b」的交集（旧单参数行为不变） */
    const asked = {
      offset: query.get('offset'), limit: query.get('limit'), q: query.get('q'), folder: query.get('folder'),
      tags: query.getAll('tag'), sec: query.get('sec'),
      /* 筛选 / 排序 / 富字段：都给 libraryPage 与 libraryPageSemantic 同一套解析（见 filterSpecOf / sortRows） */
      quick: query.get('quick'), color: query.getAll('color'), shape: query.getAll('shape'),
      rating: query.getAll('rating'), format: query.getAll('format'), ucs: query.getAll('ucs'),
      matchAll: query.get('matchAll'),
      durationMin: query.get('durationMin'), durationMax: query.get('durationMax'),
      sampleRate: query.get('sampleRate'), channels: query.get('channels'),
      rmsMin: query.get('rmsMin'), rmsMax: query.get('rmsMax'),
      peakOffsetMin: query.get('peakOffsetMin'), peakOffsetMax: query.get('peakOffsetMax'),
      sort: query.get('sort'), seed: query.get('seed'), meta: query.get('meta'),
    }
    // semantic=1 且有查询词才走语义融合；无 q 跳过语义（§4.7.1），布尔写法也不进语义（打分对布尔无意义）
    const page = query.get('semantic') === '1' && String(asked.q ?? '').trim() && !hasBooleanSyntax(String(asked.q))
      ? await libraryPageSemantic(asked)
      : libraryPage(asked)
    return json(res, 200, { ...page, roots: roots() })
  }
  if (parts.length === 1 && parts[0] === 'roots' && req.method === 'GET') return json(res, 200, { roots: roots() })
  if (parts.length === 1 && parts[0] === 'roots' && req.method === 'POST') {
    const { path: folder, recursive } = /** @type {{ path?: unknown, recursive?: unknown }} */ (await readJson(req) ?? {})
    if (typeof folder !== 'string' || !folder.trim()) throw new HttpError(400, '请给出这个电脑上的一个文件夹')
    const at = normalizeRootPath(folder)
    if (!at) throw new HttpError(400, `这个文件夹路径无效：${folder.trim()}`)
    if (!path.isAbsolute(at)) throw new HttpError(400, `请给出完整的文件夹路径：${at}`)
    if (!directoryExists(at)) throw new HttpError(400, `这个文件夹不存在或没有访问权限：${at}`)
    /* an Eagle `.library` is read through its own metadata; one that cannot be read would only fail later in the rail */
    if (isEagleLibrary(at)) {
      try {
        readEagleFolders(at)
      } catch {
        throw new HttpError(400, `这个 Eagle 素材库的 metadata.json 读不出来：${at}`)
      }
    }
    upsertLibraryRoot(at, recursive !== false)
    return json(res, 200, { roots: roots() })
  }
  if (parts.length >= 2 && parts[0] === 'roots' && req.method === 'DELETE') {
    /* a path is one part when it has no slash, and several when it has: the whole rest names it */
    const at = parts.slice(1).join('/')
    if (!readLibraryRoots().some((root) => root.path === at)) throw new HttpError(404, 'no such sound folder')
    deleteLibraryRoot(at)
    return json(res, 200, { roots: roots() })
  }
  if (parts.length === 1 && parts[0] === 'scan' && req.method === 'POST') {
    /* in the background: a first walk of a big folder takes a while, and the request has nothing to wait for */
    if (!scanning) {
      scanning = true;
      setImmediate(() => {
        void (async () => {
          try { await indexLibraryReady() } catch (e) { console.error('[sfx-library] walk failed', e) } finally { scanning = false }
          /* 语义文本向量后台补齐：不 await（首用要下 ≈139MB 模型），失败只降级语义、不碰列表可用性 */
          backfillTextEmbeddings().catch((e) => console.error('[sfx-library] text embedding backfill failed', e))
        })()
      });
    }
    return json(res, 200, { started: true })
  }
  /* R7 文件夹：真实磁盘目录 —— 新建、把音效移进去、只删空目录（见本节上方那一节） */
  if (parts.length === 1 && parts[0] === 'folders' && req.method === 'GET') {
    return json(res, 200, listLibraryFolders(query.get('root') ?? ''))
  }
  if (parts.length === 2 && parts[0] === 'folders' && parts[1] === 'stats' && req.method === 'GET') {
    return json(res, 200, folderStats(query.get('root') ?? '', query.get('path') ?? ''))
  }
  if (parts.length === 2 && parts[0] === 'folders' && parts[1] === 'rename' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, path?: unknown, name?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...renameLibraryFolder(body.root, body.path, body.name) })
  }
  /* 拖拽文件夹：移动整个目录到另一目录（to 为空 = 根）。Eagle 的目录由 Eagle 管，这里拒绝 */
  if (parts.length === 2 && parts[0] === 'folders' && parts[1] === 'move' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, from?: unknown, to?: unknown }} */ (await readJson(req) ?? {})
    if (isEagleLibrary(registeredRoot(body.root))) {
      throw new HttpError(400, 'Eagle 库的文件夹由 Eagle 管理，不能在 Studio 里移动')
    }
    return json(res, 200, { ok: true, ...moveLibraryFolder(body.root, body.from, body.to) })
  }
  /* 标签：清单（侧栏标签区）与批量增删改（多选后打标） */
  if (parts.length === 1 && parts[0] === 'tags' && req.method === 'GET') {
    return json(res, 200, listTags())
  }
  if (parts.length === 1 && parts[0] === 'tags' && req.method === 'POST') {
    const body = /** @type {{ ids?: unknown, tags?: unknown, mode?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...setAssetTags(body) })
  }
  if (parts.length === 1 && parts[0] === 'folders' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, path?: unknown }} */ (await readJson(req) ?? {})
    const rootPath = registeredRoot(body.root)
    if (isEagleLibrary(rootPath)) {
      try {
        return json(res, 200, { ok: true, ...createEagleFolder(rootPath, body.path) })
      } catch (error) {
        throw new HttpError(400, error?.message ?? '无法在 Eagle 库里新建文件夹')
      }
    }
    return json(res, 200, { ok: true, ...createLibraryFolder(body.root, body.path) })
  }
  if (parts.length === 1 && parts[0] === 'folders' && req.method === 'DELETE') {
    const body = /** @type {{ root?: unknown, path?: unknown, mode?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, {
      ok: true,
      ...removeLibraryFolder(body.root, body.path, { mode: body.mode }),
    })
  }
  if (parts.length === 1 && parts[0] === 'move' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, from?: unknown, to?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...moveLibraryAsset(body.root, body.from, body.to), version: state.revision })
  }
  if (parts.length === 1 && parts[0] === 'move-many' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, froms?: unknown, to?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...moveLibraryAssets(body.root, body.froms, body.to) })
  }
  if (parts.length === 1 && parts[0] === 'import' && req.method === 'POST') {
    const body = /** @type {{ root?: unknown, folder?: unknown, paths?: unknown, keepStructure?: unknown, onDuplicate?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...(await importLibraryFiles(body)) })
  }
  if (parts.length === 1 && parts[0] === 'delete' && req.method === 'POST') {
    const body = /** @type {{ paths?: unknown, ids?: unknown, trash?: unknown }} */ (await readJson(req) ?? {})
    return json(res, 200, { ok: true, ...deleteLibraryFiles(body) })
  }
  if (parts.length === 1 && parts[0] === 'file' && req.method === 'GET') {
    /* the same response the projects' own media get (media.mjs), a range answered as one so the player can seek */
    sendMedia(req, res, fileInRoots(query.get('path') ?? ''), { check: true })
    return
  }
  /* 语义模型的状态与叫停：前端据此区分「没下过」「正在下载」「下载失败可重试」「已就绪」，
     而不是把前三种都显示成同一条「语义检索暂不可用」（P1-4）。 */
  if (parts.length === 1 && parts[0] === 'semantic' && req.method === 'GET') return json(res, 200, semanticState())
  if (parts.length === 2 && parts[0] === 'semantic' && parts[1] === 'cancel' && req.method === 'POST') {
    const stopped = cancelSemanticModel()
    return json(res, 200, { ok: true, stopped, state: semanticState() })
  }
  if (parts.length === 1 && parts[0] === 'peaks' && req.method === 'GET') {
    /* a page of the list asks once: `?ids=a,b,c` reads the shards those sounds are in, all of them, in one answer — a
       page of 200 sounds is 200 requests otherwise (`?id=` stays for a single one) */
    const many = (query.get('ids') ?? '').split(',').map((one) => one.trim()).filter(Boolean)
    if (many.length) {
      const found = await analysesWithPeaks(many.slice(0, 500))
      return json(res, 200, { analyses: found })
    }
    const id = query.get('id') ?? ''
    /* one shard read, not the whole analysis of every sound; a sound imported without peaks gets them now */
    const one = (await analysisWithPeaks(id)) ?? readAnalysesByIds([id], { withPeaks: true, withEmbedding: false })[id]
    if (!one) throw new HttpError(404, 'no analysis for that sound')
    return json(res, 200, one)
  }
  /* 保存的筛选（P1-5）：一套筛选条件存下来、命名、随时切回。
     存的是前端那个 LibraryFilter 本身（src/library-saved-filters.mjs），两套库各存各的（跟 roots.json 一个口径）。 */
  if (parts.length === 1 && parts[0] === 'saved-filters' && req.method === 'GET') {
    return json(res, 200, { filters: readSavedFilters(savedFiltersAt()) })
  }
  if (parts.length === 1 && parts[0] === 'saved-filters' && req.method === 'POST') {
    const body = /** @type {{ name?: unknown, filter?: unknown, id?: unknown }} */ (await readJson(req) ?? {})
    try {
      return json(res, 200, { ok: true, filter: saveSavedFilter(savedFiltersAt(), body) })
    } catch (e) {
      /* 名字或筛选不合：一句中文 + 下一步做什么（src/local-errors.mjs 的口径） */
      if (e instanceof LocalError) throw new HttpError(400, e.message, { action: e.action })
      throw e
    }
  }
  if (parts.length === 2 && parts[0] === 'saved-filters' && req.method === 'DELETE') {
    /* body { root? }：跟别的接口一样收下，但筛选是这套库自己的，跟哪一个根无关 */
    await readJson(req).catch(() => ({}))
    return json(res, 200, { ok: true, removed: removeSavedFilter(savedFiltersAt(), parts[1]) })
  }
  throw new HttpError(404, 'no such thing')
}

/**
 * The sound library's API (see the file's first comment for the list). `scope` picks which library the
 * same routes read and write: 'sfx' (the person's sounds) or 'music' (the local music library).
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 * @param {'sfx' | 'music'} [scope]
 */
export function sfxLibraryRoute(req, res, parts, scope = 'sfx') {
  return scopeStore.run(scope, () => handleLibraryRoute(req, res, parts))
}

export {
  init,
  sfxLibraryStart,
  dataDir,
  // 读
  readLibrary,
  readLibraryPage,
  readAssetsByIds,
  readAnalysesByIds,
  readFailures,
  // 文本向量补齐：逐片走 + 「跑过一遍」的记号（见 sfx-semantic.mjs backfillTextEmbeddings）
  forEachAnalysesShard,
  assetCount,
  readTextBackfillMark,
  writeTextBackfillMark,
  readLibraryRoots,
  readLibraryFileIndex,
  readSearchSignatures,
  searchAssets,
  filterAssetIds,
  listTags,
  counts,
  // 写
  upsertLibrary,
  writeAnalysis,
  upsertAnalyses,
  patchAssetsMeta,
  updateAssetDurations,
  recordAnalysisFailures,
  clearAnalysisFailures,
  setAssetsUcs,
  setAssetTags,
  moveLibraryFolder,
  deleteLibraryAssets,
  deleteLibraryAssetsByPaths,
  upsertLibraryRoot,
  deleteLibraryRoot,
  syncLibraryRoots,
  // 走文件夹、建索引（新的一层：扫描完把新条目写进索引）
  indexLibrary,
  libraryPage,
  libraryPageSemantic,
  // 试听前的路径校验：单测直接拿它验「根目录外一概不读」
  fileInRoots,
  // 调试 / 迁移用
  state as _state,
  // 窄化规则导出给单测：它与渲染层 assetFolders 必须逐字一致，值得被逐条锁死
  folderText,
  folderList,
  // 签名公式导出给跨侧黄金用例：cjs ↔ ts 的约定，两侧必须能直接互调才测得动
  signatureOf,
}
