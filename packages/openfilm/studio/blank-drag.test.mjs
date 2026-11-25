import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';

const PAGE = '<!doctype html><body style="margin:0;background:#224"><script>window.film={duration:4,frame(){}}</script></body>';

/** Studio on a project with the library open, with every drag/select event recorded. */
async function withStudio(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-blank-drag-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Trial');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'page.html'), PAGE);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 4] }] }] }));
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
      window.__drags = [];
      for (const type of ['dragstart', 'selectstart']) {
        document.addEventListener(type, (event) => {
          window.__drags.push({ type, prevented: event.defaultPrevented, draggable: Boolean(event.target instanceof Element && event.target.closest('[draggable="true"]')) });
        }, true);
      }
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^(Effects|\u7279\u6548)$/ }).click();
    await page.locator('[data-library-card]').first().waitFor({ state: 'visible' });
    await run(page);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('a press-and-drag on blank library space selects no words and starts no ghost drag', { timeout: 120_000 }, async () => {
  await withStudio(async (page) => {
    const spot = await page.evaluate(() => {
      const lib = document.querySelector('[data-studio-library]');
      const r = lib.getBoundingClientRect();
      for (let y = r.bottom - 6; y > r.top + 40; y -= 12) {
        for (let x = r.left + 10; x < r.right - 10; x += 24) {
          const el = document.elementFromPoint(x, y);
          if (el && !el.closest('[data-library-card], button, input, textarea, a, [draggable="true"]')) return { x, y };
        }
      }
      throw new Error('no blank spot in the library');
    });
    await page.evaluate(() => { window.__drags = []; });
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 70, spot.y - 50, { steps: 10 });
    assert.equal(await page.evaluate(() => window.getSelection()?.toString() ?? ''), '', 'blank chrome does not select words');
    assert.deepEqual(await page.evaluate(() => window.__drags), [], 'no native drag starts from blank chrome');
    await page.mouse.up();
  });
});

test('a library card still drags with its own picture, and a native text drag is stopped', { timeout: 120_000 }, async () => {
  await withStudio(async (page) => {
    const box = await page.locator('[data-library-card]').first().boundingBox();
    await page.evaluate(() => { window.__drags = []; });
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 60, { steps: 10 });
    const onCard = await page.evaluate(() => ({
      log: window.__drags,
      picture: [...document.querySelectorAll('body > div')].some((el) => getComputedStyle(el).zIndex === '2147483647' && getComputedStyle(el).pointerEvents === 'none'),
    }));
    assert.equal(onCard.log.filter((e) => e.type === 'dragstart' && e.draggable).length, 1, 'the card drag is allowed');
    assert.equal(onCard.picture, true, 'its own drag picture follows the pointer');
    await page.mouse.up();

    /* A drag not begun from a `draggable` element is the browser's text/image ghost: stopped before it can show. */
    const stopped = await page.evaluate(() => {
      const div = document.createElement('div');
      div.textContent = 'not a draggable app item';
      document.body.append(div);
      const before = window.__drags.length;
      const allowed = div.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
      div.remove();
      return { allowed, log: window.__drags.slice(before) };
    });
    assert.equal(stopped.allowed, false, 'the native text drag is cancelled');
    assert.equal(stopped.log[0]?.prevented, false, 'it is cancelled by the capture guard, before other handlers');
  });
});

test('text fields and explicitly selectable text keep normal selection', { timeout: 120_000 }, async () => {
  await withStudio(async (page) => {
    const styles = await page.evaluate(() => {
      const lib = document.querySelector('[data-studio-library]');
      return {
        shell: getComputedStyle(document.querySelector('.workspace-shell')).userSelect,
        library: getComputedStyle(lib).userSelect,
        input: getComputedStyle(lib.querySelector('input')).userSelect,
        selectable: getComputedStyle(lib).userSelect,
      };
    });
    assert.equal(styles.shell, 'none');
    assert.equal(styles.library, 'none');
    assert.equal(styles.input, 'text', 'the library search field can still select its words');

    /* A `select-text` node inside the shell overrides the chrome's none. */
    const overridden = await page.evaluate(() => {
      const el = document.createElement('span');
      el.className = 'select-text';
      el.textContent = 'copyable';
      document.querySelector('.workspace-shell').append(el);
      const value = getComputedStyle(el).userSelect;
      el.remove();
      return value;
    });
    assert.equal(overridden, 'text');
  });
});

test('blank space across the workspace selects no words and leaves no drag picture', { timeout: 120_000 }, async () => {
  await withStudio(async (page) => {
    /* A bubble-phase recorder sees the capture guard's preventDefault; the one in `withStudio` is capture-phase and
       would read the event before the guard has had a say. */
    await page.evaluate(() => {
      for (const type of ['dragstart', 'selectstart']) {
        document.addEventListener(type, (event) => {
          (window.__final ??= []).push({ type, prevented: event.defaultPrevented });
        });
      }
    });
    const spots = await page.evaluate(() => {
      const out = [];
      const pick = (name, sel, fx, fy) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        if (r) out.push({ name, x: r.x + r.width * fx, y: r.y + r.height * fy });
      };
      pick('title bar', '[data-titlebar]', 0.75, 0.5);
      pick('viewer dark', '[data-viewer-pane]', 0.5, 0.01);
      pick('inspector', '[data-workspace-inspector]', 0.5, 0.9);
      pick('timeline', '[data-workspace-timeline]', 0.5, 0.98);
      pick('library', '[data-studio-library]', 0.5, 0.98);
      return out;
    });
    assert.ok(spots.length >= 5, 'all workspace panes were found');
    for (const spot of spots) {
      await page.evaluate(() => { window.__final = []; });
      await page.mouse.move(spot.x, spot.y);
      await page.mouse.down();
      await page.mouse.move(spot.x + 55, spot.y - 35, { steps: 6 });
      const state = await page.evaluate(() => ({
        selection: window.getSelection()?.toString() ?? '',
        log: window.__final ?? [],
        pictures: [...document.querySelectorAll('body > div')].filter((el) => getComputedStyle(el).zIndex === '2147483647' && getComputedStyle(el).pointerEvents === 'none').length,
      }));
      assert.equal(state.selection, '', `${spot.name}: no words get selected`);
      assert.equal(state.log.length, 0, `${spot.name}: no drag or select starts`);
      assert.equal(state.pictures, 0, `${spot.name}: no drag picture is drawn`);
      await page.mouse.up();
    }
  });
});

test('a portal dialog can still select text, but its native drag ghost is stopped', { timeout: 120_000 }, async () => {
  await withStudio(async (page) => {
    /* Dialogs are portalled to `body`, outside `.workspace-shell`: their words stay selectable for copying, but the
       global capture guard must still stop a drag of that selection from painting a ghost. */
    const start = await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('role', 'dialog');
      d.setAttribute('data-ghost-probe', '');
      d.style.cssText = 'position:fixed;left:600px;top:200px;width:300px;height:120px;padding:20px;background:#fff;color:#000;z-index:99999;user-select:text';
      d.textContent = 'selectable dialog words';
      document.body.append(d);
      const r = d.getBoundingClientRect();
      return { x: r.x + 20, y: r.y + 20 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 150, start.y + 12, { steps: 8 });
    await page.mouse.up();
    const sel = await page.evaluate(() => {
      const r = window.getSelection()?.rangeCount ? window.getSelection().getRangeAt(0).getBoundingClientRect() : null;
      return r && r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    assert.ok(sel, 'the dialog still lets words be selected for copying');
    await page.evaluate(() => {
      window.__final = [];
      document.addEventListener('dragstart', (event) => window.__final.push(event.defaultPrevented), false);
    });
    await page.mouse.move(sel.x, sel.y);
    await page.mouse.down();
    await page.mouse.move(sel.x + 60, sel.y + 24, { steps: 8 });
    const state = await page.evaluate(() => ({
      prevented: (window.__final ?? []).length > 0 && (window.__final ?? []).every(Boolean),
      pictures: [...document.querySelectorAll('body > div')].filter((el) => getComputedStyle(el).zIndex === '2147483647' && getComputedStyle(el).pointerEvents === 'none').length,
    }));
    await page.mouse.up();
    assert.equal(state.prevented, true, 'the portal dragstart is cancelled by the capture guard');
    assert.equal(state.pictures, 0, 'no drag ghost follows in a portal either');
  });
});

test('both editor entry points install the native drag guard', async () => {
  /* Studio's own page and the desktop shell have separate entry files. A guard added to only one leaves the other
     window painting text ghosts, so both must call it. */
  const entries = [
    new URL('ui/src/main.tsx', import.meta.url),
    new URL('../../../apps/desktop/shell/main.tsx', import.meta.url),
  ];
  for (const entry of entries) {
    const source = await readFile(entry, 'utf8');
    assert.match(source, /installDragGuard\(\);/, `${entry.pathname} must install the drag guard`);
  }
});
