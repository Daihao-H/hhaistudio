export interface ScreenPoint { x: number; y: number }
export interface ScreenRect { x: number; y: number; width: number; height: number }

const finite = (value: number) => Number.isFinite(value);
const validPoint = (point: ScreenPoint) => finite(point.x) && finite(point.y);
const validRect = (rect: ScreenRect) => finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height) && rect.width > 0 && rect.height > 0;

export function pointerInWindow(point: ScreenPoint, window: ScreenRect): boolean {
  if (!validPoint(point) || !validRect(window)) return false;
  return point.x >= window.x && point.x <= window.x + window.width && point.y >= window.y && point.y <= window.y + window.height;
}

export function canDetachViewer(viewer: ScreenRect): boolean {
  return validRect(viewer) && viewer.width >= 320 && viewer.height >= 200;
}

export function detachedStageBounds(viewer: ScreenRect, pointerStart: ScreenPoint, pointer: ScreenPoint, windowOrigin: ScreenPoint = { x: 0, y: 0 }): ScreenRect | null {
  if (!validRect(viewer) || !validPoint(pointerStart) || !validPoint(pointer) || !validPoint(windowOrigin)) return null;
  return {
    x: Math.round(viewer.x + windowOrigin.x + pointer.x - pointerStart.x),
    y: Math.round(viewer.y + windowOrigin.y + pointer.y - pointerStart.y),
    width: Math.round(viewer.width),
    height: Math.round(viewer.height),
  };
}

interface DockTargetObserver {
  observe(target: Element): void;
  disconnect(): void;
}

interface DockTargetObservers {
  resize: new (callback: () => void) => DockTargetObserver;
  mutation: new (callback: () => void) => DockTargetObserver & { observe(target: Element, options: MutationObserverInit): void };
}

export function watchViewerDockTarget(
  element: Element,
  report: () => void,
  targetWindow: Window,
  observers: DockTargetObservers = { resize: ResizeObserver, mutation: MutationObserver },
): () => void {
  const resize = new observers.resize(report);
  const mutation = new observers.mutation(report);
  resize.observe(element);
  mutation.observe(element, { attributes: true, attributeFilter: ['style'] });
  targetWindow.addEventListener('resize', report);
  targetWindow.addEventListener('move', report);
  return () => {
    resize.disconnect();
    mutation.disconnect();
    targetWindow.removeEventListener('resize', report);
    targetWindow.removeEventListener('move', report);
  };
}
