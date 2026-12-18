import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CAMERA_MIN_WIDTH, cameraCaptureArgs, cameraOverlayArgs, parseCameraDevices, shouldOverlay } from './record-camera.mjs';

/* 本机真跑 `ffmpeg -list_devices true -f dshow -i dummy` 的原样输出：没有摄像头，只有两张声卡 */
const NO_CAMERA = [
  '[in#0 @ 00000245f60539c0] Could not enumerate video devices (or none found).',
  '[in#0 @ 00000245f60539c0] "Analogue 1 + 2 (Focusrite USB Audio)" (audio)',
  '[in#0 @ 00000245f60539c0]   Alternative name "@device_cm_{33D9A762}\\wave_{F6A5D072}"',
  '[in#0 @ 00000245f60539c0] "麦克风阵列 (UU远程虚拟音频设备)" (audio)',
  '[in#0 @ 00000245f60539c0]   Alternative name "@device_cm_{33D9A762}\\wave_{928E5E91}"',
  'Error opening input file dummy.',
].join('\r\n');

/* 老格式（分段）：一段 video、一段 audio */
const CLASSIC = [
  '[dshow @ 0000] DirectShow video devices (some may be both video and audio devices)',
  '[dshow @ 0000]  "Integrated Camera"',
  '[dshow @ 0000]     Alternative name "@device_pnp_\\\\?\\usb#vid_13d3&pid_5406"',
  '[dshow @ 0000]  "USB2.0 HD UVC WebCam"',
  '[dshow @ 0000] DirectShow audio devices',
  '[dshow @ 0000]  "Microphone (Realtek(R) Audio)"',
].join('\n');

/* 新格式（逐行标类型）：两台摄像头，名字里有括号与空格 */
const TAGGED = [
  '[in#0 @ 0000] "HD WebCam (1)" (video)',
  '[in#0 @ 0000]   Alternative name "@device_pnp_\\\\?\\usb#vid_046d"',
  '[in#0 @ 0000] "OBS Virtual Camera" (video)',
  '[in#0 @ 0000] "麦克风阵列 (Realtek(R) Audio)" (audio)',
].join('\n');

test('枚举：本机没有摄像头时是空表（不编一个出来）', () => {
  assert.deepEqual(parseCameraDevices(NO_CAMERA), []);
  assert.deepEqual(parseCameraDevices(''), []);
  assert.deepEqual(parseCameraDevices(null), []);
});

test('枚举：老格式按段落认，别名行不算第二台', () => {
  assert.deepEqual(parseCameraDevices(CLASSIC), ['Integrated Camera', 'USB2.0 HD UVC WebCam']);
});

test('枚举：新格式按行尾的 (video) 认，声音设备不算', () => {
  assert.deepEqual(parseCameraDevices(TAGGED), ['HD WebCam (1)', 'OBS Virtual Camera']);
});

test('另录一条人像：名字带空格或括号时整段加引号', () => {
  const args = cameraCaptureArgs({ device: 'HD WebCam (1)', out: 'C:\\t\\camera.mp4', fps: 30 });
  assert.ok(args.includes('-f') && args.includes('dshow'));
  assert.equal(args[args.indexOf('-i') + 1], 'video="HD WebCam (1)"');
  assert.equal(args[args.length - 1], 'C:\\t\\camera.mp4');
  /* 不传设备就是不给录，不猜一个默认摄像头 */
  assert.throws(() => cameraCaptureArgs({ device: '  ', out: 'x.mp4' }));
});

test('叠人像：右下角、宽 18%、偶数列，声音照搬且可有可无', () => {
  const args = cameraOverlayArgs({ screen: 'screen.mp4', camera: 'camera.mp4', out: 'merged.mp4', width: 5120, height: 1440 });
  const filter = args[args.indexOf('-filter_complex') + 1];
  /* 5120 × 0.18 = 921.6 → 922（偶数列，libx264 要偶数宽） */
  assert.match(filter, /\[1:v\]scale=w=922:h=-2\[pip\]/);
  assert.match(filter, /overlay=x=W-w-24:y=H-h-24:eof_action=pass:shortest=0\[outv\]/);
  assert.ok(args.includes('0:a?'));
  assert.ok(args.includes('copy'));
  /* 画幅未知时不给参数：宽度要先 probe，猜一个就会把人像糊满屏 */
  assert.equal(cameraOverlayArgs({ screen: 's', camera: 'c', out: 'o', width: 0, height: 900 }), null);
  /* 窄画面也留得住最小宽度 */
  const narrow = cameraOverlayArgs({ screen: 's', camera: 'c', out: 'o', width: 300, height: 200 });
  assert.match(narrow[narrow.indexOf('-filter_complex') + 1], new RegExp(`w=${CAMERA_MIN_WIDTH}:`));
});

test('人像没录成就不叠，成片照常交出', () => {
  assert.equal(shouldOverlay({ cameraPath: null }), false);
  assert.equal(shouldOverlay({ cameraPath: 'camera.mp4', exists: () => false }), false);
  assert.equal(shouldOverlay({ cameraPath: 'camera.mp4', exists: () => true, size: () => 0 }), false);
  assert.equal(shouldOverlay({ cameraPath: 'camera.mp4', exists: () => true, size: () => 1024 }), true);
});
