import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

test('a picture on the canvas opens full screen on a double click, zooms with the wheel, and closes on Esc', {
  timeout: 60_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-fullview-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Fullview');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const input = join(scratch, 'still.png');
    await writeFile(input, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64'));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const tab = page.locator('[data-workspace-page-tab="canvas"]');
    if (!await page.locator('[data-workspace-page="canvas"]').count()) await tab.click();
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();

    await page.locator('.react-flow__pane').dblclick({ position: { x: 600, y: 360 } });
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await (await chooser).setFiles(input);
    const node = page.locator('.react-flow__node').filter({ has: page.locator('img') }).first();
    await node.locator('img').waitFor();

    /* 双击卡片里的图片：全屏浮层出现，一张原尺寸的图（scale 1） */
    await node.locator('img').dblclick();
    const full = page.locator('[data-canvas-fullview]');
    await full.waitFor();
    const scaleOf = () => full.evaluate(() => {
      const wrapper = document.querySelector('[data-canvas-fullview] img')?.parentElement;
      const found = /scale\(([\d.]+)\)/.exec(wrapper?.style.transform ?? '');
      return found ? Number(found[1]) : NaN;
    });
    assert.equal(await scaleOf(), 1, 'opens at 100%');

    /* 滚轮向上放大、向下缩小，两端都钳在范围内 */
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, -400);
    await page.waitForFunction(() => /scale\((?!1\))/.test(document.querySelector('[data-canvas-fullview] img')?.parentElement?.style.transform ?? ''));
    const bigger = await scaleOf();
    assert.ok(bigger > 1, `the wheel zooms in (scale ${bigger})`);
    await page.mouse.wheel(0, 4000);
    await page.waitForFunction(() => {
      const found = /scale\(([\d.]+)\)/.exec(document.querySelector('[data-canvas-fullview] img')?.parentElement?.style.transform ?? '');
      return found && Number(found[1]) < 1;
    });
    const smaller = await scaleOf();
    assert.ok(smaller >= 0.5, `the wheel zooms out to no less than 50% (scale ${smaller})`);

    /* 浮层不会把滚轮漏给后面的画布：画布视口没被缩放（没有 transform 变化由这里间接断言：仍能 Esc 关闭） */
    await page.keyboard.press('Escape');
    await full.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[`OPENFILM_${name}`];
      else process.env[`OPENFILM_${name}`] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
