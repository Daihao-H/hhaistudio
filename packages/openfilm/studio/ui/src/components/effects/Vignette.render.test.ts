/**
 * M3-7's parametric vignette, as it is really drawn: a browser paints a clip the way the app paints it — the media
 * element itself (`section > img`, `object-fit: contain`) — with the very CSS the composer produces, and the pixels are
 * read back through the browser's own PNG decoder.
 *
 * A DOM count could not answer the three questions this file asks:
 *   - does the ramp really darken the picture, or is it a string that merely looks right?
 *   - does the *old* card (a project that carries `amount` alone) still render exactly as it did before M3-7?
 *   - do the new parameters really move the falloff, and does the centre highlight really lift the middle?
 *
 * The film DOM is the app's own: the clip element **is** the media element, and a replaced element paints its content
 * over its background — which is why the parametric ramp has to ride a filter part (see lib/effects/vignette.ts).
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

/* a plain red picture, so every painted pixel says what it means */
const picture = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = 200; canvas.height = 200;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(0, 0, 200, 200);
  return canvas.toDataURL('image/png');
})();

const chain = (params) => ({ effects: [{ id: 'v', effectId: EFFECT_IDS.vignette, params, enabled: true }] });

const paint = (id, params) => {
  const patch = composeFxCss(chain(params), { css: '', read: () => undefined, kind: 'image' });
  const img = document.querySelector('#' + id + ' img');
  img.src = picture;
  img.style.cssText = patch.css ?? '';
  return patch;
};

/* M3-7: the legacy card (amount alone) keeps the old inset shadow; the parametric one rides the filter part */
window.fxLegacy = paint('legacy', { amount: 60 });
window.fxParametric = paint('parametric', { amount: 60, centerX: 30 });
window.fxHighlight = paint('highlight', { amount: 0, centerHighlight: 60 });
window.fxReady = true;
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}
/* the app's own film DOM: the clip element is the media element, and the section is display:contents */
.film{position:relative;width:200px;height:200px;display:inline-block;vertical-align:top;margin-right:8px;overflow:hidden}
.film section{display:contents}
.film section>img{position:absolute;left:0;top:0;margin:0;width:200px;height:200px;object-fit:contain}
</style></head>
<body>
<div class="film" id="legacy"><section><img></section></div>
<div class="film" id="parametric"><section><img></section></div>
<div class="film" id="highlight"><section><img></section></div>
<script type="module" src="/__vignette-fixture.ts"></script>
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
      name: 'vignette-test-fixture',
      resolveId(id: string) {
        if (id === '/__vignette-fixture.ts') return '\0vignette-fixture';
      },
      load(id: string) {
        if (id === '\0vignette-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__vignette-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 900, height: 400 } });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__vignette-test__`);
  await page.waitForFunction(() => (window as unknown as { fxReady?: boolean }).fxReady === true);
  await page.waitForTimeout(400);
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

/** The pixels at a few places of a screenshot, read back through the browser's own PNG decoder. */
const pixelsAt = async (id: string): Promise<{
  centre: number[]; left: number[]; right: number[]; corner: number[];
}> => {
  const png = await page!.locator(`#${id}`).screenshot();
  return page!.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
    return {
      centre: at(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2)),
      left: at(4, Math.floor(canvas.height / 2)),
      right: at(canvas.width - 5, Math.floor(canvas.height / 2)),
      corner: at(3, 3),
    };
  }, png.toString('base64'));
};

test('M3-7: the parametric vignette really darkens the picture, and the centre really moves', { timeout: 60_000 }, async () => {
  const pixels = await pixelsAt('parametric');
  /* the picture is plain red: a painted vignette is a darker red */
  assert.ok(pixels.centre[0]! < 255, `the middle is darkened, got ${JSON.stringify(pixels.centre)}`);
  assert.ok(pixels.centre[0]! > 60, `the middle is not black either, got ${JSON.stringify(pixels.centre)}`);
  assert.ok(pixels.corner[0]! < pixels.centre[0]!, `the corner is darker than the middle, got ${JSON.stringify(pixels)}`);
  /* the centre was moved to 30 % of the frame, so the right edge is the dark one */
  assert.ok(pixels.right[0]! < pixels.left[0]!, `the right edge is darker than the left, got ${JSON.stringify(pixels)}`);
  /* nothing but the vignette: the picture stays red */
  assert.deepEqual(pixels.centre.slice(1), [0, 0], 'the picture is still red');
});

test('M3-7: a project that carries only the amount renders exactly as it did before', { timeout: 60_000 }, async () => {
  const legacy = await page!.evaluate(() => (window as unknown as { fxLegacy: { css: string | null } }).fxLegacy.css);
  /* the old shape, byte for byte: the migration changes no pixel */
  assert.equal(legacy, 'box-shadow: inset 0px 0px 92px 30px #000000');
  const pixels = await pixelsAt('legacy');
  assert.deepEqual(pixels.centre, [255, 0, 0], 'the legacy card paints the picture as it was');
  assert.deepEqual(pixels.corner, [255, 0, 0], 'the legacy card changes no pixel of the picture');
});

test('M3-7: the centre highlight lifts the middle of the picture', { timeout: 60_000 }, async () => {
  const pixels = await pixelsAt('highlight');
  assert.ok(pixels.centre[1]! > 40, `the middle is lifted, got ${JSON.stringify(pixels.centre)}`);
  assert.ok(pixels.centre[1]! > pixels.corner[1]!, 'the glow is in the middle, not in the corner');
});

test('M3-7: the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
