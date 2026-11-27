/**
 * The rules about media files themselves: which extensions are sound or picture, which files and folders are junk,
 * how a folder is walked, how a file is fingerprinted (its mtime and size), and whether a path sits under one of the
 * folders a person added. The library and the folder walkers share these rules, so they live in one place rather than
 * drifting apart in two.
 */
import fs from 'node:fs'
import path from 'node:path'

const AUDIO_EXTENSIONS = [
  'wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'aiff', 'aif',
  /* 工作台常见但早期漏掉的两种：Windows 录音 / 工程导出的 wma，Apple 的 caf */
  'wma', 'caf',
]
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'mpg', 'mpeg']

const JUNK_DIRS = new Set([
  '__MACOSX', '.git', 'node_modules', '.Trash', '.Trashes',
  '.Spotlight-V100', 'System Volume Information', '$RECYCLE.BIN',
])

function isJunkFile(name) {
  return name.startsWith('._') || name === '.DS_Store' || name === '.Spotlight-V100'
}

function extensionOf(p) {
  const base = p.replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

function isAudioPath(p) {
  return AUDIO_EXTENSIONS.includes(extensionOf(p))
}

function isVideoPath(p) {
  return VIDEO_EXTENSIONS.includes(extensionOf(p))
}

/** 文件指纹：mtime（秒）+ 字节数；不存在 / 无权限返回 (0, 0) */
function fileFingerprint(p) {
  try {
    const st = fs.statSync(p)
    return [Math.floor(st.mtimeMs / 1000), st.size]
  } catch {
    return [0, 0]
  }
}

/**
 * 遍历目录收集媒体文件（junk 目录整树跳过、AppleDouble 垃圾文件过滤）。
 * 返回 [{ path(正斜杠), name(不含扩展名), kind, size, mtime }]。
 */
function walkMediaFiles(root, maxDepth, { visitedCap = 500000, fileCap = Infinity } = {}) {
  const files = []
  let visited = 0
  const walk = (dir, depth) => {
    if (depth > maxDepth || visited > visitedCap || files.length >= fileCap) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (visited > visitedCap || files.length >= fileCap) return
      visited++
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (JUNK_DIRS.has(entry.name)) continue
        walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (isJunkFile(entry.name)) continue
      const pathStr = full.replace(/\\/g, '/')
      const isAudio = isAudioPath(pathStr)
      if (!isAudio && !isVideoPath(pathStr)) continue
      let st = null
      try { st = fs.statSync(full) } catch { /* 权限 / 竞态：按 0 处理 */ }
      files.push({
        path: pathStr,
        name: path.basename(entry.name, path.extname(entry.name)),
        kind: isAudio ? 'audio' : 'video',
        size: st ? st.size : 0,
        mtime: st ? Math.floor(st.mtimeMs / 1000) : 0,
      })
    }
  }
  walk(root, 1)
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return files
}

/** 解析扩展名过滤参数：trim、去前导点、小写、去空 */
function parseExtensions(extensions) {
  if (!extensions) return null
  const list = extensions
    .map((e) => String(e).trim().replace(/^\./, '').toLowerCase())
    .filter(Boolean)
  return list.length ? list : null
}

/** 判断某条路径是否归属于某个仍然存在的源文件夹 */
function belongsToRoot(p, roots) {
  const target = p.replace(/\\/g, '/').toLowerCase()
  return roots.some((root) => {
    const rootPath = root.path.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
    return target.startsWith(`${rootPath}/`)
  })
}

export {
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  extensionOf,
  isAudioPath,
  isVideoPath,
  fileFingerprint,
  walkMediaFiles,
  parseExtensions,
  belongsToRoot,
}
