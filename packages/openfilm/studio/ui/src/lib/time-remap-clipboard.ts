/** Small, app-local remap clipboard. It deliberately does not use the browser Clipboard API. */
import { useSyncExternalStore } from 'react';
import { copyTimeRemap } from '../../../../src/time-remap.mjs';
import type {
  ClipTimeRemap,
  TimeRemapClipboard,
  TimeRemapKeyframe,
  TimeRemapPointsClipboard,
} from '../../../../src/time-remap.mjs';

export interface TimeRemapClipboardState {
  points: TimeRemapPointsClipboard | null;
  curve: TimeRemapClipboard | null;
}

const listeners = new Set<() => void>();
let pointsJson: string | null = null;
let curveJson: string | null = null;
let snapshot: TimeRemapClipboardState = { points: null, curve: null };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const handle = (value: unknown): boolean => Boolean(value && typeof value === 'object'
  && finite((value as { dx?: unknown }).dx) && finite((value as { dy?: unknown }).dy));
const point = (value: unknown): value is TimeRemapKeyframe => Boolean(value && typeof value === 'object'
  && typeof (value as { id?: unknown }).id === 'string' && Boolean((value as { id?: string }).id)
  && finite((value as { outTime?: unknown }).outTime) && finite((value as { srcTime?: unknown }).srcTime)
  && handle((value as { inHandle?: unknown }).inHandle) && handle((value as { outHandle?: unknown }).outHandle)
  && ['linear', 'bezier'].includes((value as { inType?: string }).inType ?? '')
  && ['linear', 'bezier'].includes((value as { outType?: string }).outType ?? ''));

function points(value: unknown): TimeRemapPointsClipboard | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<TimeRemapPointsClipboard>;
  if (raw.version !== 1 || !finite(raw.sourceLength) || !(raw.sourceLength > 0)
    || !Array.isArray(raw.keyframes) || !raw.keyframes.length || raw.keyframes.length > 128 || !raw.keyframes.every(point)) return null;
  return JSON.parse(JSON.stringify(raw)) as TimeRemapPointsClipboard;
}

function curve(value: unknown): TimeRemapClipboard | null {
  if (!points(value)) return null;
  const raw = value as Partial<TimeRemapClipboard>;
  if (typeof raw.clipId !== 'string' || typeof raw.enable !== 'boolean' || typeof raw.reverse !== 'boolean'
    || typeof raw.audioFollow !== 'boolean' || !['nearest', 'blend', 'optical'].includes(raw.interpMode ?? '')
    || !Array.isArray(raw.keyframes) || raw.keyframes.length < 2) return null;
  return JSON.parse(JSON.stringify(raw)) as TimeRemapClipboard;
}

/** Parse untrusted serialized data; invalid JSON and invalid remap shapes are simply absent. */
export function deserializeTimeRemapPointsClipboard(serialized: string): TimeRemapPointsClipboard | null {
  try { return points(JSON.parse(serialized)); } catch { return null; }
}

export function deserializeTimeRemapClipboard(serialized: string): TimeRemapClipboard | null {
  try { return curve(JSON.parse(serialized)); } catch { return null; }
}

function publish(): void {
  snapshot = {
    points: pointsJson ? deserializeTimeRemapPointsClipboard(pointsJson) : null,
    curve: curveJson ? deserializeTimeRemapClipboard(curveJson) : null,
  };
  for (const listener of listeners) listener();
}

export function writeTimeRemapPointsClipboard(value: unknown): boolean {
  const clean = points(value);
  if (!clean) return false;
  pointsJson = JSON.stringify(clean);
  publish();
  return true;
}

export function writeTimeRemapClipboard(value: unknown): boolean {
  const clean = curve(value);
  if (!clean) return false;
  curveJson = JSON.stringify(clean);
  publish();
  return true;
}

export function clearTimeRemapClipboard(): void {
  if (!pointsJson && !curveJson) return;
  pointsJson = null;
  curveJson = null;
  publish();
}

/** A copy for callers: mutating it cannot alter the serialized module clipboard. */
export function getTimeRemapClipboard(): TimeRemapClipboardState {
  return {
    points: snapshot.points ? JSON.parse(JSON.stringify(snapshot.points)) as TimeRemapPointsClipboard : null,
    curve: snapshot.curve ? JSON.parse(JSON.stringify(snapshot.curve)) as TimeRemapClipboard : null,
  };
}

export const readTimeRemapPointsClipboard = (): TimeRemapPointsClipboard | null => getTimeRemapClipboard().points;
export const readTimeRemapClipboard = (): TimeRemapClipboard | null => getTimeRemapClipboard().curve;

export function subscribeTimeRemapClipboard(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Stable external-store snapshot for menus that enable only when a whole curve has been copied. */
export function useTimeRemapClipboard(): TimeRemapClipboardState {
  return useSyncExternalStore(subscribeTimeRemapClipboard, () => snapshot, () => snapshot);
}

export function copyRemapToClipboard(value: ClipTimeRemap | null | undefined, sourceLength: number): boolean {
  const payload = copyTimeRemap(value, sourceLength);
  return payload ? writeTimeRemapClipboard(payload) : false;
}
