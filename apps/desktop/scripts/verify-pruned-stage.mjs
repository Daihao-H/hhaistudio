// @ts-check
/**
 * 剔完别的平台的原生库之后，包里剩下的那一份必须还能用（2026-12-03，1.0.10 打包线）。
 *
 * scripts/prune-foreign-native.mjs 会把 onnxruntime-node / 7zip-bin / pi-tui 里别的平台的原生库从 stage
 * 里剔掉。剔得太狠同样会坏掉安装包——原生绑定没了，抠图（BiRefNet onnxruntime）与 7-Zip 就跑不起来，
 * 而且这种坏法只会在用户机器上才显形。所以剔完立刻在这里把「要用的那一份」真加载一遍：
 *
 *   - onnxruntime-node：require 它的原生绑定（lib/binding.js 会 require 那个 .node，require 不过就是坏了），
 *     并确认 bin/napi-v6 下只剩本平台本 CPU；
 *   - 7zip-bin：index.js 算出来的 7za 路径必须真的在；
 *   - @earendil-works/pi-tui：native 下只剩本平台；
 *   - quickjs-wasi：扩展一个都不能少，且必须仍是 WASM（00 61 73 6d，与平台无关，不该被剔掉）。
 *
 * 单独运行：
 *   node apps/desktop/scripts/verify-pruned-stage.mjs --stage <folder> [--platform=win32] [--arch=x64]
 * 退出码：0 = 剔完还能用；1 = 有问题（构建应停）；2 = 参数或环境不对。
 */
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** wasm 模块头：00 61 73 6d */
const WASM = [0x00, 0x61, 0x73, 0x6d];

/**
 * 在 stage 里加载一个包（从 stage 的 package.json 解析，和运行时同一套规则）。
 * @param {string} stage @param {string} name
 */
const stageRequire = (stage, name) => createRequire(join(resolve(stage), 'package.json'))(name);

/**
 * 一个目录下的子目录名。
 * @param {string} dir
 * @returns {string[]}
 */
function subDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

/**
 * 自检：每一项要么过，要么说明为什么不过。
 * @param {{ stage: string, platform: string, arch: string }} o
 * @returns {{ name: string, ok: boolean, detail: string }[]}
 */
export function verifyPrunedStage(o) {
  const stage = resolve(o.stage);
  /** @type {{ name: string, ok: boolean, detail: string }[]} */
  const results = [];
  /**
   * @param {string} name @param {() => string} fn
   */
  const check = (name, fn) => {
    try {
      results.push({ name, ok: true, detail: fn() });
    } catch (e) {
      results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };

  check('onnxruntime-node 的原生绑定能加载', () => {
    stageRequire(stage, 'onnxruntime-node'); /* dist/index.js 内部就要 binding */
    const binding = stageRequire(stage, 'onnxruntime-node/lib/binding.js');
    if (typeof binding.initOrt !== 'function' || typeof binding.binding?.initOrtOnce !== 'function') {
      throw new Error('binding 的导出不对（原生库没加载起来）');
    }
    return 'initOrtOnce 在';
  });

  check(`onnxruntime-node 只剩 ${o.platform}/${o.arch}`, () => {
    const base = join(stage, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6');
    const oss = subDirs(base);
    if (oss.length !== 1 || oss[0] !== o.platform) throw new Error(`平台目录：${oss.join(',')}`);
    const cpus = subDirs(join(base, o.platform));
    if (cpus.length !== 1 || cpus[0] !== o.arch) throw new Error(`CPU 目录：${cpus.join(',')}`);
    const so = join(base, o.platform, o.arch, 'onnxruntime_binding.node');
    if (!existsSync(so)) throw new Error('绑定文件不在');
    return `${o.platform}/${o.arch}（${statSync(so).size} B）`;
  });

  check('7zip-bin 指的 7za 在', () => {
    const p = stageRequire(stage, '7zip-bin').path7za;
    if (!existsSync(p)) throw new Error(`不在：${p}`);
    return `${basename(p)}（${statSync(p).size} B）`;
  });

  check('quickjs-wasi 的 WASM 扩展一个没少', () => {
    const base = join(stage, 'node_modules', 'quickjs-wasi', 'extensions');
    const names = [];
    for (const dir of readdirSync(base, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      for (const f of readdirSync(join(base, dir.name), { withFileTypes: true })) {
        if (!f.isFile()) continue;
        const full = join(base, dir.name, f.name);
        const head = readFileSync(full).subarray(0, 4);
        if (head.length < 4 || head[0] !== WASM[0] || head[1] !== WASM[1] || head[2] !== WASM[2] || head[3] !== WASM[3]) {
          throw new Error(`${dir.name}/${f.name} 不是 WASM 模块（文件头 ${head.toString('hex')}）`);
        }
        names.push(`${dir.name}/${f.name}`);
      }
    }
    if (!names.length) throw new Error('扩展一个都没有');
    stageRequire(stage, 'quickjs-wasi');
    return `${names.length} 个，仍是 WASM（00 61 73 6d）`;
  });

  check('pi-tui 的 native 只剩本平台', () => {
    const base = join(stage, 'node_modules', '@earendil-works', 'pi-tui', 'native');
    const oss = subDirs(base);
    if (oss.length !== 1 || oss[0] !== o.platform) throw new Error(`平台目录：${oss.join(',')}`);
    const pre = subDirs(join(base, o.platform, 'prebuilds'));
    const target = `${o.platform}-${o.arch}`;
    if (!pre.includes(target)) throw new Error(`没有 ${target}：${pre.join(',')}`);
    return `${o.platform}/${target}`;
  });

  return results;
}

/* 脚本单独运行时：同样的自检，自己的退出码 */
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const arg = (name) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    if (hit) return hit.slice(`--${name}=`.length);
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const stage = arg('stage');
  const platform = arg('platform') ?? 'win32';
  const arch = arg('arch') ?? 'x64';
  if (!stage) {
    console.error('usage: node verify-pruned-stage.mjs --stage <folder> [--platform=win32] [--arch=x64]');
    process.exit(2);
  }
  if (!existsSync(resolve(stage))) {
    console.error(`The stage does not exist: ${stage}`);
    process.exit(2);
  }
  const results = verifyPrunedStage({ stage, platform, arch });
  let bad = 0;
  for (const r of results) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? 'OK  ' : 'FAIL'}  ${r.name} —— ${r.detail}`);
  }
  console.log(bad ? `\n${bad} 项不过：剔完的包不能用，构建应停。` : '\n全部通过：剔完的包还能用。');
  process.exit(bad ? 1 : 0);
}
