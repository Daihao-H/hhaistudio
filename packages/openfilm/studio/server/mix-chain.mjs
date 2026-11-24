// @ts-check
/**
 * 一个项目的混音链（`.film/mix.json`）：轨道 → 总线 → master 的推子、声像、EQ、动态、发送与自动化。
 * 跟着项目走、不写进 film.html（SPEC §1：编辑器自己的状态放在 `.film/`）。
 *
 * 数据形状与校验都来自 `src/audio-mix.mjs` 的 `normalizeChain`：非法值回落到默认并逐条报告（`problems`），
 * 所以手改过的旧项目仍能打开、界面可以把问题列出来。只有结构性的坏数据（不是对象、id 重复、发送指向不存在
 * 的总线）才以 400 拒绝——那种链写回去只会让下一次读更乱。
 *
 *   GET mix            → { chain, problems }
 *   PUT mix { chain }  → { chain, problems }：整份替换，原子写
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { TOOL_DIR } from './projects.mjs';
import { createMixChain, normalizeChain } from '../../src/audio-mix.mjs';

export const MIX_FILE = `${TOOL_DIR}/mix.json`;

/** @typedef {import('../../src/audio-mix.mjs').MixChain} MixChain */
/** @typedef {import('../../src/audio-mix.mjs').Problem} Problem */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 收下一条链：结构性错误 400；其余交给 `normalizeChain` 回落并报告。
 * @param {unknown} raw
 * @returns {{ chain: MixChain, problems: Problem[] }}
 */
export function parseMixChain(raw) {
  const body = isRecord(raw) && 'chain' in raw ? raw.chain : raw;
  if (!isRecord(body)) throw new HttpError(400, 'mix: a chain object { tracks, buses, master }');

  const lists = /** @type {const} */ (['tracks', 'buses']);
  for (const key of lists) {
    const list = body[key];
    if (list !== undefined && list !== null && !Array.isArray(list)) throw new HttpError(400, `mix: ${key} has to be an array`);
  }

  /** @type {Set<string>} */
  const ids = new Set();
  for (const key of lists) {
    const list = Array.isArray(body[key]) ? body[key] : [];
    for (const [i, item] of list.entries()) {
      if (!isRecord(item)) throw new HttpError(400, `mix: ${key}[${i}] has to be an object`);
      if (typeof item.id !== 'string' || !item.id) throw new HttpError(400, `mix: ${key}[${i}].id has to be a name`);
      if (ids.has(item.id)) throw new HttpError(400, `mix: channel id repeated: ${item.id}`);
      ids.add(item.id);
    }
  }

  /** @type {Set<string>} */
  const buses = new Set((Array.isArray(body.buses) ? body.buses : []).map((bus) => bus.id));
  for (const key of lists) {
    const list = Array.isArray(body[key]) ? body[key] : [];
    for (const [i, item] of list.entries()) {
      const sends = Array.isArray(item.sends) ? item.sends : [];
      for (const [j, send] of sends.entries()) {
        if (!isRecord(send)) continue;
        if (typeof send.busId === 'string' && !buses.has(send.busId)) {
          throw new HttpError(400, `mix: ${key}[${i}].sends[${j}] sends to a bus that is not there: ${send.busId}`);
        }
      }
    }
  }

  return normalizeChain(body);
}

/**
 * 项目里存着的链与问题；文件缺失或坏掉都当空链（不阻塞打开工程）。
 * @param {string} root
 * @returns {Promise<{ chain: MixChain, problems: Problem[] }>}
 */
export async function readMixChainReport(root) {
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(await readFile(join(root, MIX_FILE), 'utf8'));
  } catch {
    return { chain: createMixChain(), problems: [] };
  }
  try {
    return parseMixChain(raw);
  } catch (e) {
    /* 已经写坏的文件：不因它打不开工程，空链 + 一条问题 */
    return { chain: createMixChain(), problems: [{ path: 'chain', text: e instanceof Error ? e.message : String(e) }] };
  }
}

/**
 * 只有链本身，给导出用。
 * @param {string} root
 * @returns {Promise<MixChain>}
 */
export async function readMixChain(root) {
  return (await readMixChainReport(root)).chain;
}

/**
 * 整份写下；任何结构错误就 400，原文件不动。
 * @param {string} root
 * @param {unknown} raw
 * @returns {Promise<{ chain: MixChain, problems: Problem[] }>}
 */
export async function writeMixChain(root, raw) {
  const kept = parseMixChain(raw);
  await mkdir(dirname(join(root, MIX_FILE)), { recursive: true });
  await writeAtomic(join(root, MIX_FILE), `${JSON.stringify(kept.chain, null, 2)}\n`);
  return kept;
}

/**
 * `mix` of a project. True when it was this route.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} root @param {string} rest
 */
export async function mixChainRoute(req, res, root, rest) {
  if (rest !== 'mix') return false;
  if (req.method === 'GET') {
    json(res, 200, await readMixChainReport(root));
    return true;
  }
  if (req.method === 'PUT') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'which mix chain? { chain }');
    json(res, 200, await writeMixChain(root, body.chain));
    return true;
  }
  throw new HttpError(405, 'GET or PUT a mix chain');
}
