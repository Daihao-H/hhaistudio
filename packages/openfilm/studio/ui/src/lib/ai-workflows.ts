/**
 * The AI page's workflow templates: what each card is, which media it makes, on which platforms it can run, and the
 * parameters it starts from (方案二 D-S2). The built-in ones ship with the app and are never written into a project;
 * a workflow the person imports is `custom`, kept as `<project>/.film/ai/workflows/<id>.json`, and listed beside these
 * (the API that lists, imports and deletes them is 方案一 组 A, in studio/server/ai/workflows.mjs).
 *
 * The built-in catalog is written twice: here, for the cards the left column draws, and there, for the API that lists
 * them (the server cannot read this file's TypeScript). A test (studio/server/ai/workflows.test.mjs) reads both and
 * holds them to each other, so a card that is in one and not the other is caught. **A new card goes into both.**
 *
 * The cards below are the ones 方案一 C08 asks for: Krea2 / Moss / Qwen2.1 / MiniMax H3 / 图像超分 / 视频超分 /
 * 功能应用 / 闭源 APIKEY. What each one says about the engine it needs is what the local engine takes
 * (studio/server/providers/local.mjs): the shapes and sizes are those of the models there — MOSS-Image, H3 FL2VA,
 * Sulphur-3 H3. The workflow JSON files themselves do not ship with the app yet, so no card names a `workflowFile`:
 * that comes with the app's own files, and until then the card does not point at a file that is not there.
 * No platform key is ever kept here: those stay in Settings → Services.
 */

/** what a card makes */
export type MediaKind = 'image' | 'video' | 'audio';
/** where a card can run: the one ComfyUI beside Studio, a mirror of it, or a cloud platform */
export type Platform = 'local-comfyui' | 'comfyui-mirror' | 'runninghub-cn' | 'runninghub-global';

/** The categories the catalog's tabs are grouped by (the left column of the AI page). */
export const AI_CATEGORIES = ['krea2', 'moss', 'ideogram', 'qwen2.1', 'image-upscale', 'video-upscale', 'apps', 'api-key'] as const;
export type AICategory = (typeof AI_CATEGORIES)[number];

export interface AIWorkflow {
  /** 'kook-krea2-real-fantasy' (built in) or 'custom:<sha8>' (imported) */
  id: string;
  name: string;
  media: MediaKind;
  /** one of AI_CATEGORIES */
  category: string;
  summary: string;
  /** ui: the ComfyUI "file → load" canvas form of the workflow; api: its API form */
  format?: 'ui' | 'api';
  /** what the workflow needs of the engine, e.g. `comfyui: '0.45+'` (the dependency check reads it) */
  requires?: { comfyui?: string };
  /** the parameters a new run starts from */
  defaults: Record<string, unknown>;
  platforms: Platform[];
  /** a card of its own for one model */
  featureApp?: boolean;
  /** the person imported it */
  custom?: boolean;
  /** built in: the workflow JSON's path in the app; imported: `.film/ai/workflows/<id>.json` in the project */
  workflowFile?: string;
  importedAt?: number;
  /** an imported one only: the workflow itself, cleaned, for the page to show (never a key) */
  json?: Record<string, unknown> | unknown[];
}

/** Every platform a ComfyUI workflow can be handed to: the local one, a mirror of it, or a cloud runner of the same JSON. */
const COMFYUI_PLATFORMS: Platform[] = ['local-comfyui', 'comfyui-mirror', 'runninghub-cn', 'runninghub-global'];

export const BUILTIN_WORKFLOWS: readonly AIWorkflow[] = [
  {
    id: 'kook-krea2-real-fantasy',
    name: 'Kook Krea2 真实幻想 · ComfyUI 画布版',
    media: 'image',
    category: 'krea2',
    summary: '写实与幻想之间的图片：Krea2 的 ComfyUI 工作流，提示词进去，一张图出来。',
    format: 'ui',
    requires: { comfyui: '0.45+' },
    /* the size, steps and cfg come from the workflow JSON when it ships with the app; what every run has is these */
    defaults: { prompt: '', seed: -1, batch: 1 },
    platforms: COMFYUI_PLATFORMS,
  },
  {
    id: 'moss_image_int8',
    name: 'MOSS-Image INT8（本机 ComfyUI）',
    media: 'image',
    category: 'moss',
    summary: '本机 ComfyUI 上的 MOSS-Image：接一张图是重画，接几张一起参考，比例和画质自己挑。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    /* what MOSS-Image takes (providers/local.mjs): its ratios and its qualities */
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
    /* what Ideogram 4.6 takes (providers/local.mjs): its ratios, three qualities, and the two switches it has of its own */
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
    /* what the local H3 engine takes (providers/local.mjs): ratios, seconds, sizes; its steps are 8 and not a knob */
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
    summary: '把一张图放大到两倍或四倍：RelayVSR 或 Kandinsky ImageSR 2.0 在本机 ComfyUI 上跑，源图和结果可以拖动对比。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { scale: 2, model: 'kandinsky_sr2_int8' },
    platforms: COMFYUI_PLATFORMS,
  },
  {
    id: 'video-upscale',
    name: '视频超分',
    media: 'video',
    category: 'video-upscale',
    summary: '把一段视频放大到两倍或四倍：RelayVSR 或 Kandinsky VSR 2.0 在本机 ComfyUI 上分段放大，前后可以同步播放对比。',
    format: 'api',
    requires: { comfyui: '0.46+' },
    defaults: { scale: 2, model: 'kandinsky_sr2_int8' },
    platforms: COMFYUI_PLATFORMS,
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
];

/** The cards of one media tab (image / video / audio), in the order they are listed. */
export function workflowsFor(media: MediaKind, all: readonly AIWorkflow[] = BUILTIN_WORKFLOWS): AIWorkflow[] {
  return all.filter((one) => one.media === media);
}

/** One card by its id, built in or imported. */
export function workflowById(id: string, all: readonly AIWorkflow[] = BUILTIN_WORKFLOWS): AIWorkflow | undefined {
  return all.find((one) => one.id === id);
}

/**
 * What the AI page remembers of a project in the browser (方案二 D-S5): only what the page was left like — which
 * tab, which card, how wide the input is beside the preview. Nothing here is a result or a task.
 *
 * **Whether the page is open is not one of these keys any more**: the AI page is a page of the workspace
 * (方案一 §〇 C01), so where a project was left is the workspace page's own business (`openfilm.workspacePage:<id>`),
 * the same key the Canvas and the other pages use.
 */
export function aiStorageKeys(projectId: string) {
  return {
    tab: `openfilm.ai.tab:${projectId}`,
    workflow: `openfilm.ai.workflow:${projectId}`,
    previewSplit: `openfilm.ai.previewSplit:${projectId}`,
  } as const;
}
