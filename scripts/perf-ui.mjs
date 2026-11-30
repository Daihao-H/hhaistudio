#!/usr/bin/env node
// @ts-check
/**
 * PERF-02 / PERF-04 / PERF-05: what the editor's window costs, measured the same way every time.
 *
 *   node scripts/perf-ui.mjs <project folder> [second project folder]
 *
 * It opens the folder as Studio does (a library of its own, in a temp folder, so the person's own Studio state is not
 * touched), draws it in a headless Chromium and reports:
 *
 *   - PERF-02: how long from the page's commit until the timeline is in the document, and until the first clip is;
 *   - PERF-04: how many clips are drawn against how many the film has (the timeline keeps only the clips near the view),
 *     and the long tasks (>50ms) of the first seconds after opening;
 *   - PERF-05: the JavaScript heap once the project has settled, and again after opening a second project and coming
 *     back — the difference is what changing projects leaves behind.
 *
 * Nothing is written outside the temp folder, except the project's own `.film/cache`, which opening it in Studio fills
 * as well. The answer is one JSON object, so two runs can be compared line by line.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = process.argv[2];
const second = process.argv[3] ?? null;
if (!folder) {
  console.error('usage: node scripts/perf-ui.mjs <project folder> [second project folder]');
  process.exit(2);
}

const scratch = await mkdtemp(join(tmpdir(), 'of-perf-ui-'));
for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS']) {
  process.env[`OPENFILM_${key}`] = join(scratch, key.toLowerCase());
}
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
/* the window asks for the library's own catalogue; an unreachable one must not hold the measurement */
process.env.OPENFILM_LIBRARY_URL = 'http://127.0.0.1:9/library';

const base = new URL('../packages/openfilm/', import.meta.url);
const load = (/** @type {string} */ path) => import(new URL(path, base).href);

/** @param {import('playwright-core').Page} page @param {number} ms */
const settle = (page, ms) => page.waitForTimeout(ms);

/** The renderer's heap, and how many DOM nodes it holds. Garbage is collected first: two samples then compare. */
async function memory(/** @type {import('playwright-core').CDPSession} */ cdp) {
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const { metrics } = await cdp.send('Performance.getMetrics');
  const of = (/** @type {string} */ name) => metrics.find((m) => m.name === name)?.value ?? 0;
  return {
    heapMb: Math.round((of('JSHeapUsedSize') / (1 << 20)) * 10) / 10,
    nodes: Math.round(of('Nodes')),
    documents: Math.round(of('Documents')),
  };
}

let studio;
let browser;
try {
  const require = createRequire(new URL('../packages/openfilm/package.json', import.meta.url));
  const { chromium } = /** @type {{ chromium: import('playwright-core').BrowserType }} */ (require('playwright-core'));
  const { openProject, listProjects } = await load('studio/server/projects.mjs');
  const { startStudio } = await load('studio/server/server.mjs');
  const filmDoc = await load('src/film-doc.mjs');

  const project = await openProject(folder, { create: false });
  const other = second ? await openProject(second, { create: false }) : null;
  /* the list is followed before the window asks for it, so the project has its id */
  await listProjects();

  const clipsOf = async (/** @type {string} */ at) => {
    try {
      const doc = filmDoc.readFilmFile(await readFile(join(at, 'film.html'), 'utf8'), join(at, 'film.html'));
      return /** @type {{ value?: { tracks?: { clips?: unknown[] }[] } }} */ (doc).value?.tracks?.flatMap((tr) => tr.clips ?? []).length ?? 0;
    } catch { return 0; }
  };

  studio = await startStudio({ port: 0, openBrowser: () => {} });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--js-flags=--expose-gc'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__longTasks = [];
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.__longTasks.push(Math.round(entry.duration));
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* not every Chromium has it: no long tasks then */ }
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');

  /** Opens a project and says how long its structure took to show. */
  const open = async (/** @type {string} */ id) => {
    const t0 = Date.now();
    await page.goto(`${studio.origin}/projects/${encodeURIComponent(id)}?key=${studio.key}`, { waitUntil: 'commit' });
    const timeline = await page.waitForSelector('[data-timeline]', { state: 'attached', timeout: 60_000 }).then(() => Date.now() - t0, () => null);
    await page.waitForSelector('[data-block-id]', { state: 'attached', timeout: 60_000 }).catch(() => {});
    const firstClip = await page.$('[data-block-id]').then((el) => (el ? Date.now() - t0 : null));
    return { t0, timelineMs: timeline, firstClipMs: firstClip };
  };

  await page.goto(`${studio.origin}/projects?key=${studio.key}`, { waitUntil: 'load' });
  await settle(page, 1500);
  const before = await memory(cdp);

  const first_ = await open(project.id);
  await settle(page, 4000);
  const drawn = await page.locator('[data-block-id]').count();
  const longTasks = await page.evaluate(() => /** @type {any} */ (window).__longTasks ?? []);
  const afterOpen = await memory(cdp);

  let switched = null;
  if (other) {
    /* two round trips: a heap that goes on growing by as much each time is what changing projects leaves behind; one
       that levels off is a cache warming up */
    const cycles = [];
    const at = Date.now();
    for (let i = 0; i < 2; i += 1) {
      await page.goto(`${studio.origin}/projects/${encodeURIComponent(other.id)}?key=${studio.key}`, { waitUntil: 'commit' });
      await page.waitForSelector('[data-timeline]', { state: 'attached', timeout: 60_000 }).catch(() => {});
      await settle(page, 3000);
      const away = await memory(cdp);
      await open(project.id);
      await settle(page, 3000);
      cycles.push({ away, back: await memory(cdp) });
    }
    switched = { secondTimelineMs: Date.now() - at, cycles, clipsOfSecond: await clipsOf(second) };
  }

  console.log(JSON.stringify({
    folder,
    clips: await clipsOf(folder),
    open: { timelineMs: first_.timelineMs, firstClipMs: first_.firstClipMs, clipsDrawn: drawn },
    longTasks: { count: longTasks.length, worstMs: longTasks.length ? Math.max(...longTasks) : 0, totalMs: longTasks.reduce((n, d) => n + d, 0) },
    heap: { beforeOpen: before, afterOpen, ...(switched ? { secondProject: switched.cycles, ...(switched.clipsOfSecond != null ? { clipsSecond: switched.clipsOfSecond } : {}) } : {}) },
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await studio?.close?.().catch(() => {});
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
}
