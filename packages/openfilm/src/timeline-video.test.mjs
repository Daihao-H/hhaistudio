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

test('a browser that never shows a film\'s video frames: after a few, the film is drawn again where video is shown another way, when there is one; else it fails', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = footage('of-never-shown-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    let asked = 0;
    const film = await FilmPage.open(browser, site.url, 'film.html', { onVideoNotShown: async () => { asked++; return true; } });
    await film.page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
    await film.seek(0.5);
    await film.seek(1.5);
    await assert.rejects(film.seek(2.5), (e) => e instanceof VideoNotShown && /never showed the film's video frames \(3 sought\)/.test(e.message));
    assert.equal(asked, 1);
    assert.deepEqual(await film.page.evaluate(() => window.__filmVideos()), { shown: 0, unshown: 3 });
    await film.close();
    /* with no other way (not Windows, or moved already) it goes on a while, then fails rather than be drawn black */
    const as = await FilmPage.open(browser, site.url, 'film.html', { onVideoNotShown: async () => false });
    await as.page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
    for (let n = 1; n < 12; n++) await as.seek((n * 0.3) % 4);
    await assert.rejects(as.seek(3.9), (e) => e instanceof FrameError && !(e instanceof VideoNotShown) && /never showed the film's video frames \(12 sought\), so its picture would be black/.test(e.message));
    await as.close();
  } finally {
    await browser.close();
    await site.close();
  }
});

