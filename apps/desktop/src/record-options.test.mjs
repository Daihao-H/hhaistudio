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
  assert.deepEqual(got, { ok: true, options: { region: { x: 0, y: 0, w: 640, h: 480 }, captureSystemAudio: true, captureMicrophone: false } });
  /* the page cannot name paths or worker keys: only the three options above are passed on */
  const narrow = recordOptions({ outputPath: 'C:\\elsewhere.mp4', hwnd: 12, studioMode: false, region: undefined });
  assert.deepEqual(narrow, { ok: true, options: {} });
  const wrong = recordOptions({ captureSystemAudio: 'yes' });
  assert.deepEqual(wrong, { ok: true, options: {} });
  assert.deepEqual(recordOptions(null), { ok: true, options: {} });
});

test('a bad region refuses the job (no silent fall back to the whole screen)', () => {
  assert.deepEqual(recordOptions({ region: { x: 0, y: 0, w: 4, h: 4 } }), { ok: false, reason: 'region' });
  assert.deepEqual(recordOptions({ region: { x: 5000, y: 0, w: 640, h: 480 } }, { bounds: screen }), { ok: false, reason: 'region' });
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
    { ok: true, options: { captureSystemAudio: false }, degraded: 'systemAudio' });
  /* with the capability, the request passes through untouched */
  assert.deepEqual(recordOptions({ captureSystemAudio: true }, { systemAudio: true }),
    { ok: true, options: { captureSystemAudio: true } });
  /* asking for no sound never counts as a degradation */
  assert.deepEqual(recordOptions({ captureSystemAudio: false }, { systemAudio: false }),
    { ok: true, options: { captureSystemAudio: false } });
  /* the default capability is "can": a caller that knows nothing of it keeps the old behaviour */
  assert.deepEqual(recordOptions({ captureSystemAudio: true }), { ok: true, options: { captureSystemAudio: true } });
});
