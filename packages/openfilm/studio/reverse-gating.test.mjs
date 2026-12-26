/**
 * 倒放 / 重播的界面守卫：不只走通过路径，而是把「不该能倒放」与「倒放之后还要能用」钉住。
 * A 键盘 ⇧L 开循环，播放条上的按钮要跟着亮（不能只有点按钮才亮）。
 * B 锁定片段、变速片段上的「倒放片段」必须置灰并给理由。
 * C 倒放过的片段，菜单文字要变成「取消倒放」。
 * D 倒放之后按 ⌘/Ctrl+B 分割：两半都得是合法的时间重映射（不能留下越界的 srcTime）。
 * E 倒放后点播放，不报错。
 */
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

test('the repeat button follows the keyboard, a locked or sped-up clip refuses to reverse, and a reversed clip still splits', { timeout: 240_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'reverse-gating-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'ReverseGating');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'a.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=4', '-pix_fmt', 'yuv420p', join(root, 'assets', 'b.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 640, h: 360 },
      tracks: [
        { clips: [{ id: 'first', src: 'assets/a.mp4', at: 0, time: [0, 4] }] },
        { locked: true, clips: [{ id: 'locked', src: 'assets/b.mp4', at: 0, time: [0, 4] }] },
        { clips: [{ id: 'fast', src: 'assets/b.mp4', at: 0, time: [0, 2], speed: 2 }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message.slice(0, 200)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text().slice(0, 200)); });
    let edits = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/edit')) edits += 1;
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 240) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const doc = async () => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}?key=${studio.key}`)).json()).doc;
    const video = page.locator('[data-block-kind="video"]').first();
    await video.waitFor({ state: 'visible' });

    /* A：键盘 ⇧L 开循环，按钮也要亮 */
    const repeat = page.locator('[data-viewer-repeat]');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const before = await repeat.getAttribute('aria-pressed');
    await page.keyboard.press('Shift+L');
    await page.waitForTimeout(300);
    const afterKey = await repeat.getAttribute('aria-pressed');
    assert.notEqual(afterKey, before, '键盘切循环，按钮状态要跟着变');
    assert.equal(afterKey, 'true', '⇧L 之后按钮要亮着');
    await page.keyboard.press('Shift+L');
    await page.waitForTimeout(200);
    assert.equal(await repeat.getAttribute('aria-pressed'), before, '⇧L 再按一次要关回去');

    /* B：锁定轨道与变速片段上的倒放应该置灰并给理由 */
    const locked = page.locator('[data-block-clip-id="locked"]').first();
    await rightClick(locked);
    const lockedItem = page.locator('#ctxmenu-reverse');
    await lockedItem.waitFor({ state: 'visible' });
    assert.equal(await lockedItem.getAttribute('aria-disabled'), 'true', '锁定轨道上的片段不能倒放');
    assert.equal(await lockedItem.getAttribute('title'), '轨道已锁定', '置灰要说明是轨道锁着');
    await page.keyboard.press('Escape');
    const fast = page.locator('[data-block-clip-id="fast"]').first();
    await rightClick(fast);
    const fastItem = page.locator('#ctxmenu-reverse');
    await fastItem.waitFor({ state: 'visible' });
    assert.match(await fastItem.getAttribute('title'), /恢复为 1×/, '变速片段置灰要说明先恢复 1×');
    assert.equal(await fastItem.getAttribute('aria-disabled'), 'true', '2× 片段不能直接倒放');
    await page.keyboard.press('Escape');

    /* C：倒放过的片段，菜单换字 */
    await rightClick(video);
    await page.locator('#ctxmenu-reverse').click();
    await until(() => edits === 1, '倒放写一次');
    await rightClick(video);
    const label = (await page.locator('#ctxmenu-reverse').innerText()).trim();
    assert.match(label, /取消倒放/, `倒放后菜单要换成取消倒放：${label}`);
    await page.keyboard.press('Escape');

    /* D：倒放之后分割，两半都还是倒着走、每个点都落在源里 */
    const slider = page.locator('[data-timeline] [role="slider"]').first();
    const bar = await slider.boundingBox();
    assert.ok(bar, '找到时间轴标尺');
    const head = async () => Number(await slider.getAttribute('aria-valuenow'));
    for (let tries = 0; tries < 20 && (await head()) === 0; tries += 1) {
      await page.mouse.click(bar.x + 260, bar.y + bar.height / 2);
      await page.waitForTimeout(220);
    }
    assert.ok((await head()) > 0, '播放头要能动');
    await video.click();
    await page.keyboard.press('Control+B');
    await page.waitForTimeout(800);
    const film = await doc();
    const clips = film.tracks[0].clips;
    assert.equal(clips.length, 2, '倒放过的片段也要能分割成两半');
    for (const clip of clips) {
      assert.ok(clip.timeRemap, '两半都要留着时间映射');
      const keys = clip.timeRemap.keyframes;
      assert.ok(keys[0].srcTime > keys.at(-1).srcTime, '两半都还是倒着走');
      for (const key of keys) assert.ok(key.srcTime >= 0 && key.srcTime <= 4.001, `srcTime 落在源里：${key.srcTime}`);
    }
    assert.equal(edits, 2, '倒放 + 分割各写一次');

    /* E：播放一下，不报错 */
    await page.keyboard.press('Space');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Space');
    const real = errors.filter((text) => !/favicon|ResizeObserver|Autofill/i.test(text));
    assert.deepEqual(real, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});







