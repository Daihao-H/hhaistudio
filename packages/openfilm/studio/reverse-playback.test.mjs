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
import { rightClick } from './test-support.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/**
 * Playing a clip backwards (倒放), turning its keyframes over (反转关键帧), and the replay button on the viewer bar
 * (重播). One person's path through all three: right-click the clip, choose the row, and read what film.html then
 * holds — the reverse is a `timeRemap` whose source runs end to start, the mirror is the clip's own curves with their
 * two ends swapped, and the replay button is the film's loop, on the bar rather than only behind ⇧L.
 */
test('a clip plays backwards from its menu, its keyframes turn over, and the viewer bar has a replay button', { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-reverse-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Reverse');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', join(root, 'assets', 'tone.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 640, h: 360 },
      tracks: [
        { clips: [{ id: 'shot', src: 'assets/clip.mp4', at: 0, time: [0, 4] }] },
        /* a gain curve that leaves the source at -6 dB and comes up to unity three seconds in: turning it over has to
           come up from unity and end at -6 */
        { clips: [{
          id: 'line', src: 'assets/tone.wav', kind: 'voice', at: 0, time: [0, 4],
          volumeCurve: [{ at: 0, gainDb: -6, interp: 'linear' }, { at: 3, gainDb: 0, interp: 'easeIn' }],
        }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message.slice(0, 240)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text().slice(0, 240)); });
    let edits = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/edit')) edits += 1;
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 240) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const stored = async () => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}?key=${studio.key}`)).json()).doc;
    const video = page.locator('[data-block-kind="video"]').first();
    await video.waitFor({ state: 'visible' });

    /* the replay button is the film's own loop, on the bar: it says which loop it is and it toggles */
    const repeat = page.locator('[data-viewer-repeat]');
    await repeat.waitFor({ state: 'visible' });
    assert.equal(await repeat.getAttribute('aria-pressed'), 'false', 'looping starts off');
    await repeat.click();
    assert.equal(await repeat.getAttribute('aria-pressed'), 'true', 'one press loops');
    await repeat.click();
    assert.equal(await repeat.getAttribute('aria-pressed'), 'false', 'a second press stops it');

    /* Reverse: one edit that writes a time remap running end to start, with the sound following it */
    await rightClick(video);
    await page.locator('#ctxmenu-reverse').click();
    await until(() => edits === 1, 'reversing a clip is one edit');
    let film = await stored();
    let clip = film.tracks[0].clips[0];
    assert.ok(clip.timeRemap, 'the clip now stores a time remap');
    assert.equal(clip.timeRemap.reverse, true, 'and it runs backwards');
    assert.equal(clip.timeRemap.enable, true);
    assert.equal(clip.timeRemap.audioFollow, true, 'the sound goes with the picture');
    const keys = clip.timeRemap.keyframes;
    assert.ok(Array.isArray(keys) && keys.length >= 2);
    assert.ok(keys[0].srcTime > keys.at(-1).srcTime, `the source runs from its end to its start: ${keys[0].srcTime} → ${keys.at(-1).srcTime}`);
    assert.equal(keys[0].srcTime, 4, 'it starts on the source’s last second');
    assert.equal(keys.at(-1).srcTime, 0);

    /* the inspector's own switch says the same thing */
    const toggle = page.locator('[data-inspector-reverse]');
    await toggle.waitFor({ state: 'attached' });
    assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'the clip’s switch shows it reversed');

    /* choosing it again is the way back: the remap goes, the clip keeps its length */
    await rightClick(video);
    await page.locator('#ctxmenu-reverse').click();
    await until(() => edits === 2, 'un-reversing is one edit');
    film = await stored();
    clip = film.tracks[0].clips[0];
    assert.equal(clip.timeRemap, undefined, 'the remap is gone');
    assert.equal(clip.time?.[1], 4, 'the clip still plays its four seconds');
    await until(async () => await toggle.getAttribute('aria-checked') === 'false', 'the switch goes out');

    /* Reverse keyframes: the gain curve comes up from unity and ends at -6 dB, and a stored curve has to start on the
       source's first frame and stop inside its out point, so both ends are carried out flat to the clip's own window */
    const line = page.locator('[data-block-kind="voice"]').first();
    await line.waitFor({ state: 'visible' });
    await rightClick(line);
    await page.locator('#ctxmenu-reverse-keyframes').click();
    await until(() => edits === 3, 'mirroring keyframes is one edit');
    film = await stored();
    const curve = film.tracks[1].clips[0].volumeCurve;
    assert.ok(Array.isArray(curve) && curve.length === 3, `the curve keeps its shape with both ends carried out: ${JSON.stringify(curve)}`);
    assert.ok(Math.abs(curve[0].at) < 0.01, `a stored curve starts on the source’s first frame: ${curve[0].at}`);
    assert.equal(curve[0].gainDb, 0, 'and starts where the old curve ended');
    assert.ok(Math.abs(curve[1].at - 1) < 0.02, `the point three seconds in turns over to a second in: ${curve[1].at}`);
    assert.equal(curve[2].gainDb, -6, 'the curve ends where the old one started');
    assert.ok(curve[2].at < 4, `and stops inside the clip: ${curve[2].at}`);

    /* a clip that keys nothing says so rather than writing anything */
    await rightClick(video);
    const mirror = page.locator('#ctxmenu-reverse-keyframes');
    await mirror.waitFor({ state: 'visible' });
    assert.equal(await mirror.getAttribute('aria-disabled'), 'true', 'a clip with no keyframes has nothing to turn over');

    const real = errors.filter((text) => !/favicon|ResizeObserver|Autofill/i.test(text));
    assert.deepEqual(real, [], `the page reports no errors: ${real.join(' | ')}`);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
