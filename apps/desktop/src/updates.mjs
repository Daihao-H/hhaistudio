/**
 * updates.mjs — 自动更新与「检查更新」（HHAIStudio 自己的更新通道）。
 *
 * 为什么自己写、不挂 electron-updater：这个仓库刻意没有 publish 配置、没有 latest… 的生成链路（release.mjs 明确
 * `publish: 'never'`，`--feed` 传入即报错）。挂 electron-updater 要先改打包链路、把依赖塞进 stage，还要让它的
 * feed 与我们「一份安装包放哪都行」的分发方式对齐；而它真正要的只有三件事：读版本、下载、跑安装包。这里把这三件
 * 写成一份可测的模块，feed 只是一个放 `latest.yml`（或 `update.json`）的地址。
 *
 * feed 从哪来（按优先级）：
 *   1. 环境变量 `HHAI_UPDATE_FEED`（临时试新源）；
 *   2. `%APPDATA%\HHAIStudio\update.json` 里的 `{ "feed": "https://…/hhai/" }`；
 *   3. 都没有 → 项目自己的发布源（`DEFAULT_UPDATE_FEEDS`：GitHub Releases 的最新一版，加两个国内加速镜像，
 *      按顺序试，谁先答用谁）。要彻底关掉自动更新，就在 update.json 写 `{ "feed": null, "autoCheck": false }`。
 *
 * 一份安装包只认一个版本号，所以镜像不是「另一条发布线」：同一份 `latest.yml`、同一个 sha512，只是换条路下载。
 *
 * feed 里放什么（二选一，都认）：
 *   a. electron-builder 的 `latest.yml`（version / files[].url / sha512 / size / path）；
 *   b. 手写的 `update.json`（`{ version, url, size, sha512 }`，url 可相对 feed）。
 *
 * 状态口径与 Studio 的 `HostUpdateState`（lib/host.ts）一一对应：
 *   off · idle · checking · current · available · downloading(progress) · staging · ready · installing · error
 * `channel` 固定 `stable`（本版没有 beta 通道；菜单里的「Beta 版更新」不提供）。
 *
 * 本文件不 import electron：fetch / spawn / 路径都由调用方给，测试用假的（updates.test.mjs）。
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const UPDATE_FEED_ENV = 'HHAI_UPDATE_FEED';
export const UPDATE_CONFIG_FILE = 'update.json';
/** 检查更新的超时：连不上就报 offline，不能一直「检查中」。 */
export const CHECK_TIMEOUT_MS = 8000;

/**
 * 国内直连源（主源）：腾讯云 COS 上海存储桶，`latest.yml` 和安装包都放在桶根。
 * 2026-12-23 实测：本机匿名下载 910 MB 用时 52 s（约 17 MB/s），Range 与 HEAD 都正常，
 * 没有 GitHub 那种「能连上但资源 CDN 被墙」的问题，所以排在第一位。
 */
export const COS_RELEASE_FEED = 'https://hhaistudio-dl-1256933608.cos.ap-shanghai.myqcloud.com/';
/**
 * 项目自己的发布源：GitHub Releases 的 `latest/download/` 永远指向最新一版，`latest.yml` 和安装包都挂在那里。
 * 国内直连 github.com 常常很慢甚至超时，所以后面跟一个可用的加速镜像——同一份文件换条路走，完整性仍由 sha512 兜底。
 * （2026-12-18 实测：gh-proxy.com 可用；ghfast.top、ghp.ci 域名解析不到，ghproxy.net、moeyy 超时，所以没列进来。）
 * COS 排在前面：它答不上话时照样回落到 GitHub / 镜像，任何一条路能下就行。
 */
export const GITHUB_RELEASE_FEED = 'https://github.com/Daihao-H/hhaistudio/releases/latest/download/';
export const DEFAULT_UPDATE_FEEDS = [
  COS_RELEASE_FEED,
  GITHUB_RELEASE_FEED,
  `https://gh-proxy.com/${GITHUB_RELEASE_FEED}`,
];

/** `1.2.3` / `v1.2.3` / `1.2.3-beta.1` → `[1,2,3]`；读不成 null。 */
export function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** 三段版本号比较：a 比 b 新是 1，一样 0，旧 -1；读不成的一律算旧（0.0.0）。 */
export function compareVersions(a, b) {
  const left = parseVersion(a) ?? [0, 0, 0];
  const right = parseVersion(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

/** feed 结尾补一个 `/`，拼 `latest.yml` 与安装包都用它。 */
export function feedRoot(feed) {
  const text = String(feed ?? '').trim();
  if (!text) return null;
  return text.endsWith('/') ? text : `${text}/`;
}

/**
 * 一个 feed 值可能写了多个（逗号/分号/空白分隔），也可能写成数组：谁都认，顺序即优先级。
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseFeedList(value) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  /** @type {string[]} */
  const feeds = [];
  for (const part of parts) {
    const root = feedRoot(part);
    if (root && !feeds.includes(root)) feeds.push(root);
  }
  return feeds;
}

/**
 * 读 feed：环境变量优先，其次 userData 里的 update.json，都没有就用项目默认源。
 * `feeds` 为空数组 = 这个安装没有更新源（配置里明确 `"feed": null` 或 `"autoCheck": false`）。
 * @param {{ userData: string, env?: Record<string, string | undefined>, defaults?: string[] }} how
 * @returns {{ feeds: string[], feed: string | null, from: 'env' | 'file' | 'default' | null, configPath: string }}
 */
export function readUpdateFeed({ userData, env = {}, defaults = DEFAULT_UPDATE_FEEDS }) {
  const configPath = join(userData, UPDATE_CONFIG_FILE);
  const fromEnv = parseFeedList(env[UPDATE_FEED_ENV]);
  if (fromEnv.length) return { feeds: fromEnv, feed: fromEnv[0], from: 'env', configPath };
  /** @type {{ feed?: unknown, autoCheck?: unknown }} */
  let said = {};
  try { said = JSON.parse(readFileSync(configPath, 'utf8')) ?? {}; } catch { /* 没有配置文件就往下走 */ }
  const fromFile = parseFeedList(said?.feed);
  if (fromFile.length) return { feeds: fromFile, feed: fromFile[0], from: 'file', configPath };
  /* 文件里明确关了自动更新：尊重它，不偷偷回落到默认源 */
  const closed = Object.prototype.hasOwnProperty.call(said, 'feed') && said.feed === null;
  if (closed || said?.autoCheck === false) return { feeds: [], feed: null, from: 'file', configPath };
  const byDefault = parseFeedList(defaults);
  if (byDefault.length) return { feeds: byDefault, feed: byDefault[0], from: 'default', configPath };
  return { feeds: [], feed: null, from: null, configPath };
}

/**
 * `latest.yml` 的一小块解析（只认 electron-builder 写的那几个字段，不引 YAML 库）：
 * version、path、sha512、files 列表里的 url/sha512/size。缺版本或缺文件 → null。
 * @param {string} text
 * @returns {{ version: string, file: string, url: string, size: number | null, sha512: string | null } | null}
 */
export function readLatestYml(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  let version = '';
  let path = '';
  let sha512 = '';
  let size = null;
  /** @type {{ url: string, sha512: string, size: number | null } | null} */
  let first = null;
  let inFiles = false;
  let current = null;
  const flush = () => {
    if (!current) return;
    if (!first) first = { ...current };
    current = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^files:\s*$/.test(line)) { inFiles = true; continue; }
    if (/^\S/.test(line)) { flush(); inFiles = false; }
    const field = /^\s*(-\s*)?([a-zA-Z0-9_]+):\s*(.*)$/.exec(line);
    if (!field) continue;
    const [, dash, key, valueRaw] = field;
    const value = valueRaw.replace(/^['"]|['"]$/g, '').trim();
    if (key === 'version' && !inFiles) { version = value; continue; }
    if (key === 'path' && !inFiles) { path = value; continue; }
    if (key === 'sha512' && !inFiles) { sha512 = value; continue; }
    if (key === 'size' && !inFiles) { size = Number(value) || null; continue; }
    if (!inFiles) continue;
    if (dash) {
      flush();
      current = { url: '', sha512: '', size: null };
    }
    if (!current) continue;
    if (key === 'url') current.url = value;
    else if (key === 'sha512') current.sha512 = value;
    else if (key === 'size') current.size = Number(value) || null;
  }
  flush();
  /* 安装包地址：`files[].url` 写成绝对地址（七牛/腾讯云这类对象存储）时优先用它，
     文件名仍然取 `path`，没有 path 就取 URL 的最后一段——URL 不能当本地文件名。 */
  const fromFiles = String(first?.url ?? '');
  const absolute = /^https?:/i.test(fromFiles) ? fromFiles : '';
  const file = path || (absolute ? (absolute.split('/').pop() ?? '') : fromFiles);
  if (!parseVersion(version) || !file) return null;
  return {
    version,
    file,
    url: absolute || file,
    size: size ?? first?.size ?? null,
    sha512: sha512 || first?.sha512 || null,
  };
}

/**
 * 手写的 `update.json`：`{ version, url, size?, sha512? }`。url 可相对（拼 feed）。
 * @param {unknown} json
 * @param {string} feed
 */
export function readUpdateJson(json, feed) {
  const said = json && typeof json === 'object' ? /** @type {Record<string, any>} */ (json) : null;
  if (!said || !parseVersion(said.version) || typeof said.url !== 'string' || !said.url.trim()) return null;
  const url = /^https?:/i.test(said.url) ? said.url : `${feedRoot(feed)}${said.url.replace(/^\.?\//, '')}`;
  return {
    version: String(said.version).trim(),
    file: url.split('/').pop() ?? '',
    url,
    size: Number(said.size) > 0 ? Number(said.size) : null,
    sha512: typeof said.sha512 === 'string' && said.sha512.trim() ? said.sha512.trim() : null,
  };
}

/** 安装包地址：`latest.yml` 的 file 是相对 feed 的；手写 json 的 url 可能已经是绝对地址。 */
export function downloadUrlOf(feed, latest) {
  const root = feedRoot(feed);
  if (!root) return null;
  if (/^https?:/i.test(latest.url)) return latest.url;
  return `${root}${latest.url.replace(/^\.?\//, '')}`;
}

/** sha512 可能是 base64（electron-builder 写的）或 hex；两种都比。 */
export function sha512Of(bytes) {
  return createHash('sha512').update(bytes).digest('base64');
}

export function sha512Matches(expected, actualBase64) {
  const want = String(expected ?? '').trim();
  if (!want) return true;
  if (want === actualBase64) return true;
  /* 十六进制写法：把 base64 换回 hex 再比 */
  const hex = Buffer.from(actualBase64, 'base64').toString('hex');
  return want.toLowerCase() === hex.toLowerCase();
}

/** 下载进度的百分比（0–100），总量不知道时按 0（界面显示「下载中」而不报假进度）。 */
export function progressOf(received, total) {
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((received / total) * 1000) / 10));
}

/**
 * 更新控制器。不碰 Electron：`fetchImpl`、`spawnInstaller`、`dir`、`quit` 都是调用方给的。
 * 状态变化一律 `emit`：`onState(listener)` 给 Studio 的 Settings → About；`onChange` 只报 `ready`/`installing`
 * （Studio 顶栏那颗「重启」按钮要的就是这两个）。
 * @param {{
 *   currentVersion: string,
 *   feed?: string | null,
 *   feeds?: string[] | null,
 *   dir: string,
 *   fetchImpl?: typeof fetch,
 *   spawnInstaller?: (file: string) => void,
 *   quit?: () => void,
 * }} how
 */
export function createUpdates({ currentVersion, feed = null, feeds = null, dir, fetchImpl = globalThis.fetch, spawnInstaller = () => {}, quit = () => {} }) {
  /** 多个源按顺序试：github 答不上（慢/被墙）就换镜像，谁先答用谁。 */
  const roots = parseFeedList(feeds ?? feed);
  /** @type {Set<(state: any) => void>} */
  const stateListeners = new Set();
  /** @type {Set<(update: any) => void>} */
  const changeListeners = new Set();
  /** @type {any} */
  let state = {
    status: roots.length ? 'idle' : 'off',
    version: currentVersion,
    channel: 'stable',
    availableVersion: null,
    progress: 0,
    checkedAt: null,
    error: null,
  };
  /** @type {{ version: string, url: string, file: string, size: number | null, sha512: string | null } | null} */
  let pending = null;
  /** 答上话的那个源：下载安装包也走同一条路（镜像给的 url 也相对镜像）。 */
  let pendingRoot = null;
  let installer = null;
  let busy = false;

  const say = (next) => {
    state = { ...state, ...next };
    for (const listener of stateListeners) listener(state);
    const change = state.status === 'ready' ? { status: 'ready', version: state.availableVersion, waiting: null }
      : state.status === 'installing' ? { status: 'installing', version: state.availableVersion, waiting: null }
        : null;
    for (const listener of changeListeners) listener(change);
    return state;
  };
  const fail = (code) => say({ status: 'error', error: code });

  const fetchText = async (url) => {
    const answer = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return answer.text();
  };

  const download = async () => {
    if (!pending || busy) return state;
    busy = true;
    const url = downloadUrlOf(pendingRoot, pending);
    if (!url) { busy = false; return fail('unavailable'); }
    const file = join(dir, pending.file || 'HHAIStudio-setup.exe');
    say({ status: 'downloading', progress: 0, error: null, availableVersion: pending.version });
    try {
      mkdirSync(dir, { recursive: true });
      const answer = await fetchImpl(url, { cache: 'no-store' });
      if (!answer.ok || !answer.body) throw new Error(`HTTP ${answer.status}`);
      const total = Number(answer.headers?.get?.('content-length')) || pending.size || 0;
      const part = `${file}.part`;
      const hash = createHash('sha512');
      let received = 0;
      let lastTick = 0;
      await new Promise((resolve, reject) => {
        const out = createWriteStream(part);
        out.on('error', reject);
        out.on('finish', resolve);
        const reader = answer.body.getReader();
        const pump = () => reader.read().then(({ done, value }) => {
          if (done) { out.end(); return; }
          hash.update(Buffer.from(value));
          received += value.length;
          out.write(Buffer.from(value));
          const now = Date.now();
          if (now - lastTick > 250) { lastTick = now; say({ status: 'downloading', progress: progressOf(received, total) }); }
          return pump();
        }).catch(reject);
        void pump();
      });
      if (!sha512Matches(pending.sha512, hash.digest('base64'))) {
        try { rmSync(part, { force: true }); } catch { /* 半个文件删不掉也留着 .part */ }
        throw new Error('sha512');
      }
      try { rmSync(file, { force: true }); } catch { /* 上一次的旧包 */ }
      const { renameSync } = await import('node:fs');
      renameSync(part, file);
      installer = file;
      busy = false;
      return say({ status: 'ready', progress: 100, error: null, availableVersion: pending.version });
    } catch (error) {
      busy = false;
      const code = /sha512/.test(String(error?.message ?? '')) ? 'failed' : 'offline';
      return fail(code);
    }
  };

  return {
    onState(listener) {
      stateListeners.add(listener);
      listener(state);
      return () => { stateListeners.delete(listener); };
    },
    onChange(listener) {
      changeListeners.add(listener);
      return () => { changeListeners.delete(listener); };
    },
    state: () => state,
    /** 立刻查一次；一个源都没有就是 `off`（如实说这个安装没有更新源）。 */
    async check() {
      if (!roots.length) return say({ status: 'off', error: null });
      if (busy) return state;
      say({ status: 'checking', error: null });
      const timedOut = (error) => error?.name === 'TimeoutError' || /abort/i.test(String(error?.message ?? ''));
      let latest = null;
      let timedOutSomewhere = false;
      for (const root of roots) {
        try {
          const yml = await fetchText(`${root}latest.yml`).catch(() => null);
          if (yml) latest = readLatestYml(yml);
        } catch (error) {
          if (timedOut(error)) timedOutSomewhere = true;
        }
        if (!latest) {
          try {
            const json = JSON.parse(await fetchText(`${root}update.json`));
            latest = readUpdateJson(json, root);
          } catch (error) {
            if (timedOut(error)) timedOutSomewhere = true;
          }
        }
        if (latest) { pendingRoot = root; break; }
      }
      /* 所有源都不给答案：超时就报 offline（等一下再试），否则是源上没有这个文件 */
      if (!latest) return fail(timedOutSomewhere ? 'offline' : 'unavailable');
      const checkedAt = Date.now();
      if (compareVersions(latest.version, currentVersion) <= 0) {
        pending = null;
        return say({ status: 'current', availableVersion: null, checkedAt, error: null });
      }
      pending = latest;
      say({ status: 'available', availableVersion: latest.version, checkedAt, error: null });
      /* 查到就下：自动更新。下载失败会落到 error(offline/failed)，界面那条「重试」会再查一次 */
      return download();
    },
    /** Studio 顶栏/关于页的「重启并安装」：跑安装包并退出（安装包自己会重启应用）。 */
    async restart() {
      if (state.status !== 'ready' || !installer || !existsSync(installer)) {
        return { ok: false, error: 'install-failed' };
      }
      try {
        say({ status: 'installing', error: null });
        spawnInstaller(installer);
        setTimeout(() => quit(), 400);
        return { ok: true };
      } catch {
        say({ status: 'ready', error: null });
        return { ok: false, error: 'install-failed' };
      }
    },
    /** 已经下好的安装包体积（日志与诊断用；没有就是 null）。 */
    installerSize: () => {
      try { return installer ? statSync(installer).size : null; } catch { return null; }
    },
  };
}
