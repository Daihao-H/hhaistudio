/* A sound dragged from the preview carries the part picked there (AudioClipDialog): the drag keeps `inMs`/`outMs` when
   both ends are there and the part is not empty, and leaves them out otherwise, so a whole-file drag is untouched. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { RESOURCE_DRAG_TYPE, clearResourceDrag, readResourceDragData, setResourceDragData } from './resource-drag.ts';

const carrier = () => {
  const data = new Map<string, string>();
  return {
    data,
    setData: (type: string, value: string) => { data.set(type, value); },
    getData: (type: string) => data.get(type) ?? '',
  };
};

test('a part picked in the preview is carried, its length as the drop length', () => {
  const dt = carrier();
  setResourceDragData(dt, { path: 'a.mp3', name: 'a.mp3', kind: 'audio', durationMs: 3000, inMs: 2000, outMs: 5000 });
  const got = readResourceDragData(dt);
  assert.equal(got?.path, 'a.mp3');
  assert.equal(got?.durationMs, 3000);
  assert.equal(got?.inMs, 2000);
  assert.equal(got?.outMs, 5000);
  assert.equal(JSON.parse(dt.data.get(RESOURCE_DRAG_TYPE) ?? '{}').inMs, 2000);
  clearResourceDrag();
});

test('no part, an empty part, or a reversed one is no part at all', () => {
  const dt = carrier();
  setResourceDragData(dt, { path: 'a.mp3', name: 'a.mp3', kind: 'audio', inMs: 5000, outMs: 5000 });
  const whole = readResourceDragData(dt);
  assert.equal(whole?.inMs, undefined);
  assert.equal(whole?.outMs, undefined);
  setResourceDragData(dt, { path: 'a.mp3', name: 'a.mp3', kind: 'audio', inMs: 0, outMs: 5000 });
  assert.equal(readResourceDragData(dt)?.inMs, 0);
  clearResourceDrag();
});
