// @ts-check
/**
 * 性能中心：这台电脑能跑多快，以及该给本地模型什么参数。探测一次（GPU/显存/内存/CPU），按硬件给“自动档位”，
 * 和用户选的档位/手动参数合成为可执行配置（src/perf-profile.mjs）；不按显卡名写死，换一台机器结果跟着变。
 *
 *   GET  /api/performance          当前硬件、推荐档位、五个档位的模板，以及预览是否要降级（src/preview-budget.mjs）
 *   POST /api/performance/detect   重新探测（换显卡/插内存后不用重启 Studio）
 *
 * 硬件结果缓存 60 秒：设置页反复打开不会反复调 nvidia-smi；prefs 一改，配置立即重算（硬件没变）。
 *
 * 预览的降级决定顺带记在模块里（`effectiveProxyHeight`）：电影页的 swap 是同步的（pages.mjs），它没有机会等一次异步探测，
 * 就读这里最近一次算出的结果。服务端启动时预热一次，/proxies 每次也会刷新它。
 */
import { json, HttpError } from './http.mjs';
import { readPrefs } from './prefs.mjs';
import { inferenceGate } from '../../src/inference-gate.mjs';
import { probeHardware } from '../../src/hardware-probe.mjs';
import { modelRoots } from '../../src/model-registry.mjs';
import { MODES, modePreset, recommendProfile, tierFor } from '../../src/perf-profile.mjs';
import { previewBudgetOf, proxyHeightFor } from '../../src/preview-budget.mjs';

const CACHE_MS = 60_000;
/** @type {{ hardware: any, at: number } | null} */
let cache = null;
/** 最近一次算出的预览预算（含降级决定）；同步读取给 pages.mjs。 @type {ReturnType<typeof previewBudgetOf> | null} */
let previewNow = null;

/** 预览当前该用的代理高度：降级时 540，否则设置里的高度。 */
export function effectiveProxyHeight(/** @type {{ height?: unknown } | null | undefined} */ proxies) {
  return proxyHeightFor(proxies, previewNow);
}

/** @type {Promise<{hardware:any,at:number}>|null} */
let pendingProbe=null;

/** @param {boolean} force */
async function hardwareOf(force) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache;
  /* 模型所在磁盘要按真正的模型库根算；没有配库根时才退回进程目录兜底 */
  const modelPath = modelRoots()[0] ?? process.cwd();
  if (!pendingProbe) pendingProbe=probeHardware({ modelPath }).then(hardware=>{
    cache={hardware,at:Date.now()};
    return cache;
  }).finally(()=>{pendingProbe=null;});
  return pendingProbe;
}

/** 设置页与引擎共用的一份报告：硬件、自动档位、每档模板。 */
export async function performanceReport({ force = false } = {}) {
  const { hardware, at } = await hardwareOf(force);
  const prefs = readPrefs();
  const profile = recommendProfile(hardware, { mode: prefs.perfMode, manual: prefs.perfManual ?? {} });
  const preview = previewBudgetOf(hardware, profile, prefs);
  previewNow = preview;
  const {active,queued}=inferenceGate.snapshot();
  return {
    hardware,
    profile,
    tier: tierFor(hardware?.gpu?.totalVramGb ?? null),
    modes: MODES.map((id) => ({ id, preset: modePreset(id) })),
    preview,
    tasks: { active: active.map(task=>task.kind), queued: queued.map(task=>task.kind) },
    probeAt: at,
    cached: !force,
  };
}

/** 给本地引擎用：只取合好的配置，不需要硬件细节。 */
export async function currentProfile() {
  return (await performanceReport()).profile;
}

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string[]} parts */
export async function performanceRoute(req, res, parts) {
  if (!parts.length && req.method === 'GET') return json(res, 200, await performanceReport());
  if (parts.length === 1 && parts[0] === 'detect' && req.method === 'POST') {
    return json(res, 200, await performanceReport({ force: true }));
  }
  throw new HttpError(404, 'no such thing');
}
