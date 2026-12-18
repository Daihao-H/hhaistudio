/**
 * 本机搜索（放大镜改成搜这台电脑）：用 Everything 的命令行 ES（`es.exe`，随包放在 `runtime/es`）问 Everything 的索引，
 * 只把这台电脑上的图片、音频、视频列出来——别的类型不显示。
 *
 * 为什么是 es.exe 而不是自己读索引，或调 Everything.exe：
 *   · Everything.exe 的命令行只能「把搜索设进它自己的窗口」，结果不回到标准输出（voidtools 的命令行手册里没有导出开关），
 *     拿不到一行行路径就画不出列表；
 *   · Everything 的 IPC 是窗口消息 + WM_COPYDATA，要用就得带一份原生模块或 FFI 依赖，包里已经有一堆原生件，不再加；
 *   · ES 是 voidtools 官方的命令行接口（https://www.voidtools.com/support/everything/command_line_interface/），
 *     只跟 Everything 说话，不碰索引文件；ES 与 Everything 同一份 MIT 许可（https://www.voidtools.com/License.txt）。
 *
 * 两条实测出来的硬事实（写死在这里，改之前先看注释）：
 *   1. 标准输出按控制台的代码页编码（本机 zh-CN 是 GBK），Node 按 utf8 读会得到乱码，
 *      所以结果走 `-export-txt <临时文件> -utf8-bom -no-header` 落成 UTF-8 文件再读；
 *   2. 搜索词必须「一个词一个参数」传（Node 的 spawn args 分开给）。整个 `"太极 ext:mp4"` 当一个参数会被当成
 *      一整个词，结果恒为 0 条——这是实测，不是猜的。
 *
 * 只做纯函数（可测）：找 es.exe 的候选路径、拼参数、读导出、判种类、算失败原因。跑进程与读盘在 main.mjs。
 */

/** Everything 只问这么多条：够翻，不够把整台机器拖进来。 */
export const SEARCH_LIMIT = 120;
/** 页面最多要这么多（再多也不给，防止一条命令把 IPC 堵住）。 */
export const SEARCH_LIMIT_MAX = 300;

/** 这台电脑上算「媒体」的扩展名（小写，不带点）。别的类型不进结果，页面也不列。 */
export const SEARCH_EXTENSIONS = Object.freeze({
  image: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg', 'tif', 'tiff', 'heic', 'heif', 'psd'],
  audio: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'wma', 'ape', 'weba'],
  video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'ogv', 'mpg', 'mpeg', 'm2ts', 'mts', '3gp', 'mxf'],
});

/** 三种媒体，按面板上 chip 的顺序。 */
export const SEARCH_KINDS = Object.freeze(['image', 'audio', 'video']);

/** 所有媒体的扩展名，拼 ext: 用。 */
export function mediaExtensions() {
  return SEARCH_KINDS.flatMap((kind) => SEARCH_EXTENSIONS[kind]);
}

/** Everything 的扩展名过滤：`ext:mp4;mov;…`（分号是「或」，Everything 自己的写法）。 */
export function extensionFilter() {
  return `ext:${mediaExtensions().join(';')}`;
}

/** 一个路径是什么：图片 / 音频 / 视频；不是这三种就是 null（结果里不出现）。 */
export function kindOfPath(path) {
  if (typeof path !== 'string') return null;
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  for (const kind of SEARCH_KINDS) if (SEARCH_EXTENSIONS[kind].includes(ext)) return kind;
  return null;
}

/** 文件名（路径的最后一段）。 */
export function nameOfPath(path) {
  const text = String(path ?? '');
  return text.slice(Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/')) + 1) || text;
}

/** 文件所在的文件夹（给人看的那段）；根目录时是盘符本身。 */
export function folderOfPath(path) {
  const text = String(path ?? '');
  const cut = text.lastIndexOf('\\') >= 0 ? text.lastIndexOf('\\') : text.lastIndexOf('/');
  return cut > 0 ? text.slice(0, cut) : '';
}

/**
 * 搜索词按空白切开，一个词一个参数（见文件头的第 2 条事实）。
 * 空词丢掉，最多 8 个（再多是误触），每个都不加引号（Everything 的引号是字面量，加了反而搜不到）。
 */
export function searchWords(text) {
  const words = String(text ?? '').split(/\s+/).map((one) => one.trim()).filter(Boolean);
  return words.slice(0, 8);
}

/** 收下来的条数上限：没给就默认，给了就夹在 1…SEARCH_LIMIT_MAX。 */
export function clampLimit(limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return SEARCH_LIMIT;
  return Math.min(Math.max(Math.round(n), 1), SEARCH_LIMIT_MAX);
}

/**
 * es.exe 的参数：只要文件（`-a-d`），只要三种媒体，按修改时间从新到旧，最多 limit 条，
 * 结果落进 `out` 这个 UTF-8（带 BOM）的临时文件，不带表头。
 */
export function esArgs({ text, limit, out }) {
  const words = searchWords(text);
  return [
    '-n', String(clampLimit(limit)),
    '-a-d',
    '-sort', 'date-modified-descending',
    ...words,
    extensionFilter(),
    '-export-txt', String(out),
    '-utf8-bom',
    '-no-header',
  ];
}

/**
 * 读 `-export-txt` 落下的那份文本：一行一个路径，去 BOM、去空行、去重；
 * 再按扩展名过一遍（Everything 的 ext: 已经滤过，这里是第二道，防止旧版 ES 把 `ext:` 当字面词）。
 * 只留媒体，别的类型一律不出现。
 */
export function parseExport(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const raw of lines) {
    const path = raw.trim();
    if (!path) continue;
    if (!kindOfPath(path)) continue;
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
}

/**
 * 找 es.exe 的地方，按顺序试：
 *   1. 随包的那份（`<resources>/runtime/es/es.exe`，release.mjs 把 runtime 整个放进 resources）；
 *   2. Everything 自己的安装目录（有的机器上装了 ES 或把它复制过去）；
 *   3. PATH。
 * 找不到就是 null：页面如实说「本机搜索需要 Everything」，不假装没结果。
 */
export function esPathCandidates({ resources = '', env = {} } = {}) {
  const list = [];
  if (resources) list.push(resources);
  const roots = [env['ProgramFiles'] || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env['LOCALAPPDATA'] ? `${env['LOCALAPPDATA']}\\Programs` : ''];
  for (const root of roots) if (root) list.push(`${root}\\Everything\\es.exe`);
  for (const dir of String(env['PATH'] ?? env['Path'] ?? '').split(';')) {
    const one = dir.trim();
    if (one) list.push(`${one.replace(/\\$/, '')}\\es.exe`);
  }
  return list;
}

/**
 * Everything（本体）自己的去处：只在「装了但没开」时用来把它拉起来。
 * 本机搜索不随包 Everything：ES 只是问话的那一端，真正建索引、常驻后台的是 Everything 本体，
 * 它要不要装、装哪一版（标准版有 IPC，Lite 版没有）、要不要装服务（要管理员）是用户自己的决定，
 * 一个剪辑软件不该替人往系统里再塞一个索引器。所以这里只找、不装。
 */
export function everythingPathCandidates({ env = {} } = {}) {
  const roots = [env['ProgramFiles'] || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env['LOCALAPPDATA'] ? `${env['LOCALAPPDATA']}\\Programs` : ''];
  const list = [];
  for (const root of roots) if (root) list.push(`${root}\\Everything\\Everything.exe`);
  for (const dir of String(env['PATH'] ?? env['Path'] ?? '').split(';')) {
    const one = dir.trim();
    if (one) list.push(`${one.replace(/\\$/, '')}\\Everything.exe`);
  }
  return list;
}

/** 没有 Everything 时打开的那一页（官方下载页；不自己托管安装包）。 */
export const EVERYTHING_DOWNLOAD = 'https://www.voidtools.com/downloads/';

/**
 * 一键下载用的安装包：voidtools 官方的「Installer 64-bit」（多语言、约 2 MB）。
 * 不用 Lite 版——Lite 没有 IPC，ES 连不上它（见 voidtools 的下载页与 ES 说明）。
 * 版本号会旧：旧版自己会提示更新，页面地址也留在 `EVERYTHING_DOWNLOAD` 兜底。
 */
export const EVERYTHING_SETUP_URL = 'https://www.voidtools.com/Everything-1.4.1.1032.x64-Setup.exe';
export const EVERYTHING_SETUP_NAME = 'Everything-x64-Setup.exe';

/**
 * 下载下来的东西是不是一个真的 exe（`MZ` 开头）。
 * 必须验：断网、被墙、被抓到代理登录页时，HTTP 也可能是 200，存下来的是 HTML；
 * 那种东西直接交给系统去跑，等于让一个网页决定跑什么。
 */
export function isExeBytes(bytes) {
  return bytes instanceof Uint8Array && bytes.length > 2 && bytes[0] === 0x4d && bytes[1] === 0x5a;
}

/**
 * 跑完 es 之后该说什么：`no-es`（没这程序）、`not-running`（Everything 没开）、`timeout`、`failed`。
 * 只看进程自己的话：ES 的退出码手册里没有「Everything 没开」这一条，凭它猜不准，所以读 stderr 的原话。
 */
export function searchFailureReason({ status, timedOut = false, stderr = '' } = {}) {
  if (timedOut) return 'timeout';
  if (Number(status) === 0) return '';
  const said = String(stderr ?? '').toLowerCase();
  if (said.includes('not running') || said.includes('failed to connect') || said.includes('ipc')) return 'not-running';
  return 'failed';
}

/** 一条结果：路径、名字、所在文件夹、种类、大小与修改时间（拿不到的大小与时间是 null）。 */
export function hitOf(path, stat = null) {
  return {
    path: String(path),
    name: nameOfPath(path),
    folder: folderOfPath(path),
    kind: kindOfPath(path),
    size: typeof stat?.size === 'number' ? stat.size : null,
    mtimeMs: typeof stat?.mtimeMs === 'number' ? Math.round(stat.mtimeMs) : null,
  };
}

/** 结果按种类分三堆（页面上的 chip 要数字）；不是媒体的不算。 */
export function countByKind(hits) {
  const out = { image: 0, audio: 0, video: 0 };
  for (const hit of hits ?? []) if (hit?.kind && out[hit.kind] != null) out[hit.kind] += 1;
  return out;
}
