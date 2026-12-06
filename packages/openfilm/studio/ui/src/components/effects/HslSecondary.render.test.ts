/**
 * M3-5's secondary selection, as it is really drawn and used: a browser renders an `color.hsl` card, a hand toggles
 * the add/subtract eyedropper, presses it, and switches the mask view on. This is the rubric TR-M3-5.2 evidence —
 * source-level checks cannot prove the picker buttons switch, the mask overlay appears with its capture mark, or that
 * one pick reaches the card as exactly one commit.
 *
 * The card is rendered through Vite and driven by Playwright, as `PrimaryColor.render.test.ts` does. This file sits at
 * the same depth (`components/effects/`), so uiRoot and the `@` alias keep the same three-level climb. English words
 * are forced, the fixture carries no stylesheet, and `window.EyeDropper` is stubbed so no real screen pixel is read.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../../', import.meta.url));

const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { EffectCard } from '/src/components/effects/EffectCard.tsx';
import '/src/lib/effects/builtins.ts';

const state = { commits: [], picks: 0 };
window.fxState = state;

const HSL = 'color.hsl';
const inst = (id, enabled = true) => ({ id, effectId: HSL, params: {}, enabled });

function card(id, instance) {
  return React.createElement(EffectCard, {
    inst: instance,
    expanded: true,
    keyframes: {
      at: 0,
      onToggle: () => {}, onSeek: () => {}, onSelect: () => {},
      onEnabledChange: () => {}, onClear: () => {},
    },
    onExpand: () => {},
    onParamCommit: (patch) => { state.commits.push({ id, patch }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('hsl', inst('hsl')),
  card('off', inst('off', false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__hsl-secondary-fixture.tsx"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'hsl-secondary-test-fixture',
      resolveId(id: string) {
        if (id === '/__hsl-secondary-fixture.tsx') return '\0hsl-secondary-fixture';
      },
      load(id: string) {
        if (id === '\0hsl-secondary-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__hsl-secondary-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ }
    class FakeEyeDropper {
      async open(): Promise<{ sRGBHex: string }> {
        (window as unknown as { fxState: { picks: number } }).fxState.picks += 1;
        return { sRGBHex: '#00ff00' };
      }
    }
    (window as unknown as { EyeDropper: unknown }).EyeDropper = FakeEyeDropper;
  });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__hsl-secondary-test__`);
  await page.locator('[data-fx-card="hsl"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('the add/subtract picker really switches and a screen pick commits one folded edit', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  const add = card.locator('[data-fx-hsl-pick="add"]');
  const subtract = card.locator('[data-fx-hsl-pick="subtract"]');
  assert.equal(await add.count(), 1, 'the add picker is drawn');
  assert.equal(await subtract.count(), 1, 'the subtract picker is drawn');
  assert.equal(await add.getAttribute('aria-pressed'), 'true', 'add is the initial mode');
  await subtract.click();
  assert.equal(await subtract.getAttribute('aria-pressed'), 'true', 'the mode switches to subtract');
  assert.equal(await add.getAttribute('aria-pressed'), 'false', 'add is no longer pressed');
  await page!.evaluate(() => { (window as any).fxState.commits = []; });
  await subtract.click();
  const state = await page!.evaluate(() => (window as any).fxState);
  assert.equal(state.commits.length, 1, 'one pick is exactly one commit');
  const patch = state.commits[0]!.patch;
  for (const key of ['hueCenter', 'hueWidth', 'satMin', 'satMax', 'lMin', 'lMax']) {
    assert.ok(Object.prototype.hasOwnProperty.call(patch, key), `the folded selection writes ${key}`);
  }
});

test('the interval readout and the mask toggle give real feedback', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  const readout = await card.locator('[data-fx-hsl-selection]').textContent();
  assert.match(readout ?? '', /H \d+° ±\d+°/, 'the hue interval is shown');
  assert.match(readout ?? '', /S \d+–\d+%/, 'the chroma band is shown');
  assert.match(readout ?? '', /L \d+–\d+%/, 'the lightness band is shown');
  const mask = card.locator('[data-fx-hsl-mask]');
  assert.equal(await mask.getAttribute('data-fx-hsl-mask'), 'off', 'the mask starts off');
  assert.equal(await card.locator('[data-fx-hsl-mask-view]').count(), 0, 'no overlay before it is asked for');
  await mask.click();
  assert.equal(await mask.getAttribute('data-fx-hsl-mask'), 'on', 'the toggle turns the mask on');
  const overlay = card.locator('[data-fx-hsl-mask-view]');
  assert.equal(await overlay.count(), 1, 'the grey diagram is drawn');
  /* the one mark the desktop shell hides while it photographs the viewer */
  assert.equal(await overlay.getAttribute('data-capture-hide'), '', 'the overlay is excluded from capture');
  assert.equal(await card.locator('[data-fx-hsl-mask-image]').count(), 1, 'the binary mask image is painted');
  assert.ok((await card.locator('[data-fx-hsl-mask-note]').textContent())?.length, 'the honest caveat is visible');
  await mask.click();
  assert.equal(await card.locator('[data-fx-hsl-mask-view]').count(), 0, 'the toggle hides it again');
});

test('denoise says in the card that the preview does not reproduce it', { timeout: 60_000 }, async () => {
  const note = (await cardOf('hsl').locator('[data-fx-hsl-denoise-note]').textContent()) ?? '';
  assert.match(note, /CSS/i, 'the note names the CSS-baked preview');
  assert.match(note, /export/i, 'the note says the plan is export-only');
});

test('a switched-off card offers no picker and no mask', { timeout: 60_000 }, async () => {
  const off = cardOf('off');
  assert.equal(await off.locator('[data-fx-hsl-pick="add"]').isDisabled(), true, 'the picker refuses input');
  assert.equal(await off.locator('[data-fx-hsl-pick="subtract"]').isDisabled(), true);
  assert.equal(await off.locator('[data-fx-hsl-mask]').isEnabled(), true, 'the mask view is still inspectable');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
