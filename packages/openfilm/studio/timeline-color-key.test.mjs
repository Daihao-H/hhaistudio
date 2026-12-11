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
import './ui/src/lib/effects/index.ts';
import { fxCssForFilm } from './ui/src/lib/effects/export-css.ts';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const pixel = (rgb, x, y, width) => [...rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
const near = (rgb, want, by = 18) => rgb.every((value, i) => Math.abs(value - want[i]) <= by);
const pngSize = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
const pngPixels = (png) => execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
], { input: png });
const filePixels = (file) => execFileSync('ffmpeg', [
  '-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
]);

test('color key edits in Studio and the real preview matches a poster export at parameter boundaries', {
  timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-color-key-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    let root = join(process.env.OPENFILM_LIBRARY, 'Color key');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'blue.html'), `<!doctype html><body style="margin:0;width:200px;height:120px;background:#00f"><script>window.film={duration:1,frame(){}}</script></body>`);
    await writeFile(join(root, 'green.html'), `<!doctype html><body style="margin:0;width:200px;height:120px;background:transparent">
<div style="position:absolute;left:0;width:50px;height:120px;background:#0f0"></div>
<div style="position:absolute;left:50px;width:50px;height:120px;background:#00a600"></div>
<div style="position:absolute;left:100px;width:50px;height:120px;background:#008c00"></div>
<div style="position:absolute;left:150px;width:20px;height:120px;background:#004c00"></div>
<div style="position:absolute;left:170px;width:20px;height:120px;background:#f00"></div>
<div style="position:absolute;left:190px;width:10px;height:120px;background:rgba(255,0,0,.5)"></div>
<script>window.film={duration:1,frame(){}}</script></body>`);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 200, h: 120 },
      tracks: [
        { clips: [{ id: 'green', src: 'green.html' }] },
        { clips: [{ id: 'blue', src: 'blue.html' }] },
      ],
    }));
    const plain = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    const plainGreen = plain.tracks.flatMap((track) => track.clips).find((item) => item.id === 'green');
    assert.equal(Object.hasOwn(plainGreen, 'fx'), false);
    assert.deepEqual(fxCssForFilm(plain), []);

    let project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.project.timelineH', '460');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 100; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8'))
      .doc.tracks.flatMap((track) => track.clips).find((item) => item.id === 'green');
    const setParam = async (card, label, value, key) => {
      const field = card.getByRole('textbox', { name: label, exact: true });
      const fallback = { tolerance: 40, softness: 10, spill: 50 }[key];
      await field.fill(String(value));
      await field.press('Enter');
      for (let i = 0; i < 100; i += 1) {
        if (((await clipOf()).fx.effects[0]?.params[key] ?? fallback) === value) return;
        await page.waitForTimeout(100);
      }
      assert.fail(`${key} is written; field=${JSON.stringify(await field.inputValue())}; params=${JSON.stringify((await clipOf()).fx?.effects?.[0]?.params)}`);
    };
    const block = page.locator('[data-block-id][data-block-title="green"]');
    try {
      await block.waitFor({ state: 'visible' });
    } catch (error) {
      assert.fail(`green timeline block is missing; blocks=${JSON.stringify(await page.locator('[data-block-id][data-block-title]').evaluateAll((els) => els.map((el) => el.getAttribute('data-block-title'))))}; alerts=${JSON.stringify(await page.getByRole('alert').allTextContents())}`);
    }
    await block.click();
    await until(async () => await page.getByRole('tab').count() > 0, 'inspector categories render');
    const tabs = await page.getByRole('tab').allTextContents();
    assert.ok(tabs.includes('效果'), `inspector tabs: ${JSON.stringify(tabs)}`);
    await page.getByLabel('属性分类').getByRole('tab', { name: '效果', exact: true }).click();
    await page.locator('[data-fx-catalog-trigger]').click();
    const catalog = page.locator('[data-fx-catalog]');
    await catalog.waitFor({ state: 'visible' });
    assert.equal(await catalog.locator('[data-fx-cat-group="keying"]').count(), 1);
    await catalog.locator('[data-fx-cat-card="keying.color"]').press('Enter');
    const card = page.locator('[data-fx-card]').filter({ has: page.getByRole('button', { name: '色键', exact: true }) });
    await card.waitFor({ state: 'visible' });
    await until(async () => (await clipOf()).fx?.effects[0]?.effectId === 'keying.color', 'color key is added');
    await until(async () => await card.getByRole('textbox').count() === 4, 'four color key parameters expand');
    assert.equal(await card.locator('[data-fx-keyframe]').count(), 0, 'SVG filter parameters expose no non-interpolable keyframes');
    for (const [label, min, max] of [['容差', 0, 100], ['柔边', 0, 100], ['溢色抑制', 0, 100]]) {
      const slider = card.getByRole('slider', { name: label, exact: true });
      assert.equal(await slider.getAttribute('min'), String(min));
      assert.equal(await slider.getAttribute('max'), String(max));
      assert.equal(await slider.getAttribute('step'), '1');
    }
    for (const [label, key, value] of [
      ['容差', 'tolerance', 0], ['柔边', 'softness', 0], ['溢色抑制', 'spill', 0],
      ['容差', 'tolerance', 100], ['柔边', 'softness', 100], ['溢色抑制', 'spill', 100],
      ['容差', 'tolerance', 0], ['柔边', 'softness', 0], ['溢色抑制', 'spill', 0],
    ]) await setParam(card, label, value, key);

    const keyColor = card.getByRole('textbox', { name: '键色', exact: true });
    await keyColor.fill('not-a-color');
    await keyColor.press('Enter');
    await until(async () => await keyColor.inputValue() === '00FF00', 'invalid color is rejected');
    assert.equal((await clipOf()).fx.effects[0].params.keyColor, undefined);

    const films = page.locator('iframe[title="film"]');
    let film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').last();
    let filmElement = page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').last();
    const green = film.locator('#green');
    await green.waitFor({ state: 'visible' });
    await until(async () => {
      const css = await green.evaluate((el) => getComputedStyle(el).filter);
      return css.includes('openfilm-fx-color-key') && decodeURIComponent(css).includes("operator='in'");
    }, `preview applies the key filter: ${JSON.stringify({
      frames: await films.evaluateAll((els) => els.map((el) => ({ loading: el.hasAttribute('data-loading'), leaving: el.hasAttribute('data-leaving') }))),
      clip: await green.evaluate((el) => {
        const css = getComputedStyle(el).filter;
        return { visibility: getComputedStyle(el).visibility, hasComposite: decodeURIComponent(css).includes("operator='in'"), filter: css.slice(0, 100) };
      }),
      params: (await clipOf()).fx.effects[0]?.params,
    })}`);
    const queueOverHttp = async (jobs) => {
      const headers = { 'content-type': 'application/json', 'x-studio-key': studio.key };
      const response = await fetch(`${studio.origin}/api/projects/${encodeURIComponent(project.id)}/exports`, { method: 'POST', headers, body: JSON.stringify({ jobs }) });
      const body = await response.json();
      assert.equal(response.ok, true, body.error);
      const done = [];
      for (const started of body.exports) {
        for (let i = 0; i < 600; i += 1) {
          const listed = await fetch(`${studio.origin}/api/projects/${encodeURIComponent(project.id)}/exports`, { cache: 'no-store', headers });
          const job = (await listed.json()).exports.find((item) => item.id === started.id);
          if (['done', 'failed', 'cancelled'].includes(job.status)) { done.push(job); break; }
          await page.waitForTimeout(50);
        }
      }
      assert.ok(done.every((job) => job.status === 'done'), JSON.stringify(done.map(({ status, error, log }) => ({ status, error, log }))));
      return done;
    };
    const capturePreview = async () => {
      const stage = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.stage;
      await until(async () => await film.locator('body').evaluate((el, size) =>
        el.style.width === `${size.w}px` && el.style.height === `${size.h}px`,
      { w: stage.w, h: stage.h }).catch(() => false), 'the preview stage reaches its document size');
      const stageOverlay = page.locator('[data-film-select]');
      const overlayVisibility = await stageOverlay.evaluate((el) => el.style.visibility);
      await stageOverlay.evaluate((el) => { el.style.visibility = 'hidden'; });
      /* The viewer's guides (components/StageGuides) are chrome over the picture, not the film: they are marked
         `data-capture-hide` for the desktop shell's own screenshot (apps/desktop/shell/bridge.ts), and this picture is
         taken the same way. A frame read for its pixels carries none of the editor's lines, exactly as it carries no
         selection box. */
      const guides = page.locator('[data-stage-guides]');
      const guidesDisplay = await guides.evaluateAll((els) => els.map((el) => el.style.display));
      await guides.evaluateAll((els) => els.forEach((el) => { el.style.display = 'none'; }));
      /* Pin the shown preview's own iframe: a reload may already have its next frame in the DOM, and the transform
         to undo belongs to the frame whose body we screenshot, not to whichever iframe comes last. */
      const token = `color-key-${Date.now()}`;
      await filmElement.evaluate((el, token) => el.setAttribute('data-color-key-capture', token), token);
      const shotElement = page.locator(`iframe[data-color-key-capture="${token}"]`);
      const shot = page.frameLocator(`iframe[data-color-key-capture="${token}"]`);
      const frameStyle = await shotElement.evaluate((el) => ({ transform: el.style.transform, borderRadius: el.style.borderRadius }));
      await shotElement.evaluate((el) => {
        el.style.setProperty('transform', 'none', 'important');
        el.style.setProperty('border-radius', '0', 'important');
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const png = await shot.locator('body').screenshot();
      /* A reload during the shot may already have put a new frame in the DOM with no token of ours on it; the frame we
         photographed is gone, and the new one is clean, so there is nothing to put back. */
      if (await shotElement.count()) {
        await shotElement.evaluate((el, style) => {
          el.style.removeProperty('transform');
          el.style.removeProperty('border-radius');
          if (style.transform) el.style.transform = style.transform;
          if (style.borderRadius) el.style.borderRadius = style.borderRadius;
          el.removeAttribute('data-color-key-capture');
        }, frameStyle);
      } else {
        console.log('the preview reloaded while the picture was taken: its old frame is gone, so nothing is restored');
      }
      await stageOverlay.evaluate((el, visibility) => { el.style.visibility = visibility; }, overlayVisibility);
      await guides.evaluateAll((els, before) => els.forEach((el, i) => { el.style.display = before[i] ?? ''; }), guidesDisplay);
      const { width, height } = pngSize(png);
      return { png, pixels: pngPixels(png), width, height };
    };
    const assertPosterMatches = async (preview, name) => {
      const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
      const ask = { kind: 'poster', format: 'png', at: 0.5, shortEdge: 120, name, fxCss: fxCssForFilm(doc) };
      const [done] = await queueOverHttp([ask]);
      const exported = filePixels(done.outputs[0]);
      const exportedSize = pngSize(await readFile(done.outputs[0]));
      assert.equal(exported.length, preview.pixels.length,
        `preview ${preview.width}x${preview.height}, export ${exportedSize.width}x${exportedSize.height}`);
      let maxDifference = 0;
      for (let i = 0; i < exported.length; i += 1) maxDifference = Math.max(maxDifference, Math.abs(exported[i] - preview.pixels[i]));
      assert.ok(maxDifference <= 1, `${name}: preview and poster differ by ${maxDifference} in an 8-bit channel`);
    };
    const sample = (preview, x) => pixel(preview.pixels, Math.round(preview.width * x), Math.round(preview.height * 0.5), preview.width);
    const assertExportCenterVideo = async (preview) => {
      await page.getByRole('button', { name: '导出', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '导出', exact: true });
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByRole('button', { name: /^视频文件/ }).click();
      await dialog.getByRole('button', { name: /^480p/ }).click();
      const posted = page.waitForResponse((response) => response.request().method() === 'POST'
        && new URL(response.url()).pathname === `/api/projects/${encodeURIComponent(project.id)}/exports`);
      await dialog.getByRole('button', { name: '导出', exact: true }).click();
      const response = await posted;
      assert.equal(response.status(), 200);
      const request = response.request().postDataJSON();
      assert.equal(request.jobs.length, 1);
      assert.equal(request.jobs[0].kind, 'video');
      const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
      assert.deepEqual(request.jobs[0].fxCss, fxCssForFilm(doc), 'ExportCenter sends the preview composer patches');
      const jobId = (await response.json()).exports[0].id;
      let job;
      for (let i = 0; i < 600; i += 1) {
        const listed = await fetch(`${studio.origin}/api/projects/${encodeURIComponent(project.id)}/exports`, { headers: { 'x-studio-key': studio.key }, cache: 'no-store' });
        job = (await listed.json()).exports.find((item) => item.id === jobId);
        if (['done', 'failed', 'cancelled'].includes(job.status)) break;
        await page.waitForTimeout(50);
      }
      assert.equal(job.status, 'done', job.error);
      const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'json', job.outputs[0]], { encoding: 'utf8' })).streams[0];
      assert.equal(meta.width, 800);
      assert.equal(meta.height, 480);
      assert.equal(Number(meta.nb_frames), 30);
      const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', job.outputs[0], '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });
      assert.equal(rgb.length, 30 * 800 * 480 * 3);
      for (let frame = 0; frame < 30; frame += 1) {
        const pixels = rgb.subarray(frame * 800 * 480 * 3);
        for (const x of [0.125, 0.375, 0.625, 0.775, 0.875, 0.975]) {
          assert.ok(near(pixel(pixels, Math.round(800 * x), 240, 800), sample(preview, x)),
            `frame ${frame}: ExportCenter video matches preview at ${x}`);
        }
      }
      await dialog.waitFor({ state: 'hidden' });
    };

    const hard = await capturePreview();
    assert.deepEqual(sample(hard, 0.125), [0, 0, 255], 'the exact green key reveals blue');
    assert.deepEqual(sample(hard, 0.375), [0, 166, 0], 'zero tolerance keeps a nearby green opaque');
    assert.deepEqual(sample(hard, 0.625), [0, 140, 0], 'zero softness keeps the edge source opaque');
    assert.deepEqual(sample(hard, 0.775), [0, 76, 0], 'a darker green remains opaque');
    assert.deepEqual(sample(hard, 0.875), [255, 0, 0], 'opaque red foreground remains opaque');
    assert.deepEqual(sample(hard, 0.975), [128, 0, 127], 'a semi-transparent foreground keeps its source alpha over blue');
    await assertPosterMatches(hard, 'Color key hard');

    const keySwatchButton = card.getByRole('button', { name: '键色', exact: true });
    await keySwatchButton.click();
    const picker = page.locator('[data-color-picker]');
    await picker.waitFor({ state: 'visible' });
    const saturation = picker.locator('div.cursor-crosshair');
    const saturationBox = await saturation.boundingBox();
    assert.ok(saturationBox);
    await page.mouse.move(saturationBox.x + saturationBox.width * 0.75, saturationBox.y + saturationBox.height * 0.75);
    await page.mouse.down();
    await page.mouse.move(saturationBox.x + saturationBox.width * 0.5, saturationBox.y + saturationBox.height * 0.5, { steps: 4 });
    await page.mouse.up();
    const picked = await picker.getByRole('textbox', { name: '键色 hex', exact: true }).inputValue();
    const pickedColor = `#${picked.toLowerCase()}`;
    await until(async () => (await clipOf()).fx.effects[0]?.params.keyColor === pickedColor,
      `a picker drag commits once; picked=${pickedColor}; params=${JSON.stringify((await clipOf()).fx?.effects?.[0]?.params)}`);
    await picker.getByRole('button', { name: '关闭', exact: true }).click();
    await keyColor.fill('00FF00');
    await keyColor.press('Enter');
    await until(async () => (await clipOf()).fx.effects[0]?.params.keyColor === undefined, 'the key color returns to its default green');

    for (const [label, key, value] of [
      ['容差', 'tolerance', 40], ['柔边', 'softness', 10], ['溢色抑制', 'spill', 50],
    ]) await setParam(card, label, value, key);
    const soft = await capturePreview();
    assert.deepEqual(sample(soft, 0.125), [0, 0, 255], 'the exact key remains transparent');
    assert.deepEqual(sample(soft, 0.375), [0, 0, 255], 'tolerance removes the nearby green');
    assert.deepEqual(sample(soft, 0.625), [0, 36, 125], 'softness leaves a half-transparent, spill-suppressed edge over blue');
    assert.deepEqual(sample(soft, 0.775), [0, 38, 0], 'spill suppression only reduces the key component');
    assert.deepEqual(sample(soft, 0.875), [255, 0, 0], 'spill suppression leaves opaque red unchanged');
    assert.deepEqual(sample(soft, 0.975), [128, 0, 127], 'the semi-transparent source alpha survives the nonzero settings');
    await assertPosterMatches(soft, 'Color key soft');

    assert.equal(await page.evaluate(() => CSS.supports('color', 'gray(50%)')), false,
      'the production Chromium rejects CSS Color 4 gray()');
    for (const value of ['rgb(255 0 0)', 'hsl(120 100% 50%)', 'hwb(120 0% 0%)', 'color(srgb 1 0 0)']) {
      assert.equal(await page.evaluate((color) => CSS.supports('color', color), value), true,
        `the production Chromium accepts ${value}`);
    }
    await keyColor.fill('hsl(120 100% 50%)');
    await keyColor.press('Enter');
    await until(async () => (await clipOf()).fx.effects[0]?.params.keyColor === 'hsl(120 100% 50%)', 'CSS Color 4 key color is written');
    await until(async () => decodeURIComponent(await green.evaluate((el) => getComputedStyle(el).filter)).includes("data-key-color='#00ff00'"),
      'CSS Color 4 key color produces the same filter');
    const keySwatch = keySwatchButton.locator('span');
    await until(async () => (await keySwatch.evaluate((el) => getComputedStyle(el).backgroundImage)).includes('linear-gradient'),
      'a valid CSS color paints its swatch instead of the checkerboard');
    const hsl = await capturePreview();
    assert.deepEqual(hsl.pixels, soft.pixels, 'hsl and hex spell the same green key');
    await assertPosterMatches(hsl, 'Color key hsl');

    await keyColor.fill('color(display-p3 1 0 0)');
    await keyColor.press('Enter');
    await until(async () => await keyColor.inputValue() === 'hsl(120 100% 50%)', 'an unsupported CSS gamut is rejected');
    assert.equal((await clipOf()).fx.effects[0].params.keyColor, 'hsl(120 100% 50%)');

    await assertExportCenterVideo(soft);
    await block.click();
    await until(async () => await page.getByRole('tab').count() > 0, 'inspector categories render after export');
    await page.getByLabel('属性分类').getByRole('tab', { name: '效果', exact: true }).click();
    const exportedCard = page.locator('[data-fx-card]').filter({ has: page.getByRole('button', { name: '色键', exact: true }) });
    await exportedCard.waitFor({ state: 'visible' });
    await exportedCard.getByRole('button', { name: '色键', exact: true }).click();
    await until(async () => await exportedCard.getByRole('textbox').count() === 4, 'color key expands after export');
    await exportedCard.getByRole('button', { name: '关闭', exact: true }).click();
    await until(async () => (await clipOf()).fx.effects[0].enabled === false, 'effect is disabled');
    await until(async () => green.evaluate((el) => getComputedStyle(el).filter === 'none'), 'disabled effect paints no filter');
    assert.equal(await keyColor.isDisabled(), true, 'a disabled effect disables its color text field');
    assert.equal(await keySwatchButton.isDisabled(), true, 'a disabled effect cannot open its color picker');
    assert.deepEqual(fxCssForFilm(readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc), []);

    root = join(process.env.OPENFILM_LIBRARY, 'Black key');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'white.html'), `<!doctype html><body style="margin:0;width:200px;height:120px;background:#fff"><script>window.film={duration:1,frame(){}}</script></body>`);
    await writeFile(join(root, 'black.html'), `<!doctype html><body style="margin:0;width:200px;height:120px;background:transparent">
<div style="position:absolute;left:0;width:50px;height:120px;background:#000"></div>
<div style="position:absolute;left:50px;width:50px;height:120px;background:rgba(26,26,26,.5)"></div>
<div style="position:absolute;left:100px;width:50px;height:120px;background:#4d4d4d"></div>
<div style="position:absolute;left:150px;width:50px;height:120px;background:#f00"></div>
<script>window.film={duration:1,frame(){}}</script></body>`);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 200, h: 120 },
      tracks: [
        { clips: [{
          id: 'black', src: 'black.html',
          fx: { effects: [{ id: 'bk', effectId: 'keying.color', enabled: true, params: { keyColor: '#000000', tolerance: 20, softness: 10, spill: 0 } }] },
        }] },
        { clips: [{ id: 'white', src: 'white.html' }] },
      ],
    }));
    project = await openProject(root);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const blackBlock = page.locator('[data-block-id][data-block-title="black"]');
    await blackBlock.waitFor({ state: 'visible' });
    await blackBlock.click();
    let blackFrameIndex = -1;
    await until(async () => {
      blackFrameIndex = -1;
      const count = await films.count();
      for (let i = 0; i < count; i += 1) {
        const candidate = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').nth(i);
        if (await candidate.locator('#black').count()) { blackFrameIndex = i; break; }
      }
      return blackFrameIndex >= 0;
    }, 'the preview iframe contains the black clip');
    await films.nth(blackFrameIndex).evaluate((el) => el.setAttribute('data-color-key-frame', ''));
    film = page.frameLocator('iframe[title="film"][data-color-key-frame]');
    filmElement = page.locator('iframe[title="film"][data-color-key-frame]');
    const black = film.locator('#black');
    await black.waitFor({ state: 'visible' });
    await until(async () => decodeURIComponent(await black.evaluate((el) => getComputedStyle(el).filter)).includes("data-key-color='#000000'"),
      'the black key filter is applied');
    const dark = await capturePreview();
    assert.deepEqual(sample(dark, 0.125), [255, 255, 255], 'an exact black key reveals white');
    assert.deepEqual(sample(dark, 0.375), [255, 255, 255], 'a dark semi-transparent detail below the luminance threshold is removed');
    assert.deepEqual(sample(dark, 0.625), [77, 77, 77], 'a lighter gray remains opaque');
    assert.deepEqual(sample(dark, 0.875), [255, 223, 223], 'red keeps its Rec.709 luminance edge over white');
    await assertPosterMatches(dark, 'Black key');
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
