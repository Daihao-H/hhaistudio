// @ts-check
/**
 * The Python acceleration deps installed on demand (src/local-python-deps.mjs): what is missing, the mirror order
 * (domestic first), a mirror that fails handing over to the next one, and the offline wheel folder winning when present.
 * pip and the interpreter are injected: nothing here spawns Python or touches the network.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalError } from './local-errors.mjs';
import { PIP_MIRRORS, PY_DEPS, depsState, installDep, wheelsInfo } from './local-python-deps.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-deps-'));

/** A fake run: hands back what a probe prints, or a pip exit code, by what it is asked for. */
function fakeRun({ installed = false, codes = [], lines = [] } = {}) {
  /** @type {string[][]} */
  const calls = [];
  /** @type {(file: string, args: string[], seen: { signal?: AbortSignal, onLine?: (line: string) => void }) => Promise<{ code: number, out: string }>} */
  const run = async (file, args, seen) => {
    calls.push(args);
    if (args[0] === '-c') {
      return { code: 0, out: `HHAI_DEPS ${JSON.stringify({ onnxruntime: installed ? { version: '1.32.0', providers: ['CUDAExecutionProvider', 'CPUExecutionProvider'] } : null })}\n` };
    }
    const code = codes.shift() ?? 0;
    for (const line of lines.splice(0)) seen.onLine?.(line);
    if (code === 0) installed = true;
    return { code, out: '' };
  };
  return { run, calls };
}

test('the mirrors are domestic first and PyPI last', () => {
  assert.equal(PIP_MIRRORS.length, 5);
  assert.equal(PIP_MIRRORS[0].id, 'sjtu');
  assert.equal(PIP_MIRRORS[PIP_MIRRORS.length - 1].id, 'pypi');
  for (const one of PIP_MIRRORS.slice(0, 4)) assert.match(one.label, /国内/);
  assert.equal(PY_DEPS[0].id, 'onnxruntime-gpu');
  assert.match(PY_DEPS[0].spec, /^onnxruntime-gpu==1\.32\.0$/);
});

test('no runtime means no interpreter, and every dep reads as missing', async () => {
  const { run } = fakeRun();
  const seen = await depsState('', run);
  assert.equal(seen.pythonOk, false);
  assert.equal(seen.deps.length, 1);
  assert.equal(seen.deps[0].installed, false);
  assert.deepEqual(seen.mirrors.map((one) => one.id), PIP_MIRRORS.map((one) => one.id));
});

test('an installed dep reports its version and CUDA provider', async () => {
  const { run } = fakeRun({ installed: true });
  const seen = await depsState('C:/ComfyUI/python_embeded/python.exe', run);
  assert.equal(seen.pythonOk, true);
  assert.equal(seen.deps[0].installed, true);
  assert.equal(seen.deps[0].version, '1.32.0');
  assert.ok(seen.deps[0].providers.includes('CUDAExecutionProvider'));
});

test('a first mirror that fails hands over to the next one, and the install lands', async () => {
  const { run, calls } = fakeRun({ codes: [1, 0], lines: ['ERROR: No matching distribution found', 'Successfully installed onnxruntime-gpu-1.32.0'] });
  const made = await installDep({ python: 'python.exe', wheels: join(scratch(), 'none'), run });
  assert.equal(made.job?.state, 'done');
  assert.equal(made.deps[0].installed, true);
  /* 没有离线 wheel 时第一条就是国内第一镜像，失败后换第二条 */
  const pipCalls = calls.filter((args) => args[0] !== '-c');
  assert.equal(pipCalls.length, 2);
  assert.ok(pipCalls[0].includes(PIP_MIRRORS[0].index));
  assert.ok(pipCalls[1].includes(PIP_MIRRORS[1].index));
  assert.ok(pipCalls.every((args) => args.includes('--only-binary=:all:')));
});

test('every mirror failing is one Chinese error that says what to check', async () => {
  const { run } = fakeRun({ codes: [1, 1, 1, 1, 1], lines: ['ERROR: network'] });
  await assert.rejects(() => installDep({ python: 'python.exe', wheels: join(scratch(), 'none'), run }), (e) => {
    assert.ok(e instanceof LocalError);
    assert.equal(e.code, 'deps-failed');
    assert.match(e.message, /没装上/);
    return true;
  });
});

test('without a runtime it refuses before spawning anything', async () => {
  const { run, calls } = fakeRun();
  await assert.rejects(() => installDep({ python: '', run }), (e) => {
    assert.ok(e instanceof LocalError);
    assert.equal(e.code, 'engine-missing');
    return true;
  });
  assert.equal(calls.length, 0);
});

test('an offline wheel folder is tried before any mirror', async () => {
  const dir = scratch();
  writeFileSync(join(dir, 'onnxruntime_gpu-1.32.0-cp312-cp312-win_amd64.whl'), 'x');
  const { run, calls } = fakeRun({ codes: [0] });
  const made = await installDep({ python: 'python.exe', wheels: dir, run });
  const pip = calls.filter((args) => args[0] !== '-c')[0];
  assert.ok(pip.includes('--no-index'));
  assert.ok(pip.includes('--find-links'));
  assert.ok(pip.includes(dir));
  assert.equal(made.job?.attempts, 1 + PIP_MIRRORS.length);
  assert.equal(made.job?.mirror, '随包离线 wheel');
});

test('an offline wheel folder counts the wheels and nothing else', () => {
  const dir = scratch();
  writeFileSync(join(dir, 'onnxruntime_gpu-1.32.0-cp312-cp312-win_amd64.whl'), 'x'.repeat(64));
  writeFileSync(join(dir, 'readme.txt'), 'not a wheel');
  const seen = wheelsInfo(dir);
  assert.equal(seen.dir, dir);
  assert.equal(seen.count, 1);
  assert.equal(seen.bytes, 64);
});
