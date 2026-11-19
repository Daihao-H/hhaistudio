// QA 负向验证：构造两个伪仓库根，证明 1.11.1 / 1.11.2 的判据真的会红（而不是永远 PASS）。
// 用法：node qa\stage1\.negtest-upstream-links.mjs
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

const REAL = 'D:/HHAiStudio';
const BASE = join(REAL, 'tmp', 'qa-negtest');

function copyInto(srcRel, destRoot) {
  const src = join(REAL, srcRel);
  const dest = join(destRoot, srcRel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
}

// 两个伪根：case A = 源码脏 + 产物脏；case B = 源码干净 + 产物脏
function buildCase(name, dirtySource) {
  const root = join(BASE, name);
  rmSync(root, { recursive: true, force: true });
  for (const rel of [
    'packages/openfilm/studio/ui/src/lib/upstream-links.ts',
    'packages/openfilm/studio/ui/src/lib/upstream-links.test.ts',
    'packages/openfilm/studio/ui/src/lib/brand-links.ts',
    'packages/openfilm/studio/ui/src/components/SkillPage.tsx',
    'packages/openfilm/studio/ui/src/components/ExamplesGallery.tsx',
    'packages/openfilm/studio/ui/src/components/settings/LocalModels.tsx',
    'packages/openfilm/studio/ui/src/components/settings/ProvidersSection.tsx',
    'packages/openfilm/studio/ui/src/components/WhatsNew.tsx',
    'packages/openfilm/product.json',
  ]) copyInto(rel, root);
  mkdirSync(join(root, 'packages/openfilm/studio/ui/dist/assets'), { recursive: true });
  mkdirSync(join(root, 'apps/desktop/shell/dist'), { recursive: true });
  // 产物：旧实现那种硬编码链接（不含名单常量形态 → 必须判 FAIL）
  writeFileSync(
    join(root, 'packages/openfilm/studio/ui/dist/assets/index-TEST.js'),
    'const cf={site:"openfilm.dev",changelog:"https://github.com/openfilm/openfilm/releases",discordZh:"https://discord.gg/dgk4MtNWFZ"};export default cf;\n',
    'utf8'
  );
  if (dirtySource) {
    const p = join(root, 'packages/openfilm/studio/ui/src/components/WhatsNew.tsx');
    const t = readFileSync(p, 'utf8');
    writeFileSync(p, t + '\nexport const leak = "https://openfilm.dev/account";\n', 'utf8');
  }
  return root;
}

function runProbe(root) {
  try {
    const out = execFileSync('node', [join(REAL, 'qa/stage1/probe-upstream-links.mjs'), root.replace(/\\/g, '/'), '--json'], { encoding: 'utf8' });
    return { code: 0, json: JSON.parse(out) };
  } catch (e) {
    let j = null;
    try { j = JSON.parse(e.stdout); } catch { }
    return { code: e.status ?? -1, json: j };
  }
}

let allGood = true;

console.log('--- case A：源码脏 + 产物脏 ---');
const a = buildCase('case-a', true);
const ra = runProbe(a);
console.log('exit=' + ra.code + ' ok=' + (ra.json ? ra.json.ok : 'n/a') +
  ' srcHits=' + (ra.json ? ra.json.source.hits.length : 'n/a') +
  ' artHits=' + (ra.json ? ra.json.artifact.hits.length : 'n/a'));
const aOk = ra.code !== 0 && ra.json && ra.json.source.hits.length > 0 && ra.json.artifact.hits.length > 0;
console.log(aOk ? 'PASS 源码与产物两处都被抓到' : 'FAIL 没抓到');
if (!aOk) allGood = false;

console.log('--- case B：源码干净 + 产物脏 ---');
const b = buildCase('case-b', false);
const rb = runProbe(b);
console.log('exit=' + rb.code + ' ok=' + (rb.json ? rb.json.ok : 'n/a') +
  ' srcHits=' + (rb.json ? rb.json.source.hits.length : 'n/a') +
  ' artHits=' + (rb.json ? rb.json.artifact.hits.length : 'n/a'));
const bOk = rb.code !== 0 && rb.json && rb.json.source.hits.length === 0 && rb.json.artifact.hits.length > 0;
console.log(bOk ? 'PASS 产物脏被抓到、源码不误报' : 'FAIL 判据不对');
if (!bOk) allGood = false;

console.log('--- case C：源码与产物都干净（对照：扫描维度应通过，名单常量形态应被豁免）---');
const c = buildCase('case-c', false);
rmSync(join(c, 'packages/openfilm/studio/ui/dist/assets/index-TEST.js'), { force: true });
writeFileSync(join(c, 'packages/openfilm/studio/ui/dist/assets/index-OK.js'),
  'const qZ=["openfilm.dev"],WZ=[{host:"github.com",account:"openfilm"}];export default qZ;\n', 'utf8');
const rc = runProbe(c);
console.log('exit=' + rc.code + ' ok=' + (rc.json ? rc.json.ok : 'n/a') +
  ' srcHits=' + (rc.json ? rc.json.source.hits.length : 'n/a') +
  ' artHits=' + (rc.json ? rc.json.artifact.hits.length : 'n/a') +
  ' artAllowed=' + (rc.json ? rc.json.artifact.allowed.length : 'n/a') +
  ' renderFail=' + (rc.json ? rc.json.render.fail : 'n/a'));
// 扫描维度（1.11.1 / 1.11.2）与渲染级维度（1.11.3）是两件事，分开判：
// 扫描维度：源码与产物都干净 → 0 命中，且名单常量形态被豁免
const cScanOk = rc.json && rc.json.source.hits.length === 0 && rc.json.artifact.hits.length === 0 && rc.json.artifact.allowed.length === 1;
// 渲染级维度：brandLinksOf 未拦上游 → 必须报出失败（这正是待修缺口，不是判据问题）
const cRenderReports = rc.json && rc.json.render.fail > 0;
console.log(cScanOk ? 'PASS 扫描维度：干净即 0 命中，名单常量形态被正确豁免' : 'FAIL 扫描维度判据不对');
console.log(cRenderReports ? 'PASS 渲染级维度：brandLinksOf 缺口被如实报出（' + rc.json.render.fail + ' 条）' : 'FAIL 渲染级维度没报出缺口');
if (!cScanOk || !cRenderReports) allGood = false;

console.log(allGood ? '\n负向验证结论：三条判据都能红、且不误报' : '\n负向验证结论：有判据不可靠');
process.exit(allGood ? 0 : 1);
