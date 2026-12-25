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

export const page = (word, seconds) => `<!doctype html><body style="margin:0;background:#123"><p>${word}</p>
<script>window.film={duration:${seconds},width:320,height:180,frame(){}}</script></body>`;

/* Windows can retain a media handle briefly after Chromium closes: it answers EPERM or EBUSY until
   the handle is gone, so wait out either rather than failing the test on a race it is not about. */
export function removeTemp(dir) {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (error) {
      if ((error.code !== 'EPERM' && error.code !== 'EBUSY') || attempt === 19) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}








/** `seconds` of silence as a WAV (8 kHz, mono, 16 bit): a sound file the browser reads without a codec. */
export function silence(seconds) {
  const data = Math.round(8000 * seconds) * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(data, 40);
  return wav;
}






/* a page without a duration: it records the t it was last asked for */
export const endless = `<!doctype html><body style="margin:0;background:#246"><script>window.film={frame(t){window.lastT=t}}</script></body>`;









export const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A folder with two short videos (a numbered test picture, `seconds` long at 10 fps) and a sound. */
export function footage(prefix, seconds = 6) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  for (const [name, pattern] of [['a.mp4', 'testsrc'], ['b.mp4', 'testsrc2']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${pattern}=size=320x180:rate=10:duration=${seconds}`, '-pix_fmt', 'yuv420p', '-g', '10', join(dir, name)]);
  }
  writeFileSync(join(dir, 'hum.wav'), silence(seconds));
  return dir;
}


/** Thirty half-second cuts of the two videos, alternating, and the sound under them: a film of many clips. */
export const manyCuts = () => ({ stage: { w: 320, h: 180 }, tracks: [
  { clips: Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, src: i % 2 ? 'b.mp4' : 'a.mp4', at: i * 0.5, time: [(i * 0.37) % 5, (i * 0.37) % 5 + 0.5] })) },
  { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
] });

/** What the film page holds of its videos now: which have their file, and the one on at t (its time, and if loaded). */
export const videosNow = (film) => film.page.evaluate(() => [...document.querySelectorAll('video')].map((v) => ({
  id: v.id, file: v.hasAttribute('src'), shown: v.style.visibility === 'visible', ready: v.readyState >= 2, time: v.currentTime,
})));


















/** The colour at the middle of the film's picture now, as a person sees it (r, g, b). */
export async function middleColour(film) {
  const png = (await film.capture({ format: 'png' })).toString('base64');
  return film.page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data].slice(0, 3);
  }, png);
}




/**
 * Play the film in its page as Studio's preview does (src/../studio/server/bridge.js): a frame each refresh, on the
 * film's frame grid, for `seconds`, from film second 0. Says how long each frame took to draw (ms).
 */
export async function playFor(film, seconds, fps = 30) {
  return film.page.evaluate(async ([seconds, fps]) => {
    const clock = window.filmHost?.now ?? performance.now.bind(performance);
    const t0 = clock();
    const took = [];
    let last = -1;
    while (clock() - t0 < seconds * 1000) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = (clock() - t0) / 1000;
      const t = Math.floor((now + 1 / 60) * fps + 1e-6) / fps;
      if (t === last) continue;
      last = t;
      const s = clock();
      await window.__filmEditor.watch(t, { rate: 1, now });
      took.push(clock() - s);
    }
    return took;
  }, [seconds, fps]);
}

