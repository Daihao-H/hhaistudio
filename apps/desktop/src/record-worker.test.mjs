import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RecordWorker, capturePlan, captureRequest, resolveSamplerExe, resolveWorkerExe, telemetry,
} from './record-worker.mjs';

/**
 * 假采集进程：契约照 native/wgc-capture/src/main.cpp ——
 *   · argv[1] 是**整份 JSON**（不是文件路径）
 *   · stdout 走 NDJSON 事件，stdin 收到 stop 行才收尾
 *   · 收尾时把"录出来的文件"写出来（否则客户端会当成"没写出内容"报错）
 */
const FAKE_HELPER = `
import fs from 'node:fs';
const config = JSON.parse(process.argv[2]);
if (process.env.RECORD_TEST_REQUEST_COPY) fs.writeFileSync(process.env.RECORD_TEST_REQUEST_COPY, JSON.stringify(config));
if (process.env.RECORD_TEST_MODE === 'fail') {
  process.stderr.write('ERROR: Could not enable per-monitor-v2 DPI awareness\\n');
  process.exit(1);
}
console.log(JSON.stringify({ event: 'ready', schemaVersion: 2 }));
console.log(JSON.stringify({ event: 'capture-backend', backend: 'wgc' }));
console.log(JSON.stringify({ event: 'capture-region', captureWidth: 2560, captureHeight: 1440, x: config.cropX, y: config.cropY, width: config.cropWidth, height: config.cropHeight }));
console.log(JSON.stringify({ event: 'encoder-selection', video: 'default', videoRuntime: 'hardware', videoEncoderRuntime: 'hardware' }));
console.log('Recording started');
console.log(JSON.stringify({ event: 'recording-started', schemaVersion: 2 }));
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  /* 暂停/继续：真 helper 会回这两个事件（stdin 收 pause/resume，见 native/wgc-capture/src/main.cpp） */
  if (buf.includes('pause\\n')) {
    buf = buf.replace('pause\\n', '');
    console.log(JSON.stringify({ event: 'recording-paused', schemaVersion: 2 }));
  }
  if (buf.includes('resume\\n')) {
    buf = buf.replace('resume\\n', '');
    console.log(JSON.stringify({ event: 'recording-resumed', schemaVersion: 2 }));
  }
  if (!buf.includes('stop')) return;
  fs.mkdirSync(config.outputPath.replace(/[\\\\/][^\\\\/]+$/, ''), { recursive: true });
  fs.writeFileSync(config.outputPath, Buffer.alloc(1024, 1));
  console.log(JSON.stringify({ event: 'recording-stopped', schemaVersion: 2, screenPath: config.outputPath }));
  process.exit(0);
});
`;

/** 假光标采样器：`cursor-sampler <intervalMs>`，每行一条 type=sample 的 NDJSON，stdout 断了就退 */
const FAKE_SAMPLER = `
import fs from 'node:fs';
const base = Number(process.env.RECORD_TEST_CLOCK_MS || Date.now());
const rows = JSON.parse(process.env.RECORD_TEST_SAMPLES || '[]');
/* 一次性写完再退：测的是客户端怎么收，不是采样的节奏 */
for (const [dx, x, y, pressed] of rows) {
  process.stdout.write(JSON.stringify({ type: 'sample', timestampMs: base + dx, x, y, visible: true, handle: '0x1', cursorType: 'arrow', leftButtonDown: pressed === true, leftButtonPressed: pressed === true, leftButtonReleased: false, bounds: null, asset: null }) + '\\n');
}
fs.writeSync(1, '');
setTimeout(() => process.exit(0), 600);
`;

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-record-'));
  const helper = join(dir, 'fake-helper.mjs');
  const sampler = join(dir, 'fake-sampler.mjs');
  writeFileSync(helper, FAKE_HELPER);
  writeFileSync(sampler, FAKE_SAMPLER);
  return {
    dir,
    helper,
    sampler,
    requestCopy: join(dir, 'request-copy.json'),
    outputPath: join(dir, 'out', 'screen.mp4'),
    timelineOutPath: join(dir, 'out', 'timeline.json'),
    displays: [
      { id: '1', index: 1, x: 0, y: 0, width: 2560, height: 1440, primary: true },
      { id: '2', index: 2, x: -1920, y: 0, width: 1920, height: 1080, primary: false },
    ],
  };
};

const until = (worker, type) => new Promise((resolve) => {
  const off = worker.on((e) => {
    if (e.type !== type) return;
    off();
    resolve(e);
  });
});

test('resolveWorkerExe / resolveSamplerExe 指向随包的采集 helper', () => {
  assert.equal(
    resolveWorkerExe('C:\\x\\resources'),
    join('C:\\x\\resources', 'wgc-capture', 'wgc-capture.exe'),
  );
  assert.equal(
    resolveSamplerExe(join('C:\\x\\resources', 'wgc-capture', 'wgc-capture.exe')),
    join('C:\\x\\resources', 'wgc-capture', 'cursor-sampler.exe'),
  );
});

test('capturePlan：整屏走主屏，区域换算成那块屏内的裁剪矩形', () => {
  const screens = [
    { index: 1, x: 0, y: 0, width: 2560, height: 1440, primary: true },
    { index: 2, x: -1920, y: 0, width: 1920, height: 1080 },
  ];
  assert.deepEqual(capturePlan({ displays: screens }), {
    display: screens[0],
    crop: { x: 0, y: 0, w: 2560, h: 1440 },
    full: true,
    bounds: true,
  });
  /* 没有屏幕清单：不编一块假屏，让采集进程自己用主屏（bounds:false） */
  const blind = capturePlan({ region: { x: 10, y: 20, w: 100, h: 100 } });
  assert.equal(blind?.bounds, false);
  assert.deepEqual(blind?.crop, { x: 10, y: 20, w: 100, h: 100 });
  /* 左屏的区域：裁剪矩形是屏内坐标，x 从 0 起算，不是虚拟桌面的 -1920 */
  const left = capturePlan({ displays: screens, region: { x: -1800, y: 100, w: 800, h: 601 } });
  assert.equal(left?.display.index, 2);
  assert.deepEqual(left?.crop, { x: 120, y: 100, w: 800, h: 600 });
  assert.equal(left?.full, false);
  /* 跨屏时归覆盖面积大的那块；钳在屏内，宽高按偶数向下取整 */
  const crossing = capturePlan({ displays: screens, region: { x: 2400, y: 1400, w: 400, h: 300 } });
  assert.equal(crossing?.display.index, 1);
  assert.deepEqual(crossing?.crop, { x: 2400, y: 1400, w: 160, h: 40 });
});

test('captureRequest 把区域、声音开关与裁剪标记按 helper 的键名写全', () => {
  const plan = capturePlan({
    displays: [{ index: 2, x: -1920, y: 0, width: 1920, height: 1080 }],
    region: { x: -1800, y: 100, w: 800, h: 600 },
  });
  const request = captureRequest({ fps: 60, captureSystemAudio: true, captureMicrophone: false, includeCursor: false }, plan, 'C:\\rec\\screen.mp4');
  assert.equal(request.outputPath, 'C:\\rec\\screen.mp4');
  assert.equal(request.displayId, 2);
  assert.equal(request.displayX, -1920);
  assert.equal(request.videoWidth, 800);
  assert.equal(request.videoHeight, 600);
  assert.equal(request.fps, 60);
  assert.equal(request.captureSystemAudio, true);
  assert.equal(request.captureMic, false);
  assert.equal(request.captureCursor, false);
  assert.equal(request.hasCrop, true);
  assert.equal(request.cropX, 120);
});

test('telemetry 把屏幕坐标换成框内坐标，按下只记一次点击，框外按边钳住', () => {
  const rows = [
    { timestampMs: 1000, x: 100, y: 200, cursorType: 'arrow', leftButtonPressed: false },
    { timestampMs: 1033, x: 120, y: 210, cursorType: 'arrow', leftButtonPressed: true },
    { timestampMs: 1066, x: 121, y: 211, cursorType: 'arrow', leftButtonPressed: true },
    { timestampMs: 1099, x: 5, y: 5, cursorType: null, leftButtonPressed: false },
  ];
  const { samples, clicks } = telemetry(rows, { startMs: 1000, crop: { x: 100, y: 100, w: 100, h: 100 }, cursorTypes: new Map() });
  assert.deepEqual(samples, [
    [0, 0, 99, -1, 0, 0],
    [33, 20, 99, -1, 0, 0],
    [66, 21, 99, -1, 0, 0],
    [99, 0, 0, -1, 0, 0],
  ]);
  assert.deepEqual(clicks, [[33, 20, 99, 0]]);
});

test('start 拉起采集与采样两个进程，写出 timeline.json（光标/点击/推镜都在里面）', async () => {
  const f = fixture();
  process.env.RECORD_TEST_REQUEST_COPY = f.requestCopy;
  /* 3 秒的停留：光标在 (300,300) 附近不动，中间点一下 → 一段推镜。
     采样器用系统时钟（真实 cursor-sampler 就是），偏移从 1 s 起，避开"拉起进程 → recording-started"那一小段 */
  const samples = [];
  for (let ms = 0; ms <= 3000; ms += 33) samples.push([1000 + ms, 300 + (ms % 2), 300, ms === 1485]);
  process.env.RECORD_TEST_SAMPLES = JSON.stringify(samples);
  try {
    const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
    /** @type {string[]} */
    const events = [];
    worker.on((e) => events.push(e.type));
    const done = worker.start({
      outputPath: f.outputPath,
      timelineOutPath: f.timelineOutPath,
      displays: f.displays,
      fps: 30,
      includeCursor: true,
    });
    await until(worker, 'recording');
    assert.equal(worker.running, true);
    worker.stop();
    const result = await done;
    assert.deepEqual(events, ['ready', 'recording', 'done']);
    assert.equal(worker.running, false);
    assert.equal(result.rawPath, f.outputPath);
    assert.equal(result.timelinePath, f.timelineOutPath);
    assert.equal(result.keysPath, '');
    assert.ok(result.cursorSamples > 80, `cursorSamples=${result.cursorSamples}`);
    assert.equal(result.clickEvents, 1);
    assert.ok(result.zoomSegments >= 1, `zoomSegments=${result.zoomSegments}`);

    /* 采集进程收到的就是整屏请求（没给区域） */
    const request = JSON.parse(readFileSync(f.requestCopy, 'utf8'));
    assert.equal(request.schemaVersion, 2);
    assert.equal(request.sourceType, 'display');
    assert.equal(request.hasCrop, false);

    const timeline = JSON.parse(readFileSync(f.timelineOutPath, 'utf8'));
    assert.equal(timeline.schemaVersion, 2);
    assert.equal(timeline.timeline.sourceWidth, 2560);
    assert.equal(timeline.timeline.sourceHeight, 1440);
    assert.equal(timeline.timeline.fps, 30);
    assert.equal(timeline.timeline.config.backend, 'wgc');
    assert.equal(timeline.timeline.config.encoder, 'hardware');
    assert.equal(timeline.timeline.config.source, 'wgc-capture');
    assert.ok(timeline.timeline.cursorSamples.length > 80);
    assert.equal(timeline.timeline.clickEvents.length, 1);
    assert.ok(timeline.timeline.zoomSegments.length >= 1);
    assert.equal(timeline.timeline.zoomSegments[0].enabled, true);
    assert.ok(timeline.timeline.zoomSegments[0].endMs > timeline.timeline.zoomSegments[0].startMs);
  } finally {
    delete process.env.RECORD_TEST_REQUEST_COPY;
    delete process.env.RECORD_TEST_SAMPLES;
  }
});

test('暂停/继续：stdin 走 pause、resume，时间轴记下暂停段且片长不含它', async () => {
  const f = fixture();
  const samples = [];
  for (let ms = 0; ms <= 1200; ms += 33) samples.push([1000 + ms, 300, 300, false]);
  process.env.RECORD_TEST_SAMPLES = JSON.stringify(samples);
  try {
    const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
    /** @type {string[]} */
    const events = [];
    worker.on((e) => events.push(e.type));
    const done = worker.start({
      outputPath: f.outputPath,
      timelineOutPath: f.timelineOutPath,
      displays: f.displays,
      fps: 30,
      includeCursor: true,
    });
    await until(worker, 'recording');
    /* 没开录之前按不算数、重复按也不再发：pause() 自己管这个面 */
    assert.equal(worker.paused, false);
    assert.equal(worker.pause(), true);
    assert.equal(worker.paused, true);
    assert.equal(worker.pause(), false, '按第二次不再发 pause');
    assert.equal(worker.resume(), true);
    assert.equal(worker.paused, false);
    assert.equal(worker.resume(), false, '没停着就不发 resume');
    worker.stop();
    const result = await done;

    assert.deepEqual(events, ['ready', 'recording', 'paused', 'resumed', 'done']);
    assert.equal(worker.running, false);
    assert.ok(result.durationMs >= 0);

    const timeline = JSON.parse(readFileSync(f.timelineOutPath, 'utf8'));
    /* 暂停段进了元数据（剪辑页拿它画断点），且不进成片时长 */
    assert.equal(timeline.timeline.pausedIntervals.length, 1);
    assert.equal(timeline.timeline.config.pausedCount, 1);
    const span = timeline.timeline.pausedIntervals[0];
    assert.ok(span.endMs >= span.startMs, `span=${JSON.stringify(span)}`);
  } finally {
    delete process.env.RECORD_TEST_SAMPLES;
  }
});

test('区域录制：请求里带裁剪标记，元数据尺寸是裁剪后的', async () => {
  const f = fixture();
  process.env.RECORD_TEST_REQUEST_COPY = f.requestCopy;
  try {
    const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
    const done = worker.start({
      outputPath: f.outputPath,
      timelineOutPath: f.timelineOutPath,
      displays: f.displays,
      region: { x: -1800, y: 100, w: 800, h: 600 },
      captureSystemAudio: true,
      captureMicrophone: false,
    });
    await until(worker, 'recording');
    worker.stop();
    await done;
    const request = JSON.parse(readFileSync(f.requestCopy, 'utf8'));
    assert.equal(request.hasCrop, true);
    assert.equal(request.cropX, 120);
    assert.equal(request.cropY, 100);
    assert.equal(request.cropWidth, 800);
    assert.equal(request.cropHeight, 600);
    assert.equal(request.displayX, -1920);
    assert.equal(request.captureSystemAudio, true);
    const timeline = JSON.parse(readFileSync(f.timelineOutPath, 'utf8'));
    assert.equal(timeline.timeline.sourceWidth, 800);
    assert.equal(timeline.timeline.sourceHeight, 600);
    assert.equal(timeline.timeline.regionX, -1800);
    assert.equal(timeline.timeline.regionY, 100);
  } finally {
    delete process.env.RECORD_TEST_REQUEST_COPY;
  }
});

test('采集进程非零退出：start 抛出它的 ERROR 行，不留运行状态', async () => {
  const f = fixture();
  process.env.RECORD_TEST_MODE = 'fail';
  try {
    const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
    await assert.rejects(
      worker.start({ outputPath: f.outputPath, timelineOutPath: f.timelineOutPath, displays: f.displays }),
      (error) => /DPI awareness/.test(error.message) && /exited with code 1/.test(error.message),
    );
    assert.equal(worker.running, false);
    assert.equal(existsSync(f.timelineOutPath), false);
  } finally {
    delete process.env.RECORD_TEST_MODE;
  }
});

test('采集进程退出但没写出文件：当作失败，不交一份空片', async () => {
  const f = fixture();
  /* 把输出目录换成不可写的名字，helper 的 writeFileSync 会抛，于是"文件不存在" */
  const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
  const bad = { ...f, outputPath: join(f.dir, 'missing-dir', 'screen.mp4') };
  process.env.RECORD_TEST_MODE = 'noop';
  try {
    /* 用一个只会 ready 然后等 stop 的 helper：正常退出但不写文件 */
    const quiet = join(f.dir, 'quiet-helper.mjs');
    writeFileSync(quiet, `
console.log(JSON.stringify({ event: 'ready' }));
setTimeout(() => process.exit(0), 50);
`);
    const one = new RecordWorker(quiet, { samplerPath: f.sampler });
    await assert.rejects(
      one.start({ outputPath: bad.outputPath, timelineOutPath: bad.timelineOutPath, displays: f.displays }),
      /wrote no file/,
    );
    assert.equal(worker.running, false);
  } finally {
    delete process.env.RECORD_TEST_MODE;
  }
});

test('倒计时按秒等，数完才拉采集进程', async () => {
  const f = fixture();
  const worker = new RecordWorker(f.helper, { samplerPath: f.sampler });
  const startedAt = Date.now();
  const done = worker.start({ outputPath: f.outputPath, timelineOutPath: f.timelineOutPath, displays: f.displays, countdown: 1 });
  await until(worker, 'recording');
  const waited = Date.now() - startedAt;
  worker.stop();
  await done;
  assert.ok(waited >= 1000, `waited=${waited}`);
});
