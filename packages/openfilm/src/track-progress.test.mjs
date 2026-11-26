import assert from 'node:assert/strict';
import test from 'node:test';
import { beginTrack, endTrack, reportTrack, trackProgress } from './track-progress.mjs';
import { cutoutProgress, reportCutout } from './cutout-progress.mjs';

test('tracking progress starts at analysis and never goes backwards', () => {
  const id = `progress-${Date.now()}-${Math.random()}`;
  assert.equal(trackProgress(id), null);
  beginTrack(id);
  assert.deepEqual(trackProgress(id), { phase: 'analyse', pct: 0, at: trackProgress(id).at });
  reportTrack(id, 35);
  reportTrack(id, 12);
  reportTrack(id, 140);
  assert.equal(trackProgress(id).pct, 100);
  assert.equal(trackProgress(id).phase, 'analyse');
  endTrack(id);
  assert.equal(trackProgress(id).pct, 100);
});

test('an unnamed run has no progress entry', () => {
  beginTrack('');
  reportTrack(null, 50);
  endTrack(undefined);
  assert.equal(trackProgress(''), null);
});

test('tracking and cutout use the same task progress channel', () => {
  const id = `shared-progress-${Date.now()}-${Math.random()}`;
  beginTrack(id);
  assert.equal(cutoutProgress(id)?.phase, 'analyse');
  reportCutout(id, 'analyse', 70);
  assert.equal(trackProgress(id)?.pct, 70);
  endTrack(id);
});
