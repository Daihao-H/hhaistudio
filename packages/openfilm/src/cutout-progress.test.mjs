// @ts-check
/**
 * Where a cutout has got to (src/cutout-progress.mjs): the percentage the Studio polls never goes backwards, and a run
 * that has ended is still answered for a poll that was in flight.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginCutout, cutoutProgress, endCutout, reportCutout } from './cutout-progress.mjs';

test('a run starts at nothing and only moves forward', () => {
  beginCutout('t1');
  const started = cutoutProgress('t1');
  assert.ok(started);
  assert.deepEqual({ phase: started.phase, pct: started.pct }, { phase: 'download', pct: 0 });
  reportCutout('t1', 'analyse', 40);
  reportCutout('t1', 'analyse', 20);
  assert.equal(cutoutProgress('t1')?.pct, 40, 'a late line from an earlier phase does not take it back');
  reportCutout('t1', 'analyse', 140);
  assert.equal(cutoutProgress('t1')?.pct, 100);
  endCutout('t1');
});

test('a task id that is not a string is ignored, not stored under undefined', () => {
  beginCutout(undefined);
  reportCutout(null, 'analyse', 50);
  endCutout(42);
  assert.equal(cutoutProgress('undefined'), null);
  assert.equal(cutoutProgress('null'), null);
});

test('an ended run is still there for a poll already on its way', () => {
  beginCutout('t2');
  reportCutout('t2', 'analyse', 100);
  endCutout('t2');
  assert.equal(cutoutProgress('t2')?.pct, 100);
});
