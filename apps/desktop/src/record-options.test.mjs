import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRegion, hasSystemAudio, recordOptions, virtualScreenRect } from './record-options.mjs';

const screen = { x: 0, y: 0, w: 5120, h: 1440 };

test('a region is whole pixels with a real side, and may sit anywhere on the virtual screen', () => {
  assert.deepEqual(cleanRegion({ x: 0, y: 0, w: 640, h: 480 }), { x: 0, y: 0, w: 640, h: 480 });
  assert.deepEqual(cleanRegion({ x: -1920, y: 0, w: 1920, h: 1080 }, { x: -1920, y: 0, w: 3840, h: 1080 }), { x: -1920, y: 0, w: 1920, h: 1080 });
});

test('a region that could not be recorded is refused rather than widened', () => {
  assert.equal(cleanRegion(null), null);
  assert.equal(cleanRegion({ x: 0, y: 0, w: 0, h: 0 }), null);
  assert.equal(cleanRegion({ x: 0, y: 0, w: 15, h: 480 }), null);
  assert.equal(cleanRegion({ x: 0, y: 0, w: 9000, h: 480 }), null);
  assert.equal(cleanRegion({ x: 0.5, y: 0, w: 640, h: 480 }), null);
  assert.equal(cleanRegion({ x: '0', y: 0, w: 640, h: 480 }), null);
  assert.equal(cleanRegion({ x: 0, y: 0, w: 640 }), null);
  /* off the virtual screen: half outside on the right, or above the top */
  assert.equal(cleanRegion({ x: 5000, y: 0, w: 640, h: 480 }, screen), null);
  assert.equal(cleanRegion({ x: 0, y: -100, w: 640, h: 480 }, screen), null);
  assert.deepEqual(cleanRegion({ x: 4480, y: 960, w: 640, h: 480 }, screen), { x: 4480, y: 960, w: 640, h: 480 });
});

test('the job options carry the region and the two sound switches, and nothing else', () => {
  const got = recordOptions({ region: { x: 0, y: 0, w: 640, h: 480 }, captureSystemAudio: true, captureMicrophone: false });
  assert.deepEqual(got, { ok: true, options: { region: { x: 0, y: 0, w: 640, h: 480 }, captureSystemAudio: true, captureMicrophone: false }, post: { denoise: false, watermark: false } });
  /* the page cannot name paths or worker keys: only the three options above are passed on */
  const narrow = recordOptions({ outputPath: 'C:\\elsewhere.mp4', hwnd: 12, studioMode: false, region: undefined });
  assert.deepEqual(narrow, { ok: true, options: {}, post: { denoise: false, watermark: false } });
  const wrong = recordOptions({ captureSystemAudio: 'yes' });
  assert.deepEqual(wrong, { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions(null), { ok: true, options: {}, post: { denoise: false, watermark: false } });
});

test('a bad region refuses the job (no silent fall back to the whole screen)', () => {
  assert.deepEqual(recordOptions({ region: { x: 0, y: 0, w: 4, h: 4 } }), { ok: false, reason: 'region' });
  assert.deepEqual(recordOptions({ region: { x: 5000, y: 0, w: 640, h: 480 } }, { bounds: screen }), { ok: false, reason: 'region' });
});

test('帧率、倒计时、光标只收能用的值，码率与分辨率根本收（Worker 不认，见 record-options 的说明）', () => {
  const got = recordOptions({ fps: 60, countdown: 3, includeCursor: false, captureMicrophone: true });
  assert.deepEqual(got, { ok: true, options: { captureMicrophone: true, fps: 60, countdown: 3, includeCursor: false }, post: { denoise: false, watermark: false } });
  /* 不在四档里的帧率、负数或过长的倒计时、字符串开关：全部丢掉，而不是猜一个 */
  assert.deepEqual(recordOptions({ fps: 25 }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions({ fps: '30' }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions({ countdown: 11 }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions({ countdown: -1 }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions({ includeCursor: 'yes' }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
  assert.deepEqual(recordOptions({ bitrateMbps: 3, resolution: 2, quality: 1 }), { ok: true, options: {}, post: { denoise: false, watermark: false } });
});

test('the capture plugin’s manifest is what says whether system sound can be recorded', () => {
  assert.equal(hasSystemAudio({ capabilities: ['screenshot', 'recording', 'recording-audio'] }), true);
  assert.equal(hasSystemAudio({ capabilities: ['screenshot', 'recording'] }), false);
  assert.equal(hasSystemAudio({}), false);
  assert.equal(hasSystemAudio(null), false);
});

test('the virtual screen is the union of the displays, in physical pixels', () => {
  const displays = [
    { bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
    { bounds: { x: 2560, y: 0, width: 2560, height: 1440 } },
  ];
  assert.deepEqual(virtualScreenRect(displays), { x: 0, y: 0, w: 5120, h: 1440 });
  /* a screen left of the first one, and one scaled display: the converter is what turns DIPs into the worker's pixels */
  const spread = [
    { bounds: { x: -1707, y: 0, width: 1707, height: 1067 } },
    { bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
  ];
  const doubled = (point) => ({ x: Math.round(point.x * 2), y: Math.round(point.y * 2) });
  assert.deepEqual(virtualScreenRect(spread, doubled), { x: -3414, y: 0, w: 8534, h: 2880 });
  assert.equal(virtualScreenRect([]), null);
});

test('system sound is asked for only when this build can record it, and a missing capability is said, not silently kept', () => {
  /* the page asked for the system's sound but the capture plugin has no `recording-audio`: off, and said */
  assert.deepEqual(recordOptions({ captureSystemAudio: true }, { systemAudio: false }),
    { ok: true, options: { captureSystemAudio: false }, post: { denoise: false, watermark: false }, degraded: 'systemAudio' });
  /* with the capability, the request passes through untouched */
  assert.deepEqual(recordOptions({ captureSystemAudio: true }, { systemAudio: true }),
    { ok: true, options: { captureSystemAudio: true }, post: { denoise: false, watermark: false } });
  /* asking for no sound never counts as a degradation */
  assert.deepEqual(recordOptions({ captureSystemAudio: false }, { systemAudio: false }),
    { ok: true, options: { captureSystemAudio: false }, post: { denoise: false, watermark: false } });
  /* the default capability is "can": a caller that knows nothing of it keeps the old behaviour */
  assert.deepEqual(recordOptions({ captureSystemAudio: true }), { ok: true, options: { captureSystemAudio: true }, post: { denoise: false, watermark: false } });
});

test('降噪与水印是"录完之后我们自己做的"，只作为 post 交出去，不混进 Worker 的 job', () => {
  const got = recordOptions({ denoise: true, watermark: true, captureMicrophone: true });
  assert.deepEqual(got, {
    ok: true,
    options: { captureMicrophone: true },
    post: { denoise: true, watermark: true },
  });
  /* 只有 true 才算开：字符串、1、缺省都按关，不去猜 */
  assert.deepEqual(recordOptions({ denoise: 'yes', watermark: 1 }).post, { denoise: false, watermark: false });
  /* Worker 的 job 里永远没有这两个键 */
  assert.equal('denoise' in recordOptions({ denoise: true }).options, false);
  assert.equal('watermark' in recordOptions({ watermark: true }).options, false);
});
