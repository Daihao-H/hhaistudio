// @ts-check
/**
 * 非本平台原生库剔除的门禁（scripts/prune-foreign-native.mjs）：装机包里只留本平台的原生库。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { binaryTarget, planForeignNative, pruneForeignNative, scanForeignNative } from './prune-foreign-native.mjs';

/**
 * 一个假的 stage：把要测的目录摆进去。
 * @param {string[][]} dirs 每个元素是相对路径
 * @param {string[][]} [files] 每个元素是 [相对路径, 内容]
 * @returns {string}
 */
function makeStage(dirs, files = []) {
  const root = mkdtempSync(join(tmpdir(), 'prune-native-'));
  for (const dir of dirs) {
    mkdirSync(join(root, ...dir.split('/')), { recursive: true });
  }
  for (const [path, content] of files) {
    const full = join(root, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

/** 一个 PE（Windows）文件：MZ 头 + e_lfanew 指过去的 PE 头（含机器类型）。 */
function pe(arch = 'x64') {
  const lfanew = 0x80;
  const buf = Buffer.alloc(lfanew + 6);
  buf[0] = 0x4d; buf[1] = 0x5a;           /* "MZ" */
  buf.writeUInt32LE(lfanew, 0x3c);        /* e_lfanew */
  buf.write('PE\0\0', lfanew, 'latin1');  /* PE 签名 */
  const machine = arch === 'arm64' ? 0xaa64 : arch === 'ia32' ? 0x014c : 0x8664;
  buf.writeUInt16LE(machine, lfanew + 4);
  return buf;
}

/** 一个 ELF（Linux x64）文件头。 */
function elf() {
  const buf = Buffer.alloc(20);
  buf[0] = 0x7f; buf[1] = 0x45; buf[2] = 0x4c; buf[3] = 0x46;
  buf.writeUInt16LE(0x3e, 18);
  return buf;
}

/** 一个 WASM 模块头（quickjs-wasi 的 .so 就是这种）。 */
function wasm() {
  return Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
}

test('剔除：onnxruntime-node 只留本平台的本 CPU 那一份', () => {
  const stage = makeStage([
    'node_modules/onnxruntime-node/bin/napi-v6/win32/x64',
    'node_modules/onnxruntime-node/bin/napi-v6/win32/arm64',
    'node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64',
    'node_modules/onnxruntime-node/bin/napi-v6/linux/x64',
    'node_modules/onnxruntime-node/bin/napi-v6/linux/arm64',
  ], [
    ['node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node', pe()],
    ['node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node', Buffer.from([0xcf, 0xfa, 0xed, 0xfe])],
    ['node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node', elf()],
  ]);
  try {
    const plan = planForeignNative({ stage, platform: 'win32', arch: 'x64' });
    const paths = plan.removals.map((r) => r.path);
    assert.ok(paths.includes('node_modules/onnxruntime-node/bin/napi-v6/darwin'));
    assert.ok(paths.includes('node_modules/onnxruntime-node/bin/napi-v6/linux'));
    assert.ok(paths.includes('node_modules/onnxruntime-node/bin/napi-v6/win32/arm64'));
    assert.ok(!paths.includes('node_modules/onnxruntime-node/bin/napi-v6/win32/x64'));
    pruneForeignNative({ stage, platform: 'win32', arch: 'x64' });
    assert.ok(existsSync(join(stage, 'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node')));
    assert.ok(!existsSync(join(stage, 'node_modules/onnxruntime-node/bin/napi-v6/darwin')));
    assert.ok(!existsSync(join(stage, 'node_modules/onnxruntime-node/bin/napi-v6/linux')));
    assert.ok(!existsSync(join(stage, 'node_modules/onnxruntime-node/bin/napi-v6/win32/arm64')));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test('剔除：7zip-bin 与 pi-tui 同样只留本平台的', () => {
  const stage = makeStage([
    'node_modules/7zip-bin/win/x64',
    'node_modules/7zip-bin/win/ia32',
    'node_modules/7zip-bin/mac/arm64',
    'node_modules/7zip-bin/linux/x64',
    'node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-x64',
    'node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-arm64',
    'node_modules/@earendil-works/pi-tui/native/darwin/prebuilds/darwin-arm64',
    'node_modules/@earendil-works/pi-tui/native/linux/prebuilds/linux-x64',
  ], [
    ['node_modules/7zip-bin/win/x64/7za.exe', pe()],
    ['node_modules/7zip-bin/linux/x64/7za', elf()],
    ['node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-x64/clipboard.node', pe()],
  ]);
  try {
    pruneForeignNative({ stage, platform: 'win32', arch: 'x64' });
    assert.ok(existsSync(join(stage, 'node_modules/7zip-bin/win/x64/7za.exe')));
    assert.ok(!existsSync(join(stage, 'node_modules/7zip-bin/win/ia32')));
    assert.ok(!existsSync(join(stage, 'node_modules/7zip-bin/mac')));
    assert.ok(!existsSync(join(stage, 'node_modules/7zip-bin/linux')));
    assert.ok(existsSync(join(stage, 'node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-x64/clipboard.node')));
    assert.ok(!existsSync(join(stage, 'node_modules/@earendil-works/pi-tui/native/win32/prebuilds/win32-arm64')));
    assert.ok(!existsSync(join(stage, 'node_modules/@earendil-works/pi-tui/native/darwin')));
    assert.ok(!existsSync(join(stage, 'node_modules/@earendil-works/pi-tui/native/linux')));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test('剔除：目标那一份不在时只警告，不删能跑的那份', () => {
  const stage = makeStage([
    'node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64',
    'node_modules/onnxruntime-node/bin/napi-v6/linux/x64',
  ]);
  try {
    const plan = planForeignNative({ stage, platform: 'darwin', arch: 'x64' });
    assert.equal(plan.warnings.length, 1);
    assert.match(plan.warnings[0], /darwin\/x64/);
    /* 目标 OS 下的那一份留着，别删 */
    assert.ok(!plan.removals.some((r) => r.path.includes('darwin')));
    /* 别的 OS 照样删 */
    assert.ok(plan.removals.some((r) => r.path.includes('linux')));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test('剔除：quickjs-wasi 的 .so 是 WASM，不能当成别的平台的库删掉', () => {
  const stage = makeStage(['node_modules/quickjs-wasi/extensions/crypto'], [
    ['node_modules/quickjs-wasi/extensions/crypto/crypto.so', wasm()],
  ]);
  try {
    const plan = planForeignNative({ stage, platform: 'win32', arch: 'x64' });
    assert.deepEqual(plan.removals, []);
    const foreign = scanForeignNative({ stage, platform: 'win32', arch: 'x64' });
    assert.deepEqual(foreign, []);
    assert.equal(binaryTarget(join(stage, 'node_modules/quickjs-wasi/extensions/crypto/crypto.so')), null);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test('复扫：别的平台的原生二进制还在，报出来并让构建停', () => {
  const stage = makeStage(['node_modules/some-pkg/bin'], [
    ['node_modules/some-pkg/bin/tool.dll', pe()],
    ['node_modules/some-pkg/bin/lib.so', elf()],
    ['node_modules/some-pkg/bin/mine.node', pe()],
    ['node_modules/some-pkg/bin/mine-arm.node', pe('arm64')],
  ]);
  try {
    const foreign = scanForeignNative({ stage, platform: 'win32', arch: 'x64' });
    const paths = foreign.map((f) => f.path);
    assert.ok(paths.includes('node_modules/some-pkg/bin/lib.so'));
    assert.ok(paths.includes('node_modules/some-pkg/bin/mine-arm.node'));
    assert.ok(!paths.includes('node_modules/some-pkg/bin/tool.dll'));
    assert.ok(!paths.includes('node_modules/some-pkg/bin/mine.node'));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test('文件头认平台与 CPU：PE x64 / PE arm64 / ELF x64 / Mach-O arm64', () => {
  const stage = makeStage(['bin'], [
    ['bin/x64.node', pe()],
    ['bin/arm.node', pe('arm64')],
    ['bin/lib.so', elf()],
    ['bin/lib.dylib', Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x01, 0x00, 0x00, 0x0c])],
  ]);
  try {
    assert.deepEqual(binaryTarget(join(stage, 'bin/x64.node')), { platform: 'win32', arch: 'x64' });
    assert.deepEqual(binaryTarget(join(stage, 'bin/arm.node')), { platform: 'win32', arch: 'arm64' });
    assert.deepEqual(binaryTarget(join(stage, 'bin/lib.so')), { platform: 'linux', arch: 'x64' });
    assert.deepEqual(binaryTarget(join(stage, 'bin/lib.dylib')), { platform: 'darwin', arch: 'arm64' });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});
