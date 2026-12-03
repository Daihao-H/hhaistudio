import type { Asset, AssetAnalysis } from './types.ts'
import { assetFolders } from './assetFolderTree.ts'

/**
 * 高级检索：布尔表达式 + 元数据筛选
 *
 * 表达式语法（大小写不敏感，支持中英文操作符）：
 *   转场 AND 重击 NOT 长        -> 同时含「转场」「重击」且不含「长」
 *   whoosh OR impact            -> 命中任一
 *   (转场 OR 划过) AND NOT 长    -> 支持括号
 * 空格默认视为 AND。
 */

export interface MetadataFilter {
  minDuration: number | null
  maxDuration: number | null
  sampleRate: number | null
  channels: number | null
  /** 只看已解析（有分析结果）的素材 */
  analyzedOnly: boolean
}

export const EMPTY_FILTER: MetadataFilter = {
  minDuration: null,
  maxDuration: null,
  sampleRate: null,
  channels: null,
  analyzedOnly: false,
}

const AND_WORDS = new Set(['and', '&&', '且', '并且'])
const OR_WORDS = new Set(['or', '||', '或'])
const NOT_WORDS = new Set(['not', '!', '非', '不含'])

type Token =
  | { kind: 'term'; value: string }
  | { kind: 'and' }
  | { kind: 'or' }
  | { kind: 'not' }
  | { kind: 'open' }
  | { kind: 'close' }

/** 把表达式拆成 token 序列；非法表达式返回 null */
export function tokenizeQuery(input: string): Token[] | null {
  const tokens: Token[] = []
  let buffer = ''
  let quoted = false

  const flush = () => {
    const word = buffer.trim()
    buffer = ''
    if (!word) return
    const lower = word.toLowerCase()
    if (AND_WORDS.has(lower)) return tokens.push({ kind: 'and' })
    if (OR_WORDS.has(lower)) return tokens.push({ kind: 'or' })
    if (NOT_WORDS.has(lower)) return tokens.push({ kind: 'not' })
    tokens.push({ kind: 'term', value: lower })
  }

  for (const char of input) {
    if (char === '"' || char === '“' || char === '”') {
      quoted = !quoted
      continue
    }
    if (!quoted && (char === ' ' || char === '　' || char === '\t')) {
      flush()
      continue
    }
    if (!quoted && char === '(') {
      flush()
      tokens.push({ kind: 'open' })
      continue
    }
    if (!quoted && char === ')') {
      flush()
      tokens.push({ kind: 'close' })
      continue
    }
    buffer += char
  }
  flush()

  if (quoted) return null

  // 相邻 term 之间补 AND（例如「转场 重击」等价于「转场 AND 重击」）
  const withImplicitAnd: Token[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    const previous = withImplicitAnd[withImplicitAnd.length - 1]
    const needsAnd =
      previous &&
      ((previous.kind === 'term' && (token.kind === 'term' || token.kind === 'not')) ||
        (previous.kind === 'close' && (token.kind === 'term' || token.kind === 'not' || token.kind === 'open')) ||
        (previous.kind === 'term' && token.kind === 'open'))
    if (needsAnd) withImplicitAnd.push({ kind: 'and' })
    withImplicitAnd.push(token)
  }

  return withImplicitAnd
}

type Node =
  | { kind: 'term'; value: string }
  | { kind: 'not'; child: Node }
  | { kind: 'and'; left: Node; right: Node }
  | { kind: 'or'; left: Node; right: Node }

/** 递归下降解析：or -> and -> not -> primary */
export function parseQuery(input: string): Node | null {
  const tokens = tokenizeQuery(input)
  if (!tokens) return null

  let position = 0
  const peek = () => tokens[position]

  const parsePrimary = (): Node | null => {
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

  const parseAnd = (): Node | null => {
    let left = parsePrimary()
    while (left && peek()?.kind === 'and') {
      position += 1
      const right = parsePrimary()
      if (!right) return null
      left = { kind: 'and', left, right }
    }
    return left
  }

  function parseOr(): Node | null {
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

export interface QueryContext {
  asset: Asset
  tags: string[]
  analysis?: AssetAnalysis
}

/**
 * 小写化结果按「对象引用」缓存。
 *
 * 素材库筛选会对 6 万条资产逐条跑 termMatches，而每次筛选（哪怕只是后台
 * 解析写完 analyses 导致 memo 失效）都要把每个资产的 name / path / tags
 * 重新 toLowerCase 一遍 —— 那是每轮 18 万次字符串分配。
 * 资产对象和 tags 数组在 store 里是稳定引用（变了就是新对象），
 * 所以按引用做 WeakMap 缓存是安全的：引用一变缓存自然失效。
 */
const lowerNamePathCache = new WeakMap<Asset, { name: string; path: string }>()
const lowerTagCache = new WeakMap<readonly string[], string>()

function lowerNamePath(asset: Asset): { name: string; path: string } {
  let entry = lowerNamePathCache.get(asset)
  if (!entry) {
    entry = { name: asset.name.toLowerCase(), path: asset.path.toLowerCase() }
    lowerNamePathCache.set(asset, entry)
  }
  return entry
}

function lowerTagText(tags: readonly string[]): string {
  // 空数组走常量：调用方常用 `tags[id] ?? []`，那个新数组每次都不同，
  // 进缓存只会白占一份 WeakMap 条目。
  if (tags.length === 0) return ''
  let text = lowerTagCache.get(tags)
  if (text === undefined) {
    text = tags.join(' ').toLowerCase()
    lowerTagCache.set(tags, text)
  }
  return text
}

/**
 * 目录名检索文本（小写、路径间空格连接）。
 *
 * 目录的唯一真相是 `assetFolderTree.assetFolders`（与导入侧整理目录文本
 * 同一套窄化规则），这里只做「拼接 + 小写」，不自己再写一遍 trim / 削斜杠 /
 * 去重 —— 两套规则必然漂移，表现就是「普通搜索能搜到、布尔语法搜不到」。
 *
 * 缓存键用 `asset.meta` **对象引用**而不是 Asset：目录只写在 meta 里，
 * store 更新 meta 一律是换新对象（merge-patch 后重新赋值），meta 引用一变
 * 缓存自然失效；反过来 meta 没变时目录必然没变，缓存一定正确。
 */
const lowerFolderTextCache = new WeakMap<Record<string, unknown>, string>()

function lowerFolderText(asset: Asset): string {
  const meta = asset.meta
  if (!meta) return ''
  const hit = lowerFolderTextCache.get(meta)
  if (hit !== undefined) return hit
  const text = assetFolders(asset).join(' ').toLowerCase()
  lowerFolderTextCache.set(meta, text)
  return text
}

function termMatches(term: string, context: QueryContext): boolean {
  const { name, path } = lowerNamePath(context.asset)
  if (name.includes(term) || path.includes(term)) return true
  if (lowerTagText(context.tags).includes(term)) return true
  // 目录名也算命中：导入后目录名不再写进 tags（消除双份真相），
  // 若这里不查目录，「按目录名搜」就彻底失效
  return lowerFolderText(context.asset).includes(term)
}

function evaluate(node: Node, context: QueryContext): boolean {
  switch (node.kind) {
    case 'term':
      return termMatches(node.value, context)
    case 'not':
      return !evaluate(node.child, context)
    case 'and':
      return evaluate(node.left, context) && evaluate(node.right, context)
    case 'or':
      return evaluate(node.left, context) || evaluate(node.right, context)
    default:
      return true
  }
}

export interface QueryResult {
  /** 表达式是否合法（空表达式视为合法且不筛选） */
  valid: boolean
  matches: (context: QueryContext) => boolean
}

export function buildQuery(expression: string): QueryResult {
  const trimmed = expression.trim()
  if (!trimmed) return { valid: true, matches: () => true }
  const root = parseQuery(trimmed)
  if (!root) return { valid: false, matches: () => true }
  return { valid: true, matches: (context) => evaluate(root, context) }
}

export function matchesMetadata(
  filter: MetadataFilter,
  asset: Asset,
  analysis: AssetAnalysis | undefined,
): boolean {
  const duration = analysis?.duration ?? asset.duration ?? 0
  if (filter.minDuration !== null && duration < filter.minDuration) return false
  if (filter.maxDuration !== null && duration > filter.maxDuration) return false
  if (filter.analyzedOnly && !analysis) return false
  if (analysis) {
    if (filter.sampleRate !== null && analysis.sampleRate !== filter.sampleRate) return false
    if (filter.channels !== null && analysis.channels !== filter.channels) return false
  } else if (filter.sampleRate !== null || filter.channels !== null) {
    return false
  }
  return true
}

/* ───────────────────────────── 布尔表达式的错误定位 ───────────────────────────── */

/**
 * 表达式写错时的**结构化**错误：说清错在哪，而不是静默当成普通文本搜。
 *
 * 为什么不给一句现成的话：界面有多语言（zh-CN / en / ja / ko / es），
 * 所以这里只说「错在哪一类、错在第几个字符」，那句话由界面按 i18n 词条拼。
 */
export type QueryErrorKind =
  /** 引号没有闭合 */
  | 'unclosedQuote'
  /** 括号没有闭合 */
  | 'unclosedParen'
  /** 多了一个右括号 */
  | 'unexpectedClose'
  /** 括号里空的 */
  | 'emptyGroup'
  /** 操作符缺了它该带的东西（开头、结尾、或连着写） */
  | 'danglingOperator'

export interface QueryError {
  kind: QueryErrorKind
  /** 出错处在原串里的字符下标（从 0 起） */
  at: number
  /** 出错的那个词（操作符或括号），没有就是空串 */
  word: string
}

/** 一个带位置的 token（只为定位错误用，不参与求值） */
interface PositionedToken {
  kind: 'term' | 'and' | 'or' | 'not' | 'open' | 'close'
  value: string
  at: number
}

/**
 * 扫一遍表达式，标出每个 token 的位置。
 *
 * 与 `tokenizeQuery` 的区别只在于**记位置**：求值用不到位置，报错要用。
 * 两边的切分规则保持一致（同一个 AND/OR/NOT 词表、同样的引号与括号处理），
 * 否则会出现「解析器认为合法、报错器认为有错」的分歧。
 */
function scanWithPositions(input: string): { tokens: PositionedToken[]; error: QueryError | null } {
  const tokens: PositionedToken[] = []
  let buffer = ''
  let bufferAt = 0
  let quoted = false
  let quoteAt = 0

  const flush = () => {
    const word = buffer.trim()
    const at = bufferAt
    buffer = ''
    if (!word) return
    const lower = word.toLowerCase()
    if (AND_WORDS.has(lower)) tokens.push({ kind: 'and', value: lower, at })
    else if (OR_WORDS.has(lower)) tokens.push({ kind: 'or', value: lower, at })
    else if (NOT_WORDS.has(lower)) tokens.push({ kind: 'not', value: lower, at })
    else tokens.push({ kind: 'term', value: lower, at })
  }

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (char === '"' || char === '“' || char === '”') {
      if (!quoted) { quoteAt = index; bufferAt = index }
      quoted = !quoted
      continue
    }
    if (!quoted && (char === ' ' || char === '　' || char === '\t')) { flush(); continue }
    if (!quoted && char === '(') {
      flush()
      tokens.push({ kind: 'open', value: '(', at: index })
      continue
    }
    if (!quoted && char === ')') {
      flush()
      tokens.push({ kind: 'close', value: ')', at: index })
      continue
    }
    if (!buffer) bufferAt = index
    buffer += char
  }
  flush()

  if (quoted) return { tokens, error: { kind: 'unclosedQuote', at: quoteAt, word: '"' } }
  return { tokens, error: null }
}

/**
 * 表达式写错时，说清错在哪：返回错误，没错就返回 null。
 *
 * 判据与 `parseQuery` 的语法**同构**（不是另写一套启发式，否则会出现
 * 「解析器认为非法、这里认为合法」的分歧，用户看到的却是「没报错但搜不出来」）：
 *  - 引号没闭合；
 *  - 括号没闭合 / 多出来 / 括号里没有内容；
 *  - 操作符缺operand：后面跟的是操作符、右括号，或干脆没有了。
 *
 * 「缺operand」允许后面跟 `NOT`：`雨 AND NOT 街` 是合法的（NOT 绑定更紧），
 * 与 `parseQuery` 的 `parsePrimary` 一致。
 */
export function describeQueryError(input: string): QueryError | null {
  if (!input.trim()) return null
  const { tokens, error } = scanWithPositions(input)
  if (error) return error

  /* 括号配对 + 每组是否有内容 */
  const stack: Array<{ token: PositionedToken; terms: number }> = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.kind === 'open') {
      /* 嵌套的一组也算外层的内容 */
      if (stack.length) stack[stack.length - 1].terms += 1
      stack.push({ token, terms: 0 })
      continue
    }
    if (token.kind === 'close') {
      const open = stack.pop()
      if (!open) return { kind: 'unexpectedClose', at: token.at, word: ')' }
      if (open.terms === 0) return { kind: 'emptyGroup', at: open.token.at, word: '()' }
      continue
    }
    if (token.kind === 'term') {
      if (stack.length) stack[stack.length - 1].terms += 1
      continue
    }
    /* and / or / not：后面必须还有它该带的东西 */
    /* 开头不能是 AND / OR（`AND 雨` 缺左边的 operand）；NOT 开头是合法的（`NOT 雨`） */
    if (index === 0 && token.kind !== 'not') {
      return { kind: 'danglingOperator', at: token.at, word: token.value }
    }
    const next = tokens[index + 1]
    const operand = next && (next.kind === 'term' || next.kind === 'open' || next.kind === 'not')
    if (!operand) return { kind: 'danglingOperator', at: token.at, word: token.value }
  }
  if (stack.length) {
    const open = stack[stack.length - 1]
    return { kind: 'unclosedParen', at: open.token.at, word: '(' }
  }
  return null
}

/**
 * 这串东西是不是「布尔写法」（带 AND / OR / NOT 或括号）。
 *
 * 界面用它决定要不要走表达式求值：普通词（`雨`）按整串关键词搜，
 * 布尔写法才逐条求值；写坏了就给出错误提示，而不是当成普通文本。
 */
export function hasBooleanSyntax(input: string): boolean {
  const { tokens } = scanWithPositions(input)
  return tokens.some((token) => token.kind === 'and' || token.kind === 'or' || token.kind === 'not' || token.kind === 'open' || token.kind === 'close')
}
