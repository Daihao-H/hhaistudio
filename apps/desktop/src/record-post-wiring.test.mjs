/**
 * 录后处理（降噪 / 水印）在主进程里的接线：读 `main.mjs` 的源码核对，不真起 Electron。
 *
 * 要守住的四件事：
 *   1. 页面的开关能走到 `recordOptions` 的 `post`，再交给 `beginRecording` 的第二参；
 *   2. `beginRecording` 在把结果交出去（`recordState.last` 与 `desktop:record:last`）之前先跑完处理，
 *      否则页面轮询到的"录完了"是一段还没降噪、没水印的片子；
 *   3. 处理失败保留原片，不删已录好的文件；
 *   4. `-af` 只在真有声音时才给（交给 `postArgs` 判断，见 `record-post.test.mjs`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');

test('页面的降噪 / 水印开关进的是 post，不是 Worker 的 job', () => {
  assert.match(main, /import \{ postArgs, probeHasAudioText, videoHeightText \} from '\.\/record-post\.mjs';/);
  assert.match(main, /\} , checked\.post\)|, checked\.post\);/);
  /* job 里那两个键永不出现：job 是整份交给 Worker 的 */
  const job = main.slice(main.indexOf('beginRecording({'), main.indexOf('}, checked.post);'));
  assert.ok(job.includes('...checked.options'));
  assert.ok(!job.includes('denoise'));
  assert.ok(!job.includes('watermark'));
});

test('录完之后先处理，再交出去', () => {
  /* 采集进程拿到的是 job 去掉 camera 之后的那份，再补一份屏幕清单（摄像头是我们自己录的，见 record-camera-wiring.test.mjs） */
  const at = main.indexOf('recordWorker.start({ ...workerJob, displays: recordDisplays() }).then(async (result) => {');
  assert.ok(at > 0, 'the recording promise is still awaited the same way');
  const body = main.slice(at, at + 800);
  assert.match(body, /recordState\.last = await postRecord\(merged, post\);/);
  /* 处理的时间点必须在写 last 的同一条语句里，中间不许先写一次原文 */
  assert.ok(!/recordState\.last = result;/.test(main));
});

test('处理失败留原片：只有成功才删原文件、换上新文件', () => {
  const start = main.indexOf('const postRecord = async (result, post) => {');
  const body = main.slice(start, main.indexOf('const beginRecording = (job, post = {}) => {', start));
  const okAt = body.indexOf('await runProgram(\'ffmpeg\', argv);');
  const rmAt = body.indexOf('rmSync(result.rawPath');
  const errAt = body.indexOf('catch (error) {', okAt);
  assert.ok(okAt > 0 && rmAt > okAt, 'the original is replaced only after ffmpeg exits 0');
  assert.ok(errAt > rmAt, 'the failure branch comes after the replace, so a throw keeps the file');
  assert.match(body, /the recording is kept as it is/);
  /* 半成品不许留在盘上 */
  assert.match(body, /rmSync\(output, \{ force: true \}\)/);
});

test('没有声音的录制不会被 -af 拖死（由 postArgs 决定，见 record-post.test.mjs）', () => {
  assert.match(main, /audio: probeHasAudioText\(probe\),/);
  /* 画面高度读不到时退 1080，水印字号才不会算成 14 */
  assert.match(main, /const height = videoHeightText\(probe\) \?\? 1080;/);
});
