/**
 * 窗口自己的四条边（A 方案）。
 *
 * 主窗口是 thickFrame:false 的无边框窗口：Win11 不再给那 8 px 的隐藏缩放边（页面画不进去、背后的窗口会从缝里
 * 透出来），代价是系统的拖边缩放一起没了。所以四条边和四个角由这里画：5 px 的透明条，按下就报方向给主进程
 * （src/main.mjs 的 desktop:frame:resize-*），之后只回传光标，尺寸在那边算。
 *
 * 不是 Windows、或者这条桥不在（浏览器里看页面），什么都不画。
 */
import * as React from 'react';

type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface FrameBridge {
  resizeBegin: (dir: Dir) => Promise<boolean>;
  resize: (point: { x: number; y: number }) => void;
  resizeEnd: () => void;
}

const EDGE = 5;
const CORNER = 10;
/** 右上角那块是系统的窗口按钮（titleBarOverlay）；顶边在这里让开，别抢它们的点击 */
const CAPTION = 150;

const bridge = (): FrameBridge | null => {
  const native = (window as unknown as { openfilmNative?: { frame?: FrameBridge; platform?: string } }).openfilmNative;
  if (!native || native.platform !== 'win32' || !native.frame) return null;
  return native.frame;
};

const ZONES: { dir: Dir; cursor: string; style: React.CSSProperties }[] = [
  { dir: 'n', cursor: 'ns-resize', style: { top: 0, left: 0, right: CAPTION, height: EDGE } },
  { dir: 's', cursor: 'ns-resize', style: { bottom: 0, left: 0, right: 0, height: EDGE } },
  { dir: 'w', cursor: 'ew-resize', style: { top: EDGE, bottom: EDGE, left: 0, width: EDGE } },
  { dir: 'e', cursor: 'ew-resize', style: { top: EDGE, bottom: EDGE, right: 0, width: EDGE } },
  { dir: 'nw', cursor: 'nwse-resize', style: { top: 0, left: 0, width: CORNER, height: CORNER } },
  { dir: 'ne', cursor: 'nesw-resize', style: { top: 0, right: 0, width: CORNER, height: CORNER } },
  { dir: 'sw', cursor: 'nesw-resize', style: { bottom: 0, left: 0, width: CORNER, height: CORNER } },
  { dir: 'se', cursor: 'nwse-resize', style: { bottom: 0, right: 0, width: CORNER, height: CORNER } },
];

export function WindowEdges(): React.ReactElement | null {
  const api = React.useMemo(bridge, []);
  /* 拖动中：一句 pointerdown 之后，移动只认 window 上的事件（光标出了这条 5 px 也不会断） */
  const drag = React.useRef<{ move: (event: PointerEvent) => void; up: () => void; frame: number | null; last: { x: number; y: number } } | null>(null);

  React.useEffect(() => () => { drag.current?.up(); }, []);

  if (!api) return null;

  const start = (dir: Dir) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    drag.current?.up();
    const send = (point: { x: number; y: number }) => {
      const state = drag.current;
      if (!state) return;
      state.last = point;
      if (state.frame !== null) return;
      state.frame = window.requestAnimationFrame(() => {
        const run = drag.current;
        if (!run) return;
        run.frame = null;
        api.resize(run.last);
      });
    };
    const move = (next: PointerEvent) => send({ x: next.screenX, y: next.screenY });
    const up = () => {
      const state = drag.current;
      if (state?.frame !== null && state?.frame !== undefined) window.cancelAnimationFrame(state.frame);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      drag.current = null;
      api.resizeEnd();
      document.documentElement.style.cursor = '';
    };
    drag.current = { move, up, frame: null, last: { x: event.screenX, y: event.screenY } };
    void api.resizeBegin(dir);
    document.documentElement.style.cursor = ZONES.find((zone) => zone.dir === dir)?.cursor ?? '';
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };

  return (
    <div data-window-edges aria-hidden style={{ position: 'fixed', inset: 0, zIndex: 2147483000, pointerEvents: 'none' }}>
      {ZONES.map((zone) => (
        <div
          key={zone.dir}
          data-window-edge={zone.dir}
          onPointerDown={start(zone.dir)}
          style={{ position: 'absolute', cursor: zone.cursor, pointerEvents: 'auto', WebkitAppRegion: 'no-drag', ...zone.style } as React.CSSProperties}
        />
      ))}
    </div>
  );
}
