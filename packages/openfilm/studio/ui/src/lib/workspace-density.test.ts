/** Simple 态的面板折叠判定：advanced 原样返回，simple 折叠全部辅助面板而保留工作区与 chat。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldedPanelsFor, SIMPLE_FOLDED_FLAGS } from './workspace-density.ts';
import { defaultWorkspace, type WorkspaceLayout } from './workspaces.ts';

const allOpen = (page: 'edit' | 'canvas' | 'audio' | 'deliver' = 'edit'): WorkspaceLayout => ({
  ...defaultWorkspace(page),
  assets: true, layers: true, timeline: true, inspector: true,
  mixer: true, scopes: true, exportQueue: true,
  chat: true, stage: true,
});

test('advanced：原样返回同一个对象，不改写任何面板 flag', () => {
  const layout = allOpen();
  assert.equal(foldedPanelsFor('advanced', layout), layout);
  for (const flag of SIMPLE_FOLDED_FLAGS) assert.equal(layout[flag], true, `${flag} 不该被改写`);
});

test('simple：折叠全部辅助面板，且不改动传入的 layout', () => {
  const layout = allOpen();
  const folded = foldedPanelsFor('simple', layout);
  assert.notEqual(folded, layout, 'simple 应返回副本，避免写回持久化对象');
  for (const flag of SIMPLE_FOLDED_FLAGS) {
    assert.equal(folded[flag], false, `${flag} 应被折叠`);
    assert.equal(layout[flag], true, `${flag} 不能写回传入的 layout`);
  }
  assert.equal(folded.density, layout.density, '布局自身的 density 字段不能被折叠函数改写');
});

test('simple：保留 chat / stage / viewer / canvas 与全部几何字段', () => {
  const layout = allOpen();
  const folded = foldedPanelsFor('simple', layout);
  assert.equal(folded.chat, true, 'chat 是宿主原生入口，不能折叠');
  assert.equal(folded.stage, true, '外部监视器窗口时 stage 关闭，这是原样保留而非 simple 折叠');
  /* viewer / canvas 不是独立 flag：它们由 mode 与 stage 决定，mode 未被改写即视图身份保留 */
  assert.equal(folded.mode, 'edit', 'edit 页的 viewer 身份保留');
  assert.equal(folded.page, layout.page);
  for (const key of ['libraryDock', 'chatSide', 'layersSide', 'inspectorSide', 'timelineEdge',
    'assetsWidth', 'libraryHeight', 'layersWidth', 'inspectorWidth', 'mixerHeight', 'scopesWidth',
    'exportQueueWidth', 'timelineHeight', 'chatWidth'] as const) {
    assert.deepEqual(folded[key], layout[key], `${key} 应原样保留`);
  }
  const canvas = allOpen('canvas');
  const foldedCanvas = foldedPanelsFor('simple', canvas);
  assert.equal(foldedCanvas.mode, 'canvas', 'canvas 页的画布身份保留');
  assert.equal(foldedCanvas.chat, true);
  assert.equal(foldedCanvas.stage, true);
  assert.equal(foldedCanvas.assets, false);
});
