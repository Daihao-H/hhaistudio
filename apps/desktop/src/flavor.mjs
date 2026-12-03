/**
 * Which HHAIStudio this process is. Every build has its own name, bundle id, data folder and Studio home, so the one
 * run from this repository never shares a window, a lock or a Studio with the installed one — nor with an installed
 * upstream OpenFilm. The projects are the person's, so every build but the bench keeps them in one library, HHAIStudio's
 * own (~/.hhai-studio/projects, or OPENFILM_LIBRARY when it names another):
 *
 *   · release — the packaged app. Its own Studio home (~/.hhai-studio), its own prefs and its own projects under it
 *               (~/.hhai-studio/projects), so it never meets an installed upstream OpenFilm: no shared lock, no shared
 *               prefs, no shared project library.
 *   · preview — a packaged app built with `release --preview`, "HHAIStudio Preview", to try a build in: its own data
 *               folder, Studio home and port, so it never meets an installed HHAIStudio (its package says so:
 *               `openfilmFlavor`).
 *   · dev     — `pnpm --filter @hhai-studio/desktop start`: this repository's code, with its own Studio home.
 *   · bench   — `node bench/run.mjs`: this repository's code, everything (data, Studio home, projects) in the throwaway
 *               folder the benchmark names in OPENFILM_BENCH_DIR, so a run never touches a person's dev or installed app.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packaged = Boolean(process.versions.electron) && !process.defaultApp;

/** HHAIStudio's own home: the release keeps its settings, keys and running lock here. */
const HOME = join(homedir(), '.hhai-studio');
/** The person's projects: one library for every HHAIStudio build, kept apart from the upstream OpenFilm's. */
const LIBRARY = join(HOME, 'projects');

/** The upstream OpenFilm's own Studio port: never ours, so the two apps never want the same one. */
export const UPSTREAM_PORT = 4747;

export const FLAVORS = Object.freeze({
  release: {
    /* our own port, not the upstream's (UPSTREAM_PORT): on a computer with the upstream installed, both apps would
       otherwise ask for the same one, and the loser would drift to a random port (the address the CLI and the
       agents use would then change under them) */
    productName: 'HHAIStudio', bundleId: 'dev.hhai.studio', studioPort: 4748,
    studioHome: HOME, library: LIBRARY, sharedHome: HOME,
  },
  preview: {
    productName: 'HHAIStudio Preview', bundleId: 'dev.hhai.studio.preview', studioPort: 4777,
    studioHome: join(homedir(), '.hhai-studio-preview'), library: LIBRARY, sharedHome: join(homedir(), '.hhai-studio-preview'),
  },
  dev: {
    productName: 'HHAIStudio Dev', bundleId: 'dev.hhai.studio.dev', studioPort: 4757,
    studioHome: join(homedir(), '.hhai-studio-dev'), library: LIBRARY, sharedHome: join(homedir(), '.hhai-studio-dev'),
  },
});

const benchDir = process.env.OPENFILM_BENCH_DIR ?? '';
const BENCH = Object.freeze({
  productName: 'HHAIStudio Bench', bundleId: 'dev.hhai.studio.bench', studioPort: 4767,
  studioHome: join(benchDir, 'home'), library: join(benchDir, 'projects'), sharedHome: null, userData: join(benchDir, 'data'),
});

/** What the app's package says it was built as (`release --preview` writes `openfilmFlavor`). */
function builtFlavor() {
  try {
    return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).openfilmFlavor ?? null;
  } catch { return null; }
}

export function flavorName(env = process.env, isPackaged = packaged, built = isPackaged ? builtFlavor() : null) {
  if (isPackaged) return built === 'preview' ? 'preview' : 'release';
  if (env.OPENFILM_DESKTOP_FLAVOR === 'dev') return 'dev';
  if (env.OPENFILM_DESKTOP_FLAVOR === 'bench' && env.OPENFILM_BENCH_DIR) return 'bench';
  return 'release';
}

export const FLAVOR = flavorName();
export const IDENTITY = FLAVOR === 'bench' ? BENCH : FLAVORS[FLAVOR];
export const PRODUCT_NAME = IDENTITY.productName;
