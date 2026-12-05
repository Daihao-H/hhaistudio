/** One timeline lane for every keyframed value of the selected clip, drawn on the film clock. */
import * as React from 'react';
import { Diamond, Power } from 'lucide-react';
import { useT } from '@/i18n';
import {
  channelSecondsOf, channelsOf, filmSecondsOf, pointsOnFilm,
  type ChannelClip, type KeyframeChannel, type KeyframePoint,
} from '@/lib/keyframe-model';
import { getKeyframeSelection, setKeyframeSelection, useKeyframeSelection } from '@/lib/keyframe-selection';
import type { EaseCurve, Keyframe } from '@/lib/effects/model';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { CurveEditor } from './effects/CurveEditor';
import { isTypingTarget } from './typing-target';

let clipboard: KeyframePoint | null = null;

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
  const [error, setError] = React.useState<string | null>(null);
  const drag = React.useRef<{ cancel: () => void } | null>(null);
  const shown = draft ?? selected;

  React.useEffect(() => {
    setDraft(null); setMenu(null); setCurve(null); setError(null);
    drag.current?.cancel(); drag.current = null;
  }, [loc, active?.key]);
  React.useEffect(() => () => drag.current?.cancel(), []);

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
  const remove = React.useCallback(async (channel: KeyframeChannel, index: number) => {
    if (channel.points.length <= 2) return;
    const next = { ...channel, points: channel.points.filter((_, i) => i !== index) };
    setKeyframeSelection({ loc, clipId: clip.id ?? '', key: channel.key });
    setCurve(null); setMenu(null); setDraft(null);
    await commit(next);
  }, [clip.id, commit, loc]);
  const paste = React.useCallback(async (channel: KeyframeChannel) => {
    if (!clipboard || channel.kind === 'pan') return;
    const limit = limitOf(channel);
    const time = clip.time ?? [];
    const min = channel.clock === 'source' && Number.isFinite(time[0]) ? time[0]! : channel.clock === 'film' && typeof clip.at === 'number' ? clip.at : 0;
    const at = Math.round(Math.max(min, Math.min(limit - 0.001, channelSecondsOf(clip, channel.clock, playheadMs))) * 1000) / 1000;
    const copied = { ...clipboard, at };
    if (channel.kind === 'speed' || channel.kind === 'volume' && copied.ease?.startsWith('cubic-bezier(')) delete copied.ease;
    const points = channel.points.filter((point) => Math.abs(point.at - at) > 0.001);
    points.push(copied);
    points.sort((a, b) => a.at - b.at);
    while (points.length > 128) {
      let best = 1;
      let gap = Infinity;
      for (let i = 1; i < points.length - 1; i += 1) {
        const nearest = Math.min(points[i]!.at - points[i - 1]!.at, points[i + 1]!.at - points[i]!.at);
        if (nearest < gap) { gap = nearest; best = i; }
      }
      points.splice(best, 1);
    }
    setDraft(null); setMenu(null);
    await commit({ ...channel, points });
  }, [clip, channelSecondsOf, commit, playheadMs]);
  const ease = React.useCallback(async (channel: KeyframeChannel, index: number, value: string) => {
    const next = { ...channel, points: channel.points.map((point, i) => i === index ? { ...point, ease: value } : point) };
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

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (drag.current) { event.preventDefault(); drag.current.cancel(); return; }
        setCurve(null); setMenu(null);
        if (getKeyframeSelection()?.loc === loc) setKeyframeSelection(null);
        return;
      }
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || !shown || active?.at == null) return;
      const index = shown.points.findIndex((point) => Math.abs(point.at - active.at!) <= 0.001);
      if (index < 0) return;
      event.preventDefault(); event.stopImmediatePropagation();
      void remove(shown, index);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active?.at, loc, remove, shown]);

  const startDrag = (event: React.PointerEvent, channel: KeyframeChannel, index: number): void => {
    if (event.button !== 0 || disabled) return;
    event.preventDefault(); event.stopPropagation();
    selectPoint(channel, index);
    const startX = event.clientX;
    const before = channel;
    const limit = limitOf(channel);
    let next: KeyframeChannel | null = null;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      const filmAt = filmSecondsOf(clip, channel.clock, before.points[index]!.at) + (ev.clientX - startX) / pxPerMs;
      let at = channelSecondsOf(clip, channel.clock, filmAt);
      const time = clip.time ?? [];
      const min = index === 0 ? channel.clock === 'source' && Number.isFinite(time[0]) ? time[0]! : 0 : before.points[index - 1]!.at + 0.001;
      const max = index === before.points.length - 1 ? Math.max(min, limit - 0.001) : before.points[index + 1]!.at - 0.001;
      at = Math.round(Math.max(min, Math.min(max, at)) * 1000) / 1000;
      if (index === 0 && channel.kind === 'volume') at = 0;
      next = { ...before, points: before.points.map((point, i) => i === index ? { ...point, at } : point) };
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

  const menuItems: ContextMenuEntry[] = shown && menu ? [
    { id: 'copy', label: t('timeline.keyframe.copy'), onSelect: () => { clipboard = shown.points[menu.index]!; setMenu(null); } },
    { id: 'paste', label: t('timeline.keyframe.paste'), disabled: !clipboard || shown.kind === 'pan', onSelect: () => void paste(shown) },
    { id: 's1', separator: true as const },
    { id: 'delete', label: t('effects.keyframe.delete'), disabled: shown.kind === 'pan' || shown.points.length <= 2, onSelect: () => void remove(shown, menu.index) },
    { id: 'clear', label: t('timeline.keyframe.clear'), disabled: !switchable(shown) || !shown.points.length, onSelect: () => void clearAll(shown) },
    ...(shown.kind === 'volume' || shown.kind === 'transform' || shown.kind === 'effect' ? [
      { id: 's2', separator: true as const },
      ...(['linear', 'ease-in', 'ease-out', 'ease-in-out', ...(shown.kind === 'volume' ? ['hold'] : [])].map((value) => ({
        id: `ease-${value}`, label: t(`timeline.keyframe.ease.${value}`), onSelect: () => void ease(shown, menu.index, value),
      }))),
    ] : []),
  ] : [];

  if (!channels.length) return null;
  return (
    <div data-keyframe-track="" className="relative shrink-0 border-t bg-[var(--bg-panel)]" style={{ borderColor: 'var(--border)' }}>
      <div className="flex h-5 items-center gap-2 px-2 text-[10px] text-[var(--text-muted)]" style={{ background: 'var(--bg-field)' }}>
        <Diamond size={9} className="text-[var(--accent)]" />
        <span className="font-medium">{t('timeline.keyframe.title')}</span>
        <span className="truncate">{clip.id}</span>
        {error ? <span className="truncate text-[var(--err)]" title={error}>{error}</span> : null}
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
              <div className="relative min-w-0 flex-1" style={{ width: widthMs * pxPerMs }}>
                <div className="absolute inset-y-0 w-px bg-[var(--text)] opacity-60" style={{ left: (playheadMs - leftMs) * pxPerMs }} />
                {points.map((point, index) => {
                  const x = (point.at - leftMs) * pxPerMs;
                  if (x < -8 || x > widthMs * pxPerMs + 8) return null;
                  return (
                    <button key={`${point.at}:${index}`} type="button" disabled={disabled}
                      data-keyframe-point={index} aria-label={`${channel.label} ${point.at.toFixed(2)}s`}
                      onPointerDown={(event) => startDrag(event, channel, index)}
                      onDoubleClick={(event) => {
                        if (channel.kind !== 'transform' && channel.kind !== 'effect') return;
                        event.preventDefault(); event.stopPropagation(); selectPoint(channel, index); setCurve(index);
                      }}
                      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); selectPoint(channel, index); setMenu({ x: event.clientX, y: event.clientY, index }); }}
                      className="absolute top-1/2 flex h-4 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center text-[var(--accent)]"
                      style={{ left: x }}>
                      <Diamond size={8} fill="currentColor" />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {curve != null && shown && (shown.kind === 'transform' || shown.kind === 'effect') ? (
        <div className="border-t p-2" style={{ borderColor: 'var(--border)' }}>
          <CurveEditor key={`${shown.key}:${shown.points[curve]!.at}`} point={effectPointOf(shown.points[curve]!)}
            onEasing={(value) => {
              const next = { ...shown, points: shown.points.map((point, i) => i === curve ? {
                ...point, ease: value.curve ? `cubic-bezier(${value.curve.join(', ')})` : value.ease ?? 'linear',
              } : point) };
              setDraft(next); void commit(next);
            }} />
        </div>
      ) : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
