// @ts-check
/**
 * 统一资源账本（Resource Broker）：全机只有这一本 GPU 显存与排队账。
 *
 * 解决两个老问题：
 *  1. 旧 inference-gate 的总预算是写死的归一化 1（vramGb: 1），所有不传 freeGpu 的调用方都被算成串行 1，
 *     而 GPU 消费者又只统计了部分（Breeze/SeedVC/IndexTTS/Vulkan llama-server 全在账外）。
 *  2. gpu-lease 只认 comfy/ace/tela 三家，与 inferenceGate 互不知道对方在不在跑。
 *
 * 规则（简单、可预测、可单测）：
 *  - heavy 类（视频/出图/音乐/克隆/导出等重活）同一时刻只跑 1 个；heavy 开始前先卸载账本里登记的「空闲热模型」
 *    （正在执行任务的 holder 绝不驱逐），再确认加上在跑 light 任务的显存不超出预算；不够才排队等待。
 *  - light 类（ASR、分离、轻量预览、代理等）在显存预算内并发跑；有 heavy 正在排队时不再放行新的 light 任务，
 *    防止重任务被源源不断的轻任务饿死在队列里（饥饿保护）。foreground 轻任务（用户在等的交互）不受此限。
 *  - 任何 acquire 支持 AbortSignal 取消（排队中取消立即移除位置，拿到位后释放不泄漏），支持超时兜底防永久挂死。
 *
 * 本模块不 import Electron、不碰 HTTP、不 spawn 进程；卸载热模型动作由 registerEvictor 注入。
 */

/** @typedef {'heavy' | 'light'} WorkClass */

/** 各类任务的估算峰值显存（MB），按 12GB 卡经验给保守值；比按写死的 vramGb:1 真实得多。 */
export const KIND_PROFILE = Object.freeze({
  video: { workClass: 'heavy', vramMb: 11000 },
  image: { workClass: 'heavy', vramMb: 12000 },
  music: { workClass: 'heavy', vramMb: 9500 },
  clon: { workClass: 'heavy', vramMb: 7000 },
  export: { workClass: 'heavy', vramMb: 2500 },
  comfy: { workClass: 'heavy', vramMb: 11500 },
  ace: { workClass: 'heavy', vramMb: 9500 },
  tela: { workClass: 'heavy', vramMb: 10800 },
  breeze: { workClass: 'heavy', vramMb: 6500 },
  seedvc: { workClass: 'heavy', vramMb: 4500 },
  indextts: { workClass: 'heavy', vramMb: 5500 },
  tts: { workClass: 'light', vramMb: 2000 },
  voice: { workClass: 'light', vramMb: 2000 },
  asr: { workClass: 'light', vramMb: 2000 },
  separation: { workClass: 'light', vramMb: 1500 },
  semantic: { workClass: 'light', vramMb: 1200 },
  preview: { workClass: 'light', vramMb: 800 },
  proxy: { workClass: 'light', vramMb: 1000 },
  cutout: { workClass: 'light', vramMb: 1200 },
  'llama-prompt': { workClass: 'light', vramMb: 1800 },
  'onnx-sep': { workClass: 'light', vramMb: 1500 },
});

const DEFAULT_LIGHT_MB = 1200;
const EPSILON = 0.5;

/**
 * 这个任务要用的是哪台引擎的热模型（与 studio/server/gpu-lease.mjs 的 engineOfKind 同一套归属）。
 * 只用于「腾卡时别把马上要用的那个热模型赶走」：一首歌进来却先把刚热好的 ACE 赶下卡，
 * 就等于每次都白等一次冷启（准备模型 84 s + 生成再 84 s）。video 归 comfy，走 Tela 的那支由
 * tela.mjs 自己 evictAllWarm，不需要在这里区分。
 * @param {string} kind
 */
export function warmOfKind(kind) {
  if (kind === 'music' || kind === 'sfx' || kind === 'ace') return 'ace';
  if (kind === 'image' || kind === 'video' || kind === 'comfy') return 'comfy';
  return '';
}

/** @param {string} kind @param {string} [workClass] */
// eslint-disable-next-line
export function profileFor(kind, workClass) {
  const known = KIND_PROFILE[/** @type {keyof typeof KIND_PROFILE} */ (String(kind))];
  const cls = /** @type {WorkClass} */ (workClass === 'heavy' || workClass === 'light' ? workClass : (known?.workClass ?? 'light'));
  return { workClass: cls, vramMb: known?.vramMb ?? DEFAULT_LIGHT_MB };
}

/** 旧 inferenceGate 调用方只传 { vramGb, ramMb }（归一化 1 或 0.5）时，转成真实 MB 估算。 @param {string} kind @param {{ vramGb?: number } | null | undefined} cost */
export function estimateMbForCost(kind, cost) {
  const p = profileFor(kind);
  const rawVramGb = Number(cost?.vramGb);
  /* 归一化预算（totalVramGb 为 1）传进来的 1/0.5 不当成 1GB/0.5GB 真实显存，只取 kind 画像 */
  const vramMb = Number.isFinite(rawVramGb) && rawVramGb > 2
    ? Math.round(rawVramGb * 1024)
    : p.vramMb;
  return { workClass: p.workClass, vramMb };
}

/** 队列优先级数值：1 前台（用户等着），0 后台（预热、批量、闲时活）。 @param {'foreground'|'background'|'high'|'low'|number|boolean|undefined} priority @param {string} kind */
export function brokerPriority(priority, kind) {
  if (priority === 'foreground' || priority === 'high' || priority === true) return 1;
  if (priority === 'background' || priority === 'low' || priority === false) return 0;
  if (typeof priority === 'number' && Number.isFinite(priority)) return priority > 0 ? 1 : 0;
  return ['tts', 'voice', 'asr', 'preview', 'cutout'].includes(String(kind)) ? 1 : 0;
}

/**
 * @param {{ totalVramMb?: number, systemReserveMb?: number, probeVram?: (() => Promise<{totalMb:number,freeMb:number}|null>) | null,
 *   defaultVramMb?: number, log?: (line: string) => void, now?: () => number }} [options]
 */
export function createResourceBroker(options = {}) {
  const defaultVramMb = Number(options.totalVramMb) > 0 ? Number(options.totalVramMb) : 12 * 1024;
  const reserveMb = Math.max(0, Number(options.systemReserveMb ?? 1024));
  const probeVram = options.probeVram ?? null;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;

  /** @type {number} */
  let cardTotalMb = defaultVramMb;
  /** @type {Map<string, { id: string, kind: string, workClass: WorkClass, vramMb: number, priority: number, startedAt: number }>} */
  const active = new Map();
  /** @type {Map<string, { holder: string, vramMb: number, lastUsed: number }>} */
  const warm = new Map();
  /** @type {Map<string, () => Promise<unknown>>} */
  const evictors = new Map();
  /** @type {Array<{ id: string, kind: string, workClass: WorkClass, vramMb: number, priority: number, seq: number, resolve: (release: () => void) => void, reject: (e: Error) => void, signal?: AbortSignal, onAbort?: () => void, timer?: ReturnType<typeof setTimeout>, keepWarm?: string }>} */
  let queue = [];
  let seq = 0;
  /** @type {Promise<void>} */
  let drainChain = Promise.resolve();

  function budgetMb() {
    return Math.max(1024, cardTotalMb - reserveMb);
  }

  function activeVramMb() {
    let sum = 0;
    for (const a of active.values()) sum += a.vramMb;
    return sum;
  }

  function warmVramMb() {
    let sum = 0;
    for (const w of warm.values()) sum += w.vramMb;
    return sum;
  }

  /** 某任务在给定已用显存下能否立刻开始（不计 warm，因为 heavy 前会先清 warm，light 把 warm 算占用后尽量挤掉最老空闲热模型）。 */
  /** @param {{ workClass: WorkClass, vramMb: number, priority: number }} item */
  function fitsNow(item) {
    const budget = budgetMb();
    if (item.workClass === 'heavy') {
      /* 重活互斥：既不能再有别的 heavy，也不与轻任务同时把 12GB 卡挤爆（有 light 在跑就等它收尾，fast 的 TTS/ASR 很快）。
         heavy 本身由引擎动态预算/ offload 控制（Tela 按真实空闲显存算 vramBudget，ComfyUI 有系统内存 offload），
         所以不能拿「模型理想显存画像 > 扣预留预算」把 12GB 卡上的出图任务永久挡在门外。 */
      return active.size === 0;
    }
    /* light：不能在 heavy 在跑时挤上重载卡 */
    for (const a of active.values()) if (a.workClass === 'heavy') return false;
    /* 有前台 heavy 在排队时，后台 light 不再插队（防饿死）；前台 light 允许在显存够时并发 */
    const fgHeavyWaiting = queue.some((q) => q.workClass === 'heavy' && q.priority === 1);
    if (fgHeavyWaiting && item.priority === 0) return false;
    const used = activeVramMb() + warmVramMb();
    return used + item.vramMb <= budget + EPSILON;
  }

  /** @param {{ id: string }} item */
  function permitFor(item) {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (active.delete(item.id)) kickDrain();
    };
  }

  /** 卸载可驱逐的空闲热模型（最久没用过的先卸），直到释放够目标显存或没有可卸的。
   *  @param {number} targetFreeMb
   *  @param {string} [keep] 这次要留给马上开工的那台引擎的热模型（见 warmOfKind） */
  async function evictWarmUntil(targetFreeMb, keep = '') {
    let freed = 0;
    while (freed < targetFreeMb) {
      /** @type {{ holder: string, vramMb: number, lastUsed: number } | null} */
      let oldest = null;
      for (const w of warm.values()) {
        if (keep && w.holder === keep) continue;
        if (!oldest || w.lastUsed < oldest.lastUsed) oldest = w;
      }
      if (!oldest) break;
      warm.delete(oldest.holder);
      const evict = evictors.get(oldest.holder);
      if (evict) {
        try {
          log(`resource broker: evict warm ${oldest.holder} (${oldest.vramMb} MB)`);
          await evict();
        } catch (e) {
          log(`resource broker: evict ${oldest.holder} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      freed += oldest.vramMb;
    }
  }

  /** 清空可清的空闲热模型（Tela/重引擎要独占卡前调用；正在 active 的任务绝不动）。 */
  async function evictAllWarm() {
    await evictWarmUntil(Number.MAX_SAFE_INTEGER);
  }

  async function drain() {
    queue.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    for (let i = 0; i < queue.length; ) {
      const item = queue[i];
      if (!fitsNow(item)) { i += 1; continue; }
      /* 匹配到了，启动并往后扫（不因为排在它前面的大任务塞不下就挡住后面小任务——队列已按优先级排序，
         但同优先级下若一个大 heavy 塞不下而后面的 heavy 也塞不下、light 又被防饿死挡住，天然有序） */
      queue.splice(i, 1);
      if (item.timer) clearTimeout(item.timer);
      if (item.onAbort && item.signal) item.signal.removeEventListener('abort', item.onAbort);
      if (item.signal?.aborted) {
        item.reject(signalAbortError(item.signal));
        continue;
      }
      active.set(item.id, { id: item.id, kind: item.kind, workClass: item.workClass, vramMb: item.vramMb, priority: item.priority, startedAt: now() });
      item.resolve(permitFor(item));
    }
  }

  function kickDrain() {
    const next = drainChain.then(() => drain()).catch(() => {});
    drainChain = next;
  }

  /** @param {AbortSignal} signal */
  function signalAbortError(signal) {
    const reason = /** @type {{ reason?: unknown }} */ (signal).reason;
    // reason 读取保持跨 Node 兼容
    if (reason instanceof Error) return reason;
    const err = new Error(typeof reason === 'string' ? reason : 'cancelled');
    err.name = 'AbortError';
    return err;
  }

  /**
   * 申请资源。返回 release()；重复调用 release 幂等。
   * @param {string} kind
   * @param {{ vramMb?: number, ramMb?: number, vramGb?: number }} [cost]
   * @param {{ signal?: AbortSignal, priority?: 'foreground'|'background'|'high'|'low'|number|boolean, timeoutMs?: number, workClass?: string, keepWarm?: string, onQueue?: (position: number) => void }} [opts]
   */
  function acquire(kind, cost = {}, opts = {}) {
    const est = estimateMbForCost(kind, cost);
    const workClass = /** @type {WorkClass} */ (opts.workClass === 'heavy' || opts.workClass === 'light' ? opts.workClass : est.workClass);
    const vramMb = Math.max(128, Number(cost.vramMb) || est.vramMb);
    const priority = brokerPriority(opts.priority, kind);
    const id = `${kind}-${++seq}`;
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? Number(opts.timeoutMs) : 10 * 60_000;

    if (opts.signal?.aborted) return Promise.reject(signalAbortError(opts.signal));

    return new Promise((resolve, reject) => {
      /** @type {any} */
      const item = { id, kind, workClass, vramMb, priority, seq, resolve, reject, signal: opts.signal, timer: null, onAbort: null,
        ...(typeof opts.keepWarm === 'string' && opts.keepWarm ? { keepWarm: opts.keepWarm } : {}) };
      if (opts.signal) {
        item.onAbort = () => {
          const at = queue.indexOf(item);
          if (at !== -1) queue.splice(at, 1);
          if (item.timer) clearTimeout(item.timer);
          reject(signalAbortError(/** @type {AbortSignal} */ (opts.signal)));
          kickDrain();
        };
        opts.signal.addEventListener('abort', item.onAbort, { once: true });
      }
      if (timeoutMs > 0) {
        item.timer = setTimeout(() => {
          const at = queue.indexOf(item);
          if (at === -1) return;
          queue.splice(at, 1);
          if (opts.signal && item.onAbort) opts.signal.removeEventListener('abort', item.onAbort);
          reject(new Error(`资源排队超时（等待 ${Math.round(timeoutMs / 1000)} s）：${kind}`));
          kickDrain();
        }, timeoutMs);
        item.timer.unref?.();
      }
      queue.push(item);
      opts.onQueue?.(queue.indexOf(item) + 1);
      /* 同步尝试快速路径：直接在这里判断，若立刻可容纳则不必异步等待 drainChain（但仍走统一 kick 保证顺序） */
      void drainAsync(item);
    });
  }

  /**
   * 先把空闲热模型按需求腾掉再进入普通排队（heavy 任务调用方专用：确保拿到卡前没有占着显存的闲模型）。
   * 注意不在 acquire 里默认驱逐 warm，避免两个并发的 light 请求互相对踢；只在 heavy 拿到前排位置时由调用方触发。
   */
  /** @param {{ workClass: WorkClass }} firstItem */
  async function drainAsync(firstItem) {
    /* heavy 拿到前排位置且当前没在跑 active 时，先把空闲热模型请下卡（正在执行任务的 active 绝不动）；
       但这次任务自己那台引擎的热模型留着——把它赶下卡只会让本任务多付一次冷启。
       keepWarm：调用方明确声明本任务实际使用的常驻引擎（如 GGUF 音乐用 'audiocpp-local' 而非 ACE 服务）。 */
    const first = queue[0] ?? firstItem;
    const keep = typeof first.keepWarm === 'string' && first.keepWarm ? first.keepWarm : warmOfKind(first.kind);
    if (!active.size && queue.length && queue[0]?.workClass === 'heavy' && warmVramMb() > 0) {
      await evictWarmUntil(warmVramMb() + 1, keep);
    }
    /* 若当前第一个任务本身放不下（例如总预算不够 light 同时跑），允许后面放得下的 light 先走——但保持优先级序 */
    const prev = queue[0];
    if (prev && !fitsNow(prev)) {
      /* 触发已注册 evictor 清理 light 占的 warm 模型后再试一次（只在清完空闲热模型能腾出明显空间时） */
      if (warm.size && prev.workClass === 'light') await evictWarmUntil(Math.min(warmVramMb(), prev.vramMb), warmOfKind(prev.kind));
    }
    kickDrain();
    void firstItem;
  }

  /** 登记一个空闲热模型（生成做完仍驻留显存/内存权重）。同 holder 再次 report 覆盖时间。 */
  /** @param {string} holder @param {number} vramMb */
  function reportWarm(holder, vramMb) {
    const mb = Number(vramMb);
    if (!(mb > 0)) { warm.delete(holder); return; }
    warm.set(String(holder), { holder: String(holder), vramMb: mb, lastUsed: now() });
  }

  /** 注册某 holder 的卸载动作（供 Broker 驱逐空闲热模型时调用）。 */
  /** @param {string} holder @param {() => Promise<unknown>} unload */
  function registerEvictor(holder, unload) {
    if (typeof unload !== 'function') evictors.delete(String(holder));
    else evictors.set(String(holder), unload);
  }

  /** 手动/主动把某空闲 holder 标记释放（外部卸载完成后通知账本清账）。 */
  /** @param {string} holder */
  function clearWarm(holder) {
    warm.delete(String(holder));
  }

  function snapshot() {
    const list = [...queue].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    const activeList = [...active.values()];
    const warmList = [...warm.values()];
    const usedActive = activeVramMb();
    return {
      budgetVramMb: budgetMb(),
      totalVramMb: cardTotalMb,
      systemReserveMb: reserveMb,
      usedVramMb: usedActive + warmVramMb(),
      runningVramMb: usedActive,
      warmVramMb: warmVramMb(),
      freeVramMb: Math.max(0, budgetMb() - usedActive - warmVramMb()),
      active: activeList.map((a) => ({ ...a })),
      queued: list.map((q, i) => ({ id: q.id, kind: q.kind, workClass: q.workClass, position: i + 1 })),
      warm: warmList.map((w) => ({ ...w })),
      hasHeavyQueue: list.some((q) => q.workClass === 'heavy'),
    };
  }

  /** 把 nvidia-smi 探测到的全卡占用同步进账本（校准外部进程与桌面合成占用）。 */
  async function syncHardware() {
    if (!probeVram) return snapshot();
    try {
      const seen = await probeVram();
      if (seen && Number(seen.totalMb) > 0) cardTotalMb = Number(seen.totalMb);
    } catch { /* 探测失败沿用上次已知卡容量 */ }
    return snapshot();
  }

  return { acquire, reportWarm, registerEvictor, clearWarm, evictAllWarm, evictWarmUntil, snapshot, syncHardware };
}

/** @type {ReturnType<typeof createResourceBroker> | null} */
let globalBroker = null;

/** 绑定全 Studio 唯一的统一资源账本（server 启动时调用；未绑定时单测/独立脚本用各自本地实现）。 @param {ReturnType<typeof createResourceBroker> | null} broker */
export function setGlobalResourceBroker(broker) {
  globalBroker = broker ?? null;
}

/** @returns {ReturnType<typeof createResourceBroker> | null} */
export function globalResourceBroker() {
  return globalBroker;
}
