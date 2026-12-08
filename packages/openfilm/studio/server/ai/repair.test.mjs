import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError } from '../http.mjs';
import { depsRoute, forgetIndex, inspectWorkflow, localSimilar, nodeTypesOf, modelNamesOf, planOf, parseIndex, runPlan } from './repair.mjs';

/**
 * 这个测试钉住什么（组 D）：
 *  - 体检说的是**本机的事实**：装了的节点不算缺，缺了的算；
 *  - 本机有的相似模型优先（免下载），绑定的步骤排在下载之前；
 *  - pip 的那一步只提示，服务端不执行；
 *  - 没有索引来源时离线降级（不阻塞生成），有来源时按索引说；
 *  - 补齐任务只做绑定，其余给人命令；没确认不动手。
 */

/** 一次调用（像 server.mjs 那样：路径拆开，每一段解码）。 */
const call = async (/** @type {any} */ deps, /** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: `/api/ai/${path}` });
  try {
    await depsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, deps);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null, error: null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) }, error: e };
    throw e;
  }
};

/** 一个像 ComfyUI 便携包的文件夹：custom_nodes 里有登记了节点的 python。 */
const makeComfy = (nodes) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-comfy-'));
  const pkg = join(dir, 'ComfyUI', 'custom_nodes', 'demo-pack');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'nodes.py'), Object.entries(nodes).map(([name]) => `    "${name}": (lambda: 1),\n`).join(''));
  return dir;
};

/** 一份假的工作流（API 格式 + 自己说的 extra）。 */
const workflowOf = (patch = {}) => ({
  nodes: {
    1: { class_type: 'KSampler', inputs: {} },
    2: { class_type: 'MyFancyNode', inputs: {} },
    3: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt: 'dreamshaper_v8.safetensors' } },
  },
  extra: { custom_nodes: [{ name: 'demo-pack', repo: 'https://github.com/demo/demo-pack', node_types: ['MyFancyNode'] }] },
  ...patch,
});

test('体检说的是本机的事实：装了的节点不算缺，没装的算', () => {
  const comfy = makeComfy({ KSampler: 1, CheckpointLoaderSimple: 1 });
  try {
    const report = inspectWorkflow({ workflow: workflowOf(), comfyFolder: comfy, modelRoots: [] });
    const names = report.missingNodes.map((/** @type {any} */ one) => one.name);
    assert.deepEqual(names, ['MyFancyNode'], '本机装了的节点不算缺');
    const one = report.missingNodes[0];
    assert.equal(one.source, 'workflow-meta', '工作流自己说了哪个仓库有它，就信它');
    assert.equal(one.repo, 'https://github.com/demo/demo-pack');
  } finally {
    rmSync(comfy, { recursive: true, force: true });
  }
});

test('本机有的相似模型会被找出来（免下载）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-models-'));
  try {
    writeFileSync(join(dir, 'dreamshaper_v8.ckpt'), 'x');
    const models = new Map([['dreamshaper_v8.ckpt', { path: join(dir, 'dreamshaper_v8.ckpt'), name: 'dreamshaper_v8.ckpt', size: 1 }]]);
    const similar = localSimilar('dreamshaper_v8.safetensors', models);
    assert.ok(similar, '同一个模型名、格式不同，要找得到');
    assert.equal(similar?.name, 'dreamshaper_v8.ckpt');
    assert.ok(similar?.reason.includes('dreamshaper_v8.ckpt'));
    const report = inspectWorkflow({ workflow: workflowOf(), comfyFolder: '', modelRoots: [dir] });
    const one = report.missingModels.find((/** @type {any} */ m) => m.fileName === 'dreamshaper_v8.safetensors');
    assert.ok(one, '缺的那个模型要报出来');
    assert.ok(one?.localSimilar, '并且要说本机有相近的');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('计划里：本机有的先绑（免下载），下载排在后面，pip 只列出来', () => {
  const plan = planOf({
    missingNodes: [{ name: 'MyFancyNode', source: 'workflow-meta', repo: 'https://github.com/demo/demo-pack' }, { name: 'MysteryNode', source: 'package-name' }],
    missingModels: [
      { fileName: 'a.safetensors', source: 'manifest' },
      { fileName: 'b.safetensors', source: 'manifest', localSimilar: { path: '/tmp/b.ckpt', name: 'b.ckpt', size: 2, reason: '同名' } },
    ],
    requirements: ['torch>=2.1'],
    netdiskUrl: 'https://pan.quark.cn/s/437e01bca2c9',
  });
  const kinds = plan.steps.map((/** @type {any} */ one) => one.kind);
  assert.deepEqual(kinds, ['install-node', 'bind-local-model', 'download-model', 'pip-requirements', 'restart-comfy']);
  const bind = plan.steps.findIndex((/** @type {any} */ one) => one.kind === 'bind-local-model');
  const download = plan.steps.findIndex((/** @type {any} */ one) => one.kind === 'download-model');
  assert.ok(bind < download, '绑定的步骤必须在下载之前');
  const pip = plan.steps.find((/** @type {any} */ one) => one.kind === 'pip-requirements');
  assert.equal(pip?.file, 'torch>=2.1');
  const download1 = plan.steps.find((/** @type {any} */ one) => one.kind === 'download-model');
  assert.equal(download1?.url, 'https://pan.quark.cn/s/437e01bca2c9', '没有地址就用网盘那一个');
  assert.equal(download1?.mirror, 'netdisk');
  assert.ok(plan.warnings.some((/** @type {string} */ one) => one.includes('MysteryNode')), '装在哪儿都不知道的，要说一声');
});

test('跑计划：只绑模型，pip 不执行，其余给人命令', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-bind-'));
  const models = mkdtempSync(join(tmpdir(), 'of-bind-models-'));
  try {
    writeFileSync(join(dir, 'b.ckpt'), 'x');
    const job = await runPlan({
      planId: 'p1',
      steps: [
        { kind: 'bind-local-model', from: join(dir, 'b.ckpt'), to: 'b.ckpt' },
        { kind: 'pip-requirements', file: 'torch>=2.1' },
        { kind: 'install-node', repo: 'https://github.com/demo/demo-pack', name: 'MyFancyNode' },
      ],
    }, { modelRoots: [models], now: () => 1 });
    assert.equal(job.steps[0].state, 'done', '绑定是服务端自己做的');
    assert.equal(job.steps[1].state, 'notice', 'pip 只提示');
    assert.ok(job.steps[1].detail.includes('pip install'));
    assert.equal(job.steps[2].state, 'needs-manual', '装节点自己来');
    assert.equal(job.state, 'partial', '有人工的步骤，就是部分完成');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(models, { recursive: true, force: true });
  }
});

test('离线就是离线：没有索引来源时说清楚，不拦着生成', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-deps-'));
  try {
    const deps = {
      project: async () => ({ path: root }),
      prefs: { read: () => ({ ai: { workflowIndexSources: [] } }) },
      comfyFolder: () => '',
      now: () => 1000,
    };
    const got = await call(deps, 'POST', 'deps/inspect', { projectId: 'p1', workflow: workflowOf() });
    assert.equal(got.status, 200);
    assert.equal(got.body.notice, '离线：仅比对本机已装节点');
    assert.deepEqual(got.body.indexStatus.sources, []);
    assert.equal(got.body.indexStatus.cachedAt, null);
    assert.equal(got.body.netdiskUrl, 'https://pan.quark.cn/s/437e01bca2c9', '网盘地址是服务端的，不在组件里');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('索引里有它，就说它是哪个仓库的', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-deps-'));
  try {
    const deps = {
      project: async () => ({ path: root }),
      prefs: { read: () => ({ ai: { workflowIndexSources: ['https://index.example/one.json'] } }) },
      comfyFolder: () => '',
      fetchImpl: async () => ({ ok: true, json: async () => ({ MysteryNode: { repo: 'https://github.com/who/mystery' } }) }),
      now: () => 1000,
    };
    const got = await call(deps, 'POST', 'deps/inspect', { projectId: 'p1', workflow: { nodes: { 1: { class_type: 'MysteryNode' } } } });
    assert.equal(got.status, 200);
    const one = got.body.missingNodes.find((/** @type {any} */ x) => x.name === 'MysteryNode');
    assert.equal(one.source, 'manager-index');
    assert.equal(one.repo, 'https://github.com/who/mystery');
    assert.deepEqual(got.body.indexStatus.sources, ['https://index.example/one.json']);
    assert.equal(got.body.notice, undefined, '有索引就没什么要提醒的');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('取不到索引就当没有（离线降级），不装作拿到了', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-deps-'));
  try {
    /* 索引缓存在进程里（七天），上一个用例刚取过 —— 先忘了，才测得到「取不到」 */
    forgetIndex();
    const deps = {
      project: async () => ({ path: root }),
      prefs: { read: () => ({ ai: { workflowIndexSources: ['https://index.example/one.json'] } }) },
      comfyFolder: () => '',
      fetchImpl: async () => { throw new Error('no network'); },
      now: () => 1000,
    };
    const got = await call(deps, 'POST', 'deps/inspect', { projectId: 'p1', workflow: { nodes: { 1: { class_type: 'MysteryNode' } } } });
    assert.equal(got.status, 200);
    assert.deepEqual(got.body.indexStatus.sources, []);
    assert.equal(got.body.notice, '离线：仅比对本机已装节点');
    assert.equal(got.body.missingNodes[0].source, 'package-name', '没有索引就说不出它装在哪儿');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('没有确认不动手', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-deps-'));
  try {
    const deps = { project: async () => ({ path: root }), prefs: { read: () => ({}) }, comfyFolder: () => '' };
    const plan = await call(deps, 'POST', 'deps/repair-plan', { report: { missingNodes: [], missingModels: [] } });
    assert.equal(plan.status, 200);
    assert.ok(plan.body.planId);
    const refused = await call(deps, 'POST', 'deps/repair/execute', { planId: plan.body.planId });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'not-confirmed');
    const done = await call(deps, 'POST', 'deps/repair/execute', { planId: plan.body.planId, confirm: true });
    assert.equal(done.status, 200);
    assert.ok(done.body.jobId);
    const job = await call(deps, 'GET', `deps/repair/job/${done.body.jobId}`);
    assert.equal(job.status, 200);
    assert.equal(job.body.jobId, done.body.jobId);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('这里没有的路径，是它自己的 404', async () => {
  const deps = { prefs: { read: () => ({}) } };
  const got = await call(deps, 'GET', 'deps/nope');
  assert.equal(got.status, 404);
  assert.equal(got.body.code, 'no-such-api');
});

test('两种工作流的形状都认：图格式的 type 与 API 格式的 class_type', () => {
  assert.deepEqual(nodeTypesOf({ nodes: [{ type: 'KSampler' }, { type: 'KSampler' }, { type: 'LoadImage' }] }), ['KSampler', 'LoadImage']);
  assert.deepEqual(nodeTypesOf({ prompt: { 1: { class_type: 'KSampler' } } }), ['KSampler']);
  assert.deepEqual(modelNamesOf({ nodes: [{ widgets_values: ['a.safetensors', 3] }] }), ['a.safetensors']);
});

test('索引的两种样子都认：仓库地址与 Manager 那种 reference', () => {
  const one = parseIndex({ A: { repo: 'owner/a' }, B: 'owner/b', C: { reference: 'https://github.com/owner/c' } });
  assert.equal(one.get('A')?.repo, 'owner/a');
  assert.equal(one.get('B')?.repo, 'owner/b');
  assert.equal(one.get('C')?.repo, 'owner/c');
});
