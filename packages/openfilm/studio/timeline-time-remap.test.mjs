import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { rightClick } from './test-support.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('time remap previews while dragging, commits once on release, protects endpoints, and survives reload', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-time-remap-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Remap');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 640, h: 360 },
      tracks: [{ clips: [
        { id: 'first', src: 'assets/clip.mp4', at: 0, time: [0, 2] },
        { id: 'second', src: 'assets/clip.mp4', at: 2, time: [2, 4] },
      ] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      window.remapSeeks = 0;
      window.remapReady = false;
      window.addEventListener('message', (event) => {
        if (event.data?.source === 'openfilm-film' && event.data.type === 'ready') window.remapReady = true;
        if (event.data?.source === 'openfilm-film' && event.data.type === 'seeked') window.remapSeeks += 1;
      });
    });
    let edits = 0;
    const browserErrors = [];
    const missingPaths = [];
    page.on('response', (response) => { if (response.status() === 404) missingPaths.push(new URL(response.url()).pathname); });
    page.on('pageerror', (error) => browserErrors.push(error.message.replaceAll(studio.key, '[redacted]').slice(0, 240)));
    page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(message.text().replaceAll(studio.key, '[redacted]').slice(0, 240)); });
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/edit')) {
        edits += 1;
      }
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 200) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const stored = async () => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}?key=${studio.key}`)).json()).doc;
    const clip = page.locator('[data-block-kind="video"]').first();
    await clip.waitFor({ state: 'visible' });
    const second = page.locator('[data-block-title="clip.mp4"]').nth(1);
    await second.waitFor({ state: 'visible' });
    await until(async () => page.evaluate(() => window.remapReady), 'the preview bridge is ready');

    await rightClick(clip);
    await page.getByRole('menuitem', { name: 'FX', exact: true }).hover();
    await page.getByRole('menuitem', { name: '时间重映射', exact: true }).hover();
    await page.getByRole('menuitem', { name: '速度', exact: true }).click();
    const timeline = page.locator('[data-timeline][data-time-remap-mode]');
    await timeline.waitFor();
    const overlay = timeline.locator('[data-time-remap-overlay]').first();
    await overlay.waitFor();
    assert.equal(await timeline.locator('[data-remap-curve]').first().getAttribute('stroke'), '#fff');
    assert.equal(await timeline.locator('[data-remap-point]').count(), 2);
    assert.equal(await timeline.locator('[data-remap-handle]').count(), 0);

    const end = overlay.locator('[data-remap-point]').nth(1);
    const endpointOut = async () => Number((await end.locator('title').textContent()).split('← ')[1].replace(' s', ''));
    const endBox = await end.boundingBox();
    const overlayBox = await overlay.boundingBox();
    assert.ok(endBox && overlayBox);
    const endXBefore = Number(await end.getAttribute('cx'));
    const seeksBefore = await page.evaluate(() => window.remapSeeks);
    await page.mouse.move(endBox.x + endBox.width / 2, endBox.y + endBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(overlayBox.x + overlayBox.width - 8, endBox.y + endBox.height / 2, { steps: 8 });
    await until(async () => await endpointOut() > 2.2, 'the endpoint extends output time');
    const extendedOut = await endpointOut();
    assert.ok(Number(await end.getAttribute('cx')) > endXBefore, 'the extended endpoint moves horizontally');
    assert.ok(extendedOut > 2.2 && extendedOut <= 2.5, `the endpoint extends output time: ${extendedOut}`);
    assert.ok((await page.evaluate(() => window.remapSeeks)) > seeksBefore, 'dragging seeks the preview before release');
    assert.equal(edits, 0, 'drag preview does not write');
    await page.mouse.up();
    await until(() => edits === 1, 'release creates exactly one edit');
    assert.equal(await endpointOut(), extendedOut, 'release keeps the drafted output time');
    let film = await stored();
    const extendedDuration = film.tracks[0].clips[0].timeRemap.keyframes.at(-1).outTime;
    assert.ok(Math.abs(extendedDuration - extendedOut) <= 0.01, 'the persisted endpoint matches the displayed curve');
    assert.equal(film.tracks[0].clips[1].at, extendedDuration, 'main-track magnet moves the following clip');
    assert.deepEqual(film.tracks[0].clips[1].time, [2, 4], 'ripple preserves the following source trim');

    const start = overlay.locator('[data-remap-point]').first();
    await start.click();
    assert.equal(await overlay.locator('[data-remap-handle]').count(), 1, 'selecting the start endpoint shows its available blue handle');
    assert.equal(await start.getAttribute('fill'), 'var(--accent)', 'the selected point is blue');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(250);
    assert.equal(edits, 1, 'deleting an endpoint writes nothing');
    assert.equal(await overlay.locator('[data-remap-point]').count(), 2);

    const addedBox = await overlay.boundingBox();
    assert.ok(addedBox);
    const middlePoint = overlay.locator('[data-remap-point]').nth(1);
    await middlePoint.hover();
    const middle = await middlePoint.boundingBox();
    assert.ok(middle);
    const seeksBeforeCancel = await page.evaluate(() => window.remapSeeks);
    await page.mouse.down();
    await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2 + 30, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.ok((await page.evaluate(() => window.remapSeeks)) > seeksBeforeCancel, 'cancelled drag still previews while held');
    assert.equal(edits, 1, 'Escape cancels without a write');
    assert.equal(await overlay.locator('[data-remap-point]').count(), 2, 'Escape keeps both endpoints');
    assert.equal(await endpointOut(), extendedOut, 'Escape restores the committed curve');

    await overlay.click({ position: { x: addedBox.width * 0.35, y: addedBox.height * 0.2 }, modifiers: ['Control'] });
    await until(() => edits === 2, 'Ctrl+click adds one point in one edit');
    await until(async () => await overlay.locator('[data-remap-point]').count() === 3, 'the added point is drawn');
    assert.equal(await overlay.locator('[data-remap-point]').count(), 3);
    await until(async () => await overlay.locator('[data-remap-handle]').count() === 2, 'the selected interior point shows both blue handles');
    assert.equal(await overlay.locator('[data-remap-handle]').count(), 2, 'the selected interior point shows both blue handles');
    await page.keyboard.press('Delete');
    await until(
      async () => {
        const count = await overlay.locator('[data-remap-point]').count();
        const film = await stored();
        const points = film.tracks[0].clips[0].timeRemap?.keyframes.length;
        return count === 2 && points === 2;
      },
      `deleting an interior point redraws and persists the curve; edits=${edits}, points=${await overlay.locator('[data-remap-point]').count()}, stored=${(await stored()).tracks[0].clips[0]?.timeRemap?.keyframes.length ?? null}`,
    );
    assert.equal(await overlay.locator('[data-remap-point]').count(), 2);

    const savedFilm = await stored();
    await until(() => edits === 3, 'deleting an interior point creates exactly one edit');
    await page.reload();
    await page.locator('[data-block-kind="video"]').first().waitFor();
    assert.deepEqual((await stored()).tracks[0].clips[0].timeRemap, savedFilm.tracks[0].clips[0].timeRemap, 'reload restores the complete curve');
    const persisted = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    assert.ok(persisted.tracks[0].clips[0].timeRemap, 'the saved document keeps the remap');
    assert.equal(persisted.tracks[0].clips[0].timeRemap.keyframes.at(-1).outTime, savedFilm.tracks[0].clips[0].timeRemap.keyframes.at(-1).outTime);
    assert.equal(persisted.tracks[0].clips[0].timeRemap.clipId, 'first');
    assert.deepEqual(browserErrors, [], 'the remap flow has no browser errors');
    assert.deepEqual(missingPaths, [], 'the remap flow loads every requested module');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
