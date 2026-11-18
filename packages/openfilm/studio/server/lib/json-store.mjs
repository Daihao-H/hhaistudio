/**
 * The floor under a library kept on this computer: JSON and JSONL files, no database. Four decisions hold it together:
 *   1. an atomic write — into `<file>.tmp-<pid>`, then a rename, so a crash leaves no half file;
 *   2. a journal — big tables append one line per change to `.journal.jsonl` instead of rewriting the whole file per
 *      row; replaying the lines is idempotent (a line the base file already holds replays to the same value), so a
 *      crash between the rewrite and the journal's truncation loses nothing;
 *   3. merged writes — many changes become one whole-file write after a pause (with a longest wait), so an import of
 *      tens of thousands of sounds compacts once, not tens of thousands of times;
 *   4. quarantine — a file that will not parse is renamed `<file>.corrupt-<stamp>` and kept, and the library opens
 *      with no rows rather than not at all.
 *
 * All of it is synchronous: its callers read synchronously (as they did over SQLite), and a Promise layer would buy
 * nothing but orchestration.
 */
import fs from 'node:fs'
import path from 'node:path'

/** 小表（设置 / 预制包 / 源文件夹）：250ms 内合并 */
const DEBOUNCE_MS = 250
/** 小表最长攒 3s 必须落盘一次 */
const MAX_WAIT_MS = 3000
/** 大表（素材 / 标签 / 分析）攒久一点，减少整文件重写次数 */
const BULK_DEBOUNCE_MS = 5000
const BULK_MAX_WAIT_MS = 30000
/** 追加日志超过这个体积就强制压一次 */
const COMPACT_BYTES = 16 * 1024 * 1024

/** 所有实例，退出前统一 flush */
const stores = new Set()

/**
 * 「按需创建 + LRU 淘汰」的仓库（分析详情分片）走这条旁路。
 *
 * 为什么不能直接塞进 `stores`：那些分片被淘汰时会调 `dispose()`，
 * 而 `dispose()` 会把自己从 `stores` 里摘掉（否则整个分片对象被 Set 强引用，
 * 等于永不释放）。摘掉之后问题来了——**仍在缓存里的分片**如果恰好经历过一次
 * 淘汰循环，退出收尾 `flushAll()` 就再也收不到它，它的 journal 跨会话只增不减
 * （数据靠 journal 重放还能恢复，但「退出必须 flushAll」这条契约就破了）。
 *
 * 所以退出收尾要额外问一次「现在谁还活着」。
 */
const storeProviders = new Set()

/** 注册一个「当前存活实例」的提供者；返回反注册函数 */
function registerStoreProvider(provide) {
  storeProviders.add(provide)
  return () => storeProviders.delete(provide)
}

function ensureDir(file) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
}

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 坏文件不要删：改名保留，用户还能拿去人工抢救 */
function quarantine(file) {
  try {
    fs.renameSync(file, `${file}.corrupt-${stamp()}`)
    console.warn(`[haisfx:json] 已隔离损坏文件 → ${file}.corrupt-*`)
  } catch {
    /* 改名失败只能放弃 */
  }
}

function readJsonSync(file, fallback) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback
    throw err
  }
  if (!raw.trim()) return fallback
  try {
    return JSON.parse(raw)
  } catch (err) {
    console.warn(`[haisfx:json] 解析失败（${file}）：${err.message}`)
    quarantine(file)
    return fallback
  }
}

function writeJsonAtomicSync(file, value, space) {
  ensureDir(file)
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, space ? JSON.stringify(value, null, space) : JSON.stringify(value))
  fs.renameSync(tmp, file)
}

function journalPathOf(baseFile) {
  return baseFile.replace(/\.json$/i, '') + '.journal.jsonl'
}

// ---------------------------------------------------------------- 小表

/**
 * 小表：整份 JSON 读进内存，改完防抖落盘。
 * `value` 允许是对象或数组，调用方自己保证结构。
 */
class JsonFile {
  /** @param {string} file @param {unknown} fallback @param {{debounceMs?: number, maxWaitMs?: number, space?: number}} [options] */
  constructor(file, fallback, options = {}) {
    this.file = file
    this.fallback = fallback
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS
    this.maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS
    this.space = options.space ?? 0
    this.value = structuredClone(fallback)
    this.loaded = false
    this.timer = null
    this.firstDirtyAt = 0
    stores.add(this)
  }

  load() {
    if (this.loaded) return this.value
    this.loaded = true
    const raw = readJsonSync(this.file, undefined)
    if (raw === undefined) return this.value
    // 类型不符（手改坏了）时回落到默认值，不让调用方面对意外结构
    if (Array.isArray(this.fallback) !== Array.isArray(raw)) {
      console.warn(`[haisfx:json] ${this.file} 结构不是预期的${Array.isArray(this.fallback) ? '数组' : '对象'}，回落默认值`)
      quarantine(this.file)
      return this.value
    }
    this.value = raw
    return this.value
  }

  /** 整份替换（内部会排一次落盘） */
  replace(next) {
    this.load()
    this.value = next
    this.schedule()
    return next
  }

  update(mutator) {
    this.load()
    mutator(this.value)
    this.schedule()
    return this.value
  }

  schedule() {
    const now = Date.now()
    if (!this.firstDirtyAt) this.firstDirtyAt = now
    if (this.timer) clearTimeout(this.timer)
    const wait = now - this.firstDirtyAt >= this.maxWaitMs ? 0 : this.debounceMs
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushSync()
    }, wait)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  flushSync() {
    this.load()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.firstDirtyAt = 0
    writeJsonAtomicSync(this.file, this.value, this.space)
  }

  /** 释放（分片缓存淘汰时用）：先落盘，再退出统一 flush 名单 */
  dispose() {
    try {
      this.flushSync()
    } catch {
      /* 忽略 */
    }
    stores.delete(this)
  }
}

// ---------------------------------------------------------------- 大表

/**
 * 大表：`{key: value}` 的 JSON 对象 + 追加日志。
 *
 * - 改动只追加一行 `{"k":key,"v":value}`（删除是 `{"k":key}`），
 *   单条写入是 O(1)，导入 6 万素材不会触发 6 万次整文件重写；
 * - 基准文件 + 日志行重放 = 当前状态；日志超过阈值或攒够时间才压缩回基准文件。
 */
class JournaledMap {
  /** @param {string} baseFile @param {{debounceMs?: number, maxWaitMs?: number, compactBytes?: number, space?: number}} [options] */
  constructor(baseFile, options = {}) {
    this.file = baseFile
    this.journalFile = journalPathOf(baseFile)
    this.debounceMs = options.debounceMs ?? BULK_DEBOUNCE_MS
    this.maxWaitMs = options.maxWaitMs ?? BULK_MAX_WAIT_MS
    this.compactBytes = options.compactBytes ?? COMPACT_BYTES
    this.space = options.space ?? 0
    this.map = new Map()
    this.loaded = false
    this.timer = null
    this.firstDirtyAt = 0
    this.journalBytes = 0
    this.journalLines = 0
    this.pendingFlush = false
    stores.add(this)
  }

  load() {
    if (this.loaded) return this
    this.loaded = true
    const base = readJsonSync(this.file, {})
    if (base && typeof base === 'object' && !Array.isArray(base)) {
      for (const [k, v] of Object.entries(base)) this.map.set(k, v)
    } else if (base !== null && base !== undefined) {
      console.warn(`[haisfx:json] ${this.file} 不是对象，按空库处理`)
      quarantine(this.file)
    }
    this.replayJournal()
    return this
  }

  /** 重放追加日志（进程崩溃 / 未压缩时的恢复路径） */
  replayJournal() {
    let raw
    try {
      raw = fs.readFileSync(this.journalFile, 'utf8')
    } catch {
      return
    }
    this.journalBytes = Buffer.byteLength(raw)
    if (!raw.trim()) return
    let lines = 0
    let broken = 0
    for (const line of raw.split('\n')) {
      const text = line.trim()
      if (!text) continue
      lines++
      let entry
      try {
        entry = JSON.parse(text)
      } catch {
        // 崩在写一半的最后一行：丢弃即可（后续行不存在）
        broken++
        continue
      }
      if (!entry || typeof entry.k !== 'string') continue
      if (Object.prototype.hasOwnProperty.call(entry, 'v')) this.map.set(entry.k, entry.v)
      else this.map.delete(entry.k)
    }
    this.journalLines = lines
    if (broken) console.warn(`[haisfx:json] ${this.journalFile} 有 ${broken} 行不完整，已忽略`)
    // 启动时顺手压一次，避免日志一直涨
    if (lines > 4000 || this.journalBytes > this.compactBytes / 4) this.flushSync()
  }

  appendJournal(key, value, remove) {
    const line = remove ? JSON.stringify({ k: key }) : JSON.stringify({ k: key, v: value })
    try {
      ensureDir(this.journalFile)
      fs.appendFileSync(this.journalFile, `${line}\n`)
      this.journalBytes += Buffer.byteLength(line) + 1
      this.journalLines++
    } catch (err) {
      console.warn(`[haisfx:json] 追加日志失败（${this.journalFile}）：${err.message}`)
    }
  }

  get size() {
    return this.load().map.size
  }

  has(key) {
    return this.load().map.has(key)
  }

  get(key) {
    return this.load().map.get(key)
  }

  keys() {
    return this.load().map.keys()
  }

  values() {
    return this.load().map.values()
  }

  entries() {
    return this.load().map.entries()
  }

  set(key, value) {
    this.load()
    this.map.set(key, value)
    this.appendJournal(key, value, false)
    this.schedule()
    return this
  }

  /**
   * 批量写：一次 appendFileSync 写完所有行。
   *
   * 首刷 6 万素材时逐条 set 会产生十几万次同步 IO（每次一行），
   * 攒成一次写能把这段时间从几十秒压到一两秒。
   */
  setMany(entries) {
    this.load()
    let buffer = ''
    for (const [key, value] of entries) {
      this.map.set(key, value)
      buffer += `${JSON.stringify({ k: key, v: value })}\n`
    }
    if (!buffer) return this
    try {
      ensureDir(this.journalFile)
      fs.appendFileSync(this.journalFile, buffer)
      this.journalBytes += Buffer.byteLength(buffer)
      this.journalLines += entries.length
    } catch (err) {
      console.warn(`[haisfx:json] 批量追加日志失败（${this.journalFile}）：${err.message}`)
    }
    this.schedule()
    return this
  }

  delete(key) {
    this.load()
    const existed = this.map.delete(key)
    if (existed) {
      this.appendJournal(key, undefined, true)
      this.schedule()
    }
    return existed
  }

  /** 批量删：同样只写一次日志 */
  deleteMany(keys) {
    this.load()
    const list = []
    let buffer = ''
    for (const key of keys) {
      if (!this.map.delete(key)) continue
      list.push(key)
      buffer += `${JSON.stringify({ k: key })}\n`
    }
    if (!buffer) return 0
    try {
      fs.appendFileSync(this.journalFile, buffer)
      this.journalBytes += Buffer.byteLength(buffer)
      this.journalLines += list.length
    } catch (err) {
      console.warn(`[haisfx:json] 批量追加删除日志失败（${this.journalFile}）：${err.message}`)
    }
    this.schedule()
    return list.length
  }

  schedule() {
    const now = Date.now()
    if (!this.firstDirtyAt) this.firstDirtyAt = now
    // 日志已经很大：立刻压，别等
    const overSize = this.journalBytes > this.compactBytes
    const overTime = now - this.firstDirtyAt >= this.maxWaitMs
    if (this.timer) clearTimeout(this.timer)
    const wait = overSize || overTime ? 0 : this.debounceMs
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushSync()
    }, wait)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  /** 压缩：基准文件 ← 全量内存镜像，然后清空追加日志 */
  flushSync() {
    this.load()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.journalLines && this.journalBytes === 0) {
      this.firstDirtyAt = 0
      return
    }
    const out = {}
    for (const [k, v] of this.map) out[k] = v
    writeJsonAtomicSync(this.file, out, this.space)
    try {
      fs.writeFileSync(this.journalFile, '')
    } catch {
      /* 截断失败不影响：重放是幂等的 */
    }
    this.journalBytes = 0
    this.journalLines = 0
    this.firstDirtyAt = 0
  }

  /** 释放（分片缓存淘汰时用）：先压缩落盘，再退出统一 flush 名单 */
  dispose() {
    try {
      this.flushSync()
    } catch {
      /* 忽略 */
    }
    stores.delete(this)
  }
}

/** 退出前把所有实例落盘（sidecar 的 shutdown → shutdownCommands 调用） */
function flushAll() {
  const targets = new Set(stores)
  for (const provide of storeProviders) {
    let extra = []
    try {
      extra = provide() || []
    } catch (err) {
      console.warn(`[haisfx:json] 取额外待落盘实例失败：${err.message}`)
      continue
    }
    for (const store of extra) targets.add(store)
  }
  for (const store of targets) {
    try {
      store.flushSync()
    } catch (err) {
      console.warn(`[haisfx:json] 落盘失败：${err.message}`)
    }
  }
}

export {
  JsonFile,
  JournaledMap,
  flushAll,
  registerStoreProvider,
  readJsonSync,
  writeJsonAtomicSync,
}
