import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

/** The editor build the UI tests use; the default is the one Studio serves (build with HHAI_LOCALE_ONLY=0). */
const EDITOR_DIR = process.env.OPENFILM_TEST_EDITOR_DIR ?? fileURLToPath(new URL('./ui/dist/', import.meta.url));
const built = () => existsSync(join(EDITOR_DIR, 'index.html'));
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** Ask the film's stage the way the Preview does, with a message number outside the editor's own range. */
function askStage(page, op, args = {}) {
  return page.evaluate(({ op, args }) => new Promise((resolve) => {
    const seq = 960_000_000 + Math.floor(Math.random() * 100_000);
    const onMessage = (event) => {
      if (event.data?.source !== 'openfilm-film' || event.data.type !== 'stage' || event.data.seq !== seq) return;
      window.removeEventListener('message', onMessage);
      resolve(event.data.result ?? null);
    };
    window.addEventListener('message', onMessage);
    const frame = [...document.querySelectorAll('iframe[title="film"]')]
      .find((f) => !f.hasAttribute('data-loading') && !f.hasAttribute('data-leaving'));
    frame?.contentWindow?.postMessage({ source: 'openfilm-studio', type: 'stage', op, seq, ...args }, '*');
    setTimeout(() => { window.removeEventListener('message', onMessage); resolve(null); }, 2000);
  }), { op, args });
}

const CARD = `<!doctype html><body style="margin:0">
  <h1 id="title" style="position:absolute;left:60px;top:60px;margin:0;font:700 48px sans-serif;color:#fff">Parcel</h1>
  <p id="sub" style="position:absolute;left:60px;top:160px;margin:0;font:36px sans-serif;color:#fff">On time</p>
<script>window.film={duration:6,frame(){}}</script></body>`;

/** A project with a page source, a still with no source, and a compound film. No ffmpeg is needed. */
async function withProject(language, run, { rendered = false } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-source-arrow-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Source arrow');
    const part = join(root, 'parts', 'tour');
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'pages'), { recursive: true });
    await mkdir(part, { recursive: true });
    await writeFile(join(root, 'card.html'), CARD);
    await writeFile(join(root, 'pages', 'x.html'), CARD.replace('Parcel', 'Rendered source').replace('On time', 'From the page'));
    if (rendered) {
      await mkdir(join(root, 'renders'), { recursive: true });
      for (const name of ['a', 'b']) {
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=3',
          '-pix_fmt', 'yuv420p', join(root, 'renders', `${name}.mp4`)]);
      }
    }
    /* a one-pixel still: a picture with no data-source and no page of its own */
    await writeFile(join(root, 'assets', 'still.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64'));
    await writeFile(join(part, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [{ clips: [{ id: 'inside', src: '../../card.html', time: [0, 4] }] }],
    }));
    const tracks = [
      { clips: [
        { id: 'source', src: 'card.html', attrs: { 'data-source': 'card.html' }, time: [0, 4] },
        { id: 'still', src: 'assets/still.png', at: 4, time: [0, 2] },
      ] },
      { clips: [{ id: 'tour', src: 'parts/tour/film.html', time: [0, 4] }] },
    ];
    if (rendered) tracks.push({ clips: [
      /* the core case: a page rendered into a video file, named by data-source (film-doc T0) */
      { id: 'rendered', src: 'renders/a.mp4', attrs: { 'data-source': 'pages/x.html' }, time: [0, 3] },
    ] }, { clips: [
      /* Both clips start at zero. Give each an unobstructed arrow on a separate track. */
      { id: 'plainvideo', src: 'renders/b.mp4', time: [0, 3] },
    ] });
    const before = filmHtml({ stage: { w: 320, h: 180 }, tracks });
    await writeFile(join(root, 'film.html'), before);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript(({ lang }) => {
      localStorage.setItem('openfilm.project.layers', '1');
      localStorage.setItem('openfilm.language', lang);
    }, { lang: language });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    /* name the kind: a no-source video now carries the same arrow for overlays (T6) */
    const source = page.locator('[data-block-id]').filter({ has: page.locator('[data-clip-source][data-source-kind="source"]') });
    await source.locator('[data-clip-source][data-source-kind="source"]').first().waitFor({ timeout: 30_000 });
    const until = async (check, what, tries = 150) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    await run({ page, root, before, source, until, filmText: () => readFile(join(root, 'film.html'), 'utf8') });
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('a source page has an arrow, opens a shadow row, and leaves film.html and compound entering alone',
  { timeout: 120_000, skip: !built() && 'build the UI first (HHAI_LOCALE_ONLY=0 for all five languages)' }, async () => {
    await withProject('en', async ({ page, source, until, filmText, before }) => {
      /* only the page with a source has the badge: the still and the compound film have none */
      assert.equal(await source.count(), 1, 'one source-bearing clip');
      assert.match(await source.getAttribute('data-block-title'), /card/);
      assert.equal(await page.locator('[data-block-id^="still#"] [data-clip-source]').count(), 0, 'a still has no source');
      const compound = page.locator('[data-block-id]').filter({ has: page.locator('[data-clip-compound]') });
      assert.equal(await compound.count(), 1, 'the compound keeps its own badge');
      assert.equal(await compound.locator('[data-clip-source]').count(), 0, 'a compound film is not a page source');

      /* the arrow opens and closes a visual sub-row of the source page's layers, with no track of its own */
      const shadow = page.locator('[data-source-shadow]');
      assert.equal(await shadow.count(), 0, 'closed to start with');
      await source.locator('[data-clip-source]').click();
      await shadow.waitFor({ state: 'visible' });
      const lines = () => page.locator('[data-source-shadow] [data-source-shadow-row]').count();
      assert.ok(await lines() >= 2, 'the shadow row has a heading and at least one layer line');
      await until(async () => (await page.locator('[data-source-shadow] [data-source-layer]:not([data-source-layer="band"])').count()) > 0,
        'the shadow row fills from the stage tree');
      const shownLayers = await page.locator('[data-source-shadow] [data-source-layer]').evaluateAll((rows) => rows.map((r) => r.dataset.sourceLayer));
      assert.ok(shownLayers.includes('Parcel') || shownLayers.includes('On time'),
        `the source page's layers are shown, got ${JSON.stringify(shownLayers)}`);
      assert.equal(await source.locator('[data-clip-source]').getAttribute('aria-expanded'), 'true');
      /* the Layers panel reads the same stage tree: a source clip opens into its layers (T2) */
      await page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'On time' }).waitFor({ state: 'visible', timeout: 20_000 });
      /* expanding and collapsing writes nothing: the shadow row is a view, not a second film.html track */
      await source.locator('[data-clip-source]').click();
      await until(async () => (await shadow.count()) === 0, 'the shadow row closes');
      assert.equal(await page.locator('[data-source-shadow] [data-source-shadow-row]').count(), 0, 'no rows left behind');
      assert.equal(await filmText(), before, 'film.html is byte-for-byte the same after expand and collapse');

      /* no regression: the compound still opens on a double-click, and the breadcrumb comes back */
      await compound.dblclick();
      await page.locator('[data-compound-back]').waitFor({ timeout: 20_000 });
      await page.locator('[data-compound-back]').click();
      await source.locator('[data-clip-source]').waitFor();
    });
  });

test('the arrow says its name and tooltip in the chosen language',
  { timeout: 120_000, skip: !built() && 'build the UI first (HHAI_LOCALE_ONLY=0 for all five languages)' }, async () => {
    await withProject('en', async ({ page, source }) => {
      const arrow = source.locator('[data-clip-source]');
      assert.equal(await arrow.getAttribute('aria-label'), 'Source page');
      assert.equal(await arrow.getAttribute('title'), "Click to show the source page's layers");
      await source.locator('[data-clip-source]').click();
      assert.equal(await page.locator('[data-source-shadow]').getAttribute('aria-label'), 'Source layers');

      await page.evaluate(() => {
        localStorage.setItem('openfilm.language', 'zh-CN');
        /* the i18n store listens for another tab's storage change (a saved choice ignores languagechange) */
        window.dispatchEvent(new StorageEvent('storage', { key: 'openfilm.language' }));
      });
      await untilLanguage(async () => (await arrow.getAttribute('aria-label')) === '源页面片段');
      assert.equal(await arrow.getAttribute('title'), '点击展开源页面的图层');
      assert.equal(await page.locator('[data-source-shadow]').getAttribute('aria-label'), '源页面图层');
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');

      async function untilLanguage(check, tries = 100) {
        for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(50); }
        assert.fail('the language change reached the timeline');
      }
    });
  });

test('a video rendered from a page keeps its data-source into the timeline, unlike a plain video',
  { timeout: 120_000, skip: !built() && 'build the UI first' || !hasFfmpeg && 'no ffmpeg' }, async () => {
    await withProject('en', async ({ page, filmText, before, until }) => {
      /* blocks are named by their file, not by their film.html clip id */
      const rendered = page.locator('[data-block-title="a.mp4"]');
      const plain = page.locator('[data-block-title="b.mp4"]');
      await rendered.waitFor({ state: 'visible' });
      await plain.waitFor({ state: 'visible' });
      assert.equal(await rendered.locator('[data-clip-source]').count(), 1,
        'the video clip carries the page its picture was rendered from');
      assert.equal(await rendered.locator('[data-clip-source]').getAttribute('data-source-path'), 'pages/x.html');
      /* T6: a plain video's arrow opens overlays, not source layers (T4's source arrow is unchanged) */
      assert.equal(await plain.locator('[data-clip-source]').count(), 1);
      assert.equal(await plain.locator('[data-clip-source]').getAttribute('data-source-kind'), 'overlay');

      const shadow = page.locator('[data-source-shadow][data-source-shadow-of="rendered"]');
      assert.equal(await shadow.count(), 0);
      await rendered.locator('[data-clip-source]').click();
      await shadow.waitFor({ state: 'visible' });
      assert.ok(await shadow.locator('[data-source-shadow-row]').count() >= 2, 'its shadow row has layer lines');
      await until(async () => (await shadow.locator('[data-source-layer]:not([data-source-layer="band"])').count()) > 0,
        'the source page\'s layers came from the stage tree');
      assert.equal(await shadow.getAttribute('aria-label'), 'Source layers');
      await rendered.locator('[data-clip-source]').click();
      await until(async () => (await shadow.count()) === 0, 'the shadow row closes');
      assert.equal(await filmText(), before, 'the shadow row never wrote film.html');
    }, { rendered: true });
  });

test('a plain video opens an overlay row; adding a page puts one track above it and that page is editable',
  { timeout: 150_000, skip: !built() && 'build the UI first' || !hasFfmpeg && 'no ffmpeg' }, async () => {
    await withProject('en', async ({ page, source, until, filmText, before }) => {
      /* the same arrow says what it opens: source layers on a rendered page, overlays on a plain video */
      const sourced = page.locator('[data-block-title="a.mp4"] [data-clip-source]');
      assert.equal(await sourced.getAttribute('data-source-kind'), 'source');
      assert.equal(await sourced.getAttribute('aria-label'), 'Source page');
      const plain = page.locator('[data-block-title="b.mp4"]');
      const arrow = plain.locator('[data-clip-source]');
      assert.equal(await arrow.count(), 1);
      assert.equal(await arrow.getAttribute('data-source-kind'), 'overlay');
      assert.equal(await arrow.getAttribute('aria-label'), 'Overlay clip');
      assert.match(await arrow.getAttribute('title'), /add a page over this clip/);
      assert.equal(await page.locator('[data-block-id]').filter({ has: page.locator('[data-clip-compound]') }).locator('[data-clip-source]').count(), 0);
      assert.equal(await page.locator('[data-block-id^="still#"] [data-clip-source]').count(), 0);
      assert.ok(await source.locator('[data-clip-source]').count() >= 1, 'T4\'s source badge is still there');

      /* opening the shadow row is a UI state, not an edit */
      await arrow.click();
      const shadow = page.locator('[data-source-shadow][data-source-shadow-kind="overlay"]');
      await shadow.waitFor({ state: 'visible' });
      assert.equal(await shadow.getAttribute('aria-label'), 'Layers over this clip');
      /* the fixture's source page is above it and already counts; the compound film is not a page overlay */
      const beforeOverlays = await shadow.locator('[data-source-overlay-row]').count();
      assert.equal(beforeOverlays, 1, `only the page above it is listed, got ${beforeOverlays}`);
      const add = shadow.locator('[data-add-overlay]');
      await add.waitFor();
      assert.match(await add.textContent(), /Add overlay page/);
      assert.equal(await filmText(), before, 'expanding writes nothing');

      await add.click();
      await until(async () => readFilmFile(await filmText()).value.tracks.some((tr) => tr.clips.some((c) => c.src === 'saved/openfilm/text-text/text.html')),
        'the library page was taken into the project and inserted');
      const doc = readFilmFile(await filmText());
      const overlayIndex = doc.value.tracks.findIndex((tr) => tr.clips.some((c) => c.src === 'saved/openfilm/text-text/text.html'));
      const videoIndex = doc.value.tracks.findIndex((tr) => tr.clips.some((c) => c.src === 'renders/b.mp4'));
      assert.equal(videoIndex, overlayIndex + 1, 'the page is on the track above the video');
      const added = doc.value.tracks[overlayIndex].clips[0];
      assert.equal(added.at ?? 0, 0, 'it starts with the video');
      assert.deepEqual(added.time, [0, 3], 'and lasts exactly as long');
      await until(async () => (await shadow.locator('[data-source-overlay-row]').count()) === beforeOverlays + 1, 'the overlay is listed');
      const row = shadow.locator('[data-source-overlay-row][aria-pressed="true"]');
      await row.waitFor();
      assert.equal(await row.count(), 1, 'the new page was picked');
      await row.click();
      assert.equal(await row.getAttribute('aria-pressed'), 'true');

      /* the inserted page is an ordinary page clip: the stage reads and tweaks its elements */
      await until(async () => Boolean(await askStage(page, 'controls', { clip: added.id })), 'the overlay page is on the picture');
      assert.equal(await askStage(page, 'tweak', { clip: added.id, at: '.t', patch: { text: 'Edited overlay' } }), true,
        'the overlay page takes the same element tweaks as any page clip');
    }, { rendered: true });
  });
