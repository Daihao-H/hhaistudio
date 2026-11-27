import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST_FLAG, folderFiles, launch } from '../../src/host.mjs';
import { filmHtml } from '../../src/film-doc.mjs';

const STAGE = readFileSync(new URL('./stage.js', import.meta.url), 'utf8');
const MP4 = readFileSync(new URL('../../library/charts/bar/preview.mp4', import.meta.url));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

const SOURCE_PAGE = `<!doctype html><html><head><style>:root{--brand:rgb(255, 0, 0)}</style></head><body style="margin:0">
<h1 id="title" style="position:absolute;left:20px;top:20px;margin:0;font:700 24px sans-serif">Rendered title</h1>
<img id="logo" src="dot.png" style="position:absolute;left:200px;top:100px;width:60px;height:40px">
<script>window.film={duration:2,frame(){}}</script></body></html>`;
const PLAIN_PAGE = `<!doctype html><body style="margin:0">
<h1 id="title" style="position:absolute;left:20px;top:20px;margin:0;font:700 24px sans-serif">Plain page title</h1>
<script>window.film={duration:2,frame(){}}</script></body>`;

/** A film, its clips, and, for a source clip, the source page the runtime opens beside it. */
function writeFilm(dir, { source = false, clipKind = 'video' } = {}) {
  writeFileSync(join(dir, 'shot.mp4'), MP4);
  writeFileSync(join(dir, 'dot.png'), PNG);
  writeFileSync(join(dir, source ? 'source.html' : 'plain.html'), source ? SOURCE_PAGE : PLAIN_PAGE);
  const clip = source
    ? { id: 'rendered', src: 'shot.mp4', box: { x: 0, y: 0, w: 320, h: 180 }, time: [0, 2],
      attrs: { 'data-source': 'source.html', 'data-origin': '0,2' } }
    : { id: 'rendered', src: clipKind === 'page' ? 'plain.html' : 'shot.mp4',
      box: { x: 0, y: 0, w: 320, h: 180 }, time: [0, 2] };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] }));
}

/**
 * A film served with Studio's stage in it, the page itself standing in for the editor. For a source clip, the source
 * page is opened and the runtime's `c.source` / `c.win` (timeline.mjs, T1) are put on the clip: the stage's handling of
 * source clips is tested on its own, independently of when that runtime lands. `field: false` leaves `c.source` off
 * to check the film row's `data-source` fallback. The editor's `preview` is stood in for so a tweak's payload and its
 * arrival at the source element can both be seen. `source === 'runtime'` uses the runtime's own source frame and
 * preview instead, to check the whole tweak → preview → source page chain.
 */
async function stageOf(dir, source = false, field = true) {
  let files = null;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!files(req, res, url.pathname, url.searchParams)) res.writeHead(403).end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  files = folderFiles(dir, { timelineInject: `<script>${HOST_FLAG}</script><script>${STAGE.replaceAll('__EDITOR__', JSON.stringify(origin))}</script>` });
  const browser = await launch();
  const close = async () => { await browser.close(); server.closeAllConnections?.(); server.close(); };
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  try {
    await page.goto(`${origin}/film.html`);
    await page.waitForFunction(() => Boolean(window.film));
    await page.evaluate(async () => { await window.film.ready; await window.film.frame(0.5); });
    if (source === 'runtime') {
      await page.evaluate(() => {
        window.__sourceFrame = document.querySelector('iframe[data-film-source]');
        if (!window.__sourceFrame?.contentWindow.film) throw new Error('the runtime did not open the source page');
      });
    } else if (source) {
      await page.evaluate(async ({ field }) => {
        const frame = document.createElement('iframe');
        Object.assign(frame.style, { position: 'absolute', left: '0', top: '0', width: '320px', height: '180px', border: '0' });
        frame.src = 'source.html';
        document.body.append(frame);
        await new Promise((ok) => frame.addEventListener('load', ok, { once: true }));
        await frame.contentWindow.film.ready;
        window.__sourceFrame = frame;
        const clips = window.__filmEditor.stage.clips;
        window.__filmEditor.stage.clips = () => clips().map((c) => {
          if (c.id !== 'rendered') return c;
          const { source: _unused, ...rest } = c;
          return { ...rest, ...(field === true ? { source: 'source.html' } : field === 'null' ? { source: null } : {}), win: frame.contentWindow, overrides: c.row?.overrides ?? [] };
        });
        /* the editor's preview: what timeline.mjs does with a source clip's overrides (T1), standing in here so the
           test can see a tweak reach the source element, and record what the stage sent */
        window.previews = [];
        window.__filmEditor.preview = (id, overrides) => {
          window.previews.push({ id, overrides });
          const doc = frame.contentDocument;
          const title = doc.getElementById('title');
          if (title) title.style.color = '';
          for (const o of overrides ?? []) {
            const el = doc.querySelector(o.at);
            if (!el || !o.style) continue;
            for (const [k, v] of Object.entries(o.style)) {
              if (v == null || v === '') continue;
              if (k.startsWith('--')) el.style.setProperty(k, String(v));
              else el.style[k] = v;
            }
          }
        };
      }, { field });
    }
  } catch (e) {
    await close();
    throw e;
  }
  let seq = 0;
  const ask = (op, args) => page.evaluate(({ op, args, seq }) => new Promise((done) => {
    const hear = (e) => {
      if (e.data?.source !== 'openfilm-film' || e.data.type !== 'stage' || e.data.seq !== seq) return;
      window.removeEventListener('message', hear);
      done(e.data.error ? { error: e.data.error } : e.data.result);
    };
    window.addEventListener('message', hear);
    window.postMessage({ source: 'openfilm-studio', type: 'stage', seq, op, ...args }, '*');
  }), { op, args, seq: ++seq }).catch((e) => { throw new Error(`ask ${op}: ${e.message}`); });
  const previews = () => page.evaluate(() => window.previews ?? []);
  const drawn = (selector) => page.evaluate((selector) => {
    const doc = window.__sourceFrame?.contentDocument;
    const el = doc?.querySelector(selector);
    return el ? getComputedStyle(el).color : null;
  }, selector);
  const brand = () => page.evaluate(() => {
    const doc = window.__sourceFrame?.contentDocument;
    return doc ? getComputedStyle(doc.documentElement).getPropertyValue('--brand').trim() : null;
  });
  return { ask, page, close, previews, drawn, brand };
}

const fresh = (name, options = {}) => {
  const dir = mkdtempSync(join(tmpdir(), `of-stage-src-${name}-`));
  writeFilm(dir, options);
  return dir;
};

test('a source-bearing video: the layers tree, a hit, a box and clipOfNode all see the source page', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('tree', { source: true }), true);
  try {
    const [clip] = await stage.ask('tree');
    assert.equal(clip.kind, 'video', 'a rendered clip keeps its kind');
    const labels = (rows) => rows.flatMap((r) => [r.label, ...labels(r.children)]);
    const rows = labels(clip.layers);
    assert.ok(rows.includes('Rendered title') && rows.includes('dot.png'), `the source page's DOM layers (${JSON.stringify(rows)})`);

    const hit = await stage.ask('hit', { x: 40, y: 30, detail: true });
    assert.equal(hit?.clip, 'rendered');
    assert.equal(hit.at, '#title');
    assert.equal(hit.text.value, 'Rendered title');

    /* `layer` by handle goes through clipOfNode(el): the source window must find the source clip */
    const layer = await stage.ask('layer', { handle: hit.handle });
    assert.equal(layer?.clip, 'rendered');
    assert.equal(layer.at, '#title');

    const boxes = await stage.ask('box', { x: 0, y: 0, w: 320, h: 180 });
    assert.ok(boxes.some((b) => b.clip === 'rendered' && b.at === '#logo'), `the source element's box (${JSON.stringify(boxes.map((b) => b.at))})`);

    assert.equal(await stage.ask('clipAt', { x: 160, y: 90, pictures: true }), null, 'a source clip is picked by its layers, not as a picture');
    assert.equal(await stage.ask('clipAt', { x: 160, y: 90 }), 'rendered');
  } finally {
    await stage.close();
  }
});

test('a source-bearing video: controls, tweak, :root vars and the edit preview reach the source page', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('tweak', { source: true }), true);
  try {
    const controls = await stage.ask('controls', { clip: 'rendered' });
    assert.equal(controls.vars.find((v) => v.name === '--brand')?.value, 'rgb(255, 0, 0)');
    assert.equal(controls.texts.find((t) => t.at === '#title')?.value, 'Rendered title');
    assert.equal(controls.images.find((i) => i.at === '#logo')?.kind, 'img');
    assert.match(controls.page, /\/source\.html$/);

    const before = await stage.drawn('#title');
    assert.equal(await stage.ask('tweak', { clip: 'rendered', at: '#title', patch: { style: { color: 'rgb(0, 0, 255)' } } }), true);
    assert.equal(await stage.drawn('#title'), 'rgb(0, 0, 255)', 'the source element took the tweak');
    assert.notEqual(before, 'rgb(0, 0, 255)');
    const sent = (await stage.previews()).at(-1);
    assert.equal(sent.id, 'rendered');
    assert.equal(sent.overrides.find((o) => o.at === '#title')?.style.color, 'rgb(0, 0, 255)');

    assert.equal(await stage.ask('place', { clip: 'rendered', vars: { '--brand': 'rgb(0, 0, 255)' } }), true);
    assert.equal(await stage.brand(), 'rgb(0, 0, 255)', 'the :root variable was drafted for the source clip');
    assert.ok((await stage.previews()).at(-1).overrides.some((o) => o.at === ':root' && o.style['--brand'] === 'rgb(0, 0, 255)'));

    assert.equal(await stage.ask('place', { clip: 'rendered', root: { '--brand': 'rgb(0, 255, 0)' } }), true);
    assert.equal(await stage.brand(), 'rgb(0, 255, 0)', 'a root value goes on the source document itself');
  } finally {
    await stage.close();
  }
});

test('a source named only in the film row works too, without a `c.source` field', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('row', { source: true }), true, false);
  try {
    const [clip] = await stage.ask('tree');
    assert.ok(clip.layers.some((r) => r.label === 'Rendered title'), 'the row\'s data-source is enough');
    assert.equal((await stage.ask('hit', { x: 40, y: 30, detail: true }))?.clip, 'rendered');
    assert.notEqual(await stage.ask('controls', { clip: 'rendered' }), null);
  } finally {
    await stage.close();
  }
});

test('a source clip that fell back to its file is no longer page-like', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('degraded', { source: true }), true, 'null');
  try {
    const [clip] = await stage.ask('tree');
    assert.deepEqual(clip.layers, [], 'the runtime says the source is gone, even though the row still names it');
    assert.equal(await stage.ask('hit', { x: 40, y: 30, detail: true }), null);
    assert.equal(await stage.ask('tweak', { clip: 'rendered', at: '#title', patch: { style: { color: 'red' } } }), false);
    assert.equal(await stage.ask('controls', { clip: 'rendered' }), null);
  } finally {
    await stage.close();
  }
});

test('an ordinary page clip behaves exactly as before', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('page', { clipKind: 'page' }), false);
  try {
    const [clip] = await stage.ask('tree');
    assert.equal(clip.kind, 'page');
    assert.ok(clip.layers.some((r) => r.label === 'Plain page title'));
    const hit = await stage.ask('hit', { x: 40, y: 30, detail: true });
    assert.equal(hit?.clip, 'rendered');
    assert.equal((await stage.ask('layer', { handle: hit.handle }))?.clip, 'rendered');
    assert.ok((await stage.ask('box', { x: 0, y: 0, w: 320, h: 180 })).some((b) => b.at === '#title'));
    assert.equal(await stage.ask('clipAt', { x: 160, y: 90, pictures: true }), null);
    assert.equal(await stage.ask('clipAt', { x: 160, y: 90 }), 'rendered');
    assert.equal(await stage.ask('tweak', { clip: 'rendered', at: '#title', patch: { style: { color: 'rgb(0, 0, 255)' } } }), true);
    assert.ok((await stage.ask('controls', { clip: 'rendered' })).texts.some((t) => t.value === 'Plain page title'));
  } finally {
    await stage.close();
  }
});

test('end to end with the runtime: a tweak reaches the source page through its own preview', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('e2e', { source: true }), 'runtime');
  try {
    const [clip] = await stage.ask('tree');
    assert.ok(clip.layers.some((r) => r.label === 'Rendered title'), 'the runtime gave the stage the source page');
    assert.deepEqual(await stage.page.evaluate(() => window.__filmFallback ?? []), [], 'the source page did not fall back to its file');
    assert.equal((await stage.ask('hit', { x: 40, y: 30, detail: true }))?.clip, 'rendered');
    assert.equal((await stage.ask('controls', { clip: 'rendered' }))?.vars?.[0]?.name, '--brand');
    assert.notEqual(await stage.drawn('#title'), 'rgb(0, 0, 255)');
    assert.equal(await stage.ask('tweak', { clip: 'rendered', at: '#title', patch: { style: { color: 'rgb(0, 0, 255)' } } }), true);
    assert.equal(await stage.drawn('#title'), 'rgb(0, 0, 255)', 'timeline.mjs preview applied the stage\'s override to the source');
  } finally {
    await stage.close();
  }
});

test('an ordinary video clip is still not a page: no layers, no hit, no tweak and no controls', { timeout: 60_000 }, async () => {
  const stage = await stageOf(fresh('video'), false);
  try {
    const [clip] = await stage.ask('tree');
    assert.equal(clip.kind, 'video');
    assert.deepEqual(clip.layers, []);
    assert.equal(await stage.ask('hit', { x: 40, y: 30, detail: true }), null);
    assert.equal(await stage.ask('tweak', { clip: 'rendered', at: '#title', patch: { style: { color: 'red' } } }), false);
    assert.equal(await stage.ask('controls', { clip: 'rendered' }), null);
    assert.deepEqual(await stage.ask('box', { x: 0, y: 0, w: 320, h: 180 }), []);
    assert.equal(await stage.ask('clipAt', { x: 160, y: 90, pictures: true }), 'rendered', 'still a picture when it has no source');
  } finally {
    await stage.close();
  }
});
