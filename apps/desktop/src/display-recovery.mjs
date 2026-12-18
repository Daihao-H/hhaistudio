/** Electron supplies both window and work-area coordinates in DIP. */
export function recoverBounds(rect, displays, primaryId) {
  const areas = displays.filter(({workArea:a}) => a && a.width > 0 && a.height > 0);
  if (!areas.length) return rect;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  let target = (areas.find(d => d.id === primaryId) ?? areas[0]).workArea;
  let best = 0;
  let title = false;
  let controls = false;
  for (const {workArea:a} of areas) {
    const w = Math.min(right, a.x+a.width) - Math.max(rect.x, a.x);
    const h = Math.min(bottom, a.y+a.height) - Math.max(rect.y, a.y);
    if (w <= 0 || h <= 0) continue;
    if (w*h > best) { best = w*h; target = a; }
    if (rect.y >= a.y && rect.y+32 <= a.y+a.height) {
      title ||= rect.x >= a.x && rect.x+80 <= a.x+a.width;
      controls ||= right <= a.x+a.width && right-80 >= a.x && bottom <= a.y+a.height;
    }
  }
  // Keep deliberate spans across neighbouring displays.
  if (title && controls) return rect;
  const width = Math.min(rect.width, target.width);
  const height = Math.min(rect.height, target.height);
  const x = best ? Math.max(target.x, Math.min(rect.x, target.x+target.width-width))
    : target.x+Math.floor((target.width-width)/2);
  const y = best ? Math.max(target.y, Math.min(rect.y, target.y+target.height-height))
    : target.y+Math.floor((target.height-height)/2);
  return {x,y,width,height};
}

export function watchDisplays(screen, power, windows, onError, delay = 250) {
  let timer;
  const pending = new Map();
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const displays = screen.getAllDisplays();
        if (!displays.length) return;
        const primary = screen.getPrimaryDisplay().id;
        for (const frame of windows()) {
          if (!frame || frame.isDestroyed()) continue;
          if (frame.isMinimized() || frame.isMaximized() || frame.isFullScreen()) {
            if (pending.has(frame)) continue;
            const clear = () => {
              for (const name of ['restore','unmaximize','leave-full-screen','closed']) frame.off(name, resume);
              pending.delete(frame);
            };
            const resume = () => { clear(); if (!frame.isDestroyed()) schedule(); };
            pending.set(frame, clear);
            for (const name of ['restore','unmaximize','leave-full-screen','closed']) frame.once(name, resume);
            continue;
          }
          const old = frame.getBounds();
          const next = recoverBounds(old, displays, primary);
          if (next !== old) frame.setBounds(next);
        }
      } catch (error) { onError(error); }
    }, delay);
  };
  const events = ['display-added','display-removed','display-metrics-changed'];
  for (const name of events) screen.on(name, schedule);
  power.on('resume', schedule);
  return () => {
    clearTimeout(timer);
    for (const clear of pending.values()) clear();
    for (const name of events) screen.off(name, schedule);
    power.off('resume', schedule);
  };
}
