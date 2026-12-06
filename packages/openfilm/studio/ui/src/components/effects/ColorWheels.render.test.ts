/**
 * M3-2 colour-wheel luma and its animation policy, as they are really drawn: a browser renders the wheel card and a hand
 * drags a luma slider. Two things cannot be checked from source alone — that each wheel really has its own luma control
 * beside it, and that every one of the nine parameters shows the refused-animation marker with its reason.
 *
 * The card is rendered through Vite as the app loads it and driven by Playwright, as `PrimaryColor.render.test.ts`
 * does. The words are the English ones, so the assertions name what a reader would see.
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

const state = { commits: [] };
window.fxState = state;

const WHEELS = 'color.wheels';
const inst = (id, params = {}, enabled = true) => ({ id, effectId: WHEELS, params, enabled });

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
    onParamPreview: () => {},
    onParamCommit: (patch) => { state.commits.push({ id, patch }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('wheels', inst('wheels')),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__wheel-card-fixture.tsx"></script></body></html>`;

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
      name: 'wheel-card-test-fixture',
      resolveId(id: string) {
        if (id === '/__wheel-card-fixture.tsx') return '\0wheel-card-fixture';
      },
      load(id: string) {
        if (id === '\0wheel-card-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__wheel-card-test__', (_req, res) => {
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
  await page.goto(`${server.resolvedUrls!.local[0]}__wheel-card-test__`);
  await page.locator('[data-fx-card="wheels"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = () => page!.locator('[data-fx-card="wheels"]');

test('each wheel draws its own pad, and each pad has its luma beside it', { timeout: 60_000 }, async () => {
  /* the fixture page carries no stylesheet, so the pads are laid out at zero size: assert on the DOM, not visibility */
  for (const key of ['shadowHue', 'midHue', 'highHue']) {
    const pad = cardOf().locator(`[data-hue-pad="${key}"]`);
    assert.equal(await pad.count(), 1, `${key} is drawn as a pad`);
    assert.equal(await pad.getAttribute('data-hue'), '0', `${key} starts neutral`);
    assert.equal(await pad.getAttribute('data-amount'), '0', `${key} starts at no strength`);
  }
  /* the three luma controls are their own labelled sliders */
  for (const name of ['Shadow luma', 'Midtone luma', 'Highlight luma']) {
    const label = cardOf().getByText(name, { exact: true });
    assert.equal(await label.count(), 1, `${name} is labelled`);
  }
  /* and the paired strength keys are not drawn twice: the pad already carries them */
  assert.equal(await cardOf().getByText('Shadow strength', { exact: true }).count(), 0,
    'the strength lives on the pad, not on a second row');
});

test('a luma slider commits its own parameter in one edit', { timeout: 60_000 }, async () => {
  const slider = cardOf().getByRole('slider', { name: 'Shadow luma' });
  await slider.waitFor();
  await slider.focus();
  await slider.press('ArrowRight');
  await page!.waitForFunction(() => (window as any).fxState.commits.length >= 1);
  const commits = await page!.evaluate(() => (window as any).fxState.commits);
  const last = commits[commits.length - 1]!;
  assert.equal(last.id, 'wheels');
  assert.ok(Object.prototype.hasOwnProperty.call(last.patch, 'shadowLuma'),
    `the luma is written on its own key, got ${JSON.stringify(last.patch)}`);
});

test('every drawn wheel parameter refuses animation, with the reason said', { timeout: 60_000 }, async () => {
  const blocked = cardOf().locator('[data-fx-animation="blocked"]');
  /* six rows are drawn: three pads (each carries its paired strength) and three luma sliders. The registration-level
     check that all nine parameters opt out lives in keyframes.test.ts. */
  assert.equal(await blocked.count(), 6, 'six drawn rows, six refused markers');
  const first = blocked.first();
  assert.equal(await first.isDisabled(), true);
  assert.equal(await first.getAttribute('title'), 'This parameter cannot be animated');
  assert.equal(await first.getAttribute('aria-label'), 'This parameter cannot be animated');
  /* no diamond is offered anywhere on the card: nothing here can be keyframed */
  assert.equal(await cardOf().locator('[data-fx-keyframe]').count(), 0, 'no keyframe diamond is drawn');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
