import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGE_DRIFT_MS, createPlayheadPublisher, driftMs, isStageScope, listenStageWindowState, needsCorrection, playheadAt } from './stage-window.ts';

test('the stage page returns the picture before any editor pane is reached (W2: nothing of the editor is mounted)', () => {
  /* read as text: no DOM is needed to say the early return stands before the panes the editor draws */
  const page = readFileSync(new URL('../components/ProjectView.tsx', import.meta.url), 'utf8');
  const early = page.indexOf('if (stagePage) {');
  const timeline = page.indexOf('data-workspace-timeline style');
  const viewer = page.indexOf('data-viewer-pane=""');
  assert.ok(early > 0, 'the stage early return is in ProjectView');
  assert.ok(early < timeline && early < viewer, 'and before the viewer and timeline panes');
  assert.match(page.slice(early, early + 260), /<StageWindowView/);
  const picture = readFileSync(new URL('../components/StageWindowView.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(picture, /from '@\/components\/(Timeline|Assets|Inspector|library)/);
  assert.doesNotMatch(picture, /data-timeline-scope/);
});

test('only a page asked for the stage scope is the stage window', () => {
  assert.equal(isStageScope('?scope=stage'), true);
  assert.equal(isStageScope('?scope=stage&key=abc'), true);
  assert.equal(isStageScope('?scope=edit'), false);
  assert.equal(isStageScope(''), false);
  assert.equal(isStageScope('?other=stage'), false);
});

test('the line goes on while playing and stays put when paused', () => {
  assert.equal(playheadAt({ t: 3, playing: true, rate: 1 }, 500), 3.5);
  assert.equal(playheadAt({ t: 3, playing: true, rate: 2 }, 500), 4);
  assert.equal(playheadAt({ t: 3, playing: false, rate: 1 }, 500), 3);
});

test('the stage seeks only past 80 ms of drift', () => {
  assert.equal(STAGE_DRIFT_MS, 80);
  assert.equal(Math.round(driftMs(1, 1.079) * 1000), 79);
  assert.equal(needsCorrection(1000, 1079), false);
  assert.equal(needsCorrection(1000, 1081), true);
  assert.equal(needsCorrection(1000, 1000, 0), false);
});

test('a late status answer cannot replace a newer Stage event or update after unsubscribe', async () => {
  let listener: ((state: { open: boolean; projectId: string | null }) => void) | null = null;
  let resolveStatus: ((state: { open: boolean; projectId: string | null }) => void) | null = null;
  const stage = {
    onChange(next: typeof listener) { listener = next; return () => { listener = null; }; },
    status: () => new Promise<{ open: boolean; projectId: string | null }>((resolve) => { resolveStatus = resolve; }),
  };
  const seen: Array<{ open: boolean; projectId: string | null }> = [];
  const stop = listenStageWindowState(stage, (state) => seen.push(state));
  listener?.({ open: true, projectId: 'new' });
  resolveStatus?.({ open: false, projectId: null });
  await Promise.resolve();
  assert.deepEqual(seen, [{ open: true, projectId: 'new' }]);
  stop();
  listener?.({ open: true, projectId: 'ignored' });
  assert.deepEqual(seen, [{ open: true, projectId: 'new' }]);
});

test('the publisher sends now, then on its interval, until stopped', () => {
  const timers = { callbacks: [] as Array<() => void>, setInterval(fn: () => void, ms: number) { this.callbacks.push(fn); assert.equal(ms, 100); return 7; }, clearInterval(handle: unknown) { assert.equal(handle, 7); } };
  const sent: number[] = [];
  let t = 0;
  const publisher = createPlayheadPublisher(() => ({ t: ++t, playing: true, rate: 1 }), (playhead) => sent.push(playhead.t), { timers });
  publisher.now();
  assert.deepEqual(sent, [1]);
  publisher.start();
  publisher.start();
  assert.equal(timers.callbacks.length, 1);
  timers.callbacks[0]();
  assert.deepEqual(sent, [1, 2]);
  publisher.stop();
  assert.deepEqual(sent, [1, 2]);
});
