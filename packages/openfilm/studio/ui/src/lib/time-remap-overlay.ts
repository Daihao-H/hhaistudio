import type { ClipTimeRemap, TimeRemapKeyframe } from '../../../../src/time-remap.mjs';
import { timeRemapDuration } from '../../../../src/time-remap.mjs';
import { filmSrcIsStill } from './film.ts';

export const REMAP_PAD_X = 6;
export const REMAP_PAD_Y = 8;
export interface RemapPointHit { id: string; distance: number }
export interface RemapHandlePoint { x: number; y: number }
export interface RemapGeometryPoint {
  id: string;
  keyframe: TimeRemapKeyframe;
  x: number;
  y: number;
  handles: { in: RemapHandlePoint; out: RemapHandlePoint };
}
export interface RemapGeometry {
  path: string;
  points: RemapGeometryPoint[];
  duration: number;
  plot: { left: number; top: number; width: number; height: number };
}

const finitePositive = (value: number, fallback: number) => Number.isFinite(value) && value > 0 ? value : fallback;
const number = (value: number) => Number(value.toFixed(3));

export function timeRemapSourceLength(block: { trimTo?: number; sourceDurMs?: number; inMs?: number }): number {
  const end = block.trimTo ?? block.sourceDurMs;
  const length = end != null ? (end - (block.inMs ?? 0)) / 1000 : 0;
  return Number.isFinite(length) && length > 0 ? length : 0;
}

export function timeRemapBlockEligibility(
  block: { kind?: string; clipId?: string; loc?: string; src?: string; trimTo?: number; sourceDurMs?: number; inMs?: number },
  locked: boolean,
): { ok: true; sourceLength: number } | { ok: false; sourceLength: number; reason: 'locked' | 'static' | 'kind' | 'decode' } {
  const sourceLength = timeRemapSourceLength(block);
  if (locked) return { ok: false, sourceLength, reason: 'locked' };
  if (block.kind !== 'video') return { ok: false, sourceLength, reason: 'kind' };
  if (block.src && filmSrcIsStill(block.src)) return { ok: false, sourceLength, reason: 'static' };
  if (!block.clipId || !block.loc || !(sourceLength > 0)) return { ok: false, sourceLength, reason: 'decode' };
  return { ok: true, sourceLength };
}

export function remapAtPointer(px: number, py: number, width: number, height: number, sourceLength: number, outDuration = sourceLength): { outTime: number; srcTime: number } {
  const plotW = Math.max(1, width - REMAP_PAD_X * 2);
  const plotH = Math.max(1, height - REMAP_PAD_Y * 2);
  const x = Math.max(0, Math.min(plotW, px - REMAP_PAD_X));
  const y = Math.max(0, Math.min(plotH, py - REMAP_PAD_Y));
  return {
    outTime: x / plotW * finitePositive(outDuration, 1),
    srcTime: (1 - y / plotH) * finitePositive(sourceLength, 1),
  };
}

export function remapGeometry(remap: ClipTimeRemap, width: number, height: number, sourceLength: number, outDuration?: number): RemapGeometry {
  const source = finitePositive(sourceLength, 1);
  const duration = finitePositive(outDuration ?? timeRemapDuration(remap), source);
  const plotW = Math.max(1, width - REMAP_PAD_X * 2);
  const plotH = Math.max(1, height - REMAP_PAD_Y * 2);
  const x = (outTime: number) => REMAP_PAD_X + Math.max(0, Math.min(1, outTime / duration)) * plotW;
  const y = (srcTime: number) => REMAP_PAD_Y + (1 - Math.max(0, Math.min(1, srcTime / source))) * plotH;
  const points = remap.keyframes.map((keyframe) => ({
    id: keyframe.id,
    keyframe,
    x: x(keyframe.outTime),
    y: y(keyframe.srcTime),
    handles: {
      in: { x: x(keyframe.outTime - keyframe.inHandle.dx), y: y(keyframe.srcTime - keyframe.inHandle.dy) },
      out: { x: x(keyframe.outTime + keyframe.outHandle.dx), y: y(keyframe.srcTime + keyframe.outHandle.dy) },
    },
  }));
  let path = points.length ? `M ${number(points[0].x)} ${number(points[0].y)}` : '';
  for (let index = 0; index < points.length - 1; index += 1) {
    const left = points[index], right = points[index + 1];
    const bezier = left.keyframe.outType === 'bezier' || right.keyframe.inType === 'bezier';
    if (!bezier) path += ` L ${number(right.x)} ${number(right.y)}`;
    else {
      const c1 = left.keyframe.outType === 'bezier' ? left.handles.out : left;
      const c2 = right.keyframe.inType === 'bezier' ? right.handles.in : right;
      path += ` C ${number(c1.x)} ${number(c1.y)}, ${number(c2.x)} ${number(c2.y)}, ${number(right.x)} ${number(right.y)}`;
    }
  }
  return { path, points, duration, plot: { left: REMAP_PAD_X, top: REMAP_PAD_Y, width: plotW, height: plotH } };
}

export function nearestRemapPoint(points: readonly RemapGeometryPoint[], x: number, y: number, radius = 10): RemapPointHit | null {
  let nearest: RemapPointHit | null = null;
  for (const point of points) {
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance <= radius && (!nearest || distance < nearest.distance)) nearest = { id: point.id, distance };
  }
  return nearest;
}
