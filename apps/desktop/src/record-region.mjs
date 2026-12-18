/**
 * record-region.mjs — 桌面上框出来的那块，换算成录制程序要的物理像素。
 *
 * 覆盖层窗口按显示器摆放，坐标是 Electron 的 DIP；Worker 要的是虚拟屏上的物理像素。两块屏缩放不同时，
 * 只换算左上角会把宽高算错，所以左右下角各换算一次再相减（Windows 上 dipToScreenPoint 逐点有效）。
 * 这里是纯函数：主进程与测试用同一份，不碰窗口。
 */
import { cleanRegion } from './record-options.mjs';

/** 一次拖动：从按下的点到当前点，宽高恒为正（往左上拖也一样）。 */
export function rectOf(from, to) {
  const x = Math.min(from.x, to.x);
  const y = Math.min(from.y, to.y);
  return { x, y, w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
}

/** `Shift` 锁成正方形：以按下点为角，取两边里长的那条。 */
export function squareOf(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = dx < 0 ? -side : side;
  const sy = dy < 0 ? -side : side;
  return rectOf(from, { x: from.x + sx, y: from.y + sy });
}

/** `Alt` 从中心向外：按下点是中心，当前点到哪边就铺到哪边。 */
export function centredOf(from, to) {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return { x: from.x - dx, y: from.y - dy, w: dx * 2, h: dy * 2 };
}

/**
 * DIP 矩形 → 物理像素矩形。`toPhysical` 是 `screen.dipToScreenPoint`；没有它时（单屏 100%）原样返回。
 * @param {{x: number, y: number, w: number, h: number}} rect
 * @param {((point: {x: number, y: number}) => {x: number, y: number}) | null} [toPhysical]
 */
export function physicalOf(rect, toPhysical = null) {
  if (!toPhysical) {
    return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) };
  }
  const left = toPhysical({ x: rect.x, y: rect.y });
  const right = toPhysical({ x: rect.x + rect.w, y: rect.y + rect.h });
  return {
    x: Math.round(left.x),
    y: Math.round(left.y),
    w: Math.round(right.x - left.x),
    h: Math.round(right.y - left.y),
  };
}

/**
 * 框选结果，按录制程序能收的样子给出：物理像素、边长在 REGION_MIN…REGION_MAX、落在虚拟屏里。
 * 不合格返回 null 并说明为什么（`tooSmall` 由界面自己说出「太小了」）。
 * @param {{x: number, y: number, w: number, h: number}} rectDip
 * @param {{ toPhysical?: ((point: {x: number, y: number}) => {x: number, y: number}) | null, bounds?: {x: number, y: number, w: number, h: number} | null }} [where]
 * @returns {{ok: true, region: {x: number, y: number, w: number, h: number}} | {ok: false, reason: 'small' | 'outside'}}
 */
export function pickerRegion(rectDip, { toPhysical = null, bounds = null } = {}) {
  const physical = physicalOf(rectDip, toPhysical);
  const clean = cleanRegion(physical, bounds);
  if (clean) return { ok: true, region: clean };
  const tiny = physical.w < 16 || physical.h < 16;
  return { ok: false, reason: tiny ? 'small' : 'outside' };
}

/**
 * 所有显示器合起来的那块，DIP：覆盖层按它铺（每块屏一个窗口，各自 bounds）。
 * @param {Array<{bounds: {x: number, y: number, width: number, height: number}}>} displays
 */
export function deskBounds(displays) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const one of displays ?? []) {
    const at = one?.bounds;
    if (!at) continue;
    left = Math.min(left, at.x);
    top = Math.min(top, at.y);
    right = Math.max(right, at.x + at.width);
    bottom = Math.max(bottom, at.y + at.height);
  }
  if (!Number.isFinite(left)) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}
