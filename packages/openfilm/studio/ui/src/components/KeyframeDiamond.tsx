/**
 * The keyframe diamond at the end of a parameter's row (the plan's K1–K4): a parameter with no animation yet, one
 * whose keyframes are elsewhere, and one with a keyframe right under the playhead are three different pictures, and a
 * press means a different thing in each — make the channel, take that keyframe away, or add one here.
 *
 * The column is 78px on every row, so the diamonds line up: three 18px slots (the keyframe before, the diamond, the
 * one after), two 6px gaps and the 1px rule against the value, with 11px of padding. The power switch and "clear this
 * parameter's animation" live in the column's right-click menu, so a row has one icon and not two.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight, Diamond, Power } from 'lucide-react';

import { useT } from '@/i18n';
import { diamondState, neighbourPoints, pressedPoints } from '@/lib/param-keyframe';
import type { ChannelClip, KeyframeChannel, KeyframePoint } from '@/lib/keyframe-model';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';

/** The inspector's way to the film's keyframes: the clip behind a location, the film's `@keyframes`, the playhead. */
export interface ParamKeyframeHost {
  /** The film's root `@keyframes` (a clip's transform channels are animations written there). */
  keyframes?: Record<string, string>;
  /** The clip a film.html location names, as the channel model reads it. */
  clipOf: (loc: string) => ChannelClip | null;
  /** The playhead, in film seconds. */
  filmSeconds: number;
  /** Writes one channel: one edit, one undo step. */
  commit: (loc: string, channel: KeyframeChannel) => void;
  /** Clears a channel whose model has no empty form (a volume curve is a field): one undo. */
  clear?: (loc: string, channel: KeyframeChannel) => void;
  /** Shows a film second (the arrows): the player's seek. */
  seek?: (filmSeconds: number) => void;
}

export interface KeyframeDiamondProps {
  /** The parameter's channel, or null when it has no keyframes yet. */
  channel: KeyframeChannel | null;
  /** A channel of the same parameter with no points: its kind, key, range and clock for the first press. */
  empty: KeyframeChannel;
  /** The value a new keyframe takes, on the channel's own clock. */
  value: number;
  /** The playhead, on the channel's own clock. */
  at: number;
  /** Pins a model's own first point before the new one goes in (a volume curve starts at the source's start). */
  firstPoints?: (at: number, value: number) => KeyframePoint[];
  /** A press that takes a point away leaves fewer than this: the model cannot hold it (a volume curve keeps two). */
  minPoints?: number;
  /** Why nothing can be written here (the playhead on the source's last frame): the diamond is off and says so. */
  disabledReason?: string;
  /** The timeline's selection: the diamond picks the point it writes. */
  onSelect?: (at?: number) => void;
  /** A film second the arrows go to. */
  onSeek?: (filmSeconds: number) => void;
  /** The animation switch, in the right-click menu; absent on a model that has no switch. */
  onToggle?: () => void;
  /** Clears every keyframe of the parameter, after the menu asks; one undo puts them back. */
  onClear?: () => void;
  commit: (channel: KeyframeChannel) => void;
}

/** The column's width: three 18px slots, two 6px gaps, the 1px rule and 11px of padding. */
export const KEYFRAME_COLUMN = 78;

export function KeyframeDiamond({
  channel, empty, value, at, firstPoints, minPoints = 0, disabledReason, onSelect, onSeek, onToggle, onClear, commit,
}: KeyframeDiamondProps) {
  const t = useT();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const [asking, setAsking] = React.useState(false);
  const ref = React.useRef<HTMLSpanElement>(null);
  const state = diamondState(channel, at);
  const near = neighbourPoints(channel, at);
  const tooFew = Boolean(channel && state === 'on' && channel.points.length <= minPoints);
  const off = disabledReason;
  const pressOff = off ?? (tooFew ? t('inspector.paramKeyframe.keepTwo') : undefined);
  const press = state === 'on' ? t('effects.keyframe.remove') : t('effects.keyframe.add');
  const toggle = () => {
    if (pressOff) return;
    const points = pressedPoints(channel, value, at, firstPoints?.(at, value));
    if (channel && points.length < minPoints) return;
    commit({ ...(channel ?? empty), points });
    onSelect?.(state === 'on' ? undefined : at);
  };
  const openMenu = (event?: React.SyntheticEvent) => {
    if (!channel || (!onToggle && !onClear)) return;
    event?.preventDefault();
    const rect = ref.current!.getBoundingClientRect();
    setMenu({ x: rect.right, y: rect.bottom + 4, top: rect.top - 4 });
  };
  const items: ContextMenuEntry[] = channel ? [
    ...(onToggle ? [{
      id: 'param-keyframe-switch',
      label: t(channel.enabled === false ? 'effects.keyframe.enable' : 'effects.keyframe.disable'),
      icon: <Power size={11} />,
      onSelect: onToggle,
    }] : []),
    ...(onClear ? [{
      id: 'param-keyframe-clear',
      label: t('effects.keyframe.clear'),
      icon: <Diamond size={11} />,
      danger: true,
      onSelect: () => setAsking(true),
    }] : []),
  ] : [];
  return (
    <span
      ref={ref}
      data-param-keyframe={state}
      onContextMenu={openMenu}
      onKeyDown={(event) => {
        /* the menu is the only way to the switch and the clear: the keyboard opens it too */
        if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) openMenu(event);
      }}
      className="flex h-[26px] shrink-0 items-center justify-end pl-[5px] pr-[6px]"
      style={{ width: KEYFRAME_COLUMN }}
    >
      <span aria-hidden className="h-[14px] w-px shrink-0 bg-[var(--border)]" />
      <span className="flex items-center gap-[6px]">
        <button
          type="button"
          disabled={Boolean(off) || !near.prev}
          aria-label={t('effects.keyframe.prev')}
          title={t('effects.keyframe.prev')}
          onClick={() => { if (near.prev) { onSeek?.(near.prev.at); onSelect?.(near.prev.at); } }}
          className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30"
        >
          <ChevronLeft size={11} />
        </button>
        <button
          type="button"
          disabled={Boolean(pressOff)}
          aria-pressed={state === 'on'}
          aria-label={pressOff ?? press}
          title={pressOff ?? press}
          onClick={toggle}
          className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] transition hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40 ${
            state === 'none' ? 'text-[var(--text-faint)]' : 'text-[var(--accent)]'}`}
        >
          <Diamond size={9} strokeWidth={state === 'some' ? 2.6 : 1.6} fill={state === 'on' ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          disabled={Boolean(off) || !near.next}
          aria-label={t('effects.keyframe.next')}
          title={t('effects.keyframe.next')}
          onClick={() => { if (near.next) { onSeek?.(near.next.at); onSelect?.(near.next.at); } }}
          className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30"
        >
          <ChevronRight size={11} />
        </button>
      </span>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align="end" dense items={items} trigger={ref} onClose={() => setMenu(null)} />
      ) : null}
      <ConfirmDialog
        open={asking}
        danger
        title={t('inspector.paramKeyframe.clearTitle')}
        description={t('inspector.paramKeyframe.clearAsk')}
        confirmLabel={t('inspector.paramKeyframe.clearYes')}
        onConfirm={() => { setAsking(false); onClear?.(); }}
        onCancel={() => setAsking(false)}
      />
    </span>
  );
}
