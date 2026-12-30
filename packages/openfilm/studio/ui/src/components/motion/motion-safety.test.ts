import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { motionIdOf, isMotionAsset } from '../../../../../src/motion-ref.mjs';

const motionViewSrc = readFileSync(new URL('./MotionView.tsx', import.meta.url), 'utf8');
const timelineSrc = readFileSync(new URL('../Timeline.tsx', import.meta.url), 'utf8');
const projectViewSrc = readFileSync(new URL('../ProjectView.tsx', import.meta.url), 'utf8');
const preloadSrc = readFileSync(new URL('../../../../../../../apps/desktop/src/preload.cjs', import.meta.url), 'utf8');
const mainSrc = readFileSync(new URL('../../../../../../../apps/desktop/src/main.mjs', import.meta.url), 'utf8');

test('#09 前端与后端共用同一份动效素材路径判定（与 main/store 同一模块）', () => {
  assert.equal(motionIdOf('assets/motion/mAbC12.mp4'), 'mabc12');
  assert.equal(motionIdOf('../../assets/motion/m1.mov?x=1#t=2'), 'm1');
  assert.equal(motionIdOf('file:///D:/p/assets/motion/M9.webm'), 'm9');
  assert.equal(motionIdOf('assets/motion/sub/m1.mp4'), null);
  assert.equal(motionIdOf('assets/motion/../m1.mp4'), null);
  assert.equal(motionIdOf('assets/other/m1.mp4'), null);
  assert.equal(isMotionAsset('assets/motion/m1.m4v'), true);
  assert.match(motionViewSrc, /create: \(projectId\?: string\) => Promise</);
});

test('#04 动效片段双击只进动效页：Timeline 优先拦截动效，ProjectView 共享 motionIdOf 并在源监视器兜底', () => {
  assert.match(timelineSrc, /const motionClip = Boolean\(block\.src && motionIdOf\(block\.src\)\);/);
  assert.match(timelineSrc, /if \(\(motionClip \|\| compound\) && onEnterCompound\) \{ e\.stopPropagation\(\); onEnterCompound\(block\); return; \}/);
  assert.ok(timelineSrc.indexOf('motionClip || compound') < timelineSrc.indexOf('if (isAudioKind(block.kind)) return;'), '动效分支必须在音频/源监视器之前');
  assert.match(projectViewSrc, /import \{ motionIdOf \} from '\.\.\/\.\.\/\.\.\/\.\.\/src\/motion-ref\.mjs'/);
  assert.match(projectViewSrc, /const motionId = motionOfSrc\(block\.src\);\s*if \(motionId\) \{ enterMotion\(motionId\); return; \}/);
  assert.match(projectViewSrc, /<MotionView[^>]*projectId=\{projectId\}/);
});

test('#08 / 02 所有动效 IPC 都带工程身份并绑定工程根', () => {
  assert.match(preloadSrc, /create: \(projectId\) => ipcRenderer\.invoke\('desktop:motion:create', \{ projectId \}\)/);
  assert.match(preloadSrc, /open: \(id, projectId\) => ipcRenderer\.invoke\('desktop:motion:open', \{[^}]*projectId \}\)/);
  assert.match(preloadSrc, /store: \(id, projectId\) => ipcRenderer\.invoke\('desktop:motion:store', \{[^}]*projectId \}\)/);
  assert.match(mainSrc, /function currentProjectRoot\(expectedId/);
  assert.match(motionViewSrc, /store\.store\(bound\.id, projectIdRef\.current \?\? undefined\)/);
  assert.match(motionViewSrc, /store\.render\(\{ id: bound\.id, projectId: projectIdRef\.current \?\? undefined \}\)/);
  assert.match(mainSrc, /expectedId && id !== expectedId/);
});

test('#05 自动同步不再静默吞错，store 失败不标已同步，失败给出重试入口', () => {
  // 旧的 `if (!onlyIfChanged ||` 静默分支已删除
  assert.doesNotMatch(motionViewSrc, /if \(!onlyIfChanged \|\|[^)]*\)\s*return;\s*\n\s*onErrorRef\.current\?\.\(e instanceof Error/);
  // 前半段 store 失败必须 setUnsynced(true) + onErrorRef 后 return
  assert.match(motionViewSrc, /setUnsynced\(true\);[\s\S]{0,200}saveStepFailed[\s\S]{0,260}return;/);
  // 仅当 onlyIfChanged && stamp && stamp === bound.stamp 时才跳过自动渲染
  assert.match(motionViewSrc, /onlyIfChanged && stamp && stamp === bound\.stamp/);
  assert.doesNotMatch(motionViewSrc, /!onlyIfChanged \|\| !stamp/);
  // 原生 BAE 工具条下也能看到「未同步草稿」并重试
  assert.match(motionViewSrc, /data-motion-retry/);
  assert.match(motionViewSrc, /unsynced \? \(/);
});

test('BAE 工程打开走主窗口 openProject 投递并检查内层脚本错误，不再调无窗口 app.open', () => {
  const start = motionViewSrc.indexOf('const madeFile = made.file.replace');
  const end = motionViewSrc.indexOf('const mark = await bae.stamp', start);
  assert.ok(start > 0 && end > start);
  const body = motionViewSrc.slice(start, end);
  assert.ok(!body.includes('app.open('), 'bind 不再用 app.open()');
  assert.ok(body.includes("op: 'openProject'"), '投递 openProject 到主窗口');
  assert.ok(body.includes("postOpenScript({ how: 'open', path: madeFile })"));
  assert.ok(body.includes("postOpenScript({ how: 'new' })"));
  assert.ok(body.includes('parsed?.output?.error'), '必须检查 script_run 内层 output.error');
});

test('#10 BAE 打开与隐藏去重：切走再切回、切语言不重复 open；leave 只发一次 hide', () => {
  const bindIdx = motionViewSrc.indexOf('const bind = async () => {');
  assert.ok(bindIdx > 0);
  const bindBody = motionViewSrc.slice(bindIdx, bindIdx + 2400);
  assert.ok(!bindBody.includes('await bae.open()'), '绑定 effect 不应自行 bae.open()');
  assert.ok(bindBody.includes('ensureOpen()'));
  // 绑定 effect 的依赖数组不含 t，不随语言切换重绑
  assert.match(motionViewSrc, /\}, \[bae, store, shown, motionId, ensureOpen\]\);/);

  const visStart = motionViewSrc.indexOf('if (!shown) { hideOnce(); return undefined; }');
  assert.ok(visStart > 0);
  const visLeaveBranch = motionViewSrc.slice(visStart, visStart + 60);
  assert.doesNotMatch(visLeaveBranch, /bae\.hide\(\)/);
  assert.match(motionViewSrc, /return \(\) => \{\s*live = false;\s*hideOnce\(\);/);
});
