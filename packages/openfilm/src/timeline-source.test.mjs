import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockDiff, open } from './shared.mjs';
import { filmHtml } from './film-doc.mjs';

/**
 * A clip of a page rendered into a file (film-doc's `data-source` / `data-origin`): the picture comes from the page,
 * the sound from the file. These tests walk the runtime paths — picking an element, applying and previewing a tweak,
 * the sound mix, fallback when the source is gone, and the unchanged behaviour of ordinary clips.
 */

/* Windows can retain a media handle briefly after Chromium closes. */
function removeTemp(dir) {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (error) {
      if (error.code !== 'EPERM' || attempt === 9) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

/** `seconds` of silence as a WAV (8 kHz, mono, 16 bit), a sound file the browser reads without a codec. */
function silence(seconds) {
  const data = Math.round(8000 * seconds) * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(data, 40);
  return wav;
}

/** A page that is a film: its one element covers the stage, and it says which second it was asked to draw. */
function sourcePage(word) {
  return `<!doctype html><body style="margin:0;background:#123">
<h1 id="title" style="position:absolute;left:0;top:0;width:320px;height:180px;margin:0;font-size:48px;color:red">${word}</h1>
<script>window.film={duration:4,width:320,height:180,frame(t){document.documentElement.dataset.at=String(t)}}</script></body>`;
}

/** A film folder with a four-second video (with sound) and a source page, and one sourced clip in it. */
function scene({ source = 'source.html', origin = '0,4', overrides } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-source-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'source.html'), sourcePage('Original'));
  const clip = { id: 'src1', src: 'clip.mp4', time: [0, 4], attrs: { 'data-source': source, 'data-origin': origin },
    ...(overrides ? { overrides } : {}) };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] }));
  return { dir, clip };
}

/** Read the record of the one clip, without the DOM nodes (which cannot cross evaluate()). */
const record = (page) => page.evaluate(() => {
  const c = window.__filmEditor.stage.clips()[0];
  return { kind: c.kind, el: c.el?.localName ?? null, node: c.node?.localName ?? null,
    src: c.row.src, source: c.source, origin: c.origin, win: Boolean(c.win), drawn: c.drawn };
});

test('a sourced clip picks an element of its source page, and carries the picture in an iframe (not the video)', { timeout: 60_000 }, async () => {
  const { dir } = scene();
  const s = await open(dir);
  try {
    await s.film.seek(1);
    assert.deepEqual(await record(s.film.page), {
      kind: 'video', el: 'iframe', node: 'video', src: 'clip.mp4', source: 'source.html',
      origin: { from: 0, to: 4 }, win: true, drawn: true,
    });
    const picked = await s.film.page.evaluate(() => window.__filmEditor.pick(160, 90));
    assert.equal(picked.clip, 'src1');
    assert.equal(picked.kind, 'element', 'the element inside the source page, not the whole clip');
    assert.equal(picked.at, '#title');
    assert.equal(picked.tag, 'h1');
    /* the file's own <video> is still in the document, but neither seen nor picked */
    const hidden = await s.film.page.evaluate(() => {
      const c = window.__filmEditor.stage.clips()[0];
      return { visibility: c.node.style.visibility, hasSrc: c.node.hasAttribute('src') };
    });
    assert.equal(hidden.visibility, 'hidden');
    assert.equal(hidden.hasSrc, false);
  } finally { await s.close(); removeTemp(dir); }
});

test('a text override lands in the source page DOM and is taken away by an edit', { timeout: 60_000 }, async () => {
  const { dir, clip } = scene({ overrides: [{ at: '#title', text: 'Tweaked' }] });
  const s = await open(dir);
  const text = () => s.film.page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    return doc.getElementById('title').textContent;
  });
  try {
    await s.film.seek(1);
    assert.equal(await text(), 'Tweaked');
    const next = structuredClone({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] });
    next.tracks[0].clips[0].overrides = [];
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), next), true);
    await s.film.seek(1);
    assert.equal(await text(), 'Original');
  } finally { await s.close(); removeTemp(dir); }
});

test('preview() shows a tweak of a sourced clip on the canvas at once, and null takes it back', { timeout: 60_000 }, async () => {
  const { dir } = scene();
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const text = () => s.film.page.evaluate(() => document.querySelector('iframe').contentDocument.getElementById('title').textContent);
    assert.equal(await text(), 'Original');
    const before = await s.film.page.screenshot();
    await s.film.page.evaluate(() => window.__filmEditor.preview('src1', [
      { at: '#title', text: 'Live', style: { color: 'rgb(0, 128, 0)' } },
    ]));
    assert.equal(await text(), 'Live', 'the source page sees the draft without a seek');
    const after = await s.film.page.screenshot();
    assert.ok(await blockDiff(s.browser, before, after) > 32, 'the canvas repainted with the draft');
    await s.film.page.evaluate(() => window.__filmEditor.preview('src1', null));
    assert.equal(await text(), 'Original', 'the draft is gone');
    const restored = await s.film.page.screenshot();
    assert.ok(await blockDiff(s.browser, before, restored) < 16, 'the canvas is back to the kept film');
  } finally { await s.close(); removeTemp(dir); }
});

test('a sourced clip is heard from its file: the sound mix still names row.src, never the source page', { timeout: 60_000 }, async () => {
  const { dir } = scene();
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.equal(sounds.length, 1);
    assert.deepEqual(
      { clip: sounds[0].clip, src: sounds[0].src, from: sounds[0].from, to: sounds[0].to, volume: sounds[0].volume },
      { clip: 'src1', src: '/clip.mp4', from: 0, to: 4, volume: 1 },
    );
    assert.equal((await record(s.film.page)).src, 'clip.mp4', 'the file path the clip carries was not rewritten');
  } finally { await s.close(); removeTemp(dir); }
});

test('data-origin holds a sourced clip to its part of the source page, inside the file', { timeout: 60_000 }, async () => {
  const { dir } = scene({ origin: '1,2.5' });
  const s = await open(dir);
  const at = () => s.film.page.evaluate(() => Number(document.querySelector('iframe').contentDocument.documentElement.dataset.at));
  try {
    await s.film.seek(0.5);
    assert.equal(await at(), 1, 'before the source starts, its first second is held');
    await s.film.seek(2);
    assert.ok(Math.abs((await at()) - 2) < 0.01, 'inside the source interval, film time maps to source time');
    await s.film.seek(3.5);
    assert.ok(Math.abs((await at()) - 2.499) < 0.002, 'past it, the last frame of the source is held');
  } finally { await s.close(); removeTemp(dir); }
});

test('a missing source page falls back to the file: the film still loads and the clip draws its video', { timeout: 60_000 }, async () => {
  const { dir } = scene({ source: 'gone.html' });
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const c = await record(s.film.page);
    assert.equal(c.kind, 'video');
    assert.equal(c.el, 'video', 'the file carries the picture again');
    assert.equal(c.source, null, 'the source is no longer used');
    assert.equal(c.win, false, 'there is no source page behind it');
    const live = await s.film.page.evaluate(() => {
      const c = window.__filmEditor.stage.clips()[0];
      return { visibility: c.el.style.visibility, ready: c.el.readyState, time: c.el.currentTime };
    });
    assert.equal(live.visibility, 'visible');
    assert.ok(live.ready >= 2, 'the file was given to the video');
    assert.ok(Math.abs(live.time - 1) < 0.05, 'it was sought to the film time');
  } finally { await s.close(); removeTemp(dir); }
});

test('an edit that changes data-source opens the new source page and leaves no iframe behind', { timeout: 60_000 }, async () => {
  const { dir, clip } = scene();
  writeFileSync(join(dir, 'other.html'), `<!doctype html><body style="margin:0"><h1 id="title">Other</h1>
<script>window.film={duration:4,width:320,height:180,frame(){}}</script></body>`);
  const s = await open(dir);
  const text = () => s.film.page.evaluate(() => document.querySelector('iframe')?.contentDocument?.getElementById('title')?.textContent ?? null);
  try {
    await s.film.seek(1);
    assert.equal(await text(), 'Original');
    const next = structuredClone({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] });
    next.tracks[0].clips[0].attrs['data-source'] = 'other.html';
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), next), true);
    await s.film.seek(1);
    assert.equal(await text(), 'Other');
    assert.equal(await s.film.page.evaluate(() => document.querySelectorAll('iframe').length), 1, 'the old source iframe went away');
    assert.equal((await record(s.film.page)).source, 'other.html');
  } finally { await s.close(); removeTemp(dir); }
});

test('clips without a source keep their old pick, draw and preview behaviour (video, page and sound)', { timeout: 90_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-source-regress-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:size=320x180:rate=10:duration=4',
    '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'tone.wav'), silence(4));
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0;background:#321"><h1 id="title" style="position:absolute;left:0;top:0;width:320px;height:180px;margin:0">Page</h1>
<script>window.film={duration:4,frame(){}}</script></body>`);
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'v', src: 'clip.mp4', time: [0, 4], box: { x: 0, y: 0, w: 80, h: 45 } }] },
    { clips: [{ id: 'p', src: 'page.html', overrides: [{ at: '#title', text: 'Kept' }] }] },
    { clips: [{ id: 's', src: 'tone.wav' }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const video = await s.film.page.evaluate(() => window.__filmEditor.pick(20, 20));
    assert.equal(video.clip, 'v');
    assert.equal(video.kind, 'video', 'a plain video still returns its whole clip');
    const page = await s.film.page.evaluate(() => window.__filmEditor.pick(200, 100));
    assert.equal(page.clip, 'p');
    assert.equal(page.kind, 'element');
    assert.equal(page.at, '#title');
    assert.equal(await s.film.page.evaluate(() => document.querySelector('iframe').contentDocument.getElementById('title').textContent), 'Kept');
    await s.film.page.evaluate(() => window.__filmEditor.preview('p', [{ at: '#title', text: 'Draft' }]));
    assert.equal(await s.film.page.evaluate(() => document.querySelector('iframe').contentDocument.getElementById('title').textContent), 'Draft');
    /* a clip with no source is not a preview target: nothing was drafted on the video */
    const preview = await s.film.page.evaluate(() => {
      window.__filmEditor.preview('v', [{ at: '#title', text: 'Nope' }]);
      return window.__filmEditor.stage.clips().find((c) => c.id === 'v').preview;
    });
    assert.equal(preview, undefined);
    assert.deepEqual((await s.film.page.evaluate(() => window.__filmSounds())).map((c) => [c.clip, c.src]),
      [['v', '/clip.mp4'], ['s', '/tone.wav']]);
  } finally { await s.close(); removeTemp(dir); }
});
