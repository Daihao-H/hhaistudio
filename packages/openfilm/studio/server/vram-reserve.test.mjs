// 「为其他程序预留显存（目标 2.5 GB）」这一个开关：偏好的默认值/往返、启动参数的优先级与不重复、
// 外部环境变量的覆盖与非法值。真机 A/B（关/开各 4 张、峰值与耗时）记在
// B-followup/2026-12-21-b2/01-vram/ 下，这里只钉住代码里说得清的那部分。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prefsOf, readPrefs, writePrefs } from './prefs.mjs';
import { comfyArguments, vramReserve } from './moss.mjs';

const withEnv = (pairs, run) => {
  const keys = Object.keys(pairs);
  const saved = keys.map((key) => process.env[key]);
  try {
    for (const key of keys) { if (pairs[key] === undefined) delete process.env[key]; else process.env[key] = pairs[key]; }
    return run();
  } finally {
    keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
  }
};
const withHome = (run) => {
  const home = mkdtempSync(join(tmpdir(), 'of-vram-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try { return run(home); } finally { if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was; }
};
const flags = (args) => args.filter((one) => one.startsWith('--'));
const count = (args, flag) => args.filter((one) => one === flag).length;

test('a config without the switch — a new install or an old prefs.json — leaves the engine as it was', () => {
  assert.equal(prefsOf(null).reserveVram, false);
  assert.equal(prefsOf({ weightCacheGB: 14 }).reserveVram, false, 'an old file has no such field');
  assert.equal(prefsOf({ reserveVram: 'yes' }).reserveVram, false, 'only a boolean counts');
  assert.equal(prefsOf({ reserveVram: 1 }).reserveVram, false);
  assert.equal(prefsOf({ reserveVram: true }).reserveVram, true);
});

test('off writes no --reserve-vram at all; on writes exactly one 2.5 GB', () => {
  withEnv({ HHAI_COMFYUI_RESERVE_GB: undefined, HHAI_COMFYUI_HEADROOM_GB: undefined }, () => {
    const off = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'auto', { reserveVram: false });
    assert.equal(count(off, '--reserve-vram'), 0, 'off is the factory command line');
    assert.ok(!off.some((one) => one === '2.5'), 'no stray value');
    const on = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'auto', { reserveVram: true });
    assert.equal(count(on, '--reserve-vram'), 1, 'exactly one flag — a restart must not stack them');
    assert.equal(on[on.indexOf('--reserve-vram') + 1], '2.5');
  });
});

test('a valid environment variable still wins over the switch, and is not added twice', () => {
  withEnv({ HHAI_COMFYUI_RESERVE_GB: '1.25', HHAI_COMFYUI_HEADROOM_GB: undefined }, () => {
    const args = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'auto', { reserveVram: true });
    assert.equal(count(args, '--reserve-vram'), 1);
    assert.equal(args[args.indexOf('--reserve-vram') + 1], '1.25', 'the external value is kept as it was');
    assert.ok(!args.includes('2.5'), 'the switch does not append its own value on top');
  });
});

test('an invalid environment value falls back to the switch instead of being passed through', () => {
  for (const bad of ['abc', '0', '-1', '9', '']) {
    withEnv({ HHAI_COMFYUI_RESERVE_GB: bad, HHAI_COMFYUI_HEADROOM_GB: undefined }, () => {
      const args = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'auto', { reserveVram: true });
      assert.equal(count(args, '--reserve-vram'), 1, `bad value ${JSON.stringify(bad)}`);
      assert.equal(args[args.indexOf('--reserve-vram') + 1], '2.5');
      const plan = vramReserve(true);
      assert.equal(plan.source, 'pref');
      assert.equal(plan.envValid, false);
      assert.equal(plan.envRaw, bad);
    });
  }
});

test('the headroom variable is a different argument and is left alone', () => {
  withEnv({ HHAI_COMFYUI_RESERVE_GB: undefined, HHAI_COMFYUI_HEADROOM_GB: '0.5' }, () => {
    const args = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'auto', { reserveVram: true });
    assert.equal(args[args.indexOf('--reserve-vram') + 1], '2.5');
    assert.equal(args[args.indexOf('--vram-headroom') + 1], '0.5', 'HHAI_COMFYUI_HEADROOM_GB keeps its own flag');
  });
});

test('a CPU launch takes neither flag: there is no card to leave room on', () => {
  withEnv({ HHAI_COMFYUI_RESERVE_GB: undefined, HHAI_COMFYUI_HEADROOM_GB: '0.5' }, () => {
    const args = comfyArguments('D:/comfy', 8188, 'paths.yaml', 'cpu', { reserveVram: true });
    assert.equal(count(args, '--reserve-vram'), 0);
    assert.equal(count(args, '--vram-headroom'), 0);
  });
});

test('the switch survives a save and a reload, and reports where it comes from', () => {
  withHome(() => {
    assert.equal(readPrefs().reserveVram, false, 'a fresh home is off');
    withEnv({ HHAI_COMFYUI_RESERVE_GB: undefined }, () => {
      assert.equal(vramReserve().source, 'off');
      writePrefs({ reserveVram: true });
      assert.equal(readPrefs().reserveVram, true);
      assert.equal(vramReserve().source, 'pref');
      assert.equal(vramReserve().gb, 2.5);
      writePrefs({ reserveVram: false });
      assert.equal(readPrefs().reserveVram, false, 'turning it back off is a plain save, no residue');
      assert.equal(vramReserve().source, 'off');
      assert.equal(vramReserve().gb, null);
      /* 保存时不动别的字段：紧挨着的预算与空闲释放都还在 */
      const written = JSON.parse(readFileSync(join(process.env.OPENFILM_HOME, 'prefs.json'), 'utf8'));
      assert.equal(written.reserveVram, false);
      assert.equal(written.weightCacheGB, 14);
    });
    withEnv({ HHAI_COMFYUI_RESERVE_GB: '2' }, () => {
      assert.equal(vramReserve().source, 'env', 'the variable is still reported as the source');
      assert.equal(vramReserve().gb, 2);
      assert.equal(readPrefs().reserveVram, false, 'the variable does not rewrite the saved switch');
    });
  });
});

test('the command line reads the saved switch when no option is passed', () => {
  withHome(() => withEnv({ HHAI_COMFYUI_RESERVE_GB: undefined, HHAI_COMFYUI_HEADROOM_GB: undefined }, () => {
    assert.equal(count(comfyArguments('D:/comfy', 8188, 'paths.yaml'), '--reserve-vram'), 0);
    writePrefs({ reserveVram: true });
    const args = comfyArguments('D:/comfy', 8188, 'paths.yaml');
    assert.equal(count(args, '--reserve-vram'), 1);
    assert.equal(args[args.indexOf('--reserve-vram') + 1], '2.5');
    assert.ok(flags(args).includes('--disable-auto-launch'), 'the rest of the command line is untouched');
  }));
});
