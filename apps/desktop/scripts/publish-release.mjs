/**
 * 把一版安装包发到 GitHub Releases（开源仓库的发布页），并把 `latest.yml` 一起传上去。
 *
 * 为什么发到这里：程序自带的更新器（src/updates.mjs）默认源就是
 * `https://github.com/Daihao-H/hhaistudio/releases/latest/download/`——`latest/download/` 永远指向最新一版，
 * 所以「发一个 release」就等于「给所有装了旧版的人发了更新」，不用再找静态服务器。
 *
 * 用法：
 *   node apps/desktop/scripts/publish-release.mjs --exe apps/desktop/.release/builds/build-XXXX/out/HHAI-Studio-v1.1.11-setup.exe
 *   node apps/desktop/scripts/publish-release.mjs --exe <安装包> --tag v1.1.11 --notes-file notes.md
 *   加 --dry-run 只打印要做什么；加 --draft 发成草稿（草稿不算 latest，更新器看不到）。
 *
 * 安装包旁边没有 `latest.yml` 时先按它生成一份（scripts/update-feed.mjs 的 writeFeedFor，同一个算法）。
 * token：GH_TOKEN / GITHUB_TOKEN 环境变量；都没有就问本机的 git 凭据（`git credential fill`，GCM 里存的那个）。
 * 仓库默认 Daihao-H/hhaistudio，`--repo owner/name` 可换。
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { latestYml, sha512OfFile, writeFeedFor } from './update-feed.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = 'Daihao-H/hhaistudio';

/** `--key value` / `--flag`。 */
export function parseArgs(argv) {
  const at = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? (argv[i + 1] ?? '') : '';
  };
  const has = (name) => argv.includes(`--${name}`);
  const exe = at('exe');
  if (!exe) throw new Error('用法：node apps/desktop/scripts/publish-release.mjs --exe <安装包路径> [--tag v1.1.11] [--notes "…" | --notes-file x.md] [--repo owner/name] [--draft] [--dry-run]');
  const notesFile = at('notes-file');
  return {
    exe: resolve(exe),
    tag: at('tag'),
    notes: notesFile ? readFileSync(resolve(notesFile), 'utf8') : at('notes'),
    repo: at('repo') || DEFAULT_REPO,
    draft: has('draft'),
    dryRun: has('dry-run'),
  };
}

/** token：环境变量优先，其次本机 git 凭据（GCM 存的 github 凭据）。 */
export function githubToken(env = process.env) {
  const fromEnv = (env.GH_TOKEN || env.GITHUB_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const out = execFileSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const line = out.split(/\r?\n/).find((l) => l.startsWith('password='));
    if (line) return line.slice('password='.length).trim();
  } catch { /* 没有凭据就只能报错 */ }
  throw new Error('没有 GitHub token：设 GH_TOKEN（repo 权限的 personal access token），或在 git 里存好 github.com 的凭据');
}

/** 版本号取自安装包名（HHAI-Studio-v1.1.11-setup.exe），取不到就用 package.json。 */
export function versionOf(exe, pkgPath = join(HERE, '..', 'package.json')) {
  const m = /-v(\d+\.\d+\.\d+)/.exec(basename(exe));
  if (m) return m[1];
  try {
    return JSON.parse(readFileSync(pkgPath, 'utf8')).version;
  } catch (err) {
    throw new Error(`读不到安装包版本号，且 package.json 无法解析（${pkgPath}）：${err instanceof Error ? err.message : String(err)}`);
  }
}

function client(token, repo) {
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'hhai-studio-release',
    'x-github-api-version': '2022-11-28',
  };
  const api = async (path, init = {}) => {
    const answer = await fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    const text = await answer.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 有的接口回空 */ }
    return { ok: answer.ok, status: answer.status, json, text };
  };
  /** 传一个文件当 asset；已经同名的先删（重发同一版时要能覆盖）。 */
  const upload = async (releaseId, file) => {
    const name = basename(file);
    const list = await api(`/releases/${releaseId}/assets`);
    for (const asset of list.json ?? []) {
      if (asset.name === name) {
        console.log(`替换已有 asset：${name}`);
        await api(`/releases/assets/${asset.id}`, { method: 'DELETE' });
      }
    }
    console.log(`上传 ${name}…`);
    /* GitHub 要求带 content-length（流式 body 默认没有，会回 400 Bad Content-Length） */
    const answer = await fetch(`https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': String(statSync(file).size) },
      body: createReadStream(file),
      duplex: 'half',
    });
    if (!answer.ok) throw new Error(`上传 ${name} 失败：HTTP ${answer.status} ${(await answer.text()).slice(0, 300)}`);
    const asset = await answer.json();
    console.log(`  ok ${asset.name} ${asset.size} B`);
    return asset;
  };
  return { api, upload };
}

/**
 * 发一版：建/取 tag 对应的 release，传安装包 + latest.yml，最后从 `releases/latest/download/` 回读一次确认。
 * @param {{ exe: string, tag?: string, notes?: string, repo?: string, draft?: boolean, dryRun?: boolean }} how
 * @param {{ token?: string, log?: (line: string) => void }} [io]
 */
export async function publishRelease(how, io = {}) {
  const log = io.log ?? ((line) => console.log(line));
  if (!existsSync(how.exe)) throw new Error(`没有这个安装包：${how.exe}`);
  const version = versionOf(how.exe);
  const tag = (how.tag || `v${version}`).trim();
  const repo = how.repo || DEFAULT_REPO;
  /* latest.yml 与安装包必须同目录一对：没有就现写（sha512 现算，跟发布出去的字节对得上） */
  const ymlPath = join(dirname(how.exe), 'latest.yml');
  const own = !existsSync(ymlPath);
  if (own) {
    const yml = latestYml({ version, file: basename(how.exe), size: statSync(how.exe).size, sha512: sha512OfFile(how.exe) });
    if (how.dryRun) log(`[dry-run] 会先写 ${ymlPath}`);
    else writeFileSync(ymlPath, yml);
  }
  log(`发布 ${repo} ${tag}（${basename(how.exe)}，${version}）`);
  if (how.dryRun) {
    log(`[dry-run] 会传：${basename(how.exe)} + ${existsSync(join(dirname(how.exe), 'update.json')) ? 'update.json' : 'latest.yml'}${how.draft ? '（草稿）' : ''}`);
    return { dryRun: true, tag, repo, version };
  }
  const { api, upload } = client(io.token ?? githubToken(), repo);
  let release = (await api(`/releases/tags/${tag}`)).json;
  if (!release?.id) {
    const made = await api('/releases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: 'master',
        name: `HHAIStudio ${version}`,
        body: how.notes || `HHAIStudio ${version}`,
        draft: Boolean(how.draft),
        prerelease: false,
      }),
    });
    if (!made.ok) throw new Error(`建 release 失败：HTTP ${made.status} ${made.text.slice(0, 300)}`);
    release = made.json;
    log(`建好 release ${tag}`);
  } else {
    log(`release ${tag} 已存在，往里补文件`);
  }
  await upload(release.id, how.exe);
  /* 国内主源是 COS（scripts/publish-cos.mjs 已经把安装包与 latest.yml 传过去）：GitHub 这一页只放安装包与
     「指针」update.json（url 是 COS 绝对地址）。不附 latest.yml —— 附了，客户端按相对地址就从被墙的 GitHub CDN
     下 910 MB；不附，更新器读不到 yml 会退到 update.json（src/updates.mjs 认它），包仍从 COS 走。 */
  const jsonPath = join(dirname(how.exe), 'update.json');
  const pointer = existsSync(jsonPath);
  if (pointer) await upload(release.id, jsonPath);
  else await upload(release.id, ymlPath);
  /* 回读：更新器读的就是这个地址，读得到才算发成了 */
  const probe = `https://github.com/${repo}/releases/latest/download/${pointer ? 'update.json' : 'latest.yml'}`;
  const back = await fetch(probe, { cache: 'no-store' });
  const text = await back.text();
  let said = '';
  if (pointer) {
    try { said = JSON.parse(text || '{}')?.version ?? ''; }
    catch { said = ''; }
  } else {
    said = /^version:\s*(\S+)/m.exec(text)?.[1] ?? '';
  }
  log(`${probe} → HTTP ${back.status} version ${said || '(没读出版本)'}`);
  if (said !== version) log(`注意：latest 现在还指向 ${said || '未知'}，草稿或缓存可能让它晚一步；装了新版的人不受影响`);
  return { tag, repo, version, releaseId: release.id, latest: said };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const result = await publishRelease(args);
  if (!result.dryRun) console.log(JSON.stringify(result, null, 2));
}
