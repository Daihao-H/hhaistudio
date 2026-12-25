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

test('the clip menu shows time remapping as a speed band: flat at 100%, as wide as the clip, one edit per gesture, and it survives reload', { timeout: 150_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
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
        /* 4 s of source at 1x: 4 s of film, so a speed ramp above 100% has room before the source end */
        { id: 'first', src: 'assets/clip.mp4', at: 0, time: [0, 4] },
        { id: 'second', src: 'assets/clip.mp4', at: 4, time: [2, 4] },
      ] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: 'zh-CN', reducedMotion: 'reduce' });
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

    /* the clip menu, not FX: Show clip curves ▸ Time remapping (by id: a build carries one language) */
    await rightClick(clip);
    await page.locator('#ctxmenu-show-clip-curves').hover();
    await page.locator('#ctxmenu-sub-clip-curve-timeRemap').click();

    const curve = page.locator('[data-clip-curve="timeRemapSpeed"]').first();
    await curve.waitFor({ state: 'attached' });
    const clipBox = await clip.boundingBox();
    const curveBox = await curve.boundingBox();
    const d = await curve.getAttribute('d');
    assert.ok(clipBox && curveBox && d);
    /* the speed band spans the clip: its two ends sit on the clip's edges, not on a diagonal of its own length */
    const xs = d.split(/[ML]/).filter(Boolean).map((pair) => Number(pair.split(',')[0]));
    assert.equal(xs[0], 0, 'the band starts on the clip’s left edge');
    assert.ok(Math.abs(xs.at(-1) - clipBox.width) <= 1, `the band ends on the clip’s right edge (${xs.at(-1)} of ${clipBox.width}px)`);
    assert.ok(curveBox.height <= 2, `a clip with no remap draws one flat line, not a slope (${curveBox.height}px tall)`);
    assert.equal(await page.locator('[data-clip-curve-point]').count(), 0, 'a flat line has no keyframes yet');

    const overlay = page.locator('[data-clip-curve-overlay]').first();
    const overlayBox = await overlay.boundingBox();
    assert.ok(overlayBox);
    assert.ok(Math.abs(overlayBox.width - clipBox.width) <= 1, 'the plot is the clip, edge to edge');
    const lineY = curveBox.y + curveBox.height / 2 - overlayBox.y;

    /* ⌘/Ctrl-click on the line puts the first keyframes there (one edit, the clip's own timeRemap) */
    await page.keyboard.down('Control');
    await page.mouse.click(overlayBox.x + overlayBox.width * 0.35, overlayBox.y + lineY);
    await page.keyboard.up('Control');
    await until(() => edits === 1, 'Ctrl+click writes exactly one edit');
    await until(async () => await page.locator('[data-clip-curve-point]').count() === 3, 'the added keyframe is drawn with the two ends');
    let film = await stored();
    let keys = film.tracks[0].clips[0].timeRemap.keyframes;
    assert.equal(keys.length, 3, 'the clip now stores one curve with three keyframes');
    assert.equal(keys[0].outTime, 0);
    assert.equal(keys[2].outTime, 4, 'the band never changes the clip’s own output length');
    assert.ok(Math.abs(keys[1].outTime - 1.4) < 0.15, `the keyframe sits where it was clicked: ${keys[1].outTime}`);

    /* dragging a keyframe up makes it play faster: previewed while held, one edit on release */
    const middle = page.locator('[data-clip-curve-point="1"]');
    const middleBox = await middle.boundingBox();
    assert.ok(middleBox);
    const srcBefore = keys[1].srcTime;
    await page.mouse.move(middleBox.x + middleBox.width / 2, middleBox.y + middleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(middleBox.x + middleBox.width / 2, middleBox.y + middleBox.height / 2 - 30, { steps: 8 });
    assert.equal(edits, 1, 'a drag in progress does not write');
    await page.mouse.up();
    await until(() => edits === 2, 'release writes exactly one edit');
    film = await stored();
    keys = film.tracks[0].clips[0].timeRemap.keyframes;
    assert.ok(keys[1].srcTime > srcBefore + 0.1, `dragging up ramps the speed up: source ${srcBefore} → ${keys[1].srcTime}`);
    assert.equal(keys[2].outTime, 4, 'the output length is still the clip’s own');

    /* Delete takes an interior keyframe away: one edit, two keyframes left */
    const middleAgain = await middle.boundingBox();
    assert.ok(middleAgain);
    await page.mouse.click(middleAgain.x + middleAgain.width / 2, middleAgain.y + middleAgain.height / 2);
    await page.keyboard.press('Delete');
    await until(() => edits === 3, 'deleting a keyframe writes exactly one edit');
    await until(async () => (await stored()).tracks[0].clips[0].timeRemap.keyframes.length === 2, 'the delete is persisted');
    assert.equal(await page.locator('[data-clip-curve-point]').count(), 2);

    /* the two ends are structural: Delete does nothing, and a drag can change their speed but not their time */
    const last = page.locator('[data-clip-curve-point="1"]');
    const lastBefore = await last.boundingBox();
    assert.ok(lastBefore);
    /* the last point sits on the clip's right edge: press inside it (the hit circle reaches 8px in), not on the edge itself */
    await page.mouse.click(lastBefore.x + lastBefore.width / 2 - 6, lastBefore.y + lastBefore.height / 2);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(250);
    assert.equal(edits, 3, 'the endpoints cannot be deleted');
    assert.equal(await page.locator('[data-clip-curve-point]').count(), 2);
    const lastBox = await last.boundingBox();
    assert.ok(lastBox);
    await page.mouse.move(lastBox.x + lastBox.width / 2 - 6, lastBox.y + lastBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(lastBox.x + lastBox.width / 2 - 60, lastBox.y + lastBox.height / 2 - 20, { steps: 8 });
    await page.mouse.up();
    await until(() => edits === 4, 'a drag on the last endpoint writes its value');
    film = await stored();
    keys = film.tracks[0].clips[0].timeRemap.keyframes;
    assert.equal(keys.length, 2);
    assert.equal(keys[1].outTime, 4, 'an endpoint keeps its time: the clip cannot be lengthened from the band');
    assert.equal(film.tracks[0].clips[1].at, 4, 'and the next clip is never pushed, because the clip did not grow');

    /* reload: the same curve comes back */
    const savedFilm = film;
    await page.reload();
    await page.locator('[data-block-kind="video"]').first().waitFor();
    await until(async () => {
      const again = await stored();
      return JSON.stringify(again.tracks[0].clips[0].timeRemap) === JSON.stringify(savedFilm.tracks[0].clips[0].timeRemap);
    }, 'reload keeps the whole curve');
    const persisted = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    assert.ok(persisted.tracks[0].clips[0].timeRemap, 'the saved document keeps the remap');
    assert.equal(persisted.tracks[0].clips[0].timeRemap.clipId, 'first');
    assert.equal(persisted.tracks[0].clips[0].timeRemap.keyframes.at(-1).outTime, 4);
    assert.deepEqual(browserErrors, [], 'the speed band flow has no browser errors');
    assert.deepEqual(missingPaths, [], 'the speed band flow loads every requested module');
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
