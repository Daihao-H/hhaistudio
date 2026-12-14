/**
 * The clip disc: ⇧-click a clip and its commands come up around the pointer, so the two people reach for most
 * (speed, volume) are one flick away instead of two menu levels down. ⌘/Ctrl-click keeps the old add-or-take-away.
 *
 * It is a *view of lib/clip-commands* and nothing more: the ids, the order, what is shown for an audio clip or a still,
 * and what each one calls all come from there, which is what keeps the disc and the right-click menu from drifting.
 * An audio clip carries the audio-node toolbar's actions as sectors too (SPEC §2–§5), so it draws eleven; Delete stays
 * red and last, and the numbers 1–9 follow what is drawn.
 *
 * Three behaviours that are not obvious:
 *   · **A press outside closes it, and a press inside is not "outside"** — the panel is portalled with the disc, and a
 *     press in either stops at the shell (the timeline's own press handlers never see it).
 *   · **Esc is taken in the capture phase** — the timeline's Esc clears the selection (Timeline `:2512`); while the
 *     disc is up, Esc belongs to the disc, as Speed mode's own Esc does (Timeline `:3315-3323`).
 *   · **It follows the clip** — `anchorKey` changes when the view scrolls or zooms, and `resolve` puts the disc back
 *     over the same point of the clip; a clip scrolled out of sight closes the disc rather than leaving it floating.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  Captions, CopyPlus, Download, FolderPlus, Frame, Gauge, Layers, ScanText, Scissors, Sparkles, Trash2, Volume2,
} from 'lucide-react';

import { useT } from '@/i18n';
import {
  clipCommands, discSectors,
  type ClipCommand, type ClipCommandContext, type ClipCommandDeps, type ClipCommandId, type ClipCommandState,
} from '@/lib/clip-commands';
import type { TimelineBlock } from '@/lib/timeline-layout';
import { useTimelinePrefs } from '@/lib/timeline-prefs';
import { isTypingTarget } from '../typing-target';
import { SpeedPanel, VolumePanel } from './DiscPanels';
/** The disc's geometry, px. A sector's label sits midway out; the hole in the middle says what is picked. */
const R_OUT = 100;
const R_IN = 40;
const LABEL_R = 70;
const SIZE = R_OUT * 2 + 16;
const GAP_DEG = 1.6;
/** An audio clip's eleven sectors pack twice as tight as six: the disc grows a ring and the labels one step
    smaller, or the labels run into each other (a video keeps the original size). */
const R_OUT_AUDIO = 124;
const LABEL_R_AUDIO = 96;
const SIZE_AUDIO = R_OUT_AUDIO * 2 + 16;
/** The gap between the disc and its panel, px: bridged so crossing it is not leaving. */
const PANEL_GAP = 14;
/** How long after the pointer leaves the disc (and its bridge) the panel closes: time to cross the gap. */
const CLOSE_MS = 240;

const ICONS: Record<ClipCommandId, React.ReactNode> = {
  speed: <Gauge size={16} />,
  volume: <Volume2 size={16} />,
  subtitle: <Captions size={16} />,
  picture: <Frame size={16} />,
  analyze: <ScanText size={16} />,
  trim: <Scissors size={16} />,
  stem: <Layers size={16} />,
  storyboard: <Sparkles size={16} />,
  library: <FolderPlus size={16} />,
  export: <Download size={16} />,
  duplicate: <CopyPlus size={16} />,
  remove: <Trash2 size={16} />,
};

export interface ClipDiscProps {
  /** The centre, in viewport px: where the press was, kept inside the window. */
  at: { x: number; y: number };
  /** Where the centre is now, as the clip is drawn now; null closes it (the clip scrolled out of sight). */
  resolve?: () => { x: number; y: number } | null;
  /** Changes whenever the view does (scroll, zoom): the disc re-asks `resolve`. */
  anchorKey?: string;
  /** The clips the commands act on: the selection the press left. */
  blocks: readonly TimelineBlock[];
  /** The clip pressed: single-clip commands act on it, and the panels show its values. */
  clicked: TimelineBlock;
  /** Any of them on a locked track: the sectors stay, disabled, with the reason. */
  locked: boolean;
  /** The clip pressed's own transcription runs now: its sector is the way to call it off. */
  transcribing?: boolean;
  /** How far it has got, 0–100 (a local one is heard in windows); absent: not known yet. */
  transcribingPct?: number | null;
  /** Another clip is being transcribed: this disc's subtitle sector waits, greyed. */
  subtitleBusy?: boolean;
  /** The values the panels start at, as the timeline draws them. */
  values: { speed: number; volume: number };
  deps: ClipCommandDeps;
  onClose: () => void;
}

/** An annular sector, clockwise, in radians, centred in the disc's own box. */
function sectorPath(a0: number, a1: number, rOut: number, c: number): string {
  const x = (r: number, a: number) => c + r * Math.cos(a);
  const y = (r: number, a: number) => c + r * Math.sin(a);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return [
    `M ${x(rOut, a0)} ${y(rOut, a0)}`,
    `A ${rOut} ${rOut} 0 ${large} 1 ${x(rOut, a1)} ${y(rOut, a1)}`,
    `L ${x(R_IN, a1)} ${y(R_IN, a1)}`,
    `A ${R_IN} ${R_IN} 0 ${large} 0 ${x(R_IN, a0)} ${y(R_IN, a0)}`,
    'Z',
  ].join(' ');
}

/** The words for why a sector cannot run (a locked track, a time-remapped clip, an action the toolbar refuses). */
function blockedText(t: (path: string) => string, reason: ClipCommandState['reason']): string {
  switch (reason) {
    case 'locked': return t('timeline.trackLocked');
    case 'time-remap': return t('timeline.timeRemapLocked');
    case 'speed-curve': return t('inspector.speedCurveHint');
    case 'no-audio': return t('clipDisc.noAudio');
    case 'transcribing': return t('clipDisc.transcribing');
    case 'multi': return t('audioNode.reason.multi');
    case 'missing': return t('audioNode.reason.missing');
    case 'notWired': return t('audioNode.reason.notWired');
    default: return t('timeline.menuCopyNone');
  }
}

/**
 * The disc. `at` is the press point; everything it shows comes from the command table.
 */
export function ClipDisc({ at, resolve, anchorKey, blocks, clicked, locked, transcribing, transcribingPct, subtitleBusy, values, deps, onClose }: ClipDiscProps) {
  const t = useT();
  const prefs = useTimelinePrefs();
  const cmds = React.useMemo(() => clipCommands(deps), [deps]);
  const ctx: ClipCommandContext = React.useMemo(
    () => ({ blocks, clicked, locked, transcribing, subtitleBusy, values }),
    [blocks, clicked, locked, transcribing, subtitleBusy, values],
  );
  /* the sectors kept in Settings › Keyboard shortcuts; with none left ⇧-click is a plain click (Timeline) */
  const sectors = React.useMemo(() => discSectors(cmds, ctx, prefs.disc), [cmds, ctx, prefs.disc]);
  const [pos, setPos] = React.useState(at);
  const [hovered, setHovered] = React.useState<ClipCommandId | null>(null);
  const [panel, setPanel] = React.useState<ClipCommandId | null>(null);
  /* a panel clicked open stays while the pointer goes to it; a hover-opened one closes when the pointer leaves */
  const [pinned, setPinned] = React.useState(false);
  const root = React.useRef<HTMLDivElement | null>(null);
  const closeTimer = React.useRef(0);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const resolveRef = React.useRef(resolve);
  resolveRef.current = resolve;

  /* The panel is not taken down the moment the pointer steps off a sector: it waits out the crossing to the panel,
     and a pinned panel (clicked open) does not close on leaving at all. */
  const cancelClose = React.useCallback(() => {
    if (closeTimer.current) { window.clearTimeout(closeTimer.current); closeTimer.current = 0; }
  }, []);
  const leave = React.useCallback(() => {
    setHovered(null);
    if (pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setPanel(null), CLOSE_MS);
  }, [pinned, cancelClose]);
  React.useEffect(() => cancelClose, [cancelClose]);

  /* The same point of the clip, wherever the view moved to. Keyed on the view alone: `resolve` is a new closure each
     render, and re-asking it on every render would set the position every time. Scroll does not bubble, so it is taken
     in the capture phase — that is how the disc follows the rows up and down, not just left and right. */
  const reposition = React.useCallback(() => {
    const next = resolveRef.current?.();
    if (next) setPos(next);
    else onCloseRef.current();
  }, []);
  React.useLayoutEffect(() => { reposition(); }, [anchorKey, reposition]);
  React.useEffect(() => {
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [reposition]);

  React.useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  /* the clip went away (an undo, an agent's edit): the disc goes with it */
  React.useEffect(() => {
    if (!blocks.some((b) => b.id === clicked.id)) onCloseRef.current();
  }, [blocks, clicked.id]);
  /* settings took every sector away: there is no disc left to show (Timeline starts it again if one comes back) */
  React.useEffect(() => {
    if (!sectors.length) onCloseRef.current();
  }, [sectors.length]);

  React.useEffect(() => { if (!panel) setPinned(false); }, [panel]);

  const runSector = React.useCallback((cmd: ClipCommand) => {
    if (!cmd.state(ctx).enabled) return;
    if (cmd.kind === 'panel') {
      cancelClose();
      if (pinned && panel === cmd.id) { setPanel(null); setPinned(false); return; }
      /* clicked open: pinned until Esc, a press outside, or another sector */
      setPanel(cmd.id);
      setPinned(true);
      return;
    }
    cmd.run(ctx);
    onCloseRef.current();
  }, [ctx, pinned, panel, cancelClose]);

  /* Esc and 1–6: capture, so the timeline's own Esc (clearing the selection) never sees them. */
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      const digit = /^[1-9]$/.test(e.key) ? Number(e.key) : null;
      if (digit == null) return;
      const cmd = sectors[digit - 1];
      if (!cmd) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      runSector(cmd);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [sectors, runSector]);

  /* A press anywhere else closes it; a press in the disc or its panel is the disc's (the shells stop theirs too). */
  React.useEffect(() => {
    const down = (e: PointerEvent) => {
      const node = e.target;
      if (node instanceof Node && root.current?.contains(node)) return;
      onCloseRef.current();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);

  /* an audio clip draws twice the sectors of a video: the disc grows a ring and the labels one step smaller,
     so eleven labels keep their air where six had plenty */
  const crowded = sectors.length > 6;
  const rOut = crowded ? R_OUT_AUDIO : R_OUT;
  const labelR = crowded ? LABEL_R_AUDIO : LABEL_R;
  const size = crowded ? SIZE_AUDIO : SIZE;
  const step = (Math.PI * 2) / Math.max(1, sectors.length);
  const gap = (GAP_DEG * Math.PI) / 180;
  const start = -Math.PI / 2;
  const title = clicked.title.length > 8 ? `${clicked.title.slice(0, 8)}…` : clicked.title;
  /* the panel hangs on the side with room for it */
  const panelRight = pos.x + rOut + PANEL_GAP + 236 < window.innerWidth;
  const active = panel ? sectors.find((c) => c.id === panel) : null;
  const lengthMs = Math.max(0, clicked.endMs - clicked.startMs);

  if (typeof document === 'undefined' || !sectors.length) return null;

  return createPortal(
    <div
      ref={root}
      role="menu"
      data-clip-disc=""
      aria-label={t('clipDisc.title')}
      tabIndex={-1}
      /* the shell takes no clicks of its own: the sectors and the panel do */
      className="fixed z-[10055] outline-none"
      style={{ left: pos.x, top: pos.y }}
      onPointerEnter={cancelClose}
      onPointerLeave={leave}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {/* 这层盒子只负责把圆盘摆到指针上：它自己不吃点击，扇区用 pointer-events:auto 单独接管 */}
      <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="block drop-shadow-[0_12px_28px_rgba(0,0,0,0.32)]"
          /* 透明的圆外区域 / 中心圆不吃点击：否则它们会挡住下面的时间线（点第二个片段时被圆盘截走） */
          style={{ animation: 'openfilm-rise 0.12s ease-out both', pointerEvents: 'none' }}
        >
          {sectors.map((cmd, i) => {
            const state = cmd.state(ctx);
            const a0 = start + i * step + gap;
            const a1 = start + (i + 1) * step - gap;
            const hot = hovered === cmd.id && state.enabled;
            const stroke = !state.enabled
              ? 'var(--border)'
              : cmd.danger
                ? hot ? 'var(--err)' : 'color-mix(in oklab, var(--err) 55%, var(--border))'
                : hot ? 'var(--accent)' : 'var(--border)';
            return (
              <g key={cmd.id}>
                <title>{state.enabled ? t(cmd.labelKey) : blockedText(t, state.reason)}</title>
                <path
                  role="menuitem"
                  data-disc-sector={cmd.id}
                  aria-label={t(cmd.labelKey)}
                  aria-disabled={!state.enabled}
                  d={sectorPath(a0, a1, rOut, size / 2)}
                  fill="var(--bg-raised)"
                  fillOpacity={hot ? 0.98 : 0.88}
                  stroke={stroke}
                  strokeWidth={hot ? 1.6 : 1}
                  className={state.enabled ? 'cursor-pointer' : 'cursor-default'}
                  /* 只有扇区自己接收指针；svg 的空白与中心圆放行到下面的时间线 */
                  style={{ pointerEvents: 'auto' }}
                  onPointerEnter={() => {
                    cancelClose();
                    setHovered(cmd.id);
                    if (state.enabled && cmd.kind === 'panel') { setPanel(cmd.id); setPinned(false); }
                  }}
                  onPointerLeave={() => setHovered((cur) => (cur === cmd.id ? null : cur))}
                  onClick={() => runSector(cmd)}
                />
              </g>
            );
          })}
          {/* the middle: what is picked, and the numbers that pick it */}
          <circle cx={size / 2} cy={size / 2} r={R_IN - 3} fill="var(--bg-raised)" fillOpacity={0.96} stroke="var(--border)" />
        </svg>

        {/* the icons and labels, placed by angle so they always sit on their own sector */}
        {sectors.map((cmd, i) => {
          const state = cmd.state(ctx);
          const mid = start + (i + 0.5) * step;
          const x = size / 2 + labelR * Math.cos(mid);
          const y = size / 2 + labelR * Math.sin(mid);
          const hot = hovered === cmd.id && state.enabled;
          const color = !state.enabled ? 'var(--text-faint)' : cmd.danger ? 'var(--err)' : hot ? 'var(--accent)' : 'var(--text)';
          /* the subtitle it is making now, and how far it has come: heard in windows, it can say that */
          const heard = cmd.id === 'subtitle' && transcribing && transcribingPct != null ? `${t('clipDisc.transcribing')} ${Math.round(transcribingPct)}%` : null;
          return (
            <div
              key={cmd.id}
              className="pointer-events-none absolute flex w-[76px] flex-col items-center gap-0.5 text-center"
              style={{ left: x, top: y, transform: 'translate(-50%, -50%)', color }}
            >
              {ICONS[cmd.id]}
              <span className={`font-medium leading-none ${crowded ? 'text-[10px]' : 'text-[10.5px]'}`}>{heard ?? t(cmd.labelKey)}</span>
            </div>
          );
        })}

        <div
          className="pointer-events-none absolute flex w-[76px] flex-col items-center justify-center gap-0.5 text-center"
          style={{ left: size / 2, top: size / 2, transform: 'translate(-50%, -50%)' }}
        >
          <span className="max-w-[70px] truncate text-[10.5px] leading-tight text-[var(--text)]">{title}</span>
          <span className="text-[9.5px] leading-none text-[var(--text-faint)]">1–{sectors.length}</span>
        </div>
      </div>

      {/* 扇形与面板之间的 14px 空隙用透明热区接上：鼠标从扇区斜向移进面板时不会落在空处 */}
      {active ? (
        <div
          aria-hidden
          data-disc-bridge=""
          className="absolute"
          style={{
            left: panelRight ? rOut : -(rOut + PANEL_GAP),
            top: 0,
            width: PANEL_GAP,
            height: 160,
            transform: 'translateY(-50%)',
          }}
          onPointerEnter={cancelClose}
        />
      ) : null}

      {active && active.kind === 'panel' ? (
        <div
          className="absolute"
          style={{
            left: panelRight ? rOut + PANEL_GAP : -(rOut + PANEL_GAP + 236),
            top: 0,
            transform: 'translateY(-50%)',
          }}
          onPointerEnter={() => { cancelClose(); setPanel(active.id); }}
        >
          {active.id === 'speed' ? (
            <SpeedPanel
              speed={values.speed}
              lengthMs={lengthMs}
              onCommit={(speed) => active.commit?.(ctx, speed)}
            />
          ) : active.id === 'volume' ? (
            <VolumePanel
              volume={values.volume}
              curve={clicked.volumeCurve}
              onCommit={(volume) => active.commit?.(ctx, volume)}
              onCurveCommit={deps.setVolumeCurve ? (curve) => deps.setVolumeCurve?.([clicked], curve) : undefined}
            />
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
