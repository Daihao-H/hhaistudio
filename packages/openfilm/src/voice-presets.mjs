// @ts-check
/**
 * 工程级的声音转化预设：把「一种做法 + 它的参数」存成一条配方（src/voice-transform.mjs 是做法本身）。
 *
 * **为什么存在**：五档位每次都要重新填一遍参数（移几个半音、目标响度多少、降噪多狠）。常用的一套参数存下来，
 * 下次点一下就是它。
 *
 * **存哪**：工程文件夹里的 `.film/voice-presets.json`。`.film/` 是这个项目放「编辑器自己的状态」的既有惯例
 * （`.film/settings.json`、`.film/subtitles.json`、`.film/canvas.json`），跟着工程走，拷工程、换电脑都带着它。
 *
 * **一条预设是什么**：做法（ability）加上这一档要的参数（params）。台词是内容，不是配方——所以换音色这一档
 * 只存音色与语气，台词永远不进来。
 *
 * **读回来的东西都当别人写的**：能力名不在五档里、参数超范围、文件不是合法 JSON、items 不是数组——都当没有预设，
 * 一个坏文件不能把整个功能打挂。
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LocalError } from './local-errors.mjs';
import { ABILITIES, DEFAULT_TARGET_DB, DENOISE_LEVELS, readAsk } from './voice-transform.mjs';

/** 预设自己的文件：工程里的 `.film/voice-presets.json`。 */
export const PRESET_FILE = '.film/voice-presets.json';

/**
 * 文件里的版本号：往后形状变了，靠它认出来。读的时候不看它——每一条都单独验过（谁写的都当别人写的），
 * 所以别的版本写来的条目也进不来。
 */
export const PRESET_VERSION = 1;

/**
 * 一条预设：稳定且唯一的 id、人起的名字、五档之一的做法、这一档要的参数。
 * @typedef {{
 *   id: string, name: string,
 *   ability: 'isolate' | 'pitch' | 'loudness' | 'denoise' | 'voice',
 *   params: Record<string, unknown>,
 * }} VoicePreset
 */

/** id 的样子：短、稳定、能放进 URL（字母数字下划线短横线）。 */
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** 名字最长多少个字。 */
const NAME_MAX = 40;

/**
 * 预设的文件在工程里的哪个位置。
 * @param {string} root
 * @returns {string}
 */
export function presetsFile(root) {
  return join(root, '.film', 'voice-presets.json');
}

/**
 * 这一档的配方参数，校验过、归一过。
 *
 * **口径只有一套**：参数的范围、默认值都问 src/voice-transform.mjs 的 `readAsk`（那是面板用的同一套），
 * 这里不写第二套校验。换音色这一档 `readAsk` 认的是「文字 + 目标音色」，而预设不存台词，所以给它一段占位的文字
 * 走一遍，音色、描述与语气该怎么写还是由 `readAsk` 说了算。
 * @param {unknown} ability
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function presetParams(ability, raw) {
  const what = String(ability ?? '');
  if (!ABILITIES.includes(/** @type {any} */ (what))) {
    throw new LocalError('bad-request', '没有这个声音转化方式。', `可选：${ABILITIES.join('、')}。`);
  }
  const given = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  if (what === 'pitch') {
    return { semitones: readAsk({ ability: 'pitch', semitones: given.semitones }).semitones ?? 0 };
  }
  if (what === 'loudness') {
    return { targetDb: readAsk({ ability: 'loudness', targetDb: given.targetDb }).targetDb ?? DEFAULT_TARGET_DB };
  }
  if (what === 'denoise') {
    return { denoiseDb: readAsk({ ability: 'denoise', denoiseDb: given.denoiseDb }).denoiseDb ?? DENOISE_LEVELS[1] };
  }
  if (what === 'voice') {
    /* 目标音色有三种，一个预设存一种：一个样本（voiceId）、一句描述（instruction）、一个 Breeze 预设（presetId）。
       台词不是配方，所以这里只给 readAsk 一段占位的文字过它那一关（台词该怎么写还是 readAsk 说了算）。 */
    const voiceId = String(given.voiceId ?? '').trim();
    const instruction = String(given.instruction ?? '').trim();
    const presetId = String(given.presetId ?? '').trim();
    const emotion = typeof given.emotion === 'string' ? given.emotion.trim() : '';
    if (!voiceId && !instruction && !presetId) {
      throw new LocalError(
        'bad-request',
        '这个预设没有选音色。',
        '给它选一个音色（本机音色库里的一个），或写一句音色描述，或选一个 Breeze 预设，再存一次。',
      );
    }
    const asked = readAsk({
      ability: 'voice',
      text: 'preset',
      ...(voiceId ? { voiceSample: voiceId } : {}),
      ...(instruction ? { instruction } : {}),
      ...(presetId ? { presetId } : {}),
      ...(emotion ? { emotion } : {}),
    });
    return {
      ...(voiceId ? { voiceId } : {}),
      ...(asked.instruction ? { instruction: asked.instruction } : {}),
      ...(asked.presetId ? { presetId: asked.presetId } : {}),
      ...(asked.emotion ? { emotion: asked.emotion } : {}),
    };
  }
  /* 分离人声没有参数：这一档只有做法 */
  return {};
}

/**
 * 读回来的预设：能用的那些。坏的那几条当没有（一个坏条目不该让人丢光别的预设）。
 * @param {unknown} item
 * @returns {VoicePreset | null}
 */
function usable(item) {
  if (!item || typeof item !== 'object') return null;
  const id = String(/** @type {any} */ (item).id ?? '').trim();
  const name = String(/** @type {any} */ (item).name ?? '').trim();
  if (!ID.test(id) || !name || name.length > NAME_MAX) return null;
  try {
    const ability = String(/** @type {any} */ (item).ability ?? '');
    return { id, name, ability: /** @type {any} */ (ability), params: presetParams(ability, /** @type {any} */ (item).params) };
  } catch {
    return null;
  }
}

/**
 * 工程里的所有预设。没有文件、文件坏了、里面写的不认识——都当没有。
 * @param {string} root
 * @returns {VoicePreset[]}
 */
export function readPresets(root) {
  /** @type {unknown} */
  let raw;
  try { raw = JSON.parse(readFileSync(presetsFile(root), 'utf8')); } catch { return []; }
  const items = raw && typeof raw === 'object' && Array.isArray(/** @type {any} */ (raw).items)
    ? /** @type {any[]} */ (/** @type {any} */ (raw).items)
    : [];
  const out = [];
  for (const item of items) {
    const one = usable(item);
    if (one) out.push(one);
  }
  return out;
}

/**
 * 写回去：整个文件换掉（先写在一处，再改名换上去，中途断电也不会留下半个文件）。
 * @param {string} root @param {VoicePreset[]} items
 */
function writePresets(root, items) {
  const at = presetsFile(root);
  mkdirSync(dirname(at), { recursive: true });
  const tmp = `${at}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: PRESET_VERSION, items }, null, 2)}\n`, 'utf8');
    renameSync(tmp, at);
  } catch (e) {
    /* 换名没成：临时的那个文件也不该留下 */
    try { rmSync(tmp, { force: true }); } catch { /* 换名都失败了，删也可能失败 */ }
    throw e;
  }
}

/**
 * 一个还没用过的 id：短、能放进 URL。
 * @param {readonly VoicePreset[]} items
 * @returns {string}
 */
function freshId(items) {
  const taken = new Set(items.map((one) => one.id));
  const stamp = Date.now().toString(36);
  let id = `vp-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
  let n = 2;
  while (taken.has(id)) {
    id = `vp-${stamp}-${n}`;
    n += 1;
  }
  return id;
}

/**
 * 存一条预设。给了 id 就是改那一条，不给就是新的一条。
 *
 * 名字、能力、参数都先验过：不合的当场说清楚要做什么（`bad-request`），不留半条坏数据进去。
 * @param {string} root
 * @param {{ id?: unknown, name?: unknown, ability?: unknown, params?: unknown }} preset
 * @returns {VoicePreset} 存好之后的那一条
 */
export function savePreset(root, preset) {
  const name = String(preset?.name ?? '').trim();
  if (!name) {
    throw new LocalError('bad-request', '这个预设还没有名字。', '给它起个名字（40 个字以内），再存一次。');
  }
  if (name.length > NAME_MAX) {
    throw new LocalError('bad-request', '这个预设的名字太长了。', '把名字缩到 40 个字以内，再存一次。');
  }
  const ability = String(preset?.ability ?? '');
  const params = presetParams(ability, preset?.params);
  const items = readPresets(root);
  const given = String(preset?.id ?? '').trim();
  const id = ID.test(given) ? given : freshId(items);
  const one = { id, name, ability: /** @type {any} */ (ability), params };
  const at = items.findIndex((item) => item.id === id);
  if (at >= 0) items[at] = one;
  else items.push(one);
  writePresets(root, items);
  return one;
}

/**
 * 删掉一条预设。已经没有这条了就是没有。
 * @param {string} root @param {unknown} id
 * @returns {boolean} 删掉了没有
 */
export function removePreset(root, id) {
  const key = String(id ?? '').trim();
  if (!key) return false;
  const items = readPresets(root);
  const next = items.filter((one) => one.id !== key);
  if (next.length === items.length) return false;
  writePresets(root, next);
  return true;
}
