/**
 * M3-8's before/after comparison, as it is really drawn and really read: a browser mounts the panel the app mounts, a
 * hand presses its Before / After buttons, and the pixels of both the picture and the scope are read back through the
 * browser's own decoder.
 *
 * A DOM count could not answer the three questions this file asks (TR-M3-8.1):
 *   - does the "before" side really show the picture without its effects, and the "after" side with them?
 *   - does the scope really re-read for the side on screen, and read the frame the player shows — retime included?
 *   - does flipping the comparison write anything at all: a parameter, the document, an api that is not a read?
 *
 * The panel is the app's own (`components/scopes/ScopesPanel.tsx`) and the look it is handed is the one the app's own
 * `paintedLookOf` computes for the clip in hand. `@/api` is this page's own stand-in for the server: it applies the
 * clip's CSS grade to the frame and analyses the pixels, and it refuses every call that is not a read. It is **not** the
 * real server: the real one (`studio/server/scope-frame.mjs`) draws the frame in a browser — that is what draws an SVG
 * filter part — while here the fixture's look is a plain CSS function, which the canvas draws the same way the
 * compositor does (measured: 0 differing bytes). What this page has to match is the *shape* of what the real server
 * reports: names only, never a data URL, and the declarations the scopes cannot read said to be unread. The clips are
 * frozen: a write anywhere on the path would throw.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../../', import.meta.url));
const srcRoot = fileURLToPath(new URL('../../../src', import.meta.url));

/** The page's server: the scopes' read, and nothing else. Plain JS — a virtual module is not compiled. */
const fakeApiModule = `
const asks = [];
const calls = [];
window.fxAsks = asks;
window.fxCalls = calls;

const SIZE = 64;
const BINS = 64;

const b64 = (bytes) => { let text = ''; for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]); return btoa(text); };
const u16 = (counts) => { const out = new Uint16Array(counts.length); for (let i = 0; i < counts.length; i += 1) out[i] = counts[i]; return b64(new Uint8Array(out.buffer)); };
const u32 = (counts) => { const out = new Uint32Array(counts.length); for (let i = 0; i < counts.length; i += 1) out[i] = counts[i]; return b64(new Uint8Array(out.buffer)); };

/* the server's job: the frame as the clip's CSS grade leaves it, then the counts the panel draws.
   What it reports follows the real server's shape (studio/server/scope-frame.mjs): a filter part's NAME — never the
   data URL itself — and, of the declarations the scopes cannot read, only those that change the picture. A filter
   reference the page cannot draw (a filter that is not there, a data URL that is not an SVG, a data URL SVG without a
   fragment) is unread: the browser paints the frame without it, so the scopes say so instead of calling it applied. */
const UNREAD = ['opacity', 'box-shadow', 'outline', 'outline-offset', 'mix-blend-mode', 'clip-path', 'mask', 'mask-image', 'backdrop-filter', 'background', 'background-image', 'background-blend-mode'];

/* a style's declarations, one by one: a ';' inside quotes or brackets does not end one */
const declarationsOf = (style) => {
  const out = [];
  let depth = 0, quote = '', from = 0;
  for (let i = 0; i < style.length; i += 1) {
    const ch = style[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { out.push(style.slice(from, i)); from = i + 1; }
  }
  out.push(style.slice(from));
  return out.map((part) => part.trim()).filter(Boolean).map((part) => {
    const colon = part.indexOf(':');
    return colon > 0 ? [part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()] : [part.toLowerCase(), ''];
  });
};

/* a filter value's parts: a space inside quotes or brackets does not separate them */
const partsOf = (value) => {
  const out = [];
  let depth = 0, quote = '', from = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (/\\s/.test(ch) && depth === 0) { out.push(value.slice(from, i)); from = i + 1; }
  }
  out.push(value.slice(from));
  return out.map((part) => part.trim()).filter(Boolean);
};

/* a data URL SVG that really carries the filter it names */
const svgCarries = (inner, id) => {
  const at = inner.search(/data:image\\/svg\\+xml/i);
  if (at < 0) return false;
  const comma = inner.indexOf(',', at);
  if (comma < 0) return false;
  const head = inner.slice(at, comma);
  let payload = inner.slice(comma + 1).split('#')[0];
  if (/;base64/i.test(head)) { try { payload = atob(payload); } catch { return false; } }
  else { try { payload = decodeURIComponent(payload); } catch { /* a stray % is no reason to give the SVG up */ } }
  if (!/<svg[\\s>]/i.test(payload)) return false;
  if (!id) return false;
  return payload.includes(id);
};

/* one part: its name, and whether the page can draw it at all — the real server's rule, part for part */
const partOf = (part) => {
  const url = /^url\\(\\s*([\\s\\S]*)\\s*\\)$/i.exec(part);
  if (url) {
    const inner = url[1].trim().replace(/^["']|["']$/g, '');
    const hash = inner.lastIndexOf('#');
    if (!/^data:/i.test(inner)) return { name: 'url(' + (hash >= 0 ? inner.slice(hash) : '…') + ')', readable: false };
    let id = hash >= 0 ? inner.slice(hash + 1) : '';
    try { id = decodeURIComponent(id); } catch { /* the id stays as it is written */ }
    if (!id) return { name: 'svg filter', readable: false };
    return { name: 'svg filter ' + id, readable: svgCarries(inner, id) };
  }
  const fn = /^([a-z-]+)\\s*\\(/i.exec(part);
  return { name: fn ? fn[1].toLowerCase() : part.slice(0, 40), readable: true };
};

const analyse = (ask) => {
  const css = typeof ask.style === 'string' ? ask.style : '';
  const applied = [];
  const skipped = [];
  let filter = 'none';
  for (const [prop, value] of declarationsOf(css)) {
    if (prop === 'filter') {
      if (value && value.toLowerCase() !== 'none') {
        const parts = partsOf(value).map(partOf);
        const unread = parts.filter((part) => !part.readable);
        /* a reference the page cannot draw: the browser paints the frame without it, so the scopes cannot read it */
        if (unread.length) skipped.push(...unread.map((part) => part.name));
        else { filter = value; applied.push(...parts.map((part) => part.name)); }
      }
      continue;
    }
    if (UNREAD.includes(prop)) skipped.push(prop);
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE; canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.filter = filter;
  ctx.fillStyle = window.fxFrame || '#802020';
  ctx.fillRect(0, 0, SIZE, SIZE);
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const wave = new Array(SIZE * BINS).fill(0);
  const parade = { r: new Array(SIZE * BINS).fill(0), g: new Array(SIZE * BINS).fill(0), b: new Array(SIZE * BINS).fill(0) };
  const hist = { r: new Array(256).fill(0), g: new Array(256).fill(0), b: new Array(256).fill(0), luma: new Array(256).fill(0) };
  const vector = new Array(SIZE * SIZE).fill(0);
  let sampled = 0;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const i = (y * SIZE + x) * 4;
      const r = px[i]; const g = px[i + 1]; const b = px[i + 2];
      sampled += 1;
      const luma = Math.max(0, Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
      const bin = (value) => Math.min(BINS - 1, Math.floor((value / 256) * BINS));
      wave[x * BINS + bin(luma)] += 1;
      parade.r[x * BINS + bin(r)] += 1;
      parade.g[x * BINS + bin(g)] += 1;
      parade.b[x * BINS + bin(b)] += 1;
      hist.r[r] += 1; hist.g[g] += 1; hist.b[b] += 1; hist.luma[luma] += 1;
      const cb = ((b - luma) * 0.5389) / 255 + 0.5;
      const cr = ((r - luma) * 0.635) / 255 + 0.5;
      const vx = Math.max(0, Math.min(SIZE - 1, Math.floor(cb * SIZE)));
      const vy = Math.max(0, Math.min(SIZE - 1, Math.floor((1 - cr) * SIZE)));
      vector[vy * SIZE + vx] += 1;
    }
  }
  return {
    width: SIZE, height: SIZE, step: 1, rowStep: 1, sampled, columns: SIZE,
    colorSpace: ask.colorSpace || 'rec709', inputRange: ask.inputRange || 'full', reference: 'rec709',
    applied, skipped, elapsedMs: 0,
    waveform: { bins: BINS, columns: SIZE, data: u16(wave) },
    rgbParade: { bins: BINS, columns: SIZE, r: u16(parade.r), g: u16(parade.g), b: u16(parade.b) },
    vectorscope: { size: SIZE, data: u32(vector) },
    histogram: { r: u32(hist.r), g: u32(hist.g), b: u32(hist.b), luma: u32(hist.luma) },
  };
};

/* the report this page's server gives, for a look of one's own: the test asks it directly about the references it
   cannot draw */
window.fxAnalyse = analyse;

const reads = {
  scopes: (id, ask, signal) => new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    asks.push({ id, ask: { ...ask } });
    const report = analyse(ask);
    setTimeout(() => {
      if (signal && signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      resolve(report);
    }, 0);
  }),
};

export const api = new Proxy({}, {
  get(_target, prop) {
    if (typeof prop !== 'string' || prop === 'then') return undefined;
    return (...args) => {
      calls.push(prop);
      const read = reads[prop];
      if (!read) throw new Error('the comparison reached for an api that is not a read: ' + prop);
      return read(...args);
    };
  },
});
`;

/** The stage under test: the picture the player paints, and the panel beside it. Plain JS — see above. */
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ScopesPanel } from '/src/components/scopes/ScopesPanel.tsx';
import { scopeFrameMs, paintedLookOf } from '/src/lib/effects/color-compare.ts';
import { EFFECT_IDS } from '/src/lib/effects/defaults.ts';
import '/src/lib/effects/builtins.ts';

/* one plain dark red picture, so every painted pixel says what it means */
window.fxFrame = '#802020';
const picture = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = window.fxFrame;
  ctx.fillRect(0, 0, 64, 64);
  return canvas.toDataURL('image/png');
})();

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
};

const chain = { effects: [{ id: 'e1', effectId: EFFECT_IDS.brightness, params: { amount: 50 }, enabled: true }] };

/* a clip that starts at film second 2, from source second 10, at twice its speed: the frame on screen at film second 3
   is source second 12, and not the source 11 an unretimed clip would show */
const clipA = deepFreeze({ id: 'a', src: 'clip-a.mp4', at: 2, time: [10, 20], speed: 2, fx: chain });
/* the same clip with a style of its own: the before side is that style, byte for byte */
const clipB = deepFreeze({ id: 'b', src: 'clip-b.mp4', at: 2, time: [10, 20], speed: 2, style: 'opacity: 0.8', fx: chain });
/* a clip whose time is remapped: the film plays 0..4 s of it, the source behind it is 0..8 s (M3-8: I-M3-8-01).
   It has no trim of its own — the shape a clip gets when it is dropped in — so the frame on screen can only be found
   with the file's own length, as the player finds it (M3-8: I-M3-8-02) */
const clipC = deepFreeze({
  id: 'c', src: 'clip-c.mp4', at: 0, fx: chain,
  timeRemap: {
    clipId: 'c', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'end', outTime: 4, srcTime: 8, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ],
  },
});

/* a clip whose trim the player itself refuses (it ends before it starts): the player plays on past it, the whole
   file (M3-8: I-M3-8-03 / L3-05) */
const clipD = deepFreeze({ id: 'd', src: 'clip-d.mp4', at: 0, time: [20, 10], fx: chain });

const FILM_MS = 3000;
/* the file's own length, as the timeline holds it (the player's c.native): the scopes cannot time a clip without it */
const NATIVE_MS = 30000;
window.fxClips = { a: clipA, b: clipB, c: clipC, d: clipD };
window.fxDocument = { clips: [clipA, clipB, clipC, clipD] };
window.fxSnapshot = JSON.stringify(window.fxDocument);

const App = () => {
  const [state, setState] = React.useState(() => ({ clip: clipA, view: 'after' }));
  React.useEffect(() => { window.fxSet = (patch) => setState((prev) => ({ ...prev, ...patch })); }, []);
  /* what the player's painter puts on the clip in hand, on the side the comparison is on */
  const look = paintedLookOf({ clip: state.clip, filmMs: FILM_MS, view: state.view, painted: true });
  /* the app's own call site: the block's own length, else the project's probe of the same file */
  const source = {
    path: state.clip.src, name: state.clip.src,
    ms: scopeFrameMs({ clip: state.clip, filmMs: FILM_MS, sourceDurMs: NATIVE_MS, fallbackMs: 0 }),
    style: look,
  };
  const pictureRef = React.useRef(null);
  React.useEffect(() => { if (pictureRef.current) pictureRef.current.style.cssText = look || ''; }, [look]);
  return React.createElement('div', { id: 'stage' },
    /* the viewer's own before/after button, as ProjectView's toolbar has it */
    React.createElement('button', {
      id: 'viewer', type: 'button', 'data-compare-view': state.view,
      onClick: () => setState((prev) => ({ ...prev, view: prev.view === 'after' ? 'before' : 'after' })),
    }, React.createElement('img', { id: 'picture', src: picture, ref: pictureRef })),
    React.createElement(ScopesPanel, {
      open: true, embedded: true, projectId: 'p1', source, playing: false,
      view: state.view, onView: (next) => setState((prev) => ({ ...prev, view: next })),
      onClose: () => {},
    }),
  );
};

createRoot(document.getElementById('root')).render(React.createElement(App));
window.fxReady = true;
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}#root{padding:12px}
#picture{display:block;width:64px;height:64px}
</style></head>
<body><div id="root"></div><script type="module" src="/__color-compare-fixture.tsx"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    /* the panel's server is this page's own: `@/api` never reaches the real one */
    resolve: {
      alias: [
        { find: /^@\/api$/, replacement: '/__fake-api.ts' },
        { find: '@', replacement: srcRoot },
      ],
    },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'color-compare-test-fixture',
      enforce: 'pre',
      resolveId(id: string) {
        if (id === '/__color-compare-fixture.tsx') return '\0color-compare-fixture';
        if (id === '/__fake-api.ts') return '\0fake-api';
        return null;
      },
      load(id: string) {
        if (id === '\0color-compare-fixture') return fixtureModule;
        if (id === '\0fake-api') return fakeApiModule;
        return null;
      },
      configureServer(vite) {
        vite.middlewares.use('/__color-compare-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  /* the words are the English ones, so the assertions can name what a reader sees */
  await context.addInitScript(() => { try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ } });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__color-compare-test__`);
  await page.waitForFunction(() => (window as unknown as { fxReady?: boolean }).fxReady === true && typeof (window as unknown as { fxSet?: unknown }).fxSet === 'function');
  await page.waitForFunction(() => (window as unknown as { fxAsks?: unknown[] }).fxAsks!.length >= 1);
  await waitForScopeDrawn();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

type Ask = { id: string; ask: { path: string; ms?: number; style?: string | null; width?: number; playing?: boolean } };

const asks = async (): Promise<Ask[]> => page!.evaluate(() => (window as unknown as { fxAsks: Ask[] }).fxAsks);
const calls = async (): Promise<string[]> => page!.evaluate(() => (window as unknown as { fxCalls: string[] }).fxCalls);
const lastAsk = async (): Promise<Ask> => (await asks()).at(-1)!;
/** What the picture is painted with, read back from the element (the browser serialises declarations its own way). */
const paintedCss = async (): Promise<string> => page!.locator('#picture').evaluate((node) => (node as HTMLElement).style.cssText);
/** The declarations of a style, one by one: the browser's serialisation adds a final `;` and nothing else. */
const declarationsOf = (css: string): string[] => css.split(';').map((part) => part.trim()).filter(Boolean);

/** The picture as the browser painted it, read back through its own PNG decoder. */
const picturePixels = async (): Promise<number[][]> => {
  const png = await page!.locator('#picture').screenshot();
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
    return [at(32, 32), at(6, 6), at(57, 57)];
  }, png.toString('base64'));
};

/** What the scope's canvas really holds: the greenish pixels its data draws, and a sum over every pixel. */
const scopeDrawn = async (): Promise<{ green: number; sum: number }> => page!.evaluate(() => {
  const canvas = document.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let green = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!; const g = data[i + 1]!; const b = data[i + 2]!;
    if (g > r + 4 && g > b + 4) green += 1;
    sum = (sum * 31 + r * 3 + g * 5 + b * 7) >>> 0;
  }
  return { green, sum };
});

/** The scope has a report on its canvas: the waveform's own colour is there, over the grid. */
async function waitForScopeDrawn(): Promise<void> {
  await page!.waitForFunction(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1]! > data[i]! + 4 && data[i + 1]! > data[i + 2]! + 4) return true;
    }
    return false;
  }, undefined, { timeout: 30_000 });
}

/** Press a side and wait until the scope has read it. */
async function press(side: 'before' | 'after'): Promise<void> {
  const before = (await asks()).length;
  await page!.locator(`[data-scopes-side="${side}"]`).click();
  await page!.locator(`[data-scopes-view="${side}"]`).waitFor();
  await page!.waitForFunction((n) => (window as unknown as { fxAsks: unknown[] }).fxAsks.length > n, before);
  await waitForScopeDrawn();
  await page!.waitForTimeout(120);
}

/** The viewer's own toolbar button (ProjectView's Columns2 entry): it flips the side, and the scopes follow. */
async function flipViewer(side: 'before' | 'after'): Promise<void> {
  const before = (await asks()).length;
  await page!.locator('#viewer').click();
  await page!.locator(`[data-scopes-view="${side}"]`).waitFor();
  await page!.waitForFunction((n) => (window as unknown as { fxAsks: unknown[] }).fxAsks.length > n, before);
  await waitForScopeDrawn();
  await page!.waitForTimeout(120);
}

test('M3-8: the before side really shows the picture without its effects, the after side with them', { timeout: 60_000 }, async () => {
  assert.equal(await page!.locator('[data-scopes-view]').getAttribute('data-scopes-view'), 'after', 'the comparison starts on the graded side');
  assert.equal(await page!.locator('#viewer').getAttribute('data-compare-view'), 'after');

  const graded = await picturePixels();
  const gradedScope = await scopeDrawn();
  /* the picture is plain dark red (128, 32, 32) and the chain brightens it by half: (192, 48, 48) */
  for (const pixel of graded) {
    assert.ok(Math.abs(pixel[0]! - 192) <= 2 && Math.abs(pixel[1]! - 48) <= 2 && Math.abs(pixel[2]! - 48) <= 2,
      `the after side is the graded picture, got ${JSON.stringify(pixel)}`);
  }

  await press('before');
  assert.equal(await page!.locator('[data-scopes-side="before"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page!.locator('[data-scopes-side="after"]').getAttribute('aria-pressed'), 'false');
  assert.ok(await page!.locator('[data-scopes-before-note]').isVisible(), 'the panel says the effects are off');

  const plain = await picturePixels();
  for (const pixel of plain) assert.deepEqual(pixel, [128, 32, 32], 'the before side is the picture as it was, pixel for pixel');

  const plainScope = await scopeDrawn();
  assert.ok(plainScope.green > 0 && gradedScope.green > 0, 'the scope drew its data on both sides');
  assert.notEqual(plainScope.sum, gradedScope.sum, 'the scope re-read for the side on screen');

  /* and back again: the same grade, the same scope */
  await press('after');
  const again = await picturePixels();
  for (const pixel of again) {
    assert.ok(Math.abs(pixel[0]! - 192) <= 2 && Math.abs(pixel[1]! - 48) <= 2 && Math.abs(pixel[2]! - 48) <= 2,
      `the after side comes back as it was, got ${JSON.stringify(pixel)}`);
  }
});

test('M3-8: the scopes read the frame the player shows, retime included, and the same frame on both sides', { timeout: 60_000 }, async () => {
  const log = await asks();
  assert.ok(log.length >= 3, `both sides were read, got ${log.length}`);
  for (const entry of log) {
    assert.equal(entry.ask.path, 'clip-a.mp4');
    /* film second 3 on a clip that starts at 2 and runs at twice its speed is source second 12 */
    assert.equal(entry.ask.ms, 12000, 'the scope reads the frame on screen');
    assert.notEqual(entry.ask.ms, 11000, 'and not the frame an unretimed clip would show');
    assert.equal(entry.ask.playing, false);
  }
  assert.equal(await page!.locator('[data-scopes-view]').getAttribute('data-scopes-frame'), '12000', 'the panel says which frame it read');
  /* the two sides read different looks of the same frame */
  const styles = log.map((entry) => entry.ask.style ?? null);
  assert.ok(styles.some((style) => typeof style === 'string' && style.includes('brightness(1.5)')), `the after side reads the graded look: ${JSON.stringify(styles)}`);
  assert.ok(styles.includes(null), 'the before side reads no look at all');
});

test('M3-8: flipping the comparison writes nothing — no parameter, no document, no api that is not a read', { timeout: 60_000 }, async () => {
  const snapshot = await page!.evaluate(() => (window as unknown as { fxSnapshot: string }).fxSnapshot);
  const document_ = await page!.evaluate(() => JSON.stringify((window as unknown as { fxDocument: unknown }).fxDocument));
  assert.equal(document_, snapshot, 'the clips and their chains are exactly as they were');

  const pressed = await calls();
  assert.ok(pressed.length >= 3, 'the panel read a frame for every side');
  for (const name of pressed) assert.equal(name, 'scopes', 'the comparison only ever reads');
  /* the clips are frozen, so a write would have thrown: the page drew without a single error */
  assert.deepEqual((page as Page & { fxErrors?: string[] }).fxErrors ?? [], []);
});

test('M3-8: the before side is the clip’s own committed style, byte for byte', { timeout: 60_000 }, async () => {
  await page!.evaluate(() => {
    const w = window as unknown as { fxSet: (patch: unknown) => void; fxClips: { b: unknown } };
    w.fxSet({ clip: w.fxClips.b, view: 'before' });
  });
  await page!.locator('[data-scopes-view="before"]').waitFor();
  await page!.waitForFunction(() => {
    const log = (window as unknown as { fxAsks: Ask[] }).fxAsks;
    return log.at(-1)?.ask.path === 'clip-b.mp4';
  });
  await waitForScopeDrawn();

  const before = await lastAsk();
  assert.equal(before.ask.style, 'opacity: 0.8', 'the before side asks for the clip’s own style, byte for byte');
  assert.equal(before.ask.ms, 12000);
  assert.deepEqual(declarationsOf(await paintedCss()), ['opacity: 0.8'], 'and the picture is painted with that style');

  await press('after');
  const after = await lastAsk();
  assert.ok(typeof after.ask.style === 'string' && after.ask.style.includes('brightness(1.5)') && after.ask.style.includes('opacity: 0.8'),
    `the after side is the clip’s style with the chain over it, got ${JSON.stringify(after.ask.style)}`);
  assert.equal(after.ask.ms, 12000, 'the same frame, whichever side is on');
  assert.deepEqual(declarationsOf(await paintedCss()), declarationsOf(after.ask.style!),
    'the picture and the scope are given the very same look');
});

test('M3-8: the scopes read a remapped clip at the frame the remap puts on screen (I-M3-8-01, I-M3-8-02)', { timeout: 60_000 }, async () => {
  await page!.evaluate(() => {
    const w = window as unknown as { fxSet: (patch: unknown) => void; fxClips: { c: unknown } };
    w.fxSet({ clip: w.fxClips.c });
  });
  await page!.waitForFunction(() => {
    const log = (window as unknown as { fxAsks: Ask[] }).fxAsks;
    return log.at(-1)?.ask.path === 'clip-c.mp4';
  });
  await waitForScopeDrawn();

  const ask = await lastAsk();
  /* the clip has no trim of its own: the film plays 4 s of a clip whose source is 8 s, so at film second 3 the
     source second is 6 — and only the file's own length can say so */
  assert.equal(ask.ask.ms, 6000, 'the scope reads the remapped frame on screen');
  assert.notEqual(ask.ask.ms, 3000, 'and not the film’s own second, which is what a reading without the remap gives');
  assert.equal(await page!.locator('[data-scopes-view]').getAttribute('data-scopes-frame'), '6000');
});

test('M3-8: the viewer’s own before/after button flips the comparison in the browser', { timeout: 60_000 }, async () => {
  /* the toolbar's entry, as ProjectView has it */
  await flipViewer('before');
  assert.equal(await page!.locator('#viewer').getAttribute('data-compare-view'), 'before');
  const plain = await picturePixels();
  for (const pixel of plain) assert.deepEqual(pixel, [128, 32, 32], 'the picture is the ungraded one');
  const before = await lastAsk();
  assert.equal(before.ask.style, null, 'the scopes read the ungraded look');
  assert.equal(before.ask.ms, 6000, 'and the same frame');

  /* and back to the graded side */
  await flipViewer('after');
  const graded = await picturePixels();
  for (const pixel of graded) {
    assert.ok(Math.abs(pixel[0]! - 192) <= 2 && Math.abs(pixel[1]! - 48) <= 2 && Math.abs(pixel[2]! - 48) <= 2,
      `the after side is the graded picture, got ${JSON.stringify(pixel)}`);
  }
  const after = await lastAsk();
  assert.ok(typeof after.ask.style === 'string' && after.ask.style.includes('brightness(1.5)'), 'the scopes read the graded look');
  assert.equal(after.ask.ms, 6000, 'and the same frame');
});

test('M3-8: the comparison drew without a single error', () => {
  assert.deepEqual((page as Page & { fxErrors?: string[] }).fxErrors ?? [], []);
});

test('M3-8: the scopes read a clip the player cannot time the way the player does (I-M3-8-03, L3-05)', { timeout: 60_000 }, async () => {
  await page!.evaluate(() => {
    const w = window as unknown as { fxSet: (patch: unknown) => void; fxClips: { d: unknown } };
    w.fxSet({ clip: w.fxClips.d });
  });
  await page!.waitForFunction(() => {
    const log = (window as unknown as { fxAsks: Ask[] }).fxAsks;
    return log.at(-1)?.ask.path === 'clip-d.mp4';
  });
  await waitForScopeDrawn();

  const ask = await lastAsk();
  /* the trim ends before it starts: the player plays on past it and shows the whole file (SKIP_MISSING), so at
     film second 3 the source second is 3 — and nothing may be thrown at the reader */
  assert.equal(ask.ask.ms, 3000, 'the scopes read the frame the player shows');
  assert.notEqual(ask.ask.ms, 23000, 'and not the frame a reading without the player’s way out would name');
  assert.deepEqual((page as Page & { fxErrors?: string[] }).fxErrors ?? [], [], 'and nothing fell over');
});

test('M3-8: 这页的假服务器照真实服务端的规矩——画不出来的滤镜引用报「未读取」，不报「已套用」', { timeout: 60_000 }, async () => {
  /* 这页的服务器是替身，不是真服务器；但它报出的形状必须跟真服务器一样，否则测试就在自说自话 */
  const report = async (style: string) => page!.evaluate((value) => {
    const w = window as unknown as { fxAnalyse: (ask: { style: string }) => { applied: string[]; skipped: string[] } };
    return w.fxAnalyse({ style: value });
  }, style);

  /* 页面里没有的那份滤镜：浏览器照常画、只是不套滤镜 */
  const missing = await report('filter: brightness(1.2) url(#openfilm-fx-nope)');
  assert.deepEqual(missing.applied, [], 'nothing is applied');
  assert.deepEqual(missing.skipped, ['url(#openfilm-fx-nope)'], 'and it is said to be unread');

  /* 不是 SVG 的 data URL */
  const notSvg = await report('filter: url("data:image/svg+xml,not-an-svg-at-all")');
  assert.deepEqual(notSvg.applied, [], 'nothing is applied');
  assert.deepEqual(notSvg.skipped, ['svg filter'], 'and it is said to be unread');

  /* 没有 fragment 的 data URL SVG：它没有指名任何滤镜 */
  const noFragment = await report('filter: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E")');
  assert.deepEqual(noFragment.applied, [], 'nothing is applied');
  assert.deepEqual(noFragment.skipped, ['svg filter'], 'and it is said to be unread');

  /* 一份真的调色：普通 CSS 函数，浏览器画得出来 */
  const plain = await report('filter: brightness(1.5)');
  assert.deepEqual(plain.applied, ['brightness'], 'the look that can be drawn is applied');
  assert.deepEqual(plain.skipped, [], 'and nothing is unread');

  /* 名字里绝不带 data URL 原文 */
  for (const name of [...missing.skipped, ...notSvg.skipped, ...noFragment.skipped]) {
    assert.ok(!name.includes('data:'), `a name carries no data URL: ${name}`);
  }
});
