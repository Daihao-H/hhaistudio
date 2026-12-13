/**
 * 音乐时长、数量、种子、输出名的**唯一真源**。
 *
 * 以前同一件事散在五个地方（AiGeneratePanel 的 LIMITS、AudioWorkbench 的 SECONDS、SeedAudio 面板的 5–180、
 * canvas 的 MAKE_SECONDS.music、服务端的 sec{3,300}），数字和语义都对不上。现在语义只在这里定义一次：
 *
 *   · 两档时长：auto = 引擎自己决定（**一个字段都不发**）；limit(N) = 「最长不超过 N 秒」。
 *   · 引擎只认自己的话：ACE Music 的 `max_duration` 是硬上限（`DurationRequest.maxSeconds` → 侧车 `max_duration`）；
 *     ace_step 走 audio.cpp，只有目标时长语义（`DurationRequest.seconds` → `--sec`）。
 *     所以**手动档对 ACE 不发 seconds**——那是"目标"，会让它规划一整首 N 秒的歌，慢且不是用户要的"上限"。
 *   · 数量默认 2，档位 1/2/4；每条用相邻种子 `base, base+1, …`（对齐 ACE 原生 batch 的规则）。
 *   · 输出名客户端显式给、含秒和随机段：服务端 stamp() 原来只到分钟，同分钟两条会撞名互相覆盖。
 *
 * 纯逻辑、无 DOM、无网络：每个决定都能在 node --test 里直接验。
 */

/** 时长模式：auto = 引擎决定；limit = 用户给的上限。 */
export type MusicDurationMode = 'auto' | 'limit';

export interface MusicDurationAsk {
  mode: MusicDurationMode;
  /** 手动档的上限（秒）；自动档为 null。 */
  maxSeconds: number | null;
}

/** 送进请求体的时长参数；**字段缺省就是不发**。 */
export interface DurationRequest {
  /** 目标时长（秒）——只有"目标"语义的引擎（ace_step）收它。 */
  seconds?: number;
  /** 时长上限（秒）——只有"上限"语义的引擎（ACE 的 max_duration）收它。 */
  maxSeconds?: number;
}

/** 手动档的边界（服务端 `get.mjs` 的 `sec` 也是这个数，测试逐字比对）。 */
export const MUSIC_DURATION_MIN = 3;
export const MUSIC_DURATION_MAX = 300;
export const MUSIC_DURATION_DEFAULT = 30;
/** ACE 不指定时长时的最短长度（ACE 官方文档 PROMPTING.md:117）。 */
export const MUSIC_AUTO_MIN = 30;
/** ACE 的 duration / max_duration 上限（超过按 600 截）. */
export const MUSIC_AUTO_MAX = 600;
/** >0 时 ace_step 的自动档改用它当兜底目标；默认 0 = 真自动（一个字段都不发）。 */
export const MUSIC_AUTO_FALLBACK_SECONDS = 0;

/** 数量档位与默认值。 */
export const MUSIC_COUNT_CHOICES = [1, 2, 4] as const;
export const MUSIC_COUNT_DEFAULT = 2;

/** 兼容旧调用方：这两个名字原本在 audio-gen-provider.ts 里。 */
export const MUSIC_MIN_SEC = MUSIC_DURATION_MIN;
export const MUSIC_MAX_SEC = MUSIC_DURATION_MAX;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 把任何输入夹进手动档的边界；不合法的数落到默认值，而不是 NaN 或 undefined。 */
export function clampMusicSeconds(value: unknown): number {
  const n = finite(value) ? value : MUSIC_DURATION_DEFAULT;
  return Math.min(MUSIC_DURATION_MAX, Math.max(MUSIC_DURATION_MIN, Math.round(n)));
}

/**
 * 是不是 ACE Music V1 Flash。服务端用 `ace_music`，工作台下拉用 `ace-music-v1-flash`；两者都认，
 * 不然同一台机器换一个入口就会发错时长字段（把上限当成目标发给 ACE，慢得离谱）。
 */
export function isAceMusic(modelId: string): boolean {
  return /(^|[-_])ace[-_]music(?:[-_]|$)/i.test(String(modelId ?? ''));
}

/**
 * 一个请求该带哪些时长字段。返回的空对象 `{}` 是有意义的：自动档**什么都不能发**。
 * limit 档且 maxSeconds 为空时按自动档处理（用户还没填数）。
 */
export function resolveMusicDuration(ask: MusicDurationAsk, modelId: string): DurationRequest {
  const raw = ask?.mode === 'limit' ? ask.maxSeconds : null;
  const seconds = finite(raw) ? clampMusicSeconds(raw) : 0;
  if (!seconds) {
    /* 自动档：留一个开关给 ace_step 的兜底；ACE 永远真自动，引擎按歌词量决定（最短 30s） */
    return !isAceMusic(modelId) && MUSIC_AUTO_FALLBACK_SECONDS > 0
      ? { seconds: MUSIC_AUTO_FALLBACK_SECONDS }
      : {};
  }
  return isAceMusic(modelId) ? { maxSeconds: seconds } : { seconds };
}

/** 随机一个正整数当 seed（留空时用），并回填给用户看。 */
export function randomMusicSeed(): number {
  return 1 + Math.floor(Math.random() * 2_000_000_000);
}

/**
 * N 条的种子：base, base+1, …。base 为空或不是有限整数时随机取一个；负种子按 ACE 的规则由服务抽，
 * 所以这里也换成随机数，保证每条都有效。
 */
export function deriveMusicSeeds(base: number | null | undefined, count: number): number[] {
  const n = Math.max(1, Math.min(MUSIC_COUNT_CHOICES[MUSIC_COUNT_CHOICES.length - 1], Math.round(finite(count) ? count : MUSIC_COUNT_DEFAULT)));
  const first = finite(base) && Number.isInteger(base) && (base as number) >= 0 ? (base as number) : randomMusicSeed();
  return Array.from({ length: n }, (_, i) => first + i);
}

/** 落地文件名：只含 [a-z0-9-]（`landing()` 会清洗），带秒和 4 位随机，同一毫秒两次也不同。 */
export function musicOutName(verb: 'music' | 'sfx', index: number, now?: number): string {
  const given = now ?? Date.now();
  const at = new Date(finite(given) ? given : Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  const when = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  const rand = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  const slot = Math.max(0, Math.round(finite(index) ? index : 0)) + 1;
  return `${verb}-${when}-${slot}-${rand}`;
}
