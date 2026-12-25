import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FilmPage, FrameError, launch, serve, VideoNotShown } from './host.mjs';
import { open } from './shared.mjs';
import { filmHead, filmHtml } from './film-doc.mjs';
import { makeTimeRemap } from './time-remap.mjs';
import { page, removeTemp, silence, endless, hasFfmpeg, footage, manyCuts, videosNow, middleColour, playFor } from './timeline-test-kit.mjs';

test('an edit that only changes a kept clip\'s attrs mirrors them onto the element it keeps (a chart reads its data-chart again)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-attrs-'));
  writeFileSync(join(dir, 'card.html'), page('card', 4));
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'chart', src: 'card.html', time: [0, 4], attrs: { 'data-chart': '{"kind":"bar"}' } }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const read = () => s.film.page.evaluate(() => document.querySelector('#chart')?.getAttribute('data-chart'));
    assert.equal(await read(), '{"kind":"bar"}');
    const next = structuredClone(value);
    next.tracks[0].clips[0].attrs['data-chart'] = '{"kind":"donut"}';
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), next), true);
    assert.equal(await read(), '{"kind":"donut"}');
  } finally { await s.close(); removeTemp(dir); }
});

test('a film in a film crops curved sound by the shared film-time mapping', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-curve-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  mkdirSync(join(dir, 'parts', 'intro'), { recursive: true });
  const curve = [{ at: 0, speed: 1 }, { at: 1, speed: 2 }];
  writeFileSync(join(dir, 'parts', 'intro', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html' }] },
    { clips: [{ id: 'hum', src: '../../hum.wav', time: [0, 2], speedCurve: curve }] },
  ] }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html', at: 2, time: [0.2, 1] }] },
  ] }));
  const s = await open(dir);
  try {
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    const { clipSpan, sourceAt, speedCurvePlayback } = await import('./film-doc.mjs');
    const span = clipSpan({ src: 'hum.wav', time: [0, 2], speedCurve: curve }, 4);
    const expected = speedCurvePlayback(span).flatMap((part) => {
      const lo = Math.max(0.2, part.at), hi = Math.min(1, part.at + part.length);
      if (!(hi > lo)) return [];
      const from = sourceAt(span, lo, { src: 'hum.wav' }, 4);
      const to = sourceAt(span, hi, { src: 'hum.wav' }, 4);
      return [{ at: 2 + lo - 0.2, from, to, speed: (to - from) / (hi - lo) }];
    });
    assert.ok(expected.length >= 2);
    assert.equal(sounds.length, expected.length);
    sounds.forEach((sound, i) => {
      assert.equal(sound.clip, 'intro/hum');
      assert.ok(Math.abs(sound.at - expected[i].at) < 1e-9, JSON.stringify({ sounds, expected }));
      assert.ok(Math.abs(sound.from - expected[i].from) < 1e-9, JSON.stringify({ sounds, expected }));
      assert.ok(Math.abs(sound.to - expected[i].to) < 1e-9, JSON.stringify({ sounds, expected }));
      assert.ok(Math.abs(sound.speed - expected[i].speed) < 1e-9, JSON.stringify({ sounds, expected }));
    });
  } finally {
    await s.close();
  }
});

test('the film\'s sounds are its sound clips: what a page lists in window.film.audio is not played', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sounds-'));
  writeFileSync(join(dir, 'hum.wav'), silence(2));
  writeFileSync(join(dir, 'beep.wav'), silence(1));
  writeFileSync(join(dir, 'p.html'), `<!doctype html><body><script>window.film={duration:3,width:320,height:180,audio:[{src:'beep.wav'}],frame(){}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'p' }] },
    { clips: [{ src: 'hum.wav', id: 'hum', at: 0.5, time: [0.25, 1.5], volume: 0.5 }] },
  ] }));
  const s = await open(dir);
  try {
    assert.deepEqual(s.film.meta.sounds, [{ clip: 'hum', src: '/hum.wav', at: 0.5, from: 0.25, to: 1.5, volume: 0.5, speed: 1 }]);
  } finally {
    await s.close();
  }
});

test('a page without a size is the stage\'s, laid out for it; one with a size is that size, put in place by its box', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-box-'));
  writeFileSync(join(dir, 'full.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  writeFileSync(join(dir, 'chip.html'), page('chip', 2).replace('width:320,height:180', 'width:80,height:40'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'chip.html', id: 'chip', box: { x: 20, y: 30, w: 160 } }] },
    { clips: [{ src: 'full.html', id: 'full' }] },
  ] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
    }));
    assert.deepEqual(seen, [[80, 40, 20, 30, 160, 80], [320, 180, 0, 0, 320, 180]]);
  } finally {
    await s.close();
  }
});

test('a page without a size, opened on its own, is 1920 × 1080', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-alone-'));
  writeFileSync(join(dir, 'index.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  const s = await open(dir);
  try {
    assert.deepEqual([s.film.meta.width, s.film.meta.height], [1920, 1080]);
    assert.deepEqual(await s.film.page.evaluate(() => [innerWidth, innerHeight]), [1920, 1080]);
  } finally {
    await s.close();
  }
});

test('a page without a duration has no end: its clip\'s time is its length, and without time it is said', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-endless-'));
  writeFileSync(join(dir, 'p.html'), endless);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p', at: 1, time: [2, 9] }] }] }));
  const s = await open(dir);
  try {
    assert.equal(s.film.meta.duration, 8);
    await s.film.seek(7.5);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('iframe').contentWindow.lastT), 8.5, 'past what a duration would allow, no hold');
  } finally {
    await s.close();
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p' }] }] }));
  await assert.rejects(open(dir), /clip "p" \(p\.html\): this page has no duration, so it has no end of its own — say how long it plays with a media fragment, e\.g\. src="title\.html#t=0,4"/);
});

test('a film of a page without a duration renders for its clip\'s time, with its sound', { timeout: 120_000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { render } = await import('./render.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-endless-render-'));
  writeFileSync(join(dir, 'p.html'), endless);
  writeFileSync(join(dir, 'hum.wav'), silence(1));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'p', time: [0, 1.5] }] },
    { clips: [{ src: 'hum.wav', id: 'hum' }] },
  ] }));
  const { out } = await render([dir], { fps: 10, workers: 1 });
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', out], { encoding: 'utf8' });
  const facts = JSON.parse(probe);
  assert.deepEqual(facts.streams.map((st) => st.codec_type).sort(), ['audio', 'video']);
  assert.ok(Math.abs(Number(facts.format.duration) - 1.5) < 0.1, facts.format.duration);
});

test('a film that cannot load says why when its host awaits `ready`, and is no uncaught error before', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nolength-'));
  /* a page with no duration, in a clip with no time: no length at all */
  writeFileSync(join(dir, 'card.html'), '<!doctype html><script>window.film={frame(){}}</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'card.html', id: 'card' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const uncaught = [];
    page.on('pageerror', (e) => uncaught.push(e.message));
    await page.goto(`${site.url}/film.html`);
    /* the host has not asked yet: the page loads, fails, and waits to be asked */
    await page.waitForFunction(() => Boolean(window.film));
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(uncaught, []);
    const why = await page.evaluate(() => window.film.ready.then(() => null, (e) => e.message));
    assert.match(why, /^clip "card" \(card\.html\): this page has no duration/);
    assert.deepEqual(uncaught, []);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a missing file stops a film, said by its name; an editor\'s preview (film-missing=skip) plays on past it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-missing-'));
  writeFileSync(join(dir, 'here.html'), page('here', 2));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'gone.html', id: 'gone', time: [0, 2] },
    { src: 'here.html', id: 'here', at: 2 },
  ] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const strict = await browser.newPage();
    await strict.goto(`${site.url}/film.html`);
    await strict.waitForFunction(() => Boolean(window.film));
    assert.equal(await strict.evaluate(() => window.film.ready.then(() => null, (e) => e.message)), 'gone.html: there is no such file');
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    assert.equal(await preview.evaluate(() => window.film.ready.then(() => null, (e) => e.message)), null);
    /* the missing clip keeps its time and the film its length; it is never shown, the clip after it is */
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end])), [['gone', 0, 2], ['here', 2, 4]]);
    assert.equal(await preview.evaluate(() => window.film.duration), 4);
    await preview.evaluate(() => window.film.frame(1));
    assert.deepEqual(await preview.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => el.style.visibility)), ['hidden', 'hidden']);
    await preview.evaluate(() => window.film.frame(3));
    assert.deepEqual(await preview.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => el.style.visibility)), ['hidden', 'visible']);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a video the browser can\'t decode fails an exact frame, said by its clip and file; watched, the film draws on, and an editor hears of it once', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-undecodable-'));
  writeFileSync(join(dir, 'bad.mp4'), Buffer.alloc(20_000, 'not a video '));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'bad.mp4', time: [0, 2] }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => { window.told = []; window.__filmEditor.undecoded = (src) => window.told.push(src); });
    await assert.rejects(s.film.seek(0.5), (e) => e instanceof FrameError && /^clip "v" \(bad\.mp4\): this browser can't play its video/.test(e.message));
    await s.film.page.evaluate(() => window.__filmEditor.watch(1));
    assert.deepEqual(await s.film.page.evaluate(() => [window.told, window.__filmEditor.unplayed()]), [['bad.mp4'], ['bad.mp4']]);
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('an editor\'s preview is up without opening a page whose time is its length: it opens at its moment, its own length and size told then', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-unread-'));
  writeFileSync(join(dir, 'a.html'), page('a', 2));
  writeFileSync(join(dir, 'b.html'), page('b', 3));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [
    { src: 'a.html', id: 'a' },
    { src: 'b.html', id: 'b', at: 2, time: [0, 3] },
  ] }] }));
  const site = await serve(dir);
  const browser = await launch();
  const opened = (p) => p.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => Boolean(el.contentWindow?.film)));
  try {
    /* an export, a check: every page opened before the film is up, as before */
    const strict = await browser.newPage();
    await strict.goto(`${site.url}/film.html`);
    await strict.waitForFunction(() => Boolean(window.film));
    await strict.evaluate(() => window.film.ready);
    assert.deepEqual(await opened(strict), [true, true]);
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    await preview.evaluate(() => {
      window.learned = 0; window.__filmEditor.learned = () => { window.learned += 1; };
      window.appeared = 0; window.__filmEditor.appeared = () => { window.appeared += 1; };
      return window.film.ready;
    });
    /* `a` has no time: opened for its length. `b`'s time is its length: its place known, the page not opened */
    assert.deepEqual(await opened(preview), [true, false]);
    assert.equal(await preview.evaluate(() => window.film.duration), 5);
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end, c.native, c.w, c.h, Boolean(c.reflows)])),
      [['a', 0, 2, 2, 320, 180, false], ['b', 2, 5, null, 640, 360, true]]);
    await preview.evaluate(() => window.__filmEditor.watch(3));
    assert.deepEqual(await opened(preview), [true, true]);
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end, c.native, c.w, c.h, Boolean(c.reflows)])),
      [['a', 0, 2, 2, 320, 180, false], ['b', 2, 5, 3, 320, 180, false]], 'opened: its own length and size');
    assert.equal(await preview.evaluate(() => window.learned), 1, 'the editor told once');
    assert.equal(await preview.evaluate(() => document.querySelectorAll('iframe')[1].style.visibility), 'visible');
    /* shown once drawn, and the editor told then too (its Layers panel lists the page only from now on) */
    assert.equal(await preview.evaluate(() => window.appeared), 1, 'the editor told of the page shown');
    await preview.evaluate(() => window.__filmEditor.watch(4));
    assert.equal(await preview.evaluate(() => window.appeared), 1, 'a page already shown is not told again');
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a remapped video blends actual decoded neighbours at the output frame rate and keeps its stacking order', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-remap-pixels-');
  const curve = makeTimeRemap(4);
  curve.interpMode = 'blend';
  const film = { stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'v', src: 'a.mp4', time: [0, 4], timeRemap: curve },
    { id: 'over', src: 'b.mp4', at: 3, time: [0, 1] },
  ] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir, { fps: 60 });
  try {
    assert.equal(await s.film.page.evaluate(() => window.__filmOutputFps), 60);
    const pixel = () => s.film.page.evaluate(() => {
      const canvas = document.querySelector('[data-time-remap-frame="v"]');
      const data = canvas.getContext('2d').getImageData(160, 90, 1, 1).data;
      return [...data];
    });
    const frozen = (srcTime) => ({ ...makeTimeRemap(4), keyframes: makeTimeRemap(4).keyframes.map((point, index) => ({
      ...point, srcTime, outTime: index ? 4 : 0,
    })) });
    const samples = [];
    for (const sourceTime of [1.4, 1.5]) {
      const next = structuredClone(film);
      next.tracks[0].clips[0].timeRemap = frozen(sourceTime);
      await s.film.page.evaluate((value) => window.__filmEditor.update(value), next);
      await s.film.seek(1.46);
      samples.push(await pixel());
    }
    const [before, after] = samples;
    const next = structuredClone(film);
    await s.film.page.evaluate((value) => window.__filmEditor.update(value), next);
    await s.film.seek(1.46);
    const blended = await pixel();
    const state = await s.film.page.evaluate(() => {
      const video = document.querySelector('#v');
      const canvas = document.querySelector('[data-time-remap-frame="v"]');
      const videos = [...document.querySelectorAll('video')].map((el) => el.currentTime);
      return { mode: canvas.dataset.timeRemapMode, fps: Number(canvas.dataset.timeRemapFps), zIndex: getComputedStyle(canvas).zIndex,
        opacity: getComputedStyle(canvas).opacity, visibility: canvas.style.visibility,
        sourceHidden: video.classList.contains('film-remap-source'),
        videoZIndex: getComputedStyle(video).zIndex,
        before: Boolean(canvas.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING), videos };
    });
    for (let channel = 0; channel < 3; channel++) {
      assert.ok(Math.abs(blended[channel] - (before[channel] * 0.4 + after[channel] * 0.6)) <= 3,
        `channel ${channel}: ${JSON.stringify(blended)} from ${JSON.stringify(before)} and ${JSON.stringify(after)}; ${JSON.stringify(state)}`);
    }
    assert.equal(state.mode, 'blend');
    assert.equal(state.fps, 60);
    assert.equal(Number(state.opacity), 1);
    assert.equal(state.zIndex, state.videoZIndex);
    assert.equal(state.before, true);
    assert.ok(state.videos.some((time) => Math.abs(time - 1.5) < 0.002));
    assert.ok(state.videos.some((time) => Math.abs(time - 1.4) < 0.002));
    await s.film.seek(1.46);
    const exact = await s.film.page.locator('[data-time-remap-frame="v"]').evaluate((el) => el.toDataURL());
    await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(1.46);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await s.film.page.locator('[data-time-remap-frame="v"]').evaluate((el) => el.toDataURL()), exact,
      'live preview and exact export draw the same blended pixels');
    await s.film.seek(2.46);
    const latest = await s.film.page.locator('[data-time-remap-frame="v"]').evaluate((el) => el.toDataURL());
    await s.film.page.evaluate(async () => {
      await Promise.all([window.film.frame(0.46), window.film.frame(2.46)]);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await s.film.page.locator('[data-time-remap-frame="v"]').evaluate((el) => el.toDataURL()), latest,
      'a stale seek cannot overwrite the latest remap frame');
    await s.film.page.evaluate(() => Object.assign(document.querySelector('#v').style, {
      opacity: '0.65', transform: 'translate(3px, 2px) scale(0.9)', filter: 'brightness(0.8)', zIndex: '7',
    }));
    await s.film.seek(1.46);
    const look = await s.film.page.evaluate(() => {
      const video = document.querySelector('#v');
      const canvas = document.querySelector('[data-time-remap-frame="v"]');
      const a = getComputedStyle(video);
      const b = getComputedStyle(canvas);
      return { opacity: [video.style.opacity, b.opacity], transform: [a.transform, b.transform], filter: [a.filter, b.filter], zIndex: [a.zIndex, b.zIndex] };
    });
    assert.deepEqual(look.opacity, ['0.65', '0.65']);
    assert.equal(look.transform[0], look.transform[1]);
    assert.equal(look.filter[0], look.filter[1]);
    assert.deepEqual(look.zIndex, ['7', '7']);
    const beforeFallback = await s.film.page.evaluate(() => ({
      sourceHidden: document.querySelector('#v').classList.contains('film-remap-source'),
      visibility: document.querySelector('[data-time-remap-frame="v"]').style.visibility,
    }));
    assert.equal(beforeFallback.sourceHidden, true, 'the remap source is hidden before the fallback');
    await s.film.page.evaluate(() => {
      window.__remapContextAttempts = 0;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        if (this.hasAttribute('data-time-remap-frame')) { window.__remapContextAttempts += 1; return null; }
        return original.apply(this, args);
      };
    });
    await s.film.seek(1.56);
    const fallback = await s.film.page.evaluate(() => {
      const video = document.querySelector('#v');
      const canvas = document.querySelector('[data-time-remap-frame="v"]');
      return { sourceHidden: video.classList.contains('film-remap-source'), visibility: canvas.style.visibility,
        attempts: window.__remapContextAttempts };
    });
    assert.equal(fallback.attempts, 1, 'the remap renderer reached the unavailable canvas context');
    assert.deepEqual({ sourceHidden: fallback.sourceHidden, visibility: fallback.visibility }, { sourceHidden: false, visibility: 'hidden' },
      'a failed remap canvas restores the source video instead of leaving a hidden source and hidden canvas');
  } finally { await s.close(); removeTemp(dir); }
});

test('a film of many video clips is ready without loading their pictures; a frame loads the videos near it, nearest first', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-lazy-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const s = await open(dir);
  try {
    assert.equal(s.film.meta.duration, 15);
    assert.deepEqual((await videosNow(s.film)).filter((v) => v.file), [], 'ready: no video holds its file');
    await s.film.seek(7.25);
    const now = await videosNow(s.film);
    const on = now.find((v) => v.shown);
    assert.equal(on.id, 'v14');
    assert.ok(on.ready && Math.abs(on.time - ((14 * 0.37) % 5 + 0.25)) < 0.01, `the frame waited for its video: ${JSON.stringify(on)}`);
    const held = now.filter((v) => v.file).map((v) => Number(v.id.slice(1)));
    assert.ok(held.every((i) => i * 0.5 + 0.5 >= 7.25 - 1 && i * 0.5 <= 7.25 + 4), `only those near t hold their file: ${held}`);
    /* far on: those near the first moment let theirs go */
    await s.film.seek(14.2);
    const later = (await videosNow(s.film)).filter((v) => v.file).map((v) => Number(v.id.slice(1)));
    assert.ok(later.includes(28) && !later.includes(14), `${later}`);
  } finally {
    await s.close();
  }
});

test('a video loaded only when its frame is asked draws the same picture as one long loaded: exact for export', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-lazy-exact-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const s = await open(dir);
  try {
    const fresh = await FilmPage.open(s.browser, s.site.url, s.entry);
    const times = [9.3, 2.05, 13.85, 0.4];
    /* one page draws each moment cold; the other has drawn the film around it first */
    for (const t of [11, 1.2, 14.9, 5.5, 3.3]) await s.film.seek(t);
    for (const t of times) {
      await fresh.seek(t);
      const cold = await fresh.capture({ format: 'png' });
      await s.film.seek(t);
      const warm = await s.film.capture({ format: 'png' });
      assert.ok(cold.equals(warm), `the same picture at ${t}`);
      await fresh.close().catch(() => {});
      Object.assign(fresh, await FilmPage.open(s.browser, s.site.url, s.entry));
    }
  } finally {
    await s.close();
  }
});

test('watched, a still moment whose video frame is decoded but never presented (Chromium) is sought again until it shows', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-unshown-watched-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      /* every frame said presented goes through here; `swallow`: the next one is never said to be (the picture stays
         where it was) */
      const real = v.requestVideoFrameCallback.bind(v);
      let swallow = false;
      v.requestVideoFrameCallback = (callback) => real((now, meta) => {
        if (!swallow) { callback(now, meta); return; }
        swallow = false;
        v.requestVideoFrameCallback(callback);
      });
      await window.__filmEditor.watch(1.5);
      await new Promise((r) => setTimeout(r, 500));
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push(v.currentTime));
      swallow = true;
      const t0 = performance.now();
      await window.__filmEditor.watch(3.25);
      /* the editor is told the moment is drawn at once: the scrub goes on as fast as the decoder */
      const told = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 2500));
      return { seeks, told, swallowed: !swallow };
    });
    assert.ok(seen.swallowed, 'the frame was presented, and not said to be');
    assert.equal(seen.seeks.length, 2, `sought again once: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(seen.seeks[1] - 2.25) < 0.002, `the same frame: ${seen.seeks[1]}`);
    assert.ok(seen.told < 900, `${Math.round(seen.told)} ms`);
  } finally {
    await s.close();
  }
});

test('a video woken ahead while hidden, then shown: its old frame presented again after the seek is not taken for the sought one', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-stale-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 2, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      /* before the clip: its video is woken at its first frame, hidden */
      await window.film.frame(1.5);
      const real = v.requestVideoFrameCallback.bind(v);
      const presented = [];
      const watch = () => real((now, meta) => { presented.push(meta.mediaTime); watch(); });
      watch();
      /* the clip comes on and the browser presents the frame the video holds once more, late: after the seek under
         way is done, as a slow machine has it */
      let late = true;
      v.requestVideoFrameCallback = (callback) => {
        if (!late) return real(callback);
        late = false;
        const old = v.currentTime;
        const fire = () => callback(performance.now(), { mediaTime: old });
        setTimeout(() => (v.seeking ? v.addEventListener('seeked', fire, { once: true }) : fire()), 0);
        return 0;
      };
      await window.film.frame(2.75);
      return presented;
    });
    /* 10 frames a second: the frame at 0.75 s of the video is the one from 0.7 s */
    assert.ok(seen.some((m) => Math.abs(m - 0.7) < 0.01), `the frame at 0.75 s was on screen when the frame was done: ${seen}`);
  } finally {
    await s.close();
  }
});

test('a video coming on is drawn visible before it is sought: a frame made current as it turns visible kept the old picture', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-coming-on-');
  /* `u` first, so how long the file's frames last is known before `v` comes on */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'u', src: 'a.mp4', time: [0, 1] }, { id: 'v', src: 'a.mp4', at: 2, time: [0, 4] },
  ] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.getElementById('v');
      await window.film.frame(0.5);
      /* before the clip: its video is woken at its first frame, hidden */
      await window.film.frame(1.5);
      let drawn = 0;
      let on = true;
      const count = () => { drawn++; if (on) requestAnimationFrame(count); };
      requestAnimationFrame(count);
      let shown = null;
      new MutationObserver(() => { if (shown == null && v.style.visibility === 'visible') shown = drawn; }).observe(v, { attributeFilter: ['style'] });
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push({ drawn: drawn - shown, visible: v.style.visibility }));
      await window.film.frame(2.75);
      on = false;
      return seeks;
    });
    assert.equal(seen.length, 1, JSON.stringify(seen));
    assert.equal(seen[0].visible, 'visible');
    assert.ok(seen[0].drawn >= 2, `drawn visible ${seen[0].drawn} times before the seek`);
  } finally {
    await s.close();
  }
});

test('a film of many pages keeps only a few open: one far from the playhead is closed, and opened again draws as before', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-pages-'));
  const clips = [];
  for (let i = 0; i < 12; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0"><p id="w"></p><p id="o">own</p>
<script>window.film={duration:1,frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i, ...(i === 11 ? { overrides: [{ at: '#o', text: 'tweaked' }] } : {}) });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const s = await open(dir);
  const now = () => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => {
    const doc = f.contentWindow?.film ? f.contentDocument : null;
    return doc ? `${doc.getElementById('w').textContent}|${doc.getElementById('o').textContent}` : null;
  }));
  try {
    assert.equal(s.film.meta.duration, 12, 'every page\'s length is known, the closed ones\' too');
    assert.ok((await now()).filter(Boolean).length <= 8, 'loaded: no more than 8 open');
    await s.film.seek(11.5);
    let pages = await now();
    assert.equal(pages[11], 'p11 0.50|tweaked', 'opened, drawn at its moment, its tweak on it');
    assert.ok(pages.filter(Boolean).length <= 8, `no more than 8 open: ${pages}`);
    await s.film.seek(0.25);
    pages = await now();
    assert.equal(pages[0], 'p0 0.25|own');
    assert.ok(pages.filter(Boolean).length <= 8, `${pages}`);
    await s.film.seek(11.75);
    assert.equal((await now())[11], 'p11 0.75|tweaked', 'closed and opened again: the same page');
  } finally {
    await s.close();
  }
});

test('a page Windows had no network buffer for (net::ERR_NO_BUFFER_SPACE) is loaded again; another failure is not', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-no-buffer-'));
  writeFileSync(join(dir, 'p.html'), page('hello', 1));
  const site = await serve(dir);
  const browser = await launch();
  /** The browser, its pages' first `n` loads failing with `why` as Chromium says it. */
  const failing = (/** @type {number} */ n, /** @type {string} */ why) => {
    const loads = { count: 0 };
    return { loads, browser: /** @type {any} */ ({ newContext: async (/** @type {any} */ o) => {
      const context = await browser.newContext(o);
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const p = await newPage();
        const goto = p.goto.bind(p);
        p.goto = async (url, opts) => (++loads.count <= n ? Promise.reject(new Error(`page.goto: ${why} at ${url}`)) : goto(url, opts));
        return p;
      };
      return context;
    } }) };
  };
  try {
    let f = failing(2, 'net::ERR_NO_BUFFER_SPACE');
    const film = await FilmPage.open(f.browser, site.url, 'p.html');
    assert.equal(film.meta.duration, 1);
    assert.equal(f.loads.count, 3);
    await film.close();
    f = failing(3, 'net::ERR_NO_BUFFER_SPACE');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html'), /ERR_NO_BUFFER_SPACE/);
    f = failing(1, 'net::ERR_CONNECTION_REFUSED');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html'), /ERR_CONNECTION_REFUSED/);
    assert.equal(f.loads.count, 1);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('look\'s check and a render of a film of many video clips: the same t draws the same picture, every frame there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const { look } = await import('./look.mjs');
  const { render } = await import('./render.mjs');
  const dir = footage('of-lazy-look-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const r = await look([dir], { count: 8 });
  /* a check that failed keeps what it drew for CI to upload: the two pictures of the t that differed */
  if (r.ok === false && process.env.OPENFILM_TEST_ARTIFACTS) {
    const kept = join(process.env.OPENFILM_TEST_ARTIFACTS, 'many-video-clips');
    cpSync(join(dir, '.film/cache/look'), kept, { recursive: true });
    writeFileSync(join(kept, 'look.txt'), `${r.lines.join('\n')}\n`);
  }
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /same t, same picture/);
  const { out } = await render([dir], { fps: 10, workers: 2, onProgress: () => {} });
  const facts = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames:format=duration', '-of', 'json', out], { encoding: 'utf8' }));
  assert.equal(Number(facts.streams.find((st) => st.codec_type === 'video').nb_read_frames), 150);
  assert.ok(Math.abs(Number(facts.format.duration) - 15) < 0.1, facts.format.duration);
});

test('fades: a clip\'s picture shows its own opacity times its ramp at t, the same at the same t; its sound carries them', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fade-'));
  writeFileSync(join(dir, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>');
  writeFileSync(join(dir, 'p.html'), page('p', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(3));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'red.svg', id: 'red', at: 1, time: [0, 4], style: 'opacity: 0.8', overrides: [{ fade: [1, 0.5] }] }] },
    { clips: [{ src: 'p.html', id: 'p', overrides: [{ fade: [0, 2] }] }] },
    { clips: [{ src: 'hum.wav', id: 'hum', time: [0, 2], overrides: [{ fade: [0.25, 0.5] }] }] },
  ] }));
  const s = await open(dir);
  try {
    const opacity = async (t) => {
      await s.film.seek(t);
      return s.film.page.evaluate(() => [...document.querySelectorAll('img, iframe')].map((el) => Math.round(Number(getComputedStyle(el).opacity) * 1000) / 1000));
    };
    /* red: 1 s in from its start at 1 s, 0.5 s out to its end at 5 s, of its own 0.8; p: 2 s out to its end at 4 s */
    assert.deepEqual(await opacity(1.5), [0.4, 1]);
    assert.deepEqual(await opacity(3), [0.8, 0.5]);
    assert.equal((await opacity(4.75))[0], 0.4);
    assert.deepEqual(await opacity(1.5), [0.4, 1], 'the same t, the same picture, whatever came before');
    /* an editor reads the clip's own opacity, not the fade's */
    const look = await s.film.page.evaluate(() => window.__filmSpans().find((c) => c.id === 'red').look.opacity);
    assert.equal(look, '0.8');
    assert.deepEqual(s.film.meta.sounds.map((x) => x.fade), [[0.25, 0.5]]);
  } finally {
    await s.close();
  }
});

test('an edit that puts a new video on at the moment shown has its frame ready before the edit shows: the picture is never black for it', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-cue-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=10:duration=4', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'r', src: 'red.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(2.5));
    /* ⌘B at 2: the second half is a clip of its own, a new element whose file is not loaded */
    const split = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'r', src: 'red.mp4', time: [0, 2] }, { id: 'r-2', src: 'red.mp4', at: 2, time: [2, 4] }] }] };
    const changed = await s.film.page.evaluate(async (film) => {
      const ok = await window.__filmEditor.update(film);
      const fresh = document.getElementById('r-2'), old = document.getElementById('r');
      return { ok, ready: fresh.readyState >= 2, time: fresh.currentTime, fresh: fresh.style.visibility, old: old.style.visibility };
    }, split);
    /* changed: the new video was loaded and sought to its frame before the change showed, and shows at once (the old
       one is let go when the moment is drawn again) */
    assert.deepEqual({ ...changed, time: Math.round(changed.time * 100) / 100 }, { ok: true, ready: true, time: 2.5, fresh: 'visible', old: 'visible' });
    const drawn = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(2.5);
      return { fresh: document.getElementById('r-2').style.visibility, old: document.getElementById('r').style.visibility };
    });
    assert.deepEqual(drawn, { fresh: 'visible', old: 'hidden' }, 'drawn again: the new video shows the frame it was given');
    let [r, g, b] = await middleColour(s.film);
    for (let i = 0; i < 20 && !(r > 200); i++) {
      await new Promise((done) => setTimeout(done, 100));
      [r, g, b] = await middleColour(s.film);
    }
    assert.ok(r > 200 && g < 80 && b < 80, `the video's picture, not black (${r}, ${g}, ${b})`);
  } finally {
    await s.close();
  }
});

test('a curved video keeps the shared source mapping and changes its media rate with the curve', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-curve-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=4', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', time: [1, 3], speedCurve: [{ at: 0, speed: 1 }, { at: 0.5, speed: 2 }, { at: 1.5, speed: 3 }] }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const draw = async (t) => {
        await window.__filmEditor.watch(t, { rate: 1, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, rate: v.playbackRate, paused: v.paused };
      };
      const boundary = Math.log(2) / 2;
      await window.__filmEditor.watch(0);
      await window.__filmEditor.watch(boundary);
      const still = { time: v.currentTime, paused: v.paused };
      const first = await draw(boundary);
      const second = await draw(boundary + 0.05);
      return { still, first, second };
    });
    assert.ok(Math.abs(result.still.time - 1.5) < 0.05, JSON.stringify(result));
    assert.ok(result.still.paused, JSON.stringify(result));
    assert.ok(Math.abs(result.second.rate - result.first.rate) > 0.05, JSON.stringify(result));
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('a curved video prerolls at its first rate before the cut', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-curve-preroll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=4', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', at: 1, time: [2, 3], speedCurve: [{ at: 0, speed: 1 }, { at: 0.5, speed: 3 }] }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const draw = async (t) => {
        await window.__filmEditor.watch(t, { rate: 1, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, paused: v.paused, rate: v.playbackRate };
      };
      const cued = await draw(0.5);
      const rolling = await draw(0.85);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const on = await draw(1.1);
      await new Promise((resolve) => setTimeout(resolve, 120));
      return { cued, rolling, on: { time: v.currentTime, paused: v.paused, rate: v.playbackRate } };
    });
    assert.ok(result.cued.paused, JSON.stringify(result));
    assert.ok(Math.abs(result.cued.time - 1.8) < 0.05, JSON.stringify(result));
    assert.ok(!result.rolling.paused, JSON.stringify(result));
    assert.ok(result.rolling.time >= 1.8 && result.rolling.time <= 2.01, JSON.stringify(result));
    assert.ok(result.on.time > 2, JSON.stringify(result));
    assert.ok(result.on.rate > 1, JSON.stringify(result));
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('a clip slower than a browser plays (0.1× at the viewer\'s 0.25×) is followed by its frames; at 1× it rolls at 0.1×', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-slow-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=4', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', time: [1, 3], speed: 0.1 }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const errors = [];
      window.addEventListener('error', (e) => errors.push(e.message));
      const draw = async (t, rate) => {
        await window.__filmEditor.watch(t, { rate, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, rate: v.playbackRate, paused: v.paused };
      };
      await window.__filmEditor.watch(0);
      /* 1/40: no rate the browser takes; sought instead, 5 film seconds into it being half a source second in */
      await draw(4.9, 0.25);
      const slow = await draw(5, 0.25);
      /* at the viewer's 1× it is 0.1×, which a browser plays */
      await draw(6, 1);
      const rolling = await draw(6.05, 1);
      return { slow, rolling, errors };
    });
    assert.ok(result.slow.paused && Math.abs(result.slow.time - 1.5) < 0.05, JSON.stringify(result));
    assert.ok(!result.rolling.paused && result.rolling.rate >= 1 / 16 && Math.abs(result.rolling.rate - 0.1) < 0.01, JSON.stringify(result));
    assert.deepEqual(result.errors, []);
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

for (const playing of [true, false]) test(`${playing ? 'playing' : 'scrubbing'}, frames asked before the last is drawn (a host giving up on a slow one) do not leave a page's footage sought back and forth`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-giveup-'));
  /* a heavy recording, a key frame in five seconds: each seek takes a while, so frames overlap */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5', '-pix_fmt', 'yuv420p', '-g', '150', join(dir, 'rec.mp4')]);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto"></video>
<script>
const v = document.getElementById('v');
const seekTo = (want) => new Promise((ok) => {
  const go = () => {
    if (!v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - want) < 0.002) return ok();
    v.addEventListener('seeked', go, { once: true });
    if (Math.abs(v.currentTime - want) >= 0.002) v.currentTime = want;
  };
  go();
});
window.film = { duration: 4, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { return seekTo(Math.floor(t * 30 + 1e-6) / 30 + 0.5 / 30); } };
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html' }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async (playing) => {
      const v = document.getElementById('page').contentDocument.getElementById('v');
      let seeks = 0;
      v.addEventListener('seeking', () => { seeks += 1; });
      /* ten frames, each asked before the one before is drawn, far apart in the file (each one a real seek), as a
         host that gave up on each in turn would */
      const drawn = [];
      for (const t of [0, 2, 0.7, 3.1, 1.4, 2.6, 0.2, 1.9, 3.5, 1]) {
        drawn.push(window.__filmEditor.watch(t, playing ? { rate: 1, now: t } : null));
        await new Promise((r) => setTimeout(r, 5));
      }
      const all = await Promise.race([Promise.all(drawn.slice(-1)).then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))]);
      /* left alone a moment: nothing goes on seeking by itself */
      const after = seeks;
      await new Promise((r) => setTimeout(r, 1000));
      return { all, seeks, more: seeks - after };
    }, playing);
    assert.ok(seen.all, 'the last frame drawn');
    assert.equal(seen.more, 0, `still seeking on its own: ${JSON.stringify(seen)}`);
  } finally {
    await s.close();
  }
});

test('parked clips wake on jumps, exact cuts and edits without leaving old frames visible', {timeout:45000}, async () => {
  const dir = mkdtempSync(join(tmpdir(),'of-parked-'));
  let session;
  try {
    writeFileSync(join(dir,'card.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
    const clips=Array.from({length:256},(_,i)=>({id:'still'+i,src:'card.png',time:[0,1],at:i}));
    const value={stage:{w:320,h:180},tracks:[{clips}]};
    writeFileSync(join(dir,'film.html'),filmHtml(value));
    session=await open(dir);
    const active = (t,mode)=>session.film.page.evaluate(async ({t,mode})=>{
      if(mode==='exact') await window.film.frame(t);
      else await window.__filmEditor.watch(t,mode==='play'?{now:t,rate:1}:null);
      return [...document.querySelectorAll('img[id^="still"]')].filter(el=>el.style.visibility==='visible').map(el=>el.id);
    },{t,mode});
    for (const t of [0,0.5,1,1.5,255.1,4.5,0,128.9,129,255.9]) {
      for (const mode of ['play','scrub','exact']) assert.deepEqual(await active(t,mode),['still'+Math.floor(t)]);
    }
    clips[8].at=260;
    assert.equal(await session.film.page.evaluate(v=>window.__filmEditor.update(v),value),true);
    assert.deepEqual(await active(8.5,'scrub'),[]);
    assert.deepEqual(await active(260.5,'play'),['still8']);
  } finally {
    if(session) await session.close();
    removeTemp(dir);
  }
});

