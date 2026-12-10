/**
 * M5-4 — the preview's performance budget, and the one degradation path it offers.
 *
 * Pinned here: the trigger is only what the profile already decides (`lowMemory`, or `vramMode` low/off — no new
 * numbers); a tight budget degrades the proxies to 540p and the preview to half resolution; every effect stays (the
 * plan never says to skip one); a person's restore (`previewAutoDegrade: false`) wins; exports are untouched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEGRADE_PREVIEW_RESOLUTION, DEGRADE_PROXIES_HEIGHT, overBudgetOf, previewBudgetOf, previewPlanOf, proxyHeightFor,
} from './preview-budget.mjs';

test('the budget is tight when the profile already says to save memory, and only then', () => {
  assert.equal(overBudgetOf({ lowMemory: true, vramMode: 'balanced' }), true, 'low-memory mode');
  assert.equal(overBudgetOf({ lowMemory: false, vramMode: 'low' }), true, 'VRAM mode low');
  assert.equal(overBudgetOf({ lowMemory: false, vramMode: 'off' }), true, 'VRAM mode off');
  assert.equal(overBudgetOf({ lowMemory: false, vramMode: 'balanced' }), false);
  assert.equal(overBudgetOf({ lowMemory: false, vramMode: 'high' }), false);
  assert.equal(overBudgetOf(null), false, 'no profile: nothing to judge from');
});

test('a tight budget degrades to the 540p proxies and half the preview resolution, and keeps every effect', () => {
  const plan = previewPlanOf({ lowMemory: true, vramMode: 'balanced' }, { previewAutoDegrade: true });
  assert.equal(plan.overBudget, true);
  assert.equal(plan.auto, true);
  assert.equal(plan.degraded, true);
  assert.deepEqual(plan.plan, { proxiesHeight: DEGRADE_PROXIES_HEIGHT, previewResolution: DEGRADE_PREVIEW_RESOLUTION });
  assert.equal(plan.plan.proxiesHeight, 540);
  assert.equal(plan.plan.previewResolution, 0.5);
  assert.equal(plan.reasons.length, 1);
  assert.equal(plan.reasons[0].key, 'preview.auto-degrade');
  assert.match(plan.reasons[0].text, /效果全部保留/, 'the reason says effects are kept');
  assert.match(plan.reasons[0].text, /全分辨率/, 'and that exports stay at full resolution');
  assert.doesNotMatch(plan.reasons[0].text, /跳过|禁用效果/, 'nothing is skipped');
});

test('a budget that is not tight changes nothing, and says nothing', () => {
  const plan = previewPlanOf({ lowMemory: false, vramMode: 'high' }, {});
  assert.equal(plan.overBudget, false);
  assert.equal(plan.degraded, false);
  assert.equal(plan.plan, null);
  assert.deepEqual(plan.reasons, []);
});

test('a person who restored the original settings is left alone, however tight the budget is', () => {
  const plan = previewPlanOf({ lowMemory: true, vramMode: 'low' }, { previewAutoDegrade: false });
  assert.equal(plan.overBudget, true);
  assert.equal(plan.auto, false);
  assert.equal(plan.degraded, false);
  assert.equal(plan.plan, null);
  assert.equal(plan.reasons[0].key, 'preview.user-restored');
});

test('no preference at all means automatic degradation (the old prefs.json reads as the default)', () => {
  const plan = previewPlanOf({ lowMemory: true, vramMode: 'balanced' }, {});
  assert.equal(plan.auto, true);
  assert.equal(plan.degraded, true);
});

test('the report records the hardware totals as they are, without turning them into thresholds', () => {
  const budget = previewBudgetOf(
    { gpu: { totalVramGb: 12 }, ram: { totalMb: 65346 } },
    { lowMemory: false, vramMode: 'balanced' },
    { previewAutoDegrade: true },
  );
  assert.deepEqual(budget.budget, { vramGb: 12, ramMb: 65346 });
  assert.equal(budget.overBudget, false);
  assert.equal(budget.plan, null, 'plenty of memory: the preview keeps the settings');
  const unknown = previewBudgetOf({}, { lowMemory: true, vramMode: 'low' }, {});
  assert.deepEqual(unknown.budget, { vramGb: null, ramMb: null }, 'unreadable hardware is recorded as unknown, not guessed');
});

test('the proxy height is the degraded one when there is a plan, else the setting', () => {
  assert.equal(proxyHeightFor({ height: 720 }, { plan: { proxiesHeight: 540 } }), 540);
  assert.equal(proxyHeightFor({ height: 1080 }, null), 1080);
  assert.equal(proxyHeightFor({}, null), 720, 'no setting and no plan: the default');
});
