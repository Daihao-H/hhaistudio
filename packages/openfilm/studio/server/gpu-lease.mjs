// @ts-check
/**
 * 一张显卡上的引擎租约（任务书 T1 / T2），2026-12-29 起按显存容量决定「互斥还是共存」。
 *
 * 12 GB 的卡放不下「图片 MOSS（编码器 7 GB + DiT 5.8 GB）」与「ACE 语言模型 4.7 GB + DiT + 解码器」两套权重：
 * 两边都常驻时 ComfyUI 只能把权重换到共享内存，`Model Initializing` 从 45 秒变成十分钟以上，采样也被拖慢，
 * 而两边都还会报「显存不足」。所以这种卡上仍是跨引擎互斥：谁先开工谁拿卡，另一个引擎在开工前被真正卸载。
 *
 * 48 GB 的卡装得下两家（估算合计 18 GB ≪ 47 GB），切引擎时再卸一遍只是白付一次 30–90 s 的冷启。
 * 于是同一张卡可以有多个持有者（`holders`），新引擎来时要先算一次容量（canShareCard）：
 * 装得下就加入、谁也不卸；装不下才走老的「先卸后交接」。12 GB 永远装不下，行为与从前一致。
 *
 *   comfy  ComfyUI 那一个 Python 进程（出图 / 视频 / 超分共用）
 *   ace    ACE-Music V1 Flash 服务（语言模型、DiT、解码器都在这一侧）
 *   tela   Tela 的 H3 出片（每个任务一个进程，跑完即退——见下；不参与共存）
 *
 * 两个动作：
 *   claim(engine)   拿到卡；容量不够而卡在别的引擎手里时，先把对方卸掉（`/free` 或 `/api/shutdown`），再交接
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

/**
 * 卡现在在谁手里。有序：最后一位是刚拿到卡的（leaseHolder() 仍返回它，老调用点不用改）；
 * 前面的几台是「显存装得下、被允许留着」的常驻引擎（见下面的 canShareCard）。
 * 空数组＝没人占（模型可能还热着）。
 * @type {Engine[]}
 */
let holders = /** @type {Engine[]} */ ([]);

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

/** 卡片现在租给谁（'' 表示空着）：最后一位拿到卡的引擎。 @returns {Engine | ''} */
export const leaseHolder = () => holders[holders.length - 1] ?? '';

/** 这张卡现在一台引擎都没占着。 @returns {boolean} */
export const leaseHeld = () => holders.length > 0;

/** 某引擎此刻是否在租约里（可能是最后拿到卡的那位，也可能是被允许共存的常驻者）。
 *  卸载/空闲判断该用这个，不要用 `leaseHolder() === x`——大卡共存时 x 可能不是最后一位。
 *  @param {Engine} engine */
export const holdsLease = (/** @type {Engine} */ engine) => holders.includes(engine);

/** 此刻占着卡的所有引擎（最后一位是刚拿到卡的）。 @returns {Engine[]} */
export const leaseHolders = () => [...holders];

/** 给状态页 / 自检看的一眼。 */
export function leaseState() {
  return {
    holder: leaseHolder(),
    holders: [...holders],
    shared: holders.length > 1,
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
      if (idleAt.get(engine) !== timer || !holdsLease(engine)) return;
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

/**
 * 只把租约持有者清掉，不调卸载器（避免引擎内部停止路径反向调用卸载器造成重入）。
 * 引擎自己停完服务后用它还卡；外部交接仍走 releaseEngine。
 * @param {Engine} engine
 */
export function releaseLeaseHolder(engine) {
  return serialized(async () => {
    cancelIdle(engine);
    globalResourceBroker()?.clearWarm(engine);
    holders = holders.filter((one) => one !== engine);
    return { released: true };
  });
}

/**
 * 一键卸载全部空闲引擎：逐个走既有卸载器（在跑任务的引擎返回 busy，不强杀）。
 * @returns {Promise<{ engines: { engine: Engine, released: boolean, reason: string | null }[], holder: Engine | '', holders: Engine[] }>}
 */
export async function releaseAllIdle() {
  const engines = [];
  for (const engine of ENGINES) {
    const r = await releaseEngine(engine);
    engines.push({ engine, released: r.released, reason: /** @type {string | null} */ (r.reason ?? null) });
  }
  return { engines, holder: leaseHolder(), holders: [...holders] };
}

/** Reserve an already owned, idle engine without evicting another engine.
 * The synchronous guard and reservation run inside the same ownership queue.
 * 只有「这张卡眼下只归它一台」时才算预留：大卡共存时别的引擎也在用卡，不能替它独占。
 * @param {Engine} engine @param {()=>boolean} reserve */
export function retainForWarmup(engine,reserve) {
  return serialized(async () => {
    if (holders.length !== 1 || holders[0] !== engine || modeOf() === 'always' || !reserve()) return false;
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
    /* 'not-running' / 'external-service' 都是「那边根本没在跑」：租约残留要清掉，不能当成占用方留在 holder 上。
       只有 'busy'（活动任务在跑）才算真的卸不掉、保留 holder。 */
    if (box && 'released' in box && !box.released && box.reason !== 'not-running' && box.reason !== 'external-service') {
      return { released: false, reason: String(box.reason ?? 'failed') };
    }
    holders = holders.filter((one) => one !== engine);
    logger(`gpu lease: ${engine} released`);
    return { released: true };
  } catch (e) {
    logger(`gpu lease: ${engine} release failed: ${e instanceof Error ? e.message : String(e)}`);
    return { released: false, reason: 'failed' };
  }
}

/** 目标引擎估算峰值显存（MB）；Tela 是一次一个进程、无常驻权重，给保守兜底值。 */
function estimateMb(/** @type {Engine} */ engine) {
  return WARM_ESTIMATE_MB[engine] ?? 6000;
}

/** 共用一张卡时留的余量（MB）：桌面合成、驱动开销、其它进程。 */
const SHARE_MARGIN_MB = 1024;

/** 这张卡的可用显存上限（MB）：账本上的真实总显存减系统预留；账本不可用时 0＝「不知道」。 */
function cardBudgetMb() {
  const snapshot = globalResourceBroker()?.snapshot();
  if (!snapshot) return 0;
  const total = Number(snapshot.totalVramMb);
  if (!(total > 0)) return 0;
  return Math.max(0, total - Number(snapshot.systemReserveMb ?? 0));
}

/**
 * 大卡共存（方案书 P2-1）：两台引擎的估算峰值之和 + 余量装得进这张卡，就谁都不用卸。
 *
 * 12 GB 卡：comfy 8 + ace 9 + 1 = 18 GB > 11 GB → 永远 false，老的「一次一台」互斥一字不变。
 * 48 GB 卡：18 GB ≤ 47 GB → 允许 ComfyUI 与 ACE 同时常驻，切引擎不再付一次冷启。
 * Tela 不参与共存：它一次一个进程，残留的 tela.exe 必须被收掉，不能靠共存留着。
 * 关掉的办法：`HHAI_LEASE_SHARE=0`（显式关），或账本不可用（单测 / CLI）时自动回到互斥。
 * @param {Engine} engine @param {Engine[]} others 已经在卡上的其它引擎
 */
function canShareCard(engine, others) {
  if (process.env.HHAI_LEASE_SHARE === '0') return false;
  if (engine === 'tela' || others.includes('tela')) return false;
  const budget = cardBudgetMb();
  if (!budget) return false;
  const need = others.reduce((sum, one) => sum + estimateMb(one), 0) + estimateMb(engine) + SHARE_MARGIN_MB;
  return need <= budget;
}

/**
 * 共存时给留下来的引擎各排一次空闲卸载：卡虽然现在够用，也不能让它们一直占着不还。
 * 'never' 档不排（用户明确要求一直留着）。
 */
function keepResident(/** @type {Engine[]} */ others) {
  if (modeOf() === 'never') return;
  for (const one of others) scheduleIdle(one, idleMsOf());
}

/**
 * 拿卡：同一引擎直接开工（模型本来就热着）；别的引擎拿着时，先看这张卡装不装得下两家——
 * 装得下就共存（大卡，省一次冷启），装不下才把对方卸掉。
 * 排在同一条链上，所以并发请求不会出现「两边都以为自己独占」。
 *
 * 占用拦截口径（2026-12-29）：连卸载都失败时，先看账本上的空闲显存——
 * 空闲够这次任务估算 + 预留，就不再弹「被占用」，直接接管账本；只有空闲确实不足，
 * 才提示被占用。这样 48GB 大卡不会被残留/在跑的小引擎误挡，12GB 小卡仍然互斥。
 * @param {Engine} engine
 * @returns {Promise<{ engine: Engine, from: Engine | '', switched: boolean, shared?: boolean }>}
 */
export async function claimEngine(engine) {
  return serialized(async () => {
    const from = holders[holders.length - 1] ?? '';
    const others = holders.filter((one) => one !== engine);
    cancelIdle(engine);
    if (!others.length) {
      if (!holders.includes(engine)) holders = [...holders, engine];
      return { engine, from, switched: false };
    }
    if (canShareCard(engine, others)) {
      logger(`gpu lease: ${engine} shares the card with ${others.join(' + ')} (est ${others.reduce((sum, one) => sum + estimateMb(one), 0) + estimateMb(engine)} MB fits ${cardBudgetMb()} MB)`);
      holders = [...others, engine];
      keepResident(others);
      return { engine, from, switched: true, shared: true };
    }
    logger(`gpu lease: ${engine} needs the card, unloading ${others.join(' + ')} first`);
    /** @type {{ engine: Engine, reason: string } | null} */
    let blocked = null;
    for (const one of [...others].reverse()) {
      const result = await unloadEngine(one);
      if (!result.released) blocked = { engine: one, reason: String(result.reason ?? 'failed') };
    }
    if (blocked) {
      const needMb = estimateMb(engine);
      const snapshot = globalResourceBroker()?.snapshot();
      /* 账本不可用（单测/独立脚本）时按「未知即不足」保守处理，保持旧的互斥拒绝行为。 */
      const freeMb = snapshot ? Math.max(0, snapshot.freeVramMb) : 0;
      if (freeMb + SHARE_MARGIN_MB < needMb) {
        throw new Error(`显存不足：空闲约 ${Math.round(freeMb / 1024)} GB，本次约需 ${Math.round(needMb / 1024)} GB；显卡仍由 ${blocked.engine}（${ENGINE_LABEL[blocked.engine] ?? blocked.engine}）使用（${blocked.reason}），请等待当前任务结束或释放模型后重试。`);
      }
      logger(`gpu lease: ${engine} proceeds with ${blocked.engine} still held (free ${freeMb} MB ≥ ${needMb} MB)`);
    }
    holders = [...holders.filter((one) => one !== engine), engine];
    if (from) logger(`gpu lease: ${engine} holds the card now`);
    return { engine, from, switched: Boolean(from) };

  });

}

/**
 * 一次任务做完了：按 prefs.releaseAfterJob 决定这张卡怎么还。
 *   always  立刻卸载，显存还给系统——下一张图/下一首歌重新加载
 *   idle（默认）   先留着，空闲到点（prefs.mossIdleReleaseMs）再卸
 *   never          一直留着，直到切到另一个引擎
 * 大卡共存时自己不是「最后拿到卡的那位」也要照常走这套：只要还在租约里，就该按偏好还卡。
 * @param {Engine} engine
 */
export async function finishJob(engine) {
  const mode = modeOf();
  if (!holdsLease(engine)) return { released: false, mode };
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
  holders = [];
}
