// @ts-check
/**
 * LibraryLocator：模型/权重库跨机器盘符漂移的寻址。
 *
 * 场景：老电脑库在 F:\HMXK，新电脑复制到 D:\HMXK 或 E:\Models\HMXK；prefs.json 里存的还是 F:\HMXK...。
 * 做法：
 *  1. 库根放标记文件 `.hhai-library.json`（存稳定 libraryId，不含盘符）；库被整个拷走时标记跟着走。
 *  2. 本机学到的「旧库根 → 当前库根」映射持久化到 `<studioHome>/library-locator.json`。
 *  3. 读取配置目录时：原路径在就用原路径（零开销）；原路径不在而映射后路径在，才返回重定位后的路径。
 *     因此单元测试里「把权重目录删掉立刻不生效」的语义完全不受影响（重映射目标是必须真实存在的目录）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

export const MARKER_FILE = '.hhai-library.json';

/** 读库根标记的 libraryId，没有或损坏返回 null。 @param {string} root */
export function readLibraryMarker(root) {
  try {
    const raw = JSON.parse(readFileSync(join(root, MARKER_FILE), 'utf8'));
    return typeof raw?.libraryId === 'string' && raw.libraryId ? raw.libraryId : null;
  } catch { return null; }
}

/** 在库根写入 `.hhai-library.json`（已存在则保持原 libraryId 不动）。不可写时不抛错，返回 null。 @param {string} root */
export function ensureLibraryMarker(root) {
  const existing = readLibraryMarker(root);
  if (existing) return existing;
  try {
    const libraryId = randomUUID();
    const at = join(root, MARKER_FILE);
    const tmp = `${at}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ format: 1, libraryId }, null, 2)}\n`);
    try { renameSync(tmp, at); } catch { rmSync(tmp, { force: true }); }
    return readLibraryMarker(root) ?? libraryId;
  } catch { return null; }
}

/** 路径分隔符归一成 `/`，去掉末尾多余 `/`（盘根 `C:/` 除外）。 @param {string} p */
function normSlashes(p) {
  const s = String(p).replace(/\\/g, '/');
  return /^[a-zA-Z]:\/$/.test(s) ? s.toLowerCase().replace(/\/$/, '') : s.replace(/\/+$/, '');
}

/**
 * 把 `value` 里以 `fromPrefix` 开头的部分换成 `toPrefix`（按路径段边界匹配、Windows 大小写不敏感）。
 * 不在前缀下返回 null。保留 value 原本使用的分隔符风格。
 * @param {string} value @param {string} fromPrefix @param {string} toPrefix
 * @returns {string | null}
 */
export function remapPathPrefix(value, fromPrefix, toPrefix) {
  if (typeof value !== 'string' || typeof fromPrefix !== 'string' || typeof toPrefix !== 'string') return null;
  if (!value.trim() || !fromPrefix.trim() || !toPrefix.trim()) return null;
  const vRaw = normSlashes(value);
  const v = vRaw.toLowerCase();
  const f = normSlashes(fromPrefix).toLowerCase();
  if (v !== f && !v.startsWith(`${f}/`)) return null;
  const tail = vRaw.slice(f.length); // 空串或 `/...`（保留原路径段大小写，Linux/macOS 大小写敏感也能用）
  const toBase = normSlashes(toPrefix);
  const out = `${toBase}${tail}`;
  return value.includes('\\') ? out.replace(/\//g, '\\') : out;
}

/** 库根换位置时，跟着一起平移的子目录偏好键（只改原来位于 oldRoot 下面的值，绝不碰别的盘）。 */
const CHILD_FOLDER_KEYS = Object.freeze([
  'mossFolder', 'telaFolder', 'telaModelsDir', 'aceMusicDir', 'breezeFolder',
  'seedvcFolder', 'indexttsFolder', 'promptFolder',
]);

/**
 * 纯函数：库根从 oldRoot 迁到 newRoot 时，算出应该同步改写的 prefs 字段（只含真有变化的键）。
 * @param {Record<string, any>} prefs @param {string} oldRoot @param {string} newRoot
 */
export function planRootReassignPrefs(prefs, oldRoot, newRoot) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of CHILD_FOLDER_KEYS) {
    const cur = prefs?.[key];
    if (typeof cur === 'string' && cur) {
      const next = remapPathPrefix(cur, oldRoot, newRoot);
      if (next && next !== cur) out[key] = next;
    }
  }
  if (Array.isArray(prefs?.modelFolders)) {
    const nextList = prefs.modelFolders.map((one) => (typeof one === 'string' ? remapPathPrefix(one, oldRoot, newRoot) ?? one : one));
    if (JSON.stringify(nextList) !== JSON.stringify(prefs.modelFolders)) out.modelFolders = nextList;
  }
  if (Array.isArray(prefs?.imageWeightRoots)) {
    const nextList = prefs.imageWeightRoots.map((one) => (typeof one === 'string' ? remapPathPrefix(one, oldRoot, newRoot) ?? one : one));
    if (JSON.stringify(nextList) !== JSON.stringify(prefs.imageWeightRoots)) out.imageWeightRoots = nextList;
  }
  return out;
}

/**
 * 创建库定位器。
 * @param {{ stateFile: string, exists?: (p: string) => boolean }} opts
 */
export function createLibraryLocator(opts) {
  const stateFile = opts.stateFile;
  const exists = opts.exists ?? existsSync;
  /** @type {{ from: string, to: string, at: number }[] | null} */
  let mappings = null;

  /** @returns {{ from: string, to: string, at: number }[]} */
  function load() {
    if (mappings) return mappings;
    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
      mappings = Array.isArray(raw?.mappings)
        ? raw.mappings.filter((/** @type {any} */ m) => m && typeof m.from === 'string' && typeof m.to === 'string').map((/** @type {any} */ m) => ({ from: m.from, to: m.to, at: Number(m.at) || 0 }))
        : [];
    } catch { mappings = []; }
    return mappings || [];
  }

  function save() {
    try {
      mkdirSync(dirname(stateFile), { recursive: true });
      const tmp = `${stateFile}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ format: 1, mappings }, null, 2)}\n`);
      renameSync(tmp, stateFile);
    } catch { /* 存不下来只影响下次再学，不阻塞当前运行 */ }
  }

  return {
    /** 记录「旧根 → 新根」映射（同旧根覆盖）。 @param {string} fromRoot @param {string} toRoot */
    learn(fromRoot, toRoot) {
      if (!fromRoot || !toRoot) return;
      const list = load().filter((m) => m.from.toLowerCase() !== fromRoot.toLowerCase());
      list.push({ from: fromRoot, to: toRoot, at: Date.now() });
      mappings = list;
      save();
    },

    /** 已学到的映射列表（副本）。 */
    mappings() {
      return load().map((m) => ({ ...m }));
    },

    /**
     * 若 `configuredPath` 不存在，尝试用学到的前缀映射找到真实存在的路径；都不行则原样返回。
     * 同步读取只做内存映射 + `exists` 判断，绝不扫目录或访问网络盘探测。
     * @param {string} configuredPath
     */
    resolveExisting(configuredPath) {
      if (typeof configuredPath !== 'string' || !configuredPath) return configuredPath;
      if (exists(configuredPath)) return configuredPath;
      const list = [...load()].sort((a, b) => b.from.length - a.from.length);
      for (const m of list) {
        const candidate = remapPathPrefix(configuredPath, m.from, m.to);
        if (candidate && candidate !== configuredPath && exists(candidate)) return candidate;
      }
      return configuredPath;
    },

    /**
     * 在候选本地盘根里按旧库根目录名或 libraryId 标记寻找新库根，找到即 learn 并返回。
     * 只遍历传入的候选根（调用方负责只传本地固定盘根，别把网络盘根传进来）。
     * @param {string} oldRoot @param {string[]} candidateRoots
     */
    locateRoot(oldRoot, candidateRoots) {
      const oldBaseRaw = basename(normSlashes(oldRoot));
      const oldBase = oldBaseRaw.toLowerCase();
      const marker = readLibraryMarker(oldRoot);
      /** @type {string[]} */
      const candidates = [];
      for (const root of candidateRoots) {
        if (!root || !exists(root)) continue;
        candidates.push(root);
        if (oldBaseRaw) candidates.push(join(root, oldBaseRaw));
      }
      for (const c of candidates) {
        if (marker && readLibraryMarker(c) === marker) {
          this.learn(oldRoot, c);
          return c;
        }
      }
      for (const c of candidates) {
        if (oldBase && basename(c).toLowerCase() === oldBase && exists(c)) {
          this.learn(oldRoot, c);
          return c;
        }
      }
      return null;
    },
  };
}
