import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 这个测试钉住智能切分（方案一 C28 / 组 F）的前端侧：
 *  - 时间线工具条上确实有那个按钮（Timeline 的 smartCut 道具与那个按钮）；
 *  - 页面把面板挂上了（ProjectView 传了 smartCut，也画了面板）；
 *  - 面板用的是 api.ts 里那两个方法，四个方式都在；
 *  - 切点是素材自己的时间：面板里没有把它换算到时间线上（那是服务端按 trim 找的）。
 */

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

test('时间线工具条上有一个「智能切分」按钮', () => {
  const timeline = read('../Timeline.tsx');
  assert.ok(timeline.includes('smartCut?: { onOpen: () => void; disabled?: boolean }'), 'Timeline 的道具里要有 smartCut');
  assert.ok(timeline.includes('testId="smart-cut"'), '按钮要有一个稳定的钩子（data-tool）');
  assert.ok(timeline.includes('ai.cuts.title'), '按钮上的字是词条里的');
});

test('页面把面板挂上了', () => {
  const view = read('../ProjectView.tsx');
  assert.ok(view.includes('smartCut={{ onOpen: () => setSmartCutOpen(true)'), 'Timeline 要收到 smartCut');
  assert.ok(view.includes('<SmartCutPanel'), '面板要画出来');
  assert.ok(view.includes('clips={smartCutClips}'), '面板要拿到这个项目的视频片段');
  assert.ok(view.includes('projectId={projectId}'), '面板要知道是哪个项目');
});

test('面板用的是 api.ts 里那两个方法，四个方式都在', () => {
  const panel = read('./SmartCutPanel.tsx');
  assert.ok(panel.includes('api.aiDetectCuts'), '检测走 api.ts 的方法');
  assert.ok(panel.includes('api.aiApplyCuts'), '应用走 api.ts 的方法');
  for (const mode of ['shots', 'breaths', 'beats', 'bars']) {
    assert.ok(panel.includes(`'${mode}'`), `方式 ${mode} 要在`);
  }
  const api = read('../../api.ts');
  assert.ok(api.includes("'ai/detect-cuts'"), 'api.ts 里要有检测这个路由');
  assert.ok(api.includes("'ai/detect-cuts/apply'"), 'api.ts 里要有应用这个路由');
});

test('切点是素材自己的时间：面板里不把它换算到时间线上', () => {
  const preview = read('./CutPreview.tsx');
  assert.ok(preview.includes('one.at'), '切点用的是服务端给的那个秒数');
  assert.ok(!preview.includes('pxPerMs'), '面板不碰时间线的像素');
});
