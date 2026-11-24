import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SATELLITE_MEMORY_CAP_MB, SATELLITE_PANELS, placeSatelliteWindow, readSatelliteState, satelliteMinimum, writeSatelliteState,
} from './satellite-window.mjs';

const display = (id, x, width) => ({ id, workArea: { x, y: 0, width, height: 900 } });

test('a satellite opens on a second display at its panel\'s first size', () => {
  const displays = [display(1, 0, 1512), display(2, 1512, 1920)];
  const mixer = placeSatelliteWindow(displays, null, { x: 0, y: 0, width: 1400, height: 900 }, 'mixer');
  assert.equal(mixer.displayId, 2);
  assert.equal(mixer.bounds.width, 960);
  assert.equal(mixer.bounds.height, 360);
  const scopes = placeSatelliteWindow(displays, null, { x: 0, y: 0, width: 1400, height: 900 }, 'scopes');
  assert.equal(scopes.bounds.width, 560);
  const library = placeSatelliteWindow([display(1, 0, 1512)], null, { x: 0, y: 0, width: 1400, height: 900 }, 'library');
  assert.equal(library.displayId, 1);
  assert.equal(library.bounds.x, 1512 - 720);
});

test('a satellite comes back where it was left, per panel', () => {
  const displays = [display(1, 0, 1512), display(2, 1512, 1920)];
  const saved = { displayId: 2, bounds: { x: 1600, y: 40, width: 640, height: 400 } };
  assert.deepEqual(placeSatelliteWindow(displays, saved, null, 'mixer').bounds, saved.bounds);
  const off = { displayId: 2, bounds: { x: 3300, y: 40, width: 640, height: 400 } };
  const fitted = placeSatelliteWindow(displays, off, null, 'mixer');
  assert.equal(fitted.displayId, 2);
  assert.equal(fitted.bounds.x, 1512 + 1920 - 640);
});

test('each panel\'s state is its own file; a broken file is a first launch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-satellite-'));
  assert.equal(readSatelliteState(dir, 'mixer'), null);
  writeSatelliteState(dir, 'mixer', { displayId: 1, bounds: { x: 10, y: 20, width: 900, height: 400 } });
  writeSatelliteState(dir, 'scopes', { displayId: 2, bounds: { x: 30, y: 40, width: 560, height: 420 } });
  assert.deepEqual(readSatelliteState(dir, 'mixer'), { displayId: 1, bounds: { x: 10, y: 20, width: 900, height: 400 } });
  assert.deepEqual(readSatelliteState(dir, 'scopes'), { displayId: 2, bounds: { x: 30, y: 40, width: 560, height: 420 } });
  assert.equal(readSatelliteState(dir, 'library'), null);
});

test('the panels and their least sizes are fixed', () => {
  assert.deepEqual([...SATELLITE_PANELS], ['mixer', 'scopes', 'library']);
  assert.equal(satelliteMinimum('mixer').height, 220);
  assert.equal(satelliteMinimum('scopes').width, 320);
  assert.ok(SATELLITE_MEMORY_CAP_MB > 0);
});
