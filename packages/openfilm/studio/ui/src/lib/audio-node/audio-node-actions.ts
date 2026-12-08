/**
 * Which of the seven things can be done right now, and what to say when one cannot (SPEC §5).
 *
 * Kept as data, apart from the drawing, so the rules hold the same for the toolbar, its tooltips and the tests:
 * what a multi-selection forbids, what a locked track forbids, what a lost source file leaves.
 */
import { TOOLBAR_ACTIONS, type ToolbarAction } from './audio-toolbar-store.ts';

export interface ToolbarContext {
  /** How many clips are picked. */
  count: number;
  /** The track is locked, or the project is read-only. */
  locked: boolean;
  /** The clip's source file is gone. */
  missing: boolean;
  /** Whether a clipped sound can still be read from the cache, so analysis can run without the file. */
  cachedWave: boolean;
  /** Whether this computer's video card can be asked about a heavy separation; false: it cannot be checked. */
  vramChecked?: boolean;
  /** The card's free memory in GB, when it is known. */
  vramFreeGb?: number;
}

export interface ActionAvailability {
  enabled: boolean;
  /** Why not, as a code the interface turns into words in the language shown (SPEC §5: Tooltip 给原因). */
  reason?: ToolbarReason;
  /** How the action runs with several clips picked (SPEC §5 多选). */
  batch?: 'serial' | 'batch' | 'queue';
}

/** Why an action cannot be done; the toolbar looks each one up as `audioNode.reason.<code>`. */
export type ToolbarReason = 'multi' | 'missing' | 'locked' | 'notWired';

/** The heaviest separation needs more card memory than the 12 GB a mid-range card has free after the editor's own share. */
export const HEAVY_STEM_MIN_GB = 11;

const OK: ActionAvailability = { enabled: true };

/**
 * What can be done right now.
 *
 * `notWired` are the actions whose work is not built: they are refused with their own reason rather than left
 * enabled and doing nothing, which is what a button that changes nothing looks like.
 */
export function toolbarAvailability(
  context: ToolbarContext,
  notWired: readonly ToolbarAction[] = [],
): Record<ToolbarAction, ActionAvailability> {
  const multi = context.count > 1;
  const out = {} as Record<ToolbarAction, ActionAvailability>;

  for (const action of TOOLBAR_ACTIONS) {
    out[action] = { ...OK };
  }

  /* a multi-selection: three things cannot mean anything for more than one clip */
  if (multi) {
    for (const action of ['trim', 'speed', 'storyboard'] as const) {
      out[action] = { enabled: false, reason: 'multi' };
    }
    out.analyze = { enabled: true, batch: 'serial' };
    out.library = { enabled: true, batch: 'batch' };
    out.export = { enabled: true, batch: 'batch' };
    out.stem = { enabled: true, batch: 'queue' };
  }

  /* a lost source file: only what the cached waveform and the export path can still do */
  if (context.missing) {
    for (const action of TOOLBAR_ACTIONS) {
      if (action === 'analyze' && context.cachedWave) { out[action] = { enabled: true }; continue; }
      if (action === 'export') { out[action] = { enabled: true }; continue; }
      out[action] = { enabled: false, reason: 'missing' };
    }
  } else if (context.locked) {
    /* a locked track or a read-only project: nothing is changed, but a sound can still be taken out */
    for (const action of TOOLBAR_ACTIONS) {
      out[action] = action === 'export' ? { enabled: true } : { enabled: false, reason: 'locked' };
    }
  }

  /* what is not built at all is refused whatever the selection is */
  for (const action of notWired) {
    out[action] = { enabled: false, reason: 'notWired' };
  }

  return out;
}

/** The separation tiers (SPEC §4.4), and what each needs. */
export interface StemTier {
  id: '2' | '4' | '6';
  label: string;
  stems: string[];
  /** The free card memory it needs, in GB; null when it runs anywhere. */
  minVramGb: number | null;
}

/** The roles a four-way separation makes; a six-way adds two more. */
export const STEM_ROLES_2 = ['vocals', 'other'];
export const STEM_ROLES_4 = ['vocals', 'drums', 'bass', 'other'];
export const STEM_ROLES_6 = ['vocals', 'drums', 'bass', 'other', 'piano', 'guitar'];

export const STEM_TIERS: readonly StemTier[] = [
  { id: '2', label: '人声 / 伴奏 2 轨', stems: STEM_ROLES_2, minVramGb: null },
  { id: '4', label: '人声 / 鼓 / 贝斯 / 其他 4 轨', stems: STEM_ROLES_4, minVramGb: null },
  { id: '6', label: '6 轨（含钢琴 / 吉他）', stems: STEM_ROLES_6, minVramGb: HEAVY_STEM_MIN_GB },
];

export interface StemCheck {
  allowed: boolean;
  reason?: string;
  /** What to offer instead: the heaviest tier that will run. */
  suggestTier?: StemTier['id'];
}

/**
 * Whether a separation tier may start (SPEC §4.4, §15.6): a tier that needs the card is refused before anything
 * is loaded, with the tier to drop to, rather than running until the card runs out of memory.
 *
 * When the card cannot be asked (`vramChecked` false or no reading), a heavy tier is still refused: the check
 * could not be made, and running it blind is what the rule exists to prevent.
 */
export function stemCheck(tier: StemTier, context: Pick<ToolbarContext, 'vramChecked' | 'vramFreeGb'>): StemCheck {
  if (tier.minVramGb === null) return { allowed: true };
  const lighter = STEM_TIERS.find((one) => one.minVramGb === null)?.id;
  if (context.vramChecked === false || context.vramFreeGb === undefined) {
    return {
      allowed: false,
      reason: `这一档需要 ${tier.minVramGb} GB 显存，这台电脑的显存没法核对，先降到「${STEM_TIERS.find((one) => one.id === lighter)?.label}」。`,
      suggestTier: lighter,
    };
  }
  if (context.vramFreeGb < tier.minVramGb) {
    return {
      allowed: false,
      reason: `这一档需要 ${tier.minVramGb} GB 显存，现在只有 ${context.vramFreeGb.toFixed(1)} GB。先降到「${STEM_TIERS.find((one) => one.id === lighter)?.label}」。`,
      suggestTier: lighter,
    };
  }
  return { allowed: true };
}

/** The speed range the popover offers (SPEC §4.3). */
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 4;
export const SPEED_STEP = 0.05;
export const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** A typed speed pulled into the range and onto the step, so 0.1× and 4.0× are both reachable exactly. */
export function clampSpeed(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.min(SPEED_MAX, Math.max(SPEED_MIN, value));
  const stepped = Math.round(clamped / SPEED_STEP) * SPEED_STEP;
  /* the step can push the ends off: the ends are the ends */
  return Number(Math.min(SPEED_MAX, Math.max(SPEED_MIN, stepped)).toFixed(4));
}

/** How long the clip is at a speed: the same sound, stretched. */
export function speedDuration(seconds: number, speed: number): number {
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(speed) || speed <= 0) return 0;
  return seconds / speed;
}

/**
 * How many clips to the right a speed would run into (SPEC §4.3: "将覆盖右侧 N 个片段").
 * `neighbours` are the clips to the right on the same track, each with where it starts and how long it is.
 */
export function speedConflicts(
  startSec: number, endSec: number, speed: number, neighbours: readonly { startSec: number; endSec: number }[],
): number {
  if (!Number.isFinite(speed) || speed <= 0 || endSec <= startSec) return 0;
  const grown = speedDuration(endSec - startSec, speed);
  const reaches = startSec + grown;
  if (reaches <= endSec) return 0;
  return neighbours.filter((one) => one.endSec > endSec && one.startSec < reaches).length;
}
