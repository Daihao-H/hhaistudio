// @ts-check
/**
 * 依赖体检与一键补齐（方案一 组 D，C22 体检面板 / C23 补齐计划视图）：导入的工作流要用哪些节点与模型，
 * 这台机器上有没有 —— 缺什么、从哪儿来、能不能免下载先绑定本机已有的。
 *
 *   POST /api/ai/deps/inspect        { workflow, projectId }  → DepReport
 *   POST /api/ai/deps/repair-plan     { report }              → RepairPlan
 *   POST /api/ai/deps/repair/execute  { planId, confirm: true } → { jobId }
 *   GET  /api/ai/deps/repair/job/:jobId                     → RepairJob
 *   POST /api/ai/deps/refresh-index                         → { cachedAt, sources }
 *
 * **比对的依据只有两个，都是本机的事实**：这台机器上装了的节点（ComfyUI 的 custom_nodes 里登记的节点名）
 * 与本机已有的模型文件。索引（节点名单的来源）是**可选项**：地址在既有的 `prefs.ai.workflowIndexSources` 里，
 * 没有配就是没有 —— 这时报告说「离线：仅比对本机已装节点」，**不阻塞生成**（方案二 §2.6）。
 *
 * **两条硬约束（方案一 §2.5）**：
 *   1. `pip-requirements` **只提示，服务端不执行 pip**，不碰宿主的 PyTorch/CUDA；
 *   2. 本机有的相似模型优先 —— `bind-local-model` 排在 `download-model` **之前**（免下载）。
 *
 * **一键补齐做到了哪一步，说清楚**：只有「绑定本机已有的模型」（复制一个文件）是服务端自己做的；
 * 装节点、下载模型、重启 ComfyUI 都**不自动执行**，只把该跑的命令给出来（装节点与下载模型都要外网与权限，
 * 替用户做主不是这里该做的事）。所以一个补齐任务跑完常常是「部分完成」—— 这在报告里是明说的，不是失败。
 *
 * 网盘地址是服务端常量（可由 `prefs.ai.netdiskUrl` 覆盖），**不硬编码在组件里**。
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { HttpError, json, readJson } from '../http.mjs';
import { readPrefs } from '../prefs.mjs';

/** @typedef {import('../http.mjs').Req} Req */
/** @typedef {import('../http.mjs').Res} Res */

/** 拿不到模型时人自己去拿的地方（可在 `prefs.ai.netdiskUrl` 里改）。 */
export const NETDISK_URL = 'https://pan.quark.cn/s/437e01bca2c9';

/** 索引缓存多久（七天，与方案一 §2.5 说的 ADX 一样）。 */
const INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 索引的地址取一次，最多花这么久（取不到就当离线）。 */
const INDEX_TIMEOUT_MS = 5000;

/** 模型文件的样子：这些后缀的才算模型。 */
const MODEL_EXT = /\.(safetensors|ckpt|pt|pth|bin|gguf|sft|onnx)$/i;

/** 节点名与模型名最长这么多字。 */
const NAME_MAX = 200;

/** 本进程里的索引缓存：地址 → { at, nodes }。 */
const indexCache = new Map();

/** 本进程里的补齐计划与任务：planId → 计划，jobId → 任务。 */
const plans = new Map();
const jobs = new Map();

/**
 * 一段字（当字符串看）。
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value.trim() ? value.trim().slice(0, NAME_MAX) : '' : '');

/**
 * 一个对象（不是数组的那种）。
 * @param {unknown} value
 * @returns {Record<string, any> | null}
 */
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, any>} */ (value) : null);

/**
 * 这个工作流用到的节点类型：ComfyUI 的两种样子都认（API 格式的 class_type，图格式的 type）。
 * @param {any} workflow
 * @returns {string[]}
 */
export function nodeTypesOf(workflow) {
  /** @type {Set<string>} */
  const out = new Set();
  /** @param {unknown} value */
  const push = (value) => {
    const text = asText(value);
    if (text) out.add(text);
  };
  const nodes = workflow?.nodes;
  if (Array.isArray(nodes)) {
    for (const one of nodes) push(asObject(one)?.type ?? asObject(one)?.class_type);
  } else if (asObject(nodes)) {
    for (const one of Object.values(asObject(nodes) ?? {})) push(asObject(one)?.class_type ?? asObject(one)?.type);
  }
  /* the prompt format: { "1": { class_type, inputs } } */
  const prompt = asObject(workflow?.prompt);
  if (prompt) for (const one of Object.values(prompt)) push(asObject(one)?.class_type);
  return [...out];
}

/**
 * 这个工作流提到的模型文件：它自己说的（models / extra），与它节点里带的（widgets_values、inputs）。
 * @param {any} workflow
 * @returns {string[]}
 */
export function modelNamesOf(workflow) {
  /** @type {Set<string>} */
  const out = new Set();
  /**
   * @param {unknown} value @param {number} depth
   */
  const walk = (value, depth) => {
    if (depth > 6 || value === null || value === undefined) return;
    if (typeof value === 'string') {
      const name = value.trim().split(/[\\/]/).pop() ?? '';
      if (name && MODEL_EXT.test(name)) out.add(name.slice(0, NAME_MAX));
      return;
    }
    if (Array.isArray(value)) {
      for (const one of value) walk(one, depth + 1);
      return;
    }
    const obj = asObject(value);
    if (obj) for (const one of Object.values(obj)) walk(one, depth + 1);
  };
  walk(workflow?.models, 0);
  walk(workflow?.extra, 0);
  walk(workflow?.nodes, 0);
  walk(workflow?.prompt, 0);
  return [...out];
}

/**
 * 工作流关于自己的说明：它要哪些仓库、哪些模型、哪些 python 包。
 * @param {any} workflow
 * @returns {{ repos: Array<{ name: string, repo: string, nodeTypes: string[] }>, models: Array<{ fileName: string, url: string }>, requirements: string[] }}
 */
export function metaOf(workflow) {
  const extra = asObject(workflow?.extra) ?? {};
  /** @type {Array<{ name: string, repo: string, nodeTypes: string[] }>} */
  const repos = [];
  for (const key of ['custom_nodes', 'node_repos', 'nodes', 'repos']) {
    const list = Array.isArray(extra[key]) ? extra[key] : [];
    for (const one of list) {
      if (typeof one === 'string') {
        repos.push({ name: one.slice(0, NAME_MAX), repo: '', nodeTypes: [] });
        continue;
      }
      const obj = asObject(one);
      if (!obj) continue;
      const repo = asText(obj.repo ?? obj.url ?? obj.reference);
      const rawTypes = obj.node_types ?? obj.nodeTypes;
      const nodeTypes = Array.isArray(rawTypes)
        ? rawTypes.filter((/** @type {unknown} */ one) => typeof one === 'string').map((/** @type {string} */ one) => one.slice(0, NAME_MAX))
        : [];
      repos.push({ name: asText(obj.name) || repo, repo, nodeTypes });
    }
  }
  /** @type {Array<{ fileName: string, url: string }>} */
  const models = [];
  for (const key of ['models', 'model_list', 'modelList']) {
    const list = Array.isArray(extra[key]) ? extra[key] : [];
    for (const one of list) {
      if (typeof one === 'string') {
        models.push({ fileName: one.trim().split(/[\\/]/).pop()?.slice(0, NAME_MAX) ?? '', url: '' });
        continue;
      }
      const obj = asObject(one);
      if (!obj) continue;
      const fileName = asText(obj.name ?? obj.fileName ?? obj.file);
      if (fileName) models.push({ fileName: fileName.split(/[\\/]/).pop() ?? '', url: asText(obj.url ?? obj.download_url) });
    }
  }
  /** @type {string[]} */
  const requirements = [];
  for (const key of ['requirements', 'requirements.txt', 'requirements_txt']) {
    const raw = extra[key];
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/\r?\n/) : [];
    for (const one of list) {
      const text = asText(one);
      if (text && !text.startsWith('#')) requirements.push(text);
    }
  }
  return { repos, models: models.filter((one) => one.fileName), requirements };
}

/**
 * 本机装了的节点类型：ComfyUI 的 custom_nodes 里那些 python 文件登记的节点名。
 *
 * 这是个**粗认法**（按源码里 "Xxx": (…) 这样的登记键来认），不是启动 ComfyUI 问它 —— 体检不该为了查一查就把服务拉起来。
 * @param {string} comfyFolder
 * @returns {Set<string>}
 */
export function installedNodeTypes(comfyFolder) {
  /** @type {Set<string>} */
  const found = new Set();
  if (!comfyFolder) return found;
  const root = join(comfyFolder, 'ComfyUI', 'custom_nodes');
  /** @type {string[]} */
  const stack = [];
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) if (entry.isDirectory()) stack.push(join(root, entry.name));
  } catch { return found; }
  while (stack.length) {
    const dir = stack.pop();
    if (!dir) continue;
    /** @type {import('node:fs').Dirent[]} */
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const at = join(dir, entry.name);
      if (entry.isDirectory()) { stack.push(at); continue; }
      if (!entry.isFile() || !entry.name.endsWith('.py')) continue;
      let text = '';
      try { text = readFileSync(at, 'utf8'); } catch { continue; }
      for (const foundOne of text.matchAll(/["']([A-Z][A-Za-z0-9_]{2,})["']\s*:/g)) found.add(foundOne[1]);
    }
  }
  return found;
}

/**
 * 本机已有的模型文件：文件名 → 在哪儿、多大。
 * @param {string[]} roots
 * @returns {Map<string, { path: string, name: string, size: number }>}
 */
export function localModels(roots) {
  /** @type {Map<string, { path: string, name: string, size: number }>} */
  const out = new Map();
  for (const root of roots) {
    if (!root) continue;
    /** @type {string[]} */
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      if (!dir) continue;
      /** @type {import('node:fs').Dirent[]} */
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        const at = join(dir, entry.name);
        if (entry.isDirectory()) { stack.push(at); continue; }
        if (!entry.isFile() || !MODEL_EXT.test(entry.name)) continue;
        let size = 0;
        try { size = statSync(at).size; } catch { continue; }
        out.set(entry.name, { path: at, name: entry.name, size });
      }
    }
  }
  return out;
}

/**
 * 本机有的、能顶上的那个模型：同一个文件名（另一个文件夹）、同一个模型名（格式不同）、或者名字相近。
 * @param {string} fileName
 * @param {Map<string, { path: string, name: string, size: number }>} models
 * @returns {{ path: string, name: string, size: number, reason: string } | null}
 */
export function localSimilar(fileName, models) {
  const exact = models.get(fileName);
  if (exact) return { path: exact.path, name: exact.name, size: exact.size, reason: '本机已经有这个文件（在别的文件夹）' };
  const base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  /** @type {Array<{ path: string, name: string, size: number }>} */
  const others = [...models.values()];
  const sameName = others.find((one) => one.name.replace(/\.[^.]+$/, '').toLowerCase() === base);
  if (sameName) return { path: sameName.path, name: sameName.name, size: sameName.size, reason: `本机有同名的 ${sameName.name}（格式不同）` };
  const near = others.find((one) => {
    const other = one.name.replace(/\.[^.]+$/, '').toLowerCase();
    return other.startsWith(base) || base.startsWith(other);
  });
  if (near) return { path: near.path, name: near.name, size: near.size, reason: `本机有名字相近的 ${near.name}` };
  return null;
}

/**
 * 索引里的一条：节点类型 → 它在哪个仓库。
 * @typedef {{ repo?: string, cnrId?: string }} IndexNode
 */

/**
 * 索引的一个来源（一份 JSON）：节点类型 → 仓库。既认
 * `{ "Node": { "repo": "owner/name" } }`、`{ "Node": "owner/name" }`，
 * 也认 ComfyUI-Manager 的 extension-node-map.json（`reference` 是仓库地址）。
 * @param {unknown} raw
 * @returns {Map<string, IndexNode>}
 */
export function parseIndex(raw) {
  /** @type {Map<string, IndexNode>} */
  const out = new Map();
  const obj = asObject(raw);
  if (!obj) return out;
  for (const [name, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      const repo = value.trim();
      if (repo) out.set(name, { repo });
      continue;
    }
    const one = asObject(value);
    if (!one) continue;
    const repo = asText(one.repo ?? one.repository);
    const reference = asText(one.reference ?? one.url);
    const fromReference = reference.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1] ?? '';
    const cnrId = asText(one.cnrId ?? one.cnr_id);
    if (repo || fromReference || cnrId) out.set(name, { ...(repo || fromReference ? { repo: repo || fromReference } : {}), ...(cnrId ? { cnrId } : {}) });
  }
  return out;
}

/**
 * 把索引的来源取一遍：能取的留下，取不到的当没有。
 * @param {string[]} sources
 * @param {{ fetchImpl?: (url: string, init?: any) => Promise<any>, now?: () => number }} [deps]
 * @returns {Promise<{ cachedAt: number | null, sources: string[], nodes: Map<string, IndexNode> }>}
 */
export async function readIndex(sources, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => Date.now());
  /** @type {Map<string, IndexNode>} */
  const nodes = new Map();
  /** @type {string[]} */
  const answered = [];
  let cachedAt = 0;
  for (const url of sources) {
    const clean = asText(url);
    if (!clean) continue;
    const held = indexCache.get(clean);
    if (held && now() - held.at < INDEX_TTL_MS) {
      for (const [name, one] of held.nodes) nodes.set(name, one);
      answered.push(clean);
      cachedAt = Math.max(cachedAt, held.at);
      continue;
    }
    try {
      const answer = await fetchImpl(clean, { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) });
      if (!answer?.ok) continue;
      const body = await answer.json();
      const parsed = parseIndex(body);
      if (!parsed.size) continue;
      for (const [name, one] of parsed) nodes.set(name, one);
      const at = now();
      indexCache.set(clean, { at, nodes: parsed });
      answered.push(clean);
      cachedAt = Math.max(cachedAt, at);
    } catch { /* 取不到就当没有这个来源（离线降级） */ }
  }
  return { cachedAt: cachedAt || null, sources: answered, nodes };
}

/**
 * 清掉索引缓存（「刷新节点索引」要真的重新取一遍）。
 */
export function forgetIndex() {
  indexCache.clear();
}

/**
 * 体检：一个工作流要什么、这台机器上有什么。
 * @param {{ workflow: any, comfyFolder?: string, modelRoots?: string[], index?: Map<string, IndexNode>, indexStatus?: { cachedAt: number | null, sources: string[] }, netdiskUrl?: string }} asked
 */
export function inspectWorkflow(asked) {
  const workflow = asked.workflow ?? {};
  const installed = installedNodeTypes(asked.comfyFolder ?? '');
  const models = localModels(asked.modelRoots ?? []);
  const index = asked.index ?? new Map();
  const types = nodeTypesOf(workflow);
  const meta = metaOf(workflow);

  /** @type {Array<{ name: string, source: 'workflow-meta' | 'builtin-map' | 'manager-index' | 'package-name', repo?: string, cnrId?: string }>} */
  const missingNodes = [];
  /** @type {string[]} */
  const unsupportedApiNodes = [];
  for (const type of types) {
    if (installed.has(type)) continue;
    /* the workflow says which repository has it: that is the truest source */
    const said = meta.repos.find((one) => one.nodeTypes.includes(type) || one.name === type);
    const known = index.get(type);
    if (said?.repo) {
      missingNodes.push({ name: type, source: 'workflow-meta', repo: said.repo });
    } else if (known?.repo) {
      missingNodes.push({ name: type, source: 'manager-index', repo: known.repo, ...(known.cnrId ? { cnrId: known.cnrId } : {}) });
    } else if (known?.cnrId) {
      missingNodes.push({ name: type, source: 'manager-index', cnrId: known.cnrId });
    } else {
      /* 没有任何地方说得出它装在哪儿：只能报个名字，让人自己找 */
      missingNodes.push({ name: type, source: 'package-name' });
    }
    /* Studio 自己的 API 通道：本仓库里没有内置节点表，所以装不上、索引里也没有的节点，它也跑不了 */
    if (!installed.has(type) && !index.has(type)) unsupportedApiNodes.push(type);
  }

  /** @type {Array<{ fileName: string, url?: string, source: 'workflow-meta' | 'curated' | 'manifest', localSimilar?: { path: string, name: string, size: number, reason: string } }>} */
  const missingModels = [];
  const saidModels = new Map(meta.models.map((one) => [one.fileName, one]));
  for (const fileName of modelNamesOf(workflow)) {
    if (models.has(fileName)) continue;
    const said = saidModels.get(fileName);
    const similar = localSimilar(fileName, models);
    missingModels.push({
      fileName,
      ...(said?.url ? { url: said.url } : {}),
      source: said ? 'workflow-meta' : 'manifest',
      ...(similar ? { localSimilar: similar } : {}),
    });
  }

  const offline = !asked.indexStatus || !asked.indexStatus.sources.length;
  return {
    missingNodes,
    missingModels,
    unsupportedApiNodes,
    ...(offline ? { notice: '离线：仅比对本机已装节点', noticeCode: 'offline' } : {}),
    indexStatus: asked.indexStatus ?? { cachedAt: null, sources: [] },
    netdiskUrl: asked.netdiskUrl ?? NETDISK_URL,
  };
}

/**
 * 补齐计划：照着报告排步骤。**本机有的相似模型先绑（免下载），下载排在后面**；
 * pip 的那一步**只列出来，不执行**。
 * @param {any} report
 * @returns {any}
 */
export function planOf(report) {
  /** @type {any[]} */
  const steps = [];
  /** @type {string[]} */
  const warnings = [];
  const netdisk = asText(report?.netdiskUrl) || NETDISK_URL;
  for (const node of report?.missingNodes ?? []) {
    if (!node?.name) continue;
    if (!node.repo) {
      warnings.push(`节点「${node.name}」没有说得出装在哪儿：索引里没有它，得自己找。`);
      continue;
    }
    steps.push({ kind: 'install-node', repo: node.repo, name: node.name });
  }
  for (const model of report?.missingModels ?? []) {
    const fileName = asText(model?.fileName);
    if (!fileName) continue;
    if (!model.localSimilar?.path) continue;
    /* 本机有的先绑：绑定的那几步全排在下载的前面（免下载，方案一 §2.5 的硬约束） */
    steps.push({ kind: 'bind-local-model', from: model.localSimilar.path, to: fileName });
  }
  for (const model of report?.missingModels ?? []) {
    const fileName = asText(model?.fileName);
    if (!fileName) continue;
    if (model.localSimilar?.path) continue;
    const url = asText(model.url);
    steps.push({ kind: 'download-model', url: url || netdisk, dest: fileName, mirror: url ? 'huggingface' : 'netdisk' });
  }
  for (const requirement of report?.requirements ?? []) {
    steps.push({ kind: 'pip-requirements', file: requirement });
  }
  /* 装节点与绑模型都要 ComfyUI 重启才认：只有真有这种步骤才排重启 */
  if (steps.some((one) => one.kind === 'install-node' || one.kind === 'bind-local-model')) steps.push({ kind: 'restart-comfy' });
  if (!steps.length) warnings.push('没有要补的东西：报告里没有缺节点，也没有缺模型。');
  const planId = createHash('sha1').update(JSON.stringify(steps)).digest('hex').slice(0, 12);
  return { planId, steps, warnings };
}

/**
 * 一个步骤在任务里是什么样子：做完了、没做（等人）、还是没做成。
 * @typedef {{ kind: string, state: 'done' | 'needs-manual' | 'failed' | 'notice', detail: string }} JobStep
 */

/**
 * 跑一个补齐计划：只有「绑定本机已有的模型」是服务端自己做的（复制一个文件），
 * 其余都给命令让人自己跑（装节点、下载模型要外网与权限，重启 ComfyUI 要人来）。
 * @param {any} plan
 * @param {{ modelRoots?: string[], now?: () => number }} [deps]
 * @returns {Promise<{ jobId: string, state: string, steps: JobStep[] }>}
 */
export async function runPlan(plan, deps = {}) {
  const now = deps.now ?? (() => Date.now());
  const roots = deps.modelRoots ?? [];
  /** @type {JobStep[]} */
  const steps = [];
  for (const step of plan.steps ?? []) {
    if (step.kind === 'bind-local-model') {
      const root = roots[0];
      if (!root) {
        steps.push({ kind: step.kind, state: 'failed', detail: '不知道该绑到哪儿：本机没有可写的模型目录。' });
        continue;
      }
      try {
        const { copyFileSync, mkdirSync } = await import('node:fs');
        mkdirSync(root, { recursive: true });
        copyFileSync(step.from, join(root, step.to));
        steps.push({ kind: step.kind, state: 'done', detail: `已绑定：${step.to}` });
      } catch (why) {
        steps.push({ kind: step.kind, state: 'failed', detail: `绑不上：${/** @type {any} */ (why)?.message ?? why}` });
      }
      continue;
    }
    if (step.kind === 'pip-requirements') {
      steps.push({ kind: step.kind, state: 'notice', detail: `只提示，不替你装：pip install ${step.file}` });
      continue;
    }
    if (step.kind === 'install-node') {
      steps.push({ kind: step.kind, state: 'needs-manual', detail: `自己装：cd <ComfyUI>/custom_nodes && git clone ${step.repo}` });
      continue;
    }
    if (step.kind === 'download-model') {
      steps.push({ kind: step.kind, state: 'needs-manual', detail: `自己下：${step.url} → ${step.dest}` });
      continue;
    }
    if (step.kind === 'restart-comfy') {
      steps.push({ kind: step.kind, state: 'needs-manual', detail: '重启 ComfyUI 后新装的节点才认。' });
      continue;
    }
    steps.push({ kind: String(step.kind ?? 'unknown'), state: 'failed', detail: '不认识的步骤。' });
  }
  const failed = steps.filter((one) => one.state === 'failed').length;
  const manual = steps.filter((one) => one.state === 'needs-manual').length;
  const state = failed ? (failed === steps.length ? 'failed' : 'partial') : manual ? 'partial' : 'done';
  const jobId = createHash('sha1').update(`${plan.planId}:${now()}:${steps.length}`).digest('hex').slice(0, 12);
  const job = { jobId, planId: plan.planId, state, steps, at: now() };
  jobs.set(jobId, job);
  return job;
}

/**
 * 读这个项目的某个工作流：给的是对象就用它，给的是路径就读那个文件（必须在项目里），
 * 给的是导入的工作流的 id 就读 `.film/ai/workflows/` 里那一份。
 * @param {any} workflow
 * @param {string} root
 * @param {string} [projectId]
 * @returns {any}
 */
export function workflowOf(workflow, root, projectId) {
  if (workflow && typeof workflow === 'object') return workflow;
  const asked = asText(workflow);
  if (!asked) throw new HttpError(400, 'workflow: 哪个工作流', { code: 'bad-request' });
  /* an id of an imported workflow: custom-<sha8> */
  const id = asked.startsWith('custom:') ? asked.slice('custom:'.length) : asked;
  if (/^[a-f0-9]{4,64}$/.test(id)) {
    const at = join(root, '.film', 'ai', 'workflows', `custom-${id}.json`);
    if (existsSync(at)) {
      const held = JSON.parse(readFileSync(at, 'utf8'));
      return held?.workflow ?? held;
    }
  }
  /* otherwise a file: it must be inside the project */
  const at = isAbsolute(asked) ? asked : join(root, asked);
  const rel = relative(resolve(root), resolve(at));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new HttpError(400, 'workflow: 只能读项目里的文件', { code: 'bad-request' });
  if (!existsSync(at)) throw new HttpError(404, '没有这个工作流', { code: 'no-workflow' });
  return JSON.parse(readFileSync(at, 'utf8'));
}

/**
 * 本机的 ComfyUI 在哪儿（图片引擎用的那一个）；没有就是空串。
 * @returns {Promise<string>}
 */
async function comfyFolderOf() {
  try {
    const moss = await import('../moss.mjs');
    return typeof moss.mossFolder === 'function' ? moss.mossFolder() : '';
  } catch { return ''; }
}

/**
 * 本机的模型目录：ComfyUI 的 models，加上这个人自己配的。
 * @param {string} comfyFolder
 * @param {any} prefs
 * @returns {string[]}
 */
function modelRootsOf(comfyFolder, prefs) {
  /** @type {string[]} */
  const out = [];
  if (comfyFolder) out.push(join(comfyFolder, 'ComfyUI', 'models'));
  const folders = Array.isArray(prefs?.modelFolders) ? prefs.modelFolders : [];
  for (const one of folders) if (typeof one === 'string' && one) out.push(one);
  if (typeof prefs?.modelRoot === 'string' && prefs.modelRoot) out.push(prefs.modelRoot);
  return [...new Set(out)];
}

/**
 * `/api/ai/deps/*`。总是有回答：这里没有的路径是它自己的 404。
 * @param {Req} req @param {Res} res @param {string[]} rest
 * @param {{ project?: (id: string) => Promise<{ path: string } | null>, prefs?: { read: () => any }, fetchImpl?: (url: string, init?: any) => Promise<any>,
 *   now?: () => number, comfyFolder?: () => string | Promise<string> }} [deps]
 */
export async function depsRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  const now = deps.now ?? (() => Date.now());
  const readPrefsHere = () => (deps.prefs?.read ? deps.prefs.read() : readPrefs());
  const tail = rest[0] === 'deps' ? rest.slice(1) : rest;

  /* the sources: the ones the person set (prefs.ai.workflowIndexSources). None set: offline, only what is here. */
  const sourcesOf = () => {
    const ai = readPrefsHere()?.ai;
    const list = Array.isArray(ai?.workflowIndexSources) ? ai.workflowIndexSources : [];
    return list.filter((/** @type {unknown} */ one) => typeof one === 'string' && one.trim()).map((/** @type {string} */ one) => one.trim());
  };
  const netdiskOf = () => {
    const ai = readPrefsHere()?.ai;
    const url = typeof ai?.netdiskUrl === 'string' ? ai.netdiskUrl.trim() : '';
    return url || NETDISK_URL;
  };

  if (tail.length === 1 && tail[0] === 'inspect' && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    const projectId = asText(body.projectId);
    const root = projectId && deps.project ? (await deps.project(projectId).catch(() => null))?.path ?? '' : '';
    if (!root) throw new HttpError(404, '没有这个项目', { code: 'no-project' });
    const workflow = workflowOf(body.workflow, root, projectId);
    const comfy = deps.comfyFolder ? await deps.comfyFolder() : await comfyFolderOf();
    const index = await readIndex(sourcesOf(), { fetchImpl: deps.fetchImpl, now });
    const report = inspectWorkflow({
      workflow,
      comfyFolder: comfy,
      modelRoots: modelRootsOf(comfy, readPrefsHere()),
      index: index.nodes,
      indexStatus: { cachedAt: index.cachedAt, sources: index.sources },
      netdiskUrl: netdiskOf(),
    });
    /* the requirements come with the report: the plan needs them, and the workflow is the one place they are */
    const meta = metaOf(workflow);
    if (meta.requirements.length) (/** @type {any} */ (report)).requirements = meta.requirements;
    return json(res, 200, report);
  }

  if (tail.length === 1 && tail[0] === 'repair-plan' && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    const report = asObject(body.report);
    if (!report) throw new HttpError(400, 'report: 体检的结果', { code: 'bad-request' });
    const plan = planOf({ ...report, netdiskUrl: asText(report.netdiskUrl) || netdiskOf() });
    plans.set(plan.planId, plan);
    return json(res, 200, plan);
  }

  if (tail.length === 2 && tail[0] === 'repair' && tail[1] === 'execute' && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    const planId = asText(body.planId);
    const plan = plans.get(planId);
    if (!plan) throw new HttpError(404, '没有这个补齐计划（它只在这一台机器的这个进程里）', { code: 'no-such-plan' });
    if (body.confirm !== true) throw new HttpError(400, 'confirm: 得确认才动手', { code: 'not-confirmed' });
    const comfy = deps.comfyFolder ? await deps.comfyFolder() : await comfyFolderOf();
    const job = await runPlan(plan, { modelRoots: modelRootsOf(comfy, readPrefsHere()), now });
    return json(res, 200, { jobId: job.jobId });
  }

  if (tail.length === 3 && tail[0] === 'repair' && tail[1] === 'job' && method === 'GET') {
    const job = jobs.get(asText(tail[2]));
    if (!job) throw new HttpError(404, '没有这个补齐任务', { code: 'no-such-job' });
    return json(res, 200, job);
  }

  if (tail.length === 1 && tail[0] === 'refresh-index' && method === 'POST') {
    forgetIndex();
    const index = await readIndex(sourcesOf(), { fetchImpl: deps.fetchImpl, now });
    return json(res, 200, { cachedAt: index.cachedAt, sources: index.sources });
  }

  throw new HttpError(404, '没有这个依赖 API', { code: 'no-such-api' });
}
