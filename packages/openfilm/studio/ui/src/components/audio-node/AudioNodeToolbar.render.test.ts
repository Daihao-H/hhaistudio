/**
 * The floating audio toolbar, as a browser really draws it — the things a pure-function test cannot answer.
 *
 *   1. **The first time it appears, it is centred on its clip.** The bar is drawn only once it has an anchor, and the
 *      width it is centred by is measured by a `ResizeObserver` that can only attach once the bar is in the document.
 *      If the observer never attaches, the bar is placed as though it were zero pixels wide — its *left edge* lands on
 *      the clip's centre and the bar sits beside the clip instead of over it. That is a matter of when the observer
 *      attaches, so only a browser can say whether it happened.
 *
 *   2. **The fold applies the first time the bar opens in a window too narrow for it.** The width the fold is decided
 *      from is measured, not known in advance — and a window too narrow for the bar is exactly the window where
 *      nobody gets to measure it in a wide one first. If that measured width does not make the bar decide again, the
 *      bar stays out in full and overflows the window until something else happens to re-draw it.
 *
 * Both are read off the drawn bar: where it is, how wide it is, and how many buttons it shows.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, type Browser, type Page } from 'playwright-core';

const uiRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** The room kept free at the window's sides — the same number the placement uses (TOOLBAR_SAFE). */
const SAFE = 12;

/*
 * Two fixtures draw the toolbar the way its two lives go now:
 *
 *  - `bar`: the bar body itself, asked for explicitly (`setVisible(true)` — the timeline never raises it any more,
 *    the clip disc carries the actions, but the bar's own drawing is kept and this is what tests its geometry).
 *  - `hidden`: a bar that stays hidden while a disc sector's popover is open — the popover must still render, and
 *    still be placed over the clip, with the bar's stated full width standing in for the width nobody measured.
 */
const barFixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AudioNodeToolbar, TOOLBAR_FULL_WIDTH } from '/src/components/audio-node/AudioNodeToolbar.tsx';
import { useAudioNodeToolbar } from '/src/lib/audio-node/audio-toolbar-store.ts';
import '/src/globals.css';

const clip = document.getElementById('clip');

const lookup = {
  clip: () => clip,
  scroller: () => null,
};

function App() {
  React.useEffect(() => {
    /* the timeline's own way of keeping the toolbar: the clip is picked (it never shows the bar itself) */
    useAudioNodeToolbar.getState().select(['clip-1']);
    /* the fixture asks for the bar directly, to test the bar's own geometry */
    useAudioNodeToolbar.getState().setVisible(true);
  }, []);
  return React.createElement(AudioNodeToolbar, {
    lookup,
    anchorKey: 'fixture',
    context: { count: 1, locked: false, missing: false, cachedWave: true },
    onAction: () => {},
  });
}

createRoot(document.getElementById('root')).render(React.createElement(App));
window.fixtureReady = true;
/* the bar's own floor for the full width, read by the test so the band it walks is the bar's own band */
window.fixtureFullWidth = TOOLBAR_FULL_WIDTH;
`;

const hiddenFixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AudioNodeToolbar } from '/src/components/audio-node/AudioNodeToolbar.tsx';
import { useAudioNodeToolbar } from '/src/lib/audio-node/audio-toolbar-store.ts';
import '/src/globals.css';

const clip = document.getElementById('clip');

const lookup = {
  clip: () => clip,
  scroller: () => null,
};

function App() {
  React.useEffect(() => {
    /* the app's own way now: the clip is picked and the bar stays hidden; a disc sector raised the popover */
    useAudioNodeToolbar.getState().select(['clip-1']);
    useAudioNodeToolbar.getState().openPopover('stem');
  }, []);
  return React.createElement(AudioNodeToolbar, {
    lookup,
    anchorKey: 'fixture',
    context: { count: 1, locked: false, missing: false, cachedWave: true },
    onAction: () => {},
    popover: React.createElement('div', { style: { width: 260, height: 120 } }, 'stem form'),
  });
}

createRoot(document.getElementById('root')).render(React.createElement(App));
window.fixtureReady = true;
`;

const fixture = (script: string) => `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}
#clip{position:absolute;left:300px;top:420px;width:160px;height:60px;background:#333;border-radius:4px}
</style></head><body><div id="clip"></div><div id="root"></div><script type="module" src="${script}"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;

/** The console messages that are about a resource, not about the bar: the worktree's shared font files are refused by Vite. */
const isFontNoise = (text: string) => /403|fontsource|\.woff2?/i.test(text);

async function openFixture(viewport: { width: number; height: number }, variant: 'bar' | 'hidden' = 'bar') {
  const context = await browser!.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !isFontNoise(message.text())) errors.push(message.text()); });
  const path = variant === 'hidden' ? '__audio-toolbar-test-hidden__' : '__audio-toolbar-test__';
  await page.goto(`${server!.resolvedUrls!.local[0]}${path}`);
  await page.waitForFunction(() => (window as unknown as { fixtureReady?: boolean }).fixtureReady === true, undefined, { timeout: 30_000 })
    .catch((cause) => {
      throw new Error(`the fixture did not come up: ${cause instanceof Error ? cause.message : String(cause)}\nerrors: ${errors.join(' | ')}`);
    });
  return {
    page,
    errors,
    close: async () => { await context.close(); },
  };
}

/** Where the bar is, how wide it is, and how many buttons it shows. */
interface BarFacts {
  left: number;
  right: number;
  width: number;
  centre: number;
  clipCentre: number;
  items: number;
  hasMore: boolean;
}

const barFacts = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector('[data-audio-node-toolbar]');
  const clip = document.getElementById('clip');
  if (!bar || !clip) return null;
  const b = bar.getBoundingClientRect();
  const c = clip.getBoundingClientRect();
  return {
    left: b.left,
    right: b.right,
    width: b.width,
    centre: b.left + b.width / 2,
    clipCentre: c.left + c.width / 2,
    items: document.querySelectorAll('[data-toolbar-item]').length,
    hasMore: Boolean(document.querySelector('[data-toolbar-item="more"]')),
  };
}) as Promise<BarFacts | null>;

/**
 * The bar, once it has stopped moving.
 *
 * The bar is drawn once before it has been measured and once after the fold has been decided, so the first reading is
 * often the wrong one: the bar is briefly out in full and then folds. Waiting for the *width to hold still* is what
 * makes the reading the settled one — a bar that is going to fold has not settled yet.
 */
async function settledBar(page: Page): Promise<BarFacts | null> {
  await page.waitForSelector('[data-audio-node-toolbar]', { timeout: 15_000 });
  let last: BarFacts | null = null;
  let stable = 0;
  for (let i = 0; i < 60; i += 1) {
    const facts = await barFacts(page);
    if (facts && last && Math.abs(facts.width - last.width) < 0.5 && Math.abs(facts.right - last.right) < 0.5) {
      stable += 1;
      if (stable >= 3) return facts;
    } else {
      stable = 0;
    }
    last = facts;
    await page.waitForTimeout(100);
  }
  return last;
}

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [tailwind(), {
      name: 'audio-toolbar-test-fixture',
      resolveId(id: string) {
        if (id === '/__audio-toolbar-fixture.tsx') return '\0audio-toolbar-fixture';
        if (id === '/__audio-toolbar-hidden-fixture.tsx') return '\0audio-toolbar-hidden-fixture';
      },
      load(id: string) {
        if (id === '\0audio-toolbar-fixture') return barFixtureModule;
        if (id === '\0audio-toolbar-hidden-fixture') return hiddenFixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__audio-toolbar-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture('/__audio-toolbar-fixture.tsx'));
        });
        vite.middlewares.use('/__audio-toolbar-test-hidden__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture('/__audio-toolbar-hidden-fixture.tsx'));
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

test('audio toolbar: the first time it appears it is centred on its clip, not beside it', { timeout: 60_000 }, async () => {
  const { page, errors, close } = await openFixture({ width: 1440, height: 900 });
  try {
    /* the bar settles once the observer has measured it; until then it is placed as though it were zero wide */
    await page.waitForFunction(() => {
      const bar = document.querySelector('[data-audio-node-toolbar]');
      const clip = document.getElementById('clip');
      if (!bar || !clip) return false;
      const b = bar.getBoundingClientRect();
      const c = clip.getBoundingClientRect();
      return Math.abs((b.left + b.width / 2) - (c.left + c.width / 2)) < 2;
    }, undefined, { timeout: 15_000 });
    const facts = await barFacts(page);
    assert.ok(facts, 'the bar is drawn');
    assert.ok(facts.width > 0, `the bar was measured, not placed as zero wide (got ${facts.width})`);
    assert.ok(
      Math.abs(facts.centre - facts.clipCentre) < 2,
      `the bar is centred on its clip (bar centre ${facts.centre}, clip centre ${facts.clipCentre})`,
    );
    assert.deepEqual(errors, [], 'the fixture has no browser errors');
  } finally {
    await close();
  }
});

test('audio toolbar: it folds the first time it opens in a window too narrow for it', { timeout: 600_000 }, async () => {
  /* how wide the bar is when all seven buttons are out — measured, because it is the width of the words */
  const wide = await openFixture({ width: 1440, height: 900 });
  let full: number;
  let floor: number;
  try {
    const facts = await settledBar(wide.page);
    assert.ok(facts, 'the bar is drawn');
    full = facts.width;
    floor = await wide.page.evaluate(() => (window as unknown as { fixtureFullWidth: number }).fixtureFullWidth);
    assert.equal(facts.items, 7, 'in a wide window all seven are out');
    assert.equal(facts.hasMore, false, 'and nothing is folded away');
    assert.ok(full > 100, `the bar has a width to be narrow of (got ${full})`);
    assert.ok(floor > 0, `the bar's own floor for the full width is known (got ${floor})`);
  } finally {
    await wide.close();
  }

  /*
   * The windows that show the difference are the ones whose room is less than the bar's real width: too narrow for
   * it, so it has to fold — and the fold can only be decided from a width it has measured, which is exactly what a
   * window too narrow for the bar does not allow to be measured in a wide one first.
   *
   * The band is worked out from the measurements, not written here: the font that is installed decides how wide the
   * words are, and the bar's own floor for the full width is read out of the bar itself. The band is the windows
   * whose room is between the floor (the bar starts out in full) and the real width (the bar does not fit).
   *
   * **Every width in the band is walked, one pixel at a time.** Whether a given width ends up folded depends on the
   * order the measurements and the draws come in, and that order turns on the width: a walk that skipped widths
   * would step over the very ones that break. A walk in steps of 6 from a band that starts at 494 was tried and
   * missed all of them — it lands only on widths that are 2 or 8 more than a multiple of 12, and the widths that
   * stayed out in full were 504, 516, 528, 540, 552, 564, 576 and 578.
   */
  const narrowest = Math.floor(floor) + SAFE * 2;
  const widest = Math.ceil(full) + SAFE * 2;
  assert.ok(widest > narrowest, `there is a band of windows to walk (${narrowest}…${widest})`);

  for (let width = narrowest; width <= widest; width += 1) {
    const room = width - SAFE * 2;
    const narrow = await openFixture({ width, height: 900 });
    try {
      const facts = await settledBar(narrow.page);
      assert.ok(facts, `the bar is drawn in a ${width}px window`);

      /*
       * The rule itself, in the form that does not depend on how the bar got there: a bar is never drawn wider than
       * the room it has. A bar that stays out in full where it does not fit overflows the window — which is what a
       * fold threshold that was written into a ref (and so never made the bar decide again) produces.
       */
      assert.ok(
        facts.width <= room + 1,
        `the bar fits the room it has in a ${width}px window (bar ${facts.width}px, room ${room}px, folded ${facts.hasMore})`,
      );
      assert.ok(
        facts.right <= width - SAFE + 1,
        `the bar stays inside the safe margin in a ${width}px window (right edge ${facts.right}, margin ends at ${width - SAFE})`,
      );

      /*
       * And a room narrower than the bar's real width means the bar has folded: the last three are away. A pixel of
       * slack is left on purpose — the bar's width is measured to a fraction of a pixel, and a window whose room is
       * within a pixel of the bar's width is one where the bar fits as it is.
       */
      if (room + 1 < full) {
        assert.ok(
          facts.hasMore,
          `the bar folds in a ${width}px window, whose room (${room}px) is less than the bar (${full}px)`,
        );
      }
      assert.deepEqual(narrow.errors, [], 'the fixture has no browser errors');
    } finally {
      await narrow.close();
    }
  }
});

test('audio toolbar: with the bar hidden a disc sector’s popover still renders, over the clip, roughly centred', { timeout: 60_000 }, async () => {
  const { page, errors, close } = await openFixture({ width: 1440, height: 900 }, 'hidden');
  try {
    /* the bar itself is never drawn: the clip disc carries the actions now */
    await page.waitForFunction(() => !document.querySelector('[data-audio-node-toolbar]'), undefined, { timeout: 15_000 });
    /* the popover is measured offscreen first, then placed over the clip on the next layout pass */
    await page.waitForFunction(() => {
      const popover = document.querySelector('[data-audio-node-popover]');
      return Boolean(popover) && popover!.getBoundingClientRect().left > -100;
    }, undefined, { timeout: 15_000 });
    const facts = await page.evaluate(() => {
      const popover = document.querySelector('[data-audio-node-popover]')!;
      const clip = document.getElementById('clip')!;
      const p = popover.getBoundingClientRect();
      const c = clip.getBoundingClientRect();
      return { left: p.left, width: p.width, bottom: p.bottom, clipCentre: c.left + c.width / 2, clipTop: c.top };
    });
    /* the placement is drawn from the bar's stated full width (470), since nothing measures a bar that is never
       out: the popover's left edge is where a bar centred on the clip would start — clipCentre − 470/2 */
    assert.ok(
      Math.abs(facts.left - (facts.clipCentre - 235)) < 2,
      `the popover hangs from a bar centred on the clip (left ${facts.left}, expected ${facts.clipCentre - 235})`,
    );
    assert.ok(facts.bottom <= facts.clipTop, `the popover sits above the clip (bottom ${facts.bottom}, clip top ${facts.clipTop})`);
    assert.deepEqual(errors, [], 'the fixture has no browser errors');
  } finally {
    await close();
  }
});
