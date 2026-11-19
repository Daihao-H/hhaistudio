import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAIN_WINDOW, createWindowRegistry, stageWindowId, windowsToCloseOnClose } from './window-registry.mjs';

test('windows are kept by id, one of each kind', () => {
  const windows = createWindowRegistry();
  const main = windows.add({ id: MAIN_WINDOW, kind: 'main', window: {} });
  const stage = windows.add({ id: stageWindowId('launch'), kind: 'stage', window: {} });
  assert.equal(windows.get(MAIN_WINDOW), main);
  assert.equal(windows.ofKind('stage'), stage);
  assert.deepEqual(windows.list().map((entry) => entry.id), [MAIN_WINDOW, stageWindowId('launch')]);
  windows.remove(stage.id);
  assert.equal(windows.ofKind('stage'), null);
});

test('closing the main window closes the stage window and quits; closing the stage window does neither', () => {
  const entries = [
    { id: MAIN_WINDOW, kind: 'main' },
    { id: stageWindowId('launch'), kind: 'stage' },
  ];
  assert.deepEqual(windowsToCloseOnClose(entries, MAIN_WINDOW), { quit: true, close: [stageWindowId('launch')] });
  assert.deepEqual(windowsToCloseOnClose(entries, stageWindowId('launch')), { quit: false, close: [] });
  assert.deepEqual(windowsToCloseOnClose(entries, 'unknown'), { quit: false, close: [] });
});
