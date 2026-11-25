export interface ScreenPoint { x: number; y: number }
export interface ScreenRect { x: number; y: number; width: number; height: number }

const finite = (value: number) => Number.isFinite(value);
const validPoint = (point: ScreenPoint) => finite(point.x) && finite(point.y);
const validRect = (rect: ScreenRect) => finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height) && rect.width > 0 && rect.height > 0;

export function pointerInWindow(point: ScreenPoint, window: ScreenRect): boolean {
  if (!validPoint(point) || !validRect(window)) return false;
  return point.x >= window.x && point.x <= window.x + window.width && point.y >= window.y && point.y <= window.y + window.height;
}

export function detachedStageBounds(viewer: ScreenRect, pointerStart: ScreenPoint, pointer: ScreenPoint): ScreenRect | null {
  if (!validRect(viewer) || !validPoint(pointerStart) || !validPoint(pointer)) return null;
  return {
    x: Math.round(viewer.x + pointer.x - pointerStart.x),
    y: Math.round(viewer.y + pointer.y - pointerStart.y),
    width: Math.round(viewer.width),
    height: Math.round(viewer.height),
  };
}
