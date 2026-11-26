import type { Key, Motion } from '../../../../src/clip-motion.d.mts';

export type TranslateKey = Key & { v: [number, number] };
export type TrackingRoi = { x: number; y: number; w: number; h: number };
export type TrackingResult = { keys: TranslateKey[]; path: TranslateKey[]; lowConfidence: number; width: number; height: number };
export type TrackingMode = 'track' | 'stabilize';
export type TrackingMatrix = [number, number, number, number];

export function trackingMatrix(
  box: { w: number; h: number }, source: { w: number; h: number }, fit: string,
  placement: TrackingMatrix = [1, 0, 0, 1],
): TrackingMatrix {
  const contain = Math.min(box.w / source.w, box.h / source.h);
  const cover = Math.max(box.w / source.w, box.h / source.h);
  const scale = fit === 'cover' ? cover : fit === 'contain' ? contain : fit === 'scale-down' ? Math.min(1, contain) : fit === 'none' ? 1 : null;
  const x = scale == null ? box.w / source.w : scale;
  const y = scale == null ? box.h / source.h : scale;
  const [a, b, c, d] = placement;
  return [a * x * source.w, b * x * source.w, c * y * source.h, d * y * source.h];
}

export function trackingKeysAtMatrices(
  keys: TranslateKey[], matrices: TrackingMatrix[],
  geometry: { w: number; h: number; source: { w: number; h: number }; fit: string },
  analysis: { w: number; h: number },
): TranslateKey[] {
  const sx = geometry.source.w / analysis.w;
  const sy = geometry.source.h / analysis.h;
  return keys.map((key, index) => {
    const [a, b, c, d] = trackingMatrix(geometry, geometry.source, geometry.fit, matrices[index]!);
    const x = key.v[0] * sx;
    const y = key.v[1] * sy;
    return { ...key, v: [a * x + c * y || 0, b * x + d * y || 0] };
  });
}

export function trackingRoiReady(roi: TrackingRoi, source: { w: number; h: number }): boolean {
  if (![roi.x, roi.y, roi.w, roi.h, source.w, source.h].every(Number.isFinite)
    || source.w <= 0 || source.h <= 0 || roi.x < 0 || roi.y < 0 || roi.w <= 0 || roi.h <= 0
    || roi.x + roi.w > 1 || roi.y + roi.h > 1) return false;
  const width = Math.max(32, Math.min(160, Math.round(source.w))) & ~1;
  const height = Math.max(2, Math.round(width * source.h / source.w)) & ~1;
  return Math.round(roi.w * width) >= 4 && Math.round(roi.h * height) >= 4;
}

export function withTranslate(motion: Motion, keys: TranslateKey[]): Motion {
  const next = { ...motion };
  if (keys.length) next.translate = keys;
  else delete next.translate;
  return next;
}

export function stabilizeTranslate(keys: TranslateKey[]): TranslateKey[] {
  if (keys.length < 2) return keys.map((key) => ({ ...key, v: [0, 0] }));
  const smoothed = keys.map((key, index) => {
    const from = Math.max(0, index - 7);
    const to = Math.min(keys.length, index + 8);
    let x = 0, y = 0;
    for (let i = from; i < to; i++) {
      x += keys[i]!.v[0];
      y += keys[i]!.v[1];
    }
    return { ...key, v: [x / (to - from), y / (to - from)] as [number, number] };
  });
  smoothed[0] = { ...keys[0], v: [0, 0] };
  smoothed[smoothed.length - 1] = { ...keys[keys.length - 1] };
  return smoothed.map((key) => ({ ...key, v: [-key.v[0] || 0, -key.v[1] || 0] }));
}

export function updateTranslateKey(
  keys: TranslateKey[], index: number, patch: { x?: number; y?: number; t?: number }, length = Infinity,
): TranslateKey[] {
  if (index < 0 || index >= keys.length) return keys;
  const current = keys[index]!;
  const number = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;
  const next = {
    ...current,
    t: Math.max(0, Math.min(length, number(patch.t, current.t))),
    v: [number(patch.x, current.v[0]), number(patch.y, current.v[1])] as [number, number],
  };
  return keys
    .filter((key, i) => i === index || key.t !== next.t)
    .map((key) => key === current ? next : key)
    .sort((a, b) => a.t - b.t);
}

export function nearestTranslateKey(keys: TranslateKey[], t: number): number {
  if (!keys.length) return -1;
  let nearest = 0;
  for (let i = 1; i < keys.length; i++) {
    if (Math.abs(keys[i]!.t - t) < Math.abs(keys[nearest]!.t - t)) nearest = i;
  }
  return nearest;
}

export function normalizeTrackingRoi(start: { x: number; y: number }, end: { x: number; y: number }): TrackingRoi {
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const x = round(Math.max(0, Math.min(start.x, end.x)));
  const y = round(Math.max(0, Math.min(start.y, end.y)));
  return {
    x,
    y,
    w: round(Math.max(0, Math.min(1, Math.max(start.x, end.x)) - x)),
    h: round(Math.max(0, Math.min(1, Math.max(start.y, end.y)) - y)),
  };
}
