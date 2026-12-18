/**
 * 本机搜索的「接线」断言：主进程、preload、壳体桥、打包脚本、随包的 es.exe。
 * 这里读源码看结构——跑是否真的能搜到，由 computer-search.test.mjs 的纯函数与真机验证管。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';

const here = new URL('.', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, here), 'utf8');

test('主进程：es 适配、临时文件、两个 IPC', () => {
  const main = read('./main.mjs');
  assert.match(main, /from '\.\/computer-search\.mjs'/);
  assert.match(main, /const esExe = /);
  assert.match(main, /const searchComputer = async /);
  assert.match(main, /desktop:search:computer/);
  assert.match(main, /desktop:search:state/);
  /* 结果走临时文件、读完就删（不留一地 hhai-es-*.txt） */
  assert.match(main, /hhai-es-/);
  assert.match(main, /rmSync/);
  /* 随包路径：resources/runtime/es/es.exe */
  assert.match(main, /runtime', 'es', 'es\.exe'|runtime[\\/]es/);
  /* 只在 Windows 上接（Everything 是 Windows 的） */
  assert.match(main, /platform === 'win32'/);
});

test('问不动时的那一下：起 Everything / 开下载页，不替人装', () => {
  const main = read('./main.mjs');
  assert.match(main, /const everythingExe = /);
  assert.match(main, /const searchSetup = async /);
  assert.match(main, /desktop:search:setup/);
  assert.match(main, /everythingPathCandidates/);
  assert.match(main, /EVERYTHING_DOWNLOAD/);
  /* state 里带上本体在不在，页面据此决定「打开」还是「获取」 */
  assert.match(main, /everything: everythingExe\(\)/);
  /* 只开官方下载页，不下载、不静默安装 */
  assert.match(main, /openExternal\(EVERYTHING_DOWNLOAD\)/);
  /* 一键下载：官方 Installer → 临时目录 → 验 MZ 才启动（不能把 HTML 错误页交给系统去跑） */
  assert.match(main, /EVERYTHING_SETUP_URL/);
  assert.match(main, /EVERYTHING_SETUP_NAME/);
  assert.match(main, /isExeBytes\(bytes\)/);
  assert.match(main, /String\(action\) === 'install'/);
  assert.match(main, /spawn\(file, \[\], \{ detached: true/);
});

test('preload：search 桥两个方法', () => {
  const preload = read('./preload.cjs');
  assert.match(preload, /search: \{/);
  assert.match(preload, /desktop:search:computer/);
  assert.match(preload, /desktop:search:state/);
  assert.match(preload, /desktop:search:setup/);
});

test('壳体桥：native.search → host.computerSearch', () => {
  const bridge = read('../shell/bridge.ts');
  assert.match(bridge, /HostComputerSearch/);
  assert.match(bridge, /search: HostComputerSearch/);
  assert.match(bridge, /computerSearch: native\.search/);
});

test('随包的 es.exe 在仓库里，且打包脚本会拷进 runtime', () => {
  assert.equal(existsSync(new URL('../runtime/es/es.exe', here)), true);
  assert.ok(statSync(new URL('../runtime/es/es.exe', here)).size > 100000);
  assert.equal(existsSync(new URL('../runtime/es/License.txt', here)), true);
  const release = read('../scripts/release.mjs');
  assert.match(release, /esFrom|runtime[\\/', ]+es/);
  assert.match(release, /cpSync\([^)]*es/);
});
