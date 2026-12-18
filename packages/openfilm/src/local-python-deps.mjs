// @ts-check
/**
 * 运行时的 Python 加速依赖，按需装：ComfyUI 运行时里已经有 torch，但没有 onnxruntime-gpu（人声分离、部分节点的
 * GPU 推理靠它；缺了能跑，只是慢很多）。这里给出「缺什么、装没装、点一下装」的三件事，装到哪个解释器由调用方
 * 指定——永远是那台电脑上 ComfyUI 自己的 python_embeded，不碰系统 Python。
 *
 * 线路国内优先，逐条试，第一条成功就停：
 *
 *   0) 随包带的离线 wheel（存在就先用，全程不联网；也给断网机器留一条路）
 *   1) 上海交大镜像  → 2) 华为云  → 3) 清华  → 4) 阿里云  → 5) PyPI 官方
 *
 * 一律 `--only-binary=:all:`：没有 C 编译器的机器不许现场编译（否则报一屏红字）。装完再探一次，探到才算成。
 * 取消只停当前这一条（`.partial` 不适用于 pip），下一次点安装从头再来。
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalError } from './local-errors.mjs';

/** pip 的线路，国内镜像在前，官方垫底。 */
export const PIP_MIRRORS = [
  { id: 'sjtu', label: '上海交大镜像（国内）', index: 'https://mirrors.sjtug.sjtu.edu.cn/pypi/web/simple' },
  { id: 'huawei', label: '华为云镜像（国内）', index: 'https://repo.huaweicloud.com/repository/pypi/simple' },
  { id: 'tsinghua', label: '清华镜像（国内）', index: 'https://pypi.tuna.tsinghua.edu.cn/simple' },
  { id: 'aliyun', label: '阿里云镜像（国内）', index: 'https://mirrors.aliyun.com/pypi/simple' },
  { id: 'pypi', label: 'PyPI 官方', index: 'https://pypi.org/simple' },
];

/**
 * 要按需装的包，一条一条来。`module` 是探测时 import 的名字，`spec` 钉死版本（装出来和实测过的一致）。
 * 钉 1.32.0：这是 2026-12 本机验证过、能和 torch 2.9.1+cu130 一起工作的那一版。
 */
export const PY_DEPS = [
  {
    id: 'onnxruntime-gpu', spec: 'onnxruntime-gpu==1.32.0', module: 'onnxruntime', bytes: 163 * 1024 ** 2,
    label: 'onnxruntime-gpu（GPU 推理加速）',
    why: '人声分离、部分加速节点的 CUDA 推理用它。缺了也能出活，只是回落到 CPU，慢好几倍。',
  },
];

/** @typedef {{ state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled', dep: string, attempt: number,
 *   attempts: number, mirror: string, line: string, message?: string }} DepsJob */

/** @type {DepsJob | null} */
let job = null;
/** @type {AbortController | null} */
let running = null;
let busy = false;

/** 安装任务当前的样子（本会话没点过就是 null）。 */
export const depsJob = () => job;

/** 停掉正在跑的 pip（只停这一条线路）。 */
export function cancelDep() {
  running?.abort();
}

/**
 * 随包带的离线 wheel 目录：开发时是仓库里的 dist/t4/wheels，打包后在 resources/t4/wheels，
 * 也认环境变量 HHAI_PIP_WHEELS（放 U 盘、内网共享都行）。不存在就是空串。
 * @returns {string}
 */
export function wheelsDir() {
  const env = typeof process.env.HHAI_PIP_WHEELS === 'string' ? process.env.HHAI_PIP_WHEELS.trim() : '';
  if (env && existsSync(env)) return env;
  const here = fileURLToPath(new URL('.', import.meta.url)); /* packages/openfilm/src/ */
  /** @type {string[]} */
  const tries = [
    typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 't4', 'wheels') : '',
    join(here, '..', '..', '..', 'dist', 't4', 'wheels'),
    join(homedir(), '.hhai-studio', 'wheels'),
  ];
  return tries.find((one) => one && existsSync(one)) ?? '';
}

/** 离线 wheel 目录里有什么（给设置页显示「离线包可用/不可用」）。@param {string} [dir] */
export function wheelsInfo(dir = wheelsDir()) {
  if (!dir) return { dir: '', count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  try {
    for (const one of readdirSync(dir)) {
      if (!one.toLowerCase().endsWith('.whl')) continue;
      count += 1;
      try { bytes += statSync(join(dir, one)).size; } catch { /* 读不到就不算 */ }
    }
  } catch { /* 目录不可读按空处理 */ }
  return { dir, count, bytes };
}

/**
 * 探一次解释器里这几个包在不在。脚本只认标记行，Python 自己的警告不会混进来。
 * @param {string} python
 * @param {(file: string, args: string[], seen: { signal?: AbortSignal, onLine?: (line: string) => void }) => Promise<{ code: number, out: string, error?: string }>} run
 */
async function probe(python, run) {
  const modules = PY_DEPS.map((one) => one.module);
  const script = [
    'import json, importlib',
    `want = ${JSON.stringify(modules)}`,
    'out = {}',
    'for name in want:',
    '    try:',
    '        mod = importlib.import_module(name)',
    '    except Exception:',
    '        out[name] = None',
    '        continue',
    '    try:',
    '        prov = list(mod.get_available_providers())',
    '    except Exception:',
    '        prov = []',
    '    out[name] = {"version": getattr(mod, "__version__", None), "providers": prov}',
    'print("HHAI_DEPS " + json.dumps(out))',
  ].join('\n');
  const seen = await run(python, ['-c', script], {});
  const line = seen.out.split(/\r?\n/).reverse().find((one) => one.startsWith('HHAI_DEPS '));
  if (!line) return null;
  try { return /** @type {Record<string, { version?: string | null, providers?: string[] } | null>} */ (JSON.parse(line.slice(10))); }
  catch { return null; }
}

/**
 * 依赖现状：解释器在不在、每个包装没装、能用的加速后端、随包 wheel 有没有、以及本会话的安装任务。
 * @param {string} python
 * @param {(file: string, args: string[], seen: { signal?: AbortSignal, onLine?: (line: string) => void }) => Promise<{ code: number, out: string, error?: string }>} [run]
 */
export async function depsState(python, run = runProcess) {
  const found = python ? await probe(python, run) : null;
  return {
    python: python || '',
    pythonOk: Boolean(python) && found !== null,
    deps: PY_DEPS.map((one) => {
      const seen = found?.[one.module] ?? null;
      return {
        id: one.id, spec: one.spec, label: one.label, why: one.why, bytes: one.bytes,
        installed: Boolean(seen),
        version: seen?.version ?? null,
        providers: seen?.providers ?? [],
      };
    }),
    mirrors: PIP_MIRRORS.map(({ id, label }) => ({ id, label })),
    wheels: wheelsInfo(),
    job,
  };
}

/**
 * 跑一个子进程，把输出按行交出去（给设置页看最后一行；也进日志）。
 * @param {string} file @param {string[]} args
 * @param {{ signal?: AbortSignal, onLine?: (line: string) => void }} seen
 */
export function runProcess(file, args, { signal, onLine }) {
  return new Promise((resolve) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child;
    try {
      child = spawn(file, args, { windowsHide: true });
    } catch (e) {
      resolve({ code: -1, out: '', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    let out = '';
    let buf = '';
    const eat = (/** @type {Buffer} */ chunk) => {
      const text = chunk.toString('utf8');
      out += text;
      buf += text;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const one of lines) if (one.trim()) onLine?.(one.trim());
    };
    child.stdout?.on('data', eat);
    child.stderr?.on('data', eat);
    const stop = () => { try { child.kill(); } catch { /* 已经结束 */ } };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (e) => {
      signal?.removeEventListener('abort', stop);
      resolve({ code: -1, out, error: e.message });
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (buf.trim()) onLine?.(buf.trim());
      resolve({ code: typeof code === 'number' ? code : -1, out });
    });
  });
}

/** @param {Partial<DepsJob>} patch */
function mark(patch) {
  if (job) job = { ...job, ...patch };
}

/**
 * 装一个依赖：先离线 wheel，再按国内镜像 → 官方的顺序，一条不成就换下一条；装完再探一次，探到才算成。
 * @param {{ python: string, id?: string, wheels?: string, signal?: AbortSignal,
 *   run?: (file: string, args: string[], seen: { signal?: AbortSignal, onLine?: (line: string) => void }) =>
 *     Promise<{ code: number, out: string, error?: string }> }} asked
 */
export async function installDep({ python, id = 'onnxruntime-gpu', wheels = wheelsDir(), signal, run = runProcess }) {
  const dep = PY_DEPS.find((one) => one.id === id);
  if (!dep) throw new LocalError('bad-request', `不认识这个依赖：${id || '（空）'}。`, '刷新设置页再点一次。');
  if (!python) {
    throw new LocalError('engine-missing', '还没有 ComfyUI 运行时，不知道往哪个 Python 里装。',
      '先装 ComfyUI 运行时（设置 → 服务 → 本机服务 里的「安装 ComfyUI 运行时」），再回来装依赖。');
  }
  if (busy) throw new LocalError('busy', '上一次安装还没结束。', '等它结束再点。');

  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  busy = true;
  running = controller;

  /** @type {{ label: string, args: string[] }[]} */
  const picks = [];
  if (wheels && existsSync(wheels)) picks.push({ label: '随包离线 wheel', args: ['--no-index', '--find-links', wheels] });
  for (const one of PIP_MIRRORS) picks.push({ label: one.label, args: ['-i', one.index] });

  /** @type {DepsJob} */
  const started = { state: 'running', dep: dep.id, attempts: picks.length, attempt: 0, mirror: '', line: '' };
  job = started;
  let first = /** @type {string | null} */ (null);
  try {
    for (const [at, pick] of picks.entries()) {
      if (controller.signal.aborted) {
        throw new LocalError('cancelled', '安装被停掉了。', '再点一次会重新开始。');
      }
      mark({ attempt: at + 1, mirror: pick.label, line: '' });
      const made = await run(python, [
        '-m', 'pip', 'install', '--no-cache-dir', '--disable-pip-version-check', '--only-binary=:all:',
        ...pick.args, dep.spec,
      ], {
        signal: controller.signal,
        onLine: (line) => mark({ line }),
      });
      if (controller.signal.aborted) throw new LocalError('cancelled', '安装被停掉了。', '再点一次会重新开始。');
      if (made.code === 0) {
        const now = await depsState(python, run);
        const mine = now.deps.find((one) => one.id === dep.id);
        if (mine?.installed) {
          mark({ state: 'done', line: '', mirror: pick.label });
          return { ...now, job };
        }
        first = first ?? `${pick.label}：装完还是 import 不到 ${dep.module}`;
        continue;
      }
      first = first ?? `${pick.label}：${(made.error || job.line || `pip 退出码 ${made.code}`).slice(0, 400)}`;
    }
    throw new LocalError('deps-failed', `没装上 ${dep.label}。`,
      `第一条线路的报错：${first ?? '没有可用线路'}。检查网络或稍后再试；公司网络挡 pip 时，把 wheel 放进离线目录再装。`);
  } catch (e) {
    const cancelled = controller.signal.aborted || (e instanceof LocalError && e.code === 'cancelled');
    const err = e instanceof LocalError ? e
      : new LocalError('deps-failed', `装 ${dep.label} 失败：${e instanceof Error ? e.message : String(e)}`,
        '检查网络后重试；反复失败就改用离线 wheel。');
    mark({ state: cancelled ? 'cancelled' : 'failed', message: err.message });
    throw err;
  } finally {
    busy = false;
    if (running === controller) running = null;
    signal?.removeEventListener('abort', stop);
  }
}
