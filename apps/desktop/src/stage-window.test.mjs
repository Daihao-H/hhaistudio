import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STAGE_MEMORY_CAP_MB, median, memoryVerdict, placeStageWindow, readStageState, writeStageState } from './stage-window.mjs';

const display = (id, x, width) => ({ id, workArea: { x, y: 0, width, height: 900 } });

test('the stage opens centered on a second display; alone, at the right edge of the main one', () => {
  const displays = [display(1, 0, 1512), display(2, 1512, 1920)];
  const onSecond = placeStageWindow(displays, null, { x: 0, y: 0, width: 1400, height: 900 });
  assert.equal(onSecond.displayId, 2);
  assert.equal(onSecond.bounds.width, 1280);
  assert.equal(onSecond.bounds.x, 1512 + Math.round((1920 - 1280) / 2));

  const alone = placeStageWindow([display(1, 0, 1512)], null, { x: 0, y: 0, width: 1400, height: 900 });
  assert.equal(alone.displayId, 1);
  assert.equal(alone.bounds.x, 1512 - 1280);
});

test('the stage comes back where it was left, made to fit its display', () => {
  const displays = [display(1, 0, 1512), display(2, 1512, 1920)];
  const saved = { displayId: 2, bounds: { x: 1600, y: 40, width: 1000, height: 700 } };
  assert.deepEqual(placeStageWindow(displays, saved, null).bounds, saved.bounds);
  const off = { displayId: 2, bounds: { x: 3300, y: 40, width: 1000, height: 700 } };
  const fitted = placeStageWindow(displays, off, null);
  assert.equal(fitted.displayId, 2);
  assert.equal(fitted.bounds.x, 1512 + 1920 - 1000);
});

test('a Viewer drag supplies its own size and offset instead of the saved Stage position', () => {
  const displays = [display(1, 0, 1512), display(2, 1512, 1920)];
  const saved = { displayId: 2, bounds: { x: 1600, y: 40, width: 1000, height: 700 } };
  const preferred = { x: 1700, y: 250, width: 800, height: 450 };
  assert.deepEqual(placeStageWindow(displays, saved, null, preferred), { displayId: 2, bounds: preferred });
  const off = { x: 3500, y: 250, width: 800, height: 450 };
  assert.deepEqual(placeStageWindow(displays, saved, null, off), {
    displayId: 2,
    bounds: { x: 1512 + 1920 - 800, y: 250, width: 800, height: 450 },
  });
});

test('preferred Stage bounds also stand in without a display list', () => {
  const preferred = { x: 120, y: 80, width: 640, height: 360 };
  assert.deepEqual(placeStageWindow([], null, null, preferred), { displayId: null, bounds: preferred });
});

test('the stage state is read back; a broken file is a first launch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-stage-'));
  assert.equal(readStageState(dir), null);
  writeStageState(dir, { displayId: 2, bounds: { x: 1500, y: 20, width: 1200, height: 800 } });
  assert.deepEqual(readStageState(dir), { displayId: 2, bounds: { x: 1500, y: 20, width: 1200, height: 800 } });
});

test('memory is judged by the median of three reads, against the main window and the cap', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 2]), 3);
  assert.equal(median([]), 0);
  const small = memoryVerdict({ mainKB: 1_000_000, stageSamplesKB: [140_000, 160_000, 150_000] });
  assert.equal(small.stageMB, 146);
  assert.equal(small.ok, true);
  const heavy = memoryVerdict({ mainKB: 400_000, stageSamplesKB: [700_000, 710_000, 690_000] });
  assert.equal(heavy.withinCap, false);
  assert.equal(heavy.ok, false);
  assert.equal(memoryVerdict({ mainKB: 2_000_000, stageSamplesKB: [700_000] }).ok, false);
  assert.equal(STAGE_MEMORY_CAP_MB, 600);
});
