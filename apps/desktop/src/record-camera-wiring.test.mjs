/**
 * 摄像头画中画在主进程里的接线：读源码核对，不真起 Electron，也不真开摄像头（本机没有）。
 *
 * 要守住四件事：
 *   1. 设备列表走我们自己的 ffmpeg 枚举（不是 Worker），没有就是空表；
 *   2. 开录时把设备名交给 beginRecording，但**不**写进 Worker 的 job（job 是整份交给 Worker 的）；
 *   3. 人像另录一条，跟录屏一起停，然后叠到右下角，叠完才降噪/水印；
 *   4. 人像那条没录成、叠失败，成片照常交出去。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
const preload = readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');

test('设备列表：ffmpeg 的 dshow 枚举，页面能问到', () => {
  assert.match(main, /import \{ cameraCaptureArgs, cameraOverlayArgs, parseCameraDevices, shouldOverlay, videoSizeText \} from '\.\/record-camera\.mjs';/);
  assert.match(main, /spawn\('ffmpeg', \['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'\]/);
  assert.match(main, /cameras: parseCameraDevices\(said\)/);
  assert.match(main, /ipcMain\.handle\('desktop:record:cameras'/);
  assert.match(preload, /cameras: \(\) => ipcRenderer\.invoke\('desktop:record:cameras'\)/);
});

test('开录：设备名进 job 的 camera，但不进 Worker 的 job 文件', () => {
  const start = main.indexOf("ipcMain.handle('desktop:record:start'");
  const body = main.slice(start, main.indexOf("ipcMain.handle('desktop:record:displays'", start));
  assert.match(body, /const camera = typeof opts\?\.camera === 'string' && opts\.camera\.trim\(\) \? opts\.camera\.trim\(\) : null;/);
  assert.match(body, /\.\.\.\(camera \? \{ camera \} : \{\}\),/);
  assert.match(main, /const \{ camera: _camera, \.\.\.workerJob \} = job;/);
  /* 采集进程还要知道屏在哪（区域要落到正确的那块屏上），所以整份 job 后面补一份屏幕清单 */
  assert.match(main, /recordWorker\.start\(\{ \.\.\.workerJob, displays: recordDisplays\(\) \}\)/);
});

test('人像跟录屏一起停，叠上去之后才降噪/水印', () => {
  const begin = main.indexOf('const beginRecording = (job, post = {}) => {');
  const body = main.slice(begin, main.indexOf('/* 内部验证入口', begin));
  assert.match(body, /cameraRun = spawn\('ffmpeg', cameraCaptureArgs\(\{ device: cameraDevice, out: cameraPath, fps: Number\(job\.fps\) \|\| 30 \}\)/);
  /* 两条停止路径都要停人像：页面的停止与悬浮条 */
  assert.equal((body.match(/stopCamera\(\); recordWorker\?\.stop\(\);/g) ?? []).length, 2);
  assert.match(body, /stopCamera\(\);\s*\n\s*await cameraSettled\(\);\s*\n\s*const merged = await mergeCamera\(result, cameraPath\);\s*\n\s*recordState\.last = await postRecord\(merged, post\);/);
});

test('人像没录成 / 叠失败：成片照常交，原片不动', () => {
  const at = main.indexOf('const mergeCamera = async (result, cameraPath) => {');
  assert.ok(at > 0);
  const body = main.slice(at, main.indexOf('const beginRecording = (job, post = {}) => {', at));
  assert.match(body, /if \(!shouldOverlay\(\{ cameraPath, exists: existsSync, size: \(path\) => statSync\(path\)\.size \}\)\)/);
  assert.match(body, /the recording is kept as it is/);
  assert.match(body, /if \(!argv\) \{[\s\S]{0,120}return result;/);
  /* 叠成功才换文件，并且删掉那条临时人像 */
  assert.match(body, /await runProgram\('ffmpeg', argv\);[\s\S]{0,200}renameSync\(output, result\.rawPath\);/);
  assert.match(body, /rmSync\(cameraPath, \{ force: true \}\)/);
});
