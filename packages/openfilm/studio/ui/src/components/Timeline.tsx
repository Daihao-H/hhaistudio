/**
 * The timeline under the picture, with as many tracks as the film has.
 *
 * film.html has tracks of clips; each film.html track is a row here (overlapping clips spread into extra rows, see
 * layoutTracks), pictures above, sounds below.
 *
 * There is no play button or timecode here: the transport is under the picture (one place for one thing). The
 * timeline shows what the film looks like over time and is the one place to drag the playhead. Everything it changes
 * (move, trim, roll, slip, slide, split, delete, paste, a gap closed) is written back to film.html through the
 * callbacks; what an edit does to the other clips is planned in lib/timeline-edit: a delete or a move leaves a gap and
 * a clip put down covers what is there, unless the edit is a ripple or an insert, which moves what follows on every
 * unlocked track.
 */
import { indexLane } from '@/lib/lane-index';
import React from 'react';
import { flushSync } from 'react-dom';
import { compoundFolder } from '../../../server/compound.mjs';
import { isPartFilm } from '@/lib/part-film';
import { motionIdOf } from '../../../../src/motion-ref.mjs';
import {
  ArrowLeftRight,
  ListRestart,
  ArrowUpRight,
  Brush,
  Check,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  Film,
  Gauge,
  Lock,
  LockOpen,
  Magnet,
  Paperclip,
  MessageSquarePlus,
  RotateCcw,
  FlipHorizontal2,
  ChevronDown,
  Play,
  Redo2,
  Type,
  Scissors,
  Crop,
  Sparkles,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX,
  Waves,
  Layers,
  ChevronLeft,
  ChevronRight,
  Link2,
  Link2Off,
  SeparatorVertical,
  BetweenHorizontalStart,
  ArrowLeftToLine,
  ArrowRightToLine,
  TriangleAlert,
  Blend,
  Plus,
  SlidersHorizontal,
  MoreHorizontal,
  AudioWaveform,
  ScanEye,
  MousePointer2,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { overlayOf, screencastOf } from '@/lib/screencast-store';
import { applyZoomOps, planWithZoom, zoomRowsOf } from '@/lib/screencast-zoom';
import type { ScreencastPlan } from '../../../../src/screencast.mjs';
import { ScreencastZoomDialog } from './ScreencastZoomDialog';
import {
  acceptsEffectDrag, acceptsTransitionDrag, canAddEffectTo, clearEffectDrag, clearTransitionDrag, peekEffectDrag,
  readEffectDrag, readTransitionDrag,
} from '@/lib/effects/index.ts';
import type { MediaKind } from '@/lib/effects/model.ts';
import { CcMark } from './CcMark';
import type { SfxRange } from './library/sfx/lib/match';
import { keyAction, useKeyHint } from '@/lib/keymap-store';
import { ownTrackHeight } from '@/lib/track-heights';
import type { Op, PropEdit } from '@/api';
import type { LayerRow } from '@/lib/layers-tree';
import type { ClipEdit } from '@/lib/film-clip-edits';
import { laneOfBlock, pasteLane, trackByLane } from '@/lib/timeline-clipboard';
import { filmSrcIsLibrary, filmSrcIsStill, parseFilmDocLoc } from '@/lib/film';
import { brushResourceOf, brushStroke } from '@/lib/brush-tool';
import { channelValueAt, type ChannelClip, type KeyframeChannel } from '@/lib/keyframe-model';
import { insertPenPoint, penSecondsAtFilmMs } from '@/lib/pen-curve';
import {
  assetDropPreview,
  assetDropSpot,
  dropDurMsOf,
  libraryOverlay,
  assetDropTargetOf,
  type AssetDropPreview,
  type AssetDropTarget,
  type AssetLaneHit,
} from '@/lib/asset-timeline';
import {
  computerFileDragItem,
  isComputerFileDrag,
  hideDragPicture,
  peekResourceDrag,
  readResourceDragData,
  RESOURCE_DRAG_TYPE,
  type ResourceDragItem,
} from '@/lib/resource-drag';
import { onCarriedDrop } from '@/lib/carried-drop';
import {
  DRAG_THRESHOLD_PX,
  marqueeHits,
  MIN_BLOCK_MS,
  snapMs,
  snapTargetsFor,
  type DropBand,
  type SnapTarget,
  type TrackDrop,
} from '@/lib/timeline-drag';
import {
  editModelOf,
  gapAt,
  gapsOf,
  insertPointOn,
  linkedIds,
  magnetOn,
  mainTrackOf,
  planCloseGap,
  planCloseMainGaps,
  planCloseTrackGaps,
  planLink,
  planRemove,
  planRippleTrimTo,
  planRoom,
  planUnlink,
  TOUCH_MS,
  type EditMode,
  type EditPlan,
} from '@/lib/timeline-edit';
import { clipThumbId, indexClipThumbs, thumbIntoOrigin } from '@/lib/thumb-frame';
import { curveSourceMs } from '@/lib/curve-timing';
import { sampleTimeRemap, timeRemapDuration } from '../../../../src/time-remap.mjs';
import { timeRemapBlockEligibility, timeRemapSourceLength } from '@/lib/time-remap-overlay.ts';
import { swapPreviewKey } from '@/lib/swap-intent';
import type { PlacementPreview } from '@/lib/timeline/placement-ops';
import {
  availableTools,
  cursorOf,
  nextTool,
  toolGesture,
  toolOfAction,
  toolScopeKey,
  TOOLS,
  type TimelineTool,
  type ToolMeta,
} from '@/lib/timeline/tools';
import { THUMB_CELL_PX } from '@/lib/thumb-cache';
import { switchesOf, useTimelinePrefs, writeClipCurveChannel, writeTimelinePref, type ClipCurveKey } from '@/lib/timeline-prefs';
import { useTimeRemapClipboard } from '@/lib/time-remap-clipboard';
import { timeRemapAttributesPlan, timeRemapKeyboardBypassed, REVERSE_REFUSAL_HINT, reverseClipOps, reversedNow } from '@/lib/time-remap-actions';
import { mirrorClipOps } from '@/lib/keyframe-mirror';
import { STUDIO_REF_TYPE, type StudioRef } from '@/lib/host';
import { orderedRange, rangeLabel, type FilmRange } from '@/lib/studio-refs';
import { draftNumbersOf, sameClip, type ChatPoint, type DraftMarks } from '@/lib/chat-marks';
import { formatRulerLabel, formatTimecode, frameAt, frameMs, secondFrames, snapToFrame, stepFrames, useTimecodeFps } from '@/lib/timecode';
import { planFrameTrim, planNudge, planOverwriteDown, sideTargets, splitAllTargets, splitTargets } from '@/lib/timeline-nav';
import {
  VIEW_SPAN_EMPTY_MS,
  VIEW_SPAN_MIN_MS,
  ZOOM_DEFAULT,
  zoomMaxOf,
  zoomMinOf,
  ZOOM_STEP,
  canvasTimeMs,
  dragReachMs,
  blockTitleOf,
  filmZoomThumb,
  liveCanvasMs,
  rulerMarks,
  rulerSteps,
  rulerCoverMs,
  sliderToZoom,
  timeAtPx,
  zoomForPxPerMs,
  zoomToSlider,
  zoomedPxPerMs,
  type TimelineBlock,
  type TimelineBlockKind,
  type TimelineTrack,
} from '@/lib/timeline-layout';
import { trackHeadState } from '@/lib/track-head';
import type { SourcePatch } from '@/lib/source-patch';
import type { MixSamples } from '@/editor/player';
import {
  rebaseZoomPreview,
  rowBand,
  rowsNear,
  zoomLayerTransform,
  zoomPreviewAt,
  zoomPreviewIsRest,
  zoomPreviewStep,
  type ZoomPreview,
} from '@/lib/timeline-view';
import { OperationHistory, trackFlagStep, type SessionTimeline } from './OperationHistory';
import { BlockThumbs } from './BlockThumbs';
import { BlockWaveform } from './BlockWaveform';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { toggleClipEdits } from '@/lib/film-clip-edits';
import type { PlaybackClock } from './LiveTime';
import { inHostPanel, isTypingTarget } from './typing-target';
import { Popover } from './Popover';
import { ClipDisc } from './clip-disc/ClipDisc';
import { ClipCurveOverlay } from './ClipCurveOverlay';
import { CrossfadeOverlay } from './CrossfadeOverlay';
import { withDeclarations } from '@/lib/clip-look';
import { clipCurveChannel, curveValueAtY } from '@/lib/clip-curve';
import { bandFadeEdits, bandMsAt, draggedTensions, menuTensions, rampCurveEdits, rampFadeEdits, rampMsAt, shiftCrossfadeEdits, type RampEdge, type RampTensions, type TrackCrossfade } from '@/lib/crossfade-view';
import { volumeCurveEdit } from '@/lib/volume-curve-overlay';
import { MarkerGlyph } from './TimelineMarkers';
import { RecordButton, type RecordButtonProps } from './RecordButton';
import { SoloButton, TrackLevelBar, TrackPatchMark, TrackResizeHandle } from './timeline-head-extras';
import { clipAtPoint, markReplaceTarget } from './replace-drop';
import { Tooltip } from './Tooltip';
import { Toast, useToast } from './Toast';
import { useBlockDrag, type GestureTip } from './useBlockDrag';
import { defaultFadeEdits, fadeEdits, fadeFromPointer, fadeDotX, fadeOp, type FadeEdge, type FadeMs } from '@/lib/clip-fade';
import { waveWindowMs } from '@/lib/wave-window';
import { canChangeSpeed, roundSpeed } from '@/lib/clip-speed';
import { canDetachAudio, hasSoundToDetach, hasVolume, volumeAfterDb, volumeEdit, volumeGroupEdits, volumeOf, volumeText } from '@/lib/clip-volume';
import { dbToVolume, volumeToDb } from '@/lib/loudness';
import { muteBrushOf, strokeOf, strokeOwnsMenu, type RightStroke } from '@/lib/right-stroke';
import type { GainCurvePoint } from '@/lib/clip-gain-command';
import { shiftCurve } from '@/lib/clip-gain-command';
import { speedText } from '@/lib/playback-speed';
import { isFilterLayer, isLibraryEffect, isLibrarySticker, libraryItemOfClip, nameOf, useLibraryIndex } from '@/lib/library';
import { CategoryIcon } from './library/icons';
import { cutNear, TRANSFORM_KINDS, transitionSpan, type CutRef, type FilmTransition, type TransitionAsk, type TransitionKind } from '@/lib/transitions';
import { discOpens, emptySpaceIntent, gestureModsOf, gestureOnPress } from '@/lib/gesture-intent';
import { clipCommands, type ClipCommandContext, type ClipCommandDeps } from '@/lib/clip-commands';
import { useAudioNodeToolbar, runToolbarAction } from '@/lib/audio-node/audio-toolbar-store.ts';
import { resolveVideoSfxRange, type VideoSfxFacts } from '@/lib/audio-node/video-sfx-range.ts';
import type { VideoSfxAnchor } from '@/lib/audio-node/video-sfx-panel-store.ts';
import { parseAudioMeta, type AudioOrigin } from '@/lib/audio-node/audio-node-meta.ts';
import type { ToolbarContext } from '@/lib/audio-node/audio-node-actions.ts';
import { AudioNodeToolbarHost, type AudioClipFacts } from './audio-node/AudioNodeToolbarHost.tsx';
import type { AnchorLookup } from './audio-node/useAudioNodeAnchor.ts';

/** Track head column: kind badge + lock + hide + original sound. */
const HEAD_W = 108;
/** A row at least this tall shows its track's name under the badge (a lower one says it on hover). */
/** The room solo's S takes in a head. */
const HEAD_SOLO_W = 24;
/* the head toggles' icons: at 10 px lock and eye are indistinguishable dots on Retina */
const HEAD_ICON_H = 12;
/** Toolbar height. The playhead layer starts below it, so it is a constant. */
const TOOLBAR_H = 34;
/**
 * How far the playhead layer reaches left of the track area. At 0 half the knob is left of the track area, and the
 * layer must clip horizontally; reaching further left and shifting the content back keeps the knob whole.
 */
const PLAYHEAD_BLEED = 8;
/** How long a ripple delete waits for clips an undo just put back to be drawn (see rippleRemove). */
const RIPPLE_WAIT_MS = 1000;
/** Within this many pixels either side of the playhead line, a press in the track area grabs the playhead. */
const PLAYHEAD_GRAB_PX = 4;
/** A middle press dragged this far (either way) pans the track area; a right press this far is a drag, not a hold. */
const PAN_THRESHOLD_PX = 4;
/** Two clicks on the same audio clip within this are one double-click (SPEC §1). */
const AUDIO_DOUBLE_CLICK_MS = 250;
/** How near the window's edge the clip disc's centre may sit: its radius plus a little air (an audio clip's disc is the wide one). */
const DISC_EDGE = 136;
/* the key the ruler refers time with, the one a box is drawn with on the picture (FilmStageSelect): ⌘ on a Mac (its
   Ctrl-click is a right click), Ctrl elsewhere */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const REFER_KEY = MAC ? 'Meta' : 'Control';
const referKeyHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);
/* the range bar's hit height (the visible bar is thinner, see .tl-range-thumb; 5 px could hardly be hit) */
const H_SCROLL_H = 10;
const RULER_H = 20;
/** The markers' row under the ruler (only while there are markers): it floats over the rows' top edge, so a marker
 * added or the last one removed never moves the rows. */
const MARKER_ROW_H = 16;

/** A marker's line through the timeline: where, in its color; `held` while it is dragged (else hovered, fainter). */
export interface MarkerGuide { ms: number; color: string; held: boolean }

/** What the markers' row is drawn with (Timeline's `markerLane`). */
export interface MarkerLaneView {
  pxPerMs: number;
  /** the row's length, px */
  widthPx: number;
  /** a time a marker is dragged to, snapped as clips are (when snapping is on) */
  snap: (ms: number) => number;
  /** the line through the timeline where a marker is hovered or dragged (null: none) */
  guide: (g: MarkerGuide | null) => void;
}
/**
 * Row heights. A clip is three layers — info strip (name + length), preview band (thumbnails / waveform), audio band —
 * and a low waveform shows nothing, while "did this cut land mid-word" can only be seen on it.
 */
const TRACK_H = { visual: 56, audio: 44 } as const;
/** The info strip at the top of a clip (name + length). */
const INFO_H = 15;
/**
 * While scrubbing, how often the time is told upward: each frame (the editor seeks the picture there and writes the
 * timecode, and renders the rest of itself a few times a second, see ProjectView's scrubPreview). The line itself
 * follows every frame from local state.
 */
const SCRUB_TELL_MS = 15;
/** While scrubbing, how often the timeline renders itself for the time (ms): the line itself moves each frame. */
const SCRUB_STATE_MS = 100;
/**
 * The audio band at the bottom of a video clip: its own sound draws its waveform here; a video without sound keeps
 * the band empty but still takes its height, so the preview bands of neighboring videos line up. A page or a still
 * has no sound at all: its picture takes the whole clip.
 */
const AUDIO_BAND_H = INFO_H;
/** The gap between rows: two rows read as two, not as one area. */
const GAP = 2;
/**
 * How close to a row's top or bottom edge counts as "open a new track here" rather than "onto this row". It used to
 * be up to 12 px each side of a 44 px row, so more than half the row meant "new track" and a purely horizontal drag
 * grabbed near an edge kept opening rows. Now a narrow edge: with the gap it gives 5 + 3 + 5 = 13 px per boundary.
 */
const LANE_EDGE_PX = 5;
/** At least this much space above and below the rows: rows pressed against the edge look cut off. */
const TL_VPAD = 10;
/** While playing, the timeline pages when the playhead gets this close to the edge. */
const FOLLOW_EDGE = 24;
/** A wheel or pinch zoom is laid out once no step has come for this long (ms); until then it is drawn scaled. */
const ZOOM_SETTLE_MS = 120;
/**
 * How far a zoom gesture is drawn scaled before it is laid out on the way: beyond it the stretched text and waveforms
 * blur, and zooming out runs past the clips drawn either side of the view.
 */
const ZOOM_RELAYOUT = 1.5;

/** Color by kind of clip (globals.css `--clip-*`): one quiet color each, under white words; sounds of all kinds one. */
const KIND_COLOR: Record<TimelineBlockKind, string> = {
  mg: 'var(--clip-page)',
  video: 'var(--clip-video)',
  voice: 'var(--clip-audio)',
  sfx: 'var(--clip-audio)',
  music: 'var(--clip-audio)',
  caption: 'var(--clip-text)',
};

/** The timeline's surfaces: the app's (globals.css), and the lanes' own `--tl-*`. */
const TL = {
  head: 'var(--bg-panel)',
  ruler: 'var(--bg-panel)',
  line: 'var(--border)',
  tick: 'var(--border-strong)',
  text: 'var(--text-muted)',
  faint: 'var(--text-faint)',
} as const;

/* each track is a band of its own from its head across the timeline (`--tl-row`), apart from the next by a gap of the
   panel under them (`--tl-gap`), so a clip is seen to be on its track; the track of a picked clip is a shade further
   (`--tl-lane-on`) */
function laneTone(track: TimelineTrack, picked: boolean): string {
  if (picked) return 'var(--tl-lane-on)';
  /* the main track: a band deeper still, a shade toward the text (lighter in the dark, darker in the light) */
  return track.main && !track.hidden ? 'color-mix(in srgb, var(--tl-row) 94%, var(--text-muted))' : 'var(--tl-row)';
}

/**
 * A row's name, V1, V2… for picture (footage, stills, pages, text, captions: what is drawn) or A1, A2… for sound
 * (voices, sound effects, music), as editors number tracks (timeline-layout badgeRows).
 */
function LaneMark({ track }: { track: TimelineTrack }) {
  return (
    /* a label, dimmer than the switches beside it, so the two read apart */
    <span
      className="flex items-center justify-center text-[11px] font-medium leading-none tabular-nums"
      style={{ width: 21, height: 14, color: 'var(--text-faint)', opacity: track.hidden ? 0.5 : 1 }}
    >
      {track.badge}
    </span>
  );
}

/** The entries of a clip's menu a caption's cues keep. */
const CUE_MENU = new Set(['split', 'duplicate', 'remove', 'ripple', 'ripple-start', 'ripple-end']);

/** A caption track's row, and a row of the library's text: narrow, each cue or clip a line of words. */
const CAPTION_ROW_H = 26;

/** A sticker's picture on its block: a frame from its middle (it has come in by then), else its poster. */
function stickerShot(strip: ReadonlyMap<number, string> | undefined, poster: string | undefined): string | undefined {
  if (!strip?.size) return poster;
  const at = [...strip.keys()].sort((a, b) => a - b);
  return strip.get(at[Math.floor(at.length / 2)]!) ?? poster;
}

/** A row's height: the person's for its track (lib/track-heights), else the timeline's own (the main track taller). */
function rowH(track: Pick<TimelineTrack, 'kind' | 'height' | 'main'> & { captions?: unknown; text?: boolean; folded?: boolean }): number {
  /* the heads of transitions on one track: folded away, their marks on the track below */
  if (track.folded) return 0;
  return track.height ?? (track.captions || track.text ? CAPTION_ROW_H : ownTrackHeight(track));
}

/**
 * The height that shows every row (toolbar + ruler + rows + padding + range bar). The editor uses it for the
 * timeline's default height.
 */
export function timelineFitHeight(tracks: readonly (Pick<TimelineTrack, 'kind' | 'height' | 'main'> & { captions?: unknown; text?: boolean })[]): number {
  const lanes = tracks.reduce((h, tr) => h + rowH(tr) + GAP, 0);
  return TOOLBAR_H + RULER_H + lanes + GAP + 2 * TL_VPAD + H_SCROLL_H;
}

/** The top of row `laneIndex` (or of a new row opened at that index) within the content. */
function trackSlotTop(
  tracks: readonly TimelineTrack[],
  laneIndex: number,
  padTop: number,
): number {
  let top = padTop;
  const last = Math.min(Math.max(0, laneIndex), tracks.length);
  for (let i = 0; i < last; i += 1) top += GAP + rowH(tracks[i]!);
  return top + GAP;
}

/** The middle of the gap above row `laneIndex`, where a new track's insert line is drawn (tracks.length = bottom). */
function laneBoundaryY(
  tracks: readonly TimelineTrack[],
  laneIndex: number,
  padTop: number,
): number {
  return trackSlotTop(tracks, laneIndex, padTop) - GAP / 2;
}

function moveLandingLane(
  drop: TrackDrop,
  tracks: readonly TimelineTrack[],
  homeIndex: number,
): { laneIndex: number; newTrack: boolean } {
  if (drop.action === 'stay' || drop.action === 'refuse') {
    return { laneIndex: Math.max(0, homeIndex), newTrack: false };
  }
  if (drop.action === 'move') {
    const i = tracks.findIndex((tr) => tr.docIndex === drop.trackIndex);
    return { laneIndex: i >= 0 ? i : Math.max(0, homeIndex), newTrack: false };
  }
  const i = tracks.findIndex((tr) => tr.docIndex != null && tr.docIndex >= drop.at);
  return { laneIndex: i >= 0 ? i : tracks.length, newTrack: true };
}

type DropLanding =
  | { type: 'slot'; startMs: number; endMs: number; title: string; color: string; top: number; height: number; refused: boolean }
  | { type: 'line'; startMs: number; endMs: number; top: number }
  /** An insert: the point on a row it goes in at, what follows pushed on. */
  | { type: 'insert'; startMs: number; endMs: number; top: number; height: number };

/** Where a clip lies after release — the floating clip follows the hand, this is its slot. */
function landingForClip(
  block: { title: string; kind: TimelineBlockKind },
  startMs: number,
  endMs: number,
  at: { laneIndex: number; newTrack: boolean },
  tracks: readonly TimelineTrack[],
  padTop: number,
  refused = false,
): DropLanding {
  const { laneIndex, newTrack } = at;
  if (newTrack) {
    return {
      type: 'line',
      startMs,
      endMs,
      top: laneBoundaryY(tracks, laneIndex, padTop),
    };
  }
  return {
    type: 'slot',
    startMs,
    endMs,
    title: block.title,
    color: KIND_COLOR[block.kind],
    top: trackSlotTop(tracks, laneIndex, padTop),
    /* as tall as the row it lands on (a row of words is low), never over the rows under it */
    height: (() => { const row = tracks[Math.min(laneIndex, Math.max(0, tracks.length - 1))]; return row ? rowH(row) : trackKindHeight(block.kind); })(),
    refused,
  };
}

/** Whether two landing slots cover the same row at the same time. */
function landingSlotsOverlap(a: DropLanding, b: DropLanding): boolean {
  if (a.type !== 'slot' || b.type !== 'slot') return false;
  if (a.top !== b.top) return false;
  return a.startMs < b.endMs && a.endMs > b.startMs;
}

function LandingMark({ landing, pxPerMs }: { landing: DropLanding; pxPerMs: number }) {
  if (landing.type === 'insert') {
    /* a bar at the insert point, a little taller than the row: "it goes in here, between these" */
    return (
      <div
        data-insert-point={Math.round(landing.startMs)}
        className="absolute rounded-full"
        style={{
          left: Math.round(landing.startMs * pxPerMs) - 1,
          width: 3,
          top: landing.top - 3,
          height: landing.height + 6,
          background: 'var(--accent)',
          boxShadow: '0 0 6px color-mix(in srgb, var(--accent) 70%, transparent)',
        }}
      />
    );
  }
  if (landing.type === 'line') {
    return (
      <>
        {/* a thin full-width line says "a new track opens in this gap", the thick part "the clip takes this time";
            no slot, which could only be drawn on a neighboring row and would look stacked */}
        <div
          data-drop-guide=""
          className="absolute h-[2px]"
          style={{
            left: 0,
            width: '100%',
            top: landing.top - 1,
            background: 'color-mix(in srgb, var(--accent) 45%, transparent)',
          }}
        />
        <div
          data-drop-slot=""
          data-drop-start={Math.round(landing.startMs)}
          className="absolute rounded-full"
          style={{
            left: Math.round(landing.startMs * pxPerMs),
            width: Math.max(8, Math.round((landing.endMs - landing.startMs) * pxPerMs)),
            top: landing.top - 2,
            height: 4,
            background: 'var(--accent)',
            boxShadow: '0 0 6px color-mix(in srgb, var(--accent) 70%, transparent)',
          }}
        />
      </>
    );
  }
  return (
    <div
      data-drop-slot=""
      data-drop-start={Math.round(landing.startMs)}
      className="absolute overflow-hidden rounded-[6px]"
      style={{
        background: landing.color,
        left: Math.round(landing.startMs * pxPerMs),
        width: Math.max(8, Math.round(landing.endMs * pxPerMs) - Math.round(landing.startMs * pxPerMs) - 1),
        top: landing.top,
        height: landing.height,
        /* solid, as the clip it will be; refused, faint */
        opacity: landing.refused ? 0.28 : 1,
        boxShadow: landing.refused
          ? 'inset 0 0 0 1px color-mix(in srgb, var(--err) 70%, transparent)'
          : undefined,
      }}
    >
      <div
        className="truncate px-1.5 text-[10px] font-medium leading-none text-white/90"
        style={{ height: INFO_H, display: 'flex', alignItems: 'center' }}
      >
        {landing.title}
      </div>
    </div>
  );
}

type AssetHint = AssetDropPreview & {
  /** Set only when snapped to another clip's edge: draws the snap guide. */
  snapGuideMs: number | null;
  /** Onto a track: insert (pushing what follows on) or overwrite (cutting what is there); none: onto free time, or a
      new track when it is taken. */
  editMode: EditMode | undefined;
  /** Where the clips the drop pushes or cuts are drawn meanwhile, by block id; null: it goes. */
  ghosts: ReadonlyMap<string, { startMs: number; endMs: number } | null>;
  /** The placement plan's own answer, for the band: target, mode, pushes, replaces (M2-2). */
  placement: PlacementPreview | null;
};

function sameAssetHint(a: AssetHint | null, b: AssetHint | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.startMs === b.startMs
    && a.endMs === b.endMs
    && a.laneIndex === b.laneIndex
    && a.newTrack === b.newTrack
    && a.docAt === b.docAt
    && a.lane === b.lane
    && a.error === b.error
    && a.title === b.title
    && a.blockKind === b.blockKind
    && a.snapGuideMs === b.snapGuideMs
    && a.editMode === b.editMode
    && a.placement?.mode === b.placement?.mode
    && a.placement?.track === b.placement?.track
    && a.placement?.newTrackAt === b.placement?.newTrackAt
    && a.placement?.startMs === b.placement?.startMs
    && a.placement?.endMs === b.placement?.endMs
    && a.placement?.pushes === b.placement?.pushes
    && a.placement?.replaces === b.placement?.replaces
    && a.placement?.crossfade === b.placement?.crossfade;
}

/** The cuts on a row: the clips that touch, end to start, in order. */
function cutsOf(blocks: readonly TimelineBlock[]): [TimelineBlock, TimelineBlock][] {
  const sorted = [...blocks].sort((a, b) => a.startMs - b.startMs);
  const out: [TimelineBlock, TimelineBlock][] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    if (Math.abs(sorted[i]!.startMs - sorted[i - 1]!.endMs) <= TOUCH_MS) out.push([sorted[i - 1]!, sorted[i]!]);
  }
  return out;
}

/** A trim handle's grab width on a clip this wide: SELECT_HIT at most, and never more than a quarter of the clip. */
function trimHit(width: number): number {
  return Math.min(SELECT_HIT, Math.max(2, Math.floor(width / 4)));
}

/** Whether a press is on a clip or one of its edges (not the empty track space). */
function overClip(e: React.PointerEvent): boolean {
  return Boolean((e.target as Element | null)?.closest?.('[data-block-id]'));
}

function trackKindHeight(kind: string): number {
  return kind === 'audio' ? TRACK_H.audio : TRACK_H.visual;
}

function laneKindForHint(kind: string): 'visual' | 'audio' {
  return kind === 'voice' || kind === 'sfx' || kind === 'music' || kind === 'audio' ? 'audio' : 'visual';
}

/**
 * The audio clips of the timeline: a sound of its own (voice / sfx / music). These are the clips the audio
 * module's floating toolbar belongs to; a picture clip, a caption or a page is none of its business.
 */
function isAudioKind(kind: TimelineBlock['kind']): boolean {
  return kind === 'voice' || kind === 'sfx' || kind === 'music';
}

/**
 * The medium an effect can be added to (the catalogue's `MediaKind`), from a block on the timeline. Null when the block
 * is not a clip of the film — a caption cue has no `loc`, so there is nowhere to write an effect.
 *
 * A still and a video share a block kind, and every picture effect applies to both, so "video" stands for pictures
 * exactly as the inspector reads it.
 */
function effectMediaKindOf(block: TimelineBlock): MediaKind | null {
  if (!block.loc) return null;
  if (block.kind === 'mg') return 'mg';
  if (block.kind === 'video') return 'video';
  /* voice, sfx, music */
  return 'audio';
}

/** Word cues too close together keep only the first: zoomed out, five words a second is a smear. */
function cueTicks(
  cues: readonly { word: string; tMs: number }[],
  pxPerMs: number,
): { word: string; tMs: number }[] {
  const out: { word: string; tMs: number }[] = [];
  let lastPx = -Infinity;
  for (const c of cues) {
    const px = c.tMs * pxPerMs;
    if (px - lastPx < 4) continue;
    lastPx = px;
    out.push(c);
  }
  return out;
}

/** One line of a source page's layers, as the shadow row of a clip shows it. */
interface SourceLayerLine {
  loc: string;
  label: string;
  kind: string;
  depth: number;
}

/** The stable key of a source clip: a block's own id carries its time and changes when it is dragged. */
const sourceKeyOf = (block: Pick<TimelineBlock, 'id' | 'clipId'>): string => block.clipId ?? block.id;

/**
 * The page a clip shows, when it has one. `data-source` is film-doc's name for a page a clip's picture came from
 * (T0); the UI mirrors it onto a page clip's `attrs`, and a clip whose own file is a page is its own source. A
 * compound film is not one: it keeps the double-click-into-the-film behaviour. Library pages (words, stickers,
 * effects) are editor things, not source pages.
 */
function sourcePageOf(block: TimelineBlock): string | null {
  if (isPartFilm(block.src)) return null;
  const named = block.attrs?.['data-source'];
  if (typeof named === 'string' && named.trim()) return named.split('#')[0] ?? null;
  const src = block.src?.split('#')[0] ?? '';
  if (block.kind !== 'mg' || filmSrcIsLibrary(src)) return null;
  return /\.html$/i.test(src) ? src : null;
}

/**
 * A moving picture with no source page: its arrow opens the pages layered over it. A still is a `video` block too,
 * but has no frame to annotate; sounds, captions and compound films keep their own ways.
 */
function overlayableOf(block: TimelineBlock): boolean {
  return block.kind === 'video' && typeof block.src === 'string' && block.src.length > 0
    && !filmSrcIsStill(block.src) && !sourcePageOf(block);
}

/** The stage's nested layer rows flattened into the few lines a clip's shadow row has room for. */
function sourceLayerLines(
  rows: readonly LayerRow[],
  depth = 0,
  out: SourceLayerLine[] = [],
): SourceLayerLine[] {
  for (const row of rows) {
    if (out.length >= 12) break;
    out.push({ loc: row.loc, label: row.label || row.tag, kind: row.kind, depth });
    if (row.children?.length) sourceLayerLines(row.children, depth + 1, out);
  }
  return out;
}

/**
 * Ask the film's stage for its `tree` op (studio/server/stage.js) without a handle on the preview. The Preview
 * forwards stage ops with postMessage; here the same question goes to the film frame shown now, with a separate
 * range of message numbers so an answer meant for the Preview is never taken for ours (or the other way round).
 * Null: no frame answered (the picture is loading, or the film has no stage).
 */
function useSourceStageTree(): () => Promise<unknown> {
  const seqRef = React.useRef(900_000_000);
  const waiting = React.useRef(new Map<number, (result: unknown) => void>());
  React.useEffect(() => {
    const answer = (event: MessageEvent) => {
      const data: { source?: unknown; type?: unknown; seq?: unknown; result?: unknown } | null = event.data;
      if (data?.source !== 'openfilm-film' || data.type !== 'stage' || typeof data.seq !== 'number') return;
      const done = waiting.current.get(data.seq);
      if (!done) return;
      waiting.current.delete(data.seq);
      done(data.result);
    };
    window.addEventListener('message', answer);
    return () => window.removeEventListener('message', answer);
  }, []);
  return React.useCallback(() => {
    const frames = [...document.querySelectorAll<HTMLIFrameElement>('iframe[title="film"]')]
      .filter((frame) => !frame.hasAttribute('data-loading') && !frame.hasAttribute('data-leaving'));
    if (!frames.length) return Promise.resolve(null);
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    return new Promise<unknown>((resolve) => {
      const timer = window.setTimeout(() => { if (waiting.current.delete(seq)) resolve(null); }, 1200);
      waiting.current.set(seq, (result) => { window.clearTimeout(timer); resolve(result); });
      for (const frame of frames) {
        frame.contentWindow?.postMessage({ source: 'openfilm-studio', type: 'stage', op: 'tree', seq }, '*');
      }
    });
  }, []);
}

/** What the undo / redo buttons need. */
export interface TimelineHistory {
  canUndo: boolean;
  canRedo: boolean;
  step: (kind: 'undo' | 'redo') => void;
  /** This session's edits. Without it there is no "Edit history" button. */
  ops?: SessionTimeline;
  /** Go back to just after step n. */
  rollbackTo?: (cursor: number) => void;
}

export interface TimelineProps {
  /** The rows, top to bottom. Empty before the film has anything — the timeline is still there. */
  tracks: readonly TimelineTrack[];
  /** The Audio page: sound rows tower over the pictures (drawn taller only; the film keeps its own heights). */
  audioFocus?: boolean;
  /** Entries put first on the menu of the clips right-clicked (an app Studio is embedded in adds its own). */
  blockMenuExtra?: (blocks: readonly TimelineBlock[], clicked?: TimelineBlock) => ContextMenuEntry[];
  /** Live Trim: this AI music clip's right edge asks for a new target length instead of trimming `time`. */
  liveTrimOf?: (block: TimelineBlock) => boolean;
  /** Live Trim let go: plan this music clip afresh at `targetMs`. */
  onLiveTrim?: (block: TimelineBlock, targetMs: number) => void;
  /** The menu of a track's head (right-clicked); without entries the head has no menu. */
  trackMenuExtra?: (track: TimelineTrack) => ContextMenuEntry[];
  onOrganizeTracks?: () => void;
  /** The media files whose words the film's captions come from (a voice with its transcript): their clips say so by their name. */
  transcribed?: ReadonlySet<string>;
  /**
   * While the library's New captions is open: the clips the captions are made of (`lit`, drawn framed in the accent),
   * and those with no transcript to tick in or out of them (`choosable`, a tick at their top right; `picked` ticked).
   */
  captionPick?: { lit: ReadonlySet<string>; choosable: ReadonlySet<string>; picked: ReadonlySet<string>; toggle: (clipId: string) => void } | null;
  /** Clips dragged out of the timeline onto the panel of the app around Studio (its chat): handed to it, not moved. */
  onReferBlocks?: (blocks: TimelineBlock[]) => void;
  /** The range marked on the ruler (the editor keeps it): drawn as a band across the tracks. */
  range?: FilmRange | null;
  /** A range recalled from the chat: a quiet, temporary highlight, separate from the editing selection. */
  flashRange?: FilmRange | null;
  /**
   * What the app's chat points at (lib/chat-marks): the clip, track or span of the pill hovered there, lit; and the
   * clips of the message being written, each with its number.
   */
  chat?: { clip: ChatPoint['clip']; track: number | null; span: FilmRange | null; draft: DraftMarks };
  /** The pointer came onto a clip's block, or left it (null). */
  onHoverBlock?: (block: TimelineBlock | null) => void;
  /** With it, ⇧-dragging along the ruler marks a range. */
  onRangeChange?: (range: FilmRange | null) => void;
  /** Ctrl+drag on empty track space: emit the boxed span as an SFX match range; Ctrl+click asks for free search. */
  onSfxMarquee?: (r: SfxRange) => void;
  /** With it, the range's label can be dragged into the app's chat (STUDIO_REF_TYPE), and says the key that refers it. */
  rangeRef?: (range: FilmRange) => StudioRef;
  /**
   * With the app's chat: the ruler points at time for it with ⌘ (Ctrl on Windows) held, as a box is drawn on the
   * picture. A ⌘-click there is that moment, a ⌘-drag that span, each one a pill in the chat. A plain click or drag
   * moves the playhead, as without it.
   */
  onReferRuler?: (what: { atMs: number } | { range: FilmRange }) => void;
  /** The clip menu's Duplicate: copies of the clips right after them. */
  onDuplicate?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** The project cannot be written right now (an agent is writing it): ⌘/Ctrl-click selects, no disc opens. */
  editsLocked?: boolean;
  /** 录屏的镜头跟随（缩放段）按这个尺寸换算平移：片段的绘制尺寸，默认就是片子的舞台。 */
  stage?: { w: number; h: number } | null;
  /** The disc's Picture sector: the clip selected and its picture/transform section open in the inspector. */
  onOpenClipSettings?: (block: TimelineBlock) => void;
  /** The disc's Subtitle sector: transcribe the clip's own sound (the app asks the server and owns the cancel). */
  onTranscribeClip?: (block: TimelineBlock) => void;
  /** The same sector pressed while its own transcription runs: call it off. */
  onCancelTranscribeClip?: () => void;
  /** The src being transcribed now, so the disc can say "press again to stop" and other clips wait. */
  transcribingSrc?: string | null;
  /** How far that transcription has got, 0–100 (a local one: heard in windows); absent: not known yet. */
  transcribingPct?: number | null;
  /** The ruler menu's Play range: from the range's start, stopping at its end. */
  onPlayRange?: (range: FilmRange) => void;
  totalMs: number;
  /**
   * The playhead while stopped, seeking or scrubbing. With `clock`, it does not follow playback (it stays at the time
   * playback started); the playhead reads the clock itself (see PlayheadTrack).
   */
  timeMs: number;
  /** The playback clock. With it, playing does not re-render the timeline: the playhead and follow-scroll read it. */
  clock?: PlaybackClock | null;
  playing: boolean;
  /** While dragging the playhead: move the picture, do not settle. */
  onScrubPreview: (ms: number) => void;
  /** On release, once: settle. */
  onScrubCommit: (ms: number) => void;
  /** A single seek: the keyboard. */
  onSeek: (ms: number) => void;
  /** Delete a clip from film.html. Null = done. */
  onRemove?: (block: TimelineBlock) => Promise<string | null>;
  /** Delete several at once (a selection), as one edit; without it they go one by one through onRemove. */
  onRemoveMany?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** Write a track toggle or reorder back to film.html. Null = done; a sentence = shown to the user. */
  onEditBlocks?: (edits: ClipEdit[]) => Promise<string | null>;
  /** AI-00: lower the picked clips' material gain by 3 dB through the one shared command (lib/clip-gain-command). */
  onLowerGain3?: (blocks: readonly TimelineBlock[]) => void;
  /**
   * Write an edit planned here (lib/timeline-edit: a drag, a trim, a ripple, a link) as film.html's operations by
   * clip id, in one write and one undo step; `label` names it in the edit history. Without it clips can be selected
   * but not dragged — a read-only film, rather than a drag that does nothing. Null = done; a sentence = shown.
   */
  onEditOps?: (ops: Op[], label: string) => Promise<string | null>;
  /** A caption put in on a caption track (its file) at a time (ms); why not, when it is not. */
  onAddCaption?: (src: string, atMs: number) => Promise<string | null>;
  /** Clip id → its `data-link`: clips sharing one are selected and edited together (see the Linked switch). */
  links?: ReadonlyMap<string, string>;
  /**
   * Filled with the timeline's commands, for keys bound outside it (Q / W, N…): each acts as its menu entry or switch
   * does, on the selection or the clips under the playhead.
   */
  commandsRef?: React.MutableRefObject<TimelineCommands | null>;
  /**
   * The targeted track changed (a press on a track's head, an empty spot, or a patch set from the source monitor), as
   * its film.html index; null when no track is targeted. The source monitor's V / A patches follow it (plan M2-1).
   */
  onTargetChange?: (docIndex: number | null) => void;
  /**
   * The source monitor's V / A patches (lib/source-patch): the track each side of the source is patched to, shown as a
   * mark on that track's head. It is its own mark, apart from the ring of the targeted track: a patch says where a
   * source goes, the target says where the next placement goes.
   */
  sourcePatch?: SourcePatch | null;
  /**
   * The programme's mix levels (editor/player `levels()`): what a sound track's head shows. It is the whole film's
   * level, not that track's own — there is no per-track level to read.
   */
  levels?: () => MixSamples | null;
  /**
   * Split clips in two at a time, in one edit (the clips linked to them are already among them). Null = done.
   * Without it there is no split tool.
   */
  onSplit?: (blocks: readonly TimelineBlock[], atMs: number) => Promise<string | null>;
  /** Take the videos' sounds apart from their pictures, each onto a sound track with room for it (an editor's unlink). */
  onDetachAudio?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** The picked clips made one compound clip; a compound clip taken apart (studio/server/compound.mjs). */
  onCompound?: (blocks: readonly TimelineBlock[]) => void;
  onUncompound?: (block: TimelineBlock) => void;
  /** A compound clip double-clicked: its film opened to edit. */
  onEnterCompound?: (block: TimelineBlock) => void;
  /** A clip double-clicked: its media opened in the source monitor, the part it uses marked (I / O). */
  onOpenSource?: (block: TimelineBlock) => void;
  /** Put a page of the library over a video with no source; null message = done. Without it there is no Add button. */
  onAddOverlay?: (block: TimelineBlock) => Promise<string | null>;
  /** Editing a compound clip's film: the way back to the film it is in, said on the toolbar. */
  crumb?: { outer: string; name: string; onBack: () => void } | null;
  /**
   * Thumbnails: key (`mtime:clipId@intoMs#v`, see thumb-frame) → image address. Shot outside; keyed by the
   * clip's own millisecond, not film time, so moving a clip does not change its pictures.
   */
  thumbs?: ReadonlyMap<string, string>;
  /** A poster per clip src, covering a picture clip until its thumbnails exist. */
  posters?: Readonly<Record<string, string>>;
  /** Clips whose media shows no picture, by source path, and why — marked on their own block. `waiting`: gone while an
      agent changes the film, so on its way rather than missing. */
  mediaTrouble?: ReadonlyMap<string, 'decode' | 'unreachable' | 'missing' | 'waiting'>;
  /** Files in the project a missing clip's media may have moved to (same file name), best first. */
  relinkCandidates?: (src: string) => readonly string[];
  /** Point a clip whose media is missing at another file: one of the candidates, or null to pick a file to import. */
  onRelink?: (block: TimelineBlock, path: string | null) => void;
  /** What is in view and at what density: thumbnail shooting only shoots what can be seen (the zoom is ours). */
  onViewChange?: (view: { fromMs: number; toMs: number; pxPerMs: number }) => void;
  /** A clip's waveform address, from its src. Without it no waveforms are drawn. */
  waveUrl?: (src: string) => string;
  /** Copy clips (the clipboard lives outside, so it survives across tracks and projects). */
  onCopy?: (blocks: readonly TimelineBlock[]) => void;
  /** Export this clip alone (MG only), by film.html clip id. */
  onExportBlock?: (clipId: string) => void;
  /**
   * Paste at a time. `lane` = the whole group onto that row (right-click); `null` = each back to its own row
   * (keyboard, nothing selected).
   */
  /** `pointed`: the row was pointed at (clips copied from several tracks move there together). */
  onPaste?: (lane: string | null, atMs: number, pointed?: boolean) => Promise<string | null>;
  /**
   * A file from the media pane dropped at this time and place. `target` is the timeline's landing answer (see
   * assetDropSpot) — the preview drew exactly it — with its edit mode onto a track (room made by planRoom). Null = done.
   * `hit` and `edit` are the pointer's row and edit mode as asked of assetDropSpot: a Saved clip's own fade / cut move
   * only arrives after it is taken, so the writer re-checks the landing with those same inputs and the real facts.
   */
  onDropAsset?: (file: ResourceDragItem, target: AssetDropTarget, atMs: number, hit?: AssetLaneHit | null, edit?: EditMode) => Promise<string | null>;
  /**
   * A drop that came from another window (V3.5 C2: the library in the window of its own hands what it carries to
   * the window that owns the film). The browser's own drag does not cross windows, so the payload comes through
   * the app and lands by the same rule as any other drop.
   */
  onDropCarried?: (file: ResourceDragItem, clientX: number, clientY: number) => boolean;
  /**
   * What the placement plan says a drop will do, for the band shown while dragging (M2-2): the track it lands on or
   * the new one it opens, insert / overwrite / place, and how many clips it pushes or replaces. The drop itself asks
   * for the same plan. Null: no band.
   */
  placementPreviewFor?: (file: ResourceDragItem, atMs: number, docIndex: number | null, mode: EditMode | undefined, newTrackAt: number | null) => PlacementPreview | null;
  /**
   * What goes on a clip or a cut rather than on a track (a drag's `apply`, lib/library): a look dropped on a clip (its
   * block id), a fade on the cut nearest where it was let go. Null = done.
   */
  onApplyDrop?: (file: ResourceDragItem, at: { blockId: string } | { cut: CutRef }) => Promise<string | null>;
  /**
   * Files from the computer dropped at this time and place: imported into the media pane, then placed where they were
   * dropped (`hit` is the row under the pointer, as assetDropSpot reads it). Null = done.
   */
  onDropFiles?: (files: File[], hit: AssetLaneHit | null, atMs: number, edit?: EditMode) => Promise<string | null>;
  /** One FL Studio-style brush stroke: place `count` full-source clips as one undo step. */
  onBrushPlace?: (file: ResourceDragItem, hit: AssetLaneHit, atMs: number, count: number) => Promise<string | null>;
  /** The film's root @keyframes, read with a clip's style by the unified keyframe model. */
  keyframes?: Record<string, string>;
  /** The selected clip as the unified keyframe model sees it; null when it has no editable film clip. */
  keyframeClipOf?: (block: TimelineBlock) => ChannelClip | null;
  /** Write one unified keyframe channel back to its existing film model, as one undo step. */
  onKeyframeEdit?: (block: TimelineBlock, channel: KeyframeChannel, historyKey?: string) => Promise<string | null>;
  /**
   * An effect dragged out of the catalogue (E-08) and let go on a clip: it is added to the end of that clip's chain, in
   * one edit. The block under the pointer says whether it takes it — the same rule the catalogue lists by
   * (`canAddEffectTo`); a clip the effect does not suit never calls this, so no edit is made.
   */
  onDropEffect?: (loc: string, effectId: string) => void;
  /** Whether anything is copied — only decides whether Paste is disabled. */
  hasClipboard?: boolean;
  /** Without it there are no undo / redo buttons (read-only). */
  history?: TimelineHistory;
  /** Selection, when owned outside (the Inspector). Kept internally without it. */
  selected?: readonly string[];
  onSelectedChange?: (ids: readonly string[]) => void;
  /** Solo (Studio's playback only): the tracks soloed (film.html indexes), and a click on a head's S (⌥: alone). */
  solo?: { tracks: ReadonlySet<number>; onToggle: (docIndex: number, only: boolean) => void };
  /** The markers' row under the ruler, while there are any. */
  markerLane?: { shown: boolean; render: (lane: MarkerLaneView) => React.ReactNode };
  /** The toolbar's Add marker (left of split); M does the same. */
  onAddMarker?: () => void;
  /**
   * The toolbar's smart cut (方案一 C28): where a clip can be cut by what is seen or heard in it.
   * The button opens the panel; the panel does the work (components/ai/SmartCutPanel).
   */
  analysisSource?: { projectId: string; folder: string };
  smartCut?: { onOpen: () => void; disabled?: boolean };
  /** The toolbar's record button (components/RecordButton): sound from the microphone, put on at the playhead. */
  recorder?: Pick<RecordButtonProps, 'now' | 'onSave'>;
  /** A button beside the record button: the mixer console, floating over the film (the audio page's). */
  onOpenMixer?: () => void;
  /**
   * 「AI 音效」：工具条上的入口（V3.6 D2）。范围在这里算（入出点 → 选中的画面 → 播放头所在看得见的
   * 画面，时间轴才知道这三样），面板只照着画。按钮自己在文档上的位置也一起给过去，面板画在它旁边。
   */
  onVideoSfx?: (facts: VideoSfxFacts & { anchor: VideoSfxAnchor }) => void;
  /**
   * 工具条上的「AI 音效」入口：跳到素材库唯一的音效生成工作台（不再弹第二套音频生成弹窗）。
   */
  onSeedAudio?: () => void;
  /** 双击音频片段：带上片段自己的来源记录（origin）跳到素材库对应的唯一工作台并预填参数。 */
  onSeedAudioClip?: (origin: AudioOrigin | null, clipId: string) => void;
  /**
   * 工具条上的「裁切」：把时间轴上选中的那一条画面片段就地裁切（比例 自由/原比例/16:9/9:16/1:1/4:3 + 取消/确定，
   * 和剪映那套裁切一样）。监看那边要先拿到这条片段，所以这里只把 loc 递过去，由主界面去选并进入裁切。
   */
  onCropClip?: (loc: string) => void;
  /** The ruler's own right-click menu, at a moment (film ms): adding a marker there. */
  rulerMenu?: (atMs: number) => ContextMenuEntry[];
  /** Drawn on each row, over its clips (the clips' markers). */
  trackOverlay?: (track: TimelineTrack, pxPerMs: number) => React.ReactNode;
  /** More times a drag snaps to (the markers), ms. */
  snapPointsMs?: readonly number[];
  /** A track's head edge dragged (a height, `done` at the end) or double-clicked (null: its own height). */
  onResizeTrack?: (track: TimelineTrack, height: number | null, done: boolean) => void;
  /** A file from the media pane dropped with ⇧ on a clip: it takes the clip's place (lib/clip-replace). */
  onReplaceDrop?: (block: TimelineBlock, file: ResourceDragItem, atMs?: number) => void;
  /** Clips a file dropped on takes the place of something in, without ⇧ (a template's: its place there), told where. */
  dropInto?: (block: TimelineBlock) => boolean;
  /**
   * Each clip's fades, ms (clip id → [in, out]; lib/clip-fade): a handle at each end of the clip under the pointer, at
   * the bottom of its picture (a sound's: the top of its waveform), that is dragged inward to set them (written through
   * onEditOps). Nothing else is drawn for them: where the handle sits says how long they are.
   */
  fades?: ReadonlyMap<string, FadeMs>;
  /** Which side of its fade each clip's author set (film-doc's `manual`, per handle): a drag keeps the other side as it
   *  was, and the side it dragged becomes the author's (a drag to 0 writes `[0, 0]`, not a fade taken back). */
  fadeManuals?: ReadonlyMap<string, readonly [boolean, boolean]>;
  /** Each clip's authored fade tension `[in, out]` (−1…1; lib/clip-fade authoredCurveOf): the strip menu's fade-curve
   *  rows keep the side they do not set. */
  fadeCurves?: ReadonlyMap<string, readonly [number, number]>;
  /** The transitions the fades make (lib/transitions findTransitions): a mark over each, picked, resized, deleted. */
  transitions?: readonly FilmTransition[];
  /**
   * The crossfades the runtime applies on bare same-track overlaps (lib/crossfade-view): two ramps over each overlap,
   * display only. Nothing else is drawn for them; the transition of an overlap still has its own mark.
   */
  crossfades?: readonly TrackCrossfade[];
  /** A transition put on a cut (the cut's menu, a clip's menu), resized or deleted. Null = done. */
  onTransition?: (ask: TransitionAsk) => Promise<string | null>;
  /** Add crossfades to every eligible adjacent cut in one edit. Null = done. */
  onAutomaticCrossfades?: () => Promise<string | null>;
  /** The transition picked (its key), shared with the inspector. */
  pickedTransition?: string | null;
  onPickTransition?: (key: string | null) => void;
}

/** What keys bound outside the timeline can ask it to do (see TimelineProps.commandsRef). */
export interface TimelineCommands {
  /** Q: take off the head of the selected clip (or the one under the playhead) up to the playhead, and close up. */
  rippleTrimStart: () => void;
  /** W: take off its tail from the playhead, and close up. */
  rippleTrimEnd: () => void;
  /** Close the gap picked on a track. */
  closeGap: () => void;
  /** Link the selected clips, or unlink them. */
  link: () => void;
  unlink: () => void;
  /** [ / ]: every clip before / after the playhead selected (lib/timeline-nav sideTargets). */
  selectSide: (dir: -1 | 1) => void;
  /** The switches (see lib/timeline-prefs): the main-track magnet, snapping and linkage. */
  toggleMagnet: () => void;
  toggleSnap: () => void;
  toggleLinkage: () => void;
  /**
   * ⌘B: split the selected clips at the playhead; with nothing selected, the clip under it on the main track, else on
   * the targeted track (the one last pressed), else on the topmost track seen. The clips linked to them go too.
   */
  split: () => void;
  /** ⇧⌘B: split every clip under the playhead, on every unlocked track. */
  splitAll: () => void;
  /** ⌘X: copy the selected clips, then delete them (as ⌫ does: with the magnet the main track closes up). */
  cut: () => void;
  /** ⌥← / ⌥→: move the selected clips `frames` frames, stopping against a clip in the way. */
  trimFrame: (edge: 'start' | 'end', frames: -1 | 1) => void;
  nudge: (frames: number) => void;
  overwriteTrackDown: () => void;
  /** ⇧Z: the whole film in view. */
  zoomFit: () => void;
  /** The targeted track (film.html index): the one last pressed; null when none is. */
  target: () => number | null;
  /** Target a track by its film.html index (the source monitor's V / A patch, plan M2-1); null clears it. */
  setTarget: (docIndex: number | null) => void;
  /** Scroll a track into view (a drop that opens one below the fold: not dropped into nothing). */
  revealLane: (docIndex: number) => boolean;
}

/** The selection frame: thin top and bottom, wide sides, drawn outside the clip. The hit area is wider still. */
const SELECT_Y = 1;
const SELECT_X = 3;
const SELECT_HIT = 8;
/** A fade handle's dot: this wide, its centre this far in from the clip's end, so it sits inside the selection frame and
 *  clear of the trim strip (`SELECT_HIT` 8 px of the clip's own edge): at 4 px in, the 13 px grab of the dot covered the
 *  whole trim strip, and pressing the clip's edge to trim it changed the fade instead (QA B14). 12 px in leaves the edge
 *  to trimming; the dot only moves further in as the fade grows. */
const FADE_DOT = 8;
const FADE_DOT_INSET = 12;
/** The fade ⇧⌘D gives each end of the picked clips (Premiere's default audio transition). */
const DEFAULT_FADE_MS = 500;
/** What the app's chat points at (a pill hovered there): an accent ring and its glow, around a clip or a track's head. */
const CHAT_RING = '0 0 0 2px var(--accent), 0 0 10px 1px color-mix(in srgb, var(--accent) 60%, transparent)';
/* the sides (trim handles) are solid, top and bottom lighter; theme color (--tl-select) so it shows on light lanes */
const SELECT_EDGE_X = 'var(--tl-select)';
const SELECT_EDGE_Y = 'color-mix(in srgb, var(--tl-select) 70%, transparent)';

/**
 * 素材顶上那条信息条自己的框（名字 · 时长）：暖琥珀，和选中框的蓝（--accent / --tl-select）分得开 —— 它说的是
 * 「这一条是能点的、右击出整份菜单的横条」，不是「这个片段被选中了」。框只围着信息条，不围波形。
 */
const STRIP_EDGE = '1px solid rgb(240 176 74)';
/* 那层琥珀底：常态淡到不挡字，指针压上来才亮（见信息条里的 span） */
const STRIP_WASH = 'rgb(240 176 74)';

/* Speed on: the same frame in the accent, its edges changing the speed instead of trimming */
const SPEED_EDGE_X = 'var(--accent)';
const SPEED_EDGE_Y = 'color-mix(in srgb, var(--accent) 70%, transparent)';

function SelectFrame({ speed = false }: { speed?: boolean }) {
  return (
    <span
      aria-hidden
      data-block-frame={speed ? 'speed' : ''}
      className="pointer-events-none absolute rounded-[6px]"
      style={{
        top: -SELECT_Y,
        bottom: -SELECT_Y,
        left: -SELECT_X,
        right: -SELECT_X,
        boxSizing: 'border-box',
        borderStyle: 'solid',
        borderColor: speed ? `${SPEED_EDGE_Y} ${SPEED_EDGE_X}` : `${SELECT_EDGE_Y} ${SELECT_EDGE_X}`,
        borderWidth: `${SELECT_Y}px ${SELECT_X}px`,
      }}
    />
  );
}

/** A clip's numbers in the message being written in the app's chat ([1], [2], … as the agent reads them). */
function ChatNumbers({ numbers }: { numbers: readonly number[] }) {
  return (
    <span aria-hidden data-chat-numbers={numbers.join(',')} className="pointer-events-none absolute -top-[5px] left-[3px] z-[3] flex gap-[2px]">
      {numbers.map((n) => (
        <span key={n} className="flex h-[14px] min-w-[14px] items-center justify-center rounded-full px-[3px] text-[10px] font-semibold leading-none tabular-nums text-[var(--on-accent)] shadow-[0_1px_3px_rgba(0,0,0,.35)]"
          style={{ background: 'var(--accent)' }}>{n}</span>
      ))}
    </span>
  );
}

function TrimHandle({
  edge,
  picked,
  hit = SELECT_HIT,
  speed = false,
  title,
  onDown,
}: {
  edge: 'start' | 'end';
  /** Picked and with no clip right against this edge: the grab reaches outside the clip too. */
  picked: boolean;
  /** Grab width; narrower on narrow clips so the handles do not cover the whole clip. */
  hit?: number;
  /** It changes the clip's speed instead (Speed on): only the frame's color says so. */
  speed?: boolean;
  title?: string;
  onDown: (e: React.PointerEvent) => void;
}) {
  /* nothing drawn: the clip's own edge, lit by the selection frame, is what is pulled; the cursor says it can be */
  return (
    <span
      role="presentation"
      data-trim={edge}
      data-speed-handle={speed ? edge : undefined}
      title={title}
      className="absolute inset-y-0 z-[2] cursor-ew-resize"
      /* picked, the grab straddles the edge (the selection frame outside, the clip's own edge inside): a person reaches
         for the clip's edge, and grabbing just inside it moved the whole clip instead (UI test, 2026-10-03). Not where
         another clip touches it: outside is that clip's own edge, which trims that clip (a press there never rolls) */
      style={{
        width: picked ? hit * 2 : hit,
        ...(edge === 'start'
          ? { left: picked ? -hit : 0 }
          : { right: picked ? -hit : 0 }),
      }}
      onPointerDown={onDown}
    />
  );
}

/**
 * The range bar under the tracks — the only horizontal scrollbar (the track area's own is hidden). Its thumb goes
 * against the zoom: at 100% or less it fills the bar and cannot move; above that it can be dragged.
 */
function TimelineRangeBar({
  zoom,
  totalMs,
  fromMs,
  viewMs,
  height,
  onPan,
}: {
  zoom: number;
  totalMs: number;
  fromMs: number;
  viewMs: number;
  height: number;
  onPan: (fromMs: number) => void;
}) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [barW, setBarW] = React.useState(0);
  const drag = React.useRef<{ grab: number; viewMs: number } | null>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBarW(el.clientWidth));
    ro.observe(el);
    setBarW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const thumb = filmZoomThumb({ zoom, width: barW, fromMs, totalMs, viewMs });

  const panAt = (clientX: number, grab: number, span: number) => {
    const el = ref.current;
    if (!el || barW <= 0) return;
    const thumbW = filmZoomThumb({ zoom, width: barW, fromMs: 0, totalMs, viewMs: span }).width;
    const travel = barW - thumbW;
    if (travel <= 0 || !(totalMs > 0) || span >= totalMs) {
      onPan(0);
      return;
    }
    const left = Math.min(travel, Math.max(0, clientX - el.getBoundingClientRect().left - grab));
    onPan((left / travel) * (totalMs - span));
  };

  return (
    <div
      ref={ref}
      role="scrollbar"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(totalMs)}
      aria-valuenow={Math.round(fromMs)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !thumb.canDrag) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const local = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const onThumb = local >= thumb.left && local <= thumb.left + thumb.width;
        const grab = onThumb ? local - thumb.left : thumb.width / 2;
        drag.current = { grab, viewMs };
        panAt(e.clientX, grab, viewMs);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        panAt(e.clientX, d.grab, d.viewMs);
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      className="tl-range relative min-w-0 shrink-0 touch-none"
      style={{ height, cursor: thumb.canDrag ? 'pointer' : 'default' }}
    >
      <div
        className="tl-range-thumb absolute inset-y-0"
        style={{ left: thumb.left, width: thumb.width }}
      />
    </div>
  );
}

/**
 * Memoized: the editor holds a lot of state, and none of it should redraw hundreds of clips. While playing,
 * `timeMs` changes every tick and gets through; the rows inside are memoized too so only the playhead moves.
 */
export const Timeline = React.memo(function Timeline({
  tracks: tracksIn,
  audioFocus = false,
  blockMenuExtra,
  liveTrimOf,
  onLiveTrim,
  trackMenuExtra,
  onOrganizeTracks,
  transcribed,
  captionPick,
  onReferBlocks,
  range,
  flashRange,
  chat,
  onHoverBlock,
  onRangeChange,
  onSfxMarquee,
  rangeRef,
  onReferRuler,
  onDuplicate,
  editsLocked = false,
  onOpenClipSettings,
  onTranscribeClip,
  onCancelTranscribeClip,
  transcribingSrc,
  transcribingPct,
  onPlayRange,
  totalMs,
  timeMs,
  clock,
  playing,
  onScrubPreview,
  onScrubCommit,
  onSeek,
  onRemove,
  onRemoveMany,
  onEditBlocks,
  onLowerGain3,
  onEditOps,
  stage,
  onAddCaption,
  links,
  commandsRef,
  onSplit,
  onDetachAudio,
  onCompound,
  onUncompound,
  onEnterCompound,
  onOpenSource,
  onAddOverlay,
  crumb,
  onCopy,
  onPaste,
  onExportBlock,
  onDropAsset,
  onDropCarried,
  placementPreviewFor,
  onApplyDrop,
  onDropFiles,
  onBrushPlace,
  keyframes,
  keyframeClipOf,
  onKeyframeEdit,
  onDropEffect,
  hasClipboard,
  thumbs,
  posters,
  mediaTrouble,
  relinkCandidates,
  onRelink,
  onViewChange,
  waveUrl,
  history,
  selected: selectedProp,
  onSelectedChange,
  solo,
  markerLane,
  onAddMarker,
  analysisSource,
  smartCut,
  recorder,
  onOpenMixer,
  onVideoSfx,
  onSeedAudio,
  onSeedAudioClip,
  onCropClip,
  rulerMenu,
  trackOverlay,
  snapPointsMs,
  onResizeTrack,
  onReplaceDrop,
  dropInto,
  fades,
  fadeManuals,
  fadeCurves,
  transitions,
  crossfades,
  onTransition,
  onAutomaticCrossfades,
  pickedTransition = null,
  onPickTransition,
  onTargetChange,
  sourcePatch,
  levels,
}: TimelineProps) {
  /* the project's frame rate: the ruler's labels, the frame grid and the arrow keys' steps */
  const fps = useTimecodeFps();
  /* The clip the pen owns: the last one picked (the last click, or the last hit of a box). Its curve is the one that
     takes presses; the curves of the other selected clips are drawn but have no hit area. */
  const [internalSelected, setInternalSelected] = React.useState<readonly string[]>([]);
  const selected = selectedProp ?? internalSelected;
  const setSelected = React.useCallback((ids: readonly string[]) => {
    if (selectedProp === undefined) setInternalSelected(ids);
    onSelectedChange?.(ids);
  }, [selectedProp, onSelectedChange]);
  const curveOwnerRef = React.useRef<string | null>(null);
  const curveOwnerId = curveOwnerRef.current && selected.includes(curveOwnerRef.current)
    ? curveOwnerRef.current
    : selected[selected.length - 1] ?? null;
  /* A clip's static value while its line is in hand, before it is let go: the clip is drawn as the line in hand says
     (the waveform as loud as the volume it is being dragged to), as it was when the timeline had its own volume line.
     The overlay clears it when the drag ends, is cancelled, or the curve changes. */
  const [curvePreview, setCurvePreview] = React.useState<{ blockId: string; key: string; value: number } | null>(null);
  /* Audio page: rows are read for sound — sound tracks rise, pictures and captions give way. Display-only heights
     (the film's own track heights are untouched): every row, drag and drop reads the same list. */
  const tracks = React.useMemo(() => {
    const base = audioFocus ? tracksIn.map((track) => {
      if (track.folded || track.captions || track.text) return track;
      const own = track.height ?? ownTrackHeight(track);
      return { ...track, height: track.kind === 'audio' ? Math.max(own, 84) : Math.min(own, 34) };
    }) : tracksIn;
    return base;
  }, [tracksIn, audioFocus]);
  /* "now" for event handlers is read from a ref: as a dependency it would rebuild callbacks twenty times a second
     while playing and defeat the memoized children */
  const timeMsRef = React.useRef(timeMs);
  /* with a clock, "now" comes from the clock: while playing, timeMs stays at the time playback started */
  timeMsRef.current = clock ? clock.get() : timeMs;

  /* A source clip's page layers, read from the stage only while a shadow row is open: the tree is a picture's state
     at the playhead, not a second track, and nothing here goes back into film.html. */
  const [openSources, setOpenSources] = React.useState<ReadonlySet<string>>(() => new Set());
  const [sourceLayers, setSourceLayers] = React.useState<ReadonlyMap<string, readonly SourceLayerLine[]>>(() => new Map());
  const askSourceTree = useSourceStageTree();
  const toggleSource = React.useCallback((key: string) => {
    setOpenSources((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  /* only a source page's shadow row needs the stage tree; an overlay row reads the timeline's own clips */
  const openSourceKeys = React.useMemo(() => tracks.flatMap((tr) => tr.blocks)
    .filter((b) => sourcePageOf(b) && openSources.has(sourceKeyOf(b)))
    .map(sourceKeyOf), [tracks, openSources]);
  const openSourceKey = openSourceKeys.join('\n');
  const sourceTimeBucket = Math.floor(timeMs / 500);
  React.useEffect(() => {
    if (!openSourceKeys.length) return undefined;
    let live = true;
    void askSourceTree().then((result) => {
      if (!live) return;
      const next = new Map<string, readonly SourceLayerLine[]>();
      if (Array.isArray(result)) {
        for (const entry of result as readonly { clip?: unknown; layers?: unknown }[]) {
          if (typeof entry?.clip === 'string' && Array.isArray(entry.layers)) {
            next.set(entry.clip, sourceLayerLines(entry.layers as LayerRow[]));
          }
        }
      }
      setSourceLayers(next);
    });
    return () => { live = false; };
  }, [askSourceTree, tracks, openSourceKey, sourceTimeBucket]);

  React.useEffect(() => {
    if (!clock) return undefined;
    const sync = () => { timeMsRef.current = clock.get(); };
    sync();
    return clock.subscribe(sync);
  }, [clock]);
  const t = useT();
  const toast = useToast();
  /* a thing of the library is called by its name there, in the app's language (every emoji's page is emoji.html) */
  const language = useLanguage();
  const libraryIndex = useLibraryIndex();
  const libraryTitle = React.useCallback((block: { src?: string | undefined }) => {
    const item = libraryIndex ? libraryItemOfClip(block.src) : null;
    return item ? nameOf(item.name, language) : null;
  }, [libraryIndex, language]);
  const keyHint = useKeyHint();
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  /** 「更多」按钮的位置：窄窗口里「AI 音效」从那儿开，面板就画在它旁边。 */
  const moreAnchorRef = React.useRef<HTMLSpanElement | null>(null);
  /** 「AI 音效」按钮的位置：面板画在它旁边。 */
  const videoSfxAnchorRef = React.useRef<HTMLSpanElement | null>(null);
  /* the head column and the ruler do not scroll themselves; the track area drives them (ruler horizontally, heads
     vertically), so clips and ticks never drift apart by a few pixels */
  const headShiftRef = React.useRef<HTMLDivElement | null>(null);
  const rulerRef = React.useRef<HTMLDivElement | null>(null);
  const skinsShiftRef = React.useRef<HTMLDivElement | null>(null);
  const padTopRef = React.useRef(0);
  const dragExtentRef = React.useRef(0);
  /** The view: horizontal scroll and size. Ticks drawn and rows centered by it. */
  const [view, setView] = React.useState({ left: 0, width: 0, height: 0 });
  /*
   * The vertical scroll is not in the view: a render per step of a scroll cost more than the scroll. The heads and the
   * rows' backgrounds follow it on the compositor (onScroll); the rows whose clips are drawn follow it in steps
   * (lib/timeline-view rowBand).
   */
  const scrollTopRef = React.useRef(0);
  const [band, setBand] = React.useState(0);
  const bandRef = React.useRef(band);
  /** The rows drawn follow a scroll to `top` in a view `height` tall (a render only when the step changes). */
  const followRows = (top: number, height: number) => {
    const next = rowBand(top, height);
    if (next !== bandRef.current) { bandRef.current = next; setBand(next); }
  };

  const [zoom, setZoom] = React.useState(ZOOM_DEFAULT);
  const [toolbarMoreOpen, setToolbarMoreOpen] = React.useState(false);
  /* the switches (the main-track magnet, snapping and linkage); kept on this machine */
  const prefs = useTimelinePrefs();
  const remapClipboard = useTimeRemapClipboard();
  const snap = prefs.snap;
  const prefsRef = React.useRef(prefs);
  prefsRef.current = prefs;
  /** What turning the magnet on does to the film: the main track closes up (set once runPlan exists, below). */
  const onMagnetOn = React.useRef<() => void>(() => {});
  const togglePref = React.useCallback((pref: 'snap' | 'magnet' | 'linkage' | 'timeRemapSpeedLabels' | 'autoCrossfade' | 'crossfadeControls') => {
    const on = !prefsRef.current[pref];
    writeTimelinePref(pref, on);
    if (pref === 'magnet' && on) onMagnetOn.current();
  }, []);
  const [assetHint, setAssetHint] = React.useState<AssetHint | null>(null);
  /* over the lanes the dragged thing is the clip it will be, drawn where it lands: its picture is not shown meanwhile */
  React.useEffect(() => { hideDragPicture(Boolean(assetHint)); }, [assetHint]);
  /* a fade dragged over the timeline: the cut it would go on, shown by the snap guide */
  const [applyCutMs, setApplyCutMs] = React.useState<number | null>(null);
  const [dropBusy, setDropBusy] = React.useState(false);
  /* what went wrong (a drop, an edit), or what an edit could not do: said in the toolbar until dismissed */
  const [dropError, setDropError] = React.useState<string | null>(null);
  /* what an edit that was made could not do all of (a ripple that left a gap): said beside it, as a warning */
  const [notice, setNotice] = React.useState<string | null>(null);
  /* the tracks as an edit sees them (lib/timeline-edit): every gesture plans on it */
  const model = React.useMemo(() => editModelOf(tracks, links), [tracks, links]);
  const modelRef = React.useRef(model);
  modelRef.current = model;
  /** The main track's film.html index: the magnet and linkage act there. */
  const mainDoc = React.useMemo(() => mainTrackOf(model), [model]);
  /** Block ids → the same clips with every clip linked to them, unless `alone` (⌥). */
  const withLinked = React.useCallback((ids: readonly string[], alone = false): string[] => {
    if (alone) return [...ids];
    const blocks = tracks.flatMap((tr) => tr.blocks);
    const clipIds = blocks.filter((b) => ids.includes(b.id) && b.clipId).map((b) => b.clipId!);
    if (!clipIds.length) return [...ids];
    const linked = new Set(linkedIds(modelRef.current, clipIds));
    return [...new Set([...ids, ...blocks.filter((b) => b.clipId && linked.has(b.clipId)).map((b) => b.id)])];
  }, [tracks]);
  /** Select a clip, with the clips linked to it (⌥: it alone). */
  const selectOne = React.useCallback((id: string | null, alone = false) => {
    setSelected(id ? withLinked([id], alone) : []);
  }, [setSelected, withLinked]);
  /**
   * Clicking a clip that is part of a multi-selection: on release without movement, the selection becomes that clip
   * (and its linked clips; ⌥ it alone). Not on press — then it is not yet known whether this is "select it" or "drag
   * the group", and collapsing would leave the group undraggable. Same threshold as dragging.
   */
  const collapseIfClick = React.useCallback((e: React.PointerEvent, id: string, alone = false) => {
    const fromX = e.clientX;
    const fromY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (Math.abs(ev.clientX - fromX) >= DRAG_THRESHOLD_PX
        || Math.abs(ev.clientY - fromY) >= DRAG_THRESHOLD_PX) moved = true;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) selectOne(id, alone);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [selectOne]);
  /* scrubbing: the knob is filled while held, hollow at rest */
  const [scrubbing, setScrubbing] = React.useState(false);
  /**
   * The line's own time while scrubbing (null = follow `timeMs`). The line follows every frame from this local state
   * (only the timeline re-renders); the editor and the picture are told every SCRUB_TELL_MS.
   */
  const [scrubMs, setScrubMs] = React.useState<number | null>(null);
  /* a scrub moves the playhead itself each frame (see PlayheadTrack `moveRef`); scrubMs follows a few times a second */
  const playheadMove = React.useRef<((x: number) => void) | null>(null);
  /** When the time was last told upward (see SCRUB_TELL_MS). */
  const lastTold = React.useRef(0);
  /* One tool state for the whole timeline: the authorization table (lib/timeline/tools) says what each press does. */
  const [selectedMode, setMode] = React.useState<TimelineTool>('select');
  const captionRow = tracks.find((track) => track.captions)?.captions;
  const canText = Boolean(captionRow && onAddCaption);
  const tools = React.useMemo(
    () => availableTools({
      split: Boolean(onSplit), brush: Boolean(onBrushPlace),
      pen: Boolean(onKeyframeEdit && keyframeClipOf), text: canText,
    }),
    [onSplit, onBrushPlace, onKeyframeEdit, keyframeClipOf, canText],
  );
  /* a capability can disappear (a clip is deselected, a caption track is removed): never leave a tool that cannot act */
  const mode: TimelineTool = tools.includes(selectedMode) ? selectedMode : 'select';
  const [brushAsset, setBrushAsset] = React.useState<ResourceDragItem | null>(null);
  const [brushGhosts, setBrushGhosts] = React.useState<readonly { startMs: number; endMs: number; laneIndex: number }[] | null>(null);
  const brushCancelRef = React.useRef<(() => void) | null>(null);
  const brushRightClickRef = React.useRef<{ lane: number; at: number } | null>(null);
  React.useEffect(() => () => brushCancelRef.current?.(), []);
  React.useEffect(() => {
    if (mode === 'brush') return;
    brushCancelRef.current?.();
    setBrushGhosts(null);
    brushRightClickRef.current = null;
  }, [mode]);

  /* measured before the first paint: until the view has a size every clip is drawn (lib/timeline-view rowsNear) */
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setView((cur) => (cur.width === el.clientWidth && cur.height === el.clientHeight
        ? cur
        : { ...cur, width: el.clientWidth, height: el.clientHeight }));
      followRows(el.scrollTop, el.clientHeight);
    });
    ro.observe(el);
    scrollTopRef.current = el.scrollTop;
    setView({ left: el.scrollLeft, width: el.clientWidth, height: el.clientHeight });
    followRows(el.scrollTop, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  /* with length 0 there may still be empty tracks (`clips: []`): they are drawn so assets can be dropped on them;
     playback and scrubbing still need a length */
  const hasLanes = tracks.length > 0;
  const playable = totalMs > 0 && hasLanes;
  const laneW = Math.max(0, view.width);
  /*
   * When the film's length changes (dragged past the end, undo, a new evaluation) the time in view stays; only the
   * zoom factor is adjusted. Otherwise 100% = the whole film, and a longer film would squeeze every clip mid-drag.
   * The first clip arriving on an empty timeline keeps its scale too, so it stays where it was let go, when it fits
   * the empty view; a longer one is shown at the zoom as it was (as a share of the film). Worked out during render
   * and written back (the slider follows); not before the width is known.
   */
  const clipEndMs = tracks.reduce((ms, tr) => {
    for (const b of tr.blocks) if (b.endMs > ms) ms = b.endMs;
    return ms;
  }, 0);
  /* what the timeline lays out: every clip, those of a hidden track too (the film's own length leaves them out, and
     hiding a track would rescale the timeline) */
  const spanMs = Math.max(totalMs, clipEndMs);
  const prevTotalMs = React.useRef(spanMs);
  let viewZoom = zoom;
  if (prevTotalMs.current !== spanMs) {
    if (laneW > 0) {
      const prev = prevTotalMs.current;
      prevTotalMs.current = spanMs;
      if (spanMs > 0 && (prev >= VIEW_SPAN_MIN_MS || (prev <= 0 && spanMs <= VIEW_SPAN_EMPTY_MS))) {
        const keep = zoomedPxPerMs(prev, laneW, zoom);
        viewZoom = zoomForPxPerMs(spanMs, laneW, keep);
        if (Math.abs(viewZoom - zoom) > 1e-9) setZoom(viewZoom);
      }
    }
  }
  const pxPerMs = zoomedPxPerMs(spanMs, laneW, viewZoom);
  const canvasMs = canvasTimeMs(spanMs, laneW, pxPerMs);

  /* tell what is in view (thumbnails only shoot what can be seen), at most every 150 ms so scrolling does not keep
     cancelling the shooting */
  React.useEffect(() => {
    if (!onViewChange || !(pxPerMs > 0)) return;
    const timer = setTimeout(() => {
      onViewChange({
        fromMs: view.left / pxPerMs,
        toMs: (view.left + view.width) / pxPerMs,
        pxPerMs,
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [onViewChange, view.left, view.width, pxPerMs]);

  /* ── the audio clip's click (SPEC §1) ──
     A single click on an audio clip picks it; the floating toolbar it used to raise is gone — the clip disc
     (⇧-click) carries those actions as sectors now. A second click inside the double-click window opens the
     SeedAudio panel instead. The window and the decision live here, in one place, and they are read from the
     pointer's own down and up: a drag of more than the threshold is neither a click nor a double-click. */
  /** The click before this one, for the double-click window (SPEC §1). */
  const audioClick = React.useRef<{ id: string; at: number } | null>(null);
  /**
   * A press on an audio clip: the click it may become decides whether the SeedAudio panel opens. The pointer's
   * own movement is watched here, so a drag is neither a click nor a double-click.
   */
  const watchAudioClick = React.useCallback((e: React.PointerEvent, block: TimelineBlock) => {
    const fromX = e.clientX;
    const fromY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (Math.abs(ev.clientX - fromX) >= DRAG_THRESHOLD_PX
        || Math.abs(ev.clientY - fromY) >= DRAG_THRESHOLD_PX) moved = true;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      /* a drag is not a click: nothing is opened, nothing is closed */
      if (moved) return;
      const now = Date.now();
      const last = audioClick.current;
      if (last && last.id === block.id && now - last.at <= AUDIO_DOUBLE_CLICK_MS) {
        /* the second click of a double-click: open the one workbench, prefilled from the clip's own record */
        audioClick.current = null;
        const meta = parseAudioMeta(block.attrs);
        if (onSeedAudioClip) onSeedAudioClip(meta?.origin ?? null, block.clipId ?? block.id);
        else onSeedAudio?.();
        /* the workbench and the toolbar's layers are never both up (SPEC §0) */
        useAudioNodeToolbar.getState().setVisible(false);
        return;
      }
      audioClick.current = { id: block.id, at: now };
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [onSeedAudio, onSeedAudioClip]);
  /** The audio node's floating layers go away (the generate panel itself now lives in the library drawer). */
  const closeAudioNode = React.useCallback(() => {
    useAudioNodeToolbar.getState().setVisible(false);
  }, []);
  /** The picked clips whose disc carries the audio-node's layers: audio clips, and video clips too (a video's disc
      draws the same six sectors, so its layers hang off the same anchor and facts). */
  const audioPicked = React.useMemo(() => {
    const wanted = new Set(selected);
    const out: { block: TimelineBlock; track: TimelineTrack }[] = [];
    for (const track of tracks) {
      for (const block of track.blocks) {
        /* audio kinds are the toolbar's own clips; a video rides along because its disc carries the same sectors */
        if (wanted.has(block.id) && (isAudioKind(block.kind) || block.kind === 'video')) out.push({ block, track });
      }
    }
    return out;
  }, [tracks, selected]);
  // Inserting a caption track changes row-based block IDs, not the selected film clip.
  const audioIds = React.useMemo(() => audioPicked.map(({block}) =>
    JSON.stringify([analysisSource?.projectId, block.clipId ?? block.id])), [audioPicked, analysisSource?.projectId]);
  /* the picked audio and video clips are who the disc's audio sectors and the toolbar's layers act on: a picture
     page (MG), a caption cue, or an empty selection takes the layers away. The bar itself is never raised any
     more — the selection only keeps the clip measured and the popover's context */
  React.useLayoutEffect(() => {
    const toolbar = useAudioNodeToolbar.getState();
    // select resets layers only when the clip IDs actually change.
    toolbar.select(audioIds);
    if (toolbar.visible) toolbar.setVisible(false);
  }, [audioIds]);
  /** The clip the toolbar's layers float over: the first picked audio or video clip. */
  const audioAnchor = audioPicked[0] ?? null;
  /** Where the toolbar finds the clip in the document (the way the clip disc finds it). */
  const audioLookup = React.useMemo<AnchorLookup | null>(() => {
    if (!audioAnchor) return null;
    const id = audioAnchor.block.id;
    const ids = audioPicked.map((one) => one.block.id);
    const elementOf = (blockId: string): HTMLElement | null => {
      const host = scrollRef.current;
      if (!host) return null;
      const escaped = typeof CSS === 'undefined' ? blockId.replace(/"/g, '\\"') : CSS.escape(blockId);
      const el = host.querySelector(`[data-block-id="${escaped}"]`);
      return el instanceof HTMLElement ? el : null;
    };
    return {
      clip: () => elementOf(id),
      /* several picked clips: the box around them all (SPEC §5), so the toolbar sits over the selection */
      box: () => {
        if (ids.length < 2) return null;
        let top = Infinity;
        let left = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        for (const one of ids) {
          const rect = elementOf(one)?.getBoundingClientRect();
          if (!rect) continue;
          top = Math.min(top, rect.top);
          left = Math.min(left, rect.left);
          right = Math.max(right, rect.right);
          bottom = Math.max(bottom, rect.bottom);
        }
        if (!Number.isFinite(top)) return null;
        return new DOMRect(left, top, right - left, bottom - top);
      },
      scroller: () => scrollRef.current,
    };
  }, [audioAnchor, audioPicked]);
  /** The clip's own facts, for the popovers. */
  const audioFacts = React.useMemo<AudioClipFacts | null>(() => {
    const block = audioAnchor?.block;
    if (!block) return null;
    return {
      id: block.clipId ?? block.id,
      seconds: Math.max(0, (block.endMs - block.startMs) / 1000),
      speed: block.speed ?? 1,
      startSec: block.startMs / 1000,
      endSec: block.endMs / 1000,
    };
  }, [audioAnchor]);
  /** The clips to the right of it on the same track (变速's conflict count). */
  const audioNeighbours = React.useMemo(() => {
    if (!audioAnchor) return [];
    const block = audioAnchor.block;
    return audioAnchor.track.blocks
      .filter((one) => one.id !== block.id && one.startMs >= block.endMs)
      .map((one) => ({ startSec: one.startMs / 1000, endSec: one.endMs / 1000 }));
  }, [audioAnchor]);
  /** What can be done right now (SPEC §5). */
  const audioContext = React.useMemo<ToolbarContext>(() => ({
    count: audioPicked.length,
    locked: audioPicked.some((one) => one.track.locked === true),
    missing: Boolean(audioAnchor && !audioAnchor.block.src),
    cachedWave: false,
  }), [audioPicked, audioAnchor]);
  /** The view the toolbar is measured against: it moves when the view does (as the clip disc's does). */
  const audioAnchorKey = `${view.left}:${view.width}:${pxPerMs}:${audioAnchor?.block.id ?? ''}`;
  /*
   * Rows are centered vertically: a few rows pinned to the top of a tall pane leave a meaningless empty half. Heights
   * are computed from constants, not measured (measuring costs a render, right when the rows appear).
   */
  const tracksH = hasLanes
    ? tracks.reduce((h, tr) => h + rowH(tr) + GAP, 0)
    : 0;
  /* clear of the markers' row floating over the top even when the rows overflow (whether or not there are markers, so
     one added never moves them), counted in padTop so every hit test uses the same number */
  const padTop = Math.max(MARKER_ROW_H + 2, Math.floor((view.height - tracksH) / 2));
  padTopRef.current = padTop;
  const viewHeightRef = React.useRef(view.height);
  viewHeightRef.current = view.height;
  /* the heads and the rows' backgrounds, moved with the vertical scroll (see onScroll) */
  const rowsShift = `translate3d(0,${padTop - scrollTopRef.current}px,0)`;
  /*
   * The rows whose clips (and heads) are drawn: those near the view. Every clip drawn is laid out, layerized and
   * hit-tested again on each zoom step and scroll; a film's dozens of sound rows mostly lie below the view.
   */
  const rowHeights = React.useMemo(() => tracks.map(rowH), [tracks]);
  const { first: nearFirst, last: nearLast } = rowsNear(rowHeights, { gap: GAP, padTop, band, viewH: view.height });

  /* in the project's frames: at 25 fps a tick every 5 frames, not every 6 as at 30 */
  const steps = React.useMemo(() => rulerSteps(pxPerMs, fps), [pxPerMs, fps]);

  /* ── Zoom around a point ──
     Without a fixed point, zooming jumps elsewhere: the scroll stays, the time under it changes. The point: the
     pointer (wheel zoom), else the playhead if in view, else the middle of the view.
     A wheel or pinch gesture lays nothing out while it goes on: what is drawn in time (the clips, the ruler, the
     subtitle and marker rows, the playhead, the range; each marked data-zoom-layer) is scaled by transforms the
     compositor applies (lib/timeline-view), and laid out at the new density once it stops or has gone ZOOM_RELAYOUT
     far. Laid out on each step, a film of hundreds of clips spent most of every frame on it. */
  /** The gesture under way, against what is laid out at `px` (null: none). */
  const previewRef = React.useRef<(ZoomPreview & { px: number }) | null>(null);
  /** A gesture is drawn by transforms: the ruler draws on past the canvas. */
  const [zooming, setZooming] = React.useState(false);
  const zoomingRef = React.useRef(false);
  /** The scroll a zoom just laid out goes to, before paint (see the layout effect below). */
  const zoomScrollRef = React.useRef<number | null>(null);
  /** Waits for the gesture to stop (0: none). */
  const settleTimer = React.useRef(0);
  /** The density laid out (what the page has drawn), and the scroll taken in (read here instead of the page's, which
      would lay the page out again when a render has just changed it). */
  const laidPxRef = React.useRef(pxPerMs);
  const scrollLeftRef = React.useRef(0);
  /**
   * Clip labels kept at the view's left edge, so a clip wider than the view still says what it is. Only the labels of
   * clips that edge runs through are moved, each by its own transform: a scroll restyles a handful of labels, where a
   * CSS variable on the scroller had every clip's style worked out again on each step.
   */
  const pinnedRef = React.useRef(new Set<HTMLElement>());
  const pinLabels = React.useCallback((scrollLeft: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const next = new Set<HTMLElement>();
    for (const label of el.querySelectorAll<HTMLElement>('[data-pin]')) {
      const shift = Math.max(0, Math.min(scrollLeft - Number(label.dataset.pin), Number(label.dataset.pinMax)));
      if (!(shift > 0)) continue;
      label.style.transform = `translateX(${shift}px)`;
      next.add(label);
    }
    for (const label of pinnedRef.current) if (!next.has(label)) label.style.transform = '';
    pinnedRef.current = next;
  }, []);
  /** The canvas's width at a density (set once the canvas is worked out, below): the view never goes past its end. */
  const canvasPxAtRef = React.useRef<(px: number) => number>(() => 0);
  /** Something is in hand (a clip, the playhead, a marquee…): it is placed from the layout (set below). */
  const inHandRef = React.useRef(false);
  /** What each zoom layer was last drawn with, so an unchanged one is not written again. */
  const drawnLayers = React.useRef(new WeakMap<HTMLElement, string>());

  /** Draws each zoom layer as the gesture has it, or as laid out once there is none. */
  const drawZoom = React.useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const scroll = scrollLeftRef.current;
    const p = previewRef.current ?? zoomPreviewAt(scroll);
    for (const layer of root.querySelectorAll<HTMLElement>('[data-zoom-layer]')) {
      const kind = layer.dataset.zoomLayer === 'view' ? 'view' : 'content';
      const t = zoomLayerTransform(p, scroll, kind, Number(layer.dataset.zoomBleed) || 0);
      if ((drawnLayers.current.get(layer) ?? '') === t) continue;
      drawnLayers.current.set(layer, t);
      layer.style.transform = t;
      layer.style.transformOrigin = t ? '0 0' : '';
    }
    /* what keeps its width in a scaled layer (the playhead's knob, the range's label) */
    for (const keep of root.querySelectorAll<HTMLElement>('[data-zoom-keep]')) {
      keep.style.scale = previewRef.current && p.scale !== 1 ? `${1 / p.scale} 1` : '';
    }
  }, []);

  const endZoom = React.useCallback(() => {
    previewRef.current = null;
    window.clearTimeout(settleTimer.current);
    settleTimer.current = 0;
    drawZoom();
    if (zoomingRef.current) { zoomingRef.current = false; setZooming(false); }
  }, [drawZoom]);

  /** Lays out at a density with the view's left edge at `scroll`, before the next paint. */
  const layOut = (px: number, scroll: number) => {
    const next = zoomForPxPerMs(spanMs, laneW, px);
    zoomScrollRef.current = scroll;
    setZoom(next);
    setView((cur) => (cur.left === scroll ? cur : { ...cur, left: scroll }));
  };

  /** The furthest the view can scroll at a density. */
  const maxScrollAt = (px: number) => Math.max(0, canvasPxAtRef.current(px) - laneW);

  /** One step of a wheel or pinch gesture: `factor` around the pointer, drawn by transforms. */
  const zoomStep = (factor: number, clientX: number) => {
    const el = scrollRef.current;
    const px = laidPxRef.current;
    if (!el || !(px > 0) || !(spanMs > 0)) return;
    const at = Math.min(laneW, Math.max(0, clientX - el.getBoundingClientRect().left));
    const now = previewRef.current ?? { ...zoomPreviewAt(scrollLeftRef.current), px };
    /* with something in hand each step is laid out, as what is in hand is placed from the layout */
    if (inHandRef.current) {
      zoomTo(zoomForPxPerMs(spanMs, laneW, now.px * now.scale * factor), { at });
      return;
    }
    const next = zoomPreviewStep(now, factor, at, {
      minScale: zoomedPxPerMs(spanMs, laneW, zoomMinOf(spanMs)) / px,
      maxScale: zoomedPxPerMs(spanMs, laneW, zoomMaxOf(spanMs)) / px,
      maxScrollAt: (scale) => maxScrollAt(px * scale),
    });
    previewRef.current = { ...next, px };
    if (!zoomingRef.current) { zoomingRef.current = true; setZooming(true); }
    drawZoom();
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => zoomFns.current.settleZoom(), ZOOM_SETTLE_MS);
    /* scaled much further, the stretched clips blur and the far side runs out of what is drawn: lay out now */
    if (next.scale > ZOOM_RELAYOUT || next.scale < 1 / ZOOM_RELAYOUT) layOut(px * next.scale, -next.offset);
  };

  /** The gesture stopped: laid out where it is. */
  const settleZoom = () => {
    settleTimer.current = 0;
    const p = previewRef.current;
    if (!p) return;
    if (zoomPreviewIsRest(p, scrollLeftRef.current)) { endZoom(); return; }
    layOut(p.px * p.scale, -p.offset);
  };

  /** Zoom to `next`, keeping view x `at` in place (by default the playhead if in view, else the middle); `scroll`:
      where the view's left edge goes instead. From what is drawn: a gesture under way counts. */
  const zoomTo = (next: number, place: { at?: number; scroll?: number } = {}) => {
    const el = scrollRef.current;
    const px0 = laidPxRef.current;
    if (!el || !(px0 > 0)) return;
    const p = previewRef.current ?? { ...zoomPreviewAt(scrollLeftRef.current), px: px0 };
    const drawnPx = p.px * p.scale;
    const drawnLeft = -p.offset;
    const px = zoomedPxPerMs(spanMs, laneW, Math.min(zoomMaxOf(spanMs), Math.max(zoomMinOf(spanMs), next)));
    const playX = timeMsRef.current * drawnPx - drawnLeft;
    const at = place.at ?? (playX >= 0 && playX <= laneW ? playX : laneW / 2);
    const scroll = Math.min(maxScrollAt(px), Math.max(0, place.scroll ?? ((drawnLeft + at) / drawnPx) * px - at));
    window.clearTimeout(settleTimer.current);
    settleTimer.current = 0;
    /* nothing to lay out: what is laid out is it (a gesture drawn on top of it ends) */
    if (Math.abs(px - p.px) < 1e-12 && Math.abs(scroll - scrollLeftRef.current) < 0.5) { endZoom(); return; }
    /* the gesture (if any) ends where this zoom lays out: at rest once it is, see the layout effect */
    previewRef.current = { offset: -scroll, scale: px / p.px, px: p.px };
    layOut(px, scroll);
  };
  /** Zoom by a factor of what is drawn now. */
  const zoomBy = (factor: number) => {
    const p = previewRef.current;
    const drawnPx = p ? p.px * p.scale : laidPxRef.current;
    zoomTo(zoomForPxPerMs(spanMs, laneW, drawnPx * factor));
  };
  const zoomFns = React.useRef({ zoomStep, settleZoom, zoomTo, zoomBy });
  zoomFns.current = { zoomStep, settleZoom, zoomTo, zoomBy };
  /* stable for the key handlers and buttons; they act on what is current */
  const zoomToStable = React.useCallback((next: number, place?: { at?: number; scroll?: number }) => zoomFns.current.zoomTo(next, place), []);
  const zoomByStable = React.useCallback((factor: number) => zoomFns.current.zoomBy(factor), []);

  /* after every render: a zoom laid out goes to its scroll before paint, and a gesture is redrawn against what is laid
     out now (or ends, once it has stopped and the layout shows it) */
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const want = zoomScrollRef.current;
    if (want != null) {
      zoomScrollRef.current = null;
      el.scrollLeft = want;
      const left = el.scrollLeft;
      /* taken in here: its scroll event moves nothing (see onScroll); where the browser rounded it, the view moved by
         that much, as with any scroll */
      scrollLeftRef.current = left;
      const before = previewRef.current;
      if (before && left !== want) previewRef.current = { ...before, offset: before.offset - (left - want) };
      if (rulerRef.current) rulerRef.current.scrollLeft = left;
      if (left !== view.left) setView((cur) => ({ ...cur, left }));
    }
    /* clips moved, or were drawn again: their labels pinned where the view is now */
    pinLabels(scrollLeftRef.current);
    const p = previewRef.current;
    if (p && p.px !== pxPerMs && pxPerMs > 0) previewRef.current = { ...rebaseZoomPreview(p, p.px, pxPerMs), px: pxPerMs };
    laidPxRef.current = pxPerMs;
    const now = previewRef.current;
    if (!now) return;
    if (!settleTimer.current && zoomPreviewIsRest(now, scrollLeftRef.current)) endZoom();
    else drawZoom();
  });

  /* a press lays a gesture out first: what the press does is worked out from the layout (times, rows, edges) */
  React.useEffect(() => {
    const onDown = () => {
      if (previewRef.current) flushSync(() => zoomFns.current.settleZoom());
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  /* ruler and heads follow at once, and the view is written back at once (a frame late shows a gap at the top); React
     hears of a scroll only when what it draws changes: the rows drawn (vertical) or the view's left edge */
  const onScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft;
    const top = el.scrollTop;
    if (top !== scrollTopRef.current) {
      scrollTopRef.current = top;
      /* a transform, not a scroll of their own (that one repainted the heads on each step); from here only where the
         scroll's own timeline does not move them (see below) */
      if (!rowsOnTimelineRef.current) {
        const shift = `translate3d(0,${padTopRef.current - top}px,0)`;
        if (skinsShiftRef.current) skinsShiftRef.current.style.transform = shift;
        if (headShiftRef.current) headShiftRef.current.style.transform = shift;
      }
      followRows(top, viewHeightRef.current);
    }
    if (left === scrollLeftRef.current) return;
    /* during a zoom gesture the view moves on with the scroll, its layers redrawn for it */
    const p = previewRef.current;
    if (p) previewRef.current = { ...p, offset: p.offset - (left - scrollLeftRef.current) };
    scrollLeftRef.current = left;
    if (rulerRef.current) rulerRef.current.scrollLeft = left;
    pinLabels(left);
    if (p) drawZoom();
    setView((cur) => (cur.left === left ? cur : { ...cur, left }));
  }, [drawZoom, pinLabels]);

  /*
   * Where the browser has scroll timelines, the heads and the rows' backgrounds follow the vertical scroll on the
   * compositor: an animation on the track area's scroll, so they keep step with the rows however busy the page is.
   * Moved from onScroll instead, each step of a scroll layerized the page again.
   */
  const rowsOnTimelineRef = React.useRef(false);
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const ScrollTimeline = (globalThis as { ScrollTimeline?: new (o: { source: Element; axis: 'block' }) => AnimationTimeline }).ScrollTimeline;
    if (!el || !ScrollTimeline) return undefined;
    const max = el.scrollHeight - el.clientHeight;
    if (!(max > 0)) return undefined;
    const timeline = new ScrollTimeline({ source: el, axis: 'block' });
    const frames = [{ transform: `translate3d(0,${padTop}px,0)` }, { transform: `translate3d(0,${padTop - max}px,0)` }];
    const moving = [skinsShiftRef.current, headShiftRef.current].flatMap((layer) => (layer ? [layer.animate(frames, { timeline, fill: 'both' })] : []));
    rowsOnTimelineRef.current = true;
    return () => {
      rowsOnTimelineRef.current = false;
      for (const a of moving) a.cancel();
    };
  }, [padTop, tracksH, view.height, hasLanes]);

  const panViewTo = React.useCallback((fromMs: number) => {
    const el = scrollRef.current;
    if (!el || !(pxPerMs > 0)) return;
    el.scrollLeft = Math.max(0, fromMs * pxPerMs);
  }, [pxPerMs]);

  /* A recalled span outside the view is brought into sight at the current zoom, without seeking. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!flashRange || !el || !(pxPerMs > 0)) return;
    const from = flashRange.startMs * pxPerMs;
    const to = flashRange.endMs * pxPerMs;
    if (to < el.scrollLeft || from > el.scrollLeft + el.clientWidth) {
      panViewTo(flashRange.startMs - el.clientWidth / pxPerMs * 0.1);
    }
  }, [flashRange, pxPerMs, panViewTo]);

  /* Ctrl/⌘ + wheel (and pinch) zooms around the pointer; a bare vertical wheel scrolls the timeline up and down
     (the track area's own overflow-y). A native non-passive listener: React's onWheel is passive and cannot stop the
     browser's page zoom or its scrolling. Horizontal swipes and Shift+wheel scroll here instead: the track area hides
     its horizontal scrollbar. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    /* one step per frame: a pinch sends a hundred wheel events a second */
    let factor = 1;
    let anchorX = 0;
    let raf = 0;
    const flush = () => {
      raf = 0;
      const f = factor;
      factor = 1;
      if (f !== 1) zoomFns.current.zoomStep(f, anchorX);
    };
    /* Firefox reports lines (deltaMode 1) or pages (2) */
    const pixels = (e: WheelEvent, d: number) => (e.deltaMode === 1 ? d * 16 : e.deltaMode === 2 ? d * 400 : d);
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        factor *= Math.exp(-pixels(e, e.deltaY) / 180);
        anchorX = e.clientX;
        if (!raf) raf = requestAnimationFrame(flush);
        return;
      }
      const dx = pixels(e, e.deltaX || (e.shiftKey ? e.deltaY : 0));
      if (dx) {
        el.scrollLeft += dx;
        if (e.shiftKey) e.preventDefault();
        return;
      }
      /* 其余（普通垂直滚轮）交给浏览器：上下滚动时间轴，不再缩放 */
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  React.useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  /**
   * The row under the pointer. Outside the rows it says so (-1 above, tracks.length below) instead of clamping to the
   * nearest row: a marquee in the empty space around centered rows must not select the edge row. marqueeHits takes
   * these safely, and dragging a clip above / below all rows opens a new track there.
   */
  const laneHitAtY = React.useCallback((clientY: number): { lane: number; band: DropBand } => {
    const el = scrollRef.current;
    if (!el) return { lane: -1, band: 'above' };
    let y = clientY - el.getBoundingClientRect().top + el.scrollTop - padTop;
    if (y < 0) return { lane: -1, band: 'above' };
    for (let i = 0; i < tracks.length; i += 1) {
      const h = rowH(tracks[i]!);
      y -= GAP;
      if (y < 0) return { lane: i, band: 'above' };
      if (y < h) {
        /* a narrow band at the top and bottom means "new track"; the rest is "onto this row" (see LANE_EDGE_PX) */
        const edge = Math.min(LANE_EDGE_PX, Math.floor(h / 6));
        if (y < edge) return { lane: i, band: 'above' };
        if (y >= h - edge) return { lane: i, band: 'below' };
        return { lane: i, band: 'body' };
      }
      y -= h;
    }
    return { lane: tracks.length, band: 'below' };
  }, [tracks, padTop]);
  const laneAtY = React.useCallback((clientY: number): number => laneHitAtY(clientY).lane, [laneHitAtY]);

  /* dragging clips; every clip flat for snapping, across rows (putting a sound on a picture cut is the common case) */
  const allBlocks = React.useMemo(() => tracks.flatMap((tr) => tr.blocks), [tracks]);
  /* the same clips by what a gesture names them by: a click's data-block-id and a plan's clip id. Built once per film,
     not searched for each pointer move (a long film is thousands of blocks). */
  const blockById = React.useMemo(() => new Map(allBlocks.map((b) => [b.id, b])), [allBlocks]);
  const blockByClipId = React.useMemo(() => {
    const found = new Map<string, (typeof allBlocks)[number]>();
    for (const b of allBlocks) if (b.clipId && !found.has(b.clipId)) found.set(b.clipId, b);
    return found;
  }, [allBlocks]);
  /* the rows as they are now, for what must look at them after an edit (the copies a drag put down) */
  const tracksNowRef = React.useRef(tracks);
  tracksNowRef.current = tracks;
  const markerRowH = markerLane?.shown ? MARKER_ROW_H : 0;
  /* a marker hovered or dragged: its line through the whole timeline */
  const [markerGuide, setMarkerGuide] = React.useState<MarkerGuide | null>(null);
  React.useEffect(() => { if (!markerRowH) setMarkerGuide(null); }, [markerRowH]);
  /* a marker dragged snaps as a clip does (to clip edges and the playhead), while snapping is on */
  const snapMarker = React.useCallback((ms: number) => {
    if (!snap) return ms;
    return snapMs(ms, snapTargetsFor(allBlocks, null, timeMsRef.current), pxPerMs).ms;
  }, [snap, allBlocks, pxPerMs]);
  /**
   * The copies a copy gesture put down, picked once the film that has them is drawn: they are clips of their own (new
   * ids in film.html), found by where the plan put them and by not being among the clips there before it.
   */
  const pickCopies = React.useCallback((
    spans: readonly { startMs: number; endMs: number }[],
    before: ReadonlySet<string>,
  ) => {
    let left = 60;
    const find = () => {
      const fresh = tracksNowRef.current
        .flatMap((tr) => tr.blocks)
        .filter((b) => b.clipId && !before.has(b.clipId)
          && spans.some((s) => Math.abs(b.startMs - s.startMs) < 2 && Math.abs(b.endMs - s.endMs) < 2));
      if (fresh.length) { setSelected(fresh.map((b) => b.id)); return; }
      if (--left > 0) requestAnimationFrame(find);
    };
    requestAnimationFrame(find);
  }, [setSelected]);

  const drag = useBlockDrag({
    allBlocks,
    lanes: tracks,
    model,
    playheadMs: timeMs,
    ...(snapPointsMs ? { snapPointsMs } : {}),
    pxPerMs,
    prefs,
    scrollEl: scrollRef,
    laneHitAtY,
    selectedIds: selected,
    onCommit: onEditOps,
    onDropOut: onReferBlocks,
    onCopied: pickCopies,
    onSwapNotice: (kind) => toast.show(t(kind === 'multi' ? 'timeline.swapNeedsSingle' : 'timeline.swapUnpaired')),
  });
  /**
   * Live Trim's right edge: the hand's distance is the new target length, and letting go asks the AI music editor to
   * plan afresh. Nothing is written by the drag itself: `musicEdit` and `time` stay consistent until the plan lands.
   */
  const startLiveTrim = React.useCallback((e: React.PointerEvent, block: TimelineBlock) => {
    if (!onLiveTrim) return;
    e.preventDefault();
    e.stopPropagation();
    const host = (e.currentTarget as HTMLElement).closest('[data-block-id]') as HTMLElement | null;
    const label = host?.querySelector<HTMLElement>('[data-live-trim-label]') ?? null;
    const startX = e.clientX;
    const startMs = block.endMs - block.startMs;
    let targetMs = startMs;
    const show = (ms: number): void => {
      if (!label) return;
      label.style.display = 'block';
      label.textContent = `${(ms / 1000).toFixed(1)} s`;
      label.style.left = `${Math.max(0, Math.min((host?.clientWidth ?? 0) - 44, (host?.clientWidth ?? 0) - 48))}px`;
    };
    show(targetMs);
    const move = (ev: PointerEvent): void => {
      const raw = startMs + (ev.clientX - startX) / Math.max(pxPerMs, 0.00001);
      targetMs = Math.min(3_600_000, Math.max(200, Math.round(raw / 100) * 100));
      show(targetMs);
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (label) label.style.display = 'none';
      if (Math.abs(targetMs - startMs) >= 100) onLiveTrim(block, targetMs);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }, [onLiveTrim, pxPerMs]);

  /* a dragged right edge grows the canvas at once, and within one drag it only grows (no ruler pumping) */
  /* clips an edit pushes on count too, or a pushed clip would run off the end of the canvas */
  const ghostReach = (ghosts: ReadonlyMap<string, { endMs: number } | null> | undefined) => {
    let ms = 0;
    for (const g of ghosts?.values() ?? []) if (g && g.endMs > ms) ms = g.endMs;
    return ms;
  };
  const reach = Math.max(dragReachMs(drag.preview), assetHint?.endMs ?? 0, ghostReach(drag.preview?.ghosts), ghostReach(assetHint?.ghosts));
  if (drag.preview || assetHint) dragExtentRef.current = Math.max(dragExtentRef.current, reach);
  else dragExtentRef.current = 0;
  const viewMs = pxPerMs > 0 && view.width > 0 ? view.width / pxPerMs : 0;
  const tailMs = (drag.preview || assetHint) ? Math.max(viewMs * 0.5, VIEW_SPAN_MIN_MS) : 0;
  const extentMs = liveCanvasMs({
    canvasMs,
    clipEndMs,
    dragReachMs: dragExtentRef.current,
    tailMs,
  });
  /* whole pixels: a fractional width blurs every clip edge on it */
  const trackPx = pxPerMs > 0 ? Math.max(laneW, Math.ceil(extentMs * pxPerMs)) : laneW;
  /* the same at another density: how far a zoom gesture can take the view (see zoomStep) */
  canvasPxAtRef.current = (px: number) => {
    const ms = liveCanvasMs({
      canvasMs: canvasTimeMs(spanMs, laneW, px),
      clipEndMs,
      dragReachMs: dragExtentRef.current,
      tailMs: (drag.preview || assetHint) ? Math.max(laneW / px * 0.5, VIEW_SPAN_MIN_MS) : 0,
    });
    return Math.max(laneW, Math.ceil(ms * px));
  };

  const ticks = React.useMemo(() => {
    if (!hasLanes) return [];
    const { fromMs, toMs } = rulerCoverMs({
      leftPx: view.left,
      widthPx: view.width,
      pxPerMs,
      /* a zoom gesture scales the ruler: zooming out, it shows time past the canvas's end before that is laid out */
      maxMs: zooming && pxPerMs > 0 ? Math.max(extentMs, (view.left + view.width * ZOOM_RELAYOUT) / pxPerMs) : extentMs,
      tickMs: steps.tickMs,
    });
    return rulerMarks(fromMs, toMs, steps);
  }, [hasLanes, view.left, view.width, pxPerMs, extentMs, steps, zooming]);

  const msAtClientX = React.useCallback((clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    /* scroll read now (not view.left): while scrubbing during playback the timeline follows the playhead by itself */
    const ms = timeAtPx(clientX - el.getBoundingClientRect().left + el.scrollLeft, pxPerMs, extentMs);
    /* on a frame: a click and a split land where the arrow keys would, not 11 ms past it */
    return Math.min(extentMs, frameMs(frameAt(ms, fps), fps));
  }, [pxPerMs, extentMs, fps]);

  /**
   * How many pixels the pointer is from the line at `ms`. In pixels, not time: time is clamped twice (to the canvas
   * and to the film), and past the end of the film every point would clamp to "on the playhead".
   */
  const playheadGapPx = React.useCallback((clientX: number, ms: number): number => {
    const el = scrollRef.current;
    if (!el) return Infinity;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft;
    return Math.abs(x - ms * pxPerMs);
  }, [pxPerMs]);

  /** Right after a seek the playhead is under the pointer: show the scrub cursor without waiting for a move. */
  const warmPlayheadAt = React.useCallback((clientX: number, clientY: number, atMs: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const inside = clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    /* compared with where the playhead really settled: a seek past the end clamps to the end */
    const settled = Math.max(0, Math.min(totalMs, atMs));
    const hot = inside && playable && hasLanes
      && playheadGapPx(clientX, settled) <= PLAYHEAD_GRAB_PX;
    el.classList.toggle('tl-playhead-hot', hot);
  }, [playable, hasLanes, playheadGapPx, totalMs]);

  /* A scrub follows the pointer from pointerdown to pointerup even outside the timeline (listeners on window). Each
     frame previews, release commits: hundreds of seeks would make the sound tear. With snapping on, the line snaps to
     clip edges and markers. A click without dragging takes the same path, and pauses. */
  const startScrub = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable) return;
    e.preventDefault();
    const targets = snap ? snapTargetsFor(allBlocks, '', 0, undefined, snapPointsMs).filter((t) => t.kind !== 'playhead') : [];
    const timeAt = (clientX: number): number => {
      const raw = msAtClientX(clientX);
      return targets.length ? snapMs(raw, targets, pxPerMs).ms : raw;
    };
    let at = timeAt(e.clientX);
    setScrubMs(at);
    onScrubPreview(at);
    lastTold.current = performance.now();
    let lastState = lastTold.current;
    setScrubbing(true);
    /* the line where the time is now, the scroll as it is now (an edge may be scrolling it) */
    const moveLine = () => playheadMove.current?.(at * pxPerMs - (scrollRef.current?.scrollLeft ?? 0) + PLAYHEAD_BLEED);
    moveLine();
    /* the scrub cursor holds for the whole drag (an !important class), or clips under the line take it */
    document.body.classList.add('tl-scrubbing');
    /* once per frame: the pointer sends far more moves than the screen draws */
    let raf = 0;
    let atX = e.clientX;
    const flush = (): void => {
      raf = 0;
      at = timeAt(atX);
      /* the line every frame, outside React; what else shows the time here, a few times a second */
      moveLine();
      const now = performance.now();
      if (now - lastState >= SCRUB_STATE_MS) { lastState = now; setScrubMs(at); }
      /* the editor and the picture every SCRUB_TELL_MS */
      if (now - lastTold.current >= SCRUB_TELL_MS) {
        lastTold.current = now;
        onScrubPreview(at);
      }
    };
    /* auto-scroll at the edges, then recompute the time under the pointer */
    const edge = edgeAutoScroll(scrollRef, () => { if (!raf) raf = requestAnimationFrame(flush); });
    const move = (ev: PointerEvent) => {
      atX = ev.clientX;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      edge.stop();
      /* a frame still pending is settled now: the last bit of movement counts */
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
        at = timeAt(atX);
      }
      document.body.classList.remove('tl-scrubbing');
      setScrubbing(false);
      setScrubMs(null);
      onScrubCommit(at);
      warmPlayheadAt(ev.clientX, ev.clientY, at);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [msAtClientX, onScrubCommit, onScrubPreview, playable, warmPlayheadAt, snap, allBlocks, snapPointsMs, pxPerMs]);

  /** The range being pulled on the ruler, before it is the editor's (drawn from here, not re-rendering the editor). */
  const [rangeDraft, setRangeDraft] = React.useState<FilmRange | null>(null);
  /*
   * The ruler marks a range with Shift held: a plain press there still scrubs (the one place the playhead is dragged
   * keeps its meaning), a ⇧-drag pulls a range from where it was pressed, on frames, inside the film. A ⇧-click that
   * does not drag leaves the range as it was.
   */
  const startRange = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable || !onRangeChange) return;
    e.preventDefault();
    const startX = e.clientX;
    const at = (clientX: number) => Math.min(totalMs, msAtClientX(clientX));
    const fromMs = at(e.clientX);
    let dragged = false;
    let atX = e.clientX;
    let raf = 0;
    const flush = (): void => { raf = 0; setRangeDraft(orderedRange(fromMs, at(atX))); };
    const edge = edgeAutoScroll(scrollRef, () => { if (!raf) raf = requestAnimationFrame(flush); });
    const move = (ev: PointerEvent) => {
      atX = ev.clientX;
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setRangeDraft(null);
      if (dragged) onRangeChange(orderedRange(fromMs, at(ev.clientX)));
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [msAtClientX, onRangeChange, playable, totalMs]);

  /**
   * The marquee being drawn. `y` follows the pointer (content coordinates), not row edges: starting in a gap, a box
   * snapped to a row edge would jump. Hits are worked out by row (marqueeHits).
   */
  const [marquee, setMarquee] = React.useState<
  { fromMs: number; toMs: number; fromLane: number; toLane: number; fromY: number; toY: number }
  | null>(null);

  /**
   * Send a plan (lib/timeline-edit) as one edit. A ripple that could not close all of its time (a clip on a track it
   * reaches is in the way) says so: the clips stay in sync, and the person learns why a gap is left. `note`: what
   * else the edit has to say once it is made.
   */
  const runPlan = React.useCallback(async (plan: EditPlan | null, label: string, note?: string): Promise<boolean> => {
    if (!onEditOps || !plan?.ops.length) return false;
    const err = await onEditOps(plan.ops, label);
    if (err) setDropError(err);
    /* not an error: the edit was made, and this says why a gap was left (a warning's look, not an error's) */
    else if (plan.shortMs > 0) setNotice(t('timeline.rippleShort').replace('{s}', (plan.shortMs / 1000).toFixed(2)));
    else if (note) setNotice(note);
    return !err;
  }, [onEditOps, t]);

  /** A gap picked on a track (a click between two clips, or before the first): drawn, and ⌫ closes it. */
  const [gap, setGap] = React.useState<{ track: number; startMs: number; endMs: number } | null>(null);
  /**
   * The targeted track (its row's lane): the one last pressed, its head or its empty space or a clip on it. ⌘B with
   * nothing selected cuts there, and the media pane's "+" puts a file there. Marked on its head.
   */
  const [targetLane, setTargetLane] = React.useState<string | null>(null);
  const targetLaneRef = React.useRef(targetLane);
  targetLaneRef.current = targetLane;
  React.useEffect(() => {
    if (targetLane && !tracks.some((tr) => tr.lane === targetLane)) setTargetLane(null);
  }, [tracks, targetLane]);
  /* the targeted track, told to whoever keeps the source monitor's patches (plan M2-1): one selection, two panels */
  const targetChangeRef = React.useRef(onTargetChange);
  targetChangeRef.current = onTargetChange;
  React.useEffect(() => {
    targetChangeRef.current?.(tracks.find((tr) => tr.lane === targetLane)?.docIndex ?? null);
  }, [targetLane, tracks]);
  /** The track whose name is being typed in its head (film.html index). */
  const headW = HEAD_W + (solo ? HEAD_SOLO_W : 0);
  /* picking clips lets the gap go; so does an edit that fills or moves it */
  React.useEffect(() => { if (selected.length) setGap(null); }, [selected.length]);
  React.useEffect(() => {
    setGap((g) => {
      if (!g) return g;
      const now = gapAt(model, g.track, (g.startMs + g.endMs) / 2);
      return now && Math.abs(now.startMs - g.startMs) < TOUCH_MS && Math.abs(now.endMs - g.endMs) < TOUCH_MS ? g : null;
    });
  }, [model]);
  /* the magnet turned on closes up the main track: its gaps go, in one step */
  onMagnetOn.current = () => {
    void runPlan(planCloseMainGaps(modelRef.current, switchesOf(prefsRef.current)), 'history.stepMainClosed');
  };
  /** Close a gap: what is after it on its track moves back (with linkage, what rides on the main track along). */
  const closeGapOn = React.useCallback((g: { track: number; startMs: number; endMs: number }) => {
    void runPlan(planCloseGap(modelRef.current, g.track, g, switchesOf(prefsRef.current)), 'history.stepGapClosed');
  }, [runPlan]);
  /** Close the gap picked. */
  const closeGap = React.useCallback(() => {
    const g = gap;
    if (!g) return;
    setGap(null);
    closeGapOn(g);
  }, [gap, closeGapOn]);

  /** Clips inside the marquee are framed while it is drawn — "what does this box catch" is the whole question. */
  const framed = React.useMemo(
    () => (marquee ? marqueeHits(tracks, marquee) : null),
    [marquee, tracks],
  );
  /** The clips to frame: the marquee's while drawing, else the selection. */
  const ringed = framed ?? selected;
  /* handlers read the selection from a ref: as a dependency every click would rebuild callbacks and clips */
  const selectedRef = React.useRef(selected);
  selectedRef.current = selected;
  /* whether the last press was on the timeline: ⌘A selects all clips only then */
  const activeRef = React.useRef(false);
  /* Shift+L is a mouse chord: keep it live while the left button is down, and drop it on release or blur. */
  const sfxKeyHeldRef = React.useRef(false);
  React.useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if ((event.code === 'KeyL' || event.key.toLowerCase() === 'l') && event.shiftKey
        && !event.ctrlKey && !event.metaKey && !event.altKey && !isTypingTarget(event.target)
        && !(event.target as Element | null)?.closest?.('[role="dialog"]')) sfxKeyHeldRef.current = true;
    };
    const up = (event: KeyboardEvent): void => {
      if (event.code === 'KeyL' || event.key.toLowerCase() === 'l' || !event.shiftKey) sfxKeyHeldRef.current = false;
    };
    const reset = (): void => { sfxKeyHeldRef.current = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', reset);
    };
  }, []);
  /* the row the pointer is over, or left the timeline from (`inside` false) */
  const pointerRowRef = React.useRef<{ lane: string | null; inside: boolean }>({ lane: null, inside: false });

  /** The pointer's y in the track content (with scroll, without the centering pad). */
  const contentY = React.useCallback((clientY: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    return clientY - el.getBoundingClientRect().top + el.scrollTop;
  }, []);
  /**
   * A press on empty track space: dragging ≥5 px draws a marquee; otherwise it is a click that moves the playhead
   * (on release, so a marquee never throws the playhead to its start). Ctrl boxes an SFX range instead, and a Ctrl
   * click asks for free search; ⇧/⌘ add to the selection.
   */
  const startMarquee = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const fromMs = msAtClientX(e.clientX);
    const fromLane = laneAtY(e.clientY);
    const fromY = contentY(e.clientY);
    const intent = emptySpaceIntent(gestureModsOf(e, MAC), Boolean(onSfxMarquee), sfxKeyHeldRef.current);
    const sfxMode = intent === 'sfx-marquee';
    const boxMode = sfxMode || intent === 'marquee' || intent === 'add-marquee';
    const additive = intent === 'add-marquee';
    const base = additive ? selectedRef.current : [];
    let dragged = false;
    /* measured and set once per frame */
    let pending: PointerEvent | null = null;
    let raf = 0;
    const flush = (): void => {
      raf = 0;
      const ev = pending;
      if (!ev) return;
      pending = null;
      setMarquee({
        fromMs,
        toMs: msAtClientX(ev.clientX),
        fromLane,
        toLane: laneAtY(ev.clientY),
        fromY,
        toY: contentY(ev.clientY),
      });
    };

    let lastEv: PointerEvent | null = null;
    const edge = edgeAutoScroll(scrollRef, () => {
      if (lastEv) pending = lastEv;
      if (!raf) raf = requestAnimationFrame(flush);
    });
    const move = (ev: PointerEvent): void => {
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      if (!boxMode) return;
      pending = ev;
      lastEv = ev;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const up = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setMarquee(null);
      if (dragged && sfxMode) {
        const toMs = msAtClientX(ev.clientX);
        const toLane = laneAtY(ev.clientY);
        const rawStart = Math.min(fromMs, toMs);
        const rawEnd = Math.max(fromMs, toMs);
        const startMs = Math.max(0, Math.min(extentMs, rawStart));
        const endMs = Math.max(0, Math.min(extentMs, rawEnd));
        const dMs = endMs - startMs;
        // the pointer can leave the film: clamp first, and only emit a span that still has length
        if (dMs <= 0) {
          if (rawStart < 0 || rawEnd > extentMs) setNotice(t('exportCenter.rangeInvalid').replace('{end}', (extentMs / 1000).toFixed(2)));
          return;
        }
        const hits = marqueeHits(tracks, { fromMs, toMs, fromLane, toLane });
        const wanted = new Set(hits);
        const hitTitles = tracks.flatMap((tr) => tr.blocks)
          .filter((b) => wanted.has(b.id)).map((b) => b.title).filter(Boolean);
        onSfxMarquee?.({
          startMs, endMs, dMs, fromLane, toLane,
          hitIds: hits, hitTitles, anchor: { clientX: ev.clientX, clientY: ev.clientY },
        });
        return;
      }
      /* Ctrl + 单击空白（无拖拽，R6）：不开选区，直接开同一弹层按自由检索；选区时长为 0 */
      if (sfxMode) {
        const atMs = Math.max(0, Math.min(extentMs, fromMs));
        onSfxMarquee?.({
          startMs: atMs, endMs: atMs, dMs: 0, fromLane, toLane: fromLane,
          hitIds: [], hitTitles: [], anchor: { clientX: ev.clientX, clientY: ev.clientY },
        });
        return;
      }
      if (dragged) {
        if (intent === 'marquee' || additive) {
          const hits = withLinked(marqueeHits(tracks, {
            fromMs, toMs: msAtClientX(ev.clientX), fromLane, toLane: laneAtY(ev.clientY),
          }));
          const next = additive ? [...new Set([...base, ...hits])] : hits;
          /* a box has no last click: its last hit owns the editable curve */
          curveOwnerRef.current = next[next.length - 1] ?? curveOwnerRef.current;
          setSelected(next);
        }
        return;
      }
      /* Ctrl+click keeps the selection but still moves the playhead. */
      if (intent === 'marquee') {
        onScrubCommit(fromMs);
        warmPlayheadAt(ev.clientX, ev.clientY, fromMs);
        return;
      }
      /* ⇧ / ⌘ click on empty space: keep the selection, do nothing */
      if (additive) return;
      /* the track clicked is the targeted one (⌘B with nothing selected, the media pane's "+") */
      const pressed = tracks[fromLane];
      setTargetLane(pressed?.docIndex != null ? pressed.lane : null);
      /* a click: clear the selection and move the playhead there; in a gap between clips, the gap is picked (⌫ closes
         it). Its own time, not the frame the playhead lands on: a gap a frame wide is still a gap */
      selectOne(null);
      const docIndex = tracks[fromLane]?.docIndex;
      const exactMs = Math.max(0, (e.clientX - (scrollRef.current?.getBoundingClientRect().left ?? 0) + (scrollRef.current?.scrollLeft ?? 0)) / pxPerMs);
      const found = docIndex != null && onEditOps && !tracks[fromLane]?.locked ? gapAt(modelRef.current, docIndex, exactMs) : null;
      setGap(found ? { track: docIndex!, ...found } : null);
      onScrubCommit(fromMs);
      warmPlayheadAt(ev.clientX, ev.clientY, fromMs);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [playable, msAtClientX, laneAtY, contentY, tracks, selectOne, onScrubCommit, warmPlayheadAt, setSelected, withLinked, onEditOps, pxPerMs, onSfxMarquee, extentMs, t]);

  /*
   * With the app's chat, the ruler points at time for it (onReferRuler) while ⌘ (Ctrl) is held: a ⌘-click there is
   * that moment, a ⌘-drag that span, drawn as it is pulled. Without ⌘ it scrubs.
   */
  const [referDraft, setReferDraft] = React.useState<FilmRange | null>(null);
  const stopRefer = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => { stopRefer.current?.(); }, []);
  /* where the pointer is on the ruler (film ms) while ⌘ is held, shown as the moment a click would refer */
  const [rulerHoverMs, setRulerHoverMs] = React.useState<number | null>(null);
  /* the pointer's x over the ruler, so ⌘ pressed or let go there shows or hides that moment without a move */
  const rulerPointerX = React.useRef<number | null>(null);
  /* the ruler's own menu, open (rulerMenu) */
  const [rulerMenuAt, setRulerMenuAt] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  /** The ruler's menu: the range marked (play it, clear it) first, then the editor's (rulerMenu). */
  const rulerItems = (atMs: number): ContextMenuEntry[] => {
    const marked: ContextMenuEntry[] = [];
    if (range && onPlayRange) {
      marked.push({ id: 'play-range', label: t('timeline.menuPlayRange'), icon: <Play size={14} />, shortcut: keyHint('play-range'), onSelect: () => onPlayRange(range) });
    }
    if (range && onRangeChange) {
      marked.push({ id: 'clear-range', label: t('timeline.menuClearRange'), icon: <X size={14} />, shortcut: keyHint('clear-range'), onSelect: () => onRangeChange(null) });
    }
    const own = rulerMenu?.(atMs) ?? [];
    return marked.length && own.length ? [...marked, { id: 'range-sep', separator: true }, ...own] : [...marked, ...own];
  };
  const hoverRuler = React.useCallback((e: React.PointerEvent) => {
    if (!onReferRuler || !playable) return;
    rulerPointerX.current = e.clientX;
    setRulerHoverMs(referKeyHeld(e) ? Math.max(0, Math.min(totalMs, msAtClientX(e.clientX))) : null);
  }, [onReferRuler, playable, totalMs, msAtClientX]);
  React.useEffect(() => {
    if (!onReferRuler || !playable) return;
    const key = (e: KeyboardEvent) => {
      const x = rulerPointerX.current;
      if (e.key !== REFER_KEY || x == null) return;
      setRulerHoverMs(e.type === 'keydown' ? Math.max(0, Math.min(totalMs, msAtClientX(x))) : null);
    };
    /* ⌘ let go in another window (⌘-Tab) sends no keyup here */
    const off = () => setRulerHoverMs(null);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', off);
    };
  }, [onReferRuler, playable, totalMs, msAtClientX]);
  const startRefer = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable || !onReferRuler) return;
    e.preventDefault();
    stopRefer.current?.();
    document.body.classList.add('tl-pinning');
    const startX = e.clientX;
    const at = (clientX: number) => Math.max(0, Math.min(totalMs, msAtClientX(clientX)));
    const fromMs = at(e.clientX);
    let dragged = false;
    let atX = e.clientX;
    let raf = 0;
    const flush = (): void => { raf = 0; setReferDraft(orderedRange(fromMs, at(atX))); };
    const edge = edgeAutoScroll(scrollRef, () => { if (!raf) raf = requestAnimationFrame(flush); });
    const move = (ev: PointerEvent) => {
      atX = ev.clientX;
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setReferDraft(null);
      document.body.classList.remove('tl-pinning');
      stopRefer.current = null;
    };
    const up = (ev: PointerEvent) => {
      const range = orderedRange(fromMs, at(ev.clientX));
      stop();
      if (!dragged) onReferRuler({ atMs: fromMs });
      else if (range) onReferRuler({ range });
    };
    stopRefer.current = stop;
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
  }, [msAtClientX, onReferRuler, playable, totalMs]);

  /**
   * A press within ±4 px of the playhead line in the empty track space grabs the playhead. Not over a clip: a clip a
   * few pixels wide under the line could not be selected, dragged or trimmed (the ruler and the knob drag the
   * playhead anywhere). Computed in the capture phase instead of a permanent transparent strip, for the same reason.
   */
  const grabPlayhead = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable || !hasLanes || overClip(e)) return;
    if (playheadGapPx(e.clientX, timeMsRef.current) > PLAYHEAD_GRAB_PX) return;
    e.stopPropagation();
    startScrub(e);
  }, [playable, hasLanes, playheadGapPx, startScrub]);

  /**
   * A middle press dragged in the track area pans it (a hand over a map): sideways the timeline's scrollLeft, up and
   * down the rows' scrollTop. The right button no longer pans — it belongs to the menus, and on empty space to the
   * long-press brushes (see startRightStroke). The press calls preventDefault so the browser's own middle-button
   * autoscroll never starts. Under the 4 px threshold nothing pans, so the press stays a press.
   */
  const startPan = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    const el = scrollRef.current;
    if (!el) return;
    /* a press of its own: a pan before it cannot keep its menu shut */
    panEndedAt.current = 0;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const fromLeft = el.scrollLeft;
    const fromTop = el.scrollTop;
    const oldCursor = document.body.style.cursor;
    const oldSelect = document.body.style.userSelect;
    let panning = false;
    try { el.setPointerCapture(pointerId); } catch { /* Detached. */ }
    /* the browser's own menu must not open on a gesture that panned (it fires on release, mid-gesture elsewhere) */
    const shutMenu = (ev: Event): void => {
      if (!panning) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!panning) {
        if (Math.abs(dx) < PAN_THRESHOLD_PX && Math.abs(dy) < PAN_THRESHOLD_PX) return;
        panning = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }
      el.scrollLeft = Math.max(0, Math.min(Math.max(0, el.scrollWidth - el.clientWidth), fromLeft - dx));
      el.scrollTop = Math.max(0, Math.min(Math.max(0, el.scrollHeight - el.clientHeight), fromTop - dy));
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('contextmenu', shutMenu, true);
      document.body.style.cursor = oldCursor;
      document.body.style.userSelect = oldSelect;
      try { if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId); } catch { /* Detached. */ }
      if (panning) panEndedAt.current = performance.now();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('contextmenu', shutMenu, true);
  }, []);

  /**
   * The scrub cursor within the same ±4 px. A class, not state (a re-render per pointer move is not worth a cursor);
   * the class is !important so it wins over clips' own cursors.
   */
  const hotPlayhead = React.useCallback((e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    const hot = playable && hasLanes && !overClip(e)
      && playheadGapPx(e.clientX, timeMsRef.current) <= PLAYHEAD_GRAB_PX;
    el.classList.toggle('tl-playhead-hot', hot);
  }, [playable, hasLanes, playheadGapPx]);
  const coldPlayhead = React.useCallback(() => {
    scrollRef.current?.classList.remove('tl-playhead-hot');
  }, []);

  /**
   * In split mode, the blade line under the pointer — what a cut is aimed by. Drawn only where a cut is possible
   * (MIN_BLOCK_MS from either end, unlocked; the same rule as the click): seeing the line means the cut will happen.
   */
  const splitSpots = React.useMemo(() => {
    if (mode !== 'razor') return null;
    const out = new Map<string, { fromMs: number; toMs: number }>();
    for (const tr of tracks) {
      if (tr.locked) continue;
      for (const b of tr.blocks) {
        const fromMs = b.startMs + MIN_BLOCK_MS;
        const toMs = b.endMs - MIN_BLOCK_MS;
        /* too short to split anywhere: no line */
        if (toMs > fromMs) out.set(b.id, { fromMs, toMs });
      }
    }
    return out;
  }, [mode, tracks]);

  const bladeRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const hideBlade = React.useCallback(() => {
    const line = bladeRef.current;
    if (line) line.style.display = 'none';
  }, []);
  /* written to the DOM directly, not state: a re-render per pointer move would make split mode stutter */
  const aimBlade = React.useCallback((e: React.PointerEvent) => {
    const line = bladeRef.current;
    const box = contentRef.current;
    if (!line || !box || !splitSpots) return;
    const hit = (e.target as Element | null)?.closest('[data-block-id]');
    const el = hit instanceof HTMLElement ? hit : null;
    const spot = el ? splitSpots.get(el.dataset.blockId ?? '') : undefined;
    const at = spot ? msAtClientX(e.clientX) : 0;
    if (!el || !spot || !(at > spot.fromMs && at < spot.toMs)) {
      line.style.display = 'none';
      return;
    }
    /* only as tall as the clip under the pointer: a full-height line would suggest cutting every track. Rects are
       subtracted (not offsetTop: the clip's offsetParent is its row), which is immune to scrolling. */
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    line.style.display = 'block';
    line.style.transform = `translateX(${at * pxPerMs}px)`;
    line.style.top = `${top}px`;
    line.style.height = `${el.offsetHeight}px`;
  }, [msAtClientX, pxPerMs, splitSpots]);

  /**
   * Delete clips: locked rows untouched. Planned (lib/timeline-edit) as one edit; without `ripple` they leave a gap,
   * with it the time they took closes on every unlocked track. Without onEditOps, one by one through onRemove(Many).
   */
  const removeMany = React.useCallback(async (blocks: readonly TimelineBlock[], ripple = false) => {
    const locked = new Set(
      tracks.filter((tr) => tr.locked).flatMap((tr) => tr.blocks.map((b) => b.id)),
    );
    const targets = blocks.filter((b) => b.loc && !locked.has(b.id));
    /* clear the selection first: the delete is immediate, a lingering frame feels slow */
    setSelected([]);
    if (!targets.length) return;
    if (onEditOps) {
      const ids = targets.flatMap((b) => (b.clipId ? [b.clipId] : []));
      const label = ids.length <= 2 ? `history.stepRemoved|${ids.join(', ')}` : 'history.stepRemove';
      await runPlan(planRemove(modelRef.current, ids, { ripple, ...switchesOf(prefsRef.current) }), label);
      return;
    }
    if (onRemoveMany) {
      await onRemoveMany(targets);
      return;
    }
    if (!onRemove) return;
    const ordered = [...targets].sort((a, b) => (a.loc! < b.loc! ? 1 : -1));
    for (const one of ordered) {
      // One at a time: each delete changes film.html, locations sent together would be stale.
      // eslint-disable-next-line no-await-in-loop
      await onRemove(one);
    }
  }, [onEditOps, onRemove, onRemoveMany, tracks, setSelected, runPlan]);

  /**
   * Ripple delete (⇧Delete, the menu): what comes after closes the gap on each of their tracks. With `ripple` false a
   * delete (⌫) that closes up only the main track, with the magnet. One edit, one ⌘Z.
   */
  const rippleRemove = React.useCallback(async (blocks: readonly TimelineBlock[], waited = false, ripple = true) => {
    /* a track with clips not drawn yet (an undo just put them back): wait for them, or the gap closes onto them */
    const ids = new Set(blocks.map((b) => b.id));
    if (!waited && tracks.some((tr) => tr.incomplete && tr.blocks.some((b) => ids.has(b.id)))) {
      const wait = { keys: blocks.map((b) => b.clipId ?? b.id), ripple };
      rippleWait.current = wait;
      /* past the wait it goes with what is drawn: a page that never loads must not block it for good */
      window.setTimeout(() => { if (rippleWait.current === wait) rippleRetry.current(true); }, RIPPLE_WAIT_MS);
      return;
    }
    rippleWait.current = null;
    await removeMany(blocks, ripple);
  }, [removeMany, tracks]);
  /* a waiting ripple delete goes once its tracks are whole, its clips found again by id (their places may have
     changed meanwhile) */
  const rippleWait = React.useRef<{ keys: readonly string[]; ripple: boolean } | null>(null);
  const rippleRetry = React.useRef((_late: boolean) => {});
  rippleRetry.current = (late: boolean) => {
    const wait = rippleWait.current;
    if (!wait) return;
    const mine = (b: TimelineBlock) => wait.keys.includes(b.clipId ?? b.id);
    if (!late && tracks.some((tr) => tr.incomplete && tr.blocks.some(mine))) return;
    void rippleRemove(tracks.flatMap((tr) => tr.blocks).filter(mine), true, wait.ripple);
  };
  React.useEffect(() => { rippleRetry.current(false); }, [tracks]);
  /** Delete (⌫, ⌘X, the menu): with the magnet the main track closes up; it waits as a ripple does. */
  const magnetRemove = React.useCallback(
    (blocks: readonly TimelineBlock[]) => (prefsRef.current.magnet ? rippleRemove(blocks, false, false) : removeMany(blocks)),
    [rippleRemove, removeMany],
  );

  /* selected clips: Delete / Backspace deletes, ⌘C copies, ⌘V pastes at the playhead (lib/keymap); not while typing */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (scrollRef.current?.closest('[inert]')) return;
      if (isTypingTarget(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      if (e.key === 'Escape' && document.querySelector('[data-time-remap-mode]')) return;
      if (timeRemapKeyboardBypassed(e.target)) return;
      const picked = tracks.flatMap((tr) => tr.blocks).filter((b) => selected.includes(b.id) && b.loc);
      if (e.key === 'Escape' && (selected.length || gap || pickedTransition || range) && !e.metaKey && !e.ctrlKey && !e.altKey
        && !document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) {
        e.preventDefault();
        setSelected([]);
        setGap(null);
        onPickTransition?.(null);
        onRangeChange?.(null);
        return;
      }
      /* ⇧⌘D: a default fade at both ends of every picked clip with sound (Premiere's audio transition) */
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'd' || e.key === 'D') && onEditOps && picked.length) {
        const list = picked.filter((b) => b.clipId && hasVolume(b));
        if (!list.length) return;
        e.preventDefault();
        const asFade = (b: TimelineBlock) => ({ id: b.clipId!, startMs: b.startMs, endMs: b.endMs, fade: fadesRef.current?.get(b.clipId!) ?? [0, 0] as FadeMs });
        const edits = defaultFadeEdits(list.map(asFade), DEFAULT_FADE_MS);
        if (edits.length) void onEditOps([{ op: 'props', edits }], 'history.stepFade').then((err) => { if (err) setDropError(err); });
        return;
      }
      const action = keyAction(e);
      /* S / ⇧S raise or lower the tension of the crossfade the picked clips take part in, one step at a time; the
         other side of each ramp is left where it was (rampCurveEdits), and one keypress is one undo step */
      if (action === 'crossfade-tension-up' || action === 'crossfade-tension-down') {
        const ids = new Set(picked.map((b) => b.clipId).filter((id): id is string => Boolean(id)));
        if (!onEditOps || !crossfades?.length || !ids.size) return;
        const pair = crossfades.find((c) => ids.has(c.a) && ids.has(c.b))
          ?? crossfades.find((c) => ids.has(c.a) || ids.has(c.b));
        if (!pair) return;
        e.preventDefault();
        const by = action === 'crossfade-tension-up' ? 0.25 : -0.25;
        const stepped = (v: number) => Math.max(-1, Math.min(1, Math.round((v + by) * 100) / 100));
        const edits = rampCurveEdits(pair, { in: stepped(pair.curve[0]), out: stepped(pair.curve[1]) });
        if (edits.length) void onEditOps([{ op: 'props', edits }], 'history.stepFade').then((err) => { if (err) setDropError(err); });
        return;
      }
      if (action === 'select-all' && activeRef.current) {
        const all = tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.blocks).filter((b) => b.loc).map((b) => b.id);
        if (!all.length) return;
        e.preventDefault();
        setSelected(all);
        return;
      }
      if (action === 'remove' || action === 'ripple-delete') {
        /* a curve's keyframe is picked inside a clip: Delete takes that point, not the clip (ClipCurveOverlay's own key) */
        if (document.querySelector('[data-clip-curve-selected]')) return;
        /* a transition picked: taken away (its fades, and the overlap it made) */
        if (pickedTransition && !picked.length && onTransition) {
          e.preventDefault();
          void onTransition({ kind: 'remove', key: pickedTransition }).then((err) => { if (err) setDropError(err); });
          onPickTransition?.(null);
          return;
        }
        /* a gap picked on a track: closed */
        if (gap && !picked.length) {
          e.preventDefault();
          closeGap();
          return;
        }
        if ((!onRemove && !onRemoveMany && !onEditOps) || !picked.length) return;
        e.preventDefault();
        /* ⌫ leaves a gap (with the magnet the main track closes up); ⇧⌫ closes it (a ripple delete) */
        void (action === 'ripple-delete' ? rippleRemove(picked) : magnetRemove(picked));
        return;
      }
      /* ⌘= / ⌘- / ⌘0 zoom the timeline (only when it is visible) */
      if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
        if (!playable || !scrollRef.current?.checkVisibility?.({ visibilityProperty: true })) return;
        e.preventDefault();
        if (action === 'zoom-reset') zoomToStable(ZOOM_DEFAULT);
        else zoomByStable(action === 'zoom-out' ? 1 / ZOOM_STEP : ZOOM_STEP);
        return;
      }
      if (action === 'copy') {
        if (!onCopy || !picked.length) return;
        e.preventDefault();
        onCopy(picked);
        return;
      }
      if (action === 'paste') {
        if (!onPaste || !hasClipboard) return;
        /* the row under the pointer; just left, still that row while the timeline is where the last press was */
        const pointer = pointerRowRef.current;
        const { lane, pointed } = pasteLane(tracks, pointer.inside || activeRef.current ? pointer.lane : null, picked[0]?.id ?? null);
        e.preventDefault();
        if (lane && trackByLane(tracks, lane)?.locked) {
          setDropError(t('timeline.trackLocked'));
          return;
        }
        void onPaste(lane, timeMsRef.current, pointed).then((err) => { if (err) setDropError(err); });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    /* the playhead is read from a ref: as a dependency the listener would be swapped twenty times a second */
  }, [onRemove, onRemoveMany, onEditOps, onCopy, onPaste, hasClipboard, removeMany, rippleRemove, magnetRemove, selected, crossfades, tracks, setSelected, playable, zoomByStable, zoomToStable, gap, closeGap, pickedTransition, onTransition, onPickTransition, range, onRangeChange, t]);

  /* whether the last press was on the timeline (for ⌘A); capture phase, since presses here are often stopped */
  React.useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const root = scrollRef.current?.closest('[data-timeline]');
      const target = e.target;
      /* the keyframe graph's panel is a portal on the body, still the timeline's own */
      const inGraph = target instanceof Element && Boolean(target.closest('[data-keyframe-graph-panel]'));
      activeRef.current = inGraph || Boolean(root && target instanceof Node && root.contains(target));
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
  /* the row under the pointer, for ⌘V. Above the rows (the ruler, the bar) none; between or below the rows, and once
     the pointer has left the timeline, the row it was last over */
  React.useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const el = scrollRef.current;
      const root = el?.closest('[data-timeline]');
      const inside = Boolean(root && e.target instanceof Node && root.contains(e.target));
      if (!el || !inside) {
        pointerRowRef.current = { ...pointerRowRef.current, inside: false };
        return;
      }
      if (e.clientY < el.getBoundingClientRect().top) {
        pointerRowRef.current = { lane: null, inside: true };
        return;
      }
      const row = tracks[laneHitAtY(e.clientY).lane];
      pointerRowRef.current = { lane: row?.lane ?? pointerRowRef.current.lane, inside: true };
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    return () => window.removeEventListener('pointermove', onMove, { capture: true });
  }, [tracks, laneHitAtY]);

  const [splitting, setSplitting] = React.useState(false);

  const acceptAssetDrag = React.useCallback((e: React.DragEvent): boolean => (
    (Boolean(onDropAsset || onApplyDrop) && e.dataTransfer.types.includes(RESOURCE_DRAG_TYPE))
    || (Boolean(onDropFiles) && isComputerFileDrag(e.dataTransfer))
  ), [onDropAsset, onApplyDrop, onDropFiles]);

  /**
   * The time under the pointer for a drop — unlike msAtClientX, not clamped to the film: a drop is what makes the film
   * longer. Clamped, an empty timeline would always drop at 0 (the canvas grows from the preview, the preview starts
   * at the clamped time, which is 0 on an empty timeline…).
   */
  const dropMsAtClientX = React.useCallback((clientX: number): number => {
    const el = scrollRef.current;
    if (!el || pxPerMs <= 0) return 0;
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pxPerMs);
  }, [pxPerMs]);

  /* where a drop lands, and what it snapped to: on an edge it snapped to, else on a frame. Decided here, before the
     free space is checked: rounded after, a drop on a clip's end (not on a frame) landed a few ms inside it. With the
     main track's magnet on, the first clip of a film starts at 0 (black before it is never what was meant); with it
     off, it goes where it is let go, as any */
  const dropAt = React.useCallback((atMs: number): { ms: number; target: SnapTarget | null } => {
    if (prefsRef.current.magnet && !allBlocks.some((b) => b.clipId)) return { ms: 0, target: { ms: 0, kind: 'zero' } };
    const raw = Math.max(0, atMs);
    const snapped = snap && pxPerMs > 0
      ? snapMs(raw, snapTargetsFor(allBlocks, '', timeMsRef.current, undefined, snapPointsMs), pxPerMs)
      : { ms: raw, target: null };
    return snapped.target ? snapped : { ms: snapToFrame(raw), target: null };
  }, [allBlocks, pxPerMs, snap, snapPointsMs]);

  /**
   * Where a thing that is no clip would go (a drag's `apply`): a look on the clip under the pointer, a fade on the cut
   * nearest it on the row under the pointer (within a few pixels' reach). Null: nowhere there.
   */
  const applyTarget = React.useCallback((file: ResourceDragItem, clientX: number, clientY: number): { blockId: string } | { cut: CutRef & { atMs: number } } | null => {
    if (file.apply === 'look') {
      const blockId = clipAtPoint(clientX, clientY);
      const block = blockId ? blockById.get(blockId) : undefined;
      /* a picture's: a page, a video or a still */
      return blockId && block?.clipId && (block.kind === 'mg' || block.kind === 'video') ? { blockId } : null;
    }
    const row = tracks[laneHitAtY(clientY).lane];
    if (row?.docIndex == null || pxPerMs <= 0) return null;
    const cut = cutNear(modelRef.current, row.docIndex, dropMsAtClientX(clientX), 24 / pxPerMs);
    return cut ? { cut } : null;
  }, [allBlocks, tracks, laneHitAtY, dropMsAtClientX, pxPerMs]);

  /**
   * How a drop from the media pane goes in. Onto the main track with the magnet, in free time: in between two clips at
   * the insert point there, what follows on that track moving on (nothing is cut). §4.1：落点与已有素材重叠时仍是
   * place（同轨堆叠 + 自动交叉淡化），磁吸不把它判成插入；⌥: an overwrite.
   */
  const dropModeAt = React.useCallback((hit: { lane: number; band: DropBand }, alt: boolean, file?: ResourceDragItem | null, atMs?: number): EditMode | undefined => {
    /* a sticker, text or effect of the library goes over the film, never into the main track (assetDropSpot) */
    if (file && libraryOverlay(file)) return alt && !tracks[hit.lane]?.main ? 'overwrite' : undefined;
    if (alt) return 'overwrite';
    /* onto the main track with the magnet: in between, what follows moving on */
    const doc = hit.band === 'body' ? tracks[hit.lane]?.docIndex : undefined;
    if (!magnetOn(modelRef.current, doc, prefsRef.current.magnet)) return undefined;
    /* the landing overlaps what is there: a bare stack on that track (place + crossfade), not an insert; a landing
       covering a clip whole (a reorder), or one aligned with a clip's start and longer (no head-into-tail geometry),
       still goes in between (planMove tailOverlapOn, the same test) */
    if (atMs != null && file) {
      const startMs = Math.max(0, atMs);
      const endMs = startMs + dropDurMsOf(file);
      if ((modelRef.current.find((track) => track.index === doc)?.clips ?? []).some((c) => (
        c.startMs < endMs - 1 && c.endMs > startMs + 1 && startMs > c.startMs + 1 && endMs > c.endMs + 1))) return undefined;
    }
    return 'insert';
  }, [tracks]);

  /**
   * Where a drop from the media pane lands and what it does there, for the preview and the drop alike: on the main
   * track with the magnet an insert at the insert point there (lib/timeline-edit insertPointOn), what follows moving
   * on; elsewhere put down where it was let go, or on a new track when that spot is taken (dropModeAt). With ⌥, an
   * overwrite there. The clips it pushes or cuts are drawn moved.
   */
  const assetLanding = React.useCallback((file: ResourceDragItem, clientX: number, clientY: number, altKey: boolean): AssetHint | null => {
    const laneHit = laneHitAtY(clientY);
    const pointerMs = dropMsAtClientX(clientX);
    const editMode = dropModeAt(laneHit, altKey, file, pointerMs);
    const snapped = dropAt(pointerMs);
    const preview = assetDropPreview(file, tracks, laneHit, snapped.ms, onEditOps ? editMode : undefined);
    if (!preview) return null;
    const docIndex = preview.lane != null ? tracks[preview.laneIndex]?.docIndex : undefined;
    const ghosts = new Map<string, { startMs: number; endMs: number } | null>();
    let startMs = preview.startMs;
    if (docIndex != null && !preview.error && onEditOps && editMode) {
      if (editMode === 'insert') startMs = insertPointOn(modelRef.current, docIndex, pointerMs, startMs);
      const plan = planRoom(modelRef.current, [{ track: docIndex, startMs, endMs: startMs + preview.endMs - preview.startMs }], { mode: editMode, ...switchesOf(prefsRef.current) });
      for (const [clipId, at] of plan.placed) {
        const b = blockByClipId.get(clipId);
        if (b) ghosts.set(b.id, at ? { startMs: at.startMs, endMs: at.endMs } : null);
      }
    }
    const moved = startMs !== preview.startMs;
    /* the band's answer comes from the same placement plan the drop will be written from */
    const placement = placementPreviewFor
      ? placementPreviewFor(file, startMs, preview.newTrack ? null : docIndex ?? null, editMode, preview.newTrack ? preview.docAt : null)
      : null;
    return {
      ...preview,
      startMs,
      endMs: startMs + preview.endMs - preview.startMs,
      editMode,
      ghosts,
      placement,
      /* the guide only when release lands right there: not for a new track, a refused spot or an insert moved to a
         cut (same rule as moving clips) */
      snapGuideMs: snapped.target && !preview.newTrack && !preview.error && !moved
        ? snapped.target.ms
        : null,
    };
  }, [allBlocks, dropAt, dropMsAtClientX, laneHitAtY, onEditOps, placementPreviewFor, tracks]);

  /* the clip a file let go here takes the place of something in: with ⇧ any, else one that takes a file in (dropInto) */
  const replaceTargetAt = React.useCallback((clientX: number, clientY: number, shift: boolean): string | null => {
    const id = clipAtPoint(clientX, clientY);
    if (!id || shift) return id;
    const block = dropInto ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === id) : undefined;
    return block && dropInto!(block) ? id : null;
  }, [dropInto, tracks]);
  const onAssetDragOver = React.useCallback((e: React.DragEvent) => {
    if (!acceptAssetDrag(e)) return;
    e.preventDefault();
    /* the preview reads the file kept at dragstart: during a drag Safari often only exposes text/plain. A file from
       the computer is only a type until it is dropped: drawn by its kind, at a default length */
    const file = isComputerFileDrag(e.dataTransfer) ? computerFileDragItem(e.dataTransfer, t('timeline.dropFromComputer')) : peekResourceDrag();
    /* a look: a ring round the clip it would go on; a fade: the guide on the cut */
    if (file?.apply) {
      const at = onApplyDrop ? applyTarget(file, e.clientX, e.clientY) : null;
      markReplaceTarget(at && 'blockId' in at ? at.blockId : null);
      setApplyCutMs(at && 'cut' in at ? at.cut.atMs : null);
      setAssetHint(null);
      e.dataTransfer.dropEffect = at ? 'copy' : 'none';
      return;
    }
    /* ⇧ over a clip, or over one that takes a file in (dropInto): the file takes its place (onReplaceDrop), shown by a
       ring round it, not by a landing */
    const over = onReplaceDrop && !isComputerFileDrag(e.dataTransfer) ? replaceTargetAt(e.clientX, e.clientY, e.shiftKey) : null;
    markReplaceTarget(over);
    if (over) { e.dataTransfer.dropEffect = 'copy'; setAssetHint(null); return; }
    const next = file ? assetLanding(file, e.clientX, e.clientY, e.altKey) : null;
    e.dataTransfer.dropEffect = next && !next.error ? 'copy' : 'none';
    setAssetHint((cur) => (sameAssetHint(cur, next) ? cur : next));
  }, [acceptAssetDrag, assetLanding, t, onReplaceDrop, onApplyDrop, applyTarget, replaceTargetAt]);

  const onAssetDragLeave = React.useCallback((e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setAssetHint(null);
    setApplyCutMs(null);
    markReplaceTarget(null);
  }, []);

  /**
   * A drop that came from another window (V3.5 C2: the library in the window of its own hands what it carries to
   * the window that owns the film). The browser's own drag does not cross windows, so the same work is done here
   * with the payload that came: the same landing, the same row, the same one undo.
   */
  const dropCarried = React.useCallback((item: ResourceDragItem, clientX: number, clientY: number) => {
    const file = readResourceDragData({ getData: () => JSON.stringify(item) }) ?? item;
    const landing = assetLanding(file, clientX, clientY, false);
    if (!landing) return false;
    const hit = laneHitAtY(clientY);
    const edit = onEditOps ? dropModeAt(hit, false, file, dropMsAtClientX(clientX)) : undefined;
    const spot = assetDropSpot(file, tracks, hit, landing.startMs, edit);
    const target = assetDropTargetOf(spot, edit);
    setDropBusy(true);
    setDropError(null);
    void onDropAsset?.(file, target, landing.startMs, hit, edit).then(
      (err) => { setDropBusy(false); if (err) setDropError(err); },
      () => { setDropBusy(false); },
    );
    return true;
  }, [assetLanding, laneHitAtY, onDropAsset, tracks, onEditOps, dropModeAt, dropMsAtClientX]);

  /** The payload from another window (V3.5 C2): the same landing as any other drop. */
  const carriedDrop = React.useCallback((item: ResourceDragItem, clientX: number, clientY: number): boolean => {
    if (onDropCarried) return onDropCarried(item, clientX, clientY);
    return dropCarried(item, clientX, clientY);
  }, [onDropCarried, dropCarried]);

  React.useEffect(() => onCarriedDrop((drop) => { carriedDrop(drop.item, drop.clientX, drop.clientY); }), [carriedDrop]);

  const onAssetDrop = React.useCallback((e: React.DragEvent) => {
    if (!acceptAssetDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setAssetHint(null);
    setApplyCutMs(null);
    markReplaceTarget(null);
    const applying = readResourceDragData(e.dataTransfer) ?? peekResourceDrag();
    if (applying?.apply) {
      const at = onApplyDrop ? applyTarget(applying, e.clientX, e.clientY) : null;
      if (!at || !onApplyDrop) return;
      void onApplyDrop(applying, 'cut' in at ? { cut: { a: at.cut.a, b: at.cut.b } } : at).then((err) => { if (err) setDropError(err); });
      return;
    }
    const replaced = onReplaceDrop && !isComputerFileDrag(e.dataTransfer) ? replaceTargetAt(e.clientX, e.clientY, e.shiftKey) : null;
    const replacing = replaced ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === replaced && b.clipId) : undefined;
    const dragged = replacing ? readResourceDragData(e.dataTransfer) ?? peekResourceDrag() : null;
    if (replacing && dragged) { onReplaceDrop!(replacing, dragged, dropMsAtClientX(e.clientX)); return; }
    const editMode = dropModeAt(laneHitAtY(e.clientY), e.altKey, applying, dropMsAtClientX(e.clientX));
    if (isComputerFileDrag(e.dataTransfer)) {
      const files = [...e.dataTransfer.files];
      if (!onDropFiles || !files.length) return;
      setDropBusy(true);
      setDropError(null);
      void onDropFiles(files, laneHitAtY(e.clientY), dropAt(dropMsAtClientX(e.clientX)).ms, onEditOps ? editMode : undefined).then(
        (err) => { setDropBusy(false); if (err) setDropError(err); },
        () => { setDropBusy(false); },
      );
      return;
    }
    if (!onDropAsset) return;
    const file = readResourceDragData(e.dataTransfer) ?? peekResourceDrag();
    if (!file) return;
    /* the same landing as the preview: it lands where the preview was */
    const landing = assetLanding(file, e.clientX, e.clientY, e.altKey);
    if (!landing) return;
    const hit = laneHitAtY(e.clientY);
    const edit = onEditOps ? editMode : undefined;
    const spot = assetDropSpot(file, tracks, hit, landing.startMs, edit);
    const target = assetDropTargetOf(spot, edit);
    setDropBusy(true);
    setDropError(null);
    void onDropAsset(file, target, landing.startMs, hit, edit).then(
      (err) => {
        setDropBusy(false);
        if (err) setDropError(err);
      },
      () => { setDropBusy(false); },
    );
  }, [acceptAssetDrag, assetLanding, dropAt, dropMsAtClientX, laneHitAtY, onDropAsset, onDropFiles, onEditOps, tracks, onReplaceDrop, onApplyDrop, applyTarget, replaceTargetAt]);

  /**
   * Split clips at a time (the playhead by default), in one edit: those it is not inside, or on a locked track, are
   * left alone (the user can see where it is).
   */
  const runSplit = React.useCallback(async (blocks: readonly TimelineBlock[], atMs = timeMsRef.current) => {
    if (!onSplit || splitting) return;
    const cut = [...new Map(blocks.map((b) => [b.id, b])).values()].filter((block) => (
      !tracks.some((tr) => tr.locked && tr.blocks.some((b) => b.id === block.id))
      && atMs > block.startMs + MIN_BLOCK_MS && atMs < block.endMs - MIN_BLOCK_MS
    ));
    if (!cut.length) return;
    setSplitting(true);
    try {
      await onSplit(cut, atMs);
    } finally {
      setSplitting(false);
    }
  }, [onSplit, splitting, tracks]);

  /**
   * Tool keys: A / V select, B razor, Y slip, R brush, T text (by default; lib/keymap). The six retired tools' keys
   * (⇧A, ⇧B, U, H, ⇧R) stay bound in the keymap but reach nothing: lib/timeline/tools has no tool behind them.
   * ⌘B, "cut here", is the editor's (see TimelineCommands.split). Esc cancels a brush stroke first, then leaves
   * whichever tool is active. An action whose tool is not available does nothing.
   */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (scrollRef.current?.closest('[inert]')) return;
      if (isTypingTarget(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && mode === 'brush') {
        e.preventDefault();
        if (brushCancelRef.current) brushCancelRef.current();
        else setMode('select');
        return;
      }
      if (e.key === 'Escape' && mode !== 'select') {
        e.preventDefault();
        setMode('select');
        return;
      }
      const action = keyAction(e);
      /* A / V stay the pointer (the default mode, no toolbar button now); the toolbar's own keys read the shared table.
         The removed tools' keys (U, ⇧A, ⇧B, H, ⇧R) no longer reach a tool: nothing to switch to. */
      const legacy = action === 'select-mode' ? 'select' : null;
      const tool = legacy ?? toolOfAction(action);
      if (action !== 'select-mode' && !tool) return;
      /* ⇧A in Premiere is a track selection, not OpenFilm's select: layered() already picked the scheme's key */
      if (!tool || (tool !== 'select' && !tools.includes(tool))) return;
      e.preventDefault();
      setMode(tool);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tools, mode]);

  /**
   * The context menu: on a clip, on a selection, or on empty track space. On a clip outside the selection the clip
   * is selected first — a menu acting on something other than what was right-clicked deletes the wrong thing.
   */
  const [menu, setMenu] = React.useState<
  {
    x: number; y: number; blocks: readonly TimelineBlock[]; lane: string | null; atMs: number; head?: TimelineTrack;
    /** The clip right-clicked (the selection may also hold the clips linked to it). */
    clicked?: TimelineBlock;
    /** Right-clicked in a gap on a track: it can be closed. */
    gap?: { track: number; startMs: number; endMs: number };
    /** A transition's mark right-clicked. */
    transition?: FilmTransition;
  }
  | null>(null);
  const closeMenu = React.useCallback(() => setMenu(null), []);
  /**
   * The clip's top-left menu (FL Studio's audio clip menu): opened by a left press of the icon in the name strip, at the
   * icon's lower corner. A left press anywhere else on the clip still selects and moves it; the full clip menu is a
   * right press on that icon too, and the automation slot is chosen there rather than on the clip's body.
   */
  const [stripMenu, setStripMenu] = React.useState<{ x: number; y: number; block: TimelineBlock } | null>(null);
  /* 镜头段面板：录屏片段上的「镜头段…」打开，改完一次写回关键帧 —— 覆盖页从片段的 transform 上读镜头，跟着一起变 */
  const [zoomEdit, setZoomEdit] = React.useState<{
    plan: ScreencastPlan;
    clipId: string;
    style?: string;
    frame: { width: number; height: number };
    offsetS: number;
    lengthS: number;
    speed: number;
  } | null>(null);
  /* The right press's long-press brushes (lib/right-stroke decides which one and when): the chip says what the hand is
     about to do, and the lit set is what it has already crossed, so a release can write one edit. */
  const [rightStroke, setRightStroke] = React.useState<{ kind: RightStroke; x: number; y: number } | null>(null);
  const [strokeLit, setStrokeLit] = React.useState<readonly string[]>([]);
  /** When the last short right press on empty space let go — the double window's anchor. */
  const rightShortAt = React.useRef(0);
  /** What a mute took away, so the same brush can give it back (a clip keeps its own level, not just "0 dB"). */
  const muteMemory = React.useRef(new Map<string, { volume: number | null; curve: GainCurvePoint[] | null }>());

  /* A right press dragged in the track area used to pan it. Since the middle button pans, the right button is free:
     a short press opens the place's menu, a long press on empty space turns into a brush (see startRightStroke). */
  const panEndedAt = React.useRef(0);
  const pannedJustNow = React.useCallback((): boolean => {
    const at = panEndedAt.current;
    if (!at) return false;
    panEndedAt.current = 0;
    return performance.now() - at < 800;
  }, []);

  const openBlockMenu = React.useCallback((e: React.MouseEvent, block: TimelineBlock) => {
    e.preventDefault();
    e.stopPropagation();
    if (pannedJustNow()) return;
    /* right-click in the selection = the whole selection; outside it = select this clip (and its linked clips) first */
    const ids = selected.includes(block.id) ? selected : withLinked([block.id]);
    const picked = tracks.flatMap((tr) => tr.blocks).filter((b) => ids.includes(b.id));
    if (!selected.includes(block.id)) setSelected(ids);
    /* the clip whose menu this is owns its shown curve: the row checked here can be added to and dragged at once */
    curveOwnerRef.current = block.id;
    setMenu({ x: e.clientX, y: e.clientY, blocks: picked, lane: null, atMs: msAtClientX(e.clientX), clicked: block });
  }, [pannedJustNow, selected, tracks, setSelected, withLinked, msAtClientX]);

  /** The strip icon pressed: this clip is picked (so its curve is the editable one) and the menu opens under the icon. */
  const openStripMenu = React.useCallback((e: React.MouseEvent, block: TimelineBlock) => {
    if (!block.clipId) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    setSelected([block.id]);
    curveOwnerRef.current = block.id;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setStripMenu({ x: box.left, y: box.bottom + 2, block });
  }, [setSelected]);

  /**
   * Right press on a clip showing a curve: put a keyframe exactly where the pointer is — its x is the film time, its y
   * the value read off the plot (2026-12-21; it used to take the value the curve already played at, so the point never
   * landed under the pointer). Uses the same `insertPenPoint`/`onKeyframeEdit` path as the overlay's own gestures, so it
   * is one undo step and needs no second document model. Returns false when there is no curve to write to.
   */
  const addKeyframeOnClip = React.useCallback((e: React.MouseEvent, block: TimelineBlock): boolean => {
    if (mode === 'brush' || !onKeyframeEdit || !keyframeClipOf) return false;
    const clipId = block.clipId;
    const key = clipId ? prefs.clipCurveChannels[clipId] : null;
    if (!clipId || !key) return false;
    const row = tracks.find((tr) => tr.blocks.some((b) => b.id === block.id));
    if (!row?.locked && !selected.includes(block.id)) setSelected([block.id]);
    curveOwnerRef.current = block.id;
    const clip = keyframeClipOf(block);
    if (!clip) return false;
    const durationSec = Math.max(0.001, (block.endMs - block.startMs) / 1000);
    const view = clipCurveChannel(clip, keyframes, key, durationSec);
    if (!view) return false;
    const filmMs = snapToFrame(msAtClientX(e.clientX));
    const at = penSecondsAtFilmMs(block, clip, view.channel, filmMs);
    /* the value under the pointer, on the plot's own scale (the name strip is not part of the plot; a press up there
       belongs to the strip, so it adds nothing) */
    const box = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect?.();
    if (box && e.clientY - box.top < INFO_H) return false;
    const value = box && box.height > INFO_H
      ? curveValueAtY(e.clientY - box.top - INFO_H, box.height - INFO_H, view.channel.min, view.channel.max)
      : channelValueAt(view.channel, at, clip);
    if (!Number.isFinite(value)) return false;
    const next = insertPenPoint(view.channel, view.channel.points, at, value, durationSec, clip);
    if (!next) return false;
    e.preventDefault();
    e.stopPropagation();
    void onKeyframeEdit(block, { ...view.channel, points: next }, 'history.stepPenCurve');
    return true;
  }, [mode, onKeyframeEdit, keyframeClipOf, prefs, tracks, selected, setSelected, keyframes, msAtClientX, clipCurveChannel]);

  const openLaneMenu = React.useCallback((e: React.MouseEvent, lane: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (pannedJustNow()) return;
    const row = tracks.find((tr) => tr.lane === lane);
    const el = scrollRef.current;
    const exactMs = el && pxPerMs > 0 ? Math.max(0, (e.clientX - el.getBoundingClientRect().left + el.scrollLeft) / pxPerMs) : 0;
    const found = row?.docIndex != null && !row.locked ? gapAt(modelRef.current, row.docIndex, exactMs) : null;
    setMenu({
      x: e.clientX, y: e.clientY, blocks: [], lane, atMs: msAtClientX(e.clientX),
      ...(found ? { gap: { track: row!.docIndex!, ...found } } : {}),
    });
  }, [msAtClientX, tracks, pxPerMs, pannedJustNow]);

  const withTrackOrganizer = React.useCallback((entries: ContextMenuEntry[]): ContextMenuEntry[] => {
    if (!onOrganizeTracks) return entries;
    return [
      ...entries,
      ...(entries.length ? [{ id: 'organize-sep', separator: true } as const] : []),
      { id: 'organize-tracks', label: t('timeline.organizeTracks'), icon: <Layers size={14} />, onSelect: onOrganizeTracks },
    ];
  }, [onOrganizeTracks, t]);
  const headEntries = React.useCallback((track: TimelineTrack): ContextMenuEntry[] => {
    const entries = trackMenuExtra?.(track) ?? [];
    return track.docIndex == null ? entries : withTrackOrganizer(entries);
  }, [trackMenuExtra, withTrackOrganizer]);
  /* the menu of the whole track, when there is anything on it (else the browser's own) */
  const openHeadMenu = React.useCallback((e: React.MouseEvent, track: TimelineTrack) => {
    if (!headEntries(track).length) return;
    e.preventDefault();
    if (pannedJustNow()) return;
    setMenu({ x: e.clientX, y: e.clientY, blocks: [], lane: track.lane, atMs: 0, head: track });
  }, [headEntries, pannedJustNow]);

  /**
   * A press on the ruler or the tracks focuses the timeline, so its keys (←/→ a frame, ⇧ a second) work after a click, not only
   * after Tab. After the press: the browser's own mousedown would move focus back to the page. Not from a text field.
   */
  const seekRef = React.useRef<HTMLDivElement | null>(null);
  const focusTimeline = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || isTypingTarget(e.target)) return;
    if ((e.target as Element).closest?.('[data-time-remap-overlay]')) return;
    /* a press in something portaled out of the timeline (a marker's card) is not on it; a marker's pin opens its card,
       which takes the keys */
    if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest?.('[data-marker]')) return;
    window.setTimeout(() => {
      if (!isTypingTarget(document.activeElement)) seekRef.current?.focus({ preventScroll: true });
    }, 0);
  }, []);

  /* the keyboard can move the playhead too (this is the only progress bar): ←/→ a frame (⇧ a second), Home / End —
     the same steps as anywhere else in Studio, so a click on the ruler does not change what the arrows do */
  const onKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    if (!playable) return;
    /* in whole frames, so the playhead lands on a frame (see stepFrames) */
    const step = e.shiftKey ? secondFrames(fps) : 1;
    const next = e.key === 'ArrowLeft'
      ? stepFrames(timeMsRef.current, -step)
      : e.key === 'ArrowRight'
        ? Math.min(totalMs, stepFrames(timeMsRef.current, step))
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? totalMs
            : null;
    if (next == null || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    onSeek(next);
  }, [onSeek, playable, totalMs, fps]);

  /* zoomed in, the playhead walks out of view: follow it while playing (only then — not while the user looks
     elsewhere). With a clock, PlayheadTrack does this every frame. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (clock || !playing || !el || pxPerMs <= 0) return;
    const x = timeMs * pxPerMs;
    if (x < el.scrollLeft + FOLLOW_EDGE || x > el.scrollLeft + el.clientWidth - FOLLOW_EDGE) {
      el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
    }
  }, [clock, playing, timeMs, pxPerMs]);

  /*
   * A seek (Home / End, ↑ / ↓, the arrows, a jump to the range's ends, a click on the ruler) keeps the playhead in view
   * too: out of it, the timeline pages so the view lies ahead of it, the way it went (as playback pages). Not while
   * scrubbing (the edges scroll by themselves then), and only when the time changed, so the person can scroll away.
   */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (playing || scrubMs != null || !el || !(pxPerMs > 0)) return;
    const x = timeMs * pxPerMs;
    /* past the edge only: a click near it is in view, and the view must not jump under the pointer */
    if (x > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.1);
    else if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.9);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeMs]);

  /** Reorder tracks by dragging their heads: changes film.html's order; spread rows go along. */
  const [laneOrder, setLaneOrder] = React.useState<{
    fromLane: number;
    hoverLane: number;
    fromDoc: number;
  } | null>(null);
  const startLaneReorder = React.useCallback((e: React.PointerEvent, laneIndex: number) => {
    if (e.button !== 0) return;
    /* a head pressed is the targeted track */
    if (tracks[laneIndex]?.docIndex != null) setTargetLane(tracks[laneIndex]!.lane);
    if (!onEditOps && !onEditBlocks) return;
    const fromDoc = tracks[laneIndex]?.docIndex;
    if (fromDoc == null) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    let dragging = false;
    let hoverLane = laneIndex;
    /* The rows of this head's kind, in the order drawn: pictures above, sounds below (settleTracks holds that order in
       the film too). A head dragged across the line keeps to its own band, so the drop line never shows a place the
       film could not stand in. */
    const ownLanes = tracks
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => row.docIndex != null && (row.role === 'audio') === (tracks[laneIndex]?.role === 'audio'))
      .map(({ i }) => i);
    const inBand = (lane: number): number => {
      const first = ownLanes[0];
      const last = ownLanes[ownLanes.length - 1];
      if (first == null || last == null) return lane;
      if (lane < first) return first;
      if (lane > last) return last;
      return ownLanes.includes(lane) ? lane : first;
    };

    const move = (ev: PointerEvent): void => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }
      hoverLane = inBand(laneAtY(ev.clientY));
      setLaneOrder({ fromLane: laneIndex, hoverLane, fromDoc });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setLaneOrder(null);
      if (!dragging) return;
      let toDoc: number | undefined;
      if (hoverLane < 0) {
        toDoc = tracks.find((row) => row.docIndex != null)?.docIndex;
      } else if (hoverLane >= tracks.length) {
        toDoc = [...tracks].reverse().find((row) => row.docIndex != null)?.docIndex;
      } else {
        toDoc = tracks[hoverLane]?.docIndex;
      }
      if (toDoc == null || toDoc === fromDoc) return;
      /* A track keeps to its kind's band: pictures above, sounds below (settleTracks holds that order in the film
         too). A head dragged across the line lands on the nearest row of its own kind instead of snapping back. */
      const sound = tracks[laneIndex]?.role === 'audio';
      const band = tracks.filter((row) => row.docIndex != null && (row.role === 'audio') === sound).map((row) => row.docIndex as number);
      if (band.length) {
        toDoc = band.reduce((best, one) => (Math.abs(one - toDoc!) < Math.abs(best - toDoc!) ? one : best), band[0]!);
        if (toDoc === fromDoc) return;
      }
      /* the track itself moved: a caption track has no clip of film.html to say it through */
      if (onEditOps) { void onEditOps([{ op: 'reorder', from: fromDoc, to: toDoc }], 'history.stepTrackOrder'); return; }
      void onEditBlocks?.([{
        loc: `film.html#${fromDoc}.0`,
        prop: 'trackOrder',
        value: { from: fromDoc, to: toDoc },
      }]);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [onEditOps, onEditBlocks, tracks, laneAtY]);

  const clipThumbs = React.useMemo(
    () => indexClipThumbs(thumbs ?? new Map()) as ReadonlyMap<string, ReadonlyMap<number, string>>,
    [thumbs],
  );

  const toggleTrack = React.useCallback((track: TimelineTrack, prop: 'locked' | 'hidden' | 'muted') => {
    /* the track's own switch; a caption track has no clip of film.html to say it through */
    if (onEditOps && track.docIndex != null) {
      void onEditOps([{ op: 'track', track: track.docIndex, field: prop, value: !track[prop] }], trackFlagStep(prop, !track[prop], track.badge ?? ''));
      return;
    }
    if (!onEditBlocks) return;
    const loc = track.blocks.find((b) => b.loc && !b.cue)?.loc ?? (
      track.docIndex != null ? `film.html#${track.docIndex}.0` : null
    );
    if (!loc) return;
    void onEditBlocks([{ loc, prop, value: track[prop] ? null : true }]);
  }, [onEditOps, onEditBlocks]);

  /**
   * A right press on empty track space *is* a brush from the first pixel (2026-12-23: no more long hold before it arms);
   * lib/right-stroke decides which: the first press deletes the clips it is dragged over, a second press inside the double
   * window mutes sounds and hides pictures' tracks. A press that does not travel is still just a right click: the lane's
   * menu opens and nothing is edited. Only a brush that actually ran keeps the menu shut on release.
   */
  const startRightStroke = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 2 || mode !== 'select' || !playable) return;
    if (!(e.target instanceof Element)) return;
    /* clips and track heads keep their own menus: a brush starts on empty lane space only */
    if (!e.target.closest('[data-lane-index], .tl-scroll') || e.target.closest('[data-block-id]')) return;
    const kind = strokeOf(rightShortAt.current || null, performance.now());
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const hit = new Set<string>();
    /* armed on the press, not after a wait: the cursor and the ghost say what a drag would do, right away */
    document.body.style.cursor = kind === 'delete' ? 'cell' : 'alias';
    document.body.style.userSelect = 'none';
    setRightStroke({ kind, x: startX, y: startY });
    const swallow = (ev: Event): void => {
      /* a brush that painted nothing is a plain right click: its menu must open */
      if (!strokeOwnsMenu(hit.size)) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      setRightStroke({ kind, x: ev.clientX, y: ev.clientY });
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const el = under instanceof Element ? under.closest<HTMLElement>('[data-block-id]') : null;
      const id = el?.dataset.blockId;
      if (!id || hit.has(id)) return;
      hit.add(id);
      setStrokeLit([...hit]);
    };
    const done = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      window.removeEventListener('blur', done);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setRightStroke(null);
      setStrokeLit([]);
      if (!strokeOwnsMenu(hit.size)) {
        rightShortAt.current = performance.now();
        window.removeEventListener('contextmenu', swallow, true);
        return;
      }
      /* the brush ran: the release's contextmenu must not open a menu on top of what it just did */
      panEndedAt.current = performance.now();
      window.setTimeout(() => window.removeEventListener('contextmenu', swallow, true), 600);
      const blocks = allBlocks.filter((b) => hit.has(b.id));
      const locked = blocks.filter((b) => tracks.find((tr) => tr.blocks.some((one) => one.id === b.id))?.locked);
      if (locked.length) setNotice(t('timeline.trackLocked'));
      if (kind === 'delete') {
        const gone = blocks.filter((b) => !locked.includes(b));
        if (!gone.length) return;
        const run = onRemoveMany ? onRemoveMany(gone) : (async () => {
          for (const one of gone) await onRemove?.(one);
          return null;
        })();
        void run.then((err) => { if (err) setNotice(err); });
        return;
      }
      /* the mute brush: a sound toggles its own level, a picture's track hides (or comes back) */
      const edits: { clip: string; prop: 'volume' | 'volumeCurve'; value: unknown }[] = [];
      const trackOps: Op[] = [];
      const seenTrack = new Set<number>();
      for (const b of blocks) {
        if (locked.includes(b)) continue;
        const row = tracks.find((tr) => tr.blocks.some((one) => one.id === b.id));
        if (b.kind === 'video' || b.kind === 'mg') {
          if (row?.docIndex == null || seenTrack.has(row.docIndex)) continue;
          seenTrack.add(row.docIndex);
          trackOps.push({ op: 'track', track: row.docIndex, field: 'hidden', value: !row.hidden });
          continue;
        }
        if (!hasVolume(b) || !b.clipId) continue;
        const curve = keyframeClipOf?.(b)?.volumeCurve ?? null;
        const atFloor = Array.isArray(curve) && curve.length > 0 && curve.every((p) => p.gainDb <= -59.9);
        const muted = volumeOf(b) <= 0.0005 || atFloor;
        if (muteBrushOf(b.kind, muted) === 'mute') {
          muteMemory.current.set(b.clipId, {
            volume: typeof b.volume === 'number' ? b.volume : null,
            curve: Array.isArray(curve) ? curve.map((p) => ({ ...p })) : null,
          });
          edits.push({ clip: b.clipId, prop: 'volume', value: 0 });
          if (Array.isArray(curve) && curve.length) {
            edits.push(volumeCurveEdit(b.clipId, curve.map((p) => ({ ...p, gainDb: -60 })) as never));
          }
        } else {
          const back = muteMemory.current.get(b.clipId);
          muteMemory.current.delete(b.clipId);
          edits.push({ clip: b.clipId, prop: 'volume', value: back?.volume ?? null });
          if (Array.isArray(curve) && curve.length) {
            edits.push(volumeCurveEdit(b.clipId, (back?.curve ?? null) as never));
          }
        }
      }
      if (!edits.length && !trackOps.length) return;
      if (onEditOps) {
        const ops = [...trackOps, ...(edits.length ? [{ op: 'props' as const, edits } as never] : [])];
        void onEditOps(ops, 'history.stepTrackFlag').then((err) => { if (err) setNotice(err); });
        return;
      }
      if (edits.length && onEditBlocks) {
        const byId = new Map(blocks.map((b) => [b.clipId, b]));
        const locations = edits.flatMap((one) => {
          const b = byId.get(one.clip);
          return b?.loc && one.prop === 'volume' ? [{ loc: b.loc, prop: 'volume' as const, value: one.value as number | null }] : [];
        });
        if (locations.length) void onEditBlocks(locations).then((err) => { if (err) setNotice(err); });
      }
      for (const index of seenTrack) {
        const row = tracks.find((tr) => tr.docIndex === index);
        if (row) toggleTrack(row, 'hidden');
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    window.addEventListener('blur', done);
    window.addEventListener('contextmenu', swallow, true);
  }, [mode, playable, allBlocks, tracks, onRemove, onRemoveMany, onEditOps, onEditBlocks, toggleTrack, keyframeClipOf, setNotice, t]);

  /** The row under any brush target, including track heads outside the scroller. */
  const brushLaneAt = React.useCallback((target: EventTarget | null, clientY: number): number => {
    const lane = target instanceof Element ? target.closest<HTMLElement>('[data-lane-index]')?.dataset.laneIndex : null;
    const index = lane == null ? NaN : Number(lane);
    return Number.isFinite(index) ? index : laneAtY(clientY);
  }, [laneAtY]);

  /** Brush right gesture, captured at the timeline root so heads, clips and empty rows share one state machine. */
  const startBrushRight = React.useCallback((e: React.PointerEvent) => {
    if (!playable || !(e.target instanceof Element) || !e.target.closest('[data-lane-index], .tl-scroll')) return;
    e.preventDefault();
    e.stopPropagation();
    const startLane = brushLaneAt(e.target, e.clientY);
    const clip = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-block-id]') : null;
    const block = clip ? blockById.get(clip.dataset.blockId ?? '') ?? null : null;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragged = false;
    const muted = new Set<number>();
    const move = (ev: PointerEvent): void => {
      if (!dragged && Math.abs(ev.clientX - startX) < PAN_THRESHOLD_PX && Math.abs(ev.clientY - startY) < PAN_THRESHOLD_PX) return;
      dragged = true;
      const lane = brushLaneAt(ev.target, ev.clientY);
      for (let i = Math.min(startLane, lane); i <= Math.max(startLane, lane); i += 1) {
        const track = tracks[i];
        if (track?.muted && track.docIndex != null) muted.add(track.docIndex);
      }
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      if (brushCancelRef.current === cancel) brushCancelRef.current = null;
    };
    const cancel = (): void => cleanup();
    const up = (): void => {
      cleanup();
      if (dragged) {
        if (!muted.size) return;
        if (onEditOps) {
          void onEditOps([...muted].map((track) => ({ op: 'track' as const, track, field: 'muted' as const, value: false })), 'history.stepTrackFlag')
            .then((err) => { if (err) setNotice(err); });
        } else {
          for (const track of tracks) if (track.docIndex != null && muted.has(track.docIndex)) toggleTrack(track, 'muted');
        }
        return;
      }
      if (block) {
        const track = tracks.find((tr) => tr.blocks.some((b) => b.id === block.id));
        if (!track?.locked && block.clipId) void onRemove?.(block).then((err) => { if (err) setNotice(err); });
        return;
      }
      const now = performance.now();
      const last = brushRightClickRef.current;
      if (last && last.lane === startLane && now - last.at < 450) {
        const track = tracks[startLane];
        if (track) toggleTrack(track, 'muted');
        brushRightClickRef.current = null;
      } else brushRightClickRef.current = { lane: startLane, at: now };
    };
    brushCancelRef.current = cancel;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  }, [playable, brushLaneAt, allBlocks, tracks, onEditOps, toggleTrack, onRemove, setNotice]);

  /** Brush mode: left paints a run of the remembered source. */
  const startBrush = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !onBrushPlace || !playable) return;
    e.preventDefault();
    e.stopPropagation();
    if (!brushAsset) { setNotice(t('timeline.brushNeedAsset')); return; }
    const hit = laneHitAtY(e.clientY);
    const target = hit.lane >= 0 && hit.lane < tracks.length ? tracks[hit.lane] : null;
    if (target?.locked) { setNotice(t('timeline.trackLocked')); return; }
    const startX = e.clientX;
    const startY = e.clientY;
    const startMs = Math.max(0, dropAt(msAtClientX(e.clientX)).ms);
    const durationMs = dropDurMsOf(brushAsset);
    let direction: 0 | -1 | 1 = 0;
    let run = { atMs: startMs, count: 1 };
    let dragged = false;
    let lastEv: PointerEvent | null = null;
    const show = (ev: PointerEvent): void => {
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      const currentMs = msAtClientX(ev.clientX);
      if (!direction && Math.abs(currentMs - startMs) >= durationMs) direction = currentMs < startMs ? -1 : 1;
      if (direction) {
        const distance = (currentMs - startMs) * direction;
        if (distance >= 0) run = brushStroke(startMs, startMs + direction * distance, durationMs);
      }
      setBrushGhosts(Array.from({ length: run.count }, (_, i) => ({
        startMs: run.atMs + i * durationMs,
        endMs: run.atMs + (i + 1) * durationMs,
        laneIndex: hit.lane,
      })));
    };
    const edge = edgeAutoScroll(scrollRef, () => { if (lastEv) show(lastEv); });
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      edge.stop();
      if (brushCancelRef.current === cancel) brushCancelRef.current = null;
    };
    const cancel = (): void => { cleanup(); setBrushGhosts(null); };
    const move = (ev: PointerEvent): void => {
      lastEv = ev;
      show(ev);
      edge.at(ev.clientX);
    };
    const up = (): void => {
      cleanup();
      setBrushGhosts(null);
      void onBrushPlace(brushAsset, hit, run.atMs, run.count).then((err) => { if (err) setNotice(err); });
    };
    brushCancelRef.current = cancel;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  }, [playable, onBrushPlace, brushAsset, laneHitAtY, tracks, dropAt, msAtClientX, t]);

  /**
   * Empty lane space: only the gesture the tool is authorized for runs here. Everything else keeps the old
   * seek / marquee behaviour.
   */
  const startEmptyLanePress = React.useCallback((e: React.PointerEvent) => {
    const gesture = toolGesture(mode, 'lane-empty');
    if (gesture === 'text') {
      if (e.button !== 0) return;
      e.preventDefault();
      if (!captionRow || !onAddCaption) { setNotice(t('timeline.toolUnavailable.text')); return; }
      const at = Math.max(0, msAtClientX(e.clientX));
      void onAddCaption(captionRow.src, at).then((err) => { if (err) setNotice(err); });
      return;
    }
    if (gesture === 'paint') { startBrush(e); return; }
    return startMarquee(e);
  }, [mode, tracks, laneAtY, msAtClientX, setSelected, captionRow, onAddCaption, setNotice, t, startBrush, startMarquee]);

  /* what the app's chat points at: read in the memoized rows and heads (they rebuild only when it changes) */
  const chatTrack = chat?.track ?? null;
  const chatClip = chat?.clip ?? null;
  const chatDraft = chat?.draft ?? null;
  /* read through a ref: the clips' nodes are kept between renders (clipElements) */
  const hoverBlockRef = React.useRef(onHoverBlock);
  hoverBlockRef.current = onHoverBlock;

  /* rows and clips are memoized: they change with the film, the zoom or the selection, not with every playback tick */
  const selectedLanes = React.useMemo(() => {
    const lanes = new Set<string>();
    for (const track of tracks) {
      if (track.blocks.some((b) => selected.includes(b.id))) lanes.add(track.lane);
    }
    return lanes;
  }, [tracks, selected]);

  /* each head's element is kept while nothing it shows changes (as the clips' are, see clipElements): the heads drawn
     follow the scroll, and rebuilding every one of them each time rendered all their buttons and tooltips again */
const headElements = React.useMemo(() => new Map<string, { pose: string; node: React.ReactElement }>(), [
  tracks, t, onEditBlocks, startLaneReorder, toggleTrack, openHeadMenu, solo, onResizeTrack, sourcePatch, levels,
]);
  /** The head column (outside the scroller, so drawn apart from the rows). */
  const heads = React.useMemo(() => tracks.map((track, laneIndex) => {
    const h = rowH(track);
    const liftingHead = laneOrder?.fromLane === laneIndex;
    const canReorder = Boolean(onEditBlocks && track.docIndex != null);
    const canToggle = Boolean(onEditBlocks && (track.docIndex != null || track.blocks.some((b) => b.loc)));
    const lit = selectedLanes.has(track.lane);
    const targeted = targetLane === track.lane;
    /* far from the view, only its place (the one being dragged keeps all of it) */
    if (((laneIndex < nearFirst || laneIndex > nearLast) && !liftingHead) || track.folded) {
      return <div key={track.lane} style={{ marginTop: GAP, height: h, background: laneTone(track, lit) }} />;
    }
    /* the main track is marked by its look (its band) and its hover title, not by a name or a badge that reads as a switch */
    const mainHead = Boolean(track.main) && track.index === 1;
    /* the track a pill hovered in the app's chat points at */
    const chatLit = chatTrack != null && track.docIndex === chatTrack;
    /* what the head shows: its own marks, and the source monitor's patch beside them (lib/track-head) */
    const head = trackHeadState({
      role: track.role,
      badge: track.badge ?? '',
      locked: track.locked,
      hidden: track.hidden,
      patched: track.docIndex == null ? null
        : sourcePatch?.video === track.docIndex ? 'video'
          : sourcePatch?.audio === track.docIndex ? 'audio'
            : null,
    });
    const pose = `${liftingHead}:${lit}:${targeted}:${chatLit}:${head.patched ?? ''}`;
    const cached = headElements.get(track.lane);
    if (cached?.pose === pose) return cached.node;
    const node = (
      /* each head is its own block with gaps between, matching its row one to one */
      <div
        key={track.lane}
        className="relative grid w-full items-center justify-items-center px-0.5"
        data-lane-index={laneIndex}
        data-lane-reorder={canReorder ? '1' : '0'}
        data-lane-target={targeted ? '1' : '0'}
        data-lane-type={track.kind}
        data-lane-on={lit ? '1' : '0'}
        data-chat-lit={chatLit ? '' : undefined}
        data-lane-hidden={track.hidden ? '1' : '0'}
        data-lane-locked={track.locked ? '1' : '0'}
        data-lane-muted={track.muted ? '1' : '0'}
        /* the source patched to this track: its own mark, apart from the ring of the targeted track */
        data-lane-patch={head.patched ?? undefined}
        onPointerDown={(e) => startLaneReorder(e, laneIndex)}
        onContextMenu={(e) => openHeadMenu(e, track)}
        title={mainHead ? t('timeline.mainTrack') : undefined}
        data-main-track={mainHead ? '' : undefined}
        style={{
          marginTop: GAP,
          height: h,
          /* what the row holds on the left, a label; the patch and the level beside it; its switches after it,
             each in its own column */
          gridTemplateColumns: `24px 4px 8px 6px repeat(${solo ? 4 : 3}, minmax(0, 1fr))`,
          background: laneTone(track, lit),
          boxShadow: chatLit ? CHAT_RING : undefined,
          opacity: liftingHead ? 0.45 : 1,
          cursor: canReorder ? (liftingHead ? 'grabbing' : 'grab') : undefined,
        }}
      >
        <span className="flex min-w-0 items-center gap-1">
          {/* its name as editors number tracks: no title of its own */}
          <LaneMark track={track} />
        </span>
        <span aria-hidden />
        {/* the source patched to this track: its own mark, apart from the ring of the targeted track */}
        {head.patched ? <TrackPatchMark side={head.patched} /> : <span aria-hidden />}
        {/* the programme's level on a sound track: the whole film's mix, not this track's own */}
        {head.showLevel ? <TrackLevelBar levels={levels} /> : <span aria-hidden />}
        {onEditBlocks ? <>
        <TrackHeadButton
          label={track.locked ? t('timeline.unlockTrack') : t('timeline.lockTrack')}
          active={Boolean(track.locked)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'locked')}
        >
          {track.locked ? <Lock size={HEAD_ICON_H} /> : <LockOpen size={HEAD_ICON_H} />}
        </TrackHeadButton>
        <TrackHeadButton
          label={track.hidden ? t('timeline.showTrack') : t('timeline.hideTrack')}
          active={Boolean(track.hidden)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'hidden')}
        >
          {track.hidden ? <EyeOff size={HEAD_ICON_H} /> : <Eye size={HEAD_ICON_H} />}
        </TrackHeadButton>
        {/* a track of pages has no sound to mute (its place is kept, so the heads line up) */}
        {track.role === 'mg' ? <span aria-hidden /> : <TrackHeadButton
          /* "original sound" is footage's own; a sound track is just muted */
          label={track.role === 'video'
            ? t(track.muted ? 'timeline.unmuteTrack' : 'timeline.muteTrack')
            : t(track.muted ? 'timeline.unmuteSoundTrack' : 'timeline.muteSoundTrack')}
          active={Boolean(track.muted)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'muted')}
        >
          {/* heard or not: a speaker, or one crossed out */}
          {track.muted ? <VolumeX size={HEAD_ICON_H} /> : <Volume2 size={HEAD_ICON_H} />}
        </TrackHeadButton>}
        </> : null}
        {/* solo: Studio's playback only; a track of pages has no sound (its place is kept) */}
        {solo ? (track.role === 'mg' || track.docIndex == null ? <span aria-hidden /> : (
          <SoloButton on={solo.tracks.has(track.docIndex)} onToggle={(only) => solo.onToggle(track.docIndex!, only)} />
        )) : null}
        {onResizeTrack && track.docIndex != null ? <TrackResizeHandle height={h} onResize={(height, done) => onResizeTrack(track, height, done)} /> : null}
      </div>
    );
    headElements.set(track.lane, { pose, node });
    return node;
  }), [tracks, t, laneOrder, onEditBlocks, startLaneReorder, toggleTrack, selectedLanes, openHeadMenu, chatTrack, targetLane, solo, onResizeTrack, nearFirst, nearLast, headElements, sourcePatch, levels]);

  /* row backgrounds are fixed to the view and only follow vertical scroll; the clips move horizontally above them */
  const laneSkins = React.useMemo(() => tracks.map((track) => (
    <div
      key={track.lane}
      style={{
        marginTop: GAP,
        height: rowH(track),
        background: laneTone(track, selectedLanes.has(track.lane)),
      }}
    />
  )), [tracks, selectedLanes]);

  /* thumbnails only within a screen either side of the view (BlockThumbs visiblePx), rounded to whole screens so the
     window changes, and clips rebuild, only every screen of scrolling */
  const screenPx = Math.max(1, view.width);
  const screenIndex = Math.floor(view.left / screenPx);
  const thumbWindow = React.useMemo(
    () => ({ from: (screenIndex - 1) * screenPx, to: (screenIndex + 2) * screenPx }),
    [screenIndex, screenPx],
  );
  // Reuse untouched clip elements while dragging. A pointer frame should update
  // the moved clips and landing guides, not every thumbnail and waveform.
  /* selection, marquee and the thumbnail window are not dependencies: they change how a few clips look, and those
     clips' pose changes with them (see `pose`); handlers read the selection from a ref */
  /** A press on a clip's edge or on a cut selects the clip (with its linked clips; ⌥ alone) unless it is selected. */
  const pickForTrim = React.useCallback((e: React.PointerEvent, block: TimelineBlock) => {
    if (e.button !== 0 || selectedRef.current.includes(block.id)) return;
    setSelected(withLinked([block.id], e.altKey));
  }, [setSelected, withLinked]);
  /* ── speed: Speed in the clip's right-click menu turns the selected clips' edges into speed handles (lib/clip-speed),
     until Esc, a click anywhere else, Speed again or another selection ── */
  const selectedKey = selected.join('|');
  /** The selection the speed handles are on. */
  const [speedFor, setSpeedFor] = React.useState<string | null>(null);
  const speedOn = speedFor != null && speedFor === selectedKey;
  React.useEffect(() => { if (speedFor != null && speedFor !== selectedKey) setSpeedFor(null); }, [speedFor, selectedKey]);
  const cancelDrag = drag.cancel;
  React.useEffect(() => {
    if (!speedOn) return undefined;
    /* before the timeline's own Esc (which clears the selection): this one ends the speed alone, and a handle pressed
       but not yet dragged with it. Not while a menu, a popover or a dialog is open: that Esc is theirs */
    const onKey = (e: KeyboardEvent) => {
      if (scrollRef.current?.closest('[inert]')) return;
      if (e.key !== 'Escape' || inHandRef.current || isTypingTarget(e.target) || inHostPanel(e.target)) return;
      if (document.querySelector('[data-popover-panel], [role="menu"], [role="listbox"], [role="dialog"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelDrag();
      setSpeedFor(null);
    };
    /* not a press in a menu (Speed there turns it off), nor the right-click that opens the clip's menu (which shows it
       on) */
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (scrollRef.current?.closest('[inert]') || el?.closest?.('[data-speed-handle], [data-work-mode], [role="menu"]')) return;
      if (e.button === 2 && el?.closest?.('[data-block-id]')) return;
      setSpeedFor(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [speedOn, cancelDrag]);

  /* ── the clip under the pointer: its fade handles show on it alone, selected or not ── */
  const [pointedBlock, setPointedBlock] = React.useState<string | null>(null);

  /* ── an effect dragged out of the catalogue (E-08), held over a clip ──
     Which clip, and whether that clip takes the effect: the same rule the catalogue lists by (canAddEffectTo). A clip
     that refuses it never has `preventDefault` called, so the browser draws the forbidden cursor and no drop event
     arrives — nothing is written and no undo step is made. */
  const [effectOver, setEffectOver] = React.useState<{ blockId: string; ok: boolean } | null>(null);
  const effectDragOver = React.useCallback((e: React.DragEvent, block: TimelineBlock): void => {
    if (!onDropEffect || !acceptsEffectDrag(e.dataTransfer)) return;
    /* an effect is not a project file: the asset preview under the tracks must not answer this drag */
    e.stopPropagation();
    const kind = effectMediaKindOf(block);
    const effectId = peekEffectDrag()?.effectId ?? '';
    const ok = kind != null && effectId.length > 0 && canAddEffectTo(effectId, kind);
    setEffectOver((cur) => (cur && cur.blockId === block.id && cur.ok === ok ? cur : { blockId: block.id, ok }));
    if (!ok) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, [onDropEffect]);
  const effectDragLeave = React.useCallback((block: TimelineBlock): void => {
    if (!onDropEffect) return;
    setEffectOver((cur) => (cur && cur.blockId === block.id ? null : cur));
  }, [onDropEffect]);
  const effectDropOn = React.useCallback((e: React.DragEvent, block: TimelineBlock): void => {
    if (!onDropEffect || !acceptsEffectDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setEffectOver(null);
    const payload = readEffectDrag(e.dataTransfer);
    /* the drag's own payload is done with, whether or not this clip took it (its `dragend` never reaches here) */
    clearEffectDrag();
    const kind = effectMediaKindOf(block);
    if (!payload || !block.loc || !kind) return;
    if (!canAddEffectTo(payload.effectId, kind)) return;
    onDropEffect(block.loc, payload.effectId);
  }, [onDropEffect]);

  /* ── a transition card held over a cut (M2-6) ──
     A transition is not added to a clip's chain: it is put on the **edit point** between two clips, through the very
     `onTransition` the cut's own menu uses (M2-3's planner, one edit and one undo step). The cut is the one nearest the
     pointer on the row under it, within a few pixels — the same reach a fade's drop uses. Held anywhere else the clip
     refuses it: `preventDefault` is never called, so the browser draws the forbidden cursor and no drop arrives. */
  const [transitionOver, setTransitionOver] = React.useState<{ blockId: string; cut: CutRef } | null>(null);
  const cutUnderPointer = React.useCallback((e: React.DragEvent): CutRef | null => {
    if (!onTransition || pxPerMs <= 0) return null;
    const row = tracks[laneHitAtY(e.clientY).lane];
    if (row?.docIndex == null) return null;
    return cutNear(modelRef.current, row.docIndex, dropMsAtClientX(e.clientX), 24 / pxPerMs);
  }, [onTransition, tracks, laneHitAtY, dropMsAtClientX, pxPerMs]);
  /** True when this drag is a transition's: the caller then leaves the effect handler out of it. */
  const transitionDragOver = React.useCallback((e: React.DragEvent, block: TimelineBlock): boolean => {
    if (!acceptsTransitionDrag(e.dataTransfer)) return false;
    /* neither an effect nor a project file: the asset preview under the tracks must not answer this drag */
    e.stopPropagation();
    const cut = cutUnderPointer(e);
    setTransitionOver(cut ? { blockId: block.id, cut } : null);
    if (!cut) return true;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    return true;
  }, [cutUnderPointer]);
  const transitionDropOn = React.useCallback((e: React.DragEvent, block: TimelineBlock): boolean => {
    if (!acceptsTransitionDrag(e.dataTransfer)) return false;
    e.preventDefault();
    e.stopPropagation();
    const cut = cutUnderPointer(e);
    setTransitionOver((cur) => (cur && cur.blockId === block.id ? null : cur));
    const payload = readTransitionDrag(e.dataTransfer);
    /* the drag's own payload is done with, whether or not a cut took it (its `dragend` never reaches here) */
    clearTransitionDrag();
    if (!payload || !cut) return true;
    void onTransition?.({ kind: 'add', type: payload.kind, cut }).then((err) => { if (err) setDropError(err); });
    return true;
  }, [cutUnderPointer, onTransition]);

  /* ── fades: the handles at each clip's ends that set them (lib/clip-fade) ── */
  const fadesRef = React.useRef(fades);
  fadesRef.current = fades;
  /** A fade handle in hand: the clips it sets (with those linked at the same edge), which edge, how long, whose. */
  const [fadeDrag, setFadeDrag] = React.useState<{ ids: readonly string[]; block: string; edge: FadeEdge; ms: number } | null>(null);
  /** A clip's fades as drawn: its own, or the one in hand. */
  const fadeOfBlock = React.useCallback((b: TimelineBlock): FadeMs => {
    const own = (b.clipId ? fades?.get(b.clipId) : undefined) ?? [0, 0];
    if (!fadeDrag || !fadeDrag.ids.includes(b.id)) return own;
    const len = b.endMs - b.startMs;
    return fadeDrag.edge === 'in' ? [Math.min(fadeDrag.ms, len - own[1]), own[1]] : [own[0], Math.min(fadeDrag.ms, len - own[0])];
  }, [fades, fadeDrag]);
  /**
   * A fade handle pressed: dragged inward the fade gets longer, on the frame grid, never past the other fade; on release
   * it is written for the clip, the clips linked to it and those selected with it (⌥: it alone), in one step. A selection
   * need not share edges: each clip fits the fade to its own length.
   */
  const startFade = React.useCallback((e: React.PointerEvent, block: TimelineBlock, edge: FadeEdge) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditOps || !block.clipId) return;
    e.preventDefault();
    pickForTrim(e, block);
    const blocks = tracks.flatMap((tr) => tr.blocks);
    const locked = new Set(tracks.filter((tr) => tr.locked).flatMap((tr) => tr.blocks.map((b) => b.id)));
    const groupIds = e.altKey ? [block.id] : [...new Set([...withLinked([block.id]), ...selected])];
    const going = groupIds
      .map((id) => blocks.find((b) => b.id === id))
      .filter((b): b is TimelineBlock => Boolean(b?.clipId && !locked.has(b.id)));
    const fadeOf = (b: TimelineBlock): FadeMs => fadesRef.current?.get(b.clipId!) ?? [0, 0];
    const own = fadeOf(block);
    const other = edge === 'in' ? own[1] : own[0];
    const frame = frameMs(1, fps);
    let ms = edge === 'in' ? own[0] : own[1];
    const ids = going.map((b) => b.id);
    setFadeDrag({ ids, block: block.id, edge, ms });
    /* the dot sits a few px inside the clip's end: a hand that shakes on it must not set a fade that long */
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      ms = fadeFromPointer(edge, dropMsAtClientX(ev.clientX), block, other, frame);
      setFadeDrag({ ids, block: block.id, edge, ms });
    };
    const up = (event: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setFadeDrag(null);
      if (!moved || event.type === 'pointercancel') return;
      const asClip = (b: TimelineBlock) => ({
        id: b.clipId!,
        startMs: b.startMs,
        endMs: b.endMs,
        fade: fadeOf(b),
        manual: (b.clipId ? fadeManuals?.get(b.clipId) : undefined) ?? null,
      });
      /* a selection's clips are rarely aligned: no edge tolerance, each fits the fade to its own length */
      const edits = fadeEdits(edge, ms, asClip(block), going.filter((b) => b.id !== block.id).map(asClip), Number.POSITIVE_INFINITY);
      if (edits.length) void onEditOps([{ op: 'props', edits }], 'history.stepFade').then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditOps, pickForTrim, tracks, withLinked, fps, dropMsAtClientX]);

  /* ── crossfade ramps: the two hands on a same-track overlap's ramps (lib/crossfade-view, CrossfadeOverlay) ── */
  /** A ramp in hand: the crossfade's key, which ramp (one side, or a narrow overlap's band = both sides), and the fade
      both sides get while the hand is on it. */
  const [rampDrag, setRampDrag] = React.useState<{ key: string; edge: RampEdge; ms: number } | null>(null);
  /**
   * A ramp handle pressed: dragged inward both clips' fades at the overlap grow (the outgoing one's out, the incoming
   * one's in), on release written together in one step; dragged back to its end they are written as `[0, 0]`, a hard
   * crossfade the runtime's auto rule cannot take back. The band of an overlap too narrow for the two hands drags both
   * sides at once.
   */
  const startCrossfadeRamp = React.useCallback((e: React.PointerEvent, crossfade: TrackCrossfade, edge: RampEdge) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditOps) return;
    e.preventDefault();
    const frame = frameMs(1, fps);
    const msAt = (atX: number) => edge === 'both'
      ? bandMsAt(crossfade, dropMsAtClientX(atX), frame)
      : rampMsAt(crossfade, edge, dropMsAtClientX(atX), frame);
    let ms = edge === 'both' ? msAt(e.clientX) : edge === 'out' ? crossfade.aOutMs : crossfade.bInMs;
    let x = e.clientX;
    setRampDrag({ key: crossfade.key, edge, ms });
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      x = ev.clientX;
      ms = msAt(x);
      setRampDrag({ key: crossfade.key, edge, ms });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setRampDrag(null);
      if (!moved) return;
      const op = fadeOp(edge === 'both'
        ? bandFadeEdits(crossfade, dropMsAtClientX(x), frame)
        : rampFadeEdits(crossfade, edge, dropMsAtClientX(x), frame));
      if (op) void onEditOps([op], 'history.stepFade').then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditOps, fps, dropMsAtClientX]);

  /* ── the crossing along the time axis: the grip at an overlap's middle moves both of its ends (shift, no modifier) ── */
  /** The crossing in hand: its key and how far the hand has moved, drawn but not written until it is let go. */
  const [shiftDrag, setShiftDrag] = React.useState<{ key: string; deltaMs: number } | null>(null);
  /** The neighbour before B on its film track: a shift left may not eat into it. */
  const shiftFloorOf = React.useCallback((crossfade: TrackCrossfade): number | undefined => {
    if (crossfade.track == null) return undefined;
    const before = tracks
      .filter((tr) => tr.docIndex === crossfade.track)
      .flatMap((tr) => tr.blocks)
      .filter((b) => b.clipId && b.clipId !== crossfade.a && b.clipId !== crossfade.b && b.endMs <= crossfade.bStartMs + 1)
      .reduce((most, b) => Math.max(most, b.endMs), Number.NEGATIVE_INFINITY);
    return Number.isFinite(before) ? before : undefined;
  }, [tracks]);
  /**
   * A crossing grip pressed: dragged sideways both ends of the overlap move by the same amount, the fades riding with
   * them. `pointermove` only redraws; one `props` op is written on release (one undo step), and a drag with no room
   * writes nothing at all.
   */
  const startCrossfadeShift = React.useCallback((e: React.PointerEvent, crossfade: TrackCrossfade) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditOps) return;
    e.preventDefault();
    const frame = frameMs(1, fps);
    const at = dropMsAtClientX(e.clientX);
    const floor = shiftFloorOf(crossfade);
    let delta = 0;
    let x = e.clientX;
    setShiftDrag({ key: crossfade.key, deltaMs: 0 });
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      x = ev.clientX;
      delta = dropMsAtClientX(x) - at;
      setShiftDrag({ key: crossfade.key, deltaMs: delta });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setShiftDrag(null);
      if (!moved) return;
      const edits = shiftCrossfadeEdits(crossfade, delta, frame, floor == null ? {} : { minStartMs: floor });
      if (edits.length) void onEditOps([{ op: 'props', edits }], 'history.stepCrossfadeShift').then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditOps, fps, dropMsAtClientX, shiftFloorOf]);

  /* ── the tension of the ramps: the dot at each ramp's middle (lib/crossfade-view, CrossfadeOverlay) ── */
  /** The dot in hand: which crossfade, and the tensions both ramps show while it is dragged. */
  const [curveDrag, setCurveDrag] = React.useState<{ key: string; tensions: RampTensions } | null>(null);
  /** A tension dot's context menu: the two curves it offers (lib/crossfade-view `menuTensions`). */
  const [curveMenu, setCurveMenu] = React.useState<{ x: number; y: number; crossfade: TrackCrossfade; edge: FadeEdge } | null>(null);
  /** One tension write, as one edit and one undo step. */
  const writeTensions = React.useCallback((crossfade: TrackCrossfade, tensions: RampTensions) => {
    if (!onEditOps) return;
    const edits = rampCurveEdits(crossfade, tensions);
    if (!edits.length) return;
    void onEditOps([{ op: 'props', edits }], 'history.stepFade').then((err) => { if (err) setDropError(err); });
  }, [onEditOps]);
  /**
   * A tension dot pressed: dragged up and down it shapes its ramp — the dot is where that ramp sits at the overlap's
   * middle, so dragging it to a gain is a tension (`draggedTensions`). With the two tensions equal the sides are linked
   * and both take the drag (the pair stays complementary); ⇧ drags the crossing's level instead, ⌃ unlinks the pair so
   * that one ramp alone is shaped (the ramps are then dashed). ⌥-click, and a double click, straightens both.
   */
  const startCrossfadeCurve = React.useCallback((e: React.PointerEvent, crossfade: TrackCrossfade, edge: FadeEdge) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditOps) return;
    e.preventDefault();
    if (e.altKey) { writeTensions(crossfade, { in: 0, out: 0 }); return; }
    const rect = (e.currentTarget as HTMLElement).closest('[data-crossfade-overlay]')?.getBoundingClientRect();
    if (!rect || !(rect.height > 0)) return;
    const gainAt = (y: number) => Math.max(0, Math.min(1, 1 - (y - rect.top) / rect.height));
    const tensionsAt = (ev: PointerEvent) => draggedTensions(crossfade, edge, gainAt(ev.clientY), {
      shift: ev.shiftKey, unlink: ev.ctrlKey || ev.metaKey,
    });
    let moved = false;
    let last: PointerEvent | null = null;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - e.clientY) < 2) return;
      moved = true;
      last = ev;
      setCurveDrag({ key: crossfade.key, tensions: tensionsAt(ev) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setCurveDrag(null);
      if (!moved || !last) return;
      writeTensions(crossfade, tensionsAt(last));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditOps, writeTensions]);
  const openCurveMenu = React.useCallback((event: React.MouseEvent, crossfade: TrackCrossfade, edge: FadeEdge) => {
    setCurveMenu({ x: event.clientX, y: event.clientY, crossfade, edge });
  }, []);
  const curveMenuItems = React.useMemo((): ContextMenuEntry[] => (curveMenu ? [
    {
      id: 'crossfade-smooth',
      label: t('timeline.crossfadeSmooth'),
      onSelect: () => writeTensions(curveMenu.crossfade, menuTensions(curveMenu.edge, 'smooth')),
    },
    {
      id: 'crossfade-single',
      label: t('timeline.crossfadeSingle'),
      onSelect: () => writeTensions(curveMenu.crossfade, menuTensions(curveMenu.edge, 'single')),
    },
  ] : []), [curveMenu, t, writeTensions]);

  /* ── the clip disc: ⇧-click a clip (⌘/Ctrl keeps the old add-or-take-away). lib/gesture-intent decides that this
     press is the disc (and when it is not: a drag, a locked track, a project being written); lib/clip-commands is what
     it shows and calls. It opens on release, never on a press that turned into a drag — the move drag is started
     beside it, untouched. ── */
  const [disc, setDisc] = React.useState<{
    clicked: TimelineBlock;
    /** The clips the sectors act on: the selection the press left. */
    blocks: readonly TimelineBlock[];
    locked: boolean;
    at: { x: number; y: number };
    /** The press point inside the clip, so the disc stays over it as the view scrolls. */
    dx: number; dy: number;
  } | null>(null);
  const closeDisc = React.useCallback(() => setDisc(null), []);
  /**
   * What lib/clip-commands reads about a selection: the disc's context and the clip keys' (Settings › Keyboard
   * shortcuts, the `clip-*` actions) are the same one, so the two cannot drift. `clicked` is the clip the disc was
   * pressed on, or the first picked (a key has no press).
   */
  const clipCtxOf = React.useCallback((blocks: readonly TimelineBlock[], clicked: TimelineBlock | undefined, locked: boolean): ClipCommandContext & { values: { speed: number; volume: number } } => ({
    blocks,
    clicked,
    locked,
    transcribing: Boolean(transcribingSrc && clicked?.src === transcribingSrc),
    subtitleBusy: Boolean(transcribingSrc),
    values: { speed: clicked?.speed ?? 1, volume: clicked ? volumeOf(clicked) : 1 },
  }), [transcribingSrc]);
  /** The disc's context, for as long as it is up (its panels start at these values). */
  const discCtx = React.useMemo(() => (disc ? clipCtxOf(disc.blocks, disc.clicked, disc.locked) : null), [disc, clipCtxOf]);
  /** The disc's centre, kept inside the window: its radius plus air from every edge. */
  const discPoint = React.useCallback((x: number, y: number) => ({
    x: Math.min(Math.max(x, DISC_EDGE), Math.max(DISC_EDGE, window.innerWidth - DISC_EDGE)),
    y: Math.min(Math.max(y, DISC_EDGE), Math.max(DISC_EDGE, window.innerHeight - DISC_EDGE)),
  }), []);
  /** Where the disc's centre is now, over the same point of the clip; null once the clip is out of sight. */
  const discAnchor = React.useCallback((blockId: string, dx: number, dy: number) => () => {
    const host = scrollRef.current;
    if (!host) return null;
    const escaped = typeof CSS === 'undefined' ? blockId.replace(/"/g, '\\"') : CSS.escape(blockId);
    const el = host.querySelector(`[data-block-id="${escaped}"]`);
    if (!(el instanceof HTMLElement)) return null;
    const rect = el.getBoundingClientRect();
    const box = host.getBoundingClientRect();
    if (rect.right < box.left || rect.left > box.right || rect.bottom < box.top || rect.top > box.bottom) return null;
    return discPoint(rect.left + dx, rect.top + dy);
  }, [discPoint]);
  /* the disc's commands call the same functions the clip's menu does (lib/clip-commands is only the shape) */
  const toggleSpeed = React.useCallback(() => setSpeedFor(speedOn ? null : selectedKey), [speedOn, selectedKey]);
  const runDuplicate = React.useCallback((blocks: readonly TimelineBlock[]) => {
    void onDuplicate?.(blocks.filter((b) => b.clipId));
  }, [onDuplicate]);
  /** A volume on one clip, or the selection moved by the same dB. */
  const runVolume = React.useCallback((blocks: readonly TimelineBlock[], volume: number, reference?: TimelineBlock) => {
    if (!onEditBlocks) return;
    const ref = reference ?? blocks.find(hasVolume);
    if (!ref) return;
    const ids = new Set(blocks.map((b) => b.id));
    const group = tracksNowRef.current.flatMap((tr) => tr.blocks)
      .filter((b) => ids.has(b.id) && hasVolume(b) && Boolean(b.loc));
    const edits = group.length > 1
      ? volumeGroupEdits(group, volumeToDb(volume) - volumeToDb(volumeOf(ref)))
      : [volumeEdit(ref, volume)].filter((one): one is ClipEdit => Boolean(one));
    if (edits.length) void onEditBlocks(edits);
  }, [onEditBlocks]);
  /**
   * The gain dot under a sound clip (FL Studio's clip gain handle): a vertical drag moves the whole clip by dB — the
   * constant `volume`, or every point of its `volumeCurve` by the same amount, so the shape is kept. A clip picked with
   * others (a box drawn over them, ⇧-clicks) moves them all by that same dB, keeping the levels between them; their
   * waveforms and the sound bands redraw with the hand (`gainLive`). One edit on release, one undo step.
   */
  const [gainTip, setGainTip] = React.useState<{ id: string; text: string } | null>(null);
  /** The gain drag in hand: which clips it moves, and by how many dB they are drawn now (before it is written). */
  const [gainLive, setGainLive] = React.useState<{ ids: ReadonlySet<string>; db: number } | null>(null);
  const startGainDot = React.useCallback((e: React.PointerEvent, block: TimelineBlock) => {
    if (e.button !== 0 || !block.clipId) return;
    e.preventDefault();
    e.stopPropagation();
    const row = tracks.find((tr) => tr.blocks.some((one) => one.id === block.id));
    if (row?.locked || !(onEditBlocks || onEditOps)) {
      if (row?.locked) setNotice(t('timeline.trackLocked'));
      return;
    }
    /* picked with others: the drag moves the whole picked set of sounds (a sound clip is one with a volume) */
    const group = selectedRef.current.includes(block.id)
      ? tracks.flatMap((tr) => tr.blocks).filter((one) => selectedRef.current.includes(one.id) && Boolean(one.clipId) && hasVolume(one) && !one.cue)
      : [];
    const moving = group.length > 1 ? group : [block];
    const ids = new Set(moving.map((one) => one.id));
    const startY = e.clientY;
    const base = volumeOf(block);
    const baseDb = volumeToDb(base);
    let delta = 0;
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      /* 1.5 dB per 10 px, on the curve editor's 0.1 dB steps, capped to the project's −60…+12 dB */
      const db = Math.min(12, Math.max(-60, Math.round((baseDb + (startY - ev.clientY) * 0.15) * 10) / 10));
      delta = Math.round((db - baseDb) * 10) / 10;
      setGainLive({ ids, db: delta });
      setGainTip({ id: block.id, text: volumeText(dbToVolume(db)) + (moving.length > 1 ? ` ×${moving.length}` : '') });
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setGainTip(null);
      setGainLive(null);
      if (!delta) return;
      const plain: ClipEdit[] = [];
      const edits: PropEdit[] = [];
      for (const one of moving) {
        const curve = keyframeClipOf?.(one)?.volumeCurve ?? null;
        if (Array.isArray(curve) && curve.length && one.clipId) {
          edits.push(volumeCurveEdit(one.clipId, shiftCurve(curve, delta)));
          continue;
        }
        const edit = volumeEdit(one, volumeAfterDb(volumeOf(one), delta));
        if (edit) {
          plain.push(edit);
          if (one.clipId) edits.push({ clip: one.clipId, prop: edit.prop, value: edit.value as number });
        }
      }
      /* 普通 volume 与 volumeCurve 放进同一个 props op：一次提交，一次撤销全部还原 */
      if (edits.length && onEditOps) {
        void onEditOps([{ op: 'props', edits }], 'history.stepVolumeCurve')
          .then((err) => { if (err) setNotice(err); });
      } else if (plain.length && onEditBlocks) {
        void onEditBlocks(plain).then((err) => { if (err) setNotice(err); });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [tracks, onEditBlocks, onEditOps, keyframeClipOf, setNotice, t]);

  const discDeps = React.useMemo<ClipCommandDeps>(() => ({
    duplicate: async (blocks) => { runDuplicate(blocks); return null; },
    remove: (blocks) => { void magnetRemove(blocks); },
    toggleSpeed,
    ...(onOpenClipSettings ? { openPicture: onOpenClipSettings } : {}),
    setSpeed: (blocks, speed) => onEditBlocks?.(blocks.flatMap((b) => (b.loc ? [{ loc: b.loc, prop: 'speed', value: speed }] : []))),
    setVolume: runVolume,
    setVolumeCurve: (blocks, curve) => {
      if (!onEditOps) return;
      const edits = blocks.flatMap((b) => (b.clipId && hasVolume(b) ? [volumeCurveEdit(b.clipId, curve)] : []));
      if (edits.length) void onEditOps([{ op: 'props', edits }], 'history.stepVolumeCurve');
    },
    transcribeSubtitles: (block) => onTranscribeClip?.(block),
    cancelTranscription: onCancelTranscribeClip,
    /* an audio-node sector opens the same layer the floating bar's button did (变速 is the disc's own panel) */
    audioNodeAction: (action) => runToolbarAction(action),
  }), [runDuplicate, magnetRemove, toggleSpeed, onOpenClipSettings, onEditBlocks, runVolume, onEditOps, onTranscribeClip, onCancelTranscribeClip]);
  /** The disc's commands: the clip keys (the `clip-*` actions, Settings › Keyboard shortcuts) run the same table. */
  const clipCmds = React.useMemo(() => clipCommands(discDeps), [discDeps]);
  /**
   * The clip keys: a bound key runs the disc's own command on what is picked now (lib/clip-commands, the context the
   * disc shares). A command that cannot run right now, or nothing picked, is a no-op — the key says nothing; the disc's
   * sectors are where the reasons are shown. Speed and volume stay panels (a bare key carries no value), so they are
   * not among the `clip-*` actions.
   */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.defaultPrevented) return;
      if (scrollRef.current?.closest('[inert]')) return;
      if (isTypingTarget(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      const action = keyAction(e);
      if (!action || !action.startsWith('clip-')) return;
      const cmd = clipCmds.find((one) => one.id === action.slice('clip-'.length));
      if (!cmd || cmd.kind === 'panel') return;
      const picked = tracks.flatMap((tr) => tr.blocks).filter((b) => selected.includes(b.id) && b.loc);
      if (!picked.length) return;
      const ids = new Set(picked.map((b) => b.id));
      const locked = tracks.some((tr) => tr.locked && tr.blocks.some((b) => ids.has(b.id)));
      const ctx = clipCtxOf(picked, picked[0], locked);
      if (!cmd.state(ctx).enabled) return;
      e.preventDefault();
      cmd.run(ctx);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clipCmds, tracks, selected, clipCtxOf]);
  /**
   * A ⇧ (or ⌘/Ctrl) press on a clip, watched until it is let go: a press that dragged is a move (already started by
   * the caller), one that did not is the disc — unless ⌘/Ctrl kept the old add-or-take-away. Nothing here touches
   * the drag, so copying, swapping and linked moves are exactly as they were.
   */
  const beginDisc = React.useCallback((block: TimelineBlock, e: React.PointerEvent, ids: readonly string[]) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const dx = startX - rect.left;
    const dy = startY - rect.top;
    let moved = false;
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (Math.abs(ev.clientX - startX) >= DRAG_THRESHOLD_PX || Math.abs(ev.clientY - startY) >= DRAG_THRESHOLD_PX) {
        moved = true;
        stop();
      }
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      if (moved) return;
      const now = tracksNowRef.current;
      const blocks = now.flatMap((tr) => tr.blocks).filter((b) => ids.includes(b.id));
      if (!blocks.length) return;
      const locked = now.some((tr) => tr.locked && tr.blocks.some((b) => ids.includes(b.id)));
      setDisc({ clicked: block, blocks, locked, at: discPoint(ev.clientX, ev.clientY), dx, dy });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
  }, [discPoint]);

  /* the clip whose fade handles show: none while a box is drawn, clips are moved or trimmed, or a
     handle or line is in hand (its clip keeps its own until let go) */
  const hoveredBlock = marquee || drag.preview || fadeDrag ? null : pointedBlock;

  /* ── transitions: a mark over each, picked, resized by its edges, deleted (lib/transitions) ── */
  /** A transition's edge in hand: how long it is now. */
  const [transitionDrag, setTransitionDrag] = React.useState<{ key: string; durationMs: number } | null>(null);
  const startTransitionResize = React.useCallback((e: React.PointerEvent, tr: FilmTransition, side: 'start' | 'end') => {
    e.stopPropagation();
    if (e.button !== 0 || !onTransition) return;
    e.preventDefault();
    onPickTransition?.(tr.key);
    const frame = frameMs(1, fps);
    const was = tr.endMs - tr.startMs;
    let durationMs = was;
    const dip = tr.kind === 'dip-black' || tr.kind === 'dip-white';
    const move = (ev: PointerEvent) => {
      const p = dropMsAtClientX(ev.clientX);
      const raw = dip ? 2 * Math.abs(p - tr.cutMs) : side === 'start' ? tr.endMs - p : p - tr.startMs;
      durationMs = Math.max(frame, Math.round(raw / frame) * frame);
      setTransitionDrag({ key: tr.key, durationMs });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setTransitionDrag(null);
      if (Math.abs(durationMs - was) >= 1) void onTransition({ kind: 'resize', key: tr.key, durationMs }).then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onTransition, onPickTransition, fps, dropMsAtClientX]);

  /** Where a clip is drawn while a gesture or a drop changes it (null: where it is). */
  const placedOf = React.useCallback((id: string): { startMs: number; endMs: number; gone?: boolean } | null => {
    const live = drag.placedOf(id);
    if (live) return live;
    if (!assetHint?.ghosts.has(id)) return null;
    return assetHint.ghosts.get(id) ?? { startMs: 0, endMs: 0, gone: true };
  }, [drag.placedOf, assetHint]);
  const clipElements = React.useMemo(() => new Map<string, { pose: string; node: React.ReactElement }>(), [
    tracks, pxPerMs, waveUrl, mode, msAtClientX, onSplit,
    clipThumbs, posters, mediaTrouble, t, openBlockMenu, onEditBlocks, collapseIfClick, selectOne, setSelected,
    drag.start, drag.can, withLinked, runSplit, pickForTrim, startFade, onEditOps,
    beginDisc, editsLocked, onSfxMarquee,
    disc, prefs,
  ]);
  /* the pairs an authored transition mark already owns: no ramp handles there (CrossfadeOverlay) */
  const transitionKeys = React.useMemo(() => new Set((transitions ?? []).map((tr) => tr.key)), [transitions]);
  const laneIndexData = React.useMemo(()=>tracks.map(track=>({
    range:indexLane(track.blocks),
    touching:new Set(cutsOf(track.blocks).flatMap(([a,b])=>[a.id+':end',b.id+':start'])),
  })),[tracks]);
  const rows = React.useMemo(() => {
    /* the clips in hand — the dragged one and the selection moving with it — all float */
    const liftingIds = drag.preview
      ? new Set([drag.preview.id, ...drag.preview.moves.map((m) => m.id)])
      : null;
    const selectedSet=new Set(ringed);
    const pinned=new Set(selectedSet);
    liftingIds?.forEach(id=>pinned.add(id));
    drag.preview?.ghosts.forEach((_,id)=>pinned.add(id));
    assetHint?.ghosts.forEach((_,id)=>pinned.add(id));
    return tracks.map((track, laneIndex) => {
    const h = rowH(track);
    if (track.folded) return <div key={track.lane} aria-hidden style={{ marginTop: GAP, height: 0 }} />;
    const liftingHere = Boolean(liftingIds && track.blocks.some((b) => liftingIds.has(b.id)));
    /* a row far from the view keeps its place and its clips in hand, moving or selected (see rowsNear) */
    const near = laneIndex >= nearFirst && laneIndex <= nearLast;
    /* the edges another clip touches (`<id>:start` / `<id>:end`): their handles stay inside the clip */
    const {range,touching}=laneIndexData[laneIndex];
    const crop=view.width>0 && pxPerMs>0;
    const blocksInView=near ? range(crop ? thumbWindow.from/pxPerMs-1 : -Infinity,
      crop ? thumbWindow.to/pxPerMs+1 : Infinity,pinned) : range(Infinity,-Infinity,pinned);
    return (
      <div
        key={track.lane}
        data-lane-index={laneIndex}
        className="relative"
        style={{
          marginTop: GAP,
          width: '100%',
          height: h,
          /* no background here: it would scroll with the content (see laneSkins) */
          /* a hidden row shows grayed; a muted *sound* row keeps its colour and dims — its sound is out, its clips are
             still there to work on (the head's VolumeX alone was too easy to miss). A picture row's mute is only its own
             sound, so its picture is left alone. */
          filter: track.hidden ? 'grayscale(1)' : track.muted && track.kind === 'audio' ? 'opacity(0.55)' : undefined,
          /* the row with a lifted clip goes on top, or the rows below would cover the floating clip */
          zIndex: liftingHere ? 50 : undefined,
        }}
        /* right-click on empty space: the track menu at this time (clips stop their own right-clicks) */
        onContextMenu={(e) => openLaneMenu(e, track.lane)}
      >
          {blocksInView.map((block) => {
            /* while dragging, drawn where the preview says (film.html only updates after the write); a clip the edit
               takes out is drawn faint where it is */
            const placed = placedOf(block.id);
            const gone = Boolean(placed?.gone);
            const live = placed && !gone ? placed : null;
            const startMs = live?.startMs ?? block.startMs;
            const endMs = live?.endMs ?? block.endMs;
            const lifting = Boolean(liftingIds?.has(block.id));
            const floating = lifting && drag.preview?.mode === 'move';
            const picked = selectedSet.has(block.id);
            /* the thumbnail window, cut to this clip: clips outside it get the same numbers and do not rebuild */
            const blockLeft = startMs * pxPerMs;
            const blockW = (endMs - startMs) * pxPerMs;
            const winFrom = Math.max(0, Math.min(blockW, thumbWindow.from - blockLeft));
            const winTo = Math.max(0, Math.min(blockW, thumbWindow.to - blockLeft));
            /* clips more than a screen out of view, or on a row far from it, are not drawn, except those in hand,
               moving or selected */
            const far = !near || (view.width > 0 && (blockLeft + blockW < thumbWindow.from || blockLeft > thumbWindow.to));
            if (far && !lifting && !live && !picked) return null;
            /* one arrow, two shadow rows: a source page's layers, or the pages layered over a plain video */
            const sourcePage = sourcePageOf(block);
            /* without a way to write an overlay (a host that only views the film), do not promise one */
            const overlayClip = !sourcePage && Boolean(onAddOverlay) && overlayableOf(block);
            const sourceKey = sourceKeyOf(block);
            const sourceOpened = Boolean(sourcePage || overlayClip) && openSources.has(sourceKey);
            const sourceLines = sourcePage && sourceOpened ? sourceLayers.get(sourceKey) ?? [] : [];
            const sourceSig = sourcePage && sourceOpened ? sourceLines.map((row) => `${row.loc}:${row.label}`).join('|') : '';
            const docTrack = block.loc ? parseFilmDocLoc(block.loc)?.track ?? null : null;
            const overlayRows = overlayClip && sourceOpened && docTrack != null ? allBlocks.filter((b) => {
              if (b.id === block.id || b.kind !== 'mg' || compoundFolder(b.src)) return false;
              const src = b.src?.split('#')[0] ?? '';
              const ti = b.loc ? parseFilmDocLoc(b.loc)?.track ?? null : null;
              return /\.html$/i.test(src) && ti != null && ti < docTrack && b.startMs < endMs && b.endMs > startMs;
            }) : [];
            const overlaySig = overlayRows.map((b) => b.id).join('|');
            /* `length`: the clip has no length (see TimelineBlock.noLength), and the film cannot be drawn until it has */
            const trouble = block.noLength ? 'length' : block.src ? mediaTrouble?.get(block.src) : undefined;
            /* the app's chat: the clip of the pill hovered there, and this clip's numbers in the message being written */
            const key = { clipId: block.clipId, loc: block.loc };
            const chatLit = Boolean(chatClip && sameClip(chatClip, key));
            const chatNumbers = chatDraft ? draftNumbersOf(chatDraft, key) : [];
            /* its fades: as written, or as the handle in hand has them */
            const fade = fadeOfBlock(block);
            const fadeTip = fadeDrag?.block === block.id ? fadeDrag.edge : '';
            /* as loud as it plays: the saved clip gain, or the one its gain dot (a drag over the picked sounds) or
               its volume line in hand is at */
            const volume = gainLive?.ids.has(block.id)
              ? volumeAfterDb(volumeOf(block), gainLive.db)
              : curvePreview?.blockId === block.id && curvePreview.key === 'gainDb'
              ? dbToVolume(curvePreview.value)
              : volumeOf(block);
            const pointed = hoveredBlock === block.id || Boolean(fadeTip);
            const shownRemap = block.timeRemap;
            const remapCurve = shownRemap?.enable && !block.speedCurve?.length ? { ...block, timeRemap: shownRemap } : null;
            const waveRemap = remapCurve?.timeRemap?.audioFollow ? remapCurve : null;
            /* the chosen music-edit cut: its segments drive the clip's envelope; a new version or replan re-draws it */
            const musicVersion = block.musicEdit?.versions?.[block.musicEdit.selected];
            const musicSegments = musicVersion?.segments?.map((s) => ({ atMs: s.atMs, fromMs: s.fromMs, toMs: s.toMs }));
            const musicSegKey = block.musicEdit
              ? `${block.musicEdit.selected}#${(musicVersion?.segments ?? []).map((s) => `${s.atMs}-${s.fromMs}-${s.toMs}`).join('|')}`
              : '';
            const curveKey = (block.speedCurve?.length ? JSON.stringify(block.speedCurve) : shownRemap ? JSON.stringify(shownRemap) : '') + (musicSegKey ? `:${musicSegKey}` : '');
            /* the one keyframe curve this clip shows inside itself, as the clip menu last chose it (per clip, per
               machine): one property at a time, so curves of different scales never share a rectangle. A property with
               no keyframes draws a flat idle line. The clip that owns the shown curve can be edited in either tool: the
               line only takes Ctrl/⌘-clicks, its keyframe points take a press. */
            const curveActive = block.id === curveOwnerId && !track.locked && !floating
              && mode === 'select' && Boolean(onKeyframeEdit && keyframeClipOf);
            const preferred=block.clipId ? prefs.clipCurveChannels[block.clipId] : null;
            const clipCurveKey: ClipCurveKey | null = !floating ? preferred ?? null : null;
            const curveClip = clipCurveKey && block.clipId && keyframeClipOf ? keyframeClipOf(block) : null;
            const curveView = curveClip && clipCurveKey
              ? clipCurveChannel(curveClip, keyframes, clipCurveKey, (block.endMs - block.startMs) / 1000)
              : null;
            const curveSig = curveView
              ? `${curveView.channel.key}:${curveView.idle ? 'i' : 'k'}:${curveView.channel.min}:${curveView.channel.max}:${curveView.channel.points.map((point) => `${point.at}/${point.value}/${point.ease ?? ''}`).join(',')}`
              : '';
            const curveEditable = curveActive && Boolean(curveView);
            /* Speed on: its edges change its speed instead of trimming it */
            const speeding = speedOn && picked && !track.locked && canChangeSpeed(block);
            /* New captions open: whether the captions are made of it, and whether it is ticked */
            const captionMark = captionPick && block.clipId
              ? `${captionPick.lit.has(block.clipId) ? 'l' : ''}${captionPick.choosable.has(block.clipId) ? 'c' : ''}${captionPick.picked.has(block.clipId) ? 'p' : ''}` : '';
            const pose = `${startMs}:${endMs}:${!!live}:${gone}:${lifting}:${floating ? drag.preview?.offsetY : ''}:${picked}:${Math.round(winFrom)}-${Math.round(winTo)}:${trouble ?? ''}:${chatLit}:${chatNumbers.join(',')}:${fade[0]}-${fade[1]}:${fadeTip}:${volume}:${speeding}:${pointed}:${curveKey}:${prefs.timeRemapSpeedLabels}:${prefs.crossfadeControls}:${block.words ?? ''}:${captionMark}:${swapPreviewKey(drag.preview, block.id)}:${sourcePage ? 's' : overlayClip ? 'o' : '-'}${sourceOpened ? '1' : '0'}:${sourceSig}:${overlaySig}:${h}:${curveSig}:${curveEditable ? 's' : ''}`;
            const cached = clipElements.get(block.id);
            if (cached?.pose === pose) return cached.node;
            /* on whole pixels: a fractional left and width blur the edges, and a cut between two clips is the key
               information. 1 px narrower: clips end to end must read as two; the gap is on the right so the start
               still lines up with the ruler */
            const left = Math.round(startMs * pxPerMs);
            const width = Math.max(2, Math.round(endMs * pxPerMs) - left - 1);
            /* a line of the library's words (a row of them, or one among other clips): drawn as a caption track is, its
               words, no pictures */
            const textRow = Boolean(track.text) || block.words != null;
            /* a sticker of the library: a block of its own color with its picture at its start, no filmstrip */
            const sticker = !textRow && isLibrarySticker(block.src);
            /* a filter or an effect of the library over the film: a block of its kind's color, its mark and name, no
               pictures (a filter's page is see-through, an effect's says nothing at a glance) */
            const laid = textRow || sticker ? null : isFilterLayer(block.src) ? 'filter' as const : isLibraryEffect(block.src) ? 'effect' as const : null;
            const color = textRow ? 'var(--clip-text)' : sticker ? 'var(--clip-sticker)' : laid ? `var(--clip-${laid})`
              : block.kind === 'video' && block.src && filmSrcIsStill(block.src) ? 'var(--clip-image)' : KIND_COLOR[block.kind];
            const able = drag.can(block);
            const strip = clipThumbs.get(clipThumbId(block));
            const poster = block.src ? posters?.[block.src] : undefined;
            const trimFromMs = block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);
            /* thumbnails are keyed by the source's ms: a sped-up clip covers `speed` times as much source as film */
            const ownSpeed = remapCurve ? 1 : block.speed && block.speed > 0 ? block.speed : 1;
            /* a speed in hand keeps the clip's source and changes its length: the same source, squeezed or spread */
            const speedLive = Boolean(live && (drag.preview?.mode === 'speed-start' || drag.preview?.mode === 'speed-end')
              && Math.abs(endMs - startMs - (block.endMs - block.startMs)) >= 0.5);
            const { thumbSpeed, inMs: windowInMs, durMs: windowDurMs } = waveWindowMs({
              trimFromMs,
              committedStartMs: block.startMs,
              committedEndMs: block.endMs,
              startMs,
              endMs,
              speed: ownSpeed,
              speedLive,
            });
            const intoOrigin = speedLive ? trimFromMs : thumbIntoOrigin({
              committedStart: block.startMs,
              committedEnd: block.endMs,
              visualStart: startMs,
              visualEnd: endMs,
              trimFromMs,
              speed: thumbSpeed,
            });
            /* the source under the clip as drawn, for its waveform: a left trim moves the in point, a speed does not */
            const waveCurve = !live ? waveRemap ?? (block.speedCurve?.length ? block : null) : null;
            const waveInMs = waveCurve ? 0 : windowInMs;
            const waveDurMs = waveCurve ? endMs - startMs : windowDurMs;
            /* the fades in the waveform's own time base (source ms; a curve draws film ms), so its gradient and curve
               end exactly where the fade handles are */
            const waveFadeInMs = waveCurve ? fade[0] : fade[0] * ownSpeed;
            const waveFadeOutMs = waveCurve ? fade[1] : fade[1] * ownSpeed;
            const waveSourceAt = waveCurve ? (filmMs: number) => curveSourceMs(waveCurve, startMs + filmMs) : undefined;
            const thumbCurve = !live && remapCurve ? {
              startMs: 0,
              endMs: endMs - startMs,
              sourceAt: (filmMs: number) => curveSourceMs({ ...remapCurve, startMs }, startMs + filmMs) ?? trimFromMs,
            } : undefined;
            const compound = isPartFilm(block.src);
            /* 动效片段渲染在 assets/motion/<id>.<ext>（#04）：和普通复合片段分开识别，双击走 enterMotion 那一路 */
            const motionClip = Boolean(block.src && motionIdOf(block.src));
            const visual = block.kind === 'mg' || block.kind === 'video';
            /* a sound of its own (not a picture's own audio): the only clips with a gain dot */
            const pureSound = block.kind === 'voice' || block.kind === 'sfx' || block.kind === 'music';
            const soundBand = compound ? Boolean(block.ownAudio) : block.kind === 'video' && !(block.src && filmSrcIsStill(block.src));
            const previewH = Math.max(6, h - INFO_H - (soundBand ? AUDIO_BAND_H : 0));
            const bandAudio = visual && !!block.ownAudio && !block.silent;
            /* the fade handles: on the bottom of the picture (a video's, where its audio band starts; a page's or a
               still's, just inside the clip's bottom), or on the top of a sound's waveform */
            /* the dot stays a few px above the clip's bottom as before (FADE_DOT_INSET 只决定左右落点) */
            const fadeY = soundBand ? h - AUDIO_BAND_H : visual ? h - 6 : INFO_H;
            const fadeTipUp = fadeY > h / 2;
            const node = (
              <div
                key={block.id}
                /* data-* for automated UI checks: where a clip is drawn, whether a drag moved it */
                data-block-id={block.id}
                data-block-clip-id={block.clipId}
                data-block-loc={block.loc}
                data-block-disabled={block.disabled ? '1' : undefined}
                data-block-kind={block.kind}
                data-block-title={block.title}
                data-can-move={able.move ? '1' : '0'}
                data-can-resize={able.resize ? '1' : '0'}
                data-media-trouble={trouble}
                data-chat-lit={chatLit ? '' : undefined}
                data-swap-target={drag.preview?.swapTargetId === block.id ? '' : undefined}
                data-swap-blocked={drag.preview?.swapBlocked ?? undefined}
                /* overflow is clipped on the inner box: the selection frame is drawn outside */
                className={`group/block absolute inset-y-0 ${
                  lifting ? 'z-[12]' : picked || chatLit ? 'z-10' : live ? 'z-10' : ''
                }${drag.preview?.swapTargetId === block.id ? drag.preview.swapBlocked ? ' z-[13] ring-2 ring-[var(--err)]' : ' z-[13] ring-2 ring-[var(--accent)]' : ''}${effectOver?.blockId === block.id
                  ? effectOver.ok ? ' z-[13] ring-2 ring-[var(--accent)]' : ' z-[13] ring-2 ring-[var(--err)]'
                  : ''}`}
                data-fx-drop={effectOver?.blockId === block.id ? (effectOver.ok ? 'ok' : 'invalid') : undefined}
                /* what a running right-press brush has already crossed: dimmed, so a release says what it will take */
                data-stroke-hit={strokeLit.includes(block.id) ? '' : undefined}
                style={{
                  left,
                  width,
                  opacity: gone ? 0.25 : strokeLit.includes(block.id) ? 0.45 : block.off ? 0.4 : floating ? 0.72 : 1,
                  /* follows the pointer up and down: a lifted clip really leaves its row */
                  transform: floating
                    ? `translateY(${drag.preview?.offsetY ?? 0}px)`
                    : undefined,
                  /* the active tool's cursor; empty in razor mode, where .tl-blade on the scroller sets the blade and
                     an inline cursor would override it */
                  cursor: mode === 'razor'
                    ? undefined
                    : drag.preview?.swapBlocked && (floating || drag.preview.swapTargetId === block.id)
                      ? 'not-allowed'
                      : floating
                        ? (drag.preview?.copying ? 'copy' : 'grabbing')
                        : cursorOf(mode),
                }}
                title={trouble ? `${blockTitleOf(block)}\n${t(trouble === 'length' ? 'timeline.noLengthHint' : trouble === 'missing' ? 'timeline.mediaMissingHint' : trouble === 'waiting' ? 'timeline.mediaWaitingHint' : trouble === 'decode' ? 'timeline.mediaCannotPlay' : 'timeline.mediaReconnecting')}` : motionClip ? `${blockTitleOf(block)}\n${t('timeline.motionOpenHint')}` : compound && onEnterCompound ? `${blockTitleOf(block)}\n${t('timeline.compoundOpenHint')}` : onOpenSource && block.src ? `${blockTitleOf(block)}\n${t('timeline.sourceOpenHint')}` : blockTitleOf(block)}
                onDoubleClick={(e) => {
                  if (mode === 'razor' || mode === 'brush') return;
                  /* 动效识别放在最前：动效、复合片段、音频、普通视频各只进一个入口（#04） */
                  if ((motionClip || compound) && onEnterCompound) { e.stopPropagation(); onEnterCompound(block); return; }
                  /* an audio clip opens the SeedAudio panel instead (SPEC §1): the click that made this
                     double-click has already opened it, and the source monitor is not its place */
                  if (isAudioKind(block.kind)) return;
                  /* any other clip opens its media in the source monitor, the part it uses marked (I / O) */
                  if (!block.src) return;
                  e.stopPropagation();
                  onOpenSource?.(block);
                }}
                onPointerDown={(e) => {
                  /* a click selects and does not move the playhead (only empty space seeks); stop it reaching the
                     empty-space handler, which would seek and clear the selection */
                  e.stopPropagation();
                  /* the last clip picked owns the editable curve; a box keeps its last hit (see curveOwnerId) */
                  if (e.button === 0) curveOwnerRef.current = block.id;
                  if (mode === 'brush') {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    setSelected([block.id]);
                    const source = brushResourceOf(block);
                    if (source) setBrushAsset(source);
                    else setNotice(t('timeline.brushNeedAsset'));
                    return;
                  }
                  /* a right press does not change the selection (it comes before contextmenu; see openBlockMenu) */
                  if (e.button !== 0) return;
                  /* the clip's track is the targeted one */
                  if (track.docIndex != null) setTargetLane(track.lane);
                  const current = selectedRef.current;
                  const inGroup = current.includes(block.id);
                  /* the clip with the clips linked to it (⌥ 点击: this clip alone) */
                  const own = withLinked([block.id], e.altKey);
                  /* The tool's gesture is the only authority here. A combination the matrix does not allow ends the
                     press: no tool may fall through to the move drag, and select may not split or slip. */
                  const gesture = toolGesture(mode, 'clip-body');
                  if (gesture === null || gesture === 'pan' || gesture === 'text' || gesture === 'shape') return;
                  /* ⇧ click: the disc (lib/gesture-intent); ⌘/Ctrl keeps the old add/take-away, and so does a
                     locked track or a project being written — selecting still works there. Either way this returns:
                     falling through would start a drag of 0 px, which collapses the selection (collapseIfClick). */
                  if ((e.metaKey || e.ctrlKey || e.shiftKey) && gesture === 'move') {
                    e.preventDefault();
                    const intent = gestureOnPress({
                      domain: 'timeline', hit: 'clip-body', button: 0, mode,
                      mods: gestureModsOf(e, MAC),
                      clipEditable: !track.locked && !editsLocked && Boolean(onEditOps || onEditBlocks) && !block.cue,
                      sfxMarquee: Boolean(onSfxMarquee), moved: false, inSelection: inGroup,
                    });
                    if (intent === 'select-toggle') {
                      setSelected(inGroup ? current.filter((id) => !own.includes(id)) : [...new Set([...current, ...own])]);
                      return;
                    }
                    /* with every sector turned off in Settings › Keyboard shortcuts there is no disc: this is a plain click */
                    if (discOpens(intent, false) && prefs.disc.length > 0) {
                      if (!inGroup) setSelected(own);
                      beginDisc(block, e, inGroup ? current : own);
                      return;
                    }
                  }
                  /* razor: cut where clicked (the clips linked to it too), no need to move the playhead first */
                  if (gesture === 'split') {
                    if (!inGroup) setSelected(own);
                    if (track.locked) return;
                    const at = msAtClientX(e.clientX);
                    /* ⇧: every track is cut there */
                    if (e.shiftKey) { void runSplit(splitAllTargets(tracks, at), at); return; }
                    const cut = new Set(own);
                    void runSplit(tracks.flatMap((tr) => tr.blocks).filter((b) => cut.has(b.id)), at);
                    return;
                  }
                  if (gesture === 'ripple-trim') {
                    e.preventDefault();
                    if (!inGroup) setSelected(own);
                    /* the nearer edge is the one the hand reached for */
                    const at = msAtClientX(e.clientX);
                    const edge = at - block.startMs <= block.endMs - at ? 'trim-start' : 'trim-end';
                    drag.start(e, block, edge, inGroup ? current : own, { ripple: true });
                    return;
                  }
                  if (gesture === 'slip') {
                    e.preventDefault();
                    if (!inGroup) setSelected(own);
                    drag.start(e, block, 'slip', inGroup ? current : own);
                    return;
                  }
                  if (gesture === 'keyframe' || gesture === 'paint') return;
                  if (gesture !== 'move') return;
                  /* an audio clip: the press may become a click, and a click is what opens the toolbar or the panel */
                  if (isAudioKind(block.kind)) watchAudioClick(e, block);
                  if (!inGroup) setSelected(own);
                  /* in a group: select it alone or drag the group — known on release */
                  if (inGroup) collapseIfClick(e, block.id);
                  /* the 5 px threshold is in the drag, so click and drag are one gesture; the group is taken as selected
                     at this moment */
                  if (able.move) drag.start(e, block, 'move', inGroup ? current : own);
                }}
                onContextMenu={(e) => {
                  if (mode === 'brush') { e.preventDefault(); return; }
                  /* a right click takes the audio node's two levels away (SPEC §1) */
                  closeAudioNode();
                  /* with a curve shown, a right press anywhere on the clip drops a keyframe at that film time; without
                     one the press means nothing (the automation slot is chosen in the strip menu at the top-left, the
                     full clip menu lives there too). */
                  if (addKeyframeOnClip(e, block)) return;
                  if (block.clipId) { e.preventDefault(); e.stopPropagation(); return; }
                  openBlockMenu(e, block);
                }}
                onPointerEnter={() => { hoverBlockRef.current?.(block); setPointedBlock(block.id); }}
                /* after a box or a drag the pointer may already be on it: the next move says so */
                onPointerMove={() => setPointedBlock(block.id)}
                onPointerLeave={() => { hoverBlockRef.current?.(null); setPointedBlock((id) => (id === block.id ? null : id)); }}
                /* an effect from the catalogue lands on the clip: added to the end of its chain, in one edit;
                   a transition card lands on the cut nearest the pointer instead (M2-6) */
                onDragOver={(e) => { if (!transitionDragOver(e, block)) effectDragOver(e, block); }}
                onDragLeave={(e) => {
                  /* dragleave also fires crossing into the clip's own boxes: the pointer is still on the clip */
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setTransitionOver((cur) => (cur && cur.blockId === block.id ? null : cur));
                  effectDragLeave(block);
                }}
                onDrop={(e) => { if (!transitionDropOn(e, block)) effectDropOn(e, block); }}
              >
                <div
                  className="absolute inset-0 overflow-hidden rounded-[6px]"
                  style={{
                    background: color,
                    boxShadow: floating
                      ? '0 8px 18px rgba(0,0,0,0.32)'
                      : chatLit
                        ? CHAT_RING
                        : live
                          ? '0 2px 8px rgba(0,0,0,0.18)'
                          : undefined,
                  }}
                >
                {/* saying why an effect will not land here, while it is held over the clip */}
                {effectOver?.blockId === block.id && !effectOver.ok ? (
                  <span data-fx-drop-note=""
                    className="pointer-events-none absolute right-1 top-1 z-10 max-w-[calc(100%-8px)] truncate rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] px-1 py-0.5 text-[10px] leading-none text-[var(--text)] shadow-sm">
                    {t('effects.catalog.drop.invalid')}
                  </span>
                ) : null}
                {/* a transition card held over the cut this clip makes with its neighbour (M2-6) */}
                {transitionOver?.blockId === block.id ? (
                  <span data-transition-drop-note=""
                    className="pointer-events-none absolute right-1 top-1 z-10 max-w-[calc(100%-8px)] truncate rounded-[6px] border border-[var(--accent)] bg-[var(--bg-raised)] px-1 py-0.5 text-[10px] leading-none text-[var(--accent)] shadow-sm">
                    {t('effects.catalog.drop.cut')}
                  </span>
                ) : null}
                {/* info strip: name and length side by side (one statement), not at opposite ends of a wide clip.
                    The strip is a hit area of its own, not a label: a left press goes on to the clip's own press
                    (select, then drag), a right press opens the clip's whole menu here — the body's right press is
                    the curve's keyframe one, and on a compound / page clip it used to be swallowed. Its amber frame
                    is the strip's, apart from the blue selection frame, and it draws around the bar only. */}
                <div
                  data-clip-info-strip={textRow || sticker || laid ? undefined : ''}
                  className={`absolute inset-x-0 top-0 flex items-center overflow-hidden ${textRow || sticker || laid ? 'pointer-events-none' : 'pointer-events-auto'}`}
                  style={textRow || sticker || laid ? { height: '100%' } : {
                    height: INFO_H,
                    border: STRIP_EDGE,
                    borderRadius: '6px 6px 0 0',
                  }}
                  onContextMenu={textRow || sticker || laid ? undefined : (e) => openBlockMenu(e, block)}
                >
                  {/* 琥珀色的底：常态很淡（文字照旧清楚），指针压在这一条上时亮一点，说的是「这里能点」 */}
                  {textRow || sticker || laid ? null : (
                    <span aria-hidden data-clip-info-wash=""
                      className="pointer-events-none absolute inset-0 rounded-t-[4px] opacity-[0.10] transition-opacity group-hover/block:opacity-[0.24]"
                      style={{ background: STRIP_WASH }} />
                  )}
                  {/* pinned to the left of the view so a clip wider than the screen still says what it is (pinLabels,
                      on scroll: scrolling rebuilds nothing) */}
                  <span className="relative flex min-w-0 items-center gap-1 px-1.5" data-pin={left} data-pin-max={width - 48}>
                    {/* FL Studio's clip icon: a left press here opens the clip's own menu (automation, fades); the rest
                        of the clip still selects on a left press, and this icon's right press is the full clip menu */}
                    {block.clipId && !textRow && !sticker && !laid && width > 26 ? (
                      <button type="button" data-clip-strip-menu=""
                        aria-label={t('timeline.strip.open')}
                        aria-haspopup="menu"
                        aria-expanded={stripMenu?.block.id === block.id}
                        title={t('timeline.strip.open')}
                        className={`pointer-events-auto flex shrink-0 items-center rounded-[6px] text-white/85 hover:bg-white/25 ${stripMenu?.block.id === block.id ? 'bg-white/25' : ''}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => openStripMenu(e, block)}
                        onContextMenu={(e) => { e.stopPropagation(); openBlockMenu(e, block); }}>
                        <ChevronRight size={12} aria-hidden />
                      </button>
                    ) : null}
                    {compound && width > 14 ? (
                      <span data-clip-compound="" role="img" aria-label={t('timeline.compoundClip')} className="flex shrink-0 items-center gap-0.5 text-white/90">
                        <Layers size={12} />
                        {width >= 160 ? <span aria-hidden className="text-[10px] leading-none text-white/75">{t('timeline.compoundClip')}</span> : null}
                      </span>
                    ) : null}
                    {/* one arrow: a page source opens its layers, a plain video opens the pages over it */}
                    {(sourcePage || overlayClip) && width > 14 ? (
                      <button type="button" data-clip-source=""
                        data-source-kind={sourcePage ? 'source' : 'overlay'}
                        data-source-path={sourcePage ?? undefined}
                        aria-label={t(sourcePage ? 'timeline.sourceClip' : 'timeline.overlayClip')}
                        aria-expanded={sourceOpened}
                        title={t(sourcePage ? 'timeline.sourceArrowHint' : 'timeline.overlayHint')}
                        className={`pointer-events-auto flex shrink-0 items-center rounded-[6px] px-[1px] text-white/90 hover:bg-white/20 ${sourceOpened ? 'bg-white/20' : ''}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); setSelected([block.id]); toggleSource(sourceKey); }}>
                        <ArrowUpRight size={12} aria-hidden />
                      </button>
                    ) : null}
                    {laid && width > 14 ? <span aria-hidden className="flex shrink-0 text-white/85"><CategoryIcon id={laid} on={false} size={12} /></span> : null}
                    {sticker && width > 14 ? (() => {
                      const shot = stickerShot(strip, poster);
                      return (
                        <span aria-hidden data-clip-sticker="" className="block shrink-0 rounded-[6px] bg-black/45 bg-contain bg-center bg-no-repeat"
                          style={{ width: Math.min(rowH(track) - 10, width - 8), height: rowH(track) - 10, ...(shot ? { backgroundImage: `url(${JSON.stringify(shot)})` } : {}) }} />
                      );
                    })() : null}
                    {/* its words are the film's captions' source (its transcript) */}
                    {block.src && transcribed?.has(block.src.replace(/#.*$/, '')) ? (
                      <span data-clip-transcribed="" role="img" aria-label={t('timeline.hasTranscript')} className="flex shrink-0 text-white/90"><CcMark size={12} /></span>
                    ) : null}
                    <span className={`min-w-0 truncate font-medium leading-none text-white/90 ${textRow ? 'text-[11px]' : 'text-[10px]'}`}>
                      {textRow ? block.words ?? block.title : libraryTitle(block) ?? block.title}
                    </span>
                    {width > 64 && !textRow ? (
                      <span className="shrink-0 text-[10px] leading-none tabular-nums text-white/55">
                        {block.noLength ? t('timeline.noLength') : `${((endMs - startMs) / 1000).toFixed(endMs - startMs < 1000 ? 2 : 1)}s`}
                      </span>
                    ) : null}
                    {/* the speed handles on: the speed they set, as it is now */}
                    {speeding && width > 96 ? (
                      <span data-clip-speed="" className="shrink-0 text-[10px] font-medium leading-none tabular-nums text-white/90">
                        {speedText(roundSpeed(thumbSpeed))}
                      </span>
                    ) : null}
                  </span>
                </div>
                {/* The shadow sub-track: a view inside the clip's own row (indented, faintly bordered). A source page
                    shows its layers from the stage's tree; a plain video shows the pages already over it. Only the
                    explicit Add button writes an insert to film.html — opening this row writes nothing. */}
                {sourceOpened ? (
                  <div data-source-shadow="" data-source-shadow-of={sourceKey}
                    data-source-shadow-kind={sourcePage ? 'source' : 'overlay'} role="group"
                    aria-label={t(sourcePage ? 'timeline.sourceLayers' : 'timeline.overlayLayers')}
                    className="absolute z-[4] overflow-hidden rounded-[6px] border border-white/15 bg-black/35 px-1 py-0.5 backdrop-blur-[1px]"
                    style={{ top: INFO_H + 1, left: 8, right: 3, bottom: 3 }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}>
                    <div data-source-shadow-row="" className="flex items-center gap-1 truncate text-[10px] font-medium leading-[12px] text-white/60">
                      <ArrowUpRight size={9} aria-hidden />
                      <span className="truncate">{t(sourcePage ? 'timeline.sourceLayers' : 'timeline.overlayLayers')}</span>
                    </div>
                    {sourcePage ? sourceLines.length ? sourceLines.slice(0, 6).map((row) => (
                      <div key={row.loc} data-source-shadow-row="" data-source-layer={row.label}
                        className="truncate text-[10px] leading-[12px] text-white/85"
                        style={{ paddingLeft: 6 + Math.min(2, row.depth) * 6 }}>
                        {row.label}
                      </div>
                    )) : (
                      <div data-source-shadow-row="" data-source-layer="band" aria-hidden
                        className="h-[6px] rounded-[6px] border border-white/10"
                        style={{ background: 'var(--clip-page)' }} />
                    ) : (
                      <>
                        {overlayRows.slice(0, 4).map((row) => (
                          <button key={row.id} type="button" data-source-shadow-row="" data-source-overlay-row=""
                            data-overlay-block-id={row.id} aria-pressed={ringed.includes(row.id)}
                            title={blockTitleOf(row)}
                            className={`flex w-full items-center gap-1 truncate text-left text-[10px] leading-[12px] ${ringed.includes(row.id) ? 'text-[var(--accent)]' : 'text-white/85'}`}
                            onClick={(e) => { e.stopPropagation(); setSelected([row.id]); }}>
                            <ArrowUpRight size={9} aria-hidden />
                            <span className="truncate">{blockTitleOf(row)}</span>
                          </button>
                        ))}
                        {onAddOverlay ? (
                          <button type="button" data-source-shadow-row="" data-add-overlay=""
                            className="flex w-full items-center gap-1 truncate text-left text-[10px] leading-[12px] text-white/70 hover:text-white"
                            onClick={(e) => { e.stopPropagation(); void onAddOverlay(block); }}>
                            <Plus size={9} aria-hidden />
                            <span className="truncate">{t('timeline.addOverlay')}</span>
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
                {prefs.timeRemapSpeedLabels && shownRemap && width > 80 && timeRemapDuration(shownRemap) > 0 ? (
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 z-[2] overflow-hidden" style={{ top: INFO_H }}>
                    {shownRemap.keyframes.map((keyframe, index, all) => {
                      const sampled = sampleTimeRemap(shownRemap, keyframe.outTime, timeRemapSourceLength(block));
                      const percent = keyframe.outTime / timeRemapDuration(shownRemap) * 100;
                      return <span key={keyframe.id} data-time-remap-speed-label=""
                        className="absolute top-0.5 whitespace-nowrap rounded-[6px] bg-black/45 px-1 text-[10px] leading-none tabular-nums text-white/90"
                        style={{ left: `${percent}%`, transform: index === 0 ? 'none' : index === all.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
                        {speedText(roundSpeed(sampled.speedPercent / 100))}
                      </span>;
                    })}
                  </span>
                ) : null}
                {/* the file is not in the project any more: say so where the picture would be (an editor's "media offline") */}
                {trouble === 'missing' ? (
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex items-center justify-center overflow-hidden bg-[#4a0d0d]" style={{ top: INFO_H }}>
                    {width > 64 ? <span className="truncate px-1 text-[11px] font-medium text-white/90">{t('timeline.mediaMissing')}</span> : null}
                  </span>
                ) : null}
                {/* gone while an agent changes the film: on its way, so neutral stripes and a word, not an alarm */}
                {trouble === 'waiting' ? (
                  <span aria-hidden data-clip-waiting="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex items-center justify-center overflow-hidden" style={{ top: INFO_H, background: 'repeating-linear-gradient(135deg, rgb(255 255 255 / .07) 0 6px, rgb(255 255 255 / .02) 6px 12px), #2a2a2a' }}>
                    {width > 64 ? <span className="truncate px-1 text-[11px] font-medium text-white/60">{t('timeline.mediaWaiting')}</span> : null}
                  </span>
                ) : null}
                {/* preview band: thumbnails by the clip's own time (a move keeps them, a left trim seeks deeper).
                    Before thumbnails exist, one poster at the left — tiling it would fake a filmstrip. */}
                {strip?.size && visual && !textRow && !sticker && !laid && width > 8 ? (
                  <BlockThumbs
                    thumbs={strip}
                    startMs={intoOrigin}
                    endMs={intoOrigin + (endMs - startMs) * thumbSpeed}
                    pxPerMs={pxPerMs / thumbSpeed}
                    curve={thumbCurve}
                    topOffset={INFO_H}
                    height={previewH}
                    thumbWidthPx={THUMB_CELL_PX}
                    visiblePx={{ from: thumbWindow.from - left, to: thumbWindow.to - left }}
                  />
                ) : poster && visual && !textRow && !sticker && !laid && width > 8 ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute left-0 opacity-90"
                    style={{
                      top: INFO_H,
                      height: previewH,
                      width: Math.min(THUMB_CELL_PX, width),
                      backgroundImage: `url(${JSON.stringify(poster)})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                ) : null}
                {/* audio band: a video's own sound, or an empty band so preview bands line up */}
                {soundBand ? (
                  <span
                    aria-hidden={!bandAudio}
                    data-audio-band={bandAudio ? 'on' : 'off'}
                    className="absolute inset-x-0 bottom-0"
                    style={{
                      height: AUDIO_BAND_H,
                      background: 'rgba(0,0,0,0.22)',
                    }}
                  >
                    {bandAudio && waveUrl && block.src && width > 8 ? (
                      <BlockWaveform
                        url={waveUrl(block.src)}
                        width={width}
                        height={AUDIO_BAND_H - 2}
                        color="var(--tl-wave-band)"
                        clipColor="var(--tl-wave-clip)"
                        /* as loud as it plays: the saved clip gain */
                        volume={volume}
                        visiblePx={{ from: winFrom, to: winTo }}
                        /* the source span under this block: film length × the clip's speed */
                        inMs={waveInMs}
                        durMs={waveDurMs}
                        sourceAt={waveSourceAt}
                        sourceKey={curveKey}
                        segments={musicSegments}
                        live={Boolean(live)}
                        fadeInMs={waveFadeInMs}
                        fadeOutMs={waveFadeOutMs}
                      />
                    ) : null}
                  </span>
                ) : null}
                {/* word cues (voice): to see whether a cut lands mid-word. Not snap targets (see snapTargetsFor);
                    not drawn when too dense. */}
                {block.cues?.length && width > 40 ? (
                  <span className="pointer-events-none absolute inset-x-0" style={{ top: INFO_H, bottom: 0 }}>
                    {cueTicks(block.cues, pxPerMs).map((c) => (
                      <span
                        key={c.tMs}
                        className="absolute top-0 bottom-0 w-px"
                        style={{ left: c.tMs * pxPerMs, background: 'rgba(255,255,255,0.4)' }}
                        title={c.word}
                      />
                    ))}
                  </span>
                ) : null}
                {/* sound clips' waveform (picture clips draw their sound in the audio band). In point and length
                    follow the preview, so a left trim moves the in point; a move does not. */}
                {!visual && waveUrl && block.src && width > 8 ? (
                  <BlockWaveform
                    url={waveUrl(block.src)}
                    width={width}
                    height={Math.max(6, h - INFO_H - 2)}
                    color="var(--tl-wave)"
                    clipColor="var(--tl-wave-clip)"
                    volume={volume}
                    visiblePx={{ from: winFrom, to: winTo }}
                    inMs={waveInMs}
                    durMs={waveDurMs}
                    sourceAt={waveSourceAt}
                    sourceKey={curveKey}
                    segments={musicSegments}
                    live={Boolean(live)}
                    fadeInMs={waveFadeInMs}
                    fadeOutMs={waveFadeOutMs}
                  />
                ) : null}
                {/* an AI music edit's seams: where each cut/loop joins, so the plan is visible on the clip itself */}
                {block.musicEdit?.versions?.[block.musicEdit.selected]?.seams?.length ? (
                  <span aria-hidden data-music-seams="" className="pointer-events-none absolute inset-y-0 z-[3]">
                    {block.musicEdit.versions[block.musicEdit.selected]!.seams.map((seam, i) => (
                      <span key={`${seam.atMs}-${i}`} data-music-seam={seam.kind}
                        title={`${seam.kind === 'loop' ? t('musicEdit.seamLoop') : t('musicEdit.seamCut')} · ${Math.round(seam.fadeMs)} ms`}
                        className="absolute top-0 bottom-0 w-[1.5px] bg-[var(--accent)]/80 shadow-[0_0_0_1px_rgba(0,0,0,.25)]"
                        style={{ left: Math.max(0, Math.min(width - 1.5, seam.atMs * pxPerMs)) }} />
                    ))}
                  </span>
                ) : null}
                </div>
                {/* frame and handles stay while trimming (the hand is on one of them); hidden while the clip floats */}
                {picked && !floating ? <SelectFrame speed={speeding} /> : null}
                {chatNumbers.length ? <ChatNumbers numbers={chatNumbers} /> : null}
                {/* handles on clips down to 6 px wide (short sounds zoomed out are often a dozen pixels), each never more
                    than a quarter of the clip: the middle half always takes the press that selects or moves it. Pressing
                    one selects the clip too (⌥: alone, and trims it alone) */}
                {toolGesture(mode, 'clip-trim') !== null && able.resize && width > 6 && !floating ? (
                  <>
                    {able.move ? (
                      <TrimHandle
                        edge="start"
                        picked={picked && !touching.has(`${block.id}:start`)}
                        hit={trimHit(width)}
                        speed={speeding}
                        title={speeding ? t('timeline.speedHandle') : undefined}
                        onDown={(e) => { e.stopPropagation(); pickForTrim(e, block); drag.start(e, block, speeding ? 'speed-start' : 'trim-start', undefined); }}
                      />
                    ) : null}
                    {block.anchor?.musicEdit && liveTrimOf?.(block) ? (
                      <span
                        data-trim="end"
                        data-live-trim="on"
                        title={t('musicEdit.liveTrimDrag')}
                        className="absolute inset-y-0 right-0 z-[3] w-3 cursor-ew-resize rounded-r-[3px] bg-[var(--accent)]/20"
                        onPointerDown={(e) => startLiveTrim(e, block)}
                      />
                    ) : (
                      <TrimHandle
                        edge="end"
                        picked={picked && !touching.has(`${block.id}:end`)}
                        hit={trimHit(width)}
                        speed={speeding}
                        title={speeding ? t('timeline.speedHandle') : undefined}
                        onDown={(e) => { e.stopPropagation(); pickForTrim(e, block); drag.start(e, block, speeding ? 'speed-end' : 'trim-end', undefined); }}
                      />
                    )}
                    <span data-live-trim-label className="pointer-events-none absolute -top-6 z-20 hidden rounded-[6px] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--text)] shadow-[0_1px_6px_rgba(0,0,0,.3)]" />
                  </>
                ) : null}
                {/* the fade itself, drawn on the clip: a wedge darkening from its edge inward, as long as its fade, so a
                    fade is visible without hovering it or playing the film (nothing is drawn for a clip that has none) */}
                {fade[0] > 0 || fade[1] > 0 ? (
                  <span aria-hidden data-fade-shade="" className="pointer-events-none absolute inset-0 z-[4] overflow-hidden rounded-[6px]">
                    {fade[0] > 0 ? (
                      <span className="absolute inset-y-0 left-0" data-fade-shade-edge="in"
                        style={{ width: Math.max(1, Math.round(fade[0] * pxPerMs)), background: 'linear-gradient(to right, rgba(0,0,0,.62), rgba(0,0,0,0))' }} />
                    ) : null}
                    {fade[1] > 0 ? (
                      <span className="absolute inset-y-0 right-0" data-fade-shade-edge="out"
                        style={{ width: Math.max(1, Math.round(fade[1] * pxPerMs)), background: 'linear-gradient(to left, rgba(0,0,0,.62), rgba(0,0,0,0))' }} />
                    ) : null}
                  </span>
                ) : null}
                {/* fade handles on the clip under the pointer, a dot just inside each end, on the bottom of its picture or
                    the top of its waveform: dragged inward, the clip fades in or out, the dot where the fade ends
                    (lib/clip-fade) */}
                {(pointed || picked) && onEditOps && prefs.crossfadeControls && block.clipId && !block.cue && !track.locked && width > 26 && !floating && mode === 'select' && !speeding ? (['in', 'out'] as const).map((edge) => {
                  const ms = edge === 'in' ? fade[0] : fade[1];
                  const x = fadeDotX(edge, fade, width, pxPerMs, FADE_DOT_INSET);
                  const what = t(edge === 'in' ? 'inspector.fadeIn' : 'inspector.fadeOut');
                  return (
                    <span key={edge} role="presentation" data-fade-handle={edge}
                      title={t('transitions.handle').replace('{what}', what).replace('{s}', (ms / 1000).toFixed(2))}
                      className="group/fade absolute z-[5] flex h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center"
                      style={{ left: x, top: fadeY }}
                      onPointerDown={(e) => startFade(e, block, edge)}
                    >
                      <span aria-hidden className={`pointer-events-none box-border rounded-full border-2 border-solid bg-black shadow-[0_0_2px_rgba(0,0,0,.5)] transition-transform ${fadeTip === edge ? 'scale-[1.25]' : 'group-hover/fade:scale-[1.25]'}`}
                        style={{ width: FADE_DOT, height: FADE_DOT, borderColor: '#fff' }} />
                      {fadeTip === edge ? (
                        <span className={`pointer-events-none absolute left-1/2 ${fadeTipUp ? 'bottom-[14px]' : 'top-[14px]'} -translate-x-1/2 whitespace-nowrap rounded-[6px] px-1.5 py-[1px] text-[11px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]`}
                          style={{ background: 'var(--accent)' }}>
                          {t('transitions.fadeTip').replace('{what}', what).replace('{s}', (ms / 1000).toFixed(2))}
                        </span>
                      ) : null}
                    </span>
                  );
                }) : null}
                {/* the gain dot: a sound clip's own whole-clip level, always there (unlike the fade dots), dragged up
                    and down; the automation curve, if one is loaded, moves with it instead of being overwritten */}
                {pureSound && block.clipId && !block.cue && !track.locked && !floating && width > 12 && mode === 'select' ? (
                  <span role="presentation" data-clip-gain-dot="" title={t('timeline.gainDot')}
                    className="absolute bottom-[2px] left-1/2 z-[6] h-[9px] w-[9px] -translate-x-1/2 cursor-ns-resize rounded-full border border-white/70 bg-black/60 shadow-[0_0_2px_rgba(0,0,0,.6)] transition-transform hover:scale-125"
                    onPointerDown={(e) => startGainDot(e, block)} />
                ) : null}
                {gainTip?.id === block.id ? (
                  <span className="pointer-events-none absolute bottom-[14px] left-1/2 z-[8] -translate-x-1/2 whitespace-nowrap rounded-[6px] px-1.5 py-[1px] text-[10px] font-medium tabular-nums text-[var(--on-accent)] shadow-[0_1px_4px_rgba(0,0,0,.35)]"
                    style={{ background: 'var(--accent)' }}>
                    {gainTip.text}
                  </span>
                ) : null}
                {/* New captions open: the clips its captions are made of framed, a tick on those it may take or leave */}
                {captionPick && block.clipId && captionPick.lit.has(block.clipId) ? (
                  <span aria-hidden data-caption-lit="" className="pointer-events-none absolute inset-0 z-[6] rounded-[6px] shadow-[inset_0_0_0_2px_var(--accent)]" />
                ) : null}
                {captionPick && block.clipId && captionPick.choosable.has(block.clipId) && width > 22 ? (
                  <button type="button" role="checkbox" aria-checked={captionPick.picked.has(block.clipId)} data-caption-tick=""
                    aria-label={t('timeline.captionTick')} title={t('timeline.captionTick')}
                    className={`absolute right-1 top-[3px] z-[7] grid h-[14px] w-[14px] place-items-center rounded-[6px] ${captionPick.picked.has(block.clipId) ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-black/45 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,.85)] hover:bg-black/60'}`}
                    onPointerDown={(e) => { e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); captionPick.toggle(block.clipId!); }}>
                    {captionPick.picked.has(block.clipId) ? <Check size={10} strokeWidth={3} /> : null}
                  </button>
                ) : null}
                {/* the clip's one keyframe curve, in the clip itself: film time across, the property's value up. Only
                    the picked clip is editable, and even then only the line, its points and the bends take presses */}
                {curveView && curveClip ? (
                  <ClipCurveOverlay
                    block={block}
                    clip={curveClip}
                    channel={curveView.channel}
                    idle={curveView.idle}
                    width={width}
                    pxPerMs={pxPerMs}
                    top={INFO_H}
                    height={Math.max(1, h - INFO_H)}
                    trackHeight={h}
                    durationSec={(block.endMs - block.startMs) / 1000}
                    editable={curveEditable}
                    penTool={false}
                    onStatic={onEditBlocks && block.loc ? async value=>{
                      const edit=curveView.channel.key==='gainDb' ? volumeEdit(block,dbToVolume(value))
                        : {loc:block.loc!,prop:'style' as const,value:withDeclarations(curveClip.style??'', {opacity:String(Math.round(value*1000)/1000)})};
                      return edit ? onEditBlocks([edit]) : null;
                    }:undefined}
                    onPreview={curveEditable ? (value) => setCurvePreview(value == null ? null : { blockId: block.id, key: curveView.channel.key, value }) : undefined}
                    onCommit={(channel) => onKeyframeEdit ? onKeyframeEdit(block, channel, 'history.stepPenCurve') : Promise.resolve(null)}
                  />
                ) : null}
              </div>
            );
            clipElements.set(block.id, { pose, node });
            return node;
          })}
        {/* the transitions drawn on this row: a mark over each, picked by a click, resized by its edges */}
        {near && (transitions ?? []).filter((tr) => track.blocks.some((b) => b.clipId === tr.on)).map((tr) => {
          const span = transitionDrag?.key === tr.key ? transitionSpan(tr, transitionDrag.durationMs) : tr;
          const x = Math.round(span.startMs * pxPerMs);
          const w = Math.max(10, Math.round(span.endMs * pxPerMs) - x);
          const on = pickedTransition === tr.key;
          const len = ((span.endMs - span.startMs) / 1000).toFixed(2);
          const top = Math.max(INFO_H + 1, Math.round(h / 2) - 8);
          return (
            <div key={`tr:${tr.key}`} role="button" tabIndex={-1} data-transition={tr.kind} data-transition-picked={on ? '1' : '0'}
              title={t('transitions.mark').replace('{kind}', tr.label ?? t(`transitions.${tr.kind}`)).replace('{s}', len)}
              className="absolute z-[13] flex items-center justify-center overflow-hidden rounded-[6px] text-[10px] font-medium leading-none"
              style={{
                left: x, width: w, top, height: 16,
                background: on ? 'var(--accent)' : 'rgba(255,255,255,0.88)',
                color: on ? 'var(--on-accent)' : '#1b1e25',
                boxShadow: on ? '0 0 0 1px rgba(255,255,255,.9), 0 1px 4px rgba(0,0,0,.35)' : '0 1px 3px rgba(0,0,0,.35)',
                cursor: 'pointer',
              }}
              onPointerDown={(e) => { e.stopPropagation(); if (e.button !== 0) return; setSelected([]); onPickTransition?.(tr.key); }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onPickTransition?.(tr.key);
                setMenu({ x: e.clientX, y: e.clientY, blocks: [], lane: track.lane, atMs: tr.cutMs, transition: tr });
              }}
            >
              {/* the two ramps crossing */}
              <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 16" preserveAspectRatio="none">
                <path d="M0 15 L100 1" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" vectorEffect="non-scaling-stroke" fill="none" />
                <path d="M0 1 L100 15" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" vectorEffect="non-scaling-stroke" fill="none" />
              </svg>
              {w > 70 ? <span className="relative truncate px-1.5">{tr.label ?? t(`transitions.${tr.kind}`)}</span> : null}
              {!track.locked && onTransition ? (['start', 'end'] as const).map((side) => (
                <span key={side} role="presentation" data-transition-edge={side}
                  className="absolute inset-y-0 w-[6px] cursor-ew-resize"
                  style={side === 'start' ? { left: 0 } : { right: 0 }}
                  onPointerDown={(e) => startTransitionResize(e, tr, side)} />
              )) : null}
            </div>
          );
        })}
        {/* the crossfades the runtime applies on bare same-track overlaps: the ramps sit over the clips themselves,
            after the transition marks and before anything the app draws on the row. In the select tool each ramp has
            a hand (dragged to shape both fades), and an overlap too narrow for two gets its band as one hand, unless
            an authored transition mark already owns the pair. */}
        {near && !track.folded && !track.locked && !liftingHere && pxPerMs > 0 ? (
          <CrossfadeOverlay
            crossfades={(crossfades ?? []).filter((crossfade) => track.blocks.some((b) => b.clipId === crossfade.on)).map((crossfade) => {
              let shown = crossfade;
              if (rampDrag && rampDrag.key === crossfade.key) {
                shown = rampDrag.edge === 'both'
                  ? { ...shown, aOutMs: rampDrag.ms, outMs: rampDrag.ms, bInMs: rampDrag.ms, inMs: rampDrag.ms }
                  : rampDrag.edge === 'out'
                    ? { ...shown, aOutMs: rampDrag.ms, outMs: rampDrag.ms }
                    : { ...shown, bInMs: rampDrag.ms, inMs: rampDrag.ms };
              }
              /* the crossing in hand: the two ends move together on screen; the file is untouched until release */
              if (shiftDrag && shiftDrag.key === crossfade.key && shiftDrag.deltaMs) {
                shown = {
                  ...shown,
                  startMs: shown.startMs + shiftDrag.deltaMs,
                  endMs: shown.endMs + shiftDrag.deltaMs,
                  aEndMs: shown.aEndMs + shiftDrag.deltaMs,
                  bStartMs: shown.bStartMs + shiftDrag.deltaMs,
                };
              }
              /* the dot in hand: what the drag would write, shown before it is written */
              if (curveDrag && curveDrag.key === crossfade.key) {
                const { in: tiIn, out: tiOut } = curveDrag.tensions;
                shown = { ...shown, curve: [tiIn, tiOut], aCurve: [shown.aCurve[0], tiOut], bCurve: [tiIn, shown.bCurve[1]] };
              }
              return shown;
            })}
            pxPerMs={pxPerMs}
            width={trackPx}
            height={h}
            fromPx={thumbWindow.from}
            toPx={thumbWindow.to}
            markedKeys={transitionKeys}
            controls={prefs.crossfadeControls}
            onRampDown={mode === 'select' ? startCrossfadeRamp : undefined}
            onCurveDown={mode === 'select' && onEditOps ? startCrossfadeCurve : undefined}
            onCurveMenu={mode === 'select' && onEditOps ? openCurveMenu : undefined}
            onCurveReset={(crossfade) => writeTensions(crossfade, { in: 0, out: 0 })}
            onShiftDown={mode === 'select' && onEditOps ? startCrossfadeShift : undefined}
            unlinkedLabel={t('timeline.crossfadeUnlinked')}
          />
        ) : null}
        {/* the gap picked on this track (on its first row): ⌫ closes it, its menu works on it; nothing is drawn, only its
            place is kept (for automated UI checks) */}
        {near && gap && track.docIndex === gap.track && track.index === 1 ? (
          <div
            data-gap=""
            aria-hidden
            className="pointer-events-none absolute inset-y-[2px]"
            style={{
              left: Math.round(gap.startMs * pxPerMs),
              width: Math.max(2, Math.round(gap.endMs * pxPerMs) - Math.round(gap.startMs * pxPerMs) - 1),
            }}
          />
        ) : null}
        {near ? trackOverlay?.(track, pxPerMs) : null}
        {near && track.locked ? (
          <div
            className="pointer-events-none absolute inset-0 z-[20]"
            style={{
              backgroundImage:
                'repeating-linear-gradient(-45deg, transparent, transparent 5px, color-mix(in srgb, var(--accent) 16%, transparent) 5px, color-mix(in srgb, var(--accent) 16%, transparent) 10px)',
            }}
          />
        ) : null}
      </div>
    );
    });
  }, [
    tracks, laneIndexData, assetHint, trackPx, pxPerMs, ringed, selected, drag, waveUrl, mode, msAtClientX, onSplit, clipThumbs, posters, mediaTrouble, t, libraryTitle,
    openBlockMenu, openLaneMenu, onEditBlocks, collapseIfClick, selectOne, setSelected, clipElements, thumbWindow, view.width,
    chatClip, chatDraft, placedOf, pickForTrim, gap, withLinked, runSplit, trackOverlay,
    fadeOfBlock, fadeDrag, startFade, transitions, transitionDrag, pickedTransition, onPickTransition, onTransition, startTransitionResize, crossfades,
    rampDrag, startCrossfadeRamp, shiftDrag, startCrossfadeShift, transitionKeys, curveDrag, startCrossfadeCurve, openCurveMenu, writeTensions,
    nearFirst, nearLast, speedOn, hoveredBlock, onEnterCompound, snap, allBlocks, onSeek, totalMs, transcribed, captionPick,
    openSources, sourceLayers, toggleSource, onAddOverlay, keyframes, keyframeClipOf, curveOwnerId, onKeyframeEdit, prefs, curvePreview,
    addKeyframeOnClip, startRightStroke, strokeLit, rightStroke, startGainDot, gainTip,
  ]);

  const tickMarks = React.useMemo(() => ticks.map(({ ms, label }) => {
    return (
      <span
        key={ms}
        className={`absolute bottom-0 select-none border-l tabular-nums ${
          label ? 'top-0 pl-1 text-[10px] leading-[14px]' : 'top-[9px]'
        }`}
        style={{
          left: ms * pxPerMs,
          borderColor: label ? TL.line : TL.tick,
          /* labels are read to find a place: 82% of the text color, not the faintest tone */
          color: label ? 'color-mix(in srgb, var(--text-muted) 82%, transparent)' : undefined,
        }}
      >
        {label ? formatRulerLabel(ms, fps) : null}
      </span>
    );
  }), [ticks, pxPerMs, fps]);

  const playheadX = (scrubMs ?? timeMs) * pxPerMs;
  const shownRange = rangeDraft ?? range ?? null;
  /* the playhead is drawn on the outer layer (ruler top to bottom), so it takes off the scroll itself */
  const scrollLeft = view.left;

  /**
   * What release will look like — for a media-pane drop and for moving clips (the floating clip is not the landing).
   *   · `slot`: a see-through slot on the target row — the time is free, it lands here;
   *   · `line`: an insert line between rows — a new track opens here (no slot: it could only be drawn on a neighbor).
   * Drawn only where it can land (`droppable`); for a group one slot per clip, and none if slots overlap.
   */
  const landings = React.useMemo((): DropLanding[] => {
    if (assetHint) {
      if (assetHint.newTrack) {
        return [{
          type: 'line',
          startMs: assetHint.startMs,
          endMs: assetHint.endMs,
          top: laneBoundaryY(tracks, assetHint.laneIndex, padTop),
        }];
      }
      const top = trackSlotTop(tracks, assetHint.laneIndex, padTop);
      /* as tall as the row it lands on, in the look it will have there (words, a sticker) */
      const row = tracks[assetHint.laneIndex];
      const height = row ? rowH(row) : trackKindHeight(laneKindForHint(assetHint.blockKind));
      return [{
        type: 'slot',
        startMs: assetHint.startMs,
        endMs: assetHint.endMs,
        title: assetHint.title,
        color: assetHint.look === 'text' ? 'var(--clip-text)' : assetHint.look === 'sticker' ? 'var(--clip-sticker)' : KIND_COLOR[assetHint.blockKind],
        top,
        height,
        refused: Boolean(assetHint.error),
      }, ...(assetHint.editMode === 'insert' && !assetHint.error && onEditOps
        ? [{ type: 'insert' as const, startMs: assetHint.startMs, endMs: assetHint.startMs, top, height }] : [])];
    }
    const p = drag.preview;
    /* after release the preview only holds the place (DragPreview.landed); where it cannot land, nothing */
    if (!p || p.mode !== 'move' || p.landed || !p.droppable) return [];
    const landById = new Map<string, { startMs: number; endMs: number }>();
    landById.set(p.id, { startMs: p.landStartMs, endMs: p.landEndMs });
    for (const m of p.landMoves) landById.set(m.id, { startMs: m.startMs, endMs: m.endMs });
    const followById = new Map<string, { startMs: number; endMs: number }>();
    followById.set(p.id, { startMs: p.startMs, endMs: p.endMs });
    for (const m of p.moves) followById.set(m.id, { startMs: m.startMs, endMs: m.endMs });
    const out: DropLanding[] = [];
    for (const [id, land] of landById) {
      const home = tracks.findIndex((tr) => tr.blocks.some((b) => b.id === id));
      const block = blockById.get(id);
      if (!block || home < 0) continue;
      /* a spot that is taken: the new track the move opens above it */
      const opens = p.opens.get(id);
      const at = opens != null
        ? moveLandingLane({ action: 'insert', at: opens }, tracks, home)
        : p.laneDelta
        ? { laneIndex: home + p.laneDelta, newTrack: false }
        : moveLandingLane(id === p.id ? p.drop : { action: 'stay' }, tracks, home);
      /* the floating clip already sits at its own row and time: a slot there would just double it */
      const follow = followById.get(id);
      if (follow && !at.newTrack && at.laneIndex === home
        && Math.abs(follow.startMs - land.startMs) < 1) continue;
      out.push(landingForClip(block, land.startMs, land.endMs, at, tracks, padTop));
    }
    /* two slots on the same row and time = it cannot land here: none */
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        if (landingSlotsOverlap(out[i]!, out[j]!)) return [];
      }
    }
    /* an insert: the point it goes in at, on the row it lands on */
    if (p.insertAtMs != null) {
      const home = tracks.findIndex((tr) => tr.blocks.some((b) => b.id === p.id));
      const at = moveLandingLane(p.laneDelta ? { action: 'stay' } : p.drop, tracks, home + p.laneDelta);
      const row = tracks[at.laneIndex];
      if (row && !at.newTrack) {
        out.push({ type: 'insert', startMs: p.insertAtMs, endMs: p.insertAtMs, top: trackSlotTop(tracks, at.laneIndex, padTop), height: rowH(row) });
      }
    }
    return out;
  }, [allBlocks, assetHint, drag.preview, padTop, tracks, onEditOps]);

  /* the snap guide when snapped (to an edge, zero, a marker or the playhead) and landing right there (useBlockDrag
     landsFlush): over the playhead too, so the person sees it caught */
  const snapGuideMs = drag.preview?.snappedTo ? drag.preview.snappedTo.ms : (assetHint?.snapGuideMs ?? applyCutMs ?? null);

  /** The selected clips, in timeline order. */
  const selectedBlocks = React.useMemo(
    () => tracks.flatMap((tr) => tr.blocks).filter((b) => selected.includes(b.id)),
    [selected, tracks],
  );

  /** 能裁切的那一条：正好选中一条有画面的片段（kind 'video'，含图片），且它在 film.html 里有位置。 */
  const cropBlock = React.useMemo(() => {
    const one = selectedBlocks.length === 1 ? selectedBlocks[0] : null;
    return one && one.kind === 'video' && one.loc ? one : null;
  }, [selectedBlocks]);

  /**
   * 「AI 音效」的范围（V3.6 D2）：入出点 → 选中的画面 → 播放头所在看得见的画面。
   * 只有时间轴知道这三样，所以范围在这里算，面板只照着画。
   */
  const videoSfxFacts = React.useMemo((): VideoSfxFacts => {
    const picture = (b: TimelineBlock, track?: number) => ({
      id: b.id, kind: b.kind as string, startMs: b.startMs, endMs: b.endMs,
      src: b.src, clipId: b.clipId, track, title: b.title, inMs: b.inMs,
    });
    const onTracks = tracks.flatMap((tr) => tr.blocks.map((b) => picture(b, tr.docIndex)));
    const pictures = onTracks.filter((one) => one.kind === 'video');
    const picked = onTracks.filter((one) => one.kind === 'video' && selected.includes(one.id));
    const range = resolveVideoSfxRange({
      inOut: shownRange ? { startMs: shownRange.startMs, endMs: shownRange.endMs } : null,
      selected: picked,
      playheadMs: timeMs,
      visible: { fromMs: view.left / pxPerMs, toMs: (view.left + view.width) / pxPerMs },
      pictures,
    });
    return { range, pictures };
  }, [tracks, selected, shownRange, timeMs, view.left, view.width, pxPerMs]);

  /** 面板画在按钮旁边：按钮自己在屏幕上的位置就是面板的锚。 */
  const openVideoSfxAt = React.useCallback((anchor: VideoSfxAnchor) => {
    if (!onVideoSfx) return;
    onVideoSfx({ ...videoSfxFacts, anchor });
  }, [onVideoSfx, videoSfxFacts]);

  const openVideoSfx = React.useCallback(() => {
    const rect = videoSfxAnchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    openVideoSfxAt({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
  }, [openVideoSfxAt]);

  /**
   * Ripple trim to the playhead (Q / W): `start` takes the head of the clip off up to the playhead, `end` its tail
   * from it, and what follows on its track closes up (with linkage, what rides on the main track along). On the clips
   * given, else the selected ones the playhead is inside, else the main track's under it, else the one
   * under it on the targeted track, else the topmost under it; the clips linked to them go along. After Q the
   * playhead goes to the clip's start, where what was under it now is.
   */
  const rippleTrimToPlayhead = React.useCallback((edge: 'start' | 'end', given?: readonly TimelineBlock[]) => {
    const atMs = timeMsRef.current;
    const lockedRow = (b: TimelineBlock) => tracks.some((tr) => tr.locked && tr.blocks.some((x) => x.id === b.id));
    const inside = (b: TimelineBlock) => Boolean(b.clipId) && !lockedRow(b) && atMs > b.startMs + TOUCH_MS && atMs < b.endMs - TOUCH_MS;
    const all = tracks.flatMap((tr) => tr.blocks);
    const onMain = tracks.filter((tr) => tr.docIndex != null && tr.docIndex === mainDoc).flatMap((tr) => tr.blocks);
    const onTarget = tracks.filter((tr) => tr.lane === targetLaneRef.current).flatMap((tr) => tr.blocks);
    const lead = (given ?? all.filter((b) => selectedRef.current.includes(b.id))).find(inside)
      ?? onMain.find(inside) ?? onTarget.find(inside) ?? all.find(inside);
    if (!lead?.clipId) return;
    const ids = [lead.clipId, ...linkedIds(modelRef.current, [lead.clipId]).filter((id) => id !== lead.clipId)];
    const plan = planRippleTrimTo(modelRef.current, ids, edge, atMs, switchesOf(prefsRef.current));
    void runPlan(plan, `history.stepRippleTrimmed|${lead.clipId}`).then((done) => { if (done && edge === 'start') onSeek(lead.startMs); });
  }, [tracks, mainDoc, runPlan, onSeek]);

  /** Link clips (one `data-link`), or unlink them. */
  const linkBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    void runPlan({ ops: planLink(modelRef.current, ids), placed: new Map(), shortMs: 0 }, `history.stepLinked|${ids.slice(0, 2).join(', ')}`);
  }, [runPlan]);
  const unlinkBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    void runPlan({ ops: planUnlink(modelRef.current, ids), placed: new Map(), shortMs: 0 }, `history.stepUnlinked|${ids.slice(0, 2).join(', ')}`);
  }, [runPlan]);

  /* the commands keys bound outside call (see TimelineProps.commandsRef) */
  React.useEffect(() => {
    if (!commandsRef) return undefined;
    const all = () => tracks.flatMap((tr) => tr.blocks);
    const picked = () => all().filter((b) => selectedRef.current.includes(b.id));
    commandsRef.current = {
      rippleTrimStart: () => rippleTrimToPlayhead('start'),
      rippleTrimEnd: () => rippleTrimToPlayhead('end'),
      closeGap,
      link: () => linkBlocks(picked()),
      unlink: () => unlinkBlocks(picked()),
      selectSide: (dir) => { setSelected(sideTargets(tracks, timeMsRef.current, dir).map((b) => b.id)); },
      toggleMagnet: () => togglePref('magnet'),
      toggleSnap: () => togglePref('snap'),
      toggleLinkage: () => togglePref('linkage'),
      split: () => {
        const atMs = timeMsRef.current;
        const found = splitTargets(tracks, selectedRef.current, atMs, targetLaneRef.current);
        /* the clips linked to them too (runSplit leaves out those the playhead is not inside) */
        const ids = new Set(withLinked(found.map((b) => b.id)));
        if (found.length) void runSplit(all().filter((b) => ids.has(b.id)), atMs);
      },
      splitAll: () => { void runSplit(splitAllTargets(tracks, timeMsRef.current), timeMsRef.current); },
      cut: () => {
        const clips = picked().filter((b) => b.loc);
        if (!clips.length) return;
        onCopy?.(clips);
        void magnetRemove(clips);
      },
      trimFrame: (edge, frames) => {
        if (inHandRef.current) return;
        const blocks = picked();
        if (blocks.some((b) => !b.loc || !b.clipId || b.noLength)) return;
        const plan = planFrameTrim(modelRef.current, blocks.map((b) => b.clipId!), edge, frames, switchesOf(prefsRef.current));
        if (plan) void runPlan(plan, 'history.stepMove');
      },
      nudge: (frames) => {
        const ids = picked().flatMap((b) => (b.clipId ? [b.clipId] : []));
        if (!ids.length) return;
        const plan = planNudge(modelRef.current, ids, frames, switchesOf(prefsRef.current));
        if (plan) void runPlan(plan, 'history.stepMove');
      },
      overwriteTrackDown: () => {
        if (inHandRef.current) return;
        const clips = picked();
        if (clips.length !== 1) { setNotice(t('timeline.overwriteDownPickOne')); return; }
        const clip = clips[0]!;
        const plan = clip.loc && clip.clipId && !clip.noLength ? planOverwriteDown(modelRef.current, tracks, clip.clipId) : null;
        if (plan) void runPlan(plan, 'settings.shortcuts.actions.overwrite-track-down');
        else setNotice(t('timeline.overwriteDownUnavailable'));
      },
      zoomFit: () => zoomToStable(ZOOM_DEFAULT, { scroll: 0 }),
      target: () => tracks.find((tr) => tr.lane === targetLaneRef.current)?.docIndex ?? null,
      setTarget: (docIndex) => {
        const row = docIndex == null ? undefined : tracks.find((tr) => tr.docIndex === docIndex);
        setTargetLane(row?.lane ?? null);
      },
      revealLane: (docIndex) => {
        const laneIndex = tracks.findIndex((tr) => tr.docIndex === docIndex);
        const el = scrollRef.current;
        if (laneIndex < 0 || !el) return false;
        const top = trackSlotTop(tracks, laneIndex, padTopRef.current);
        const bottom = top + rowH(tracks[laneIndex]!);
        if (top < el.scrollTop) el.scrollTop = Math.max(0, top - GAP);
        else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + GAP;
        return true;
      },
    };
    return () => { commandsRef.current = null; };
  }, [commandsRef, tracks, rippleTrimToPlayhead, closeGap, linkBlocks, unlinkBlocks, togglePref, withLinked, runSplit, onCopy, magnetRemove, runPlan, zoomToStable, t]);

  /** A fade's entry for a clip's edge: put there at its default length, in one step. */
  const transitionEntries = React.useCallback((cut: CutRef, kinds: readonly TransitionKind[], presets = false): ContextMenuEntry[] => kinds.map((kind) => {
    const item = presets ? libraryIndex?.items.find((one) => one.id === `motions/move-${kind}` && one.place === 'cut' && one.lap) : null;
    const move = item?.motion?.in ? { in: item.motion.in, ...(item.motion.out ? { out: item.motion.out } : {}) } : null;
    return {
      id: `tr-${kind}-${cut.a ?? ''}-${cut.b ?? ''}`,
      label: t(`transitions.${kind}`),
      icon: <Blend size={14} />,
      disabled: presets && !move,
      onSelect: () => { void onTransition?.({ kind: 'add', type: kind, cut, ...(move ? { move } : {}) }).then((err) => { if (err) setDropError(err); }); },
    };
  }), [t, onTransition, libraryIndex]);

  /**
   * The context menu's items — all actions that exist elsewhere (split, copy, paste, delete). Items that cannot run
   * stay in place, disabled, with the reason (`hint`): an item that is "Delete" one time and "Copy" the next cannot be
   * learned.
   */
  const menuItems = React.useMemo((): ContextMenuEntry[] => {
    if (!menu) return [];
    if (menu.head) return headEntries(menu.head);
    /* a transition's mark (one the film has; none is put on from a menu: an agent writes transitions): taking it away */
    if (menu.transition) {
      const there = menu.transition;
      return [{
        id: 'tr-remove', label: t('transitions.remove'), icon: <Trash2 size={14} />, danger: true, shortcut: keyHint('remove'),
        onSelect: () => { void onTransition?.({ kind: 'remove', key: there.key }).then((err) => { if (err) setDropError(err); }); onPickTransition?.(null); },
      }];
    }
    const picked = menu.blocks;
    /* one clip, or one clip with the clips linked to it: the entries about a single clip are about the one clicked */
    const one = picked.length === 1 ? picked[0]!
      : menu.clicked && withLinked([menu.clicked.id]).length === picked.length ? menu.clicked : null;

    /* empty track space: paste here; in a gap, close it */
    if (!picked.length) {
      const laneLocked = Boolean(tracks.find((tr) => tr.lane === menu.lane)?.locked);
      const entries: ContextMenuEntry[] = [];
      /* a caption track: a caption put in here (its words typed in the inspector) */
      const captionRow = tracks.find((tr) => tr.lane === menu.lane)?.captions;
      if (captionRow && onAddCaption) {
        const at = menu.atMs;
        entries.push({ id: 'add-caption', label: t('captionTrack.addHere'), icon: <Plus size={14} />, disabled: laneLocked, onSelect: () => { void onAddCaption(captionRow.src, at).then((err) => { if (err) setDropError(err); }); } });
        return entries;
      }
      if (onPaste && menu.lane) {
        entries.push({
          id: 'paste',
          label: t('timeline.menuPaste'),
          icon: <ClipboardPaste size={14} />,
          shortcut: keyHint('paste'),
          disabled: !onPaste || !hasClipboard || !menu.lane || laneLocked,
          hint: laneLocked ? t('timeline.trackLocked') : t('timeline.menuPasteEmpty'),
          onSelect: () => { if (menu.lane) void onPaste?.(menu.lane, menu.atMs, true); },
        });
      }
      if (menu.gap && onEditOps) {
        const found = menu.gap;
        entries.push({
          id: 'close-gap',
          label: t('timeline.menuCloseGap'),
          icon: <BetweenHorizontalStart size={14} />,
          shortcut: keyHint('remove'),
          onSelect: () => closeGapOn(found),
        });
      }
      /* every gap on this track closed at once */
      const row = tracks.find((tr) => tr.lane === menu.lane);
      if (onEditOps && row?.docIndex != null && !laneLocked && gapsOf(modelRef.current, row.docIndex).length) {
        const doc = row.docIndex;
        entries.push({
          id: 'close-gaps',
          label: t('timeline.menuCloseGaps'),
          icon: <BetweenHorizontalStart size={14} />,
          onSelect: () => { void runPlan(planCloseTrackGaps(modelRef.current, doc, switchesOf(prefsRef.current)), 'history.stepGapsClosed'); },
        });
      }
      /* empty track space keeps to the place it was pressed: paste, a caption, a gap. No track organisation here
         (2026-12-21): that entry lives on the track head's and the clip's own menus. */
      return entries;
    }

    const pickedLocked = picked.some((b) => (
      tracks.some((tr) => tr.locked && tr.blocks.some((row) => row.id === b.id))
    ));
    const nowMs = timeMsRef.current;
    const spans = (b: TimelineBlock) => nowMs > b.startMs + MIN_BLOCK_MS && nowMs < b.endMs - MIN_BLOCK_MS;
    const canSplit = Boolean(onSplit && !pickedLocked && picked.some((b) => (b.loc || b.cue) && spans(b)));
    const out: ContextMenuEntry[] = [];
    const extra = blockMenuExtra?.(picked, menu.clicked) ?? [];
    if (extra.length) out.push(...extra, { id: 'extra-sep', separator: true });

    if (one && onSplit) {
      out.push({
        id: 'split',
        label: t('timeline.menuSplitHere'),
        icon: <Scissors size={14} />,
        shortcut: keyHint('split'),
        disabled: !canSplit,
        /* disabled for one reason only: the playhead is not over this clip */
        hint: t('timeline.menuSplitOutside'),
        onSelect: () => { void runSplit(picked); },
      });
    }
    /* ripple trims to the playhead (Q / W): off the head up to it, or off the tail from it, closing up */
    if (one && onEditOps && one.clipId) {
      const under = spans(one) && !pickedLocked;
      out.push({
        id: 'ripple-start',
        label: t('timeline.menuRippleStart'),
        icon: <ArrowLeftToLine size={14} />,
        shortcut: keyHint('ripple-start'),
        disabled: !under,
        hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuSplitOutside'),
        onSelect: () => { rippleTrimToPlayhead('start', [one]); },
      }, {
        id: 'ripple-end',
        label: t('timeline.menuRippleEnd'),
        icon: <ArrowRightToLine size={14} />,
        shortcut: keyHint('ripple-end'),
        disabled: !under,
        hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuSplitOutside'),
        onSelect: () => { rippleTrimToPlayhead('end', [one]); },
      });
    }
    /* its speed by its edges (lib/clip-speed): on, the edge handles change the speed instead of trimming */
    if (onEditOps && picked.some((b) => b.clipId)) {
      const speedable = picked.some((b) => b.clipId && canChangeSpeed(b));
      const curved = picked.some((b) => b.clipId && b.speedCurve?.length);
      out.push({
        id: 'speed', label: t('timeline.speed'), checked: speedOn,
        disabled: pickedLocked || !speedable,
        hint: pickedLocked ? t('timeline.trackLocked') : !speedable && curved ? t('inspector.speedCurveHint') : t('timeline.speedNone'),
        /* one function with the disc's Speed sector (lib/clip-commands) */
        onSelect: toggleSpeed,
      });
    }
    /* Reverse (倒放): the clip's own time remap read backwards (lib/time-remap-actions) — the picture, its sound, the
       preview and the export all follow that mapping already, so nothing is re-encoded and nothing is copied to disk.
       One write of one field: the clip keeps its place and its length, and one press is one undo step. */
    if (one && onEditOps) {
      const reversed = reversedNow(one);
      const reversal = reverseClipOps(one, pickedLocked);
      const refuse = reversal.ok ? null
        : reversal.reason === 'locked' ? t('timeline.trackLocked')
          : reversal.reason === 'decode' ? t('timeline.speedNone')
            : t(REVERSE_REFUSAL_HINT[reversal.reason]);
      out.push({
        id: 'reverse', label: reversed ? t('timeline.menuUnreverse') : t('timeline.menuReverse'),
        icon: <RotateCcw size={14} />, checked: reversed, disabled: !reversal.ok,
        ...(refuse ? { hint: refuse, note: refuse } : {}),
        onSelect: () => {
          if (!reversal.ok) return;
          void onEditOps(reversal.ops, 'history.stepReverse').then((err) => { if (err) setDropError(err); });
        },
      });
    }
    /* Reverse keyframes (反转关键帧): every channel of the picked clips mirrored in time (lib/keyframe-mirror), one undo
       step for all of them. Nothing to mirror is the one reason it is off. */
    if (onEditOps && keyframeClipOf) {
      const keyed = picked.map((block) => ({ block, clip: block.clipId ? keyframeClipOf(block) : null }));
      const ops = keyed.flatMap(({ clip }) => (clip ? mirrorClipOps(clip, keyframes) : []));
      out.push({
        id: 'reverse-keyframes', label: t('timeline.menuMirrorKeyframes'),
        icon: <FlipHorizontal2 size={14} />, disabled: !ops.length,
        ...(ops.length ? {} : { hint: t('timeline.menuMirrorNone'), note: t('timeline.menuMirrorNone') }),
        onSelect: () => { void onEditOps(ops, 'history.stepMirrorKeyframes').then((err) => { if (err) setDropError(err); }); },
      });
    }
    /* Show clip keyframes: one property at a time, per clip, remembered on this machine (a view choice only — it is
       never an undo step and never a film.html field). The clip menu Premiere has: Motion ▸, Opacity, Time Remapping;
       a sound clip adds Volume. Time remapping is this band, not an FX entry. */
    if (one?.clipId && keyframeClipOf) {
      const clipId = one.clipId;
      const visual = one.kind === 'mg' || one.kind === 'video';
      const audible = one.kind === 'voice' || one.kind === 'sfx' || one.kind === 'music' || Boolean(one.ownAudio);
      const shown = prefs.clipCurveChannels[clipId] ?? null;
      const pick = (key: ClipCurveKey): void => writeClipCurveChannel(clipId, shown === key ? null : key);
      const row = (key: ClipCurveKey, label: string): ContextMenuEntry => ({
        id: `clip-curve-${key}`, label, checked: shown === key,
        /* the one checked row is the way back off: a clip has one slot, so choosing cancels it again */
        onSelect: () => pick(key),
      });
      const eligibility = timeRemapBlockEligibility(one, pickedLocked);
      const remapHint = eligibility.ok
        ? one.speedCurve?.length ? t('inspector.speedCurveHint') : undefined
        : eligibility.reason === 'locked' ? t('timeline.timeRemapLocked')
          : eligibility.reason === 'static' ? t('timeline.timeRemapStatic')
            : eligibility.reason === 'decode' ? t('timeline.timeRemapDecode') : t('timeline.speedNone');
      const submenu: ContextMenuEntry[] = [];
      if (visual) {
        submenu.push({
          id: 'clip-curve-motion', label: t('timeline.curve.motion'), openWhenAllDisabled: true,
          submenu: [
            row('translate.x', t('timeline.curve.positionX')),
            row('translate.y', t('timeline.curve.positionY')),
            row('scale', t('timeline.curve.scale')),
            row('rotate', t('timeline.curve.rotate')),
          ],
        });
        submenu.push(row('opacity', t('timeline.curve.opacity')));
      }
      if (visual) {
        submenu.push({
          id: 'clip-curve-timeRemap', label: t('timeline.curve.timeRemap'), checked: shown === 'timeRemap',
          disabled: !eligibility.ok || Boolean(one.speedCurve?.length),
          ...(remapHint ? { hint: remapHint, note: remapHint } : {}),
          onSelect: () => pick('timeRemap'),
        });
      }
      if (audible) submenu.push(row('gainDb', t('timeline.curve.volume')));
      if (audible) {
        submenu.push({
          ...row('balance', t('timeline.curve.pan')),
          ...(shown === 'balance' ? { note: t('timeline.strip.noPan') } : {}),
        });
      }
      if (submenu.length) {
        out.push({ id: 'show-clip-curves', label: t('timeline.curve.show'), checked: shown != null, submenu });
      }
    }
    /* Paste Attributes → Time Remap: only the separate whole-curve clipboard enables this flow. */
    if (one && onEditOps) {
      const eligibility = timeRemapBlockEligibility(one, pickedLocked);
      const hint = !remapClipboard.curve ? t('clipAttrs.nothing')
        : !eligibility.ok
          ? eligibility.reason === 'locked' ? t('timeline.timeRemapLocked')
            : eligibility.reason === 'static' ? t('timeline.timeRemapStatic')
              : eligibility.reason === 'decode' ? t('timeline.timeRemapDecode') : t('timeline.speedNone')
          : undefined;
      out.push({
        id: 'paste-attributes-time-remap', label: t('clipAttrs.pasteMenu'), icon: <ClipboardPaste size={14} />,
        disabled: !remapClipboard.curve || !eligibility.ok, hint,
        submenu: [{
          id: 'paste-time-remap', label: t('timeline.timeRemap'), icon: <Gauge size={14} />,
          disabled: !remapClipboard.curve || !eligibility.ok, hint,
          onSelect: () => {
            const docIndex = tracks.find((track) => track.blocks.some((block) => block.id === one.id))?.docIndex;
            const plan = timeRemapAttributesPlan(modelRef.current, one, remapClipboard.curve, {
              ripple: docIndex != null && magnetOn(modelRef.current, docIndex, prefsRef.current.magnet),
              ...switchesOf(prefsRef.current),
            });
            if (!plan) return;
            void runPlan(plan, `history.stepTimeRemap|${one.clipId}`);
          },
        }],
      });
    }
    /* clips that go together: link them, or take them apart */
    if (onEditOps) {
      const ids = picked.flatMap((b) => (b.clipId ? [b.clipId] : []));
      const linkOps = planLink(modelRef.current, ids);
      const unlinkOps = planUnlink(modelRef.current, ids);
      if (linkOps.length && ids.length > 1) {
        out.push({
          id: 'link', label: t('timeline.menuLink'), icon: <Link2 size={14} />, disabled: pickedLocked, hint: t('timeline.trackLocked'),
          onSelect: () => { linkBlocks(picked); },
        });
      }
      if (unlinkOps.length) {
        out.push({
          id: 'unlink', label: t('timeline.menuUnlink'), icon: <Link2Off size={14} />, disabled: pickedLocked, hint: t('timeline.trackLocked'),
          onSelect: () => { unlinkBlocks(picked); },
        });
      }
    }
    /* the picked clips as one compound clip (a film of their own), and one taken apart */
    const placed = picked.filter((b) => b.clipId && b.loc && parseFilmDocLoc(b.loc) != null);
    if (onCompound && placed.length && placed.length === picked.length) {
      out.push({
        id: 'compound', label: t('timeline.menuCompound'), icon: <Layers size={14} />, shortcut: keyHint('compound'),
        disabled: pickedLocked, hint: t('timeline.trackLocked'), onSelect: () => { onCompound(placed); },
      });
    }
    if (one && onUncompound && compoundFolder(one.src)) {
      out.push({
        id: 'uncompound', label: t('timeline.menuUncompound'), icon: <Layers size={14} />, shortcut: keyHint('uncompound'),
        disabled: pickedLocked, hint: t('timeline.trackLocked'), onSelect: () => { onUncompound(one); },
      });
    }
    /* the videos' sounds onto tracks of their own: their pictures and sounds edited apart from then on */
    if (onDetachAudio && picked.some(canDetachAudio)) {
      const heard = picked.filter(hasSoundToDetach);
      out.push({
        id: 'detach-audio',
        label: t('timeline.menuDetachAudio'),
        icon: <Waves size={14} />,
        disabled: !heard.length || pickedLocked,
        hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuDetachAudioNone'),
        onSelect: () => { void onDetachAudio(heard); },
      });
    }
    const enableEdits = toggleClipEdits(picked);
    if (onEditBlocks && enableEdits.length) {
      const enable = enableEdits[0]!.value === null;
      out.push({
        id: 'toggle-clip', label: t(enable ? 'timeline.menuEnableClip' : 'timeline.menuDisableClip'),
        icon: enable ? <Eye size={14} /> : <EyeOff size={14} />, shortcut: keyHint('toggle-clip'),
        disabled: pickedLocked, hint: t('timeline.trackLocked'),
        onSelect: () => { void onEditBlocks(enableEdits); },
      });
    }
    /* a clip's own sound: film.html's `volume` 0 is silent; unmuted it plays as is (the inspector sets a level) */
    const sounding = picked.filter((b) => b.loc && parseFilmDocLoc(b.loc) != null
      && (b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || Boolean(b.ownAudio)));
    if (onEditBlocks && sounding.length) {
      const allSilent = sounding.every((b) => b.silent);
      out.push({
        id: 'mute', label: t(allSilent ? 'timeline.menuUnmute' : 'timeline.menuMute'), icon: allSilent ? <Volume2 size={14} /> : <VolumeX size={14} />,
        disabled: pickedLocked, hint: t('timeline.trackLocked'),
        onSelect: () => { void onEditBlocks(sounding.map((b) => ({ loc: b.loc!, prop: 'volume', value: allSilent ? null : 0 }))); },
      });
    }
    /* AI-00: the exact −3 dB command on the picked clips' own material gain (menu entry of the shared command) */
    if (onLowerGain3) {
      out.push({
        id: 'gain-down-3db', label: t('timeline.menuLowerGain3db'), icon: <Volume2 size={14} />,
        shortcut: keyHint('clip-gain-down-3db'),
        disabled: pickedLocked || !sounding.length,
        hint: pickedLocked ? t('timeline.trackLocked') : t('editCommand.notEditable'),
        onSelect: () => { onLowerGain3(picked); },
      });
    }
    /* fades at the clip's start and end (lib/transitions) */
    if (one && onTransition && one.clipId && !pickedLocked) {
      const row = tracks.find((tr) => tr.blocks.some((b) => b.id === one.id));
      const at = (ms: number) => (row?.docIndex != null ? cutNear(modelRef.current, row.docIndex, ms, 1) : null);
      const start = at(one.startMs), end = at(one.endMs);
      const startCut: CutRef = { a: start?.b === one.clipId ? start.a : null, b: one.clipId };
      const endCut: CutRef = { a: one.clipId, b: end?.a === one.clipId ? end.b : null };
      const transformCut = startCut.a && endCut.b
        ? Math.abs(menu.atMs - one.startMs) <= Math.abs(menu.atMs - one.endMs) ? startCut : endCut
        : startCut.a ? startCut : endCut.b ? endCut : null;
      out.push(
        { id: 'tr-sep-1', separator: true },
        ...transitionEntries(startCut, ['fade-in']),
        ...transitionEntries(endCut, ['fade-out']),
        ...(transformCut && (one.kind === 'video' || one.kind === 'mg') ? [{
          id: 'tr-transform', label: t('transitions.atCut'), submenu: transitionEntries(transformCut, TRANSFORM_KINDS, true),
        }] : []),
        { id: 'tr-sep-2', separator: true },
      );
    }
    /* a clip whose file went away: point it at the file again (found by name in the project, or a new one) */
    if (one?.src && onRelink && mediaTrouble?.get(one.src) === 'missing') {
      const found = relinkCandidates?.(one.src) ?? [];
      out.push({
        id: 'relink',
        label: t('timeline.menuRelink'),
        icon: <Link2 size={14} />,
        submenu: [
          ...found.slice(0, 8).map((path) => ({ id: `relink:${path}`, label: path, onSelect: () => onRelink(one, path) })),
          ...(found.length ? [{ id: 'relink-sep', separator: true } as const] : []),
          { id: 'relink-pick', label: t('timeline.menuRelinkPick'), onSelect: () => onRelink(one, null) },
        ],
      });
    }
    if (onCopy) {
      out.push({
        id: 'copy',
        label: t('timeline.menuCopy'),
        icon: <Copy size={14} />,
        shortcut: keyHint('copy'),
        disabled: !picked.some((b) => b.loc),
        hint: t('timeline.menuCopyNone'),
        onSelect: () => onCopy(picked.filter((b) => b.loc)),
      });
    }
    if (onPaste) {
      const laneToPaste = one ? laneOfBlock(tracks, one.id) : (picked[0] ? laneOfBlock(tracks, picked[0].id) : null);
      out.push({
        id: 'paste',
        label: t('timeline.menuPaste'),
        icon: <ClipboardPaste size={14} />,
        shortcut: keyHint('paste'),
        disabled: !hasClipboard || !laneToPaste || pickedLocked,
        hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuPasteEmpty'),
        onSelect: () => { if (laneToPaste) void onPaste(laneToPaste, menu.atMs); },
      });
    }
    if (onDuplicate) {
      out.push({
        id: 'duplicate', label: t('stageMenu.duplicate'), icon: <CopyPlus size={14} />, shortcut: keyHint('duplicate'),
        disabled: pickedLocked || !picked.some((b) => b.clipId), hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuCopyNone'),
        /* one function with the disc's Duplicate sector (lib/clip-commands) */
        onSelect: () => runDuplicate(picked),
      });
    }
    /* exporting one clip is for MG only: its point is a transparent background, which only an MG page has */
    if (onExportBlock && one?.kind === 'mg') {
      out.push({
        id: 'export',
        label: t('timeline.menuExportClip'),
        icon: <Download size={14} />,
        /* a clip without an id is not on film.html and cannot be found by it */
        disabled: !one.clipId,
        hint: t('timeline.menuExportNoId'),
        onSelect: () => { if (one.clipId) onExportBlock(one.clipId); },
      });
    }
    if (onRemove || onRemoveMany || onEditOps) {
      out.push({ id: 's2', separator: true });
      out.push({
        id: 'remove',
        label: t('timeline.removeBlock'),
        icon: <Trash2 size={14} />,
        danger: true,
        disabled: pickedLocked || !picked.some((b) => b.loc),
        hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuCopyNone'),
        shortcut: keyHint('remove'),
        /* as ⌫: a gap is left */
        onSelect: () => { void magnetRemove(picked); },
      });
      if (onEditOps) {
        out.push({
          id: 'ripple',
          label: t('timeline.rippleRemove'),
          icon: <Trash2 size={14} />,
          danger: true,
          disabled: pickedLocked || !picked.some((b) => b.loc),
          hint: pickedLocked ? t('timeline.trackLocked') : t('timeline.menuCopyNone'),
          shortcut: keyHint('ripple-delete'),
          onSelect: () => { void rippleRemove(picked); },
        });
      }
    }
    /* a caption's cues: what a clip's menu does that a line of words has (no speed, sound, media or file of its own) */
    if (picked.length && picked.every((b) => b.cue)) return out.filter((e) => 'separator' in e || CUE_MENU.has(e.id));
    return out;
  }, [
    menu, t, keyHint, onSplit, onDetachAudio, onRemove, onRemoveMany, onCopy, onPaste, onExportBlock, mediaTrouble, relinkCandidates,
    onRelink, hasClipboard, runSplit, removeMany, rippleRemove, magnetRemove, onEditOps, onAddCaption, tracks, blockMenuExtra, headEntries, withLinked,
    runPlan, closeGapOn, rippleTrimToPlayhead, linkBlocks, unlinkBlocks, transitions, onTransition, onPickTransition, transitionEntries,
    speedOn, selectedKey, toggleSpeed, runDuplicate, onEditBlocks, onDuplicate, onCompound, onUncompound, withTrackOrganizer,
    remapClipboard, prefs, keyframeClipOf, stage,
  ]);

  /**
   * The strip menu's entries — FL Studio's audio clip menu, kept to the two groups this build writes: `automation`
   * (the clip's shown curve: volume, or its pan) and `fade` (the clip's own fades, and the power each ramp takes). Every
   * write is one edit through `onEditOps`, an undo step like the handles' own.
   */
  const stripItems = React.useMemo((): ContextMenuEntry[] => {
    if (!stripMenu) return [];
    const block = stripMenu.block;
    const clipId = block.clipId;
    const row = tracks.find((tr) => tr.blocks.some((b) => b.id === block.id));
    const locked = Boolean(row?.locked) || !onEditOps;
    const audible = block.kind === 'voice' || block.kind === 'sfx' || block.kind === 'music'
      || Boolean(block.ownAudio) || hasVolume(block);
    const visual = block.kind === 'video' || block.kind === 'mg';
    if (!clipId || locked) return [{ id: 'strip-none', label: t('timeline.strip.noClip'), disabled: true }];
    const shown = prefs.clipCurveChannels[clipId] ?? null;
    const pick = (key: ClipCurveKey): void => { writeClipCurveChannel(clipId, shown === key ? null : key); setStripMenu(null); };
    const curveRow = (key: ClipCurveKey, label: string): ContextMenuEntry => ({
      id: `strip-curve-${key}`, label, checked: shown === key, onSelect: () => pick(key),
    });
    const fade = fadesRef.current?.get(clipId) ?? [0, 0] as FadeMs;
    const tension = fadeCurves?.get(clipId) ?? null;
    /** The two ramps' tensors: the side not named keeps the one the film has (0 = a straight ramp). */
    const shaped = (edge: FadeEdge, value: number): [number, number] => {
      const kept = tension ?? [0, 0];
      return edge === 'in' ? [value, kept[1]] : [kept[0], value];
    };
    const write = (edits: readonly unknown[], label: string): void => {
      setStripMenu(null);
      if (!edits.length || !onEditOps) return;
      void onEditOps([{ op: 'props', edits } as unknown as Op], label).then((err) => { if (err) setDropError(err); });
    };
    const asFade = { id: clipId, startMs: block.startMs, endMs: block.endMs, fade, manual: fadeManuals?.get(clipId) ?? null };
    const entries: ContextMenuEntry[] = [];
    /* automation: the clip's shown curve (one slot, as the full menu's "show clip keyframes"). The top-left ▶ menu is
       the single place to pick what the clip's line controls, so it carries the same full property list the clip menu
       has — motion ▸, opacity, time remap, volume, pan — not just volume/opacity. */
    const auto: ContextMenuEntry[] = [];
    if (visual) {
      auto.push({
        id: 'strip-curve-motion', label: t('timeline.curve.motion'), openWhenAllDisabled: true,
        submenu: [
          curveRow('translate.x', t('timeline.curve.positionX')),
          curveRow('translate.y', t('timeline.curve.positionY')),
          curveRow('scale', t('timeline.curve.scale')),
          curveRow('rotate', t('timeline.curve.rotate')),
        ],
      });
    }
    if (visual) auto.push(curveRow('opacity', t('timeline.curve.opacity')));
    if (visual) {
      const eligibility = timeRemapBlockEligibility(block, Boolean(row?.locked));
      const hint = eligibility.ok
        ? block.speedCurve?.length ? t('inspector.speedCurveHint') : undefined
        : eligibility.reason === 'locked' ? t('timeline.timeRemapLocked')
          : eligibility.reason === 'static' ? t('timeline.timeRemapStatic')
            : eligibility.reason === 'decode' ? t('timeline.timeRemapDecode') : t('timeline.speedNone');
      auto.push({
        ...curveRow('timeRemap', t('timeline.curve.timeRemap')),
        disabled: !eligibility.ok || Boolean(block.speedCurve?.length),
        ...(hint ? { hint, note: hint } : {}),
      });
    }
    if (audible) auto.push(curveRow('gainDb', t('timeline.curve.volume')));
    if (audible) {
      auto.push({
        ...curveRow('balance', t('timeline.curve.pan')),
        ...(shown === 'balance' ? { note: t('timeline.strip.noPan') } : {}),
      });
    }
    if (auto.length) {
      entries.push({ id: 'strip-automation', label: t('timeline.strip.automation'), icon: <Waves size={14} />, submenu: auto });
    }
    /* 录屏的镜头跟随：这段素材带着录制时的缩放段时，一键写成片段自己的 scale / translate 关键帧。
       键落在片段自己的秒上（trimFrom 是片段在素材里的起点），写的是既有关键帧与 style 两个操作，一步撤销。 */
    const plan = block.src ? screencastOf(block.src) : null;
    if (plan && plan.zoom.length && onEditOps && keyframeClipOf) {
      /* 片段的画面尺寸：缩放平移是按「片段画多大」算的。取片段自己的 box/size（改过大小的录屏比舞台小得多，
         按舞台算会把它推出画面），两样都没有才是整幅舞台。 */
      const own = keyframeClipOf(block) as { style?: string; box?: unknown; size?: unknown } | null;
      const ownBox = own?.box as { w?: number; h?: number } | undefined;
      const rawSize = (own?.size as { w?: number; h?: number } | undefined)
        ?? (ownBox && typeof ownBox === 'object' ? { w: ownBox.w ?? 0, h: ownBox.h ?? 0 } : undefined);
      const ownSize: { w: number; h: number } | undefined = rawSize ? { w: rawSize.w ?? 0, h: rawSize.h ?? 0 } : undefined;
      const frameOf = () => (ownSize && ownSize.w > 0 && ownSize.h > 0
        ? { width: ownSize.w, height: ownSize.h }
        : stage ? { width: stage.w, height: stage.h } : { width: plan.source.width, height: plan.source.height });
      /* 改过速的片段：段是源时间，键要重定时。匀速能按倍数换（zoomKeys 的 speed）；速度曲线是非线性的，
         换算不出一条直线，宁可不给这一项，也不把镜头跟随写歪。 */
      const curve = Boolean(block.speedCurve?.length);
      const speed = typeof block.speed === 'number' && block.speed > 0 ? block.speed : 1;
      entries.push({
        id: 'strip-screencast',
        label: t('timeline.strip.screencast').replace('{n}', String(plan.zoom.length)),
        icon: <ScanEye size={14} />,
        ...(curve ? { disabled: true, hint: t('timeline.strip.speedOnly'), note: t('timeline.strip.speedOnly') } : {}),
        onSelect: () => {
          setStripMenu(null);
          if (curve) return;
          const frame = frameOf();
          const offsetS = (block.anchor?.trimFrom ?? 0) / 1000;
          const lengthS = Math.max(0.001, (block.endMs - block.startMs) / 1000);
          const ops = applyZoomOps({
            plan,
            clip: { id: clipId, style: (own as { style?: string } | null)?.style },
            frame, offsetS, lengthS, speed,
          });
          if (!ops.length) return;
          void onEditOps(ops as never, 'history.stepEdit').then((err) => { if (err) setDropError(err); });
        },
      });
      /* 「镜头段…」：把录制时的几段推拉摆到一张表里改（起止 / 焦点 / 倍率），改完写回同一个片段的關鍵帧。
         覆盖页不烘缩放——它每帧从片段的 transform 上读镜头，所以光标、波纹与画框一起跟上，不用重新生成文件。 */
      entries.push({
        id: 'strip-screencast-edit',
        label: t('timeline.strip.screencastEdit'),
        icon: <ScanEye size={14} />,
        ...(curve ? { disabled: true, hint: t('timeline.strip.speedOnly'), note: t('timeline.strip.speedOnly') } : {}),
        onSelect: () => {
          setStripMenu(null);
          if (curve) return;
          setZoomEdit({
            plan,
            clipId,
            style: (own as { style?: string } | null)?.style,
            frame: frameOf(),
            offsetS: (block.anchor?.trimFrom ?? 0) / 1000,
            lengthS: Math.max(0.001, (block.endMs - block.startMs) / 1000),
            speed,
          });
        },
      });
    }
    /* 聚光灯与点击波纹：那段录屏旁边有一页现成的覆盖 HTML（主进程按元数据生成、随录屏一起 bring 进工程）时，
       一键把它作为片段压在这段录屏上方。关键帧画不出「压暗留洞」和「点击扩散」，所以走覆盖页；框与录屏一致。 */
    const covering = block.src ? overlayOf(block.src) : null;
    /* 这一页现在也画框与光标：有画框（内边距）或光标轨迹时同样值得压上去 */
    const hasMarks = Boolean(plan && (plan.spotlight.length || plan.clicks.length || plan.cursor.length || plan.frame.padding > 0));
    /* 录完直接「放到时间轴」时这一页已经在条上了：不要叠第二层 */
    const alreadyUp = Boolean(covering && tracks.some((tr) => tr.blocks.some((one) => String(one.src ?? '') === covering)));
    if (covering && hasMarks && onEditOps && !alreadyUp) {
      const clip = keyframeClipOf?.(block) as { box?: unknown; size?: unknown } | null;
      /* 覆盖页只能原速播（一页 HTML 没有 speed）：片段改过速时时间对不上，宁可不给这一项 */
      const retimed = Boolean(block.speedCurve?.length)
        || (typeof block.speed === 'number' && Math.abs(block.speed - 1) > 1e-6);
      entries.push({
        id: 'strip-spotlight',
        label: t('timeline.strip.spotlight'),
        icon: <ScanEye size={14} />,
        ...(retimed ? { disabled: true, hint: t('timeline.strip.speedOnly'), note: t('timeline.strip.speedOnly') } : {}),
        onSelect: () => {
          setStripMenu(null);
          if (retimed) return;
          const box = clip?.box;
          const size = clip?.size ?? (box && typeof box === 'object'
            ? { w: (box as { w?: number }).w ?? 0, h: (box as { h?: number }).h ?? 0 }
            : undefined);
          const length = Math.max(0.001, (block.endMs - block.startMs) / 1000);
          /* 片段裁过头时，页面要从录制里的那一刻开始放：time 的起点就是 trimFrom 的秒数（跟镜头跟随同一个基准） */
          const fromS = Math.max(0, (block.anchor?.trimFrom ?? 0) / 1000);
          const placed = {
            src: covering,
            at: Math.round(block.startMs) / 1000,
            time: [Number(fromS.toFixed(3)), Number((fromS + length).toFixed(3))],
            ...(box ? { box } : {}),
            ...(size ? { size } : {}),
            /* 这一页每帧去读下面那段录屏的 transform：记下是谁，改镜头段时光标与框自动跟着走 */
            attrs: { 'data-shot': String(block.id) },
          };
          const above = (row?.docIndex ?? 0) + 1;
          void onEditOps([{ op: 'insert', clip: placed as never, at: placed.at, track: { insert: above } }], 'history.stepDrop')
            .then((err) => { if (err) setDropError(err); });
        },
      });
    }
    /* fades: take them off, or shape one ramp (a power: 0 is a straight ramp) */
    if (audible || visual || block.ownAudio) {
      entries.push(
        { id: 'strip-sep', separator: true },
        {
          id: 'strip-fade-reset', label: t('timeline.strip.fadeReset'), icon: <Blend size={14} />,
          disabled: fade[0] === 0 && fade[1] === 0,
          onSelect: () => write(defaultFadeEdits([asFade], 0), 'history.stepFade'),
        },
        {
          id: 'strip-fade-in', label: t('timeline.strip.fadeIn'),
          disabled: !(fade[0] > 0),
          hint: !(fade[0] > 0) ? t('timeline.strip.noFade') : undefined,
          submenu: [
            { id: 'strip-fade-in-linear', label: t('timeline.strip.linear'), checked: (tension?.[0] ?? 0) === 0, onSelect: () => write([{ clip: clipId, prop: 'fadeCurve', value: shaped('in', 0) }], 'history.stepFade') },
            { id: 'strip-fade-in-smooth', label: t('timeline.strip.smooth'), checked: (tension?.[0] ?? 0) === 0.5, onSelect: () => write([{ clip: clipId, prop: 'fadeCurve', value: shaped('in', 0.5) }], 'history.stepFade') },
          ],
        },
        {
          id: 'strip-fade-out', label: t('timeline.strip.fadeOut'),
          disabled: !(fade[1] > 0),
          hint: !(fade[1] > 0) ? t('timeline.strip.noFade') : undefined,
          submenu: [
            { id: 'strip-fade-out-linear', label: t('timeline.strip.linear'), checked: (tension?.[1] ?? 0) === 0, onSelect: () => write([{ clip: clipId, prop: 'fadeCurve', value: shaped('out', 0) }], 'history.stepFade') },
            { id: 'strip-fade-out-smooth', label: t('timeline.strip.smooth'), checked: (tension?.[1] ?? 0) === 0.5, onSelect: () => write([{ clip: clipId, prop: 'fadeCurve', value: shaped('out', 0.5) }], 'history.stepFade') },
          ],
        },
      );
    }
    return entries;
  }, [stripMenu, tracks, prefs, onEditOps, t, fadesRef, fadeManuals, fadeCurves]);

  inHandRef.current = Boolean(drag.preview || assetHint || marquee || rangeDraft || referDraft || scrubbing || laneOrder || fadeDrag || transitionDrag);

  return (
    /* no background on the outer box: the pane's rounded corners come from the pane's own background */
    <div
      ref={rootRef}
      data-timeline=""
      /* Speed on: the picture's Esc leaves it to the timeline (FilmStageSelect) */
      data-speed-mode={speedOn ? '' : undefined}
      data-crossfade-controls={prefs.crossfadeControls ? '1' : '0'}
      data-timeline-tool={mode}
      className="relative isolate overflow-hidden flex min-h-0 min-w-0 flex-1 flex-col"
      /* any press here takes focus out of a text field: most presses preventDefault (which also stops the browser's
         own blur), and a focused field would keep eating Space */
      onPointerDownCapture={(e) => {
        const active = document.activeElement;
        if (active && active !== e.target && isTypingTarget(active) && !isTypingTarget(e.target)) {
          (active as HTMLElement).blur();
        }
        if (mode === 'brush' && e.button === 2) startBrushRight(e);
      }}
      onContextMenuCapture={(e) => {
        if (mode === 'brush' && e.target instanceof Element && e.target.closest('[data-lane-index], .tl-scroll')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {/* ── Toolbar: mode (select / split) · undo / redo / history · split · status · the switches · zoom · subtitles ── */}
      <div
        ref={toolbarRef}
        data-timeline-tool={mode}
        className="@container relative flex h-[34px] shrink-0 items-center gap-1.5 border-b px-2"
        style={{ background: TL.head, borderColor: TL.line }}
      >
        <ModePicker
          mode={mode}
          onPick={setMode}
          tools={tools}
          canSplit={Boolean(onSplit)}
          canBrush={Boolean(onBrushPlace)}
                    canText={canText}
        />
        {mode !== 'select' ? (
          <span
            data-tool-scope=""
            title={t(toolScopeKey(mode))}
            className="max-w-[190px] truncate rounded-[6px] px-1.5 py-0.5 text-[11px] leading-4"
            style={{ color: 'var(--accent)', background: 'var(--accent-soft)' }}
          >
            {t(toolScopeKey(mode))}
          </span>
        ) : null}
        <span className="mx-0.5 h-4 w-px" style={{ background: TL.line }} />

        {history ? (
          <>
            <ToolButton
              onClick={() => history.step('undo')}
              disabled={!history.canUndo}
              label={t('history.undo')}
              hint={keyHint('undo')}
              testId="undo"
            >
              <Undo2 size={16} />
            </ToolButton>
            <ToolButton
              onClick={() => history.step('redo')}
              disabled={!history.canRedo}
              label={t('history.redo')}
              hint={keyHint('redo')}
              testId="redo"
            >
              <Redo2 size={16} />
            </ToolButton>
            {/* edit history next to undo: it answers "where does the next ⌘Z go" (not version history) */}
            {history.ops && history.rollbackTo ? (
              <OpsButton ops={history.ops} onRollback={history.rollbackTo} />
            ) : null}
          </>
        ) : null}

        {onAddMarker ? (
          <ToolButton onClick={onAddMarker} disabled={!playable} label={t('editorTools.markerAdd')} hint={keyHint('add-marker')}>
            <MarkerGlyph size={16} />
          </ToolButton>
        ) : null}

        {onSplit ? (
          <ToolButton
            onClick={() => { void runSplit(selectedBlocks.filter((b) => drag.can(b).resize)); }}
            /* lit only with a selection: a disabled button already says "this acts on the selection" */
            disabled={!selectedBlocks.some((b) => drag.can(b).resize)}
            label={t('timeline.split')}
            hint={keyHint('split')}
          >
            <Scissors size={16} />
          </ToolButton>
        ) : null}
        {/* the smart cut (方案一 C28): where this clip can be cut by what is seen or heard in it */}
        {smartCut ? (
          <ToolButton
            onClick={smartCut.onOpen}
            disabled={smartCut.disabled}
            label={t('ai.cuts.title')}
            testId="smart-cut"
          >
            <Sparkles size={16} />
          </ToolButton>
        ) : null}
        {/* 「裁切」：替换掉原来那颗「AI 音效」。选中一条画面片段后就地进入裁切（拖四角改大小、拖中间移画面，
            比例 自由/原比例/16:9/9:16/1:1/4:3 一排，取消/确定），和剪映的裁切是一个路子。 */}
        {onCropClip ? <span data-timeline-crop-entry="" className="inline-flex shrink-0">
          <ToolButton
            onClick={() => { if (cropBlock?.loc) onCropClip(cropBlock.loc); }}
            disabled={!cropBlock}
            label={t('stageCrop.bar')}
            testId="timeline-crop"
          >
            <Crop size={16} />
          </ToolButton>
        </span> : null}
        {/* 「画面音效」：按入出点 / 选中的画面 / 播放头处看得见的画面生成音效（V3.6 D2）。
            工具条上原来那颗「AI 音效」已撤掉（位置换成了裁切），音频生成本身在素材库的音效工作台里，
            双击音频片段也还去那儿；这一颗吃的是画面、写的是画面音效轨，所以留着。
            永远留在工具条上：窄窗时也只是图标，名字与可访问名称都在；「更多」菜单里不再重复它。 */}
        {onVideoSfx ? <span className="inline-flex shrink-0" ref={videoSfxAnchorRef}>
          <ToolButton onClick={openVideoSfx} label={t('videoSfx.entry')} testId="timeline-video-sfx">
            <AudioWaveform size={16} />
          </ToolButton>
        </span> : null}
        {/* the middle is for status: "Editing source…" and errors (not among the tools, where it would look like one) */}
        <div className="flex min-w-0 flex-1 items-center justify-center">
          {crumb && !(dropBusy || drag.saving || dropError || drag.error || notice) ? (
            <button type="button" data-compound-back="" onClick={crumb.onBack} title={crumb.outer}
              className="flex max-w-[min(360px,100%)] items-center gap-1 truncate rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
              <ChevronLeft size={14} className="shrink-0" aria-hidden />
              <span className="truncate text-[var(--text-muted)]">{crumb.outer}</span>
              <span className="text-[var(--text-faint)]">/</span>
              <span className="truncate">{crumb.name}</span>
            </button>
          ) : null}
          {dropBusy || drag.saving ? (
            <span className="text-[11px]" style={{ color: TL.faint }}>{t('timeline.applying')}</span>
          ) : dropError || drag.error ? (
            <button
              type="button"
              onClick={() => {
                setDropError(null);
                drag.dismissError();
              }}
              className="max-w-[min(280px,100%)] truncate rounded-[6px] bg-[color-mix(in_srgb,var(--err)_14%,transparent)] px-1.5 py-0.5 text-[11px] text-[var(--err)]"
              title={dropError ?? drag.error ?? undefined}
            >
              {dropError ?? drag.error}
            </button>
          ) : notice ? (
            <button
              type="button"
              data-timeline-notice=""
              onClick={() => setNotice(null)}
              className="flex max-w-[min(320px,100%)] items-center gap-1 truncate rounded-[6px] bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-1.5 py-0.5 text-[11px] text-[var(--text)]"
              title={notice}
            >
              <TriangleAlert size={12} className="shrink-0 text-[var(--warn)]" aria-hidden />
              <span className="min-w-0 truncate">{notice}</span>
            </button>
          ) : null}
        </div>

        {/* the right side: recording first, then the switches (lib/timeline-prefs), in this order: snapping, the
            main-track magnet and linkage. Low-frequency tools fold into the More menu when the timeline is narrow. */}
        <div data-timeline-toolbar-lowfreq="" className="hidden min-w-0 shrink-0 items-center gap-1.5 @min-[960px]:flex">
        {recorder ? <>
          <RecordButton now={recorder.now} onSave={recorder.onSave} onProblem={setNotice} />
          {onOpenMixer ? <ToolButton onClick={onOpenMixer} label={t('mix.open')}>
            <SlidersHorizontal size={15} />
          </ToolButton> : null}
          <span className="mx-0.5 h-4 w-px" style={{ background: TL.line }} />
        </> : null}
        {onAutomaticCrossfades ? <span data-timeline-automatic-crossfades="">
          <ToolButton
            onClick={() => { void onAutomaticCrossfades().then((err) => { if (err) setDropError(err); }); }}
            disabled={!hasLanes}
            label={t('timeline.automaticCrossfades')}
            hint={t('timeline.automaticCrossfadesHint')}
          >
            <Blend size={15} />
          </ToolButton>
        </span> : null}
        {onEditOps ? <>
          <span data-timeline-snap={snap ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('snap')} active={snap} label={t('timeline.snap')}
              hint={snap ? t('timeline.snapOn') : t('timeline.snapOff')}>
              <SeparatorVertical size={15} />
            </ToolButton>
          </span>
          <span data-timeline-magnet={prefs.magnet ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('magnet')} active={prefs.magnet} label={t('timeline.magnet')}
              hint={prefs.magnet ? t('timeline.magnetOn') : t('timeline.magnetOff')}>
              <Magnet size={15} />
            </ToolButton>
          </span>
          <span data-timeline-linkage={prefs.linkage ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('linkage')} active={prefs.linkage} label={t('timeline.linkage')}
              hint={prefs.linkage ? t('timeline.linkageOn') : t('timeline.linkageOff')}>
              <Paperclip size={15} />
            </ToolButton>
          </span>
          <span data-timeline-remap-speed-labels={prefs.timeRemapSpeedLabels ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('timeRemapSpeedLabels')} active={prefs.timeRemapSpeedLabels}
              label={t('timeline.timeRemapSpeedLabels')}
              hint={prefs.timeRemapSpeedLabels ? t('timeline.timeRemapSpeedLabelsOn') : t('timeline.timeRemapSpeedLabelsOff')}>
              <Gauge size={15} />
            </ToolButton>
          </span>
          <span data-timeline-auto-crossfade={prefs.autoCrossfade ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('autoCrossfade')} active={prefs.autoCrossfade}
              label={t('timeline.autoCrossfade')}
              hint={prefs.autoCrossfade ? t('timeline.autoCrossfadeOn') : t('timeline.autoCrossfadeOff')}>
              <Blend size={15} />
            </ToolButton>
          </span>
          <span data-timeline-crossfade-controls={prefs.crossfadeControls ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('crossfadeControls')} active={prefs.crossfadeControls}
              label={t('timeline.crossfadeControls')}
              hint={prefs.crossfadeControls ? t('timeline.crossfadeControlsOn') : t('timeline.crossfadeControlsOff')}>
              <SlidersHorizontal size={15} />
            </ToolButton>
          </span>
        </> : null}
        </div>

        <span className="mx-0.5 h-4 w-px" style={{ background: TL.line }} />
        <ToolButton
          testId="timeline-zoom-out"
          onClick={() => zoomBy(1 / ZOOM_STEP)}
          disabled={!(hasLanes && spanMs > 0) || viewZoom <= zoomMinOf(spanMs)}
          label={t('timeline.zoomOut')}
          hint={keyHint('zoom-out')}
        >
          <ZoomOut size={15} />
        </ToolButton>
        <Tooltip side="bottom" label={`${Math.round(viewZoom * 100)}%`}>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={zoomToSlider(viewZoom, spanMs)}
            onChange={(e) => zoomTo(sliderToZoom(Number(e.target.value), spanMs))}
            disabled={!(hasLanes && spanMs > 0)}
            aria-label={t('timeline.zoom')}
            data-timeline-zoom-range="inline"
            className="tl-zoom hidden h-[3px] w-[78px] shrink-0 cursor-pointer disabled:opacity-40 @lg:block"
            style={{ '--pos': zoomToSlider(zoom, spanMs) } as React.CSSProperties}
          />
        </Tooltip>
        <ToolButton
          testId="timeline-zoom-in"
          onClick={() => zoomBy(ZOOM_STEP)}
          disabled={!(hasLanes && spanMs > 0) || viewZoom >= zoomMaxOf(spanMs)}
          label={t('timeline.zoomIn')}
          hint={keyHint('zoom-in')}
        >
          <ZoomIn size={15} />
        </ToolButton>
        <ToolButton
          testId="timeline-zoom-fit"
          onClick={() => zoomToStable(ZOOM_DEFAULT, { scroll: 0 })}
          disabled={!(hasLanes && spanMs > 0)}
          label={t('timeline.zoomFit')}
          hint={keyHint('zoom-fit')}
        >
          <BetweenHorizontalStart size={15} />
        </ToolButton>
        <span className="inline-flex @min-[960px]:hidden" ref={moreAnchorRef}>
          <Popover open={toolbarMoreOpen} onOpenChange={setToolbarMoreOpen} placement="top" align="end" clampToViewport layer={10070}
            trigger={<ToolButton onClick={() => {}} testId="timeline-more" active={toolbarMoreOpen} label={t('timeline.moreTools')}><MoreHorizontal size={16} /></ToolButton>}>
            <div data-timeline-more-menu="" role="group" aria-label={t('timeline.moreTools')}
              className="flex w-[240px] max-w-[calc(100vw-24px)] flex-col gap-0.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-1.5 text-[12px] text-[var(--text)] shadow-[var(--shadow-lg)]">
              <label className="flex items-center gap-2 px-1.5 py-1">
                <span className="w-12 shrink-0 text-[var(--text-muted)]">{t('timeline.zoom')}</span>
                <input type="range" min={0} max={1} step={0.001} value={zoomToSlider(viewZoom, spanMs)}
                  onChange={(e) => zoomTo(sliderToZoom(Number(e.target.value), spanMs))}
                  disabled={!(hasLanes && spanMs > 0)} aria-label={t('timeline.zoom')} data-timeline-zoom-range="more"
                  className="h-[3px] min-w-0 flex-1 cursor-pointer disabled:opacity-40" />
              </label>
              {recorder ? <div className="flex items-center gap-1 px-1 py-1"><RecordButton now={recorder.now} onSave={recorder.onSave} onProblem={setNotice} /></div> : null}
              {onOpenMixer ? <button type="button" data-timeline-more-action="mixer" onClick={() => { setToolbarMoreOpen(false); onOpenMixer(); }}
                className="flex h-7 items-center gap-2 rounded-[6px] px-1.5 text-left hover:bg-[var(--bg-hover)]"><SlidersHorizontal size={13} />{t('mix.open')}</button> : null}
              {/* V3.7 E4: 「AI 音效」不在「更多」菜单里重复——工具条上那一个（窄窗也留着）就是唯一的一处。 */}
              {onAutomaticCrossfades ? <button type="button" data-timeline-more-action="automatic-crossfades" disabled={!hasLanes}
                onClick={() => { void onAutomaticCrossfades().then((err) => { if (err) setDropError(err); }); }}
                className="flex h-7 items-center gap-2 rounded-[6px] px-1.5 text-left hover:bg-[var(--bg-hover)] disabled:opacity-40"><Blend size={13} />{t('timeline.automaticCrossfades')}</button> : null}
              {onEditOps ? <>
                <MoreToggle action="snap" label={t('timeline.snap')} active={snap} onClick={() => togglePref('snap')} />
                <MoreToggle action="magnet" label={t('timeline.magnet')} active={prefs.magnet} onClick={() => togglePref('magnet')} />
                <MoreToggle action="linkage" label={t('timeline.linkage')} active={prefs.linkage} onClick={() => togglePref('linkage')} />
                <MoreToggle action="time-remap-speed-labels" label={t('timeline.timeRemapSpeedLabels')} active={prefs.timeRemapSpeedLabels} onClick={() => togglePref('timeRemapSpeedLabels')} />
                <MoreToggle action="auto-crossfade" label={t('timeline.autoCrossfade')} active={prefs.autoCrossfade} onClick={() => togglePref('autoCrossfade')} />
                <MoreToggle action="crossfade-controls" label={t('timeline.crossfadeControls')} active={prefs.crossfadeControls} onClick={() => togglePref('crossfadeControls')} />
              </> : null}
            </div>
          </Popover>
        </span>
      </div>

      {/* ── Body: two columns. The head column is not inside the scroller (no scrollbar under it, no rubber-band,
          wheel over it does nothing); the ruler follows the track area's scrollLeft. ── */}
      <div className="flex min-h-0 min-w-0 flex-1">
        {/* left: track heads */}
        <div
          className="relative z-20 shrink-0 overflow-hidden border-r"
          style={{
            width: headW,
            background: TL.head,
            borderColor: TL.line,
            /* a shadow only once content has scrolled under it */
            boxShadow: view.left > 0 ? '6px 0 8px -6px rgba(0,0,0,0.55)' : undefined,
          }}
        >
          {/* as tall as the ruler, so heads line up with rows; no bottom line, it is not a column of its own */}
          <div style={{ height: RULER_H }} />
          <div
            className="relative overflow-hidden"
            /* the ground the heads lie on, seen in the gaps between them as between the rows */
            style={{ height: `calc(100% - ${RULER_H}px - ${H_SCROLL_H}px)`, background: 'var(--tl-gap)' }}
          >
            {/* moved with the track area's vertical scroll (onScroll), as the rows' backgrounds are; its own block
                (flow-root), so the first head's margin stays inside it and the reorder guide's top counts from it */}
            <div ref={headShiftRef} className="relative flow-root" style={{ transform: rowsShift }}>
              {heads}
              {laneOrder ? (() => {
                const hover = laneOrder.hoverLane;
                let top = 0;
                if (hover < 0) {
                  /* above all rows */
                } else if (hover >= tracks.length) {
                  top += tracksH;
                } else {
                  for (let i = 0; i < hover; i += 1) top += GAP + rowH(tracks[i]!);
                  if (hover > laneOrder.fromLane) top += GAP + rowH(tracks[hover]!);
                  else top += GAP / 2;
                }
                return (
                  <div
                    className="pointer-events-none absolute left-0 right-0 z-40 h-0.5"
                    data-lane-order-guide=""
                    style={{ top, background: 'var(--accent)' }}
                  />
                );
              })() : null}
            </div>
          </div>
        </div>

        {/* right: ruler + track area; the only part that scrolls, and where media-pane drops land */}
        <div
          className="relative flex min-w-0 flex-1 flex-col"
          onPointerDownCapture={focusTimeline}
          onDragOver={onAssetDragOver}
          onDragLeave={onAssetDragLeave}
          onDrop={onAssetDrop}
        >
          {/* ruler: follows the track area, ignores the wheel (two scroll sources would fight) */}
          <div
            ref={rulerRef}
            className="relative shrink-0 overflow-hidden border-b"
            style={{ height: RULER_H, background: TL.ruler, borderColor: TL.line }}
          >
            <div
              ref={seekRef}
              data-zoom-layer="content"
              data-timeline-seek=""
              role="slider"
              tabIndex={0}
              aria-label={t('timeline.seek')}
              aria-valuemin={0}
              aria-valuemax={Math.round(totalMs)}
              aria-valuenow={Math.round(timeMs)}
              aria-valuetext={`${formatTimecode(timeMs)} / ${formatTimecode(totalMs)}`}
              onPointerDown={(e) => (e.shiftKey && onRangeChange ? startRange(e)
                : referKeyHeld(e) && onReferRuler ? startRefer(e)
                  : startScrub(e))}
              onKeyDown={onKeyDown}
              onPointerMove={hoverRuler}
              onPointerLeave={() => { rulerPointerX.current = null; setRulerHoverMs(null); }}
              onContextMenu={rulerMenu || range ? (e) => {
                e.preventDefault();
                const items = rulerItems(Math.max(0, Math.min(totalMs, msAtClientX(e.clientX))));
                if (items.length) setRulerMenuAt({ x: e.clientX, y: e.clientY, items });
              } : undefined}
              className="relative h-full touch-none select-none outline-none"
              /* pointing at time for the chat (⌘ held): a crosshair, as on the picture, and the moment under it drawn */
              style={{ width: trackPx, cursor: rulerHoverMs != null || referDraft ? 'crosshair' : 'default' }}
            >
              {tickMarks}
              {onReferRuler ? <RulerRefer hoverMs={rulerHoverMs} draft={referDraft} pxPerMs={pxPerMs} widthPx={trackPx} /> : null}
            </div>
          </div>

          {/* track area: backgrounds fixed to the view, clips scroll horizontally above them */}
          <div className="relative min-h-0 min-w-0 flex-1" style={{ background: 'var(--tl-gap)' }}>
            {hasLanes ? (
              <div
                aria-hidden
                data-lane-skins=""
                className="pointer-events-none absolute inset-0 overflow-hidden"
              >
                <div ref={skinsShiftRef} style={{ transform: rowsShift }}>
                  {laneSkins}
                </div>
              </div>
            ) : null}
          <div
            ref={scrollRef}
            onScroll={onScroll}
            onContextMenu={(e) => {
              if (mode === 'brush') { e.preventDefault(); return; }
              /* a right click takes the audio node's two levels away, wherever it lands in the track area (SPEC §1) */
              closeAudioNode();
            }}
            /* capture phase: a press on the playhead line goes to the scrub before clips and marquee (grabPlayhead);
               a middle press pans; a right press on empty space may arm a brush; move / leave only manage the cursor */
            onPointerDownCapture={(e) => {
              /* the right button: a short press is its menu, a long press on empty space a brush */
              startRightStroke(e);
              grabPlayhead(e);
              if (mode !== 'brush') startPan(e);
            }}
            /* the middle button pans; the browser's own autoscroll must not start under it */
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
            onPointerMove={(e) => { hotPlayhead(e); aimBlade(e); }}
            onPointerLeave={() => { coldPlayhead(); hideBlade(); }}
            /* no rubber-band: a ruler that bounces makes people think they dragged wrong */
            className={`tl-scroll absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-none bg-transparent${
              mode === 'razor' ? ' tl-blade' : ''
            }`}
            style={mode === 'brush' ? { cursor: 'crosshair' } : { cursor: cursorOf(mode) }}
          >
            {!hasLanes && !landings.length ? (
              /* empty timeline: a dashed drop hint. Drops are handled on the whole right column, so dropping on the
                 hint adds the first clip and its track. */
              <div className="flex h-full w-full items-center py-3 pl-1 pr-3">
                <div
                  data-timeline-empty=""
                  className="pointer-events-none flex h-[60px] w-full items-center gap-2 rounded-[6px] border border-dashed px-4"
                  style={{ background: 'var(--bg-field)', borderColor: TL.line }}
                >
                  <Film size={15} className="shrink-0" style={{ color: TL.faint }} aria-hidden />
                  <p className="truncate text-[12px]" style={{ color: TL.text }}>
                    {t('timeline.emptyStudio')}
                  </p>
                </div>
              </div>
            ) : (
              <div
                ref={contentRef}
                data-zoom-layer="content"
                className="relative select-none"
                /* full height, so the empty space below the rows can be clicked too (a seek); the centering space is
                   padding, not a child's margin — a margin would collapse outside this box and not take clicks */
                style={{
                  width: trackPx, minWidth: '100%', minHeight: '100%', paddingTop: padTop, paddingBottom: TL_VPAD,
                }}
                onPointerDown={startEmptyLanePress}
              >
                {rows}
                {brushGhosts?.length ? (
                  <div className="pointer-events-none absolute inset-x-0 top-0 z-40" style={{ transform: rowsShift }} aria-hidden>
                    {brushGhosts.map((ghost, i) => {
                      const top = ghost.laneIndex < 0 ? 0 : ghost.laneIndex >= tracks.length
                        ? tracksH
                        : rowHeights.slice(0, ghost.laneIndex).reduce((sum, h) => sum + h + GAP, 0);
                      return <div key={i} className="absolute rounded-[6px] border border-dashed"
                        style={{
                          left: ghost.startMs * pxPerMs,
                          width: Math.max(2, ghost.endMs * pxPerMs - ghost.startMs * pxPerMs),
                          top,
                          height: rowHeights[ghost.laneIndex] ?? 44,
                          background: 'color-mix(in srgb, var(--accent) 18%, transparent)',
                          borderColor: 'var(--accent)',
                        }} />;
                    })}
                  </div>
                ) : null}
                {landings.length ? (
                  /* above the row being dragged (z-50); no pointer events, so release is not blocked */
                  <div className="pointer-events-none absolute inset-0 z-[60]" aria-hidden>
                    {landings.map((landing, i) => (
                      <LandingMark
                        key={`${landing.type}:${Math.round(landing.startMs)}:${Math.round(landing.endMs)}:${Math.round(landing.top)}:${i}`}
                        landing={landing}
                        pxPerMs={pxPerMs}
                      />
                    ))}
                  </div>
                ) : null}
                {/* the placement plan's band: what a release will do, where (M2-2) */}
                {assetHint?.placement ? (
                  <div
                    data-placement-preview=""
                    data-placement-mode={assetHint.placement.mode}
                    data-placement-track={assetHint.placement.newTrackAt == null ? assetHint.placement.track ?? '' : ''}
                    data-placement-new-track={assetHint.placement.newTrackAt ?? ''}
                    data-placement-pushes={assetHint.placement.pushes}
                    data-placement-replaces={assetHint.placement.replaces}
                    data-placement-crossfade={assetHint.placement.crossfade ? 'true' : 'false'}
                    data-placement-locked={assetHint.placement.locked ? 'true' : 'false'}
                    className="pointer-events-none absolute z-[61] flex items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 py-1 text-[11px]"
                    style={{
                      left: Math.max(0, assetHint.startMs * pxPerMs),
                      top: Math.max(0, (assetHint.newTrack ? laneBoundaryY(tracks, assetHint.laneIndex, padTop) : trackSlotTop(tracks, assetHint.laneIndex, padTop)) - 24),
                      background: 'var(--bg-raised)',
                      color: assetHint.error || assetHint.placement.locked ? 'var(--err)' : 'var(--text)',
                      border: '1px solid var(--border-strong)',
                      boxShadow: 'var(--shadow-sm)',
                    }}
                    aria-hidden
                  >
                    <span data-placement-mode-label="" style={{ color: 'var(--accent)' }}>{t(`timeline.placePreview.${assetHint.placement.mode}`)}</span>
                    <span data-placement-track-label="">{assetHint.placement.newTrackAt != null ? t('timeline.placePreview.newTrack') : assetHint.lane ?? (assetHint.placement.track != null ? `T${assetHint.placement.track}` : '')}</span>
                    {assetHint.placement.pushes ? <span data-placement-pushes-label="">· {t('timeline.placePreview.pushes').replace('{n}', String(assetHint.placement.pushes))}</span> : null}
                    {assetHint.placement.replaces ? <span data-placement-replaces-label="">· {t('timeline.placePreview.replaces').replace('{n}', String(assetHint.placement.replaces))}</span> : null}
                    {assetHint.placement.crossfade ? <span data-placement-crossfade-label="">· {t('timeline.placePreview.crossfade')}</span> : null}
                    {assetHint.error || assetHint.placement.locked ? <span data-placement-locked-label="">· {t('timeline.placePreview.locked')}</span> : null}
                  </div>
                ) : null}
                {/* while trimming, rolling, slipping or sliding: how far, beside the edge in hand */}
                {drag.preview?.tip && !drag.preview.landed ? (
                  <GestureLabel tip={drag.preview.tip} left={Math.round(drag.preview.tip.atMs * pxPerMs)} top={trackSlotTop(tracks, drag.preview.tip.lane, padTop)} />
                ) : null}
                {marquee ? (
                  <div
                    className="pointer-events-none absolute z-20 rounded-[6px] border"
                    style={{
                      left: Math.min(marquee.fromMs, marquee.toMs) * pxPerMs,
                      width: Math.abs(marquee.toMs - marquee.fromMs) * pxPerMs,
                      /* follows the pointer, not row edges (contentY already includes the scroll) */
                      top: Math.min(marquee.fromY, marquee.toY),
                      height: Math.abs(marquee.toY - marquee.fromY),
                      borderColor: 'var(--accent)',
                      background: 'color-mix(in srgb, var(--accent) 18%, transparent)',
                    }}
                  />
                ) : null}
                {/* the blade (positioned by aimBlade): white with a dark halo so it shows on every clip color */}
                {mode === 'razor' ? (
                  <div
                    ref={bladeRef}
                    aria-hidden
                    className="pointer-events-none absolute left-0 z-30 w-px"
                    style={{
                      display: 'none',
                      background: '#fff',
                      boxShadow: '0 0 0 0.5px rgba(0,0,0,0.55), 0 0 3px rgba(0,0,0,0.35)',
                    }}
                  />
                ) : null}
              </div>
            )}
          </div>
          {/* the markers' row, floating over the rows' top edge (taking no room of its own, so the rows stay where they
              are): pins along it, scrolling with the tracks sideways; between them the press falls through to the
              tracks' empty space, which moves the playhead as the row did */}
          {markerRowH && markerLane ? (
            <div
              data-marker-lane=""
              className="pointer-events-none absolute inset-x-0 top-0 z-[22] touch-none overflow-hidden select-none"
              style={{ height: markerRowH }}
            >
              <div className="absolute inset-y-0 left-0" style={{ width: trackPx, transform: `translate3d(${-view.left}px,0,0)` }}>
                <div data-zoom-layer="content" className="absolute inset-0 [&_[data-marker]]:pointer-events-auto">
                  {markerLane.render({ pxPerMs, widthPx: trackPx, snap: snapMarker, guide: setMarkerGuide })}
                </div>
              </div>
            </div>
          ) : null}
          </div>
          <TimelineRangeBar
            zoom={viewZoom}
            totalMs={hasLanes ? Math.max(totalMs, extentMs) : 0}
            fromMs={pxPerMs > 0 ? view.left / pxPerMs : 0}
            viewMs={pxPerMs > 0 ? view.width / pxPerMs : 0}
            height={H_SCROLL_H}
            onPan={panViewTo}
          />
        </div>
      </div>

      {/* the playhead, on the outer layer from the ruler's top to the bottom; knob and line in one layer so they never
          drift apart. The layer reaches PLAYHEAD_BLEED further left so the knob at 0 is not cut in half. */}
      {hasLanes ? (
        <div
          className="pointer-events-none absolute inset-y-0 z-[35]"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H, overflow: 'hidden' }}
        >
          {/* moved with transform, not left: the most frequently moving thing here, and transform skips layout; a zoom
              gesture scales its layer (the knob keeps its width) */}
          <div data-zoom-layer="view" data-zoom-bleed={PLAYHEAD_BLEED} className="absolute inset-0">
            <PlayheadTrack
              clock={clock}
              animate={playing && scrubMs == null}
              x={scrubMs == null ? playheadX - scrollLeft + PLAYHEAD_BLEED : null}
              moveRef={playheadMove}
              pxPerMs={pxPerMs}
              totalMs={totalMs}
              scrollRef={scrollRef}
            >
              <div className="absolute inset-y-0 left-0 w-px" style={{ background: 'var(--tl-playhead)' }} />
              {/* the knob; its hit area (24×20) is larger than the visible pin, people aim for the line and miss by a
                  few pixels. Through the rows the line takes no pointer events: grabbing there is grabPlayhead's. */}
              <span
                role="presentation"
                onPointerDown={startScrub}
                data-zoom-keep=""
                className="pointer-events-auto absolute top-0 left-1/2 flex h-[20px] w-[24px] -translate-x-1/2 cursor-col-resize items-start justify-center"
              >
                <PlayheadKnob filled={scrubbing} />
              </span>
            </PlayheadTrack>
          </div>
        </div>
      ) : null}

      {/* a marker's guide, through the ruler and every row: where it is while it is hovered or dragged */}
      {markerGuide ? (
        <div
          className="pointer-events-none absolute inset-y-0 z-[25] overflow-hidden"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}
        >
          <div
            data-marker-guide=""
            className="absolute inset-y-0 left-0 w-0"
            style={{
              borderLeft: `1px dashed ${markerGuide.color}`,
              opacity: markerGuide.held ? 1 : 0.6,
              transform: `translate3d(${markerGuide.ms * pxPerMs - scrollLeft + PLAYHEAD_BLEED}px,0,0)`,
            }}
          />
        </div>
      ) : null}

      {/* the snap guide: only when snapped to an edge; a thin accent line, nothing more */}
      {snapGuideMs != null ? (
        <div
          className="pointer-events-none absolute inset-y-0 z-[25] overflow-hidden"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}
        >
          <div
            data-snap-guide=""
            className="absolute inset-y-0 left-0 w-px bg-[var(--accent)]"
            style={{
              transform: `translate3d(${snapGuideMs * pxPerMs - scrollLeft + PLAYHEAD_BLEED}px,0,0)`,
            }}
          />
        </div>
      ) : null}

      {/* the span of a pill hovered in the app's chat (a range, a subtitle line, a moment), tinted on the ruler */}
      {chat?.span ? (
        <div className="pointer-events-none absolute z-[26] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, height: RULER_H }}>
          <div data-zoom-layer="view" className="absolute inset-0">
            <div
              data-chat-span=""
              className="absolute inset-y-0 left-0"
              style={{
                transform: `translate3d(${chat.span.startMs * pxPerMs - scrollLeft}px,0,0)`,
                width: Math.max(2, (chat.span.endMs - chat.span.startMs) * pxPerMs),
                background: 'color-mix(in srgb, var(--accent) 45%, transparent)',
                boxShadow: 'inset 0 -2px 0 var(--accent)',
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Recalling a range briefly lights only the ruler, without a persistent selection or toolbar. */}
      {flashRange && hasLanes ? (
        <div className="pointer-events-none absolute z-[25] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, height: RULER_H }}>
          <div data-zoom-layer="view" className="absolute inset-0">
            <div
              data-timeline-range-flash=""
              className="absolute inset-y-0 left-0 border-x"
              style={{
                transform: `translate3d(${flashRange.startMs * pxPerMs - scrollLeft}px,0,0)`,
                width: Math.max(1, (flashRange.endMs - flashRange.startMs) * pxPerMs),
                borderColor: 'color-mix(in srgb, var(--accent) 55%, transparent)',
                background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
              }}
            />
          </div>
        </div>
      ) : null}

      {/* the range marked on the ruler: a band from the ruler's top down through the tracks. It takes no pointer (the
          ruler scrubs and the clips under it are pressed as ever); its label does, and is dragged into the app's chat */}
      {shownRange && hasLanes ? (() => {
        const fromX = shownRange.startMs * pxPerMs - scrollLeft;
        const width = Math.max(1, (shownRange.endMs - shownRange.startMs) * pxPerMs);
        const label = rangeLabel(shownRange, rangeRef ? keyHint('refer') : undefined);
        return (
          <>
            <div className="pointer-events-none absolute z-[24] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}>
              <div data-zoom-layer="view" className="absolute inset-0">
                <div
                  data-timeline-range=""
                  className="absolute inset-y-0 left-0 border-x"
                  style={{
                    transform: `translate3d(${fromX}px,0,0)`,
                    width,
                    borderColor: 'var(--accent)',
                    background: 'color-mix(in srgb, var(--accent) 13%, transparent)',
                  }}
                >
                  <div className="absolute inset-x-0 top-0" style={{ height: RULER_H, background: 'color-mix(in srgb, var(--accent) 28%, transparent)' }} />
                </div>
              </div>
            </div>
            {/* pinned to the view's left while the band starts before it */}
            {fromX + width > 0 ? (
              <div className="pointer-events-none absolute z-[36] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H + RULER_H + 3, height: 20 }}>
                <div data-zoom-layer="view" className="absolute inset-0">
                  <div
                    data-zoom-keep=""
                    draggable={Boolean(rangeRef && range && !rangeDraft)}
                    title={rangeRef ? t('host.rangeDrag') : undefined}
                    onDragStart={(e) => {
                      if (!rangeRef || !range) return;
                      e.dataTransfer.setData(STUDIO_REF_TYPE, JSON.stringify([rangeRef(range)]));
                      e.dataTransfer.setData('text/plain', label);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className={`absolute top-0 inline-flex origin-left items-center gap-1 whitespace-nowrap rounded-[6px] px-1.5 py-[2px] text-[11px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.25)] ${rangeRef ? 'pointer-events-auto cursor-grab active:cursor-grabbing' : ''}`}
                    style={{ left: Math.max(4, fromX + 4), background: 'var(--accent)' }}
                  >
                    <span>{label}</span>
                    {range && !rangeDraft && onRangeChange ? (
                      <button type="button" draggable={false} aria-label={t('timeline.menuClearRange')}
                        title={`${t('timeline.menuClearRange')} · Esc`}
                        className="pointer-events-auto flex h-[15px] w-[15px] cursor-pointer items-center justify-center rounded-[6px] hover:bg-black/15 focus-visible:outline focus-visible:outline-1"
                        onPointerDown={(e) => e.stopPropagation()}
                        onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={(e) => { e.stopPropagation(); onRangeChange(null); }}>
                        <X size={11} />
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
          </>
        );
      })() : null}

      {/* the context menu; with no items (read-only) the browser's own menu shows instead of an empty box */}
      {menu && menuItems.length ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={closeMenu} />
      ) : null}
      {/* the clip's strip menu (FL Studio's clip icon): automation and fades, on a left press */}
      {stripMenu && stripItems.length ? (
        <ContextMenu x={stripMenu.x} y={stripMenu.y} items={stripItems} onClose={() => setStripMenu(null)} />
      ) : null}
      {/* 镜头段：录制时的几段推拉，在这里改起止 / 焦点 / 倍率 */}
      {zoomEdit ? (
        <ScreencastZoomDialog
          open
          rows={zoomRowsOf(zoomEdit.plan)}
          durationS={zoomEdit.plan.durationMs / 1000}
          onCancel={() => setZoomEdit(null)}
          onApply={(rows) => {
            const editing = zoomEdit;
            setZoomEdit(null);
            const ops = applyZoomOps({
              plan: planWithZoom(editing.plan, rows),
              clip: { id: editing.clipId, style: editing.style },
              frame: editing.frame,
              offsetS: editing.offsetS,
              lengthS: editing.lengthS,
              speed: editing.speed,
            });
            if (!ops.length || !onEditOps) return;
            void onEditOps(ops as never, 'history.stepEdit').then((err) => { if (err) setDropError(err); });
          }}
        />
      ) : null}
      {/* a running right-press brush: what the hand is about to do, at the hand */}
      {rightStroke ? (
        <div data-right-stroke={rightStroke.kind}
          className="pointer-events-none fixed z-[95] -translate-y-1/2 whitespace-nowrap rounded-[6px] px-2 py-1 text-[11px] font-medium text-[var(--on-accent)] shadow-[0_2px_10px_rgba(0,0,0,.45)]"
          style={{ left: rightStroke.x + 16, top: rightStroke.y, background: rightStroke.kind === 'delete' ? '#b3261e' : 'var(--accent)' }}>
          {t(rightStroke.kind === 'delete' ? 'timeline.brush.delete' : 'timeline.brush.mute')}
        </div>
      ) : null}
      {rulerMenuAt ? <ContextMenu x={rulerMenuAt.x} y={rulerMenuAt.y} items={rulerMenuAt.items} onClose={() => setRulerMenuAt(null)} /> : null}
      {/* a tension dot's two curves: smooth (both sides) or one side only */}
      {curveMenu && curveMenuItems.length ? (
        <ContextMenu x={curveMenu.x} y={curveMenu.y} items={curveMenuItems} onClose={() => setCurveMenu(null)} />
      ) : null}
      {/* the clip disc, over the point of the clip the press was at; the view moving re-asks where that is */}
      {disc && discCtx ? (
        <ClipDisc
          at={disc.at}
          resolve={discAnchor(disc.clicked.id, disc.dx, disc.dy)}
          anchorKey={`${view.left}:${view.width}:${pxPerMs}:${disc.clicked.id}`}
          blocks={disc.blocks}
          clicked={disc.clicked}
          locked={disc.locked}
          transcribing={discCtx.transcribing}
          transcribingPct={transcribingSrc && disc.clicked.src === transcribingSrc ? transcribingPct : null}
          subtitleBusy={discCtx.subtitleBusy}
          values={discCtx.values}
          deps={discDeps}
          onClose={closeDisc}
        />
      ) : null}
      {/* the audio node's floating toolbar, over the picked audio clip (SPEC §1); it is drawn outside the
          timeline's own box, so it is not clipped by it and not under the panes around it */}
      <AudioNodeToolbarHost
        lookup={audioLookup}
        anchorKey={audioAnchorKey}
        context={audioContext}
        clip={audioFacts}
        analysis={analysisSource && audioAnchor ? {...analysisSource, block:audioAnchor.block, seek:onSeek} : undefined}
        neighbours={audioNeighbours}
      />
      <Toast toast={toast.current} />
    </div>
  );
});

/** A length as the label beside a trim says it: signed, in seconds to the hundredth (`+0.40 s`, `−1.20 s`). */
function signedSeconds(ms: number): string {
  const s = (Math.abs(ms) / 1000).toFixed(2);
  return `${ms < 0 ? '\u2212' : '+'}${s} s`;
}

/**
 * The label beside the edge in hand while trimming, rolling, slipping or sliding: what, how far, how long now; for a
 * speed, the speed and how long now.
 */
function GestureLabel({ tip, left, top }: { tip: GestureTip; left: number; top: number }) {
  const t = useT();
  const what = t(`timeline.tip.${tip.kind}`);
  return (
    <div
      data-gesture-tip={tip.kind}
      className="pointer-events-none absolute z-[70] whitespace-nowrap rounded-[6px] px-1.5 py-[2px] text-[11px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]"
      /* centred on the edge, but never cut off at the film's start (a clip at 0 s made 100× has its edge there) */
      style={{ left, top: Math.max(0, top - 21), transform: `translateX(max(-50%, ${-left}px))`, background: 'var(--accent)' }}
    >
      {what} {tip.speed != null ? speedText(roundSpeed(tip.speed)) : signedSeconds(tip.deltaMs)}
      {tip.lengthMs != null ? <span className="opacity-75"> · {(tip.lengthMs / 1000).toFixed(2)} s</span> : null}
      {/* the source ends here: why the edge stops */}
      {tip.sourceEnd ? <span> · {t('timeline.tip.sourceEnd')}</span> : null}
    </div>
  );
}

/**
 * The playhead's knob: flat on top, round at the bottom like a pin's head — it points down at the line, which leaves
 * from the bottom of the curve. A capsule would have no direction.
 */
function PlayheadKnob({ filled }: { filled: boolean }) {
  /* no taller than the ruler (20 px): the layer clips, and anything above its top is cut */
  return (
    <svg width="12" height="17" viewBox="0 0 12 17" aria-hidden="true">
      <path
        d="M1.9 3.4a2 2 0 0 1 2-2h4.2a2 2 0 0 1 2 2v5.3a4.1 4.1 0 0 1-8.2 0z"
        fill={filled ? 'var(--tl-playhead)' : 'var(--bg-panel)'}
        stroke="var(--tl-playhead)"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The CC mark, the same shape as the player's captions button: one thing, one look. */
/** A toggle on a track head. Its press does not bubble (it would start a track reorder). */
function TrackHeadButton({
  label,
  active,
  disabled,
  onToggle,
  children,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onPointerDown={(e) => {
          /* no focus on press: Space plays, and a focused button would show a ring and toggle again */
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          (e.currentTarget as HTMLButtonElement).blur();
          if (!disabled) onToggle();
        }}
        className="flex h-full w-full items-center justify-center rounded-[6px] bg-transparent outline-none ring-0 transition-colors hover:bg-[var(--bg-hover)] focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 disabled:hover:bg-transparent"
        style={{
          /* a switch at rest is brighter than the row's mark; one turned on (locked, hidden, muted) is the accent */
          color: disabled ? 'var(--text-faint)' : active ? 'var(--accent)' : 'var(--text-muted)',
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** The "Edit history" button: keeps its own open state and anchor. */
function OpsButton({
  ops, onRollback,
}: { ops: SessionTimeline; onRollback: (cursor: number) => void }) {
  const t = useT();
  const box = React.useRef<HTMLDivElement | null>(null);
  const [at, setAt] = React.useState<DOMRect | null>(null);
  return (
    <div ref={box} className="flex items-center">
      <ToolButton
        onClick={() => setAt((open) => (open ? null : box.current?.getBoundingClientRect() ?? null))}
        label={t('history.opsTitle')}
        active={at !== null}
      >
        <ListRestart size={16} />
      </ToolButton>
      {at ? (
        <OperationHistory
          ops={ops}
          anchor={at}
          trigger={box.current}
          onRollback={onRollback}
          onClose={() => setAt(null)}
        />
      ) : null}
    </div>
  );
}

function MoreToggle({ action, label, active, onClick }: { action: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" data-timeline-more-action={action} aria-pressed={active} onClick={onClick}
      className={"flex h-7 items-center justify-between gap-2 rounded-[6px] px-1.5 text-left " + (active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--bg-hover)]')}>
      <span className="truncate">{label}</span>
      {active ? <Check size={12} aria-hidden /> : null}
    </button>
  );
}

function ToolButton({
  onClick,
  disabled,
  label,
  hint,
  active = false,
  testId,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
  /** The shortcut, already formatted by shortcutHint (⌘ on Mac, Ctrl elsewhere); shown as `Label (⌘Z)`. */
  hint?: string;
  /** Pressed state: a toggle that is on. */
  active?: boolean;
  /** A stable hook for UI checks (`data-tool`), which cannot read a label that a one-language build translates. */
  testId?: string;
  children: React.ReactNode;
}) {
  const title = hint ? `${label} (${hint})` : label;
  return (
    <Tooltip side="bottom" label={label} {...(hint ? { shortcut: hint } : {})}>
      <button
        type="button"
        onClick={() => { if (!disabled) onClick(); }}
        data-tool={testId}
        /* a mouse click leaves no focus: otherwise the next Space presses this button (and shows a focus ring)
           instead of playing. Keyboard focus is unaffected. */
        onMouseDown={(e) => e.preventDefault()}
        /* aria-disabled, not disabled: a disabled button gets no mouse events and so no tooltip, and a disabled
           button's tooltip ("why can't I") is the one most needed */
        aria-disabled={disabled}
        aria-label={title}
        aria-pressed={active}
        /* no focus outline after a click; focus-visible still shows for keyboard users */
        className={`flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
          disabled ? 'cursor-default' : ''
        } ${active || disabled ? '' : 'hover:bg-[var(--bg-hover)]'}`}
        /* on: the accent on a soft well of it, not a solid block (a row of them would shout) */
        style={active
          ? { color: 'var(--accent)', background: 'var(--accent-soft)' }
          : { color: disabled ? 'var(--text-faint)' : 'var(--text-muted)' }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Legacy name for callers of the old four-mode API. `split` was the razor tool; the state itself is `TimelineTool`. */
export type TimelineMode = 'select' | 'split' | 'brush' | TimelineTool;

interface ToolItem {
  id: TimelineTool;
  label: string;
  action: ToolMeta['action'];
  key: string | undefined;
  icon: React.ReactNode;
  disabled: boolean;
  reason: string;
}

/** The timeline's tools in one picker, with the unavailable ones shown and explained rather than hidden. */
function ModePicker({
  mode, onPick, tools, canSplit, canBrush, canText,
}: {
  mode: TimelineTool;
  onPick: (m: TimelineTool) => void;
  tools: readonly TimelineTool[];
  canSplit: boolean;
  canBrush: boolean;
  canText: boolean;
}) {
  const t = useT();
  const keyHint = useKeyHint();
  const [open, setOpen] = React.useState(false);
  const missing: Partial<Record<TimelineTool, boolean>> = {
    razor: !canSplit, brush: !canBrush, text: !canText,
  };
  const unavailable = (id: TimelineTool): string => {
    const meta = TOOLS.find((tool) => tool.id === id);
    return meta?.reasonKey ? t(meta.reasonKey) : '';
  };
  const item = (id: TimelineTool, label: string, action: ToolItem['action'], icon: React.ReactNode): ToolItem => ({
    id, label, action, icon, key: keyHint(action),
    disabled: missing[id] === true || !tools.includes(id),
    reason: unavailable(id),
  });

  /* 用户 2026-12-23 把「选择」要回来了：下拉里第一件就是它，指针即默认的移动与裁切；轨道选择 / 波纹编辑 /
     钢笔 / 手型 / 形状仍然没有（关键帧靠片段上的右键加点） */
  const items: ToolItem[] = [
    { id: 'select', label: t('timeline.modeSelect'), action: 'select-mode', key: keyHint('select-mode'), icon: <MousePointer2 size={16} />, disabled: false, reason: '' },
    { id: 'razor', label: t('timeline.modeSplit'), action: 'split-mode', key: keyHint('split-mode'), icon: <Scissors size={16} />, disabled: !canSplit || !tools.includes('razor'), reason: unavailable('razor') },
    item('slip', t('timeline.modeSlip'), 'slip-mode', <ArrowLeftRight size={16} />),
    { id: 'brush' as const, label: t('timeline.modeBrush'), action: 'brush-mode', key: keyHint('brush-mode'), icon: <Brush size={16} />, disabled: !canBrush || !tools.includes('brush'), reason: unavailable('brush') },
    item('text', t('timeline.modeText'), 'text-mode', <Type size={16} />),
  ];
  /* the pointer is the default mode and has no button of its own in the list: its face still has to be shown while it
     is the one in hand (Esc, or A / V, comes back to it) */
  const pointer: ToolItem = {
    id: 'select' as const, label: t('timeline.modeSelect'), action: 'select-mode', key: keyHint('select-mode'),
    icon: <MousePointer2 size={16} />, disabled: false, reason: '',
  };
  const current = mode === 'select' ? pointer : items.find((i) => i.id === mode) ?? items[0]!;
  const next = nextTool(mode, tools);
  const nextItem = items.find((i) => i.id === next) ?? current;

  return (
    <div className="relative flex items-center">
      {/* the cursor, blade and brush ghosts already say which mode is on; the tooltip names the mode it switches to. */}
      <ToolButton
        onClick={() => onPick(next)}
        label={nextItem.label}
        hint={keyHint(nextItem.action)}
      >
        {current.icon}
      </ToolButton>
      {/* Popover closes on pointerdown in the capture phase: timeline gestures preventDefault their pointerdown,
          which suppresses mousedown, so a mousedown listener would never hear them. Esc closes too. */}
      <Popover
        open={open}
        onOpenChange={setOpen}
        placement="bottom"
        align="start"
        trigger={
          <button
            type="button"
            data-tool-picker=""
            onClick={() => setOpen((v) => !v)}
            className="flex h-[28px] w-[15px] shrink-0 items-center justify-center rounded-[6px] transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            aria-label={current.label}
          >
            <ChevronDown size={12} />
          </button>
        }
      >
        <div
          className="min-w-[180px] rounded-[8px] border p-1 shadow-lg"
          style={{ background: 'var(--bg-raised)', borderColor: 'var(--border)' }}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-timeline-tool={item.id}
              aria-disabled={item.disabled}
              title={item.disabled && item.reason ? item.reason : undefined}
              onClick={() => { if (!item.disabled) { onPick(item.id); setOpen(false); } }}
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] transition hover:bg-[var(--bg-hover)]"
              style={{
                color: item.disabled ? 'var(--text-faint)' : 'var(--text-muted)',
                background: item.id === mode ? 'var(--border)' : undefined,
              }}
            >
              {item.icon}
              <span className="flex-1 text-left">{item.label}</span>
              {item.disabled && item.reason ? <span data-tool-reason="" className="max-w-[110px] truncate text-[10px]" title={item.reason}>{item.reason}</span> : null}
              <span style={{ color: 'var(--text-faint)' }}>{item.key}</span>
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

/**
 * A playhead held at a place: an animation paused, its time the place in px from HELD_FROM to the left, so moving it is
 * setting its time. A transform written from script made the browser lay the whole page out again on each move (all the
 * timeline's clips); an animation's moves are the compositor's.
 */
const HELD_FROM = 100_000;
const HELD_SPAN = 10_000_000;
function holdAt(el: HTMLElement): Animation {
  const a = el.animate([{ transform: `translate3d(${-HELD_FROM}px,0,0)` }, { transform: `translate3d(${HELD_SPAN - HELD_FROM}px,0,0)` }], { duration: HELD_SPAN, fill: 'both' });
  a.pause();
  return a;
}

/**
 * The playhead line — while playing it moves by itself, outside React and off the page's main thread: an animation
 * from where the film is to its end, on the clock's line (`line`: where the film is at a moment, and how fast it goes),
 * which the compositor draws every frame. It is made again only when the line changes (a seek, a loop, another speed),
 * the timeline scrolls or zooms. Moved from script each frame instead, the editor laid out its whole page every frame.
 *
 * Follow-scroll happens here too: out of view, the timeline pages (the playhead at 10% from the left) rather than
 * recentring every step, which would slide constantly. For a while after the user scrolls, it does not follow.
 */
function PlayheadTrack({
  clock,
  animate,
  x,
  moveRef,
  pxPerMs,
  totalMs,
  scrollRef,
  children,
}: {
  clock: PlaybackClock | null | undefined;
  /** Playing and not scrubbing: the line moves itself. Otherwise it is drawn at `x`. */
  animate: boolean;
  /** Where the line is when not moving itself (scroll already taken off); null: moved by `moveRef` (a scrub). */
  x: number | null;
  /** Set here: moves the line to x at once, outside React (a scrub moves it each frame). */
  moveRef?: React.MutableRefObject<((x: number) => void) | null>;
  pxPerMs: number;
  totalMs: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const live = Boolean(clock) && animate;
  /* still, or dragged: an animation held at the place (its time is the px), not a transform written from script,
     which laid the page out again on every step of a drag */
  const held = React.useRef<Animation | null>(null);

  const hold = React.useCallback((at: number) => {
    const el = ref.current;
    if (!el) return;
    held.current ??= holdAt(el);
    held.current.currentTime = at + HELD_FROM;
  }, []);
  React.useLayoutEffect(() => {
    if (live || x == null) return;
    hold(x);
  }, [live, x, hold]);
  React.useEffect(() => {
    if (!moveRef) return undefined;
    moveRef.current = (at) => { if (!live) hold(at); };
    return () => { moveRef.current = null; };
  }, [moveRef, live, hold]);
  React.useEffect(() => {
    if (!live) return undefined;
    /* moving by itself: the held one gives way, and is made again when it stops */
    held.current?.cancel();
    held.current = null;
    return undefined;
  }, [live]);
  React.useEffect(() => () => { held.current?.cancel(); }, []);

  React.useEffect(() => {
    const el = ref.current;
    if (!live || !clock || !el) return undefined;
    const scroller = scrollRef.current;
    let userAt = -Infinity;
    let scroll = scroller?.scrollLeft ?? 0;
    let width = scroller?.clientWidth ?? 0;
    /* the line the animation runs on now, and the scroll it was made for */
    let made: { ms: number; at: number; rate: number; scroll: number } | null = null;
    let anim: Animation | null = null;
    const lineNow = () => clock.line?.() ?? { ms: clock.get(), at: performance.now(), rate: 1 };
    const make = () => {
      const line = lineNow();
      const from = Math.min(line.ms, totalMs);
      const place = (ms: number) => `translate3d(${ms * pxPerMs - scroll + PLAYHEAD_BLEED}px,0,0)`;
      anim?.cancel();
      anim = el.animate([{ transform: place(from) }, { transform: place(totalMs) }], {
        duration: Math.max(1, (totalMs - from) / Math.max(1e-6, line.rate)), easing: 'linear', fill: 'both',
      });
      /* on the page's clock: the document's timeline counts from the same origin as performance.now() */
      anim.startTime = line.at;
      made = { ...line, scroll };
    };
    /* a new line moves the film elsewhere than this one: within a pixel, it is the same line (the sound's small
       corrections) */
    const moved = () => {
      const line = lineNow();
      if (!made || line.rate !== made.rate || made.scroll !== scroll) return true;
      const now = performance.now();
      const at = (l: { ms: number; at: number; rate: number }) => l.ms + Math.max(0, now - l.at) * l.rate;
      return Math.abs(at(line) - at(made)) * pxPerMs > 1;
    };
    const follow = () => {
      const px = clock.get() * pxPerMs;
      if (scroller && performance.now() - userAt > 1500 && pxPerMs > 0 && (px < scroll + FOLLOW_EDGE || px > scroll + width - FOLLOW_EDGE)) {
        scroller.scrollLeft = Math.max(0, px - width * 0.1);
        scroll = scroller.scrollLeft;
      }
    };
    const tick = () => { follow(); if (moved()) make(); };
    make();
    tick();
    const off = clock.subscribe(tick);
    const onUser = () => { userAt = performance.now(); };
    const onScroll = () => { scroll = scroller?.scrollLeft ?? 0; if (moved()) make(); };
    const sized = new ResizeObserver(() => { width = scroller?.clientWidth ?? 0; });
    if (scroller) {
      scroller.addEventListener('wheel', onUser, { passive: true });
      scroller.addEventListener('pointerdown', onUser, { passive: true });
      scroller.addEventListener('scroll', onScroll, { passive: true });
      sized.observe(scroller);
    }
    return () => {
      off();
      anim?.cancel();
      sized.disconnect();
      scroller?.removeEventListener('wheel', onUser);
      scroller?.removeEventListener('pointerdown', onUser);
      scroller?.removeEventListener('scroll', onScroll);
    };
  }, [live, clock, pxPerMs, totalMs, scrollRef]);

  return (
    <div ref={ref} className="absolute inset-y-0 left-0 will-change-transform" style={{ width: 1 }}>
      {children}
    </div>
  );
}

/**
 * Auto-scroll while scrubbing or drawing a marquee near the track area's left or right edge (moving clips has its
 * own, see useBlockDrag): faster nearer the edge; each step calls back so the caller recomputes the time under the
 * pointer.
 */
const EDGE_SCROLL_PX = 40;
function edgeAutoScroll(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  onScrolled: () => void,
): { at: (clientX: number) => void; stop: () => void } {
  let x = 0;
  let raf = 0;
  const step = (): void => {
    raf = 0;
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let d = 0;
    if (x < rect.left + EDGE_SCROLL_PX) d = -Math.ceil(6 + 18 * Math.min(1, (rect.left + EDGE_SCROLL_PX - x) / EDGE_SCROLL_PX));
    else if (x > rect.right - EDGE_SCROLL_PX) d = Math.ceil(6 + 18 * Math.min(1, (x - (rect.right - EDGE_SCROLL_PX)) / EDGE_SCROLL_PX));
    if (!d) return;
    const next = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + d));
    if (next === el.scrollLeft) return;
    el.scrollLeft = next;
    onScrolled();
    raf = requestAnimationFrame(step);
  };
  return {
    at(clientX: number) {
      x = clientX;
      if (!raf) raf = requestAnimationFrame(step);
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** A moment as the chat's pills write it: m:ss.s. */
const chatClock = (ms: number): string => {
  const tenths = Math.round(ms / 100);
  const m = Math.floor(tenths / 600);
  return `${m}:${String(((tenths % 600) / 10).toFixed(1)).padStart(4, '0')}`;
};

/**
 * What a ⌘-click or a ⌘-drag on the ruler gives the chat, drawn where it will be: under the pointer a line and a tag with
 * the moment (the chat's mark and its time, as its pill will read), while dragged the span and its two ends. In the
 * timeline's accent, as its switches; it takes no pointer.
 */
function RulerRefer({ hoverMs, draft, pxPerMs, widthPx }: { hoverMs: number | null; draft: FilmRange | null; pxPerMs: number; widthPx: number }) {
  if (!draft && hoverMs == null) return null;
  const tag = (x: number, text: string) => {
    const flip = x > widthPx - 96;
    return (
      <span
        className="absolute top-1/2 flex h-[15px] items-center gap-[3px] whitespace-nowrap rounded-[6px] px-[5px] text-[10px] font-medium leading-none tabular-nums text-[var(--on-accent)] shadow-[0_1px_3px_rgba(0,0,0,.35)]"
        style={{ left: x, background: 'var(--accent)', transform: `translate(${flip ? 'calc(-100% - 5px)' : '5px'}, -50%)` }}
      >
        <MessageSquarePlus size={9} aria-hidden />
        {text}
      </span>
    );
  };
  if (draft) {
    const left = draft.startMs * pxPerMs;
    const width = Math.max(1, (draft.endMs - draft.startMs) * pxPerMs);
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div data-timeline-refer-range="" className="absolute inset-y-0" style={{ left, width, background: 'color-mix(in srgb, var(--accent) 22%, transparent)', boxShadow: 'inset 1px 0 var(--accent), inset -1px 0 var(--accent)' }} />
        {tag(left + width, `${chatClock(draft.startMs)}–${chatClock(draft.endMs)}`)}
      </div>
    );
  }
  const x = hoverMs! * pxPerMs;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute inset-y-0 w-px" style={{ left: x, background: 'var(--accent)' }} />
      {tag(x, chatClock(hoverMs!))}
    </div>
  );
}
