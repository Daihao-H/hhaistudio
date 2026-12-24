/**
 * 把一版安装包发到国内主源（腾讯云 COS），并顺手写一份 `update.json` 给 GitHub 发布页当"指针"。
 *
 * 为什么要两份文件：
 *   - COS 桶根放 `latest.yml` + 安装包：feed 直接指 COS 时，更新器按相对地址就把包下下来了。
 *   - GitHub 发布页只放 `update.json`（里面是 COS 的**绝对地址**）：老版本客户端默认源还是 GitHub，
 *     它读不到 `latest.yml` 就会读 `update.json`，于是 910 MB 仍然从 COS 走，不去挤被墙的 CDN。
 *
 * 用法（在 apps/desktop 下）：
 *   node scripts/publish-cos.mjs                        # 取 .release/builds 里最新一版的 out 目录
 *   node scripts/publish-cos.mjs --dir <out目录>        # 指定某一版
 *   node scripts/publish-cos.mjs --only=yml             # 只刷 latest.yml / update.json，不重传 910 MB
 *   node scripts/publish-cos.mjs --dry-run
 *
 * 凭据：环境变量 COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION，
 * 或者 `.release/_tools/cos-credentials.json`（该目录已被 .gitignore 忽略，不会进仓库）。
 * SDK 从 `.release/_tools/node_modules` 取，没有就先在那边 `npm i cos-nodejs-sdk-v5`。
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const releaseRoot = join(appRoot, '.release');
const toolsRoot = join(releaseRoot, '_tools');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = '') => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const credentials = (() => {
  const file = join(toolsRoot, 'cos-credentials.json');
  let said = {};
  if (existsSync(file)) {
    try {
      said = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`cos-credentials.json 读不动：${error.message}`);
    }
  }
  const merged = {
    SecretId: process.env.COS_SECRET_ID || said.SecretId || '',
    SecretKey: process.env.COS_SECRET_KEY || said.SecretKey || '',
    Bucket: process.env.COS_BUCKET || said.Bucket || '',
    Region: process.env.COS_REGION || said.Region || '',
  };
  const missing = Object.entries(merged).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`缺 COS 凭据：${missing.join(', ')}`);
  return merged;
})();

/** 没给 --dir 时：挑 .release/builds 里最新改动的那个 out 目录。 */
function latestOutDir() {
  const builds = join(releaseRoot, 'builds');
  if (!existsSync(builds)) throw new Error(`没有 ${builds}`);
  const candidates = readdirSync(builds)
    .map((name) => join(builds, name, 'out'))
    .filter((dir) => existsSync(join(dir, 'latest.yml')))
    .map((dir) => ({ dir, mtime: statSync(join(dir, 'latest.yml')).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  if (!candidates.length) throw new Error('builds 里没有带 latest.yml 的 out 目录');
  return candidates[0].dir;
}

const outDir = value('dir') ? resolve(value('dir')) : latestOutDir();
const ymlPath = join(outDir, 'latest.yml');
if (!existsSync(ymlPath)) throw new Error(`没有 ${ymlPath}`);
const exePath = (() => {
  const named = readdirSync(outDir).find((f) => /setup\.exe$/i.test(f));
  if (!named) throw new Error(`${outDir} 里没有 *setup.exe`);
  return join(outDir, named);
})();

const sha512Base64 = (file) => createHash('sha512').update(readFileSync(file)).digest('base64');
const size = statSync(exePath).size;
const version = (/^version:\s*(.+)$/m.exec(readFileSync(ymlPath, 'utf8')) ?? [])[1]?.trim() ?? '';
if (!version) throw new Error('latest.yml 里没有 version');
const publicBase = `https://${credentials.Bucket}.cos.${credentials.Region}.myqcloud.com/`;
const exeName = basename(exePath);
const exeUrl = `${publicBase}${encodeURIComponent(exeName)}`;

/* update.json：GitHub 发布页上的"指针"，绝对地址指向 COS */
const updateJsonPath = join(outDir, 'update.json');
const updateJson = { version, url: exeUrl, size, sha512: sha512Base64(exePath) };
writeFileSync(updateJsonPath, `${JSON.stringify(updateJson, null, 2)}\n`);
console.log(`latest.yml  ${ymlPath}`);
console.log(`安装包     ${exePath}  ${size} B`);
console.log(`update.json ${updateJsonPath}`);

if (flag('dry-run')) {
  console.log('[dry-run] 不传');
  process.exit(0);
}

const require = createRequire(join(toolsRoot, 'noop.cjs'));
let COS;
try {
  COS = require('cos-nodejs-sdk-v5');
} catch {
  throw new Error(`缺 SDK：先 cd "${toolsRoot}" && npm i cos-nodejs-sdk-v5`);
}
const cos = new COS({ SecretId: credentials.SecretId, SecretKey: credentials.SecretKey, Protocol: 'https:', Timeout: 120000 });

const put = (filePath, key) =>
  new Promise((res, rej) => {
    const total = statSync(filePath).size;
    let last = -1;
    cos.uploadFile(
      {
        Bucket: credentials.Bucket,
        Region: credentials.Region,
        Key: key,
        FilePath: filePath,
        SliceSize: 8 * 1024 * 1024,
        AsyncLimit: 6,
        onProgress: (info) => {
          const pct = total ? Math.floor(((info?.loaded ?? 0) / total) * 100) : 0;
          if (pct >= last + 20) {
            last = pct;
            console.log(`  ${key} ${pct}%`);
          }
        },
      },
      (error, data) => (error ? rej(new Error(`${key}: ${error.message}`)) : res(data)),
    );
  });

const onlyYml = /^yml$/i.test(value('only'));
if (!onlyYml) await put(exePath, exeName);
await put(ymlPath, 'latest.yml');

/* 回读一次：公开读、大小对不对 */
const head = await fetch(exeUrl, { method: 'HEAD' });
console.log(`HEAD ${exeUrl} → ${head.status} content-length=${head.headers.get('content-length')}`);
const feed = await fetch(`${publicBase}latest.yml`, { cache: 'no-store' });
const feedText = await feed.text();
console.log(`feed ${publicBase}latest.yml → ${feed.status}: ${feedText.split('\n')[0]}`);
if (!head.ok || Number(head.headers.get('content-length')) !== size || !feed.ok) process.exit(1);
console.log('发布完成：COS 已是新的一版；GitHub 发布页请附上 out 目录里的 update.json（不要附 latest.yml）');
