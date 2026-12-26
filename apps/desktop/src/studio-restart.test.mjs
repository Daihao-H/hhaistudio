import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESTART_MAX_MS, createStopController, restartDelay } from './studio-restart.mjs';
import { EventEmitter } from 'node:events';

test('a Studio that stops soon after each start is started again later each time, up to a minute; one that ran a while, at once', () => {
  const waits = [];
  let last = 0;
  for (let i = 0; i < 10; i += 1) { last = restartDelay(last, 2000); waits.push(last); }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 60000]);
  assert.equal(restartDelay(RESTART_MAX_MS, 5 * 60_000), 1000, 'ran five minutes: started again at once');
});

class FakeChild extends EventEmitter {
  constructor(pid = 4242) { super(); this.pid = pid; this.messages = []; }
  postMessage(msg) { this.messages.push(msg); }
  kill() { this.killed = true; }
}

test('stop(true) restarts (quitting stays false so onExit runs), stop(false) quits for good; repeat calls share one stop', async () => {
  const child = new FakeChild();
  const controller = createStopController({ child, killTree: () => {}, quitWaitMs: 1000 });
  const p1 = controller.stop(true);
  const p2 = controller.stop(true);
  assert.equal(p1, p2);
  assert.equal(controller.isQuitting(), false, 'restart must let onExit start Studio again');
  child.emit('exit', 0);
  await p1;
  assert.deepEqual(child.messages, [{ type: 'quit', keepEngines: true }], 'only one graceful quit message sent; restart keeps engines alive (changed from bare quit that killed sidecars)');

  const child2 = new FakeChild();
  const ctrl2 = createStopController({ child: child2, killTree: () => {}, quitWaitMs: 1000 });
  const stopping = ctrl2.stop(true);
  const quitting = ctrl2.stop(false);
  assert.equal(ctrl2.isQuitting(), true, 'app quit during an in-flight restart cancels the restart');
  child2.emit('exit', 0);
  await Promise.all([stopping, quitting]);
});

test('a Studio that ignores quit is killed by its process tree after the grace period', async () => {
  const child = new FakeChild(777);
  let killedPid = null;
  const controller = createStopController({
    child,
    quitWaitMs: 20,
    killTree: (proc) => { killedPid = proc.pid; },
  });
  await controller.stop(true);
  assert.equal(killedPid, 777);
});
