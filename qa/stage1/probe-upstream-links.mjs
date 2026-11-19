/**
 * QA 探针：上游外链的机检 —— 主机名扫描（源码 + 产物）+ 渲染级断言。
 *
 * 判定依据是界面自己的名单（不另抄一份规则）：
 *   D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\upstream-links.ts
 *     · UPSTREAM_HOSTS    上游自己的域名（含子域名）
 *     · UPSTREAM_ACCOUNTS 上游自己的账号 / 仓库（主机名 + 账号名，路径按整段比）
 *     · safeExternalUrl() 能画才给地址，不能画给 null
 *   D:\HHAiStudio\packages\openfilm\studio\ui\src\lib\brand-links.ts
 *     · brandLinksOf()   品牌外链（配置驱动）的统一来源
 *
 * 用法：
 *   node qa\stage1\probe-upstream-links.mjs <repoRoot>          # 人读格式
 *   node qa\stage1\probe-upstream-links.mjs <repoRoot> --json   # 机器读 JSON
 * 退出码：0 = 全部通过；1 = 有失败项（JSON 模式下 details 里逐条列出）。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, relative, extname } from 'node:path';

const root = process.argv[2] || 'D:/HHAiStudio';
const asJson = process.argv.includes('--json');

const LIST_REL = 'packages/openfilm/studio/ui/src/lib/upstream-links.ts';
const BRAND_REL = 'packages/openfilm/studio/ui/src/lib/brand-links.ts';

/** 名单之外还要硬扫的主机（Chief 派单列明；不属于名单，但同样是「用户点得开的真实上游地址」）。 */
const EXTRA_HOSTS = ['openfilng.dev', 'discord.gg'];

let mod;
let brandMod;
try {
  mod = await import(pathToFileURL(join(root, LIST_REL)).href);
  brandMod = await import(pathToFileURL(join(root, BRAND_REL)).href);
} catch (e) {
  const msg = 'PROBE_ERROR 无法载入上游名单纯函数: ' + e.message;
  if (asJson) console.log(JSON.stringify({ ok: false, error: msg }));
  else console.log(msg);
  process.exit(1);
}
const { safeExternalUrl, isUpstreamUrl, UPSTREAM_HOSTS, UPSTREAM_ACCOUNTS } = mod;
const { brandLinksOf } = brandMod;

/* ---------- 判据：从名单派生可搜索的模式（不硬编码地址） ---------- */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hostPatterns = UPSTREAM_HOSTS.map((h) => ({
  kind: 'host',
  literal: h,
  re: new RegExp(esc(h), 'gi'),
}));
const accountPatterns = UPSTREAM_ACCOUNTS.map((a) => ({
  kind: 'account',
  literal: a.host + '/' + a.account,
  re: new RegExp(esc(a.host) + '\\/' + esc(a.account) + '(?![A-Za-z0-9_-])', 'gi'),
}));
const extraPatterns = EXTRA_HOSTS.map((h) => ({
  kind: 'extra',
  literal: h,
  re: new RegExp(esc(h), 'gi'),
}));
const allPatterns = [...hostPatterns, ...accountPatterns, ...extraPatterns];

/** 名单文件与其测试是唯一例外（那里放的是「被拦截的名单」，不是出链）。 */
const ALLOW_FILES = [
  LIST_REL.replace(/\//g, '/'),
  LIST_REL.replace(/\//g, '/').replace(/\.ts$/, '.test.ts'),
];

/* ---------- 目录遍历 ---------- */
function walk(dir, exts, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, exts, acc);
    else if (exts.includes(extname(name).toLowerCase())) acc.push(full);
  }
  return acc;
}

/** 一个文件里所有命中（按 pattern 归组）。 */
function scanFile(full) {
  let text;
  try { text = readFileSync(full, 'utf8'); } catch { return []; }
  const rel = relative(root, full).replace(/\\/g, '/');
  const hits = [];
  for (const p of allPatterns) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(text)) !== null) {
      const line = text.slice(0, m.index).split('\n').length;
      hits.push({ file: rel, line, kind: p.kind, literal: p.literal, sample: m[0] });
      if (hits.length > 200) return hits;
    }
  }
  return hits;
}

/**
 * 产物里允许出现名单常量的地方：命中必须与「名单常量形态」同文件。
 * 判据：文件里含账号常量的字面量 account:"<账号>"（编译产物里的形态）。
 */
function isAllowlistedArtifact(fileRel, text) {
  const byAccount = UPSTREAM_ACCOUNTS.every((a) =>
    text.includes('account:"' + a.account + '"') || text.includes("account:'" + a.account + "'"));
  if (UPSTREAM_ACCOUNTS.length > 0) return byAccount;
  // 没有账号常量时，退化为「主机只以独立引号 token 出现在数组里」
  return UPSTREAM_HOSTS.every((h) => text.includes('"' + h + '"') || text.includes("'" + h + "'"));
}

/* ---------- 1. 源码扫描 ---------- */
const SRC_DIRS = [
  'packages/openfilm/studio/ui/src',
  'apps/desktop/chat/src',
];
const srcHits = [];
for (const d of SRC_DIRS) {
  for (const f of walk(join(root, d), ['.ts', '.tsx', '.css', '.json'])) {
    const rel = relative(root, f).replace(/\\/g, '/');
    if (ALLOW_FILES.includes(rel)) continue;
    srcHits.push(...scanFile(f));
  }
}

/* ---------- 2. 产物扫描 ---------- */
const ART_DIRS = [
  'packages/openfilm/studio/ui/dist',
  'apps/desktop/shell/dist',
];
const artHits = [];
const artAllow = [];
const artMissing = [];
for (const d of ART_DIRS) {
  const full = join(root, d);
  if (!existsSync(full)) { artMissing.push(d); continue; }
  for (const f of walk(full, ['.js', '.css', '.html', '.json'])) {
    let text;
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    const hits = scanFile(f);
    if (!hits.length) continue;
    const rel = relative(root, f).replace(/\\/g, '/');
    if (isAllowlistedArtifact(rel, text)) {
      artAllow.push({ file: rel, hits: hits.length, literals: [...new Set(hits.map((h) => h.literal))] });
    } else {
      artHits.push(...hits);
    }
  }
}

/* ---------- 3. 渲染级断言 ---------- */
const renderFails = [];
const renderPass = [];
const assert = (cond, label, detail) => {
  if (cond) renderPass.push(label);
  else renderFails.push(label + (detail ? ' → ' + detail : ''));
};

const cases = [
  ['', 'empty', null],
  ['   ', 'blank', null],
  ['https://openfilm.dev/account', 'upstream-host', null],
  ['https://www.openfilm.dev/x', 'upstream-subdomain', null],
  ['https://github.com/openfilm/openfilm/releases', 'upstream-account', null],
  ['https://github.com/openfilm-extra/x', 'neighbour-account', 'https://github.com/openfilm-extra/x'],
  ['https://discord.gg/dgk4MtNWFZ', 'discord', 'https://discord.gg/dgk4MtNWFZ'],
  ['https://example.com/x', 'other-host', 'https://example.com/x'],
  ['ftp://example.com/x', 'bad-protocol', null],
  ['not a url', 'not-url', null],
];
for (const [value, label, want] of cases) {
  const got = safeExternalUrl(value);
  assert(got === want, 'safeExternalUrl(' + label + ')', '期望 ' + JSON.stringify(want) + '，实际 ' + JSON.stringify(got));
}
for (const v of ['https://openfilm.dev/a', 'https://github.com/openfilm/b']) {
  assert(isUpstreamUrl(v) === true, 'isUpstreamUrl(' + v + ') 应为 true');
  assert(safeExternalUrl(v) === null, '上游地址不得产出 href(' + v + ')');
}

/* 品牌外链（配置驱动）也必须拦上游 */
const brandCases = [
  [{ site: 'openfilm.dev' }, 'siteUrl', null, '官网主机名填成上游域名'],
  [{ site: 'www.openfilm.dev' }, 'siteUrl', null, '上游子域名'],
  [{ changelog: 'https://github.com/openfilm/openfilm/releases' }, 'changelogUrl', null, '更新日志指向上游仓库'],
  [{ account: 'https://openfilm.dev/account' }, 'accountUrl', null, '账户入口指向上游'],
  [{ community: { discordZh: 'https://discord.gg/dgk4MtNWFZ' } }, 'community.discordZh', null, '社区入口指向上游'],
  [{ site: 'hhai.example' }, 'siteUrl', 'https://hhai.example', '自有域名必须仍可用'],
  [{ site: 'not a host' }, 'site', null, '写坏的值当没有'],
];
for (const [cfg, field, want, why] of brandCases) {
  const built = brandLinksOf(cfg);
  const got = field === 'community.discordZh' ? built.community.discordZh : built[field];
  assert(got === want, 'brandLinksOf 拦截上游: ' + why, '期望 ' + JSON.stringify(want) + '，实际 ' + JSON.stringify(got));
}

/* 配置侧：product.json 的 links 段 */
let linksSummary = { present: false, total: 0, nonEmpty: [] };
try {
  const product = JSON.parse(readFileSync(join(root, 'packages/openfilm/product.json'), 'utf8'));
  const links = product.links || {};
  const flat = [];
  const walkLinks = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (v && typeof v === 'object') walkLinks(v, prefix ? prefix + '.' + k : k);
      else flat.push([prefix ? prefix + '.' + k : k, v]);
    }
  };
  walkLinks(links, '');
  const nonEmpty = flat.filter(([, v]) => typeof v === 'string' && v.trim() !== '');
  linksSummary = { present: true, total: flat.length, nonEmpty: nonEmpty.map(([k, v]) => ({ key: k, value: v })) };
  for (const [key, value] of nonEmpty) {
    assert(safeExternalUrl(value) !== null, 'links.' + key + ' 必须可渲染', '值为 ' + value + '，但被判定为不可渲染');
  }
} catch (e) {
  renderFails.push('读取 packages/openfilm/product.json 失败 → ' + e.message);
}

/* 渲染点：必须走安全来源 */
const RENDER_POINTS = [
  'packages/openfilm/studio/ui/src/components/SkillPage.tsx',
  'packages/openfilm/studio/ui/src/components/ExamplesGallery.tsx',
  'packages/openfilm/studio/ui/src/components/settings/LocalModels.tsx',
  'packages/openfilm/studio/ui/src/components/settings/ProvidersSection.tsx',
  'packages/openfilm/studio/ui/src/components/WhatsNew.tsx',
];
for (const p of RENDER_POINTS) {
  let text = '';
  try { text = readFileSync(join(root, p), 'utf8'); }
  catch { renderFails.push('渲染点缺失: ' + p); continue; }
  const usesSafe = /safeExternalUrl/.test(text);
  const usesBrand = /\bBRAND\b/.test(text);
  assert(usesSafe || usesBrand, '渲染点必须走安全来源: ' + p.split('/').pop(), '既没用 safeExternalUrl，也没用 BRAND（品牌外链的统一来源）');
}

/* ---------- 汇总 ---------- */
const report = {
  ok: srcHits.length === 0 && artHits.length === 0 && artMissing.length === 0 && renderFails.length === 0,
  list: {
    hosts: [...UPSTREAM_HOSTS],
    accounts: UPSTREAM_ACCOUNTS.map((a) => a.host + '/' + a.account),
    extraHosts: EXTRA_HOSTS,
    allowFiles: ALLOW_FILES,
  },
  source: { hits: srcHits },
  artifact: { hits: artHits, allowed: artAllow, missing: artMissing },
  render: { pass: renderPass.length, fail: renderFails.length, failures: renderFails },
  config: linksSummary,
};

if (asJson) {
  console.log(JSON.stringify(report));
} else {
  console.log('源码命中 ' + srcHits.length + ' 处；产物命中 ' + artHits.length + ' 处（名单常量形态豁免 ' + artAllow.length + ' 个文件）；产物目录缺失 ' + artMissing.length + ' 个');
  console.log('渲染级断言 PASS ' + renderPass.length + ' / FAIL ' + renderFails.length);
  for (const f of renderFails) console.log('  FAIL ' + f);
  for (const h of srcHits.slice(0, 10)) console.log('  SRC  ' + h.file + ':' + h.line + ' [' + h.kind + '] ' + h.sample);
  for (const h of artHits.slice(0, 10)) console.log('  ART  ' + h.file + ':' + h.line + ' [' + h.kind + '] ' + h.sample);
  console.log(report.ok ? '结论：全部通过' : '结论：有不通过项');
}
process.exit(report.ok ? 0 : 1);
