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

/**
 * The tools the toolbar offers. The other toolbar entries — the selection tool, track select, ripple edit, the pen,
 * the hand and the shape tool — were taken out at the person's request (2026-12-21): the pointer's own gestures still
 * move and trim a clip (`select` is the default mode and stays in the type), but nothing in the toolbar switches to it,
 * and a clip's keyframes are added by a right press on the clip instead of by a pen tool.
 */
export type TimelineTool = 'select' | 'razor' | 'slip' | 'brush' | 'text';

export const TOOL_IDS: readonly TimelineTool[] = ['razor', 'slip', 'brush', 'text'];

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
  { id: 'razor', action: 'split-mode', cursor: 'crosshair', scope: 'playhead', labelKey: 'timeline.modeSplit', scopeKey: 'timeline.toolScopeRazor', reasonKey: 'timeline.toolUnavailable.razor', icon: 'razor' },
  { id: 'slip', action: 'slip-mode', cursor: 'ew-resize', scope: 'clips', labelKey: 'timeline.modeSlip', scopeKey: 'timeline.toolScopeSlip', reasonKey: '', icon: 'slip' },
  { id: 'brush', action: 'brush-mode', cursor: 'crosshair', scope: 'clips', labelKey: 'timeline.modeBrush', scopeKey: 'timeline.toolScopeBrush', reasonKey: 'timeline.toolUnavailable.brush', icon: 'brush' },
  { id: 'text', action: 'text-mode', cursor: 'text', scope: 'graphics', labelKey: 'timeline.modeText', scopeKey: 'timeline.toolScopeText', reasonKey: 'timeline.toolUnavailable.text', icon: 'text' },
];

const BY_TOOL = new Map<TimelineTool, ToolMeta>(TOOLS.map((tool) => [tool.id, tool]));
const BY_ACTION = new Map<ActionId, TimelineTool>(TOOLS.map((tool) => [tool.action, tool.id]));

/** The tool a keymap action selects, or null when the action is not a tool key. Never a silent `select`. */
export function toolOfAction(action: ActionId | null | undefined): TimelineTool | null {
  return action ? BY_ACTION.get(action) ?? null : null;
}

/** The keymap action that selects `tool`; a tool off the toolbar (`select`) still answers its pointer action. */
export function toolAction(tool: TimelineTool): ActionId {
  return BY_TOOL.get(tool)?.action ?? 'select-mode';
}

/**
 * The authorization matrix — the one place that says what a tool may do with a press.
 *
 *   · select (the default mode, no toolbar button): a clip body moves, an edge trims; nothing else.
 *   · razor: only a cut on a clip body, never a move or a slip.
 *   · slip: only the content of a clip body.
 *   · brush: its own clip gestures, and it paints empty lane space.
 *   · text: only empty (caption) lane space.
 */
const GESTURES: Record<TimelineTool, Partial<Record<ToolHit, ToolGesture>>> = {
  select: { 'clip-body': 'move', 'clip-trim': 'trim' },
  razor: { 'clip-body': 'split' },
  slip: { 'clip-body': 'slip' },
  brush: { 'clip-body': 'paint', 'lane-empty': 'paint' },
  text: { 'lane-empty': 'text' },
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
  /** A keyframe channel for the selected clip; no longer a toolbar tool, kept for callers that still pass it. */
  pen?: boolean;
  /** A caption track and `onAddCaption`. */
  text?: boolean;
}

const enabled = (id: TimelineTool, flags: ToolFlags): boolean => {
  switch (id) {
    case 'razor': return Boolean(flags.split);
    case 'brush': return Boolean(flags.brush);
    case 'text': return Boolean(flags.text);
    default: return true;
  }
};

/** Every tool, in toolbar order, that this host can actually use. */
export function availableTools(flags: ToolFlags = {}): readonly TimelineTool[] {
  return TOOLS.filter((tool) => enabled(tool.id, flags)).map((tool) => tool.id);
}

/**
 * The next pickable tool, cycling only through `available`. The pointer is not in the toolbar: pressing the button from
 * it picks the first available tool. A tool that has since vanished returns the state to the pointer.
 */
export function nextTool(current: TimelineTool, available: readonly TimelineTool[] = TOOL_IDS): TimelineTool {
  const list = available.length ? available : (['select'] as const);
  const at = list.indexOf(current);
  if (at >= 0) return list[(at + 1) % list.length]!;
  return current === 'select' ? list[0]! : 'select';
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
