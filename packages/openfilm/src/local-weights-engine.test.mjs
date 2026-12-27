// @ts-check
/**
 * 音效/音乐引擎（audio.cpp）选哪一份 —— 2026-12-27 换机踩过的那个坑的单测。
 *
 * 背景：安装包里只随了 CPU/Vulkan 版 `audiocpp_cli.exe`，CUDA 版靠「按需 CUDA 包」另下。新电脑只做
 * 「装包 + 扫模型库」两步时没有按需包，老顺序会先用包里的 Vulkan —— 有 N 卡却退到 Vulkan，音乐/音效慢一截。
 * 现在：库根 `runtime\audiocpp` 里带 `ggml-cuda.dll` 时，它排在包内引擎之前。
 *
 * 全部在临时目录里造，不碰这台机器真实的 F:\HMXK。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'hhai-engine-home-'));
process.env.OPENFILM_HOME = home;

const { engine, engineCandidates } = await import('./local-weights.mjs');

/** 造一个引擎目录：有 `audiocpp_cli.exe`，`cuda` 为真时再放一个 `ggml-cuda.dll`。 @param {string} dir @param {boolean} cuda */
function engineAt(dir, cuda) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'audiocpp_cli.exe'), 'exe');
  if (cuda) writeFileSync(join(dir, 'ggml-cuda.dll'), 'dll');
  return dir;
}

/** 把这个 home 的 prefs 写成「模型库根在 root」。 @param {string} root */
function prefsModelRoot(root) {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ modelRoot: root }));
}

/** 让 `process.resourcesPath` 指向一个造出来的安装包资源目录（里面只有 Vulkan 版引擎）。 @param {string} pkg */
function pointResourcesAt(pkg) {
  Object.defineProperty(process, 'resourcesPath', { value: pkg, configurable: true });
}

/** 引擎候选顺序里某个目录的位置；找不到就是 -1。 @param {string} dir */
const at = (dir) => engineCandidates().findIndex((one) => one.dir.toLowerCase() === resolve(dir).toLowerCase());

test('库根里的 CUDA 引擎排在安装包自带的 Vulkan 引擎之前', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-engine-'));
  const lib = join(outer, 'HMXK');
  const pkg = join(outer, 'pkg');
  const libEngine = engineAt(join(lib, 'runtime', 'audiocpp'), true);
  const pkgEngine = engineAt(join(pkg, 'runtime', 'audiocpp'), false);
  prefsModelRoot(lib);
  pointResourcesAt(pkg);
  delete process.env.HHAI_AUDIOCPP_DIR;
  try {
    assert.ok(at(libEngine) >= 0, '库内引擎在候选里');
    assert.ok(at(pkgEngine) >= 0, '包内引擎也在候选里');
    assert.ok(at(libEngine) < at(pkgEngine), '带 ggml-cuda.dll 的库内引擎要排在前面');
    const found = engine();
    assert.equal(found?.dir.toLowerCase(), resolve(libEngine).toLowerCase(), 'engine() 选的是库内那份');
    assert.equal(found?.backend, 'cuda');
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test('库里那份没有 CUDA 时，仍旧先用安装包自带的引擎（老顺序不变）', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-engine-'));
  const lib = join(outer, 'HMXK');
  const pkg = join(outer, 'pkg');
  engineAt(join(lib, 'runtime', 'audiocpp'), false);
  const pkgEngine = engineAt(join(pkg, 'runtime', 'audiocpp'), false);
  prefsModelRoot(lib);
  pointResourcesAt(pkg);
  delete process.env.HHAI_AUDIOCPP_DIR;
  try {
    const found = engine();
    assert.equal(found?.dir.toLowerCase(), resolve(pkgEngine).toLowerCase());
    assert.equal(found?.backend, 'vulkan', '没有 ggml-cuda.dll 就是 vulkan 后端');
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test('显式指定的 HHAI_AUDIOCPP_DIR 仍然排最前（按需 CUDA 包那条路走的就是它）', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-engine-'));
  const lib = join(outer, 'HMXK');
  const pkg = join(outer, 'pkg');
  const named = engineAt(join(outer, 'cuda-sm86'), true);
  engineAt(join(lib, 'runtime', 'audiocpp'), true);
  engineAt(join(pkg, 'runtime', 'audiocpp'), false);
  prefsModelRoot(lib);
  pointResourcesAt(pkg);
  process.env.HHAI_AUDIOCPP_DIR = named;
  try {
    assert.equal(at(named), 0, '显式指定的排第一');
    assert.equal(engine()?.dir.toLowerCase(), resolve(named).toLowerCase());
  } finally {
    delete process.env.HHAI_AUDIOCPP_DIR;
    rmSync(outer, { recursive: true, force: true });
  }
});
