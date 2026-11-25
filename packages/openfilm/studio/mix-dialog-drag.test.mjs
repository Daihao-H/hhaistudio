import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

/** An isolated studio with one sound clip, so the Mix button is live. */
async function withMixer(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-mix-drag-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Trial');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'page.html'), '<!doctype html><body style="margin:0">page</body>');
    await writeFile(join(root, 'tone.mp3'), '');
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 1280, h: 720 },
      tracks: [
        { clips: [{ id: 'page', src: 'page.html', time: [0, 4] }] },
        { clips: [{ id: 'tone', src: 'tone.mp3', time: [0, 4] }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, locale: 'en-US' });
    await page.addInitScript(() => {
      window.openfilmHost = {
        version: 1,
        refer: () => {},
        panel: { label: 'Chat', open: true, width: 480, assets: { open: true, bottom: 0 }, setOpen: () => {}, setAssetsOpen: () => {}, onChange: () => {} },
      };
      window.__mixDrags = [];
      document.addEventListener('dragstart', (event) => {
        window.__mixDrags.push({ prevented: event.defaultPrevented, types: event.dataTransfer ? [...event.dataTransfer.types] : [] });
      }, false);
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'visible' });
    await run(page);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

test('the standalone mixer dialog moves by its title bar and never selects words while dragging', { timeout: 120_000 }, async () => {
  await withMixer(async (page) => {
    const mixButton = page.getByRole('button', { name: 'Mix', exact: true });
    assert.equal(await mixButton.isEnabled(), true, 'a sound clip enables the Mix button');
    await mixButton.click();
    const dialog = page.getByRole('dialog', { name: 'Mix' });
    await dialog.waitFor({ state: 'visible' });
    await dialog.locator('input[type="range"]').first().waitFor({ state: 'visible' });

    const title = dialog.locator(':scope > div').first();
    const before = await dialog.boundingBox();
    const bar = await title.boundingBox();
    assert.ok(before && bar);

    /* the wide empty part of the title bar, past the label and short of the close button */
    const x = bar.x + bar.width * 0.62;
    const y = bar.y + bar.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 140, y + 70, { steps: 12 });
    const during = await page.evaluate(() => ({
      selection: window.getSelection()?.toString() ?? '',
      drags: window.__mixDrags,
    }));
    await page.mouse.up();
    const after = await dialog.boundingBox();
    assert.ok(Math.abs((after.x - before.x) - 140) < 8, `dialog moved horizontally: ${before.x} -> ${after.x}`);
    assert.ok(Math.abs((after.y - before.y) - 70) < 8, `dialog moved vertically: ${before.y} -> ${after.y}`);
    assert.equal(during.selection, '', 'dragging the title bar selects no words');
    assert.equal(during.drags.length, 0, 'no native text drag starts while moving the dialog');

    /* the dialog chrome itself refuses selection; the INPUT fields opt back in via `select-text` */
    const chromeSelect = await dialog.evaluate((el) => getComputedStyle(el).userSelect);
    assert.equal(chromeSelect, 'none', 'dragging anywhere else in the dialog selects no words');
  });
});
