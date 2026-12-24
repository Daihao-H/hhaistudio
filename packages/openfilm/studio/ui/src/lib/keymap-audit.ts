/**
 * M5-5 — the three-scheme keyboard audit.
 *
 * The rule it records (`TR-M5-5.1`): every user-facing action this milestone adds has a key in each of OpenFilm's,
 * Premiere Pro's and Final Cut Pro X's scheme, or a recorded reason why that scheme has no key of its own. This module
 * is the machine-readable list; `keymap-audit.test.ts` checks it against `lib/keymap`'s own tables, so a new tool or
 * placement action cannot be added without a decision for all three schemes.
 *
 * "New actions" here are the timeline tools still on the toolbar (razor / slip / brush / text since 2026-12-21,
 * when the selection, pen, track-select, ripple, hand and shape buttons were dropped at the user's request) plus the
 * two source-placement actions of FR-4, and the crossfade display switch. Their keys are kept, so the six retired
 * actions stay audited under `group: 'retired'`: a custom scheme can still rebind them, they just no longer switch a
 * tool. Keyframe editing itself has no scheme-level action: the clip's own curve line takes the keyframe gestures, and
 * KeyframeTrack's ⌫ / ← / → act on the picked frame only while that track has focus (element-scoped, not a global
 * shortcut).
 *
 * A scheme can cover an action in three ways:
 *   · `own`       — the scheme's own table names its keys (`schemeOwnKeys`);
 *   · `inherited` — the scheme has no word on it, so it keeps OpenFilm's keys, unless one is taken (still reachable);
 *   · `none`      — no key at all, which is allowed only with a `note` saying why.
 */
import { ACTION_IDS, type ActionId, type BuiltInScheme } from './keymap.ts';

export type SchemeCoverage = 'own' | 'inherited' | 'none';

export interface SchemeDecision {
  coverage: SchemeCoverage;
  /** Why this scheme does not map the action natively, or why it deliberately has no key (`coverage: 'none'`). */
  note?: string;
}

export interface KeymapAuditRow {
  id: ActionId;
  group: 'tool' | 'retired' | 'placement' | 'view';
  /** Where the action came from, so a reader can trace the decision. */
  source: string;
  schemes: Record<BuiltInScheme, SchemeDecision>;
}

export const BUILT_IN_SCHEME_IDS: readonly BuiltInScheme[] = ['openfilm', 'premiere', 'fcp'];

const own = (): SchemeDecision => ({ coverage: 'own' });
const inherited = (note: string): SchemeDecision => ({ coverage: 'inherited', note });

/** New actions this milestone must cover in all three schemes. */
export const KEYMAP_AUDIT: readonly KeymapAuditRow[] = [
  /* ── the timeline tools ─────────────────────────────────────────────────── */
  {
    id: 'select-mode', group: 'retired', source: '1.0.13 motion line (the selection tool)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'split-mode', group: 'tool', source: '1.0.13 motion line (the razor tool)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'pen-mode', group: 'retired', source: '1.0.13 motion line (the pen tool, the keyframe gesture)',
    schemes: {
      openfilm: own(),
      premiere: { coverage: 'own', note: "P is Premiere's own Pen key; the main-track magnet keeps Studio's second key ⇧N" },
      fcp: inherited('FCP has no pen tool (keyframes are added in the inspector); OpenFilm\'s U keeps the tool reachable'),
    },
  },
  {
    id: 'brush-mode', group: 'tool', source: '1.0.13 motion line (the quick-draw brush)',
    schemes: {
      openfilm: own(),
      premiere: own(),
      fcp: inherited('FCP has no brush tool (Studio\'s own quick draw); OpenFilm\'s R keeps the tool reachable'),
    },
  },
  {
    id: 'track-mode', group: 'retired', source: 'M2-4 shared tool state machine (Track Select)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'ripple-mode', group: 'retired', source: 'M2-4 shared tool state machine (Ripple Edit)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'slip-mode', group: 'tool', source: 'M2-4 shared tool state machine (Slip)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'hand-mode', group: 'retired', source: 'M2-4 shared tool state machine (Hand)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'text-mode', group: 'tool', source: 'M2-4 shared tool state machine (Text)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'shape-mode', group: 'retired', source: 'M2-4 shared tool state machine (Shape)',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  /* ── source placement (FR-4) ────────────────────────────────────────────── */
  {
    id: 'insert-source', group: 'placement', source: 'FR-4 insert button and shortcut',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  {
    id: 'overwrite-source', group: 'placement', source: 'FR-4 overwrite button and shortcut',
    schemes: { openfilm: own(), premiere: own(), fcp: own() },
  },
  /* ── what the timeline draws ────────────────────────────────────────────── */
  {
    id: 'toggle-crossfade-controls', group: 'view', source: 'the crossfade display switch (FL-style fade controls)',
    schemes: {
      openfilm: own(),
      premiere: inherited('Premiere has no key for this: its fade handles are always drawn; OpenFilm\'s ⇧F keeps the switch reachable'),
      fcp: inherited('FCP has no key for this: its fade handles are always drawn; OpenFilm\'s ⇧F keeps the switch reachable'),
    },
  },
];

/** The clip-disc commands (lib/clip-commands) as actions: they ship keyless, bound in Settings, so no scheme key is taken. */
const CLIP_COMMAND_IDS: readonly ActionId[] = [
  'clip-subtitle', 'clip-picture', 'clip-analyze', 'clip-trim', 'clip-stem', 'clip-storyboard', 'clip-library', 'clip-export',
];
const clipReasons = (): Partial<Record<ActionId, string>> => Object.fromEntries(
  CLIP_COMMAND_IDS.map((id) => [id, 'the clip disc\'s own command: no key by default, bound in Settings › Keyboard shortcuts']),
);

/**
 * Actions outside the audit's new ones that a scheme leaves without a key on purpose. `keymap-audit.test.ts` requires
 * a reason for every empty action and no stale reason.
 */
export const UNMAPPED_REASONS: Partial<Record<BuiltInScheme, Partial<Record<ActionId, string>>>> = {
  fcp: {
    refer: 'FCP uses ⌘L for Loop; referencing is a host-app action and Studio without a host does not show it, so no second key is given',
    ...clipReasons(),
  },
  openfilm: clipReasons(),
  premiere: clipReasons(),
};

/** Every action the audit names, once. */
export const AUDITED_ACTION_IDS: readonly ActionId[] = KEYMAP_AUDIT.map((row) => row.id);

/** Actions the action table has that the audit does not (a completeness check reads this, never a product list). */
export const UNAUDITED_ACTION_IDS: readonly ActionId[] = ACTION_IDS.filter((id) => !AUDITED_ACTION_IDS.includes(id));
