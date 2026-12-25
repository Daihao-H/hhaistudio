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

test('a disabled clip retains its length and level, stays on the timeline, and can be enabled without hiding its neighbours', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-disabled-'));
  writeFileSync(join(dir, 'card.html'), page('card', 4));
  writeFileSync(join(dir, 'tone.wav'), silence(4));
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'off', src: 'card.html', time: [0, 4], disabled: true }, { id: 'later', src: 'card.html', at: 4, time: [0, 4] }] },
    { clips: [{ id: 'sound', src: 'tone.wav', volume: 0.37, disabled: true }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    assert.equal(s.film.meta.duration, 8);
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSounds()), []);
    assert.equal(await s.film.page.locator('#off').evaluate((el) => el.style.visibility), 'hidden');
    assert.equal((await s.film.page.evaluate(() => window.__filmSpans())).length, 3);
    delete value.tracks[0].clips[0].disabled;
    delete value.tracks[1].clips[0].disabled;
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), value), true);
    await s.film.seek(1);
    assert.equal(await s.film.page.locator('#off').evaluate((el) => el.style.visibility), 'visible');
    assert.equal((await s.film.page.evaluate(() => window.__filmSounds()))[0].volume, 0.37);
    await s.film.seek(5);
    assert.equal(await s.film.page.locator('#later').evaluate((el) => el.style.visibility), 'visible');
  } finally { await s.close(); removeTemp(dir); }
});

test('clips that overlap on one track crossfade through each other: the one before fades out, the one after in', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-crossfade-'));
  writeFileSync(join(dir, 'a.html'), page('a', 2));
  writeFileSync(join(dir, 'b.html'), page('b', 2));
  writeFileSync(join(dir, 'tone.wav'), silence(2));
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'a', src: 'a.html', time: [0, 2] }, { id: 'b', src: 'b.html', at: 1.5, time: [0, 2] }] },
    { clips: [{ id: 's1', src: 'tone.wav', time: [0, 2] }, { id: 's2', src: 'tone.wav', at: 1.5, time: [0, 2] }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  try {
    /* 两段重叠半秒：后一段从它的起点淡入，前一段在结尾淡出，重叠区就是交叉过渡 */
    assert.deepEqual(
      await s.film.page.evaluate(() => window.__filmSounds().map(({ clip, fade }) => [clip, fade])),
      [['s1', [0, 0.5]], ['s2', [0.5, 0]]],
      'the sound of the two overlaps too',
    );
    const opacity = (id) => s.film.page.locator(`#${id}`).evaluate((el) => el.style.getPropertyValue('opacity'));
    await s.film.seek(1.4);
    assert.equal(await opacity('a'), '', 'before the overlap the picture is whole');
    await s.film.seek(1.5);
    assert.equal(await opacity('a'), '', 'the overlap just started: the one before is still whole');
    assert.equal(await opacity('b'), '0');
    await s.film.seek(1.75);
    assert.equal(await opacity('a'), '0.5');
    assert.equal(await opacity('b'), '0.5');
    await s.film.seek(1.99);
    assert.ok(Number(await opacity('a')) < 0.03);
    assert.ok(Number(await opacity('b')) > 0.97);
    /* 缩到 0.1 s：太短，不算过渡，两段都不淡化 */
    const less = { ...value, tracks: value.tracks.map((track, i) => (i !== 0 ? track : { clips: [
      { id: 'a', src: 'a.html', time: [0, 2] }, { id: 'b', src: 'b.html', at: 1.9, time: [0, 2] },
    ] })) };
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), less), true);
    assert.deepEqual(
      await s.film.page.evaluate(() => window.__filmSounds().map(({ clip, fade }) => [clip, fade])),
      [['s1', [0, 0.5]], ['s2', [0.5, 0]]],
      'the sound track did not change',
    );
    await s.film.seek(1.95);
    assert.equal(await opacity('a'), '');
    assert.equal(await opacity('b'), '');
    /* ⇧ 重叠写入显式零淡化：它是硬重叠标记，运行时不得再推导自动交叉淡化 */
    const hard = { ...value, tracks: value.tracks.map((track, i) => (i !== 1 ? track : { clips: [
      { id: 's1', src: 'tone.wav', time: [0, 2] },
      { id: 's2', src: 'tone.wav', at: 1.5, time: [0, 2], overrides: [{ fade: [0, 0] }] },
    ] })) };
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), hard), true);
    assert.deepEqual(
      await s.film.page.evaluate(() => window.__filmSounds().map(({ fade }) => fade ?? [0, 0])),
      [[0, 0], [0, 0]],
      'the explicit hard overlap stays silent at its edges instead of fading',
    );
  } finally { await s.close(); removeTemp(dir); }
});

test('a hidden track\'s clips are still placed for an editor, but neither drawn nor counted in the film\'s length', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hidden-'));
  writeFileSync(join(dir, 'top.html'), page('top', 3));
  writeFileSync(join(dir, 'under.html'), page('under', 2));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { hidden: true, clips: [{ src: 'top.html', id: 'top' }] },
    { clips: [{ src: 'under.html', id: 'under' }] },
  ] }));
  const s = await open(dir);
  try {
    const spans = await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end]));
    assert.deepEqual(spans, [['top', 0, 3], ['under', 0, 2]], 'the hidden clip is on the timeline');
    assert.equal(s.film.meta.duration, 2, 'its length is not the film\'s');
    await s.film.seek(1);
    const shown = await s.film.page.evaluate(() => [...document.querySelectorAll('body > section > *')].map((el) => el.style.visibility));
    assert.deepEqual(shown, ['hidden', 'visible']);
  } finally {
    await s.close();
  }
});

test('a film in a film: its picture is a page\'s, and its sound is heard where the clip plays that part of it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  mkdirSync(join(dir, 'parts', 'intro'), { recursive: true });
  /* its own sound from 1 to 4 of its 4 seconds, fading in and out */
  writeFileSync(join(dir, 'parts', 'intro', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html' }] },
    { clips: [{ id: 'hum', src: '../../hum.wav', at: 1, time: [0, 3], volume: 0.5, overrides: [{ fade: [0.25, 0.25] }] }] },
  ] }));
  /* the clip plays 0.5 to 3.5 of it, from 2 on this film */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html', at: 2, time: [0.5, 3.5] }] },
  ] }));
  const s = await open(dir);
  try {
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.deepEqual(sounds.map(({ clip, src, at, from, to, volume, fade }) => ({ clip, src, at, from, to, volume, fade })), [
      /* its part from 1 to 3.5 of it: at 2.5 here, the file's 0 to 2.5, its fade out cut off with the clip's end */
      { clip: 'intro/hum', src: '/hum.wav', at: 2.5, from: 0, to: 2.5, volume: 0.5, fade: [0.25, 0] },
    ]);
    await s.film.seek(3);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#intro').style.visibility), 'visible');
  } finally {
    await s.close();
  }
});

test('timeline sound metadata carries time remap only when audio follows it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-remap-sounds-'));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  const timeRemap = { clipId: 'follow', enable: true, interpMode: 'nearest', reverse: true, audioFollow: true,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'end', outTime: 2, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ] };
  try {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'follow', src: 'hum.wav', time: [0, 4], speed: 9, timeRemap },
      { id: 'ignore', src: 'hum.wav', time: [0, 4], speed: 2, timeRemap: { ...timeRemap, clipId: 'ignore', audioFollow: false } },
    ] }] }));
    const s = await open(dir);
    try {
      const sounds = await s.film.page.evaluate(() => window.__filmSounds());
      assert.equal(sounds.length, 2);
      assert.deepEqual(sounds[0].timeRemap, timeRemap);
      assert.equal(sounds[0].timeRemapOffset, 0);
      assert.equal(sounds[0].from, 0);
      assert.equal(sounds[0].to, 4);
      assert.equal(sounds[1].timeRemap, undefined, 'audioFollow false keeps the old speed path');
      assert.equal(sounds[1].speed, 2);
    } finally { await s.close(); }
  } finally { removeTemp(dir); }
});

test('a page without a size of its own is laid out at its clip\'s size, scaled into its box as a video is', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sized-'));
  writeFileSync(join(dir, 'wide.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  /* a 16:9 page on a 3:4 stage: laid out at 320 × 180 and scaled to the stage's width, not laid out again at 240 × 320 */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 240, h: 320 }, tracks: [
    { clips: [{ src: 'wide.html', id: 'wide', size: { w: 320, h: 180 }, box: { x: 0, y: 92, w: 240, h: 135 } }] },
  ] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
    }));
    assert.deepEqual(seen, [[320, 180, 0, 92, 240, 135]]);
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.w, c.h, c.reflows])), [[320, 180, true]]);
  } finally {
    await s.close();
  }
});

test('an exact frame of a page waits for its pictures, though its film is ready without them', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-picture-'));
  /* a picture that takes 2 s to come: the page's window.film is there long before */
  const slow = createServer((req, res) => setTimeout(() => res.writeHead(200, { 'content-type': 'image/svg+xml' })
    .end('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>'), 2000));
  await new Promise((done) => slow.listen(0, '127.0.0.1', done));
  writeFileSync(join(dir, 'p.html'), page('p', 2).replace('<p>p</p>', `<img src="http://127.0.0.1:${slow.address().port}/red.svg" style="display:block">`));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p' }] }] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const [r, g, b] = await middleColour(s.film);
    assert.ok(r > 200 && g < 80 && b < 80, `the page's picture, not its background (${r}, ${g}, ${b})`);
  } finally {
    await s.close();
    slow.closeAllConnections();
    await new Promise((done) => slow.close(done));
    removeTemp(dir);
  }
});

test('a page with a duration and no time plays all of it, and holds its last frame past its end', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hold-'));
  writeFileSync(join(dir, 'p.html'), endless.replace('window.film={', 'window.film={duration:2,'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'all' }, { src: 'p.html', id: 'held', at: 2, time: [0, 3] }] },
  ] }));
  const s = await open(dir);
  try {
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end])), [['all', 0, 2], ['held', 2, 5]]);
    await s.film.seek(4.5);
    assert.equal(await s.film.page.evaluate(() => document.querySelectorAll('iframe')[1].contentWindow.lastT), 2 - 1e-3);
  } finally {
    await s.close();
  }
});

test('an exact frame of a video sought there waits for its own frame on screen, not one presented before the seek was done', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-sought-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      await window.film.frame(1);
      /* every frame presented from here, and one more presentation before the seek is done: the old frame shown again
         (a video turning visible), as a slow machine has it */
      const real = v.requestVideoFrameCallback.bind(v);
      const presented = [];
      const watch = () => real((now, meta) => { presented.push(meta.mediaTime); watch(); });
      watch();
      const old = v.currentTime;
      let early = true;
      v.requestVideoFrameCallback = (callback) => {
        if (!early) return real(callback);
        early = false;
        queueMicrotask(() => callback(performance.now(), { mediaTime: old }));
        return 0;
      };
      await window.film.frame(3.25);
      return presented;
    });
    /* 10 frames a second: the frame at 2.25 s of the video is the one from 2.2 s */
    assert.ok(seen.some((m) => Math.abs(m - 2.2) < 0.01), `the frame at 2.25 s was on screen when the frame was done: ${seen}`);
  } finally {
    await s.close();
  }
});

test('a sought frame that is decoded but never presented (a seek just after loading, Chromium) is sought again until it shows', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-unshown-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      await window.film.frame(1);
      /* the first seek's frame is never said to be presented (the picture stays where it was); the next ones are */
      const real = v.requestVideoFrameCallback.bind(v);
      let swallowed = false;
      v.requestVideoFrameCallback = (callback) => {
        if (swallowed) return real(callback);
        swallowed = true;
        return 0;
      };
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push(v.currentTime));
      const t0 = performance.now();
      await window.film.frame(3.25);
      return { seeks, ms: performance.now() - t0, at: v.currentTime };
    });
    assert.equal(seen.seeks.length, 2, `sought again once: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(seen.at - 2.25) < 0.002, `on the frame for 2.25 s: ${seen.at}`);
    /* the second seek is shown at once: not the last try's long wait */
    assert.ok(seen.ms < 2500, `${Math.round(seen.ms)} ms`);
  } finally {
    await s.close();
  }
});

test('an edit that splits, adds, removes or moves clips to a new track changes the film in place, without loading it again', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-inplace-');
  writeFileSync(join(dir, 'title.html'), page('title', 2));
  const film = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'v0', src: 'a.mp4', time: [0, 2] }, { id: 'v1', src: 'b.mp4', at: 2 }] },
    { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const update = (value) => s.film.page.evaluate((v) => window.__filmEditor.update(v), value);
  const spans = () => s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end]));
  const ids = () => s.film.page.evaluate(() => [...document.querySelectorAll('body > section')].map((sec) => [...sec.children].filter((el) => !el.hasAttribute('data-time-remap-frame')).map((el) => el.id)));
  try {
    await s.film.page.evaluate(() => { window.__same = true; });
    assert.deepEqual(await spans(), [['v0', 0, 2], ['v1', 2, 8], ['hum', 0, 6]]);
    /* ⌘B at 5 in the clip that plays to its file's end: its second half plays to the end too */
    film.tracks[0].clips = [{ id: 'v0', src: 'a.mp4', time: [0, 2] }, { id: 'v1', src: 'b.mp4', at: 2, time: [0, 3] }, { id: 'v1-2', src: 'b.mp4', at: 5, time: [3] }];
    assert.equal(await update(film), true);
    assert.deepEqual(await spans(), [['v0', 0, 2], ['v1', 2, 5], ['v1-2', 5, 8], ['hum', 0, 6]]);
    assert.deepEqual(await ids(), [['v0', 'v1', 'v1-2'], ['hum']]);
    await s.film.seek(6);
    const second = (await videosNow(s.film)).find((v) => v.id === 'v1-2');
    assert.ok(second.shown && second.ready && Math.abs(second.time - 4) < 0.01, JSON.stringify(second));
    /* a page added, the first video deleted, the sound detached to a track of its own */
    film.tracks = [
      { clips: [{ id: 'title', src: 'title.html', at: 0.5 }] },
      { clips: [{ id: 'v1', src: 'b.mp4', at: 2, time: [0, 3] }, { id: 'v1-2', src: 'b.mp4', at: 5, time: [3] }] },
      { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
      { clips: [{ id: 'v1-sound', src: 'b.mp4', sound: true, at: 2, time: [0, 3] }] },
    ];
    assert.equal(await update(film), true);
    assert.deepEqual(await spans(), [['title', 0.5, 2.5], ['v1', 2, 5], ['v1-2', 5, 8], ['hum', 0, 6], ['v1-sound', 2, 5]]);
    assert.deepEqual((await s.film.page.evaluate(() => window.__filmSounds())).map((x) => x.clip), ['v1', 'v1-2', 'hum', 'v1-sound']);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#v0')), null, 'the deleted clip\'s element is gone');
    await s.film.seek(1);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#title').style.visibility), 'visible', 'the new page draws');
    /* a file that is not there: the film is loaded again (which says why) */
    assert.equal(await update({ ...film, tracks: [...film.tracks, { clips: [{ id: 'gone', src: 'gone.mp4' }] }] }), false);
    assert.equal(await s.film.page.evaluate(() => window.__same), true, 'the same page all along');
  } finally {
    await s.close();
  }
});

test('another stage size changes the film in place: the body, the film\'s size and every clip placed again', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-reshape-'));
  writeFileSync(join(dir, 'wide.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  writeFileSync(join(dir, 'chip.html'), page('chip', 2).replace('width:320,height:180', 'width:80,height:40'));
  const film = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'chip', src: 'chip.html', box: { x: 20, y: 30, w: 80 } }] },
    { clips: [{ id: 'wide', src: 'wide.html' }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const frames = () => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
    const r = el.getBoundingClientRect();
    return [el.id, el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
  }));
  try {
    await s.film.page.evaluate(() => { window.__same = true; });
    /* 3:4, as Studio writes it: the wide page keeps 320 × 180 as its size, scaled into its box */
    film.stage = { w: 240, h: 320 };
    film.tracks[1].clips[0] = { id: 'wide', src: 'wide.html', size: { w: 320, h: 180 }, box: { x: 0, y: 92, w: 240, h: 135 } };
    /* the head as Studio tells it after writing the file: only its viewport changed */
    const head = filmHead(filmHtml(film));
    assert.equal(await s.film.page.evaluate(([v, h]) => window.__filmEditor.update(v, h), [film, head]), true);
    await s.film.seek(1);
    assert.deepEqual(await s.film.page.evaluate(() => [document.body.style.width, document.body.style.height, window.film.width, window.film.height]), ['240px', '320px', 240, 320]);
    assert.deepEqual(await frames(), [['chip', 80, 40, 20, 30, 80, 40], ['wide', 320, 180, 0, 92, 240, 135]]);
    /* a page without a size of its own or of its clip is laid out at the new stage */
    film.tracks[1].clips[0] = { id: 'wide', src: 'wide.html' };
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film), true);
    await s.film.seek(1);
    assert.deepEqual((await frames())[1], ['wide', 240, 320, 0, 0, 240, 320]);
    /* other styles in the head: the film has to be loaded again */
    assert.equal(await s.film.page.evaluate(([v, h]) => window.__filmEditor.update(v, h), [film, filmHead(filmHtml(film)).replace('</head>', '<style>p{color:red}</style></head>')]), false);
    assert.equal(await s.film.page.evaluate(() => window.__same), true, 'the same page all along');
  } finally {
    await s.close();
  }
});

test('a text override with line breaks: all the words of an element of <br>s, a <br> at each break; taken away, it is as it was', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-lines-'));
  writeFileSync(join(dir, 'title.html'), `<!doctype html><body style="margin:0"><h1 id="a">Start here,<br>make your film.</h1><p id="b">One line</p><p id="c">Quiet <em>you</em></p>
<script>window.film={duration:2,frame(){}}</script></body>`);
  const film = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'title', src: 'title.html', overrides: [
    { at: '#a', text: 'From here,\nyour own\nfilm.' }, { at: '#b', text: 'Two\nlines' }, { at: '#c', text: 'Loud' },
  ] }] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const html = () => s.film.page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    return ['a', 'b', 'c'].map((id) => doc.getElementById(id).innerHTML);
  });
  try {
    await s.film.seek(1);
    assert.deepEqual(await html(), ['From here,<br>your own<br>film.', 'Two<br>lines', 'Loud<em>you</em>']);
    film.tracks[0].clips[0].overrides = [];
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film), true);
    await s.film.seek(1);
    assert.deepEqual(await html(), ['Start here,<br>make your film.', 'One line', 'Quiet <em>you</em>']);
  } finally {
    await s.close();
  }
});

test('a host waits for a film as long as it keeps loading; a page that never gets further fails in time', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-progress-'));
  /* five pages ready one after another, 0.5 s apart: 2.5 s in all, longer than the host waits without news */
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><script>window.film={duration:1,width:320,height:180,ready:new Promise((r)=>setTimeout(r,${i * 500})),frame(){}}</script>`);
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: Array.from({ length: 5 }, (_, i) => ({ clips: [{ src: `p${i + 1}.html` }] })) }));
  writeFileSync(join(dir, 'slow.html'), '<!doctype html><script>window.film={duration:1,ready:new Promise((r)=>setTimeout(r,2500)),frame(){}}</script>');
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'film.html', { readyMs: 1200 });
    assert.equal(film.meta.duration, 1);
    await film.close();
    await assert.rejects(FilmPage.open(browser, site.url, 'slow.html', { readyMs: 1200 }), /film\.ready did not finish within 1\.2 s/);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('watched, a film shows the video on at the moment first asked for, sought once its file is there (at its first second too)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-first-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=10:duration=4', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'first', src: 'red.mp4', time: [0, 2] },
    { id: 'later', src: 'red.mp4', at: 2, time: [1, 3] },
  ] }] }));
  const s = await open(dir);
  try {
    for (const [t, id, want] of [[0, 'first', 0], [2.5, 'later', 1.5]]) {
      /* a page just loaded, as Studio's preview comes up: nothing drawn yet, the first moment asked for by a person */
      await s.film.page.reload();
      /* window.film may not be there yet when the reload resolves */
      await s.film.page.waitForFunction(() => Boolean(window.film));
      await s.film.page.evaluate(() => window.film.ready);
      const seen = await s.film.page.evaluate(async ([t, id]) => {
        const v = document.getElementById(id);
        let seeks = 0;
        v.addEventListener('seeked', () => { seeks++; });
        await window.__filmEditor.watch(t);
        return { shown: v.style.visibility, ready: v.readyState >= 2, time: v.currentTime, seeks };
      }, [t, id]);
      assert.equal(seen.shown, 'visible');
      assert.ok(seen.ready && Math.abs(seen.time - want) < 0.01 && seen.seeks >= 1, `${id} at ${t}: ${JSON.stringify(seen)}`);
      /* a person sees it: sought is decoded, and the compositor shows it a moment later (not black until the
         playhead moves) */
      const centre = async () => {
        const png = (await s.film.capture({ format: 'png' })).toString('base64');
        return s.film.page.evaluate(async (data) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
          const g2 = c.getContext('2d');
          g2.drawImage(img, 0, 0);
          return [...g2.getImageData(img.width >> 1, img.height >> 1, 1, 1).data];
        }, png);
      };
      let [r, g, b] = await centre();
      for (let i = 0; i < 20 && !(r > 200); i++) {
        await new Promise((done) => setTimeout(done, 100));
        [r, g, b] = await centre();
      }
      assert.ok(r > 200 && g < 80 && b < 80, `${id} at ${t}: the video's picture, not black (${r}, ${g}, ${b})`);
    }
  } finally {
    await s.close();
  }
});

test('a clip\'s look changed (an inspector\'s value, an edit) keeps its fade on screen; a clip added is out of sight until drawn', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fade-look-'));
  writeFileSync(join(dir, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>');
  /* a page that takes a while to be ready: added by an edit, it loads where nobody sees it */
  writeFileSync(join(dir, 'slow.html'), '<!doctype html><body style="margin:0;background:#0f0"><script>window.film={duration:1,width:320,height:180,ready:new Promise((r)=>setTimeout(r,800)),frame(){}}</script></body>');
  const red = { src: 'red.svg', id: 'red', at: 1, time: [0, 4], style: 'opacity: 0.8', overrides: [{ fade: [1, 0.5] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [red] }] }));
  const s = await open(dir);
  const opacity = () => s.film.page.evaluate(() => Math.round(Number(getComputedStyle(document.getElementById('red')).opacity) * 1000) / 1000);
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(1.5));
    assert.equal(await opacity(), 0.4, 'half way in, of its own 0.8');
    await s.film.page.evaluate(() => window.__filmEditor.stage.look('red', 'opacity: 0.5'));
    assert.equal(await opacity(), 0.25, 'a look shown: its own 0.5, still half way in');
    await s.film.page.evaluate(() => window.__filmEditor.stage.look('red', null));
    assert.equal(await opacity(), 0.4);
    /* the edit kept: changed in place, before the moment is drawn again */
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ ...red, style: 'opacity: 0.6' }] }] }), true);
    assert.equal(await opacity(), 0.3);
    const film = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'slow.html', id: 'slow', at: 3 }] }, { clips: [{ ...red, style: 'opacity: 0.6' }] }] };
    const seen = await s.film.page.evaluate(async (v) => {
      const done = window.__filmEditor.update(v);
      await new Promise((r) => setTimeout(r, 300));
      const loading = document.getElementById('slow')?.style.visibility;
      return { loading, ok: await done, after: document.getElementById('slow').style.visibility };
    }, film);
    assert.deepEqual(seen, { loading: 'hidden', ok: true, after: 'hidden' });
  } finally {
    await s.close();
  }
});

test('watched, a page coming on shows once its frame is drawn, the picture going off staying until then; a later frame keeps what it shows', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-cut-'));
  writeFileSync(join(dir, 'a.html'), page('a', 1));
  /* a page whose frame takes a while, and that looks unlike its frame before it is drawn */
  writeFileSync(join(dir, 'b.html'), `<!doctype html><body style="margin:0;background:#f00"><script>window.seen=[];
window.film={duration:1,width:320,height:180,async frame(t){const look=()=>[frameElement.style.visibility,parent.document.getElementById('a').style.visibility];
window.seen.push(look());await new Promise((r)=>setTimeout(r,150));window.seen.push(look());document.body.style.background='#0f0'}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 1 },
  ] }] }));
  const s = await open(dir);
  const shown = () => s.film.page.evaluate(() => ['a', 'b'].map((id) => document.getElementById(id).style.visibility));
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    await s.film.page.evaluate(() => window.__filmEditor.watch(1.25));
    const seen = await s.film.page.evaluate(() => document.getElementById('b').contentWindow.seen);
    assert.deepEqual(seen, [['hidden', 'visible'], ['hidden', 'visible']], 'while its frame was drawn, it was out of sight and the one before on screen');
    assert.deepEqual(await shown(), ['hidden', 'visible'], 'drawn: it shows, the one before has gone');
    /* back before the cut: the earlier frame, still drawing, does not put its picture back over the later one */
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    const order = await s.film.page.evaluate(async () => {
      const slow = window.__filmEditor.watch(1.5);
      await new Promise((r) => setTimeout(r, 30));
      await window.__filmEditor.watch(0.75);
      await slow;
      return ['a', 'b'].map((id) => document.getElementById(id).style.visibility);
    });
    assert.deepEqual(order, ['visible', 'hidden']);
  } finally {
    await s.close();
  }
});

test('fast clips play, preroll and scrub at the correct source time even beyond the browser rate limit', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fast-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=24', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', at: 1, time: [8, 24], speed: 16 }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const draw = async (t, rate) => {
        await window.__filmEditor.watch(t, { rate, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, rate: v.playbackRate, paused: v.paused };
      };
      await window.__filmEditor.watch(0);
      /* In the early-start interval: preroll must not try to assign 64×. */
      await draw(0.6, 4);
      await draw(1.1, 4);
      const fast = await draw(1.5, 4);
      await window.__filmEditor.watch(1.25);
      const still = { time: v.currentTime, paused: v.paused };
      /* A video behind by 0.1 s is nudged faster on its second draw: 16 × 1.03 must not throw. */
      await draw(1.26, 1);
      await draw(1.26, 1);
      const boundary = { rate: v.playbackRate };
      const resumed = await draw(1.4, 0.5);
      return { fast, still, boundary, resumed };
    });
    assert.ok(result.fast.paused && Math.abs(result.fast.time - 16) < 0.05, JSON.stringify(result));
    assert.ok(result.still.paused && Math.abs(result.still.time - 12) < 0.05, JSON.stringify(result));
    assert.ok(result.boundary.rate <= 16, JSON.stringify(result));
    assert.ok(result.resumed.rate <= 8.24 && result.resumed.rate >= 7.76, JSON.stringify(result));
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('playing, a video plays by itself on the film\'s clock, not sought frame by frame; a still moment stops it there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=4', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'clip', src: 'clip.mp4' }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => {
      const v = document.getElementById('clip');
      window.seeks = 0;
      v.addEventListener('seeking', () => { window.seeks += 1; });
    });
    await playFor(s.film, 2);
    const playing = await s.film.page.evaluate(() => { const v = document.getElementById('clip'); return { seeks: window.seeks, paused: v.paused, time: v.currentTime }; });
    assert.ok(playing.seeks <= 2, `sought ${playing.seeks} times in two seconds of playing`);
    assert.ok(!playing.paused && playing.time > 1.5, JSON.stringify(playing));
    /* stopped: a still moment is the exact frame, the video paused there */
    const still = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(1.25);
      const v = document.getElementById('clip');
      return { paused: v.paused, time: v.currentTime };
    });
    assert.ok(still.paused && Math.abs(still.time - 1.25) < 0.01, JSON.stringify(still));
  } finally {
    await s.close();
  }
});

test('playing, a page\'s own video asked for frame by frame plays by itself, each frame drawn at once; stopped, it is where the page asked', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-footage-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=5', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'rec.mp4')]);
  /* a page that draws its footage as SPEC §4 says: its time set to the frame wanted, then waited for */
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto" style="width:320px;height:180px"></video>
<script>
const v = document.getElementById('v');
window.asked = [];
const seekTo = (want) => new Promise((ok) => {
  const go = () => {
    if (!v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - want) < 0.002) return ok();
    v.addEventListener('seeked', go, { once: true });
    if (Math.abs(v.currentTime - want) >= 0.002) v.currentTime = want;
  };
  go();
});
window.film = {
  duration: 4, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { const want = Math.floor(t * 30 + 1e-6) / 30 + 0.5 / 30; window.asked.push(want); return seekTo(want); },
};
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html' }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => {
      const v = document.getElementById('page').contentDocument.getElementById('v');
      window.seeks = 0;
      v.addEventListener('seeking', () => { window.seeks += 1; });
    });
    const took = await playFor(s.film, 2);
    const playing = await s.film.page.evaluate(() => {
      const page = document.getElementById('page').contentWindow;
      const v = page.document.getElementById('v');
      return { seeks: window.seeks, frames: page.asked.length, paused: v.paused, time: v.currentTime, said: v.currentTime === page.asked.at(-1) };
    });
    assert.ok(playing.frames >= 40, `${playing.frames} frames drawn`);
    assert.ok(playing.seeks <= 4, `sought ${playing.seeks} times for ${playing.frames} frames`);
    assert.ok(!playing.paused && playing.said, `it plays, and the page reads the time it asked for: ${JSON.stringify(playing)}`);
    took.sort((a, b) => a - b);
    assert.ok(took[Math.floor(took.length * 0.9)] < 20, `each frame drawn at once, not after a seek: ${took.slice(-5)}`);
    /* stopped: the still moment is exact, as an export's */
    const still = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(1.25);
      const page = document.getElementById('page').contentWindow;
      const v = page.document.getElementById('v');
      return { paused: v.paused, time: v.currentTime, want: page.asked.at(-1) };
    });
    assert.ok(still.paused && Math.abs(still.time - still.want) < 0.002 && Math.abs(still.want - (37 / 30 + 0.5 / 30)) < 1e-6, JSON.stringify(still));
  } finally {
    await s.close();
  }
});

test('playing through a stretch rendered for the preview, its render shows, the clips under it drawn only now and then; stopped, they are', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=2', '-pix_fmt', 'yuv420p', join(dir, 'render.mp4')]);
  /* a page that counts the frames it is asked for */
  writeFileSync(join(dir, 'p.html'), `<!doctype html><body style="margin:0;background:#00f"><script>window.drawn=[];window.film={duration:4,width:320,height:180,frame(t){window.drawn.push(t)}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'p.html' }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const page = document.getElementById('p').contentWindow;
      window.__filmEditor.renders([{ a: 0.5, b: 2.5, src: 'render.mp4' }]);
      const clock = window.filmHost?.now ?? performance.now.bind(performance);
      const t0 = clock();
      const log = [];
      let last = -1;
      while (clock() - t0 < 2700) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = (clock() - t0) / 1000;
        const t = Math.floor((now + 1 / 60) * 30 + 1e-6) / 30;
        if (t === last) continue;
        last = t;
        const before = page.drawn.length;
        await window.__filmEditor.watch(t, { rate: 1, now });
        const render = [...document.querySelectorAll('body > video')].at(-1);
        log.push({ t, drew: page.drawn.length > before, render: render.style.visibility });
      }
      await window.__filmEditor.watch(1.5);
      const render = [...document.querySelectorAll('body > video')].at(-1);
      return { log, still: { drew: page.drawn.at(-1), render: render.style.visibility, paused: render.paused } };
    });
    const inside = seen.log.filter((f) => f.t >= 1 && f.t < 1.9);
    assert.ok(inside.length > 10 && inside.every((f) => f.render === 'visible'), `inside the render: ${JSON.stringify(inside.slice(0, 3))}`);
    /* under it, the clips are drawn only a few times a second, out of sight, so what they load comes as it would */
    const drew = inside.filter((f) => f.drew).length;
    assert.ok(drew >= 2 && drew <= 6, `drawn under the render ${drew} times in 0.9 s`);
    assert.ok(seen.log.filter((f) => f.t < 0.4).every((f) => f.drew && f.render === 'hidden'), 'before it: the film itself');
    assert.ok(seen.log.filter((f) => f.t >= 2.1 && f.t < 2.45).every((f) => f.drew), 'just before it ends: the clips are drawn again under it');
    assert.ok(seen.log.filter((f) => f.t >= 2.55).every((f) => f.drew && f.render === 'hidden'), 'after it: the film itself');
    assert.deepEqual(seen.still, { drew: 1.5, render: 'hidden', paused: true }, 'stopped: the film itself, exact');
  } finally {
    await s.close();
  }
});

test('an exact frame is drawn when the frame duration never answers', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 40_000 }, async () => {
  const dir = footage('of-duration-stall-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const stall = createServer(() => {});
  await new Promise((done) => stall.listen(0, '127.0.0.1', done));
  const s = await open(dir);
  try {
    const port = stall.address().port;
    await s.film.page.route('**/__film/frame-duration?*', (route) => route.continue({ url: `http://127.0.0.1:${port}/stall` }));
    const cancelled = s.film.page.waitForEvent('requestfailed', {
      predicate: (request) => request.url() === `http://127.0.0.1:${port}/stall`, timeout: 25_000,
    });
    await Promise.all([s.film.seek(0.4), cancelled]);
    const [video] = await videosNow(s.film);
    assert.ok(video.shown && video.ready && Math.abs(video.time - 0.4) < 0.01, JSON.stringify(video));
  } finally {
    await s.close();
    stall.closeAllConnections();
    await new Promise((done) => stall.close(done));
    removeTemp(dir);
  }
});

test('a frame-duration lookup given up on is not a problem: the frame is drawn from the guess', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 40_000 }, async () => {
  const dir = footage('of-duration-held-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    /* held, never answered: frameOf gives it up after 10 s */
    await s.film.page.route('**/__film/frame-duration?*', () => {});
    const given = s.film.page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname.endsWith('/__film/frame-duration'), timeout: 25_000,
    });
    await Promise.all([s.film.seek(0.4), given]);
    const [video] = await videosNow(s.film);
    assert.ok(video.shown && video.ready && Math.abs(video.time - 0.4) < 0.01, JSON.stringify(video));
    assert.deepEqual(s.film.problems, []);
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('a caption track draws its cues on the film\'s time: its STYLE by ::cue, a cue by its id, its words past and future, placed by its settings', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-captions-'));
  writeFileSync(join(dir, 'bg.html'), page('bg', 6));
  mkdirSync(join(dir, 'captions'));
  writeFileSync(join(dir, 'captions', 'zh.vtt'), `WEBVTT

STYLE
::cue { color: rgb(255, 255, 255); background: none; }
::cue(.em) { color: rgb(43, 240, 106); }
::cue(#c2) { color: rgb(255, 212, 0); }
::cue(:future) { opacity: 0.5; }
::cue(v[voice="Ana"]) { font-weight: 900; }
@keyframes rise { from { translate: 0 20px; } to { translate: 0 0; } }
::cue(c.pop) { display: inline-block; animation: rise 1s linear both; }

c1
00:00:00.500 --> 00:00:02.000
Cut a film in <c.em>three</c> seconds

c2
00:00:02.000 --> 00:00:04.000 line:20% align:left
<00:00:02.000>No <00:00:02.500><c.pop>drag</c> <00:00:03.000><v Ana>timeline</v>
`);
  writeFileSync(join(dir, 'film.html'), `<!doctype html>
<html><head><meta name="viewport" content="width=320, height=180"></head><body>
<section>
  <track kind="captions" src="captions/zh.vtt" srclang="en" label="Captions">
</section>
<section>
  <iframe id="bg" src="bg.html"></iframe>
</section>
</body></html>
`);
  const s = await open(dir);
  try {
    const at = async (t) => { await s.film.seek(t); return s.film.page.evaluate(() => [...document.querySelectorAll('[data-film-captions] .cue-text')].map((el) => {
      const box = el.parentElement.getBoundingClientRect();
      const of = (sel) => { const n = el.querySelector(sel); return n ? { color: getComputedStyle(n).color, opacity: getComputedStyle(n).opacity, weight: getComputedStyle(n).fontWeight, translate: getComputedStyle(n).translate } : null; };
      return { id: el.dataset.cueId, text: el.textContent, color: getComputedStyle(el).color, top: Math.round(box.top), left: Math.round(box.left), em: of('c.em'), pop: of('c.pop'), ana: of('v[voice="Ana"]') };
    })); };
    assert.deepEqual(await at(0.2), [], 'nothing before the first cue');
    const [one] = await at(1);
    assert.equal(one.text, 'Cut a film in three seconds');
    assert.equal(one.color, 'rgb(255, 255, 255)');
    assert.equal(one.em.color, 'rgb(43, 240, 106)', '::cue(.em)');
    assert.ok(one.top > 120, 'no line: at the bottom');
    const [two] = await at(2.6);
    assert.equal(two.id, 'c2');
    assert.equal(two.color, 'rgb(255, 212, 0)', '::cue(#c2)');
    assert.equal(two.top, 36, 'line:20% of 180');
    assert.equal(two.left, 0, 'align:left');
    assert.equal(two.pop.opacity, '1', 'said: past');
    assert.equal(two.ana.opacity, '0.5', 'not said yet: future');
    assert.equal(two.ana.weight, '900', 'a voice by its name');
    assert.equal(two.pop.translate, '0px 18px', 'its animation 0.1 s in, from its timestamp');
    assert.equal((await at(3.5))[0].ana.opacity, '1');
    assert.deepEqual(await at(4.5), [], 'after its end');
    assert.equal(s.film.meta.duration, 6, 'a caption track is not the film\'s length');
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('a clip that is not on draws none of its filter (Chromium paints a hidden element\'s filter, a mask\'s stroke with it)', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hidden-filter-'));
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body style="margin:0;background:#000"><script>window.film={duration:3,width:320,height:180,frame(){}}</script></body>');
  writeFileSync(join(dir, 'dot.html'), page('dot', 1));
  const red = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='f'%3E%3CfeFlood flood-color='red'/%3E%3C/filter%3E%3C/svg%3E#f")`;
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'dot', src: 'dot.html', box: { x: 0, y: 0, w: 160, h: 90 }, style: `filter: ${red}` }] },
    { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] }));
  const s = await open(dir);
  try {
    const at = async (t) => { await s.film.seek(t); return s.film.page.evaluate(() => getComputedStyle(document.getElementById('dot')).filter); };
    assert.match(await at(0.5), /^url\(/, 'on: its filter as written');
    assert.equal(await at(2), 'none', 'off: none of it');
  } finally {
    await s.close();
    removeTemp(dir);
  }
});

test('a moving picture (a GIF) shows the frame its own timing has at the clip\'s time, looping as the file says: the same t, the same frame', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-gif-'));
  /* red for 0.1 s, then blue for 0.1 s, looping; and the same played once, then holding blue */
  for (const [name, loop] of [['loop.gif', '0'], ['once.gif', '-1']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=32x32:d=0.1:r=10', '-f', 'lavfi', '-i', 'color=blue:s=32x32:d=0.1:r=10',
      '-filter_complex', '[0][1]concat=n=2:v=1', '-loop', loop, join(dir, name)]);
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'loop.gif', id: 'loop', at: 1, time: [0, 3], style: 'left: 0px; top: 0px; width: 160px; height: 180px' }] },
    { clips: [{ src: 'once.gif', id: 'once', at: 1, time: [0, 3], style: 'left: 160px; top: 0px; width: 160px; height: 180px' }] },
  ] }));
  const s = await open(dir);
  try {
    const colours = async (t) => {
      await s.film.seek(t);
      return s.film.page.evaluate(() => [...document.querySelectorAll('img')].map((img) => {
        const c = document.createElement('canvas');
        c.width = 4; c.height = 4;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 4, 4);
        const [r, , b] = g.getImageData(2, 2, 1, 1).data;
        return r > b ? 'red' : 'blue';
      }));
    };
    assert.deepEqual(await colours(1.05), ['red', 'red']);
    assert.deepEqual(await colours(1.15), ['blue', 'blue']);
    assert.deepEqual(await colours(1.25), ['red', 'blue'], 'the loop starts again; the one played once holds its last frame');
    assert.deepEqual(await colours(2.95), ['blue', 'blue']);
    assert.deepEqual(await colours(1.15), ['blue', 'blue'], 'the same t, the same frame, whatever came before');
    assert.deepEqual(await colours(1.05), ['red', 'red']);
    const src = await s.film.page.evaluate(() => document.querySelector('#loop').src);
    assert.match(src, /^blob:/, 'the clip shows a frame of it, never the file playing by itself');
  } finally {
    await s.close();
  }
});

test('a module without a network buffer is retried with the page; a permanent failure is reported once', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-module-buffer-'));
  writeFileSync(join(dir, 'p.html'), '<!doctype html><script type="module">import { duration } from "./needed.mjs"; window.film={duration,frame(){}};</script>');
  writeFileSync(join(dir, 'needed.mjs'), 'export const duration = 1;');
  const site = await serve(dir);
  const browser = await launch();
  const failing = (n, why) => {
    const requests = { count: 0 };
    const wrapped = { newContext: async (opts) => {
      const context = await browser.newContext(opts);
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const p = await newPage();
        await p.route('**/needed.mjs', (route) => (++requests.count <= n ? route.abort('failed') : route.continue()));
        const on = p.on.bind(p);
        /* Chromium's Windows-only error code, on a real module request whose failure prevents initialization. */
        p.on = (event, listener) => on(event, event !== 'requestfailed' ? listener : (request) => {
          if (!request.url().endsWith('/needed.mjs')) return listener(request);
          const failure = request.failure;
          request.failure = () => ({ errorText: why });
          try { listener(request); } finally { request.failure = failure; }
        });
        return p;
      };
      return context;
    } };
    return { browser: wrapped, requests };
  };
  try {
    let f = failing(1, 'net::ERR_NO_BUFFER_SPACE');
    const film = await FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 });
    assert.equal(film.meta.duration, 1);
    assert.equal(f.requests.count, 2);
    assert.deepEqual(film.problems, [], 'a recovered attempt leaves no old errors');
    await film.close();
    f = failing(3, 'net::ERR_NO_BUFFER_SPACE');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 }), /ERR_NO_BUFFER_SPACE needed.mjs/);
    assert.equal(f.requests.count, 3, 'bounded retries');
    f = failing(1, 'net::ERR_CONNECTION_REFUSED');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 }), /ERR_CONNECTION_REFUSED needed.mjs/);
    assert.equal(f.requests.count, 1, 'a permanent failure is not retried');
    assert.equal(browser.contexts().length, 0, 'failed pages are closed');
  } finally {
    await browser.close();
    await site.close();
    removeTemp(dir);
  }
});

