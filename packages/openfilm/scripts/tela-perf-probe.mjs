// @ts-check
/**
 * Tela 纯基准探测脚本（不改线上默认参数，只对比不同 --vram-budget 下同 prompt / seed / 负载的表现）。
 *
 * 用法：
 *   node scripts/tela-perf-probe.mjs --budgets 8gb,10gb --width 480 --height 288 --frames 17 --steps 4 --seed 20261226
 * 选项：
 *   --budgets <csv>    要对比的 --vram-budget 列表（默认 "8gb,10gb"）
 *   --width / --height 宽高（须为 32 的倍数，默认 480x288）
 *   --frames <n>       帧数（默认 17，快速出结果）
 *   --steps <n>        采样步数（默认 4，加速探测；可传线上配方默认步数）
 *   --seed <n>         固定种子（默认 20261226）
 *   --accel <name>     加速配方（默认 turbo-8 对应配方名 'tela-turbo-8'，无 LoRA 可传 'none'）
 *   --base <key>       基础模型 key（默认 'tela-fl2va-int8'）
 *   --out <dir>        报告输出目录（默认系统临时目录 hhai-tela-perf，不污染仓库）
 *   --dry-run          只打印参数，不跑渲染
 */
import { spawn, execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { telaBin, buildTelaArgs, telaEnv } from '../studio/server/tela.mjs';
import { telaRecipe } from '../src/local-tela-engines.mjs';

export function parseProbeArgs(argv) {
  /** @type {Record<string, string>} */
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).trim();
    if (key === 'dry-run') { flags[key] = eq > 0 ? a.slice(eq + 1) : '1'; if (eq < 0 && argv[i + 1] && !String(argv[i + 1]).startsWith('--')) i += 1; }
    else if (eq > 0) flags[key] = a.slice(eq + 1);
    else { flags[key] = argv[i + 1] ?? ''; i += 1; }
  }
  const width = Number(flags.width || 480), height = Number(flags.height || 288);
  const frames = Number(flags.frames || 17), steps = Number(flags.steps || 4), seed = Number(flags.seed || 20261226);
  return {
    budgets: String(flags.budgets || '8gb,10gb').split(',').map((s) => s.trim()).filter(Boolean),
    width, height, frames, steps, seed,
    accel: flags.accel || 'tela-turbo-8',
    base: flags.base || 'tela-fl2va-int8',
    outDir: resolve(flags.out || join(tmpdir(), 'hhai-tela-perf')),
    dryRun: flags['dry-run'] === '1',
    prompt: flags.prompt || 'A cinematic slow pan across a calm mountain lake at sunrise, soft mist, warm light, natural colors.',
  };
}

/** 从输出日志行里提取 `[tela:perf]` 和 `stages` 的指标（不假设固定字段，全部收集成字典）。 @param {string[]} lines */
export function extractPerf(lines) {
  /** @type {Array<Record<string, string>>} */
  const perf = [];
  /** @type {string[]} */
  const stages = [];
  for (const line of lines) {
    if (line.includes('[tela:perf]')) {
      const kv = /** @type {Record<string, string>} */ ({});
      for (const m of line.matchAll(/([A-Za-z_][\w.-]*)=([^\s]+)/g)) kv[m[1]] = m[2];
      perf.push(kv);
    }
    if (line.trim().startsWith('stages ')) stages.push(line.trim());
  }
  return { perf, stages };
}

async function peakSampler(onSample, intervalMs = 1500) {
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      await new Promise((r) => {
        execFile('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (_e, stdout) => {
          const mb = Number(String(stdout || '').trim());
          if (Number.isFinite(mb)) onSample(mb);
          r(undefined);
        });
      });
      if (!stopped) await new Promise((r) => setTimeout(r, intervalMs));
    }
  })();
  return () => { stopped = true; return loop; };
}

/** @param {ReturnType<typeof parseProbeArgs>} opts @param {string} budget @param {string} bin @param {string} promptFile @param {string} out */
function runOne(opts, budget, bin, promptFile, out) {
  const recipe = { ...telaRecipe(opts.base, opts.accel), steps: opts.steps };
  const args = buildTelaArgs(recipe, { prompt: opts.prompt, width: opts.width, height: opts.height, frames: opts.frames, seed: opts.seed, audio: 'none' }, {
    promptFile, out, vramBudget: budget, ramBudget: process.env.TELA_RAM_BUDGET || 'auto',
  });
  if (opts.dryRun) return Promise.resolve({ budget, dryRun: true, args, ok: true });
  const started = Date.now();
  let peakUsedMb = 0;
  let firstPerfAt = null;
  let tail = '';
  /** @type {string[]} */
  const lines = [];
  return new Promise((resolveRun) => {
    const child = spawn(bin, args, { windowsHide: true, env: telaEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let sampling = true;
    const sample = async () => {
      while (sampling) {
        await new Promise((r) => execFile('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (_e, stdout) => {
          const mb = Number(String(stdout || '').trim());
          if (Number.isFinite(mb) && mb > peakUsedMb) peakUsedMb = mb;
          r(undefined);
        }));
        if (sampling) await new Promise((r) => setTimeout(r, 1500));
      }
    };
    void sample();
    const consume = (chunk) => {
      const text = String(chunk);
      tail = (tail + text).slice(-32768);
      for (const l of text.split(/\r?\n/)) {
        if (!l.trim()) continue;
        lines.push(l);
        if (firstPerfAt == null && l.includes('[tela:perf]')) firstPerfAt = Date.now();
      }
    };
    child.stdout?.on('data', consume);
    child.stderr?.on('data', consume);
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* */ } }, 20 * 60_000);
    child.on('close', (code) => {
      sampling = false;
      clearTimeout(timer);
      const totalMs = Date.now() - started;
      const { perf, stages } = extractPerf(lines);
      resolveRun({ budget, ok: code === 0, code, totalMs, loadMs: firstPerfAt ? firstPerfAt - started : null, peakUsedMb, stages, perf, tail: tail.slice(-1200), args });
    });
    child.on('error', (err) => {
      sampling = false;
      clearTimeout(timer);
      resolveRun({ budget, ok: false, error: err.message, totalMs: Date.now() - started, perf: [], stages: [], args });
    });
  });
}

async function main() {
  const opts = parseProbeArgs(process.argv.slice(2));
  const bin = telaBin();
  if (!bin) throw new Error('找不到 tela.exe（设置 telaFolder 或 TELA_MODELS）');
  const outDir = opts.outDir;
  mkdirSync(outDir, { recursive: true });
  const promptFile = join(outDir, 'probe-prompt.txt');
  writeFileSync(promptFile, opts.prompt, 'utf8');
  /** @type {any[]} */
  const runs = [];
  for (const budget of opts.budgets) {
    const tag = budget.replace(/[^\w]/g, '');
    const out = join(outDir, `out-${tag}.mp4`);
    console.log(`[probe] 开始 vram-budget=${budget} ...`);
    const r = await runOne(opts, budget, bin, promptFile, out);
    console.log(`[probe] budget=${budget} ok=${r.ok} totalMs=${r.totalMs ?? '-'} loadMs=${r.loadMs ?? '-'} peakUsedMb=${r.peakUsedMb ?? '-'}`);
    runs.push(r);
    if (!r.ok) break;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const report = {
    at: new Date().toISOString(),
    bin,
    params: { width: opts.width, height: opts.height, frames: opts.frames, steps: opts.steps, seed: opts.seed, accel: opts.accel, base: opts.base, budgets: opts.budgets },
    runs,
  };
  const jsonPath = join(outDir, `tela-perf-${stamp}.json`);
  const mdPath = join(outDir, `tela-perf-${stamp}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  const md = [
    `# Tela VRAM Budget 基准报告（${report.at}）`,
    '',
    `参数：${report.params.width}x${report.params.height} / ${report.params.frames} 帧 / ${report.params.steps} 步 / seed=${report.params.seed} / base=${report.params.base} / accel=${report.params.accel}`,
    '',
    '| vram-budget | 成功 | 总耗时(ms) | 权重加载 load | 文本编码 enc | 采样 dit | 解码 vae | Tela 自报峰值显存 | 整机峰值显存(MiB) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...runs.map((r) => { const p = (r.perf && r.perf[0]) || {}; return '| ' + r.budget + ' | ' + (r.ok ? '是' : '否') + ' | ' + (r.totalMs ?? '-') + ' | ' + (p.load ?? '-') + ' | ' + (p.enc ?? '-') + ' | ' + (p.dit ?? '-') + ' | ' + (p.vae ?? '-') + ' | ' + (p.peak_vram ?? '-') + ' | ' + (r.peakUsedMb ?? '-') + ' |'; }),
  ].join('\n');
  writeFileSync(mdPath, md, 'utf8');
  console.log(`[probe] 报告：${jsonPath}`);
  console.log(md);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
