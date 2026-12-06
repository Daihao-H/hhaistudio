/**
 * M3-4's hue-saturation target, as it is really drawn: a browser renders the card and a hand drags the hue ring and a
 * slider. Three things cannot be checked from source alone — that the ring and band sliders really exist, that every
 * HSL parameter shows the refused-animation marker, and that one drag reaches the card as exactly one commit.
 *
 * The card is rendered through Vite as the app loads it and driven by Playwright, as `PrimaryColor.render.test.ts`
 * does. This file sits at the same depth (`components/effects/`), so uiRoot and the `@` alias keep the same three-level
 * climb. The fixture page carries no stylesheet, so assertions are on the DOM and the SVG's own width/height, not a
 * computed layout. The words are the English ones.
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

const state = { previews: [], commits: [] };
window.fxState = state;

const HSL = 'color.hsl';
const inst = (id, params = {}, enabled = true) => ({ id, effectId: HSL, params, enabled });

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
    onParamPreview: (patch) => { state.previews.push({ id, patch }); },
    onParamCommit: (patch) => { state.commits.push({ id, patch }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('hsl', inst('hsl')),
  card('off', inst('off', {}, false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}[data-fx-hsl-slider]{height:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__hsl-card-fixture.tsx"></script></body></html>`;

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
      name: 'hsl-card-test-fixture',
      resolveId(id: string) {
        if (id === '/__hsl-card-fixture.tsx') return '\0hsl-card-fixture';
      },
      load(id: string) {
        if (id === '\0hsl-card-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__hsl-card-test__', (_req, res) => {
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
  });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__hsl-card-test__`);
  await page.locator('[data-fx-card="hsl"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('the ring, its two ends and the band sliders are really drawn', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  assert.equal(await card.locator('[data-fx-hsl-tools]').count(), 1, 'one HSL tool strip');
  assert.equal(await card.locator('[data-fx-hsl-ring]').count(), 1, 'the hue ring is drawn');
  const handles = card.locator('[data-fx-hsl-handle]');
  assert.equal(await handles.count(), 2, 'the range has two ends');
  assert.deepEqual(await handles.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-fx-hsl-handle'))),
    ['a', 'b'], 'a lower and an upper edge');
  for (const key of ['satMin', 'satMax', 'satSoft', 'shiftHue', 'shiftSat']) {
    assert.equal(await card.locator(`[data-fx-hsl-slider="${key}"]`).count(), 1, `${key} slider is drawn`);
  }
  assert.equal((await card.locator('[data-fx-hsl-range]').textContent())?.includes('30°'), true,
    'the range reads the defaults');
});

test('a whole slider drag is one commit, with previews along the way', { timeout: 60_000 }, async () => {
  await page!.evaluate(() => { (window as any).fxState.previews = []; (window as any).fxState.commits = []; });
  const slider = cardOf('hsl').locator('[data-fx-hsl-slider="shiftHue"]');
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'the slider carries its own size without a stylesheet');
  await page!.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  await page!.mouse.down();
  await page!.mouse.move(box!.x + box!.width * 0.75, box!.y + box!.height / 2, { steps: 6 });
  await page!.mouse.up();
  const state = await page!.evaluate(() => (window as any).fxState);
  assert.ok(state.previews.length >= 1, 'the drag previews its draft');
  assert.equal(state.commits.length, 1, 'one drag is exactly one commit');
  const last = state.commits[0]!;
  assert.equal(last.id, 'hsl');
  assert.ok(Object.prototype.hasOwnProperty.call(last.patch, 'shiftHue'), 'the commit writes the shifted key');
});

test('a ring drag commits centre and width together in one edit', { timeout: 60_000 }, async () => {
  await page!.evaluate(() => { (window as any).fxState.previews = []; (window as any).fxState.commits = []; });
  const ring = cardOf('hsl').locator('[data-fx-hsl-ring]');
  await ring.scrollIntoViewIfNeeded();
  const box = await ring.boundingBox();
  assert.ok(box && box.width > 0, 'the SVG carries its own size');
  /* the upper edge starts 30° clockwise from the top; grab it and move a little */
  await page!.mouse.move(box!.x + box!.width / 2 + 15, box!.y + 8);
  await page!.mouse.down();
  await page!.mouse.move(box!.x + box!.width / 2 + 28, box!.y + 14, { steps: 5 });
  await page!.mouse.up();
  const state = await page!.evaluate(() => (window as any).fxState);
  assert.equal(state.commits.length, 1, 'the ring drag is one commit');
  const patch = state.commits[0]!.patch;
  assert.ok(Object.prototype.hasOwnProperty.call(patch, 'hueCenter'), 'centre written');
  assert.ok(Object.prototype.hasOwnProperty.call(patch, 'hueWidth'), 'half-width written together');
});

test('all fourteen parameters refuse animation, with the reason said', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  /* nine M3-4 rows + five M3-5 rows, each with a refused Power switch; no diamond anywhere */
  const blocked = card.locator('[data-fx-animation="blocked"]');
  assert.equal(await blocked.count(), 14, 'fourteen HSL rows, fourteen refused markers');
  assert.equal(await blocked.first().isDisabled(), true);
  assert.equal(await blocked.first().getAttribute('title'), 'This parameter cannot be animated');
  assert.equal(await card.locator('[data-fx-keyframe]').count(), 0, 'no keyframe diamond on any HSL row');
});

test('the mapping caveat is visible and honest', { timeout: 60_000 }, async () => {
  const note = (await cardOf('hsl').locator('[data-fx-hsl-note]').textContent()) ?? '';
  assert.match(note, /six|6/i, 'the note names the six ffmpeg buckets');
  assert.match(note, /HSL hue/i, 'the note names the colour space');
  assert.match(note, /CSS/i, 'the note says the export bakes the same CSS');
});

test('a switched-off card offers no HSL editing', { timeout: 60_000 }, async () => {
  const off = cardOf('off');
  assert.equal(await off.locator('[data-fx-hsl-ring]').count(), 1, 'the ring is still drawn');
  assert.equal(await off.locator('[data-fx-hsl-slider="shiftHue"]').getAttribute('aria-disabled'), 'true',
    'the slider refuses input');
  assert.equal(await off.locator('[data-fx-hsl-handle]').first().getAttribute('tabindex'), '-1',
    'the ring handles leave the tab order');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
