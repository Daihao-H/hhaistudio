// @ts-check
/**
 * 工程级的图形模板与命名样式：把「一组图层 + 它们提供的参数」存成一份模板，把「几个图层共用的样子」存成一份
 * 命名样式（studio/ui/src/lib/graphics/templates.ts 与 layers.ts 是它们的模型）。
 *
 * **为什么存在**：一组图层（一张下三分之一、两个标题、一个小标）反复用，每次改同样的字、同样的颜色、同样的位置。
 * 存成模板，下次放下来改几个参数就行。同一份样子（品牌色、统一的描边）要给几个图层用时，存成命名样式：图层只记
 * 名字，样式本体在这里——改一处，穿它的图层都变。
 *
 * **存哪**：工程文件夹里的 `.film/graphic-templates.json`。`.film/` 是这个项目放「编辑器自己的状态」的既有惯例
 * （`.film/settings.json`、`.film/subtitles.json`、`.film/canvas.json`、`.film/voice-presets.json`），跟着工程走，
 * 拷工程、换电脑都带着它。**不做交换包**：模板与样式只在本工程里，不导出、不导入。
 *
 * **模板不被实例改**：实例是自己的东西（自己的一份图层、自己的参数值），改实例不动模板——模板只有人明确改了才变。
 *
 * **读回来的东西都当别人写的**：id 不像、名字太长、参数不认识、文件不是合法 JSON、items 不是数组——都当没有模板，
 * 一个坏文件不能把整个功能打挂。
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LocalError } from './local-errors.mjs';

/** 模板自己的文件：工程里的 `.film/graphic-templates.json`（模板与命名样式都在这一个文件里）。 */
export const TEMPLATE_FILE = '.film/graphic-templates.json';

/**
 * 文件里的版本号：往后形状变了，靠它认出来。读的时候不看它——每一条都单独验过（谁写的都当别人写的），
 * 所以别的版本写来的条目也进不来。
 */
export const TEMPLATE_VERSION = 1;

/**
 * 一条模板：稳定且唯一的 id、人起的名字、它提供的参数、它放下来的图层。
 * @typedef {{
 *   id: string, name: string,
 *   params: { param: string, type: string, layerId: string, label?: string, default?: string | number | boolean }[],
 *   slots?: { layerId: string, label?: string }[],
 *   scene: unknown,
 * }} GraphicTemplate
 */

/**
 * 一份命名样式：几个图层共用的样子——填充、若干描边、若干阴影、背景。
 * @typedef {{
 *   fill?: { color: string, opacity?: number },
 *   strokes: { width?: number, color?: string, style?: string, position?: string, enabled?: boolean }[],
 *   shadows: { x?: number, y?: number, blur?: number, color?: string, enabled?: boolean }[],
 *   background?: { color: string, opacity?: number },
 *   textMask?: boolean,
 * }} GraphicStyle
 */

/** id 的样子：短、稳定、能放进 URL（字母数字下划线短横线）。 */
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** 名字最长多少个字。 */
const NAME_MAX = 40;

/** 参数能是什么：与 studio/ui/src/lib/graphics/templates.ts 的 TEMPLATE_PARAM_TYPES 同一套。 */
export const PARAM_TYPES = ['text', 'color', 'size', 'position', 'boolean'];

/**
 * 模板的文件在工程里的哪个位置。
 * @param {string} root
 * @returns {string}
 */
export function templatesFile(root) {
  return join(root, '.film', 'graphic-templates.json');
}

/**
 * 一条模板，校验过、归一过。**不合的当没有**（读的时候）。
 * @param {unknown} item
 * @returns {GraphicTemplate | null}
 */
function usable(item) {
  if (!item || typeof item !== 'object') return null;
  const id = String(/** @type {any} */ (item).id ?? '').trim();
  const name = String(/** @type {any} */ (item).name ?? '').trim();
  if (!ID.test(id) || !name || name.length > NAME_MAX) return null;
  const scene = /** @type {any} */ (item).scene;
  if (!scene || typeof scene !== 'object' || !Array.isArray(scene.layers)) return null;
  const params = Array.isArray(/** @type {any} */ (item).params)
    ? /** @type {any[]} */ (/** @type {any} */ (item).params)
      .filter((p) => p && typeof p === 'object' && typeof p.param === 'string' && typeof p.layerId === 'string')
      .map((p) => ({
        param: String(p.param),
        type: PARAM_TYPES.includes(p.type) ? String(p.type) : 'text',
        layerId: String(p.layerId),
        ...(typeof p.label === 'string' ? { label: p.label } : {}),
        ...(typeof p.default === 'string' || typeof p.default === 'number' || typeof p.default === 'boolean' ? { default: p.default } : {}),
      }))
    : [];
  const slots = Array.isArray(/** @type {any} */ (item).slots)
    ? /** @type {any[]} */ (/** @type {any} */ (item).slots)
      .filter((s) => s && typeof s === 'object' && typeof s.layerId === 'string')
      .map((s) => ({ layerId: String(s.layerId), ...(typeof s.label === 'string' ? { label: s.label } : {}) }))
    : [];
  return { id, name, params, slots, scene };
}

/**
 * 一份命名样式，校验过、归一过。**不合的当没有**（读的时候）。
 * @param {unknown} value
 * @returns {GraphicStyle | null}
 */
function usableStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = /** @type {any} */ (value);
  const colour = (c) => (c && typeof c === 'object' && typeof c.color === 'string' && c.color
    ? { color: String(c.color), ...(typeof c.opacity === 'number' && Number.isFinite(c.opacity) ? { opacity: c.opacity } : {}) }
    : null);
  const strokes = Array.isArray(v.strokes)
    ? v.strokes.filter((s) => s && typeof s === 'object' && !Array.isArray(s)).map((s) => ({ ...s }))
    : [];
  const shadows = Array.isArray(v.shadows)
    ? v.shadows.filter((s) => s && typeof s === 'object' && !Array.isArray(s)).map((s) => ({ ...s }))
    : [];
  if (!strokes.length && !shadows.length && !colour(v.fill) && !colour(v.background) && v.textMask !== true) return null;
  const fill = colour(v.fill);
  const background = colour(v.background);
  return {
    ...(fill ? { fill } : {}),
    strokes,
    shadows,
    ...(background ? { background } : {}),
    ...(v.textMask === true ? { textMask: true } : {}),
  };
}

/**
 * 工程里的文件读出来：模板与命名样式。文件没有、文件坏了、里面写的不认识——都当没有。
 * @param {string} root
 * @returns {{ items: GraphicTemplate[], styles: Record<string, GraphicStyle> }}
 */
function readAll(root) {
  /** @type {unknown} */
  let raw;
  try { raw = JSON.parse(readFileSync(templatesFile(root), 'utf8')); } catch { return { items: [], styles: {} }; }
  const record = raw && typeof raw === 'object' ? /** @type {any} */ (raw) : {};
  const items = Array.isArray(record.items) ? record.items : [];
  const templates = [];
  for (const item of items) {
    const one = usable(item);
    if (one) templates.push(one);
  }
  /** @type {Record<string, GraphicStyle>} */
  const styles = {};
  if (record.styles && typeof record.styles === 'object' && !Array.isArray(record.styles)) {
    for (const [name, value] of Object.entries(/** @type {any} */ (record.styles))) {
      if (!ID.test(name)) continue;
      const one = usableStyle(value);
      if (one) styles[name] = one;
    }
  }
  return { items: templates, styles };
}

/**
 * 工程里的所有模板。没有文件、文件坏了、里面写的不认识——都当没有。
 * @param {string} root
 * @returns {GraphicTemplate[]}
 */
export function readTemplates(root) {
  return readAll(root).items;
}

/**
 * 工程里的所有命名样式：名字 → 样子。没有文件、文件坏了、里面写的不认识——都当没有。
 * @param {string} root
 * @returns {Record<string, GraphicStyle>}
 */
export function readStyles(root) {
  return readAll(root).styles;
}

/**
 * 写回去：整个文件换掉（先写在一处，再改名换上去，中途断电也不会留下半个文件）。
 *
 * **模板与样式在同一个文件里**：写模板时**样式那一段原样留着**（否则存一次模板就把工程里的命名样式抹了）。
 * @param {string} root @param {GraphicTemplate[]} items @param {Record<string, GraphicStyle>} styles
 */
function writeAll(root, items, styles) {
  const at = templatesFile(root);
  mkdirSync(dirname(at), { recursive: true });
  const tmp = `${at}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: TEMPLATE_VERSION, items, styles }, null, 2)}\n`, 'utf8');
    renameSync(tmp, at);
  } catch (e) {
    /* 换名没成：临时的那个文件也不该留下 */
    try { rmSync(tmp, { force: true }); } catch { /* 换名都失败了，删也可能失败 */ }
    throw e;
  }
}

/**
 * 一个还没用过的 id：短、能放进 URL。
 * @param {readonly GraphicTemplate[]} items
 * @returns {string}
 */
function freshId(items) {
  const taken = new Set(items.map((one) => one.id));
  const stamp = Date.now().toString(36);
  let id = `gt-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
  let n = 2;
  while (taken.has(id)) {
    id = `gt-${stamp}-${n}`;
    n += 1;
  }
  return id;
}

/**
 * 存一条模板。给了 id 就是改那一条，不给就是新的一条。
 *
 * 名字、参数都先验过：不合的当场说清楚要做什么（`bad-request`），不留半条坏数据进去。
 * @param {string} root
 * @param {{ id?: string, name: string, params?: GraphicTemplate['params'], slots?: GraphicTemplate['slots'], scene: unknown }} template
 * @returns {GraphicTemplate}
 */
export function saveTemplate(root, template) {
  const name = String(template?.name ?? '').trim();
  if (!name || name.length > NAME_MAX) {
    throw new LocalError('bad-request', '模板需要一个名字。', `名字最长 ${NAME_MAX} 个字。`);
  }
  const all = readAll(root);
  const id = template.id && ID.test(String(template.id).trim()) ? String(template.id).trim() : freshId(all.items);
  const one = usable({ id, name, params: template.params ?? [], slots: template.slots ?? [], scene: template.scene });
  if (!one) throw new LocalError('bad-request', '这个模板放不下去。', '模板要有名字和一组图层。');
  const rest = all.items.filter((other) => other.id !== id);
  writeAll(root, [...rest, one], all.styles);
  return one;
}

/**
 * 拿掉一条模板。**拿掉的是模板文件里的一条**：整个文件换掉一次（写回去的也是整个文件）。
 *
 * 撤销是编辑器那一步的事：编辑器把改动前的文件写回去，这里的函数只管拿掉。
 * @param {string} root @param {string} id
 * @returns {boolean} whether there was one to take away
 */
export function removeTemplate(root, id) {
  const all = readAll(root);
  const rest = all.items.filter((one) => one.id !== id);
  if (rest.length === all.items.length) return false;
  writeAll(root, rest, all.styles);
  return true;
}

/**
 * 存一份命名样式：名字 → 样子。给了名字就是改那一份，不给就是新的一份。
 *
 * 名字不合（太短、太长、带着不该有的符号）当场说清楚；样子不合（没有填充、没有描边、没有阴影）也当场说清楚。
 * @param {string} root
 * @param {string} name
 * @param {unknown} style
 * @returns {GraphicStyle}
 */
export function saveStyle(root, name, style) {
  const key = String(name ?? '').trim();
  if (!ID.test(key)) {
    throw new LocalError('bad-request', '样式需要一个名字。', '名字用字母、数字、下划线或短横线，最长 40 个字。');
  }
  const one = usableStyle(style);
  if (!one) {
    throw new LocalError('bad-request', '这个样式放不下去。', '样式要有填充、描边或阴影。');
  }
  const all = readAll(root);
  writeAll(root, all.items, { ...all.styles, [key]: one });
  return one;
}

/**
 * 拿掉一份命名样式。拿掉的是文件里的一份（整个文件换掉一次）。
 * @param {string} root @param {string} name
 * @returns {boolean} whether there was one to take away
 */
export function removeStyle(root, name) {
  const all = readAll(root);
  const key = String(name ?? '').trim();
  if (!(key in all.styles)) return false;
  const styles = { ...all.styles };
  delete styles[key];
  writeAll(root, all.items, styles);
  return true;
}
