/**
 * 「机器现在忙不忙」（src/task-progress.mjs 的 activeTasks）：给预览降级用，所以结束的任务不许算忙 ——
 * 它们在 `running` 里还要留 60 秒，让界面把进度条收尾。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { activeTasks, beginTask, endTask, reportTask, taskProgress } = await import('./task-progress.mjs');

test('nothing begun: nothing active', () => {
  assert.deepEqual(activeTasks(), []);
});

test('a task that is running is active, with its progress', () => {
  beginTask('t-music', 'analyse');
  reportTask('t-music', 'analyse', 37);
  const active = activeTasks();
  assert.equal(active.length, 1);
  assert.equal(active[0].taskId, 't-music');
  assert.equal(active[0].pct, 37);
  /* 结束之后进度还读得到（留 60 秒给界面收尾），但不再算忙 */
  endTask('t-music');
  assert.equal(taskProgress('t-music')?.pct, 37, 'the progress is kept for the panel');
  assert.deepEqual(activeTasks(), [], 'a finished task is not busy');
});

test('the same id begun again is busy again', () => {
  beginTask('t-sfx');
  assert.equal(activeTasks().some((one) => one.taskId === 't-sfx'), true);
  endTask('t-sfx');
  beginTask('t-sfx');
  assert.equal(activeTasks().some((one) => one.taskId === 't-sfx'), true, 'a retry of the same id counts');
  endTask('t-sfx');
});

test('an empty or too long id is ignored, as everywhere else', () => {
  beginTask('');
  beginTask('x'.repeat(201));
  assert.deepEqual(activeTasks(), []);
});
