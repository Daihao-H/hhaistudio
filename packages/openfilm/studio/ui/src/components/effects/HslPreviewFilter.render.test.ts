/**
 * M3-5 fix: the lightness band has to reach the **picture**, not only the mask.
 *
 * Before the fix `lMin`/`lMax`/`lSoft` were read by nobody in `hslPart`: `L=0–100` and `L=60–80` produced
 * byte-identical SVGs, so the mask could say "not selected" while the picture was still being shifted. Only a
 * pixel can prove that a band changed what the browser paints, so this file filters the very same colour wheel with
 * two bands and compares the two renderings pixel by pixel.
 *
 * No studio page is needed here: the preview is CSS-baked, so a `filter: url("data:image/svg+xml,…")` on a plain
 * element is exactly what the film iframe receives.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright-core';
import { hslPart } from '../../lib/effects/color-filter.ts';

const WHEEL = 'conic-gradient(from 0deg, #ff0000 0deg, #ffff00 60deg, #00ff00 120deg, #00ffff 180deg, '
  + '#0000ff 240deg, #ff00ff 300deg, #ff0000 360deg)';

let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
  page = await context.newPage();
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
});

/** Two PNGs, compared pixel by pixel inside the browser that produced them. */
const difference = async (first: Buffer, second: Buffer) => page!.evaluate(async ([left, right]) => {
  const read = async (base64: string): Promise<Uint8ClampedArray> => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const [a, b] = [await read(left), await read(right)];
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) differing += 1;
  }
  return { differing, total: a.length / 4 };
}, [first.toString('base64'), second.toString('base64')] as [string, string]);

test('M3-5 fix I-M3-5-02: the lightness band changes the pixels the preview paints', { timeout: 120_000 }, async () => {
  const wide = hslPart({ hueCenter: 0, shiftHue: 60, lMin: 0, lMax: 100, lSoft: 0 })!;
  const narrow = hslPart({ hueCenter: 0, shiftHue: 60, lMin: 60, lMax: 80, lSoft: 0 })!;
  assert.ok(wide && narrow, 'a real shift writes a part');
  assert.notEqual(wide.args, narrow.args, 'the two bands write different SVGs');

  await page!.setContent(
    '<div id="wide" style="width:200px;height:200px"></div>'
    + '<div id="narrow" style="width:200px;height:200px"></div>'
    + '<div id="plain" style="width:200px;height:200px"></div>',
  );
  /* the filter goes in through the CSSOM: a data URL carries quotes, and an HTML attribute would end at the first one */
  await page!.evaluate(([wheel, wideFilter, narrowFilter]) => {
    const paint = (id: string, filter: string | null): void => {
      const element = document.getElementById(id)!;
      element.style.background = wheel;
      if (filter) element.style.setProperty('filter', filter);
    };
    paint('wide', wideFilter);
    paint('narrow', narrowFilter);
    paint('plain', null);
  }, [WHEEL, `url(${wide.args})`, `url(${narrow.args})`] as [string, string, string]);
  const shot = async (id: string): Promise<Buffer> => page!.locator(`#${id}`).screenshot();
  const wideShot = await shot('wide');
  const narrowShot = await shot('narrow');
  const plainShot = await shot('plain');

  const band = await difference(wideShot, narrowShot);
  assert.ok(band.total > 1000, `the wheel has pixels, got ${band.total}`);
  assert.ok(
    band.differing > band.total / 100,
    `the lightness band must change the picture, only ${band.differing} of ${band.total} pixels differ`,
  );

  /* the filter really is at work: an unfiltered wheel is neither of the two */
  const plain = await difference(wideShot, plainShot);
  assert.ok(plain.differing > band.total / 10, `the preview filter is applied, only ${plain.differing} pixels differ`);
});
