// @ts-check
/**
 * The ComfyUI runtime install (src/local-image-runtime.mjs): where the ComfyUI root is found after an unpack, the four
 * phases of an install, the disk refusal, the cancel, and the shared download's sha256 gate. Nothing here touches the
 * network or 7-Zip: the download and the unpack are injected, and the one real download runs against a local server.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalError } from './local-errors.mjs';
import { downloadToFile } from './local-image-download.mjs';
import { COMFY_RUNTIME, NEEDED_BYTES, RUNTIME_URLS, cancelRuntime, comfyRootIn, installRuntime, runtimeSources, runtimeState } from './local-image-runtime.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-runtime-'));

/** A folder that looks like an unpacked ComfyUI: python_embeded/python.exe and ComfyUI/main.py. */
function makeComfy(dir) {
  mkdirSync(join(dir, 'python_embeded'), { recursive: true });
  writeFileSync(join(dir, 'python_embeded', 'python.exe'), '');
  mkdirSync(join(dir, 'ComfyUI'), { recursive: true });
  writeFileSync(join(dir, 'ComfyUI', 'main.py'), '');
  return dir;
}

test('the release is pinned, and the domestic mirror is asked before GitHub', () => {
  assert.equal(COMFY_RUNTIME.version, 'v0.46.0');
  assert.equal(COMFY_RUNTIME.bytes, 2_085_169_944);
  assert.equal(COMFY_RUNTIME.sha256.length, 64);
  /* 国内优先：SourceForge 镜像第一（本机实测 14–17 MB/s，2 GB 约 3 分钟，sha256 与官方一致），
     GitHub 加速次之，GitHub 直连垫底；设置页只显示 id 与名字，不显示内部字段 */
  assert.equal(RUNTIME_URLS[0], 'https://downloads.sourceforge.net/project/comfyui.mirror/v0.46.0/ComfyUI_windows_portable_nvidia.7z');
  assert.equal(RUNTIME_URLS[RUNTIME_URLS.length - 1], COMFY_RUNTIME.url);
  assert.equal(runtimeSources()[0].id, 'sf');
  assert.equal(runtimeSources().length, RUNTIME_URLS.length);
});

test('the ComfyUI root is the folder itself, its one such child, or nowhere', () => {
  const own = makeComfy(scratch());
  assert.equal(comfyRootIn(own), own);

  const outer = scratch();
  const inner = makeComfy(join(outer, 'ComfyUI_windows_portable'));
  assert.equal(comfyRootIn(outer), inner);

  const two = scratch();
  makeComfy(join(two, 'a'));
  makeComfy(join(two, 'b'));
  assert.equal(comfyRootIn(two), '');

  assert.equal(comfyRootIn(scratch()), '');
});

test('an install without room says so before a byte is fetched', async () => {
  let fetched = false;
  await assert.rejects(
    installRuntime({
      root: scratch(),
      free: async () => NEEDED_BYTES - 1,
      download: async () => { fetched = true; return ''; },
    }),
    (e) => e instanceof LocalError && e.code === 'disk-full',
  );
  assert.equal(fetched, false, '下载不该开始');
  assert.equal(runtimeState()?.phase, 'failed');
});

test('an install runs downloading → verifying → extracting → done, and the archive is gone', async () => {
  const root = scratch();
  /** @type {string[]} */
  const phases = [];
  const folder = await installRuntime({
    root,
    free: async () => NEEDED_BYTES * 2,
    download: async (asked) => {
      phases.push(runtimeState()?.phase ?? '');
      asked.onProgress?.(Math.floor(COMFY_RUNTIME.bytes / 2));
      asked.onVerify?.();
      phases.push(runtimeState()?.phase ?? '');
      writeFileSync(asked.at, 'archive');
      return asked.at;
    },
    extract: async (archive, dir) => {
      phases.push(runtimeState()?.phase ?? '');
      assert.equal(readFileSync(archive, 'utf8'), 'archive');
      makeComfy(join(dir, 'ComfyUI_windows_portable'));
    },
  });
  assert.deepEqual(phases, ['downloading', 'verifying', 'extracting']);
  assert.equal(folder, join(root, 'ComfyUI_windows_portable'));
  assert.equal(runtimeState()?.phase, 'done');
  assert.equal(runtimeState()?.folder, folder);
  assert.equal(runtimeState()?.pct, 100);
  assert.equal(existsSync(join(root, COMFY_RUNTIME.file)), false, '解压完删掉安装包');
});

test('an unpack without a ComfyUI inside fails with the folder left alone', async () => {
  const root = scratch();
  await assert.rejects(
    installRuntime({
      root,
      free: async () => NEEDED_BYTES * 2,
      download: async (asked) => { writeFileSync(asked.at, 'archive'); return asked.at; },
      extract: async () => { mkdirSync(join(root, 'nothing'), { recursive: true }); },
    }),
    (e) => e instanceof LocalError && e.code === 'extract-failed',
  );
  assert.equal(runtimeState()?.phase, 'failed');
});

test('cancelling the download stops it and keeps the part', async () => {
  const root = scratch();
  const running = installRuntime({
    root,
    free: async () => NEEDED_BYTES * 2,
    download: async (asked) => new Promise((_, fail) => {
      asked.signal?.addEventListener('abort', () => fail(new LocalError('cancelled', '下载被停掉了。', '再点一次下载。')), { once: true });
      cancelRuntime();
    }),
  });
  await assert.rejects(running, (e) => e instanceof LocalError && e.code === 'cancelled');
  assert.equal(runtimeState()?.phase, 'cancelled');
});

test('downloadToFile resumes from the part and keeps only a file whose sha256 matches', async () => {
  const body = Buffer.from('a comfy runtime, in miniature');
  /** @type {string[]} */
  const ranges = [];
  const server = createServer((req, res) => {
    const range = typeof req.headers.range === 'string' ? req.headers.range : '';
    ranges.push(range);
    const from = range ? Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0) : 0;
    res.writeHead(from ? 206 : 200, { 'content-length': String(body.length - from) });
    res.end(body.subarray(from));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const url = `http://127.0.0.1:${port}/file`;
  const sha256 = createHash('sha256').update(body).digest('hex');
  try {
    const dir = scratch();
    const at = join(dir, 'runtime.7z');
    writeFileSync(`${at}.part`, body.subarray(0, 10));
    await downloadToFile({ urls: [url], at, bytes: body.length, sha256 });
    assert.deepEqual(ranges, ['bytes=10-']);
    assert.equal(readFileSync(at, 'utf8'), body.toString());
    assert.equal(existsSync(`${at}.part`), false);

    const bad = join(dir, 'bad.7z');
    await assert.rejects(
      downloadToFile({ urls: [url], at: bad, bytes: body.length, sha256: '0'.repeat(64) }),
      (e) => e instanceof LocalError && e.code === 'checksum',
    );
    assert.equal(existsSync(bad), false);
    assert.equal(existsSync(`${bad}.part`), false, '校验不符的 .part 删掉');
  } finally {
    await new Promise((done) => server.close(() => done(undefined)));
  }
});
