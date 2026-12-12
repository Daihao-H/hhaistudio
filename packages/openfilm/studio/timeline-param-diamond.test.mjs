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

test('the inspector’s diamond on a clip a cut named `clip~b` adds a keyframe, removes it on the second press, and undo puts it back', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-param-diamond-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Diamond');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 640, h: 360 },
      /* the id a cut leaves: `~` is not a CSS ident, so the keyframes name has to be encoded (`clip-motion.mjs`) */
      tracks: [{ clips: [{ id: 'plain~b', src: 'assets/clip.mp4', at: 0, time: [0, 4] }] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    let edits = 0;
    const refused = [];
    const toasts = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/edit')) edits += 1;
    });
    page.on('response', (response) => {
      if (!new URL(response.url()).pathname.endsWith('/edit') || response.status() < 400) return;
      void response.text().then((text) => refused.push(`${response.status()} ${text.slice(0, 200)}`));
    });
    page.on('console', (message) => { if (message.type() === 'error') toasts.push(message.text().slice(0, 240)); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 200) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const stored = async () => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}?key=${studio.key}`)).json()).doc;
    const clip = page.locator('[data-block-kind="video"]').first();
    await clip.waitFor({ state: 'visible' });
    await clip.click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-param-keyframe]').count(), 5, 'the inspector shows the five motion rows’ diamonds');

    const press = async () => {
      const diamond = page.getByRole('button', { name: /在播放头处添加关键帧|删除播放头处的关键帧/ }).first();
      await diamond.click();
    };
    const key = 'plain_7e_b--translate';
    const animated = async () => {
      const film = await stored();
      const body = film.keyframes?.[key];
      const style = film.tracks[0].clips[0].style ?? '';
      return { body, style };
    };

    /* first press: one keyframe, stored under an ident the server's keyframes op accepts */
    await press();
    await until(() => edits === 1, 'the first press writes exactly one edit');
    await until(async () => Boolean((await animated()).body), 'the keyframe is in the document');
    let film = await stored();
    assert.equal(film.keyframes[key], '0% { translate: 0px 0px } 100% { translate: 0px 0px } /* held-end */');
    assert.match(film.tracks[0].clips[0].style, /animation: plain_7e_b--translate 0\.001s linear both/);
    assert.equal(await page.locator('[data-param-keyframe="on"]').count(), 2, 'the pair of translate rows is keyed at the playhead');
    assert.deepEqual(refused, [], 'the keyframes op accepted the name: nothing was refused');

    /* second press on the same diamond: the point goes away, one edit */
    await press();
    await until(() => edits === 2, 'the second press writes exactly one edit');
    await until(async () => !(await animated()).body, 'the keyframe is gone from the document');
    film = await stored();
    assert.doesNotMatch(film.tracks[0].clips[0].style ?? '', /plain_7e_b--translate/);
    assert.equal(await page.locator('[data-param-keyframe="on"]').count(), 0);

    /* add again and undo: the frame and the animation both go, in one undo, with nothing refused */
    await press();
    await until(() => edits === 3, 'the third press writes one edit');
    await until(async () => Boolean((await animated()).body), 'the keyframe is back');
    await page.mouse.click(640, 200);
    await page.keyboard.press('Control+z');
    await until(() => edits === 4, 'undo writes one edit');
    await until(async () => !(await animated()).body, 'undo takes the keyframe away');
    film = await stored();
    assert.doesNotMatch(film.tracks[0].clips[0].style ?? '', /plain_7e_b--translate/);
    assert.deepEqual(refused, [], 'no step of the diamond flow was refused by the ops');
    assert.deepEqual(toasts, [], 'and none raised a browser error');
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
