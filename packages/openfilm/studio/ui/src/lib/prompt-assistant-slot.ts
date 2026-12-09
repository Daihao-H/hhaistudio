/**
 * 提示词助手「本地后端那一档」的状态机（设置 → 提示词助手，方案一 C25）。
 *
 * 这里只放纯函数与类型：**不 import React、不 import api.ts、不 import 任何带 `@/` 别名的东西**，
 * 所以 `node --test` 能直接跑它（见 prompt-assistant-slot.test.ts；服务端那一份测试也 import 它，
 * 钉住「页面存进去的那个字符串，服务端真的读得出来」）。
 *
 * ## 为什么要有这一层
 *
 * ComfyUI 核心没有 OpenAI 那样的模型清单，也没有 `/v1/chat/completions`（那是第三方扩展才有的），
 * 所以「ComfyUI (Qwen H3)」这一档必须由人自己说清楚**地址**与**模型名**才跑得起来。
 * 服务端本来就认这个形状（studio/server/ai/prompt.mjs 的 resolveSlot：那段 JSON 照着来），
 * 所以这里把它存成 JSON 字符串。
 *
 * 以前这一档有两个真缺陷，都在这里收口：
 *
 * 1. **两栏各存各的** —— 改地址那一栏时送出去的是「模型名那一栏**已经存着的**值」，不是输入框里正写着的字。
 *    于是先填地址再填模型名，两次提交各只有一半，而 `localSlotValue` 只在两栏都非空时才写 JSON ——
 *    结果每次都退回裸 id，**一个字都没存进去**，服务端照旧报 `no-local-address`，界面却还显示着刚填的字（静默失败）。
 *    现在两栏共用**一份草稿**（`ComfyDraft`），任何一栏提交都带着另一栏当前的内容。
 * 2. **存成 JSON 之后这一组就不显示了** —— 显示判据原来是 `config.optimize.startsWith('comfyui-qwen')`，
 *    而存进去的 JSON 以 `{"provider":"comfyui-qwen"` 开头，判据为 false：设置组消失、下拉里显示原始 JSON 串，
 *    人再也看不到也改不了这两栏。现在判据是 `isComfySlot`：**裸 id 与 JSON 两种形态都认**。
 *
 * 另外两条是为了不把「存不进去的东西」悄悄存进去：
 *  - prefs 的清洗只留 200 字以内的字符串（studio/server/prefs.mjs 的 `word`），超长的会被**截断**成半截 JSON ——
 *    服务端读不出来，又是一次静默失败。所以超长就不存，改由界面说为什么（`comfySlotProblem` → 'too-long'）。
 *  - 只填了一栏也照存（存成只有一栏的 JSON）：填的那一栏不会丢，服务端会照实说缺的是哪一样。
 */

/** 服务端 SERVICES 里 ComfyUI 那一档的键（studio/server/ai/prompt.mjs）。存进 prefs 的就是它。 */
export const COMFY_ID = 'comfyui-qwen';

/** prefs 里一个槽最多能放多少字（studio/server/prefs.mjs 的 `word(v, 200)`：超长的会被截断）。 */
export const SLOT_MAX = 200;

/** ComfyUI 那一档的两栏：地址与模型名。**两栏共用这一份草稿** —— 提交任何一栏都带着另一栏当前的内容。 */
export interface ComfyDraft {
  /** OpenAI 兼容的地址（如 http://127.0.0.1:8188/v1） */
  baseUrl: string;
  /** 模型名 */
  modelId: string;
}

/** 什么都没填的草稿。 */
export const EMPTY_COMFY: ComfyDraft = { baseUrl: '', modelId: '' };

/**
 * 存进 prefs 的那个槽里写的是哪个服务 —— **裸 id 与 JSON 两种形态都认**。
 * 读不出来（空串、坏 JSON、JSON 里没有 provider）就是 ''。
 */
export function slotProvider(raw: string): string {
  const text = (raw ?? '').trim();
  if (!text) return '';
  if (!text.startsWith('{')) return text;
  try {
    const parsed = JSON.parse(text) as { provider?: unknown } | null;
    return typeof parsed?.provider === 'string' ? parsed.provider.trim() : '';
  } catch {
    return '';
  }
}

/**
 * 这一档是不是 ComfyUI 那一档（两栏只在它选中时出现）。
 * 裸 id `comfyui-qwen` 与 `{"provider":"comfyui-qwen",…}` 都算 —— 存成 JSON 之后这一组**仍然要显示**。
 */
export function isComfySlot(raw: string): boolean {
  return slotProvider(raw) === COMFY_ID;
}

/** 槽里现在存着的地址与模型名（两种形态都读得出；读不出就是空）。 */
export function comfyDraftOf(raw: string): ComfyDraft {
  const text = (raw ?? '').trim();
  if (!text.startsWith('{')) return { ...EMPTY_COMFY };
  try {
    const parsed = JSON.parse(text) as { baseUrl?: unknown; modelId?: unknown } | null;
    return {
      baseUrl: typeof parsed?.baseUrl === 'string' ? parsed.baseUrl : '',
      modelId: typeof parsed?.modelId === 'string' ? parsed.modelId : '',
    };
  } catch {
    return { ...EMPTY_COMFY };
  }
}

/** 改一栏，另一栏照旧 —— 两栏共用一份草稿，所以任何一栏提交都带着另一栏当前的内容。 */
export function withComfyField(draft: ComfyDraft, field: keyof ComfyDraft, text: string): ComfyDraft {
  return { ...draft, [field]: text };
}

/**
 * 草稿 → 存进 prefs 的那个字符串。
 *  - 两栏都空：只选了后端还没填，存裸 id（服务端照实说缺地址与模型名）。
 *  - 只要有一栏填了：把填了的那一栏一起存成 JSON —— 填的东西不会因为「另一栏还没填」而丢掉。
 */
export function comfySlotValue(draft: ComfyDraft): string {
  const baseUrl = draft.baseUrl.trim();
  const modelId = draft.modelId.trim();
  if (!baseUrl && !modelId) return COMFY_ID;
  const out: Record<string, string> = { provider: COMFY_ID };
  if (baseUrl) out.baseUrl = baseUrl;
  if (modelId) out.modelId = modelId;
  return JSON.stringify(out);
}

/**
 * 这份草稿能不能存。返回 null 就是能存。
 * 'too-long'：整段超过 prefs 的 200 字上限 —— 存进去会被截断成半截 JSON，服务端读不出来，所以宁可不存、说清楚。
 */
export function comfySlotProblem(draft: ComfyDraft): 'too-long' | null {
  return comfySlotValue(draft).length > SLOT_MAX ? 'too-long' : null;
}

/** 两份草稿是不是同一份（没改过就不用再存一次）。 */
export function sameComfyDraft(a: ComfyDraft, b: ComfyDraft): boolean {
  return a.baseUrl.trim() === b.baseUrl.trim() && a.modelId.trim() === b.modelId.trim();
}
