/**
 * The top bar's screen record button: the app's own recorder (lib/host `screenRecording`, the `wgc-capture` helper
 * bundled with the desktop app) as three states.
 *
 *   · not recording — the icon and "Record screen", which opens the recorder's own panel: all the screens, an area
 *                     drawn on a picture of one of them, a window (recorded as the area it is in), and whether the
 *                     system's own sound is recorded. Start is in the panel.
 *   · recording     — a red dot, the time it has run, and Stop: one click ends it and keeps the file
 *   · unavailable   — muted, and clicking it says why (a browser, another system, this build, or the system's refusal,
 *                     with the step that allows it): never a button that does nothing
 *
 * What it records is not put on the film: the file is brought into the project's media through the media pane's own
 * import (`onSave`), so it appears there like any other file. Placing it is the person's next move.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Pause, Play, Square, Video } from 'lucide-react';
import { useT } from '@/i18n';
import type {
  HostRecordDisplay, HostRecordRegion, HostRecordShot, HostRecordWindow, HostScreenRecordStatus, HostScreenRecording,
} from '@/lib/host';
import { elapsedLabel, centredRegion, halfScreenRegion, panelPlacement, parseRegionInput, PANEL_WIDTH, RECORD_COUNTDOWNS, RECORD_FPS_CHOICES, RECORD_SIZE_PRESETS, readRecordSettings, regionFromShot, scopeOf, screenRecordProblemOf, screenRecordWhyKey, writeRecordSettings, type PanelPlacement, type RecordSettings, type ScreenRecordWhy, type ShotGeometry } from '@/lib/screen-record';
import { Tooltip } from './Tooltip';

/** How long Stop waits for the recorder to write its file (500 ms a look). */
const DONE_LOOKS = 120;

type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'unavailable';
/** What is being recorded: everything, an area of a screen, or a window (as the area it is in). */
type Mode = 'screen' | 'area' | 'window';

/** A drag on the picture of a screen, in the picture's shown pixels. */
interface Drag { x: number; y: number; w: number; h: number }

export interface ScreenRecordButtonProps {
  /** The app's recorder; null in a browser, where there is none. */
  bridge: HostScreenRecording | null;
  /** Bring the file the recorder wrote into the project's media (the media pane's own import): where it landed. `overlay`
   * is the page the app made from the recording's spotlight and clicks, brought in beside it (null when there is none). */
  onSave: (rawPath: string, screencast?: unknown, overlayPath?: string | null) => Promise<string>;
  /** 录完的那一下：把这支录屏放到时间轴上（镜头跟随与聚光灯一起写进去）。回来的是一句话，成功为 null。 */
  onPlace?: (landed: string, json: unknown, overlay: string | null) => Promise<string | null>;
  /** One sentence for the person when something refused or failed. */
  onProblem: (text: string) => void;
}

export function ScreenRecordButton({ bridge, onSave, onPlace, onProblem }: ScreenRecordButtonProps) {
  const t = useT();
  const [phase, setPhase] = React.useState<Phase>(bridge ? 'idle' : 'unavailable');
  const [why, setWhy] = React.useState<ScreenRecordWhy>(bridge ? 'missing' : 'no-host');
  const [seconds, setSeconds] = React.useState(0);
  /* 按在暂停上（主进程说了算：它会连带停掉采集，条上也显示同一个面） */
  const [paused, setPaused] = React.useState(false);
  /* 暂停是从哪一刻开始的（继续时用它把这段从计时里扣掉） */
  const heldFrom = React.useRef(0);
  /* when the recording began: the app's own time for one already running, this page's for one begun here */
  const startedAt = React.useRef(0);
  /* the person used the button: the first status (it can arrive a moment later) must not undo what it did */
  const used = React.useRef(false);
  /* 现在在哪一相，给"主进程说录制停了"那条广播用（它拿不到渲染里的 phase） */
  const phaseNow = React.useRef<Phase>(bridge ? 'idle' : 'unavailable');
  /* 一次录制只收尾一次：自己点停止与广播的"停了"可能同时到达，两边都去等文件就会把同一条素材进两次 */
  const finishing = React.useRef(false);

  /* the panel */
  const anchor = React.useRef<HTMLDivElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  /* what the panel measured last time, so the first placement of the next opening is already the right size */
  const panelSize = React.useRef({ width: PANEL_WIDTH, height: 420 });
  const [open, setOpen] = React.useState(false);
  const [at, setAt] = React.useState<PanelPlacement | null>(null);
  /* the unavailable button was clicked: what it says, and what to do about it (never a button that does nothing) */
  const [whyOpen, setWhyOpen] = React.useState(false);
  /* a fixed area is what gets recorded (the worker takes the area once, at start): the panel opens on 'area', so the
     limitation is chosen rather than fallen into. 'window' is the same fixed area, said plainly in its own note. */
  const [mode, setMode] = React.useState<Mode>('area');
  /* the sound this computer plays is what the person asked to keep: on unless they turn it off.
     录前设置（帧率/倒计时/麦克风/光标/系统声）只包含实测能被录制程序认下的项，见 lib/screen-record.ts 的记说明。 */
  const [settings, setSettings] = React.useState<RecordSettings>(() => readRecordSettings());
  const systemAudio = settings.systemAudio;
  const setSystemAudio = (next: boolean) => setSettings((was) => ({ ...was, systemAudio: next }));
  /* 每次改动都记住：下一打开面板还是这次的选法 */
  React.useEffect(() => { writeRecordSettings(settings); }, [settings]);
  /* whether this recorder build records the system's sound at all (the capture plugin's own capability) */
  const [audioAvailable, setAudioAvailable] = React.useState(true);
  const [displays, setDisplays] = React.useState<HostRecordDisplay[] | null>(null);
  const [displayId, setDisplayId] = React.useState('');
  const [region, setRegion] = React.useState<HostRecordRegion | null>(null);
  const [windows, setWindows] = React.useState<{ ok: boolean; windows: HostRecordWindow[]; reason?: string } | null>(null);
  /* 摄像头列表：null 是"还没问过"，[] 是"问过了，这台机器没有" */
  const [cameras, setCameras] = React.useState<string[] | null>(null);
  const [windowId, setWindowId] = React.useState('');
  const [panelNote, setPanelNote] = React.useState('');
  /* the picture an area is drawn on */
  const [shot, setShot] = React.useState<HostRecordShot | null>(null);
  const [shotSize, setShotSize] = React.useState<{ width: number; height: number } | null>(null);
  const [drag, setDrag] = React.useState<Drag | null>(null);
  /* where the drag began, in the picture's shown pixels: the rectangle is drawn between it and the pointer */
  const dragFrom = React.useRef<{ x: number; y: number } | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [pickNote, setPickNote] = React.useState('');
  /* the area typed in by hand, in physical pixels: the way that needs no picture of the screen, so "record 1920 × 1080"
     stays sayable when a drag cannot be (see dragNote). 1920 × 1080 is the visible fallback until the chosen screen's
     own size is known: four empty boxes read as "there is no such option". */
  const [boxes, setBoxes] = React.useState({ x: '0', y: '0', w: '1920', h: '1080' });
  const [sizeNote, setSizeNote] = React.useState('');
  /* why the drag path cannot be used here (a picture could not be taken, no screen listed): said plainly, once, while
     the typed size beside it still works */
  const [dragNote, setDragNote] = React.useState('');

  /* 刚录完、已进素材夹的那一支：面板里给一个「放到时间轴」，不用再去素材夹里找 */
  const [pending, setPending] = React.useState<{ path: string; json: unknown; overlay: string | null } | null>(null);
  const [placing, setPlacing] = React.useState(false);

  /* the screen the area belongs to, in the recorder's pixels: where it starts and how large it is */
  const screenRect: ShotGeometry | null = React.useMemo(() => {
    const one = (displays ?? []).find((display) => display.id === displayId);
    return one ? { left: one.x, top: one.y, width: one.width, height: one.height } : null;
  }, [displays, displayId]);

  /* the four boxes follow what is chosen: the area picked or typed, else the whole screen it is on */
  React.useEffect(() => {
    if (region) {
      setBoxes({ x: String(region.x), y: String(region.y), w: String(region.w), h: String(region.h) });
      return;
    }
    setBoxes({
      x: String(screenRect?.left ?? 0), y: String(screenRect?.top ?? 0),
      w: screenRect ? String(screenRect.width) : '1920', h: screenRect ? String(screenRect.height) : '1080',
    });
  }, [region, screenRect]);

  const problemOf = React.useCallback((error: string | null) => {
    if (screenRecordProblemOf(error) === 'denied') {
      setPhase('unavailable');
      setWhy('denied');
      onProblem(t('screenRecord.denied'));
      return;
    }
    setPhase('idle');
    onProblem(t('screenRecord.failed').replace('{error}', (error ?? '').trim() || t('screenRecord.unknown')));
  }, [onProblem, t]);

  /* What the app can do here, and whether it is already recording (a page opened mid-recording shows its timer) */
  React.useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    void bridge.status().then((status) => {
      if (!live || used.current) return;
      setAudioAvailable(status.systemAudio !== false);
      if (!status.available) {
        setPhase('unavailable');
        setWhy(status.reason ?? 'missing');
        return;
      }
      if (status.running) {
        startedAt.current = status.startedAt ?? Date.now();
        setPaused(status.paused === true);
        setPhase('recording');
      }
    }, () => {
      if (!live || used.current) return;
      /* the app has a recorder but did not answer: its window did not make this page, or the recorder did not come
         up. Said as that, not as "this build has none" — which would send the person to reinstall for nothing. */
      setPhase('unavailable');
      setWhy('no-answer');
    });
    return () => { live = false; };
  }, [bridge]);

  /* the counter, once a second while it records. 暂停时不数：采集也停了，秒数跟着停；
     继续时把开始时刻整体往后推这一段的长度，于是计时永远等于「真的录了多久」。 */
  React.useEffect(() => {
    if (phase !== 'recording' || paused) return undefined;
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - startedAt.current) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [phase, paused]);

  /* 暂停开始 / 结束的那两下：结束（继续）时把暂停的这段从计时里扣掉 */
  React.useEffect(() => {
    if (paused) {
      heldFrom.current = Date.now();
      return;
    }
    if (heldFrom.current) {
      startedAt.current += Date.now() - heldFrom.current;
      heldFrom.current = 0;
    }
  }, [paused]);

  /* 没有点停止就结束的那一种（录制程序自己失败、或者从桌面按 F9 停的）：不再靠这里轮询——主进程在录制的开头与
     结尾都会广播 `desktop:record:state`，下面那个 settle 把它接成与自己点停止同一条保存路径。 */

  /* the screens, read when the panel first opens; the first one chosen is the main screen */
  React.useEffect(() => {
    if (!open || !bridge || displays) return undefined;
    let live = true;
    void bridge.displays().then((list) => {
      if (!live) return;
      setDisplays(list);
      setDisplayId((current) => current || (list.find((one) => one.primary) ?? list[0])?.id || '');
      /* no screen to draw on: the typed size is the way left, and it says so instead of leaving an empty menu */
      if (!list.length) setDragNote(t('screenRecord.displayUnread'));
    }, () => {
      if (!live) return;
      setDisplays([]);
      setDragNote(t('screenRecord.displayUnread'));
    });
    return () => { live = false; };
  }, [open, bridge, displays, t]);

  /* the windows, read when the window choice is first looked at */
  React.useEffect(() => {
    if (!open || mode !== 'window' || !bridge || windows) return undefined;
    let live = true;
    void bridge.windows().then((list) => { if (live) setWindows(list); },
      () => { if (live) setWindows({ ok: false, windows: [], reason: 'windows' }); });
    return () => { live = false; };
  }, [open, mode, bridge, windows]);

  /* 摄像头（画中画）：面板第一次打开时问一次；没有设备就是空表，选项里如实写"没有检测到摄像头" */
  React.useEffect(() => {
    if (!open || !bridge?.cameras || cameras) return undefined;
    let live = true;
    void bridge.cameras().then((list) => { if (live) setCameras(list.cameras ?? []); },
      () => { if (live) setCameras([]); });
    return () => { live = false; };
  }, [open, bridge, cameras]);

  /** Put the panel beside its button, whole inside the window: under it, else above it, else as high as it may go. */
  const placePanel = React.useCallback(() => {
    const box = anchor.current?.getBoundingClientRect();
    if (!box) return;
    const next = panelPlacement(
      { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      { width: window.innerWidth, height: window.innerHeight },
      panelSize.current,
    );
    /* the same place twice is the same object: measuring on every render must not loop */
    setAt((was) => (was && was.left === next.left && was.top === next.top
      && was.width === next.width && was.maxHeight === next.maxHeight ? was : next));
  }, []);

  /* measure and place after every render while it is open: the panel's height changes with the mode, a note, or the
     window's own size, and a panel that lands off the bottom edge is a button that looks like it does nothing */
  React.useLayoutEffect(() => {
    if (!open) return undefined;
    const settle = () => {
      const one = panelRef.current;
      if (one) {
        /* its content's height, not the capped box's: a panel that scrolls must not flip back and forth */
        panelSize.current = {
          width: one.offsetWidth || PANEL_WIDTH,
          height: Math.max(one.scrollHeight, one.offsetHeight) || panelSize.current.height,
        };
      }
      placePanel();
    };
    settle();
    window.addEventListener('resize', settle);
    return () => window.removeEventListener('resize', settle);
  });

  const openPanel = () => {
    setPanelNote('');
    setWhyOpen(false);
    placePanel();
    setOpen(true);
  };

  const closePanel = () => {
    setOpen(false);
    setPicking(false);
    setShot(null);
    setDrag(null);
    dragFrom.current = null;
    setPickNote('');
    setSizeNote('');
    setDragNote('');
  };

  const chooseDisplay = (id: string) => {
    setDisplayId(id);
    /* an area belongs to the screen it was drawn on */
    setRegion(null);
    setPanelNote('');
    setSizeNote('');
    setDragNote('');
  };

  /** The area as typed in the four boxes: the way to say "record 1920 × 1080" without a picture of the screen. */
  const applySize = () => {
    const parsed = parseRegionInput(boxes, screenRect);
    if (!parsed.ok) {
      const key = parsed.code === 'number' ? 'sizeNumber'
        : parsed.code === 'small' ? 'sizeSmall'
          : parsed.code === 'large' ? 'sizeLarge' : 'sizeOutside';
      setSizeNote(t(`screenRecord.${key}`));
      return;
    }
    setSizeNote('');
    setPanelNote('');
    setRegion(parsed.region);
  };

  /** A size people ask for by name, in the middle of the chosen screen (or half of it). */
  const applyPreset = (size: { w: number; h: number } | 'half') => {
    const picked = size === 'half' ? halfScreenRegion(screenRect) : centredRegion(size, screenRect);
    if (!picked) {
      setSizeNote(t('screenRecord.sizeNoScreen'));
      return;
    }
    setSizeNote('');
    setPanelNote('');
    setRegion(picked);
  };

  /** 在真实桌面上拖框（每块屏都变暗，双屏可一次拖完）：拿回来的就是录制程序要的物理像素矩形。 */
  const pickOnDesktop = async () => {
    if (!bridge?.pickRegion) return;
    setPickNote('');
    try {
      const answer = await bridge.pickRegion();
      if (!answer.ok) {
        if (answer.reason === 'small') setPickNote(t('screenRecord.areaSmall'));
        else if (answer.reason === 'outside') setPickNote(t('screenRecord.sizeOutside'));
        else if (answer.reason === 'busy') setPanelNote(t('screenRecord.pickBusy'));
        return;
      }
      setPanelNote('');
      setDragNote('');
      setRegion(answer.region);
      /* 覆盖层上点的是「开始录制」：矩形选好就开录，不用再回面板按一次录制 */
      if (answer.record) {
        setPicking(false);
        setShot(null);
        setDrag(null);
        await start(answer.region);
      }
    } catch (error) {
      const said = error instanceof Error ? error.message : t('screenRecord.unknown');
      setPanelNote(t('screenRecord.shotFailed').replace('{error}', said));
    }
  };

  const pickArea = async () => {
    if (!bridge || !displayId) return;
    setPickNote('');
    try {
      const picture = await bridge.shot(displayId);
      if (!picture.ok || !picture.url) {
        setPanelNote(t('screenRecord.shotFailed').replace('{error}', picture.reason ?? t('screenRecord.unknown')));
        /* no picture: the drag cannot be used, and the panel says why while the typed size keeps working */
        setDragNote(t('screenRecord.dragUnavailable').replace('{error}', picture.reason ?? t('screenRecord.unknown')));
        return;
      }
      setDragNote('');
      setShot(picture);
      setShotSize(null);
      setDrag(null);
      setPicking(true);
    } catch (error) {
      const said = error instanceof Error ? error.message : t('screenRecord.unknown');
      setPanelNote(t('screenRecord.shotFailed').replace('{error}', said));
      setDragNote(t('screenRecord.dragUnavailable').replace('{error}', said));
    }
  };

  const confirmArea = () => {
    if (!shot || !shotSize || !drag) {
      setPickNote(t('screenRecord.areaSmall'));
      return;
    }
    const picked = regionFromShot(
      { left: shot.left ?? 0, top: shot.top ?? 0, width: shot.width ?? shotSize.width, height: shot.height ?? shotSize.height },
      drag,
      shotSize,
    );
    if (!picked) {
      setPickNote(t('screenRecord.areaSmall'));
      return;
    }
    setRegion(picked);
    setPicking(false);
    setShot(null);
    setDrag(null);
    dragFrom.current = null;
    setPickNote('');
    setDragNote('');
  };

  const windowRegion = mode === 'window' ? (windows?.windows.find((one) => one.id === windowId)?.region ?? null) : null;
  const chosenRegion = mode === 'screen' ? null : mode === 'area' ? region : windowRegion;
  /* 屏幕模式录的是所有屏的并集：超过录制上限就不让开录，而不是录出一个坏文件 */
  const scope = React.useMemo(() => scopeOf(displays), [displays]);
  const ready = mode === 'screen' ? !scope?.over : chosenRegion !== null;

  const start = async (quickRegion?: HostRecordRegion | null) => {
    if (!bridge || phase !== 'idle') return;
    const recordRegion = quickRegion ?? chosenRegion;
    if (!recordRegion && (quickRegion ? false : !ready)) {
      setPanelNote(t(mode === 'area' ? 'screenRecord.areaNone' : 'screenRecord.windowNone'));
      return;
    }
    used.current = true;
    setPhase('starting');
    try {
      const answer = await bridge.start({
        ...(recordRegion ? { region: recordRegion } : {}),
        captureSystemAudio: audioAvailable && systemAudio,
        captureMicrophone: settings.microphone,
        fps: settings.fps,
        countdown: settings.countdown,
        includeCursor: settings.cursor,
        denoise: settings.denoise,
        watermark: settings.watermark,
        ...(settings.camera ? { camera: settings.camera } : {}),
      });
      if (!answer.ok) {
        const reason = answer.reason ?? 'missing';
        setPhase('unavailable');
        setWhy(reason);
        onProblem(t(screenRecordWhyKey(reason)));
        closePanel();
        return;
      }
      /* the app turned the system's sound off because this build cannot record it: the switch now says so, instead of
         leaving a track that looks like sound and plays silence */
      if (answer.systemAudio === false) setAudioAvailable(false);
      closePanel();
      startedAt.current = Date.now();
      setSeconds(0);
      setPhase('recording');
    } catch (e) {
      closePanel();
      problemOf(e instanceof Error ? e.message : null);
    }
  };

  /** Stop, then wait until the recorder has written the file, and bring it into the project's media. */
  const stop = async () => {
    if (!bridge || phase !== 'recording') return;
    used.current = true;
    setPhase('stopping');
    setPaused(false);
    try {
      await bridge.stop();
      await finish();
    } catch (e) {
      problemOf(e instanceof Error ? e.message : null);
    }
  };

  /** 暂停 / 继续：真停（采集程序暂停时不写帧），面由主进程回的那一句定，页面不自己翻 */
  const togglePause = async () => {
    if (!bridge?.pause || phase !== 'recording') return;
    try {
      const answer = await bridge.pause();
      if (answer && typeof answer.paused === 'boolean') setPaused(answer.paused);
    } catch (e) {
      problemOf(e instanceof Error ? e.message : null);
    }
  };

  /**
   * 收尾那一半（不管是面板点的停止、悬浮条点的，还是桌面按 F9 停的）：等文件落盘、读元数据、进素材夹、
   * 给出「放到时间轴」。一次录制只跑一次。
   */
  const finish = React.useCallback(async () => {
    if (!bridge || finishing.current) return;
    finishing.current = true;
    try {
      let done: HostScreenRecordStatus | null = null;
      for (let look = 0; look < DONE_LOOKS; look++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((wait) => setTimeout(wait, 500));
        // eslint-disable-next-line no-await-in-loop
        done = await bridge.status().catch(() => null);
        if (done && !done.running) break;
        done = null;
      }
      if (!done) {
        setPhase('idle');
        onProblem(t('screenRecord.noFile'));
        return;
      }
      if (done.error) {
        problemOf(done.error);
        return;
      }
      if (!done.last?.rawPath) {
        setPhase('idle');
        onProblem(t('screenRecord.noFile'));
        return;
      }
      /* 元数据（光标、缩放段、点击）随文件一起交过去：下一步「套用镜头跟随」要它 */
      const meta = (await bridge.screencast?.().catch(() => null)) ?? null;
      const landed = await onSave(done.last.rawPath, meta?.json ?? null, meta?.overlayPath ?? null);
      setPhase('idle');
      /* 录完的那一步在这里：素材已进夹，面板里直接给「放到时间轴」（有元数据就连镜头跟随与聚光灯一起写） */
      if (onPlace) {
        setPending({ path: landed, json: meta?.json ?? null, overlay: meta?.overlayPath ?? null });
        setPanelNote('');
        placePanel();
        setOpen(true);
      }
    } catch (e) {
      problemOf(e instanceof Error ? e.message : null);
    } finally {
      finishing.current = false;
    }
  }, [bridge, onPlace, onProblem, onSave, placePanel, problemOf, t]);

  /* F9 与悬浮条在主进程里起停：页面没点过按钮也要跟上——开录就显示录制中，停下就照面板自己的停止走同一条保存
     路径（不然从桌面录完的那一段会躺在临时文件夹里，页面还是一副空闲样子）。 */
  React.useEffect(() => {
    phaseNow.current = phase;
  }, [phase]);
  React.useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    const settle = (next: { running: boolean; startedAt: number | null; paused?: boolean }) => {
      if (!live) return;
      if (next.running) {
        /* 已经在录（自己在面板里点的）：只把开始时刻校成主进程的，别的都不动 */
        if (phaseNow.current === 'recording' || phaseNow.current === 'stopping') {
          /* 暂停面还是要跟上：条上按了暂停，页面的红点也得跟着变 */
          if (phaseNow.current === 'recording' && typeof next.paused === 'boolean') setPaused(next.paused);
          return;
        }
        startedAt.current = next.startedAt ?? Date.now();
        used.current = true;
        setSeconds(0);
        setPaused(next.paused === true);
        setPhase('recording');
        return;
      }
      const now = phaseNow.current;
      if (now === 'recording' || now === 'stopping') void finish();
    };
    const off = bridge.onState?.(settle);
    /* 打开页面时已经在录（快捷键先按了、页面后加载）：一次的现状够用，之后靠广播 */
    void bridge.status().then((one) => settle({ running: one.running, startedAt: one.startedAt, paused: one.paused }), () => {});
    return () => { live = false; off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, finish]);

  /** 把刚录的那一支放到时间轴：与时间轴菜单里「套用镜头跟随」「加聚光灯与点击波纹」同一个实现。 */
  const place = async () => {
    if (!pending || !onPlace || placing) return;
    setPlacing(true);
    try {
      const said = await onPlace(pending.path, pending.json, pending.overlay);
      if (said) setPanelNote(said);
      else {
        setPending(null);
        setPanelNote(t('screenRecord.placed'));
      }
    } catch (error) {
      setPanelNote(error instanceof Error ? error.message : t('screenRecord.unknown'));
    } finally {
      setPlacing(false);
    }
  };

  if (phase === 'unavailable') {
    /* 点得开：为什么不可用，以及怎么办。原来是一颗 onClick 为空的死按钮——点了什么都不发生，
       人只会以为「录屏只有一个按钮、点了没反应」。
       也不写 aria-disabled：它不是「禁用」，它是「点一下我告诉你为什么」——写上之后读屏会说它不可用，
       自动化也拒绝点它（Playwright 实测：超时 30s），等于把唯一的解释入口封掉。灰色、问号指针、提示气泡足够了。 */
    return (
      <>
        <div className="relative flex shrink-0">
          <Tooltip side="bottom" wrap label={t(screenRecordWhyKey(why))}>
            <button type="button" data-screen-record="" data-screen-record-state="unavailable"
              aria-label={t('screenRecord.unavailable')} aria-haspopup="dialog" aria-expanded={whyOpen}
              onClick={() => setWhyOpen((was) => !was)}
              className="flex h-[26px] w-[26px] shrink-0 cursor-help items-center justify-center rounded-[6px] text-[12px] font-medium text-[var(--text-faint)] outline-none min-[1100px]:w-auto min-[1100px]:justify-start min-[1100px]:gap-1.5 min-[1100px]:px-2"
              style={{ color: 'var(--text-faint)' }}>
              <Video size={13} />
              <span className="hidden min-[1100px]:inline">{t('screenRecord.unavailable')}</span>
            </button>
          </Tooltip>
        </div>
        {whyOpen && typeof document !== 'undefined' ? createPortal(
          <>
            <div className="fixed inset-0 z-[10190]" onMouseDown={() => setWhyOpen(false)} />
            <div data-screen-record-why="" role="dialog" aria-label={t('screenRecord.unavailable')}
              className="fixed left-1/2 top-1/2 z-[10200] w-[340px] max-w-[calc(100vw-16px)] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-topbar-popover)] p-3 text-[12px] shadow-[0_18px_48px_rgba(0,0,0,0.35)]">
              <p className="font-semibold text-[var(--text)]">{t('screenRecord.unavailable')}</p>
              <p data-screen-record-why-text="" className="mt-1.5 leading-relaxed text-[var(--text-muted)]">{t(screenRecordWhyKey(why))}</p>
              <p className="mt-1.5 leading-relaxed text-[var(--text-faint)]">{t('screenRecord.whyWhatToDo')}</p>
              <button type="button" data-screen-record-why-close="" onClick={() => setWhyOpen(false)}
                className="mt-2.5 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[12px] font-medium text-[var(--text)] outline-none transition hover:bg-[var(--bg-hover)]">
                {t('screenRecord.close')}
              </button>
            </div>
          </>,
          document.body,
        ) : null}
      </>
    );
  }

  if (phase === 'recording') {
    return (
      <div data-screen-record="" data-screen-record-state="recording" data-screen-record-paused={paused ? '' : undefined}
        className={`flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] pl-2 pr-1 ${paused
          ? 'bg-[color-mix(in_srgb,var(--warn)_16%,transparent)]'
          : 'bg-[color-mix(in_srgb,var(--err)_14%,transparent)]'}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${paused ? 'bg-[var(--warn)]' : 'animate-pulse bg-[var(--err)]'}`} aria-hidden />
        <span className={`text-[11px] tabular-nums ${paused ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}
          aria-label={t(paused ? 'screenRecord.paused' : 'screenRecord.recording')}>{elapsedLabel(seconds)}</span>
        {bridge?.pause ? (
          <Tooltip side="bottom" label={t(paused ? 'screenRecord.resume' : 'screenRecord.pause')}>
            <button type="button" data-screen-record-pause="" onClick={() => void togglePause()} onMouseDown={(e) => e.preventDefault()}
              aria-label={t(paused ? 'screenRecord.resume' : 'screenRecord.pause')} aria-pressed={paused}
              className={`flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[11px] font-semibold outline-none hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10 ${paused ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]'}`}>
              {paused ? <Play size={9} fill="currentColor" /> : <Pause size={9} fill="currentColor" />}
              <span className="hidden min-[1240px]:inline">{t(paused ? 'screenRecord.resume' : 'screenRecord.pause')}</span>
            </button>
          </Tooltip>
        ) : null}
        <Tooltip side="bottom" label={t('screenRecord.stop')}>
          <button type="button" data-screen-record-stop="" onClick={() => void stop()} onMouseDown={(e) => e.preventDefault()}
            aria-label={t('screenRecord.stop')}
            className="flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[11px] font-semibold text-[var(--err)] outline-none hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10">
            <Square size={9} fill="currentColor" />
            <span className="hidden min-[1100px]:inline">{t('screenRecord.stop')}</span>
          </button>
        </Tooltip>
      </div>
    );
  }

  const busy = phase === 'starting' || phase === 'stopping';
  const label = phase === 'stopping' ? t('screenRecord.saving') : t('screenRecord.start');
  const windowList = windows?.windows ?? [];
  /* never nothing: before the first measurement (or with no button to measure against) the panel is placed as if its
     button were at the top right, which is where the top bar puts it. A page rendered without a window (a server-side
     render) has no sizes at all, and gets a plain place it never draws in. */
  const shown: PanelPlacement = at ?? (typeof window === 'undefined'
    ? { left: 8, top: 40, width: PANEL_WIDTH, maxHeight: 600 }
    : panelPlacement(
      { left: window.innerWidth - PANEL_WIDTH, top: 0, right: window.innerWidth, bottom: 32 },
      { width: window.innerWidth, height: window.innerHeight },
      panelSize.current,
    ));
  return (
    <>
      <div ref={anchor} className="relative flex shrink-0">
        <Tooltip side="bottom" label={label}>
          {/* Narrow title bars keep the icon only (the tooltip and the button's own name carry the words): the words used
              to push the export badge into the centred title. 1100px is where the bar stops having room for both. */}
          <button type="button" data-screen-record="" data-screen-record-state={phase} aria-disabled={busy || undefined}
            aria-haspopup="dialog" aria-expanded={open}
            aria-label={label} onClick={() => { if (!busy) { if (open) closePanel(); else openPanel(); } }} onMouseDown={(e) => e.preventDefault()}
            className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px] text-[12px] font-medium text-[var(--text-muted)] outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)] min-[1100px]:w-auto min-[1100px]:justify-start min-[1100px]:gap-1.5 min-[1100px]:px-2 ${busy ? 'cursor-default' : 'hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Video size={13} />}
            <span className="hidden min-[1100px]:inline">{label}</span>
          </button>
        </Tooltip>
      </div>
      {open && typeof document !== 'undefined' ? createPortal(
        <>
          <div className="fixed inset-0 z-[10190]" onMouseDown={closePanel} />
          <div ref={panelRef} data-screen-record-panel="" role="dialog" aria-label={t('screenRecord.options')}
            className="fixed z-[10200] w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-topbar-popover)] p-3 text-[12px] shadow-[0_18px_48px_rgba(0,0,0,0.35)]"
            style={{ left: shown.left, top: shown.top, maxHeight: shown.maxHeight }}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-[var(--text)]">{t('screenRecord.options')}</span>
            </div>
            {/* 录完的下一步：已进素材夹，这一支可以直接落条，镜头跟随与聚光灯一起写进去（一次撤销就全退） */}
            {pending ? (
              <div data-record-pending="" className="mb-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] p-2">
                <p className="truncate text-[12px] font-medium text-[var(--text)]" title={pending.path}>
                  {t('screenRecord.afterSaved')} · {pending.path.split(/[\\/]/).pop()}
                </p>
                {onPlace ? (
                  <div className="mt-1.5 flex gap-1">
                    <button type="button" data-record-place="" onClick={() => void place()} disabled={placing}
                      className="flex-1 rounded-[6px] bg-[var(--accent)] px-2 py-1 text-[12px] font-semibold text-white outline-none transition hover:opacity-90 disabled:opacity-60">
                      {placing ? t('screenRecord.placing') : t('screenRecord.place')}
                    </button>
                    <button type="button" data-record-pending-close="" onClick={() => setPending(null)}
                      className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[12px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)]">
                      {t('screenRecord.close')}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex gap-1 rounded-[8px] bg-[var(--bg-field)] p-0.5" role="group" aria-label={t('screenRecord.options')}>
              {([['screen', 'modeScreen'], ['area', 'modeArea'], ['window', 'modeWindow']] as const).map(([id, word]) => (
                <button key={id} type="button" data-record-mode={id} aria-pressed={mode === id}
                  onClick={() => { setMode(id); setPanelNote(''); }}
                  className={`flex-1 rounded-[6px] px-2 py-1 text-[12px] font-medium outline-none transition ${mode === id ? 'bg-[var(--bg-raised)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                  {t(`screenRecord.${word}`)}
                </button>
              ))}
            </div>

            {mode === 'screen' ? (
              <div data-record-scope-box="" className="mt-2.5 space-y-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] p-1.5">
                {/* 屏幕模式录的是"所有屏的并集"（不给 region，Worker 录整块虚拟桌面——实测两块 2560×1440 出 5120×1440）。
                    这块说明就是它的全部 UI：录多大、几块屏，超上限就直说。 */}
                <p className="text-[11px] text-[var(--text-muted)]">{t('screenRecord.scopeTitle')}</p>
                <p data-record-scope="" className="text-[12px] font-medium tabular-nums text-[var(--text)]">
                  {scope
                    ? (scope.count > 1
                      ? t('screenRecord.captureScopeAll').replace('{count}', String(scope.count)).replace('{size}', `${scope.w} × ${scope.h}`)
                      : t('screenRecord.captureScopeOne').replace('{size}', `${scope.w} × ${scope.h}`))
                    : t('screenRecord.scopeUnknown')}
                </p>
                {scope?.over ? (
                  <p data-record-scope-over="" className="text-[11px] leading-snug text-[var(--err)]">{t('screenRecord.scopeOver')}</p>
                ) : (
                  <p className="text-[11px] leading-snug text-[var(--text-faint)]">{t('screenRecord.scopeHint')}</p>
                )}
              </div>
            ) : null}

            {mode === 'area' ? (
              <div className="mt-2.5 space-y-2">
                {/* 录屏软件的做法：直接在桌面上拖，不在弹框里画。能跨屏一次拖完，回车即开录。 */}
                {bridge?.pickRegion ? (
                  <div className="space-y-1">
                    <button type="button" data-record-pick-desktop="" onClick={() => void pickOnDesktop()}
                      className="w-full rounded-[6px] bg-[var(--accent)] px-2 py-1.5 text-[12px] font-semibold text-white outline-none transition hover:opacity-90">
                      {region ? t('screenRecord.pickDesktopAgain') : t('screenRecord.pickDesktop')}
                    </button>
                    <p className="text-[11px] leading-snug text-[var(--text-faint)]">{t('screenRecord.pickDesktopHint')}</p>
                  </div>
                ) : null}
                <label className="block text-[11px] text-[var(--text-muted)]">
                  {t('screenRecord.display')}
                  <select data-record-display="" value={displayId} onChange={(e) => chooseDisplay(e.target.value)}
                    className="mt-1 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[12px] text-[var(--text)] outline-none">
                    {(displays ?? []).map((display) => (
                      <option key={display.id} value={display.id}>
                        {display.label ? `${display.label} · ${display.width} × ${display.height}` : `${t('screenRecord.display')} ${display.index} · ${display.width} × ${display.height}`}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" data-record-pick="" onClick={() => void pickArea()} disabled={!displayId}
                  className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1.5 text-[12px] font-medium text-[var(--text)] outline-none transition hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:text-[var(--text-faint)]">
                  {region ? t('screenRecord.pickAgain') : t('screenRecord.pickArea')}
                </button>
                {/* why the drag is not the way here (no picture of the screen, no screen listed): said once, and the
                    typed size below still records exactly the area asked for */}
                {dragNote ? <p data-record-drag-note="" className="text-[11px] leading-snug text-[var(--text-muted)]">{dragNote}</p> : null}
                {/* the same area, typed in: physical pixels, no picture needed — a drag cannot say "1920 × 1080" */}
                <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] p-1.5">
                  <p className="mb-1 text-[11px] text-[var(--text-muted)]">{t('screenRecord.sizeTitle')}</p>
                  <div className="grid grid-cols-4 gap-1">
                    {([['x', 'regionX'], ['y', 'regionY'], ['w', 'regionW'], ['h', 'regionH']] as const).map(([field, word]) => (
                      <label key={field} className="block min-w-0 text-[11px] text-[var(--text-faint)]">
                        {t(`screenRecord.${word}`)}
                        <input data-record-size={field} inputMode="numeric" aria-label={t(`screenRecord.${word}`)} value={boxes[field]}
                          onChange={(e) => setBoxes((was) => ({ ...was, [field]: e.target.value }))}
                          className="mt-0.5 w-full min-w-0 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-1 py-0.5 text-[12px] tabular-nums text-[var(--text)] outline-none focus-visible:border-[var(--accent)]" />
                      </label>
                    ))}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {RECORD_SIZE_PRESETS.map((size) => (
                      <button key={`${size.w}x${size.h}`} type="button" data-record-preset={`${size.w}x${size.h}`} onClick={() => applyPreset(size)}
                        className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[11px] tabular-nums text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                        {size.w} × {size.h}
                      </button>
                    ))}
                    <button type="button" data-record-preset="half" onClick={() => applyPreset('half')}
                      className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                      {t('screenRecord.presetHalf')}
                    </button>
                  </div>
                  <button type="button" data-record-size-apply="" onClick={applySize}
                    className="mt-1.5 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[12px] font-medium text-[var(--text)] outline-none transition hover:bg-[var(--bg-hover)]">
                    {t('screenRecord.sizeApply')}
                  </button>
                  {sizeNote ? <p data-record-size-note="" className="mt-1 text-[11px] leading-snug text-[var(--err)]">{sizeNote}</p> : null}
                </div>
                <p data-record-region="" className="text-[11px] text-[var(--text-muted)]">
                  {region ? `${t('screenRecord.areaChosen')} ${region.x}, ${region.y} · ${region.w} × ${region.h}` : t('screenRecord.areaNone')}
                </p>
              </div>
            ) : null}

            {mode === 'window' ? (
              <div className="mt-2.5 space-y-2">
                {windows && windows.ok ? (windowList.length ? (
                  <select data-record-window="" value={windowId} onChange={(e) => { setWindowId(e.target.value); setPanelNote(''); }}
                    className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[12px] text-[var(--text)] outline-none">
                    <option value="">{t('screenRecord.windowNone')}</option>
                    {windowList.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
                  </select>
                ) : (
                  <p data-record-window-problem="" className="text-[11px] text-[var(--text-muted)]">{t('screenRecord.windowEmpty')}</p>
                )) : null}
                {windows && !windows.ok ? (
                  <p data-record-window-problem="" className="text-[11px] text-[var(--err)]">
                    {t('screenRecord.windowUnavailable').replace('{error}', windows.reason ?? t('screenRecord.unknown'))}
                  </p>
                ) : null}
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">{t('screenRecord.windowNote')}</p>
              </div>
            ) : null}

            {/* 录前设置：只摆真能生效的项。码率不在这里，因为录制阶段拿的是原始画质（见 lib/screen-record.ts） */}
            <div data-record-settings="" className="mt-2.5 space-y-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] p-1.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">{t('screenRecord.settings')}</p>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="block text-[11px] text-[var(--text-faint)]">
                  {t('screenRecord.fps')}
                  <select data-record-fps="" value={String(settings.fps)}
                    onChange={(e) => setSettings((was) => ({ ...was, fps: Number(e.target.value) as RecordSettings['fps'] }))}
                    className="mt-0.5 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 text-[12px] text-[var(--text)] outline-none">
                    {RECORD_FPS_CHOICES.map((one) => <option key={one} value={String(one)}>{one} fps</option>)}
                  </select>
                </label>
                <label className="block text-[11px] text-[var(--text-faint)]">
                  {t('screenRecord.countdown')}
                  <select data-record-countdown="" value={String(settings.countdown)}
                    onChange={(e) => setSettings((was) => ({ ...was, countdown: Number(e.target.value) }))}
                    className="mt-0.5 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 text-[12px] text-[var(--text)] outline-none">
                    {RECORD_COUNTDOWNS.map((one) => <option key={one} value={String(one)}>{one === 0 ? t('screenRecord.countdownNone') : `${one}s`}</option>)}
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                <input type="checkbox" data-record-microphone="" checked={settings.microphone}
                  onChange={(e) => setSettings((was) => ({ ...was, microphone: e.target.checked }))}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
                {t('screenRecord.microphone')}
              </label>
              <label className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                <input type="checkbox" data-record-cursor="" checked={settings.cursor}
                  onChange={(e) => setSettings((was) => ({ ...was, cursor: e.target.checked }))}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
                {t('screenRecord.cursor')}
              </label>
              {/* 降噪与水印不归 Worker 管，是录完之后由 app 的 ffmpeg 跑一遍（见 lib/screen-record.ts 的 denoise/watermark） */}
              <label className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                <input type="checkbox" data-record-denoise="" checked={settings.denoise}
                  onChange={(e) => setSettings((was) => ({ ...was, denoise: e.target.checked }))}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
                {t('screenRecord.denoise')}
              </label>
              <label className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                <input type="checkbox" data-record-watermark="" checked={settings.watermark}
                  onChange={(e) => setSettings((was) => ({ ...was, watermark: e.target.checked }))}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
                {t('screenRecord.watermark')}
              </label>
              {/* 摄像头画中画：录的时候另录一条人像，录完叠到右下角（app 的 ffmpeg 做，Worker 不认摄像头） */}
              <label className="block text-[11px] text-[var(--text-faint)]">
                {t('screenRecord.camera')}
                <select data-record-camera="" value={settings.camera} disabled={!cameras?.length}
                  onChange={(e) => setSettings((was) => ({ ...was, camera: e.target.value }))}
                  className="mt-0.5 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 text-[12px] text-[var(--text)] outline-none disabled:cursor-not-allowed disabled:opacity-50">
                  <option value="">{cameras?.length ? t('screenRecord.cameraOff') : t('screenRecord.cameraNone')}</option>
                  {(cameras ?? []).map((one) => <option key={one} value={one}>{one}</option>)}
                </select>
              </label>
              <p className="text-[11px] leading-snug text-[var(--text-faint)]">{t('screenRecord.qualityNote')}</p>
            </div>

            <label className="mt-2.5 flex items-start gap-2">
              <input type="checkbox" data-record-audio="" checked={audioAvailable && systemAudio} disabled={!audioAvailable}
                onChange={(e) => setSystemAudio(e.target.checked)}
                className="mt-[2px] h-3.5 w-3.5 shrink-0 accent-[var(--accent)] disabled:cursor-not-allowed" />
              <span className="min-w-0">
                <span className={`block text-[12px] ${audioAvailable ? 'text-[var(--text)]' : 'text-[var(--text-faint)]'}`}>{t('screenRecord.systemAudio')}</span>
                <span className="block text-[11px] leading-snug text-[var(--text-muted)]">
                  {audioAvailable ? t('screenRecord.systemAudioHint') : t('screenRecord.systemAudioUnavailable')}
                </span>
              </span>
            </label>

            {panelNote ? <p data-record-note="" className="mt-2 text-[11px] text-[var(--err)]">{panelNote}</p> : null}

            <button type="button" data-record-start="" onClick={() => void start()} disabled={busy || !ready}
              className="mt-3 w-full rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-[12px] font-semibold text-white outline-none transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
              {t('screenRecord.startNow')}
            </button>
            <p data-record-hotkey="" className="mt-1.5 text-center text-[11px] text-[var(--fg-muted)]">{t('screenRecord.hotkeyHint')}</p>
          </div>
        </>,
        document.body,
      ) : null}
      {picking && shot && shot.url && typeof document !== 'undefined' ? createPortal(
        <div data-record-area-picker="" role="dialog" aria-modal="true" aria-label={t('screenRecord.areaPickTitle')}
          className="fixed inset-0 z-[10300] flex flex-col gap-2 bg-black/75 p-4">
          <p className="text-[12px] font-medium text-white">{t('screenRecord.areaPickTitle')}</p>
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <img src={shot.url} alt="" draggable={false}
              className="max-h-full max-w-full cursor-crosshair select-none"
              onLoad={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                setShotSize({ width: box.width, height: box.height });
              }}
              onPointerDown={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                const x = Math.max(0, Math.min(event.clientX - box.left, box.width));
                const y = Math.max(0, Math.min(event.clientY - box.top, box.height));
                event.currentTarget.setPointerCapture(event.pointerId);
                dragFrom.current = { x, y };
                setDrag({ x, y, w: 0, h: 0 });
              }}
              onPointerMove={(event) => {
                const from = dragFrom.current;
                if (!from) return;
                const box = event.currentTarget.getBoundingClientRect();
                const x = Math.max(0, Math.min(event.clientX - box.left, box.width));
                const y = Math.max(0, Math.min(event.clientY - box.top, box.height));
                setDrag({ x: Math.min(from.x, x), y: Math.min(from.y, y), w: Math.abs(x - from.x), h: Math.abs(y - from.y) });
              }}
              onPointerUp={() => { dragFrom.current = null; }}
            />
            {drag && shotSize ? (
              <div className="pointer-events-none absolute border-2 border-[var(--accent)] bg-[var(--accent)]/20"
                style={{ left: `calc(50% - ${shotSize.width / 2}px + ${drag.x}px)`, top: `calc(50% - ${shotSize.height / 2}px + ${drag.y}px)`, width: drag.w, height: drag.h }} />
            ) : null}
          </div>
          {pickNote ? <p data-record-note="" className="text-[11px] text-[var(--err)]">{pickNote}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setPicking(false); setShot(null); setDrag(null); setPickNote(''); }}
              className="rounded-[6px] px-3 py-1.5 text-[12px] font-medium text-white/80 outline-none hover:text-white">
              {t('screenRecord.cancel')}
            </button>
            <button type="button" data-record-area-use="" onClick={confirmArea} disabled={!drag}
              className="rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-[12px] font-semibold text-white outline-none transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
              {t('screenRecord.areaUse')}
            </button>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
