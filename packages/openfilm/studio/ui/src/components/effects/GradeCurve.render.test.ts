/**
 * M3-3 grading curves, as they are really drawn and really used: a browser renders the card and a hand drags a point.
 * Three things cannot be checked from source alone — that the four tabs really switch the channel being edited, that a
 * whole drag reaches the card as one commit (not one per pixel), and that every curve row refuses animation while the
 * honest approximation note stays visible.
 *
 * The card is rendered through Vite as the app loads it and driven by Playwright, as `PrimaryColor.render.test.ts`
 * does. The fixture page carries no stylesheet, so assertions are on the DOM and the SVG's own width/height, not on a
 * computed layout. The words are the English ones, so the assertions name what a reader would see.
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

const CURVES = 'color.curves';
const inst = (id, params = {}, enabled = true) => ({ id, effectId: CURVES, params, enabled });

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
  card('curves', inst('curves')),
  card('off', inst('off', {}, false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__curve-card-fixture.tsx"></script></body></html>`;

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
      name: 'curve-card-test-fixture',
      resolveId(id: string) {
        if (id === '/__curve-card-fixture.tsx') return '\0curve-card-fixture';
      },
      load(id: string) {
        if (id === '\0curve-card-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__curve-card-test__', (_req, res) => {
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
  await page.goto(`${server.resolvedUrls!.local[0]}__curve-card-test__`);
  await page.locator('[data-fx-card="curves"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('one canvas carries four tabs; every channel starts linear and refuses animation', { timeout: 60_000 }, async () => {
  const card = cardOf('curves');
  const tabs = card.locator('[data-fx-curve-tab]');
  assert.equal(await tabs.count(), 4, 'RGB, R, G and B each have a tab');
  assert.deepEqual(await tabs.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-fx-curve-tab'))),
    ['rgb', 'r', 'g', 'b'], 'the master tab comes first');
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true', 'the master is selected initially');

  /* four string parameters are summarised as rows, all linear before any point is added */
  const summaries = card.locator('[data-fx-curve-summary]');
  assert.equal(await summaries.count(), 4, 'each channel has a parameter row');
  for (let i = 0; i < 4; i += 1) {
    assert.equal((await summaries.nth(i).textContent())?.trim(), 'Linear', `channel ${i} starts linear`);
  }

  /* no curve parameter can be animated: four rows, four refused switches, reason said twice */
  const blocked = card.locator('[data-fx-animation="blocked"]');
  assert.equal(await blocked.count(), 4, 'four curve rows, four refused markers');
  assert.equal(await blocked.first().isDisabled(), true);
  assert.equal(await blocked.first().getAttribute('title'), 'This parameter cannot be animated');
  assert.equal(await card.locator('[data-fx-keyframe]').count(), 0, 'no keyframe diamond on any curve');
});

test('the approximation caveat is visible and names both the preview and the export', { timeout: 60_000 }, async () => {
  const note = (await cardOf('curves').locator('[data-fx-curves-note]').textContent()) ?? '';
  assert.match(note, /17-point/i, 'the note says the preview is a 17-point approximation');
  assert.match(note, /same CSS/i, 'the note says the export bakes the same CSS');
  assert.match(note, /NLE/i, 'the note says the ffmpeg string is only a plan reference');
});

test('switching tabs edits a different channel canvas', { timeout: 60_000 }, async () => {
  const card = cardOf('curves');
  assert.equal(await card.locator('[data-fx-curve-canvas="master"]').count(), 1, 'the master canvas is drawn first');
  await card.locator('[data-fx-curve-tab="r"]').click();
  assert.equal(await card.locator('[data-fx-curve-canvas="red"]').count(), 1, 'the red tab switches to the red curve');
  assert.equal(await card.locator('[data-fx-curve-canvas="master"]').count(), 0, 'only one canvas is drawn at a time');
  assert.equal(await card.locator('[data-fx-curve-tab="r"]').getAttribute('aria-selected'), 'true');
  await card.locator('[data-fx-curve-tab="rgb"]').click();
});

test('a whole drag is one commit on its own parameter, with previews along the way', { timeout: 60_000 }, async () => {
  /* reset the counters, then drag inside the master canvas from empty space */
  await page!.evaluate(() => { (window as any).fxState.previews = []; (window as any).fxState.commits = []; });
  const canvas = cardOf('curves').locator('[data-fx-curve-canvas="master"]');
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'the SVG carries its own size without a stylesheet');
  await page!.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
  await page!.mouse.down();
  await page!.mouse.move(box!.x + box!.width * 0.35, box!.y + box!.height * 0.35, { steps: 6 });
  await page!.mouse.up();

  const state = await page!.evaluate(() => (window as any).fxState);
  assert.ok(state.previews.length >= 1, 'the drag previews its draft');
  assert.equal(state.commits.length, 1, 'one drag is exactly one commit, not one per mouse move');
  const last = state.commits[0]!;
  assert.equal(last.id, 'curves');
  assert.deepEqual(Object.keys(last.patch), ['master'], 'the RGB tab writes only the master curve');
  assert.match(last.patch.master as string, /\d+\/\d+/, 'the committed value is the encoded point string');
});

test('a switched-off card offers no curve editing', { timeout: 60_000 }, async () => {
  const off = cardOf('off');
  assert.equal(await off.locator('[data-fx-curve-tab]').first().isDisabled(), true, 'tabs are disabled');
  assert.equal(await off.locator('[data-fx-curve-point]').first().getAttribute('tabindex'), '-1', 'points leave the tab order');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
