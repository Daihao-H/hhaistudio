import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecordWorker, resolveWorkerExe } from './record-worker.mjs';

/** 按附录 C 的 JSON 行协议说话的假 Worker；收到 stdin 的 stop 行才收尾 */
const FAKE_WORKER = `
import fs from 'node:fs';
const args = process.argv.slice(2);
const jobArg = args.find((a) => a.startsWith('--job='));
const jobPath = jobArg ? jobArg.slice('--job='.length) : '';
if (process.env.RECORD_TEST_JOB_COPY && jobPath) fs.copyFileSync(jobPath, process.env.RECORD_TEST_JOB_COPY);
if (process.env.RECORD_TEST_MODE === 'fail') {
  process.stderr.write('capture device unavailable\\n');
  process.exit(3);
}
console.log(JSON.stringify({ event: 'ready' }));
console.log(JSON.stringify({ event: 'recording', epochWallMs: 1700000000000 }));
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  if (!buf.includes('stop')) return;
  console.log(JSON.stringify({
    event: 'done', rawPath: 'C:\\\\rec\\\\raw.mp4', timelinePath: 'C:\\\\rec\\\\timeline.json',
    keysPath: 'C:\\\\rec\\\\keys.json', durationMs: 1234, cursorSamples: 50,
    clickEvents: 2, zoomSegments: 3,
  }));
  process.exit(0);
});
`;

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-record-'));
  const fake = join(dir, 'fake-worker.mjs');
  writeFileSync(fake, FAKE_WORKER);
  return {
    dir,
    fake,
    jobCopy: join(dir, 'job-copy.json'),
    outputPath: join(dir, 'out', 'raw.mp4'),
    timelineOutPath: join(dir, 'out', 'timeline.json'),
    keysOutPath: join(dir, 'out', 'keys.json'),
  };
};

test('resolveWorkerExe finds the bundled worker beside the archive', () => {
  assert.equal(resolveWorkerExe('C:\\x\\resources'), join('C:\\x\\resources', 'tools3000-worker', 'Tools3000.exe'));
});

test('start writes the job file with studioMode and countdown 0 by default', async () => {
  const f = fixture();
  process.env.RECORD_TEST_JOB_COPY = f.jobCopy;
  try {
    const worker = new RecordWorker(f.fake);
    const done = worker.start({ outputPath: f.outputPath, timelineOutPath: f.timelineOutPath, keysOutPath: f.keysOutPath });
    await new Promise((resolve) => worker.on((e) => { if (e.type === 'recording') resolve(undefined); }));
    worker.stop();
    await done;
    const job = JSON.parse(readFileSync(f.jobCopy, 'utf8'));
    assert.equal(job.studioMode, true);
    assert.equal(job.countdown, 0);
    assert.equal(job.outputPath, f.outputPath);
    assert.equal(job.timelineOutPath, f.timelineOutPath);
  } finally {
    delete process.env.RECORD_TEST_JOB_COPY;
  }
});

test('ready / recording / done arrive, and stop is what lets it finish', async () => {
  const f = fixture();
  const worker = new RecordWorker(f.fake);
  /** @type {string[]} */
  const events = [];
  worker.on((e) => events.push(e.type));
  const done = worker.start({ outputPath: f.outputPath, timelineOutPath: f.timelineOutPath, keysOutPath: f.keysOutPath });
  await new Promise((resolve) => worker.on((e) => { if (e.type === 'recording') resolve(undefined); }));
  assert.equal(worker.running, true);
  worker.stop();
  const result = await done;
  assert.deepEqual(events, ['ready', 'recording', 'done']);
  assert.equal(worker.running, false);
  assert.deepEqual(result, {
    rawPath: 'C:\\rec\\raw.mp4', timelinePath: 'C:\\rec\\timeline.json', keysPath: 'C:\\rec\\keys.json',
    durationMs: 1234, cursorSamples: 50, clickEvents: 2, zoomSegments: 3,
  });
});

test('the job file carries the area and the sound switches the panel chose', async () => {
  const f = fixture();
  process.env.RECORD_TEST_JOB_COPY = f.jobCopy;
  try {
    const worker = new RecordWorker(f.fake);
    const done = worker.start({
      outputPath: f.outputPath,
      timelineOutPath: f.timelineOutPath,
      keysOutPath: f.keysOutPath,
      region: { x: -1920, y: 0, w: 640, h: 480 },
      captureSystemAudio: true,
      captureMicrophone: false,
    });
    await new Promise((resolve) => worker.on((e) => { if (e.type === 'recording') resolve(undefined); }));
    worker.stop();
    await done;
    const job = JSON.parse(readFileSync(f.jobCopy, 'utf8'));
    assert.deepEqual(job.region, { x: -1920, y: 0, w: 640, h: 480 });
    assert.equal(job.captureSystemAudio, true);
    assert.equal(job.captureMicrophone, false);
  } finally {
    delete process.env.RECORD_TEST_JOB_COPY;
  }
});

test('a worker that exits non-zero makes start throw with its stderr', async () => {
  const f = fixture();
  process.env.RECORD_TEST_MODE = 'fail';
  try {
    const worker = new RecordWorker(f.fake);
    await assert.rejects(
      worker.start({ outputPath: f.outputPath, timelineOutPath: f.timelineOutPath }),
      (error) => /exited with code 3/.test(error.message) && /capture device unavailable/.test(error.message),
    );
    assert.equal(worker.running, false);
  } finally {
    delete process.env.RECORD_TEST_MODE;
  }
});
