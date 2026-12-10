/**
 * M5-4 — the preference the preview's budget is allowed by (`previewAutoDegrade`, studio/server/prefs.mjs).
 *
 * A prefs.json from before this setting reads as the default (true), a person's restore is kept as false, and anything
 * that is not a boolean falls back to the default rather than being guessed at.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFS, prefsOf } from './prefs.mjs';

test('automatic preview degradation is on by default', () => {
  assert.equal(DEFAULT_PREFS.previewAutoDegrade, true);
  assert.equal(prefsOf({}).previewAutoDegrade, true);
  assert.equal(prefsOf(null).previewAutoDegrade, true);
});

test('a restore is kept, and a value that is not a boolean falls back to the default', () => {
  assert.equal(prefsOf({ previewAutoDegrade: false }).previewAutoDegrade, false);
  assert.equal(prefsOf({ previewAutoDegrade: true }).previewAutoDegrade, true);
  assert.equal(prefsOf({ previewAutoDegrade: 'no' }).previewAutoDegrade, true);
  assert.equal(prefsOf({ previewAutoDegrade: 0 }).previewAutoDegrade, true);
});

test('the setting survives a full read of the other preferences', () => {
  const read = prefsOf({
    proxies: { on: true, height: 720 },
    perfMode: 'auto',
    perfManual: { lowMemory: true },
    previewAutoDegrade: false,
  });
  assert.equal(read.previewAutoDegrade, false);
  assert.equal(read.perfManual?.lowMemory, true);
});
