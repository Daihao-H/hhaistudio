/**
 * 导入落盘前的计划：哪些文件复制到哪里、哪些因为库里已经有同样的内容或同名文件而跳过、重名时改成什么名字。
 * 这里不碰磁盘 —— 目标是否已占用（磁盘文件或索引条目）、库中是否已有同一 hash，由调用方查询后告诉这里，
 * 于是这一段可以去测试里把各种撞名、保留目录结构、越界相对路径的情况都走一遍。
 */

const POLICIES = new Set(['skip', 'rename', 'overwrite'])

/** 把一段相对路径收成安全的落点：解开 '.' 与 '..'（越界的那几段直接丢弃），反斜杠统一成正斜杠 */
function safeRelative(rel) {
  const out = []
  for (const part of String(rel ?? '').split(/[\\/]+/)) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/** 重名的新名字：kick.wav → kick (2).wav，loop → loop (2) */
function withSuffix(name, n) {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return `${name} (${n})`
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`
}

/** 正斜杠拼接，落点统一成库里使用的写法（Windows 路径也存正斜杠） */
function joinPosix(dir, rel) {
  const base = String(dir ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return rel ? `${base}/${rel}` : base
}

/**
 * @param {object} input
 * @param {{ source: string, name: string, rel?: string, hash?: string }[]} input.files
 *        要导入的文件；rel 是它在被拖入文件夹里的相对路径（keepStructure 为 true 时保留）
 * @param {string} input.dest 落点文件夹（绝对路径）
 * @param {boolean} [input.keepStructure] 是否保留各文件的相对路径（导入整个文件夹时为 true）
 * @param {'skip'|'rename'|'overwrite'} [input.onDuplicate] 撞名时的处理，默认 skip
 * @param {(path: string) => boolean} [input.taken] 该落点是否已被磁盘文件或索引条目占用
 * @param {Set<string>} [input.knownHashes] 库里已有内容的 hash（索引里没有 hash 字段时传空集合）
 * @returns {{ copies: { source: string, path: string, rel: string }[], skipped: { source: string, reason: string }[] }}
 */
function planImport({
  files,
  dest,
  keepStructure = false,
  onDuplicate = 'skip',
  taken = () => false,
  knownHashes = new Set(),
} = {}) {
  const policy = POLICIES.has(onDuplicate) ? onDuplicate : 'skip'
  const planned = new Set()
  const hashes = new Set(knownHashes)
  const copies = []
  const skipped = []

  for (const file of files ?? []) {
    if (!file || !file.source) continue
    /* 同一批里内容相同（或库里已有）的文件只留第一份 */
    if (file.hash) {
      if (hashes.has(file.hash)) {
        skipped.push({ source: file.source, reason: 'duplicate' })
        continue
      }
      hashes.add(file.hash)
    }

    const rel = safeRelative(keepStructure ? file.rel || file.name : file.name) || safeRelative(file.name)
    if (!rel) {
      skipped.push({ source: file.source, reason: 'name' })
      continue
    }

    let target = joinPosix(dest, rel)
    const occupied = () => planned.has(target.toLowerCase()) || taken(target)
    if (occupied()) {
      if (policy === 'skip') {
        skipped.push({ source: file.source, reason: 'exists' })
        continue
      }
      if (policy === 'rename') {
        const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
        const name = rel.slice(dir.length)
        let n = 2
        do {
          target = joinPosix(dest, dir + withSuffix(name, n))
          n += 1
        } while (occupied())
      }
      /* overwrite 直接覆盖同名落点 */
    }

    planned.add(target.toLowerCase())
    copies.push({ source: file.source, path: target, rel })
  }

  return { copies, skipped }
}

export { planImport, safeRelative, withSuffix }
