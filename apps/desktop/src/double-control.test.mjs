import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOUBLE_CONTROL_MS, doubleControlTimes, spotlightSpans, readWatchLine, pressesWithin, SPOTLIGHT_SCRIPT } from './double-control.mjs';

test('two presses inside the window are one toggle; slower ones are not', () => {
  assert.equal(DOUBLE_CONTROL_MS, 400);
  assert.deepEqual(doubleControlTimes([1000, 1200]), [1200]);
  assert.deepEqual(doubleControlTimes([1000, 1600]), []);
  assert.deepEqual(doubleControlTimes([1200, 1000]), [1200]);
  /* 三下连按：第二下算一次双击，第三下重新起一组 */
  assert.deepEqual(doubleControlTimes([1000, 1150, 1250]), [1150]);
  assert.deepEqual(doubleControlTimes([1000, 1150, 1250, 1400]), [1150, 1400]);
  /* 坏输入不算按键 */
  assert.deepEqual(doubleControlTimes([NaN, -5, 2000, 2100]), [2100]);
});

test('a toggle opens the spotlight, the next closes it, and the end closes what is open', () => {
  assert.deepEqual(spotlightSpans([5000, 9000], 12000), [{ fromMs: 5000, toMs: 9000 }]);
  assert.deepEqual(spotlightSpans([5000], 12000), [{ fromMs: 5000, toMs: 12000 }]);
  assert.deepEqual(spotlightSpans([], 12000), []);
  assert.deepEqual(spotlightSpans([5000, 9000, 10000], 12000), [{ fromMs: 5000, toMs: 9000 }, { fromMs: 10000, toMs: 12000 }]);
  /* 同一毫秒的两次切换不成段 */
  assert.deepEqual(spotlightSpans([5000, 5000], 9000), []);
});

test('only a watched key line counts, and its time is the recording’s own', () => {
  assert.deepEqual(readWatchLine('ctrl 1766000000000'), { key: 'ctrl', atMs: 1766000000000 });
  assert.equal(readWatchLine('watching 1766000000000'), null);
  assert.equal(readWatchLine('ctrl abc'), null);
  assert.equal(readWatchLine(''), null);
  assert.deepEqual(pressesWithin([1000, 1500, 3000], { startedAt: 1200, endedAt: 2000 }), [300]);
});

test('the listener travels as script text, not as a file inside the package', () => {
  /* 安装包把 desktop/src 打进 asar：spawn 出来的 PowerShell 读不了 asar 里的 .ps1 路径，所以脚本文本由模块导出、用 -Command 传 */
  assert.match(SPOTLIGHT_SCRIPT, /GetAsyncKeyState\(0x11\)/);
  assert.match(SPOTLIGHT_SCRIPT, /Write-Output "ctrl /);
  const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
  assert.match(main, /'-Command', SPOTLIGHT_SCRIPT/);
  assert.ok(!main.includes('spotlight-watch.ps1'), 'the package has no loose .ps1 to run');
});
