/**
 * 动效页的内嵌流画布：BAE 以 `--ui-stream` 跑（进程在、窗口不在），画面从本机 HTTP 取，输入回注。
 * 好处：整个界面就在页里，软件自己的顶栏菜单、AI 抽屉都不再被原生窗口盖住。
 *
 * 后端协议见 E:\hhai-bae\ui-stream.md：
 *   GET /ui/frame（RGBA，ImageData 直接可用）/ui/state
 *   POST /ui/input（事件数组，物理像素）/ui/resize /ui/command /ui/quit
 */
import * as React from 'react';
import type { StageBox } from '@/lib/host';

/** 框选命中的一个 BAE 图层（后端 /ui/region 返回）。 */
export interface RegionLayer {
  id: string;
  name: string;
  kind: string;
  index: number;
}

/** 一次 Ctrl+左键框选的结果：矩形 + 命中图层 + 当前合成 + 框内裁图。 */
export interface RegionResult {
  box: StageBox;
  layers: RegionLayer[];
  comp: { path: string; width: number; height: number } | null;
  /** 框内画面的 PNG dataURL，作为对话引用附图。 */
  image: string;
}

const GESTURE_MIN = 8;

function normBox(d: { x1: number; y1: number; x2: number; y2: number }): StageBox {
  return {
    x: Math.min(d.x1, d.x2),
    y: Math.min(d.y1, d.y2),
    w: Math.abs(d.x2 - d.x1),
    h: Math.abs(d.y2 - d.y1),
  };
}

export interface StreamBridge {
  streamOpen?: (opts: { width?: number; height?: number; fps?: number; project?: string }) => Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string }>;
  streamState?: () => Promise<{ url: string; width: number; height: number; running: boolean } | null>;
  streamInput?: (events: unknown[]) => Promise<{ ok: boolean }>;
  streamResize?: (asked: { width: number; height: number; scale?: number }) => Promise<{ ok: boolean }>;
  streamCommand?: (id: string, params?: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  streamClose?: () => Promise<unknown>;
}

/** 键名 → 后端认识的写法（和 ui_stream.rs 的 key_of 一致） */
const KEY_NAMES: Record<string, string> = {
  ArrowLeft: 'arrowleft',
  ArrowRight: 'arrowright',
  ArrowUp: 'arrowup',
  ArrowDown: 'arrowdown',
  Enter: 'enter',
  Escape: 'escape',
  Tab: 'tab',
  Backspace: 'backspace',
  Delete: 'delete',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ' ': 'space',
};

function keyName(event: KeyboardEvent): string {
  const named = KEY_NAMES[event.key];
  if (named) return named;
  return event.key.length === 1 ? event.key.toLowerCase() : '';
}

function mods(event: { ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return { ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
}

export function MotionStream({ bridge, active, projectFile, onRegionSelect, onHomeChange }: {
  bridge: StreamBridge | null;
  active: boolean;
  /** 工作副本工程路径；流起来后再到就补投 file.open_project。 */
  projectFile?: string;
  onRegionSelect?: (region: RegionResult) => void;
  /** 后端 Home 覆盖层开关态变化（/ui/state.home）。 */
  onHomeChange?: (home: boolean) => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [url, setUrl] = React.useState('');
  const [error, setError] = React.useState('');
  const urlRef = React.useRef('');
  const sizeRef = React.useRef({ width: 0, height: 0 });
  const scaleRef = React.useRef(1);
  const onHomeChangeRef = React.useRef(onHomeChange);
  React.useEffect(() => { onHomeChangeRef.current = onHomeChange; }, [onHomeChange]);
  /* Ctrl+左键框选（本地画框，不转发给 BAE） */
  const [drag, setDrag] = React.useState<StageBox | null>(null);
  const dragRef = React.useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const onRegionSelectRef = React.useRef(onRegionSelect);
  React.useEffect(() => { onRegionSelectRef.current = onRegionSelect; }, [onRegionSelect]);
  /* 框选请求在飞，避免松手重复触发 */
  const regionBusy = React.useRef(false);

  /* 打开帧流：按画布的物理像素开，不然文字会糊 */
  React.useEffect(() => {
    if (!active || !bridge?.streamOpen) return undefined;
    let live = true;
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(320, Math.round((canvas?.clientWidth ?? 1600) * dpr));
    const height = Math.max(240, Math.round((canvas?.clientHeight ?? 1000) * dpr));
    void bridge.streamOpen({ width, height, fps: 30, project: projectFile }).then((answer) => {
      if (!live) return;
      if (!answer?.ok || !answer.url) { setError(answer?.error ?? '帧流没起来'); return; }
      urlRef.current = answer.url;
      setUrl(answer.url);
      setError('');
    }, (reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [active, bridge, projectFile]);

  /* 流已在跑时工程路径后到：补投打开命令（避免重启进程）。 */
  React.useEffect(() => {
    if (!url || !projectFile || !bridge?.streamCommand) return undefined;
    void bridge.streamCommand('file.open_project', { path: projectFile }).catch(() => {});
  }, [url, projectFile, bridge]);

  /* 轮询后端 Home 覆盖层开关态，交给宿主顶栏/返回条。 */
  React.useEffect(() => {
    if (!url) return undefined;
    let live = true;
    const poll = async () => {
      try {
        const answer = await fetch(`${url}/ui/state`, { cache: 'no-store' });
        if (!answer.ok) return;
        const state = await answer.json() as { home?: boolean };
        if (live) onHomeChangeRef.current?.(Boolean(state.home));
      } catch { /* 流刚退，忽略 */ }
    };
    void poll();
    const timer = window.setInterval(poll, 500);
    return () => { live = false; window.clearInterval(timer); };
  }, [url]);

  /* 拉帧：一帧接一帧（上一帧画完再要下一帧，天然不堆积） */
  React.useEffect(() => {
    if (!url) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    let live = true;
    let imageData: ImageData | null = null;
    const tick = async () => {
      if (!live) return;
      try {
        const answer = await fetch(`${url}/ui/frame`, { cache: 'no-store' });
        if (!answer.ok) throw new Error(String(answer.status));
        const buffer = await answer.arrayBuffer();
        const w = Number(answer.headers.get('X-Width') ?? 0);
        const h = Number(answer.headers.get('X-Height') ?? 0);
        if (!live || !w || !h) return;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          imageData = null;
        }
        const pixels = new Uint8ClampedArray(buffer);
        if (!imageData) imageData = new ImageData(pixels, w, h);
        else imageData.data.set(pixels);
        context.putImageData(imageData, 0, 0);
        setError('');
      } catch (reason) {
        if (live) setError(reason instanceof Error ? reason.message : String(reason));
      }
      if (live) window.requestAnimationFrame(() => { void tick(); });
    };
    void tick();
    return () => { live = false; };
  }, [url]);

  /* 尺寸跟随：这一块变了就把画布和 BAE 的视口一起改 */
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bridge?.streamResize) return undefined;
    let timer = 0;
    const send = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(320, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(240, Math.round(canvas.clientHeight * dpr));
      if (width === sizeRef.current.width && height === sizeRef.current.height) return;
      sizeRef.current = { width, height };
      void bridge.streamResize?.({ width, height, scale: 1 });
    };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(send, 120); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(soon) : null;
    observer?.observe(canvas);
    soon();
    return () => { observer?.disconnect(); window.clearTimeout(timer); };
  }, [bridge]);

  /* 输入回注：坐标是物理像素（画布内像素），不是 CSS 像素 */
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !url || !bridge?.streamInput) return undefined;
    const toPixels = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      const kx = canvas.width / Math.max(1, rect.width);
      const ky = canvas.height / Math.max(1, rect.height);
      return { x: (event.clientX - rect.left) * kx, y: (event.clientY - rect.top) * ky };
    };
    let pending: unknown[] = [];
    let flushing = 0;
    const flush = () => {
      flushing = 0;
      if (pending.length === 0) return;
      const batch = pending;
      pending = [];
      void bridge.streamInput?.(batch);
    };
    const queue = (event: unknown) => {
      pending.push(event);
      if (!flushing) flushing = window.requestAnimationFrame(flush);
    };

    const toCss = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const cropImage = (box: StageBox): string => {
      const rect = canvas.getBoundingClientRect();
      const kx = canvas.width / Math.max(1, rect.width);
      const ky = canvas.height / Math.max(1, rect.height);
      const sx = Math.max(0, Math.round(box.x * kx));
      const sy = Math.max(0, Math.round(box.y * ky));
      const sw = Math.min(canvas.width - sx, Math.max(1, Math.round(box.w * kx)));
      const sh = Math.min(canvas.height - sy, Math.max(1, Math.round(box.h * ky)));
      const tmp = document.createElement('canvas');
      tmp.width = sw;
      tmp.height = sh;
      const tctx = tmp.getContext('2d');
      if (!tctx) return '';
      tctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      try { return tmp.toDataURL('image/png'); } catch { return ''; }
    };
    const doRegionSelect = async (box: StageBox) => {
      if (regionBusy.current) return;
      const base = urlRef.current;
      if (!base) return;
      regionBusy.current = true;
      try {
        // 后端点空间与输入路径一致（scale=1 时即画布物理像素）：把 CSS 框转成物理框再发。
        const rect = canvas.getBoundingClientRect();
        const kx = canvas.width / Math.max(1, rect.width);
        const ky = canvas.height / Math.max(1, rect.height);
        const phys = {
          x: box.x * kx,
          y: box.y * ky,
          w: box.w * kx,
          h: box.h * ky,
        };
        const resp = await fetch(`${base}/ui/region`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ x: phys.x, y: phys.y, w: phys.w, h: phys.h }),
        });
        if (!resp.ok) return;
        const data = await resp.json() as { layers?: RegionLayer[]; comp?: { path: string; width: number; height: number } | null };
        onRegionSelectRef.current?.({
          box,
          layers: data.layers ?? [],
          comp: data.comp ?? null,
          image: cropImage(box),
        });
      } catch { /* 流刚退，忽略 */ } finally { regionBusy.current = false; }
    };

    const move = (event: MouseEvent) => {
      if (dragRef.current) {
        const p = toCss(event);
        const start = dragRef.current;
        dragRef.current = { ...start, x2: p.x, y2: p.y };
        setDrag(normBox(dragRef.current));
        return;
      }
      const { x, y } = toPixels(event);
      queue({ type: 'move', x, y });
    };
    const button = (event: MouseEvent, down: boolean) => {
      const { x, y } = toPixels(event);
      const index = event.button === 2 ? 1 : event.button === 1 ? 2 : 0;
      queue({ type: 'move', x, y });
      queue({ type: down ? 'down' : 'up', x, y, button: index, mods: mods(event) });
    };
    const mousedown = (event: MouseEvent) => {
      /* Ctrl/Meta+左键：本地框选，截流不转发 BAE，松手后把矩形交给后端拾取图层 */
      if (event.button === 0 && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        const p = toCss(event);
        dragRef.current = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
        setDrag(normBox(dragRef.current));
        return;
      }
      if (event.button === 0) canvas.focus();
      button(event, true);
    };
    const mouseup = (event: MouseEvent) => {
      if (dragRef.current) {
        const box = normBox(dragRef.current);
        dragRef.current = null;
        setDrag(null);
        if (box.w >= GESTURE_MIN && box.h >= GESTURE_MIN) void doRegionSelect(box);
        return;
      }
      button(event, false);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { x, y } = toPixels(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      queue({ type: 'wheel', x, y, dx: -event.deltaX * unit / 3, dy: -event.deltaY * unit / 3, mods: mods(event) });
    };
    const keydown = (event: KeyboardEvent) => {
      const name = keyName(event);
      if (!name) return;
      event.preventDefault();
      queue({ type: 'key', key: name, pressed: true, repeat: event.repeat, mods: mods(event) });
      if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) queue({ type: 'text', text: event.key });
    };
    const keyup = (event: KeyboardEvent) => {
      const name = keyName(event);
      if (!name) return;
      event.preventDefault();
      queue({ type: 'key', key: name, pressed: false, mods: mods(event) });
    };
    const blur = () => { window.cancelAnimationFrame(flushing); flushing = 0; flush(); };

    const contextmenu = (event: MouseEvent) => event.preventDefault();
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mousedown', mousedown);
    canvas.addEventListener('mouseup', mouseup);
    canvas.addEventListener('contextmenu', contextmenu);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('keydown', keydown);
    canvas.addEventListener('keyup', keyup);
    canvas.addEventListener('blur', blur);
    return () => {
      window.cancelAnimationFrame(flushing);
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mousedown', mousedown);
      canvas.removeEventListener('mouseup', mouseup);
      canvas.removeEventListener('contextmenu', contextmenu);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('keydown', keydown);
      canvas.removeEventListener('keyup', keyup);
      canvas.removeEventListener('blur', blur);
    };
  }, [bridge, url]);

  React.useEffect(() => {
    scaleRef.current = window.devicePixelRatio || 1;
  }, []);

  return (
    <div data-motion-stream className="absolute inset-0 bg-black">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        className="block h-full w-full outline-none"
        style={{ imageRendering: 'auto' }}
      />
      {drag ? (
        <div
          data-motion-region-box
          className="pointer-events-none absolute border border-[var(--accent)] bg-[var(--accent)]/15"
          style={{ left: drag.x, top: drag.y, width: drag.w, height: drag.h }}
        />
      ) : null}
      {error ? (
        <div data-motion-stream-error className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] text-[var(--text-muted)]">
          {error}
        </div>
      ) : null}
    </div>
  );
}
