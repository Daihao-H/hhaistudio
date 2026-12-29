// @ts-check
/* 扫描即接上（library-wiring.mjs）的判据：一次扫描之后，服务/权重根/缓存/总库根/提示词助手都该落在库里，
   标记只记相对子路径；再扫一次不该重复写；换盘符后按标记重新接上。—— 2026-12-23 */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { DEFAULT_PREFS } from './prefs.mjs';
import { findLibraryRoots, LIBRARY_FILE, mappedLettersFrom, networkDriveLetters, driveLetters, pickLibraryRoot, readLibraryMark, rebaseToRoot, relTo, wireLibrary } from './library-wiring.mjs';

/** 造一个和 Z:\MX 同构的库：服务两份、ComfyUI 运行时、提示词助手资产、缓存、图片权重。 */
function library() {
  const root = join(mkdtempSync(join(tmpdir(), 'hhai-lib-')), 'MX');
  const dirs = [
    'HHMX/TTS/BreezeTTS2_V3', 'IndexTTS2.0_v4', 'runtime/comfyui/ComfyUI', 'runtime/comfyui/python_embeded',
    'llm/bin', 'llm/models', '_weight-cache', 'HHMX/image',
    /* Bloodshot 的渲染运行时：影厅 + 影片要的 DLL 目录（Z:\MX 里的真实布局） */
    'runtime/bloodshot/films', 'runtime/bloodshot/win/bin',
  ];
  for (const rel of dirs) mkdirSync(join(root, ...rel.split('/')), { recursive: true });
  writeFileSync(join(root, 'runtime/bloodshot/films/celadon.exe'), '');
  writeFileSync(join(root, 'runtime/bloodshot/win/bin/wgpu_native.dll'), '');
  writeFileSync(join(root, 'runtime/comfyui/ComfyUI/main.py'), '');
  writeFileSync(join(root, 'runtime/comfyui/python_embeded/python.exe'), '');
  writeFileSync(join(root, 'llm/bin/llama-server.exe'), '');
  writeFileSync(join(root, 'llm/models/Qwen3-1.7B-Q4_K_M.gguf'), '');
  return root;
}

/** @param {any} prefs @returns {import('./prefs.mjs').Prefs} */
const asPrefs = (prefs) => ({ ...DEFAULT_PREFS, ...prefs });

test('扫一次 MX：服务、权重根、缓存、总库根、提示词助手全部接上', () => {
  const root = library();
  const scan = {
    services: [
      { kind: 'breeze', path: join(root, 'HHMX/TTS/BreezeTTS2_V3') },
      { kind: 'indextts2', path: join(root, 'IndexTTS2.0_v4') },
      { kind: 'comfy', path: join(root, 'runtime/comfyui') },
    ],
  };
  const { patch, wired, library: mark } = wireLibrary(root, scan, asPrefs({}));
  assert.equal(patch.breezeFolder, join(root, 'HHMX/TTS/BreezeTTS2_V3'));
  assert.equal(patch.indexttsFolder, join(root, 'IndexTTS2.0_v4'));
  assert.equal(patch.mossFolder, join(root, 'runtime/comfyui'));
  assert.equal(patch.bloodshotDir, join(root, 'runtime/bloodshot'), '影厅 + DLL 目录齐了就是 Bloodshot 运行时');
  assert.equal(patch.promptFolder, join(root, 'llm'));
  assert.equal(patch.weightCacheDir, join(root, '_weight-cache'));
  assert.equal(patch.modelRoot, root);
  assert.equal(patch.libraryRoot, root);
  /* 权重根写库根本身（而非内层 HHMX/image）：expandWeightRoots 会把库根摊平出 image、video、超分等所有家族根 */
  assert.deepEqual(patch.imageWeightRoots, [root]);
  assert.deepEqual(patch.modelFolders, [root]);
  assert.ok(wired.length >= 6, 'wired 里该列出这一轮接上的东西');
  /* 标记里只有相对子路径，没有盘符：换机器换盘符后照它重新接上 */
  assert.deepEqual(mark.services, {
    breeze: 'HHMX/TTS/BreezeTTS2_V3', indextts2: 'IndexTTS2.0_v4', comfy: 'runtime/comfyui', blood: 'runtime/bloodshot',
  });
  assert.deepEqual(mark.folders, { weights: 'HHMX/image', cache: '_weight-cache', prompt: 'llm' });
  const written = JSON.parse(readFileSync(join(root, LIBRARY_FILE), 'utf8'));
  assert.equal(written.format, 'hhai-library/1');
  assert.equal(written.name, 'MX');
  assert.ok(!JSON.stringify(written).includes(':\\'), '标记里不该出现任何盘符');
  assert.deepEqual(readLibraryMark(root)?.services, mark.services);
});

test('再扫一次同一个库：已经对的配置不重复写', () => {
  const root = library();
  const scan = { services: [{ kind: 'breeze', path: join(root, 'HHMX/TTS/BreezeTTS2_V3') }] };
  const first = wireLibrary(root, scan, asPrefs({}));
  const after = asPrefs({ ...first.patch, imageWeightRoots: /** @type {string[]} */ (first.patch.imageWeightRoots) });
  const second = wireLibrary(root, scan, after);
  assert.deepEqual(second.patch, {}, '第二次不该再改任何一项');
  assert.deepEqual(second.wired, []);
});

test('库内这一份优先：配置还指着库外（上一台机器 / 别的盘）时改认库里的', () => {
  const root = library();
  const outside = mkdtempSync(join(tmpdir(), 'hhai-outside-'));
  const scan = { services: [{ kind: 'comfy', path: join(root, 'runtime/comfyui') }] };
  const { patch, wired } = wireLibrary(root, scan, asPrefs({ mossFolder: outside }));
  assert.equal(patch.mossFolder, join(root, 'runtime/comfyui'));
  assert.match(wired[0].label, /库内替换库外/);
});

test('扫描不完整时不写标记（配置由调用方决定是否采纳）', () => {
  const root = library();
  const { patch, library: mark, skipped } = wireLibrary(root, { services: [{ kind: 'breeze', path: join(root, 'HHMX/TTS/BreezeTTS2_V3') }], partial: true }, asPrefs({}));
  assert.equal(skipped, 'partial');
  assert.ok(mark, '认出来的布局照样报给页面');
  assert.equal(existsSync(join(root, LIBRARY_FILE)), false, '不完整的一轮不落标记');
  assert.ok(patch.breezeFolder);
});

test('换了盘符：旧根不在了，按相对子路径接到新根上', () => {
  const root = library();
  /* 上一台机器留下的配置：库根在 E:，服务路径也在 E:（这里用不存在的盘符表示「那台机器」） */
  const gone = 'E:\\MX';
  const prefs = asPrefs({
    libraryRoot: gone,
    breezeFolder: 'E:\\MX\\HHMX\\TTS\\BreezeTTS2_V3',
    mossFolder: 'E:\\MX\\runtime\\comfyui',
    indexttsFolder: null,
  });
  const patch = rebaseToRoot(root, prefs);
  assert.equal(patch.breezeFolder, join(root, 'HHMX/TTS/BreezeTTS2_V3'));
  assert.equal(patch.mossFolder, join(root, 'runtime/comfyui'));
});

test('relTo 只给库内的相对路径，库外的给空', () => {
  const root = library();
  assert.equal(relTo(root, join(root, 'HHMX/image')), 'HHMX/image');
  assert.equal(relTo(root, 'C:\\Windows'), '');
});

/* 换台电脑换个盘符：MX 在公共服务器上，每台机器映射到的字母都不一样 —— 扫描不能要求手输路径。
   这两个判据就是「点一下扫描就找到它」：按名字认出库，再按「上次用的 / 有标记 / 东西齐」挑一个。 */
/* 2026-12-27：旧共享盘（Z: / Y:）停用以后，自动找库不能再去 statSync 断开的 SMB 映射盘 ——
   那一下会卡几十秒。判据从 `net use` 拿，中英文输出都要认，断盘（Unavailable / 不可用）也算映射盘。 */
test('net use 的输出能认出映射成盘符的网络共享（中英文都认）', () => {
  const en = [
    'New connections will be remembered.',
    '',
    'Status       Local     Remote                    Network',
    '-------------------------------------------------------------------------------',
    'OK           Z:        \\\\Andaserver1\\项目资料      Microsoft Windows Network',
    'Unavailable  Y:        \\\\Andaserver1\\共享资料      Microsoft Windows Network',
    'The command completed successfully.',
  ].join('\r\n');
  assert.deepEqual([...mappedLettersFrom(en)].sort(), ['Y', 'Z']);
  const zh = [
    '新网络连接',
    '',
    '    状态       本地        远程                      网络',
    '    OK           Z:        \\\\Andaserver1\\项目资料     Microsoft Windows Network',
    '    不可用       Y:        \\\\Andaserver1\\共享资料     Microsoft Windows Network',
  ].join('\r\n');
  assert.deepEqual([...mappedLettersFrom(zh)].sort(), ['Y', 'Z']);
  assert.equal(mappedLettersFrom('\r\n记录在案的新建连接。\r\n').size, 0, '没有映射就是空的');
});

test('自动找库的盘符列表里不出现网络映射盘', () => {
  if (process.platform !== 'win32') return;
  const mapped = networkDriveLetters();
  for (const letter of driveLetters('win32')) {
    assert.ok(!mapped.has(letter), `${letter}: 是网络映射盘，不该被探`);
  }
});

test('findLibraryRoots 按盘符把 MX 认出来，不看盘符叫什么', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-drives-'));
  /* 两台「机器」：C 盘没有库，Y 盘是 MX，另有一个空的 MX 目录（没标记、没布局，不算库） */
  mkdirSync(join(outer, 'C'), { recursive: true });
  const y = join(outer, 'Y', 'MX');
  mkdirSync(join(y, 'HHMX', 'image'), { recursive: true });
  writeFileSync(join(y, LIBRARY_FILE), JSON.stringify({ format: 'hhai-library/1', name: 'MX', services: {}, folders: {} }));
  mkdirSync(join(outer, 'E', 'MX'), { recursive: true });

  /* letters 换成跨平台的样子：库根直接给这几个目录，别去碰真实盘符 */
  const found = findLibraryRoots({ letters: [join(outer, 'C'), join(outer, 'Y'), join(outer, 'E')], names: ['MX'] })
    .map((one) => one.root);
  assert.deepEqual(found, [resolve(y)]);
  assert.equal(findLibraryRoots({ letters: [join(outer, 'C'), join(outer, 'E')], names: ['MX'] }).length, 0, '空 MX 不算库');
});

test('pickLibraryRoot：上次用的那个优先，其次有标记的，最后按路径稳定', () => {
  /* 用没挂的盘符，别撞上本机真实存在的库（真 Z:\MX 东西最全，会把测试的分数压过去） */
  const a = { root: 'Q:\\MX', marked: false };
  const b = { root: 'R:\\MX', marked: true };
  const c = { root: 'S:\\MX', marked: true };
  assert.equal(pickLibraryRoot([], asPrefs({})), '');
  assert.equal(pickLibraryRoot([a, b, c], asPrefs({ libraryRoot: 'q:\\mx' })), 'Q:\\MX', '盘符大小写不敏感');
  assert.equal(pickLibraryRoot([a, b, c], asPrefs({})), 'R:\\MX', '有标记的优先，同分按字母序');
});

