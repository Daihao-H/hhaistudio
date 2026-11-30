/**
 * The clip's commands, once — the disc's six sectors and the clip menu's rows are two views of the same six things.
 *
 * The rule the task book sets (A1) is that the disc must never do what the menu does differently. Where a command is a
 * single action (Duplicate, Delete, Speed on) the menu's `onSelect` and the disc's sector call the *same function*,
 * injected here as a dep. Where the command needs a value (speed, volume) there is no menu row to share: the
 * context menu's contract carries `onSelect` and no value (ContextMenu.tsx:27-52), so those two carry a panel in the
 * disc instead and write through the same helpers the timeline's own handles use (lib/clip-volume). Fades stay in the
 * inspector: the disc makes subtitles where it used to fade.
 *
 * This file is pure: no React, no DOM, no words. The disc draws it, the menu may read it, and node can test it.
 */
import { canChangeSpeed } from './clip-speed.ts';
import { hasVolume } from './clip-volume.ts';
import type { TimelineBlock, TimelineBlockKind } from './timeline-layout.ts';

export type ClipCommandId = 'speed' | 'volume' | 'subtitle' | 'picture' | 'duplicate' | 'remove';

/** Why a command cannot run. The caller turns it into words (the menu's `hint`, the disc's title). */
export type ClipBlockReason = 'locked' | 'no-clip' | 'nothing-on-film' | 'time-remap' | 'speed-curve' | 'no-volume' | 'no-audio' | 'transcribing';

/** A command as a clip's state shows it: whether the sector exists at all, and whether it can be used. */
export interface ClipCommandState {
  /** False = the sector is left out (an audio clip has no picture; a still has no speed), and the disc re-spreads. */
  shown: boolean;
  enabled: boolean;
  reason: ClipBlockReason | null;
}

const OK: ClipCommandState = { shown: true, enabled: true, reason: null };
const OFF = (reason: ClipBlockReason, shown = true): ClipCommandState => ({ shown, enabled: false, reason });
const HIDDEN: ClipCommandState = { shown: false, enabled: false, reason: null };

/** The clips a command acts on, as the menu's `picked` and the disc's own selection. */
export interface ClipCommandContext {
  blocks: readonly TimelineBlock[];
  /** The clip actually pressed (the menu's `clicked`): a single-clip command acts on it. */
  clicked?: TimelineBlock;
  /** Any of them on a locked track (Timeline `:4513`). */
  locked: boolean;
  /** The clicked clip's transcription runs now: its sector can be pressed again to call it off. */
  transcribing?: boolean;
  /** Another clip of this project is being transcribed: the sector waits, greyed. */
  subtitleBusy?: boolean;
  /** The values the panels show, as the timeline draws them now. */
  values?: {
    /** The clicked clip's speed (1 = as is). */
    speed?: number;
    /** Its linear volume (1 = as is). */
    volume?: number;
  };
}

/** What a panel writes: one value, in the panel's own unit. */
export type ClipPanelValue = number | readonly [number, number];

/**
 * The side effects the commands run: the timeline's own handlers, handed in so the disc and the menu share them.
 * Every one of them is already an undo step of its own — the disc adds no second write.
 */
export interface ClipCommandDeps {
  /** The clip menu's Duplicate (`onDuplicate`, Timeline `:4743`). */
  duplicate?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** The clip menu's Delete / ⌫ (`magnetRemove`, Timeline `:4769`). */
  remove?: (blocks: readonly TimelineBlock[]) => void;
  /** The clip menu's Speed (`setSpeedFor`, Timeline `:4564`): turns the edge handles into speed handles. */
  toggleSpeed?: () => void;
  /** Select the clip and open the inspector at its picture/transform section. */
  openPicture?: (block: TimelineBlock) => void;
  /** Write a speed, as the inspector's slider does (one undo step). */
  setSpeed?: (blocks: readonly TimelineBlock[], speed: number) => void | Promise<unknown>;
  /** Write a volume on the whole selection, in dB steps (lib/clip-volume's own rule); `reference` is the clip dragged. */
  setVolume?: (blocks: readonly TimelineBlock[], volume: number, reference?: TimelineBlock) => void | Promise<unknown>;
  /** Write a volume curve whole, or `null` to delete it (the clip's constant `volume` is back). */
  setVolumeCurve?: (blocks: readonly TimelineBlock[], curve: readonly { at: number; gainDb: number }[] | null) => void | Promise<unknown>;
  /** Transcribe the clip's own sound into a transcript beside it (the film's subtitles then read it). */
  transcribeSubtitles?: (block: TimelineBlock) => void;
  /** Call off the transcription running now. */
  cancelTranscription?: () => void;
}

export interface ClipCommand {
  id: ClipCommandId;
  /** The i18n path of its label (existing menu keys where they exist: one name for one thing). */
  labelKey: string;
  /** 'action' runs once; 'panel' opens a controlled panel and writes on commit; 'jump' leaves the timeline. */
  kind: 'action' | 'panel' | 'jump';
  /** Delete: drawn red, always last. */
  danger?: boolean;
  /** The shortcut the menu shows (the disc shows it in the sector's hint). */
  shortcutKey?: string;
  state(ctx: ClipCommandContext): ClipCommandState;
  /** 'action' and 'jump'. */
  run(ctx: ClipCommandContext): void;
  /** 'panel': the value to show (undefined = none yet). */
  value?(ctx: ClipCommandContext): ClipPanelValue | undefined;
  /** 'panel': write it — the drag's release, one undo step. */
  commit?(ctx: ClipCommandContext, value: ClipPanelValue): void;
}

/** A picture a clip shows: a video or an MG page. Sounds and caption cues have none. */
const hasPicture = (kind: TimelineBlockKind): boolean => kind === 'video' || kind === 'mg';

/** A clip anyone can see on the film: written there, not a caption cue. */
const onFilm = (block: Pick<TimelineBlock, 'loc' | 'cue'> | undefined): boolean => Boolean(block?.loc) && !block?.cue;

/**
 * The speed a clip can change, or why not. A still has none (its length is not something it plays through); a clip
 * with a time-remap curve keeps its length for that curve instead (SPEC §1: the two are exclusive).
 */
function speedState(block: TimelineBlock | undefined, locked: boolean): ClipCommandState {
  if (!block) return HIDDEN;
  if (block.timeRemap) return OFF('time-remap');
  if (block.speedCurve?.length) return OFF('speed-curve');
  if (!canChangeSpeed(block)) return HIDDEN;
  if (locked) return OFF('locked');
  return OK;
}

function volumeState(block: TimelineBlock | undefined, locked: boolean): ClipCommandState {
  if (!block || !hasVolume(block)) return HIDDEN;
  if (!onFilm(block)) return OFF('nothing-on-film');
  return locked ? OFF('locked') : OK;
}

function subtitleState(block: TimelineBlock | undefined, locked: boolean, ctx: ClipCommandContext): ClipCommandState {
  if (!block || block.cue) return HIDDEN;
  if (block.kind !== 'video' && block.kind !== 'voice' && block.kind !== 'sfx' && block.kind !== 'music') return HIDDEN;
  if (!onFilm(block)) return OFF('nothing-on-film');
  if (locked) return OFF('locked');
  /* its own transcription runs: the same sector calls it off */
  if (ctx.transcribing) return OK;
  if (ctx.subtitleBusy) return OFF('transcribing');
  if (!hasVolume(block)) return OFF('no-audio');
  return OK;
}

/**
 * The six commands, in the disc's fixed order: speed, volume, subtitle, picture, duplicate, delete.
 *
 * A command's `state` reads the clip pressed (the menu's `clicked`), falling back to the first of the selection: a
 * command the disc shows is always about a clip someone can see.
 */
export function clipCommands(deps: ClipCommandDeps): readonly ClipCommand[] {
  const subject = (ctx: ClipCommandContext): TimelineBlock | undefined => ctx.clicked ?? ctx.blocks[0];
  return [
    {
      id: 'speed',
      labelKey: 'clipDisc.speed',
      kind: 'panel',
      state: (ctx) => speedState(subject(ctx), ctx.locked),
      run: () => deps.toggleSpeed?.(),
      value: (ctx) => ctx.values?.speed ?? 1,
      commit: (ctx, value) => { if (typeof value === 'number') void deps.setSpeed?.(ctx.blocks, value); },
    },
    {
      id: 'volume',
      labelKey: 'clipDisc.volume',
      kind: 'panel',
      state: (ctx) => volumeState(subject(ctx), ctx.locked),
      run: () => {},
      value: (ctx) => ctx.values?.volume ?? 1,
      commit: (ctx, value) => { if (typeof value === 'number') void deps.setVolume?.(ctx.blocks, value, ctx.clicked); },
    },
    {
      id: 'subtitle',
      labelKey: 'clipDisc.subtitle',
      kind: 'action',
      state: (ctx) => subtitleState(subject(ctx), ctx.locked, ctx),
      run: (ctx) => {
        const block = subject(ctx);
        if (ctx.transcribing) { deps.cancelTranscription?.(); return; }
        if (block?.src) deps.transcribeSubtitles?.(block);
      },
    },
    {
      id: 'picture',
      labelKey: 'clipDisc.picture',
      kind: 'jump',
      state: (ctx) => {
        const block = subject(ctx);
        if (!block || block.cue || !hasPicture(block.kind)) return HIDDEN;
        if (ctx.locked) return OFF('locked');
        return OK;
      },
      run: (ctx) => { const block = subject(ctx); if (block) deps.openPicture?.(block); },
    },
    {
      id: 'duplicate',
      labelKey: 'stageMenu.duplicate',
      kind: 'action',
      shortcutKey: 'duplicate',
      state: (ctx) => {
        if (!ctx.blocks.some((b) => b.clipId)) return OFF('no-clip');
        if (ctx.locked) return OFF('locked');
        return OK;
      },
      run: (ctx) => { void deps.duplicate?.(ctx.blocks.filter((b) => b.clipId)); },
    },
    {
      id: 'remove',
      labelKey: 'timeline.removeBlock',
      kind: 'action',
      danger: true,
      shortcutKey: 'remove',
      state: (ctx) => {
        if (!ctx.blocks.some((b) => onFilm(b))) return OFF('nothing-on-film');
        if (ctx.locked) return OFF('locked');
        return OK;
      },
      run: (ctx) => deps.remove?.(ctx.blocks.filter((b) => onFilm(b))),
    },
  ];
}

/**
 * The sectors the disc draws, in order: the ones kept in Settings › Keyboard shortcuts (`enabled`; undefined = all six),
 * shown ones only, Delete always last (the six are already in that order).
 */
export function discSectors(
  cmds: readonly ClipCommand[],
  ctx: ClipCommandContext,
  enabled?: readonly ClipCommandId[],
): readonly ClipCommand[] {
  const allowed = enabled ? cmds.filter((cmd) => enabled.includes(cmd.id)) : cmds;
  const shown = allowed.filter((cmd) => cmd.state(ctx).shown);
  const last = shown.filter((cmd) => cmd.danger);
  return [...shown.filter((cmd) => !cmd.danger), ...last];
}

/** The menu's row for a command — proof that one definition makes both, and the shape a menu needs. */
export function toMenuEntry(
  cmd: ClipCommand,
  ctx: ClipCommandContext,
  words: { label: string; hint?: string },
): { id: ClipCommandId; label: string; disabled: boolean; danger?: boolean; hint?: string; onSelect: () => void } {
  const state = cmd.state(ctx);
  return {
    id: cmd.id,
    label: words.label,
    disabled: !state.enabled,
    ...(cmd.danger ? { danger: true } : {}),
    ...(words.hint ? { hint: words.hint } : {}),
    onSelect: () => cmd.run(ctx),
  };
}

/* ── the speed slider's scale ──────────────────────────────────────────────────────────────────────────────── */

/** SPEED_MIN / SPEED_MAX as the slider spans them: 0.1× to 100× is three decades, so the slider is logarithmic. */
export const SPEED_SLIDER_MIN = 0.1;
export const SPEED_SLIDER_MAX = 100;

/** The speed at a slider position `t` in [0, 1] (0.1× at 0, 1× at a third, 100× at 1). */
export function speedAtSlider(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return SPEED_SLIDER_MIN * (SPEED_SLIDER_MAX / SPEED_SLIDER_MIN) ** clamped;
}

/** Where a speed sits on the slider, in [0, 1] — `speedAtSlider`'s inverse, so a drag never drifts. */
export function sliderAtSpeed(speed: number): number {
  if (!(speed > 0)) return 0;
  const clamped = Math.min(SPEED_SLIDER_MAX, Math.max(SPEED_SLIDER_MIN, speed));
  return Math.log(clamped / SPEED_SLIDER_MIN) / Math.log(SPEED_SLIDER_MAX / SPEED_SLIDER_MIN);
}
