import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { rightClick } from './test-support.mjs';

// Optional real local ASR fixture: a three-second recording containing the word studio.
const speechFixture = process.env.HHAI_TEST_SPEECH;
const PAGE = '<!doctype html><body style="margin:0;background:#224"><script>window.film={duration:4,frame(){}}</script></body>';

/** Studio on a project of one page clip, in English, the library's given category open. */
async function withLibrary(category, run, prepare = async (_page) => {}, sound = false, video = false, seed = async () => {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-trial-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Trial');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'page.html'), PAGE);
    const tracks = [{ clips: [{ id: 'page', src: 'page.html', time: [0, 4] }] }];
    if (video) {
      execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=c=black:s=320x180:r=30:d=1.5[a];color=c=white:s=320x180:r=30:d=1.5[b];[a][b]concat=n=2:v=1:a=0',...(speechFixture ? ['-i',speechFixture] : ['-f','lavfi','-i','sine=duration=3']),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',join(root,'sample.mp4')]);
      if (!speechFixture) await writeFile(join(root,'sample.vtt'),'WEBVTT\n\n00:00:00.100 --> 00:00:01.200\n开场\n\n00:00:01.700 --> 00:00:02.900\n第二幕, "亮灯"\n');
      tracks.push({clips:[{id:'sample',src:'sample.mp4',time:[0,3]}]});
    }
    if (sound) {
      execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=330:duration=10',join(root,'tone.wav')]);
      tracks.unshift({clips:[{id:'tone',src:'tone.wav',time:[0,10]}]});
    }
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks }));
    await seed(root);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, locale: 'en-US' });
    const page = await context.newPage();
    await prepare(page);
    /* the library's drawer is the app's: over its panel */
    await page.addInitScript(() => {
      window.openfilmHost = {
        version: 1,
        refer: () => {},
        onCommand: fn => { window.testCommand = fn; return () => { delete window.testCommand; }; },
        panel: { label: 'Chat', open: true, width: 480, assets: { open: true, bottom: 0 }, setOpen: () => {}, setAssetsOpen: () => {}, onChange: fn => {window.reportPanel=fn;return ()=>{delete window.reportPanel;};} },
      };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'visible' });
    const tab = page.getByRole('button', { name: category, exact: true });
    await tab.waitFor({ state: 'visible' });
    await tab.click();
    const trial = page.locator('[data-library-trial]');
    /** What is drawn over the picture for this long: when it changed, and how many times it was drawn anew. */
    const watch = (ms) => page.evaluate((length) => new Promise((resolve) => {
      const start = performance.now();
      const host = document.querySelector('[data-library-trial]');
      let drawn = 0;
      const seen = new MutationObserver((changes) => { for (const c of changes) drawn += c.addedNodes.length; });
      seen.observe(host, { childList: true, subtree: true });
      const tick = () => {
        if (performance.now() - start < length) { setTimeout(tick, 50); return; }
        seen.disconnect();
        resolve({ drawn, showing: host.querySelector('img, iframe, span') !== null, clickable: getComputedStyle(host).pointerEvents !== 'none' });
      };
      tick();
    }), ms);
    await run({ page, trial, watch, root });
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const card = (page, name) => page.locator(`div.group[aria-label="${name}"]`).first();
const projectBar = (page) => page.locator('[data-project-player]');
const clickTimeline = (page) => page.locator('[data-timeline]').click({ position: { x: 250, y: 85 } });
/** A clip's line is a view choice made in its menu (the default is none): Show clip curves ▸ the key it carries. */
async function showClipCurve(page, block, key) {
  await rightClick(block);
  await page.locator('#ctxmenu-show-clip-curves').hover();
  await page.locator(`#ctxmenu-sub-clip-curve-${key}`).click();
}

test('a transition tried in the library plays once, leaves the film free, and plays again on another click', { timeout: 120_000 }, async () => {
  await withLibrary('Transitions', async ({ page, trial, watch }) => {
    for (const name of ['Blinds', 'Cross dissolve', 'Push left']) {
      const it = card(page, name);
      await it.scrollIntoViewIfNeeded();
      await it.click();
      await trial.waitFor({ state: 'attached' });
      const after = await watch(3000);
      assert.equal(after.drawn, 0, `${name} is not drawn again`);
      assert.equal(after.showing, false, `${name} has gone from the picture`);
      assert.equal(after.clickable, false, `the picture under ${name} takes clicks again`);
    }
    const again = card(page, 'Blinds');
    await again.scrollIntoViewIfNeeded();
    await again.click();
    await page.waitForTimeout(3000);
    assert.equal((await watch(100)).showing, false, 'the other one has ended');
    await again.click();
    await page.locator('[data-library-trial] iframe').waitFor({ state: 'attached', timeout: 2000 });
    assert.equal((await watch(3000)).showing, false, 'played again, once');
  });
});

test('an effect tried in the library stays on the picture until it is let go', { timeout: 120_000 }, async () => {
  await withLibrary('Effects', async ({ page, trial, watch }) => {
    await card(page, 'Film grain').click();
    await trial.waitFor({ state: 'attached' });
    const after = await watch(3000);
    assert.equal(after.showing, true);
    assert.equal(after.clickable, true);
    await page.locator('[data-library-picture-bar]').waitFor();
    assert.equal(await projectBar(page).isVisible(), false);
    /* the try is let go by a press on it (its own layer), which is the gesture its overlay listens for */
    await trial.click({ position: { x: 8, y: 8 } });
    await trial.waitFor({ state: 'detached' });
    await projectBar(page).waitFor();
  });
});

test('clicking beside an imported source closes its viewer preview', { timeout: 60_000 }, async () => {
  await withLibrary('Media', async ({ page }) => {
    await page.locator('[data-media-path="page.html"]').click();
    const source = page.locator('[data-viewer-pane] [data-asset-preview-control]');
    await source.waitFor({ state: 'visible' });
    await source.click();
    assert.equal(await source.isVisible(), true, 'the source picture still controls playback');
    await page.locator('[data-viewer-pane]').click({ position: { x: 5, y: 48 } });
    await source.waitFor({ state: 'detached' });
    await projectBar(page).waitFor();
  });
});

/** A real, locally generated tone, so playback tests need no library download or third-party voice service. */
function sampleWav({ seconds = 3, amplitude = () => 8000 } = {}) {
  const rate = 8000, frames = rate * seconds;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF'); wav.writeUInt32LE(36 + frames * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(Math.sin(i * 440 * 2 * Math.PI / rate) * amplitude(i / rate)), 44 + i * 2);
  return wav;
}

test('a sound opens its part picker without playing, and closing it frees the picture', { skip: '0.6.7: 随包音效列表已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let finish, requests = 0;
  const waiting = new Promise((done) => { finish = done; });
  try {
    await withLibrary('Sounds', async ({ page }) => {
      const row = page.locator('[data-library-audio="audio/sfx/slow.wav"]');
      await row.click();
      const dialog = page.getByRole('dialog', { name: 'Slow preview' });
      await dialog.waitFor();
      /* the whole of it is the part it starts as, from the length the library already knows */
      await dialog.locator('[data-audio-clip-range]').getByText('0:00.0 – 0:03.0 (3.0s)', { exact: true }).waitFor();
      assert.equal(await dialog.locator('[data-audio-clip-drag]').getAttribute('aria-disabled'), 'false', 'its part can be dragged at once');
      /* nothing plays by itself, and no transport is drawn in the drawer */
      assert.equal(await page.locator('[data-audio-player]').count(), 0);
      assert.equal(requests, 1, 'the sound itself is asked for, once');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await projectBar(page).waitFor();
      assert.equal(requests, 1, 'closing it asks for nothing more');
    }, async (page) => {
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: ['audio/sfx/slow.wav'] } }));
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [
        { id: 'audio/sfx/slow.wav', cat: 'sound', kind: 'sound', group: 'ui', name: { en: 'Slow preview' }, durationMs: 3000 },
      ] } }));
      await page.route('**/api/library/file?*', async (route) => {
        const path = new URL(route.request().url()).searchParams.get('path');
        if (path === 'audio/sfx/slow.wav') { requests += 1; await waiting; }
        await route.fulfill(path?.endsWith('.wav') ? { body: sampleWav(), contentType: 'audio/wav' } : { status: 404 }).catch(() => {});
      });
    });
  } finally { finish(); }
});

test('a cached sound keeps Add in its row while its part picker opens, and adds nothing', { skip: '0.6.7: 随包音效列表已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let added = 0;
  await withLibrary('Sounds', async ({ page }) => {
    const row = page.locator('[data-library-audio="audio/sfx/local.wav"]');
    await row.hover();
    const add = row.getByRole('button', { name: 'Add at the playhead', exact: true });
    await add.waitFor();
    await row.click({ position: { x: 100, y: 22 } });
    const dialog = page.getByRole('dialog', { name: 'Cached sound' });
    await dialog.waitFor();
    assert.equal(added, 0, 'opening the part picker adds nothing');
    assert.equal(await add.isVisible(), true, 'the row keeps its Add while the picker is open');
    assert.equal(await row.getByRole('progressbar').count(), 0);
    assert.equal(await row.getAttribute('aria-busy'), 'false');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(added, 0);
  }, async (page) => {
    await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: [] } }));
    await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [
      { id: 'audio/sfx/local.wav', cat: 'sound', kind: 'sound', group: 'ui', name: { en: 'Cached sound' }, durationMs: 3000 },
    ] } }));
    await page.route('**/api/projects/*/saved/take', (route) => { added += 1; return route.fulfill({ status: 400 }); });
    await page.route('**/api/library/file?*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('path') !== 'audio/sfx/local.wav') return route.fulfill({ status: 404 });
      await route.fulfill({ body: sampleWav(), contentType: 'audio/wav' }).catch(() => {});
    });
  });
});

test('a failed voice sample offers retry and plays from its sample URL on the next attempt', { skip: '0.6.0: 云端音色入口已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let asks = 0;
  await withLibrary('Voices', async ({ page }) => {
    const row = page.locator('div[aria-label="Test voice"]').first();
    await row.click();
    const player = page.locator('[data-audio-player]');
    await page.locator('[data-audio-player="error"]').waitFor({ timeout: 5000 });
    await page.getByText('Network error. Please try again.', { exact: true }).waitFor();
    await row.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.locator('[data-audio-player="playing"]').waitFor({ timeout: 5000 });
    assert.equal(asks, 2);
    await clickTimeline(page);
    await player.waitFor({ state: 'detached' });
    await projectBar(page).waitFor();
  }, async (page) => {
    await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [] } }));
    await page.route('**/api/library/voices', (route) => route.fulfill({ json: { version: 1, providers: [{ id: 'elevenlabs', name: 'ElevenLabs', models: [] }], voices: [
      { provider: 'elevenlabs', id: 'test', name: 'Test voice', gender: 'f', language: 'en', tags: [], sample: 'voices/elevenlabs/test.m4a' },
    ] } }));
    await page.route('**/api/library/file?*', (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get('path'), 'voices/elevenlabs/test.m4a');
      asks += 1;
      return route.fulfill(asks === 1 ? { status: 503 } : { body: sampleWav(), contentType: 'audio/wav' });
    });
  });
});

test('an uncached voice downloads and plays only on click', { skip: '0.6.0: 云端音色入口已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let release, requests = 0;
  const sample = new Promise((done) => { release = done; });
  try {
    await withLibrary('Voices', async ({ page }) => {
      try {
        const row = page.locator('div[aria-label="Hover voice"]').first();
        const download = row.locator('button[data-library-download="missing"]');
        await download.waitFor();
        assert.equal(await row.locator('[title]').count(), 0);
        const use = row.getByRole('button', { name: /Use this voice/ });
        assert.equal(await use.count(), 0);
        await row.hover();
        await page.waitForTimeout(400);
        assert.equal(requests, 0);
        assert.equal(await row.getByRole('progressbar').count(), 0);
        await download.click();
        await row.getByRole('progressbar').waitFor();
        assert.equal(await download.count(), 0);
        await page.locator('[data-audio-player="loading"]').waitFor();
        release();
        await page.waitForFunction(() => window.__voiceAudio?.currentTime > 0);
        await row.getByRole('progressbar').waitFor({ state: 'detached' });
        assert.equal(await row.locator('[data-library-download]').count(), 0);
        await use.waitFor();
        const cover = page.locator('[data-viewer-picture] [data-library-audio-cover="voice"]');
        const orb = cover.locator('[data-voice-orb]');
        await orb.waitFor();
        const avatar = row.locator('[style*="radial-gradient"]').first();
        assert.equal(
          await cover.locator('[data-voice-avatar-base]').evaluate(el => el.style.background),
          await avatar.evaluate(el => el.style.background),
          'the idle orb starts with the same light spots as the avatar',
        );
        const color = await cover.evaluate((el) => el.style.getPropertyValue('--voice-glow').trim());
        assert.equal(await avatar.evaluate((el, color) => {
          const swatch = document.createElement('span');
          swatch.style.color = color;
          return el.style.background.includes(swatch.style.color);
        }, color), true, 'the orb uses a color from the avatar');
        await page.locator('[data-library-audio-cover="voice"][data-playing="true"]').waitFor();
        // Sample the pixels in the same frame that satisfies the energy condition.
        const readOrbFrame = async (quiet) => (await page.waitForFunction(quiet => {
          const canvas = document.querySelector('[data-voice-orb][data-ready]');
          if (!canvas) return null;
          const energy = Number(canvas.dataset.energy);
          if (quiet ? energy !== 0 || window.__voiceAudio.currentTime >= 8 : energy <= 55) return null;
          const { width, height } = canvas;
          const gl = canvas.getContext('webgl');
          const pixels = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          let area = 0, color = 0, farthestPainted = 0, nearestClear = Infinity;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const i = (y * width + x) * 4;
              const distance = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2);
              if (pixels[i + 3] >= 128) {
                area++;
                color = (Math.imul(color, 31) + pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2]) >>> 0;
                farthestPainted = Math.max(farthestPainted, distance);
              } else {
                nearestClear = Math.min(nearestClear, distance);
              }
            }
          }
          return { area, color, edgeSpread: farthestPainted - nearestClear };
        }, quiet)).jsonValue();
        const quiet = await readOrbFrame(true);
        await page.evaluate(() => { window.__voiceAudio.currentTime = 8; });
        const loud = await readOrbFrame(false);
        assert.ok(quiet.area > 0 && quiet.edgeSpread < 2 && loud.edgeSpread < 2, 'the painted outline is circular in both frames');
        assert.ok(loud.area > quiet.area * 1.07, 'the circle expands evenly with the voice');
        assert.notEqual(loud.color, quiet.color, 'the color inside the circle changes');
        if (process.env.OPENFILM_TEST_ARTIFACTS) await cover.screenshot({ path: join(process.env.OPENFILM_TEST_ARTIFACTS, 'voice-preview.png') });
        await page.evaluate(() => { window.__voiceAudio.currentTime = 16; });
        await page.waitForFunction(() => window.__voiceAudio.currentTime > 16
          && document.querySelector('[data-voice-orb]')?.getAttribute('data-energy') === '0');
        await page.locator('[data-audio-player]').getByRole('button', { name: 'Pause', exact: true }).click();
        assert.equal(await cover.getAttribute('data-playing'), 'false');
        await page.locator('[data-titlebar]').click({ position: { x: 320, y: 16 } });
        await cover.waitFor({ state: 'detached' });
        await page.waitForFunction(() => window.__voiceAudio?.paused && !window.__voiceAudio.hasAttribute('src'));
        assert.equal(await projectBar(page).isVisible(), true);
        await page.locator('div[aria-label="Rose voice"]').click();
        await cover.getByText('Rose voice', { exact: true }).waitFor();
        const rose = await cover.evaluate((el) => el.style.getPropertyValue('--voice-glow').trim());
        assert.notEqual(rose, color, 'switching voices changes the orb palette');
        if (process.env.OPENFILM_TEST_ARTIFACTS) await cover.screenshot({ path: join(process.env.OPENFILM_TEST_ARTIFACTS, 'voice-preview-rose.png') });
      } finally { release(); }
    }, async (page) => {
      await page.addInitScript(() => {
        const Audio = window.Audio;
        window.Audio = function (src) { return (window.__voiceAudio = new Audio(src)); };
        // Keep the displayed pixels available for readPixels after the browser composites the frame.
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, options) {
          return getContext.call(this, type, type === 'webgl' && this.hasAttribute('data-voice-orb')
            ? { ...options, preserveDrawingBuffer: true } : options);
        };
      });
      await page.route('**/api/providers', (route) => route.fulfill({ json: { providers: [
        { id: 'openfilm', source: 'account', models: { tts: [{ id: 'elevenlabs/demo' }] } },
      ] } }));
      await page.route('**/api/library/voices', (route) => route.fulfill({ json: { version: 1, providers: [{ id: 'elevenlabs', name: 'ElevenLabs', models: [] }], voices: [
        { provider: 'elevenlabs', id: 'hover', name: 'Hover voice', gender: 'm', language: 'en', tags: [], sample: 'voices/elevenlabs/hover.m4a' },
        { provider: 'elevenlabs', id: 'rose', name: 'Rose voice', gender: 'f', language: 'en', tags: [], sample: 'voices/elevenlabs/rose.m4a' },
      ] } }));
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: ['voices/elevenlabs/hover.m4a'] } }));
      await page.route('**/api/library/file?*', async (route) => {
        requests += 1;
        await sample;
        await route.fulfill({ body: sampleWav({ seconds: 24, amplitude: t => t >= 8 && t < 16 ? 12000 : 0 }), contentType: 'audio/wav' }).catch(() => {});
      });
    });
  } finally { release(); }
});

test('uncached waveform pictures leave connections for the part picker', { skip: '0.6.7: 随包音效列表已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let waveRequests = 0, soundRequests = 0, release;
  const waiting = new Promise((done) => { release = done; });
  try {
    await withLibrary('Sounds', async ({ page }) => {
      try {
        await page.locator('[data-library-audio="audio/sfx/sound-0.wav"]').click();
        const dialog = page.getByRole('dialog', { name: 'Queued sound 0' });
        await dialog.locator('[data-audio-clip-drag][aria-disabled="false"]').waitFor({ timeout: 5000 });
        assert.ok(waveRequests <= 3, `${waveRequests} waveforms started while their downloads were blocked`);
        assert.equal(soundRequests, 1, 'the sound itself is asked for once, beside its waveform');
      } finally { release(); }
    }, async (page) => {
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: [] } }));
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items:
        Array.from({ length: 80 }, (_, i) => ({ id: `audio/sfx/sound-${i}.wav`, cat: 'sound', kind: 'sound', group: 'ui', name: { en: `Queued sound ${i}` }, durationMs: 3000 })),
      } }));
      await page.route('**/api/library/file?*', async (route) => {
        const path = new URL(route.request().url()).searchParams.get('path');
        if (path?.includes('/waves/')) { waveRequests += 1; await waiting; }
        if (path?.endsWith('.wav')) soundRequests += 1;
        await route.fulfill(path?.endsWith('.wav') ? { body: sampleWav(), contentType: 'audio/wav' } : { status: 404 }).catch(() => {});
      });
    });
  } finally { release(); }
});

test('one click on an uncached music card opens its part picker and asks for the sound once, with no separate download action', { skip: '0.6.0: 本地音乐库入口已隐藏（只藏不删）', timeout: 60_000 }, async () => {
  let fileReady, audioRequests = 0, downloadActions = 0;
  const file = new Promise((done) => { fileReady = done; });
  try {
    await withLibrary('Music', async ({ page }) => {
      const card = page.locator('[data-library-audio="audio/music/automatic.wav"]');
      try {
        await card.locator('[data-library-download="missing"]').waitFor();
        assert.equal(await card.getByText('Click to download and play', { exact: true }).count(), 0);
        assert.equal(await card.getByRole('button', { name: 'Download', exact: true }).count(), 0);
        await card.hover();
        await page.waitForTimeout(400);
        assert.equal(audioRequests, 0, 'hovering music does not fetch audio');
        await card.click({ position: { x: 90, y: 30 } });
        const dialog = page.getByRole('dialog', { name: 'Automatic music' });
        await dialog.waitFor();
        /* the whole of it is the part it starts as, from the length the library already knows */
        await dialog.locator('[data-audio-clip-range]').getByText('0:00.0 – 0:03.0 (3.0s)', { exact: true }).waitFor();
        assert.equal(await dialog.locator('[data-audio-clip-drag]').getAttribute('aria-disabled'), 'false');
        assert.equal(await page.locator('[data-audio-player]').count(), 0, 'the picker takes no transport of its own');
        assert.equal(audioRequests, 1, 'the sound is asked for once, on the click');
        assert.equal(downloadActions, 0, 'the picker downloads nothing of its own');
        /* nothing was fetched into the library: the card still offers its missing mark, not an Add */
        assert.equal(await card.locator('[data-library-download="missing"]').isVisible(), true);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        await projectBar(page).waitFor();
      } finally { fileReady(); }
    }, async (page) => {
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [
        { id: 'audio/music/automatic.wav', cat: 'music', kind: 'sound', group: 'calm', name: { en: 'Automatic music' }, durationMs: 3000, cover: 'audio/music/cover.png' },
      ] } }));
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: ['audio/music/automatic.wav'] } }));
      await page.route('**/api/library/fetch', (route) => { downloadActions += 1; return route.fulfill({ json: { ok: true } }); });
      await page.route('**/api/library/file?*', async (route) => {
        const path = new URL(route.request().url()).searchParams.get('path');
        if (path === 'audio/music/cover.png') {
          const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64');
          await route.fulfill({ body: cover, contentType: 'image/png' });
        } else if (path === 'audio/music/automatic.wav') {
          audioRequests += 1;
          await file;
          await route.fulfill({ body: sampleWav(), contentType: 'audio/wav' }).catch(() => {});
        } else await route.fulfill({ status: 404 });
      });
    });
  } finally { fileReady(); }
});

test('one click on an uncached Emoji prepares its bundle and opens the preview without a download button', { timeout: 60_000 }, async () => {
  let release, downloads = 0, prepared = false;
  const waiting = new Promise((done) => { release = done; });
  try {
    await withLibrary('Stickers', async ({ page, trial }) => {
      try {
        const moving = page.locator('[data-library-card="stickers/animated"]');
        await moving.locator('img').waitFor();
        assert.equal(await moving.locator('iframe, video').count(), 0, 'the sticker grid does not mount a page or video before hover');
        await moving.hover();
        await moving.locator('video[data-library-hover-preview]').waitFor({ state: 'attached' });
        assert.equal(await moving.getAttribute('title'), null);
        assert.ok((await moving.boundingBox()).width >= 104);
        await page.mouse.move(0, 0);
        await moving.locator('video[data-library-hover-preview]').waitFor({ state: 'detached' });
        assert.equal(await trial.count(), 0);
        assert.equal(downloads, 0);
        await page.getByRole('button', { name: 'Still stickers', exact: true }).click();
        const card = page.locator('[data-library-card="stickers/emoji/automatic"]');
        await card.locator('[data-library-download="missing"]').waitFor();
        assert.equal(await card.getByRole('button', { name: 'Download', exact: true }).count(), 0);
        await card.click();
        await card.getByRole('progressbar').waitFor();
        assert.equal(await trial.count(), 0);
        release();
        await trial.frameLocator('iframe').locator('#automatic-preview').waitFor();
        assert.equal(downloads, 1);
        await page.mouse.move(0, 0);
        const add = card.getByRole('button', { name: 'Add at the playhead', exact: true });
        await add.waitFor();
        assert.notEqual(await add.evaluate((button) => getComputedStyle(button).backgroundColor), 'rgba(0, 0, 0, 0)');
      } finally { release(); }
    }, async (page) => {
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [
        { id: 'stickers/animated', cat: 'sticker', group: 'animated', kind: 'page', src: 'animated.html', w: 240, h: 240, name: { en: 'Animated sticker' } },
        { id: 'stickers/emoji/automatic', cat: 'sticker', group: 'faces', kind: 'page', still: true, src: 'sticker.html', w: 320, h: 180, fit: 0.5, durationMs: 2000, name: { en: 'Automatic Emoji' } },
      ] } }));
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: ['stickers/emoji/automatic'] } }));
      await page.route('**/api/library/fetch', async (route) => {
        assert.equal(route.request().postDataJSON().id, 'stickers/emoji/automatic');
        downloads += 1; await waiting; prepared = true;
        await route.fulfill({ json: { ok: true } }).catch(() => {});
      });
      await page.route('**/api/library/pages/**', (route) => {
        assert.equal(prepared, true);
        return route.fulfill({ contentType: 'text/html', body: '<body style="background:cyan"><h1 id="automatic-preview">Automatic Emoji</h1><script>window.previewStarted=true</script>' });
      });
      await page.route('**/api/library/file?*', (route) => route.fulfill({ status: 404 }));
    });
  } finally { release(); }
});

test('a remote effect shows a network notice and retries from the card; a timeline click dismisses a pending preview', { timeout: 60_000 }, async () => {
  let release, downloads = 0, frames = 0;
  const waiting = new Promise((done) => { release = done; });
  try {
    await withLibrary('Effects', async ({ page, trial }) => {
      try {
        const card = page.locator('[data-library-card="community/v1/effect/automatic"]');
        await page.evaluate(() => {
          localStorage.setItem('openfilm.language', 'zh-CN');
          window.dispatchEvent(new StorageEvent('storage', { key: 'openfilm.language' }));
        });
        await card.click();
        const retry = card.getByRole('button', { name: '重试', exact: true });
        await retry.waitFor();
        await page.getByText('网络异常，请重试', { exact: true }).waitFor();
        assert.equal(await trial.count(), 0);
        await retry.click();
        await card.getByRole('progressbar').waitFor();
        const finished = page.waitForResponse((r) => r.url().endsWith('/api/library/fetch'));
        await clickTimeline(page);
        release();
        await (await finished).finished();
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        assert.equal(await trial.count(), 0);
        assert.equal(frames, 0, 'the cancelled asset never opens later');
        await card.click();
        await trial.frameLocator('iframe').locator('#effect-preview').waitFor();
        assert.equal(downloads, 2, 'a later click reuses the download that completed after the preview was dismissed');
      } finally { release(); }
    }, async (page) => {
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: [
        { id: 'community/v1/effect/automatic', cat: 'effect', kind: 'page', group: 'automatic', src: 'effect.html', durationMs: 2000, name: { en: 'Automatic effect' } },
      ] } }));
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: ['community/v1/effect/automatic'] } }));
      await page.route('**/api/library/fetch', async (route) => {
        downloads += 1;
        if (downloads === 1) return route.fulfill({ status: 503 });
        if (downloads === 2) await waiting;
        await route.fulfill({ json: { ok: true } }).catch(() => {});
      });
      await page.route('**/api/library/pages/**', (route) => {
        frames += 1;
        return route.fulfill({ contentType: 'text/html', body: '<body style="background:cyan"><h1 id="effect-preview">Automatic effect</h1>' });
      });
      await page.route('**/api/library/file?*', (route) => route.fulfill({ status: 404 }));
    });
  } finally { release(); }
});

test('template downloads continue off hover and the viewer reuses the same cached example', {
  timeout: 60_000, skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0,
}, async () => {
  const mp4 = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1']);
  let release;
  const pending = new Promise((done) => { release = done; });
  const ids = ['templates/automatic', 'templates/second'];
  const examples = ids.map((id) => `examples/${id}.mp4`);
  const downloads = [];
  const cached = new Set();
  try {
    await withLibrary('Templates', async ({ page, trial }) => {
      try {
        const first = page.locator(`[data-library-card="${ids[0]}"]`);
        const second = page.locator(`[data-library-card="${ids[1]}"]`);
        await first.hover();
        await first.getByRole('progressbar').waitFor();
        await second.hover();
        await second.getByRole('progressbar').waitFor();
        assert.equal(await first.getByRole('progressbar').count(), 1, 'moving away leaves the first download running');
        assert.deepEqual(downloads, examples, 'two example downloads can be in progress at the same time');
        release();
        await first.getByRole('progressbar').waitFor({ state: 'detached' });
        assert.equal(await first.locator('video').count(), 0, 'only the card still hovered plays');
        await second.locator('video[data-library-hover-preview]').waitFor({ state: 'attached' });
        await first.hover();
        const hover = first.locator('video[data-library-hover-preview]');
        await hover.waitFor({ state: 'attached' });
        assert.equal(await hover.evaluate((v) => v.muted && v.loop), true);
        await page.waitForFunction(() => document.querySelector('[data-library-hover-preview]')?.currentTime > 0);
        const source = await hover.getAttribute('src');
        await first.click();
        await hover.waitFor({ state: 'detached' });
        const preview = page.locator(`[data-template-trial="${ids[0]}"]`);
        const bar = page.locator('[data-template-trial-bar]');
        await bar.locator('[data-template-trial-play="playing"]').waitFor({ timeout: 8000 });
        assert.equal(await preview.locator('video').getAttribute('src'), source, 'the viewer uses the same file as hover');
        assert.equal(await preview.locator('video').evaluate((v) => v.muted), false);
        assert.equal(await projectBar(page).isVisible(), false);
        assert.deepEqual(downloads, examples, 'opening the viewer neither downloads again nor requests template music');
        const media = await preview.locator('video').evaluateHandle((v) => v);
        await bar.getByRole('button', { name: 'Pause', exact: true }).click();
        await bar.locator('[data-template-trial-play="paused"]').waitFor();
        const scrub = bar.getByRole('slider');
        const bounds = await scrub.boundingBox();
        await scrub.click({ position: { x: bounds.width * 0.75, y: bounds.height / 2 } });
        await page.waitForFunction((v) => v.currentTime > 1.2 && v.currentTime < 1.8, media, { timeout: 3000 });
        await page.locator('[data-viewer-picture]').click({ position: { x: 8, y: 8 } });
        await trial.waitFor({ state: 'detached' });
        await projectBar(page).waitFor();
        assert.equal(await media.evaluate((v) => v.paused && !v.getAttribute('src')), true);
        await media.dispose();
      } finally { release(); }
    }, async (page) => {
      await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: ids.map((id) =>
        ({ id, cat: 'template', kind: 'group', group: 'automatic', music: 'audio/music/tune.mp3', durationMs: 2000, name: { en: id } })),
      } }));
      await page.route('**/api/library/missing', (route) => route.fulfill({ json: { ids: [...ids, ...examples].filter((id) => !cached.has(id)) } }));
      await page.route('**/api/library/fetch', async (route) => {
        const { id } = route.request().postDataJSON();
        downloads.push(id);
        await pending;
        cached.add(id);
        await route.fulfill({ json: { ok: true } }).catch(() => {});
      });
      await page.route('**/api/library/file?*', async (route) => {
        const path = new URL(route.request().url()).searchParams.get('path');
        if (!cached.has(path)) return route.fulfill({ status: 404 });
        const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(Number(range[2]), mp4.length - 1) : mp4.length - 1;
        await route.fulfill({
          status: range ? 206 : 200, body: mp4.subarray(start, end + 1), contentType: 'video/mp4',
          headers: { 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${start}-${end}/${mp4.length}` } : {}) },
        }).catch(() => {});
      });
    });
  } finally { release(); }
});

test('music uses source transport, right drag selects and left scrub preserves the range', {timeout:60000}, async () => {
  const audio = execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:duration=6','-f','wav','pipe:1']);
  await withLibrary(/^(Music|音乐)$/, async ({page}) => {
    page.setDefaultTimeout(7000);
    await page.locator('[data-result-row] button').first().click();
    const track = page.locator('[data-audio-clip-track]');
    await track.waitFor();
    await page.locator('[data-audio-player="playing"]').waitFor();
    assert.equal(await page.locator('[data-project-player]').isVisible(),false);
    const box = await track.boundingBox();
    assert.ok(box);
    const move = x => page.mouse.move(box.x+box.width*x,box.y+box.height/2,{steps:5});
    await move(.2);
    await page.mouse.down({button:'right'});
    await move(.75);
    await page.locator('[data-audio-clip-boxing]').waitFor();
    await page.mouse.up({button:'right'});
    const marks = () => page.locator('[data-audio-clip-handle]').evaluateAll(nodes=>nodes.map(n=>n.style.left));
    const selected = await marks();
    assert.ok(Math.abs(parseFloat(selected[0])-20)<2);
    assert.match(selected[1],/7[3456]/);
    await move(.3);
    await page.mouse.down();
    await move(.5);
    await page.mouse.up();
    assert.deepEqual(await marks(),selected);
    await page.mouse.click(box.x+box.width*.4,box.y+box.height/2);
    await page.locator('[data-audio-player="playing"]').waitFor();
    assert.deepEqual(await marks(),selected);
    await page.keyboard.press('Escape');
    await track.waitFor({state:'detached'});
    assert.ok(await page.locator('[data-project-player]').isVisible());
  }, async page => {
    await page.route('**/api/saved/files',route=>route.fulfill({json:{files:[{path:'saved/generated/music-proof.wav'}]}}));
    await page.route('**/api/saved/file?*',route=>route.fulfill({contentType:'audio/wav',body:audio}));
  });
});

test('audio desk drives owner playback and persists relative gain automation across reloads', { timeout: 60000 }, async () => {
  await withLibrary(/^(Music|音乐)$/, async ({page}) => {
    const desk = await page.context().newPage();
    desk.setDefaultTimeout(8000);
    const url = new URL(page.url());
    url.searchParams.set('scope','satellite');
    url.searchParams.set('panel','mixer');
    await desk.goto(url.href);
    const mixer = desk.locator('[data-mix-embedded]');
    const gain = mixer.locator('input[type=range][aria-label$=" master"]').first();
    await gain.waitFor();
    await desk.keyboard.press('Space');
    await desk.waitForFunction(() => document.querySelector('header .tabular-nums')?.textContent > '0:00.100');
    const mute = mixer.getByRole('button',{name:'M',exact:true}).first();
    await page.waitForFunction(() => window.playbackPeak?.() > 0.01, null, {timeout:4000});
    await mute.click();
    await page.waitForFunction(() => window.playbackPeak() < 0.0001, null, {timeout:2000});
    await mute.click();
    await page.waitForFunction(() => window.playbackPeak() > 0.01, null, {timeout:2000});
    await desk.keyboard.press('Space');
    await gain.press('ArrowLeft');
    await mixer.getByText('●',{exact:true}).last().click();
    const saved = desk.waitForResponse(r => r.url().endsWith('/mix') && r.request().method() === 'PUT');
    await gain.press('ArrowLeft');
    const {chain} = await (await saved).json();
    assert.equal(chain.master.gainDb,-0.5);
    assert.equal(chain.master.gainAutomation[0].value,-0.5);
    await desk.setViewportSize({width:480,height:420});
    await desk.reload();
    await gain.waitFor();
    assert.equal(await gain.inputValue(),'-0.5');
    await mixer.getByText('●',{exact:true}).last().click();
    assert.equal(await gain.inputValue(),'-1');
    const box = await mixer.getByText('●',{exact:true}).last().boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 420);
    const graph=mixer.locator('[data-automation-curve]').last();
    await graph.locator('..').locator('summary').click();
    const points=graph.locator('circle');
    const original=await points.count();
    await graph.click({position:{x:120,y:40}});
    assert.equal(await points.count(),original+1);
    await points.last().click({button:'right'});
    assert.equal(await points.count(),original);
  }, async page => {
    // Browser fixture substitutes only the Electron transport.
    await page.context().addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function(destination,...args) {
        if (destination === this.context.destination) {
          const meter = this.context.createAnalyser();
          connect.call(this,meter);
          const samples = new Float32Array(meter.fftSize);
          window.playbackPeak = () => {
            meter.getFloatTimeDomainData(samples);
            return Math.max(...samples);
          };
        }
        return connect.call(this,destination,...args);
      };
      const bus = new BroadcastChannel('desktop-audio-test');
      const projectId = location.pathname.split('/')[2];
      window.openfilmNative = {satellite:{
        status: async () => ({panels:[{projectId,panel:'mixer'}]}),
        onChange: () => () => {},
        audio: value => bus.postMessage({...value,projectId}),
        onAudio: fn => {
          const receive = e => fn(e.data);
          bus.addEventListener('message',receive);
          return () => bus.removeEventListener('message',receive);
        },
      }};
    });
  },true);
});

test('shortcut editor records, resolves conflicts, removes extra commands and reloads', {timeout:60000}, async () => {
  await withLibrary(/^(Music|音乐)$/, async ({page}) => {
    page.setDefaultTimeout(4500);
    const open = async () => {
      await page.waitForFunction(() => !!window.testCommand);
      await page.evaluate(() => window.testCommand({type:'settings',section:'shortcuts'}));
      await page.locator('button[aria-label^="快捷键方案:"]').waitFor({timeout:20000});
    };
    await open();
    await page.locator('button[aria-label^="快捷键方案:"]').click();
    await page.getByRole('option',{name:'自定义 1',exact:true}).click();
    const button = name => page.getByRole('button',{name,exact:true});
    const row = name => button(name + ': 点击修改');
    const bind = async (name,key) => {
      await row(name).click();
      await page.keyboard.press(key);
    };
    for (const name of ['生成字幕','画面设置','内容解析','截取','音频分轨','AI 分镜','加入素材库','导出']) {
      assert.equal((await row(name).innerText()).trim(),'无',name);
    }
    await bind('AI 分镜','Shift+7');
    await bind('AI 分镜','Shift+8');
    const remove = row('AI 分镜').locator('..').locator('[aria-label^="移除按键:"]');
    assert.equal(await remove.count(),2);
    await remove.last().click();
    await bind('内容解析','Shift+7');
    await button('替换').click();
    assert.equal(await remove.count(),0);
    const extra = async () => {
      await button('+ 添加命令').click();
      await page.getByRole('option').first().click();
      await page.getByLabel('自定义名称（可选）').fill('测试追加');
      await button('+ 添加命令').last().click();
    };
    await extra();
    await bind('测试追加','Shift+9');
    await button('删除命令: 测试追加').click();
    await extra();
    await button('恢复默认值').click();
    assert.equal(await row('测试追加').count(),0);
    await bind('AI 分镜','Shift+7');
    const saved = page.waitForResponse(r => r.url().endsWith('/prefs') && r.request().method() === 'PATCH');
    await button('保存').click();
    assert.ok((await saved).ok());
    await page.reload();
    await page.locator('[data-viewer-picture] iframe').first().waitFor();
    await open();
    await row('AI 分镜').waitFor();
    assert.equal(await remove.count(),1);
    await page.keyboard.press('Escape');
    await row('AI 分镜').waitFor({state:'hidden'});
    const drawer = page.locator('[data-audio-node-drawer-panel]');
    await page.keyboard.press('Shift+7');
    assert.equal(await drawer.count(),0);
    const video = page.locator('[data-block-kind="video"][data-block-id]');
    await video.click({position:{x:30,y:10}});
    await page.keyboard.press('Shift+7');
    await drawer.waitFor();
    assert.match(await drawer.innerText(), /AI 分镜/);
    await drawer.locator('[data-analysis-segment]').first().waitFor({timeout:15000});
    await page.waitForFunction(()=>document.querySelector('[data-analysis-segment] video')?.readyState>=2);
    if (speechFixture) {
      const reply = page.waitForResponse(r=>r.url().includes('subtitles/transcribe'),{timeout:45000});
      await drawer.locator('[data-local-transcription]').click();
      const response=await reply;
      assert.equal(response.request().postDataJSON().localOnly,true);
      assert.deepEqual((await response.json()).transcribed,['sample.mp4']);
      // Adding the caption row changes block IDs. The same film clip must keep its drawer.
      await page.locator('[data-block-kind="caption"]').first().waitFor({timeout:10000});
      await drawer.getByRole('searchbox').waitFor({timeout:10000});
      await drawer.getByRole('searchbox').fill('studio');
      assert.match(await drawer.innerText(),/studio/i);
      await drawer.getByRole('searchbox').fill('');
    }
    const download = page.waitForEvent('download');
    await drawer.getByText('导出 CSV').click();
    const csv=await (await download).path();
    const lines=(await readFile(csv,'utf8')).trim().split(/\r?\n/);
    assert.equal(lines.length,3,lines.join(' '));
    if (speechFixture) assert.match(lines.join(' '),/studio/i);
    else {
      assert.ok(lines[1].includes('开场') && !lines[1].includes('第二幕'));
      assert.ok(lines[2].includes('第二幕, ""亮灯""'),lines[2]);
      const search=drawer.getByRole('searchbox');
      await search.fill('亮灯');
      assert.equal(await drawer.locator('[data-analysis-segment]').count(),1);
      if (process.env.HHAI_TEST_E5) {
        await search.fill('照明');
        assert.equal(await drawer.locator('[data-analysis-segment]').count(),0);
        await drawer.locator('[data-dialogue-search]').click();
        await drawer.getByText('返回关键词匹配').waitFor({timeout:20000});
        assert.match(await drawer.locator('[data-analysis-segment]').first().innerText(),/亮灯/);
      }
      await search.fill('');
      assert.match(await drawer.locator('[data-analysis-segment]').first().innerText(),/开场/);
    }
    const spectrum=drawer.locator('[data-spectral-editor]');
    await spectrum.getByText('频谱编辑').click();
    const graph=spectrum.locator('img');
    await graph.waitFor({timeout:5000});
    const rect=await graph.boundingBox();
    await page.mouse.move(rect.x+20,rect.y+30);
    await page.mouse.down();
    await page.mouse.move(rect.x+100,rect.y+90);
    await page.mouse.up();
    await spectrum.getByText('处理当前窗口并试听').click();
    await spectrum.locator('audio').waitFor({timeout:5000});
    await page.waitForFunction(()=>document.querySelector('[data-spectral-editor] audio')?.readyState>=1);
    assert.ok(Math.abs(await spectrum.locator('audio').evaluate(a=>a.duration)-3)<0.02);
    const second=lines[2].split(',');
    assert.ok(Math.abs(Number(second[1])-1.5)<0.12);
    assert.equal(second[2],'3.000');
    await drawer.locator('[data-analysis-segment]').nth(1).click();
    assert.equal(await drawer.locator('[data-analysis-segment]').nth(1).getAttribute('data-analysis-segment'),second[3]);
    await page.waitForFunction(ms=>Array.from(document.querySelectorAll('[data-timeline] [role=slider]')).some(el=>Math.abs(Number(el.getAttribute('aria-valuenow'))-ms)<35),Number(second[3]));
  }, page => page.addInitScript(() => localStorage.setItem('openfilm.language', 'zh-CN')), false, true);
});

test('workspace tabs preserve project and expose scopes and queue without resetting edit',{timeout:45000},async()=>{
  await withLibrary(/^(Music|音乐)$/,async({page})=>{
    page.setDefaultTimeout(5000);
    await page.evaluate(()=>{
      const host=window.openfilmHost.panel;
      host.setOpen=open=>{
        host.open=open;
        host.width=open?480:0;
        window.reportPanel?.(host);
      };
    });
    const url=page.url();
    /* the pages past the canvas are in the View menu now (the top bar keeps the canvas and the way back) */
    const showPage=async name=>{
      await page.locator('[data-menu-group="view"]').click();
      await page.locator(`[data-menu-item="page-${name}"]`).click();
    };
    for(const name of ['media','composite','color','audio','deliver','edit']){
      await showPage(name);
      assert.equal(page.url(),url);
      if(process.env.HHAI_WORKSPACE_CAPTURE && (name==='color'||name==='edit')){
        await page.waitForTimeout(450);
        await page.screenshot({path:join(process.env.HHAI_WORKSPACE_CAPTURE,name+'.png')});
      }
      if(name==='deliver')await page.locator('[data-export-queue-panel]').waitFor();
      if(name==='color'){
        await page.locator('[data-scopes-embedded]').waitFor();
        assert.equal(await page.locator('[data-library-trial]').isVisible(),false);
        await page.waitForFunction(()=>document.querySelector('[data-viewer-picture]').getBoundingClientRect().width>600);
      }
    }
    await page.locator('[data-block-id]').first().waitFor();
    await page.setViewportSize({width:1280,height:720});
    await showPage('color');
    await page.reload();
    await page.locator('[data-scopes-embedded]').waitFor({timeout:20000});
    await showPage('edit');
    await page.locator('[data-block-id]').first().waitFor();
  });
});

test('video opacity edits stay static until Ctrl and Alt removes only the interior point',{timeout:45000},async()=>{
  await withLibrary(/^(Music|音乐)$/,async({page,root})=>{
    page.setDefaultTimeout(6000);
    const block=page.locator('[data-block-kind="video"][data-block-id]').first();
    await block.click({position:{x:30,y:10}});
    await showClipCurve(page,block,'opacity');
    const curve=block.locator('[data-clip-curve="opacity"]');
    await curve.waitFor({state:'attached'});
    const getLine=()=>curve.evaluate(e=>e.getBoundingClientRect().toJSON());
    await page.waitForTimeout(400);
    const first=await getLine();
    const x=first.x+first.width*0.45;
    await page.mouse.move(x,first.y);
    await page.mouse.down();
    await page.mouse.move(x,first.y+12,{steps:5});
    await page.mouse.up();
    await page.waitForTimeout(350);
    assert.ok((await getLine()).y>first.y+2);
    let saved;
    for(let n=0;n<50;n++){
      saved=readFilmFile(await readFile(join(root,'film.html'),'utf8')).value.tracks.flatMap(t=>t.clips).find(c=>c.id==='sample');
      if(saved?.style)break;
      await page.waitForTimeout(60);
    }
    assert.ok(saved?.style,JSON.stringify(saved));
    assert.match(saved.style,/opacity:\s*0\./);
    const points=block.locator('[data-clip-curve-point]');
    assert.equal(await points.count(),0);
    await page.keyboard.down('Control');
    await page.mouse.click(x,(await getLine()).y);
    await page.keyboard.up('Control');
    await points.nth(2).waitFor();
    const middle=await points.nth(1).boundingBox();
    await page.keyboard.down('Alt');
    await page.mouse.click(middle.x+middle.width/2,middle.y+middle.height/2);
    await page.keyboard.up('Alt');
    await points.nth(2).waitFor({state:'detached'});
    assert.equal(await points.count(),2);
  },undefined,false,true);
});

test('one clip line changes static gain, inserts a keyframe and undoes without resizing',{timeout:45000},async()=>{
  await withLibrary(/^(Music|音乐)$/,async({page,root})=>{
    page.setDefaultTimeout(5000);
    const block=page.locator('[data-block-id]:is([data-block-kind="music"],[data-block-kind="sfx"],[data-block-kind="voice"])').first();
    const height=(await block.boundingBox()).height;
    await block.click({position:{x:30,y:10}});
    await showClipCurve(page,block,'gainDb');
    const path=block.locator('[data-clip-curve="gainDb"]');
    await path.waitFor({state:'attached'});
    assert.equal(await block.locator('[data-clip-curve]').count(),1);
    assert.equal((await block.boundingBox()).height,height);
    const line=await path.evaluate(e=>e.getBoundingClientRect().toJSON());
    await page.mouse.move(line.x+line.width*.4,line.y);
    await page.mouse.down();
    await page.mouse.move(line.x+line.width*.4,line.y+6,{steps:4});
    await page.mouse.up();
    const read=async()=>readFilmFile(await readFile(join(root,'film.html'),'utf8')).value.tracks[0].clips[0];
    for(let i=0;i<40 && !((await read()).volume<1);i++)await page.waitForTimeout(75);
    const clip=await read();
    assert.ok(clip.volume<1 && !clip.volumeCurve,JSON.stringify(clip));
    await page.waitForFunction(y=>document.querySelector('[data-clip-curve="gainDb"]').getBoundingClientRect().y>y+1,line.y);
    const shifted=await path.evaluate(e=>e.getBoundingClientRect().toJSON());
    await page.keyboard.down('Control');
    await page.mouse.click(shifted.x+shifted.width*.4,shifted.y);
    await page.keyboard.up('Control');
    const dots=block.locator('[data-clip-curve-point]');
    await dots.nth(2).waitFor();
    assert.equal(await dots.count(),3);
    if(process.env.HHAI_WORKSPACE_CAPTURE){
      await page.waitForTimeout(250);
      await block.screenshot({path:join(process.env.HHAI_WORKSPACE_CAPTURE,'single-curve.png')});
    }
    await page.keyboard.press('Control+z');
    await dots.first().waitFor({state:'detached'});
    assert.equal((await read()).volume,clip.volume);
  },undefined,true);
});

test('clip fade dots cap at ten seconds without a gain rail or duplicate keyframe lane',{timeout:45000},async()=>{
  await withLibrary(/^(Music|音乐)$/,async({page,root})=>{
    page.setDefaultTimeout(5000);
    const block=page.locator('[data-block-id]:is([data-block-kind="music"],[data-block-kind="sfx"],[data-block-kind="voice"])').first();
    const blockBox=await block.boundingBox();
    /* by the pointer, not locator.click: the strip keeps the press for selection and the actionability wait can hang */
    await page.mouse.click(blockBox.x+30,blockBox.y+10);
    await block.hover();
    const dot=block.locator('[data-fade-handle="in"]');
    await dot.waitFor();
    assert.equal(await block.locator('[data-fade-handle]').count(),2);
    assert.equal(await page.locator('[data-volume-line],[data-keyframe-track]').count(),0);
    const bounds=await block.boundingBox(), handle=await dot.boundingBox();
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
    await page.mouse.down();
    await page.mouse.move(bounds.x+bounds.width*1.2,handle.y+handle.height/2,{steps:12});
    await page.mouse.up();
    for(let n=0;n<40;n++){
      const saved=await readFile(join(root,'film.html'),'utf8');
      const clip=readFilmFile(saved).value.tracks[0].clips[0];
      /* a fade and a crossfade share one cap: ten seconds (CROSSFADE_MAX_MS) */
      if(clip.overrides?.some(o=>o.fade?.[0]===10))return;
      await page.waitForTimeout(100);
    }
    assert.fail(await readFile(join(root,'film.html'),'utf8'));
  },undefined,true);
});

test('keyboard frame trim writes the selected out point and undo restores it', {timeout:60000}, async () => {
  await withLibrary(/^(Music|音乐)$/, async ({page,root}) => {
    page.setDefaultTimeout(6000);
    const duration = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks[0].clips[0].time[1];
    const waitForEnd = async expected => {
      for (let i = 0; i < 50; i++) {
        if (Math.abs(await duration() - expected) < 0.001) return;
        await page.waitForTimeout(100);
      }
      assert.fail('Expected ' + expected + ' s, found ' + await duration());
    };
    await page.locator('[data-block-id]').first().click({position:{x:30,y:10}});
    await page.keyboard.press('ControlOrMeta+Alt+BracketRight');
    await waitForEnd(3.967);
    await page.keyboard.press('ControlOrMeta+z');
    await waitForEnd(4);
    const file=join(root,'film.html');
    const valid=await readFile(file,'utf8');
    await writeFile(file,'<broken');
    await page.reload();
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('[data-timeline-rescue]').click();
    await page.locator('[data-block-id]').first().waitFor();
    assert.equal(await readFile(file,'utf8'),valid);
  });
});
test('drag a real saved music range to the timeline and verify the copied source and exact trim', {timeout:60000}, async () => {
  await withLibrary(/^(Music|音乐)$/, async ({page, root}) => {
    page.setDefaultTimeout(7000);
    await page.locator('[data-result-row] button').first().click();
    await page.locator('[data-audio-player="playing"]').waitFor();
    const track = page.locator('[data-audio-clip-track]');
    const box = await track.boundingBox();
    assert.ok(box);
    const move = x => page.mouse.move(box.x + box.width*x, box.y + box.height/2, {steps:6});
    await move(0.25);
    await page.mouse.down({button:'right'});
    await move(0.75);
    await page.mouse.up({button:'right'});
    const marks = [1.5, 4.5];
    const lane = page.locator('.tl-scroll [data-lane-index]').last();
    await page.locator('[data-audio-clip-drag]').dragTo(lane,{targetPosition:{x:100,y:15}});
    await page.locator('[data-block-id][data-block-kind="music"]').waitFor();
    const clips = readFilmFile(await readFile(join(root,'film.html'),'utf8')).doc.tracks.flatMap(t=>t.clips);
    const placed = clips.find(c => c.src?.endsWith('.wav'));
    assert.ok(placed, JSON.stringify(clips));
    assert.ok(Math.abs(placed.time[0]-marks[0])<0.03 && Math.abs(placed.time[1]-marks[1])<0.03, JSON.stringify({placed,marks}));
    assert.deepEqual(await readFile(join(root,placed.src)),await readFile(join(process.env.OPENFILM_SAVED,'generated','music-proof.wav')));
  }, async () => {
    const folder = join(process.env.OPENFILM_SAVED,'generated');
    await mkdir(folder,{recursive:true});
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=6',join(folder,'music-proof.wav')]);
  });
});
test('source audition recovers from download failure, switches exclusively and releases on timeline click', {timeout:60000}, async () => {
  let failed = true;
  const audio = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=12','-f','wav','pipe:1'],{maxBuffer:2000000});
  await withLibrary(/^(Music|音乐)$/, async ({page}) => {
    page.setDefaultTimeout(7000);
    const rows = page.locator('[data-result-row]');
    const playing = page.locator('[data-audio-player="playing"]');
    const sounding = () => page.evaluate(() => window.auditions.filter(el=>!el.paused && !el.ended).length);
    await rows.first().locator('button').first().click();
    await page.locator('[data-audio-player="error"]').waitFor();
    failed = false;
    await page.locator('[data-audio-player] button[role="status"]').click();
    await playing.waitFor();
    const before = await page.locator('[data-source-waveform]').getAttribute('data-source-waveform');
    await rows.nth(1).locator('button').first().click();
    await playing.waitFor();
    assert.notEqual(await page.locator('[data-source-waveform]').getAttribute('data-source-waveform'), before);
    assert.equal(await sounding(),1);
    await page.keyboard.press('Space');
    await page.locator('[data-audio-player="paused"]').waitFor();
    assert.equal(await sounding(),0);
    await page.keyboard.press('Space');
    await playing.waitFor();
    await clickTimeline(page);
    await playing.waitFor({state:'detached'});
    assert.equal(await sounding(),0);
    assert.ok(await page.locator('[data-project-player]').isVisible());
  },async page=>{
    await page.addInitScript(()=>{
      window.auditions=[];
      const AudioElement = window.Audio;
      window.Audio = class extends AudioElement {
        constructor(...args){super(...args);window.auditions.push(this);}
      };
    });
    await page.route('**/api/saved/files',route=>route.fulfill({json:{files:['one','two'].map(n=>({path:'saved/generated/music-'+n+'.wav'}))}}));
    await page.route('**/api/saved/file?*',route=>failed ? route.fulfill({status:503,body:''}) : route.fulfill({contentType:'audio/wav',body:audio}));
  });
});
test('local sound effects use the same source waveform and close on Escape', {timeout:60000}, async () => {
  const audio = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=880:duration=5','-f','wav','pipe:1']);
  await withLibrary(/^(Sound effects|音效)$/, async ({page}) => {
    page.setDefaultTimeout(7000);
    await page.getByRole('tab',{name:/^(On this computer|本机素材)$/}).click();
    await page.locator('[data-sfx-row="bell"],[data-sfx-card="bell"]').locator('button[aria-pressed]').first().click();
    await page.locator('[data-audio-player="playing"] [data-source-waveform="local:sfx:bell"]').waitFor();
    assert.equal(await page.locator('[data-audio-clip-track]').count(),1);
    assert.equal(await page.locator('[data-project-player]').isVisible(),false);
    await page.keyboard.press('Escape');
    await page.locator('[data-audio-player]').waitFor({state:'detached'});
    assert.ok(await page.locator('[data-project-player]').isVisible());
  }, async page => {
    const id = '/fixture';
    const roots = [{id,path:id,recursive:true,lastScanAt:new Date().toISOString()}];
    const items = [{id:'bell',name:'bell.wav',path:id+'/bell.wav',folder:'',kind:'audio',duration:5,size:audio.length,tags:[],ext:'wav'}];
    await page.route('**/api/sfx-library**', route=>{
      const path = new URL(route.request().url()).pathname;
      if(path.endsWith('/file'))return route.fulfill({contentType:'audio/wav',body:audio});
      if(path.endsWith('/peaks'))return route.fulfill({status:404,body:''});
      return route.fulfill({json:{version:1,roots,items,total:1,folders:[],started:false}});
    });
  });
});
test('imported video, picture and audio replace one another inside the source viewer', {timeout:60000},async()=>{
  await withLibrary(/^(Media|素材|媒体)$/, async ({page})=>{
    page.setDefaultTimeout(6000);
    const pane=page.locator('[data-viewer-pane]');
    const pick=async name=>page.locator('[data-media-path="assets/'+name+'"]').click();
    await pick('clip.webm');
    const video=pane.locator('video[data-asset-preview-control]');
    await video.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-viewer-pane] video[data-asset-preview-control]')?.currentTime>0);
    await pick('image.png');
    await video.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.querySelector('[data-viewer-pane] img[data-asset-preview-control]')?.naturalWidth===320);
    await pick('tone.wav');
    await pane.locator('img[data-asset-preview-control]').waitFor({state:'detached'});
    await page.waitForFunction(()=>document.querySelector('[data-viewer-pane] [data-asset-preview-control] audio')?.currentTime>0);
    assert.equal(await page.locator('[data-project-player]').isVisible(),false);
    await clickTimeline(page);
    await pane.locator('[data-asset-preview-control] audio').waitFor({state:'detached'});
    assert.ok(await page.locator('[data-project-player]').isVisible());
  },undefined,false,false,async projectDir=>{
    const root = join(projectDir, "assets");
    await mkdir(root,{recursive:true});
    const make=(input,...rest)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',input,...rest]);
    make('testsrc2=s=320x180:r=24:d=3','-c:v','libvpx','-deadline','realtime',join(root,'clip.webm'));
    make('color=c=blue:s=320x180','-frames:v','1',join(root,'image.png'));
    await writeFile(join(root,'tone.wav'),sampleWav());
  });
});
