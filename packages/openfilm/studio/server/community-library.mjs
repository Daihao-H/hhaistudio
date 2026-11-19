// @ts-check
/**
 * 社区素材库：已关闭。
 *
 * 随包 `library/catalogs/` 是官方目录（effects/filters/...），只有素材条目，没有社区条目要求的作者、revision 和
 * 内容寻址文件清单，撑不起社区素材的校验与下载。这里不再读取远端目录、不再下载 blobs；官方目录照常由
 * library.mjs 的 catalogFiles() 读取。保留这些导出，是为了让库页面与旧缓存仍按「社区素材不可用」处理。
 */

/** 关闭原因：给用户看的中文说明，也是日志里唯一会出现的社区库说明。 */
export const COMMUNITY_OFF_REASON = '社区素材库已关闭：随包目录只有官方素材，不再连接上游下载社区素材。';

/** @typedef {{ sha256: string, bytes: number }} Blob */
/** @typedef {{ group: string, id: string, cat: string, kind: 'sound' | 'page', name: Record<string,string>, durationMs: number, tags: string[], about: string, by: string, src?: string, place?: 'cut' }} Item */
/** @typedef {{ items: Item[], groups: Record<string, { id: string, name: Record<string,string> }[]>, files: Map<string, Blob>, bundles: Map<string,string[]> }} Catalog */

/** 永远为空的社区目录：不向上游拉，也不把旧缓存里的条目重新露出来。 */
const empty = () => /** @type {Catalog} */ ({ items: [], groups: {}, files: new Map(), bundles: new Map() });
export const communityCatalog = () => empty();
export const isCommunity = (/** @type {string} */ rel) => rel.startsWith('community/');

/** 首次询问时说明一次为什么没有社区素材。 */
let said = false;
export function refreshCommunity() {
  if (!said) {
    said = true;
    if (process.env.OPENFILM_STUDIO_WORKER === '1') console.log(`[library] ${COMMUNITY_OFF_REASON}`);
  }
  return Promise.resolve();
}

/** 社区素材一律不可用：旧缓存不能再被当作完整素材使用。 */
export function communityReady(/** @type {string} */ _root, /** @type {string} */ _rel) {
  return false;
}

/** 社区素材一律不下载（不发任何请求）。 */
export async function fetchCommunity(/** @type {string} */ _root, /** @type {string} */ _rel) {
  return null;
}
