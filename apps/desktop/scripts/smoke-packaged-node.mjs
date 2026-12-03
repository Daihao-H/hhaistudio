/**
 * 打包态冒烟门禁（DEF-01 / DEF-06）。
 *
 * 背景：build-041 全部门禁 PASS 却带病出厂——打包态 server 用 HHAIStudio.exe 当 Node 跑 local-run.mjs 的
 * 四处 spawn 没有 ELECTRON_RUN_AS_NODE，子进程按 GUI 启动撞单实例锁退出，安装后三路生成全灭。
 * 现有门禁（pack audit / asar 导入完整性 / 安装启动 / API 健康）都覆盖不到这条路。本门禁补上：
 *
 *   S1 随包源码四处 spawn 点都带 ELECTRON_RUN_AS_NODE（app.asar.unpacked 里的 .mjs 可直读，无需解 asar）
 *      —— studio/server/providers/local.mjs、studio/server/local-models.mjs、studio/server/local-voices.mjs、
 *         src/local-models.mjs（startFetch 模型下载）
 *   S2 动态：本包 exe 以 ELECTRON_RUN_AS_NODE=1 跑 asar 里的 src/local-run.mjs（无参），
 *      断言末行是结构化 JSON（GUI 启动则空输出，断言失败）
 *   S3 随包引擎 audiocpp_cli.exe --version 含 audio.cpp 0.9.3 与 backends
 *   S4 随包引擎后端档自洽：cuda 档必须带 ggml-cuda.dll + 完整 CUDA 运行库；vulkan 档不得混入 CUDA dll
 *
 * 用法：
 *   node scripts/smoke-packaged-node.mjs <appRoot>                    # 全量门禁（win-unpacked 或安装目录）
 *   node scripts/smoke-packaged-node.mjs --source <openfilm 包根目录>  # 只查 S1（出包前源码预检）
 *
 * 任一检查不过 → exit 1（release.mjs 以 execFileSync 调用，build 即停）。纯标准库。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lines = [];
const fails = [];
/** @param {string} name @param {boolean} ok @param {string} [detail] */
const check = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —— ${detail}` : ''}`;
  lines.push(line);
  if (!ok) fails.push(line);
};

/* 四处 spawn 点（相对 openfilm 包根；源码树与 app.asar.unpacked 布局一致） */
const SITES = [
  'studio/server/providers/local.mjs',
  'studio/server/local-models.mjs',
  'studio/server/local-voices.mjs',
  'src/local-models.mjs',
];

/** S1：每个 spawn 点都带 ELECTRON_RUN_AS_NODE。@param {string} openfilmRoot */
const s1SourceSites = (openfilmRoot) => {
  for (const rel of SITES) {
    const at = join(openfilmRoot, rel);
    if (!existsSync(at)) { check(`S1 ${rel}`, false, '文件不存在'); continue; }
    const has = readFileSync(at, 'utf8').includes('ELECTRON_RUN_AS_NODE');
    check(`S1 ${rel}`, has, has ? '带 ELECTRON_RUN_AS_NODE' : '四处 spawn 之一没有 ELECTRON_RUN_AS_NODE（DEF-01）');
  }
};

const srcArg = process.argv.indexOf('--source');
if (srcArg >= 0) {
  /* 出包前源码预检：只跑 S1 */
  const openfilmRoot = process.argv[srcArg + 1];
  if (!openfilmRoot || !existsSync(join(openfilmRoot, 'package.json'))) {
    console.error('usage: smoke-packaged-node.mjs --source <openfilm 包根目录>');
    process.exit(2);
  }
  s1SourceSites(openfilmRoot);
} else {
  const appRoot = process.argv[2];
  if (!appRoot || !existsSync(appRoot)) {
    console.error('usage: smoke-packaged-node.mjs <appRoot>  （win-unpacked 目录或安装目录）');
    process.exit(2);
  }
  /* the package was renamed hhai-studio; an older installed build still has it under its former name */
  const modules = join(appRoot, 'resources', 'app.asar.unpacked', 'node_modules');
  const unpacked = ['hhai-studio', 'openfilm'].map((name) => join(modules, name)).find((dir) => existsSync(dir))
    ?? join(modules, 'hhai-studio');

  s1SourceSites(unpacked);

  /* S2：exe 当 Node 跑 local-run.mjs（无参），期望结构化 JSON 回传 */
  const exe = join(appRoot, process.platform === 'win32' ? 'HHAIStudio.exe' : 'HHAIStudio.app/Contents/MacOS/HHAIStudio');
  const runScript = join(unpacked, 'src', 'local-run.mjs');
  if (existsSync(exe) && existsSync(runScript)) {
    const t0 = Date.now();
    const r = spawnSync(exe, [runScript], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 60_000, windowsHide: true,
    });
    let ok = false;
    let why = '';
    if (r.error) { why = `spawn error: ${r.error.message}`; }
    else {
      const last = String(r.stdout ?? '').trim().split(/\r?\n/).at(-1) ?? '';
      try {
        const out = JSON.parse(last);
        ok = typeof out === 'object' && out !== null;
        why = ok ? `结构化 JSON 回传（${String(out.error ?? out.path ?? '').slice(0, 60)}），${Date.now() - t0}ms` : '末行不是 JSON 对象';
      } catch { why = 'stdout 末行不是 JSON（GUI 启动的形态：空输出或非 JSON）'; }
    }
    check('S2 exe-as-node 跑 local-run.mjs', ok, why);
  } else {
    check('S2 exe-as-node 跑 local-run.mjs', false, `exe 或 local-run.mjs 不存在（exe=${existsSync(exe)} run=${existsSync(runScript)}）`);
  }

  /* S3：随包引擎可运行 */
  const engineDir = join(appRoot, 'resources', 'runtime', 'audiocpp');
  const engineExe = join(engineDir, process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli');
  if (existsSync(engineExe)) {
    const r = spawnSync(engineExe, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    check('S3 audiocpp_cli --version', /audio\.cpp/.test(text) && /backends\s*:/.test(text), text.trim().split(/\r?\n/).slice(0, 2).join(' | '));
  } else {
    check('S3 audiocpp_cli --version', false, `引擎不存在：${engineExe}`);
  }

  /* S4：后端档自洽 */
  if (existsSync(engineDir)) {
    const files = new Set(readdirSync(engineDir));
    const hasCuda = files.has('ggml-cuda.dll') || files.has('libggml-cuda.so') || files.has('ggml-cuda.so');
    const cudaRuntime = ['cudart64_12.dll', 'cublas64_12.dll', 'cufft64_11.dll'].every((f) => files.has(f));
    const vulkanOnly = !hasCuda;
    let ok = true;
    let why = hasCuda ? 'backend=cuda' : 'backend=vulkan';
    if (hasCuda && !cudaRuntime) { ok = false; why = 'cuda 档但 CUDA 运行库不全（缺 cudart/cublas/cufft）'; }
    if (vulkanOnly && (files.has('cudart64_12.dll') || files.has('cublas64_12.dll'))) { ok = false; why = 'vulkan 档混入 CUDA 运行库'; }
    check('S4 引擎后端档自洽', ok, why);
  } else {
    check('S4 引擎后端档自洽', false, `引擎目录不存在：${engineDir}`);
  }
}

console.log(lines.join('\n'));
console.log(fails.length ? `\nGATE: FAIL（${fails.length} 项不过）` : '\nGATE: PASS');
process.exit(fails.length ? 1 : 0);
