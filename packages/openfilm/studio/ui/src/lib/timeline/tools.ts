/**
 * Timeline tools: one state, one set of keys, and one authorization matrix for every press on the timeline.
 *
 * The old timeline had a `TimelineMode` of four values and a press handler that could fall through to a move drag.
 * That is how the selection tool moved a clip it had only clicked, and how a tool without a gesture still moved one.
 * Here the choice of what a press means is written once, as a table: `toolGesture` is the only answer the UI reads.
 * A combination the table does not authorize is `null` — never a move by default.
 *
 * Pure on purpose: the matrix, the keys and the cursors can be checked in node, without mounting the timeline.
 */
import type { ActionId } from '../keymap.ts';

/** The tools in the order the toolbar shows them. `brush` is the existing quick-draw tool; `razor` was `split`. */
export type TimelineTool =
  | 'select'
  | 'track'
  | 'ripple'
  | 'razor'
  | 'slip'
  | 'pen'
  | 'brush'
  | 'hand'
  | 'text'
  | 'shape';

export const TOOL_IDS: readonly TimelineTool[] = [
  'select', 'track', 'ripple', 'razor', 'slip', 'pen', 'brush', 'hand', 'text', 'shape',
];

/** What a press landed on, in the words the tool matrix uses. */
export type ToolHit = 'clip-body' | 'clip-trim' | 'lane-empty' | 'ruler' | 'stage';

/** What a tool may do with that press. `null` means the press belongs to no tool gesture. */
export type ToolGesture =
  | 'move'
  | 'trim'
  | 'ripple-trim'
  | 'slip'
  | 'split'
  | 'track-select'
  | 'keyframe'
  | 'paint'
  | 'pan'
  | 'text'
  | 'shape';

/** Which part of the editor a tool works in; shown beside the toolbar while it is active. */
export type ToolScope = 'clips' | 'track' | 'playhead' | 'viewport' | 'graphics';

export interface ToolMeta {
  id: TimelineTool;
  /** The keymap action that selects it. */
  action: ActionId;
  /** The CSS cursor on the timeline while it is active. */
  cursor: string;
  scope: ToolScope;
  /** i18n key of the tool's name; the icon itself is chosen by the component. */
  labelKey: string;
  /** i18n key of the scope hint. */
  scopeKey: string;
  /** i18n key of why the tool cannot be picked yet. */
  reasonKey: string;
  /** The component maps this to an icon; kept here so one table describes a tool. */
  icon: string;
}

export const TOOLS: readonly ToolMeta[] = [
  { id: 'select', action: 'select-mode', cursor: 'pointer', scope: 'clips', labelKey: 'timeline.modeSelect', scopeKey: 'timeline.toolScopeSelect', reasonKey: '', icon: 'select' },
  { id: 'track', action: 'track-mode', cursor: 'pointer', scope: 'track', labelKey: 'timeline.modeTrack', scopeKey: 'timeline.toolScopeTrack', reasonKey: '', icon: 'track' },
  { id: 'ripple', action: 'ripple-mode', cursor: 'ew-resize', scope: 'clips', labelKey: 'timeline.modeRipple', scopeKey: 'timeline.toolScopeRipple', reasonKey: '', icon: 'ripple' },
  { id: 'razor', action: 'split-mode', cursor: 'crosshair', scope: 'playhead', labelKey: 'timeline.modeSplit', scopeKey: 'timeline.toolScopeRazor', reasonKey: 'timeline.toolUnavailable.razor', icon: 'razor' },
  { id: 'slip', action: 'slip-mode', cursor: 'ew-resize', scope: 'clips', labelKey: 'timeline.modeSlip', scopeKey: 'timeline.toolScopeSlip', reasonKey: '', icon: 'slip' },
  { id: 'pen', action: 'pen-mode', cursor: 'crosshair', scope: 'clips', labelKey: 'timeline.modePen', scopeKey: 'timeline.toolScopePen', reasonKey: 'timeline.toolUnavailable.pen', icon: 'pen' },
  { id: 'brush', action: 'brush-mode', cursor: 'crosshair', scope: 'clips', labelKey: 'timeline.modeBrush', scopeKey: 'timeline.toolScopeBrush', reasonKey: 'timeline.toolUnavailable.brush', icon: 'brush' },
  { id: 'hand', action: 'hand-mode', cursor: 'grab', scope: 'viewport', labelKey: 'timeline.modeHand', scopeKey: 'timeline.toolScopeHand', reasonKey: '', icon: 'hand' },
  { id: 'text', action: 'text-mode', cursor: 'text', scope: 'graphics', labelKey: 'timeline.modeText', scopeKey: 'timeline.toolScopeText', reasonKey: 'timeline.toolUnavailable.text', icon: 'text' },
  { id: 'shape', action: 'shape-mode', cursor: 'crosshair', scope: 'graphics', labelKey: 'timeline.modeShape', scopeKey: 'timeline.toolScopeShape', reasonKey: '', icon: 'shape' },
];

const BY_TOOL = new Map<TimelineTool, ToolMeta>(TOOLS.map((tool) => [tool.id, tool]));
const BY_ACTION = new Map<ActionId, TimelineTool>(TOOLS.map((tool) => [tool.action, tool.id]));

/** The tool a keymap action selects, or null when the action is not a tool key. Never a silent `select`. */
export function toolOfAction(action: ActionId | null | undefined): TimelineTool | null {
  return action ? BY_ACTION.get(action) ?? null : null;
}

/** The keymap action that selects `tool`. */
export function toolAction(tool: TimelineTool): ActionId {
  return BY_TOOL.get(tool)!.action;
}

/**
 * The authorization matrix — the one place that says what a tool may do with a press.
 *
 *   · select: a clip body moves, an edge trims; nothing else.
 *   · track: a clip body and empty lane space select clips on that track, never move.
 *   · ripple: only an edge, and only as a ripple trim.
 *   · razor: only a cut on a clip body, never a move or a slip.
 *   · slip: only the content of a clip body.
 *   · pen / brush: their own clip gestures; brush also paints empty lane space.
 *   · hand: pans the timeline, and nothing on the stage.
 *   · text: only empty (caption) lane space.
 *   · shape: only the stage.
 */
const GESTURES: Record<TimelineTool, Partial<Record<ToolHit, ToolGesture>>> = {
  select: { 'clip-body': 'move', 'clip-trim': 'trim' },
  track: { 'clip-body': 'track-select', 'lane-empty': 'track-select' },
  ripple: { 'clip-trim': 'ripple-trim' },
  razor: { 'clip-body': 'split' },
  slip: { 'clip-body': 'slip' },
  pen: { 'clip-body': 'keyframe' },
  brush: { 'clip-body': 'paint', 'lane-empty': 'paint' },
  hand: { 'clip-body': 'pan', 'clip-trim': 'pan', 'lane-empty': 'pan', ruler: 'pan' },
  text: { 'lane-empty': 'text' },
  shape: { stage: 'shape' },
};

/** What `tool` may do to `hit`; `null` for every combination that is not in the matrix. */
export function toolGesture(tool: TimelineTool, hit: ToolHit): ToolGesture | null {
  return GESTURES[tool]?.[hit] ?? null;
}

/** The capabilities a host must offer before a tool can be picked. */
export interface ToolFlags {
  /** `onSplit` (the razor tool). */
  split?: boolean;
  /** `onBrushPlace`. */
  brush?: boolean;
  /** A keyframe channel for the selected clip. */
  pen?: boolean;
  /** A caption track and `onAddCaption`. */
  text?: boolean;
}

const enabled = (id: TimelineTool, flags: ToolFlags): boolean => {
  switch (id) {
    case 'razor': return Boolean(flags.split);
    case 'brush': return Boolean(flags.brush);
    case 'pen': return Boolean(flags.pen);
    case 'text': return Boolean(flags.text);
    default: return true;
  }
};

/** Every tool, in toolbar order, that this host can actually use. */
export function availableTools(flags: ToolFlags = {}): readonly TimelineTool[] {
  return TOOLS.filter((tool) => enabled(tool.id, flags)).map((tool) => tool.id);
}

/** The next pickable tool, cycling only through `available`; a vanished tool goes back to select. */
export function nextTool(current: TimelineTool, available: readonly TimelineTool[] = TOOL_IDS): TimelineTool {
  const list = available.length ? available : ['select'] as const;
  const at = list.indexOf(current);
  return at < 0 ? 'select' : list[(at + 1) % list.length]!;
}

/** A clip on one track, in the words the matrix needs. */
export interface TrackSpan {
  id: string;
  startMs: number;
  endMs: number;
}

/**
 * The clips a track selection from `ms` takes: every clip that has not ended yet on that track. Locked rows are left
 * to the caller — selection is allowed there, only editing is not.
 */
export function trackRangeAt(blocks: readonly TrackSpan[], ms: number): readonly string[] {
  return blocks.filter((block) => block.endMs > ms).map((block) => block.id);
}

/** The cursor of the active tool. */
export function cursorOf(tool: TimelineTool): string {
  return BY_TOOL.get(tool)?.cursor ?? 'default';
}

/** The i18n key of the scope hint shown beside the toolbar. */
export function toolScopeKey(tool: TimelineTool): string {
  return BY_TOOL.get(tool)?.scopeKey ?? 'timeline.toolScopeSelect';
}
