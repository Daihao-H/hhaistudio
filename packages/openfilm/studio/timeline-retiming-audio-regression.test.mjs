import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* the picture is 25 fps and the timeline snaps to frames: half a second is 12.5 frames, so 0.48 or 0.52 is the drop */
const halfFrame = 0.5 / 25 + 1e-6;

test('Studio preserves a 2x clip when enabling remapping and applies an audio overlap crossfade after dragging', {
  timeout: 120_000,
  skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-retiming-audio-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Retiming audio');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', join(root, 'assets', 'a.wav')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', join(root, 'assets', 'b.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'fast', src: 'assets/clip.mp4', time: [0, 4], speed: 2 }] },
        { clips: [
          { id: 'a', src: 'assets/a.wav', at: 0, time: [0, 2] },
          { id: 'b', src: 'assets/b.wav', at: 2, time: [0, 2] },
        ] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.project.timelineH', '420');
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message.replaceAll(studio.key, '[redacted]')));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text().replaceAll(studio.key, '[redacted]')); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 200) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const stored = async () => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}?key=${studio.key}`)).json()).doc;
    const clips = async () => (await stored()).tracks.flatMap((track) => track.clips);
    const fast = page.locator('[data-block-kind="video"]').first();
    try {
      await fast.waitFor({ state: 'visible', timeout: 10_000 });
    } catch {
      assert.fail(`fast timeline block is missing; blocks=${JSON.stringify(await page.locator('[data-block-id][data-block-title]').evaluateAll((els) => els.map((el) => [el.getAttribute('data-block-id'), el.getAttribute('data-block-title')])))}; stored=${JSON.stringify((await stored()).tracks.map((track) => track.clips.map((clip) => [clip.id, clip.src, clip.speed])))}; errors=${JSON.stringify(errors)}; alerts=${JSON.stringify(await page.getByRole('alert').allTextContents())}`);
    }
    const openingFrame = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').last().locator('body');
    await until(async () => (await openingFrame.evaluate(() => window.__filmSpans?.().some((span) => span.id === 'fast'))) === true, 'the preview reports the fast clip');
    const openingSpan = (await openingFrame.evaluate(() => window.__filmSpans())).find((span) => span.id === 'fast');
    assert.equal(openingSpan.end, 2, 'the preview must honor scalar speed before remapping');
    const openingBlock = await fast.evaluate((el) => ({ width: el.getBoundingClientRect().width, text: el.textContent }));
    const audioWidth = await page.locator('[data-block-id^="a#"]').evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(Math.abs(openingBlock.width - audioWidth) < 2, `the timeline must also draw the 2x clip at two seconds; block=${JSON.stringify(openingBlock)}; audioWidth=${audioWidth}`);
    await fast.click();
    const enable = page.getByRole('switch', { name: '启用时间重映射', exact: true });
    await enable.waitFor();
    await enable.click();
    await until(async () => (await clips()).find((clip) => clip.id === 'fast')?.timeRemap?.keyframes?.length === 2, 'enabling remapping persists the curve');
    const film = await stored();
    const fastClip = film.tracks[0].clips[0];
    assert.equal(fastClip.timeRemap.keyframes.at(-1).outTime, 2, 'a 4-second source at 2x keeps its 2-second output duration');
    assert.equal(fastClip.timeRemap.keyframes.at(-1).srcTime, 4);
    assert.equal(fastClip.speed, undefined, 'the curve replaces the scalar speed without changing duration');

    await page.getByRole('combobox', { name: '速度预设', exact: true }).selectOption('easeInSlowToFast');
    await until(async () => (await clips()).find((clip) => clip.id === 'fast')?.timeRemap?.keyframes?.[0]?.outType === 'bezier', 'the eased preset persists');
    const presetClip = (await clips()).find((clip) => clip.id === 'fast');
    assert.equal(presetClip.timeRemap.keyframes.at(-1).outTime, 2, 'the preset retains the 2-second output duration');
    assert.equal(presetClip.timeRemap.keyframes.at(-1).srcTime, 4);

    const a = page.locator('[data-block-id^="a#"]');
    await a.click();
    await page.getByRole('switch', { name: '启用时间重映射', exact: true }).waitFor({ state: 'hidden' });
    /* ⇧ over a taken spot is a hard overlap (it writes fade [0, 0]); a bare drag of the later clip into the
       earlier one's tail keeps the overlap on the track, for the runtime's automatic crossfade. */
    const b = page.locator('[data-block-id^="b#"]');
    const bBox = await b.boundingBox();
    assert.ok(bBox);
    await page.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(bBox.x + bBox.width * 0.25, bBox.y + bBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await until(async () => Math.abs(((await clips()).find((clip) => clip.id === 'b')?.at ?? 0) - 1.5) < halfFrame, 'dragging moves the later audio into a half-second overlap');
    const moved = await clips();
    assert.equal(moved.find((clip) => clip.id === 'b').fade, undefined, 'the audio overlap stays eligible for automatic fades');
    assert.equal(moved.find((clip) => clip.id === 'a').fade, undefined);

    const frame = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').last();
    await until(async () => {
      const sounds = await frame.locator('body').evaluate(() => window.__filmSounds?.() ?? []);
      const first = sounds.find((sound) => sound.clip === 'a');
      const second = sounds.find((sound) => sound.clip === 'b');
      return first?.fade?.[1] > 0.4 && second?.fade?.[0] > 0.4;
    }, 'the film preview applies the half-second crossfade');
    const sounds = await frame.locator('body').evaluate(() => window.__filmSounds());
    assert.ok(Math.abs(sounds.find((sound) => sound.clip === 'a').fade[1] - 0.5) < halfFrame);
    assert.ok(Math.abs(sounds.find((sound) => sound.clip === 'b').fade[0] - 0.5) < halfFrame);
    const spans = await frame.locator('body').evaluate(() => window.__filmSpans());
    assert.ok(Math.abs(spans.find((span) => span.id === 'fast').end - 2) < 0.001, 'the preview keeps the 2x clip at two seconds');
    assert.deepEqual(errors, [], 'the regression flow has no browser errors');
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
