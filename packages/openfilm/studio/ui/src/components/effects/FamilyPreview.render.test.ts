/**
 * M5-6 — the first batch of the effect families as they are really drawn.
 *
 * The unit tests pin the filter strings; this file asks the harder question: does a browser painting the app's own film
 * DOM actually change the pixels? Each card is composed by the real `composeFxCss` and applied to a media element the
 * way the editor and the renderer apply it, then the screenshot's pixels are read back through the browser's own PNG
 * decoder. One identifiable measurement per family:
 *
 * - ripple displaces the gradient (a sampled pixel moves),
 * - grain and scanlines paint structure a flat red picture did not have,
 * - light leak brightens the corner it names and leaves the opposite corner alone,
 * - posterize collapses a 195-step ramp into its few levels,
 * - duotone lands on the colour the two endpoints define,
 * - negate turns red into cyan.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../../', import.meta.url));

const fixtureModule = `
import { composeFxCss } from '/src/lib/effects/preview-css.ts';
import { EFFECT_IDS } from '/src/lib/effects/defaults.ts';
import '/src/lib/effects/builtins.ts';

/* two pictures: a red ramp (displacement, tone mapping) and flat red (texture, glow) */
const ramp = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = 200; canvas.height = 200;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 200, 0);
  gradient.addColorStop(0, '#000000');
  gradient.addColorStop(1, '#ff0000');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 200, 200);
  return canvas.toDataURL('image/png');
})();
const flat = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = 200; canvas.height = 200;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 200, 200);
  return canvas.toDataURL('image/png');
})();

const chain = (effectId, params) => ({ effects: [{ id: 'family', effectId, params, enabled: true }] });
const paint = (id, src, effectId, params) => {
  const patch = effectId
    ? composeFxCss(chain(effectId, params), { css: '', read: () => undefined, kind: 'image' })
    : { css: null };
  const img = document.querySelector('#' + id + ' img');
  img.src = src;
  img.style.cssText = patch.css ?? '';
};

paint('origRamp', ramp, null, {});
paint('ripple', ramp, EFFECT_IDS.ripple, { amount: 14, wavelength: 20, seed: 7 });
paint('posterize', ramp, EFFECT_IDS.posterize, { levels: 4 });
paint('duotone', ramp, EFFECT_IDS.duotone, { shadowColor: '#000022', highlightColor: '#ffee88', amount: 100 });
paint('origFlat', flat, null, {});
paint('grain', flat, EFFECT_IDS.grain, { amount: 70, size: 1, seed: 3 });
paint('scanlines', flat, EFFECT_IDS.scanlines, { spacing: 8, opacity: 80, direction: 'horizontal' });
paint('scanlinesV', flat, EFFECT_IDS.scanlines, { spacing: 8, opacity: 80, direction: 'vertical' });
paint('leak', flat, EFFECT_IDS.lightLeak, { x: 85, y: 15, size: 60, amount: 80, color: '#ff8a3d' });
paint('negate', flat, EFFECT_IDS.negate, { amount: 100 });
window.fxReady = true;
`;

const ids = ['origRamp', 'ripple', 'posterize', 'duotone', 'origFlat', 'grain', 'scanlines', 'scanlinesV', 'leak', 'negate'];
const divs = ids.map((id) => `<div class="film" id="${id}"><section><img></section></div>`).join('\n');

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}
.film{position:relative;width:200px;height:200px;display:inline-block;vertical-align:top;margin-right:8px;overflow:hidden}
.film section{display:contents}
.film section>img{position:absolute;left:0;top:0;margin:0;width:200px;height:200px;object-fit:contain}
</style></head>
<body>
${divs}
<script type="module" src="/__family-fixture.ts"></script>
</body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'family-test-fixture',
      resolveId(id: string) {
        if (id === '/__family-fixture.ts') return '\0family-fixture';
      },
      load(id: string) {
        if (id === '\0family-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__family-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 2200, height: 320 } });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__family-test__`);
  await page.waitForFunction(() => (window as unknown as { fxReady?: boolean }).fxReady === true);
  await page.waitForTimeout(500);
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

type Pixels = {
  at: (x: number, y: number) => number[];
  column: (x: number) => number[][];
  row: (y: number) => number[][];
  distinctRed: () => number;
};

/** One element's screenshot, decoded in the page; the pixel helpers themselves stay in Node. */
const pixelsOf = async (id: string): Promise<Pixels> => {
  const png = (await page!.locator(`#${id}`).screenshot()).toString('base64');
  const raw = await page!.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: Array.from(data) };
  }, png);
  const at = (x: number, y: number): number[] => {
    const i = (y * raw.width + x) * 4;
    return [raw.data[i]!, raw.data[i + 1]!, raw.data[i + 2]!, raw.data[i + 3]!];
  };
  return {
    at,
    column: (x: number) => Array.from({ length: raw.height }, (_, y) => at(x, y)),
    row: (y: number) => Array.from({ length: raw.width }, (_, x) => at(x, y)),
    distinctRed: () => {
      const seen = new Set<number>();
      for (let x = 0; x < raw.width; x += 1) seen.add(at(x, Math.floor(raw.height / 2))[0]!);
      return seen.size;
    },
  };
};

test('the fixture paints through the real composer with no page errors', async () => {
  assert.deepEqual((page as Page & { fxErrors?: string[] }).fxErrors, []);
});

test('ripple really displaces the ramp', async () => {
  const original = await pixelsOf('origRamp');
  const rippled = await pixelsOf('ripple');
  const before = original.at(100, 100)[0]!;
  const after = rippled.at(100, 100)[0]!;
  assert.ok(Math.abs(after - before) > 4, `centre moved from ${before} to ${after}`);
  /* the filter is a displacement, not a blur: the ramp still spans its range */
  assert.ok(rippled.distinctRed() > 40, 'the displaced ramp keeps many levels');
});

test('posterize collapses the ramp into its levels', async () => {
  const original = await pixelsOf('origRamp');
  const posterized = await pixelsOf('posterize');
  assert.ok(original.distinctRed() > 100, 'the source ramp is continuous');
  assert.ok(posterized.distinctRed() >= 2 && posterized.distinctRed() <= 4, `four levels, saw ${posterized.distinctRed()}`);
});

test('duotone maps the ramp onto the two colours it was given', async () => {
  const duotone = await pixelsOf('duotone');
  /* flat red is luminance 0.2126: shadow #000022 + (highlight #ffee88 − shadow) × 0.2126 */
  assert.ok(Math.abs(duotone.at(195, 100)[0]! - 54) <= 8, `red ${duotone.at(195, 100)[0]}`);
  assert.ok(Math.abs(duotone.at(195, 100)[1]! - 51) <= 8, `green ${duotone.at(195, 100)[1]}`);
  assert.ok(Math.abs(duotone.at(195, 100)[2]! - 56) <= 10, `blue ${duotone.at(195, 100)[2]}`);
  /* the black end lands on the shadow colour, not on black */
  assert.ok(duotone.at(2, 100)[2]! > duotone.at(2, 100)[0]!, 'the shadow end carries the blue endpoint');
});

test('grain adds structure to a flat picture', async () => {
  const flat = await pixelsOf('origFlat');
  const grained = await pixelsOf('grain');
  assert.equal(flat.at(100, 100)[1], 0, 'the source has no green');
  const greens = grained.column(100).map((pixel) => pixel[1]!);
  assert.ok(Math.max(...greens) > 5, `grain painted a green variation, saw max ${Math.max(...greens)}`);
  /* seeded: the same numbers every time */
  assert.deepEqual(grained.at(37, 51), (await pixelsOf('grain')).at(37, 51));
});

test('scanlines darken one row every spacing and leave the gaps', async () => {
  const flat = await pixelsOf('origFlat');
  const lined = await pixelsOf('scanlines');
  assert.equal(flat.at(100, 4)[0], 255);
  const dark = Array.from({ length: 64 }, (_, y) => lined.at(100, y)[0]!)
    .filter((red) => red < 220).length;
  assert.ok(dark >= 8 && dark <= 24, `one dark line per 8 px, saw ${dark} dark rows in 64`);
  const bright = Array.from({ length: 64 }, (_, y) => lined.at(100, y)[0]!)
    .filter((red) => red > 240).length;
  assert.ok(bright > dark, 'most rows stay at full red');

  /* the vertical direction is the same tile turned 90°: dark columns, not rows */
  const vertical = await pixelsOf('scanlinesV');
  const darkColumns = vertical.row(100).slice(0, 64).filter((pixel) => pixel[0]! < 220).length;
  assert.ok(darkColumns >= 8 && darkColumns <= 24, `one dark column per 8 px, saw ${darkColumns} in 64`);
});

test('light leak brightens the corner it names', async () => {
  const flat = await pixelsOf('origFlat');
  const leak = await pixelsOf('leak');
  assert.equal(flat.at(5, 5)[1], 0);
  assert.ok(leak.at(190, 10)[1]! > 40, `top-right green ${leak.at(190, 10)[1]}`);
  assert.ok(leak.at(5, 190)[1]! < 5, `bottom-left green ${leak.at(5, 190)[1]}`);
});

test('negate turns the red picture cyan', async () => {
  const red = await pixelsOf('origFlat');
  const inverted = await pixelsOf('negate');
  assert.deepEqual(red.at(100, 100).slice(0, 3), [255, 0, 0]);
  assert.ok(inverted.at(100, 100)[0]! < 5, 'red goes to zero');
  assert.ok(inverted.at(100, 100)[1]! > 245, 'green goes to full');
  assert.ok(inverted.at(100, 100)[2]! > 245, 'blue goes to full');
});
