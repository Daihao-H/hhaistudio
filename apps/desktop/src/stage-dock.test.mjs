import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beginStageDock, canDockStage, draggedStageBounds, finishStageDock, moveStageDock, setStageDockTarget, stageDockHit, stageDockTarget } from './stage-dock.mjs';

const target = { x: 100, y: 80, width: 640, height: 360 };

test('the stage docks when its drag pointer enters the original viewer, including the edge snap area', () => {
  assert.equal(stageDockHit({ x: 620, y: 200 }, target), true);
  assert.equal(stageDockHit({ x: 93, y: 200 }, target), true);
  assert.equal(stageDockHit({ x: 620, y: 441 }, target), true);
  assert.equal(stageDockHit({ x: 620, y: 450 }, target), false);
  assert.equal(stageDockHit({ x: 90, y: 200 }, target), false);
});

test('the Viewer target follows the main window content origin and is clipped to it', () => {
  assert.deepEqual(stageDockTarget({ x: -1200, y: 100, width: 1000, height: 700 }, { x: 20, y: 80, width: 600, height: 400 }), {
    x: -1180, y: 180, width: 600, height: 400,
  });
  assert.deepEqual(stageDockTarget({ x: 0, y: 0, width: 800, height: 600 }, { x: -50, y: 550, width: 200, height: 100 }), {
    x: 0, y: 550, width: 150, height: 50,
  });
  assert.equal(stageDockTarget({ x: 0, y: 0, width: 800, height: 600 }, { x: Number.NaN, y: 10, width: 100, height: 100 }), null);
});

test('a stage from another project never docks over this project viewer', () => {
  assert.equal(canDockStage('project-a', 'project-b', { x: 200, y: 200 }, target), false);
  assert.equal(canDockStage('project-a', 'project-a', { x: 200, y: 200 }, target), true);
  assert.equal(canDockStage('project-a', 'project-a', { x: 900, y: 200 }, target), false);
});

test('moving the native stage follows screen coordinates and keeps the pointer offset and window size', () => {
  const start = { x: 1500, y: 20, width: 960, height: 540 };
  assert.deepEqual(draggedStageBounds(start, { x: 1540, y: 50 }, { x: 420, y: 260 }), {
    x: 380, y: 230, width: 960, height: 540,
  });
  assert.deepEqual(start, { x: 1500, y: 20, width: 960, height: 540 });
});

test('invalid drag coordinates leave the window in place', () => {
  const start = { x: 1500, y: 20, width: 960, height: 540 };
  assert.deepEqual(draggedStageBounds(start, { x: 1540, y: 50 }, { x: Number.NaN, y: 260 }), start);
});

test('a dock session tracks the moved window and only accepts the matching project target', () => {
  let session = beginStageDock('project-a', { x: 1500, y: 20, width: 960, height: 540 }, { x: 1540, y: 50 });
  session = setStageDockTarget(session, 'project-b', target);
  session = moveStageDock(session, { x: 420, y: 260 }, 'project-a');
  assert.equal(session.over, false);
  session = setStageDockTarget(session, 'project-a', target);
  session = moveStageDock(session, { x: 420, y: 260 }, 'project-a');
  assert.deepEqual(session.bounds, { x: 380, y: 230, width: 960, height: 540 });
  assert.equal(session.over, true);
  assert.deepEqual(finishStageDock(session, { x: 420, y: 260 }, false, 'project-a'), {
    dock: true,
    state: { ...session, active: false, over: false, pointerStart: null, target: null },
  });
});

test('a stale viewer target cannot dock while another project is active', () => {
  let session = beginStageDock('project-a', { x: 1500, y: 20, width: 960, height: 540 }, { x: 1540, y: 50 });
  session = setStageDockTarget(session, 'project-a', target);
  session = moveStageDock(session, { x: 420, y: 260 }, 'project-b');
  assert.equal(session.over, false);
  assert.equal(finishStageDock(session, { x: 420, y: 260 }, false, 'project-b').dock, false);
  assert.equal(finishStageDock(session, { x: 420, y: 260 }, false, null).dock, false);
  session = moveStageDock(session, { x: 420, y: 260 }, 'project-a');
  assert.equal(session.over, true);
  assert.equal(finishStageDock(session, { x: 420, y: 260 }, false, 'project-a').dock, true);
});

test('docking requires an explicit active project identity', () => {
  let session = beginStageDock('project-a', { x: 1500, y: 20, width: 960, height: 540 }, { x: 1540, y: 50 });
  session = setStageDockTarget(session, 'project-a', target);
  assert.equal(moveStageDock(session, { x: 420, y: 260 }).over, false);
  assert.equal(finishStageDock(session, { x: 420, y: 260 }).dock, false);
});

test('cancelling or leaving the target ends docking without closing the stage', () => {
  let session = beginStageDock('project-a', { x: 1500, y: 20, width: 960, height: 540 }, { x: 1540, y: 50 });
  session = setStageDockTarget(session, 'project-a', target);
  session = moveStageDock(session, { x: 420, y: 260 }, 'project-a');
  const cancelled = finishStageDock(session, { x: 420, y: 260 }, true, 'project-a');
  assert.equal(cancelled.dock, false);
  assert.deepEqual(cancelled.state.bounds, session.originBounds, 'Escape restores the window instead of leaving a partial drag');
  const missed = finishStageDock(session, { x: 900, y: 260 }, false, 'project-a');
  assert.equal(missed.dock, false);
  assert.deepEqual(missed.state.bounds, session.bounds, 'dropping outside the Viewer keeps the new position');
});
