import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAIN_COMMAND_DELTA_DB, GAIN_COMMAND_UNIT, gainAfter, inVolumeRange, planLowerGain, shiftCurve, type GainTarget, type LowerGainInput } from './clip-gain-command.ts';
import { actionOf, conflictOf, schemeKeymap } from './keymap.ts';
import { dbToVolume, volumeToDb } from './loudness.ts';

const tone = (over: Partial<GainTarget> = {}): GainTarget => ({ clipId: 'tone', kind: 'music', ...over });
const input = (over: Partial<LowerGainInput> = {}): LowerGainInput => ({
  projectId: 'p1', baseRev: 'rev-a', clipIds: ['tone'], deltaDb: GAIN_COMMAND_DELTA_DB, unit: GAIN_COMMAND_UNIT, source: 'menu', ...over,
});

test('linear gain is 10^(-3/20) on the project\'s thousandth precision: 1.0 → 0.708, −6 dB → −9 dB', () => {
  assert.ok(Math.abs(10 ** (-3 / 20) - 0.707946) < 1e-6);
  assert.equal(dbToVolume(-3), 0.708);
  assert.equal(gainAfter(1, -3), 0.708);
  assert.equal(gainAfter(0.501, -3), 0.355);
  const beforeDb = volumeToDb(0.501);
  const afterDb = volumeToDb(gainAfter(0.501, -3));
  assert.ok(Math.abs(beforeDb - -6) <= 0.05, String(beforeDb));
  assert.ok(Math.abs(afterDb - -9) <= 0.05, String(afterDb));
  assert.equal(inVolumeRange(0), true);
  assert.equal(inVolumeRange(5), true);
  assert.equal(inVolumeRange(5.001), false);
});

test('one clip lowered by 3 dB: one props op on its own volume, one inverse op, snapshot fields recorded', () => {
  const plan = planLowerGain(input(), [tone()], 'rev-a');
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.ops, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volume', value: 0.708 }] }]);
  assert.deepEqual(plan.undoOps, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volume', value: null }] }]);
  assert.equal(plan.changes.length, 1);
  assert.deepEqual(plan.changes[0], {
    clipId: 'tone', prop: 'volume', valueUnit: 'ratio', before: 1, after: 0.708, beforeDb: 0, afterDb: -3,
  });
  assert.equal(plan.unchanged.length, 0);
});

test('an existing −6 dB becomes −9 dB on the same clip; a second command from the result goes to 0.251', () => {
  const first = planLowerGain(input(), [tone({ volume: 0.501 })], 'rev-a');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const value = (first.ops[0] as { edits: { value: number }[] }).edits[0]!.value;
  assert.equal(value, 0.355);
  assert.ok(Math.abs(first.changes[0]!.afterDb - -9) <= 0.05);
  const second = planLowerGain(input(), [tone({ volume: value })], 'rev-a');
  assert.equal(second.ok, true);
  if (!second.ok) return;
  const again = (second.ops[0] as { edits: { value: number }[] }).edits[0]!.value;
  assert.ok(Math.abs(again - 0.251) <= 0.001, String(again));
});

test('a silent clip stays silent and adds no history; a mixed selection only writes the clips that change', () => {
  const onlyMuted = planLowerGain(input({ clipIds: ['muted'] }), [tone({ clipId: 'muted', volume: 0 })], 'rev-a');
  assert.deepEqual(onlyMuted, { ok: false, reason: 'no-change' });
  const mixed = planLowerGain(input({ clipIds: ['muted', 'tone'] }), [tone({ clipId: 'muted', volume: 0 }), tone()], 'rev-a');
  assert.equal(mixed.ok, true);
  if (!mixed.ok) return;
  assert.deepEqual(mixed.ops, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volume', value: 0.708 }] }]);
  assert.deepEqual(mixed.unchanged, [{ clipId: 'muted', reason: 'silent' }]);
});

test('multi-selection moves as a group in one props op, preserving the levels between clips; order is the given stable IDs', () => {
  const plan = planLowerGain(input({ clipIds: ['tone', 'loud'] }), [tone({ clipId: 'loud', volume: 2 }), tone()], 'rev-a');
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.ops.length, 1);
  const edits = (plan.ops[0] as { edits: { clip: string; prop: string; value: number }[] }).edits;
  assert.deepEqual(edits.map((e) => [e.clip, e.prop]), [['tone', 'volume'], ['loud', 'volume']]);
  assert.equal(edits[0]!.value, 0.708);
  assert.equal(edits[1]!.value, 1.413);
  assert.ok(Math.abs(volumeToDb(edits[1]!.value) - volumeToDb(edits[0]!.value) - 6) < 0.1);
});

test('the whole selection is refused when any target is locked, lacks a material gain, or is gone (no partial write)', () => {
  assert.deepEqual(planLowerGain(input({ clipIds: ['tone', 'lock'] }), [tone(), tone({ clipId: 'lock', locked: true })], 'rev-a'),
    { ok: false, reason: 'locked', clipIds: ['lock'] });
  assert.deepEqual(planLowerGain(input({ clipIds: ['tone', 'page'] }), [tone(), tone({ clipId: 'page', kind: 'mg' })], 'rev-a'),
    { ok: false, reason: 'not-editable', clipIds: ['page'] });
  assert.deepEqual(planLowerGain(input({ clipIds: ['tone', 'video'] }), [tone(), { clipId: 'video', kind: 'video' }], 'rev-a'),
    { ok: false, reason: 'not-editable', clipIds: ['video'] });
  assert.deepEqual(planLowerGain(input({ clipIds: ['tone', 'gone'] }), [tone()], 'rev-a'),
    { ok: false, reason: 'missing-clip', clipIds: ['gone'] });
  /* a video with its own sound is editable */
  const video = planLowerGain(input({ clipIds: ['v'] }), [{ clipId: 'v', kind: 'video', ownAudio: true }], 'rev-a');
  assert.equal(video.ok, true);
});

test('no selection, invalid unit/delta and an old or missing baseline revision are refused before any write', () => {
  assert.deepEqual(planLowerGain(input({ clipIds: [] }), [], 'rev-a'), { ok: false, reason: 'no-selection' });
  assert.deepEqual(planLowerGain(input({ deltaDb: 0 }), [tone()], 'rev-a'), { ok: false, reason: 'invalid-input' });
  assert.deepEqual(planLowerGain({ ...input(), unit: 'linear' as 'dB' }, [tone()], 'rev-a'), { ok: false, reason: 'invalid-input' });
  assert.deepEqual(planLowerGain(input({ baseRev: 'rev-old' }), [tone()], 'rev-new'), { ok: false, reason: 'stale-revision' });
  assert.deepEqual(planLowerGain(input({ baseRev: null }), [tone()], 'rev-a'), { ok: false, reason: 'stale-revision' });
});

test('a clip with a volume curve asks first; shifting moves every point −3 dB, adjusting the base leaves the curve alone', () => {
  const curve = [{ at: 0, gainDb: -6 }, { at: 1, gainDb: 0, interp: 'hold' as const }, { at: 2, gainDb: 6 }];
  const ask = planLowerGain(input(), [tone({ volumeCurve: curve })], 'rev-a');
  assert.deepEqual(ask, { ok: false, reason: 'curve-choice', clipIds: ['tone'] });

  const shifted = planLowerGain(input({ curveMode: 'shift' }), [tone({ volume: 1, volumeCurve: curve })], 'rev-a');
  assert.equal(shifted.ok, true);
  if (!shifted.ok) return;
  assert.deepEqual(shifted.ops, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volumeCurve', value: [{ at: 0, gainDb: -9 }, { at: 1, gainDb: -3, interp: 'hold' }, { at: 2, gainDb: 3 }] }] }]);
  assert.equal(shifted.changes[0]!.prop, 'volumeCurve');
  assert.equal(shifted.changes[0]!.valueUnit, 'dB');
  assert.equal((shifted.changes[0]!.before as { at: number }[])[0]!.at, 0, 'the original curve is recorded, never dropped');

  const base = planLowerGain(input({ curveMode: 'base' }), [tone({ volume: 1, volumeCurve: curve })], 'rev-a');
  assert.equal(base.ok, true);
  if (!base.ok) return;
  assert.deepEqual(base.ops, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volume', value: 0.708 }] }]);
  assert.ok(!JSON.stringify(base.ops).includes('volumeCurve'), 'the original curve is not touched or dropped');
  assert.deepEqual(base.undoOps, [{ op: 'props', edits: [{ clip: 'tone', prop: 'volume', value: 1 }] }]);
});

test('curve points are clamped to −60…+12 dB on 0.1 dB steps; a curve already at the floor is no change', () => {
  const curve = [{ at: 0, gainDb: -59 }, { at: 1, gainDb: 11 }];
  assert.deepEqual(shiftCurve(curve, -3), [{ at: 0, gainDb: -60 }, { at: 1, gainDb: 8 }]);
  const floor = [{ at: 0, gainDb: -60 }, { at: 1, gainDb: -60 }];
  assert.deepEqual(planLowerGain(input({ curveMode: 'shift' }), [tone({ volumeCurve: floor })], 'rev-a'), { ok: false, reason: 'no-change' });
});

test('the three entries share one plan: same project, IDs, baseline and delta give identical ops and field order', () => {
  const targets = [tone(), tone({ clipId: 'loud', volume: 2 })];
  const plans = (['menu', 'shortcut', 'palette'] as const).map((source) =>
    planLowerGain(input({ source, clipIds: ['tone', 'loud'] }), targets, 'rev-a'));
  assert.equal(plans.every((plan) => plan.ok), true);
  const [first, ...rest] = plans;
  for (const plan of rest) assert.deepEqual(plan, first);
});

test('the shortcut is bound without conflicts in all three schemes and on both platforms', () => {
  for (const isMac of [false, true]) {
    for (const scheme of ['openfilm', 'premiere', 'fcp'] as const) {
      const map = schemeKeymap(scheme, isMac);
      assert.equal(conflictOf(map, 'clip-gain-down-3db', 'mod+shift+ArrowDown', isMac), null, `${scheme}/${isMac}`);
      assert.equal(conflictOf(map, 'command-palette', 'mod+shift+p', isMac), null, `${scheme}/${isMac}`);
      const press = { key: 'ArrowDown', ctrlKey: !isMac, metaKey: isMac, altKey: false, shiftKey: true };
      assert.equal(actionOf(press, map, isMac), 'clip-gain-down-3db');
    }
  }
});
