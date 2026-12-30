import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const ui = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const desk = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('#05 / #10: open 与 store/render 都有明确阶段报错和草稿保留，重试入口存在', () => {
  const body = ui('./MotionView.tsx');
  assert.match(body, /stampFailed/);
  assert.match(body, /store\.store\(bound\.id, projectIdRef\.current \?\? undefined,/);
  assert.ok(body.indexOf('store.store(') < body.indexOf('store.render('), '存回工程发生在重渲之前');
  assert.match(body, /saveStepFailed/);
  assert.match(body, /renderStepFailed/);
  assert.match(body, /data-motion-retry/);
  assert.match(body, /autoRef\.current\) void syncRef\.current\(true\)/);
});

test('#02 / #03: 草稿冲突二选一按钮（保留或 overwrite 覆盖）与基线条件写、冲突重试接线完整', () => {
  const body = ui('./MotionView.tsx');
  const preload = desk('../../../../../../../apps/desktop/src/preload.cjs');
  const main = desk('../../../../../../../apps/desktop/src/main.mjs');
  const store = desk('../../../../../../../apps/desktop/src/motion-store.mjs');
  assert.match(body, /data-motion-draft-keep/);
  assert.match(body, /data-motion-draft-overwrite/);
  assert.match(body, /store\.open\(draftBar\.id, projectIdRef\.current \?\? undefined, \{ overwrite: true \}\)/);
  assert.match(body, /expectedBaseSha: bound\.baseSha \?\? undefined, force/);
  assert.match(body, /saved\.conflict/);
  assert.match(preload, /open: \(id, projectId, opts\) => ipcRenderer\.invoke\('desktop:motion:open', \{[^}]*overwrite:/);
  assert.match(preload, /store: \(id, projectId, opts\) => ipcRenderer\.invoke\('desktop:motion:store', \{[^}]*expectedBaseSha:/);
  assert.match(main, /conflict: error\?\.code === 'MOTION_BASE_CHANGED'/);
  assert.match(store, /expectedBaseSha/);
  assert.match(store, /MOTION_BASE_CHANGED/);
});

test('#06: removeMotion 接上 preload / 主进程 IPC 与界面二次确认入口', () => {
  const body = ui('./MotionView.tsx');
  const preload = desk('../../../../../../../apps/desktop/src/preload.cjs');
  const main = desk('../../../../../../../apps/desktop/src/main.mjs');
  assert.match(preload, /remove: \(id, projectId\) => ipcRenderer\.invoke\('desktop:motion:remove', \{[^}]*projectId/);
  assert.match(main, /ipcMain\.handle\('desktop:motion:remove'/);
  assert.match(main, /await removeMotion\(root, String\(payload\?\.id \?\? ''\)\)/);
  assert.match(body, /data-motion-remove/);
  assert.match(body, /store\.remove\(motionId, projectIdRef\.current \?\? undefined\)/);
  assert.match(body, /confirmRemove/);
});

test('#10: 显示隐藏 effect 不依赖 language（t），绑定 effect 切走保留 boundRef 切回复用 BAE 内存工程', () => {
  const body = ui('./MotionView.tsx');
  const shownStart = body.indexOf('}, [bae, shown, ensureOpen, hideOnce]);');
  assert.ok(shownStart > 0, 'show/hide effect keeps deps without t');
  assert.ok(body.includes('if (!shown || !motionId) return undefined;'), '切走不清 boundRef，切回可复用');
  assert.match(body, /\}, \[bae, store, shown, motionId, ensureOpen, rebindTick\]\);/);
  assert.match(body, /normBaePath\(String\(activeNow\.project\)\) === normBaePath\(prev\.file\)/);
  const reuseIdx = body.indexOf('normBaePath(String(activeNow.project))');
  const openIdx = body.indexOf('const made = await store.open(motionId');
  assert.ok(reuseIdx > 0 && openIdx > reuseIdx, '复用判断在重新 store.open 之前');
});

test('#04: 动效片段双击进入动效页，普通片段不拦截，且只走 onEnterCompound', () => {
  const timeline = ui('../Timeline.tsx');
  assert.match(timeline, /motionClip/);
  assert.match(timeline, /onEnterCompound/);
  assert.match(timeline, /timeline\.motionOpenHint/);
});

test('内部智能体直接控制 BAE：AI 抽屉 autoSend 进内置聊天，内置 Pi 注册 bae_tools / bae_call 原生工具', () => {
  const body = ui('./MotionView.tsx');
  const piAgent = desk('../../../../../../../apps/desktop/src/pi-agent.mjs');
  const agents = desk('../../../../../../../apps/desktop/src/agents.mjs');
  const piBae = desk('../../../../../../../apps/desktop/src/pi-bae-tools.mjs');
  const zh = ui('../../i18n/zh-CN.ts');
  assert.match(body, /studioHost\.ask\(\{ text, refs: \[\], autoSend: true,/);
  assert.match(body, /data-motion-agent-send/);
  assert.match(body, /data-motion-ai-prompt/);
  assert.match(zh, /bae_call/);
  assert.match(piAgent, /baeToolDefinitions/);
  assert.match(piAgent, /'ask', 'bae_tools', 'bae_call'/);
  assert.match(agents, /OPENFILM_PI = JSON\.stringify\([\s\S]{0,400}?baeMcp:/);
  assert.match(piBae, /mcp-endpoint\.json/);
});

test('#10 关联: openProject post 桥投递打开（弃用无窗口引擎不支持的 app.open）', () => {
  const body = ui('./MotionView.tsx');
  const start = body.indexOf('const postOpenScript =');
  const end = body.indexOf('export function MotionView');
  assert.ok(start > 0 && end > start);
  const slice = body.slice(start, end);
  assert.ok(slice.includes("how: 'new'"), '空工作副本走 how:new');
  assert.ok(slice.includes('app.project.save(new File('), '新建后另存到工作副本路径');
  assert.ok(slice.includes("how: 'open', path: madeFile"), '已有动效走 how:open');
  assert.ok(slice.includes('__host("application"'), '通过 post 桥投递');
  assert.ok(body.includes('parsed?.output?.error'), '解析 script_run 内层 error');
});
