// @ts-check
/**
 * The AI page's workflow catalog (方案一 组 A): the cards that ship with the app, and the ones a person imports into a
 * project.
 *
 *   GET    /api/ai/workflows?media=image|video|audio&projectId=…  → { workflows }
 *   GET    /api/ai/workflows/:id?projectId=…                      → AIWorkflow (an imported one has its `json` too)
 *   POST   /api/ai/workflows/import { projectId, file?, json?, category?, media?, platforms? } → { workflow, warnings }
 *   DELETE /api/ai/workflows/:id?projectId=…                      → { ok: true }
 *
 * A workflow the person imports belongs to a project, so the project is asked for — the one that is asked for, or,
 * when none is, the one that is open (the AI page is always inside a project). The built-in cards need no project at
 * all, so the list answers without one.
 *
 * The cards that ship with the app are here as well as in the page's own registry (studio/ui/src/lib/ai-workflows.ts):
 * the server cannot read the page's TypeScript, so the catalog is written twice — once here, for the API, and once
 * there, for the cards the left column draws. A test (workflows.test.mjs) reads both and holds them to each other, so
 * a card that is in one and not the other is caught. **A new card goes into both.**
 *
 * A workflow the person imports is not a card of the app: it belongs to the project it was imported into and is kept in
 * `.film/ai/workflows/custom-<sha8>.json` (方案二 D-S2). Its id is `custom:<sha8>` — the hash of the workflow itself, so
 * the same workflow always has the same id, and importing it again updates it where it lies. The file holds the card's
 * own information beside the workflow (`{ meta, workflow }`), so the two cannot drift apart.
 *
 * Three paths are kept in their place: the file that is read must be inside the project (not an absolute one, not one
 * that walks out, not a link to somewhere else); what is written is always inside `.film/ai/workflows/`; and the paths
 * inside the imported workflow itself are cleaned away when they point out of the project. What is cleaned is said in
 * the warnings, so the person knows what did not come with.
 *
 * No key of any platform is ever kept: not in a card, not in an imported workflow, not in what is shown. Those stay in
 * Settings → Services.
 *
 * Every refusal carries a code:
 *
 *   no-project          404  the project is not there
 *   no-such-api        404  not a route of this module
 *   no-such-workflow   404  no such card, built in or imported
 *   bad-request        400  a field the import needs is missing or is not what it must be
 *   bad-workflow-path  400  the file to import is not a path inside the project
 *   bad-workflow-json  400  what was imported is not JSON a workflow can be read from
 *   builtin-workflow   403  a card that ships with the app is not deleted
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { writeAtomic } from '../atomic.mjs';
import { HttpError, json, readJson } from '../http.mjs';
import { readState } from '../projects.mjs';

/** @typedef {import('../http.mjs').Req} Req */
/** @typedef {import('../http.mjs').Res} Res */
/** @typedef {'image' | 'video' | 'audio'} MediaKind */
/** @typedef {'local-comfyui' | 'comfyui-mirror' | 'runninghub-cn' | 'runninghub-global'} Platform */
/**
 * One card (方案二 D-S2). `json` is only there on an imported one: the workflow itself, cleaned, for the page to show.
 * @typedef {{ id: string, name: string, media: MediaKind, category: string, summary: string, format?: 'ui' | 'api',
 *   requires?: { comfyui?: string }, defaults: Record<string, unknown>, platforms: Platform[], featureApp?: boolean,
 *   custom?: boolean, workflowFile?: string, importedAt?: number, json?: unknown }} AIWorkflow
 */

/** What a card makes. */
const MEDIA = /** @type {MediaKind[]} */ (['image', 'video', 'audio']);
/** Where a card can run: the ComfyUI beside Studio, a mirror of it, or a cloud runner of the same JSON. */
const PLATFORMS = /** @type {Platform[]} */ (['local-comfyui', 'comfyui-mirror', 'runninghub-cn', 'runninghub-global']);
/** A workflow is a few hundred KB at most; it is never media, and it never is more than this. */
const WORKFLOW_MAX = 4 << 20;
/** Where the workflows of a project are kept, inside the tool's own folder. */
const WORKFLOW_DIR = ['.film', 'ai', 'workflows'];

/**
 * The cards that ship with the app. The page's own list (studio/ui/src/lib/ai-workflows.ts) is the same list; the two
 * are held to each other by a test, and a card added to one goes into the other.
 *
 * What a card says about the engine it needs is what the local engine takes (studio/server/providers/local.mjs): the
 * shapes and the sizes are those of the models there (MOSS-Image, H3 FL2VA, Sulphur-3 H3). The workflow JSON files
 * themselves do not ship yet, so no card names a `workflowFile` — that comes with the app's own files.
 */
export const BUILTIN_WORKFLOWS = /** @type {readonly AIWorkflow[]} */ ([
  {
    id: 'kook-krea2-real-fantasy',
    name: 'Kook Krea2 真实幻想 · ComfyUI 画布版',
    media: 'image',
    category: 'krea2',
    summary: '写实与幻想之间的图片：Krea2 的 ComfyUI 工作流，提示词进去，一张图出来。',
    format: 'ui',
    requires: { comfyui: '0.45+' },
    defaults: { prompt: '', seed: -1, batch: 1 },
    platforms: PLATFORMS,
  },
  {
    id: 'moss_image_int8',
    name: 'MOSS-Image INT8（本机 ComfyUI）',
    media: 'image',
    category: 'moss',
    summary: '本机 ComfyUI 上的 MOSS-Image：接一张图是重画，接几张一起参考，比例和画质自己挑。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { prompt: '', ratio: '1:1', quality: 'medium', seed: -1, batch: 1 },
    platforms: ['local-comfyui', 'comfyui-mirror'],
  },
  {
    id: 'ideogram46_int8',
    name: 'Ideogram 4.6 INT8（本机 ComfyUI）',
    media: 'image',
    category: 'ideogram',
    summary: '本机 ComfyUI 上的 Ideogram 4.6：一句提示词直出，接一张是精确改图，接多张做多参考合成，Magic Prompt 帮你把话说全。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { prompt: '', ratio: '1:1', quality: 'medium', seed: -1, batch: 1, model: 'ideogram46_int8', magic: false, snapback: false },
    platforms: ['local-comfyui'],
  },
  {
    id: 'qwen2_1_image',
    name: 'Qwen2.1 图像 · ComfyUI 画布版',
    media: 'image',
    category: 'qwen2.1',
    summary: 'Qwen2.1 的 ComfyUI 画布版工作流：提示词进去，一张图出来；画布版能在本机 ComfyUI 里再改节点。',
    format: 'ui',
    requires: { comfyui: '0.45+' },
    defaults: { prompt: '', ratio: '1:1', seed: -1, batch: 1 },
    platforms: ['local-comfyui', 'comfyui-mirror'],
  },
  {
    id: 'sulphur3_h3_video',
    name: 'Sulphur-3 H3 视频（本机）',
    media: 'video',
    category: 'apps',
    summary: 'MiniMax H3 的视频生成，跑在 Studio 旁边的那个 ComfyUI 上：纯文生，5 到 15 秒，480p 到 1080p。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { prompt: '', ratio: '16:9', seconds: 5, size: '480p', seed: -1, batch: 1 },
    platforms: ['local-comfyui', 'comfyui-mirror'],
    featureApp: true,
  },
  {
    id: 'h3_fl2va_int8',
    name: 'H3 FL2VA 首尾帧视频（INT8 主基座）',
    media: 'video',
    category: 'apps',
    summary: 'H3 的首尾帧视频：给它第一帧和最后一张，它把中间的动补出来；5 到 15 秒，480p 到 1080p。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { prompt: '', ratio: '16:9', seconds: 5, size: '480p', seed: -1, batch: 1 },
    platforms: ['local-comfyui'],
    featureApp: true,
  },
  {
    id: 'h3_fl2va_gguf',
    name: 'H3 FL2VA 首尾帧视频（GGUF 兜底）',
    media: 'video',
    category: 'apps',
    summary: '同样是 H3 的首尾帧视频，GGUF 基座：主基座装不下时的兜底，5 到 15 秒，480p 到 1080p。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { prompt: '', ratio: '16:9', seconds: 5, size: '480p', seed: -1, batch: 1 },
    platforms: ['local-comfyui'],
    featureApp: true,
  },
  {
    id: 'image-upscale',
    name: '图片超分',
    media: 'image',
    category: 'image-upscale',
    summary: '把一张图放大到两倍或四倍：Kandinsky ImageSR 2.0（首选，20 系显卡也能跑）或 RelayVSR 在本机 ComfyUI 上跑，源图和结果可以拖动对比。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { scale: 2, model: 'kandinsky_sr2_int8' },
    platforms: PLATFORMS,
  },
  {
    id: 'video-upscale',
    name: '视频超分',
    media: 'video',
    category: 'video-upscale',
    summary: '把一段视频放大到两倍或四倍：Kandinsky VSR 2.0（首选，分块 + 汉宁窗混合、保留音轨）或 RelayVSR 在本机 ComfyUI 上放大，前后可以同步播放对比。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { scale: 2, model: 'kandinsky_sr2_int8' },
    platforms: PLATFORMS,
  },
  {
    id: 'closed-api-image',
    name: '闭源 API 图像',
    media: 'image',
    category: 'api-key',
    summary: '闭源平台的图像接口：工作流以 API 形式交过去；密钥在设置 → 服务里填，卡里不存。',
    format: 'api',
    defaults: { prompt: '', seed: -1, batch: 1 },
    platforms: ['comfyui-mirror', 'runninghub-cn', 'runninghub-global'],
  },
  {
    id: 'closed-api-video',
    name: '闭源 API 视频',
    media: 'video',
    category: 'api-key',
    summary: '闭源平台的视频接口：工作流以 API 形式交过去；密钥在设置 → 服务里填，卡里不存。',
    format: 'api',
    defaults: { prompt: '', ratio: '16:9', seconds: 5, seed: -1, batch: 1 },
    platforms: ['comfyui-mirror', 'runninghub-cn', 'runninghub-global'],
  },
]);

/** @param {string} message @param {string} [code] */
const bad = (message, code = 'bad-request') => new HttpError(400, message, { code });
/** @param {unknown} value @param {number} [max] */
const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '');
/** @param {unknown} value */
const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : null);

/** A key whose value is a secret: never kept, never shown. */
const SECRET_KEY = /(api[-_]?key|apikey|access[_-]?key|secret|password|passwd|authorization|bearer|private[-_]?key|access[_-]?token|auth[_-]?token)/i;
/** A path that is absolute: a drive of its own, a share, or the root of a disk. */
const isAbsolutePath = (/** @type {string} */ value) => /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\/.test(value) || value.startsWith('/');
/** A path with a file name at its end. */
const hasExtension = (/** @type {string} */ value) => /\.[A-Za-z0-9]{1,8}$/.test(value);
/** A path that walks up out of where it is. */
const walksUp = (/** @type {string} */ value) => value.split(/[\\/]+/).some((part) => part === '..');

/**
 * The workflow as it is kept: nothing that is a key, nothing that points out of the project. What is taken away is
 * said in the warnings, so the person knows what did not come with.
 * @param {unknown} value @param {string[]} warnings @param {string} [where]
 * @returns {unknown}
 */
const clean = (value, warnings, where = '') => {
  if (Array.isArray(value)) return value.map((one, at) => clean(one, warnings, `${where}[${at}]`));
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, one] of Object.entries(value)) {
      const at = where ? `${where}.${key}` : key;
      if (SECRET_KEY.test(key)) { warnings.push(`「${at}」像是密钥，没有保留`); continue; }
      out[key] = clean(one, warnings, at);
    }
    return out;
  }
  if (typeof value === 'string') {
    /* a path of its own (a drive, a share) is always a path; one that starts at the root only when it names a file */
    const absolute = isAbsolutePath(value) && (hasExtension(value) || /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\/.test(value));
    /* one that walks up is a path when it has a separator in it (a prompt says "wait.." and not "../..") */
    const up = walksUp(value) && /[\\/]/.test(value);
    if (absolute || up) {
      warnings.push(`「${where || '工作流'}」里的路径 ${value} 走出了项目，没有保留`);
      return '';
    }
  }
  return value;
};

/**
 * The workflow written down the same way every time, so that the same workflow always has the same hash — and so the
 * same id, and so importing it again updates it instead of making a second one.
 * @param {unknown} value @returns {string}
 */
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(/** @type {Record<string, unknown>} */ (value)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, one]) => `${JSON.stringify(key)}:${stable(one)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/** The workflow's own hash: eight characters of it, which is the id. @param {unknown} value */
const hashOf = (value) => createHash('sha256').update(stable(value)).digest('hex').slice(0, 8);

/**
 * The file to import, which must be a path inside the project: not an absolute one, not one that walks out, and not a
 * link to somewhere else.
 * @param {string} root @param {string} file
 */
const insideProject = async (root, file) => {
  const refused = (/** @type {string} */ why) => new HttpError(400, `这个文件不在项目里：${why}`, { code: 'bad-workflow-path' });
  if (!file) throw refused('没有说是哪个文件');
  if (isAbsolute(file) || /^[a-zA-Z]:/.test(file)) throw refused('给项目里的相对路径，不要绝对路径');
  if (file.split(/[\\/]+/).includes('..')) throw refused('路径不能走出项目');
  const abs = resolve(root, file);
  const back = relative(root, abs);
  if (!back || back.startsWith('..') || isAbsolute(back)) throw refused('路径不能走出项目');
  /* a link in the project to a file elsewhere is followed when it is read, so it is looked at as it is on disk */
  const real = await realpath(abs).catch(() => null);
  if (!real) throw refused('读不到这个文件');
  const realRoot = await realpath(root).catch(() => root);
  const realBack = relative(realRoot, real);
  if (!realBack || realBack.startsWith('..') || isAbsolute(realBack)) throw refused('这个文件是一条指到项目外的链接');
  return abs;
};

/** The name of a file without its folder and without its extension. @param {string} file */
const baseName = (file) => file.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '';

/**
 * The card's own name, if the workflow says one: at the top, or in the canvas form's own `extra.workflow`.
 * @param {unknown} value
 */
const titleOf = (value) => {
  const one = plain(value);
  if (!one) return '';
  for (const key of ['name', 'title']) {
    const said = text(one[key]);
    if (said) return said;
  }
  const inner = plain(plain(one.extra)?.workflow);
  return inner ? text(inner.name) : '';
};

/**
 * What the workflow makes, as far as it says: audio and video are named in it, and the category says the rest.
 * @param {unknown} value @param {string} category
 * @returns {MediaKind}
 */
const mediaOf = (value, category) => {
  const said = typeof value === 'string' ? value : stable(value);
  if (/audio|wav|spectrogram/i.test(said)) return 'audio';
  if (/video|VHS|Sulphur|H3|frames/i.test(said)) return 'video';
  const known = /** @type {Record<string, MediaKind>} */ ({
    krea2: 'image', moss: 'image', 'qwen2.1': 'image', 'image-upscale': 'image',
    'video-upscale': 'video', apps: 'video', 'api-key': 'image',
  });
  return known[category] ?? 'image';
};

/**
 * The form of the workflow: the canvas form (a list of nodes) or the API form (what is sent to a ComfyUI).
 * @param {unknown} value @returns {'ui' | 'api' | null}
 */
const formatOf = (value) => {
  const one = plain(value);
  if (!one) return null;
  if (Array.isArray(one.nodes)) return 'ui';
  if (plain(one.prompt)) return 'api';
  return null;
};

/**
 * The workflow a person imports: read from the project, cleaned, and kept in it.
 * @param {string} root @param {Record<string, unknown>} body @param {number} now
 * @returns {Promise<{ workflow: AIWorkflow, warnings: string[] }>}
 */
const importWorkflow = async (root, body, now) => {
  /** @type {string[]} */
  const warnings = [];
  const file = text(body.file, 1024);
  const given = body.json;
  const said = typeof given === 'string' ? given : (given && typeof given === 'object' ? JSON.stringify(given) : '');
  if (!file && !said) throw bad('file 或 json：工作流从哪儿来');
  if (file && said) throw bad('file 和 json 只能给一个');
  /** @type {string} */
  let raw = said;
  /** @type {string} */
  let from = '';
  if (file) {
    const abs = await insideProject(root, file);
    raw = await readFile(abs, 'utf8').catch((why) => {
      throw new HttpError(400, `读不到这个文件：${/** @type {any} */ (why)?.message ?? why}`, { code: 'bad-workflow-path' });
    });
    from = baseName(file);
  }
  if (raw.length > WORKFLOW_MAX) {
    throw new HttpError(400, '这个工作流太大了', { code: 'bad-workflow-json', warnings: [`工作流有 ${raw.length} 个字符，最多 ${WORKFLOW_MAX} 个`] });
  }
  /** @type {unknown} */
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (why) {
    throw new HttpError(400, '这个工作流 JSON 解析不了', {
      code: 'bad-workflow-json',
      warnings: [`不是 JSON：${/** @type {any} */ (why)?.message ?? why}`],
    });
  }
  const cleaned = clean(parsed, warnings);
  if (!cleaned || typeof cleaned !== 'object') {
    throw new HttpError(400, '这个工作流不是一个 JSON 对象', { code: 'bad-workflow-json', warnings: ['工作流得是一个 JSON 对象'] });
  }
  const sha = hashOf(cleaned);
  const id = `custom:${sha}`;
  const fileName = `custom-${sha}.json`;
  const format = formatOf(cleaned);
  if (!format) warnings.push('这个 JSON 不像 ComfyUI 的工作流（没有 nodes，也没有 prompt），按 API 格式记下了');
  const category = text(body.category, 64) || 'custom';
  const media = MEDIA.includes(/** @type {MediaKind} */ (body.media)) ? /** @type {MediaKind} */ (body.media) : mediaOf(cleaned, category);
  const asked = Array.isArray(body.platforms) ? body.platforms.filter((one) => PLATFORMS.includes(/** @type {Platform} */ (one))) : [];
  const platforms = /** @type {Platform[]} */ (asked.length ? asked : ['local-comfyui']);
  const requires = plain(body.requires) ?? plain(plain(cleaned)?.requires);
  const comfyui = requires && typeof requires.comfyui === 'string' ? text(requires.comfyui, 40) : '';
  const name = titleOf(cleaned) || from || id;
  const summary = `导入的工作流：${name}`;
  /** @type {AIWorkflow} */
  const workflow = {
    id, name, media, category, summary,
    ...(format ? { format } : {}),
    ...(comfyui ? { requires: { comfyui } } : {}),
    defaults: { prompt: '', seed: -1, batch: 1 },
    platforms,
    custom: true,
    workflowFile: `${WORKFLOW_DIR.join('/')}/${fileName}`,
    importedAt: now,
  };
  /* what is written is always inside the tool's own folder of the project, never anywhere else */
  const dir = join(root, ...WORKFLOW_DIR);
  const target = join(dir, fileName);
  const back = relative(dir, target);
  if (!back || back.startsWith('..') || isAbsolute(back)) throw bad('这个工作流没有地方可放');
  const was = existsSync(target);
  await mkdir(dir, { recursive: true });
  await writeAtomic(target, `${JSON.stringify({ meta: workflow, workflow: cleaned }, null, 1)}\n`);
  if (was) warnings.push('这个工作流之前导入过，已经更新了');
  return { workflow, warnings };
};

/**
 * The workflows imported into this project, as cards.
 * @param {string} root
 * @returns {Promise<AIWorkflow[]>}
 */
const readImported = async (root) => {
  const dir = join(root, ...WORKFLOW_DIR);
  const names = await readdir(dir).catch(() => []);
  /** @type {AIWorkflow[]} */
  const out = [];
  for (const name of names.sort()) {
    if (!name.startsWith('custom-') || !name.endsWith('.json')) continue;
    const raw = await readFile(join(dir, name), 'utf8').then((one) => JSON.parse(one), () => null).catch(() => null);
    const parsed = plain(raw);
    const meta = plain(parsed?.meta);
    if (!meta) continue;
    const id = `custom:${name.slice('custom-'.length, -'.json'.length)}`;
    const platforms = Array.isArray(meta.platforms) ? meta.platforms.filter((one) => PLATFORMS.includes(/** @type {Platform} */ (one))) : [];
    const comfyui = text(plain(meta.requires)?.comfyui, 40);
    out.push({
      id,
      name: text(meta.name) || id,
      media: MEDIA.includes(/** @type {MediaKind} */ (meta.media)) ? /** @type {MediaKind} */ (meta.media) : 'image',
      category: text(meta.category) || 'custom',
      summary: text(meta.summary) || '导入的工作流。',
      ...(meta.format === 'ui' || meta.format === 'api' ? { format: meta.format } : {}),
      ...(comfyui ? { requires: { comfyui } } : {}),
      defaults: plain(meta.defaults) ?? { prompt: '', seed: -1, batch: 1 },
      platforms: /** @type {Platform[]} */ (platforms.length ? platforms : ['local-comfyui']),
      custom: true,
      workflowFile: `${WORKFLOW_DIR.join('/')}/${name}`,
      ...(typeof meta.importedAt === 'number' ? { importedAt: meta.importedAt } : {}),
      json: parsed?.workflow,
    });
  }
  return out;
};

/**
 * 一张卡：内置的，还是这个人导入的。
 *
 * 引擎（ai/engine.mjs）要靠它知道「这一张卡做什么」——内置表里没有导入的卡，
 * 所以只查内置表的话，导入的工作流就永远跑不起来（引擎会说「这张卡要做什么，
 * 没有说清楚」）。
 *
 * @param {string} root 项目的根
 * @param {string} id 卡片的 id（内置的，或 `custom:<sha8>`）
 * @returns {Promise<AIWorkflow | null>}
 */
export async function workflowById(root, id) {
  const builtin = BUILTIN_WORKFLOWS.find((one) => one.id === id);
  if (builtin) return builtin;
  const wanted = String(id ?? '');
  if (!wanted.startsWith('custom:')) return null;
  const imported = await readImported(root);
  return imported.find((one) => one.id === wanted) ?? null;
}

/**
 * The project that is open: the one opened last (the order studio.json keeps them in). Null when none is.
 * @returns {Promise<{ id: string, path: string } | null>}
 */
const openProject = async () => {
  const state = await readState();
  const first = state.recent[0];
  return first?.path ? { id: first.id, path: first.path } : null;
};

/**
 * `/api/ai/workflows`. Always answers: what is not a route here is a 404 of its own.
 * @param {Req} req @param {Res} res @param {string[]} rest
 * @param {{ project?: (id: string) => Promise<{ path: string } | null>,
 *   currentProject?: () => Promise<{ id?: string, path: string } | null>, now?: () => number }} [deps]
 */
export async function workflowsRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://studio');
  const now = deps.now ?? (() => Date.now());
  /**
   * The project a workflow belongs to: the one that is asked for, or the one that is open when none is asked for (the
   * AI page is always inside a project, and the built-in cards need none). Null when there is no project to speak of.
   * @param {string} projectId
   * @returns {Promise<string | null>}
   */
  const rootOf = async (projectId) => {
    const asked = projectId.trim();
    if (!asked) {
      const open = deps.currentProject ? await deps.currentProject().catch(() => null) : await openProject();
      return open?.path ?? null;
    }
    const found = deps.project ? await deps.project(asked).catch(() => null) : null;
    if (!found?.path) throw new HttpError(404, '没有这个项目', { code: 'no-project' });
    return found.path;
  };
  /** A project is needed: without one there is nowhere to keep a workflow, and none to look in. @param {string | null} root */
  const rootNeeded = (root) => { if (!root) throw bad('projectId: 哪个项目'); return root; };
  /**
   * A projectId the HTTP caller explicitly passed must be non-empty: an explicit `projectId: ''` or `?projectId=`
   * is refused (`project-required`) rather than silently acting on whichever project was opened most recently.
   * Omitting `projectId` altogether keeps the internal/open-project fallback of `rootOf`.
   * @param {unknown} value
   */
  const requiredProjectId = (value) => {
    if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '请先指定要操作的项目', { code: 'project-required' });
    return value.trim();
  };
  const queryProjectId = () => (url.searchParams.has('projectId') ? requiredProjectId(url.searchParams.get('projectId')) : '');

  if (rest.length === 1 && method === 'GET') {
    const media = (url.searchParams.get('media') ?? '').trim();
    if (media && !MEDIA.includes(/** @type {MediaKind} */ (media))) throw bad('media: 图片、视频还是音频');
    const projectId = queryProjectId();
    /* the built-in cards need no project; the imported ones are the project's own */
    const root = await rootOf(projectId);
    const mine = root ? await readImported(root) : [];
    /* the list is cards only: the workflow itself is asked for, one card at a time */
    const workflows = [...BUILTIN_WORKFLOWS, ...mine]
      .filter((one) => !media || one.media === media)
      .map((one) => {
        if (!('json' in one)) return one;
        const { json, ...card } = one;
        return card;
      });
    return json(res, 200, { workflows });
  }

  if (rest.length === 2 && rest[1] === 'import' && method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const projectId = 'projectId' in body ? requiredProjectId(body.projectId) : '';
    const root = rootNeeded(await rootOf(projectId));
    const { workflow, warnings } = await importWorkflow(root, body, now());
    return json(res, 200, { workflow, warnings });
  }

  if (rest.length === 2 && method === 'GET') {
    const id = rest[1];
    const builtin = BUILTIN_WORKFLOWS.find((one) => one.id === id);
    if (builtin) return json(res, 200, builtin);
    if (!id.startsWith('custom:')) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    const root = rootNeeded(await rootOf(queryProjectId()));
    const found = (await readImported(root)).find((one) => one.id === id);
    if (!found) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    return json(res, 200, found);
  }

  if (rest.length === 2 && method === 'DELETE') {
    const id = rest[1];
    /* a card that ships with the app is not a thing a person can delete */
    if (BUILTIN_WORKFLOWS.some((one) => one.id === id)) throw new HttpError(403, '内置模板不能删除', { code: 'builtin-workflow' });
    if (!id.startsWith('custom:')) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    const sha = id.slice('custom:'.length);
    if (!/^[0-9a-f]{8}$/.test(sha)) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    const root = rootNeeded(await rootOf(queryProjectId()));
    const dir = join(root, ...WORKFLOW_DIR);
    const target = join(dir, `custom-${sha}.json`);
    const back = relative(dir, target);
    if (!back || back.startsWith('..') || isAbsolute(back)) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    const gone = await rm(target).then(() => true, () => false);
    if (!gone) throw new HttpError(404, '没有这个工作流', { code: 'no-such-workflow' });
    return json(res, 200, { ok: true });
  }

  throw new HttpError(404, '没有这个工作流 API', { code: 'no-such-api' });
}
