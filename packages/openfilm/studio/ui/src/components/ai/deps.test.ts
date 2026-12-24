import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 这个测试钉住依赖体检与一键补齐（方案一 C22/C23 / 组 D）的前端侧：
 *  - 「我的工作流」里那个体检按钮是真的接上了（不是那个「下一阶段才有」的话）；
 *  - 面板与计划视图接的是 api.ts 里那几个方法；
 *  - 网盘地址不在组件里写死（是服务端给的）；
 *  - 两条硬约束在页面上也说得清：pip 只提示、本机有的先绑。
 *
 * 工作流目录与其体检原先在 AI 页里，AI 页拿掉之后挂到「设置 › 工作流」（settings/WorkflowsSection.tsx），
 * 所以这里读的是那个面板。
 */

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const workflows = readFileSync(new URL('../settings/WorkflowsSection.tsx', import.meta.url), 'utf8');

test('体检按钮是真的接上了', () => {
  assert.ok(workflows.includes('onCheck={(workflow) => void checkDeps(workflow)}'), '那个按钮要真的去体检');
  assert.ok(!workflows.includes("onCheck={() => setImportError(t('ai.mine.checkNotYet'))}"), '不是那句「下一阶段才有」');
  assert.ok(workflows.includes('api.aiDepsInspect'), '体检走 api.ts 的方法');
  assert.ok(workflows.includes('api.aiDepsRepairPlan'), '做计划走 api.ts 的方法');
  assert.ok(workflows.includes('api.aiDepsRepairExecute'), '执行走 api.ts 的方法');
  assert.ok(workflows.includes('<DependencyCheck'), '体检面板要画出来');
  assert.ok(workflows.includes('<RepairPlanView'), '补齐计划要画出来');
});

test('网盘地址不在组件里写死（是服务端给的）', () => {
  for (const name of ['./DependencyCheck.tsx', './RepairPlanView.tsx', './SmartCutPanel.tsx']) {
    assert.ok(!read(name).includes('pan.quark.cn'), `${name} 里不该写死网盘地址`);
  }
  assert.ok(!workflows.includes('pan.quark.cn'), '工作流面板里也不该写死网盘地址');
  const server = read('../../../../server/ai/repair.mjs');
  assert.ok(server.includes("'https://pan.quark.cn/s/437e01bca2c9'"), '网盘地址是服务端的常量');
});

test('两条硬约束在计划里排得对：本机有的先绑，pip 只提示', () => {
  const server = read('../../../../server/ai/repair.mjs');
  const bind = server.indexOf("kind: 'bind-local-model'");
  const download = server.indexOf("kind: 'download-model'");
  assert.ok(bind > 0 && download > 0, '两种步骤都要有');
  assert.ok(bind < download, '绑定的步骤排在下载的前面（免下载）');
  assert.ok(server.includes("kind: 'pip-requirements'"), 'pip 的那一步要在计划里');
  assert.ok(server.includes('只提示'), 'pip 只提示这件事要写在代码里');
  assert.ok(!server.includes('execFile') && !server.includes('spawn'), '服务端不执行 pip，也不跑别的进程');
});
