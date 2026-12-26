/**
 * record-bar-state.mjs — 录制中悬浮控制条的纯逻辑（T6）：条上显示什么、放在哪。
 *
 * 这里不碰 Electron：窗口在 record-bar.mjs（它才 import electron），测试只读这一份。
 *
 * 条上是：录制计时、暂停/继续、停止、聚光灯开关状态。暂停是真的停——采集进程暂停时不写帧、时间戳扣掉这段
 * （record-worker.mjs 的 pause()），所以条上的计时在暂停时也停住，续录后接着数。
 */
import { doubleControlTimes } from './double-control.mjs';

/** 条的尺寸（DIP）：够放 `00:00` + 红点 + 暂停 + 聚光灯 + 停止键，又不至于盖住桌面上的东西。 */
export const BAR_SIZE = { width: 252, height: 48 };
/** 默认离屏幕角多远：贴着工作区右上角，留一点边不压任务栏与窗口按钮。 */
export const BAR_INSET = 16;

/**
 * 计时文字：`mm:ss`，超过一小时 `h:mm:ss`。负数与坏值按 0 算（时钟回拨时不能说录了 -1 秒）。
 * @param {number} ms
 */
export function elapsedLabel(ms) {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const two = (value) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/**
 * 把条放进一块工作区：给的位置能完整放下就用它，放不下就贴到工作区右上角（再夹一次，防止条比工作区还大）。
 * @param {Rect} workArea 屏幕的工作区（DIP，已扣掉任务栏）
 * @param {{ width: number, height: number }} size
 * @param {{ x: number, y: number } | null} [saved] 上次拖到的地方
 */
export function placeIn(workArea, size, saved = null) {
  const fits = (at) => Boolean(at)
    && Number.isFinite(at.x) && Number.isFinite(at.y)
    && at.x >= workArea.x && at.y >= workArea.y
    && at.x + size.width <= workArea.x + workArea.width
    && at.y + size.height <= workArea.y + workArea.height;
  if (fits(saved)) return { x: Math.round(saved.x), y: Math.round(saved.y) };
  const x = workArea.x + workArea.width - size.width - BAR_INSET;
  const y = workArea.y + BAR_INSET;
  return {
    x: Math.round(Math.max(workArea.x, x)),
    y: Math.round(Math.max(workArea.y, y)),
  };
}

/**
 * 条该落在哪块屏：上次拖到的位置只要还在某块屏的工作区里就留原处（拔掉副屏后自动回到主屏）；
 * 第一次录（没有记忆）就放在录制区域所在那块屏的右上角——录哪块屏，条就在哪块屏。
 * @param {{ workAreas: Rect[], primary: Rect, saved?: { x: number, y: number } | null, region?: { x: number, y: number, w: number, h: number } | null, scaleOf?: (index: number) => number }} where
 * 	`workAreas` 是各屏工作区（DIP）；`region` 是录制框（物理像素）——给了就选包住它的屏。
 */
export function barPlace({ workAreas, primary, saved = null, region = null, scaleOf = () => 1 }) {
  const size = BAR_SIZE;
  if (saved) {
    for (const area of workAreas) {
      const placed = placeIn(area, size, saved);
      if (placed.x === Math.round(saved.x) && placed.y === Math.round(saved.y)) return placed;
    }
  }
  if (region && workAreas.length) {
    /* 录制框是物理像素，工作区是 DIP：按每块屏的缩放换成 DIP 再比中心点 */
    const cx = region.x + region.w / 2;
    const cy = region.y + region.h / 2;
    let best = null;
    let bestGap = Infinity;
    for (const [index, area] of workAreas.entries()) {
      const scale = scaleOf(index) || 1;
      const dx = cx / scale - (area.x + area.width / 2);
      const dy = cy / scale - (area.y + area.height / 2);
      const gap = dx * dx + dy * dy;
      if (gap < bestGap) { bestGap = gap; best = area; }
    }
    if (best) return placeIn(best, size);
  }
  return placeIn(primary, size);
}

/**
 * 条此刻显示什么。`phases`：
 *   `waiting`   已下发作业、Worker 还没报开录（倒计时里，或正等在录）
 *   `recording` 已经开录（拿到 Worker 的 `recording` 事件，`recordingAt` 是它的 epoch）
 *   `paused`    按在暂停上（计时冻在按下那一刻，续录后接着数）
 *   `stopping`  已点停止，正在落盘
 * 计时以 Worker 的 `epochWallMs` 为准（不是本进程点开始的那一下）：倒计时多长由 Worker 说了算，两边不会差几秒。
 *
 * 聚光灯状态：双 Ctrl 的按下时刻（epoch ms）在录制开始之后的两下算一次开/关，奇数次开着。
 * @param {{ nowMs: number, startedAt: number | null, recordingAt: number | null, countdownMs?: number, presses?: number[], stopping?: boolean, paused?: boolean, pausedAt?: number | null }} view
 * @returns {{ phase: 'waiting' | 'recording' | 'paused' | 'stopping', elapsed: string, countdownLeft: number | null, spotlight: boolean, canStop: boolean, canPause: boolean }}
 */
export function barView({ nowMs, startedAt, recordingAt, countdownMs = 0, presses = [], stopping = false, paused = false, pausedAt = null }) {
  const started = Number.isFinite(startedAt) ? startedAt : nowMs;
  const recording = Number.isFinite(recordingAt) && recordingAt > 0 ? recordingAt : null;
  const held = paused === true && recording !== null;
  const phase = stopping ? 'stopping' : held ? 'paused' : recording ? 'recording' : 'waiting';
  /* 暂停时不数：画面也没在走，条上的秒数跟着停，人一眼能看出「现在是停着的」 */
  const at = held && Number.isFinite(pausedAt) ? Number(pausedAt) : nowMs;
  const elapsed = elapsedLabel(recording ? at - recording : 0);
  const countdown = phase === 'waiting' && countdownMs > 0
    ? Math.max(0, Math.ceil((started + countdownMs * 1000 - nowMs) / 1000))
    : null;
  const base = recording ?? started;
  const after = presses.filter((stamp) => Number.isFinite(stamp) && stamp >= base);
  const spotlight = phase === 'recording' && doubleControlTimes(after).length % 2 === 1;
  return {
    phase,
    elapsed,
    countdownLeft: countdown,
    spotlight,
    canStop: phase !== 'stopping',
    canPause: phase === 'recording' || phase === 'paused',
  };
}

/** 条上的一句话（给人看的，不是按钮文字）：卡片与提示都读这一份，别的地方不要再写第二遍。 */
export function barTitle({ phase, countdownLeft }) {
  if (phase === 'stopping') return '保存中…';
  if (phase === 'paused') return '已暂停';
  if (phase === 'recording') return '录制中';
  if (countdownLeft && countdownLeft > 0) return `${countdownLeft} 秒后开始`;
  return '准备录制…';
}
