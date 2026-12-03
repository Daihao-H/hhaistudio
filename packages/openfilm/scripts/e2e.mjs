// @ts-check
/**
 * 全量 Playwright E2E：用**多语言**产物跑，而且**不碰出货的那份产物**。
 *
 * 为什么要有这个脚本：E2E 断言的是英文文案（'Property categories' / 'Audio'），而出货产物只带简体中文
 * —— `studio/ui/vite.config.ts` 的 `HHAI_LOCALE_ONLY` 默认开，`studio/ui/src/i18n/locale-only.ts` 让其余
 * 四个词包不进模块图。所以默认构建下这些测试必红。这不是产品缺陷，是构建约定：
 * `docs/FX-T00-decisions-2026-11-24.md` 的 D-6 已写明「T-09 使用 `HHAI_LOCALE_ONLY=0 build:ui` 的多语言产物重跑」。
 *
 * 这个脚本把那两句口头约定变成一条命令：`npm run test:e2e`。
 *
 * 它怎么做的（比「重建 → 跑 → 换回」更稳）：
 *   1. 把多语言产物构建到**临时目录**（不是 studio/ui/dist），出货那份一个字都不动；
 *   2. 用 OPENFILM_TEST_EDITOR_DIR 指向那份临时产物跑 studio/ 顶层的全部 Playwright E2E
 *      （`studio/server/server.mjs` 的 startStudio 默认读这个环境变量，已有的 9 个测试文件本来就这么用）；
 *   3. 跑完删掉临时目录。
 * 好处：谁在同时重建 dist 都不影响这一轮 E2E，出货产物也永远保持仅中文，不需要「换回来」这一步。
 *
 * 不用它也不会出事：单测与接口测试（`npm test` 里的其它部分）跑中文产物就够了。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VITE = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const VITE_CONFIG = 'studio/ui/vite.config.ts';
/** 这一轮的产物放哪：临时目录，随手删，不进仓库 */
const OUT_DIR = join(tmpdir(), `openfilm-e2e-${process.pid}`);

/** 把多语言产物构建到 OUT_DIR（出货的 studio/ui/dist 一个字节都不动）。 */
function build() {
  const out = spawnSync(process.execPath, [
    VITE, 'build', '--config', VITE_CONFIG, '--outDir', OUT_DIR, '--emptyOutDir',
  ], {
    cwd: ROOT,
    env: { ...process.env, HHAI_LOCALE_ONLY: '0' },
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (out.status !== 0) {
    process.stderr.write(`${out.stdout ?? ''}${out.stderr ?? ''}`);
    throw new Error(`多语言产物构建失败：退出码 ${out.status}`);
  }
  const line = (out.stdout ?? '').split('\n').filter((one) => one.includes('built in')).pop();
  console.log(`  多语言产物已构建到临时目录 ${line ? '（' + line.trim() + '）' : ''}`);
}

/** studio/ 顶层的 E2E：文件名以 .test.mjs 结尾的（studio/server/ 下的是接口测试，不归这里）。 */
function e2eFiles() {
  return readdirSync(join(ROOT, 'studio'))
    .filter((one) => one.endsWith('.test.mjs'))
    .sort()
    .map((one) => join('studio', one));
}

const files = e2eFiles();
if (!files.length) {
  console.log('studio/ 下没有 E2E 文件，没什么可跑的。');
  process.exit(0);
}

console.log(`E2E：${files.length} 个文件（多语言产物，出货的 dist 不动）`);
let code = 1;
try {
  build();
  if (!existsSync(join(OUT_DIR, 'index.html'))) throw new Error('临时产物里没有 index.html');
  const out = spawnSync(process.execPath, [
    '--test', '--test-concurrency=1', '--test-timeout=600000', ...files,
  ], {
    cwd: ROOT,
    env: { ...process.env, OPENFILM_TEST_EDITOR_DIR: OUT_DIR },
    stdio: 'inherit',
  });
  code = out.status ?? 1;
} catch (e) {
  console.error(String(e instanceof Error ? e.message : e));
  code = 1;
} finally {
  try { rmSync(OUT_DIR, { recursive: true, force: true }); } catch { /* 临时目录留着也没关系 */ }
}
process.exit(code);
