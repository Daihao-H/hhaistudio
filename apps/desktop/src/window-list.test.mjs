import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listWindows, parseWindowList } from './window-list.mjs';

const LINE = (id, x, y, w, h, title) => `${id}\t${x}\t${y}\t${w}\t${h}\t${title}\n`;

test('the lines Windows prints become the windows the panel offers', () => {
  const text = LINE(131254, 0, 0, 2560, 1440, 'Editor — project.film')
    + LINE(66004, 2560, 0, 2560, 1400, 'Browser')
    + LINE(1, 0, 0, 10, 10, 'A tooltip, too small to record');
  assert.deepEqual(parseWindowList(text), [
    { id: '66004', title: 'Browser', region: { x: 2560, y: 0, w: 2560, h: 1400 } },
    { id: '131254', title: 'Editor — project.film', region: { x: 0, y: 0, w: 2560, h: 1440 } },
  ]);
});

test('a title may hold punctuation and spaces; junk lines are left out', () => {
  const text = '\nnot a window\n'
    + LINE(7, 10, 20, 640, 480, 'C:\\Users\\me — a file')
    + LINE(8, 0, 0, 0, 0, 'zero sized')
    + LINE(-3, 0, 0, 640, 480, 'not a handle')
    + LINE(7, 10, 20, 640, 480, 'the same window twice');
  const windows = parseWindowList(text);
  assert.equal(windows.length, 1);
  assert.deepEqual(windows[0], { id: '7', title: 'C:\\Users\\me — a file', region: { x: 10, y: 20, w: 640, h: 480 } });
  assert.deepEqual(parseWindowList(''), []);
});

test('no windows is an empty list, not a failure', async () => {
  const empty = await listWindows({ run: async () => '', platform: 'win32' });
  assert.deepEqual(empty, { ok: true, windows: [] });
});

test('a list that could not be read says so, and off Windows there is none to read', async () => {
  const failed = await listWindows({ run: async () => null, platform: 'win32' });
  assert.deepEqual(failed, { ok: false, reason: 'windows' });
  const threw = await listWindows({ run: async () => { throw new Error('powerShell missing'); }, platform: 'win32' });
  assert.deepEqual(threw, { ok: false, reason: 'windows' });
  const elsewhere = await listWindows({ run: async () => { throw new Error('must not run'); }, platform: 'darwin' });
  assert.deepEqual(elsewhere, { ok: false, reason: 'platform' });
});
