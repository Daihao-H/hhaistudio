import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anchorInView, boxOf, NARROW_CLIP, POPOVER_GAP, popoverPlacement, TOOLBAR_GAP, TOOLBAR_SAFE, TOOLBAR_TOP_MARGIN,
  toolbarFolds, toolbarPlacement,
  type AnchorBox,
} from './audio-node-anchor.ts';
import {
  clampSpeed, HEAVY_STEM_MIN_GB, speedConflicts, speedDuration, STEM_TIERS, stemCheck, toolbarAvailability,
} from './audio-node-actions.ts';

const box = (top: number, left: number, width: number, height: number): AnchorBox =>
  boxOf({ top, left, width, height, bottom: top + height, right: left + width });

const VIEW = { width: 1200, height: 800 };
const SIZE = { width: 420, height: 40 };

test('anchor: the toolbar sits above the clip, centred on it, a fixed gap away', () => {
  const p = toolbarPlacement(box(400, 500, 200, 60), VIEW, SIZE);
  assert.equal(p.placement, 'top');
  assert.equal(p.top, 400 - TOOLBAR_GAP - 40);
  assert.equal(p.left, 600 - 210, 'centred on the clip');
  assert.equal(p.arrowX, 210, 'the arrow points at the clip, from the toolbar middle');
});

test('anchor: too close to the top and it flips below the clip', () => {
  const p = toolbarPlacement(box(30, 500, 200, 60), VIEW, SIZE);
  assert.equal(p.placement, 'bottom');
  assert.equal(p.top, 30 + 60 + TOOLBAR_GAP);
  /* exactly enough room above still goes above */
  const enough = TOOLBAR_TOP_MARGIN + SIZE.height + TOOLBAR_GAP;
  assert.equal(toolbarPlacement(box(enough, 500, 200, 60), VIEW, SIZE).placement, 'top');
  assert.equal(toolbarPlacement(box(enough - 1, 500, 200, 60), VIEW, SIZE).placement, 'bottom');
});

test('anchor: at the left edge it is pulled in and loses its arrow', () => {
  const p = toolbarPlacement(box(400, -40, 120, 60), VIEW, SIZE);
  assert.equal(p.left, TOOLBAR_SAFE);
  assert.equal(p.arrowX, null, 'an arrow would point outside the toolbar');
  assert.equal(p.placement, 'top');
});

test('anchor: at the right edge it is pulled in the same way', () => {
  const p = toolbarPlacement(box(400, 1150, 120, 60), VIEW, SIZE);
  assert.equal(p.left, VIEW.width - TOOLBAR_SAFE - SIZE.width);
  assert.equal(p.arrowX, null);
});

test('anchor: a clip too narrow to aim at is not chased — no arrow, and it stays inside the viewport', () => {
  const p = toolbarPlacement(box(400, 600, NARROW_CLIP - 1, 60), VIEW, SIZE);
  assert.equal(p.arrowX, null);
  assert.ok(p.left >= TOOLBAR_SAFE);
  assert.ok(p.left + SIZE.width <= VIEW.width - TOOLBAR_SAFE);
  const wide = toolbarPlacement(box(400, 600, NARROW_CLIP, 60), VIEW, SIZE);
  assert.equal(wide.arrowX, SIZE.width / 2, 'a clip exactly wide enough is aimed at');
});

test('anchor: a toolbar wider than the room it has is fitted into it, not pushed out', () => {
  const narrow = { width: 200, height: 800 };
  const p = toolbarPlacement(box(400, 10, 180, 60), narrow, SIZE);
  assert.equal(p.left, TOOLBAR_SAFE);
  assert.equal(p.arrowX, null, 'a toolbar that had to be shrunk does not claim to point at the clip');
});

test('anchor: the same clip and viewport always give the same place', () => {
  const first = toolbarPlacement(box(300, 200, 150, 50), VIEW, SIZE);
  const second = toolbarPlacement(box(300, 200, 150, 50), VIEW, SIZE);
  assert.deepEqual(first, second);
});

test('anchor: a clip scrolled out of the area it lives in is not shown for', () => {
  const view = box(100, 0, 1200, 400);
  assert.equal(anchorInView(box(200, 100, 150, 50), view), true);
  assert.equal(anchorInView(box(120, 100, 150, 50), view), true, 'any part of it counts');
  assert.equal(anchorInView(box(600, 100, 150, 50), view), false, 'wholly below');
  assert.equal(anchorInView(box(40, 100, 150, 50), view), false, 'wholly above');
  assert.equal(anchorInView(box(200, -400, 150, 50), view), false, 'wholly to the left');
});

test('anchor: the toolbar folds its last buttons away when there is not the room for all of them', () => {
  assert.equal(toolbarFolds(400, 420), true);
  assert.equal(toolbarFolds(420, 420), false);
  assert.equal(toolbarFolds(500, 420), false);
});

const POPOVER = { width: 264, height: 220 };

test('anchor: a popover hangs on the side of the toolbar away from the clip, so the clip stays in sight', () => {
  const bar = { left: 300, top: 400, width: 420, height: 40 };
  /* the toolbar is above the clip, so the popover goes above the toolbar */
  const up = popoverPlacement(bar, 'top', POPOVER, VIEW);
  assert.equal(up.side, 'above');
  assert.equal(up.top, 400 - POPOVER_GAP - POPOVER.height);
  assert.equal(up.left, 300, 'left-aligned with the toolbar');
  /* the toolbar was flipped under the clip, so the popover goes below it */
  const down = popoverPlacement(bar, 'bottom', POPOVER, VIEW);
  assert.equal(down.side, 'below');
  assert.equal(down.top, 400 + 40 + POPOVER_GAP);
});

test('anchor: a popover that would leave the window takes the other side, still inside it', () => {
  /* the toolbar is at the very top, so there is no room above it for the popover */
  const high = popoverPlacement({ left: 300, top: 20, width: 420, height: 40 }, 'top', POPOVER, VIEW);
  assert.equal(high.side, 'below');
  assert.equal(high.top, 20 + 40 + POPOVER_GAP);
  /* the toolbar is at the very bottom, so there is no room below it */
  const low = popoverPlacement({ left: 300, top: VIEW.height - 60, width: 420, height: 40 }, 'bottom', POPOVER, VIEW);
  assert.equal(low.side, 'above');
  assert.ok(low.top >= TOOLBAR_SAFE, 'never past the top of the window');
  assert.ok(low.top + POPOVER.height <= VIEW.height - TOOLBAR_SAFE);
});

test('anchor: a popover is kept inside the sides of the window', () => {
  const atRight = popoverPlacement({ left: VIEW.width - 100, top: 400, width: 420, height: 40 }, 'top', POPOVER, VIEW);
  assert.equal(atRight.left, VIEW.width - TOOLBAR_SAFE - POPOVER.width);
  const atLeft = popoverPlacement({ left: -200, top: 400, width: 420, height: 40 }, 'top', POPOVER, VIEW);
  assert.equal(atLeft.left, TOOLBAR_SAFE);
});

test('anchor: a popover taller than the window is pinned inside it rather than pushed out', () => {
  const tall = { width: 264, height: VIEW.height + 500 };
  const p = popoverPlacement({ left: 300, top: 400, width: 420, height: 40 }, 'top', tall, VIEW);
  assert.equal(p.top, TOOLBAR_SAFE, 'the top of it stays in the window');
});

test('actions: one clip picked — every one of the seven can be done', () => {
  const a = toolbarAvailability({ count: 1, locked: false, missing: false, cachedWave: false });
  for (const [name, one] of Object.entries(a)) {
    assert.equal(one.enabled, true, `${name} is available for a single clip`);
    assert.equal(one.reason, undefined);
  }
});

test('actions: several clips picked — three are refused with the reason, the rest say how they run', () => {
  const a = toolbarAvailability({ count: 3, locked: false, missing: false, cachedWave: false });
  assert.deepEqual(a.trim, { enabled: false, reason: 'multi' });
  assert.deepEqual(a.speed, { enabled: false, reason: 'multi' });
  assert.deepEqual(a.storyboard, { enabled: false, reason: 'multi' });
  assert.deepEqual(a.analyze, { enabled: true, batch: 'serial' });
  assert.deepEqual(a.library, { enabled: true, batch: 'batch' });
  assert.deepEqual(a.export, { enabled: true, batch: 'batch' });
  assert.deepEqual(a.stem, { enabled: true, batch: 'queue' });
});

test('actions: a locked track leaves only export', () => {
  const a = toolbarAvailability({ count: 1, locked: true, missing: false, cachedWave: false });
  assert.equal(a.export.enabled, true);
  for (const name of ['analyze', 'trim', 'speed', 'stem', 'storyboard', 'library'] as const) {
    assert.equal(a[name].enabled, false, `${name} is refused`);
    assert.equal(a[name].reason, 'locked');
  }
});

test('actions: a locked track with several clips still leaves only export', () => {
  const a = toolbarAvailability({ count: 4, locked: true, missing: false, cachedWave: false });
  assert.equal(a.export.enabled, true);
  assert.equal(a.trim.enabled, false);
  assert.equal(a.analyze.enabled, false, 'being locked outranks the multi-selection rules');
});

test('actions: a lost source file leaves analysis off the cached waveform and export', () => {
  const a = toolbarAvailability({ count: 1, locked: false, missing: true, cachedWave: true });
  assert.equal(a.analyze.enabled, true);
  assert.equal(a.export.enabled, true);
  assert.equal(a.stem.enabled, false);
  assert.equal(a.stem.reason, 'missing');

  const noWave = toolbarAvailability({ count: 1, locked: false, missing: true, cachedWave: false });
  assert.equal(noWave.analyze.enabled, false, 'without a cached waveform there is nothing to analyse');
  assert.equal(noWave.export.enabled, true);
});

test('actions: a lost file outranks a locked track, and the lock outranks a multi-selection', () => {
  const a = toolbarAvailability({ count: 2, locked: true, missing: true, cachedWave: true });
  assert.equal(a.analyze.enabled, true);
  assert.equal(a.export.enabled, true);
  assert.equal(a.library.enabled, false);
});

test('actions: what is not built is refused whatever the selection is, with its own reason', () => {
  const one = toolbarAvailability({ count: 1, locked: false, missing: false, cachedWave: false }, ['trim', 'library']);
  assert.deepEqual(one.trim, { enabled: false, reason: 'notWired' });
  assert.deepEqual(one.library, { enabled: false, reason: 'notWired' });
  assert.equal(one.speed.enabled, true, 'the rest are untouched');

  /* it outranks the rules that would otherwise allow it */
  const locked = toolbarAvailability({ count: 1, locked: true, missing: false, cachedWave: false }, ['export']);
  assert.deepEqual(locked.export, { enabled: false, reason: 'notWired' });
  const multi = toolbarAvailability({ count: 3, locked: false, missing: false, cachedWave: false }, ['trim']);
  assert.deepEqual(multi.trim, { enabled: false, reason: 'notWired' }, 'not "multi": the reason is the real one');
});

test('stem: the light and standard tiers run anywhere; the six-way needs the card', () => {
  assert.deepEqual(STEM_TIERS.map((t) => t.id), ['2', '4', '6']);
  assert.equal(STEM_TIERS.find((t) => t.id === '2')?.stems.length, 2);
  assert.equal(STEM_TIERS.find((t) => t.id === '4')?.stems.length, 4);
  assert.equal(STEM_TIERS.find((t) => t.id === '6')?.stems.length, 6);
  assert.equal(stemCheck(STEM_TIERS[0], {}).allowed, true);
  assert.equal(stemCheck(STEM_TIERS[1], {}).allowed, true);
});

test('stem: a six-way separation is refused when the card has less than it needs, with the tier to drop to', () => {
  const six = STEM_TIERS[2];
  const refused = stemCheck(six, { vramChecked: true, vramFreeGb: 8 });
  assert.equal(refused.allowed, false);
  assert.match(String(refused.reason), /11 GB/);
  assert.match(String(refused.reason), /8\.0 GB/);
  assert.equal(refused.suggestTier, '2', 'the lightest tier that will run is offered');

  assert.equal(stemCheck(six, { vramChecked: true, vramFreeGb: HEAVY_STEM_MIN_GB }).allowed, true);
  assert.equal(stemCheck(six, { vramChecked: true, vramFreeGb: 11.9 }).allowed, true);
});

test('stem: a card that cannot be asked about does not get to run the heavy tier blind', () => {
  const six = STEM_TIERS[2];
  const unchecked = stemCheck(six, { vramChecked: false });
  assert.equal(unchecked.allowed, false);
  assert.match(String(unchecked.reason), /没法核对/);
  assert.equal(unchecked.suggestTier, '2');

  const noReading = stemCheck(six, { vramChecked: true });
  assert.equal(noReading.allowed, false, 'checked but with no reading is not a pass');
});

test('speed: both ends of the range are reachable and nothing leaves it', () => {
  assert.equal(clampSpeed(0.1), 0.1);
  assert.equal(clampSpeed(4), 4);
  assert.equal(clampSpeed(0), 0.1);
  assert.equal(clampSpeed(-3), 0.1);
  assert.equal(clampSpeed(99), 4);
  assert.equal(clampSpeed(1.234), 1.25, 'pulled onto the 0.05 step');
  assert.equal(clampSpeed(Number.NaN), 1);
  assert.equal(clampSpeed(0.12), 0.1);
  assert.equal(clampSpeed(3.98), 4);
});

test('speed: a slower speed makes the clip longer and a faster one shorter, by the same sound', () => {
  assert.equal(speedDuration(10, 1), 10);
  assert.equal(speedDuration(10, 2), 5);
  assert.equal(speedDuration(10, 0.5), 20);
  assert.equal(speedDuration(10, 0.1), 100);
  assert.equal(speedDuration(10, 4), 2.5);
  assert.equal(speedDuration(0, 2), 0);
  assert.equal(speedDuration(10, 0), 0, 'a speed of zero is not a speed');
  assert.equal(speedDuration(-1, 2), 0);
});

test('speed: slowing down counts the clips it would run into, speeding up counts none', () => {
  const neighbours = [{ startSec: 10, endSec: 12 }, { startSec: 12, endSec: 15 }, { startSec: 30, endSec: 32 }];
  /* a clip from 5 to 10 slowed to half grows to 20s: it reaches 25, over the two clips from 10 to 15 */
  assert.equal(speedConflicts(5, 10, 0.5, neighbours), 2);
  /* at quarter speed it still only reaches 25: the clip at 30 is out of reach */
  assert.equal(speedConflicts(5, 10, 0.25, neighbours), 2);
  /* at the slowest speed it grows to 50s and reaches 55, so the one at 30 is covered too */
  assert.equal(speedConflicts(5, 10, 0.1, neighbours), 3);
  assert.equal(speedConflicts(5, 10, 1, neighbours), 0);
  assert.equal(speedConflicts(5, 10, 2, neighbours), 0);
  assert.equal(speedConflicts(5, 10, 0, neighbours), 0);
  assert.equal(speedConflicts(10, 5, 0.5, neighbours), 0, 'a clip that ends before it starts covers nothing');
});
