// @ts-check
/**
 * 素材一键重定位（Media Relink）：
 *  场景：把工程文件夹拷到新电脑，或库从 F: 挪到了 D:，工程里指向旧位置的 symlink / `.film/media-links.json` 全部失效。
 *  规则：
 *  1. 只动「已经坏了」的引用（`existsSync` 失败的 media-links 项、目标不存在的断链 symlink），健康的素材一律不碰。
 *  2. 按 basename 在用户提供的新搜索根下做一次有界并发遍历，按尺寸匹配 / 目录后缀重合度打分排序：
 *     只有一个候选、或高分显著领先（尺寸一致或明显更接近）→ 自动重链；多个难分辨 → 标 ambiguous 交给用户选（choices）。
 *  3. 写回时用户已明确点重链：把新位置加入 `addLinkedPlaces` 授权（不放宽安全模型，linkAllowed 照旧）。
 *     优先重建 symlink；新电脑没有 symlink 权限（EPERM/EACCES/UNKNOWN）时自动降级为「去掉断链 + 写 media-links 元数据引用」，
 *     `inside()` 的 referenceSource 路径无需 symlink 权限即可正常读取。
 *  本模块不 import Electron，全部文件操作走可注入 deps，方便 `node --test` 用临时目录测全流程。
 */
import { existsSync, lstatSync, readdirSync, readlinkSync, readFileSync, statSync, unlinkSync, rmdirSync, symlinkSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { mediaReferences, changeMediaReferences, addLinkedPlaces } from './media-links.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', 'python_embeded', '$recycle.bin', 'system volume information', '.venv', 'venv', 'site-packages', '.hg', '.svn']);
const posix = (/** @type {string} */ p) => p.split(/[\\/]/).join('/');

/**
 * 纯函数：给同名候选打分并决定是否唯一可信。
 * @param {{ path: string, size?: number, mtimeMs?: number }[]} candidates
 * @param {{ name: string, size?: number, mtimeMs?: number, oldTarget: string }} want
 */
export function scoreRelinkCandidates(candidates, want) {
  const wantBase = String(want.name || '').toLowerCase();
  const wantSegs = String(want.oldTarget || '').split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase());
  const scored = [];
  for (const c of candidates) {
    const base = basename(c.path).toLowerCase();
    if (base !== wantBase) continue;
    let score = 10;
    const sizeMatch = want.size != null && c.size != null && c.size === want.size;
    if (sizeMatch) score += 100;
    else if (want.size != null && c.size != null) score -= 40;
    if (want.mtimeMs != null && c.mtimeMs != null && Math.abs(c.mtimeMs - want.mtimeMs) < 2000) score += 20;
    const cSegs = String(c.path).split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase());
    let overlap = 0;
    for (let i = 1; i <= Math.min(4, cSegs.length - 1, wantSegs.length - 1); i += 1) {
      if (cSegs[cSegs.length - 1 - i] === wantSegs[wantSegs.length - 1 - i]) overlap += 1;
    }
    score += overlap * 12;
    scored.push({ ...c, score, sizeMatch });
  }
  scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
  if (!scored.length) return { status: 'missing', best: null, candidates: [] };
  const top = scored[0];
  const next = scored[1];
  const clearWinner = scored.length === 1
    || top.score > next.score + 15
    || (top.sizeMatch && !next.sizeMatch);
  return {
    status: clearWinner ? 'found' : 'ambiguous',
    best: clearWinner ? top.path : null,
    candidates: scored.slice(0, 8).map(({ path, size, score }) => ({ path, size, score })),
  };
}

/**
 * 扫描磁盘上某目录集合里指定 basename（小写）的文件，返回 stat 元数据；有目录数与深度上限，绝不扫穿系统盘。
 * @param {string[]} searchRoots @param {Set<string>} namesLower @param {{ maxDepth?: number, maxDirs?: number, statFn?: Function, readdirFn?: Function, isDirFn?: Function }} [opts]
 */
export async function scanNamedFiles(searchRoots, namesLower, opts = {}) {
  const maxDepth = opts.maxDepth ?? 6;
  const maxDirs = opts.maxDirs ?? 6000;
  const statFn = opts.statFn ?? ((/** @type {string} */ p) => { try { const s = statSync(p); return { size: s.size, mtimeMs: s.mtimeMs, isDir: s.isDirectory() }; } catch { return null; } });
  const readdirFn = opts.readdirFn ?? ((/** @type {string} */ d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } });
  /** @type {Array<{ path: string, size?: number, mtimeMs?: number, isDir?: boolean }>} */
  const found = [];
  let dirsSeen = 0;
  if (!namesLower.size) return found;

  /** @param {string} dir @param {number} depth */
  async function walk(dir, depth) {
    if (depth > maxDepth || dirsSeen >= maxDirs) return;
    dirsSeen += 1;
    if (dirsSeen % 200 === 0) await new Promise((r) => setImmediate(r));
    const entries = readdirFn(dir);
    for (const e of entries) {
      const name = typeof e === 'string' ? e : e.name;
      const isDir = typeof e === 'string' ? false : (typeof e.isDirectory === 'function' && e.isDirectory());
      const isSym = typeof e !== 'string' && typeof e.isSymbolicLink === 'function' && e.isSymbolicLink();
      if (!name || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (isDir && !isSym) {
        if (namesLower.has(name.toLowerCase())) {
          const info = statFn(p);
          if (info?.isDir) found.push({ path: p, size: info.size, mtimeMs: info.mtimeMs, isDir: true });
        }
        if (!SKIP_DIRS.has(name.toLowerCase())) await walk(p, depth + 1);
      } else {
        if (namesLower.has(name.toLowerCase())) {
          const info = statFn(p);
          if (info) found.push({ path: p, size: info.size, mtimeMs: info.mtimeMs, isDir: Boolean(info.isDir) });
        }
      }
    }
  }
  for (const root of searchRoots) {
    if (root && statFn(root)?.isDir) await walk(root, 0);
    if (dirsSeen >= maxDirs) break;
  }
  return found;
}

/**
 * 收集工程里失效的外部素材引用。
 * @param {string} root @param {{ mediaReferences?: typeof mediaReferences, existsSync?: typeof existsSync, lstatSync?: typeof lstatSync, readlinkSync?: typeof readlinkSync }} [deps]
 */
export function collectMissingMedia(root, deps = {}) {
  const listRefs = deps.mediaReferences ?? mediaReferences;
  const ex = deps.existsSync ?? existsSync;
  const ls = deps.lstatSync ?? lstatSync;
  const rl = deps.readlinkSync ?? readlinkSync;
  /** @type {Array<{ name: string, oldTarget: string, directory: boolean | null, size?: number, mtimeMs?: number, kind: 'ref' | 'symlink' }>} */
  const items = [];
  for (const ref of listRefs(root)) {
    if (!ex(ref.to)) {
      items.push({ name: ref.name, oldTarget: ref.to, directory: Boolean(ref.directory), size: /** @type {any} */ (ref).size, mtimeMs: /** @type {any} */ (ref).mtimeMs, kind: 'ref' });
    }
  }
  /** @param {string} dir @param {number} depth */
  function walkLinks(dir, depth) {
    if (depth > 5) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = join(dir, e.name);
      const st = ls(abs);
      if (st?.isSymbolicLink()) {
        if (!ex(abs)) {
          let target = '';
          try { target = rl(abs); } catch { target = ''; }
          /* 断链目标已不存在，本机无法从 lstat 区分是文件软链还是目录 junction：directory 置 null（类型未知），交给候选侧按目录/文件匹配 */
          if (target) items.push({ name: posix(relative(root, abs)), oldTarget: target, directory: null, kind: 'symlink' });
        }
      } else if (st?.isDirectory()) walkLinks(abs, depth + 1);
    }
  }
  walkLinks(join(root, 'assets'), 0);
  return items;
}

/** @param {string} abs @param {Function} unlinkFn @param {Function} rmdirFn */
function removeBrokenLink(abs, unlinkFn = unlinkSync, rmdirFn = rmdirSync) {
  const st = lstatSync(abs, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isSymbolicLink()) return; // 只删断链本身，绝不动真实文件/目录
  try { unlinkFn(abs); } catch { rmdirFn(abs); }
}

/**
 * 执行素材重定位。
 * @param {{ root: string, searchRoots: string[], choices?: Record<string, string> }} input
 * @param {Record<string, any>} [deps] 测试注入用
 */
export async function relinkMissingMedia(input, deps = {}) {
  const root = input.root;
  const choices = input.choices ?? {};
  const searchRoots = (input.searchRoots ?? []).filter((p) => typeof p === 'string' && p && existsSync(p));
  const ex = deps.existsSync ?? existsSync;
  const st = deps.statSync ?? ((/** @type {string} */ p) => statSync(p));
  const addAllow = deps.addLinkedPlaces ?? addLinkedPlaces;
  const changeRefs = deps.changeMediaReferences ?? changeMediaReferences;
  const symlinkFn = deps.symlinkSync ?? symlinkSync;

  const missing = collectMissingMedia(root, deps);
  /** @type {Map<string, Array<{ path: string, size?: number, mtimeMs?: number, isDir?: boolean }>>} */
  const pool = new Map();
  const needNames = new Set();
  for (const it of missing) if (!(it.name in choices)) needNames.add(basename(it.oldTarget).toLowerCase());
  if (needNames.size) {
    for (const c of await scanNamedFiles(searchRoots, needNames, deps.scanOpts)) {
      const k = basename(c.path).toLowerCase();
      if (!pool.has(k)) pool.set(k, []);
      pool.get(k)?.push(c);
    }
  }

  /** @type {Array<{ name: string, from: string, to: string, method: string }>} */
  const relinked = [];
  /** @type {Array<{ name: string, oldTarget: string, status: string, candidates: Array<{ path: string, size?: number, score: number }> }>} */
  const unresolved = [];

  for (const it of missing) {
    let target = null;
    if (it.name in choices) {
      const chosen = choices[it.name];
      if (chosen && ex(chosen)) {
        if (it.directory != null && it.directory !== st(chosen).isDirectory()) {
          unresolved.push({ name: it.name, oldTarget: it.oldTarget, status: 'type-mismatch', candidates: [] });
          continue;
        }
        target = chosen;
      } else {
        unresolved.push({ name: it.name, oldTarget: it.oldTarget, status: 'chosen-missing', candidates: [] });
        continue;
      }
    } else {
      const candidates = (pool.get(basename(it.oldTarget).toLowerCase()) ?? []).filter((c) => it.directory == null || Boolean(c.isDir) === it.directory);
      const picked = scoreRelinkCandidates(candidates, {
        name: basename(it.oldTarget), size: it.size, mtimeMs: it.mtimeMs, oldTarget: it.oldTarget,
      });
      if (picked.status !== 'found' || !picked.best) {
        unresolved.push({ name: it.name, oldTarget: it.oldTarget, status: picked.status, candidates: picked.candidates });
        continue;
      }
      target = picked.best;
    }
    const info = st(target);
    addAllow([target]);
    if (it.kind === 'ref') {
      const oldTo = it.oldTarget;
      changeRefs(root, (/** @type {any[]} */ entries) => entries.map((/** @type {any} */ e) => (e.name === it.name && e.to === oldTo ? { ...e, to: target, size: info.size, mtimeMs: info.mtimeMs } : e)));
      relinked.push({ name: it.name, from: it.oldTarget, to: target, method: 'metadata' });
    } else {
      const abs = join(root, ...it.name.split('/'));
      removeBrokenLink(abs, deps.unlinkSync ?? unlinkSync, deps.rmdirSync ?? rmdirSync);
      let method = 'symlink';
      try {
        symlinkFn(target, abs, info.isDirectory() ? 'dir' : 'file');
      } catch {
        method = 'metadata';
        changeRefs(root, (/** @type {any[]} */ entries) => [...entries.filter((/** @type {any} */ e) => e.name !== it.name), { name: it.name, to: target, directory: info.isDirectory(), added: Date.now(), size: info.size, mtimeMs: info.mtimeMs }]);
      }
      relinked.push({ name: it.name, from: it.oldTarget, to: target, method });
    }
  }
  return { checked: missing.length, relinked, unresolved, truncated: false };
}
