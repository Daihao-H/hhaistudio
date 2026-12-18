/**
 * P0-02 boundary checks (T04/T05/T06) that were not pinned by clip-fade.test.ts:
 * the frame grid across the project rates, the ten-second cap at 30 fps without an off-by-one frame,
 * a short clip beside an older nine-second fade, locked peers in a linked fade group, and a no-op edit.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultFadeEdits, fadeEdits, fadeFromPointer } from './clip-fade.ts';
import { frameAt, frameMs, snapToFrame } from './timecode.ts';

const clip = (id: string, startMs: number, endMs: number, fade = [0, 0] as [number, number]) => ({ id, startMs, endMs, fade });

test('T04: a 10 s clip dragged to 92% keeps 9.2 s, a longer one caps at 10 s; a 3 s clip cannot pass its opposite fade; an older 9 s fade stays', () => {
  const ten = clip('a', 0, 10_000);
  assert.equal(fadeFromPointer('in', 9_200, ten, 0, frameMs(1, 30)), 9_200, '10 s dragged to 92% is 9.2 s, under the cap');
  assert.equal(fadeFromPointer('in', 20_000, ten, 0, frameMs(1, 30)), 10_000, 'and no further than the clip itself');
  const short = clip('b', 0, 3_000);
  assert.equal(fadeFromPointer('in', 6_000, short, 1_800, 40), 1_200, '3 s clip stops where the 1.8 s out fade begins');
  const long = clip('a', 1_000, 31_000, [0, 9_000]);
  assert.equal(fadeFromPointer('in', 25_000, long, 9_000, 1000 / 30), 10_000, 'a new in fade stops at 10 s');
  assert.deepEqual(fadeEdits('in', 23_000, long)[0].value, [10, 9], 'the older 9 s out fade is not shortened silently');
});

test('T05: fades land on the frame grid at 23.976, 25, 29.97, 30 and 60 fps; 30 fps reaches exactly 10 s', () => {
  for (const fps of [23.976, 25, 29.97, 30, 60]) {
    const frame = frameMs(1, fps);
    const long = clip('a', 1_000, 13_000);
    /* a drag 17.4 frames in lands on frame 17, never between frames */
    const dragged = fadeFromPointer('in', 1_000 + 17.4 * frame, long, 0, frame);
    assert.ok(Math.abs(dragged / frame - Math.round(dragged / frame)) < 1e-4, `${fps}: drag stays on the frame grid (${dragged})`);
    assert.ok(Math.abs(dragged - frameMs(17, fps)) <= 0.0015, `${fps}: drag lands on frame 17 (${dragged} vs ${frameMs(17, fps)})`);
    /* dragging far past 10 s never passes the cap and stays on the grid */
    const capped = fadeFromPointer('in', 1_000 + 60_000, clip('b', 1_000, 31_000), 0, frame);
    assert.ok(capped <= 10_000 + 1e-3, `${fps}: never above 10 s (${capped})`);
    assert.ok(capped > 9_900, `${fps}: reaches the cap area (${capped})`);
    assert.ok(Math.abs(capped / frame - Math.round(capped / frame)) < 1e-4, `${fps}: cap stays on the grid (${capped})`);
    /* the inspector's typed value uses the same grid: snapping is stable and the timeline drag agrees */
    const typed = snapToFrame(1_500, fps);
    assert.ok(Math.abs(typed - frameMs(frameAt(1_500, fps), fps)) < 1e-6, `${fps}: inspector snap equals the frame grid`);
    const typedFadeMs = snapToFrame(700, fps);
    const draggedTo = fadeFromPointer('in', 1_000 + typedFadeMs, long, 0, frame);
    assert.ok(Math.abs(draggedTo - typedFadeMs) <= 0.0015, `${fps}: typed and dragged fade agree (${draggedTo} vs ${typedFadeMs})`);
  }
  const at30 = frameMs(1, 30);
  assert.equal(fadeFromPointer('in', 1_000 + 10_000, clip('c', 1_000, 31_000), 0, at30), 10_000, '30 fps reaches exactly 10 s');
  assert.deepEqual(fadeEdits('in', 10_000, clip('d', 0, 30_000))[0].value, [10, 0], 'a typed 10 s is kept without losing a frame');
});

test('T06: a locked peer is left out of a linked fade group; an unchanged drag writes no edit', () => {
  const a = clip('a', 0, 8_000);
  const lockedPeer = { ...clip('b', 0, 8_000), locked: true };
  const openPeer = clip('c', 0, 8_000);
  const edits = fadeEdits('in', 500, a, [lockedPeer, openPeer]);
  assert.deepEqual(edits.filter((e) => e.clip === 'b'), [], 'no edit on the locked track');
  assert.ok(edits.some((e) => e.clip === 'a' && e.prop === 'fade' && e.value?.[0] === 0.5));
  assert.ok(edits.some((e) => e.clip === 'c' && e.prop === 'fade' && e.value?.[0] === 0.5));
  assert.deepEqual(fadeEdits('in', 0, a, [a]), [], 'no empty edit when the fade is already 0');
  assert.deepEqual(defaultFadeEdits([{ ...clip('l', 0, 8_000), locked: true }], 500), [], 'shift-cmd-D skips a locked track');
  const stable = clip('s', 0, 4_000, [500, 500]);
  assert.deepEqual(fadeEdits('in', 500, stable), [], 'dragging to the same value adds no undo step');
});
