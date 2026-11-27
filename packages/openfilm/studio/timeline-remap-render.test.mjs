import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../src/film-doc.mjs';
import { open } from '../src/shared.mjs';

const hasFfmpeg = (() => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; }
  catch { return false; }
})();

const point = (id, outTime, srcTime) => ({
  id, outTime, srcTime,
  inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
  inType: 'linear', outType: 'linear',
});

const remap = (interpMode, start, end) => ({
  clipId: 'clip', enable: true, interpMode, reverse: start > end,
  audioFollow: false,
  keyframes: [point('start', 0, start), point('end', 1, end)],
});

test('remapped preview decodes nearest and blended actual frames, reverses, freezes, and degrades optical', {
  timeout: 120_000,
  skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-remap-render-'));
  let session;
  try {
    const colors = ['red', 'lime', 'blue', 'yellow'];
    const args = colors.flatMap((color) => [
      '-f', 'lavfi', '-i', `color=c=${color}:s=64x64:r=4:d=0.25`,
    ]);
    execFileSync('ffmpeg', [
      '-v', 'error', ...args,
      '-filter_complex', colors.map((_, index) => `[${index}:v]`).join('') + 'concat=n=4:v=1:a=0,setpts=N/(4*TB)',
      '-frames:v', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'colors.mp4'),
    ]);
    const clip = {
      id: 'clip', src: 'colors.mp4', at: 0, time: [0, 1],
      timeRemap: remap('nearest', 0, 1),
    };
    writeFileSync(join(dir, 'film.html'), filmHtml({
      stage: { w: 64, h: 64 }, tracks: [{ clips: [clip] }],
    }));
    session = await open(dir);
    const film = { stage: { w: 64, h: 64 }, tracks: [{ clips: [clip] }] };
    const draw = async (value, at) => {
      film.tracks[0].clips[0].timeRemap = value;
      assert.equal(await session.film.page.evaluate((next) =>
        window.__filmEditor.update(next), film), true);
      await session.film.seek(at);
      return session.film.page.locator('[data-time-remap-frame="clip"]').evaluate((canvas) => {
        const data = canvas.getContext('2d').getImageData(32, 32, 1, 1).data;
        return {
          rgb: [...data.slice(0, 3)],
          mode: canvas.dataset.timeRemapMode,
          fallback: canvas.dataset.timeRemapFallback,
        };
      });
    };
    const nearPixel = (actual, expected) => {
      actual.rgb.forEach((value, index) => {
        assert.ok(Math.abs(value - expected[index]) <= 7,
          `${JSON.stringify(actual)}: channel ${index}: ${value} != ${expected[index]}`);
      });
    };

    const nearest = await draw(remap('nearest', 0, 1), 0.375);
    nearPixel(nearest, [0, 0, 255]);
    assert.equal(nearest.mode, 'nearest');

    const blend = await draw(remap('blend', 0, 1), 0.375);
    nearPixel(blend, [0, 128, 128]);
    assert.equal(blend.mode, 'blend');

    const reverse = await draw(remap('blend', 1, 0), 0.625);
    nearPixel(reverse, [0, 128, 128]);
    assert.equal(reverse.mode, 'blend');

    const freeze = await draw(remap('blend', 0.25, 0.25), 0.125);
    nearPixel(freeze, [0, 255, 0]);
    assert.equal(freeze.mode, 'nearest');

    const optical = await draw(remap('optical', 0, 1), 0.375);
    nearPixel(optical, [0, 128, 128]);
    assert.equal(optical.mode, 'blend');
    assert.equal(optical.fallback, 'optical-unavailable');

    await draw({ ...remap('blend', 0, 1), enable: false }, 0.375);
    const disabledLook = await session.film.page.evaluate(() => {
      const canvas = document.querySelector('[data-time-remap-frame="clip"]');
      const video = document.querySelector('section video');
      return { hidden: canvas.style.visibility, sourceHidden: video.classList.contains('film-remap-source') };
    });
    assert.equal(disabledLook.hidden, 'hidden', 'disabling remap hides its canvas');
    assert.equal(disabledLook.sourceHidden, false, 'disabling remap restores the source video');

    const restored = await draw(remap('blend', 0, 1), 0.375);
    nearPixel(restored, [0, 128, 128]);
    assert.equal(restored.mode, 'blend');
  } finally {
    await session?.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
