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
const inst = (id, enabled = true, params = {}) => ({ id, effectId: HSL, params, enabled });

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
  card('hsl', inst('hsl', true, { satMin: 40, lMin: 20, lMax: 100, lSoft: 0 })),
  card('off', inst('off', false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}
/* the fixture carries no Tailwind sheet, so the overlay's geometry is stated here (as the QA probe did) */
[data-fx-hsl-mask-view]{position:relative;height:64px;width:320px;overflow:hidden}
[data-fx-hsl-mask-image]{position:absolute;inset:0;width:100%;height:100%}
</style></head>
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

/**
 * The pixel census of a screenshot, read back through the browser's own PNG decoder: black, white, the greys in
 * between, the coloured pixels and a digest. A DOM count cannot say whether a mask was really *painted* — the QA's
 * own render test only counted elements, which is how a mask that drew nothing slipped through.
 */
const census = async (png: Buffer) => page!.evaluate(async (base64) => {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let black = 0, white = 0, grey = 0, coloured = 0, transparent = 0, digest = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!, a = data[i + 3]!;
    if (a < 255) transparent += 1;
    if (r !== g || g !== b) coloured += 1;
    else if (r === 0) black += 1;
    else if (r === 255) white += 1;
    else grey += 1;
    digest = (digest * 31 + r + g * 7 + b * 13) % 2147483647;
  }
  return { black, white, grey, coloured, transparent, total: data.length / 4, digest };
}, png.toString('base64'));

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

/* ── M3-5 fix: the gates the QA report asked for ── */

/**
 * I-M3-5-03, **mode gate**: the *first* subtract click must already subtract. The old handler called `setMode(kind)`
 * and `pick()` in one tick, so `pick()` closed over the previous mode and the first subtract behaved like an add
 * (the QA measured a half-width of 120, the add branch's value, where the subtract branch writes 30).
 */
test('M3-5 fix I-M3-5-03: the very first subtract click takes the subtract branch', { timeout: 60_000 }, async () => {
  /* a fresh page, so the mode is still the initial 'add' */
  await page!.reload();
  await page!.locator('[data-fx-card="hsl"]').waitFor();
  await page!.evaluate(() => { (window as any).fxState.commits = []; });
  await cardOf('hsl').locator('[data-fx-hsl-pick="subtract"]').click();
  const state = await page!.evaluate(() => (window as any).fxState);
  assert.equal(state.commits.length, 1, 'one pick is exactly one commit');
  const patch = state.commits[0]!.patch;
  /* the add branch would have widened the band to 120 (the green is 120° away); the subtract branch leaves the
     band at 30, because a colour that was never inside may not widen the selection */
  assert.equal(patch.hueWidth, 30, 'the subtract branch wrote the band it found');
  assert.notEqual(patch.hueWidth, 120, 'the add branch would have written 120');
});

/**
 * I-M3-5-04, **declaration gate**: the browser must keep the mask's `background-image`. The data URL carries spaces
 * and single quotes, so an unquoted `url()` token was dropped whole and the computed value stayed `none`.
 */
test('M3-5 fix I-M3-5-04: the mask image keeps a background the browser accepts', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  if (await card.locator('[data-fx-hsl-mask]').getAttribute('data-fx-hsl-mask') === 'off') {
    await card.locator('[data-fx-hsl-mask]').click();
  }
  const image = card.locator('[data-fx-hsl-mask-image]');
  assert.equal(await image.count(), 1, 'the mask image is drawn');
  const computed = await image.evaluate((el) => getComputedStyle(el).backgroundImage);
  assert.notEqual(computed, 'none', 'the browser did not drop the declaration');
  assert.match(computed, /^url\("data:image\/svg\+xml,/, 'the data URL is quoted, as a CSS url() token must be');
});

/**
 * I-M3-5-05, **pixel gate**: the mask must really paint a black and white diagram — white where the selection takes,
 * black where it does not, and not one coloured pixel.
 */
test('M3-5 fix I-M3-5-05: the mask paints black and white, never colour', { timeout: 60_000 }, async () => {
  const card = cardOf('hsl');
  if (await card.locator('[data-fx-hsl-mask]').getAttribute('data-fx-hsl-mask') === 'off') {
    await card.locator('[data-fx-hsl-mask]').click();
  }
  const image = card.locator('[data-fx-hsl-mask-image]');
  const pixels = await census(await image.screenshot());
  assert.ok(pixels.total > 1000, `the mask has pixels, got ${pixels.total}`);
  assert.ok(pixels.black > 0, `unselected is black, got ${pixels.black}`);
  assert.ok(pixels.white > 0, `selected is white, got ${pixels.white}`);
  assert.equal(pixels.coloured, 0, `not one pixel may be coloured, got ${pixels.coloured}`);
});
