import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { readMotion, writeMotion } from '../src/clip-motion.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

async function movingVideo(root, name = 'moving.mp4', width = 160, height = 120) {
  const frames = join(root, `${name}-frames`);
  await mkdir(frames);
  for (let frame = 0; frame < 12; frame++) {
    const pixels = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const left = 20 + frame * 3;
      const top = 30 + frame * 2;
      pixels[y * width + x] = x >= left && x < left + 24 && y >= top && y < top + 24
        ? (((x - left) + (y - top)) % 2 ? 225 : 35)
        : 90 + ((x * 7 + y * 11) % 17);
    }
    await writeFile(join(frames, `frame-${String(frame).padStart(3, '0')}.pgm`), Buffer.concat([
      Buffer.from(`P5\n${width} ${height}\n255\n`), pixels,
    ]));
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '10', '-i', join(frames, 'frame-%03d.pgm'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, name)]);
}

test('Studio tracks a real video into motion keys, preserves other motion, stabilizes and undoes', {
  timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-tracking-ui-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Tracking');
    await mkdir(root, { recursive: true });
    await movingVideo(root);
    await movingVideo(root, 'tiny.mp4', 100, 74);
    const motion = writeMotion({ id: 'shot', style: 'object-fit: fill' }, {
      scale: [{ t: 0, v: 1 }, { t: 1, v: 1.1 }],
      rotate: [{ t: 0, v: 4 }],
      opacity: [{ t: 0, v: 0.8 }],
    });
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 800, h: 450 },
      tracks: [{ clips: [
        { id: 'shot', src: 'moving.mp4', time: [0, 1.1], box: { x: 100, y: 50, w: 400, h: 360 }, style: motion.style },
        { id: 'spare', src: 'moving.mp4', at: 2, time: [0, 1.1], box: { x: 100, y: 50, w: 400, h: 360 }, style: 'object-fit: fill' },
        { id: 'tiny', src: 'tiny.mp4', at: 4, time: [0, 1.1], box: { x: 100, y: 50, w: 400, h: 360 }, style: 'object-fit: fill' },
      ] }],
      keyframes: Object.fromEntries(Object.entries(motion.keyframes).filter(([, body]) => body !== null)),
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.project.timelineH', '460');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 150; i++) {
        if (await check()) return;
        await page.waitForTimeout(100);
      }
      assert.fail(what);
    };
    const clipOf = async (id = 'shot') => readFilmFile(await readFile(join(root, 'film.html'), 'utf8'))
      .doc.tracks.flatMap((track) => track.clips).find((item) => item.id === id);
    const motionOf = async (id = 'shot') => {
      const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
      return readMotion(await clipOf(id), doc.keyframes);
    };
    const block = page.locator('[data-block-title="moving.mp4"]').first();
    await block.waitFor({ state: 'visible' });
    const trackedClipId = await block.getAttribute('data-block-clip-id');
    const spareClipId = await page.locator('[data-block-title="moving.mp4"]').nth(1).getAttribute('data-block-clip-id');
    assert.ok(trackedClipId && spareClipId);
    const trackedBlock = page.locator(`[data-block-clip-id="${trackedClipId}"]`);
    const spareBlock = page.locator(`[data-block-clip-id="${spareClipId}"]`);
    await block.click();
    await page.getByLabel('属性分类').getByRole('tab', { name: '动画', exact: true }).click();
    const frame = page.locator('[data-tracking-frame]');
    await frame.waitFor({ state: 'visible' });
    await frame.scrollIntoViewIfNeeded();
    const box = await frame.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width * 20 / 160, box.y + box.height * 30 / 120);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 44 / 160, box.y + box.height * 54 / 120, { steps: 5 });
    await page.mouse.up();
    assert.deepEqual(await page.locator('[data-tracking-roi]').evaluate((el) => ({
      x: parseFloat(el.style.left) / 100,
      y: parseFloat(el.style.top) / 100,
      w: parseFloat(el.style.width) / 100,
      h: parseFloat(el.style.height) / 100,
    })), { x: 0.125, y: 0.25, w: 0.15, h: 0.2 });
    assert.equal(await frame.getAttribute('role'), 'group');
    assert.equal(await frame.getAttribute('aria-label'), '跟踪特征');
    await frame.focus();
    await frame.press('ArrowRight');
    assert.equal(parseFloat(await page.locator('[data-tracking-roi]').evaluate((el) => el.style.left)), 13.5);
    await frame.press('ArrowLeft');
    assert.equal(parseFloat(await page.locator('[data-tracking-roi]').evaluate((el) => el.style.left)), 12.5);
    await page.locator('[data-tracking-start]').click();
    await until(async () => await page.locator('[data-tracking-cancel]').isVisible() || await page.getByRole('alert').isVisible(), 'tracking starts or reports an error');
    const startError = await page.getByRole('alert').allTextContents();
    assert.deepEqual(startError, [], `tracking failed before analysis: ${startError.join('; ')}`);
    const progress = page.getByRole('progressbar', { name: '分析中', exact: true });
    await progress.waitFor({ state: 'visible' });
    assert.equal(await progress.getAttribute('aria-valuemin'), '0');
    assert.equal(await progress.getAttribute('aria-valuemax'), '100');
    await page.locator('[data-tracking-cancel]').waitFor({ state: 'visible' });
    await page.locator('[data-tracking-cancel]').click();
    await page.locator('[data-tracking-start]').waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    assert.equal((await motionOf()).translate, undefined, 'cancelling writes no tracking keys');

    await page.locator('[data-tracking-start]').click();
    await until(async () => ((await motionOf()).translate?.length ?? 0) > 2, 'tracking writes translate keyframes');
    const tracked = await motionOf();
    assert.ok(tracked.translate.at(-1).v[0] > 12000 && tracked.translate.at(-1).v[0] < 13500, JSON.stringify(tracked.translate?.at(-1)));
    assert.ok(tracked.translate.at(-1).v[1] > 8000 && tracked.translate.at(-1).v[1] < 9500, JSON.stringify(tracked.translate?.at(-1)));
    const radians = 4 * Math.PI / 180;
    const sourceX = 30 * 400 * 1.1;
    const sourceY = 20 * 360 * 1.1;
    const expectedX = Math.cos(radians) * sourceX - Math.sin(radians) * sourceY;
    const expectedY = Math.sin(radians) * sourceX + Math.cos(radians) * sourceY;
    assert.ok(Math.abs(tracked.translate.at(-1).v[0] - expectedX) < 1, `the final scale and rotation apply: ${JSON.stringify(tracked.translate.at(-1))}`);
    assert.ok(Math.abs(tracked.translate.at(-1).v[1] - expectedY) < 1, `the final scale and rotation apply: ${JSON.stringify(tracked.translate.at(-1))}`);
    assert.equal(tracked.scale?.length, 2);
    assert.equal(tracked.rotate?.[0]?.v, 4);
    assert.equal(tracked.opacity?.[0]?.v, 0.8);

    const x = frame.locator('xpath=..').getByRole('textbox', { name: 'X', exact: true });
    await x.fill('42');
    await x.press('Enter');
    await until(async () => (await motionOf()).translate?.[0]?.v[0] === 42, 'manual correction is written');
    await page.locator('[data-tracking-stabilize]').click();
    await until(async () => ((await motionOf()).translate?.at(-1)?.v[0] ?? 0) < -60, 'stabilization writes inverse translation');
    assert.equal((await motionOf()).scale?.length, 2);

    await page.keyboard.press('Control+z');
    await until(async () => ((await motionOf()).translate?.length ?? 0) > 2 && (await motionOf()).translate?.[0]?.v[0] === 42, 'undo restores the tracked path');
    const time = frame.locator('xpath=..').getByRole('textbox', { name: '时间', exact: true });
    await time.fill('0.95');
    await time.press('Enter');
    await until(async () => (await motionOf()).translate?.some((key) => key.t === 0.95), 'a key can be retimed');
    await x.fill('43');
    await x.press('Enter');
    await until(async () => (await motionOf()).translate?.find((key) => key.t === 0.95)?.v[0] === 43, 'selection follows the retimed key');
    assert.notEqual((await motionOf()).translate?.find((key) => key.t === 0.2)?.v[0], 43);
    await page.getByRole('button', { name: '清除平移跟踪', exact: true }).click();
    await until(async () => (await motionOf()).translate === undefined, 'clear removes translation');
    assert.equal((await motionOf()).scale?.length, 2);
    assert.equal((await motionOf()).rotate?.[0]?.v, 4);

    let releaseResponse;
    const responseGate = new Promise((resolve) => { releaseResponse = resolve; });
    let heldResponse;
    await page.route('**/api/track', async (route) => {
      const response = await route.fetch();
      heldResponse = { route, response };
      await responseGate;
      await route.fulfill({ response });
    });
    await page.locator('[data-tracking-start]').click();
    await until(() => Boolean(heldResponse), 'the tracking response is held');
    const trim = await block.locator('[data-trim="end"]').boundingBox();
    assert.ok(trim);
    await page.mouse.move(trim.x + trim.width / 2, trim.y + trim.height / 2);
    await page.mouse.down();
    await page.mouse.move(trim.x + trim.width / 2 - 30, trim.y + trim.height / 2, { steps: 5 });
    await page.mouse.up();
    await until(async () => (await clipOf()).time?.[1] < 1.1, 'the clip is trimmed during analysis');
    releaseResponse();
    await until(
      async () => (await page.getByRole('alert').allTextContents()).some((text) => text.includes('分析期间片段的时间或位置已改变')),
      'a stale tracking result is rejected',
    );
    assert.equal((await motionOf()).translate, undefined, 'a stale result writes no translation');

    await page.unroute('**/api/track');
    let releaseReorderedResponse;
    const reorderedGate = new Promise((resolve) => { releaseReorderedResponse = resolve; });
    let reorderedResponse;
    await page.route('**/api/track', async (route) => {
      const response = await route.fetch();
      reorderedResponse = { route, response };
      await reorderedGate;
      await route.fulfill({ response });
    });
    await page.locator('[data-tracking-start]').click();
    await until(() => Boolean(reorderedResponse), 'the reordered tracking response is held');
    const trackedLoc = await trackedBlock.getAttribute('data-block-loc');
    await trackedBlock.scrollIntoViewIfNeeded();
    const shotBox = await trackedBlock.boundingBox();
    const spareBox = await spareBlock.boundingBox();
    assert.ok(shotBox && spareBox);
    await page.mouse.move(shotBox.x + shotBox.width / 2, shotBox.y + shotBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(spareBox.x + spareBox.width + 24, spareBox.y + spareBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await until(async () => {
      const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
      return doc.tracks[0]?.clips[0]?.id === 'spare' && doc.tracks[0]?.clips[1]?.id === 'shot';
    }, 'the tracked clip moves behind the spare clip');
    await until(
      async () => {
        const loc = await trackedBlock.getAttribute('data-block-loc');
        return loc !== null && loc !== trackedLoc;
      },
      'the timeline receives a new location for the tracked clip',
    );
    releaseReorderedResponse();
    await until(async () => (
      ((await motionOf('shot')).translate?.length ?? 0) > 2
      || ((await motionOf('spare')).translate?.length ?? 0) > 2
      || (await page.getByRole('alert').allTextContents()).length > 0
    ), 'a tracking result or error is reported after a reorder');
    assert.deepEqual(await page.getByRole('alert').allTextContents(), [], 'the reordered tracking result is not refused');
    assert.ok(((await motionOf('shot')).translate?.length ?? 0) > 2,
      `the original clip receives translation: ${JSON.stringify({ shot: await motionOf('shot'), spare: await motionOf('spare') })}`);
    assert.equal((await motionOf('spare')).translate, undefined, 'the clip now at the old location receives no translation');

    const tinyBlock = page.locator('[data-block-title="tiny.mp4"]').first();
    await tinyBlock.scrollIntoViewIfNeeded();
    await tinyBlock.click();
    await page.getByLabel('属性分类').getByRole('tab', { name: '动画', exact: true }).click();
    await until(async () => (await frame.locator('img').getAttribute('src'))?.includes('tiny.mp4'), 'the tiny clip owns the tracking panel');
    await frame.scrollIntoViewIfNeeded();
    const tinyBox = await frame.boundingBox();
    assert.ok(tinyBox);
    let tinyTrackRequests = 0;
    const countTinyTrack = (request) => {
      if (new URL(request.url()).pathname.endsWith('/api/track')) tinyTrackRequests += 1;
    };
    page.on('request', countTinyTrack);
    await page.mouse.move(tinyBox.x + 1, tinyBox.y + 1);
    await page.mouse.down();
    await page.mouse.move(tinyBox.x + tinyBox.width * 0.025, tinyBox.y + tinyBox.height * 0.05, { steps: 3 });
    await page.mouse.up();
    const tinyStart = page.locator('[data-tracking-start]');
    await until(async () => await tinyStart.count() === 1,
      `tiny tracking controls remain mounted; frames=${await page.locator('[data-tracking-frame]').count()}; alerts=${JSON.stringify(await page.getByRole('alert').allTextContents())}`);
    assert.equal(await tinyStart.isEnabled(), true, 'the enlarged thumbnail initially accepts the box');
    await tinyStart.click();
    await until(async () => (await page.getByRole('alert').allTextContents()).length > 0, 'a sub-four-pixel source feature is rejected');
    assert.match((await page.getByRole('alert').allTextContents()).join(' '), /特征框至少覆盖原片中的 4×4 像素/);
    assert.equal(await tinyStart.isEnabled(), false, 'the source dimensions also disable a repeated attempt');
    assert.equal(tinyTrackRequests, 0, 'the original source dimensions reject the ROI before analysis starts');
    page.off('request', countTinyTrack);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) value === undefined ? delete process.env[name] : process.env[name] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
