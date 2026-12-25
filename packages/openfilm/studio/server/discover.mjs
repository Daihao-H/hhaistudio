// @ts-check
/**
 * Finding where something sits on this machine — an engine's install folder, a model library — when the person has not
 * said where it is, or said it about a drive letter this computer no longer has.
 *
 * Why this file exists: ACE Music, VoiceLab and Tela each grew their own "walk these roots, test every folder". The ACE
 * and VoiceLab walks were the same forty lines twice, differing only in depth; neither capped how many folders it would
 * open, and neither resolved junctions, so a model root on a share (`Z:\MX`) with a junction inside could walk one tree
 * twice or cost seconds every time Settings re-rendered. Tela's walker had the cap and the junction guard, but nobody
 * else could reach it. This is that walker, once, for all three.
 *
 * Two shapes, because the callers want different things:
 *   walkFolders — every folder reached; ACE and VoiceLab test each one themselves with their own "is this my install?"
 *   findFolders — only the folders a predicate accepts, and it stops descending into a hit; the settings page's scan
 */

import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Folders never worth opening while looking. Big trees, system folders, and this account's AppData (where Electron's
 * own cache lives and nothing a person installed ever does).
 */
export const DEFAULT_SKIP =
  /^(node_modules|\.git|AppData|Windows|Program Files( \(x86\))?|\$Recycle\.Bin|System Volume Information|Recovery|PerfLogs|MSOCache|Config\.Msi|ProgramData)$/i;

/** @typedef {{ root: string, depth?: number }} Root */
/** @typedef {string | Root} Rootish */

/**
 * @param {{ roots: Rootish[], maxDepth?: number, maxDirs?: number, signal?: AbortSignal,
 *   skip?: RegExp | ((name: string) => boolean),
 *   visit: (dir: string) => boolean }} opts `visit` returns true to stop descending into that folder
 * @returns {{ visited: number, truncated: boolean }}
 */
function traverse({ roots, maxDepth = 3, maxDirs = 20_000, skip = DEFAULT_SKIP, signal, visit }) {
  const shouldSkip = typeof skip === 'function' ? skip : (/** @type {string} */ name) => skip.test(name);
  /* Real paths already scanned → the largest remaining depth they were scanned with. Reaching a folder again with
     MORE depth left (a deep parent root after a shallow child root) must still walk it deeper; reaching it with the
     same or less depth never teaches us anything new. Cycles are cut by the ancestor chain, not by `seen`. */
  const seen = new Map();
  /** @type {Set<string>} */
  const ancestors = new Set();
  let visited = 0;
  let truncated = false;
  /** @param {string} dir @param {number} left levels still allowed below `dir` */
  const walk = (dir, left) => {
    if (truncated) return;
    if (signal?.aborted) { truncated = true; return; }
    /* realpathSync fails on a folder that is gone or unreadable, which is also the answer: nothing to look at */
    let real = '';
    try { real = realpathSync(dir); } catch { return; }
    const key = real.toLowerCase();
    if (ancestors.has(key)) return;
    const best = seen.get(key);
    if (best !== undefined && left <= best) return;
    if (visited >= maxDirs) { truncated = true; return; }
    seen.set(key, left);
    ancestors.add(key);
    visited += 1;
    try {
      /* 用调用方给的路径上报，不用 realpath：这些路径要显示给人看、要写回 prefs */
      if (visit(dir)) return;
      if (left <= 0) return;
      /** @type {import('node:fs').Dirent[]} */
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (truncated) break;
        if (signal?.aborted) { truncated = true; break; }
        /* Windows junctions have isDirectory() === false on their Dirent; follow symbolic links and stat the target */
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        if (shouldSkip(entry.name)) continue;
        const child = join(dir, entry.name);
        try { if (!statSync(child).isDirectory()) continue; } catch { continue; }
        walk(child, left - 1);
      }
    } finally {
      ancestors.delete(key);
    }
  };
  for (const one of roots) {
    if (truncated || signal?.aborted) { if (signal?.aborted) truncated = true; break; }
    const dir = typeof one === 'string' ? one : one?.root;
    const depth = typeof one === 'string' ? maxDepth : (one?.depth ?? maxDepth);
    if (typeof dir === 'string' && dir) walk(dir, depth);
  }
  return { visited, truncated };
}

/**
 * Every folder reached from `roots`, in walk order (a root before its children, children in name order as the OS lists
 * them). `dirs` carries the caller's own paths, not real paths, so they can be shown and saved as they were given.
 * @param {{ roots: Rootish[], maxDepth?: number, maxDirs?: number, signal?: AbortSignal, skip?: RegExp | ((name: string) => boolean) }} opts
 */
export function walkFolders(opts) {
  /** @type {string[]} */
  const dirs = [];
  const listed = new Set();
  const { visited, truncated } = traverse({
    ...opts,
    visit: (dir) => {
      const key = resolve(dir).toLowerCase();
      if (!listed.has(key)) { listed.add(key); dirs.push(dir); }
      return false;
    },
  });
  return { dirs, visited, truncated };
}

/**
 * Only the folders `accept` says yes to. A hit is not descended into: an install's own tree (weights, caches) is
 * exactly the part worth not walking.
 * @param {{ roots: Rootish[], maxDepth?: number, maxDirs?: number, signal?: AbortSignal, skip?: RegExp | ((name: string) => boolean),
 *   accept: (dir: string) => boolean }} opts
 */
export function findFolders(opts) {
  /** @type {string[]} */
  const found = [];
  const listed = new Set();
  const { accept, ...rest } = opts;
  const { visited, truncated } = traverse({
    ...rest,
    visit: (dir) => {
      if (!accept(dir)) return false;
      const key = resolve(dir).toLowerCase();
      if (!listed.has(key)) { listed.add(key); found.push(dir); }
      return true;
    },
  });
  return { found, visited, truncated };
}

/**
 * The roots a kind's models live under, as prefs records them: its own root, the folders added beside it, and the
 * shared model root. This is the same triple ACE and VoiceLab used to spell out by hand.
 * @param {unknown} prefs @param {string} kind @param {number} [depth]
 * @returns {{ root: string, depth: number }[]}
 */
export function rootsForKind(prefs, kind, depth = 2) {
  const all = /** @type {{ modelRoot?: unknown, modelFoldersByKind?: Record<string, { root?: unknown, folders?: unknown }> }} */ (prefs);
  const one = all?.modelFoldersByKind?.[kind];
  /** @type {{ root: string, depth: number }[]} */
  const out = [];
  if (typeof one?.root === 'string' && one.root) out.push({ root: one.root, depth });
  if (Array.isArray(one?.folders)) {
    for (const root of one.folders) if (typeof root === 'string' && root) out.push({ root, depth });
  }
  if (typeof all?.modelRoot === 'string' && all.modelRoot) out.push({ root: all.modelRoot, depth });
  return out;
}
