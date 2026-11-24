// @ts-check
/**
 * 一个项目的多机位组（`.film/multicam.json`）：机位、同步偏移与切点，跟着项目走、不写进 film.html
 * （SPEC §1：编辑器自己的状态放在 `.film/`）。
 *
 * 每组都是 `src/multicam.mjs` 的 Group：存之前先 `serializeGroup` → `deserializeGroup` 走一遍，
 * 读的时候也用同一套校验，所以坏数据永远进不来（版本、机位、切点顺序、angleId 都查）。
 *
 *   GET multicam               → { groups }
 *   PUT multicam { groups }    → { groups }：整份替换，原子写
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { TOOL_DIR } from './projects.mjs';
import { deserializeGroup, serializeGroup } from '../../src/multicam.mjs';

export const MULTICAM_FILE = `${TOOL_DIR}/multicam.json`;
/** 上限：防止误传巨大 JSON 把设置文件撑坏。 */
export const MAX_GROUPS = 32;
export const MAX_ANGLES = 16;
export const MAX_CUTS = 2000;

/** @typedef {import('../../src/multicam.mjs').Group} Group */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 收下一个组：先按模块的序列化格式写一遍，再读回来，等于把全部校验跑一次。
 * @param {unknown} raw
 * @returns {Group}
 */
export function keepGroup(raw) {
  if (!isRecord(raw)) throw new HttpError(400, 'a multicam group has to be an object');
  /** @type {string} */
  let text;
  try {
    text = serializeGroup(/** @type {any} */ (raw));
  } catch (e) {
    throw new HttpError(400, `a multicam group is not one: ${e instanceof Error ? e.message : String(e)}`);
  }
  const group = deserializeGroup(text);
  if (!group) throw new HttpError(400, 'a multicam group is not one (version, angles, cuts)');
  if (group.angles.length > MAX_ANGLES) throw new HttpError(400, `at most ${MAX_ANGLES} angles in a group`);
  if (group.cuts.length > MAX_CUTS) throw new HttpError(400, `at most ${MAX_CUTS} cuts in a group`);
  return group;
}

/**
 * 组的列表：不是数组、超过上限、组 id 重复都拒绝；单个坏组也整批拒绝（调用方一次写的是整份）。
 * @param {unknown} raw
 * @returns {Group[]}
 */
export function parseGroups(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, 'multicam: a list of groups');
  if (raw.length > MAX_GROUPS) throw new HttpError(400, `at most ${MAX_GROUPS} multicam groups`);
  /** @type {Group[]} */
  const out = [];
  const ids = new Set();
  for (const item of raw) {
    const group = keepGroup(item);
    if (ids.has(group.id)) throw new HttpError(400, `multicam group id repeated: ${group.id}`);
    ids.add(group.id);
    out.push(group);
  }
  return out;
}

/**
 * 项目里存着的组；文件缺失或坏掉都当没有（不阻塞打开工程）。
 * @param {string} root
 * @returns {Promise<Group[]>}
 */
export async function readMulticamGroups(root) {
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(await readFile(join(root, MULTICAM_FILE), 'utf8'));
  } catch {
    return [];
  }
  if (!isRecord(raw)) return [];
  try {
    return parseGroups(raw.groups);
  } catch {
    return [];
  }
}

/**
 * 整份写下；任何一处不对就 400，原文件不动。
 * @param {string} root
 * @param {unknown} groups
 * @returns {Promise<Group[]>}
 */
export async function writeMulticamGroups(root, groups) {
  const kept = parseGroups(groups);
  await mkdir(dirname(join(root, MULTICAM_FILE)), { recursive: true });
  await writeAtomic(join(root, MULTICAM_FILE), `${JSON.stringify({ groups: kept }, null, 2)}\n`);
  return kept;
}

/**
 * `multicam` of a project。True when it was this route.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} root @param {string} rest
 */
export async function multicamRoute(req, res, root, rest) {
  if (rest !== 'multicam') return false;
  if (req.method === 'GET') {
    json(res, 200, { groups: await readMulticamGroups(root) });
    return true;
  }
  if (req.method === 'PUT') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'which multicam groups? { groups }');
    json(res, 200, { groups: await writeMulticamGroups(root, body.groups) });
    return true;
  }
  return false;
}
