/** Source patching (plan M2-1): the cycle, the role a source goes to, and the refusal of a locked track. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPatch, patchApplies, patchRoleOf, patchTargetOf, type PatchTrack } from './source-patch.ts';

const tracks: PatchTrack[] = [
  { index: 0, label: 'V1' },
  { index: 1, label: 'V2', locked: true },
  { index: 2, label: 'V3' },
];

test('a patch cycles the role’s tracks and then off', () => {
  assert.equal(nextPatch(tracks, null), 0, 'off goes to the first track');
  assert.equal(nextPatch(tracks, 0), 1);
  assert.equal(nextPatch(tracks, 1), 2);
  assert.equal(nextPatch(tracks, 2), null, 'the last track goes back to off');
  assert.equal(nextPatch(tracks, 9), 0, 'a patch naming a gone track starts the cycle over');
  assert.equal(nextPatch([], 0), null, 'no track of the role, nothing to patch');
});

test('a patch names a track, and a locked one is refused rather than passed over', () => {
  assert.deepEqual(patchTargetOf(tracks, null), { track: null }, 'off leaves the placement’s own rule');
  assert.deepEqual(patchTargetOf(tracks, 2), { track: 2 });
  assert.deepEqual(patchTargetOf(tracks, 1), { error: 'locked' }, 'a locked track is never swapped for another');
  assert.deepEqual(patchTargetOf(tracks, 7), { error: 'not-found' });
});

test('a sound source patches its sound, a picture its picture', () => {
  assert.equal(patchRoleOf('audio'), 'audio');
  assert.equal(patchRoleOf('video'), 'video');
  assert.equal(patchRoleOf('image'), 'video');
  assert.equal(patchRoleOf('mg'), 'video');
  assert.ok(patchApplies('video', 'video'));
  assert.ok(!patchApplies('video', 'audio'));
  assert.ok(patchApplies('audio', 'audio'));
  assert.ok(!patchApplies('audio', 'video'));
});
