/** One timeline lane for every keyframed value of the selected clip, drawn on the film clock. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Diamond, Power } from 'lucide-react';
import { useT } from '@/i18n';
import {
  channelSecondsOf, channelsOf, filmSecondsOf, pointsOnFilm,
  type ChannelClip, type KeyframeChannel, type KeyframePoint,
} from '@/lib/keyframe-model';
import { getKeyframeSelection, setKeyframeSelection, useKeyframeSelection } from '@/lib/keyframe-selection';
import { boxIndexes, copySelection, deleteSelection, moveGroup, neighborAt, pastePoints, snapAt } from '@/lib/animation/keyframe-edit';
import type { EaseCurve, Keyframe } from '@/lib/effects/model';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { CurveEditor } from './effects/CurveEditor';
import { ValueGraphEditor } from './ValueGraphEditor';
import { isTypingTarget } from './typing-target';

let clipboard: KeyframePoint[] | null = null;

/** The channels whose model keeps an animation switch (the clip's motion and an effect parameter's frames). */
const switchable = (channel: KeyframeChannel): boolean => channel.kind === 'transform' || channel.kind === 'effect';

const effectPointOf = (point: KeyframePoint): Keyframe => {
  if (point.ease?.startsWith('cubic-bezier(')) {
    const numbers = point.ease.slice(point.ease.indexOf('(') + 1, -1).split(',').map((n) => Number.parseFloat(n.trim()));
    if (numbers.length === 4 && numbers.every(Number.isFinite)) return { t: point.at, value: point.value, curve: numbers as unknown as EaseCurve };
  }
  return { t: point.at, value: point.value, ...(point.ease && point.ease !== 'linear' ? { ease: point.ease as Keyframe['ease'] } : { ease: 'linear' }) };
};

export function KeyframeTrack({
  loc, clip, keyframes, durationMs, leftMs, widthMs, pxPerMs, playheadMs, onCommit, disabled = false,
}: {
  loc: string;
  clip: ChannelClip;
  keyframes?: Record<string, string>;
  durationMs: number;
  leftMs: number;
  widthMs: number;
  pxPerMs: number;
  playheadMs: number;
  onCommit: (channel: KeyframeChannel) => Promise<string | null>;
  disabled?: boolean;
}) {
  const t = useT();
  const channels = React.useMemo(() => channelsOf(clip, keyframes), [clip, keyframes]);
  const selection = useKeyframeSelection();
  const active = selection?.loc === loc ? selection : null;
  const selected = channels.find((channel) => channel.key === active?.key) ?? null;
  const [draft, setDraft] = React.useState<KeyframeChannel | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; index: number } | null>(null);
  const [curve, setCurve] = React.useState<number | null>(null);
  /** Where the graph opens: a fixed panel above the lane, so a canvas pane over the timeline cannot cover it. */
  const [panel, setPanel] = React.useState<{ left: number; bottom: number } | null>(null);
  const root = React.useRef<HTMLDivElement | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** The frames a group edit acts on, by index on the shown channel (plan M1-7). */
  const [picked, setPicked] = React.useState<number[]>([]);
  const [box, setBox] = React.useState<{ key: string; from: number; to: number } | null>(null);
  const boxDrag = React.useRef<{ cancel: () => void } | null>(null);
  const drag = React.useRef<{ cancel: () => void } | null>(null);
  const shown = draft ?? selected;

  React.useEffect(() => {
    setDraft(null); setMenu(null); setCurve(null); setError(null); setPicked([]); setBox(null); setPanel(null);
    drag.current?.cancel(); drag.current = null;
    boxDrag.current?.cancel(); boxDrag.current = null;
  }, [loc, active?.key]);
  React.useEffect(() => () => { drag.current?.cancel(); boxDrag.current?.cancel(); }, []);

  const openCurve = (index: number): void => {
    const rect = root.current?.getBoundingClientRect();
    if (rect) {
      setPanel({
        left: Math.max(8, Math.min(rect.left + 8, window.innerWidth - 316)),
        bottom: Math.max(8, window.innerHeight - rect.top),
      });
    }
    setCurve(index);
  };

  const commit = React.useCallback(async (channel: KeyframeChannel) => {
    const why = await onCommit(channel);
    setError(why);
  }, [onCommit]);
  const selectChannel = (channel: KeyframeChannel): void => {
    setKeyframeSelection({ loc, clipId: clip.id ?? '', key: channel.key });
  };
  const selectPoint = (channel: KeyframeChannel, index: number): void => {
    setKeyframeSelection({ loc, clipId: clip.id ?? '', key: channel.key, at: channel.points[index]!.at });
  };
  const limitOf = (channel: KeyframeChannel): number => {
    const time = clip.time ?? [];
    const source = time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!) ? time[1]! - time[0]! : durationMs / 1000;
    if (channel.clock === 'source') return time.length === 2 && Number.isFinite(time[1]) ? time[1]! : source;
    if (channel.clock === 'source-local') return source;
    if (channel.clock === 'clip') return durationMs / 1000;
    return (typeof clip.at === 'number' ? clip.at : 0) + durationMs / 1000;
  };
  /* where a frame may land on the channel's own clock: its clip's start when it has one, its end on the timeline */
  const boundsOf = (channel: KeyframeChannel): { minAt: number; maxAt: number } => {
    const time = clip.time ?? [];
    const min = channel.clock === 'source' && Number.isFinite(time[0]) ? time[0]! : channel.clock === 'film' && typeof clip.at === 'number' ? clip.at : 0;
    return { minAt: min, maxAt: limitOf(channel) };
  };
  const remove = React.useCallback(async (channel: KeyframeChannel, indexes: readonly number[]) => {
    const next = deleteSelection(channel, indexes);
    if (!next) return;
    setKeyframeSelection({ loc, clipId: clip.id ?? '', key: channel.key });
    setPicked([]); setCurve(null); setMenu(null); setDraft(null);
    await commit(next);
  }, [clip.id, commit, loc]);
  const paste = React.useCallback(async (channel: KeyframeChannel) => {
    if (!clipboard?.length || channel.kind === 'pan') return;
    const at = Math.round(Math.max(boundsOf(channel).minAt, Math.min(boundsOf(channel).maxAt,
      channelSecondsOf(clip, channel.clock, playheadMs / 1000))) * 1000) / 1000;
    /* a cubic bezier is a transform or effect rule; the other models would read it as linear, so it is not pasted */
    const usable = clipboard.map((point) => {
      if ((channel.kind === 'speed' || channel.kind === 'volume') && point.ease?.startsWith('cubic-bezier(')) {
        const copy = { ...point };
        delete copy.ease;
        return copy;
      }
      return { ...point };
    });
    const next = pastePoints(channel, usable, at, boundsOf(channel));
    setDraft(null); setMenu(null); setPicked([]);
    await commit(next);
  }, [clip, channelSecondsOf, commit, playheadMs]);
  const ease = React.useCallback(async (channel: KeyframeChannel, indexes: readonly number[], value: string) => {
    const pickedSet = new Set(indexes);
    const next = { ...channel, points: channel.points.map((point, i) => pickedSet.has(i) ? { ...point, ease: value } : point) };
    setMenu(null); setDraft(null);
    await commit(next);
  }, [commit]);
  /* Plan M1-4: the animation switch keeps every frame and only stops them driving the value; a clear is its own edit,
     so one undo puts the frames back. Both are refused where the model keeps no switch. */
  const toggleAnimation = React.useCallback(async (channel: KeyframeChannel) => {
    if (!switchable(channel)) return;
    setDraft(null); setMenu(null);
    await commit({ ...channel, enabled: channel.enabled === false });
  }, [commit]);
  const clearAll = React.useCallback(async (channel: KeyframeChannel) => {
    if (!switchable(channel) || !channel.points.length) return;
    setDraft(null); setMenu(null); setCurve(null);
    await commit({ ...channel, points: [] });
  }, [commit]);

  /* Plan M1-7: navigation lands on the channel's neighbouring frame, from the playhead or the picked one. */
  const navigate = (channel: KeyframeChannel, direction: 1 | -1, from?: number): void => {
    const at = neighborAt(channel.points, from ?? channelSecondsOf(clip, channel.clock, playheadMs / 1000), direction);
    if (at == null) return;
    const index = channel.points.findIndex((point) => Math.abs(point.at - at) <= 0.0005);
    if (index < 0) return;
    setPicked([index]);
    selectPoint(channel, index);
    setCurve(null);
  };

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (drag.current) { event.preventDefault(); drag.current.cancel(); return; }
        if (boxDrag.current) { event.preventDefault(); boxDrag.current.cancel(); return; }
        setCurve(null); setMenu(null); setPicked([]);
        if (getKeyframeSelection()?.loc === loc) setKeyframeSelection(null);
        return;
      }
      if (!shown) return;
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.shiftKey) {
        event.preventDefault();
        navigate(shown, event.key === 'ArrowRight' ? 1 : -1, picked.length ? shown.points[picked[picked.length - 1]!]?.at : undefined);
        return;
      }
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      /* the picked frames go together; with none picked, the one under the selection */
      const indexes = picked.length ? picked : shown.points.reduce<number[]>((out, point, index) => {
        if (active?.at != null && Math.abs(point.at - active.at) <= 0.001) out.push(index);
        return out;
      }, []);
      if (!indexes.length) return;
      event.preventDefault(); event.stopImmediatePropagation();
      void remove(shown, indexes);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active?.at, loc, picked, remove, shown]);

  const startDrag = (event: React.PointerEvent, channel: KeyframeChannel, index: number): void => {
    if (event.button !== 0 || disabled) return;
    event.preventDefault(); event.stopPropagation();
    /* Shift adds or takes one frame out of the selection instead of starting a move */
    if (event.shiftKey) {
      setPicked((before) => before.includes(index) ? before.filter((each) => each !== index) : [...before, index]);
      return;
    }
    const group = picked.includes(index) && picked.length ? picked : [index];
    setPicked(group);
    selectPoint(channel, index);
    const startX = event.clientX;
    const before = channel;
    let next: KeyframeChannel | null = null;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      const onPlayhead = channelSecondsOf(clip, channel.clock, playheadMs / 1000);
      /* the playhead and every other frame the lane draws (the dragged one excepted) are the snap targets */
      const targets = [onPlayhead];
      for (const each of channels) {
        each.points.forEach((point, i) => {
          if (each.key === channel.key && i === index) return;
          targets.push(channelSecondsOf(clip, channel.clock, filmSecondsOf(clip, each.clock, point.at)));
        });
      }
      let at = before.points[index]!.at + (ev.clientX - startX) / pxPerMs / 1000;
      /* a frame that comes within six pixels of one lands on it */
      at = snapAt(at, targets, 6 / pxPerMs / 1000);
      if (index === 0 && channel.kind === 'volume') at = 0;
      next = moveGroup(before, group, at - before.points[index]!.at, boundsOf(channel));
      setDraft(next);
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      if (drag.current?.cancel === cancel) drag.current = null;
    };
    const cancel = (): void => { cleanup(); setDraft(null); };
    const up = (): void => {
      cleanup();
      if (moved && next) { setDraft(null); void commit(next); }
    };
    drag.current = { cancel };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  /* Plan M1-7: a drag on the lane's empty space selects the frames it touches; Shift adds to the selection. */
  const startBox = (event: React.PointerEvent<HTMLDivElement>, channel: KeyframeChannel): void => {
    if (event.button !== 0 || disabled) return;
    if ((event.target as HTMLElement).closest('[data-keyframe-point]')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const atOf = (clientX: number): number => channelSecondsOf(clip, channel.clock, (leftMs + (clientX - rect.left) / pxPerMs) / 1000);
    const from = atOf(event.clientX);
    const additive = event.shiftKey;
    let latest = { from, to: from };
    let moved = false;
    const move = (ev: PointerEvent): void => {
      moved = true;
      latest = { from, to: atOf(ev.clientX) };
      setBox({ key: channel.key, ...latest });
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      if (boxDrag.current?.cancel === cancel) boxDrag.current = null;
    };
    const cancel = (): void => { cleanup(); setBox(null); };
    const up = (): void => {
      cleanup();
      setBox(null);
      if (!moved) return;
      const indexes = boxIndexes(channel.points, latest.from, latest.to);
      selectChannel(channel);
      setPicked((before) => additive ? [...new Set([...before, ...indexes])] : indexes);
    };
    boxDrag.current = { cancel };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  const menuItems: ContextMenuEntry[] = shown && menu ? (() => {
    const group = picked.includes(menu.index) && picked.length ? picked : [menu.index];
    return [
      { id: 'copy', label: t('timeline.keyframe.copy'), onSelect: () => { clipboard = copySelection(shown, group); setMenu(null); } },
      { id: 'paste', label: t('timeline.keyframe.paste'), disabled: !clipboard?.length || shown.kind === 'pan', onSelect: () => void paste(shown) },
      { id: 's1', separator: true as const },
      { id: 'delete', label: t('effects.keyframe.delete'), disabled: shown.kind === 'pan' || shown.points.length - group.length < 2, onSelect: () => void remove(shown, group) },
      { id: 'clear', label: t('timeline.keyframe.clear'), disabled: !switchable(shown) || !shown.points.length, onSelect: () => void clearAll(shown) },
      ...(shown.kind === 'volume' || shown.kind === 'transform' || shown.kind === 'effect' ? [
        { id: 's2', separator: true as const },
        ...(['linear', 'ease-in', 'ease-out', 'ease-in-out', ...(shown.kind === 'volume' ? ['hold'] : [])].map((value) => ({
          id: `ease-${value}`, label: t(`timeline.keyframe.ease.${value}`), onSelect: () => void ease(shown, group, value),
        }))),
      ] : []),
    ];
  })() : [];

  if (!channels.length) return null;
  return (
    <div ref={root} data-keyframe-track="" className="relative z-20 shrink-0 border-t bg-[var(--bg-panel)]" style={{ borderColor: 'var(--border)' }}>
      <div className="flex h-5 items-center gap-2 px-2 text-[10px] text-[var(--text-muted)]" style={{ background: 'var(--bg-field)' }}>
        <Diamond size={9} className="text-[var(--accent)]" />
        <span className="font-medium">{t('timeline.keyframe.title')}</span>
        <span className="truncate">{clip.id}</span>
        {error ? <span className="truncate text-[var(--err)]" title={error}>{error}</span> : null}
        {shown ? (
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {picked.length ? <span data-keyframe-picked-count="" className="text-[var(--accent)]">{picked.length}</span> : null}
            <button type="button" data-keyframe-nav="prev" disabled={disabled} aria-label={t('timeline.keyframe.prev')}
              title={t('timeline.keyframe.prev')} onClick={() => navigate(shown, -1)}
              className="flex h-4 w-4 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)] disabled:opacity-40">
              <ChevronLeft size={10} />
            </button>
            <button type="button" data-keyframe-nav="next" disabled={disabled} aria-label={t('timeline.keyframe.next')}
              title={t('timeline.keyframe.next')} onClick={() => navigate(shown, 1)}
              className="flex h-4 w-4 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)] disabled:opacity-40">
              <ChevronRight size={10} />
            </button>
          </span>
        ) : null}
      </div>
      <div className="max-h-32 overflow-y-auto">
        {channels.map((channel) => {
          const points = pointsOnFilm(clip, channel);
          const isSelected = channel.key === active?.key;
          const on = channel.enabled !== false;
          return (
            <div key={channel.key} data-keyframe-channel={channel.key} data-keyframe-enabled={on ? 'on' : 'off'}
              className={`flex h-[18px] items-stretch text-[10px] ${isSelected ? 'bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]' : ''} ${on ? '' : 'opacity-60'}`}>
              <button type="button" onClick={() => selectChannel(channel)} disabled={disabled}
                className={`w-[104px] shrink-0 truncate border-r px-2 text-left ${isSelected ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}
                style={{ borderColor: 'var(--border)' }} title={channel.label}>{channel.label}</button>
              <button type="button" disabled={disabled || !switchable(channel)} onClick={() => void toggleAnimation(channel)}
                data-keyframe-switch={on ? 'on' : 'off'} aria-pressed={on}
                aria-label={t(on ? 'timeline.keyframe.disable' : 'timeline.keyframe.enable')}
                title={t(on ? 'timeline.keyframe.disable' : 'timeline.keyframe.enable')}
                className={`flex w-[18px] shrink-0 items-center justify-center border-r disabled:opacity-30 ${
                  on ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}
                style={{ borderColor: 'var(--border)' }}>
                <Power size={9} />
              </button>
              <div className="relative min-w-0 flex-1" style={{ width: widthMs * pxPerMs }}
                data-keyframe-lane={channel.key} onPointerDown={(event) => startBox(event, channel)}>
                <div className="absolute inset-y-0 w-px bg-[var(--text)] opacity-60" style={{ left: (playheadMs - leftMs) * pxPerMs }} />
                {box?.key === channel.key ? (() => {
                  const a = (filmSecondsOf(clip, channel.clock, box.from) * 1000 - leftMs) * pxPerMs;
                  const b = (filmSecondsOf(clip, channel.clock, box.to) * 1000 - leftMs) * pxPerMs;
                  return <div data-keyframe-box="" className="pointer-events-none absolute inset-y-0 border-x bg-[color-mix(in_srgb,var(--accent)_18%,transparent)]"
                    style={{ left: Math.min(a, b), width: Math.abs(b - a), borderColor: 'var(--accent)' }} />;
                })() : null}
                {points.map((point, index) => {
                  const x = (point.at * 1000 - leftMs) * pxPerMs;
                  if (x < -8 || x > widthMs * pxPerMs + 8) return null;
                  const isPicked = picked.includes(index);
                  return (
                    <button key={`${point.at}:${index}`} type="button" disabled={disabled}
                      data-keyframe-point={index} data-keyframe-picked={isPicked ? 'true' : undefined}
                      aria-pressed={isPicked} aria-label={`${channel.label} ${point.at.toFixed(2)}s`}
                      onPointerDown={(event) => startDrag(event, channel, index)}
                      onDoubleClick={(event) => {
                        event.preventDefault(); event.stopPropagation(); selectPoint(channel, index); openCurve(index);
                      }}
                      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); selectPoint(channel, index); setMenu({ x: event.clientX, y: event.clientY, index }); }}
                      className={`absolute top-1/2 flex h-4 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center ${
                        isPicked ? 'scale-125 text-[var(--accent)]' : 'text-[var(--accent)]'}`}
                      style={{ left: x }}>
                      <Diamond size={8} fill={isPicked ? 'currentColor' : 'none'} />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {curve != null && shown && panel ? createPortal(
        <div data-keyframe-graph-panel=""
          style={{
            position: 'fixed', left: panel.left, bottom: panel.bottom, width: 300, maxWidth: 'calc(100vw - 16px)',
            zIndex: 80, maxHeight: Math.max(140, window.innerHeight - panel.bottom - 24),
          }}
          className="space-y-2 overflow-y-auto rounded-[6px] border bg-[var(--bg-panel)] p-2 shadow-lg"
          onPointerDown={(event) => event.stopPropagation()}>
          {/* keyed by the channel and the point's place on it, not by its second: a drag that moves the frame must not
              remount the panel (it would drop the graph's value/rate mode back to value) */}
          <ValueGraphEditor key={`${shown.key}:${curve}`} channel={shown} {...boundsOf(shown)}
            onClose={() => { setCurve(null); setPanel(null); }} onCommit={(next) => { setDraft(null); void commit(next); }} />
          {shown.kind === 'transform' || shown.kind === 'effect' ? (
            <CurveEditor key={`${shown.key}:${curve}:curve`} point={effectPointOf(shown.points[curve]!)}
              onEasing={(value) => {
                const next = { ...shown, points: shown.points.map((point, i) => i === curve ? {
                  ...point, ease: value.curve ? `cubic-bezier(${value.curve.join(', ')})` : value.ease ?? 'linear',
                } : point) };
                setDraft(next); void commit(next);
              }} />
          ) : null}
        </div>,
        document.body,
      ) : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
