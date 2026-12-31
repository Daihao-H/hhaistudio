/**
 * bae-paths 的单测：找程序、页面矩形换物理像素、读 BAE 的状态文件。
 * 跑法（任选）：node --test apps/desktop/src/bae-paths.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MOTION_ENGINE_EXE, baeStateDir, compsOf, frameInPixels, locateBae, readEndpoint, runningPid } from './bae-paths.mjs';

/* 一个一次性的临时「安装目录」：resources/motion-engine/hhai-motion-engine.exe */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bae-paths-'));
  const resourcesPath = join(root, 'resources');
  mkdirSync(join(resourcesPath, 'motion-engine'), { recursive: true });
  const dataDir = join(root, 'userData');
  const localAppData = join(root, 'LocalAppData');
  mkdirSync(baeStateDir(localAppData), { recursive: true });
  return { root, resourcesPath, dataDir, localAppData, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('locateBae：只认 motion-engine 下的引擎名；旧 resources/bae/bae.exe 不再被默认路径拾取', () => {
  const f = fixture();
  try {
    assert.deepEqual(locateBae({ resourcesPath: f.resourcesPath, dataDir: f.dataDir }), { dir: '', exe: '' });
    // 旧版目录即使存在 bae.exe 也不算找到，避免再拉起任何旧名字的可执行文件
    mkdirSync(join(f.resourcesPath, 'bae'), { recursive: true });
    writeFileSync(join(f.resourcesPath, 'bae', 'bae.exe'), 'x');
    assert.equal(locateBae({ resourcesPath: f.resourcesPath, dataDir: f.dataDir }).dir, '');

    writeFileSync(join(f.resourcesPath, 'motion-engine', MOTION_ENGINE_EXE), 'x');
    const found = locateBae({ resourcesPath: f.resourcesPath, dataDir: f.dataDir });
    assert.equal(found.dir, join(f.resourcesPath, 'motion-engine'));
    assert.equal(found.exe, join(f.resourcesPath, 'motion-engine', MOTION_ENGINE_EXE));
    assert.ok(existsSync(found.exe));
  } finally { f.done(); }
});

test('locateBae：HHAI_BAE_DIR 指名的那份优先于随包的（开发目录兼容 bae.exe 文件名）', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.resourcesPath, 'motion-engine', MOTION_ENGINE_EXE), 'x');
    const mine = join(f.root, 'my-bae');
    mkdirSync(mine);
    writeFileSync(join(mine, 'bae.exe'), 'x');
    const found = locateBae({ resourcesPath: f.resourcesPath, dataDir: f.dataDir, env: { HHAI_BAE_DIR: mine } });
    assert.equal(found.dir, mine, '显式指定的目录要先试');
    assert.equal(found.exe, join(mine, 'bae.exe'));
    // 指到空目录就退回随包的那份，而不是报错
    const empty = join(f.root, 'empty');
    mkdirSync(empty);
    assert.equal(locateBae({ resourcesPath: f.resourcesPath, dataDir: f.dataDir, env: { HHAI_BAE_DIR: empty } }).dir, join(f.resourcesPath, 'motion-engine'));
  } finally { f.done(); }
});

test('frameInPixels：CSS 矩形 × 缩放，并夹住负数与退化尺寸', () => {
  const s = 1.5;
  assert.deepEqual(frameInPixels({ left: 10, top: 20, width: 300, height: 200 }, s), { x: 15, y: 30, width: 450, height: 300 });
  // 100% 缩放时四舍五入到整数
  assert.deepEqual(frameInPixels({ left: 10.4, top: 20.6, width: 300, height: 200 }, 1), { x: 10, y: 21, width: 300, height: 200 });
  // 面板收起来（宽高 0）不该给 BAE 一个 0×0 的矩形
  assert.equal(frameInPixels({ left: 0, top: 0, width: 0, height: 400 }, 1), null);
  assert.equal(frameInPixels({ left: 0, top: 0, width: 400, height: 1 }, 1), null);
  // 越界/脏值一律不当矩形
  assert.equal(frameInPixels({ left: '0', top: 0, width: 400, height: 300 }, 1), null);
  assert.equal(frameInPixels(null, 1), null);
  // 缩放读到怪值退回 1
  assert.deepEqual(frameInPixels({ left: 2, top: 2, width: 100, height: 100 }, Number.NaN), { x: 2, y: 2, width: 100, height: 100 });
  // 负数坐标不喂给子窗口
  assert.deepEqual(frameInPixels({ left: -20, top: -5, width: 100, height: 100 }, 1), { x: 0, y: 0, width: 100, height: 100 });
});

test('readEndpoint：没有文件/半份文件都返回 null，齐了给 url+token', () => {
  const f = fixture();
  try {
    assert.equal(readEndpoint(f.localAppData), null);
    writeFileSync(join(baeStateDir(f.localAppData), 'mcp-endpoint.json'), '{"url":"http://127.0.0.1:1/mcp"}');
    assert.equal(readEndpoint(f.localAppData), null, '缺 token 不算可用端点');
    writeFileSync(join(baeStateDir(f.localAppData), 'mcp-endpoint.json'), 'not json');
    assert.equal(readEndpoint(f.localAppData), null);
    const good = { url: 'http://127.0.0.1:24699/mcp', token: 't0k' };
    writeFileSync(join(baeStateDir(f.localAppData), 'mcp-endpoint.json'), JSON.stringify(good));
    assert.deepEqual(readEndpoint(f.localAppData), good);
  } finally { f.done(); }
});

test('runningPid：锁里的 pid 还活着就给，死了/没有就 null', () => {
  const f = fixture();
  try {
    const lock = join(baeStateDir(f.localAppData), 'bae-gui.pid');
    assert.equal(runningPid(f.localAppData, () => true), null, '没有锁文件');
    writeFileSync(lock, '4321\n');
    assert.equal(runningPid(f.localAppData, () => true), 4321);
    assert.equal(runningPid(f.localAppData, () => false), null, '进程已经不在，不该接管');
    writeFileSync(lock, 'not-a-pid');
    assert.equal(runningPid(f.localAppData, () => true), null);
  } finally { f.done(); }
});

test('compsOf：从 export-json 里挑出合成（真实 qa-title.bae 的形状）', () => {
  /* 这段就是 bae export-json C:\...\qa-title.bae 的骨架，只留名字与类型相关的字段 */
  const doc = {
    flattened: true,
    format: 'bae.export',
    prims: [{
      name: 'comps', prim_type: 'Folder',
      attrs: { name: { value: { type: 'string', value: '合成' } } },
      children: [{
        name: 'QA_title', prim_type: 'Comp',
        children: [{
          name: 'layers', prim_type: 'Folder',
          children: [
            { name: 'title_sub', prim_type: 'Layer', children: [] },
            { name: 'title_main', prim_type: 'Layer', children: [] },
          ],
        }],
      }],
    }],
  };
  assert.deepEqual(compsOf(doc), [{ path: '/comps/QA_title', name: 'QA_title' }]);
  // 多合成工程：按出现顺序全给出来（render 用第一个，多的两个给 UI 提示）
  const many = JSON.parse(JSON.stringify(doc));
  many.prims[0].children.push({ name: 'BG', prim_type: 'Comp', children: [{ name: 'layers', prim_type: 'Folder', children: [] }] });
  assert.deepEqual(compsOf(many).map((one) => one.name), ['QA_title', 'BG']);
  // 只有 prim_type 是 Comp、没有 layers（空合成）也要认
  assert.deepEqual(compsOf({ prims: [{ name: 'A', prim_type: 'Comp', children: [] }] }), [{ path: '/A', name: 'A' }]);
  // 没有名字的节点不当作合成；空工程/脏输入给空数组
  assert.deepEqual(compsOf({ prims: [{ prim_type: 'Comp', children: [] }] }), []);
  assert.deepEqual(compsOf({}), []);
  assert.deepEqual(compsOf(null), []);
  assert.deepEqual(compsOf({ prims: 'nope' }), []);
});
