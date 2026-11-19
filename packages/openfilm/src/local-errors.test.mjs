// @ts-check
/**
 * What a failure a person can act on says (src/local-errors.mjs): one line in Chinese, and what to do next. The
 * engine's own words are kept for the log, never for the screen.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalError, asAnswer, explain, lastLines } from './local-errors.mjs';

test('an engine that is not on this computer says so, and what to do about it', () => {
  const err = explain(new Error('audiocpp is not on this computer: put HHAI_AUDIOCPP_DIR where its engine is'));
  assert.equal(err.code, 'engine-missing');
  assert.match(err.message, /^本机/);
  assert.match(err.action, /HHAI_AUDIOCPP_DIR/);
});

test('weights that are not on this computer say where to put them', () => {
  const err = explain(new Error('No ace_step weights on this computer: name their folder with HHAI_SFX_WEIGHTS'));
  assert.equal(err.code, 'weights-missing');
  assert.match(err.message, /权重/);
  assert.match(err.action, /权重目录/);
});

test('a crash, a timeout, a full memory and a real cancel are each their own', () => {
  assert.equal(explain(new Error('崩溃')).code, 'engine-crashed');
  assert.equal(explain(new Error('the run timed out')).code, 'timeout');
  assert.equal(explain(new Error('CUDA out of memory')).code, 'out-of-memory');
  assert.equal(explain(new Error('the operation was aborted')).code, 'cancelled', '一个真的取消信号');
});

test('a bare "stopped" engine line is no longer swallowed as a cancel', () => {
  /* local-run 子进程没吐 JSON 时的兜底文案含 stopped：它是引擎没交代清楚，不是用户停掉了这次生成 */
  const err = explain(new Error('the model stopped: no answer'));
  assert.equal(err.code, 'engine-failed');
  assert.match(err.message, /引擎没有给出/);
  assert.equal(new LocalError('cancelled', '这次生成被停掉了。').code, 'cancelled', '真取消仍由调用方显式构造');
});

test('a missing runtime is said as a missing runtime, not as a crash', () => {
  const err = explain(new Error("ModuleNotFoundError: No module named 'torch'"));
  assert.equal(err.code, 'runtime-missing');
  assert.match(err.action, /Python/);
});

test('a failure a person can act on keeps its own words', () => {
  const one = new LocalError('weights-missing', '本机没有找到这个模型的权重文件。', '填写权重目录');
  assert.equal(explain(one), one, 'it is already said');
  const answer = asAnswer(one);
  assert.deepEqual(answer, { error: '本机没有找到这个模型的权重文件。', code: 'weights-missing', action: '填写权重目录' });
});

test('what the engine said is kept for the log, and only its last lines', () => {
  assert.equal(lastLines('one\ntwo\nthree\nfour'), 'two three four');
  assert.equal(lastLines('one\ntwo', 1), 'two');
  assert.equal(lastLines(''), '');
});

test('a failure nobody knows is said in Chinese too, with the log as the next step', () => {
  const err = explain(new Error('EACCES: permission denied, open /x/y'));
  assert.equal(err.code, 'unknown');
  assert.match(err.message, /这次没有做成/);
  assert.match(err.action, /local-models\.log/);
  assert.match(err.detail, /EACCES/, 'the raw words are for the log');
});
