export const STAGE_DOCK_SNAP = 8;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const validRect = (rect) => rect && finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height) && rect.width > 0 && rect.height > 0;
const validPoint = (point) => point && finite(point.x) && finite(point.y);

export function stageDockTarget(content, local) {
  if (!validRect(content) || !validRect(local)) return null;
  const left = Math.max(0, Math.min(local.x, content.width - 1));
  const top = Math.max(0, Math.min(local.y, content.height - 1));
  const right = Math.max(left + 1, Math.min(local.x + local.width, content.width));
  const bottom = Math.max(top + 1, Math.min(local.y + local.height, content.height));
  return { x: content.x + left, y: content.y + top, width: right - left, height: bottom - top };
}

export function stageDockHit(point, target, snap = STAGE_DOCK_SNAP) {
  if (!validPoint(point) || !validRect(target)) return false;
  return point.x >= target.x - snap && point.x <= target.x + target.width + snap
    && point.y >= target.y - snap && point.y <= target.y + target.height + snap;
}

export function canDockStage(projectId, targetProjectId, point, target) {
  return typeof projectId === 'string' && projectId.length > 0 && projectId === targetProjectId && stageDockHit(point, target);
}

export function draggedStageBounds(start, pointerStart, pointer) {
  if (!validRect(start) || !validPoint(pointerStart) || !validPoint(pointer)) return { ...start };
  return {
    x: Math.round(start.x + pointer.x - pointerStart.x),
    y: Math.round(start.y + pointer.y - pointerStart.y),
    width: Math.round(start.width),
    height: Math.round(start.height),
  };
}

export function beginStageDock(projectId, bounds, pointer) {
  return {
    projectId,
    active: true,
    over: false,
    bounds: { ...bounds },
    originBounds: { ...bounds },
    pointerStart: { ...pointer },
    target: null,
  };
}

export function setStageDockTarget(session, projectId, rect) {
  if (!session.active || session.projectId !== projectId || !validRect(rect)) return session;
  return { ...session, target: { projectId, rect: { ...rect } } };
}

export function moveStageDock(session, pointer, activeProjectId) {
  if (!session.active) return session;
  const bounds = draggedStageBounds(session.originBounds, session.pointerStart, pointer);
  const over = activeProjectId === session.projectId && Boolean(session.target)
    && canDockStage(session.projectId, session.target.projectId, pointer, session.target.rect);
  return { ...session, bounds, over };
}

export function finishStageDock(session, pointer, cancelled = false, activeProjectId) {
  const over = !cancelled && activeProjectId === session.projectId && Boolean(session.target)
    && canDockStage(session.projectId, session.target.projectId, pointer, session.target.rect);
  return {
    dock: over,
    state: { ...session, bounds: cancelled ? { ...session.originBounds } : session.bounds, active: false, over: false, pointerStart: null, target: null },
  };
}
