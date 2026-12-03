// @ts-check
/**
 * U-302 / LIB-02 — 本地音效库的语义胶水（进程内，非 HTTP 契约）。
 *
 * 前提（SOLUTION §4.7.0）：既有 `embedding` 是音色指纹，不能与文本查询做余弦；文本向量另存 `textEmbedding`。
 * e5 模型不随包发布，首用经 libraryFileFetched 按需下载（≈139 MB）。下载走 library.mjs 那条路：**按体积算预算**
 * （139 MB ≥ 64 MiB → 不限总时长，只靠心跳、可取消、断点续传）、SHA 清单校验、并发去重、失败说清原因。
 * 之前这里写的「30s 超时」早已不成立——那正是 P1-4 的病根：139 MB / 30 s 需要 4.6 MB/s，家用宽带做不到，
 * 于是每次首用都超时、留下一堆半成品。
 * 这里只做胶水：单例加载、查询向量、passage 构造、后台补向量、余弦；融合排序留给 U-303。
 */
import { manifest } from '../../src/library-semantic.mjs';
import { loadEmbedder } from '../../src/sentence-model.mjs';
import { cosineSimilarity } from './cosine.mjs';
import { cancelLibraryFetch, libraryFileFetched, libraryFileState } from './library.mjs';
import { folderList, assetCount, forEachAnalysesShard, readLibrary, readTextBackfillMark, writeTextBackfillMark } from './sfx-library.mjs';

/** @typedef {(text: string) => Promise<Float32Array>} Embed */
/** @typedef {{ id: string, meta?: Record<string, unknown> | null, duration?: number }} LocalAsset */
/** @typedef {{ name?: unknown, folder?: unknown, tags?: unknown[] }} LocalSound */
/** @typedef {{ assetId?: string, duration?: number, textEmbedding?: number[] }} KnownAnalysis */

/** @type {Promise<Embed> | null} */
let embedPromise = null;
/** 模型加载中（下载 + 初始化）：供 U-303 作为前端 semanticLoading 状态信号读取 */
let loading = false;

/* 测试注入点：模型文件的取法与 loadEmbedder 本身；_resetForTest 会恢复默认。 */
let getFile = libraryFileFetched;
let loadModel = loadEmbedder;

/** 仅供单测：清单例、恢复依赖，可注入假的取文件/加载器。 */
export function _resetForTest({ file = libraryFileFetched, load = loadEmbedder } = {}) {
  embedPromise = null;
  loading = false;
  getFile = file;
  loadModel = load;
}

/** 模型是否正在加载（含首用下载），前端可据此显示中文 semanticLoading 条。 */
export function isSemanticLoading() {
  return loading;
}

async function modelFiles() {
  const m = manifest();
  if (!m) throw new Error('no library model manifest');
  const jobs = new Map();
  // 运行时 wasm 伴生文件也必须到齐，否则 onnxruntime 起不来；已缓存的走位于判断，不会重复下载
  for (const rel of new Set([...(m.files ?? []).map((f) => f.path), m.runtime, m.onnx, m.tokenizer])) {
    jobs.set(rel, getFile(rel, { check: checkOf(m, rel) }));
  }
  const [runtime, onnx, tokenizer] = await Promise.all([jobs.get(m.runtime), jobs.get(m.onnx), jobs.get(m.tokenizer)]);
  if (!runtime || !onnx || !tokenizer) throw new Error('semantic model files unavailable');
  return { runtime, onnx, tokenizer };
}

/**
 * 清单里这个文件该多大、sha256 是多少：下完要过这一关才算数（library.mjs 的 settle）。
 * @param {NonNullable<ReturnType<typeof manifest>>} m @param {string} rel
 */
function checkOf(m, rel) {
  const one = (m.files ?? []).find((f) => f.path === rel);
  return one ? { bytes: one.bytes, sha256: one.sha256 } : {};
}

/**
 * 语义模型此刻的状态：不在（没下过）/ 在下（可以停）/ 失败（可以重试）/ 就绪。
 * 前端据此分别说「首次使用要下载模型」「正在下载 x%」「下载失败，可重试」「已就绪」，
 * 而不是把前三种都显示成同一条「语义检索暂不可用」。
 *
 * @returns {{ state: 'absent' | 'downloading' | 'failed' | 'ready', model: string, bytes: number, total: number | null,
 *   error: string | null, loading: boolean,
 *   files: { path: string, state: string, bytes: number, total: number | null }[] }}
 */
export function semanticState() {
  const m = manifest();
  const loading = isSemanticLoading();
  if (!m) return { state: 'absent', model: '', bytes: 0, total: null, error: 'no library model manifest', loading, files: [] };
  const rels = [...new Set([...(m.files ?? []).map((f) => f.path), m.runtime, m.onnx, m.tokenizer])];
  const files = rels.map((rel) => {
    const one = libraryFileState(rel);
    return { path: rel, state: one.state, bytes: one.bytes, total: one.total };
  });
  const onnx = files.find((f) => f.path === m.onnx) ?? files[0];
  const failed = files.find((f) => f.state === 'failed');
  const state = files.length && files.every((f) => f.state === 'ready') ? 'ready'
    : files.some((f) => f.state === 'downloading') ? 'downloading'
    : failed ? 'failed' : 'absent';
  return {
    state,
    model: m.model,
    bytes: onnx?.bytes ?? 0,
    total: onnx?.total ?? null,
    error: failed ? (libraryFileState(failed.path).error ?? null) : null,
    loading,
    files,
  };
}

/**
 * 停掉正在下的语义模型下载：半成品留着（下次接着下），状态变成失败（可重试）。
 * @returns {boolean} whether there was one to stop
 */
export function cancelSemanticModel() {
  const m = manifest();
  if (!m) return false;
  const rels = [...new Set([...(m.files ?? []).map((f) => f.path), m.runtime, m.onnx, m.tokenizer])];
  return rels.map((rel) => cancelLibraryFetch(rel)).some(Boolean);
}

/** 进程内唯一的 embedder：并发共用一次加载，失败置回 null 允许重试。 @returns {Promise<Embed>} */
export function ensureEmbedder() {
  if (!embedPromise) {
    loading = true;
    const job = (async () => {
      const files = await modelFiles();
      return loadModel(files);
    })();
    embedPromise = job;
    job.then(
      () => { loading = false; },
      () => { loading = false; embedPromise = null; },
    );
  }
  return embedPromise;
}

/** 查询向量化：E5 要求 `query: ` 前缀；query 为空返回 null，U-303 据此跳过语义。 @param {unknown} query @returns {Promise<Float32Array | null>} */
export async function embedQuery(query) {
  const text = String(query ?? '').trim();
  if (!text) return null;
  const embed = await ensureEmbedder();
  return embed(`query: ${text}`);
}

/** 一条本地素材的 passage 文本（自带 `passage: ` 前缀，直接送 embed，不再叠加前缀）。 @param {LocalSound | null | undefined} asset */
export function passageOfLocal(asset) {
  const name = String(asset?.name ?? '');
  const folder = String(asset?.folder ?? '');
  const tags = Array.isArray(asset?.tags) ? asset.tags.filter(Boolean).map((t) => String(t)) : [];
  return `passage: sound: ${name}（${folder}）.${tags.length ? ` ${tags.join(', ')}.` : ''}`;
}

/** 文本向量余弦：传文本向量，绝不拿音色指纹 embedding 进来。 @param {number[]} a @param {number[]} b */
export function cos(a, b) {
  return cosineSimilarity(a, b);
}

/**
 * 扫描收尾后后台补文本向量：只对缺 textEmbedding 的素材算，经 detail 分片落盘。
 *
 * 顺序是**先按分片归组、再逐片走**（forEachAnalysesShard）：按 32 条一批地取详情会把
 * 256 个分片在 24 片上限的 LRU 里反复换入换出，每批都重读重解析几十 MB JSON——那正是
 * 空载时一核 CPU、400MB/s 读盘、1GB 常驻的来源。素材条数与上次全量补齐时相同则直接跳过，
 * 连分片都不读（每次打开工程都会触发一次 POST /scan）。
 * @returns {Promise<number>} 本次补齐的条数
 */
export async function backfillTextEmbeddings({ batch = 32 } = {}) {
  const total = assetCount();
  if (!total) return 0;
  const mark = readTextBackfillMark();
  if (mark && mark.assets === total) return 0;
  const { assets, tags: rawTags } = readLibrary();
  const tags = /** @type {Record<string, unknown[]>} */ (rawTags);
  const byId = new Map(assets.map((/** @type {LocalAsset} */ a) => [a.id, { ...a, folder: folderList(a.meta)[0] ?? '', tags: tags[a.id] ?? [] }]));
  const embed = await ensureEmbedder();
  let filled = 0;
  await forEachAnalysesShard(async (store, ids) => {
    /** @type {Array<[string, object]>} */
    let writes = [];
    for (const id of ids) {
      const asset = byId.get(id);
      if (!asset) continue;
      const row = /** @type {KnownAnalysis} */ (store.get(id) ?? {});
      const have = row.textEmbedding;
      if (Array.isArray(have) && have.length) continue;
      const vec = await embed(passageOfLocal(asset));
      writes.push([id, { ...row, textEmbedding: Array.from(vec) }]);
      filled++;
      if (writes.length >= batch) {
        store.setMany(writes);
        writes = [];
        await new Promise((done) => setImmediate(done));
      }
    }
    if (writes.length) store.setMany(writes);
  });
  writeTextBackfillMark(total);
  return filled;
}
