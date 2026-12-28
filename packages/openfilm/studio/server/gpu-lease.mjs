// @ts-check
/**
 * 一张显卡，同一时刻只租给一个引擎（任务书 T1 / T2）。
 *
 * 12 GB 的卡放不下「图片 MOSS（编码器 7 GB + DiT 5.8 GB）」与「ACE 语言模型 4.7 GB + DiT + 解码器」两套权重：
 * 两边都常驻时 ComfyUI 只能把权重换到共享内存，`Model Initializing` 从 45 秒变成十分钟以上，采样也被拖慢，
 * 而两边都还会报「显存不足」。所以跨引擎互斥：谁先开工谁拿卡，另一个引擎在开工前被真正卸载（不是等 GC）。
 *
 *   comfy  ComfyUI 那一个 Python 进程（出图 / 视频 / 超分共用）
 *   ace    ACE-Music V1 Flash 服务（语言模型、DiT、解码器都在这一侧）
 *   tela   Tela 的 H3 出片（每个任务一个进程，跑完即退——见下）
 *
 * 两个动作：
 *   claim(engine)   拿到卡；卡在别的引擎手里就先把对方卸掉（`/free` 或 `/api/shutdown`），再交接
 *   finishJob(engine)  一次任务收尾，按偏好决定要不要立刻把卡还回去（prefs.releaseAfterJob）
 *
 * Tela 是这一套里的特例：它没有常驻服务，一个任务一个 `tela.exe`，进程退出时显存已经还给系统了。
 * 所以它只需要「开工前把别人请走」，收尾时没有东西可卸——`finishJob('tela')` 直接把卡记为空的。
 *
 * 本模块自己不认路径、不认端口、不读偏好：卸载动作与偏好查询由 server.mjs 在启动时注入（bindEngineLease），
 * 这样 moss.mjs / ace-music.mjs 都能 import 它而不形成循环依赖。
 */

import { globalResourceBroker } from '../../src/resource-broker.mjs';

/** @typedef {'comfy' | 'ace' | 'tela' | 'audiocpp-local' | 'breeze'} Engine */
/** @type {Record<string, number>} */
const WARM_ESTIMATE_MB = { comfy: 8000, ace: 9000, 'audiocpp-local': 10000, breeze: 7500 };
/** @type {Engine[]} */
export const ENGINES = ['comfy', 'ace', 'tela', 'audiocpp-local', 'breeze'];
/** @type {Record<Engine, string>} */
const ENGINE_LABEL = { comfy: 'ComfyUI（图片/视频）', ace: 'ACE 音乐', tela: 'Tela 视频', 'audiocpp-local': '本地语音引擎', breeze: 'Breeze 配音' };

/** 卡现在在谁手里；空串＝没人占（模型可能还热着） */
let holder = /** @type {Engine | ''} */ ('');

/** 所有交接排在同一条链上：两个请求同时到达时，后一个等前一个真的卸完再上 */
let chain = /** @type {Promise<unknown>} */ (Promise.resolve());

/** 常驻 audiocpp_server 默认卸载器：读状态文件调 `/v1/models/unload` 卸权重、不杀进程。未 bindEngineLease 的 CLI 进程也安全。 */
const defaultUnloadAudiocppLocal = () => import('../../src/local-audio-server.mjs').then((m) => m.unloadLocalAudioModels());

/** 各引擎的卸载动作，由 server.mjs 注入 @type {Record<Engine, null | (() => Promise<unknown>)>} */
const unloaders = {
  comfy: /** @type {null | (() => Promise<unknown>)} */ (null),
  ace: /** @type {null | (() => Promise<unknown>)} */ (null),
  tela: /** @type {null | (() => Promise<unknown>)} */ (null),
  'audiocpp-local': /** @type {null | (() => Promise<unknown>)} */ (defaultUnloadAudiocppLocal),
  breeze: /** @type {null | (() => Promise<unknown>)} */ (null),
};

/** 'idle' 档用的空闲计时（引擎自己有现成机制的用它，没有的用下面的通用计时） */
const idleAt = new Map();
/** @type {Record<Engine, null | (() => void)>} */
const idleHooks = { comfy: null, ace: null, tela: null, 'audiocpp-local': null, breeze: null };

let logger = (/** @type {string} */ _line) => {};
let modeOf = () => 'idle';
let idleMsOf = () => 15 * 60 * 1000;

/**
 * 接上卸载动作与偏好。可重复调用（后一次覆盖前一次），server.mjs 启动时调一次即可。
 * @param {{ unloadComfy?: () => Promise<unknown>, unloadAce?: () => Promise<unknown>,
 *   unloadTela?: () => Promise<unknown>, unloadAudiocppLocal?: () => Promise<unknown>, unloadBreeze?: () => Promise<unknown>,
 *   idleComfy?: () => void, idleAce?: () => void,
 *   log?: (line: string) => void, mode?: () => string, idleMs?: () => number }} [bindings]
 */
export function bindEngineLease(bindings = {}) {
  if (bindings.unloadComfy) unloaders.comfy = bindings.unloadComfy;
  if (bindings.unloadAce) unloaders.ace = bindings.unloadAce;
  /* Tela 的「卸载」是收尸，不是放显存：正常路径上进程早退了，只有被取消/超时的残留才需要杀 */
  if (bindings.unloadTela) unloaders.tela = bindings.unloadTela;
  if (bindings.unloadAudiocppLocal) unloaders['audiocpp-local'] = bindings.unloadAudiocppLocal;
  if (bindings.unloadBreeze) unloaders.breeze = bindings.unloadBreeze;
  if (bindings.idleComfy) idleHooks.comfy = bindings.idleComfy;
  if (bindings.idleAce) idleHooks.ace = bindings.idleAce;
  if (bindings.log) logger = bindings.log;
  if (bindings.mode) modeOf = bindings.mode;
  if (bindings.idleMs) idleMsOf = bindings.idleMs;
  const broker = globalResourceBroker();
  if (broker) {
    broker.registerEvictor('comfy', async () => { await releaseEngine('comfy'); });
    broker.registerEvictor('ace', async () => { await releaseEngine('ace'); });
    broker.registerEvictor('audiocpp-local', async () => { await releaseEngine('audiocpp-local'); });
    broker.registerEvictor('breeze', async () => { await releaseEngine('breeze'); });
  }
}

/** 卡片现在租给谁（'' 表示空着）。 @returns {Engine | ''} */
export const leaseHolder = () => holder;

/** 给状态页 / 自检看的一眼。 */
export function leaseState() {
  return {
    holder,
    mode: modeOf(),
    bound: { comfy: Boolean(unloaders.comfy), ace: Boolean(unloaders.ace), tela: Boolean(unloaders.tela), 'audiocpp-local': Boolean(unloaders['audiocpp-local']), breeze: Boolean(unloaders.breeze) },
  };
}

/**
 * 一次任务属于哪个引擎：出图/视频/超分在 ComfyUI 那边，音乐/音效/配音在 ACE 那边。
 * 视频是个例外——同一支片可能由 Tela 出，也可能由 ComfyUI 出，看模型自己带的 engine。
 * @param {string} kind @param {string} [engine] 模型声明的引擎（'tela' 时视频归 Tela）
 */
export function engineOfKind(kind, engine) {
  if (kind === 'music' || kind === 'sfx') return 'ace';
  /* 只有视频这一支会被 Tela 接走：图片（MOSS / Ideogram）和超分永远是 ComfyUI 那边的 */
  if (kind === 'video' && engine === 'tela') return 'tela';
  return 'comfy';
}

function reportWarmToBroker(/** @type {Engine} */ engine) {
  globalResourceBroker()?.reportWarm(engine, WARM_ESTIMATE_MB[engine] ?? 6000);
}

/** 取消某个引擎还没到点的空闲卸载。 @param {Engine} engine */
function cancelIdle(engine) {
  const timer = idleAt.get(engine);
  if (timer === undefined) return;
  clearTimeout(timer);
  idleAt.delete(engine);
}

/** 排一次空闲卸载：多久没有新任务就还卡。
 * @param {Engine} engine @param {number} [ms] 省略时用 prefs.mossIdleReleaseMs（'idle' 档） */
function scheduleIdle(engine, ms) {
  cancelIdle(engine);
  reportWarmToBroker(engine);
  const hook = idleHooks[engine];
  if (hook) { hook(); return; }
  const wait = ms ?? Number(idleMsOf());
  if (!Number.isFinite(wait) || wait <= 0) { void releaseEngine(engine); return; }
  const timer = setTimeout(() => {
    void serialized(async () => {
      if (idleAt.get(engine) !== timer || holder !== engine) return;
      await unloadEngine(engine);
    });
  }, wait);
  timer.unref?.();
  idleAt.set(engine, timer);
}

/* ACE 动态保温（用户拍板）：'always' 档不再机械等固定 60 s 冷却就关服，而是按 prefs.mossIdleReleaseMs 保温——
 * 空档没有别的引擎来抢卡就一直留着热模型（免掉 30 s～90 s 冷启）；一旦出图/视频/Tela 来 claim，
 * claimEngine 立刻把它真正停掉再交接（绝不和别人同时占显存）。若用户在设置里把空闲释放调短，保温也跟着变短。 */

/**
 * All ownership changes, including idle timers, share the claim queue.
 * @template T
 * @param {() => Promise<T>} work
 */
function serialized(work) {
  const task = chain.then(work);
  chain = task.then(() => {}, () => {});
  return task;
}

/** @param {Engine} engine */
export function releaseEngine(engine) {
  return serialized(() => unloadEngine(engine));
}

/** Reserve an already owned, idle engine without evicting another engine.
 * The synchronous guard and reservation run inside the same ownership queue.
 * @param {Engine} engine @param {()=>boolean} reserve */
export function retainForWarmup(engine,reserve) {
  return serialized(async () => {
    if (holder !== engine || modeOf() === 'always' || !reserve()) return false;
    cancelIdle(engine);
    return true;
  });
}

/** @param {Engine} engine */
async function unloadEngine(engine) {
  cancelIdle(engine);
  const unload = unloaders[engine];
  if (!unload) return { released: false, reason: 'no-unloader' };
  globalResourceBroker()?.clearWarm(engine);
  try {
    const said = await unload();
    const box = said && typeof said === 'object' ? /** @type {{ released?: unknown, reason?: unknown }} */ (said) : null;
    if (box && 'released' in box && !box.released && box.reason !== 'not-running') {
      return { released: false, reason: String(box.reason ?? 'failed') };
    }
    if (holder === engine) holder = '';
    logger(`gpu lease: ${engine} released`);
    return { released: true };
  } catch (e) {
    logger(`gpu lease: ${engine} release failed: ${e instanceof Error ? e.message : String(e)}`);
    return { released: false, reason: 'failed' };
  }
}

/**
 * 拿卡：同一引擎直接开工（模型本来就热着）；别的引擎拿着就先卸掉它。
 * 排在同一条链上，所以并发请求不会出现「两边都以为自己独占」。
 * @param {Engine} engine
 * @returns {Promise<{ engine: Engine, from: Engine | '', switched: boolean }>}
 */
export async function claimEngine(engine) {
  return serialized(async () => {
    const from = holder;
    cancelIdle(engine);
    if (from === engine) return { engine, from, switched: false };
    if (from) {
      logger(`gpu lease: ${engine} needs the card, unloading ${from} first`);
      const result = await unloadEngine(from);
      if (!result.released) throw new Error(`显卡仍由 ${from}（${ENGINE_LABEL[from] ?? from}）使用（${result.reason}），请等待当前任务结束或释放模型后重试。`);
    }
    holder = engine;
    if (from) logger(`gpu lease: ${engine} holds the card now`);
    return { engine, from, switched: Boolean(from) };
  });

}

/**
 * 一次任务做完了：按 prefs.releaseAfterJob 决定这张卡怎么还。
 *   always  立刻卸载，显存还给系统——下一张图/下一首歌重新加载
 *   idle（默认）   先留着，空闲到点（prefs.mossIdleReleaseMs）再卸
 *   never          一直留着，直到切到另一个引擎
 * @param {Engine} engine
 */
export async function finishJob(engine) {
  const mode = modeOf();
  if (holder !== engine) return { released: false, mode };
  /* Tela 跑完就退，卡上什么都没剩：既没有 /free 可发，也不该进空闲计时（'never' 也留不住一个不存在的进程）。
     这里只把租约标记清掉，让下一个引擎不必先去「卸载」一个根本不存在的 Tela。 */
  if (engine === 'tela') { await releaseEngine('tela'); return { released: true, mode }; }
  if (mode === 'never') return { released: false, mode };
  if (mode === 'idle') { scheduleIdle(engine); return { released: false, mode } }
  /* 'always'：ComfyUI 的 /free 只清显存、当下就卸；ACE 与常驻 audiocpp_server 走动态保温，有重任务抢卡时由 claimEngine 立即卸载 */
  if (engine === 'ace' || engine === 'audiocpp-local' || engine === 'breeze') { scheduleIdle(engine, idleMsOf()); return { released: false, mode } }
  return { ...(await releaseEngine(engine)), mode };
}

/** 进程退出前把计时器清干净（dispose 用）。 */
export function disposeEngineLease() {
  for (const engine of ENGINES) { cancelIdle(engine); globalResourceBroker()?.clearWarm(engine); }
  holder = '';
}
