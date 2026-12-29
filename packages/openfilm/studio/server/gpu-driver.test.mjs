// @ts-check
/**
 * gpu-driver.mjs：本机 NVIDIA 驱动号怎么读、什么时候该说话。
 *
 * 2026-12-29 那台新装机（Quadro RTX 8000，驱动只到 CUDA 11.7）四个引擎一起坏，报的是四句不相干的话；
 * 这个模块的存在就是为了让它们说同一句。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_DRIVER_MAJOR, driverMajor, driverNoteForSaid, driverShortfallNote, nvidiaDriver, parseDriverAnswer, resetDriverCache } from './gpu-driver.mjs';

test('nvidia-smi 的两列读成驱动号与它支持的 CUDA 版本', () => {
  assert.deepEqual(parseDriverAnswer('516.94, 11.7\n'), { driver: '516.94', cuda: '11.7' });
  assert.deepEqual(parseDriverAnswer('597.16, 13.0'), { driver: '597.16', cuda: '13.0' });
  /* 没装驱动时 nvidia-smi 给 N/A：驱动号还在，CUDA 版本如实留空 */
  assert.deepEqual(parseDriverAnswer('581.94, N/A'), { driver: '581.94', cuda: '' });
  /* 多卡取第一张 */
  assert.deepEqual(parseDriverAnswer('580.88, 13.0\r\n580.88, 13.0'), { driver: '580.88', cuda: '13.0' });
  /* 问不到就返回 null，不猜 */
  assert.equal(parseDriverAnswer(''), null);
  assert.equal(parseDriverAnswer('N/A, N/A'), null);
  assert.equal(parseDriverAnswer('no devices were found'), null);
});

test('驱动号的大小版本，拿来跟门槛比', () => {
  assert.equal(driverMajor('516.94'), 516);
  assert.equal(driverMajor('597.16'), 597);
  assert.equal(driverMajor('581.94'), 581);
  assert.equal(driverMajor(''), 0);
  assert.equal(driverMajor('N/A'), 0);
  assert.equal(MIN_DRIVER_MAJOR, 580);
});

test('够 580 不说话；不够就把「本机多少、要多少、去哪装」说成一句', () => {
  /* 这台新装机的真身：R515 时代，CUDA 11.7 */
  const old = driverShortfallNote({ driver: '516.94', cuda: '11.7' });
  assert.match(old, /516\.94/);
  assert.match(old, /CUDA 11\.7/);
  assert.match(old, /580/);
  assert.match(old, /nvidia\.com/);
  /* 刚好到线、超过线：都不说话 */
  assert.equal(driverShortfallNote({ driver: '580.88', cuda: '13.0' }), '');
  assert.equal(driverShortfallNote({ driver: '597.16', cuda: '13.0' }), '');
  /* 问不到驱动（没有 N 卡 / nvidia-smi 不在）时不能瞎说一句 NVIDIA 的话 */
  assert.equal(driverShortfallNote(null), '');
  assert.equal(driverShortfallNote({ driver: '', cuda: '' }), '');
  /* CUDA 12 那条线（576.52）对 ACE 自己够，但对整链仍低于 580：句子仍要出，只是门槛可调 */
  assert.equal(driverShortfallNote({ driver: '576.52', cuda: '12.9' }, { need: 525 }), '');
  assert.match(driverShortfallNote({ driver: '576.52', cuda: '12.9' }), /580/);
});

test('报错正文已经在说驱动太旧，才把本机驱动号补上', () => {
  const info = { driver: '516.94', cuda: '11.7' };
  /* ComfyUI / torch 的原话 */
  assert.match(driverNoteForSaid('RuntimeError: The NVIDIA driver on your system is too old (found version 11070).', info), /516\.94/);
  /* 端口被占这种话不该带驱动 */
  assert.equal(driverNoteForSaid('[Errno 10048] error while attempting to bind on address 127.0.0.1:7870', info), '');
  assert.equal(driverNoteForSaid('', info), '');
  /* 驱动够新时不追加 */
  assert.equal(driverNoteForSaid('driver on your system is too old', { driver: '597.16', cuda: '13.0' }), '');
});

test('nvidiaDriver 缓存 60 秒，问不到就是 null（这台机器上真跑一次 nvidia-smi）', () => {
  resetDriverCache();
  /* 注入一个假的读取器：不真去 spawn，测的是解析与缓存这两段 */
  let called = 0;
  const fake = () => { called += 1; return '516.94, 11.7'; };
  assert.deepEqual(nvidiaDriver({ run: fake }), { driver: '516.94', cuda: '11.7' });
  assert.deepEqual(nvidiaDriver({ run: fake }), { driver: '516.94', cuda: '11.7' });
  assert.equal(called, 1, '60 秒内不再问第二次');
  assert.deepEqual(nvidiaDriver({ run: fake, fresh: true }), { driver: '516.94', cuda: '11.7' });
  assert.equal(called, 2, 'fresh 时重问');
  resetDriverCache();
  assert.equal(nvidiaDriver({ run: () => null }), null);
  resetDriverCache();
});
