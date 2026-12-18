
/** Choose the containing display, then the nearest available display. */
export function displayOf(displays, box) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  let best = null;
  let away = Infinity;
  for (const display of displays) {
    const area = display.workArea ?? display.bounds;
    if (!area) continue;
    const inside = cx >= area.x && cx < area.x + area.width && cy >= area.y && cy < area.y + area.height;
    const dx = cx - (area.x + area.width / 2);
    const dy = cy - (area.y + area.height / 2);
    const distance = inside ? -1 : dx * dx + dy * dy;
    if (distance < away) { away = distance; best = display; }
  }
  return best;
}
