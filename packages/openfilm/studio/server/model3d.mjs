// @ts-check
/**
 * AI 功能页的「3D 建模」：ComfyUI 探测与启动、图片生 3D、自动绑骨、分阶段进度、产物落盘与下载。
 *
 * 所有 ComfyUI 访问都在主进程这一侧（渲染进程不碰 child_process）；工作流 JSON 由页面用 ?raw 读入后随请求带来，
 * 本模块按 ComfyUI /object_info 把 UI 格式转成 /prompt 接受的 API 格式。节点号与参数名以工作流/object_info
 * 为准（例如 DecimateMesh 的 target_face_count、ComfySwitchNode 的 switch）。
 *
 * @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { copyFile, mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { basename, extname, join, resolve, sep } from 'node:path';

import { json, readJson } from './http.mjs';
import { projectById } from './projects.mjs';
import { START_WAIT_MS, mossFolder, mossPort, startMoss } from './moss.mjs';
import { writeAtomic } from './atomic.mjs';

/** 图片生 3D 的 8 个阶段（顺序即进度条分段，§4.4）。 */
export const IMAGE_STAGES = ['prepare', 'bg_removal', 'geometry', 'shape', 'remesh', 'uv', 'texture', 'export'];
/** 自动绑骨的 4 个阶段。Blender 导出在 MIAAutoRig 内部，排在 rig 之后。 */
export const RIG_STAGES = ['weights', 'rig', 'skin', 'export'];

/* 单任务总上限。冷启动实测：本机 100k 面 + 1024 贴图的一次图片生 3D 用了 45 分 39 秒，
   瓶颈是两个 KSampler（1536 那步约 140 秒/步、贴图那步约 82 秒/步，GPU 满载且与 smart memory 无关）；
   任务书里的 5–7 分钟是 ComfyUI 缓存命中后的数字（见 D:\H3D\test\result_history.json 的 execution_cached）。 */
const IMAGE_TIMEOUT_MS = 60 * 60 * 1000;
const RIG_TIMEOUT_MS = 5 * 60 * 1000;
/* 进度停滞判定：这么久没有新阶段、没有 progress 前进、也没换执行节点，就当中断。 */
const STALL_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_IMAGE_BYTES = 10 << 20;
const MAX_MESH_BYTES = 200 << 20;
const MIN_LONG_SIDE = 512;
const MAX_WORKFLOW_BYTES = 2 << 20;

const FACES = [100000, 300000, 700000];
const TEXTURES = [1024, 2048, 4096];

/** 节点号 → 阶段（图片生 3D）。只列会改变阶段的节点；未列出的节点沿用当前阶段。 */
const IMAGE_NODE_STAGE = /** @type {Record<string, string>} */ ({
  '122': 'prepare', '302': 'prepare', '312': 'prepare',
  '192': 'bg_removal', '193': 'bg_removal', '248': 'bg_removal', '303': 'bg_removal',
  '55': 'geometry', '56': 'geometry', '242': 'geometry', '298': 'geometry', '299': 'geometry', '15': 'geometry',
  '3': 'shape', '4': 'shape', '87': 'shape', '108': 'shape', '117': 'shape', '119': 'shape', '125': 'shape',
  /* 18 / 23 / 12 是形状精修用的 KSampler（20/12/12 步），在烘焙之前跑；归到 shape，
     否则进度条会在第一分钟就跳到 texture 的 75–88%，之后长时间不动。 */
  '18': 'shape', '23': 'shape', '12': 'shape',
  '126': 'shape', '199': 'shape', '279': 'shape', '314': 'shape', '315': 'shape', '316': 'shape', '318': 'shape', '319': 'shape', '40': 'shape',
  '186': 'remesh', '202': 'remesh', '238': 'remesh', '241': 'remesh',
  '196': 'uv', '261': 'uv',
  /* texture 只放真正烘焙/写贴图的节点；288 是参数节点，别让它提前抬进度。 */
  '147': 'texture', '164': 'texture', '207': 'texture', '208': 'texture', '210': 'texture', '224': 'texture',
  '226': 'texture', '233': 'texture', '235': 'texture', '252': 'texture', '260': 'texture', '282': 'texture',
  '285': 'texture',
  /* 246/247 是很早就会跑的临时预览节点，别算 export，否则进度在 1 分钟内冲到 88%。 */
  '322': 'export', '323': 'export',
});
/** 节点号 → 阶段（自动绑骨）。 */
const RIG_NODE_STAGE = /** @type {Record<string, string>} */ ({ '41': 'weights', '42': 'rig', '10': 'skin' });

/** 错误码在 meta 与界面里的文案（界面另有本地化文案，码相同）。 */
export const ERROR_TEXT = /** @type {Record<string, string>} */ ({
  E_TIMEOUT: '生成超时，请重试',
  E_OOM: '显存不足：请把面数或贴图分辨率调低',
  E_BAD_IMAGE: '这张图无法使用：请换 PNG/JPG/WebP，长边至少 512，且不超过 10MB',
  E_ENGINE: 'ComfyUI 引擎连接中断，请确认它还在运行',
  E_WORKFLOW: '这个工作流和当前引擎版本对不上',
  E_NO_OUTPUT: '引擎跑完了，但没有找到可下载的模型文件',
  E_BUSY: '已经有 3D 任务在跑了，请等它结束或先取消',
  E_BAD_REQUEST: '请求参数不对',
  E_NO_PROJECT: '找不到这个项目',
  E_CANCELLED: '已取消',
});

/* ───────────────────────────── 纯函数（单元测试直接测） ───────────────────────────── */

/** @param {'image2mesh'|'autorig'} kind */
const stagesOf = (kind) => (kind === 'autorig' ? RIG_STAGES : IMAGE_STAGES);

/**
 * 当前执行节点属于哪个阶段；不认识的节点返回 ''（沿用当前阶段）。
 * @param {'image2mesh'|'autorig'} kind @param {string|number} nodeId
 */
export function stageForNode(kind, nodeId) {
  const table = kind === 'autorig' ? RIG_NODE_STAGE : IMAGE_NODE_STAGE;
  return table[String(nodeId)] ?? '';
}

/**
 * 阶段内的百分比：跨阶段按下标均分，阶段内用 value/max（§4.4）。永不回退由调用方保证。
 * @param {'image2mesh'|'autorig'} kind @param {string} stage @param {number} [value] @param {number} [max]
 */
export function stagePercent(kind, stage, value, max) {
  const stages = stagesOf(kind);
  const at = Math.max(0, stages.indexOf(stage));
  const span = 1 / stages.length;
  const within = Number(max) > 0 ? Math.min(1, Math.max(0, Number(value) / Number(max))) : 0;
  return Math.min(100, Math.round((at * span + within * span) * 100));
}

/**
 * 由 ComfyUI 的一次进度事件得到下一个 { stage, percent }；事件与当前阶段无关时原样返回。
 * @param {'image2mesh'|'autorig'} kind
 * @param {{ stage: string, percent: number }} current
 * @param {{ type: string, data?: any }} event
 * @returns {{ stage: string, percent: number }}
 */
export function progressAfter(kind, current, event) {
  const keep = (/** @type {string} */ stage) => ({ stage, percent: Math.max(current.percent, stagePercent(kind, stage)) });
  if (event.type === 'execution_start') return keep(stagesOf(kind)[0]);
  if (event.type === 'executing') {
    const node = event.data?.node;
    if (node == null) return current;
    /* 缓存命中的节点也会发 executing，但它没真的跑，别拿它抬进度。 */
    if (event.data?.cached === true) return current;
    const stage = stageForNode(kind, node);
    return stage ? keep(stage) : current;
  }
  if (event.type === 'progress') {
    const node = event.data?.node;
    if (node == null) return current;
    const stage = stageForNode(kind, node);
    if (!stage) return current;
    const next = stagePercent(kind, stage, Number(event.data?.value), Number(event.data?.max));
    return { stage, percent: Math.max(current.percent, next) };
  }
  return current;
}

/**
 * 停滞计时用：这次 WS 事件有没有让「当前执行节点」真的动一步，与界面进度条无关。
 * 关键场景：多个 KSampler 同属 shape 阶段，先跑的节点已经把全局百分比顶到阶段上限；
 * 后一个节点初始化几分钟后发出的第一条 progress 只有 1/12，全局百分比不再变化，
 * 但它自己的步数在前进，仍是有效的活动信号（实测 23 号 KSampler 的 1/12 被 50% 盖住，
 * 旧逻辑不刷新停滞计时，executing 之后整 5 分钟就误判 E_TIMEOUT）。
 * @param {{ node: string, value: number, awaitingFirst: boolean }} state
 * @param {{ type: string, data?: any }} event
 * @returns {{ node: string, value: number, awaitingFirst: boolean, moved: boolean }}
 */
export function activityAfter(state, event) {
  if (event.type === 'executing' && event.data?.node != null && event.data?.cached !== true) {
    /* 换执行节点：这个节点还没出过 progress，模型初始化期间不算停滞。 */
    return { node: String(event.data.node), value: -1, awaitingFirst: true, moved: true };
  }
  if (event.type === 'progress' && String(event.data?.node ?? '') === state.node) {
    const value = Number(event.data?.value);
    /* 只认本节点自己的步数前进；重复的同一帧（预览）不算新推进。 */
    if (Number.isFinite(value) && value > state.value) return { ...state, value, awaitingFirst: false, moved: true };
    return { ...state, moved: false };
  }
  if (event.type === 'executed' && (event.data?.node == null || String(event.data.node) === state.node)) {
    return { ...state, awaitingFirst: false, moved: true };
  }
  if (event.type === 'execution_start') return { ...state, moved: true };
  return { ...state, moved: false };
}

/**
 * ComfyUI 的失败归到四个错误码（§8）。OOM 的字样来自 CUDA/ComfyUI 的异常文本。
 * @param {{ statusStr?: string, messages?: any[], detail?: string, error?: string }} [said]
 * @returns {'E_OOM'|'E_ENGINE'|'E_WORKFLOW'|''}
 */
export function errorCodeOf(said) {
  const text = [
    said?.detail,
    said?.error,
    ...(Array.isArray(said?.messages) ? said.messages.map((m) => {
      try { return JSON.stringify(m); } catch { return ''; }
    }) : []),
  ].filter(Boolean).join(' ').toLowerCase();
  if (/out of memory|outofmemory|cuda error|allocation on device|显存不足/.test(text)) return 'E_OOM';
  if (/prompt outputs failed validation|node_errors|invalid prompt|missing node|value not in list/.test(text)) return 'E_WORKFLOW';
  if (/connection refused|fetch failed|socket hang up|econnrefused/.test(text)) return 'E_ENGINE';
  return '';
}

const WIDGET_TYPES = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO', 'COMFY_DYNAMICCOMBO_V3', 'COLOR', 'LOAD_3D']);

/**
 * UI 格式（workflow.nodes + workflow.links，带 widgets_values）转成 /prompt 的 API 格式。
 * 两处必须与 ComfyUI 一致：control_after_generate 的隐藏控件占一位；动态下拉（COMFY_DYNAMICCOMBO_V3）
 * 的子参数按 `名.子名` 平铺（例如 RemeshMesh 的 sign_mode.fill）。
 * @param {any} workflow @param {any} objectInfo @returns {Record<string, any>}
 */
export function uiToApi(workflow, objectInfo) {
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const links = Array.isArray(workflow?.links) ? workflow.links : [];
  const linkById = new Map(/** @type {any[][]} */ (links.filter(Array.isArray)).map((/** @type {any[]} */ l) => [l[0], l]));
  /** @type {Record<string, any>} */
  const prompt = {};
  for (const node of nodes) {
    if (!node || node.mode === 2) continue;
    const def = objectInfo?.[node.type];
    if (!def) continue;
    /** @type {Record<string, any>} */
    const inputs = {};
    for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
      if (!input || input.link == null) continue;
      const link = linkById.get(input.link);
      if (link) inputs[input.name] = [String(link[1]), link[2]];
    }
    const required = def.input?.required ?? {};
    const optional = def.input?.optional ?? {};
    const order = def.input_order ?? {};
    const names = [...(order.required ?? Object.keys(required)), ...(order.optional ?? Object.keys(optional))];
    const values = Array.isArray(node.widgets_values) ? node.widgets_values : [];
    let at = 0;
    for (const name of names) {
      const spec = required[name] ?? optional[name];
      if (!Array.isArray(spec)) continue;
      const type = Array.isArray(spec[0]) ? 'COMBO' : spec[0];
      const opts = spec[1] ?? {};
      const widget = Array.isArray(spec[0]) || WIDGET_TYPES.has(type)
        || spec.slice(1).some((o) => o && typeof o === 'object' && 'widget' in o);
      if (!widget) continue;
      /* 按位置取 widgets_values：它是页面当前显示的值；widgets_values_named 是保存时的快照，可能已经过时
         （实测 40 号 UNETLoader 的 named 还停在 trellis，位置值才是 pixal3d）。
         已被连线占用的输入不能再被 widget 值覆盖，否则 42→10 这类依赖会断（见 §4.3 的 fbx_output_path，
         以及 288→147/196 的分辨率控制）；但仍要让位置计数跳过它，保证后面的值不串位。 */
      const value = values[at++];
      if (!(name in inputs)) inputs[name] = value;
      if (opts && 'control_after_generate' in opts) at++;
      if (type === 'COMFY_DYNAMICCOMBO_V3' && Array.isArray(opts.options)) {
        const picked = opts.options.find((/** @type {any} */ o) => o?.key === inputs[name]);
        const sub = picked?.inputs?.required ?? {};
        for (const key of Object.keys(sub)) inputs[`${name}.${key}`] = values[at++];
      }
    }
    prompt[String(node.id)] = { class_type: node.type, inputs };
  }
  return prompt;
}

/**
 * 按任务书写入参数。字段名以引擎实际为准：186 是 target_face_count，248 是 switch。
 * @param {'image2mesh'|'autorig'} kind @param {Record<string, any>} graph
 * @param {{ taskId: string, image?: string, faces?: number, texture?: number, removeBg?: boolean, meshInput?: string }} params
 */
/**
 * image2mesh 的 HTTP 参数归一：faces 只认 FACES 三档（默认 100000），texture 只认 TEXTURES 三档分辨率（默认 1024，
 * 旧版的布尔开关 true/false 也落到 1024——工作流里 288 号节点同时喂烘焙与 UV 展开，不能靠它关掉烘焙）。
 * @param {unknown} raw
 * @returns {{ faces: number, texture: number, removeBg: boolean }}
 */
export function readModel3dParams(raw) {
  const p = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' ? raw : {});
  const faces = typeof p.faces === 'number' || (typeof p.faces === 'string' && p.faces.trim() !== '') ? Number(p.faces) : NaN;
  const texture = typeof p.texture === 'number' || (typeof p.texture === 'string' && p.texture.trim() !== '') ? Number(p.texture) : NaN;
  return {
    faces: Number.isFinite(faces) && FACES.includes(faces) ? faces : FACES[0],
    texture: Number.isFinite(texture) && TEXTURES.includes(texture) ? texture : TEXTURES[0],
    removeBg: p.removeBg !== false,
  };
}

/** @param {string} kind @param {Record<string, any>} graph @param {Record<string, any>} params */
export function injectParams(kind, graph, params) {
  if (kind === 'image2mesh') {
    if (graph['122']) graph['122'].inputs.image = params.image;
    if (graph['186']) graph['186'].inputs.target_face_count = params.faces;
    /* 288 同时连着 147（烘焙）与 196（展开）的分辨率输入，写它即可，别用字面量覆盖那两条连线 */
    if (graph['288']) graph['288'].inputs.value = params.texture;
    if (graph['248']) graph['248'].inputs.switch = params.removeBg === true;
    if (graph['316']) graph['316'].inputs.value = false;
    if (graph['322']) graph['322'].inputs.filename_prefix = `3d/Img2Mesh_${params.taskId}`;
  } else {
    if (graph['27']) graph['27'].inputs.file_path = `@output/3d/${params.meshInput}`;
    if (graph['42']) {
      graph['42'].inputs.fbx_name = `${params.taskId}_rigged`;
      graph['42'].inputs.no_fingers = false;
      graph['42'].inputs.use_normal = true;
      graph['42'].inputs.reset_to_rest = true;
    }
    /* 10 号预览节点的 fbx_output_path 由 42 号连线提供（MIA 实际写 {fbx_name}_mia.fbx / .glb）；
       写成字面量会切断依赖，导致 10 在 42 出文件前就执行并报「FBX file not found」。 */
  }
  return graph;
}

/* ───────────────────────────── 图片校验（PNG/JPG/WebP） ───────────────────────────── */

/**
 * 由文件头读出图片类型与尺寸；认不出返回 null。
 * @param {Buffer} bytes @returns {{ type: 'png'|'jpeg'|'webp', width: number, height: number } | null}
 */
export function imageInfo(bytes) {
  if (!bytes || bytes.length < 12) return null;
  /* PNG: signature + IHDR */
  if (bytes.readUInt32BE(0) === 0x89504e47 && bytes.length >= 24) {
    return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  /* WebP: RIFF....WEBP */
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
    const chunk = bytes.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = 1 + bytes.readUIntLE(24, 3);
      const height = 1 + bytes.readUIntLE(27, 3);
      return { type: 'webp', width, height };
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const bits = bytes.readUInt32LE(21);
      return { type: 'webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      return { type: 'webp', width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
    return null;
  }
  /* JPEG: walk the segments to a Start Of Frame */
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) { at++; continue; }
      const marker = bytes[at + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
      const length = bytes.readUInt16BE(at + 2);
      if (length < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof && at + 9 <= bytes.length) {
        return { type: 'jpeg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      }
      at += 2 + length;
    }
  }
  return null;
}

/** 读原始请求体，超过上限直接拒绝（不把 10MB 图当 JSON 解析）。 */
async function readRaw(/** @type {Req} */ req, /** @type {number} */ limit) {
  let size = 0;
  /** @type {Buffer[]} */
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/* ───────────────────────────── ComfyUI 客户端 ───────────────────────────── */

const base = () => `http://127.0.0.1:${mossPort()}`;
const comfyFolder = () => join(mossFolder(), 'ComfyUI');
const outputFolder = () => join(comfyFolder(), 'output');
const inputFolder = () => join(comfyFolder(), 'input');

/**
 * 端口有人监听就说明引擎进程还在。重节点会把 HTTP 线程占住几十秒，但监听套接字不会被关掉，
 * 所以不能用 /system_stats 或 /queue 的临时无响应来判死。
 * @param {number} [timeoutMs]
 */
function portOpen(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: mossPort() });
    /** @type {(ok: boolean) => void} */
    const done = (ok) => { socket.removeAllListeners(); socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** @param {string} path @param {number} [timeoutMs] */
async function probeJson(path, timeoutMs = 5000) {
  const res = await fetch(`${base()}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`ComfyUI ${path} ${res.status}`);
  return await res.json();
}

/** 引擎现在能否接活。GPU 忙时 /system_stats 会阻塞数秒，所以再用 /queue 兜底。 */
async function engineReady() {
  try { await probeJson('/system_stats', 2500); return true; } catch { /* 忙或没起 */ }
  try { await probeJson('/queue', 2500); return true; } catch { return false; }
}

let starting = false;
/** 启动中的承诺，避免重复 spawn；完成后清空。 */
/** @type {Promise<unknown> | null} */
let startPromise = null;

function statusOf(/** @type {boolean} */ ready, extra = {}) {
  return {
    engine: ready ? 'ready' : 'offline',
    starting: starting || Boolean(startPromise),
    port: mossPort(),
    folder: mossFolder(),
    ...extra,
  };
}

/** 关掉引擎侧这次任务：中断执行、清空队列。失败不抛（引擎可能已经没了）。 */
async function stopEngineRun() {
  await fetch(`${base()}/interrupt`, { method: 'POST' }).catch(() => {});
  await fetch(`${base()}/queue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clear: true }),
  }).catch(() => {});
}

/** 监听 ComfyUI 自己的进度；断了自动重连。打开失败也没关系，/history 轮询仍能跑完。 */
function watchProgress(/** @type {{ clientId: string, promptId: string, onEvent: (type: string, data: any) => void, onLink?: (open: boolean) => void }} */ opts) {
  const Ctor = /** @type {any} */ (globalThis).WebSocket;
  if (typeof Ctor !== 'function') return () => {};
  /** @type {any} */
  let socket;
  let stopped = false;
  /** @type {any} */
  let retry;
  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    try { socket?.close(); } catch { /* already closed */ }
  };
  const url = `ws://127.0.0.1:${mossPort()}/ws?clientId=${encodeURIComponent(opts.clientId)}`;
  const open = () => {
    if (stopped) return;
    try {
      socket = new Ctor(url);
    } catch {
      retry = setTimeout(open, 1500);
      return;
    }
    const openTimer = setTimeout(() => { try { socket.close(); } catch { /* noop */ } }, 2500);
    openTimer.unref?.();
    /* 引擎在模型初始化时可能几分钟不发一条消息；200 秒没动静就当连接静默掉了，主动重连。 */
    const idle = setTimeout(() => { try { socket.close(); } catch { /* noop */ } }, 200000);
    idle.unref?.();
    let gone = false;
    socket.addEventListener('open', () => { clearTimeout(openTimer); opts.onLink?.(true); });
    socket.addEventListener('message', (/** @type {{ data: unknown }} */ event) => {
      idle.refresh?.();
      if (stopped || typeof event.data !== 'string') return;
      /** @type {any} */
      let said;
      try { said = JSON.parse(event.data); } catch { return; }
      const data = said?.data;
      const about = data?.prompt_id;
      if (about && about !== opts.promptId) return;
      opts.onEvent(String(said?.type ?? ''), data);
    });
    const dropped = () => {
      if (gone) return;
      gone = true;
      clearTimeout(openTimer);
      clearTimeout(idle);
      opts.onLink?.(false);
      if (!stopped) retry = setTimeout(open, 1500);
    };
    socket.addEventListener('error', dropped);
    socket.addEventListener('close', dropped);
  };
  open();
  return stop;
}

const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));

/** 从 /history 的 outputs 里挑出 output 类型的 .glb/.fbx。 */
function filesOf(/** @type {any} */ history) {
  /** @type {{ filename: string, subfolder: string, ext: string }[]} */
  const files = [];
  for (const out of Object.values(history?.outputs ?? {})) {
    for (const list of Object.values(/** @type {any} */ (out) ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item.filename !== 'string' || item.type !== 'output') continue;
        const ext = extname(item.filename).toLowerCase();
        if (ext === '.glb' || ext === '.fbx') files.push({ filename: item.filename, subfolder: item.subfolder ?? '', ext });
      }
    }
  }
  return files;
}

/* ───────────────────────────── 任务 ───────────────────────────── */

/**
 * @typedef {{ id: string, kind: 'image2mesh'|'autorig', projectId: string, state: 'running'|'done'|'failed'|'cancelled',
 *   stage: string, percent: number, startedAt: number, endedAt?: number, error?: string, errorCode?: string,
 *   detail?: string, outputs?: { file: string, kind: string, bytes: number }[] }} Task
 */

/** @type {Map<string, Task>} */
const tasks = new Map();
/** @type {Set<string>} */
const cancelled = new Set();
/** @type {string | null} */
let activeTaskId = null;

const publicTask = (/** @type {Task} */ task) => ({
  id: task.id,
  kind: task.kind,
  state: task.state,
  stage: task.stage,
  percent: task.percent,
  startedAt: task.startedAt,
  ...(task.endedAt ? { endedAt: task.endedAt } : {}),
  ...(task.error ? { error: task.error } : {}),
  ...(task.errorCode ? { errorCode: task.errorCode } : {}),
  ...(task.detail ? { detail: task.detail } : {}),
  ...(task.outputs ? { outputs: task.outputs } : {}),
});

const newId = () => `3d-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
const safeId = (/** @type {string} */ id) => /^[a-z0-9][a-z0-9-]{5,}$/.test(id);

/** 只保留最近一小时完成的任务，别让内存随页面一直涨。 */
function pruneTasks() {
  const before = Date.now() - 60 * 60 * 1000;
  for (const [id, task] of tasks) {
    if (task.state !== 'running' && (task.endedAt ?? 0) < before) { tasks.delete(id); cancelled.delete(id); }
  }
}

/** 把工作流 JSON 文本解析并转换；工作流不对时抛 E_WORKFLOW 的文案。 */
async function graphOf(/** @type {any} */ workflow) {
  let ui;
  try { ui = typeof workflow === 'string' ? JSON.parse(workflow) : workflow; } catch { throw new Error('E_WORKFLOW'); }
  if (!ui || !Array.isArray(ui.nodes)) throw new Error('E_WORKFLOW');
  /** @type {any} */
  let objectInfo;
  try { objectInfo = await probeJson('/object_info', 60_000); } catch { throw new Error('E_ENGINE'); }
  const graph = uiToApi(ui, objectInfo);
  if (!Object.keys(graph).length) throw new Error('E_WORKFLOW');
  return { ui, graph, objectInfo };
}

/**
 * 跑一个任务：提交、看进度、收产物、写 meta。错误只落在任务上，不抛给请求。
 * @param {Task} task @param {Record<string, any>} graph @param {{
 *   projectRoot: string, workflowName: string, workflowSha: string, params: any, source?: any,
 *   upload?: string, meshTemp?: string, outputNames: string[], timeoutMs: number, engineVersion: string,
 * }} plan
 */
async function runTask(task, graph, plan) {
  const clientId = `hhai-${task.id}`;
  /** @type {() => void} */
  let closeProgress = () => {};
  /** @type {string[]} */
  const written = [];
  /* 最近一次「动了」的时刻：阶段变化、全局百分比前进、当前节点自己的步数前进、或换了执行节点都会刷新它。 */
  let lastMoveAt = Date.now();
  /* WS 是否连着。断线时没有进度信号，停滞判定会误杀，按 §8 降级为只靠总上限。 */
  let linked = false;
  /* 当前执行节点及其进度：是否还没出过第一个 progress、已经走到第几步。
     不能只看全局百分比——多个 KSampler 共用 shape 阶段时，先跑的节点把百分比顶满后，
     后一个节点的 progress 不再抬高 percent，但它自己的步数在前进，仍要算「动了」。 */
  /** @type {{ node: string, value: number, awaitingFirst: boolean, moved: boolean }} */
  let activity = { node: '', value: -1, awaitingFirst: false, moved: false };
  /* 阶段只前进不回退：引擎执行顺序不是线性的，靠后的阶段跑过之后又收到靠前的节点事件时，
     标签不能跟着退回去（例如 uv 之后又报 shape）。 */
  let stageIndex = 0;
  const say = (/** @type {string} */ stage, /** @type {number} */ percent) => {
    const stages = stagesOf(task.kind);
    const at = stages.indexOf(stage);
    if (at >= 0 && at >= stageIndex) { task.stage = stage; stageIndex = at; }
    task.percent = Math.max(task.percent, percent);
  };
  try {
    await mkdir(join(plan.projectRoot, 'assets', '3d', task.id), { recursive: true });
    const res = await fetch(`${base()}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: clientId }),
    });
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      throw Object.assign(new Error(said || 'prompt rejected'), {
        code: errorCodeOf({ detail: said }) || 'E_WORKFLOW',
        detail: said.slice(0, 600),
      });
    }
    const queued = /** @type {any} */ (await res.json());
    const promptId = String(queued?.prompt_id ?? '');
    if (!promptId) throw Object.assign(new Error('no prompt id'), { code: 'E_ENGINE' });

    closeProgress = watchProgress({
      clientId, promptId,
      onLink: (open) => {
        linked = open;
        if (open) { lastMoveAt = Date.now(); activity = { ...activity, awaitingFirst: true }; }
      },
      onEvent: (type, data) => {
        const before = { stage: task.stage, percent: task.percent };
        const next = progressAfter(task.kind, before, { type, data });
        say(next.stage, next.percent);
        activity = activityAfter(activity, { type, data });
        if (activity.moved || next.stage !== before.stage || next.percent > before.percent) {
          lastMoveAt = Date.now();
        }
      },
    });

    const until = Date.now() + plan.timeoutMs;
    /** @type {any} */
    let history = null;
    let misses = 0;
    while (Date.now() < until) {
      if (cancelled.has(task.id)) return;
      /* 总上限之外再看停滞：WS 连着、且当前节点已经在推进，却 5 分钟不动才算卡住；
         WS 断了或节点还在初始化（没有第一个 progress）时没有进度信号，交给总上限（§8）。 */
      if (linked && !activity.awaitingFirst && Date.now() - lastMoveAt > STALL_TIMEOUT_MS) {
        throw Object.assign(new Error('stalled'), { code: 'E_TIMEOUT', detail: `no progress for ${Math.round(STALL_TIMEOUT_MS / 60000)} min` });
      }
      const said = await probeJson(`/history/${encodeURIComponent(promptId)}`, 5000).catch(() => null);
      if (!said) {
        misses += 1;
        /* 重任务会把 ComfyUI 的 HTTP 线程一起占住，/history 暂时读不到并不等于引擎没了。
           连续约 8 秒读不到，再用 /queue 确认一次；只有它也不通才判 E_ENGINE。 */
        if (misses >= 8) {
          /* 端口还在就继续等（重节点会把 HTTP 线程占住几十秒）；端口也不通了才判引擎没了。 */
          if (!(await portOpen())) {
            await sleep(15000);
            if (!(await portOpen())) throw Object.assign(new Error('engine gone'), { code: 'E_ENGINE' });
          }
          misses = 0;
        }
      } else {
        misses = 0;
        if (said[promptId]) { history = said[promptId]; break; }
      }
      await sleep(1000);
    }
    if (!history) throw Object.assign(new Error('timeout'), { code: 'E_TIMEOUT' });
    const state = history?.status?.status_str;
    if (state === 'error') {
      const messages = history?.status?.messages ?? [];
      throw Object.assign(new Error('execution failed'), { code: errorCodeOf({ statusStr: state, messages }) || 'E_WORKFLOW', messages });
    }

    /* 产物：图片生 3D 从 /history 的 output 记录里取；绑骨的 FBX/GLB 由 Blender 直接写到 output 根目录 */
    /** @type {{ file: string, kind: string, bytes: number }[]} */
    const outputs = [];
    const taskDir = join(plan.projectRoot, 'assets', '3d', task.id);
    if (task.kind === 'image2mesh') {
      const glb = filesOf(history).find((f) => f.ext === '.glb');
      if (!glb) throw Object.assign(new Error('no output'), { code: 'E_NO_OUTPUT' });
      const from = join(outputFolder(), glb.subfolder, basename(glb.filename));
      const to = join(taskDir, 'model.glb');
      await copyFile(from, to);
      written.push(from);
      outputs.push({ file: 'model.glb', kind: 'glb', bytes: (await stat(to)).size });
    } else {
      for (const name of plan.outputNames) {
        const from = join(outputFolder(), name);
        if (!existsSync(from)) continue;
        /* 落盘用固定名，下载口只认 model/rigged（见 asset 路由的正则）；原始名只在引擎临时区用 */
        const ext = extname(name).slice(1).toLowerCase();
        const named = ext === 'glb' ? 'rigged.glb' : ext === 'fbx' ? 'rigged.fbx' : basename(name);
        const to = join(taskDir, named);
        await copyFile(from, to);
        written.push(from);
        outputs.push({ file: named, kind: ext, bytes: (await stat(to)).size });
      }
      if (!outputs.length) throw Object.assign(new Error('no output'), { code: 'E_NO_OUTPUT' });
    }

    const endedAt = Date.now();
    await writeAtomic(join(taskDir, 'meta.json'), `${JSON.stringify({
      taskId: task.id,
      kind: task.kind,
      projectId: task.projectId,
      engine: { name: 'comfyui', version: plan.engineVersion },
      workflow: { name: plan.workflowName, sha256: plan.workflowSha },
      params: plan.params,
      ...(plan.source ? { source: plan.source } : {}),
      startedAt: new Date(task.startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - task.startedAt,
      outputs,
    }, null, 2)}\n`);
    task.outputs = outputs;
    task.state = 'done';
    task.stage = 'done';
    task.percent = 100;
    task.endedAt = endedAt;
  } catch (error) {
    const code = /** @type {any} */ (error)?.code ?? 'E_ENGINE';
    task.errorCode = code;
    task.error = ERROR_TEXT[code] ?? ERROR_TEXT.E_ENGINE;
    const detail = /** @type {any} */ (error)?.detail;
    if (typeof detail === 'string' && detail) task.detail = detail.slice(0, 2000);
    task.state = 'failed';
    task.endedAt = Date.now();
    if (code === 'E_TIMEOUT') await stopEngineRun();
  } finally {
    closeProgress();
    /* 取消是「已经取消」而不是失败：覆盖失败分支写下的错误 */
    if (cancelled.has(task.id)) {
      task.state = 'cancelled';
      task.errorCode = 'E_CANCELLED';
      task.error = ERROR_TEXT.E_CANCELLED;
      task.endedAt = task.endedAt ?? Date.now();
      await stopEngineRun();
    }
    for (const file of written) await unlink(file).catch(() => {});
    if (plan.upload) await unlink(join(inputFolder(), plan.upload)).catch(() => {});
    if (plan.meshTemp) await unlink(join(outputFolder(), '3d', plan.meshTemp)).catch(() => {});
    if (activeTaskId === task.id) activeTaskId = null;
  }
}

/** @param {Res} res @param {number} status @param {string} code @param {string} [detail] */
function fail(res, status, code, detail) {
  json(res, status, { error: ERROR_TEXT[code] ?? ERROR_TEXT.E_ENGINE, code, ...(detail ? { detail } : {}) });
}

/* ───────────────────────────── 路由 ───────────────────────────── */

/**
 * `/api/model3d/*`。
 * @param {Req} req @param {Res} res @param {string[]} parts @param {URL} url
 */
export async function model3dRoute(req, res, parts, url) {
  const head = parts[0] ?? '';

  if (head === 'status' && req.method === 'GET' && parts.length === 1) {
    const ready = await engineReady();
    return json(res, 200, statusOf(ready));
  }

  if (head === 'start' && req.method === 'POST' && parts.length === 1) {
    if (await engineReady()) return json(res, 200, statusOf(true));
    if (!startPromise) {
      starting = true;
      startPromise = startMoss({ waitMs: START_WAIT_MS, needImageWeights: false })
        .catch(() => null)
        .finally(() => { starting = false; startPromise = null; });
    }
    /* 不等它启动完：页面轮询 status，按钮显示「启动中」 */
    return json(res, 202, statusOf(false));
  }

  if (head === 'upload' && req.method === 'POST' && parts.length === 1) {
    const id = newId();
    const bytes = await readRaw(req, MAX_IMAGE_BYTES);
    if (!bytes) return fail(res, 413, 'E_BAD_IMAGE', 'over 10MB');
    const info = imageInfo(bytes);
    if (!info) return fail(res, 400, 'E_BAD_IMAGE');
    if (Math.max(info.width, info.height) < MIN_LONG_SIDE) return fail(res, 400, 'E_BAD_IMAGE', 'long side under 512');
    const ext = info.type === 'jpeg' ? 'jpg' : info.type;
    const name = `${id}.${ext}`;
    await mkdir(join(inputFolder(), 'uploads'), { recursive: true });
    await writeFile(join(inputFolder(), 'uploads', name), bytes);
    return json(res, 200, { id, upload: `uploads/${name}`, name: String(req.headers['x-file-name'] ?? name), width: info.width, height: info.height });
  }

  if (head === 'mesh' && req.method === 'POST' && parts.length === 1) {
    const project = await projectById(url.searchParams.get('projectId') ?? '').catch(() => null);
    if (!project) return fail(res, 404, 'E_NO_PROJECT');
    const bytes = await readRaw(req, MAX_MESH_BYTES);
    if (!bytes) return fail(res, 413, 'E_BAD_REQUEST', 'over 200MB');
    if (bytes.length < 12 || bytes.subarray(0, 4).toString('latin1') !== 'glTF') return fail(res, 400, 'E_BAD_REQUEST', 'not a GLB');
    const name = `${newId()}.glb`;
    await mkdir(join(project.path, 'assets', '3d', 'uploads'), { recursive: true });
    await writeFile(join(project.path, 'assets', '3d', 'uploads', name), bytes);
    return json(res, 200, { path: `assets/3d/uploads/${name}`, name: String(req.headers['x-file-name'] ?? name) });
  }

  if (head === 'image2mesh' && req.method === 'POST' && parts.length === 1) {
    const body = /** @type {any} */ (await readJson(req, MAX_WORKFLOW_BYTES));
    const project = await projectById(body?.projectId).catch(() => null);
    if (!project) return fail(res, 404, 'E_NO_PROJECT');
    if (activeTaskId) return fail(res, 409, 'E_BUSY');
    const upload = typeof body?.upload === 'string' && /^uploads\/3d-[a-z0-9-]+\.(png|jpg|webp)$/.test(body.upload) ? body.upload : '';
    if (!upload || !existsSync(join(inputFolder(), upload))) return fail(res, 400, 'E_BAD_IMAGE', 'upload missing');
    /* 任务号在 upload 时就定了，临时图就叫 {taskId}.png，任务结束好精确清理 */
    const taskId = String(body?.taskId ?? '');
    if (!safeId(taskId) || basename(upload, extname(upload)) !== taskId) return fail(res, 400, 'E_BAD_REQUEST', 'taskId');
    const { faces, texture, removeBg } = readModel3dParams(body?.params);
    let graph;
    try {
      const made = await graphOf(body?.workflow);
      graph = made.graph;
      injectParams('image2mesh', graph, { taskId, image: upload, faces, texture, removeBg });
      const task = /** @type {Task} */ ({
        id: taskId, kind: 'image2mesh', projectId: String(body.projectId), state: 'running',
        stage: IMAGE_STAGES[0], percent: 0, startedAt: Date.now(),
      });
      const sha = createHash('sha256').update(typeof body?.workflow === 'string' ? body.workflow : JSON.stringify(made.ui)).digest('hex');
      const version = String((await probeJson('/system_stats', 5000).catch(() => ({})))?.system?.comfyui_version ?? '');
      tasks.set(taskId, task);
      activeTaskId = taskId;
      pruneTasks();
      void runTask(task, graph, {
        projectRoot: project.path, workflowName: String(body?.workflowName ?? '01-图片生成3D-10万面.json'),
        workflowSha: sha, params: { faces, texture, removeBg }, upload,
        outputNames: [], timeoutMs: IMAGE_TIMEOUT_MS, engineVersion: version,
      });
      return json(res, 202, publicTask(task));
    } catch (error) {
      const code = /** @type {any} */ (error)?.code ?? 'E_WORKFLOW';
      await unlink(join(inputFolder(), upload)).catch(() => {});
      return fail(res, code === 'E_ENGINE' ? 503 : 400, code, typeof /** @type {any} */ (error)?.detail === 'string' ? /** @type {any} */ (error).detail.slice(0, 600) : undefined);
    }
  }

  if (head === 'autorig' && req.method === 'POST' && parts.length === 1) {
    const body = /** @type {any} */ (await readJson(req, MAX_WORKFLOW_BYTES));
    const project = await projectById(body?.projectId).catch(() => null);
    if (!project) return fail(res, 404, 'E_NO_PROJECT');
    if (activeTaskId) return fail(res, 409, 'E_BUSY');
    if (body?.mode && body.mode !== 'human') return fail(res, 400, 'E_BAD_REQUEST', 'generic rig is not in P0');
    /* 来源：上一步产物 / 项目里的本地上传（界面用 PUT /projects/:id/files 传进 assets/3d/uploads） */
    const source = body?.source;
    /** @type {string} */
    let from = '';
    if (source?.kind === 'fromMesh' && safeId(String(source.taskId ?? ''))) {
      const file = join(project.path, 'assets', '3d', String(source.taskId), 'model.glb');
      if (!existsSync(file)) return fail(res, 404, 'E_NO_OUTPUT');
      from = file;
    } else if (source?.kind === 'local' && typeof source.path === 'string') {
      const rel = source.path.replace(/\\/g, '/');
      if (!rel.startsWith('assets/3d/') || rel.includes('..') || extname(rel).toLowerCase() !== '.glb') return fail(res, 400, 'E_BAD_REQUEST');
      const file = resolve(project.path, rel);
      if (!file.startsWith(resolve(project.path, 'assets', '3d') + sep) || !existsSync(file)) return fail(res, 404, 'E_NO_OUTPUT');
      from = file;
    } else {
      return fail(res, 400, 'E_BAD_REQUEST', 'source');
    }
    const taskId = newId();
    const meshTemp = `${taskId}_input.glb`;
    let graph;
    try {
      const made = await graphOf(body?.workflow);
      graph = made.graph;
      injectParams('autorig', graph, { taskId, meshInput: meshTemp });
      await mkdir(join(outputFolder(), '3d'), { recursive: true });
      await copyFile(from, join(outputFolder(), '3d', meshTemp));
      const task = /** @type {Task} */ ({
        id: taskId, kind: 'autorig', projectId: String(body.projectId), state: 'running',
        stage: RIG_STAGES[0], percent: 0, startedAt: Date.now(),
      });
      const sha = createHash('sha256').update(typeof body?.workflow === 'string' ? body.workflow : JSON.stringify(made.ui)).digest('hex');
      const version = String((await probeJson('/system_stats', 5000).catch(() => ({})))?.system?.comfyui_version ?? '');
      tasks.set(taskId, task);
      activeTaskId = taskId;
      pruneTasks();
      void runTask(task, graph, {
        projectRoot: project.path, workflowName: String(body?.workflowName ?? '02-自动绑骨-52骨骼.json'),
        workflowSha: sha, params: { mode: 'human' }, source: { kind: source.kind, ...(source.taskId ? { taskId: source.taskId } : {}), ...(source.path ? { path: source.path } : {}) },
        meshTemp, outputNames: [`${taskId}_rigged_mia.fbx`, `${taskId}_rigged_mia.glb`],
        timeoutMs: RIG_TIMEOUT_MS, engineVersion: version,
      });
      return json(res, 202, publicTask(task));
    } catch (error) {
      const code = /** @type {any} */ (error)?.code ?? 'E_WORKFLOW';
      await unlink(join(outputFolder(), '3d', meshTemp)).catch(() => {});
      return fail(res, code === 'E_ENGINE' ? 503 : 400, code, typeof /** @type {any} */ (error)?.detail === 'string' ? /** @type {any} */ (error).detail.slice(0, 600) : undefined);
    }
  }

  if (head === 'tasks' && parts.length === 2 && req.method === 'GET') {
    const task = tasks.get(parts[1]);
    if (!task) return fail(res, 404, 'E_BAD_REQUEST', 'unknown task');
    return json(res, 200, publicTask(task));
  }

  if (head === 'tasks' && parts.length === 3 && parts[2] === 'cancel' && req.method === 'POST') {
    const task = tasks.get(parts[1]);
    if (!task) return fail(res, 404, 'E_BAD_REQUEST', 'unknown task');
    if (task.state !== 'running') return json(res, 200, publicTask(task));
    cancelled.add(task.id);
    await stopEngineRun();
    /* 让轮询循坏看到取消并走 finally；这里先给页面一个确定的状态 */
    task.state = 'cancelled';
    task.stage = 'cancelled';
    task.errorCode = 'E_CANCELLED';
    task.error = ERROR_TEXT.E_CANCELLED;
    task.endedAt = Date.now();
    if (activeTaskId === task.id) activeTaskId = null;
    return json(res, 200, publicTask(task));
  }

  if (head === 'asset' && req.method === 'GET') {
    const projectId = url.searchParams.get('projectId') ?? '';
    const project = await projectById(projectId).catch(() => null);
    if (!project) return fail(res, 404, 'E_NO_PROJECT');
    /** @type {string} */
    let file = '';
    const taskId = url.searchParams.get('taskId') ?? '';
    const named = url.searchParams.get('file') ?? '';
    if (taskId) {
      if (!safeId(taskId) || !/^(model|rigged)\.(glb|fbx)$/.test(named)) return fail(res, 400, 'E_BAD_REQUEST');
      file = join(project.path, 'assets', '3d', taskId, named);
    } else {
      const rel = (url.searchParams.get('path') ?? '').replace(/\\/g, '/');
      if (!rel.startsWith('assets/3d/') || rel.includes('..') || !/\.(glb|fbx)$/i.test(rel)) return fail(res, 400, 'E_BAD_REQUEST');
      file = resolve(project.path, rel);
      if (!file.startsWith(resolve(project.path, 'assets', '3d') + sep)) return fail(res, 400, 'E_BAD_REQUEST');
    }
    if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, 'E_NO_OUTPUT');
    const type = extname(file).toLowerCase() === '.glb' ? 'model/gltf-binary' : 'application/octet-stream';
    const download = url.searchParams.get('download') === '1';
    res.writeHead(200, {
      'content-type': type,
      'content-length': statSync(file).size,
      'cache-control': 'private, no-store',
      ...(download ? { 'content-disposition': `attachment; filename="${basename(file)}"` } : {}),
    });
    createReadStream(file).pipe(res);
    return undefined;
  }

  return fail(res, 404, 'E_BAD_REQUEST', 'unknown model3d route');
}
