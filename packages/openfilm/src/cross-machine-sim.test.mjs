// @ts-check
/**
 * 跨机迁移故障模拟门禁（不需要第二台物理机，用受控环境在本地复现新机最常见的 4 类事故）：
 *  1. 干净环境（没有 OPENFILM_HOME / HF_HOME / TELA_* / PYTHONPATH / CUDA_PATH / 代理变量）下新模块能直接加载运行，命名管道正常。
 *  2. 库根换盘符/换目录后，即使进程重启（重新从磁盘加载映射 stateFile），旧配置路径也能解析到新位置。
 *  3. 新电脑无 symlink 权限（EPERM）时，断链素材重链自动降级为 media-links 元数据引用且文件真实可读；健康引用绝不被误改。
 *  4. Tela SSD 热缓存系统盘 C 盘可用 <60GB 时不写 C，非系统数据盘默认 24GB 上限；不同 home 的控制管道地址相互隔离。
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { controlPipeAddress } from './control-pipe.mjs';
import { createLibraryLocator, planRootReassignPrefs } from './library-locator.mjs';
import { relinkMissingMedia } from './media-relink.mjs';
import { mediaReferences } from './media-links.mjs';
import { planTelaSsdCache } from './tela-cache-policy.mjs';

const srcDir = dirname(fileURLToPath(import.meta.url));

test('跨机模拟 1：干净环境子进程加载全部新模块，并完成 Broker 调度与命名管道往返', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-clean-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const childCode = `
    import assert from 'node:assert/strict';
    import { writeFileSync } from 'node:fs';
    const load = (name) => import(${JSON.stringify(pathToFileURL(srcDir).href)} + '/' + name);
    const brokerMod = await load('resource-broker.mjs');
    const locMod = await load('library-locator.mjs');
    const pipeMod = await load('control-pipe.mjs');
    const cacheMod = await load('tela-cache-policy.mjs');
    assert.equal(typeof brokerMod.createResourceBroker, 'function');
    writeFileSync(${JSON.stringify(join(dir, 'a.txt'))}, 'x');
    const loc = locMod.createLibraryLocator({ stateFile: ${JSON.stringify(join(dir, 'loc.json'))} });
    loc.learn('Z:\\\\OldLib', ${JSON.stringify(dir)});
    assert.ok(loc.resolveExisting('Z:\\\\OldLib\\\\a.txt').startsWith(${JSON.stringify(dir)}));
    assert.equal(cacheMod.planTelaSsdCache({ requestedDir: 'C:\\\\tela-cache', systemDriveFreeGb: 20 }).enabled, false);
    const token = pipeMod.ensureControlToken(${JSON.stringify(join(dir, 'home'))});
    const srv = await pipeMod.startControlPipe({ address: ${JSON.stringify(controlPipeAddress(join(dir, 'pipe-home')))}, token, handlers: { ping: (p) => ({ pong: p }) } });
    const pong = await pipeMod.callControlPipe({ address: srv.address, token, method: 'ping', params: { n: 7 } });
    assert.equal(pong.pong.n, 7);
    srv.close();
    console.log('CLEAN_ENV_OK');
  `;
  const scriptPath = join(dir, 'probe.mjs');
  writeFileSync(scriptPath, childCode, 'utf8');
  // 只保留 Windows 启动所必需的系统环境变量，其余全部清掉
  const cleanEnv = {
    SystemRoot: process.env.SystemRoot || 'C:\\Windows',
    windir: process.env.windir || 'C:\\Windows',
    SystemDrive: process.env.SystemDrive || 'C:',
    ComSpec: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe',
    TEMP: tmpdir(),
    TMP: tmpdir(),
    PATH: `${process.env.SystemRoot || 'C:\\Windows'}\\System32`,
  };
  const stdout = await new Promise((resolveP, rejectP) => {
    execFile(process.execPath, [scriptPath], { env: cleanEnv, timeout: 30_000, windowsHide: true }, (err, out, stderr) => {
      if (err) rejectP(new Error(`${err.message}\n${stderr}`)); else resolveP(String(out));
    });
  });
  assert.ok(stdout.includes('CLEAN_ENV_OK'), stdout);
});

test('跨机模拟 2：库根换位置后旧 prefs 经持久化映射与根平移全部落到新库，重启后仍生效', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-move-lib-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const oldRoot = join(base, 'old-drive-F', 'HMXK');
  const newRoot = join(base, 'new-drive-E', 'HMXK');
  mkdirSync(join(oldRoot, 'tela', 'models'), { recursive: true });
  writeFileSync(join(oldRoot, 'tela', 'models', 'weight.bin'), 'weights');
  // 模拟整库搬迁：旧目录物理移动到新位置，旧路径不复存在
  mkdirSync(dirname(newRoot), { recursive: true });
  renameSync(oldRoot, newRoot);

  const stateFile = join(base, 'state', 'locator.json');
  const loc = createLibraryLocator({ stateFile });
  loc.learn(oldRoot, newRoot);
  // 模拟进程重启：新建实例从 stateFile 读回映射
  const locAfterRestart = createLibraryLocator({ stateFile });
  const resolvedModelDir = locAfterRestart.resolveExisting(join(oldRoot, 'tela', 'models'));
  assert.equal(resolvedModelDir, join(newRoot, 'tela', 'models'));
  assert.equal(existsSync(join(resolvedModelDir, 'weight.bin')), true);

  const prefs = { modelRoot: newRoot, telaFolder: join(oldRoot, 'tela'), modelFolders: [oldRoot, 'D:\\keep-me'], projectsFolder: 'D:\\projects-untouched' };
  const patchPrefs = planRootReassignPrefs(prefs, oldRoot, newRoot);
  const nextPrefs = { ...prefs, ...patchPrefs };
  assert.equal(nextPrefs.modelRoot, newRoot);
  assert.equal(nextPrefs.telaFolder, join(newRoot, 'tela'));
  assert.deepEqual(nextPrefs.modelFolders, [newRoot, 'D:\\keep-me']);
  assert.equal(nextPrefs.projectsFolder, 'D:\\projects-untouched', '不在迁移根下的用户自定义目录不被误改');
});

test('跨机模拟 3：新电脑无 symlink 权限（EPERM）时失联素材与断链自动降级元数据重链，健康素材不动', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-eperm-relink-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const projectRoot = join(base, 'project');
  const newMediaDir = join(base, 'new-library', 'media');
  mkdirSync(join(projectRoot, 'assets'), { recursive: true });
  mkdirSync(newMediaDir, { recursive: true });

  const content = Buffer.from('0123456789-audio-or-video-bytes');
  const newMissingTarget = join(newMediaDir, 'lost-music.wav');
  writeFileSync(newMissingTarget, content);
  const healthyFile = join(newMediaDir, 'healthy.wav');
  writeFileSync(healthyFile, content);

  // 真实 media-links schema：name 必须以 assets/ 开头且带 directory 布尔
  const oldMissingMedia = join(base, 'old-drive-F', 'media', 'lost-music.wav');
  const mediaLinksFile = join(projectRoot, '.film', 'media-links.json');
  mkdirSync(dirname(mediaLinksFile), { recursive: true });
  writeFileSync(mediaLinksFile, JSON.stringify([
    { name: 'assets/old-music.wav', to: oldMissingMedia, directory: false, size: content.length, added: 1 },
    { name: 'assets/healthy.wav', to: healthyFile, directory: false, size: content.length, added: 1 },
  ], null, 2));

  // 断链目录（junction 指向不存在旧目录，Windows 无需管理员权限即可建）走 symlink EPERM 降级分支
  const newClipsDir = join(base, 'new-library', 'old-clips');
  mkdirSync(newClipsDir, { recursive: true });
  writeFileSync(join(newClipsDir, 'hello.wav'), content);
  const brokenDirLink = join(projectRoot, 'assets', 'old-clips');
  let madeJunction = false;
  try { symlinkSync(join(base, 'old-drive-F', 'old-clips'), brokenDirLink, 'junction'); madeJunction = true; } catch { /* 忽略 */ }

  const prevHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(base, 'studio-home');
  t.after(() => { if (prevHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome; });
  const result = await relinkMissingMedia({ root: projectRoot, searchRoots: [join(base, 'new-library')] }, {
    symlinkSync: () => { throw Object.assign(new Error('EPERM simulated'), { code: 'EPERM' }); },
  });
  assert.equal(result.unresolved.length, 0, JSON.stringify(result.unresolved));
  assert.ok(result.relinked.length >= 1);

  const updatedRefs = mediaReferences(projectRoot);
  const musicRef = updatedRefs.find((r) => r.name === 'assets/old-music.wav');
  assert.ok(musicRef);
  assert.equal(musicRef.to, newMissingTarget);
  assert.equal(readFileSync(musicRef.to, 'utf8'), content.toString('utf8'));
  const healthyRef = updatedRefs.find((r) => r.name === 'assets/healthy.wav');
  assert.equal(healthyRef.to, healthyFile, '健康引用保持原路径不变');

  if (madeJunction) {
    const linkEntry = updatedRefs.find((r) => r.name === 'assets/old-clips');
    assert.ok(linkEntry, '断链目录降级为 media-links 元数据引用');
    assert.equal(linkEntry.to, newClipsDir);
    assert.equal(linkEntry.directory, true);
    assert.equal(readFileSync(join(linkEntry.to, 'hello.wav'), 'utf8'), content.toString('utf8'), '经引用解析到的新目录下素材真实可读');
    assert.equal(existsSync(brokenDirLink), false, '断链联接本体已移除，由元数据引用接管');
  }
});


test('跨机模拟 4：Tela SSD 热缓存水位与默认上限、不同 home 控制管道地址隔离', () => {
  const lowC = planTelaSsdCache({ requestedDir: 'C:\\Users\\x\\AppData\\Local\\tela', systemDrive: 'C', systemDriveFreeGb: 30 });
  assert.equal(lowC.enabled, false);
  const okD = planTelaSsdCache({ requestedDir: 'D:\\tela-cache', systemDrive: 'C', systemDriveFreeGb: 30, requestedGb: 80 });
  assert.equal(okD.enabled, true);
  assert.equal(okD.maxGb, 24, '即使用户填 80GB 也不超过拍板的 24GB 上限');
  assert.notEqual(controlPipeAddress('C:\\Users\\a\\.hhai-studio'), controlPipeAddress('D:\\Users\\b\\.hhai-studio'), '不同机器/共享 home 不会串到同一条管道');
});

