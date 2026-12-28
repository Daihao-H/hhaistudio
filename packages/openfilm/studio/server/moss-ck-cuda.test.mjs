import test from 'node:test';
import assert from 'node:assert/strict';
import { MOSS_CK_LAUNCHER_SOURCE, comfyCkLauncherPath, comfySpawnPlan, mossCkCudaEnabled } from './moss.mjs';

test('mossCkCudaEnabled: env 显式 0/1 优先于偏好，未设 env 默认开启', () => {
  assert.equal(mossCkCudaEnabled('0', true), false);
  assert.equal(mossCkCudaEnabled('0', undefined), false);
  assert.equal(mossCkCudaEnabled('1', false), true);
  assert.equal(mossCkCudaEnabled(undefined, false), false);
  assert.equal(mossCkCudaEnabled(undefined, true), true);
});

test('comfySpawnPlan: 开启时走 launcher 且完整保留原 ComfyUI 参数；关闭时原样直启', () => {
  const on = comfySpawnPlan('F:\\comfy', 8188, 'C:\\cfg.yaml', { ckCudaEnv: '1', smartMemory: true, reserveVram: false });
  assert.deepEqual(on.envPatch, { HHAI_MOSS_CK_CUDA: '1' });
  assert.equal(on.args[0], comfyCkLauncherPath());
  assert.equal(on.args[1], 'F:\\comfy\\ComfyUI\\main.py');
  assert.ok(on.args.includes('--extra-model-paths-config'));
  assert.ok(on.args.includes('C:\\cfg.yaml'));
  assert.ok(on.args.includes('8188'));

  const off = comfySpawnPlan('F:\\comfy', 8188, 'C:\\cfg.yaml', { ckCudaEnv: '0', smartMemory: true, reserveVram: false });
  assert.deepEqual(off.envPatch, {});
  assert.equal(off.args[0], 'F:\\comfy\\ComfyUI\\main.py');
  assert.deepEqual(on.args.slice(1), off.args);
});

test('MOSS_CK_LAUNCHER_SOURCE: 顶层绝不 import torch/comfy，且必须等 HTTP 就绪后 enable（防 sys.modules 先入表竞态）', () => {
  const lines = MOSS_CK_LAUNCHER_SOURCE.split('\n');
  const topLevel = lines.filter((l) => l && !l.startsWith(' ') && !l.startsWith('#'));
  for (const l of topLevel) {
    assert.ok(!/^import (torch|comfy|comfy_kitchen)/.test(l), `forbidden top-level import: ${l}`);
  }
  assert.doesNotMatch(MOSS_CK_LAUNCHER_SOURCE, /sys\.modules\.get\("comfy\.quant_ops"\)/, 'must not race quant_ops module-body execution');
  assert.match(MOSS_CK_LAUNCHER_SOURCE, /urllib\.request\.urlopen\(url, timeout=2\)/);
  assert.match(MOSS_CK_LAUNCHER_SOURCE, /ck\.enable_backend\("cuda"\)/);
  assert.match(MOSS_CK_LAUNCHER_SOURCE, /runpy\.run_path\(_main, run_name="__main__"\)/);
});
