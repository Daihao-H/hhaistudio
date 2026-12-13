/**
 * 音乐工作台的下拉里，ACE Music V1 Flash 要能像 ACE-Step 一样「检索目录 → 加上就能用」。
 *
 * 它是本机的一个文件夹即服务（studio/server/ace-music.mjs），不是可以下载的权重：不在 /api/local-models 的
 * 下载清单里，用户在新机器上打开下拉只会看到「没有可选的模型」。所以下拉里自带一条入口：
 * 选目录（app 自己的文件夹对话框）→ PUT /api/ace-music/folder（服务端校验）→ 重新读清单，条目就地变可用。
 *
 * 这里断言的是这条链路本身（源码），因为组件要真跑起来得有一个 Electron 文件夹对话框；
 * 服务端那一半在 studio/server/local-models.test.mjs 里（含新机器上指错目录的说法）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (/** @type {string} */ url) => readFileSync(new URL(url, import.meta.url), 'utf8');
const bar = read('./library/audio/AudioModelBar.tsx');
const api = read('../api.ts');
const settings = read('./settings/LocalModels.tsx');
const zh = read('../i18n/zh-CN.ts');

test('音乐一档里，ACE Music 的目录不在时，下拉里就有「选择 ACE 目录…」这条入口', () => {
  /* 只在 music 一档找它，别的档（voice 之类）不该冒出来 */
  assert.match(bar, /const aceMusic = kind === 'music' \? \(models \?\? \[\]\)\.find\(\(one\) => one\.id === 'ace-music-v1-flash'\) : undefined;/);
  /* 没装（目录没指定）才有这条；装好了就不该再来问一遍 */
  assert.match(bar, /\{aceMusic && !aceMusic\.installed \? \(/);
  assert.match(bar, /data-ace-folder-block=""/);
  assert.match(bar, /data-ace-folder=""/);
  /* 服务端给的 reason 原样显示：它说的是「去哪里指定」，比前端另写一句更准 */
  assert.match(bar, /data-ace-folder-reason=""[^>]*>\{aceMusic\.reason\}/);
});

test('选目录走的是和设置页同一条路：文件夹对话框 → PUT /api/ace-music/folder → 重读清单', async () => {
  /* 对话框从它现在的目录起步（没指定过就从默认位置），用的是 app 自己的 pickFolder */
  assert.match(bar, /const from = await api\.aceMusicStatus\(\)\.then\(\(status\) => status\.folder \|\| undefined, \(\) => undefined\);/);
  assert.match(bar, /const path = await api\.pickFolder\(t\('audioWork\.model\.aceFolderTitle'\), from\);/);
  assert.match(bar, /await api\.aceMusicSetFolder\(path\);/);
  /* 选完立刻重读：条目要在原地变可用，不用关掉再开 */
  assert.match(bar, /await local\.refresh\(\);/);
  /* 服务端拒绝（不是 ACE 的文件夹）时，那句中文原样给用户看 */
  assert.match(bar, /setNotice\(e instanceof Error && e\.message \? \(action \? `\$\{e\.message\}\\n\$\{action\}` : e\.message\) : t\('audioWork\.model\.switchFailed'\)\)/);
  /* 这条路由与设置页用的是同一个（api.ts 一处定义，两处调用） */
  assert.match(api, /aceMusicSetFolder: \(path: string\) => call<AceMusicStatus>\('ace-music\/folder', \{ method: 'PUT', json: \{ path \} \}\)/);
  assert.match(settings, /api\.aceMusicSetFolder\(path\)/);
});

test('服务端说「该选哪一层」的那半句（body.action）不能丢：拒绝的提示两行都在', () => {
  /* api 层：ApiError 把 body.action 暴露成 action 访问器（构造签名不动，body 早就收下了） */
  assert.match(api, /get action\(\): string \| undefined \{/);
  assert.match(api, /const said = this\.body\?\.action;/);
  assert.match(api, /return typeof said === 'string' && said\.trim\(\) \? said : undefined;/);
  /* 下拉里：catch 取 action，有就拼在 message 后面，用换行分成两行 */
  assert.match(bar, /const action = e instanceof ApiError \? e\.action : undefined;/);
  /* 渲染处按行显示：没有 whitespace-pre-line 的话，\n 会被 HTML 折叠成一个空格，「两行」就没了 */
  assert.match(bar, /\{notice \? <span className="basis-full whitespace-pre-line text-\[11px\] leading-snug text-\[var\(--err\)\]">\{notice\}<\/span> : null\}/);
});

test('说「需要指定目录」，不说「未安装」：它是本机文件夹，不是要下载的模型', () => {
  /* 下拉里那一行 */
  assert.match(zh, /aceNeedFolder: '需要指定目录/);
  assert.match(zh, /aceFolder: '选择 ACE 目录…'/);
  /* 状态行（LocalReason.engineFolder）也一样：不是「还没装上」（那是下载的模型才说的话） */
  assert.match(zh, /engineFolder: '需要指定它的目录'/);
  assert.doesNotMatch(zh, /aceNeedFolder: '[^']*未安装/);
});
