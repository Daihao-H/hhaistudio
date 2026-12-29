/**
 * Tela backend unit tests: multi-root weights & byte verification, env merging, status/gpuIssue, render argv,
 * process queue serialization, lease safety, tree-stop/dispose, VRAM/claim guards and temp file cleanup.
 * Everything runs against temp directories and injected fake child processes — no GPU work, no real tela.exe runs,
 * and no multi-GB files are ever written (`inspect` maps virtual byte sizes onto tiny real files).
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { TELA_WEIGHTS, TELA_REF2VA_DIT, telaRecipe } from '../../src/local-tela-engines.mjs';
import { taskProgress } from '../../src/task-progress.mjs';
import { bindEngineLease, claimEngine, disposeEngineLease } from './gpu-lease.mjs';

const savedEnv = {
  OPENFILM_HOME: process.env.OPENFILM_HOME,
  OPENFILM_SHARED_HOME: process.env.OPENFILM_SHARED_HOME,
  TELA_MODELS: process.env.TELA_MODELS,
  TELA_HOME: process.env.TELA_HOME,
  TELA_RAM_BUDGET: process.env.TELA_RAM_BUDGET,
};
const home = mkdtempSync(join(tmpdir(), 'tela-unit-home-'));
process.env.OPENFILM_HOME = home;
process.env.OPENFILM_SHARED_HOME = home;
delete process.env.TELA_MODELS;
delete process.env.TELA_HOME;
delete process.env.TELA_RAM_BUDGET;

const {
  telaFolder, telaModels, telaModelSearchDirs, telaEnv, weightsAt, weightsFor, recipeWeightsFor,
  telaBaseReady, telaAccelReady, telaStatus, buildTelaArgs, generateVideo, setTelaTestHooks,
  releaseTelaForLease, stopTelaRenders, disposeTela, refreshTelaDoctor, gpuIssueFromDoctor, setTelaFolder, planTelaVram,
} = await import('./tela.mjs');
const { writePrefs } = await import('./prefs.mjs');

const scratchRoots = [home];
const norm = (p) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(10);
  }
}

function makeDir(path) {
  mkdirSync(path, { recursive: true });
  return path;
}

/** Virtual weight byte sizes keyed by normalized full path, backed by tiny 0-byte placeholder files on disk. */
let sizes = new Map();
const inspect = (at) => {
  const size = sizes.get(norm(at));
  return size === undefined ? null : { size };
};
function putWeight(root, weight, size = weight.bytes) {
  makeDir(join(root, weight.folder));
  writeFileSync(join(root, weight.folder, weight.file), '');
  sizes.set(norm(join(root, weight.folder, weight.file)), size);
}
function putBaseSet(root, base = 'fl2va', withLora = true) {
  putWeight(root, base === 'ref2va' ? TELA_REF2VA_DIT : TELA_WEIGHTS[0]);
  for (const w of TELA_WEIGHTS.slice(1, 4)) putWeight(root, w);
  if (withLora) putWeight(root, TELA_WEIGHTS[4]);
}

/** Standard fixture: <root>/HMXK/tela install, <root>/AI/tela-models (simulated SSD), <root>/MX/video/minimax-h3. */
function fixture() {
  const root = makeDir(mkdtempSync(join(tmpdir(), 'tela-unit-')));
  scratchRoots.push(root);
  const telaDir = makeDir(join(root, 'HMXK', 'tela'));
  makeDir(join(telaDir, 'app', 'bin'));
  writeFileSync(join(telaDir, 'app', 'bin', 'tela.exe'), 'dummy');
  makeDir(join(telaDir, 'models'));
  const ssdDir = makeDir(join(root, 'AI', 'tela-models'));
  const libRoot = makeDir(join(root, 'MX'));
  const libH3 = makeDir(join(libRoot, 'video', 'minimax-h3'));
  const indexModels = makeDir(join(root, 'index-models'));
  return { root, telaDir, ssdDir, libRoot, libH3, indexModels };
}

function writeHomeState(f, prefsExtra = {}) {
  writePrefs({ telaFolder: f.telaDir, telaModelsDir: null, libraryRoot: f.libRoot, modelRoot: null, ...prefsExtra });
  writeFileSync(join(home, 'library.json'), JSON.stringify({
    version: 1, tela: { folder: f.telaDir, models: f.indexModels, bases: [] },
  }));
}

function resetHooks(extra = {}) {
  setTelaTestHooks({
    doctor: async () => null,
    vramTotal: async () => 12287,
    vramUsed: async () => 0,
    inspect,
    ...extra,
  });
  disposeEngineLease();
  bindEngineLease({
    unloadComfy: async () => ({ released: true }),
    unloadAce: async () => ({ released: true }),
    unloadTela: releaseTelaForLease,
    mode: () => 'idle',
    log: () => {},
  });
}

beforeEach(() => {
  sizes = new Map();
  for (const f of ['prefs.json', 'library.json']) rmSync(join(home, f), { force: true });
  rmSync(join(home, 'tmp'), { recursive: true, force: true });
  delete process.env.TELA_MODELS;
  delete process.env.TELA_HOME;
  delete process.env.TELA_RAM_BUDGET;
  resetHooks();
});

after(() => {
  resetHooks();
  disposeEngineLease();
  for (const dir of scratchRoots) rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const telaTmpDir = () => join(home, 'tmp', 'tela');
const assertTmpClean = () => {
  const dir = telaTmpDir();
  assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], [], 'no leftover prompt/mp4 temp files');
};

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return child;
}
const outArgOf = (args) => args[args.indexOf('-o') + 1];
const finishFakeOk = (child, args, tag = 'mp4-ok') => {
  writeFileSync(outArgOf(args), tag);
  child.stdout.write('stages sample_ms=10 decode_ms=2\n');
  child.exitCode = 0;
  child.emit('close', 0, null);
};

test('telaModelSearchDirs: priority order, existing dirs only, case-insensitive dedupe; telaFolder skips stale pref', () => {
  const f = fixture();
  const envDir = makeDir(join(f.root, 'env-models'));
  const prefDir = makeDir(join(f.root, 'pref-models'));
  writeHomeState(f, { telaModelsDir: prefDir });
  process.env.TELA_MODELS = envDir;

  const dirs = telaModelSearchDirs();
  assert.equal(dirs[0], resolve(envDir), 'explicit TELA_MODELS first');
  assert.equal(dirs[1], resolve(prefDir), 'prefs.telaModelsDir second');
  assert.equal(dirs[2], resolve(join(f.telaDir, 'models')), '<tela>/models third');
  assert.ok(dirs.indexOf(resolve(f.indexModels)) > dirs.indexOf(resolve(join(f.telaDir, 'models'))), 'library.json tela.models after <tela>/models');
  assert.ok(dirs.indexOf(resolve(f.libH3)) > dirs.indexOf(resolve(f.indexModels)), 'MX video/minimax-h3 after index models');

  // Non-directory candidates are skipped, and duplicates differing in case appear once
  const notDir = join(f.root, 'not-a-dir');
  writeFileSync(notDir, 'file');
  setTelaTestHooks({ inspect, doctor: async () => null, searchDirs: () => [prefDir, prefDir.toUpperCase(), notDir, join(f.root, 'missing')] });
  assert.deepEqual(telaModelSearchDirs(), [resolve(prefDir)]);

  resetHooks();
  // Stale telaFolder in prefs falls back to library.json's valid tela.folder
  writePrefs({ telaFolder: join(f.root, 'old-drive-gone', 'tela') });
  assert.equal(telaFolder(), f.telaDir);
});

test('cross-root weights: encoder in MX video\\minimax-h3, Ref2VA DiT on SSD root; accel none needs no LoRA; byte size enforced', () => {
  const f = fixture();
  writeHomeState(f, { telaModelsDir: f.ssdDir });
  setTelaTestHooks({ searchDirs: () => [f.libH3, f.ssdDir], inspect, doctor: async () => null });

  // Encoder + two VAEs in library's video\minimax-h3; Ref2VA DiT only on SSD root
  for (const w of TELA_WEIGHTS.slice(1, 4)) putWeight(f.libH3, w);
  putWeight(f.ssdDir, TELA_REF2VA_DIT);

  const noneCheck = recipeWeightsFor('tela-ref2va-int8', 'none');
  assert.deepEqual(noneCheck.missing, [], 'accel none finds all 4 files across roots without LoRA');
  assert.equal(noneCheck.present, 4);
  assert.equal(telaAccelReady('none'), true);
  assert.equal(telaAccelReady('tela-turbo-8'), false);
  assert.equal(telaBaseReady('tela-ref2va-int8'), true, 'base ready without LoRA and with tela.exe present');
  assert.equal(telaBaseReady('tela-fl2va-int8'), false, 'FL2VA DiT absent -> fl2va base not ready');

  const turboCheck = recipeWeightsFor('tela-ref2va-int8', 'tela-turbo-8');
  assert.deepEqual(turboCheck.missing.map((one) => one.key), ['lora'], 'turbo accel reports only missing LoRA');
  assert.deepEqual(recipeWeightsFor('h3_ref2va_tela', 'none').missing, [], 'model id accepted as base alias too');

  putWeight(f.libH3, TELA_WEIGHTS[4]);
  assert.equal(telaAccelReady('tela-turbo-8'), true);

  // Byte-size mismatch is missing with reason:'size', size and expected
  const halfBytes = TELA_REF2VA_DIT.bytes - 12345;
  putWeight(f.ssdDir, TELA_REF2VA_DIT, halfBytes);
  const partial = recipeWeightsFor('tela-ref2va-int8', 'none');
  const ditMiss = partial.missing.find((one) => one.key === 'dit');
  assert.equal(partial.missing.length, 1);
  assert.equal(ditMiss.reason, 'size');
  assert.equal(ditMiss.size, halfBytes);
  assert.equal(ditMiss.expected, TELA_REF2VA_DIT.bytes);
  assert.equal(ditMiss.bytes, TELA_REF2VA_DIT.bytes);
  assert.equal(telaBaseReady('tela-ref2va-int8'), false, 'half-copied DiT is not ready');
});

test('weightsAt(dir) single-dir legacy contract vs weightsAt() multi-root; telaModels prefers encoder root and honours env', () => {
  const f = fixture();
  writeHomeState(f, { telaModelsDir: f.ssdDir });
  const emptyDir = makeDir(join(f.root, 'empty-models'));
  setTelaTestHooks({ searchDirs: () => [emptyDir, f.ssdDir], inspect, doctor: async () => null });
  putBaseSet(f.ssdDir, 'fl2va', true);

  assert.equal(weightsAt(f.ssdDir).missing.length, 0);
  assert.equal(weightsAt(emptyDir).missing.length, 5, 'explicit dir checks ONLY that dir');
  assert.equal(weightsAt().missing.length, 0, 'omitted dir searches across search dirs');
  assert.equal(weightsFor('tela-fl2va-int8', emptyDir, 'none').missing.length, 4, 'explicit dir + accel none checks 4 files only in dir');

  // Encoder only in ssdDir -> telaModels picks ssdDir even though emptyDir is earlier in searchDirs
  assert.equal(telaModels(), f.ssdDir);
  process.env.TELA_MODELS = emptyDir;
  assert.equal(telaModels(), resolve(emptyDir), 'explicit env TELA_MODELS respected at front');
  delete process.env.TELA_MODELS;
});

test('telaEnv: TELA_MODELS main root, COMFYUI_MODELS single fallback root (no ;), same-realpath junction excluded', (t) => {
  const f = fixture();
  writeHomeState(f, { telaModelsDir: f.ssdDir });
  putBaseSet(f.ssdDir, 'fl2va', true); // ssdDir has encoder -> becomes main TELA_MODELS
  putWeight(f.libH3, TELA_REF2VA_DIT); // fallback root has Ref2VA DiT
  setTelaTestHooks({ searchDirs: () => [f.ssdDir, f.libH3], inspect, doctor: async () => null });

  const env = telaEnv();
  assert.equal(env.TELA_MODELS, resolve(f.ssdDir));
  assert.equal(env.COMFYUI_MODELS, resolve(f.libH3));
  assert.ok(!env.COMFYUI_MODELS.includes(';'), 'COMFYUI_MODELS is a single directory');
  assert.equal(env.HF_HUB_CACHE, 'off');

  // Single root only -> COMFYUI_MODELS = 'off'
  setTelaTestHooks({ searchDirs: () => [f.ssdDir], inspect, doctor: async () => null });
  assert.equal(telaEnv().COMFYUI_MODELS, 'off');

  // Junction pointing back to main root must NOT be chosen as COMFYUI_MODELS
  if (process.platform === 'win32') {
    const link = join(f.root, 'junction-to-ssd');
    try {
      symlinkSync(f.ssdDir, link, 'junction');
      process.env.TELA_MODELS = link; // main root is the junction alias itself
      setTelaTestHooks({ searchDirs: () => [link, f.ssdDir], inspect, doctor: async () => null });
      const env2 = telaEnv();
      assert.equal(env2.TELA_MODELS, resolve(link));
      assert.equal(env2.COMFYUI_MODELS, 'off', 'fallback root with identical realpath as main root is excluded');
    } catch (e) {
      t.diagnostic(`junction skipped: ${e.message}`);
    } finally {
      delete process.env.TELA_MODELS;
    }
  }
});

test('telaStatus exposes models/modelDirs/bases/gpuIssue; gpuIssue detects sm mismatch and kernel_image_ok=false', async () => {
  const f = fixture();
  writeHomeState(f);
  putBaseSet(f.ssdDir, 'fl2va', false); // base complete without LoRA
  setTelaTestHooks({
    searchDirs: () => [f.ssdDir], inspect,
    doctor: async () => ({ gpu: { cc: 86, name: 'RTX 3060', kernel_image_ok: true }, build: { cuda_architectures: '75' } }),
  });
  await refreshTelaDoctor(true);
  const st = telaStatus();
  assert.equal(st.installed, true);
  assert.deepEqual(st.modelDirs, [resolve(f.ssdDir)]);
  assert.equal(st.models, resolve(f.ssdDir));
  assert.deepEqual(st.bases, { fl2va: true, ref2va: false });
  assert.equal(st.ready, true, 'ready when at least one base is usable');
  assert.match(st.gpuIssue, /sm_75/);
  assert.match(st.gpuIssue, /sm_86/);
  assert.match(st.gpuIssue, /install-models\.cmd/);

  assert.equal(gpuIssueFromDoctor({ gpu: { cc: 75, kernel_image_ok: true }, build: { cuda_architectures: '75' } }), null);
  assert.match(gpuIssueFromDoctor({ gpu: { cc: 75, kernel_image_ok: false, kernel_image_error: 'no kernel image' }, build: { cuda_architectures: '75' } }), /install-models\.cmd/);
  assert.equal(gpuIssueFromDoctor(null), null);
  assert.equal(gpuIssueFromDoctor({ ok: false }), null, 'empty/non-conclusive doctor never invents an issue');

  setTelaFolder(f.telaDir);
  assert.equal(telaStatus().folder, resolve(f.telaDir));
});

test('the Tela budget follows the real card, and a card it cannot read is flagged instead of silently run at 10 GB', () => {
  /* 48 GB 空着跑：预算按真实总量给（46 GB），不是 10 GB */
  const big = planTelaVram({ cardMb: 48 * 1024, usedMb: 1024 });
  assert.equal(big.fallback, false);
  assert.equal(big.why, '');
  assert.equal(big.budgetGb, 46);
  assert.equal(big.vramBudget, '46gb');
  assert.equal(big.ok, true);
  /* 12 GB 卡（本机）：仍按剩余显存给，够 5 GB 就放行 */
  const small = planTelaVram({ cardMb: 12 * 1024, usedMb: 2048 });
  assert.equal(small.budgetGb, Math.max(4, Math.min(10, 9)));
  assert.equal(small.ok, true);
  /* 问不到卡（nvidia-smi 没应答 / 输出解析不出）：照旧给保守预算，但要带上 fallback 与原因 */
  for (const unknown of [null, undefined, 0]) {
    const plan = planTelaVram({ cardMb: unknown, usedMb: 512 });
    assert.equal(plan.fallback, true, String(unknown));
    assert.equal(plan.vramBudget, '10gb');
    assert.match(plan.why, /显存总量没读到/);
    assert.equal(plan.ok, true, 'a card it cannot measure is not a refusal');
  }
  /* 显存被别的程序吃光：不是兜底，而是「不足」——按真实剩余算，给的是人手能处理的判断 */
  const busy = planTelaVram({ cardMb: 12 * 1024, usedMb: 11 * 1024 });
  assert.equal(busy.fallback, false);
  assert.equal(busy.ok, false);
  assert.ok(busy.budgetGb >= 4);
});

test('buildTelaArgs: Ref2VA uses repeatable --ref (never --first-frame), FL2VA uses --first-frame/--last-frame, none has no --lora', () => {  const paths = { promptFile: 'p.txt', out: 'o.mp4', vramBudget: '10gb', ramBudget: 'auto' };
  const refRecipe = telaRecipe('tela-ref2va-int8', 'tela-turbo-8');
  const refArgs = buildTelaArgs(refRecipe, { width: 480, height: 288, frames: 124, refs: ['r1.png', 'r2.png'], firstFrame: 'bad.png', lastFrame: 'bad2.png' }, paths);
  const refIdx = refArgs.map((a, i) => (a === '--ref' ? i : -1)).filter((i) => i >= 0);
  assert.equal(refIdx.length, 2);
  assert.equal(refArgs[refIdx[0] + 1], 'r1.png');
  assert.equal(refArgs[refIdx[1] + 1], 'r2.png');
  assert.ok(!refArgs.includes('--first-frame'), 'Ref2VA never gets --first-frame');
  assert.ok(!refArgs.includes('--last-frame'), 'Ref2VA never gets --last-frame');
  assert.ok(refArgs.includes('--lora'), 'turbo recipe includes lora');

  const noneArgs = buildTelaArgs(telaRecipe('tela-ref2va-int8', 'none'), { width: 480, height: 288, frames: 124, refs: ['r1.png'] }, paths);
  assert.ok(!noneArgs.includes('--lora'), 'none accel does not pass --lora');
  assert.ok(noneArgs.includes('auto'));

  const flArgs = buildTelaArgs(telaRecipe('tela-fl2va-int8', 'tela-turbo-8'), { width: 480, height: 288, frames: 124, firstFrame: 'f.png', lastFrame: 'l.png', refs: ['ignored.png'] }, paths);
  assert.deepEqual([flArgs[flArgs.indexOf('--first-frame') + 1], flArgs[flArgs.indexOf('--last-frame') + 1]], ['f.png', 'l.png']);
  assert.ok(!flArgs.includes('--ref'));
});

function setupRenderEnv(f) {
  writeHomeState(f, { telaModelsDir: f.ssdDir });
  putBaseSet(f.ssdDir, 'fl2va', true);
  putBaseSet(f.ssdDir, 'ref2va', true);
}

test('generateVideo: serializes renders, no fake progress while queued, Ref2VA --ref & missing refs guard, temp cleanup', async () => {
  const f = fixture();
  setupRenderEnv(f);
  const spawns = [];
  resetHooks({
    searchDirs: () => [f.ssdDir],
    spawn: (bin, args) => {
      const child = fakeChild(50000 + spawns.length);
      spawns.push({ bin, args, child });
      return child;
    },
  });

  // Ref2VA without reference images fails BEFORE enqueueing/spawning with model-input
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 124, base: 'tela-ref2va-int8', refs: [], firstFrame: 'nope.png' }),
    (e) => e.code === 'model-input' && /参考图片/.test(e.message));
  assert.equal(spawns.length, 0);

  const p1 = generateVideo({ prompt: '第一条', width: 480, height: 288, frames: 124, base: 'tela-fl2va-int8', accel: 'tela-turbo-8', firstFrame: join(f.root, 'f.png'), taskId: 'q-task-1' });
  const p2 = generateVideo({ prompt: '第二条', width: 480, height: 288, frames: 124, base: 'h3_ref2va_tela', accel: 'none', refs: [join(f.root, 'r1.png'), join(f.root, 'r2.png')], taskId: 'q-task-2' });
  p1.catch(() => {}); p2.catch(() => {});

  await until(() => spawns.length === 1);
  await sleep(40);
  assert.equal(spawns.length, 1, 'second render waits while first is running');
  assert.equal(taskProgress('q-task-2'), null, 'queued render has not begun progress reporting');

  // Lease release must refuse to kill a running Tela render
  const leaseBusy = await releaseTelaForLease();
  assert.equal(leaseBusy.released, false);
  assert.equal(leaseBusy.reason, 'busy');
  assert.equal(spawns[0].child.killed, false);

  finishFakeOk(spawns[0].child, spawns[0].args, 'first-mp4');
  const r1 = await p1;
  assert.equal(r1.bytes.toString(), 'first-mp4');
  assert.equal(spawns[0].args[spawns[0].args.indexOf('--vram-budget') + 1], '10gb', '12 GB card with free VRAM gets 10gb');
  assert.equal(spawns[0].args[spawns[0].args.indexOf('--ram-budget') + 1], 'auto', 'ram budget defaults to auto');
  await until(() => spawns.length === 2);
  const args2 = spawns[1].args;
  assert.ok(args2.includes('--ref') && args2.filter((a) => a === '--ref').length === 2, 'Ref2VA refs go to repeated --ref');
  assert.equal(args2[args2.indexOf('--ref') + 1], join(f.root, 'r1.png'));
  assert.ok(!args2.includes('--first-frame'), 'Ref2VA never gets firstFrame as --first-frame');
  assert.ok(!args2.includes('--lora'), 'accel none does not load LoRA');
  assert.ok(!args2.includes(join(f.root, 'r2.png')) || args2.filter((a) => a === '--ref').length === 2);

  finishFakeOk(spawns[1].child, spawns[1].args, 'second-mp4');
  const r2 = await p2;
  assert.equal(r2.bytes.toString(), 'second-mp4');
  assertTmpClean();
  assert.deepEqual(await releaseTelaForLease(), { released: true, reason: 'not-running' });
});

test('generateVideo: multi-ref Ref2VA --ref repeated, VRAM budget from remaining free VRAM, VRAM busy and engine busy guards', async () => {
  const f = fixture();
  setupRenderEnv(f);
  const spawns = [];
  resetHooks({
    searchDirs: () => [f.ssdDir],
    vramTotal: async () => 12287,
    vramUsed: async () => 2500, // 2500 MiB used by something else, but <= 3600 threshold -> budget uses remaining
    spawn: (bin, args) => {
      const child = fakeChild(51000 + spawns.length);
      spawns.push({ bin, args, child });
      setImmediate(() => finishFakeOk(child, args));
      return child;
    },
  });
  await generateVideo({ prompt: 'refs', width: 480, height: 288, frames: 5, base: 'tela-ref2va-int8', accel: 'tela-turbo-8', refs: ['a.png', 'b.png'] });
  assert.equal(spawns[0].args.filter((a) => a === '--ref').length, 2);
  const vb = spawns[0].args[spawns[0].args.indexOf('--vram-budget') + 1];
  assert.equal(vb, '8gb', `remaining-free VRAM budget, got ${vb}`);

  // 12GB 卡被外部吃掉 8GB 后剩余不够最小预算（约 3GB 可用）-> vram-busy, never spawns "anyway"
  resetHooks({ searchDirs: () => [f.ssdDir], vramTotal: async () => 12287, vramUsed: async () => 8000, vramWaitMs: 0, spawn: () => { throw new Error('must not spawn'); } });
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none' }),
    (e) => e.code === 'vram-busy' && /7\.8 GB/.test(e.message) && /爆显存/.test(e.message));
  assertTmpClean();

  // 24GB 大卡/多屏场景：外部占了 5GB（旧 3.6GB 阈值必误伤），仍有 ~18GB 可用预算 -> 正常按剩余预算出片
  resetHooks({ searchDirs: () => [f.ssdDir], vramTotal: async () => 24576, vramUsed: async () => 5000, vramWaitMs: 0, spawn: (bin, args) => { const c = fakeChild(52000); spawns.push({ bin, args, child: c }); setImmediate(() => finishFakeOk(c, args)); return c; } });
  await generateVideo({ prompt: 'wide', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none' });
  const bigVb = spawns.at(-1).args[spawns.at(-1).args.indexOf('--vram-budget') + 1];
  assert.equal(bigVb, '18gb', `24GB card with 5GB desktop usage gets remaining budget, got ${bigVb}`);
  assertTmpClean();

  // Another engine cannot be evicted -> claimEngine fails -> LocalError engine-busy
  resetHooks({ searchDirs: () => [f.ssdDir] });
  bindEngineLease({ unloadComfy: async () => ({ released: true }) });
  await claimEngine('comfy');
  bindEngineLease({ unloadComfy: async () => ({ released: false, reason: 'busy' }) });
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none' }),
    (e) => e.code === 'engine-busy' && /显卡正被其他任务占用/.test(e.message));
  disposeEngineLease();
});

test('generateVideo: non-zero exit surfaces error lines, timeout uses timeout code, user abort uses cancelled; all clean temp files', async () => {
  const f = fixture();
  setupRenderEnv(f);

  // Non-zero exit with mixed noise + error lines
  resetHooks({
    searchDirs: () => [f.ssdDir],
    spawn: (bin, args) => {
      const child = fakeChild(52001);
      setImmediate(() => {
        child.stderr.write('loading checkpoint...\nINFO trivial line\nError: CUDA out of memory. Tried to allocate 2 GiB\n');
        child.exitCode = 1;
        child.emit('close', 1, null);
      });
      return child;
    },
  });
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', taskId: 'fail-1' }),
    (e) => e.code === 'engine-failed' && e.detail.includes('out of memory') && e.action.includes('Error: CUDA out of memory'));
  assertTmpClean();

  // Exit 0 but missing output mp4 -> engine-failed, prompt file cleaned
  resetHooks({
    searchDirs: () => [f.ssdDir],
    spawn: () => {
      const child = fakeChild(52002);
      setImmediate(() => { child.exitCode = 0; child.emit('close', 0, null); });
      return child;
    },
  });
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none' }),
    (e) => e.code === 'engine-failed' && /没有落出文件/.test(e.message));
  assertTmpClean();

  // Timeout -> code 'timeout', killTree invoked
  const killed = [];
  resetHooks({
    searchDirs: () => [f.ssdDir],
    killTree: (child) => {
      killed.push(child.pid);
      setImmediate(() => { child.signalCode = 'SIGKILL'; child.emit('close', 1, 'SIGKILL'); });
    },
    spawn: () => fakeChild(52003),
  });
  await assert.rejects(generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', timeoutMs: 50 }),
    (e) => e.code === 'timeout' && /Tela 生成超时/.test(e.message) && /已终止/.test(e.message));
  assert.deepEqual(killed, [52003]);
  assertTmpClean();

  // User abort -> code 'cancelled' (same as moss/local-run, not an error toast)
  resetHooks({
    searchDirs: () => [f.ssdDir],
    killTree: (child) => { setImmediate(() => { child.signalCode = 'SIGKILL'; child.emit('close', 1, 'SIGKILL'); }); },
    spawn: () => fakeChild(52004),
  });
  const ac = new AbortController();
  const p = generateVideo({ prompt: 'x', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', signal: ac.signal });
  await sleep(30);
  ac.abort();
  await assert.rejects(p, (e) => e.code === 'cancelled');
  assertTmpClean();
});

test('releaseTelaForLease stays busy for queued tasks; stopTelaRenders kills tree, waits close, classifies cancelled', async () => {
  const f = fixture();
  setupRenderEnv(f);
  const spawns = [];
  const kills = [];
  resetHooks({
    searchDirs: () => [f.ssdDir],
    killTree: (child) => {
      kills.push(child.pid);
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { child.signalCode = 'SIGKILL'; child.emit('close', 1, 'SIGKILL'); } }, 15);
    },
    spawn: (bin, args) => { const child = fakeChild(53000 + spawns.length); spawns.push({ bin, args, child }); return child; },
  });

  // Bind real lease to releaseTelaForLease and take the card with Tela so another engine tries to evict it
  disposeEngineLease();
  bindEngineLease({ unloadComfy: async () => ({ released: true }), unloadTela: releaseTelaForLease, mode: () => 'idle' });

  const p1 = generateVideo({ prompt: '1', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', taskId: 'busy-1' });
  const p2 = generateVideo({ prompt: '2', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', taskId: 'busy-2' });
  p1.catch(() => {}); p2.catch(() => {});
  await until(() => spawns.length === 1);

  // Competing engine claim must reject (lease busy) and NOT kill Tela's render
  await assert.rejects(claimEngine('comfy'), /tela|busy/);
  assert.equal(kills.length, 0, 'no taskkill against running Tela render');
  assert.equal(spawns.length, 1);

  // stopTelaRenders: kills running child, awaits its close, queued task continues next in queue
  const stopP = stopTelaRenders();
  const stopped = await stopP;
  assert.equal(stopped.released, true);
  assert.equal(stopped.killed, 1);
  assert.deepEqual(kills, [53000]);
  const e1 = await p1.catch((e) => e);
  assert.equal(e1.code, 'cancelled', 'stop-killed render resolves as cancelled, not engine-failed');

  // p2 now runs (or may already have started after p1's close); wait for it and stop it too
  await until(() => spawns.length === 2);
  await stopTelaRenders();
  const e2 = await p2.catch((e) => e);
  assert.equal(e2.code, 'cancelled');
  assertTmpClean();
  assert.deepEqual(await releaseTelaForLease(), { released: true, reason: 'not-running' });
  disposeEngineLease();
});

test('disposeTela cancels queued renders without spawning them and kills running tree', async () => {
  const f = fixture();
  setupRenderEnv(f);
  const spawns = [];
  resetHooks({
    searchDirs: () => [f.ssdDir],
    killTree: (child) => { setImmediate(() => { child.signalCode = 'SIGKILL'; child.emit('close', 1, 'SIGKILL'); }); },
    spawn: (bin, args) => { const child = fakeChild(54000 + spawns.length); spawns.push({ bin, args, child }); return child; },
  });
  const p1 = generateVideo({ prompt: '1', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', taskId: 'disp-1' });
  const p2 = generateVideo({ prompt: '2', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none', taskId: 'disp-2' });
  const r1 = p1.catch((e) => e);
  const r2 = p2.catch((e) => e);
  await until(() => spawns.length === 1);

  const out = await disposeTela();
  assert.equal(out.released, true);
  assert.equal(out.killed, 1);
  assert.equal((await r1).code, 'cancelled');
  assert.equal((await r2).code, 'cancelled');
  assert.equal(spawns.length, 1, 'queued render never spawned after dispose');
  assertTmpClean();
  await assert.rejects(generateVideo({ prompt: '3', width: 480, height: 288, frames: 5, base: 'tela-fl2va-int8', accel: 'none' }), (e) => e.code === 'cancelled');
});

test('sm_0（显卡都问不到）时把本机驱动号一起说出来，别只让人去换内核', () => {
  const doc = { gpu: { cc: 0, kernel_image_ok: false }, build: { cuda_architectures: '90' } };
  const old = gpuIssueFromDoctor(doc, { driver: '516.94', cuda: '11.7' });
  assert.match(old, /sm_0|本机显卡/);
  assert.match(old, /install-models\.cmd/);
  assert.match(old, /516\.94/, '驱动旧成这样，换内核也白换');
  /* 驱动够新时不加这句 */
  assert.doesNotMatch(gpuIssueFromDoctor(doc, { driver: '597.16', cuda: '13.0' }), /516\.94|低于 HHAIStudio/);
});
