// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ERROR_TEXT, IMAGE_STAGES, RIG_STAGES, activityAfter, errorCodeOf, imageInfo, injectParams, progressAfter,
  stageForNode, stagePercent, uiToApi,
} from './model3d.mjs';

/* ── 工作流 UI → API ── */

const objectInfo = {
  Gen: {
    input: {
      required: {
        image: [['a.png'], { image_upload: true }],
        steps: ['INT', { default: 20, control_after_generate: true }],
        seed: ['INT', { control_after_generate: true }],
        mode: ['COMFY_DYNAMICCOMBO_V3', {
          options: [{ key: 'solid', inputs: { required: { fill: ['FLOAT', {}], qef: ['BOOLEAN', {}] } } }],
        }],
        mesh: ['TRIMESH', {}],
      },
    },
    input_order: { required: ['image', 'steps', 'seed', 'mode', 'mesh'] },
  },
  Save: {
    input: {
      required: {
        filename_prefix: ['STRING', { default: '3d/x' }],
        viewport_state: ['LOAD_3D', {}],
        width: ['INT', { default: 1024 }],
      },
    },
    input_order: { required: ['filename_prefix', 'viewport_state', 'width'] },
  },
  Src: { input: { required: {} }, input_order: { required: [] } },
};

test('uiToApi maps links, widgets, control_after_generate and dynamic combos', () => {
  const ui = {
    nodes: [
      {
        id: 1,
        type: 'Gen',
        inputs: [{ name: 'mesh', link: 2 }, { name: 'image', link: null }],
        widgets_values: ['a.png', 20, 'fixed', 7, 'fixed', 'solid', 1.5, true],
      },
      { id: 2, type: 'Src', inputs: [], widgets_values: [] },
    ],
    links: [[2, 2, 0, 1, 0, 'TRIMESH']],
  };
  const graph = uiToApi(ui, objectInfo);
  assert.deepEqual(graph['1'].inputs, {
    mesh: ['2', 0], image: 'a.png', steps: 20, seed: 7, mode: 'solid', 'mode.fill': 1.5, 'mode.qef': true,
  });
  assert.equal(graph['1'].class_type, 'Gen');
});

test('uiToApi reads widget values by position, including LOAD_3D viewport state', () => {
  const ui = {
    nodes: [{
      id: 3,
      type: 'Save',
      inputs: [],
      /* 位置值是页面当前显示的值；widgets_values_named 可能是过时快照，不能用 */
      widgets_values: ['3d/out', '', 1024],
      widgets_values_named: { filename_prefix: '3d/stale', viewport_state: '', width: 512 },
    }],
    links: [],
  };
  assert.deepEqual(uiToApi(ui, objectInfo)['3'].inputs, {
    filename_prefix: '3d/out', viewport_state: '', width: 1024,
  });
});

test('uiToApi skips muted nodes and node types the engine does not know', () => {
  const ui = {
    nodes: [
      { id: 4, type: 'Gen', mode: 2, inputs: [], widgets_values: ['a.png', 1, 'fixed', 1, 'fixed', 'solid', 0, false] },
      { id: 5, type: 'Note', inputs: [], widgets_values: ['hello'] },
    ],
    links: [],
  };
  assert.deepEqual(uiToApi(ui, objectInfo), {});
});

test('uiToApi keeps a link on a widget input instead of the saved widget value', () => {
  /* 10 号预览节点的 fbx_output_path 是 STRING 控件，但同时被 42 号连线占用；
     用 widgets_values 覆盖连线会让它先于 42 执行。位置计数仍要跳过这个值。 */
  const ui = {
    nodes: [
      { id: 6, type: 'Save', inputs: [{ name: 'width', link: 7 }], widgets_values: ['3d/out', '', 512] },
      { id: 2, type: 'Src', inputs: [], widgets_values: [] },
    ],
    links: [[7, 2, 0, 6, 2, 'INT']],
  };
  const graph = uiToApi(ui, objectInfo);
  assert.deepEqual(graph['6'].inputs, { width: ['2', 0], filename_prefix: '3d/out', viewport_state: '' });
});

/* ── 参数注入 ── */

test('image2mesh writes faces, texture, background switch and a task-scoped prefix', () => {
  const graph = {
    '122': { class_type: 'LoadImage', inputs: {} },
    '186': { class_type: 'DecimateMesh', inputs: {} },
    '288': { class_type: 'PrimitiveInt', inputs: {} },
    '147': { class_type: 'BakeTextureFromVoxel', inputs: { texture_size: ['288', 0] } },
    '248': { class_type: 'ComfySwitchNode', inputs: {} },
    '316': { class_type: 'PrimitiveBoolean', inputs: {} },
    '322': { class_type: 'Save3DAdvanced', inputs: {} },
  };
  injectParams('image2mesh', graph, { taskId: '3d-abc', image: 'uploads/3d-abc.png', faces: 300000, texture: 2048, removeBg: false });
  assert.equal(graph['122'].inputs.image, 'uploads/3d-abc.png');
  assert.equal(graph['186'].inputs.target_face_count, 300000);
  assert.equal(graph['288'].inputs.value, 2048);
  /* 147 的分辨率由 288 连线驱动，注入不应把它改成字面量 */
  assert.deepEqual(graph['147'].inputs.texture_size, ['288', 0]);
  assert.equal(graph['248'].inputs.switch, false);
  assert.equal(graph['316'].inputs.value, false);
  assert.equal(graph['322'].inputs.filename_prefix, '3d/Img2Mesh_3d-abc');
});

test('autorig points LoadMesh at the staged GLB and leaves the preview wired to MIA', () => {
  const graph = {
    '27': { class_type: 'UniRigLoadMesh', inputs: {} },
    '42': { class_type: 'MIAAutoRig', inputs: {} },
    '10': { class_type: 'UniRigPreviewRiggedMesh', inputs: { fbx_output_path: ['42', 0] } },
  };
  injectParams('autorig', graph, { taskId: '3d-xyz', meshInput: '3d-xyz_input.glb' });
  assert.equal(graph['27'].inputs.file_path, '@output/3d/3d-xyz_input.glb');
  assert.equal(graph['42'].inputs.fbx_name, '3d-xyz_rigged');
  assert.deepEqual(
    [graph['42'].inputs.no_fingers, graph['42'].inputs.use_normal, graph['42'].inputs.reset_to_rest],
    [false, true, true],
  );
  /* 10 号的路径必须继续来自 42，否则会在 MIA 出文件前执行并报 FBX not found */
  assert.deepEqual(graph['10'].inputs.fbx_output_path, ['42', 0]);
});

/* ── 阶段与进度 ── */

test('node ids name the stage of each run', () => {
  assert.equal(stageForNode('image2mesh', '192'), 'bg_removal');
  assert.equal(stageForNode('image2mesh', '56'), 'geometry');
  assert.equal(stageForNode('image2mesh', 4), 'shape');
  /* 形状精修的两个 KSampler 属于 shape，不能算 texture，否则进度第一分钟就冲到 75%+ */
  assert.equal(stageForNode('image2mesh', '18'), 'shape');
  assert.equal(stageForNode('image2mesh', '23'), 'shape');
  assert.equal(stageForNode('image2mesh', '12'), 'shape');
  assert.equal(stageForNode('image2mesh', '147'), 'texture');
  assert.equal(stageForNode('image2mesh', '322'), 'export');
  /* 246/247 是早期临时预览节点，不能算 export */
  assert.equal(stageForNode('image2mesh', '246'), '');
  assert.equal(stageForNode('image2mesh', '247'), '');
  assert.equal(stageForNode('image2mesh', '288'), '');
  assert.equal(stageForNode('image2mesh', 'unknown'), '');
  assert.equal(stageForNode('autorig', '41'), 'weights');
  assert.equal(stageForNode('autorig', '42'), 'rig');
  assert.equal(stageForNode('autorig', '10'), 'skin');
});

test('a stage inside another divides the bar evenly (8 stages, 3rd at 50% is 31%)', () => {
  assert.equal(stagePercent('image2mesh', IMAGE_STAGES[2], 1, 2), 31);
  assert.equal(stagePercent('autorig', RIG_STAGES[1], 1, 2), 38);
  assert.equal(stagePercent('autorig', 'export'), 75);
});

test('progress never goes backwards and ignores unrelated nodes', () => {
  let at = { stage: 'prepare', percent: 0 };
  at = progressAfter('image2mesh', at, { type: 'execution_start' });
  assert.deepEqual(at, { stage: 'prepare', percent: 0 });
  at = progressAfter('image2mesh', at, { type: 'executing', data: { node: '192' } });
  assert.equal(at.stage, 'bg_removal');
  assert.equal(at.percent, 13);
  at = progressAfter('image2mesh', at, { type: 'progress', data: { node: '56', value: 1, max: 2 } });
  assert.deepEqual(at, { stage: 'geometry', percent: 31 });
  at = progressAfter('image2mesh', at, { type: 'progress', data: { node: '56', value: 0, max: 2 } });
  assert.equal(at.percent, 31);
  assert.deepEqual(progressAfter('image2mesh', at, { type: 'executing', data: { node: '999' } }), at);
  /* 缓存命中也会发 executing，但它没跑，不能抬进度 */
  assert.deepEqual(progressAfter('image2mesh', at, { type: 'executing', data: { node: '147', cached: true } }), at);
});

test('a later sampler is alive even when its progress cannot raise the global bar', () => {
  /* 实测：20 步的 KSampler 先把 shape 顶到 50%，随后 12 步的 23 号进入 Model Initializing；
     2 分 42 秒后它发出的第一条 progress 是 1/12（折算 39%，被 50% 盖住）。旧逻辑不刷新停滞
     计时，executing 之后整 5 分钟就被 E_TIMEOUT 误杀。这里同时验证：节点自己的步数前进算活动，
     初始化期间（没有第一个 progress）不算停滞，真正没有新进展仍会被停滞判定拦住。 */
  let at = { stage: 'prepare', percent: 0 };
  at = progressAfter('image2mesh', at, { type: 'executing', data: { node: '18' } });
  at = progressAfter('image2mesh', at, { type: 'progress', data: { node: '18', value: 20, max: 20 } });
  assert.deepEqual(at, { stage: 'shape', percent: 50 });

  let activity = { node: '', value: -1, awaitingFirst: false };
  /* 23 号开始执行：还没出第一个 progress，模型初始化期间不能判停滞 */
  activity = activityAfter(activity, { type: 'executing', data: { node: '23' } });
  assert.deepEqual([activity.node, activity.awaitingFirst, activity.moved], ['23', true, true]);

  /* 初始化后的第一条 progress：全局百分比停在 50%，但本节点 0→1 是真实活动 */
  const before = { ...at };
  at = progressAfter('image2mesh', at, { type: 'progress', data: { node: '23', value: 1, max: 12 } });
  assert.deepEqual(at, before);
  activity = activityAfter(activity, { type: 'progress', data: { node: '23', value: 1, max: 12 } });
  assert.deepEqual([activity.awaitingFirst, activity.moved, activity.value], [false, true, 1]);

  /* 同一帧重复（预览）不算新推进；真正卡住的节点不会被误判成活动 */
  activity = activityAfter(activity, { type: 'progress', data: { node: '23', value: 1, max: 12 } });
  assert.equal(activity.moved, false);

  /* 换成下一个节点后重新进入「等第一个 progress」的初始化保护 */
  activity = activityAfter(activity, { type: 'executing', data: { node: '12' } });
  assert.deepEqual([activity.node, activity.awaitingFirst], ['12', true]);
  activity = activityAfter(activity, { type: 'progress', data: { node: '12', value: 3, max: 12 } });
  assert.equal(activity.moved, true);
});

/* ── 错误码 ── */

test('failures are classified into the four codes the page explains', () => {
  assert.equal(errorCodeOf({ messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] }), 'E_OOM');
  assert.equal(errorCodeOf({ detail: 'Prompt outputs failed validation: node_errors' }), 'E_WORKFLOW');
  assert.equal(errorCodeOf({ messages: [['execution_error', { exception_message: 'fetch failed' }]] }), 'E_ENGINE');
  assert.equal(errorCodeOf({}), '');
  for (const code of ['E_TIMEOUT', 'E_OOM', 'E_BAD_IMAGE', 'E_ENGINE']) assert.ok(ERROR_TEXT[code]);
  assert.ok(IMAGE_STAGES.length === 8 && RIG_STAGES.length === 4);
});

/* ── 图片头部 ── */

test('imageInfo reads PNG, JPEG and WebP dimensions; other bytes are refused', () => {
  const png = Buffer.alloc(24);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(800, 16);
  png.writeUInt32BE(1200, 20);
  assert.deepEqual(imageInfo(png), { type: 'png', width: 800, height: 1200 });

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03]);
  assert.deepEqual(imageInfo(jpeg), { type: 'jpeg', width: 800, height: 600 });

  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'latin1');
  webp.write('WEBP', 8, 'latin1');
  webp.write('VP8X', 12, 'latin1');
  webp.writeUIntLE(799, 24, 3);
  webp.writeUIntLE(1199, 27, 3);
  assert.deepEqual(imageInfo(webp), { type: 'webp', width: 800, height: 1200 });

  assert.equal(imageInfo(Buffer.from('not an image at all')), null);
});
