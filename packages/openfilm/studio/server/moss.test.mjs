// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* 这份测试要喂 ComfyUI 的日志行给引擎（mossComfySaid），它把日志写进 Studio 自己的 home。
   给它一份临时的 home：测试不该碰这台机器上真的 ~/.hhai-studio。 */
process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'hhai-moss-test-'));

test('cancellation racing a Comfy acknowledgement only addresses the returned job',async t=>{
  const {comfyJob}=await import('./moss.mjs');
  const requests=/** @type {string[]} */([]);
  const ctrl=new AbortController();
  const job=comfyJob(8188);
  t.mock.method(globalThis,'fetch',async (/** @type {string} */ url)=>{
    const path=new URL(url).pathname;
    requests.push(path);
    if (path==='/prompt') {
      ctrl.abort();
      job.cancel();
      return Response.json({prompt_id:'returned-id'});
    }
    return Response.json({cancelled:true});
  });
  await assert.rejects(job.submit({},'client',ctrl.signal),{name:'AbortError'});
  job.cancel();
  assert.deepEqual(requests,['/prompt','/api/jobs/returned-id/cancel']);
});

test('shared Comfy queue drops cancelled waiters immediately without releasing the current job',async()=>{
  const {createComfyQueue}=await import('./moss.mjs');
  const enter=createComfyQueue();
  const release=await enter(undefined);
  const ctrl=new AbortController();
  const pending=enter(ctrl.signal);
  const order=/** @type {number[]} */([]);
  const third=enter(undefined).then(done=>{ order.push(3); return done; });
  const fourth=enter(undefined).then(done=>{ order.push(4); return done; });
  ctrl.abort();
  await assert.rejects(pending,/取消/);
  assert.deepEqual(order,[]);
  release(); release();
  const done=await third;
  assert.deepEqual(order,[3]);
  done();
  (await fourth)();
  assert.deepEqual(order,[3,4]);
  await assert.rejects(enter(ctrl.signal),/取消/);
  await assert.rejects(generateImage({prompt:'test',signal:ctrl.signal}),/取消/);
});

test('a submission that never gets an acknowledgement keeps the id it sent and withdraws that one',async t=>{
  const {comfyJob}=await import('./moss.mjs');
  const requests=/** @type {string[]} */([]);
  const job=comfyJob(8188);
  t.mock.method(globalThis,'fetch',async (/** @type {string} */ url)=>{
    const path=new URL(url).pathname;
    requests.push(path);
    if (path==='/prompt') {
      /* ComfyUI 30 秒没回执：fetch 以 TimeoutError 结束，但这一单可能已经被收下 */
      const late=/** @type {any} */(new Error('The operation was aborted due to timeout'));
      late.name='TimeoutError';
      throw late;
    }
    return Response.json({cancelled:true});
  });
  await assert.rejects(job.submit({},'client',new AbortController().signal),(/** @type {any} */ e)=>{
    assert.equal(e.code,'submit-unknown');
    assert.match(e.detail,/^[0-9a-f-]{36}$/);
    assert.match(requests.join(' '),new RegExp(`/api/jobs/${e.detail}/cancel`));
    return true;
  });
  assert.equal(await job.confirmed(),'cancelled');
});

test('a cancel that ComfyUI answers with cancelled:false is not reported as stopped',async t=>{
  const {comfyJob}=await import('./moss.mjs');
  const job=comfyJob(8188);
  t.mock.method(globalThis,'fetch',async (/** @type {string} */ url)=>{
    const path=new URL(url).pathname;
    if (path==='/prompt') return Response.json({prompt_id:'kept-running'});
    return Response.json({cancelled:false});
  });
  await job.submit({},'client',new AbortController().signal);
  job.cancel();
  assert.equal(await job.confirmed(),'unconfirmed');
});

test('a queued task is told how many runs are ahead of it, and cancelling it leaves the running one alone',async()=>{
  const {createComfyQueue}=await import('./moss.mjs');
  const enter=createComfyQueue();
  const release=await enter(undefined);
  const ahead=/** @type {number[]} */([]);
  const ctrl=new AbortController();
  const pending=enter(ctrl.signal,(n)=>ahead.push(n));
  ctrl.abort();
  await assert.rejects(pending,/取消/);
  assert.deepEqual(ahead,[1]);
  /* 等待者走了，占用者还在：下一次放行只会发生在它自己 release 时 */
  const next=enter(undefined,(n)=>ahead.push(n));
  assert.deepEqual(ahead,[1,1]);
  release();
  (await next)();
});

const { comfyArguments, comfyVramMode, HIGHVRAM_MIN_GB, DEFAULT_IDLE_RELEASE_MS, findVideoClip, generateImage, humanError, imageSmartMemory,
  mossIdleState, mossMetrics, mossRunRecord, mossComfySaid } = await import('./moss.mjs');

const base = (mode) => comfyArguments('D:/runtime', 8188, 'D:/models.yaml', mode);

test('MOSS uses ComfyUI automatic VRAM management instead of forcing its text encoder onto the CPU', () => {
  for (const mode of [undefined, 'auto', 'normal', 'invalid']) {
    const args = base(mode);
    assert.equal(args.includes('--lowvram'), false);
    assert.equal(args.includes('--cpu'), false);
    assert.equal(args.includes('--highvram'), false);
  }
});

test('MOSS keeps explicit VRAM and CPU fallbacks available', () => {
  assert.ok(base('low').includes('--lowvram'));
  assert.ok(base('high').includes('--highvram'));
  assert.ok(base('cpu').includes('--cpu'));
});

test('a card of 16 GB and more keeps its models resident; 12 GB and unknown memory keep ComfyUI’s own choice', () => {
  assert.equal(HIGHVRAM_MIN_GB, 16);
  /* 小卡与问不到显存：一个字都不加，本机实测的那套（auto + DynamicVRAM）原样 */
  for (const gb of [6, 8, 12, 12.5, null, undefined, Number.NaN]) {
    assert.equal(comfyVramMode(gb, ''), 'auto', String(gb));
    assert.equal(comfyArguments('D:/runtime', 8188, 'D:/models.yaml', undefined, { vramGb: gb ?? null }).includes('--highvram'), false, String(gb));
  }
  /* 大卡（RTX 8000 48 GB / 24 GB 等）：默认 --highvram，权重用完留在显存 */
  for (const gb of [16, 24, 48]) {
    assert.equal(comfyVramMode(gb, ''), 'high', String(gb));
    assert.ok(comfyArguments('D:/runtime', 8188, 'D:/models.yaml', undefined, { vramGb: gb }).includes('--highvram'), String(gb));
  }
  /* 显式策略永远优先：环境变量指 low 时 48 GB 也不许自作主张常驻 */
  assert.equal(comfyVramMode(48, 'low'), 'low');
  const prevMode = process.env.HHAI_COMFYUI_VRAM_MODE;
  process.env.HHAI_COMFYUI_VRAM_MODE = 'low';
  try {
    const args = comfyArguments('D:/runtime', 8188, 'D:/models.yaml', undefined, { vramGb: 48 });
    assert.equal(args.includes('--highvram'), false);
    assert.ok(args.includes('--lowvram'));
  } finally { if (prevMode === undefined) delete process.env.HHAI_COMFYUI_VRAM_MODE; else process.env.HHAI_COMFYUI_VRAM_MODE = prevMode; }
  /* 显式 mode 参数优先于显存判定 */
  assert.ok(comfyArguments('D:/runtime', 8188, 'D:/models.yaml', 'high', { vramGb: 12 }).includes('--highvram'));
  assert.equal(comfyArguments('D:/runtime', 8188, 'D:/models.yaml', 'auto', { vramGb: 48 }).includes('--highvram'), false);
  /* 一个环境变量就能关掉自动常驻（新机 A/B 对照用） */
  const prev = process.env.HHAI_COMFYUI_AUTO_HIGHVRAM;
  process.env.HHAI_COMFYUI_AUTO_HIGHVRAM = '0';
  try {
    assert.equal(comfyVramMode(48, ''), 'auto');
    assert.equal(comfyArguments('D:/runtime', 8188, 'D:/models.yaml', undefined, { vramGb: 48 }).includes('--highvram'), false);
  } finally { if (prev === undefined) delete process.env.HHAI_COMFYUI_AUTO_HIGHVRAM; else process.env.HHAI_COMFYUI_AUTO_HIGHVRAM = prev; }
});

test('MOSS keeps local-only serving and external model paths in every mode', () => {
  const args = base('auto');
  assert.deepEqual(args.slice(1, 4), ['--listen', '127.0.0.1', '--port']);
  assert.equal(args.at(-1), 'D:/models.yaml');
  assert.equal(args.includes('--disable-auto-launch'), true);
});

test('the GGUF/video default still evicts so a 12 GB card can hold MiniMax-H3 text encoding', () => {
  /* Without this flag the 32B Q3_K text encoder OOMs at `Allocation on device`, even at 320x256 (verified 2026-11-30). */
  for (const mode of [undefined, 'auto', 'normal', 'low']) {
    assert.equal(base(mode).includes('--disable-smart-memory'), true, `mode ${mode}`);
  }
  /* explicit escape hatch stays available */
  const prev = process.env.HHAI_COMFYUI_SMART_MEMORY;
  process.env.HHAI_COMFYUI_SMART_MEMORY = '1';
  try { assert.equal(base('auto').includes('--disable-smart-memory'), false); }
  finally { if (prev === undefined) delete process.env.HHAI_COMFYUI_SMART_MEMORY; else process.env.HHAI_COMFYUI_SMART_MEMORY = prev; }
});

test('the native int8 paths keep models in memory, while the GGUF encoder still evicts', () => {
  const args = (smartMemory) => comfyArguments('D:/runtime', 8188, 'D:/models.yaml', 'auto', { smartMemory });
  /* the int8_convrot encoder has no GGUF fp32 dequant spike: keeping weights in memory skips the cold load */
  assert.equal(args(true).includes('--disable-smart-memory'), false);
  /* the GGUF text encoder keeps the old eviction behaviour */
  assert.equal(args(false).includes('--disable-smart-memory'), true);
  assert.equal(base('auto').includes('--disable-smart-memory'), true);
  /* an explicit env off switch wins over the per-path request */
  const prev = process.env.HHAI_COMFYUI_SMART_MEMORY;
  process.env.HHAI_COMFYUI_SMART_MEMORY = '0';
  try { assert.equal(args(true).includes('--disable-smart-memory'), true); }
  finally { if (prev === undefined) delete process.env.HHAI_COMFYUI_SMART_MEMORY; else process.env.HHAI_COMFYUI_SMART_MEMORY = prev; }
});

test('pictures keep their weights in memory between runs until a real out-of-memory fallback', () => {
  /* MOSS-Image used to evict after every picture (1.0.9): a 7.3 GB encoder + 5.4 GB DiT were read from disk again
     for each one. The VM/OS releases VRAM at the end of each run; RAM keeps the weights, so the next picture is warm. */
  assert.equal(imageSmartMemory(), true);
});

test('CUDA out-of-memory errors are not misreported as an unavailable GPU', () => {
  assert.match(humanError('torch.OutOfMemoryError: CUDA out of memory'), /显存或内存不够/);
  assert.match(humanError('CUDA driver initialization failed'), /显卡（CUDA）不可用/);
  assert.equal(humanError(null), null);
});

test('the idle release policy is reported, 15 minutes by default, and never negative', () => {
  assert.equal(DEFAULT_IDLE_RELEASE_MS, 15 * 60 * 1000);
  const idle = mossIdleState();
  assert.equal(typeof idle.activeRuns, 'number');
  assert.equal(typeof idle.pendingRelease, 'boolean');
  assert.equal(typeof idle.keepWarm, 'boolean');
  assert.ok(idle.idleReleaseMs === 0 || idle.idleReleaseMs >= 60_000, `unexpected idle delay: ${idle.idleReleaseMs}`);
});

test('the metrics answer has the cold/warm shape the page reads', () => {
  const metrics = mossMetrics();
  assert.ok(Array.isArray(metrics.runs));
  assert.equal(typeof metrics.idle, 'object');
  assert.equal(metrics.cold, null);
  assert.equal(metrics.warm, null);
});

test('video clip is found in every ComfyUI history output format', () => {
  /* ComfyUI 0.46 SaveVideo -> PreviewVideo.as_dict() -> { images: [...], animated: (True,) } */
  const modern = { '15': { images: [{ filename: 'h3_video_00003_.mp4', subfolder: '', type: 'output' }], animated: [true] } };
  assert.equal(findVideoClip(modern)?.filename, 'h3_video_00003_.mp4');
  /* older cores emit gifs / videos */
  assert.equal(findVideoClip({ '15': { gifs: [{ filename: 'old.gif' }] } })?.filename, 'old.gif');
  assert.equal(findVideoClip({ '15': { videos: [{ filename: 'old.mp4' }] } })?.filename, 'old.mp4');
  /* a video container wins over a stray still image in the same images array */
  const mixed = { '9': { images: [{ filename: 'poster.png' }, { filename: 'clip.webm' }] } };
  assert.equal(findVideoClip(mixed)?.filename, 'clip.webm');
  /* nothing usable */
  assert.equal(findVideoClip({}), null);
  assert.equal(findVideoClip({ '9': { images: [{ filename: 42 }] } }), null);
});

test('an oversized picture is refused before any ComfyUI process is started', async () => {
  await assert.rejects(
    () => generateImage({ prompt: 'a red circle', width: 2048, height: 2048 }),
    (e) => e && e.code === 'bad-request',
  );
});

/* ── 生成量化指标线（P0-2 / P0-3 / P0-4，见 docs/plans/OPTIMIZATION-1.0.11-PLAN-2026-12-02.md §2.4）── */

/** 一条运行的骨架，字段与 recordRun 的入参一致。 */
const aRun = (over = {}) => ({
  taskId: 't', promptId: 'p', size: { width: 512, height: 512 }, steps: 20,
  kind: 'image', tier: 'high', seed: 12345, prompt: 'a red circle',
  processCold: false, state: 'done', ...over,
});

test('every run carries the four fields the metrics table needs: kind, tier, seed and prompt', () => {
  const run = mossRunRecord(aRun({ timings: { startedAt: Date.now() - 1000, queuedAt: Date.now() - 900 } }));
  assert.equal(run.kind, 'image');
  assert.equal(run.tier, 'high');
  assert.equal(run.seed, 12345);
  assert.equal(run.prompt, 'a red circle');
  /* 没有的就是空值，不是缺字段：前端按固定形状读，不拿旧字段凑 */
  const bare = mossRunRecord(aRun({ tier: undefined, seed: undefined, prompt: undefined,
    timings: { startedAt: Date.now() - 10, queuedAt: Date.now() - 5 } }));
  assert.equal(bare.tier, '');
  assert.equal(bare.seed, null);
  assert.equal(bare.prompt, '');
  for (const key of ['kind', 'tier', 'seed', 'prompt', 'processCold', 'modelCold', 'cacheHit']) {
    assert.ok(key in bare, `${key} must be there`);
  }
});

test('the cold cost is split: a new process and the weights moved into VRAM are two different things', () => {
  /* 2026-12-02 实测：ComfyUI 进程一直活着，但权重要现搬进显存，那一段是 94,894 ms */
  const queuedAt = Date.now() - 94_894;
  mossComfySaid('loaded completely; 9691.96 MB usable, 8784.35 MB loaded, full load: True');
  const run = mossRunRecord(aRun({
    processCold: false,
    timings: { startedAt: queuedAt - 40, queuedAt, samplingAt: Date.now(), samplingEndAt: Date.now(), doneAt: Date.now() },
  }));
  assert.equal(run.processCold, false, 'the ComfyUI process was already alive');
  assert.equal(run.modelCold, true, 'the weights had to be moved into VRAM this time');
  assert.ok(run.durations.modelLoadMs >= 94_894, `expected about 94,894 ms of weight loading, got ${run.durations.modelLoadMs}`);
  assert.ok(run.durations.modelLoadMs < 94_894 + 5_000, `weight loading should be about 95 s, got ${run.durations.modelLoadMs}`);
  /* 搬权重是「等待」里的一段，不是另一段：不能把 95 秒算成两次等待 */
  assert.ok(run.durations.waitMs >= run.durations.modelLoadMs);
});

test('unloading the weights is not counted as loading them', () => {
  /* 这一次的窗口在过去：别的用例留下的搬权重时刻不能落进来（modelLoads 是模块里共用的） */
  const now = Date.now();
  mossComfySaid('Unloaded partially: 2047.61 MB freed');
  const run = mossRunRecord(aRun({ timings: { startedAt: now - 60_000, queuedAt: now - 60_000, samplingAt: now - 55_000, doneAt: now - 50_000 } }));
  assert.equal(run.modelCold, false);
  assert.equal(run.durations.modelLoadMs, null);
});

test('a run that hit the cache is marked, so 30 ms is never read as a fast generation', () => {
  /* ComfyUI 自己说这次没重算（execution.py:807 发 execution_cached，nodes 是节点号数组） */
  const cached = mossRunRecord(aRun({
    seed: 4242, samplerNode: '7',
    history: { status: { messages: [['execution_cached', { nodes: ['7'] }]] } },
    timings: { startedAt: Date.now() - 30, queuedAt: Date.now() - 25, doneAt: Date.now() },
  }));
  assert.equal(cached.cacheHit, true);
  assert.equal(cached.durations.samplingMs, null, 'a cached run never sampled');

  /* 真跑了一次：不是命中 */
  const real = mossRunRecord(aRun({
    samplerNode: '7', history: { status: { messages: [] } },
    timings: { startedAt: Date.now() - 19_000, queuedAt: Date.now() - 19_000, samplingAt: Date.now() - 1_000, samplingEndAt: Date.now() - 100, doneAt: Date.now() },
  }));
  assert.equal(real.cacheHit, false);
  assert.ok(real.durations.samplingMs > 0);

  /* 没跑成的（失败 / 取消）不算命中 */
  const failed = mossRunRecord(aRun({ state: 'failed', cacheHit: true,
    timings: { startedAt: Date.now() - 30, queuedAt: Date.now() - 25, doneAt: Date.now() } }));
  assert.equal(failed.cacheHit, false);
});

test('an image run and a video run have the same shape, so the table can split them by kind', () => {
  const timings = { startedAt: Date.now() - 100, queuedAt: Date.now() - 90, samplingAt: Date.now() - 70, samplingEndAt: Date.now() - 30, doneAt: Date.now() - 10 };
  const image = mossRunRecord(aRun({ kind: 'image', tier: 'medium', timings }));
  const video = mossRunRecord(aRun({ kind: 'video', tier: 'speed', size: { width: 320, height: 192 }, steps: 8, timings }));
  assert.deepEqual(Object.keys(image).sort(), Object.keys(video).sort());
  assert.equal(image.kind, 'image');
  assert.equal(video.kind, 'video');
  assert.equal(image.tier, 'medium');
  assert.equal(video.tier, 'speed');
});

test('the stage timings of a run are all there', () => {
  const now = Date.now();
  const run = mossRunRecord(aRun({ timings: { startedAt: now - 100, queuedAt: now - 90, samplingAt: now - 70, samplingEndAt: now - 30, doneAt: now - 10 } }));
  assert.deepEqual(Object.keys(run.durations).sort(),
    ['decodeMs', 'modelLoadMs', 'samplingMs', 'startupMs', 'totalMs', 'waitMs']);
  assert.equal(run.durations.startupMs, 10);
  assert.equal(run.durations.waitMs, 20);
  assert.equal(run.durations.samplingMs, 40);
  assert.equal(run.durations.decodeMs, 20);
  assert.ok(run.durations.totalMs >= 100);
});

test('the record that goes out does not carry ComfyUI\'s raw history', () => {
  const run = mossRunRecord(aRun({
    samplerNode: '7', history: { status: { messages: [['execution_cached', { nodes: ['7'] }]] }, outputs: { big: 'payload' } },
    timings: { startedAt: Date.now() - 30, queuedAt: Date.now() - 25, doneAt: Date.now() },
  }));
  assert.equal('history' in run, false);
  assert.equal('samplerNode' in run, false);
});

test('ComfyUI memory margins are bounded and only apply to GPU launches', () => {
  const keys = ['HHAI_COMFYUI_RESERVE_GB', 'HHAI_COMFYUI_HEADROOM_GB'];
  const saved = keys.map(key => process.env[key]);
  try {
    process.env[keys[0]] = '1.25';
    process.env[keys[1]] = '0.5';
    const args = comfyArguments('test', 8188, 'weights.yaml');
    assert.equal(args[args.indexOf('--reserve-vram') + 1], '1.25');
    assert.equal(args[args.indexOf('--vram-headroom') + 1], '0.5');
    assert.ok(!comfyArguments('test', 8188, 'weights.yaml', 'cpu').includes('--reserve-vram'));
    process.env[keys[0]] = '-1';
    assert.ok(!comfyArguments('test', 8188, 'weights.yaml').includes('--reserve-vram'));
  } finally {
    keys.forEach((key, i) => { if (saved[i] == null) delete process.env[key]; else process.env[key] = saved[i]; });
  }
});

test('a library on a local disk is never copied into a weight cache (2026-12-24)', async () => {
  const started = 'HHAI_WEIGHT_CACHE';
  const saved = process.env[started];
  delete process.env[started];
  try {
    /* 库在本机盘：预热只是把同一批文件在本机盘之间再抄一遍（机械盘相对机械盘零收益），所以一次都不该搬 */
    const local = mkdtempSync(join(tmpdir(), 'hhai-local-lib-'));
    const { writePrefs } = await import('./prefs.mjs');
    writePrefs({ imageWeightRoots: [local], weightCacheGB: 14, weightCacheDir: '' });
    const { warmHotWeights, weightWarmState } = await import('./moss.mjs');
    assert.equal(await warmHotWeights(), null);
    assert.equal(weightWarmState().state, 'off');
  } finally {
    if (saved == null) delete process.env[started]; else process.env[started] = saved;
  }
});

test('HHAI_WEIGHT_CACHE 强制开关语义固定：0 恒关、1 恒开、缺省只看是否网络盘', async () => {
  const { weightCacheWorthIt } = await import('./moss.mjs');
  assert.equal(weightCacheWorthIt('0', true), false, '=0 即使网络盘也强制关');
  assert.equal(weightCacheWorthIt('0', false), false);
  assert.equal(weightCacheWorthIt('1', true), true);
  assert.equal(weightCacheWorthIt('1', false), true, '=1 本地盘也允许显式开启 SSD 缓存层');
  assert.equal(weightCacheWorthIt(undefined, true), true, '未设环境变量时网络盘默认开');
  assert.equal(weightCacheWorthIt('', false), false, '未设环境变量时本地盘默认关');
});
