#!/usr/bin/env node
/**
 * 0.6.6 端到端验证（真实 ComfyUI）：状态 → 配置 → 权重下载 → 启动 → 生成 → 取消 → 抠图。
 *
 * 需要一台装了 ComfyUI 与 MOSS-Image 权重的电脑，并已启动 HHAIStudio Studio（安装版或开发版均可）。
 * 端口与 key 默认从 ~/.hhai-studio/run.json 读，也可以用 --origin / --key 指定。
 *
 * 用法（在仓库根目录）：
 *   node qa/e2e/moss-image-e2e.mjs
 *   node qa/e2e/moss-image-e2e.mjs --comfy="D:\ComfyUI_windows_portable" --weights="D:\ComfyUI_windows_portable\ComfyUI\models"
 *   node qa/e2e/moss-image-e2e.mjs --download=vae          只补 VAE（249 MB），验证下载与 sha256
 *   node qa/e2e/moss-image-e2e.mjs --download=all --timeout=3600
 *   node qa/e2e/moss-image-e2e.mjs --skip-cancel --skip-cutout
 *
 * 参数：
 *   --origin=URL        Studio 地址（默认读 run.json，再退到 http://127.0.0.1:4748）
 *   --key=KEY           Studio key（默认读 run.json）
 *   --home=DIR          Studio 的 home（默认 $OPENFILM_HOME 或 ~/.hhai-studio）
 *   --folder=DIR        测试用项目目录（默认 qa/e2e/.tmp/project-<时间>）
 *   --comfy=DIR         ComfyUI 所在目录（给了就写入设置）
 *   --weights=DIR       权重根目录（给了就写入设置；下载需要）
 *   --download=KEYS     vae | dit | clip | all | 逗号组合；只补缺的，默认不下载
 *   --prompt=TEXT       提示词
 *   --ratio=1:1         画幅
 *   --quality=low       low | medium | high | xhigh | max（low = 25 步）
 *   --timeout=SECONDS   单次生成长等待（默认 1200）
 *   --skip-generate / --skip-cancel / --skip-cutout
 *   --keep              保留临时项目
 *
 * 退出码：0 没有 FAIL；1 有 FAIL。SKIP 不算失败（如抠图模型未装）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const hit = argv.find((one) => one === `--${name}` || one.startsWith(`--${name}=`));
  if (!hit) return fallback;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
};
const flag = (name) => argv.includes(`--${name}`);

const home = String(arg('home', process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio')));
const runFile = join(home, 'run.json');
let origin = String(arg('origin', ''));
let key = String(arg('key', ''));
if ((!origin || !key) && existsSync(runFile)) {
  try {
    const run = JSON.parse(readFileSync(runFile, 'utf8'));
    origin ||= String(run.origin || '');
    key ||= String(run.key || '');
  } catch { /* 运行锁正在改写：下面的默认值兜底 */ }
}
origin ||= `http://127.0.0.1:${arg('port', '4748')}`;
origin = origin.replace(/\/+$/, '');

const prompt = String(arg('prompt', 'a red apple on a wooden table, soft window light, product photo'));
const ratio = String(arg('ratio', '1:1'));
const quality = String(arg('quality', 'low'));
const timeoutMs = Math.max(60, Number(arg('timeout', '1200'))) * 1000;
const downloadRaw = arg('download', '');
const download = downloadRaw === true ? 'vae' : String(downloadRaw);
const keep = flag('keep');

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const project = String(arg('folder', join(HERE, '.tmp', `project-${stamp}`)));

const counts = { pass: 0, fail: 0, warn: 0, skip: 0 };
const say = (status, text, detail = '') => {
  const tag = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', skip: 'SKIP' }[status];
  counts[status] += 1;
  const color = { pass: 32, fail: 31, warn: 33, skip: 90 }[status];
  console.log(`\x1b[${color}m  [${tag}]\x1b[0m ${text}`);
  if (detail) console.log(`         ${detail}`);
};
const pass = (text, detail) => say('pass', text, detail);
const fail = (text, detail) => say('fail', text, detail);
const warn = (text, detail) => say('warn', text, detail);
const skip = (text, detail) => say('skip', text, detail);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 一次 Studio 调用；4xx/5xx 也把响应体读回来，交给调用处判断。 */
async function api(path, { method = 'GET', body, signal } = {}) {
  const res = await fetch(origin + path, {
    method,
    signal,
    headers: { 'x-studio-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 有的是空响应或纯文本 */ }
  return { status: res.status, ok: res.ok, json, text };
}

const fileSize = (path) => (existsSync(path) ? statSync(path).size : -1);
const weightList = async () => {
  /* 仓库在就用权重表（文件名、字节、sha256）；在别处跑脚本时退化为只看状态 */
  try {
    const mod = await import(pathToFileURL(join(REPO, 'packages', 'openfilm', 'src', 'local-image-engines.mjs')).href);
    return mod.WEIGHTS;
  } catch { return null; }
};

const WEIGHTS = await weightList();
const weightOf = (name) => (WEIGHTS || []).find((one) => one.key === name) ?? null;

console.log('\x1b[36mHHAIStudio 0.6.6 端到端（MOSS-Image / 抠图）\x1b[0m');
console.log(`\x1b[90m  Studio : ${origin}\x1b[0m`);
console.log(`\x1b[90m  项目   : ${project}\x1b[0m`);

try {
  /* 0. 健康 */
  const health = await api('/api/health');
  if (health.ok && health.json) {
    pass('/api/health', `version=${health.json.version} app=${health.json.app ? 'yes' : 'no'}`);
    if (health.json.version !== '0.6.6') warn('版本不是 0.6.6', `实际 ${health.json.version}`);
  } else {
    fail('/api/health', `HTTP ${health.status}；先启动 HHAIStudio（或设 --origin/--key）`);
  }

  /* 1. 配置（可选） */
  const comfy = String(arg('comfy', ''));
  if (comfy) {
    const put = await api('/api/local-image/folder', { method: 'PUT', body: { path: comfy } });
    if (put.ok) pass('ComfyUI 文件夹已写入', comfy); else fail('ComfyUI 文件夹写入', `HTTP ${put.status} ${put.text.slice(0, 200)}`);
  }
  const weightsDir = String(arg('weights', ''));
  if (weightsDir) {
    const put = await api('/api/local-image/weights', { method: 'PUT', body: { path: weightsDir } });
    if (put.ok) pass('权重文件夹已写入', weightsDir); else fail('权重文件夹写入', `HTTP ${put.status} ${put.text.slice(0, 200)}`);
  }

  /* 2. 状态 */
  let status = (await api('/api/local-image/status')).json;
  if (!status) { fail('/api/local-image/status', '没有返回 JSON'); throw new Error('stop'); }
  const weightText = `dit=${status.weights?.dit} clip=${status.weights?.clip} vae=${status.weights?.vae}`;
  if (status.configured) pass('ComfyUI 已找到', String(status.folder));
  else fail('ComfyUI 未找到', '用 --comfy=... 指定，或在 设置 → 服务 → 本机服务 里选');
  console.log(`\x1b[90m         权重 ${weightText}；根目录 ${status.weightsRoot || '(未设置)'}\x1b[0m`);

  /* 3. 补权重（可选） */
  const wanted = download && download !== 'true'
    ? (download === 'all' ? ['vae', 'dit', 'clip'] : download.split(',').map((one) => one.trim()).filter(Boolean))
    : [];
  for (const name of wanted) {
    const weight = weightOf(name);
    if (!weight) { skip(`未知权重 ${name}`, '可用 vae / dit / clip / all'); continue; }
    if (status.weights?.[name]) { skip(`${name} 已在位`, `${weight.file} ${weight.bytes} 字节`); continue; }
    const started = await api('/api/local-image/download', { method: 'POST', body: { key: name } });
    if (!started.ok) {
      fail(`${name} 下载开始`, `HTTP ${started.status} ${started.text.slice(0, 200)}`);
      continue;
    }
    const deadline = Date.now() + timeoutMs;
    let job = null;
    let lastPct = -1;
    while (Date.now() < deadline) {
      const jobs = (await api('/api/local-image/downloads')).json?.jobs ?? {};
      job = jobs[name] ?? null;
      if (job && job.pct !== lastPct) {
        lastPct = job.pct;
        process.stdout.write(`\r\x1b[90m         ${name}: ${job.pct ?? 0}% (${job.got ?? 0}/${job.total ?? weight.bytes})\x1b[0m   `);
      }
      if (job && ['done', 'failed', 'cancelled'].includes(job.state)) break;
      await sleep(1000);
    }
    process.stdout.write('\r\x1b[K');
    if (job?.state !== 'done') {
      fail(`${name} 下载`, job ? `state=${job.state} ${job.error ?? ''}` : '等超时');
      continue;
    }
    const target = join(status.weightsRoot, name === 'dit' ? 'diffusion_models' : name === 'clip' ? 'text_encoders' : 'vae', weight.file);
    const bytes = fileSize(target);
    if (bytes !== weight.bytes) { fail(`${name} 文件大小`, `${target} 是 ${bytes}，应为 ${weight.bytes}`); continue; }
    const sha = createHash('sha256').update(readFileSync(target)).digest('hex');
    if (sha === weight.sha256) pass(`${name} 下载完整`, `${weight.file} sha256 一致`);
    else fail(`${name} sha256`, `${sha} != ${weight.sha256}`);
  }

  /* 4. 启动 ComfyUI */
  const needsEngine = !flag('skip-generate') || !flag('skip-cancel');
  status = (await api('/api/local-image/status')).json;
  if (!needsEngine) {
    skip('启动 ComfyUI', '生成与取消都已跳过');
  } else if (!status.running) {
    const started = await api('/api/local-image/start', { method: 'POST', body: {} });
    if (started.ok && started.json?.running) pass('ComfyUI 已启动', `端口 ${started.json.port ?? '?'}`);
    else fail('ComfyUI 启动', `HTTP ${started.status} ${started.text.slice(0, 300)}`);
    status = (await api('/api/local-image/status')).json;
  } else {
    pass('ComfyUI 已在运行', `端口 ${status.port ?? '?'}`);
  }
  const usable = Boolean(status?.running && status?.weights && Object.values(status.weights).every(Boolean));
  if (needsEngine && !usable) {
    fail('生成前置条件', `running=${status?.running} ${weightText}`);
    throw new Error('stop');
  }

  /* 5. 项目 */
  mkdirSync(project, { recursive: true });
  const film = join(project, 'film.html');
  if (!existsSync(film)) {
    let html = '';
    try {
      const mod = await import(pathToFileURL(join(REPO, 'packages', 'openfilm', 'src', 'film-doc.mjs')).href);
      html = mod.filmHtml({ tracks: [] });
    } catch {
      html = '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>E2E</title></head><body><div id="stage"></div></body></html>\n';
    }
    writeFileSync(film, html);
  }
  pass('测试项目', project);

  const get = async (verb, args, { signal } = {}) => {
    const res = await fetch(origin + '/api/get', {
      method: 'POST',
      signal,
      headers: { 'x-studio-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ folder: project, verb, args, via: 'local', yes: true }),
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* 下面按纯文本处理 */ }
    if (!res.ok || !body?.ok) {
      throw Object.assign(new Error(body?.text ?? body?.error ?? `Studio answered ${res.status}`), { status: res.status, reason: body?.reason });
    }
    return body.text ? JSON.parse(body.text) : {};
  };

  const runState = async (taskId) => (await api(`/api/local-image/runs/${encodeURIComponent(taskId)}`)).json;

  /* 6. 生成 */
  if (!flag('skip-generate')) {
    const taskId = `e2e-${stamp}-gen`;
    const out = `e2e-moss-${stamp}`;
    const began = Date.now();
    let receipt = null;
    const ticker = setInterval(async () => {
      const run = await runState(taskId).catch(() => null);
      if (run && run.pct != null) process.stdout.write(`\r\x1b[90m         生成中 ${run.pct}%\x1b[0m   `);
    }, 2000);
    try {
      receipt = await get('image', { out, prompt, ratio, quality, taskId });
      clearInterval(ticker);
      process.stdout.write('\r\x1b[K');
      const src = String(receipt?.src ?? '');
      const made = src ? join(project, src) : '';
      const bytes = made ? fileSize(made) : -1;
      if (bytes > 8) {
        const head = readFileSync(made).subarray(0, 8);
        const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
        if (png) pass('生成一张图', `${src}  ${(bytes / 1024).toFixed(0)} KB  ${((Date.now() - began) / 1000).toFixed(0)}s`);
        else warn('生成文件不是 PNG', src);
      } else {
        fail('生成结果文件', src ? `${src} 不存在或为空` : `回执没有 src：${JSON.stringify(receipt)}`);
      }
      globalThis.__lastImage = src || '';
    } catch (e) {
      clearInterval(ticker);
      process.stdout.write('\r\x1b[K');
      fail('生成一张图', e instanceof Error ? e.message : String(e));
    }
  } else {
    skip('生成一张图', '--skip-generate');
  }

  /* 7. 取消 */
  if (!flag('skip-cancel')) {
    const taskId = `e2e-${stamp}-cancel`;
    const controller = new AbortController();
    const running = get('image', { out: `e2e-cancel-${stamp}`, prompt, ratio, quality, taskId }, { signal: controller.signal })
      .catch(() => null);
    const seen = Date.now() + 120000;
    let run = null;
    while (Date.now() < seen) {
      run = await runState(taskId).catch(() => null);
      if (run) break;
      await sleep(700);
    }
    if (!run) {
      warn('取消生成', 'ComfyUI 没在 120s 内进入 running，取消路径未走到');
    } else {
      await sleep(2000);
      controller.abort();
      await running;
      const till = Date.now() + 120000;
      let state = null;
      while (Date.now() < till) {
        state = (await runState(taskId).catch(() => null))?.state ?? null;
        if (state === 'cancelled') break;
        await sleep(700);
      }
      if (state === 'cancelled') pass('取消生成', '任务停在 cancelled，可继续下一次');
      else fail('取消生成', `2 分钟后状态是 ${state ?? '(没有)'}`);
      await sleep(1000);
    }
  } else {
    skip('取消生成', '--skip-cancel');
  }

  /* 8. 抠图 */
  if (!flag('skip-cutout')) {
    const models = (await api('/api/local-models')).json?.models ?? [];
    const cut = models.find((one) => one.id === 'birefnet-lite');
    const src = globalThis.__lastImage || '';
    if (!cut || cut.installed === false || cut.on === false) {
      skip('抠图', 'birefnet-lite 未安装或已关闭（设置 → 模型 里打开后重跑）');
    } else if (!src) {
      skip('抠图', '本次没有可用的输入图（--skip-generate）');
    } else {
      const began = Date.now();
      try {
        const receipt = await get('cutout', {
          src,
          out: `${src.split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'e2e'}-cutout`,
          feather: 0.02,
          taskId: `e2e-${stamp}-cut`,
        });
        const made = receipt?.src ? join(project, receipt.src) : '';
        if (made && fileSize(made) > 8) {
          pass('抠图', `${receipt.src}  保留 ${receipt.kept ?? '?'}  ${((Date.now() - began) / 1000).toFixed(0)}s`);
        } else {
          fail('抠图结果文件', `${receipt?.src ?? '(无 src)'} 不存在或为空`);
        }
      } catch (e) {
        fail('抠图', e instanceof Error ? e.message : String(e));
      }
    }
  } else {
    skip('抠图', '--skip-cutout');
  }
} catch (e) {
  if (!(e instanceof Error) || e.message !== 'stop') fail('脚本异常', e instanceof Error ? e.message : String(e));
} finally {
  if (!keep) rmSync(project, { recursive: true, force: true });
  else console.log(`\x1b[90m  保留项目：${project}\x1b[0m`);
  console.log(`\nPASS=${counts.pass}  FAIL=${counts.fail}  WARN=${counts.warn}  SKIP=${counts.skip}`);
  /* 不调用 process.exit：Windows 上退出时还有未收完的 fetch 句柄会触发 libuv 断言 */
  process.exitCode = counts.fail > 0 ? 1 : 0;
}
