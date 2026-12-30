/**
 * A project in Studio: the top bar, then the assets, the picture and the inspector side by side, and the timeline
 * across the bottom. Every pane floats on the darker board; the seams between them are the board showing through and
 * can be dragged.
 *
 * The film is film.html in the project folder. Edits made here show at once (applied with the server's own code) and
 * are written one at a time (see editor/use-film.ts); the agent's writes come in through the folder's events.
 */
import * as React from 'react';
import { afterPaintIdle } from '@/lib/after-paint-idle';
import { loadCanvas } from './canvas/load';
import { CanvasLoading } from './canvas/CanvasLoading';
/* 动效页：BAE（betterAfterEffects，Apache-2.0）挂在我们主窗口的一块里，页面只留那块空洞与它周围的按钮 */
import { MotionView, MOTION_PREWARM_KEY } from './motion/MotionView';
import { Activity, ArrowLeft, AudioLines, BookmarkPlus, ClipboardCopy, ClipboardPaste, Columns2, FolderOpen, Layers, LayoutGrid, MessageSquarePlus, MonitorDown, MonitorUp, Music2, ScanLine, Scissors, Search, Settings2, Sparkles, TriangleAlert, Upload, Waves } from 'lucide-react';
import { applyOps } from '../../../server/ops.mjs';
import { readMotion, withPreset } from '../../../../src/clip-motion.mjs';
import { PARTS, compoundFolder, compoundOf, dissolvedOf, srcInto, srcOutOf } from '../../../server/compound.mjs';
import type { FilmValue } from '../../../server/ops.mjs';
import { api, ApiError, PREFS_EVENT, projectEvents, type Clip, type ClipTimeRemap, type Film, type Listing, type MusicEdit, type Op, type ProjectFilm, type ProjectSettings, type SavedGroupClip, type SeparationStem, type VoiceTransformResult } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { useFilm, type OutsideStep, type Step } from '@/editor/use-film';
import { Player } from '@/editor/player';
import { Preview, type FilmInfo, type PlayedReport, type PreviewHandle } from '@/editor/Preview';
import { usePreviewRenders } from '@/editor/use-preview-renders';
import { filmShape, type MediaFacts } from '@/lib/film-shape';
import { changesPicture } from '@/lib/picture-files';
import { SPEED_MAX } from '@/lib/playback-speed';
import { familyOfClip, replaceClip, type ReplaceFamily } from '@/lib/clip-replace';
import { clearOfClips } from '@/lib/blood-drop';
import { fillFor, filmLength, filmTemplate, isSlotSrc, markedClips, placeFrame, retimedTemplate, templateFolderOf, templateMark, templateMarks, templateOf, templateOfFolder, withPlaceFrame } from '@/lib/template-instance';
import { keepTemplateFilm, TemplateFilmSection, TemplateSection, type TemplateHost } from '@/components/TemplateSection';
import { cutMovesOn, headStyle, joinedStyle, presetsOn, restStyle, takesMotion, withCutMove, type Preset, type PresetSlot } from '@/lib/clip-presets';
import { ClipMotionSection, type ClipMotionHost } from '@/components/ClipMotionSection';
import type { ParamKeyframeHost } from '@/components/KeyframeDiamond';
import { volumeCurveEdit } from '@/lib/volume-curve-overlay';
import { GAIN_COMMAND_DELTA_DB, GAIN_COMMAND_ID, GAIN_COMMAND_UNIT, planLowerGain, type GainCurveMode, type GainCurvePoint, type GainSource, type GainTarget } from '@/lib/clip-gain-command';
import { logEditCommand } from '@/lib/edit-command-log';
import { CommandPalette, type PaletteCommand } from '@/components/CommandPalette';
import { PromptOptimizer } from '@/components/PromptOptimizer';
import { GainCurveDialog } from '@/components/GainCurveDialog';
import { TrackSection } from '@/components/TrackSection';
import { withTranslate, type TranslateKey } from '@/lib/tracking';
import { TemplatePicker } from '@/components/TemplatePicker';
import { isLibraryText, layoutTracks, type TimelineBlock, type TimelineTrack } from '@/lib/timeline-layout';
import { organizeTracks } from '@/lib/organize-tracks';
import { useAgentWorking } from '@/lib/agent-working';
import { filmClipKind, filmDocLoc, filmSrcIsPage, filmSrcKind, filmTrackBadges, parseFilmDocLoc, type FilmBox, type FilmDoc, type FilmOverride } from '@/lib/film';
import { applyTimeRemapPreview } from '@/lib/time-remap-preview';
import { setMarksOf } from '@/lib/source-marks';
import { exactRate, footageFps, setTimecodeFps, snapToFrame, stepFrames } from '@/lib/timecode';
import { clipAtProgramTime, matchFrameAt } from '@/lib/match-frame';
import { JUMP_FRAMES, loopBack, playStart, shuttleRate } from '@/lib/timeline-keys';
import { comboOf, parseCombo } from '@/lib/keymap';
import { currentKeymap, keyAction, useKeyHint } from '@/lib/keymap-store';
import { attrsOf, pasteAttrs, type AttrGroup, type CopiedAttrs } from '@/lib/clip-attrs';
import { cutPoints, nextCut } from '@/lib/timeline-nav';
import { anyLocked, lockedEdits } from '@/lib/track-lock';
import { placeMedia, type SourceRange } from '@/lib/media-place';
import type { PlacementPreview } from '@/lib/timeline/placement-ops';
import { NO_SOURCE_PATCH, patchRoleOf, patchTargetOf, type PatchTrack, type SourcePatch } from '@/lib/source-patch';
import { BUILT_IN, TEXT_COMPONENT, builtInItem, cutTrack, cutsOf, defaultTextWords, fromLibrary, isLibraryClip, isTextClip, libraryItemOfClip, libraryBox, libraryDragItem, libraryUrl, nameOf, onCut, pageUrl, placedGroup, useLibraryIndex, withLook, withRootVars, type LibraryItem } from '@/lib/library';
import { LibraryDrawer, type LibraryActions, type SkillsRequest } from '@/components/library/LibraryDrawer';
import { VideoSfxPanelHost } from '@/components/audio-node/VideoSfxPanelHost.tsx';
import { useVideoSfxPanel } from '@/lib/audio-node/video-sfx-panel-store.ts';
import type { VideoSfxAnchor } from '@/lib/audio-node/video-sfx-panel-store.ts';
import type { VideoSfxFacts } from '@/lib/audio-node/video-sfx-range.ts';
import { audioMetaAttrs, type AudioOrigin } from '@/lib/audio-node/audio-node-meta';
import { audioMetaFor, withAudioMetaOps } from '@/lib/audio-node/audio-gen-place';
import { buildDubScriptPlaceOps } from '@/lib/dub-place-ops';
import type { DubScriptPlaceInput } from '@/lib/dub-script-api';
import { audioClipJumpIntent, audioPageSeedAudioJumpIntent, contextVideoForAudioClip, timelineSfxJumpIntent, type AudioExternalRequest, type AudioJumpIntent } from '@/lib/audio-node/audio-jump.ts';
import { SfxMatchPopover } from '@/components/library/SfxMatchPopover';
import type { AudioMade } from '@/components/library/audio/AudioWorkbench';
import { fileUrl, libraryPage, matchSfx, type SfxAsset } from '@/components/library/sfx/lib/api';
import { buildMatchQuery, toCandidates, type SfxCandidate, type SfxRange } from '@/components/library/sfx/lib/match';
import { bootstrap } from '@/components/library/sfx/lib/scan-coordinator';
import { ownTrackHeight } from '@/lib/track-heights';
import type { CaptionsMake } from '@/components/library/CaptionsPane';
import { LibraryTrial, type TemplatePreviewState } from '@/components/library/LibraryTrial';
import { hugText } from '@/lib/text-box';
import { textVars, withMotion, withWords } from '@/lib/text-look';
import { apartOnTracks, stackClipEdit, toggleClipEdits, type ClipEdit } from '@/lib/film-clip-edits';
import { mediaFetch, useMediaImages } from '@/lib/media-queue';
import { clipboardItemsOf, clipboardNow, laneOfBlock, pasteEdit, type TimelineClipboardItem } from '@/lib/timeline-clipboard';
import {
  editModelOf, freshLink, linkedIds, magnetOn, mainTrackOf, planDetachAudio, planMove, planRippleTrim, planRoom, planSpeed, planTimeRemap, slowestSpeed, type EditMode,
  planCutRange,
} from '@/lib/timeline-edit';
import { readTimelinePrefs, switchesOf, useTimelinePrefs, writeTimelinePref } from '@/lib/timeline-prefs';
/* 样式 › 界面主题：和 Settings › 外观 同一个 store，一处改，所有页面跟着变 */
import { useThemeMode } from '@/components/settings/theme';
import { authoredCurveOf, authoredFadeManualOf, authoredFadeMsOf, type FadeMs } from '@/lib/clip-fade';
import { trackCrossfades } from '@/lib/crossfade-view';
import { hasSoundToDetach, hasVolume, volumeEdit, volumeOf } from '@/lib/clip-volume';
import { planGain } from '@/lib/voice-loudness-plan';
import { volumeToDb } from '@/lib/loudness';
import {
  cutForClick, foldHeads, headsOf, planRemoveTransition, planResizeTransition, planTransition, TRANSITION_MS,
  type ClipFacts, type TransitionAsk, type TransitionPlan,
} from '@/lib/transitions';
import { transitionsOf } from '@/lib/timeline/transition-edit';
import { frameMs } from '@/lib/timecode';
import { planAutomaticCrossfades } from '@/lib/automatic-crossfades';
import { LoadBoundary } from './canvas/LoadBoundary';
import { splitHalves } from '@/lib/timeline-split';
import { assetClipElement, assetDropInsert, assetDropRecheckTarget, assetRunInsert, assetRunMs, pendingDropOf, soundLaneHit, withPendingBlocks, STILL_DROP_MS, type AssetDropTarget, type AssetLaneHit, type AssetRunInsert, type PendingDrop, type StageSize } from '@/lib/asset-timeline';
import { isComputerFileDrag, normalizeResourceDragItem, onCarriedDrag, type ResourceDragItem } from '@/lib/resource-drag';
import { emitCarriedDrop } from '@/lib/carried-drop';
import { chartAttrsFromSpecJson } from '@/lib/chart/clip-binding';
import { checkStaged, stageDrop, stagedOps, type StageProblem, type StagedItem } from '@/lib/staging-queue';
import { useAgentCollabText } from '@/lib/agent-collab-text';
import { createPlayheadPublisher, isStageScope, useStageWindowState } from '@/lib/stage-window';
import { canDetachViewer, detachedStageBounds, pointerInWindow, watchViewerDockTarget, type ScreenPoint } from '@/lib/stage-detach';
import { useStageText } from '@/lib/stage-window-text';
import { StageWindowView } from '@/components/StageWindowView';
import { StagingQueue } from '@/components/StagingQueue';
import { AgentCursors } from '@/components/AgentCursors';
import type { LibraryVoice, VoiceAccess } from '@/lib/library-voices';
import { ladderStepMs, THUMB_CELL_PX, thumbAnchorTimes } from '@/lib/thumb-cache';
import { clipThumbId, overridesToken } from '@/lib/thumb-frame';
import { useLoadedThumbs } from '@/lib/use-loaded-thumbs';
import { droppedOverrides, overrideTarget, undoneFields, type DroppedEdits, type PersonEdit } from '@/lib/dropped-overrides';
import { filmFrameBox, type FilmFrameId } from '@/lib/film-frame';
import { canvasFor, firstPictureCanvas, firstPictureSize, fitToCanvas } from '@/lib/canvas-fit';
import { positionOf } from '@/lib/stage-crop';
import { createViewerZoom } from '@/lib/viewer-zoom';
import { decodes, type PlayCheck } from '@/lib/decodes';
import { factsOfProbe, mediaListingOf, resourceKindOf, srcHitsAsset, warmProjectMedia, type MediaListing, type MediaProxy, type MediaResult, type MediaSources, type WorkspaceResource } from '@/lib/workspace-resources';
import { recycleRefusalOf } from '@/lib/recycle';
import { BrandLoadingScreen } from './BrandLoadingScreen';
/* 设置与导出面板体量大、又只在打开时用：按需加载，首屏不必等它们（首包从 2.2MB 降下来） */
const SettingsModal = React.lazy(() => import('./settings/SettingsModal').then((m) => ({ default: m.SettingsModal })));
/* 多机位：建组、同步、切角都在这个对话框里，只有打开时才加载 */
const MulticamDialog = React.lazy(() => import('./multicam/MulticamDialog').then((m) => ({ default: m.MulticamDialog })));
/* 示波器：只读分析当前帧，打开时才加载 */
const ScopesPanel = React.lazy(() => import('./scopes/ScopesPanel').then((m) => ({ default: m.ScopesPanel })));
/* 混音台：轨道/总线/master 的链，打开时才加载 */
const MixConsole = React.lazy(() => import('./mix/MixConsole').then((m) => ({ default: m.MixConsole })));
import { askSettingsCard, useSettings } from './settings/use-settings';
import { DesktopDialog } from './DesktopDialog';
import type { ContextMenuEntry } from './ContextMenu';
import { readCanvasDoc, type CanvasDoc } from '../lib/canvas';
import { isPartFilm } from '../lib/part-film';
import { HOST_PANEL_WIDTH, studioHost, useHostPanel, type HostPanel, type HostStageDockState, type HostStageRect, type StageBox, type StudioCommand, type StudioRef } from '../lib/host';
import { clipRef, fileRef, layerRef, markRange, momentRef, rangeRef, regionRef, stillUrl, subtitleRef, trackRef, type ClipFrameSource, type FilmRange } from '@/lib/studio-refs';
import { boxNow, chatPointOf, draftBoxesAt, draftMarksOf, sameClip, NO_DRAFT, type DraftMarks, type PictureMarks } from '@/lib/chat-marks';
import { usePageChanges } from './use-page-changes';
import { CaptionInspector, type CaptionTrackInfo } from './CaptionInspector';
import { CaptionStage } from './CaptionStage';
import { captionSelectionNow, captionTrackNow, configureCaptionTracks, refreshCaptionTracks, setCaptionSelection, useCaptionSelection, useCaptionTracksOf, writeCaptionTrack, writeCaptionTracksWith } from '@/lib/caption-tracks';
import { cuePlain, madeOfSpeech, readVtt, speechClips, untouchedSpeech, writeVtt } from '../../../../src/captions.mjs';
import { FILM_SUBTITLE_LANGUAGES } from '../../../server/film-subtitle.mjs';
import { addCue, cueRule, placeCues, setCueRule, shifted, withIds } from '@/lib/caption-edits';
import { cueClipId, cueEditOf, cueOf, cueStandIn, isCueClip, withCueBlocks, type KeptCue } from '@/lib/caption-blocks';

import { useFilmSubtitles } from '@/lib/use-film-subtitles';
import { fetchTranscribeProgress } from '@/lib/subtitles';
import { DEFAULT_INSPECTOR, DOCK_GAP, DockPaneDivider, MIN_DOCK_H, MIN_INSPECTOR, MIN_STAGE_H, MIN_VIEWER, PaneDivider } from './PaneDivider';
import { defaultWorkspace, readWorkspacePage, workspaceChatWidth, workspaceGeometry, writeWorkspacePage, type WorkspaceLayout, type WorkspacePage } from '@/lib/workspaces';
import { useWorkspaceDraft, useWorkspaceLayouts } from '@/lib/use-workspaces';
import { defaultDockTree, dockFrames, dockPanels, visibleDockPanels, type DockPanel } from '@/lib/workspace-dock';
import { layoutFromPreset } from '@/lib/workspace/preset-layout';
import { presetOf } from '@/lib/workspace/presets';
import type { WorkspacePresetId } from '@/lib/panels/registry';
import { canPopOut, openSatellite, satellitePanelOf } from '@/lib/satellite-window';
import { pageProfile, WORKSPACE_PAGES } from '@/lib/workspace-pages';
import { WorkspaceEditor, WorkspaceSeams } from './WorkspaceEditor';
import { WorkspaceLibraryPane } from './WorkspaceLibraryPane';
import { HIT_24, PANE_BAR, PANE_BTN_ON, PANE_TOGGLE, PANE_TOGGLE_ICON } from './dock-pane-bar';
import { Tooltip } from './Tooltip';
import { ProjectTitle } from './ProjectTitle';
import { useHostTabs } from './ProjectCard';
import { ProjectTabs } from './ProjectTabs';
import tabStyles from './ProjectTabs.module.css';
import { AppMenu } from './AppMenu';
import { AppMenuBar, type MenuBarGroup } from './AppMenuBar';
import { ConfirmDialog } from './ConfirmDialog';
import { UpdateButton, WebUpdateButton } from './UpdateButton';
import { MediaPool, type ImportProgress } from './MediaPool';
import { LayersPanel } from './LayersPanel';
import type { LayerRow, LayerSelection } from '@/lib/layers-tree';
import { createAuditionSource, type PreviewTarget } from '@/lib/audition-source';
import { SourcePreview } from './SourcePreview';
import { ResourceInspector } from './ResourceInspector';
import { FilmInspector } from './FilmInspector';
import { GeneratorSection } from './GeneratorSection';
import { requestInspectorSection } from './InspectorWorkspace';
import { Timeline, timelineFitHeight, type TimelineCommands, type TimelineHistory } from './Timeline';
import { SmartCutPanel, type SmartCutClip } from './ai/SmartCutPanel';
import { useEditorTools, type MusicWorkbenchAsk, type VideoCutoutAsk } from './use-editor-tools';
import { SeparateDialog, type SeparationTarget } from './separation/SeparateDialog';
import { VoiceTransformDialog, type VoiceTransformPlacement, type VoiceTransformTarget } from './voice-transform/VoiceTransformDialog';
import { MusicEditPanel } from './MusicEditPanel';
import { newTrackInserts, replaceEdits as replaceVoiceEdits, type VoicePlaceEdit } from '@/lib/voice-transform-place';
import { withDeclarations } from '@/lib/clip-look';
import { AudioMeters, METERS_W } from './AudioMeters';
import { trackFlagStep, type SessionTimeline } from './OperationHistory';
import { ProjectLayoutMenu } from './ProjectLayoutMenu';
import { ProjectHistoryButton, ProjectHistoryControls } from './ProjectHistoryControls';
import { useProjectHistory } from './use-project-history';
import { historyMoved } from '@/lib/project-history';
import { ProjectsPopover } from './ProjectsLibrary';
import { FilmFullscreenBar, useFullscreenKeys } from './FilmFullscreenBar';
import { ViewerBar } from './ViewerBar';
import { StageGuides } from './StageGuides';
import { ViewerZoom, ViewerZoomButton } from './ViewerZoom';
import type { PlaybackClock } from './LiveTime';
import { Toast, useToast } from './Toast';
import { ScreenRecordButton } from './ScreenRecordButton';
import { rememberScreencast, rememberOverlay } from '@/lib/screencast-store';
import { recordedPlaceOps } from '@/lib/recorded-place';
import { SpendAsks } from './SpendAsks';
const ExportCenter = React.lazy(() => import('./export/ExportCenter').then((m) => ({ default: m.ExportCenter })));
const ExportQueuePanel = React.lazy(() => import('./export/ExportQueuePanel').then((m) => ({ default: m.ExportQueuePanel })));
import { PasteAttrsDialog } from './PasteAttrsDialog';
import { ExportTray, type ExportTrayHandle } from './export/ExportTray';
import { FilmStageSelect, type FilmStageControl, type FilmStageSelectRequest, type LayerGeometry, type StageClipEdit, type StagePick } from './FilmStageSelect';
import { openSection } from './inspector-fields';
import { canAddEffectTo, chainHasKeyframes, chainOf, notesAcross, transitionEntryIdOf } from '@/lib/effects/index.ts';
import { otherCompareView, paintedLookOf, scopeFrameMs, type CompareClip, type CompareView } from '@/lib/effects/color-compare.ts';
import { fxCssForFilm, fxAnimationsForFilm } from '@/lib/effects/export-css.ts';
import type { EffectChain } from '@/lib/effects/model.ts';
import { channelSecondsOf, keyframeTimes, withChannel, type ChannelClip, type KeyframeChannel } from '@/lib/keyframe-model';
import { recordRecentEffect } from '@/lib/effects/catalog-prefs.ts';
import type { PropEdit } from '@/api';

import type { FxPanelActions } from './effects/EffectChainPanel';
import { FontScopeContext, type FontScope } from '@/lib/use-fonts';
import { stageMenu, stageRecoveryMenu, type StageArrangeResult, type StageMenuContext, type StagePictureActions } from './stage-menu';
import type { StageEditFailure, StageTextEdit } from './FilmInspector';
import { layerTarget, pageClipOf, recoverLayer } from '@/lib/stage-layers';
import { pictureStyle, relativeTo, withText, withVar, type TemplateControls } from '@/lib/template-controls';
import { propsAttr, propsOf, withPropValue, type ComponentProp } from '@/lib/component-props';
import { pointersOf, propsWithoutDeleted, withDeleted } from '@/lib/layer-delete';
import {
  isLayerClipboardKey, PASTE_OFFSET, pasteGoals, pasteOffset, readLayerClipboard, whyNowhere, writeLayerClipboard, type CopiedLayers,
  type LayerClipboard,
} from '@/lib/layer-clipboard';
import { idsIn, pastedElsewhere, pastedPage, withoutPaste, withPaste, type PasteItem, type PasteLayer, type PastedPage } from '@/lib/layer-paste';
import { pasteTargets, targetById } from '@/lib/layer-paste-target';
import type { PropsHost } from './PropertiesSection';
import type { LayerPropsActions } from './FilmInspector';
import { SAVED, refreshSaved, savedActions, savedSources, useSavedListing } from '@/lib/saved';
import { batchMap } from '@/lib/batch-map';
import { groupInsertAt, groupInsertOps, keyframesOps } from '@/lib/saved-insert';
import { pageClips, pageMayHave, similarEdits } from '@/lib/similar-layers';
import type { MaskSession } from '@/lib/stage-mask';
import type { MaskShape } from '@/lib/clip-mask';
import { nextOverrides, overrideOf, type OverrideAnim, type OverrideGeometry, type OverrideTarget } from '@/lib/film-overrides';
import { compactScale, type MgTransform, type NodeOverride, type OverridePivot, type StageElement, type StageElementStyle, type StageGeometry } from '@/lib/stage-types';
import { usePreviewPrefs, usePreviewResolution, writePreviewResolution } from '@/lib/preview-prefs';
import { useGuides } from '@/lib/guide-prefs';
import { useTabbedFocus } from './use-tabbed-focus';
import { isTextField, isTypingTarget } from './typing-target';

/** How far a caption track's translation sits above it (% of the frame): about a line. */
const TRANSLATION_LIFT_PCT = 7;

/** The timeline's kinds that are a sound: AI audio separation works on the files they play. */
const SOUND_KINDS: ReadonlySet<TimelineBlock['kind']> = new Set<TimelineBlock['kind']>(['voice', 'sfx', 'music']);

const PANE = 'relative flex min-h-0 min-w-0 flex-col overflow-hidden';
/** The files a picture inside a page can be replaced with. */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
/* ⌘ is the modifier on a Mac, Ctrl elsewhere (the editor's keys, lib/timeline-keys) */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** Which the media pane shows, the project's media or Saved: kept while Studio is open, across projects. */
/** The media shown: the project's own, or Saved. */
type MediaScope = 'project' | 'saved';
type ViewerDetachGesture = {
  pointerId: number;
  handle: HTMLSpanElement;
  screenStart: ScreenPoint;
  clientStart: ScreenPoint;
  viewer: HostStageRect;
  opened: boolean;
};
type ViewerDetachGhost = HostStageRect & { left: number; top: number };
const MEDIA_SCOPE: { current: MediaScope } = { current: 'project' };
/** where the app's panel starts: under Studio's top bar (its h-8) */
const HOST_PANEL_TOP = 32;

/**
 * A panel shown or hidden, as the person last left it (kept in this browser; open when nothing is kept): the value,
 * the way to change and keep it (the person's own toggle), and the way to change it for now only (shown on its own).
 */
const TIMELINE_H = 200;
const TIMELINE_SHARE = 0.45;
const TIMELINE_SPARE = 48;
/* the canvas beside the edit: its code and fitted layout are warmed while the edit is in use */
const CanvasView = React.lazy(loadCanvas);
/** whether a project shows its canvas, kept on this computer by project */
const CANVAS_KEY = 'openfilm.canvas.open';
/* the canvas is shown again in 0.6.6 (it was hidden in T3, see docs/tasks/T3-hide-canvas.md): the switch stays so it can be hidden again */
const CANVAS_HIDDEN = false;

/**
 * Only the Canvas workspace is kept in the top bar and in page switching (user decision 2026-12-28: 素材/剪辑/
 * 合成/调色/音频/交付/画布 只保留画布). WorkspacePage and its profiles stay intact for stored layouts and data.
 */
const TOP_BAR_PAGES: readonly WorkspacePage[] = ['canvas'];

const TOP_BTN =
  'flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

/**
 * Which edit-history label a batch of clip edits gets: by its most telling property; a track's switch by its badge; a
 * move or a trim of one or two clips by their names ("Moved title2").
 */
function editStepLabel(edits: readonly ClipEdit[], tracks: readonly TimelineTrack[]): string {
  const props = new Set(edits.map((e) => e.prop));
  const [first] = edits;
  if (first && props.size === 1 && (first.prop === 'locked' || first.prop === 'hidden' || first.prop === 'muted')) {
    const badge = tracks.find((tr) => tr.docIndex === parseFilmDocLoc(first.loc)?.track)?.badge ?? '';
    return trackFlagStep(first.prop, first.value === true, badge);
  }
  if (props.has('box')) return 'history.stepTransform';
  if (props.has('fade')) return 'history.stepFade';
  if (props.has('volume') || props.has('muted')) return 'history.stepVolume';
  if (props.has('motion')) return 'history.stepTracking';
  if (props.has('disabled')) return first?.value === true ? 'history.stepClipsDisabled' : 'history.stepClipsEnabled';
  if (props.has('trackOrder')) return 'history.stepTrackOrder';
  if (props.has('locked') || props.has('hidden')) return 'history.stepTrackFlag';
  if (['at', 'start', 'end', 'track'].some((p) => props.has(p))) {
    const blocks = tracks.flatMap((tr) => tr.blocks);
    const names = [...new Set(edits.map((e) => blocks.find((b) => b.loc === e.loc)?.clipId ?? ''))];
    if (names.some((n) => !n) || names.length > 2) return 'history.stepMove';
    return clipStep(props.has('start') || props.has('end') ? 'history.stepTrimmed' : 'history.stepMoved', names);
  }
  return 'history.stepStyle';
}

/** The white page under a dip to white (studio/server/transition-pages.mjs keeps it once). */
const WHITE_SRC = 'transitions/white.html';

/** An edit-history label naming the clips it was done to (see OperationHistory's stepText): "Deleted slow". */
const clipStep = (key: string, ids: readonly string[]) => `${key}|${ids.join(', ')}`;
/** A compound clip's folder (`parts/<name>`), from its src; null for any other clip. */

/** The project's id-named clips by their place in film.html (`film.html#t.c`). */
function clipIdAt(film: Film | null, loc: string): string | null {
  const at = parseFilmDocLoc(loc);
  return at ? film?.tracks[at.track]?.clips[at.clip]?.id ?? null : null;
}

/** A clip's style with a cutout's mask written over whatever mask it had: the picture's alpha, filling its box. */
const cutoutStyle = (style: string | undefined, src: string, feather: number) => withDeclarations(style ?? '', {
  'mask-image': `url("${src}?f=${feather}")`,
  'mask-size': '100% 100%',
  'mask-repeat': 'no-repeat',
  'mask-position': '0 0',
});
/** The four mask declarations a cutout writes onto the clip: what it shows afterwards. */

import { AudioDesk, useAudioLink, AudioDeskButton } from './mix/AudioDesk';

export function ProjectView(props: { projectId: string; onProject: (id: string) => void; onLeave: () => void }) {
  if (satellitePanelOf(location.search) === 'mixer') return <AudioDesk projectId={props.projectId} />;
  return <ProjectEditor {...props} />;
}

function ProjectEditor({ projectId, onProject, onLeave }: {
  projectId: string;
  /** go to another project */
  onProject: (id: string) => void;
  /** this project was taken off the list (or is gone): leave it */
  onLeave: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const keyHint = useKeyHint();
  /* the latest onLeave, for the folder's events (subscribed once per project) */
  const leaveRef = React.useRef(onLeave);
  leaveRef.current = onLeave;
  /* how many times the project's files changed since it opened (see the folder events below) */
  const [filesTick, setFilesTick] = React.useState(0);
  const [loaded, setLoaded] = React.useState<ProjectFilm | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  /** film.html is missing from the folder (an agent writing it again, or it lost): said on the picture until it is back */
  const [filmMissing, setFilmMissing] = React.useState(false);
  const filmReads = React.useRef(0);
  /** why the picture could not draw the film (shown on the stage; the timeline then places clips by film.html alone) */
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const previewErrorRef = React.useRef(previewError);
  previewErrorRef.current = previewError;
  const [rawListing, setRawListing] = React.useState<Listing | null>(null);
  const [facts, setFacts] = React.useState<Map<string, ReturnType<typeof factsOfProbe> & { audio?: boolean; silent?: boolean }>>(new Map());
  const factsRef = React.useRef(facts);
  factsRef.current = facts;
  const [multicamOpen, setMulticamOpen] = React.useState(false);
  const [scopesOpen, setScopesOpen] = React.useState(false);
  /* M3-8: which side of the before/after comparison the picture and the scopes show. A view only — no parameter, no
     document field and no undo step is written by flipping it (TR-M3-8.1). */
  const [compareView, setCompareView] = React.useState<CompareView>('after');
  const [mixOpen, setMixOpen] = React.useState(false);
  const [info, setInfo] = React.useState<FilmInfo | null>(null);
  const preview = React.useRef<PreviewHandle>(null);

  /* ── the project, its film and its files ── */
  React.useEffect(() => {
    let live = true;
    const first = filmReads.current;
    /* a project the list no longer has (deleted meanwhile, a tab of it opened again): gone, so this page leaves it */
    api.film(projectId, AbortSignal.timeout(8000)).then((l) => {
      if (!live || first !== filmReads.current) return;
      setLoaded(l); setFilmMissing(Boolean(l.filmMissing));
    }, (e: Error) => {
      if (!live || first !== filmReads.current) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 410)) leaveRef.current(); else setFailure(e.message);
    });
    void api.opened(projectId).catch(() => {});
    const loadFiles = () => api.files(projectId).then(setRawListing, () => {});
    void loadFiles();
    const stop = projectEvents(projectId, (event) => {
      /* a picture that could not be drawn is tried again whenever the folder changes: the missing file arrived, or
         the clip that named it is gone from film.html now that the edit is written */
      if (previewErrorRef.current && (event.type === 'film' || event.type === 'files')) { preview.current?.reload?.(); }
      /* deleted (here, in another tab, by an agent), or its folder gone: this page leaves it (with tabs, its tab closes) */
      if (event.type === 'gone') { leaveRef.current(); return; }
      /* film.html alone gone: the project stays open (an agent at work in it goes on), and the picture says so until
         the film is back; a page opened while it was missing reads it then */
      if (event.type === 'film-missing') { setFilmMissing(true); return; }
      /* renamed from another tab, or the projects list */
      if (event.type === 'project') { setLoaded((l) => (l ? { ...l, project: event.project } : l)); return; }
      if (event.type !== 'files') return;
      void loadFiles();
      /* a page's picture depends on the files it loads (its styles, code, pictures): its thumbnails are asked again
         (the server answers an unchanged one in a word) */
      setFilesTick((n) => n + 1);
      /* a page, or a file pages use, changed on disk: the picture is drawn from them again. So is a media file a clip
         plays, made again in place (a render written over the last one): its element would go on playing what it
         had loaded of the old file. Other media under assets/ are loaded as they are used, and what no page loads
         (an agent's notes and scripts) leaves the picture as it is (lib/picture-files) */
      const used = new Set(blocksRef.current.map((b) => b.src).filter(Boolean));
      if (changesPicture(event.paths, used)) preview.current?.reload?.();
    });
    return () => { live = false; stop(); };
  }, [projectId]);

  /* the last film the folder had, to tell what an outside write left out (see droppedOverrides) */
  const lastServerDoc = React.useRef<Film | null>(null);
  const [dropped, setDropped] = React.useState<DroppedEdits[] | null>(null);
  /* the person's field edits an outside write changed (see undoneFields), and the steps they were made in. They are
     watched as long as their values are in the film, across any number of outside writes; `settledEdits` are the ones
     the person already put back or left out, and those whose clip went */
  const [undone, setUndone] = React.useState<PersonEdit[]>([]);
  const personSteps = React.useRef<readonly Step[]>([]);
  const settledEdits = React.useRef(new Set<PersonEdit>());
  /* the film as loaded: a new project name (a rename, or the snapshot a reconnecting page is sent) leaves it as it is */
  const initial = React.useMemo(() => (loaded?.doc && loaded.value ? { value: loaded.value, rev: loaded.rev } : null), [loaded?.doc, loaded?.value, loaded?.rev]);
  React.useEffect(() => { if (initial) lastServerDoc.current = initial.value; }, [initial]);
  /* the film with every edit made here, at once: an edit begun before the one before it was drawn (a color typed,
     then a stroke added with the same click) starts from it, not from the film before it */
  const filmRef = React.useRef<Film | null>(initial?.value ?? null);
  const filmRevRef = React.useRef<string | null>(initial?.rev ?? null);
  const [remapDraft, setRemapDraft] = React.useState<{ loc: string; value: ClipTimeRemap } | null>(null);
  const remapDraftRef = React.useRef(remapDraft);
  remapDraftRef.current = remapDraft;
  const film = useFilm(projectId, initial, React.useCallback((value: Film, kind: 'edit' | 'server', head?: string) => {
    filmRef.current = value;
    const draft = remapDraftRef.current;
    preview.current?.update(draft ? applyTimeRemapPreview(value, draft.loc, draft.value) : value, head);
    if (kind === 'server') {
      const found = droppedOverrides(lastServerDoc.current as unknown as FilmDoc, value as unknown as FilmDoc);
      if (found.length) setDropped(found);
      /* what the person set (and is still in the film), that this write changed */
      const edits = personSteps.current.flatMap((s) => s.redo.flatMap((op) => (op.op === 'props' ? op.edits : [])));
      /* compared with the film shown here (the person's edits in it), not the folder's last: an edit of theirs being
         written is no change */
      const fields = undoneFields(filmRef.current as unknown as FilmDoc, value as unknown as FilmDoc, edits, settledEdits.current);
      for (const e of fields.gone) settledEdits.current.add(e);
      if (fields.undone.length) {
        const key = (e: PersonEdit) => `${e.clip}\u0000${e.prop}`;
        const fresh = new Set(fields.undone.map(key));
        setUndone((cur) => [...cur.filter((e) => !fresh.has(key(e))), ...fields.undone]);
      }
      lastServerDoc.current = value;
    }
  }, []), (latest) => {
    filmReads.current += 1;
    setLoaded((current) => current?.doc ? current : latest);
    setFilmMissing(Boolean(latest.filmMissing));
    setFailure(null);
  }, loaded?.project.path ?? '');
  personSteps.current = film.steps.done;
  filmRef.current = film.film;
  filmRevRef.current = film.rev;
  /* S2: while an agent writes film.html, the timeline's structural edits wait. This is a page-side lock, not a rule the
     server can keep (it never sees this page): the person's edits stay edits of the film they see (the baseline), and the
     agent's own write is merged by useFilm's rebase — nothing of the person's is thrown away. Drops are not refused:
     they wait in the staging queue (S3) and are applied in order once the turn ends. */
  const agentWorking = useAgentWorking();
  const [lockForced, setLockForced] = React.useState(false);
  React.useEffect(() => { if (!agentWorking) setLockForced(false); }, [agentWorking]);
  const structureLocked = agentWorking && !lockForced;
  const agentText = useAgentCollabText();
  /* the drops waiting for the turn to end, and why one of them cannot be applied (shown red in the queue) */
  const [staged, setStaged] = React.useState<StagedItem[]>([]);
  const [stagedProblems, setStagedProblems] = React.useState<Map<string, StageProblem>>(new Map());
  const [queueOpen, setQueueOpen] = React.useState(false);
  /* another project's drops must never land in this one */
  React.useEffect(() => { setStaged([]); setStagedProblems(new Map()); setQueueOpen(false); setRemapDraft(null); remapDraftRef.current = null; }, [projectId]);
  React.useEffect(() => {
    const clear = () => { setStaged([]); setQueueOpen(false); };
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, []);
  /* on `showError`, which stays the same: `toast` is new with every message, so showing it would run this again, and
     again (the editor gone) */
  const { showError } = toast;
  React.useEffect(() => { if (film.error) showError(film.error); }, [film.error, showError]);

  /* media facts (length, size, sound) of the project's videos, stills and sounds and its web pages, probed once each: a
     page without a duration has no end, and is dropped on the timeline with a length of its own; a picture's size
     gives its clip a box in its own shape */
  const probed = React.useRef(new Set<string>());
  /* the answers handed on a few times a second, not one by one (lib/batch-map) */
  const factsIn = React.useMemo(() => batchMap<string, ReturnType<typeof factsOfProbe> & { audio?: boolean }>((batch) => {
    setFacts((m) => { const next = new Map(m); for (const [path, f] of batch) next.set(path, f); return next; });
  }, 250), []);
  React.useEffect(() => () => factsIn.cancel(), [factsIn]);
  React.useEffect(() => {
    if (!rawListing) return;
    const wanted = [
      ...rawListing.files.filter((f) => f.kind === 'video' || f.kind === 'image' || f.kind === 'audio').map((f) => ({ f, page: false })),
      /* pages: the project's, and any put in a folder of the media pane */
      ...[...rawListing.pages, ...rawListing.files.filter((f) => f.kind === 'page')].map((f) => ({ f, page: true })),
    ];
    for (const { f, page } of wanted) {
      const key = `${f.path}@${f.mtime}`;
      if (probed.current.has(key)) continue;
      probed.current.add(key);
      void mediaFetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(f.path)}&v=${f.mtime}`, undefined, 'background')
        .then((r) => (r.ok ? r.json() : null))
        .then((probe) => {
          if (!probe) return;
          const facts = {
            ...factsOfProbe(probe), audio: Boolean(probe.audio), silent: Boolean(probe.silent),
            ...(page && !(probe.duration > 0) ? { endless: true } : {}),
            ...(page && probe.reflows ? { reflows: true } : {}),
          };
          factsIn.set(f.path, facts);
        }, () => {});
    }
  }, [rawListing, projectId, factsIn]);

  const folder = loaded?.folder ?? '';
  const mediaSources = React.useMemo<MediaSources>(() => {
    const media = (what: string, path: string, mtime: number | string) => `/api/projects/${encodeURIComponent(projectId)}/media?what=${what}&path=${encodeURIComponent(path)}&v=${mtime}`;
    return {
      file: (f) => `${folder}${f.path.split('/').map(encodeURIComponent).join('/')}?v=${Math.round(f.mtimeMs)}`,
      poster: (f) => (f.kind === 'video' ? media('poster', f.path, Math.round(f.mtimeMs)) : undefined),
      wave: (f) => media('wave', f.path, Math.round(f.mtimeMs)),
      pagePoster: (f) => media('poster', f.path, `${Math.round(f.mtimeMs)}.${filesTick}`),
      pageSurface: (f) => `${folder}${f.path.split('/').map(encodeURIComponent).join('/')}`,
    };
  }, [projectId, folder, filesTick]);
  /* for the pictures' thumbnails in a menu built after the render that made it */
  const mediaSourcesRef = React.useRef(mediaSources);
  mediaSourcesRef.current = mediaSources;
  /*
   * proxies (studio/server/proxies.mjs): asked for the project's heavy footage whenever its files change or the
   * preferences do, followed while they are made, and for the footage this browser does not decode (lib/decodes.ts),
   * whose proxy is all it shows, proxies on or off. One ready for footage on the film, or other preferences, load the
   * preview again behind the picture, so it plays what it should.
   */
  const [proxies, setProxies] = React.useState<Record<string, MediaProxy>>({});
  /* the videos the preview could not play though this browser said it would (their src): told as not decoded too */
  const unplayed = React.useRef(new Set<string>());
  const askProxies = React.useRef<(() => void) | null>(null);
  const onUndecoded = React.useCallback((src: string) => {
    if (unplayed.current.has(src)) return;
    unplayed.current.add(src);
    askProxies.current?.();
  }, []);
  const [prefsTick, setPrefsTick] = React.useState(0);
  React.useEffect(() => {
    const changed = () => setPrefsTick((n) => n + 1);
    window.addEventListener(PREFS_EVENT, changed);
    return () => window.removeEventListener(PREFS_EVENT, changed);
  }, []);
  React.useEffect(() => { if (prefsTick) preview.current?.reload?.(); }, [prefsTick]);
  React.useEffect(() => {
    if (!rawListing) return undefined;
    let alive = true;
    let timer = 0;
    let before: Record<string, MediaProxy> | null = null;
    let undecoded: string[] = [];
    const ask = async () => {
      const answer = await fetch(`/api/projects/${encodeURIComponent(projectId)}/proxies`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ undecoded }) })
        .then((r) => (r.ok ? r.json() : null), () => null) as { states?: Record<string, MediaProxy>; checks?: Record<string, PlayCheck> } | null;
      if (!alive || !answer) return;
      const states = answer.states ?? {};
      setProxies(states);
      /* made since the last answer, or found made for footage just said not to decode (the server had not heard yet) */
      const now = before ? Object.keys(states).filter((path) => states[path]!.state === 'ready' && (before![path]?.state !== 'ready' || (states[path]!.needed && !before![path]?.needed))) : [];
      if (now.some((path) => blocksRef.current.some((b) => b.src && srcHitsAsset(b.src, path)))) preview.current?.reload?.();
      before = states;
      const found = (await Promise.all(Object.entries(answer.checks ?? {}).map(async ([path, check]) => ((await decodes(check)) ? [] : [path])))).flat();
      if (!alive) return;
      for (const path of new Set([...Object.keys(states), ...Object.keys(answer.checks ?? {})])) {
        if (!found.includes(path) && [...unplayed.current].some((src) => srcHitsAsset(src, path))) found.push(path);
      }
      const told = found.every((path) => undecoded.includes(path));
      undecoded = found;
      if (!told) void ask();
      else if (Object.values(states).some((s) => s.state === 'waiting' || s.state === 'making')) timer = window.setTimeout(() => { void ask(); }, 1500);
    };
    askProxies.current = () => { window.clearTimeout(timer); void ask(); };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); askProxies.current = null; };
  }, [rawListing, projectId, prefsTick]);
  const listing = React.useMemo<MediaListing | null>(
    () => (rawListing ? mediaListingOf(rawListing, (path) => ({ ...facts.get(path), ...(proxies[path] ? { proxy: proxies[path] } : {}) }), (rawListing as { made?: string[] }).made) : null),
    [rawListing, facts, proxies],
  );
  React.useEffect(() => { if (listing) warmProjectMedia(projectId, listing, mediaSources); }, [projectId, listing, mediaSources]);
  /* 多机位的候选机位：工程里有长度的视频（片段必须有长度），预览地址与波形地址都按 mtime 带版本 */
  const multicamSources = React.useMemo(() => (listing?.files ?? []).flatMap((f) => {
    if (f.kind !== 'video' || !f.durationMs) return [];
    return [{ path: f.path, name: f.name, durationMs: f.durationMs, src: mediaSources.file(f), waveUrl: mediaSources.wave(f) }];
  }), [listing, mediaSources]);
  /* the caption tracks' files: read again when the folder changed (the agent may have written one), the picture too */
  React.useEffect(() => {
    if (!rawListing) return;
    refreshCaptionTracks(projectId);
    preview.current?.captions?.();
  }, [rawListing, projectId]);
  React.useEffect(() => () => setCaptionSelection(null), [projectId]);
  /* the page over the panes, or the edit: by project, as left (the old canvas flag is its first answer) */
  const layoutEditingRef = React.useRef(false);
  /* 打开工程落回这个工程上次待的那一页（画布只是其中一页；新工程默认主编辑页）。
     写死 'canvas' 会让每个工程一打开就压在画布上、时间轴整块 hidden+inert —— 既不是用户要的入口，
     也让所有要点时间轴的界面测试点不到东西（1.1.48 后 organize 用例一直 timeout 的根因）。 */
  const [workspacePage, setWorkspacePageState] = React.useState<WorkspacePage>(() => readWorkspacePage(projectId));
  const canvasOpen = workspacePage === 'canvas';
  /**
   * 动效（BAE）：和画布一样是压在剪辑页上面的一页 —— 只是里面那块是 BAE 的原生窗口（进程外真内嵌，
   * src/bae.mjs），不是 React 画的。它不占 workspacePage：BAE 是一份自己的工程，和剪辑页无关，
   * 记进布局/页面会把它和 .hgc 的页面混在一起。
   *
   * 但「怎么切」和画布是同一套：开过就留着（motionKept，组件不卸载，BAE 只挂一次），
   * 离开只切显隐（BAE 那边是 deactivate/activate），所以来回是瞬时的。
   */
  const [motionOpen, setMotionOpen] = React.useState(false);
  const [motionKept, setMotionKept] = React.useState(false);
  React.useEffect(() => { if (motionOpen) setMotionKept(true); }, [motionOpen]);
  /* 这一页现在对着工程里的哪一条动效（.film/motion/<id>）：时间轴上双击一条动效片段就落在这里，
     空着是原来那种「随便开一份 BAE 工程」；换工程就清掉，免得对着别的工程的动效 */
  const [motionId, setMotionId] = React.useState<string | null>(null);
  React.useEffect(() => { setMotionId(null); }, [projectId]);
  const openMotion = React.useCallback((open: boolean) => {
    if (layoutEditingRef.current) return;
    if (!open) { setMotionOpen(false); return; }
    /* 动效和画布占同一块地方：从画布过来时先回到主编辑页（画布收起来），和「返回主界面」走同一条记录 */
    if (workspacePage === 'canvas') {
      const back = lastEditorPage.current !== 'canvas' ? lastEditorPage.current : 'edit';
      lastEditorPage.current = back;
      setWorkspacePageState(back);
      writeWorkspacePage(projectId, back);
      try { localStorage.setItem(`${CANVAS_KEY}:${projectId}`, '0'); } catch { /* for this launch only */ }
    }
    pauseRef.current();
    setMotionOpen(true);
  }, [workspacePage, projectId]);
  /* 哪条动效是一眼看得出来的：渲染结果固定叫 assets/motion/<id>.mp4（动效页写的就是这个名字），
     所以时间轴上一条普通视频片段就代表一条动效，不需要新造片段类型；双击它就进动效页编辑那一条。 */
  const motionOfSrc = (src?: string) => {
    const match = /(?:^|\/)assets\/motion\/([a-z0-9]{1,32})\.(?:mp4|mov|webm|m4v)$/i.exec(src ?? '');
    return match ? match[1]!.toLowerCase() : null;
  };
  const enterMotion = React.useCallback((id: string) => {
    setMotionId(id);
    openMotion(true);
  }, [openMotion]);

  /* 动效引擎后台预热：工程打开、界面画完、闲下来十几秒后把 BAE 拉起来 —— 只起进程不挂窗口。
     这样第一次点「动效」也省掉它自己的启动那几秒（实测冷启 9~14 s）；显存紧的机器在动效页的 AI 面板里可以关掉。 */
  const motionWarmRef = React.useRef(false);
  React.useEffect(() => {
    if (motionWarmRef.current || !projectId) return undefined;
    let want = true;
    try { want = localStorage.getItem(MOTION_PREWARM_KEY) !== '0'; } catch { /* 默认开 */ }
    if (!want) return undefined;
    const bridge = (window as unknown as { openfilmNative?: { bae?: { prewarm?: () => Promise<unknown> } } }).openfilmNative?.bae;
    if (!bridge?.prewarm) return undefined;
    let live = true;
    let armed = false;
    let cancel = () => {};
    /* 窗口被别的窗口盖住/最小化时 Chromium 会报 hidden：那一刻不热，但要等它露出来再热 ——
       只判一次的话（1.1.45 实测）预热就永远不触发 */
    const warm = () => {
      if (!armed || !live) return;
      cancel();
      if (document.hidden) return;
      cancel = afterPaintIdle(() => {
        if (!live) return;
        motionWarmRef.current = true;
        void bridge.prewarm?.().catch(() => {});
      });
    };
    /* 不抢开工程那几秒的力气：等界面稳定再热 */
    const timer = window.setTimeout(() => { armed = true; warm(); }, 12000);
    document.addEventListener('visibilitychange', warm);
    return () => { live = false; window.clearTimeout(timer); cancel(); document.removeEventListener('visibilitychange', warm); };
  }, [projectId]);
  /** the last edit-family page (Edit, Media, Composite, Color, Audio, Deliver): the Canvas returns to it */
  const lastEditorPage = React.useRef<WorkspacePage>('edit');
  /**
   * The canvas is a page of the workspace like the others, and the only one drawn over the panes: while it is open
   * the film's panes, its timeline and its chat are not there, and the film is paused where it was.
   */
  /* opening the canvas stops the film playing (the panes under it are hidden): the player's pause, set once it is made */
  const pauseRef = React.useRef<() => void>(() => {});
  /* the pages are all live: Audio and Deliver carry their own panels */
  const goPage = React.useCallback((next: WorkspacePage) => {
    /* 顶栏标签页只保留画布（TOP_BAR_PAGES），但允许「返回主界面」回到主编辑页 edit */
    if (next === 'canvas' && CANVAS_HIDDEN) return;
    if (layoutEditingRef.current) return;
    if (!pageProfile(next).enabled) return;
    /* the canvas is a stage over the panes: the film under it is paused, and the page the project was on is kept so
       that leaving comes back to it */
    if (next === 'canvas') {
      pauseRef.current();
      if (workspacePage !== 'canvas') lastEditorPage.current = workspacePage;
    } else lastEditorPage.current = next;
    /* 任何页的切换（快捷键、菜单、别的入口）都把动效页让出来：两页不叠加（1.1.44 切页错乱的根因之一） */
    setMotionOpen(false);
    setWorkspacePageState(next);
    writeWorkspacePage(projectId, next);
    try { localStorage.setItem(`${CANVAS_KEY}:${projectId}`, next === 'canvas' ? '1' : '0'); } catch { /* for this launch only */ }
  }, [projectId, workspacePage]);
  /* a page change: the page is switched, and the panes come back */
  const showPage = React.useCallback((next: WorkspacePage) => {
    goPage(next);
  }, [goPage]);
  /* the first time a page is opened, one line says what it is for; it never comes back after being read */
  const [pageHint, setPageHint] = React.useState<WorkspacePage | null>(null);
  React.useEffect(() => {
    if (workspacePage !== 'audio' && workspacePage !== 'deliver') { setPageHint(null); return; }
    try { if (localStorage.getItem(`openfilm.pageHint.${workspacePage}`)) return; } catch { return; }
    setPageHint(workspacePage);
  }, [workspacePage]);
  const dismissHint = React.useCallback(() => {
    setPageHint((page) => {
      if (page) { try { localStorage.setItem(`openfilm.pageHint.${page}`, '1'); } catch { /* shown again next launch */ } }
      return null;
    });
  }, []);
  /* Ctrl+Alt+1..5: the five pages, in the page list's order */
  React.useEffect(() => {
    if (CANVAS_HIDDEN) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return;
      const index = ['1', '2', '3', '4', '5'].indexOf(event.key);
      if (index < 0) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const page = TOP_BAR_PAGES[index];
      if (!page || !pageProfile(page).enabled) return;
      event.preventDefault();
      showPage(page);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPage]);
  const setCanvasOpen = React.useCallback((open: boolean) => showPage(open ? 'canvas' : lastEditorPage.current), [showPage]);
  /* the page the project was left on, when another project opens */
  React.useEffect(() => {
    if (CANVAS_HIDDEN) return;
    /* 每个工程回到它自己上次那一页（没记过就是主编辑页）；不再一律压到画布上 */
    const page: WorkspacePage = readWorkspacePage(projectId);
    lastEditorPage.current = page === 'canvas' ? 'edit' : page;
    setWorkspacePageState(page);
  }, [projectId]);
  /* the canvas node a chat's reference asked to be shown (`n`: each time again) */
  const [canvasFocus, setCanvasFocus] = React.useState<{ id: string; n: number } | null>(null);
  /** a board to lay down on the canvas (an example's, copied in) */
  const [canvasAddFiles, setCanvasAddFiles] = React.useState<{ paths: string[]; n: number } | null>(null);
  const [canvasInsert, setCanvasInsert] = React.useState<{ doc: CanvasDoc; n: number } | null>(null);
  /* 添加 › 程序化影片：不另开一套入口，落到画布板上的同一个节点（决策 3：画布「+」为主，菜单为辅） */
  const [canvasSpawn, setCanvasSpawn] = React.useState<{ kind: 'blood'; n: number } | null>(null);
  const addBloodFilmNow = React.useCallback(() => {
    showPage('canvas');
    setCanvasSpawn({ kind: 'blood', n: Date.now() });
  }, [showPage]);
  /* what an agent lays out on the canvas (`openfilm canvas apply`) is shown: the canvas opens on it */
  React.useEffect(() => projectEvents(projectId, (event) => { if (!CANVAS_HIDDEN && event.type === 'canvas') setCanvasOpen(true); }), [projectId, setCanvasOpen]);
  /* warmed in place, then kept hidden under the edit: opening it never reloads or refits the same board */
  const [canvasKept, setCanvasKept] = React.useState(canvasOpen);
  React.useEffect(() => { if (canvasOpen) setCanvasKept(true); }, [canvasOpen]);
  React.useEffect(() => { if (CANVAS_HIDDEN) return; setCanvasKept(readWorkspacePage(projectId) === 'canvas'); }, [projectId]);
  const canvasProject = loaded?.project.id;
  /* Only the current visible project's board, after the project has opened and the UI has painted. */
  React.useEffect(() => {
    if (CANVAS_HIDDEN) return;
    if (!canvasProject || canvasKept) return;
    let live = true;
    let cancel = () => {};
    const warm = () => {
      cancel();
      if (document.hidden) return;
      cancel = afterPaintIdle(() => {
        void loadCanvas().then(() => {
          if (live && !document.hidden) React.startTransition(() => setCanvasKept(true));
        }, () => {});
      });
    };
    warm();
    document.addEventListener('visibilitychange', warm);
    return () => { live = false; cancel(); document.removeEventListener('visibilitychange', warm); };
  }, [canvasProject, canvasKept]);
  /* the edit or the canvas, from either (keymap `work-mode`, ⌘E): not while typing, nor over a dialog */
  const workModeRef = React.useRef(() => {});
  workModeRef.current = () => setCanvasOpen(!canvasOpen);
  React.useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.repeat || keyAction(event) !== 'work-mode' || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return;
      /* a dialog of the canvas's open (a redraw, a library): it has the keys until it closes */
      if (document.querySelector('[data-studio-canvas] [role="dialog"]')) return;
      event.preventDefault();
      workModeRef.current();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
  const canvasFiles = React.useMemo(() => (listing ? [...listing.files, ...listing.pages] : []), [listing]);
  /* a file of the media pane as a reference: shown by its poster (a video, a page) or itself (a still, on Studio's
     origin: see stillUrl) */
  const refOfFile = React.useCallback((file: WorkspaceResource) => fileRef(file, file.kind === 'mg' ? mediaSources.pagePoster?.(file)
    : file.kind === 'image' ? stillUrl(projectId, file.path, Math.round(file.mtimeMs)) : file.kind === 'video' ? mediaSources.poster?.(file) : undefined), [mediaSources, projectId]);

  /* ── transport: the sound is the clock; the picture follows it, drawn in the preview from the player's line ── */
  const [player] = React.useState(() => ({ current: new Player() }));
  const previewRemap = React.useCallback((loc: string, remap: ClipTimeRemap | null) => {
    const draft = remap ? { loc, value: remap } : null;
    remapDraftRef.current = draft;
    setRemapDraft(draft);
    const value = filmRef.current;
    if (!value) return;
    preview.current?.update(draft ? applyTimeRemapPreview(value, draft.loc, draft.value) : value);
    preview.current?.seek(player.current.time());
  }, []);
  React.useEffect(() => {
    const p = player.current;
    p.onAnchor = (anchor) => preview.current?.play?.(anchor);
    return () => { p.onAnchor = null; p.close(); };
  }, []);
  const [playing, setPlaying] = React.useState(false);
  const [timeMs, setTimeMs] = React.useState(0);
  /* ── the picture in a window of its own on a second screen (W2): its state, and this page's playhead sent to it ── */
  const stageWords = useStageText();
  const stagePage = isStageScope(location.search);
  const stageNative = studioHost?.stageWindow;
  const stageState = useStageWindowState();
  const { tabs: hostTabs } = useHostTabs();
  const stageTargetActive = !studioHost?.tabs || hostTabs.some((tab) => tab.active && tab.projectId === projectId);
  /* this page is the stage window's: it follows, it does not lead (and it has no editor panes to reflow) */
  const stageExternal = !stagePage && Boolean(stageNative && stageState.open && stageState.projectId === projectId);
  const [stageDock, setStageDock] = React.useState<HostStageDockState>({ open: false, projectId: null, active: false, over: false });
  const viewerPaneRef = React.useRef<HTMLDivElement>(null);
  const detachGesture = React.useRef<ViewerDetachGesture | null>(null);
  const [viewerDetach, setViewerDetach] = React.useState<ViewerDetachGhost | null>(null);
  const cancelViewerDetach = React.useCallback(() => {
    const gesture = detachGesture.current;
    detachGesture.current = null;
    setViewerDetach(null);
    if (gesture?.handle.hasPointerCapture(gesture.pointerId)) gesture.handle.releasePointerCapture(gesture.pointerId);
  }, []);
  const beginViewerDetach = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || !stageNative || stageExternal || canvasOpen || detachGesture.current) return;
    const rect = event.currentTarget.closest<HTMLElement>('[data-viewer-pane]')?.getBoundingClientRect();
    if (!rect || !canDetachViewer(rect)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    detachGesture.current = {
      pointerId: event.pointerId,
      handle: event.currentTarget,
      screenStart: { x: event.screenX, y: event.screenY },
      clientStart: { x: event.clientX, y: event.clientY },
      viewer: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      opened: false,
    };
  };
  const moveViewerDetach = (event: React.PointerEvent<HTMLSpanElement>) => {
    const gesture = detachGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !stageNative) return;
    const pointer = { x: event.screenX, y: event.screenY };
    if (Math.hypot(pointer.x - gesture.screenStart.x, pointer.y - gesture.screenStart.y) < 6) return;
    const bounds = detachedStageBounds(gesture.viewer, gesture.screenStart, pointer, { x: window.screenX, y: window.screenY });
    if (!bounds) return;
    setViewerDetach({
      ...bounds,
      left: gesture.viewer.x + event.clientX - gesture.clientStart.x,
      top: gesture.viewer.y + event.clientY - gesture.clientStart.y,
    });
    const main = { x: window.screenX, y: window.screenY, width: window.innerWidth, height: window.innerHeight };
    gesture.opened = !pointerInWindow(pointer, main);
    event.preventDefault();
  };
  const endViewerDetach = (event: React.PointerEvent<HTMLSpanElement>) => {
    const gesture = detachGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = { x: event.screenX, y: event.screenY };
    const origin = { x: window.screenX, y: window.screenY };
    const drop = event.type === 'pointerup' && gesture.opened &&
      !pointerInWindow(point, { ...origin, width: window.innerWidth, height: window.innerHeight });
    cancelViewerDetach();
    if (drop) {
      const bounds = detachedStageBounds(gesture.viewer, gesture.screenStart, point, origin);
      if (bounds) void stageNative?.open(projectId, bounds);
    }
  };
  React.useEffect(() => stageNative?.onDock(setStageDock) ?? (() => {}), [stageNative]);
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !detachGesture.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelViewerDetach();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [cancelViewerDetach]);
  React.useEffect(() => {
    if (stagePage || !stageNative) return undefined;
    const toggle = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.repeat || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'm' || isTypingTarget(target) || target?.closest?.('[role="dialog"]')) return;
      event.preventDefault();
      if (stageExternal) void stageNative.close();
      else void stageNative.open(projectId);
    };
    window.addEventListener('keydown', toggle, true);
    return () => window.removeEventListener('keydown', toggle, true);
  }, [stagePage, stageNative, stageExternal, projectId]);
  React.useEffect(() => {
    if (!stageExternal || !stageNative) return undefined;
    const p = player.current;
    const publisher = createPlayheadPublisher(
      () => ({ t: p.time(), playing: p.playing, rate: p.rate, rev: film.rev }),
      (playhead) => stageNative.playhead(playhead),
    );
    publisher.now();
    if (p.playing) publisher.start();
    return () => publisher.stop();
    /* stageState: the stage window (re)loaded, so its page hears where the player is at once */
  }, [stageExternal, stageState, stageNative, playing, film.rev]);
  /* a seek while the picture is paused is told at once (while it plays, the publisher's line carries it) */
  React.useEffect(() => {
    if (!stageExternal || !stageNative || playing) return;
    stageNative.playhead({ t: timeMs / 1000, playing: false, rate: player.current.rate, rev: film.rev });
  }, [stageExternal, stageNative, playing, timeMs, film.rev]);
  /* the stage window gone other than by the recall button (crashed, closed by the person): say the picture is back */
  const stageWasOpen = React.useRef(false);
  React.useEffect(() => {
    const open = Boolean(stageNative && stageState.open && stageState.projectId === projectId);
    const was = stageWasOpen.current;
    stageWasOpen.current = open;
    if (was && !open && stageState.reason && stageState.reason !== 'recalled' && stageState.reason !== 'docked') toast.show(stageWords('closed'));
  }, [stageState, projectId, stageNative, toast, stageWords]);
  const timeRef = React.useRef(0);
  timeRef.current = timeMs;
  const listeners = React.useRef(new Set<() => void>());
  /* where playback stops by itself (Play range: the range's end), ms; null: the film's end */
  const stopAtRef = React.useRef<number | null>(null);
  /* loop playback (⇧L, the viewer's button): the range marked, else the whole film, over and over */
  const [loop, setLoop] = React.useState(false);
  const loopRef = React.useRef(loop);
  loopRef.current = loop;
  /* the speed picked in the viewer's playback settings: what plays once a J/K/L shuttle is let go */
  const speedRef = React.useRef(1);
  /* the range marked (set below, with the timeline's): what loops */
  const rangeNowRef = React.useRef<FilmRange | null>(null);
  const clock = React.useMemo<PlaybackClock>(() => ({
    get: () => player.current.time() * 1000,
    subscribe: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); },
    line: () => { const a = player.current.anchor(); return a ? { ms: a.t * 1000, at: a.at, rate: a.rate } : null; },
  }), []);
  /* the player never says 0 (it divides by its length): an empty film is 0.001 s long, here 0 */
  const drawnMs = (info?.duration ?? 0) > 0.001 ? Math.round(info!.duration * 1000) : 0;
  /* the picture at t: at the film's very end (where nothing plays any more) its last frame, not black */
  const pictureAt = (t: number) => { const d = player.current.duration; return d > 0 ? Math.min(t, d - 1e-3) : t; };

  React.useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    let lastTick = 0;
    const tick = (now: number) => {
      const t = player.current.time();
      /* looping: back to the start of what loops once its end is reached */
      const back = loopRef.current ? loopBack(t * 1000, rangeNowRef.current, player.current.duration * 1000) : null;
      if (back != null) {
        stopAtRef.current = null;
        /* the player plays on from there: the preview is told its new line */
        player.current.seek(back / 1000);
        setTimeMs(back);
        for (const fn of listeners.current) fn();
        frame = requestAnimationFrame(tick);
        return;
      }
      const stopAt = stopAtRef.current;
      if (stopAt != null && t * 1000 >= stopAt) {
        stopAtRef.current = null;
        player.current.pause();
        player.current.seek(stopAt / 1000);
        setPlaying(false);
        setTimeMs(stopAt);
        preview.current?.seek(pictureAt(stopAt / 1000));
        for (const fn of listeners.current) fn();
        return;
      }
      /* the picture draws itself from the player's line (Preview's play); the playhead, timecode and subtitles read the
         clock; the rest of the editor hears the time a few times a second (each time, all of it renders again) */
      for (const fn of listeners.current) fn();
      if (now - lastTick > 250) { lastTick = now; setTimeMs(t * 1000); }
      if (player.current.playing && t >= player.current.duration - 1e-3) {
        /* the whole sequence has played to its end (picture and sound together): from the top again, playing on.
           Only the ⇧L range loop and a Play range's stop take precedence. */
        if (!loopRef.current && stopAtRef.current == null && player.current.duration > 0.05) {
          seek(0);
          setTimeMs(0);
          for (const fn of listeners.current) fn();
          frame = requestAnimationFrame(tick);
          return;
        }
      }
      if (!player.current.playing || t >= player.current.duration - 1e-3) {
        player.current.pause();
        setPlaying(false);
        setTimeMs(player.current.time() * 1000);
        preview.current?.seek(pictureAt(player.current.time()));
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = React.useCallback((ms: number) => {
    const t = Math.max(0, Math.min(ms / 1000, player.current.duration || ms / 1000));
    /* playing, it plays on from there (the preview is told the player's new line); still, the picture shows t */
    player.current.seek(t);
    setTimeMs(t * 1000);
    if (!player.current.playing) preview.current?.seek(pictureAt(t));
    for (const fn of listeners.current) fn();
  }, []);
  /* ── J / K / L: the shuttle. 1×, 2× and 4× forward are the player's own (with sound); backwards, the picture alone
     is sought along at that rate, silent, as a scrub is (the player plays forward only, at most 4×) ── */
  const shuttleRateRef = React.useRef(0);
  const shuttleFrame = React.useRef(0);
  /** The shuttle let go: the player back at the speed picked if the shuttle changed its rate. */
  const stopShuttle = React.useCallback(() => {
    if (shuttleFrame.current) cancelAnimationFrame(shuttleFrame.current);
    shuttleFrame.current = 0;
    if (shuttleRateRef.current !== 0 && player.current.rate !== speedRef.current) {
      player.current.setRate(speedRef.current);
      setRateState(player.current.rate);
    }
    shuttleRateRef.current = 0;
  }, []);
  const pause = React.useCallback(() => {
    stopAtRef.current = null;
    /* a picture-alone shuttle stops too */
    if (shuttleFrame.current) { cancelAnimationFrame(shuttleFrame.current); shuttleFrame.current = 0; shuttleRateRef.current = 0; }
    if (!player.current.playing) return;
    player.current.pause();
    /* stopped on the frame being shown: the timecode, the picture and an edit at the playhead all mean that frame */
    player.current.seek(snapToFrame(player.current.time() * 1000) / 1000);
    setPlaying(false);
    setTimeMs(player.current.time() * 1000);
    preview.current?.seek(pictureAt(player.current.time()));
    for (const fn of listeners.current) fn();
  }, []);
  pauseRef.current = pause;
  /* the source preview and the audition take the picture over; the film's own play takes it back
     (a preview left on top of the film is the film's picture not being shown at all) */
  const previewTargetRef = React.useRef<PreviewTarget | null>(null);
  const clearPreviewOverlay = React.useRef<() => void>(() => {});
  const toggle = React.useCallback(() => {
    stopShuttle();
    /* the film is what is watched: a source preview or an audition on top of it goes first */
    if (previewTargetRef.current) clearPreviewOverlay.current();
    if (player.current.playing) { pause(); return; }
    if (!(player.current.duration > 0)) return;
    stopAtRef.current = null;
    /* looping, it starts inside what loops */
    if (loopRef.current) {
      const from = playStart(player.current.time() * 1000, rangeNowRef.current, player.current.duration * 1000);
      if (Math.abs(from - player.current.time() * 1000) > 1) seek(from);
    }
    void player.current.play();
    setPlaying(true);
  }, [pause, seek]);
  /* the film's play, read fresh by the key that takes a preview's picture back */
  const toggleRef = React.useRef<() => void>(() => {});
  toggleRef.current = toggle;
  /** J, K or L pressed (see lib/timeline-keys shuttleRate). */
  const shuttle = React.useCallback((key: 'j' | 'k' | 'l') => {
    const was = shuttleRateRef.current || (player.current.playing ? player.current.rate : 0);
    const rate = shuttleRate(was, key);
    if (rate === 0) { stopShuttle(); pause(); return; }
    if (!(player.current.duration > 0)) return;
    if (rate > 0 && rate <= SPEED_MAX) {
      if (shuttleFrame.current) { cancelAnimationFrame(shuttleFrame.current); shuttleFrame.current = 0; }
      shuttleRateRef.current = rate;
      player.current.setRate(rate);
      setRateState(player.current.rate);
      if (!player.current.playing) { stopAtRef.current = null; void player.current.play(); setPlaying(true); }
      return;
    }
    pause();
    shuttleRateRef.current = rate;
    const end = player.current.duration * 1000;
    let at = player.current.time() * 1000;
    let last = performance.now();
    let told = 0;
    const step = (now: number) => {
      at = Math.max(0, Math.min(end, at + (now - last) * rate));
      last = now;
      const done = at <= 0 || at >= end;
      /* the picture is told every 40 ms, as a scrub tells it */
      if (now - told >= 40 || done) { told = now; seek(at); }
      if (done) { shuttleFrame.current = 0; shuttleRateRef.current = 0; return; }
      shuttleFrame.current = requestAnimationFrame(step);
    };
    shuttleFrame.current = requestAnimationFrame(step);
  }, [pause, seek, stopShuttle]);
  React.useEffect(() => () => { if (shuttleFrame.current) cancelAnimationFrame(shuttleFrame.current); }, []);
  /* Play range (its key, the ruler's menu): from its start, stopping at its end */
  const playRange = React.useCallback((range: FilmRange) => {
    pause();
    if (!(player.current.duration > 0)) return;
    seek(range.startMs);
    stopAtRef.current = range.endMs;
    void player.current.play();
    setPlaying(true);
  }, [pause, seek]);
  /* a browser that held the sound back lets it start on the next click or key anywhere on the page */
  React.useEffect(() => {
    const wake = () => player.current.wake();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    return () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); };
  }, []);
  /* scrubbing the timeline: paused, it shows the picture where the pointer is and stays paused; playing, the sound is
     held where the scrub begins and plays on from where the scrub leaves it (only the picture follows the pointer on
     the way). The sound cannot go on untouched beside a scrub: while the film plays, the player tells its line again
     each time the sound it hears moves (editor/player's watch), and the picture told that line would be pulled back
     off the pointer to where the sound is — the scrub would never be seen. */
  /* while scrubbing, the picture and the timecode follow each step the timeline tells (every frame); the rest of the
     editor, which renders whole each time, hears the time a few times a second, and once more as the scrub ends */
  const scrubTold = React.useRef(0);
  /** The scrub under way: whether the film was playing as it began, so it plays on from where it lands. */
  const scrubbing = React.useRef<{ resume: boolean } | null>(null);
  const scrubPreview = React.useCallback((ms: number) => {
    const t = Math.max(0, Math.min(ms / 1000, player.current.duration || ms / 1000));
    const began = scrubbing.current;
    if (!began) scrubbing.current = { resume: player.current.playing };
    /* paused first, so no line of the sound is told while the pointer moves (the sound stays where it was) */
    if (player.current.playing) pause();
    if (!player.current.playing) player.current.seek(t);
    preview.current?.seek(pictureAt(t));
    for (const fn of listeners.current) fn();
    const now = performance.now();
    if (now - scrubTold.current > 100) { scrubTold.current = now; setTimeMs(t * 1000); }
  }, [pause]);
  const scrubCommit = React.useCallback((ms: number) => {
    const began = scrubbing.current;
    scrubbing.current = null;
    /* paused, it stays where it lands; it was playing, it plays on from there, the sound handed over without a gap */
    seek(ms);
    if (began?.resume && !player.current.playing) { void player.current.play(); setPlaying(true); }
  }, [seek]);

  /* a seek asked for past the film's end as it was (the end of a clip just put on): made once the film is that long */
  const seekWhenLonger = React.useRef<number | null>(null);
  const onInfo = React.useCallback((next: FilmInfo) => {
    setInfo(next);
    if (loaded) player.current.load(new URL(loaded.folder).origin, next.sounds, next.duration, new URL(loaded.folder).pathname);
    const want = seekWhenLonger.current;
    if (want != null && next.duration * 1000 >= want - 1) { seekWhenLonger.current = null; seek(want); }
  }, [loaded, seek]);

  /* ── the timeline: film.html + where the preview placed each clip ── */
  const spans = React.useMemo(() => info?.spans ?? [], [info]);
  /* the Layers panel reads its tree again when film.html changes, when the preview drew the film anew (a page
     written: a layer pasted into it, or the agent's edit), and when a page that came on is shown (it is in the tree
     only once drawn; the picture says so, and nothing else is rebuilt for it) */
  const [pageShown, setPageShown] = React.useState(0);
  const layersKey = React.useMemo(() => ({}), [film.film, info, pageShown]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the agent's film.html while a turn runs (S1): the timeline and the clips' links follow it; the picture, the disk and
     the edit history keep reading the film on disk until the turn's own write lands */
  const shadowFilm = film.preview.mode === 'none' ? film.film : film.preview.film;
  /* a file's length draws a clip that plays to its end before the preview places it (a split's second half, a drop) */
  const mediaFacts = React.useMemo<MediaFacts>(() => new Map([...facts].map(([path, f]) => [path, { audio: f.audio, ...(f.durationMs ? { duration: f.durationMs / 1000 } : {}) }])), [facts]);
  const [pendingDrops, setPendingDrops] = React.useState<PendingDrop[]>([]);
  /* the caption tracks' files, read: their cues are blocks of their rows (lib/caption-blocks) */
  const captionSrcs = React.useMemo(() => (shadowFilm?.tracks ?? []).flatMap((tr) => (tr.captions ? [tr.captions.src] : [])), [shadowFilm]);
  const cuesOf = useCaptionTracksOf(projectId, captionSrcs);
  /* the film on disk as an edit model (the baseline a person's edits apply to, even while a shadow is shown) */
  const baseTracks = React.useMemo<TimelineTrack[]>(() => {
    if (!film.film) return [];
    return withCueBlocks(layoutTracks(filmShape(film.film as unknown as FilmDoc, info?.spans ?? [], mediaFacts, Boolean(previewError))), cuesOf);
  }, [film.film, info, mediaFacts, previewError, cuesOf]);
  /* what the timeline draws: the shadow while a turn runs, else the film on disk */
  const timelineTracks = React.useMemo<TimelineTrack[]>(() => {
    if (!shadowFilm) return [];
    const base = withCueBlocks(layoutTracks(filmShape(shadowFilm as unknown as FilmDoc, info?.spans ?? [], mediaFacts, Boolean(previewError))), cuesOf);
    return pendingDrops.length ? withPendingBlocks(base, pendingDrops) : base;
  }, [shadowFilm, info, mediaFacts, pendingDrops, previewError, cuesOf]);
  const tracksRef = React.useRef(baseTracks);
  tracksRef.current = baseTracks;
  /* the clips' links (`data-link`, by clip id): clips sharing one are edited together (lib/timeline-edit) */
  const clipLinks = React.useMemo(() => new Map((shadowFilm?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => (
    c.attrs?.['data-link'] ? [[c.id, c.attrs['data-link']] as const] : []
  )))), [shadowFilm]);
  const baseClipLinks = React.useMemo(() => new Map((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => (
    c.attrs?.['data-link'] ? [[c.id, c.attrs['data-link']] as const] : []
  )))), [film.film]);
  const clipLinksRef = React.useRef(baseClipLinks);
  clipLinksRef.current = baseClipLinks;
  /** The timeline as an edit sees it now (lib/timeline-edit). */
  const editModel = React.useCallback(() => editModelOf(tracksRef.current, clipLinksRef.current), []);
  /** The main track (the lowest picture track), where the magnet acts: the inspector asks. */
  const mainTrack = React.useMemo(() => mainTrackOf(editModelOf(baseTracks)), [baseTracks]);
  /** How slow a clip can go without the magnet, with the clips linked to it (they take its speed too): the inspector asks. */
  const speedFloorOf = React.useCallback((block: TimelineBlock) => {
    if (!block.clipId) return 0;
    const model = editModel();
    return slowestSpeed(model, [block.clipId, ...linkedIds(model, [block.clipId]).filter((id) => id !== block.clipId)]);
  }, [editModel]);
  const blocksRef = React.useRef<readonly TimelineBlock[]>([]);
  blocksRef.current = React.useMemo(() => baseTracks.flatMap((tr) => tr.blocks), [baseTracks]);
  /* 混音台的通道：每个有声音的素材文件一条，id 与导出（exports.mjs 的 chainTrackId）同一规则 */
  const mixSources = React.useMemo(() => {
    const seen = new Map<string, { id: string; label: string }>();
    for (const track of baseTracks) {
      for (const block of track.blocks) {
        if (!block.src || (block.kind !== 'voice' && block.kind !== 'sfx' && block.kind !== 'music' && block.kind !== 'video')) continue;
        const id = block.src.replace(/\.[^./]+$/, '');
        if (!seen.has(id)) seen.set(id, { id, label: block.src.split('/').pop() ?? id });
      }
    }
    return [...seen.values()];
  }, [baseTracks]);
  /* the film's length: the preview's, unless it could not draw the film; that length is then of the film before
     (a clip that lost its length still counted at its old one), and the timeline's own reading of film.html stands,
     less the clips that have no length (drawn at a stand-in one) */
  const totalMs = previewError || !info ? blocksRef.current.reduce((end, b) => (b.noLength || b.cue ? end : Math.max(end, Math.round(b.endMs))), 0) : drawnMs;
  /* before the preview is up (a long film still loading), that reading is the film's length too: the playhead moves
     and plays at once, the picture and the sound join it as they come (see onInfo) */
  React.useEffect(() => {
    if (!info && totalMs > 0) player.current.duration = totalMs / 1000;
  }, [info, totalMs]);

  /* ── the project's editor settings (`.film/settings.json`): its frame rate, its tracks' names ── */
  const [settings, setSettings] = React.useState<ProjectSettings | null>(null);
  React.useEffect(() => {
    setSettings(null);
    void api.settings(projectId).then(setSettings, () => setSettings({}));
  }, [projectId]);
  const patchSettings = React.useCallback((patch: Parameters<typeof api.patchSettings>[1]) =>
    api.patchSettings(projectId, patch).then(setSettings, (e: Error) => { toast.showError(e.message); }), [projectId, toast]);
  /* the rate frames are counted in: the project's own, else its first footage's (on the film by time, then the
     project's other videos), else 30 */
  const footageRate = React.useMemo(() => footageFps([
    ...timelineTracks.flatMap((tr) => tr.blocks).filter((b) => b.kind === 'video' && b.src).sort((a, b) => a.startMs - b.startMs).map((b) => facts.get(b.src!)?.fps),
    ...(rawListing?.files ?? []).filter((f) => f.kind === 'video').map((f) => facts.get(f.path)?.fps),
  ]), [timelineTracks, rawListing, facts]);
  const projectFps = settings?.fps ?? footageRate;
  /* the match frame: the footage's own time and frame at the playhead (lib/match-frame). Only the footage under the
     playhead answers; the footage's own rate is used when it is known, else the project's, and the place says so. */
  const matchFrame = React.useMemo(() => {
    const blocks = baseTracks.flatMap((tr) => tr.blocks).filter((b) => b.kind === 'video' && b.src);
    const under = clipAtProgramTime(blocks, timeMs);
    return matchFrameAt(blocks, timeMs, {
      fps: exactRate(projectFps),
      sourceFps: under?.src ? facts.get(under.src)?.fps ?? null : null,
    });
  }, [baseTracks, timeMs, projectFps, facts]);
  /* the preview's own resolution (lib/preview-prefs): the whole picture, half of it or a quarter of it. The film is
     exported at its full size whatever this says — the level is read by the viewer only. */
  const previewResolution = usePreviewResolution();
  /* the guides over the picture (components/StageGuides): on until the person turns one off, and kept across projects
     (lib/guide-prefs) */
  const [guides, setGuides] = useGuides();
  /* stretches that play late, rendered in the background to play smoothly (editor/use-preview-renders); the stage
     window (W2) renders nothing: the main window is the one that plays */
  const { renders: rendersOn, stats: statsOn } = usePreviewPrefs();
  const previewRenders = usePreviewRenders({ projectId, folder, fps: exactRate(projectFps), playing, on: rendersOn && !stagePage, film: film.film, files: filesTick, preview });
  /* Settings → Developer: how playing goes, in the viewer's corner, said about once a second */
  const [played, setPlayed] = React.useState<PlayedReport | null>(null);
  const onPlayed = React.useCallback((report: PlayedReport) => {
    previewRenders.onPlayed(report);
    if (statsOn) setPlayed(report);
  }, [previewRenders, statsOn]);
  React.useEffect(() => { setTimecodeFps(projectFps); }, [projectFps]);
  React.useEffect(() => () => setTimecodeFps(30), []);
  const frameRate = React.useMemo(() => ({ fps: projectFps, fromFootage: settings?.fps == null, onChange: (fps: number) => patchSettings({ fps }) }), [projectFps, settings, patchSettings]);

  /* selection, by clip id: a block's own id is its place, and that changes when it moves */
  const [selectedKeys, setSelectedKeys] = React.useState<readonly string[]>([]);
  const selectedKeysRef = React.useRef(selectedKeys);
  selectedKeysRef.current = selectedKeys;
  const selectedBlocks = React.useMemo(() => {
    const keys = new Set(selectedKeys);
    return blocksRef.current.filter((b) => keys.has(b.clipId ?? b.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineTracks, selectedKeys]);
  const selectedIds = React.useMemo(() => selectedBlocks.map((b) => b.id), [selectedBlocks]);
  /**
   * M3-8 示波器的来源：播放头下的一段画面，读的是**播放器此刻显示的那一帧**（`scopeFrameMs` → `compareFrameMs`，变速与曲线都算在内），
   * 以及**播放器此刻画在它上面的样子**（`paintedLookOf`）：手里那段片段的效果链，或对比切到「调色前」时片段自己的
   * style。空处回退到素材里第一张画面。
   */
  const scopeSource = React.useMemo(() => {
    const under = baseTracks.flatMap((tr) => tr.blocks)
      .find((b) => b.kind === 'video' && b.src && timeMs >= b.startMs && timeMs < b.endMs);
    if (under?.src) {
      const clip = under.clipId
        ? shadowFilm?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === under.clipId)
        : undefined;
      /* the painter has a chain on screen for the clip in hand only (see fxShownLoc below) */
      const painted = Boolean(clip?.id) && selectedBlocks[0]?.clipId === clip?.id;
      /* M3-8: the frame source is the player's own reading, and it needs the file's own length (the timeline's
         `c.native`) to time an untrimmed clip — without it the scopes cannot know the frame on screen. The length
         is the block's own, else the project's probe of the same file; `scopeFrameMs` holds that choice, so the
         value is covered by a test and not only by the shape of this call (QA L3-02) */
      return {
        path: under.src,
        name: under.src.split('/').pop() ?? under.src,
        ms: scopeFrameMs({
          clip: clip as CompareClip | undefined,
          filmMs: timeMs,
          nativeSec: under.nativeSec,
          sourceDurMs: under.sourceDurMs,
          probedMs: facts.get(under.src)?.durationMs,
          fallbackMs: Math.max(0, Math.round(timeMs - under.startMs + (under.inMs ?? 0))),
        }),
        style: paintedLookOf({ clip: clip as CompareClip | undefined, filmMs: timeMs, view: compareView, painted }),
      };
    }
    const first = (listing?.files ?? []).find((f) => f.kind === 'video' || f.kind === 'image');
    return first ? { path: first.path, name: first.name, ms: 0, style: null } : null;
  }, [baseTracks, timeMs, shadowFilm, listing, compareView, selectedBlocks, facts]);
  /* the clips of film.html among them: a caption track's cues are picked with them, and have their own inspector */
  const selectedClips = React.useMemo(() => selectedBlocks.filter((b) => !b.cue), [selectedBlocks]);
  /* the timeline's commands (⌘B, Q / W, ⌥← / →, its switches), for the keys bound here */
  const timelineCommands = React.useRef<TimelineCommands | null>(null);
  /* AI-00: the one material-gain command's UI state (command palette and the curve-basis choice) */
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  /* 提示词优化助手的对话框：入口是命令面板那条命令，这里只管开与关 */
  const [promptOpen, setPromptOpen] = React.useState(false);
  const [curveChoice, setCurveChoice] = React.useState<{ source: GainSource; baseRev: string; blocks: TimelineBlock[]; curvedCount: number } | null>(null);
  /* ── source patching (plan M2-1): the tracks the source monitor's V / A put this source's picture and sound on ── */
  const [sourcePatch, setSourcePatch] = React.useState<SourcePatch>(NO_SOURCE_PATCH);
  const sourcePatchTracks = React.useMemo(() => {
    const byIndex = new Map<number, PatchTrack & { audio: boolean }>();
    for (const tr of timelineTracks) {
      if (tr.docIndex == null || byIndex.has(tr.docIndex)) continue;
      byIndex.set(tr.docIndex, {
        index: tr.docIndex, label: tr.badge ?? String(tr.docIndex + 1), audio: tr.role === 'audio',
        ...(tr.locked ? { locked: true } : {}),
      });
    }
    const all = [...byIndex.values()].sort((a, b) => a.index - b.index);
    return { video: all.filter((track) => !track.audio), audio: all.filter((track) => track.audio) };
  }, [timelineTracks]);
  /* a patch pressed in the source monitor targets that track on the timeline too (one selection, two panels) */
  const onSourcePatch = React.useCallback((role: 'video' | 'audio', patch: number | null) => {
    setSourcePatch((before) => ({ ...before, [role]: patch }));
    if (patch != null) timelineCommands.current?.setTarget(patch);
  }, []);
  /* the timeline's targeted track, patch for the side it belongs to (a press on a track head, an empty spot) */
  const onTimelineTarget = React.useCallback((docIndex: number | null) => {
    if (docIndex == null) return;
    const role = timelineTracks.find((tr) => tr.docIndex === docIndex)?.role;
    if (!role) return;
    const side = role === 'audio' ? 'audio' : 'video';
    setSourcePatch((before) => (before[side] === docIndex ? before : { ...before, [side]: docIndex }));
  }, [timelineTracks]);
  /**
   * The picture has the keyboard (the last press was on it; the inspector and the picture's own bars and menus keep
   * it): the arrow keys move what is in hand there. Anywhere else they move the playhead. The frame round what is in
   * hand is the only mark: a ring round the whole picture read as the picture being selected.
   */
  const [viewerFocus, setViewerFocus] = React.useState(false);
  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('[data-viewer-picture]')) { setViewerFocus(true); return; }
      if (el?.closest?.('[data-film-inspector], [role="menu"], [data-popover-panel]')) return;
      setViewerFocus(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  /* ── layout ── */
  const dockColRef = React.useRef<HTMLDivElement | null>(null);
  const viewerRowRef = React.useRef<HTMLDivElement | null>(null);
  const workspaceMode = canvasOpen ? 'canvas' : 'edit';
  const { layout: storedWorkspace, profiles: workspaceProfiles, update: commitWorkspace, viewport: workspaceViewport, storageFailed: workspaceStorageFailed } = useWorkspaceLayouts(workspacePage);
  const layoutDraft = useWorkspaceDraft();
  const workspacePrefs = layoutDraft.draft ?? storedWorkspace;
  const editPrefs = workspaceMode === 'edit' ? workspacePrefs : workspaceProfiles.edit;
  const canvasPrefs = workspaceMode === 'canvas' ? workspacePrefs : workspaceProfiles.canvas;
  React.useEffect(() => {
    if (!stageExternal || !stageNative || canvasOpen || !stageTargetActive) return undefined;
    const report = () => {
      const rect = viewerPaneRef.current?.getBoundingClientRect();
      stageNative.dockTarget(rect && rect.width > 0 && rect.height > 0 ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null);
    };
    report();
    const frame = requestAnimationFrame(report);
    const stopWatching = viewerPaneRef.current ? watchViewerDockTarget(viewerPaneRef.current, report, window) : () => {};
    return () => {
      cancelAnimationFrame(frame);
      stopWatching();
      stageNative.dockTarget(null);
    };
  }, [stageExternal, stageNative, canvasOpen, stageTargetActive, editPrefs]);
  layoutEditingRef.current = layoutDraft.draft !== null;
  const updateWorkspace = React.useCallback((patch: Partial<WorkspaceLayout>) => {
    if (layoutDraft.active.current) layoutDraft.update(patch); else commitWorkspace(patch);
  }, [layoutDraft.active, layoutDraft.update, commitWorkspace]);
  const storedTimelineHeight = editPrefs.timelineHeight;
  const timelineHeightSaved = storedTimelineHeight !== null;
  const inspectorWidth = editPrefs.inspectorWidth;
  const assetsPaneOpen = workspacePrefs.assets;
  const layersPaneOpen = editPrefs.layers;
  const layersWidth = editPrefs.layersWidth;
  const timelineOpen = editPrefs.timeline;
  const inspectorOpen = editPrefs.inspector;
  const commitTimelineHeight = React.useCallback((value: number) => updateWorkspace({ timelineHeight: value }), [updateWorkspace]);
  /* a window of this page's own: it shows one panel alone (P3). The library is not one of them any more
     (V3.5 C1): it is not opened in a window of its own, it is dragged across screens as the same panel. */
  const satellitePanel = satellitePanelOf(typeof window === 'undefined' ? '' : window.location.search);
  const [audioDetached, setAudioDetached] = React.useState(false);
  /* the library, carried to another screen (V3.5 C2): the same panel, taken by the strip at its head. The window
     that receives it is the one the app already has for a panel of its own (lib/satellite-window.ts), so the
     panel reads and writes through the same service as the main window. */
  const [libraryDetached, setLibraryDetached] = React.useState(false);
  const libraryWasOpen = React.useRef(false);
  const libraryGesture = React.useRef<{ pointerId: number; handle: HTMLElement; start: { x: number; y: number } } | null>(null);
  const [libraryDragOut, setLibraryDragOut] = React.useState(false);
  React.useEffect(() => {
    const satellite = studioHost?.satelliteWindow;
    if (!satellite) return undefined;
    const read = (state: { panels: { projectId: string; panel: string }[] }) => {
      setLibraryDetached(state.panels.some((one) => one.projectId === projectId && one.panel === 'library'));
    };
    void satellite.status().then(read).catch(() => {});
    return satellite.onChange(read);
  }, [projectId, studioHost]);
  /* V3.5 C2: the panel in the window of its own hands what a drag of a card carries to the window that owns
     the film; the browser's own drag does not cross windows, so the payload travels through the app. The window
     that carries the panel sends it when the drag is let go, and the app says where the pointer was. */
  React.useEffect(() => {
    const satellite = studioHost?.satelliteWindow;
    if (!satellite?.drag || satellitePanel !== 'library') return undefined;
    let carried: ResourceDragItem | null = null;
    /* where the pointer was in this window, last seen: the app puts it on the screen and then into the window
       that owns the film */
    let here: { x: number; y: number } | null = null;
    onCarriedDrag((item) => {
      carried = item;
      /* the drag has begun: the window that owns the film is told, so it can show where the card would land */
      if (item) satellite.drag?.({ type: 'move', item });
    });
    const where = (event: Event) => {
      const e = event as DragEvent;
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) here = { x: e.clientX, y: e.clientY };
    };
    const letGo = () => {
      const item = carried;
      carried = null;
      if (item) satellite.drag?.({ type: 'end', item, clientX: here?.x ?? 0, clientY: here?.y ?? 0 });
      here = null;
    };
    document.addEventListener('dragover', where, true);
    document.addEventListener('dragend', letGo, true);
    return () => {
      document.removeEventListener('dragover', where, true);
      document.removeEventListener('dragend', letGo, true);
      onCarriedDrag(null);
    };
  }, [studioHost, satellitePanel]);
  /* the window that owns the film takes it and lets the timeline land it as any other drop */
  React.useEffect(() => {
    const satellite = studioHost?.satelliteWindow;
    if (!satellite?.onDrag || satellitePanel === 'library') return undefined;
    let carrying = false;
    let here: { x: number; y: number } | null = null;
    const follow = (event: MouseEvent) => {
      if (carrying) here = { x: event.clientX, y: event.clientY };
    };
    const leave = () => { here = null; };
    // If Chromium delivered a native drop, the timeline has already handled it.
    const delivered = () => { carrying = false; here = null; };
    window.addEventListener('pointermove', follow, true);
    window.addEventListener('dragover', follow, true);
    window.addEventListener('drop', delivered, true);
    document.addEventListener('mouseleave', leave);
    const off = satellite.onDrag((value) => {
      if (value.panel !== 'library' || value.projectId !== projectId) return;
      if (value.type === 'move') { carrying = true; here = null; return; }
      if (value.type !== 'end' || !carrying) return;
      carrying = false;
      const item = normalizeResourceDragItem(value.item);
      if (!item) return;
      const x = here?.x ?? Number(value.clientX);
      const y = here?.y ?? Number(value.clientY);
      here = null;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (!document.elementFromPoint(x, y)?.closest('[data-lane-index], .tl-scroll')) return;
      emitCarriedDrop(item, x, y);
    });
    return () => {
      window.removeEventListener('pointermove', follow, true);
      window.removeEventListener('dragover', follow, true);
      window.removeEventListener('drop', delivered, true);
      document.removeEventListener('mouseleave', leave);
      off();
    };
  }, [studioHost, satellitePanel, projectId]);
  /* the panel leaves its place in the main window while it is in the window of its own: no second copy, and no
     empty wide column where it was. It comes back to the same place when that window closes. */
  React.useEffect(() => {
    if (satellitePanel === 'library') return;
    if (libraryDetached) {
      /* what was there before the panel left is written down once: hiding it changes the flag this effect reads,
         and writing it down again would lose the memory of it (the panel would not come back) */
      if (!libraryWasOpen.current) libraryWasOpen.current = Boolean(editPrefs.assets);
      if (editPrefs.assets) updateWorkspace({ assets: false });
      return;
    }
    if (libraryWasOpen.current) { libraryWasOpen.current = false; updateWorkspace({ assets: true }); }
  }, [libraryDetached, satellitePanel, editPrefs.assets, updateWorkspace]);
  const beginLibraryDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !studioHost?.satelliteWindow || canvasOpen) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    libraryGesture.current = { pointerId: event.pointerId, handle: event.currentTarget, start: { x: event.screenX, y: event.screenY } };
  };
  const moveLibraryDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = libraryGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = { x: event.screenX, y: event.screenY };
    if (Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < 6) return;
    const main = { x: window.screenX, y: window.screenY, width: window.innerWidth, height: window.innerHeight };
    setLibraryDragOut(!pointerInWindow(point, main));
    event.preventDefault();
  };
  const endLibraryDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = libraryGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = { x: event.screenX, y: event.screenY };
    const main = { x: window.screenX, y: window.screenY, width: window.innerWidth, height: window.innerHeight };
    const out = event.type === 'pointerup' && !pointerInWindow(point, main);
    libraryGesture.current = null;
    setLibraryDragOut(false);
    if (gesture.handle.hasPointerCapture(gesture.pointerId)) gesture.handle.releasePointerCapture(gesture.pointerId);
    if (out) { void studioHost?.satelliteWindow?.open(projectId, 'library'); return; }
    /* in the window of its own, a release puts it back into the main window dock */
    if (satellitePanel === 'library') void studioHost?.satelliteWindow?.close(projectId, 'library');
  };
  const mixerOpen = workspacePage === 'audio' && editPrefs.mixer && !audioDetached;
  /* M3-8: the scopes are an Edit panel as well — the Color workspace shows them beside the picture. */
  const scopesPanelOpen = (workspacePage === 'audio' || workspacePage === 'edit' || workspacePage === 'color' || workspacePage === 'composite' || workspacePage === 'media') && editPrefs.scopes;
  const exportQueueOpen = workspacePage === 'deliver' && editPrefs.exportQueue;
  const commitMixerHeight = React.useCallback((value: number) => updateWorkspace({ mixerHeight: value }), [updateWorkspace]);
  const commitScopesWidth = React.useCallback((value: number) => updateWorkspace({ scopesWidth: value }), [updateWorkspace]);
  const commitExportQueueWidth = React.useCallback((value: number) => updateWorkspace({ exportQueueWidth: value }), [updateWorkspace]);
  const commitInspectorWidth = React.useCallback((value: number) => updateWorkspace({ inspectorWidth: value }), [updateWorkspace]);
  const setLayersWidth = React.useCallback((value: number) => updateWorkspace({ layersWidth: value }), [updateWorkspace]);
  const setLayersPaneOpen = React.useCallback((value: boolean) => updateWorkspace({ layers: value }), [updateWorkspace]);
  const setInspectorOpen = React.useCallback((value: boolean) => updateWorkspace({ inspector: value }), [updateWorkspace]);
  const layersPaneRef = React.useRef<HTMLDivElement | null>(null);
  const closeInspector = React.useCallback(() => setInspectorOpen(false), [setInspectorOpen]);
  const [rowWidth, setRowWidth] = React.useState(0);
  const [colHeight, setColHeight] = React.useState(0);
  React.useEffect(() => {
    const row = viewerRowRef.current;
    const col = dockColRef.current;
    if (!row || !col) return undefined;
    const ro = new ResizeObserver(([e]) => setRowWidth(Math.round(e?.contentRect.width ?? 0)));
    const co = new ResizeObserver(([e]) => setColHeight(Math.round(e?.contentRect.height ?? 0)));
    ro.observe(row);
    co.observe(col);
    return () => { ro.disconnect(); co.disconnect(); };
  }, [loaded]);
  /* the timeline fits its tracks (not taller than they need, up to 45% of the window) unless the person dragged it */
  const fitTimelineHeight = React.useRef<number>(TIMELINE_H);
  if (!pendingDrops.length) {
    const cap = Math.round(window.innerHeight * 0.45);
    fitTimelineHeight.current = Math.max(TIMELINE_H, Math.min(timelineFitHeight(timelineTracks), cap));
  }
  /* a height the person dragged is theirs, as tall as the picture's minimum allows; until then the tracks' fit (not
     taller than they need, nor than 45% of the column) */
  const timelineHeight = storedTimelineHeight ?? fitTimelineHeight.current;
  const timelineTallest = colHeight ? Math.max(MIN_DOCK_H, colHeight - MIN_STAGE_H - DOCK_GAP) : Infinity;
  const timelineShownHeight = timelineHeightSaved
    ? Math.min(timelineHeight ?? TIMELINE_H, timelineTallest)
    : colHeight
      ? Math.min(timelineHeight, timelineTallest, fitTimelineHeight.current + TIMELINE_SPARE, Math.max(MIN_DOCK_H, Math.round(colHeight * TIMELINE_SHARE)))
      : Math.min(timelineHeight ?? TIMELINE_H, fitTimelineHeight.current + TIMELINE_SPARE);
  /* the mixer keeps its preferred height, leaving the picture its minimum; a free layout's own frame overrides it */
  const mixerShownHeight = Math.min(editPrefs.mixerHeight ?? 260, colHeight ? Math.max(160, colHeight - MIN_STAGE_H - (timelineOpen ? timelineShownHeight : 0) - DOCK_GAP * 2) : 260);

  /* what is selected in the picture: a layer of a page, or a clip in hand */
  const [stageElement, setStageElement] = React.useState<StageElement | null>(null);
  /* the inspector's font menu: this project's fonts, for the page the layer in hand is in */
  const stageClipLoc = stageElement?.clipLoc;
  const fontScope = React.useMemo<FontScope>(() => {
    const src = stageClipLoc ? blocksRef.current.find((b) => b.loc === stageClipLoc)?.src : undefined;
    return { projectId, folder, page: src && filmSrcIsPage(src) ? src : null, tick: filesTick };
  }, [projectId, folder, stageClipLoc, filesTick, timelineTracks]);
  const stageElementRef = React.useRef(stageElement);
  stageElementRef.current = stageElement;
  /* the inspector shows a media file, or what is selected */
  const [audition] = React.useState(createAuditionSource);
  const [previewTarget, setPreviewTarget] = React.useState<PreviewTarget | null>(null);
  const pickedMedia = previewTarget?.kind === 'file' ? previewTarget.file : null;
  const setPickedMedia = React.useCallback((file:WorkspaceResource|null) => {
    setPreviewTarget(file ? {kind:'file',file} : null);
  }, []);
  const onAudition = React.useCallback((id:string|null) => {
    setPreviewTarget(prev => id ? {kind:'audition',id} : prev?.kind === 'audition' ? null : prev);
  }, []);
  const dismissLibraryPreview = React.useRef<() => boolean>(() => false);
  const [trialStage, setTrialStage] = React.useState<HTMLDivElement | null>(null);
  /* the file picked is one of Saved (lib/saved): shown from there, and brought into the project when it is used */
  const [pickedSaved, setPickedSaved] = React.useState(false);
  previewTargetRef.current = previewTarget;
  clearPreviewOverlay.current = () => { setPreviewTarget(null); setPickedSaved(false); };
  /* The play shortcut, read in the capture phase so it is heard before the preview's own: a source preview or an
     audition holds the picture, and the film is what is watched — the preview goes and the film plays (the picture
     is not left showing the source, and the transport under the preview is out of reach while it is up). */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (keyAction(event) !== 'play-pause') return;
      const el = event.target as HTMLElement | null;
      if (isTypingTarget(el) || el?.closest('[role="dialog"]')) return;
      if (!previewTargetRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clearPreviewOverlay.current();
      toggleRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const [inspectorContent, setInspectorContent] = React.useState<'selection' | 'captions' | WorkspaceResource>('selection');
  const subs = useFilmSubtitles(projectId);
  /** Cues of a caption track picked (on its row, or on the picture): their look and words in the inspector. */
  const showCaptionLook = React.useCallback(() => {
    setSelectedKeys((keys) => keys.filter((k) => isCueClip(k)));
    setStageElement(null);
    setInspectorContent('captions');
    setInspectorOpen(true);
  }, []);
  const pickMedia = React.useCallback((file: WorkspaceResource | null) => {
    if (file) { dismissLibraryPreview.current(); pause(); }
    setPickedMedia(file);
    /* one of the project's, unless the Saved pane says otherwise right after (pickSaved) */
    setPickedSaved(false);
    if (file) { setInspectorContent(file); setInspectorOpen(true); }
    else setInspectorContent((c) => (typeof c === 'object' ? 'selection' : c));
  }, [pause]);
  /* Blank space anywhere in the workspace dismisses a source preview. Controls and selectable items handle their
     own presses, including the timeline, which also returns from preview on a clip click. */
  React.useEffect(() => {
    const interactive = [
      'button, a[href], input, select, textarea, [contenteditable], [draggable="true"]',
      '[role="button"], [role="tab"], [role="slider"], [role="treeitem"], [role="menu"], [role="listbox"], [role="dialog"]',
      '[data-media-key], [data-library-card], [data-library-audio], [data-library-voice], [data-asset-preview-control]',
      '[data-workspace-timeline], [data-popover-panel], [data-keyframe-graph-panel]',
    ].join(', ');
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest(interactive)) return;
      dismissLibraryPreview.current();
      if (pickedMedia) pickMedia(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [pickedMedia, pickMedia]);
  /* a caption's cues picked on the timeline are the picked cues of the caption inspector and the picture too, and
     those picked there are picked on the timeline (one selection, seen in three places) */
  const fromTimeline = React.useRef(false);
  const onTimelineSelected = React.useCallback((ids: readonly string[]) => {
    const picked = blocksRef.current.filter((b) => ids.includes(b.id));
    setSelectedKeys(picked.map((b) => b.clipId ?? b.id));
    setPickedTransition(null);
    const cues = picked.flatMap((b) => (b.cue ? [b.cue] : []));
    const src = cues[0]?.src;
    const next = src && cues.every((c) => c.src === src) ? { src, ids: new Set(cues.map((c) => c.id)) } : null;
    const now = captionSelectionNow();
    /* told only when it changes (the effect below then knows it came from here) */
    if (next?.src !== now?.src || next?.ids.size !== now?.ids.size || [...(next?.ids ?? [])].some((id) => !now?.ids.has(id))) {
      fromTimeline.current = true;
      setCaptionSelection(next);
    }
    if (ids.length) {
      setInspectorContent(cues.length === picked.length ? 'captions' : 'selection');
      setInspectorOpen(true);
      setStageElement((el) => (el && el.kind !== 'clip' ? null : el));
    }
  }, []);
  const cuePick = useCaptionSelection();
  React.useEffect(() => {
    if (fromTimeline.current) { fromTimeline.current = false; return; }
    const cues = cuePick ? [...cuePick.ids].map((id) => cueClipId(cuePick.src, id)) : [];
    setSelectedKeys((keys) => {
      const next = [...keys.filter((k) => !isCueClip(k)), ...cues];
      return next.length === keys.length && next.every((k, i) => k === keys[i]) ? keys : next;
    });
  }, [cuePick]);
  const freeFrames = (layout: WorkspaceLayout) => layout.tree ? dockFrames(layout.tree, workspaceViewport, visibleDockPanels(layout, Boolean(studioHost?.panel))) : null;
  /* an external monitor keeps its original slot, so returning to the editor does not reflow or rebuild it */
  const editFree = freeFrames(editPrefs);
  const canvasFree = freeFrames(canvasPrefs);
  const freeGeometry = canvasOpen ? canvasFree : editFree;
  const freeStyle = (panel: DockPanel): React.CSSProperties => {
    const rect = (panel === 'canvas' ? canvasFree : editFree)?.panels[panel];
    return rect ? { position: 'fixed', zIndex: 30, ...rect, paddingTop:0, borderTop:rect.top===HOST_PANEL_TOP?'1px solid var(--dock-line)':0 } : {};
  };
  const rowNarrow = rowWidth > 0 && rowWidth < MIN_VIEWER + DEFAULT_INSPECTOR + 240;
  const inspectorIdle = inspectorContent === 'selection' && !stageElement && !selectedBlocks.length;
  const inspectorShown = inspectorOpen && (Boolean(editFree) || !(rowNarrow && inspectorIdle));
  const inspectorWanted = inspectorWidth ?? DEFAULT_INSPECTOR;
  const inspectorShownWidth = editFree?.panels.inspector?.width ?? (rowWidth && inspectorShown ? Math.max(200, Math.min(inspectorWanted, rowWidth - MIN_VIEWER - 8)) : inspectorWanted);
  /* Audio's scopes and Deliver's queue sit beside the picture, sized from their own page layout */
  const scopesShownWidth = editFree?.panels.scopes?.width ?? (rowWidth && scopesPanelOpen ? Math.max(260, Math.min(editPrefs.scopesWidth ?? 320, rowWidth - MIN_VIEWER - (inspectorShown ? inspectorShownWidth : 0) - 16)) : editPrefs.scopesWidth ?? 320);
  const exportQueueShownWidth = editFree?.panels.exportQueue?.width ?? (rowWidth && exportQueueOpen ? Math.max(280, Math.min(editPrefs.exportQueueWidth ?? 340, rowWidth - MIN_VIEWER - (inspectorShown ? inspectorShownWidth : 0) - 16)) : editPrefs.exportQueueWidth ?? 340);

  /* ── edits: the timeline's and the inspector's, turned into the server's operations by clip id ── */
  /* the picture's controls, set by FilmStageSelect (declared here: every edit asks it to write its arrow keys' first) */
  const stageControl = React.useRef<FilmStageControl | null>(null);
  /**
   * Every edit goes through here: what the arrow keys moved on the picture and is not written yet is written first, so
   * it is a step of its own before this one (and is never written after an undo, over it).
   */
  const filmEdit = film.edit;
  const filmRecord = film.record;
  const edit = React.useCallback(async (ops: Op[], label?: string, quiet?: boolean, outside?: OutsideStep): Promise<string | null> => {
    stageControl.current?.flushPending();
    /* a text of the library put in without a box of its own would be laid out over the whole picture, its words in
       the middle of an empty page as big as the frame: it gets its catalog shape's box (libraryBox) */
    ops = ops.map((op) => {
      if (op.op !== 'insert') return op;
      const clip = op.clip as { src?: string; box?: unknown; size?: unknown } | undefined;
      if (!clip?.src || clip.box || clip.size || !isLibraryText(clip.src)) return op;
      const folder = /^saved\/openfilm\/text-([^/]+)\//.exec(clip.src)?.[1] ?? '';
      const item = builtInItem(`${BUILT_IN}/text/${folder}`) ?? builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
      const box = libraryBox(item ?? { w: 1600, h: 260, fit: 0.14 }, stageRef.current ?? { w: 1920, h: 1080 });
      return box ? { ...op, clip: { ...op.clip, box, size: { w: box.w, h: box.h } } as never } : op;
    });
    /* the caption tracks' cues are clips of the timeline (lib/caption-blocks): what an edit does to them is written to
       their files first, and is one undo step with what it does to film.html */
    const current = filmRef.current;
    if (!current || outside || !current.tracks.some((tr) => tr.captions)) return filmEdit(ops, label, quiet, outside);
    const split = cueEditOf(current as never, ops, (src) => captionTrackNow(projectId, src), copiedCues.current);
    if (!split) return t('captionTrack.onlyCues');
    const cues = split.files.length ? await writeCaptionTracksWith(projectId, split.files) : null;
    if (typeof cues === 'string') return cues;
    /* a caption track left with no cue goes, as a track left with no clip does (ops.mjs dropEmptyTracks) */
    const filmOps: Op[] = [...split.ops, ...split.files.filter((f) => !f.next.cues.length).map((f) => ({ op: 'uncaptions' as const, src: f.src }))];
    if (!filmOps.length) {
      if (cues) filmRecord(label ?? 'history.stepEdit', cues);
      return null;
    }
    const why = await filmEdit(filmOps, label, quiet, cues ?? undefined);
    if (why && cues) await cues.undo();
    return why;
  }, [filmEdit, filmRecord, projectId, t]);
  /** `quiet`: the caller shows why an edit was refused itself (the inspector does, beside its field) */
  const editBlocks = React.useCallback((asked: ClipEdit[], quiet = false): Promise<string | null> => {
    const current = filmRef.current;
    /* a locked track is the person's: nothing on it changes, whichever way the edit came (the picture, the inspector) */
    if (lockedEdits(asked, current).length) return Promise.resolve(t('timeline.trackLocked'));
    const edits = apartOnTracks(asked, blocksRef.current);
    const remap = edits.find((e) => e.prop === 'timeRemap');
    if (remap) {
      const id = clipIdAt(current, remap.loc);
      if (!id) return Promise.resolve(t('timeline.editFail'));
      const model = editModel();
      const prefs = readTimelinePrefs();
      const track = tracksRef.current.find((row) => row.blocks.some((block) => block.clipId === id));
      const plan = planTimeRemap(model, id, remap.value as ClipTimeRemap | null, {
        ripple: track?.docIndex != null && magnetOn(model, track.docIndex, prefs.magnet),
        ...switchesOf(prefs),
      });
      if (!plan.ops.length) return Promise.resolve(t('timeline.editFail'));
      return edit(plan.ops, 'history.stepTimeRemap', quiet);
    }
    const mapped = edits.map((e) => ({ clip: clipIdAt(current, e.loc), prop: e.prop, value: e.value }));
    if (mapped.some((e) => !e.clip)) return Promise.resolve(t('timeline.editFail'));
    return edit([{ op: 'props', edits: mapped as { clip: string; prop: string; value: never }[] }], editStepLabel(edits, tracksRef.current), quiet);
  }, [edit, t]);

  /* ── AI-00: "lower the selected clips by 3 dB" — one command for the clip menu, the keyboard and the palette ── */
  const filmEditExact = film.editExact;
  const gainMessage = React.useCallback((reason: string): string => {
    switch (reason) {
      case 'no-selection': return t('editCommand.noSelection');
      case 'invalid-input': return t('editCommand.invalidInput');
      case 'stale-revision': return t('editCommand.stale');
      case 'missing-clip': return t('editCommand.missing');
      case 'not-editable': return t('editCommand.notEditable');
      case 'locked': return t('editCommand.locked');
      case 'no-change': return t('editCommand.noChange');
      default: return t('editCommand.failed').replace('{error}', reason);
    }
  }, [t]);
  const runLowerGain = React.useCallback(async (blocks: readonly TimelineBlock[], source: GainSource, curveMode?: GainCurveMode, baseOverride?: string) => {
    const currentRev = filmRevRef.current;
    const baseRev = baseOverride ?? currentRev ?? '';
    const clipIds = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    const lockedByClip = new Map<string, boolean>();
    for (const track of filmRef.current?.tracks ?? []) for (const clip of track.clips) lockedByClip.set(clip.id, Boolean(track.locked));
    const targets: GainTarget[] = blocks.map((b) => ({
      clipId: b.clipId ?? '',
      kind: b.kind,
      ownAudio: b.ownAudio,
      volume: b.volume,
      volumeCurve: b.volumeCurve as unknown as readonly GainCurvePoint[] | undefined,
      locked: b.clipId ? lockedByClip.get(b.clipId) === true : false,
    }));
    const input = {
      projectId, baseRev, clipIds, deltaDb: GAIN_COMMAND_DELTA_DB, unit: GAIN_COMMAND_UNIT, source,
      ...(curveMode ? { curveMode } : {}),
    };
    const plan = planLowerGain(input, targets, currentRev);
    const recordBase = {
      at: new Date().toISOString(), commandId: GAIN_COMMAND_ID, source, projectId, baseRev,
      clipIds, delta: { value: GAIN_COMMAND_DELTA_DB, unit: 'dB' as const },
    };
    const stepLabel = 'history.stepLowerGain3db';
    if (!plan.ok) {
      if (plan.reason === 'curve-choice') {
        setCurveChoice({ source, baseRev, blocks: [...blocks], curvedCount: plan.clipIds?.length ?? 0 });
        logEditCommand({ ...recordBase, resultRev: currentRev, changes: [], undo: { label: stepLabel, ops: [] }, status: 'refused', reason: 'curve-choice' });
        return;
      }
      toast.show(gainMessage(plan.reason));
      logEditCommand({ ...recordBase, resultRev: currentRev, changes: [], undo: { label: stepLabel, ops: [] }, status: 'refused', reason: plan.reason });
      return;
    }
    setCurveChoice(null);
    const why = await filmEditExact(baseRev, plan.ops, stepLabel, true, (res) => {
      logEditCommand({ ...recordBase, resultRev: res.rev, changes: plan.changes, undo: { label: stepLabel, ops: plan.undoOps }, status: res.error ? 'failed' : 'done', ...(res.error ? { reason: res.error } : {}) });
    });
    if (why) toast.showError(t('editCommand.failed').replace('{error}', why));
  }, [filmEditExact, gainMessage, projectId, t, toast]);
  const paletteCommands = React.useMemo<PaletteCommand[]>(() => [
    {
      id: 'clip-gain-down-3db',
      title: t('editCommand.lowerGain3db'),
      subtitle: t('editCommand.lowerGain3dbNote'),
      keywords: 'lower gain -3 dB volume 音量 降低',
      shortcut: keyHint('clip-gain-down-3db'),
      run: () => { void runLowerGain(selectedClips, 'palette'); },
    },
    /* 提示词优化助手（components/PromptOptimizer）：本机的小模型改写提示词。入口就这一条命令——
       不再给它单开一个按钮或第二个面板，面板本身就是「命令 + 本机文件」的那一列。 */
    {
      id: 'prompt-optimize',
      title: t('promptOptimizer.title'),
      subtitle: t('promptOptimizer.subtitle'),
      keywords: 'prompt optimize 提示词 优化 改写',
      run: () => setPromptOpen(true),
    },
    /* 工作流目录（原 AI 页左栏，现挂设置 › 工作流）：导入 ComfyUI 工作流、查缺哪些模型。
       AI 页本身已经没有了，画布上的「超分」「3D 建模」节点跑的就是这里的卡片。 */
    {
      id: 'settings-workflows',
      title: t('settings.sections.workflows'),
      subtitle: t('settings.workflows.note'),
      keywords: 'workflow comfyui 工作流 导入 依赖 models',
      run: () => setSettingsOpen('workflows'),
    },
  /* `setSettingsOpen` is declared further down (the settings hook is read near the dialog): the reference is inside
     the command's own run, so it is only read when a person runs it, never while this list is made. */
  ], [keyHint, runLowerGain, selectedClips, setPromptOpen, t]);
  /** An edit the timeline planned (lib/timeline-edit), as it planned it: one write, one undo step. */
  /* a template's clip made longer or shorter on the timeline: its film retimed first (set where its films are read) */
  const retimeRef = React.useRef<(ops: Op[]) => Promise<Op[]>>(async (ops) => ops);
  const editOps = React.useCallback((ops: Op[], label: string) => retimeRef.current(ops).then((next) => edit(next, label)), [edit]);
  /** S2: the note a structural edit gets while the agent writes (the edit is not lost: the person can make it after). */
  const lockNote = React.useCallback(() => {
    const why = agentText('lockedHint');
    toast.show(why);
    return why;
  }, [agentText, toast]);
  /** Every structural edit of the timeline goes through this (moves, trims, the tools' own); a drop has its own way. */
  const guardedEditOps = React.useCallback((ops: Op[], label: string) => (structureLocked ? Promise.resolve(lockNote()) : editOps(ops, label)), [structureLocked, lockNote, editOps]);

  /* ── a clip's attributes copied onto others (lib/clip-attrs, ⌘⇧C / ⌘⇧V) ── */
  const [copiedAttrs, setCopiedAttrs] = React.useState<CopiedAttrs | null>(null);
  const [pasteAttrsOpen, setPasteAttrsOpen] = React.useState(false);
  const filmClipOf = React.useCallback((id: string) => filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) ?? null, []);
  const copyAttrs = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const clip = blocks.map((b) => (b.clipId ? filmClipOf(b.clipId) : null)).find(Boolean);
    if (!clip) { toast.show(t('clipAttrs.selectFirst')); return; }
    setCopiedAttrs(attrsOf(clip));
    toast.show(t('clipAttrs.copied'));
  }, [filmClipOf, toast, t]);
  const askPasteAttrs = React.useCallback((blocks: readonly TimelineBlock[]) => {
    if (!copiedAttrs) { toast.show(t('clipAttrs.nothing')); return; }
    if (!blocks.some((b) => b.clipId && b.loc)) { toast.show(t('clipAttrs.selectFirst')); return; }
    setPasteAttrsOpen(true);
  }, [copiedAttrs, toast, t]);
  const doPasteAttrs = React.useCallback((groups: ReadonlySet<AttrGroup>) => {
    setPasteAttrsOpen(false);
    if (!copiedAttrs) return;
    const targets = selectedClips.flatMap((b) => {
      const clip = b.clipId && b.loc ? filmClipOf(b.clipId) : null;
      return clip ? [{ loc: b.loc!, clip, lengthS: (b.endMs - b.startMs) / 1000 }] : [];
    });
    const edits = pasteAttrs(copiedAttrs, groups, targets);
    if (edits.length) void editBlocks(edits).then((err) => { if (err) toast.showError(err); });
  }, [copiedAttrs, selectedClips, filmClipOf, editBlocks, toast]);

  /* ── fades and transitions: each clip's fades (its `overrides`' own entry), and the transitions they make ── */
  const clipFades = React.useMemo(() => new Map<string, FadeMs>((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => {
    const fade = authoredFadeMsOf(c);
    return fade ? [[c.id, fade] as const] : [];
  }))), [film.film]);
  /* each clip's authored fade curve, beside its fades: the timeline draws the ramps with it (lib/crossfade-view) */
  const clipCurves = React.useMemo(() => new Map<string, readonly [number, number]>((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => {
    const curve = authoredCurveOf(c);
    return curve ? [[c.id, curve] as const] : [];
  }))), [film.film]);
  /* which side of its fade each clip's author set (per handle): a side that is not theirs is the automatic rule's, and
     the timeline draws the ramps the runtime will play (film-doc's `manual`) */
  const clipManuals = React.useMemo(() => new Map<string, readonly [boolean, boolean]>((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => {
    const manual = authoredFadeManualOf(c);
    return manual ? [[c.id, manual] as const] : [];
  }))), [film.film]);
  /** What a transition's plan needs of each clip: picture or sound, its fades, whether it is the white page. */
  const clipFacts = React.useMemo(() => {
    const facts = new Map<string, ClipFacts>();
    for (const tr of film.film?.tracks ?? []) {
      for (const c of tr.clips) {
        const moveIn = cutMovesOn(c.style).in;
        const fade = authoredFadeMsOf(c);
        facts.set(c.id, {
          picture: filmClipKind(c) !== 'audio', fade: fade ?? [0, 0], src: c.src.split('#')[0]!, ...(c.src === WHITE_SRC ? { white: true } : {}),
          ...(fade && fade[0] === 0 && fade[1] === 0 ? { hardOverlap: true } : {}),
          ...(moveIn ? { moveIn: { slug: moveIn.slug, ms: Math.round(moveIn.secs * 1000) } } : {}),
        });
      }
    }
    return (id: string) => facts.get(id);
  }, [film.film]);
  /* a move is called by its library transition's name; a bare overlap is the runtime's automatic crossfade, with no
     mark of its own (lib/timeline/transition-edit): only an authored fade or move is picked, resized and removed */
  const moveLanguage = useLanguage();
  const filmTransitions = React.useMemo(() => transitionsOf(editModelOf(timelineTracks, clipLinks), clipFacts).map((tr) => {
    const item = tr.move ? builtInItem(`${BUILT_IN}/motions/move-${tr.move}`) : null;
    return item ? { ...tr, label: nameOf(item.name, moveLanguage) } : tr;
  }), [timelineTracks, clipLinks, clipFacts, moveLanguage]);
  /* the heads of transitions on one track folded away on the timeline: each shown by its mark on the main track */
  const foldedHeads = React.useMemo(() => headsOf(editModelOf(timelineTracks, clipLinks), filmTransitions), [timelineTracks, clipLinks, filmTransitions]);
  const [pickedTransition, setPickedTransition] = React.useState<string | null>(null);
  const pickTransition = React.useCallback((key: string | null) => {
    setPickedTransition(key);
    if (key) { setSelectedKeys([]); setInspectorContent('selection'); setInspectorOpen(true); }
  }, []);
  const pickedTr = filmTransitions.find((x) => x.key === pickedTransition) ?? null;
  /**
   * A transition put on a cut, made longer or shorter, or taken away (lib/transitions): planned on the timeline as it
   * is (on the main track with the magnet what follows an overlap closes up, linked clips along), one write and one
   * undo step. Fade and transform menus use the same plan.
   */
  const askTransition = React.useCallback(async (ask: TransitionAsk): Promise<string | null> => {
    const model = editModel();
    /* the magnet acts on the main track: there an overlap closes up what follows, no gap opens after it */
    const cutClip = ask.kind === 'add' ? ask.cut.a : filmTransitions.find((x) => x.key === ask.key)?.a;
    const cutTrack = model.find((tr) => tr.clips.some((c) => c.id === cutClip))?.index;
    const opts = { ripple: magnetOn(model, cutTrack, readTimelinePrefs().magnet), linked: true, whiteSrc: WHITE_SRC };
    let plan: TransitionPlan;
    let label: string;
    if (ask.kind === 'add') {
      /* the default length, on the frame grid */
      const frame = frameMs(1);
      /* a move as long as the library has it */
      const ms = ask.move ? ask.move.in.secs * 1000 : TRANSITION_MS;
      plan = planTransition(model, clipFacts, ask.type, ask.cut, Math.round(ms / frame) * frame, opts);
      label = 'history.stepTransition';
    } else {
      const tr = filmTransitions.find((x) => x.key === ask.key);
      if (!tr) return t('transitions.none');
      plan = ask.kind === 'remove' ? planRemoveTransition(model, clipFacts, tr, opts) : planResizeTransition(model, clipFacts, tr, ask.durationMs, opts);
      label = ask.kind === 'remove' ? 'history.stepTransitionRemove' : 'history.stepTransitionResize';
    }
    if ('error' in plan) return t(plan.error === 'locked' ? 'transitions.locked' : plan.error === 'short' ? 'transitions.short' : 'transitions.none');
    /* the clips' ways in and out, in the same write: a shot cut for a transition on one track, its head keeping its way
       in and its rest its ways out (lib/clip-presets headStyle, restStyle), whole again when it is taken off; a move's
       two halves (withCutMove) put on, made as long as the overlap now, or taken off */
    const styles: { clip: string; prop: string; value: string | null }[] = [];
    const styleOf = (id: string) => filmClipOf(id)?.style ?? '';
    const restyle = (id: string, value: string, was = styleOf(id)) => { if (value !== was) styles.push({ clip: id, prop: 'style', value: value || null }); };
    const secs = (plan.lapMs ?? 0) / 1000;
    const half = (style: string, edge: 'in' | 'out', p: { name: string; ease: string } | undefined) => withCutMove(style, edge, p && secs > 0 ? { name: p.name, secs, ease: p.ease } : null);
    const keyframes: Op[] = [];
    if (ask.kind === 'add') {
      const cutFor = new Set((plan.pieces ?? []).map((p) => p.head));
      for (const p of plan.pieces ?? []) restyle(p.rest, restStyle(styleOf(p.head)), styleOf(p.head));
      const out = plan.replaced?.a ?? ask.cut.a;
      const into = plan.replaced?.b ?? ask.cut.b;
      if (out) restyle(out, half(styleOf(out), 'out', ask.move?.out));
      if (into) restyle(into, half(cutFor.has(into) ? headStyle(styleOf(into)) : styleOf(into), 'in', ask.move?.in));
      for (const id of cutFor) if (id !== into) restyle(id, headStyle(styleOf(id)));
      if (ask.move) keyframes.push({ op: 'keyframes', set: Object.fromEntries(Object.values(ask.move).map((p) => [p.name, p.body])) } as Op);
    } else {
      const tr = filmTransitions.find((x) => x.key === ask.key);
      if (tr && ask.kind === 'remove') {
        restyle(tr.a, withCutMove(styleOf(tr.a), 'out', null));
        restyle(tr.b, tr.rest ? joinedStyle(styleOf(tr.b), styleOf(tr.rest)) : withCutMove(styleOf(tr.b), 'in', null));
      } else if (tr?.kind === 'move') {
        restyle(tr.a, half(styleOf(tr.a), 'out', cutMovesOn(styleOf(tr.a)).out));
        restyle(tr.b, half(styleOf(tr.b), 'in', cutMovesOn(styleOf(tr.b)).in));
      }
    }
    const ops = [...plan.ops, ...keyframes, ...(styles.length ? [{ op: 'props', edits: styles } as Op] : [])];
    /* M2-6: a transition placed (from the catalogue's card or the cut's menu) counts as used, so its card leads the
       Recent list the next time the catalogue opens. The id is the card's, never an instance's. */
    if (ask.kind === 'add' && ops.length) recordRecentEffect(transitionEntryIdOf(ask.type));
    return ops.length ? edit(ops, label) : null;
  }, [editModel, clipFacts, filmTransitions, filmClipOf, edit, t]);
  const applyAutomaticCrossfades = React.useCallback(async (): Promise<string | null> => {
    const current = filmRef.current;
    if (!current) return null;
    const model = editModel();
    const frame = frameMs(1);
    const magnet = readTimelinePrefs().magnet;
    const plan = planAutomaticCrossfades(
      current as never, model, clipFacts, Math.round(TRANSITION_MS / frame) * frame,
      { ripple: false, linked: true, whiteSrc: WHITE_SRC },
      (now, track) => magnetOn(now, track, magnet),
    );
    if (!plan.count) {
      toast.show(t('transitions.automaticNone'));
      return null;
    }
    const styles: { clip: string; prop: string; value: string | null }[] = [];
    const styleOf = (id: string) => filmClipOf(id)?.style ?? '';
    const restyle = (id: string, value: string, was = styleOf(id)) => { if (value !== was) styles.push({ clip: id, prop: 'style', value: value || null }); };
    for (const piece of plan.pieces ?? []) {
      const was = styleOf(piece.head);
      restyle(piece.rest, restStyle(was), was);
      restyle(piece.head, headStyle(was));
    }
    const ops: Op[] = [...plan.ops, ...(styles.length ? [{ op: 'props', edits: styles } as Op] : [])];
    return edit(ops, 'history.stepAutomaticCrossfades');
  }, [editModel, clipFacts, filmClipOf, edit, toast, t]);
  /**
   * The inspector's edits (its refusals it says beside its field). A new speed goes to the clips linked to the clip
   * too. On the main track with the magnet (the timeline's switch) a speed or a length that makes the clip longer or
   * shorter pushes or pulls what follows, as a ripple trim does; elsewhere a speed too slow to fit before the next clip
   * is refused, and the inspector says why. With linkage what rides on the main track stays on its footage.
   */
  /**
   * A line of words' motion played on the picture, so a change to it is seen: its way in from its start, its way out to
   * its end, a couple of rounds of its loop from the playhead. A moment after it was written (the picture has it then).
   */
  const playTextMotion = React.useCallback((clipId: string, slot: 'in' | 'loop' | 'out') => {
    window.setTimeout(() => {
      const b = blocksRef.current.find((x) => x.clipId === clipId);
      const at = b?.loc ? parseFilmDocLoc(b.loc) : null;
      if (!b || !at) return;
      const vars = textVars(filmRef.current?.tracks[at.track]?.clips[at.clip]?.overrides as unknown[] | undefined);
      const ms = (key: string) => (Number.parseFloat(vars[key] ?? '') || 0.5) * 1000;
      if (slot === 'in') playRange({ startMs: b.startMs, endMs: Math.min(b.endMs, b.startMs + ms('--in-time') + 400) });
      else if (slot === 'out') playRange({ startMs: Math.max(b.startMs, b.endMs - ms('--out-time') - 400), endMs: b.endMs });
      else {
        const from = Math.min(Math.max(b.startMs, timeRef.current), b.endMs - 100);
        playRange({ startMs: from, endMs: Math.min(b.endMs, from + 2 * ms('--loop-time')) });
      }
    }, 150);
  }, [playRange]);
  /** A clip's animation played on the picture once put on, as a line of words' is: its way in, its way out, its loop. */
  const playClipMotion = React.useCallback((clipId: string, slot: PresetSlot, secs: number) => {
    window.setTimeout(() => {
      const b = blocksRef.current.find((x) => x.clipId === clipId);
      if (!b) return;
      const ms = secs * 1000;
      if (slot === 'in') playRange({ startMs: b.startMs, endMs: Math.min(b.endMs, b.startMs + ms + 400) });
      else if (slot === 'out') playRange({ startMs: Math.max(b.startMs, b.endMs - ms - 400), endMs: b.endMs });
      else {
        const from = Math.min(Math.max(b.startMs, timeRef.current), b.endMs - 100);
        playRange({ startMs: from, endMs: Math.min(b.endMs, from + Math.max(2 * ms, 1500)) });
      }
    }, 150);
  }, [playRange]);
  const editClips = React.useCallback(async (edits: ClipEdit[]): Promise<string | null> => {
    const [one] = edits;
    const block = one && edits.length === 1 ? blocksRef.current.find((b) => b.loc === one.loc) : undefined;
    if (block?.loc && lockedEdits(edits, filmRef.current).length) return t('timeline.trackLocked');
    /* a line of words given new words or a new look: its box stays its words (FilmStageControl fitText), in one edit */
    if (block?.loc && one!.prop === 'overrides' && isTextClip(block.src ?? '')) {
      const fitted = await stageControl.current?.fitText(block.loc, (one!.value ?? []) as unknown as unknown[]);
      if (fitted) {
        const failed = await editBlocks(fitted as unknown as ClipEdit[], true);
        if (failed) void stageControl.current?.fitText(block.loc, null);
        return failed;
      }
    }
    const model = editModel();
    const prefs = readTimelinePrefs();
    const switches = switchesOf(prefs);
    /* the magnet acts on the main track alone */
    const magnet = magnetOn(model, model.find((tr) => tr.clips.some((c) => c.id === block?.clipId))?.index, prefs.magnet);
    if (!block?.clipId || (one!.prop !== 'speed' && one!.prop !== 'at' && !(one!.prop === 'end' && magnet))) return editBlocks(edits, true);
    const ids = [block.clipId, ...linkedIds(model, [block.clipId]).filter((id) => id !== block.clipId)];
    if (one!.prop === 'at') {
      /* a start typed in: the clip (and those linked to it) moves as a drag would: on the main track with the magnet
         it goes in at the insert point there; elsewhere it lands there, or on a new track beside its own when that
         time is taken. Nothing there is cut */
      const startMs = Number(one!.value) * 1000 + (block.anchor?.parentStartMs ?? 0);
      if (!Number.isFinite(startMs)) return Promise.resolve(t('timeline.editFail'));
      const plan = planMove(model, { ids, deltaMs: startMs - block.startMs, pointerMs: startMs, mode: 'place', ...switches });
      if (!plan) return Promise.resolve(t('timeline.trackLocked'));
      return plan.ops.length ? edit(plan.ops, clipStep('history.stepMoved', [block.clipId]), true) : Promise.resolve(null);
    }
    if (one!.prop === 'speed') {
      const speed = typeof one!.value === 'number' ? one!.value : 1;
      const plan = planSpeed(model, ids, speed, { ripple: magnet, ...switches });
      if (plan.slowest != null) return Promise.resolve(t('inspector.speedTooSlow').replace('{n}', String(plan.slowest)));
      return plan.ops.length ? edit(plan.ops, `history.stepSpeed|${block.clipId}`, true) : Promise.resolve(null);
    }
    /* a new length, with the magnet: a ripple trim of the tail by the difference (source seconds over the speed) */
    const k = block.anchor?.trimFrom != null && block.speed ? block.speed : 1;
    const deltaMs = ((Number(one!.value) - Number(one!.from ?? one!.value)) * 1000) / k;
    const plan = planRippleTrim(model, ids, 'end', deltaMs, switches);
    return plan.ops.length ? edit(plan.ops, `history.stepRippleTrimmed|${block.clipId}`, true) : Promise.resolve(null);
  }, [editBlocks, editModel, edit, t]);
  const removeBlock = React.useCallback((block: TimelineBlock): Promise<string | null> => {
    if (!block.clipId) return Promise.resolve(t('timeline.removeFail'));
    return edit([{ op: 'remove', clip: block.clipId }], clipStep('history.stepRemoved', [block.clipId]));
  }, [edit, t]);
  const removeBlocks = React.useCallback((blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const ops: Op[] = blocks.flatMap((b) => (b.clipId ? [{ op: 'remove' as const, clip: b.clipId }] : []));
    const gone = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    return ops.length ? edit(ops, gone.length <= 2 ? clipStep('history.stepRemoved', gone) : 'history.stepRemove') : Promise.resolve(null);
  }, [edit]);
  /**
   * Clips split at one moment, in one edit (the timeline sends a clip with the clips linked to it). The right halves
   * of linked clips are linked to each other with a link of their own, as the left halves stay linked.
   */
  const splitBlocks = React.useCallback((blocks: readonly TimelineBlock[], atMs: number): Promise<string | null> => {
    const current = filmRef.current;
    const clips = current?.tracks.flatMap((tr) => tr.clips) ?? [];
    const model = editModel();
    /* a caption's cue is cut as a still is (its halves' lengths); its words are parted by its file (lib/caption-blocks) */
    const sec = (ms: number) => Math.round(ms) / 1000;
    const cueOps: Op[] = blocks.filter((b) => b.cue && atMs > b.startMs && atMs < b.endMs).map((b) => ({
      op: 'split', clip: b.clipId!, left: { end: sec(atMs - b.startMs) }, right: { at: sec(atMs), end: sec(b.endMs - atMs) },
    }));
    const halves = blocks.flatMap((block) => {
      if (!block.clipId || block.cue || !block.anchor?.move) return [];
      /* the halves' trims are the source's seconds, and the rest starts exactly where the first half ends */
      const clip = clips.find((c) => c.id === block.clipId);
      const split = splitHalves(block, atMs, Array.isArray(clip?.time) && clip.time.length === 2 ? clip.time[1] : undefined);
      return split ? [{ block, split, link: clip?.attrs?.['data-link'] }] : [];
    });
    if (!halves.length && !cueOps.length) return Promise.resolve(t('timeline.splitFail'));
    const rightLinks = new Map<string, string>();
    const taken = new Set<string>();
    for (const { link } of halves) {
      if (!link || rightLinks.has(link) || halves.filter((h) => h.link === link).length < 2) continue;
      const made = freshLink(model, `${link}-b`, taken);
      taken.add(made);
      rightLinks.set(link, made);
    }
    /* a selected clip's selection goes to its right half: named here so it can be selected once written */
    const selected = new Set(selectedKeysRef.current);
    const used = new Set(clips.map((c) => c.id));
    const rightIds = new Map<string, string>();
    for (const { block } of halves) {
      if (!selected.has(block.clipId!)) continue;
      let id = `${block.clipId}-b`;
      for (let n = 2; used.has(id); n++) id = `${block.clipId}-b-${n}`;
      used.add(id);
      rightIds.set(block.clipId!, id);
    }
    const ops: Op[] = halves.map(({ block, split, link }) => ({
      op: 'split',
      clip: block.clipId!,
      left: split.left,
      /* a half left alone with a link (its linked clip not under the cut) keeps none: it would pull the other along */
      right: { ...split.right, link: link ? rightLinks.get(link) ?? null : null },
      ...(rightIds.has(block.clipId!) ? { rightId: rightIds.get(block.clipId!)! } : {}),
    }));
    return edit([...ops, ...cueOps], halves.length ? clipStep('history.stepSplit', halves.slice(0, 2).map((h) => h.block.clipId!)) : 'captionTrack.stepSplit').then((err) => {
      if (!err && rightIds.size) setSelectedKeys((keys) => keys.map((k) => rightIds.get(k) ?? k));
      return err;
    });
  }, [edit, editModel, t]);
  /**
   * Videos' sounds taken apart from their pictures, as an editor unlinks them (lib/timeline-edit planDetachAudio): each
   * the same file's sound alone, at the same seconds and speed, on a sound track that has room for it (a new one under
   * the sound tracks only when none has), linked to its video (`data-link`) so they still move, trim, split and delete
   * together; the videos silent from then on. One edit, one step to undo.
   */
  const detachAudio = React.useCallback((blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const clips = new Map((filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));
    const videos = blocks.flatMap((b) => {
      const clip = b.clipId ? clips.get(b.clipId) : undefined;
      return clip ? [clip] : [];
    });
    const ops = videos.length ? planDetachAudio(editModel(), videos) : [];
    if (!ops.length) return Promise.resolve(t('timeline.detachFail'));
    return edit(ops, clipStep('history.stepDetachAudio', videos.slice(0, 2).map((c) => c.id)));
  }, [edit, editModel, t]);
  /**
   * Clips made one compound clip (studio/server/compound.mjs): their own film written under parts/, then one edit puts
   * it where they were (undone and redone as any); and one taken apart, its clips back where it plays them.
   */
  const makeCompound = React.useCallback(async (blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const current = filmRef.current;
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    if (!current || !ids.length) return null;
    const ends = Object.fromEntries(blocksRef.current.flatMap((b) => (b.clipId ? [[b.clipId, b.endMs / 1000]] : [])));
    const draft = compoundOf(current as unknown as FilmValue, ids, ends, `${PARTS}/compound`);
    if (!draft) return null;
    try {
      const { folder } = await api.writePartFilm(projectId, 'compound', draft.film as unknown as Film);
      const made = compoundOf(filmRef.current as unknown as FilmValue, ids, ends, folder);
      if (!made) return null;
      const err = await edit(made.ops as Op[], clipStep('history.stepCompound', ids));
      if (!err) setSelectedKeys([folder.split('/').pop()!]);
      return err;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [edit, projectId]);
  const breakCompound = React.useCallback(async (block: TimelineBlock): Promise<string | null> => {
    const folder = compoundFolder(block.src);
    if (!folder || !block.clipId) return null;
    try {
      const { film: inner } = await api.readPartFilm(projectId, folder);
      const ops = dissolvedOf(filmRef.current as unknown as FilmValue, block.clipId, inner as unknown as FilmValue, folder);
      return ops ? await edit(ops as Op[], clipStep('history.stepUncompound', [block.clipId])) : null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [edit, projectId]);
  /* a compound clip double-clicked: its film opened as a project of its own, which leads back here. A compound inside
     one (its film named `../../parts/<name>/film.html` from this part) is the project's around it: opened there */
  const enterCompound = React.useCallback((block: TimelineBlock) => {
    const folder = compoundFolder(block.src);
    if (folder) {
      void api.openPartFilm(projectId, folder).then(({ project }) => onProject(project.id), (e) => toast.showError(e instanceof Error ? e.message : String(e)));
      return;
    }
    const outer = loaded?.outer;
    const part = loaded?.project?.name;
    if (!outer || !part || !block.src) return;
    const inner = compoundFolder(srcOutOf(block.src.split('#')[0]!, `${PARTS}/${part}`));
    if (!inner) return;
    void api.openPartFilm(outer.id, inner).then(({ project }) => onProject(project.id), (e) => toast.showError(e instanceof Error ? e.message : String(e)));
  }, [projectId, onProject, toast, loaded]);
  const [clipboard, setClipboard] = React.useState<readonly TimelineClipboardItem[]>([]);
  /* layers copied (lib/layer-clipboard): kept in the browser, so another window or project pastes them too; the
     timeline's clipboard and this one are emptied by a copy to the other, so a paste pastes what was copied last */
  const [layerBoard, setLayerBoard] = React.useState<LayerClipboard | null>(readLayerClipboard);
  const layerBoardRef = React.useRef(layerBoard);
  layerBoardRef.current = layerBoard;
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (isLayerClipboardKey(e.key)) setLayerBoard(readLayerClipboard()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const keepLayerBoard = React.useCallback((board: LayerClipboard | null) => {
    writeLayerClipboard(board);
    setLayerBoard(board);
  }, []);
  /* the clips copied as film.html had them then: a clip cut (⌘X) is gone from the film, and is pasted from these */
  const copiedClips = React.useRef(new Map<string, Clip>());
  /* and the captions copied, as their files had them (a cue cut is pasted from these) */
  const copiedCues = React.useRef(new Map<string, KeptCue>());
  const copyBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const clips = new Map((filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));
    copiedClips.current = new Map(blocks.flatMap((b) => {
      const clip = b.clipId ? clips.get(b.clipId) : undefined;
      return clip ? [[clip.id, structuredClone(clip)] as const] : [];
    }));
    copiedCues.current = new Map(blocks.flatMap((b) => {
      const vtt = b.cue ? captionTrackNow(projectId, b.cue.src) : null;
      const cue = vtt?.cues.find((c) => c.id === b.cue!.id);
      return vtt && cue ? [[b.clipId!, { cue: structuredClone(cue), rule: cueRule(vtt, `::cue(#${cue.id})`) }] as const] : [];
    }));
    setClipboard(clipboardItemsOf(blocks, timelineTracks));
    keepLayerBoard(null);
  }, [timelineTracks, keepLayerBoard, projectId]);
  /**
   * Layers copied (⌘C, the menus): per page clip, each as writing it into a page needs it (studio/server/stage.js
   * `layerSource`). Null, or why not.
   */
  const copyLayers = React.useCallback(async (elements: readonly StageElement[]): Promise<string | null> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc) return t('layers.copyFail');
    const byClip = new Map<string, { clip: FilmDoc['tracks'][number]['clips'][number]; targets: OverrideTarget[] }>();
    for (const element of elements) {
      const found = pageClipOf(doc, element);
      const target = layerTarget(element);
      if (!found || !target) continue;
      const entry = byClip.get(found.clip.id) ?? { clip: found.clip, targets: [] };
      entry.targets.push(target);
      byClip.set(found.clip.id, entry);
    }
    const clips: CopiedLayers[] = [];
    for (const { clip, targets } of byClip.values()) {
      const layers = await preview.current?.stage?.<(PasteLayer | null)[]>('layerSource', { clip: clip.id, of: targets });
      if (!layers?.length || layers.some((l) => !l)) return t('layers.copyFail');
      clips.push({ from: clip.id, src: clip.src, layers: layers as PasteLayer[] });
    }
    if (!clips.length) return t('layers.copyFail');
    keepLayerBoard({ project: projectId, atMs: Math.round(timeRef.current), clips });
    setClipboard([]);
    return null;
  }, [keepLayerBoard, projectId, t]);
  /* one paste at a time: the next one reads the page the last one wrote, as the picture draws it */
  const pasting = React.useRef<Promise<unknown>>(Promise.resolve());
  /**
   * The copied layers pasted (lib/layer-clipboard pasteGoals): each written into a page (lib/layer-paste), into its
   * own page as itself, into another page as it looks, the files it loads brought in first from another project.
   * Every page written and film.html's changes are one step: one undo takes them all back. The pasted layers are
   * selected together, to be moved as one. Null, or why not.
   */
  const pasteLayers = React.useCallback((intoLoc: string | null): Promise<string | null> => {
    const run = pasting.current.then(() => pasteNowRef.current(intoLoc));
    pasting.current = run.catch(() => {});
    return run;
  }, []);
  const pasteNowRef = React.useRef<(intoLoc: string | null) => Promise<string | null>>(async () => null);
  pasteNowRef.current = async (intoLoc: string | null): Promise<string | null> => {
    const board = layerBoardRef.current;
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!board || !doc) return t('timeline.menuPasteEmpty');
    const pageClips = doc.tracks.flatMap((track) => track.clips.filter((c) => filmSrcIsPage(c.src)).map((c) => ({ id: c.id, src: c.src, locked: Boolean(track.locked), hidden: Boolean(track.hidden) })));
    const heldLoc = intoLoc ?? stageElementRef.current?.clipLoc ?? null;
    const heldAt = heldLoc ? parseFilmDocLoc(heldLoc) : null;
    const heldId = heldAt ? doc.tracks[heldAt.track]?.clips[heldAt.clip]?.id : undefined;
    const now = timeRef.current;
    const under = pageClips.filter((c) => {
      const b = blocksRef.current.find((x) => x.clipId === c.id);
      return !c.hidden && b && now >= b.startMs && now < b.endMs;
    });
    const goals = pasteGoals(board, projectId, pageClips.find((c) => c.id === heldId) ?? null, under, pageClips);
    if (!goals.length) return t(whyNowhere(board, projectId, pageClips) === 'locked' ? 'timeline.trackLocked' : 'layers.pasteNoPage');
    const { spot, n } = pasteOffset(board, goals);
    /* from another project: the files it loads brought in first (none: nothing to bring) */
    let moved = (path: string) => path;
    const loads = board.clips.some((c) => c.layers.some((l) => l.snapshot && [l.snapshot.html, ...l.snapshot.fonts].some((x) => x.includes(l.snapshot!.base))));
    if (board.project !== projectId && loads) {
      try {
        /* each page's files (copied from several clips: each one's), all under the same place here */
        let prefix = '';
        for (const src of new Set(board.clips.map((c) => c.src))) {
          const brought = (await api.bringClip(projectId, board.project, { src })).src;
          prefix = brought.slice(0, brought.length - src.length);
        }
        moved = (path) => `${prefix}${path}`;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    }
    const ops: Op[] = [];
    const steps: OutsideStep[] = [];
    const sources = new Map<string, string>();
    const made: string[] = [];
    /* each copy, by its clip, to be selected once drawn */
    const copies: { clip: string; at: string }[] = [];
    const undoAll = async () => { for (const st of [...steps].reverse()) await st.undo().catch(() => null); };
    for (const goal of goals) {
      const into = doc.tracks.flatMap((track) => track.clips).find((c) => c.id === goal.clip)!;
      let page: { text: string; rev: string };
      try { page = await api.readPage(projectId, into.src); } catch (e) { await undoAll(); return e instanceof Error ? e.message : String(e); }
      let out: PastedPage | null = null;
      if (goal.kind === 'own') {
        const targets = pasteTargets(page.text, goal.layers);
        const after = targets ? await preview.current?.stage?.<{
          places: { after: number; siblings: string[] }[];
          moved: (string | null)[];
          looks: NonNullable<PasteItem['look']>[];
        }>('afterCopy', { clip: into.id, of: goal.layers.map((l) => ({ at: l.at })) }) : null;
        /* pasted at this spot before: over the last copy */
        const lastAts = board.pasted?.spot === spot ? board.pasted.ats ?? [] : [];
        out = targets && after ? pastedPage(page.text, goal.layers.map((layer, i) => {
          const lastId = lastAts[i] ? idsIn(lastAts[i]!)[0]?.id : undefined;
          const last = lastId ? targetById(page.text, lastId) : null;
          return { layer, target: targets[i]!, place: after.places[i], look: after.looks[i], ...(last ? { over: last } : {}) };
        }), PASTE_OFFSET * n) : null;
        /* the clip's changes that would find others once the copies are there point at what they found */
        if (out && after && into.overrides) {
          const overrides = structuredClone(into.overrides);
          after.moved.forEach((at, i) => { const o = overrides[i]; if (at && o?.at) { o.at = at; delete o.n; } });
          if (JSON.stringify(overrides) !== JSON.stringify(into.overrides)) ops.push({ op: 'set', clip: into.id, field: 'overrides', value: overrides });
        }
      }
      /* another page, or a layer its page's code makes as it plays (it is not in the file): as it looks */
      out ??= pastedElsewhere(page.text, into.src, goal.layers, PASTE_OFFSET * n, board.project === projectId ? undefined : moved);
      if (!out) { await undoAll(); return t('layers.copyFail'); }
      const written = await writeIntoPage(into, page, out, ops);
      if (typeof written === 'string') { await undoAll(); return written; }
      steps.push(written.step);
      if (written.src !== into.src) sources.set(into.src, written.src);
      for (const at of out.ats) if (at) copies.push({ clip: into.id, at });
      made.push(...out.ats);
    }
    const outside: OutsideStep = {
      undo: async () => { for (const st of [...steps].reverse()) { const why = await st.undo(); if (why) return why; } return null; },
      redo: async () => { for (const st of steps) { const why = await st.redo(); if (why) return why; } return null; },
    };
    if (ops.length) {
      const failed = await edit(ops, 'history.stepPaste', false, outside);
      if (failed) { await undoAll(); return failed; }
    } else film.record('history.stepPaste', outside);
    /* a clip given a page of its own: the layers copied from it are of that page now */
    const clips = board.clips.map((c) => (sources.has(c.src) ? { ...c, src: sources.get(c.src)! } : c));
    keepLayerBoard({ ...board, clips, pasted: { spot, n, ats: made } });
    if (copies.length) await selectPasted(copies, 40);
    return null;
  };
  /**
   * The page of clip `into` written as a paste made it (`out`, from the page read as `page`). A page other clips show
   * too is not written: this clip gets a page of its own first (`<name> 2.html` beside it, its src in `ops`), the others
   * keep theirs as it is. Its undo puts the page back, or, the page changed since (the agent wrote it), takes out what
   * the paste wrote in. The step, and the page's place; or why it was not written.
   */
  const writeIntoPage = async (into: FilmDoc['tracks'][number]['clips'][number], page: { text: string; rev: string }, out: PastedPage, ops: Op[]): Promise<{ step: OutsideStep; src: string } | string> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const shared = Boolean(doc?.tracks.some((track) => track.clips.some((x) => x.id !== into.id && x.src === into.src)));
    const text = out.text;
    try {
      if (shared) {
        const dot = into.src.lastIndexOf('.');
        const [stem, ext] = dot > into.src.lastIndexOf('/') ? [into.src.slice(0, dot), into.src.slice(dot)] : [into.src, '.html'];
        let path = '';
        let rev: string | null = null;
        for (let k = 2; rev == null; k++) {
          path = `${stem} ${k}${ext}`;
          rev = await api.writePage(projectId, path, text, null).catch((e: unknown) => {
            if (e instanceof ApiError && e.status === 409 && k < 50) return null;
            throw e;
          });
        }
        const made = rev;
        ops.unshift({ op: 'set', clip: into.id, field: 'src', value: path });
        return {
          src: path,
          step: {
            /* written since (the agent): kept, the clip goes back to the page it showed */
            undo: () => api.writePage(projectId, path, null, made, true).then(() => null, () => null),
            redo: () => api.writePage(projectId, path, text, null).then(() => null),
          },
        };
      }
      const path = into.src;
      const made = await api.writePage(projectId, path, text, page.rev);
      /* an undo of a page written since takes out what the paste wrote, and says where it was, for the redo */
      let undone: { rev: string | null; at: number[]; text: string } | null = null;
      return {
        src: path,
        step: {
          undo: async () => {
            try {
              await api.writePage(projectId, path, page.text, made, true);
              undone = null;
              return null;
            } catch (e) {
              if (!(e instanceof ApiError && e.status === 409)) throw e;
              const now = await api.readPage(projectId, path);
              const back = withoutPaste(now.text, out.inserted);
              if (back == null) return t('layers.pasteChanged');
              undone = { rev: await api.writePage(projectId, path, back.text, now.rev, true), at: back.at, text: back.text };
              return null;
            }
          },
          redo: async () => {
            if (!undone) await api.writePage(projectId, path, text, page.rev);
            else await api.writePage(projectId, path, withPaste(undone.text, out.inserted, undone.at), undone.rev);
            return null;
          },
        },
      };
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  /* what was pasted is selected, all of it together, once the picture draws it (a new page loads first); the copies
     the picture never draws in that time are left out */
  const selectPasted = async (copies: readonly { clip: string; at: string }[], tries = 20) => {
    let there: { loc: string; clipLoc: string }[] = [];
    for (let k = 0; k < tries; k++) {
      const doc = filmRef.current as unknown as FilmDoc | null;
      const found = await Promise.all(copies.map(async ({ clip, at }) => {
        const clipLoc = doc?.tracks.flatMap((tr, ti) => tr.clips.map((c, ci) => (c.id === clip ? filmDocLoc(ti, ci) : null))).find(Boolean);
        return clipLoc && await preview.current?.stage?.<object>('layer', { clip, loc: at, any: true }) ? { loc: at, clipLoc } : null;
      }));
      there = found.filter((x): x is { loc: string; clipLoc: string } => x != null);
      if (there.length === copies.length) break;
      await new Promise((done) => window.setTimeout(done, 150));
    }
    if (there.length) selectStageLayers(there);
  };
  /**
   * A paste (⌘V, the menu) at a time: onto the track given (`lane`; `pointed`: under the pointer, so copies from
   * several tracks move there together) or each copy's own, never cutting what is
   * there: a taken spot opens a track beside it; with the magnet a copy for the main track goes in there, at the cut
   * nearest the playhead (lib/timeline-clipboard pasteEdit). A clip cut since it was copied comes back as it was copied (under a
   * new id).
   */
  const pasteAt = React.useCallback((lane: string | null, atMs: number, pointed = false): Promise<string | null> => {
    /* layers copied last: pasted as layers, over a clip of that row when one is selected there */
    if (layerBoardRef.current) {
      const row = lane ? timelineTracks.find((tr) => tr.lane === lane) : null;
      const picked = row?.blocks.find((b) => selectedClips.some((x) => x.id === b.id) && b.loc);
      return pasteLayers(picked?.loc ?? row?.blocks.find((b) => b.loc)?.loc ?? null);
    }
    if (!clipboard.length) return Promise.resolve(t('timeline.menuPasteEmpty'));
    const { items, missing } = clipboardNow(clipboard, timelineTracks);
    const cut = clipboard.filter((item) => !items.some((i) => i.clipId === item.clipId) && (copiedClips.current.has(item.clipId) || copiedCues.current.has(item.clipId)));
    if (missing > cut.length) toast.show(t('timeline.pasteGone'));
    const all = [...items, ...cut].sort((a, b) => a.startMs - b.startMs);
    if (!all.length) return Promise.resolve(null);
    const ops = pasteEdit(all, timelineTracks, editModel(), atMs, lane, { mode: 'place', pointed, ...switchesOf(readTimelinePrefs()) });
    if (!ops) return Promise.resolve(t('timeline.trackLocked'));
    const gone = new Set(cut.map((item) => item.clipId));
    const written = ops.map((op): Op => {
      if (op.op !== 'insert' || !op.from || !gone.has(op.from)) return op;
      /* a new id: the place it had may be another clip's by now, and a stale reading of the timeline would edit it */
      const { from, ...rest } = op;
      const kept = copiedCues.current.get(from);
      if (kept) return { ...rest, clip: cueStandIn(from, (kept.cue.end - kept.cue.start) * 1000) as never };
      const { id: _id, ...clip } = structuredClone(copiedClips.current.get(from)!);
      return { ...rest, clip };
    });
    return edit(written, 'history.stepPaste');
  }, [clipboard, timelineTracks, selectedClips, pasteLayers, editModel, edit, t, toast]);
  /** Room for clips dropped onto a track (an insert pushes on, an overwrite cuts out): after the inserts, in one edit. */
  const roomFor = React.useCallback((spans: { track: number | { insert: number } | undefined; atSec: number; durMs: number }[], mode?: EditMode): Op[] => {
    const onTracks = spans.flatMap((s) => (typeof s.track === 'number' ? [{ track: s.track, startMs: Math.round(s.atSec * 1000), endMs: Math.round(s.atSec * 1000) + s.durMs }] : []));
    if (!mode || !onTracks.length) return [];
    return planRoom(editModel(), onTracks, { mode, ...switchesOf(readTimelinePrefs()) }).ops;
  }, [editModel]);
  /* a group of Saved or the library, laid out for this picture (lib/library placedGroup); a template of the library has
     its music (one of the library's) taken in too, on a track of its own under it, fading out at its end */
  const templateClips = React.useCallback(async (saved: string | undefined, clips: SavedGroupClip[], marked = true): Promise<SavedGroupClip[]> => {
    const item = builtInItem(saved);
    /* a template of the library: each of its clips marked as this time's of it (lib/template-instance), so it is one
       template in the inspector (TemplateSection) */
    const laid = placedGroup(clips, stageRef.current ?? { w: 1920, h: 1080 });
    const mark = marked && item?.cat === 'template' ? templateMark(item.id, templateMarks(filmRef.current?.tracks ?? [])) : null;
    const placed = mark ? markedClips(laid, mark) : laid;
    const music = item?.music ? builtInItem(`${BUILT_IN}/${item.music}`) : null;
    if (!item?.music || !music) return placed;
    let taken: Awaited<ReturnType<typeof api.takeSaved>>;
    try { taken = await api.takeSaved(projectId, `${BUILT_IN}/${item.music}`); } catch { return placed; }
    if (!('path' in taken)) return placed;
    const len = Math.min(item.durationMs ?? 0, music.durationMs ?? Infinity) / 1000;
    /* under every track of the film, where its sound tracks are (a new track past the last goes last, ops.mjs) */
    const below = 1000;
    const tune = { track: below, at: 0, clip: { src: taken.path, time: [0, len], overrides: [{ fade: [0, Math.min(1.5, len / 3)] }] } };
    return [...placed, ...(mark ? markedClips([tune], mark) : [tune])];
  }, [projectId]);
  const language = useLanguage();
  /** The clip put in since `before` (the clips there were), picked on the timeline once it is drawn there. */
  const pickNewClip = React.useCallback((before: ReadonlySet<string>) => {
    /* a big film takes a while to lay out: keep looking for a few seconds, not a few frames */
    const until = performance.now() + 4000;
    const find = () => {
      const block = blocksRef.current.find((b) => b.clipId && !before.has(b.clipId));
      if (block) { setStageElement(null); setSelectedKeys([block.clipId ?? block.id]); return; }
      if (performance.now() < until) requestAnimationFrame(find);
    };
    requestAnimationFrame(find);
  }, []);
  /**
   * A video with no source page: put the library's text page over it, on a new track above its own, for its whole
   * length. The page is taken into the project exactly as any other library item; only film.html is written here.
   */
  const addOverlay = React.useCallback(async (block: TimelineBlock): Promise<string | null> => {
    const where = block.loc ? parseFilmDocLoc(block.loc) : null;
    if (!where || !block.clipId) return t('timeline.addOverlayFailed');
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    let taken: Awaited<ReturnType<typeof api.takeSaved>>;
    try { taken = await api.takeSaved(projectId, 'openfilm/text/text'); }
    catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      toast.showError(why);
      return why;
    }
    if (!('clip' in taken)) { toast.showError(t('timeline.addOverlayFailed')); return t('timeline.addOverlayFailed'); }
    const length = Math.max(0.04, (block.endMs - block.startMs) / 1000);
    const clip = { ...taken.clip, time: [0, length] } as never;
    const failed = await guardedEditOps([{
      op: 'insert', clip, at: Math.round(block.startMs) / 1000, track: { insert: where.track },
    }], t('timeline.addOverlay'));
    if (failed) { if (!structureLocked) toast.showError(failed); return failed; }
    pickNewClip(before);
    return null;
  }, [projectId, guardedEditOps, pickNewClip, structureLocked, t, toast]);
  /* the person's own chosen for a template's places at once (TemplatePicker): its places' lengths, and what it does with them */
  const [templateAsk, setTemplateAsk] = React.useState<{ name: string; slots: number[]; use: (paths: string[]) => void } | null>(null);
  /*
   * A template of the library: one compound clip, from where it was asked (the playhead, or where it was dropped), its
   * film of its own (parts/templates-<id>) the template's clips laid out for this picture, its example pictures in its
   * places and its music under them: it plays as the template's example until the person's own go in its places
   * (TemplateSection, or a file dropped on it on the timeline), its words and looks changed there too.
   */
  /** A template of the library as a film of its own, laid out for this picture, its files taken into the project. */
  const buildTemplateFilm = React.useCallback(async (item: LibraryItem): Promise<{ film: FilmValue; name: string; length: number } | null> => {
    let taken: Awaited<ReturnType<typeof api.takeSaved>>;
    try { taken = await api.takeSaved(projectId, `${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return null; }
    if (!('clips' in taken)) return null;
    const name = item.id.replace(/\//g, '-');
    /* its clips named from a folder under parts/ (any: they are all as deep) */
    const clips = (await templateClips(`${BUILT_IN}/${item.id}`, taken.clips, false))
      .map((c) => ({ ...c, clip: { ...c.clip, src: srcInto(String(c.clip.src), `${PARTS}/${name}`) } }));
    const film = applyOps({ stage: { ...(stageRef.current ?? { w: 1920, h: 1080 }) }, tracks: [] } as unknown as FilmValue, groupInsertOps(clips, 0, 0, [], taken.keyframes) as never) as FilmValue;
    return { film, name, length: filmLength(film.tracks as never) };
  }, [projectId, templateClips, toast]);
  const insertTemplate = React.useCallback(async (item: LibraryItem, at: number, track: Parameters<typeof groupInsertAt>[0]) => {
    const made = await buildTemplateFilm(item);
    if (!made) return;
    const { film: inner, name, length: len } = made;
    let folder: string;
    try { ({ folder } = await api.writePartFilm(projectId, name, inner as unknown as Film)); } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
    keepTemplateFilm(folder, inner);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const failed = await edit([{ op: 'insert', clip: { src: `${folder}/film.html`, time: [0, len] } as never, at, track: track ?? { insert: 0 } }] as never, 'history.stepDrop');
    if (failed) { toast.show(failed); return; }
    toast.show(t('assetDrawer.added').replace('{name}', nameOf(item.name, language)));
    pickNewClip(before);
  }, [projectId, buildTemplateFilm, edit, toast, t, language, pickNewClip]);
  /** No picture on the film yet (only sounds, or nothing): a first picture dropped now may set the canvas (canvas-fit). */
  const noPictureOnFilm = React.useCallback(() => !blocksRef.current.some((b) => b.kind === 'video' || b.kind === 'mg'), []);
  /** What a drag's release will do, for the timeline's band (M2-2): the same plan the drop is written from. */
  const placementPreviewFor = React.useCallback((
    file: ResourceDragItem,
    atMs: number,
    docIndex: number | null,
    mode: EditMode | undefined,
    newTrackAt: number | null,
  ): PlacementPreview | null => {
    const plan = placeMedia(editModel(), {
      file,
      range: null,
      target: docIndex,
      at: atMs,
      ...(newTrackAt != null ? { openAt: newTrackAt } : {}),
      mode: mode ?? 'place',
      ...switchesOf(readTimelinePrefs()),
      stage: stageRef.current,
      autoCrossfade: readTimelinePrefs().autoCrossfade,
    });
    if ('error' in plan) {
      /* a refused track still gets a band, saying it is locked */
      if (plan.error !== 'locked') return null;
      return {
        mode: mode ?? 'place',
        role: file.kind === 'audio' ? 'audio' as const : 'video' as const,
        track: docIndex,
        newTrackAt,
        startMs: atMs,
        endMs: atMs,
        pushes: 0,
        replaces: 0,
        crossfade: false,
        locked: true,
      };
    }
    return plan.preview;
  }, [editModel]);
  /* §7 默认音视频分离：探测到有音频流、且那一路真的有声音的视频，设置未关（timeline-prefs `detachAudio`）时，放入
     时间线拆成静音视频 + 链接音频（media-place 的 detachAudio / hasAudio）；没有音频流、或音频流是静音的（录屏、
     无声导出，server probe 的 `silent`）不拆，也不凭空开一条空音轨（§7.3.5）。 */
  const detachSpecOf = (path: string): { detachAudio?: boolean; hasAudio?: boolean } => {
    if (!readTimelinePrefs().detachAudio) return {};
    const probe = factsRef.current.get(path);
    return probe?.audio && !probe.silent ? { detachAudio: true, hasAudio: true } : {};
  };
  const dropAsset = React.useCallback(async (file: ResourceDragItem, target: AssetDropTarget, atMs: number, hit?: AssetLaneHit | null, askedEdit?: EditMode): Promise<string | null> => {
    /* a sound of the person's own (components/library/sfx): outside the project, so copied in first — a film carries its
       own files — then put in by where it landed, as one of the project's own would be */
    if (file.bring) {
      const { bring, ...rest } = file;
      let landed: string[];
      try { landed = await api.bring(projectId, [bring], 'assets'); } catch (e) { return e instanceof Error ? e.message : String(e); }
      if (!landed.length) return t('timeline.dropNotClip');
      return dropAssetRef.current({ ...rest, path: landed[0] }, target, atMs, hit, askedEdit);
    }
    /* 空项目里拖入第一个画面：画布随它的比例（16:9 素材就是 16:9 画布，9:16 素材就是 9:16 画布）。
       已有素材、或画布已被手动改过就不动，后来的不同比例素材留在画布里带黑边 */
    const stage = stageRef.current;
    const follows = firstPictureCanvas(stage, noPictureOnFilm(),
      file.kind === 'video' || file.kind === 'image' ? file : null);
    const canvas = follows ?? stage;
    const plan = assetDropInsert(file, timelineTracks, target, atMs, canvas);
    if ('error' in plan) return plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip');
    const fitStage: Op[] = follows ? [{ op: 'stage', w: follows.w, h: follows.h }] : [];
    /* a thing of Saved (lib/saved): brought into the project first (a file imported, a bundle's files copied in), then
       put where it was dropped: a file as a file of the project goes, a clip as it was saved */
    if (file.saved) {
      /* a template: the person's own for its places first */
      const asked = builtInItem(file.saved);
      if (asked?.kind === 'group') { void insertTemplate(asked, plan.at, plan.track); return null; }
      /* a text style: a new line of words in it, in its box (a title's taller) */
      const style = builtInItem(file.saved);
      const textStyle = style?.kind === 'textstyle' ? style : null;
      const from = textStyle ? `${BUILT_IN}/${TEXT_COMPONENT}` : file.saved;
      let taken: Awaited<ReturnType<typeof api.takeSaved>>;
      try { taken = await api.takeSaved(projectId, from); } catch (e) { return e instanceof Error ? e.message : String(e); }
      /* a group: its tracks new ones, where it was dropped */
      if ('clips' in taken) return edit(groupInsertOps(await templateClips(file.saved, taken.clips), plan.at, groupInsertAt(plan.track), editModel(), taken.keyframes), 'history.stepDrop');
      if ('path' in taken) {
        const { saved: _from, ...rest } = file;
        /* a Saved that is only a file reference becomes a fresh project file: it carries no authored fade of its own.
           The landing is asked again so the write agrees with the preview (T-10): the row it was drawn on. */
        const fresh = { ...rest, path: taken.path };
        const bareTarget = assetDropRecheckTarget(fresh, timelineTracks, hit ?? null, atMs, askedEdit);
        return dropAssetRef.current(fresh, bareTarget, atMs, hit, askedEdit);
      }
      /* a sticker of the library: in the middle of the picture at a size it reads, not over all of it; a line of words
         in a box that hugs them (lib/text-box) */
      const own = builtInItem(from);
      const shape = textStyle?.w ? textStyle : own;
      const stageNow = stageRef.current ?? { w: 1920, h: 1080 };
      const shaped = libraryBox(shape, stageNow);
      /* a line of words says the default words, in a box that hugs them */
      const words = own?.id === TEXT_COMPONENT ? defaultTextWords() : undefined;
      const vars = textStyle?.vars ?? file.vars;
      const box = shaped && own && words != null ? await hugText(pageUrl(own), shaped, stageNow.w, vars, words) : shaped;
      const overrides = words != null ? withWords(vars ? withRootVars((taken.clip as { overrides?: unknown[] }).overrides, vars) : (taken.clip as { overrides?: unknown[] }).overrides, words) : undefined;
      /* a chart template: its spec onto the clip's attrs, so the runtime page reads it and the editor may change it */
      const chart = chartAttrsFromSpecJson(file.chartSpec);
      const clip = { ...taken.clip, ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}), ...(chart ? { attrs: chart } : {}) };
      const durMs = file.durationMs ?? assetRunMs([file]);
      /* the thing tried on the picture is the thing now put in: the try goes; what was put in is picked, as "+" does */
      dismissLibraryPreview.current();
      const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
      const picked = (failed: string | null) => { if (!failed) pickNewClip(before); return failed; };
      /* a transition of OpenFilm's library (lib/library): its middle on the cut it was put near, never pushing or
         cutting what is under it */
      if (builtInItem(file.saved)?.place === 'cut') {
        const at = onCut(plan.at, durMs, cutsOf(timelineTracks));
        return edit([...fitStage, { op: 'insert', clip: clip as never, at, track: cutTrack(timelineTracks, plan.track, at, durMs) }], 'history.stepDrop');
      }
      /* ask the landing again so the write is the row the preview drew: a taken spot is a stack on that row. */
      const rechecked = assetDropInsert(file, timelineTracks, assetDropRecheckTarget(file, timelineTracks, hit ?? null, atMs, askedEdit), atMs, canvas);
      const written = !('error' in rechecked) ? rechecked : plan;
      return picked(await edit([
        ...fitStage,
        { op: 'insert', clip: clip as never, at: written.at, ...(written.track != null ? { track: written.track } : {}) },
        ...roomFor([{ track: written.track, atSec: written.at, durMs }], target.edit),
      ], 'history.stepDrop'));
    }
    /*
     * The placement plan decides the landing and the room it makes (lib/media-place, M2-2): the release, the band
     * drawn while dragging and this write all come from the same plan. Saved things and runs above keep their own path.
     */
    const lane = target.lane ? timelineTracks.find((track) => track.lane === target.lane) : undefined;
    const placed = placeMedia(editModel(), {
      file,
      range: null,
      target: lane?.docIndex ?? null,
      at: atMs,
      ...(target.insertTrackAt != null ? { openAt: target.insertTrackAt } : {}),
      mode: target.edit ?? 'place',
      ...detachSpecOf(file.path),
      ...switchesOf(readTimelinePrefs()),
      stage: canvas,
      autoCrossfade: readTimelinePrefs().autoCrossfade,
    });
    if ('error' in placed) return placed.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip');
    const pending = pendingDropOf(file, target, placed.startMs);
    if (pending) setPendingDrops((all) => [...all, pending]);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    try {
      const failed = await edit([...fitStage, ...placed.ops], 'history.stepDrop');
      if (!failed) {
        pickNewClip(before);
        /* a sound dropped where the sound tracks are all taken opens one below the fold: show where it went.
           The command is re-registered after the write lands (and a big film lays out slowly), so retry for a while. */
        if (placed.track != null && typeof placed.track === 'object') {
          const at = placed.track.insert;
          const until = performance.now() + 4000;
          const show = () => {
            if (timelineCommands.current?.revealLane(at)) return;
            if (performance.now() < until) requestAnimationFrame(show);
          };
          requestAnimationFrame(show);
        }
      }
      return failed;
    } finally {
      if (pending) setPendingDrops((all) => all.filter((d) => d.id !== pending.id));
    }
  }, [timelineTracks, edit, t, projectId, editModel, language, pickNewClip, insertTemplate, noPictureOnFilm]);
  const dropAssetRef = React.useRef(dropAsset);
  dropAssetRef.current = dropAsset;
  /** One brush stroke: a run of full-source clips, written as one edit and one undo step. */
  const brushPlace = React.useCallback(async (file: ResourceDragItem, hit: AssetLaneHit, atMs: number, count: number): Promise<string | null> => {
    if (structureLocked) return lockNote();
    const items = Array.from({ length: Math.max(1, Math.min(256, Math.round(count))) }, () => file);
    const plan = assetRunInsert(items, tracksRef.current, hit, atMs, undefined, stageRef.current);
    if ('error' in plan) return plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip');
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const why = await edit(plan.inserts.map((i): Op => ({
      op: 'insert', clip: i.element as never, at: i.at, ...(i.track != null ? { track: i.track } : {}),
    })), 'history.stepDrop');
    if (!why) pickNewClip(before);
    return why;
  }, [structureLocked, lockNote, edit, t, pickNewClip]);
  /**
   * A media file put on the timeline without a drag (lib/media-place): the media pane's "+" and Enter and the library's
   * (at the playhead, which stays where it is), the source viewer's `,` and `.` (insert or overwrite the part marked, at
   * the playhead; the playhead then goes to its end: `follow`); a cut of the canvas, at the end of the film.
   */
  const addMedia = React.useCallback(async (file: WorkspaceResource, how: { mode?: EditMode; range?: SourceRange | null; atPlayhead?: boolean; follow?: boolean; atMs?: number; track?: number; sourceClipId?: string; origin?: AudioOrigin } = {}) => {
    const target = how.track ?? timelineCommands.current?.target() ?? null;
    const at = how.atMs != null ? snapToFrame(how.atMs) : how.atPlayhead || target != null ? snapToFrame(timeRef.current) : 'end';
    const sourceTrack = how.sourceClipId ? tracksRef.current.find((row) => row.blocks.some((block) => block.kind === 'video' && block.clipId === how.sourceClipId))?.docIndex : undefined;
    /* 空项目里放进第一个画面：画布随它的比例（同拖入素材），片段按新画布摆好 */
    const stage = stageRef.current;
    const follows = firstPictureCanvas(stage, noPictureOnFilm(),
      file.kind === 'video' || file.kind === 'image' ? file : null);
    const plan = placeMedia(editModel(), { file, range: how.range ?? null, target, at, ...(sourceTrack != null ? { fromTrack: sourceTrack } : {}), ...detachSpecOf(file.path), ...(how.mode ? { mode: how.mode } : {}), ...switchesOf(readTimelinePrefs()), stage: follows ?? stage, autoCrossfade: readTimelinePrefs().autoCrossfade });
    if ('error' in plan) { toast.show(plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip')); return false; }
    const fitStage: Op[] = follows ? [{ op: 'stage', w: follows.w, h: follows.h }] : [];
    /* 生成音频落轨时把来源写进片段的 data-audio，双击才能回到原工作台并预填（与旧 placeGenerated 同一套属性） */
    const metaId = `audio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const placed = how.origin ? withAudioMetaOps(plan.ops, audioMetaFor(metaId, how.origin)) : plan.ops;
    const failed = await edit([...fitStage, ...placed], 'history.stepDrop');
    if (failed) { toast.show(failed); return false; }
    if (how.follow) {
      const end = plan.startMs + plan.durMs;
      pause();
      if (end <= player.current.duration * 1000 + 1) seek(end);
      else seekWhenLonger.current = end;
    }
    return true;
  }, [editModel, edit, pause, seek, t, toast, noPictureOnFilm]);
  /**
   * 「AI 音效」做好的那一条放到时间轴上（V3.6 D2）：以这一段的起点对齐，音效自己的长度就是它的
   * 长度（不变速、不循环填满、不截断），落在一根空闲且没锁的音轨上，放不下才开新轨——原声不动、
   * 原剪辑不挤。这一步是一步撤销（history.stepDrop）。
   */
  const placeVideoSfx = React.useCallback(async (path: string, durationMs: number, atMs: number, fromTrack?: number): Promise<boolean> => {
    const file = {
      path, name: path.split('/').pop() ?? path, dir: '', size: 0,
      kind: 'audio' as const, mtimeMs: 0, durationMs,
    };
    const plan = placeMedia(editModel(), {
      file, range: null,
      target: null,
      at: snapToFrame(atMs),
      mode: 'place',
      magnet: false,
      linkage: false,
      ...(fromTrack != null ? { fromTrack } : {}),
      stage: stageRef.current,
      autoCrossfade: false,
    });
    if ('error' in plan) { toast.show(plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip')); return false; }
    const failed = await edit(plan.ops, 'history.stepDrop');
    if (failed) { toast.show(failed); return false; }
    return true;
  }, [editModel, edit, t, toast]);

  /**
   * 「多人脚本」整批铺轨：所有已生成的句子 + 字幕轨塞进同一次 `edit`（一次撤销回整批）。
   * 音频片段统一落到一根未锁音轨（没有就在末尾新开一根），索引只用数字或 `{ insert: n }`，
   * 字幕 op 放在最后，避免中途插入字幕轨把后面数字轨道索引顶偏。
   */
  const placeDubScript = React.useCallback(async (input: DubScriptPlaceInput): Promise<string | null> => {
    if (structureLocked) return lockNote();
    const plan = buildDubScriptPlaceOps(editModel(), input);
    if (!plan.ok) {
      const why = plan.code === 'all-tracks-locked' ? t('timeline.trackLocked') : t('dubScript.validationNoRows');
      toast.show(why);
      return why;
    }
    const failed = await edit(plan.ops, 'dubScript.stepPlace');
    if (failed) { toast.show(failed); return failed; }
    return null;
  }, [structureLocked, lockNote, editModel, edit, t, toast]);

  /** 时间轴工具条上的「AI 音效」：范围是时间轴算好的，这里把面板打开。 */
  const openVideoSfx = React.useCallback((facts: VideoSfxFacts & { anchor: VideoSfxAnchor }) => {
    useVideoSfxPanel.getState().openPanel({ anchor: facts.anchor, projectId, range: facts.range });
  }, [projectId]);

  /** 同步试听沿用时间轴区间播放与主时钟。 */
  const previewVideoSfxAt = React.useCallback((startMs: number, endMs: number) => {
    if (previewTargetRef.current) clearPreviewOverlay.current();
    playRange({ startMs, endMs });
  }, [playRange]);
  const auditionClock = React.useCallback(() => ({
    time: player.current.time(), playing: player.current.playing, rate: player.current.rate,
  }), []);

  /* a cut on the canvas: its files at the timeline's end, one after the other, then the edit shown */
  const sendFromCanvas = React.useCallback(async (list: WorkspaceResource[]) => {
    for (const file of list) if (!(await addMedia(file))) return;
    toast.show(t('canvas.cut.sent').replace('{n}', String(list.length)));
    setCanvasOpen(false);
  }, [addMedia, t, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a file on the canvas put on the timeline: at its end, as the Assets' "+" does when nothing is picked */
  const addFromCanvas = React.useCallback(async (file: WorkspaceResource) => {
    if (await addMedia(file)) toast.show(t('canvas.added'));
  }, [addMedia, t, toast]);
  /*
   * 检查器「生成」渲好的一条程序化影片（Bloodshot）：按播放头落到时间轴，和素材面板拖进来同一条通道。
   * 服务端已把它写进工程 `assets/blood/`，这里只补上素材对象要的几个字段（时长由落轨时按文件探测）。
   */
  /* 渲好的一条落轨后要把它选中：src 先记在这里，等轨道刷新真的带出这条片段再选（片段 id 是 film 加载后
     才有的，落轨那一拍读不到）。检查器同一处就变成「这条片段」，参数调回来、按钮变「按这些参数重渲」。 */
  const bloodSelectSrc = React.useRef<string | null>(null);
  const selectBloodMade = React.useCallback(() => {
    const want = bloodSelectSrc.current;
    if (!want) return;
    const block = blocksRef.current.find((one) => one.src === want);
    if (!block) return;
    bloodSelectSrc.current = null;
    setSelectedKeys([block.clipId ?? block.id]);
    /* 并且把检查器切到「生成」那一类：刚渲完的人下一步就是调参重渲（达芬奇/PR 选中生成器片段也是直接给参数页） */
    window.setTimeout(() => requestInspectorSection('generator'), 80);
  }, []);
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  React.useEffect(selectBloodMade, [timelineTracks]);
  /*
   * 检查器「生成」渲好的一条程序化影片（Bloodshot），两条落法（2026-12-29 定）：
   *
   *   A · 检查器正对着一条生成器片段（`replace`）：**把这一条的成片换掉** —— clip-replace 的替换只动 `src`
   *       和 `time`，id、位置、淡化、效果、关键帧全留着，片段还是那一条，时间轴上不多东西、也不会同轨重叠
   *       触发自动交叉淡化（实测就是那次「两个素材叠在一起出现交叉」）。旧 mp4 交给服务端 discard 清掉。
   *       一个片子带声音时，Studio 会为它分出一条 `data-link` 到同一条的音频片段：**同一个文件的片段要一起换**，
   *       不然画换了声音还是上一版（实测：只换视频那条，A1 仍指旧 mp4，旧文件也因此删不掉）。
   *   B · 没有可替换的（第一次渲、或手上选中的是别的素材）：作为新素材落到播放头 —— 但先挪到那一刻已经
   *       占着的视频片段之外（lib/blood-drop），同样是免得重叠。
   */
  const addBloodMade = React.useCallback(async (path: string, replace?: string | null) => {
    if (replace) {
      /* 按文件比，不按整串 src 比：裁剪过的片段 src 尾上带 `#t=…`，整串比会漏 */
      const target = replace.split('#')[0];
      const group = blocksRef.current.filter((one) => one.clipId && one.src && one.src.split('#')[0] === target);
      const edits: PropEdit[] = [];
      for (const one of group) {
        const clip = filmClipOf(one.clipId as string);
        if (!clip) continue;
        const durMs = Math.round(one.endMs - one.startMs);
        const plan = replaceClip(clip, durMs, { path, kind: 'video' });
        if ('error' in plan) continue;
        /* 音频片段本来取的就是这个文件的音轨：只换 src 与区间，别给它补 `sound`（那是给静音视频用的） */
        const sound = familyOfClip(clip) === 'sound';
        for (const edit of plan.edits) {
          if (sound && edit.prop === 'sound') continue;
          edits.push({ clip: clip.id, prop: edit.prop, value: edit.value });
        }
      }
      if (edits.length) {
        const failed = await edit([{ op: 'props', edits }], 'history.stepBloodReplace');
        if (!failed) {
          /* 旧的那份：参数记录删掉，工程里没有别的片段还引用它时连文件一起删（服务端看 film.html 决定） */
          void api.bloodshotDiscard(projectId, replace.split('#')[0]).catch(() => undefined);
          toast.show(t('inspector.generator.replaced'));
          bloodSelectSrc.current = path;
          selectBloodMade();
          window.setTimeout(selectBloodMade, 400);
          return;
        }
      }
    }
    const file = { path, name: path.split('/').pop() ?? path, dir: 'assets/blood', size: 0, kind: 'video' as const, mtimeMs: 0 };
    const wanted = snapToFrame(timeRef.current);
    const spans = blocksRef.current
      .filter((one) => (one.kind === 'video' || one.kind === 'mg') && !one.noLength)
      .map((one) => ({ startMs: Math.round(one.startMs), endMs: Math.round(one.endMs) }));
    const at = clearOfClips(spans, wanted);
    if (!(await addMedia(file, at === wanted ? { atPlayhead: true } : { atMs: at }))) return;
    toast.show(t('inspector.generator.done'));
    bloodSelectSrc.current = path;
    selectBloodMade();
    window.setTimeout(selectBloodMade, 400);
  }, [addMedia, edit, filmClipOf, projectId, selectBloodMade, t, toast]);
  /* 检查器「生成」：选中一条片段时，把它的 src 交给面板，好把渲它时的模板与参数调回来 */
  const bloodPicked = React.useMemo(() => selectedClips.find((one) => one.kind === 'video' && one.src)?.src ?? null, [selectedClips]);
  /*
   * A thing of Saved put on the timeline without a drag (its "+", Enter, the source viewer's `,` and `.`): brought into
   * the project first, then as a file of the project goes (`how`), or a clip as it was saved, at the playhead on the
   * targeted track; a group on new tracks at the top, from the playhead.
   */
  const placeSaved = React.useCallback(async (file: WorkspaceResource, how: { mode?: EditMode; range?: SourceRange | null; atPlayhead?: boolean; follow?: boolean; track?: number } = {}) => {
    let taken: Awaited<ReturnType<typeof api.takeSaved>>;
    try { taken = await api.takeSaved(projectId, file.path); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
    if ('path' in taken) {
      const { bundle: _bundle, ...rest } = file;
      await addMedia({ ...rest, path: taken.path }, how);
      return;
    }
    /* a group: on new tracks at the top, from the playhead */
    if ('clips' in taken) {
      const failed = await edit(groupInsertOps(taken.clips, snapToFrame(timeRef.current) / 1000, 0, editModel(), taken.keyframes), 'history.stepDrop');
      if (failed) toast.show(failed);
      return;
    }
    const target = how.track ?? timelineCommands.current?.target() ?? null;
    const plan = placeMedia(editModel(), { file, range: null, target, at: snapToFrame(timeRef.current), ...switchesOf(readTimelinePrefs()), stage: stageRef.current, autoCrossfade: readTimelinePrefs().autoCrossfade });
    if ('error' in plan) { toast.show(plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip')); return; }
    const clip = taken.clip;
    const failed = await edit([...keyframesOps(taken.keyframes), ...plan.ops.map((op) => (op.op === 'insert' ? { ...op, clip: clip as never } : op))], 'history.stepDrop');
    if (failed) toast.show(failed);
  }, [projectId, editModel, edit, addMedia, t, toast]);
  /* `,` / `.` from the source monitor: the patched track when the person patched one, else the placement's own rule.
     A patch naming a locked track is refused here, before any write (plan M2-1: never another track's). */
  const placeFromSource = React.useCallback((mode: EditMode, range: SourceRange | null, asked?: SourcePatch) => {
    if (!pickedMedia) return;
    const role = patchRoleOf(pickedMedia.kind);
    const tracks = role === 'audio' ? sourcePatchTracks.audio : sourcePatchTracks.video;
    const target = patchTargetOf(tracks, (asked ?? sourcePatch)[role]);
    if ('error' in target) {
      toast.show(t(target.error === 'locked' ? 'timeline.trackLocked' : 'timeline.dropNotClip'));
      return;
    }
    const how = { mode, range, atPlayhead: true, follow: true, ...(target.track != null ? { track: target.track } : {}) };
    if (pickedSaved) void placeSaved(pickedMedia, how);
    else void addMedia(pickedMedia, how);
  }, [addMedia, placeSaved, pickedMedia, pickedSaved, sourcePatch, sourcePatchTracks, t, toast]);
  /*
   * OpenFilm's library in the assets drawer (components/library/LibraryDrawer, lib/library). A click tries a thing in
   * the viewer, nothing written (components/library/LibraryTrial; a look through the stage's look preview, on the clip
   * it would go on). Enter or "+" puts it in: a page or a sound taken into the project and put at the
   * playhead (a sound as a file of the project goes, a page on a new track at the top, a transition's middle on the
   * cut), a look written into the clips' style, a fade made on a cut as the timeline's menu makes one; what was put
   * in is then picked on the timeline, so the inspector shows what can be changed in it. A drag onto the timeline
   * goes through dropAsset, or for a look or a fade through applyDrop.
   */
  const [libraryTrial, setLibraryTrial] = React.useState<LibraryItem | null>(null);
  const [templateStatus, setTemplateStatus] = React.useState<Partial<Record<string, 'failed'>>>({});
  const { show: showToast } = toast;
  const onLibraryDownloadFailed = React.useCallback(() => showToast(t('assetDrawer.networkRetry')), [showToast, t]);
  const onTemplateState = React.useCallback((id: string, state: TemplatePreviewState) => {
    setTemplateStatus((current) => {
      if (state === null) {
        if (!(id in current)) return current;
        const copy = { ...current }; delete copy[id]; return copy;
      }
      return current[id] === state ? current : { ...current, [id]: state };
    });
  }, []);
  const beginLibraryPreview = React.useCallback(() => { pause(); if (pickedMedia) pickMedia(null); }, [pause, pickMedia, pickedMedia]);
  /* tried again, it starts again */
  const [libraryTrialRound, setLibraryTrialRound] = React.useState(0);
  /* playing, the film is what is watched: the try goes */
  React.useEffect(() => { if (playing || canvasOpen) dismissLibraryPreview.current(); }, [playing, canvasOpen]);
  /* the film is what is watched: a source preview or an audition on top of it goes when the film plays */
  React.useEffect(() => { if (playing) clearPreviewOverlay.current(); }, [playing]);
  const library = React.useMemo(() => {
    const picked = () => selectedClips.flatMap((b) => (b.clipId ? [b.clipId] : []));
    const target = () => timelineCommands.current?.target() ?? null;
    /* the cut a transition goes on: the picked clip's, else the one nearest the playhead; and the track it is on */
    const cutHere = () => {
      const model = editModel();
      const cut = cutForClick(model, 'dissolve', picked(), timeRef.current, target());
      const clips = model.flatMap((tr) => tr.clips.map((c) => ({ ...c, track: tr.index })));
      const after = clips.find((c) => c.id === cut?.b);
      const before = clips.find((c) => c.id === cut?.a);
      const edge = after ?? before;
      return cut && edge ? { cut, atMs: after ? after.startMs : before!.endMs, track: edge.track } : null;
    };
    /* the clips a look goes on: the picked pictures, else the main track's clip under the playhead */
    const lookTargets = (): { loc: string; style: string | undefined }[] => {
      const pics = selectedClips.flatMap((b) => {
        const clip = b.clipId && b.loc ? filmClipOf(b.clipId) : null;
        return clip && !clip.sound && filmSrcKind(clip.src) !== 'sound' ? [{ loc: b.loc!, style: clip.style }] : [];
      });
      if (pics.length) return pics;
      const model = editModel();
      const main = mainTrackOf(model);
      const ms = timeRef.current;
      const under = model.find((tr) => tr.index === main)?.clips.find((c) => ms >= c.startMs && ms < c.endMs);
      const block = under ? blocksRef.current.find((b) => b.clipId === under.id) : undefined;
      const clip = under ? filmClipOf(under.id) : null;
      return block?.loc && clip ? [{ loc: block.loc, style: clip.style }] : [];
    };
    /* what was just put in, picked on the timeline once it is drawn there */
    const pickAdded = pickNewClip;
    const clipIds = () => new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const look = (item: LibraryItem, on: { loc: string; style: string | undefined }[]) => {
      if (!on.length) { toast.show(t('assetDrawer.pickClips')); return; }
      void editBlocks(on.map((c) => ({ loc: c.loc, prop: 'style', value: withLook(c.style, item.filter ?? null) }))).then((err) => {
        if (err) toast.showError(err);
        else toast.show(t('assetDrawer.looked').replace('{name}', nameOf(item.name, language)).replace('{n}', String(on.length)));
      });
    };
    /* a motion preset (src/clip-motion.mjs withPreset): on the picked clips, in its slots; a camera move on the cut
       nearest, the clip before it going out and the one after it coming in. Its keyframes go in the film's style */
    const motion = (item: LibraryItem, on?: { a: string | null; b: string | null }) => {
      const presets = item.motion ?? {};
      /* two shots moving at once: the next one overlapping the last, as a transition of the timeline's */
      if (item.place === 'cut' && item.lap && presets.in) {
        const cut = on ?? cutHere()?.cut ?? null;
        if (!cut?.a || !cut.b) { toast.show(t('assetDrawer.noCut')); return; }
        void askTransition({ kind: 'add', type: 'move', cut, move: { in: presets.in, ...(presets.out ? { out: presets.out } : {}) } }).then((err) => {
          if (err) toast.show(err);
          else toast.show(t('assetDrawer.added').replace('{name}', nameOf(item.name, language)));
        });
        return;
      }
      const keyframes = Object.fromEntries(Object.values(presets).map((p) => [p!.name, p!.body]));
      const styled: { clip: string; prop: string; value: string | null }[] = [];
      if (item.place === 'cut') {
        const cut = on ?? cutHere()?.cut ?? null;
        if (!cut) { toast.show(t('assetDrawer.noCut')); return; }
        for (const [id, slot] of [[cut.a, 'out'], [cut.b, 'in']] as const) {
          const clip = id ? filmClipOf(id) : null;
          if (clip && presets[slot]) styled.push({ clip: clip.id, prop: 'style', value: withPreset(clip.style, slot, presets[slot]!) || null });
        }
      } else {
        for (const c of lookTargets()) {
          const id = clipIdAt(filmRef.current, c.loc);
          if (!id) continue;
          let style = c.style;
          for (const slot of ['in', 'out', 'loop'] as const) if (presets[slot]) style = withPreset(style, slot, presets[slot]!);
          styled.push({ clip: id, prop: 'style', value: style || null });
        }
      }
      if (!styled.length) { toast.show(t('assetDrawer.pickClips')); return; }
      void edit([{ op: 'keyframes', set: keyframes }, { op: 'props', edits: styled as never }], 'history.stepDrop').then((err) => {
        if (err) toast.showError(err);
        else toast.show(t('assetDrawer.added').replace('{name}', nameOf(item.name, language)));
      });
    };
    const fade = (item: LibraryItem, cut: { a: string | null; b: string | null } | null) => {
      if (!cut || !item.fade) { toast.show(t('assetDrawer.noCut')); return; }
      void askTransition({ kind: 'add', type: item.fade, cut }).then((err) => { if (err) toast.show(err); });
    };
    /* the text component's clips picked, which a text style or motion goes on */
    const textTargets = () => selectedClips.flatMap((b) => {
      const clip = b.clipId && b.loc ? filmClipOf(b.clipId) : null;
      return clip && b.loc && isTextClip(clip.src) ? [{ loc: b.loc, overrides: clip.overrides }] : [];
    });
    /* a text style (or a look of one's own): a new line of words in it at the playhead, as its "+" says, whatever is
       picked (a look goes on picked words from the Text inspector's word art) */
    const textLine = (item: LibraryItem) => {
      const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
      if (text) void place(text, item.vars ?? {}, nameOf(item.name, language), item.w ? item : text);
    };
    /* a text motion: on the words picked; none picked, a new line of words with it at the playhead */
    const textLook = (item: LibraryItem) => {
      const vars = item.vars ?? {};
      const on = textTargets();
      if (!on.length) {
        const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
        /* its box the basic line's own (a title's taller), else the text's */
        if (text) void place(text, vars, nameOf(item.name, language), item.w ? item : text);
        return;
      }
      /* as the Text inspector puts them on: a look in place of the last one, a motion in its slot; one line of words
         refitted to its new look (editClips), several each as they are */
      const slot = item.kind === 'textmotion' && (item.group === 'in' || item.group === 'loop' || item.group === 'out') ? item.group : null;
      const next = (own: unknown[] | undefined) => (slot ? withMotion(own, slot, vars) : withRootVars(own, vars));
      const edits = on.map((c) => ({ loc: c.loc, prop: 'overrides' as const, value: next(c.overrides as unknown[] | undefined) as never }));
      void (on.length === 1 ? editClips(edits as never) : editBlocks(edits as never)).then((err) => {
        if (err) { toast.showError(err); return; }
        toast.show(t('assetDrawer.looked').replace('{name}', nameOf(item.name, language)).replace('{n}', String(on.length)));
        /* a motion put on: played, so it is seen */
        const id = on.length === 1 ? clipIdAt(filmRef.current, on[0]!.loc) : null;
        if (slot && id) playTextMotion(id, slot);
      });
    };
    /** `vars`: the page's CSS variables set on the clip put in (a text style or motion on new words), named `as`, its box
        `shape`'s (libraryBox). */
    const place = async (item: LibraryItem, vars?: Record<string, string>, as?: string, shape: LibraryItem = item) => {
      const name = as ?? nameOf(item.name, language);
      const drag = libraryDragItem(item, name);
      if (!drag) return;
      let at = snapToFrame(timeRef.current) / 1000;
      let track: number | { insert: number } = { insert: 0 };
      if (item.place === 'cut') {
        const here = cutHere();
        if (!here) { toast.show(t('assetDrawer.noCut')); return; }
        at = Math.max(0, Math.round(here.atMs - (item.durationMs ?? 0) / 2) / 1000);
        track = cutTrack(timelineTracks, here.track, at, item.durationMs ?? 0);
      }
      let taken: Awaited<ReturnType<typeof api.takeSaved>>;
      try { taken = await api.takeSaved(projectId, `${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
      const before = clipIds();
      if ('path' in taken) {
        if (await addMedia({ path: taken.path, name, dir: '', size: 0, kind: 'audio', mtimeMs: 0, ...(drag.durationMs ? { durationMs: drag.durationMs } : {}) }, { atPlayhead: true })) {
          toast.show(t('assetDrawer.added').replace('{name}', name));
          pickAdded(before);
        }
        return;
      }
      /* a template: its tracks new ones at the top, from the playhead, laid out for this picture */
      if ('clips' in taken) {
        const failed = await edit(groupInsertOps(await templateClips(`${BUILT_IN}/${item.id}`, taken.clips), at, groupInsertAt(track), editModel(), taken.keyframes), 'history.stepDrop');
        if (failed) { toast.show(failed); return; }
        toast.show(t('assetDrawer.added').replace('{name}', name));
        pickAdded(before);
        return;
      }
      if (!('clip' in taken)) return;
      /* in a box of its own, the page drawn at the box's size (not the picture's, shrunk into it); a line of words in a
         box that hugs them (lib/text-box) */
      const stageNow = stageRef.current ?? { w: 1920, h: 1080 };
      const shaped = libraryBox(shape, stageNow);
      /* a line of words says the default words, in a box that hugs them */
      const words = item.id === TEXT_COMPONENT ? defaultTextWords() : undefined;
      const box = shaped && words != null ? await hugText(pageUrl(item), shaped, stageNow.w, vars, words) : shaped;
      const own = (taken.clip as { overrides?: unknown[] }).overrides;
      const overrides = words != null ? withWords(vars ? withRootVars(own, vars) : own, words) : vars ? withRootVars(own, vars) : undefined;
      const chart = chartAttrsFromSpecJson(drag.chartSpec);
      const clip = { ...taken.clip, ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}), ...(chart ? { attrs: chart } : {}) };
      const failed = await edit([{ op: 'insert', clip: clip as never, at, track }], 'history.stepDrop');
      if (failed) { toast.show(failed); return; }
      toast.show(t('assetDrawer.added').replace('{name}', name));
      pickAdded(before);
    };
    /* a filter on a track of its own over the film, from the playhead, its own length: a see-through page whose
       backdrop-filter grades every layer under it (lib/library isFilterLayer); dropped on a clip, that clip alone */
    const filterLayer = async (item: LibraryItem) => {
      if (!item.filter) return;
      const name = nameOf(item.name, language);
      let taken: Awaited<ReturnType<typeof api.takeSaved>>;
      try { taken = await api.takeSaved(projectId, `${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
      if (!('clip' in taken)) return;
      const before = clipIds();
      const at = snapToFrame(timeRef.current) / 1000;
      const clip = { ...taken.clip, style: `backdrop-filter: ${item.filter}` };
      const failed = await edit([{ op: 'insert', clip: clip as never, at, track: { insert: 0 } }], 'history.stepDrop');
      if (failed) { toast.show(failed); return; }
      toast.show(t('assetDrawer.added').replace('{name}', name));
      pickAdded(before);
    };
    const actions: LibraryActions = {
      add: (item) => {
        if (item.kind === 'look') void filterLayer(item);
        else if (item.kind === 'fade') fade(item, cutHere()?.cut ?? null);
        else if (item.kind === 'motion') motion(item);
        else if (item.kind === 'group') void insertTemplate(item, snapToFrame(timeRef.current) / 1000, { insert: 0 });
        else if (item.kind === 'textstyle') textLine(item);
        else if (item.kind === 'textmotion') textLook(item);
        else void place(item);
      },
      tryOut: (item) => { setLibraryTrial(item); if (item) setLibraryTrialRound((r) => r + 1); },
      /* a file the project already has (a piece the audio workbench made, a picture MOSS-Image made), put where the
         media pane's "+" puts one */
      addFile: (file) => {
        const kind = file.kind ?? (/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name) ? 'image' : 'audio');
        return addMedia({ path: file.path, name: file.name, dir: '', size: 0, kind, mtimeMs: 0, ...(file.durationMs ? { durationMs: file.durationMs } : {}) }, {
          atPlayhead: true,
          ...(file.placement?.atMs != null ? { atMs: file.placement.atMs } : {}),
          ...(file.placement?.track != null ? { track: file.placement.track } : {}),
          ...(file.placement?.sourceClipId ? { sourceClipId: file.placement.sourceClipId } : {}),
          ...(file.origin ? { origin: file.origin } : {}),
        });
      },
    };
    /* a look or a fade dropped on the timeline (Timeline onApplyDrop): on that clip, on that cut */
    const applyDrop = async (file: ResourceDragItem, at: { blockId: string } | { cut: { a: string | null; b: string | null } }): Promise<string | null> => {
      const item = builtInItem(file.saved);
      if (!item) return null;
      dismissLibraryPreview.current();
      if ('cut' in at) { if (item.kind === 'motion') motion(item, at.cut); else fade(item, at.cut); return null; }
      const block = blocksRef.current.find((b) => b.id === at.blockId);
      const clip = block?.clipId ? filmClipOf(block.clipId) : null;
      look(item, block?.loc && clip ? [{ loc: block.loc, style: clip.style }] : []);
      return null;
    };
    return { actions, applyDrop, lookTargets };
  }, [language, selectedClips, editModel, projectId, addMedia, timelineTracks, edit, filmClipOf, editBlocks, editClips, playTextMotion, askTransition, t, toast, insertTemplate]);
  /* clips (and files) kept to use again in any project (lib/saved, studio/server/saved.mjs): the timeline's, the
     picture's and the media pane's "Add to Saved" */
  const saveThings = React.useCallback(async (what: Parameters<typeof api.save>[1], n: number) => {
    if (!n) return;
    try {
      await api.save(projectId, what);
      refreshSaved();
      toast.show(n === 1 ? t('saved.added') : t('saved.addedMany').replace('{n}', String(n)));
    } catch (e) {
      toast.showError(t('saved.failed').replace('{error}', e instanceof Error ? e.message : String(e)));
    }
  }, [projectId, t, toast]);
  const saveBlocks = React.useCallback((blocks: readonly TimelineBlock[], together = false) => {
    const kept = blocks.filter((b) => b.clipId);
    /* several as one: laid out as they are, from the first one's start to the last one's end */
    if (together && kept.length > 1) {
      const startMs = Math.min(...kept.map((b) => b.startMs));
      const endMs = Math.max(...kept.map((b) => b.endMs));
      /* named and pictured by the top one that draws a picture */
      const trackOf = (b: TimelineBlock) => parseFilmDocLoc(b.loc ?? '')?.track ?? 0;
      const byTrack = [...kept].sort((a, b) => trackOf(a) - trackOf(b) || a.startMs - b.startMs);
      const top = byTrack.find((b) => b.kind === 'mg' || b.kind === 'video') ?? byTrack[0]!;
      const w = top.box?.w ?? top.size?.w;
      const h = top.box?.h ?? top.size?.h;
      const name = `${top.title}${kept.length > 1 ? ` +${kept.length - 1}` : ''}`;
      void saveThings({ groups: [{ ids: kept.map((b) => b.clipId!), name, durationMs: endMs - startMs, ...(w ? { w } : {}), ...(h ? { h } : {}) }] }, 1);
      return;
    }
    const clips = kept.map((b) => {
      const w = b.box?.w ?? b.size?.w;
      const h = b.box?.h ?? b.size?.h;
      return { id: b.clipId!, name: b.title, durationMs: Math.max(0, b.endMs - b.startMs), ...(w ? { w } : {}), ...(h ? { h } : {}) };
    });
    void saveThings({ clips }, clips.length);
  }, [saveThings]);
  const saveFiles = React.useCallback((files: WorkspaceResource[]) => {
    const list = files.map((f) => ({ path: f.path, name: f.name, ...(f.durationMs ? { durationMs: f.durationMs } : {}), ...(f.w ? { w: f.w } : {}), ...(f.h ? { h: f.h } : {}) }));
    void saveThings({ files: list }, list.length);
  }, [saveThings]);
  /* one clip, or several as one (each one alone, too) */
  const saveEntry = (blocks: readonly TimelineBlock[]): ContextMenuEntry[] => {
    const n = blocks.filter((b) => b.clipId).length;
    if (!n) return [];
    if (n === 1) return [{ id: 'save', label: t('saved.add'), icon: <BookmarkPlus size={14} />, onSelect: () => saveBlocks(blocks) }];
    return [
      { id: 'save', label: t('saved.addTogether').replace('{n}', String(n)), icon: <BookmarkPlus size={14} />, onSelect: () => saveBlocks(blocks, true) },
      { id: 'save-each', label: t('saved.addEach'), icon: <BookmarkPlus size={14} />, onSelect: () => saveBlocks(blocks) },
    ];
  };
  /* caption tracks' edits are steps of the editor's history; a file written, the picture reads it again */
  React.useEffect(() => { configureCaptionTracks({ record: film.record, written: () => preview.current?.captions?.() }); }, [film.record]);
  /**
   * What is said in the film made a caption track (studio/server/caption-tracks.mjs), on top: one undo step. False when
   * it was not (said why).
   */
  /* the caption tracks the library's captions act on (components/library/CaptionsPane): the captions of speech are made
     again on the top one made of what is said (SPEECH_NOTE), a caption typed in goes on the top one */
  const captionRows = timelineTracks.filter((tr) => tr.captions && tr.docIndex != null);
  const speechRow = captionRows.find((tr) => { const vtt = cuesOf(tr.captions!.src); return vtt ? madeOfSpeech(vtt) : false; }) ?? null;
  const captionRow = captionRows[0] ?? null;
  const speechSrc = speechRow?.captions?.src ?? null;
  /** Captions of what `clips` say (null: all that speak): again on the speech's track, else on a new one; its file, or null. */
  const captionsFromSpeech = React.useCallback(async (clips: readonly string[] | null): Promise<string | null> => {
    /* captions there already: what is said now, in their place, their look kept (a cue's own look goes with it) */
    if (speechSrc) {
      const got = await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/speech${clips ? `?clips=${encodeURIComponent(clips.join(','))}` : ''}`).then((r) => (r.ok ? r.json() : null), () => null) as { text?: string } | null;
      const was = captionTrackNow(projectId, speechSrc);
      if (typeof got?.text !== 'string' || !was) { toast.show(t('timeline.editFail')); return null; }
      const said = withIds(readVtt(got.text));
      if (!said.cues.length) { toast.show(t('timeline.captionsNone')); return null; }
      /* its note says what its cues are now, so it follows the cuts again from here */
      let next = { ...was, notes: said.notes, cues: said.cues.map((c) => ({ ...c, settings: was.cues[0]?.settings ?? c.settings })) };
      for (const c of was.cues) next = setCueRule(next, `::cue(#${c.id})`, null);
      const why = await writeCaptionTrack(projectId, speechSrc, next, 'captionTrack.stepRemake');
      if (why) { toast.show(why); return null; }
      return speechSrc;
    }
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/from-subtitles`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: t('captionTrack.fileName'), ...(clips ? { clips } : {}) }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; text?: string; error?: string } | undefined;
    if (!res?.ok || !body?.src) { toast.show(body?.error ?? t('timeline.editFail')); return null; }
    if (!body.text?.includes('-->')) { toast.show(t('timeline.captionsNone')); return null; }
    const why = await editOps([{ op: 'captions', at: 0, captions: { src: body.src, kind: 'captions', label: t('captionTrack.name') } }], 'captionTrack.stepAuto');
    if (why) { toast.show(why); return null; }
    return body.src;
  }, [projectId, speechSrc, editOps, toast, t]);
  /**
   * A caption track's translation (components/CaptionInspector) put in the film just above it, its lines a little
   * higher so the two languages read one over the other: one undo step. Null, or why not.
   */
  const addTranslation = React.useCallback(async (from: string | null, src: string, language: string): Promise<string | null> => {
    const at = Math.max(0, from ? film.film?.tracks.findIndex((tr) => tr.captions?.src === from) ?? 0 : 0);
    /* alone (no track of the words said under it): where its captions were made to sit */
    const got = from ? await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/file?src=${encodeURIComponent(src)}`).then((r) => r.json(), () => null) as { text?: string } | null : null;
    if (typeof got?.text === 'string') {
      const above = writeVtt(placeCues(withIds(readVtt(got.text)), null, 0, -TRANSLATION_LIFT_PCT));
      await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/file`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text: above }) }).catch(() => null);
    }
    const name = FILM_SUBTITLE_LANGUAGES.find((l) => l.code === language)?.native ?? language;
    return editOps([{ op: 'captions', at, captions: { src, kind: 'subtitles', srclang: language, label: `${t('captionTrack.name')} · ${name}` } }], 'captionTrack.stepTranslate');
  }, [projectId, film.film, editOps, t]);
  /** A caption put in on a caption track at a time (a caption row's menu): picked, its words to type in the inspector. */
  const addCaption = React.useCallback(async (src: string, atMs: number): Promise<string | null> => {
    const vtt = captionTrackNow(projectId, src);
    if (!vtt) return t('timeline.editFail');
    if (atMs >= totalMs - 100) return t('captionTrack.pastEnd');
    const made = addCue(vtt, snapToFrame(atMs) / 1000, t('subtitleRow.newText'), totalMs / 1000);
    if (!made) return t('subtitleRow.noRoom');
    const why = await writeCaptionTrack(projectId, src, made.vtt, 'captionTrack.stepAdd');
    if (!why) { setCaptionSelection({ src, ids: new Set([made.id]) }); showCaptionLook(); }
    return why;
  }, [projectId, totalMs, showCaptionLook, t]);
  /**
   * A new caption track on top (the library's captions, components/library/CaptionsPane): of a file's captions (SRT or
   * WebVTT, `file`; from `atMs` on when it was dropped there), or with one caption at the playhead, picked, its words to
   * type in the inspector. One undo step.
   */
  const newCaptionTrack = React.useCallback(async (file: File | null, atMs = 0): Promise<string | null> => {
    let text = '';
    let picked: string | null = null;
    if (file) text = await file.text();
    else {
      const atMs = snapToFrame(timeRef.current);
      const made = atMs < totalMs - 100 ? addCue(readVtt('WEBVTT\n'), atMs / 1000, t('subtitleRow.newText'), totalMs / 1000) : null;
      if (!made) { toast.show(t(atMs >= totalMs - 100 ? 'captionTrack.pastEnd' : 'subtitleRow.noRoom')); return null; }
      text = writeVtt(made.vtt);
      picked = made.id;
    }
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/new`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: file ? file.name.replace(/\.[^.]+$/, '') : t('captionTrack.fileName'), text }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; error?: string } | undefined;
    if (!res?.ok || !body?.src) { toast.show(body?.error ?? t('timeline.editFail')); return null; }
    const src = body.src;
    /* dropped at a time: its captions from there on, their words' times with them */
    const by = file && atMs > 0 ? snapToFrame(atMs) / 1000 : 0;
    if (by && typeof (body as { text?: string }).text === 'string') {
      const vtt = readVtt((body as { text: string }).text);
      const later = writeVtt({ ...vtt, cues: vtt.cues.map((c) => ({ ...c, start: c.start + by, end: c.end + by, text: shifted(c.text, by) })) });
      await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/file`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text: later }) }).catch(() => null);
    }
    const why = await editOps([{ op: 'captions', at: 0, captions: { src, kind: 'captions', label: file ? file.name.replace(/\.[^.]+$/, '') : t('captionTrack.name') } }], file ? 'captionTrack.stepImport' : 'captionTrack.stepNew');
    if (why) { toast.show(why); return null; }
    if (picked) { setCaptionSelection({ src, ids: new Set([picked]) }); showCaptionLook(); }
    return src;
  }, [projectId, totalMs, editOps, showCaptionLook, toast, t]);
  /** A caption at the playhead (the library's captions): on the top caption track, else on a new one. */
  const captionHere = React.useCallback(async () => {
    const src = captionRow?.captions?.src;
    if (!src) { await newCaptionTrack(null); return; }
    const why = await addCaption(src, timeRef.current);
    if (why) toast.show(why);
  }, [captionRow, newCaptionTrack, addCaption, toast]);
  /**
   * Captions translated into `language` (the library's New captions): a caption track's (`src`), on a track just above
   * it; or captions given whole (`text`: what is said, a subtitle file), alone on a track on top.
   */
  const translateTrack = React.useCallback(async (from: { src: string } | { text: string; name: string }, language: string) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/translate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...from, language }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; error?: string; code?: string } | undefined;
    if (!res?.ok || !body?.src) {
      toast.show(body?.code === 'no-translator' ? t(studioHost?.agents ? 'timeline.subtitleTranslateAgent' : 'timeline.subtitleTranslateConnect') : t('timeline.subtitleTranslateFailed'));
      return;
    }
    const why = await addTranslation('src' in from ? from.src : null, body.src, language);
    if (why) toast.show(why);
  }, [projectId, addTranslation, toast, t]);
  /** Subtitle files (SRT, WebVTT) among files dropped on the timeline or the picture: each a caption track from `atMs`. */
  const takeSubtitleFiles = React.useCallback((files: File[], atMs: number): File[] => {
    const subtitles = files.filter((f) => /\.(srt|vtt)$/i.test(f.name));
    for (const f of subtitles) void newCaptionTrack(f, atMs);
    return files.filter((f) => !subtitles.includes(f));
  }, [newCaptionTrack]);
  /* the captions of what is said kept in step with the film (server caption-tracks syncSpeechCaptions), from the
     transcripts as they are: a voice made with its words timed is never heard again. Asked as the project opens and
     whenever what is said changes (a voice put in, a clip cut or moved); not part of the person's undo */
  /* the media the film's words come from: their clips are marked on the timeline */
  const transcribedSrcs = React.useMemo(() => new Set((subs.captions?.cues ?? []).flatMap((c) => (c.src ? [c.src.replace(/#.*$/, '')] : []))), [subs.captions]);
  /* the caption inspector's Info: a caption track's badge, name and language, and where its captions come from */
  const captionInfoOf = React.useCallback((src: string): CaptionTrackInfo => {
    const row = captionRows.find((tr) => tr.captions?.src === src);
    const track = row?.docIndex != null ? film.film?.tracks[row.docIndex]?.captions : undefined;
    const vtt = cuesOf(src);
    const clips = vtt ? speechClips(vtt) : null;
    return {
      badge: row?.badge ?? null, label: track?.label ?? null, language: track?.srclang ?? null,
      speech: vtt && madeOfSpeech(vtt) ? { clips: clips ? clips.map((src) => src.replace(/^.*\//, '')) : null, auto: untouchedSpeech(vtt) } : null,
    };
  }, [captionRows, film.film, cuesOf]);
  /**
   * The words of captions cut out of the film, picture and sound with them (the caption inspector's Info): each stretch
   * (those that touch as one) taken out and the film closed up, the last first, each planned on the film the one
   * before made.
   */
  const cutRanges = React.useCallback(async (ranges: readonly { startMs: number; endMs: number }[]): Promise<string | null> => {
    const joined: { startMs: number; endMs: number }[] = [];
    for (const r of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
      const last = joined.at(-1);
      if (last && r.startMs <= last.endMs + 1) last.endMs = Math.max(last.endMs, r.endMs);
      else joined.push({ ...r });
    }
    for (const r of joined.reverse()) {
      const before = filmRef.current;
      const plan = planCutRange(editModel(), r);
      if (!plan.ops.length) continue;
      const why = await edit(plan.ops, 'captionTrack.stepCut');
      if (why) { toast.show(why); return why; }
      for (let i = 0; i < 80 && filmRef.current === before; i += 1) await new Promise((done) => window.setTimeout(done, 25));
      await new Promise((done) => requestAnimationFrame(() => done(null)));
    }
    return null;
  }, [editModel, edit, toast]);
  /* the clips that speak, for the library's New captions to choose from: with a transcript, or wanting one */
  const heardClips = React.useMemo(() => {
    const wanting = new Set(subs.captions?.untranscribed ?? []);
    return timelineTracks.flatMap((tr) => (tr.muted || tr.hidden ? [] : tr.blocks.flatMap((b) => {
      const src = b.src?.replace(/#.*$/, '');
      if (!b.clipId || !src || b.cue || b.disabled) return [];
      const transcribed = transcribedSrcs.has(src);
      return transcribed || wanting.has(src) ? [{ clipId: b.clipId, name: b.title || src, src, startMs: b.startMs, endMs: b.endMs, transcribed }] : [];
    })));
  }, [timelineTracks, transcribedSrcs, subs.captions]);
  /* the clips with no transcript ticked to be transcribed for New captions (there and on the timeline): ticked by
     themselves only while nothing in the film has its words yet (then they are what speaks; else most likely music) */
  const [captionTicks, setCaptionTicks] = React.useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [captionChoosing, setCaptionChoosing] = React.useState(false);
  const captionPicked = React.useMemo(() => {
    const anyReady = heardClips.some((h) => h.transcribed);
    return new Set(heardClips.filter((h) => !h.transcribed && (captionTicks.get(h.clipId) ?? !anyReady)).map((h) => h.clipId));
  }, [heardClips, captionTicks]);
  const pickCaptionClip = React.useCallback((clipId: string, on: boolean) => setCaptionTicks((m) => new Map(m).set(clipId, on)), []);
  const timelineCaptionPick = React.useMemo(() => (captionChoosing ? {
    lit: new Set(heardClips.filter((h) => h.transcribed || captionPicked.has(h.clipId)).map((h) => h.clipId)),
    choosable: new Set(heardClips.filter((h) => !h.transcribed).map((h) => h.clipId)),
    picked: captionPicked,
    toggle: (clipId: string) => pickCaptionClip(clipId, !captionPicked.has(clipId)),
  } : null), [captionChoosing, heardClips, captionPicked, pickCaptionClip]);
  const saidKey = subs.captions ? JSON.stringify(subs.captions.cues.map((c) => [c.startMs, c.durMs, c.text])) : null;
  React.useEffect(() => {
    if (saidKey == null) return undefined;
    let gone = false;
    const timer = window.setTimeout(() => {
      void fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/sync`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: t('captionTrack.fileName'), label: t('captionTrack.name') }),
      }).then((r) => (r.ok ? r.json() : null), () => null).then((body: { made?: string } | null) => { if (!gone && body?.made) toast.show(t('captionTrack.autoMade')); });
    }, 300);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [projectId, saidKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const relinkInputRef = React.useRef<HTMLInputElement>(null);
  const relinkTarget = React.useRef<TimelineBlock | null>(null);
  const relinkBlock = React.useCallback(async (block: TimelineBlock, path: string | null) => {
    if (!block.loc) return;
    if (path == null) { relinkTarget.current = block; relinkInputRef.current?.click(); return; }
    const error = await editBlocks([{ loc: block.loc, prop: 'src', value: path }]);
    if (error) toast.show(error);
  }, [editBlocks, toast]);
  /* a media file going to the trash takes its clips off the timeline first, in one step a person can undo */
  const dropClipsForAssets = React.useCallback((paths: readonly string[]): Promise<string | null> => {
    const doomed = blocksRef.current.filter((b) => !!b.src && paths.some((p) => srcHitsAsset(b.src!, p)));
    return doomed.length ? removeBlocks(doomed) : Promise.resolve(null);
  }, [removeBlocks]);
  /* markers, solo, track heights, loudness, freeze frame, replace (use-editor-tools); a replacement from this computer
     is picked and brought in as the media pane's Import does (pickReplacement, below) */
  const pickReplacementRef = React.useRef<(family: ReplaceFamily) => Promise<string | null>>(async () => null);
  const pickReplacement = React.useCallback((family: ReplaceFamily) => pickReplacementRef.current(family), []);
  /* 外部音频跳转单一请求通道：音乐复刻/续写（kind:'mode'）与预填跳转（kind:'prefill'）共用同一递增序号与 state；
     续写生成成功时按 continueFill 回填到源片段右侧同轨道（一个 edit 一次撤销），复刻只留在音乐列表不回填。 */
  const [audioRequest, setAudioRequest] = React.useState<AudioExternalRequest | null>(null);
  const audioRequestSeq = React.useRef(0);
  const askAudioJump = React.useCallback((intent: AudioJumpIntent) => {
    audioRequestSeq.current += 1;
    setAudioRequest({ ...intent, kind: 'prefill', n: audioRequestSeq.current });
  }, []);
  const openAudioPageSeedAudio = React.useCallback(() => askAudioJump(audioPageSeedAudioJumpIntent()), [askAudioJump]);
  const openTimelineSfx = React.useCallback(() => askAudioJump(timelineSfxJumpIntent()), [askAudioJump]);
  const openAudioClipWorkbench = React.useCallback((origin: AudioOrigin | null, clipId?: string) => {
    const videoPath = contextVideoForAudioClip(timelineTracks, clipId);
    askAudioJump(audioClipJumpIntent(origin, videoPath ? { videoPath } : {}));
  }, [askAudioJump, timelineTracks]);
  const continueFill = React.useRef<MusicWorkbenchAsk['fill'] | null>(null);
  const askMusic = React.useCallback((ask: MusicWorkbenchAsk) => {
    continueFill.current = ask.mode === 'continue' ? ask.fill ?? null : null;
    audioRequestSeq.current += 1;
    setAudioRequest({
      kind: 'mode', domain: 'music', mode: ask.mode, source: ask.source,
      ...(ask.sourceName ? { sourceName: ask.sourceName } : {}),
      ...(ask.stylePrompt ? { stylePrompt: ask.stylePrompt } : {}),
      n: audioRequestSeq.current,
    });
  }, []);
  const seedAudioSources = React.useMemo(() => timelineTracks.flatMap((track) => track.blocks
    .filter((block) => block.kind === 'video' && block.clipId && block.src && block.endMs > block.startMs && !block.speedCurve?.length && !block.timeRemap)
    .map((block) => {
      const speed = block.speed ?? 1;
      const sourceInMs = block.inMs ?? 0;
      const sourceOutMs = block.trimTo ?? block.sourceDurMs ?? Math.round(sourceInMs + (block.endMs - block.startMs) * speed);
      return {
        path: block.src!.split('#')[0]!,
        name: block.title,
        durationMs: block.endMs - block.startMs,
        clipId: block.clipId!,
        startMs: block.startMs,
        endMs: block.endMs,
        sourceInMs,
        sourceOutMs,
        speed,
        track: track.docIndex ?? undefined,
      };
    })), [timelineTracks]);
  const onMusicMade = React.useCallback((made: AudioMade) => {
    const fill = continueFill.current;
    if (made.mode !== 'continue' || !fill) return;
    continueFill.current = null;
    if (fill.track != null && timelineTracks.some((row) => row.docIndex === fill.track && row.locked)) { toast.show(t('timeline.trackLocked')); return; }
    /* the visible end of the source clip, on the frame grid: what the continuation is joined to */
    const atMs = snapToFrame(fill.endMs);
    const durMs = Math.max(1, Math.round(made.durationMs && made.durationMs > 0 ? made.durationMs : Math.max(0.5, made.seconds) * 1000));
    /* make room at that spot first, so nothing already there is covered; the insert and the ripple are one edit */
    const room = fill.track == null ? null : planRoom(editModel(), [{ track: fill.track, startMs: atMs, endMs: atMs + durMs }], { mode: 'insert', linkage: false });
    const clip: Partial<Clip> & { src: string } = { src: made.path, time: [0, durMs / 1000] as [number, number] };
    if (made.origin) clip.attrs = audioMetaAttrs(audioMetaFor(`audio-${Date.now().toString(36)}`, made.origin));
    void editOps([...(room?.ops ?? []), { op: 'insert', clip, after: fill.clipId, at: atMs / 1000 }], `history.stepContinued|${fill.clipId}`).then((failed) => {
      if (failed) { toast.showError(failed); return; }
      toast.show(t('audioWork.continueFilled'));
    });
  }, [editModel, editOps, timelineTracks, toast, t]);
  /* 视频/图片片段右键「抠图」——出 alpha 后默认羽化 0 直接写进片段的 CSS mask，不弹参数框 */
  const cutoutAbort = React.useRef<AbortController | null>(null);
  const clipOfId = React.useCallback((id: string) => filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) ?? null, []);
  /** the cutout's run as one edit: what the clip shows afterwards */
  const cutoutEdit = React.useCallback(async (clipId: string, made: { src: string; kept: number }, feather: number) => {
    const style = cutoutStyle(clipOfId(clipId)?.style, made.src, feather);
    const failed = await editOps([{ op: 'props', edits: [{ clip: clipId, prop: 'style', value: style }] }], `history.stepCutout|${clipId}`);
    return failed;
  }, [clipOfId, editOps]);
  /**
   * A clip's cutout: made at feather 0 and written onto the clip at once — the clip is already in the timeline, so the
   * result is there too. No dialog; undo puts it back.
   */
  const runCutout = React.useCallback((ask: VideoCutoutAsk) => {
    const projectFolder = loaded?.project?.path;
    if (!projectFolder) return;
    cutoutAbort.current?.abort();
    const controller = new AbortController();
    cutoutAbort.current = controller;
    toast.show(t('editorTools.cutoutWorking'));
    void (async () => {
      try {
        const made = await api.cutoutFrame(projectFolder, { src: ask.src, at: Math.max(0, ask.at) }, controller.signal);
        if (controller.signal.aborted) return;
        const failed = await cutoutEdit(ask.clipId, made, 0);
        if (failed) toast.showError(failed);
        else toast.show(t('editorTools.cutoutDone'));
      } catch (e) {
        if (controller.signal.aborted) return;
        /* the server's own words and what to do next, as it said them */
        const action = e instanceof ApiError && typeof e.body.action === 'string' ? e.body.action : '';
        const text = [e instanceof Error ? e.message : String(e), action].filter(Boolean).join('\n');
        toast.showError(text);
      } finally {
        if (cutoutAbort.current === controller) cutoutAbort.current = null;
      }
    })();
  }, [loaded?.project?.path, cutoutEdit, toast, t]);
  const tools = useEditorTools({
    projectId, tracks: timelineTracks, film: film.film, settings, patchSettings, player, timeRef, seek, edit: guardedEditOps, record: film.record,
    editModel, selectedClipIds: selectedKeys, listing, toast, pickFile: pickReplacement, onMusicWorkbench: askMusic, onVideoCutout: runCutout,
  });
  const shownTracks = React.useMemo(() => foldHeads(tools.tracks, foldedHeads), [tools.tracks, foldedHeads]);

  /* ── 框选匹配音效（P-003）：U-201 抛 SfxRange → 检索 → 浮层 → 插入（§4.4）── */
  /* HHAISFX 的原始入口：时间轴空白处按住 Ctrl 左键拖框，框出一个时间范围；
     松手后在该范围上方输入文字检索本地音效，可试听并插入所选音效。 */
  const SFX_MATCH_ENTRY = true;
  const [sfxMatch, setSfxMatch] = React.useState<{
    range: SfxRange; candidates: SfxCandidate[]; loading: boolean; error: string | null; degraded: boolean; selRect: { left: number; top: number; right: number; bottom: number } | null;
  } | null>(null);
  const [sfxHearing, setSfxHearing] = React.useState<{ id: string; failed?: boolean } | null>(null);
  /* R6：检索词与 200 ms 防抖（空串回落到按时长推荐） */
  const [sfxQuery, setSfxQuery] = React.useState('');
  const sfxQueryTimerRef = React.useRef<number | null>(null);
  const sfxAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const sfxRangeRef = React.useRef<SfxRange | null>(null);
  const sfxFetchSeqRef = React.useRef(0);
  const pxPerMsRef = React.useRef(0);
  /* 本地音效库启动自动扫描（§4.6）：业务在 scan-coordinator，这里只调一次 */
  React.useEffect(() => { bootstrap(); }, []);

  const handleTimelineView = React.useCallback((v: { fromMs: number; toMs: number; pxPerMs: number }) => {
    pxPerMsRef.current = v.pxPerMs;
    setThumbView(v);
  }, []);

  /* 选区 → 视口像素矩形（§4.4：startMs*pxPerMs + 轨道区 rect）。行包络按 Timeline 的行布局复算
     （GAP=2 / CAPTION_ROW_H=26 / padTop=max(18, 垂直居中)），并多留 3px 余量，宁可放大禁区不可压盖选区 */
  const sfxSelRect = React.useCallback((range: SfxRange): { left: number; top: number; right: number; bottom: number } | null => {
    const found = document.querySelector('[data-timeline-scope="main"] .tl-scroll');
    const px = pxPerMsRef.current;
    if (!(found instanceof HTMLElement) || !(px > 0)) return null;
    const r = found.getBoundingClientRect();
    const h = (tr: TimelineTrack): number => (tr.folded ? 0 : tr.height ?? ((tr.captions || tr.text) ? 26 : ownTrackHeight(tr)));
    const tracksH = shownTracks.reduce((sum, tr) => sum + h(tr) + 2, 0);
    const padTop = Math.max(18, Math.floor((found.clientHeight - tracksH) / 2));
    const rowTop = (lane: number): number => {
      let top = padTop;
      for (let i = 0; i < Math.min(Math.max(0, lane), shownTracks.length); i += 1) top += 2 + h(shownTracks[i]!);
      return top + 2;
    };
    const lo = Math.min(range.fromLane, range.toLane);
    const hi = Math.max(range.fromLane, range.toLane);
    const topC = lo < 0 ? 0 : rowTop(lo) - 3;
    const bottomC = hi >= shownTracks.length ? found.scrollHeight : rowTop(Math.max(0, hi)) + (hi >= 0 ? h(shownTracks[hi]!) : 0) + 3;
    const x = (ms: number): number => r.left + ms * px - found.scrollLeft;
    return {
      left: Math.max(r.left, x(range.startMs)),
      right: Math.min(r.right, x(range.endMs)),
      top: Math.max(r.top, r.top + topC - found.scrollTop),
      bottom: Math.min(r.bottom, r.top + bottomC - found.scrollTop),
    };
  }, [shownTracks]);

  /* 语义口径与 U-102 一致：选区标题拼出的 q 非空才 semantic:1；R6 手输检索词走 matchSfx（q + sec）。
     代次守护：旧响应不得覆盖新选区的候选，也不得复活已关闭的浮层（onClose 里 bump） */
  const fetchSfxMatch = React.useCallback((range: SfxRange, selRect: { left: number; top: number; right: number; bottom: number } | null, typed = '') => {
    const { q, sec } = buildMatchQuery(range);
    const word = typed.trim();
    sfxRangeRef.current = range;
    const seq = ++sfxFetchSeqRef.current;
    setSfxMatch({ range, candidates: [], loading: true, error: null, degraded: false, selRect });
    /* 服务端 sec 只收 (0,3600]：Ctrl+单击（dMs=0）不带时长，等同自由检索 */
    const request = word
      ? sec > 0 ? matchSfx(word, sec, 12) : libraryPage({ q: word, limit: 12 })
      : q
        ? libraryPage({ q, sec, limit: 12, semantic: 1 })
        : sec > 0 ? matchSfx(q, sec, 12) : libraryPage({ limit: 12 });
    request.then((page) => {
      if (seq !== sfxFetchSeqRef.current) return;
      setSfxMatch({
        range, candidates: toCandidates(page, sec), loading: false, error: null, selRect,
        // 手输检索按契约走关键词，没有语义降级可言
        degraded: !word && page.items.some((item) => item.match?.matchSource === 'keyword'),
      });
    }, (e) => {
      if (seq !== sfxFetchSeqRef.current) return;
      // 服务端错误文案是英文（A-P3-13）：用户面只给 genericError，原始错误留诊断
      console.error('[sfx-match]', e);
      setSfxMatch({ range, candidates: [], loading: false, error: t('audioWork.sfxLib.genericError'), degraded: false, selRect });
    });
  }, [t]);

  const onSfxMarquee = React.useCallback((range: SfxRange) => {
    if (sfxQueryTimerRef.current) { window.clearTimeout(sfxQueryTimerRef.current); sfxQueryTimerRef.current = null; }
    setSfxQuery('');
    fetchSfxMatch(range, sfxSelRect(range));
  }, [fetchSfxMatch, sfxSelRect]);

  /* R6：输入即检索（200 ms 防抖）；浮层已关则丢弃这次输入 */
  const changeSfxQuery = React.useCallback((text: string) => {
    setSfxQuery(text);
    if (sfxQueryTimerRef.current) window.clearTimeout(sfxQueryTimerRef.current);
    sfxQueryTimerRef.current = window.setTimeout(() => {
      sfxQueryTimerRef.current = null;
      const range = sfxRangeRef.current;
      if (!range) return;
      fetchSfxMatch(range, sfxSelRect(range), text);
    }, 200);
  }, [fetchSfxMatch, sfxSelRect]);

  /* 试听态本地持有：一行在响；再点暂停；失败行内红字。浮层不因此关闭 */
  const playSfx = React.useCallback((asset: SfxAsset) => {
    let el = sfxAudioRef.current;
    if (el && sfxHearing?.id === asset.id && !el.paused) { el.pause(); setSfxHearing(null); return; }
    if (!el) { el = new Audio(); sfxAudioRef.current = el; }
    el.pause();
    el.src = fileUrl(asset.path);
    el.onended = () => setSfxHearing(null);
    el.onerror = () => setSfxHearing({ id: asset.id, failed: true });
    setSfxHearing({ id: asset.id });
    void el.play().catch(() => setSfxHearing({ id: asset.id, failed: true }));
  }, [sfxHearing]);

  /* 插入（F-P3-11）：bring→place→edit 三步，一次写入=一个撤销步。落点轨道=选区跨越的音轨，
     否则最近音轨，再无则 null 落默认音轨；锁定不跳过——错误可恢复（E-P3-16） */
  const insertSfxAt = React.useCallback(async (asset: SfxAsset, startMs: number): Promise<boolean> => {
    let landed: string[];
    try { landed = await api.bring(projectId, [asset.path], 'assets'); } catch {
      toast.show(t('audioWork.sfxMatch.insertFailed')); return false;
    }
    if (!landed.length) { toast.show(t('audioWork.sfxMatch.insertFailed')); return false; }
    const range = sfxRangeRef.current;
    const lo = range ? Math.min(range.fromLane, range.toLane) : -1;
    const hi = range ? Math.max(range.fromLane, range.toLane) : -1;
    let track: TimelineTrack | null = null;
    for (let i = Math.max(0, lo); i <= Math.min(hi, shownTracks.length - 1); i += 1) {
      const tr = shownTracks[i]!;
      if (tr.kind === 'audio' && tr.docIndex != null) { track = tr; break; }
    }
    if (!track) {
      let best = Infinity;
      for (let i = 0; i < shownTracks.length; i += 1) {
        const tr = shownTracks[i]!;
        if (tr.kind !== 'audio' || tr.docIndex == null) continue;
        const d = Math.min(Math.abs(i - lo), Math.abs(i - hi));
        if (d < best) { best = d; track = tr; }
      }
    }
    const file: ResourceDragItem = { path: landed[0], name: asset.name, kind: 'audio', durationMs: Math.round(asset.duration * 1000), size: asset.size };
    // §4.4 写 mode:'place'，但冻结的 EditMode 只有 'insert'|'overwrite'——缺省交给时间轴开关（与其余插入路径一致）
    const plan = placeMedia(editModel(), {
      file, target: track?.docIndex ?? null, at: snapToFrame(startMs),
      ...switchesOf(readTimelinePrefs()), stage: stageRef.current,
      autoCrossfade: readTimelinePrefs().autoCrossfade,
    });
    if ('error' in plan) { toast.show(t('audioWork.sfxMatch.insertFailed')); return false; }
    const failed = await edit(plan.ops, 'history.stepDrop');
    if (failed) { toast.show(failed); return false; }
    return true;
  }, [projectId, toast, t, shownTracks, editModel, edit]);

  /* R6：插入后浮层不关、query 不动，同一检索下可连续插多条（落点仍是本次选区起点） */
  const insertPickedSfx = React.useCallback((asset: SfxAsset) => {
    const range = sfxMatch?.range;
    if (!range) return;
    void insertSfxAt(asset, range.startMs);
  }, [sfxMatch, insertSfxAt]);

  const organizeTimelineTracks = React.useCallback(async () => {
    const current = filmRef.current;
    if (!current) return;
    if (current !== film.film || pendingDrops.length) { toast.show(t('timeline.applying')); return; }
    const durations = new Map<string, number>();
    for (const span of spans) if (span.native != null) durations.set(span.src, span.native);
    for (const [src, fact] of mediaFacts) if (fact.duration != null) durations.set(src, fact.duration);
    const protectedTracks = new Set(tools.timeline.solo.tracks);
    if (mainTrack != null) protectedTracks.add(mainTrack);
    for (const row of shownTracks) {
      if (row.docIndex != null && (row.main || row.height != null)) protectedTracks.add(row.docIndex);
    }
    const protectedClips = new Set(clipFades.keys());
    for (const tr of filmTransitions) {
      for (const id of [tr.a, tr.b, tr.rest, tr.white]) if (id) protectedClips.add(id);
    }
    const ops = organizeTracks(current, durations, protectedTracks, protectedClips);
    if (!ops.length) { toast.show(t('timeline.organizeTracksNone')); return; }
    const why = await edit(ops, 'history.stepTrackOrganize');
    if (why) toast.showError(why);
  }, [film.film, pendingDrops, spans, mediaFacts, shownTracks, tools.timeline.solo.tracks, mainTrack, clipFades, filmTransitions, edit, toast, t]);
  /* a template put in as one compound clip: its film read from its folder (TemplateFilmSection keeps each) */
  const loadTemplateFilm = React.useCallback(async (dir: string) => (await api.readPartFilm(projectId, dir)).film as unknown as FilmValue, [projectId]);
  /*
   * What the inspector offers of a template put in as one compound clip (`block`, its film `film` in `dir`): its places,
   * words, looks, switches, pictures and sound (lib/template-instance filmTemplate). A change writes its film again in a
   * folder of its own and shows the clip from there: one step, undone as any other, the film before kept as it was.
   */
  const templateFilmHost = React.useCallback((block: TimelineBlock, dir: string, film: FilmValue): TemplateHost => {
    const offered = filmTemplate(film.tracks as never);
    const item = builtInItem(`${BUILT_IN}/${templateOfFolder(dir)}`);
    const clipOf = (id: string) => film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) as unknown as Clip | undefined;
    /* a file of its film as the project names it */
    const outer = (src: string) => srcOutOf(src.split('#')[0]!, dir);
    const lenOf = (c: Clip) => Math.round(((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0)) * 1000);
    const own = (kind: 'picture' | 'sound') => (listing?.files ?? []).filter((f) => (kind === 'sound' ? f.kind === 'audio' : f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
    /* the film as it is to be, written in a folder of its own; the clip shown from there (and changed so, `also`) */
    const rewriteFilm = async (next: FilmValue, label: string, also: { prop: string; value: unknown }[] = [], name = dir.split('/').pop()!.replace(/-\d+$/, '')) => {
      let made: string;
      try { ({ folder: made } = await api.writePartFilm(projectId, name, next as unknown as Film)); } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
      keepTemplateFilm(made, next);
      const err = await edit([{ op: 'props', edits: [{ clip: block.clipId!, prop: 'src', value: `${made}/film.html` }, ...also.map((x) => ({ clip: block.clipId!, ...x }))] }] as never, label);
      if (err) toast.showError(err);
    };
    const rewrite = (ops: Op[], label: string) => rewriteFilm(applyOps(film, ops as never) as FilmValue, label);
    const step = `history.stepReplaced|${block.clipId}`;
    /* a file of the project in a place (or the sound's): its edits */
    const putEdits = (id: string, file: { path: string; kind: string; durationMs?: number }) => {
      const c = clipOf(id);
      const plan = c ? replaceClip(c, lenOf(c), { ...file, path: srcInto(file.path, dir) }) : null;
      return plan && !('error' in plan) ? plan.edits.map((e) => ({ clip: id, ...e })) : [];
    };
    const put = (id: string, file: { path: string; kind: string; durationMs?: number }) => {
      const edits = putEdits(id, file);
      if (edits.length) void rewrite([{ op: 'props', edits }] as never, step);
    };
    const fileEntries = (id: string, kind: 'picture' | 'sound'): ContextMenuEntry[] => [
      ...own(kind).map((f) => ({ id: `use:${f.path}`, label: f.name, onSelect: () => put(id, f) })),
      ...(own(kind).length ? [{ id: 'sep', separator: true as const }] : []),
      { id: 'computer', label: t('template.import'), onSelect: () => { void pickReplacement(kind).then((path) => { if (path) put(id, { path, kind: kind === 'sound' ? 'audio' : PICTURE_FILE.test(path) ? 'image' : 'video' }); }); } },
    ];
    const setOverrides = (pairsOf: { clip: string; value: unknown }[], label: string) => {
      if (pairsOf.length) void rewrite([{ op: 'props', edits: pairsOf.map((x) => ({ clip: x.clip, prop: 'overrides', value: x.value })) }] as never, label);
    };
    const switchOf = (key: string) => offered.switches.find((s) => `${s.clip} ${s.prop.name}` === key);
    const pictureOf = (key: string) => offered.pictures.find((s) => `${s.clip} ${s.prop.name}` === key);
    const thumbOf = (src: string, ms = 0) => {
      const path = outer(src);
      return PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
        : /\.html?$/i.test(path) ? null : `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${ms}&w=200`;
    };
    const empty = offered.places.filter((s) => s.empty).map((s) => s.clip);
    const placeFiles = (paths: string[], ids: string[]) => ids.flatMap((id, i) => {
      const path = paths[i];
      if (!path) return [];
      const f = listing?.files.find((x) => x.path === path);
      return putEdits(id, { path, kind: f?.kind ?? (PICTURE_FILE.test(path) ? 'image' : 'video'), ...(f?.durationMs ? { durationMs: f.durationMs } : {}) });
    });
    return {
      instance: { mark: dir, id: templateOfFolder(dir), clips: film.tracks.flatMap((tr) => tr.clips.map((c) => c.id)), slots: offered.places, words: offered.words },
      name: item ? nameOf(item.name, language) : dir,
      slotOf: (id) => { const c = clipOf(id); return { durMs: c ? lenOf(c) : 0, thumb: c ? thumbOf(c.src, Math.round((c.time?.[0] ?? 0) * 1000)) : null }; },
      pickEntries: (id) => fileEntries(id, 'picture'),
      put: (id, file) => put(id, file),
      fill: own('picture').length && empty.length ? () => {
        const used = new Set(filmRef.current?.tracks.flatMap((tr) => tr.clips.map((c) => c.src.split('#')[0]!)) ?? []);
        const picks = fillFor(empty.length, own('picture'), used);
        const edits = placeFiles(picks.map((f) => f.path), empty);
        if (edits.length) void rewrite([{ op: 'props', edits }] as never, step);
      } : null,
      pickMany: () => setTemplateAsk({
        name: item ? nameOf(item.name, language) : dir,
        slots: offered.places.map((s) => { const c = clipOf(s.clip); return c ? lenOf(c) : 0; }),
        use: (paths) => { const edits = placeFiles(paths, offered.places.map((s) => s.clip)); if (edits.length) void rewrite([{ op: 'props', edits }] as never, step); },
      }),
      setWord: (w, text) => { const c = clipOf(w.clip); if (c) setOverrides([{ clip: w.clip, value: withText(c.overrides as never, w.at, w.n, text) }], 'history.stepEdit'); },
      pageUrl: (id) => { const c = clipOf(id); return c && folder ? `${folder}${outer(c.src)}` : null; },
      pickAll: null,
      looks: offered.looks.map((l) => { const c = clipOf(l.clips[0]!); return { key: `${l.var} ${l.name}`, name: l.name, var: l.var, value: l.value, page: c && folder ? `${folder}${outer(c.src)}` : null }; }),
      setLook: (key, value) => {
        const look = offered.looks.find((l) => `${l.var} ${l.name}` === key);
        if (look) setOverrides(look.clips.flatMap((id) => { const c = clipOf(id); return c ? [{ clip: id, value: withVar(c.overrides as never, look.var, value) }] : []; }), 'history.stepStyle');
      },
      switches: offered.switches.map((s) => ({ key: `${s.clip} ${s.prop.name}`, name: s.prop.name, on: s.on })),
      setSwitch: (key, on) => { const s = switchOf(key); const c = s ? clipOf(s.clip) : null; if (s && c) setOverrides([{ clip: s.clip, value: withPropValue(c.overrides as never, s.prop, on ? null : false) }], 'history.stepStyle'); },
      pictures: offered.pictures.map((s) => {
        const c = clipOf(s.clip);
        const page = c ? outer(c.src) : '';
        const at = s.value ? new URL(s.value, `http://x/${page}`).pathname.slice(1) : null;
        return { key: `${s.clip} ${s.prop.name}`, name: s.prop.name, thumb: at && folder ? `${folder}${at}` : null };
      }),
      pictureEntries: (key) => {
        const s = pictureOf(key);
        const c = s ? clipOf(s.clip) : null;
        if (!s || !c) return [];
        const set = (path: string) => setOverrides([{ clip: s.clip, value: withPropValue(c.overrides as never, s.prop, relativeTo(outer(c.src), path)) }], 'history.stepEdit');
        return [
          ...own('picture').filter((f) => f.kind === 'image').map((f) => ({ id: `use:${f.path}`, label: f.name, onSelect: () => set(f.path) })),
          { id: 'computer', label: t('template.import'), onSelect: () => { void pickReplacement('picture').then((path) => { if (path) set(path); }); } },
        ];
      },
      frameOf: (id) => {
        const c = clipOf(id);
        if (!c) return null;
        const path = outer(c.src);
        const video = !PICTURE_FILE.test(path) && !/\.html?$/i.test(path);
        const dur = listing?.files.find((f) => f.path === path)?.durationMs;
        return { frame: placeFrame(typeof c.style === 'string' ? c.style : undefined), inSec: video ? c.time?.[0] ?? 0 : null, maxIn: video && dur ? Math.max(0, dur / 1000 - lenOf(c) / 1000) : 0 };
      },
      setFrame: (id, frame) => { const c = clipOf(id); if (c) void rewrite([{ op: 'props', edits: [{ clip: id, prop: 'style', value: withPlaceFrame(typeof c.style === 'string' ? c.style : undefined, frame) }] }] as never, 'history.stepStyle'); },
      setIn: (id, sec) => { const c = clipOf(id); if (c) void rewrite([{ op: 'props', edits: [{ clip: id, prop: 'time', value: [Math.round(sec * 1000) / 1000, Math.round((sec + lenOf(c) / 1000) * 1000) / 1000] }] }] as never, 'history.stepStyle'); },
      setLooks: (values) => {
        const edits = new Map<string, unknown>();
        for (const [key, value] of values) {
          const look = offered.looks.find((l) => `${l.var} ${l.name}` === key);
          for (const id of look?.clips ?? []) {
            const had = edits.get(id) ?? clipOf(id)?.overrides;
            edits.set(id, withVar(had as never, look!.var, value));
          }
        }
        setOverrides([...edits].map(([clip, value]) => ({ clip, value })), 'history.stepStyle');
      },
      length: filmLength(film.tracks as never),
      setLength: (sec) => { void rewriteFilm(retimedTemplate(film as never, sec) as FilmValue, 'history.stepStyle', [{ prop: 'time', value: [0, Math.round(sec * 1000) / 1000] }]); },
      swapOptions: (templateItemsRef.current ?? []).map((i) => ({ id: i.id, name: nameOf(i.name, language) })),
      swapTo: (id) => {
        const next = builtInItem(`${BUILT_IN}/${id}`);
        if (next) void (async () => {
          const made = await buildTemplateFilm(next);
          if (!made) return;
          /* the person's own clips into its places in order, and the words they changed into its words in order */
          const mine = offered.places.filter((p) => !p.empty).map((p) => clipOf(p.clip)!).filter(Boolean);
          const into = filmTemplate(made.film.tracks as never);
          const innerOf = (id2: string) => made.film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id2) as unknown as Clip;
          const edits: { clip: string; prop: string; value: unknown }[] = [];
          into.places.forEach((p, i) => {
            const from = mine[i];
            if (!from) return;
            const path = outer(from.src);
            const f = listing?.files.find((x) => x.path === path);
            const c = innerOf(p.clip);
            const plan = replaceClip(c, lenOf(c), { path: srcInto(path, `${PARTS}/${made.name}`), kind: f?.kind ?? (PICTURE_FILE.test(path) ? 'image' : 'video'), ...(f?.durationMs ? { durationMs: f.durationMs } : {}) });
            if (!('error' in plan)) edits.push(...plan.edits.map((e) => ({ clip: p.clip, ...e })));
          });
          /* the words the person wrote: not those the template has of its own (its saved.json's) */
          const own = new Map<string, string>();
          try {
            const was = (await (await fetch(libraryUrl(`${templateOfFolder(dir)}/saved.json`))).json()) as { clips?: { clip: { src?: string; overrides?: { at?: string; n?: number; text?: string }[] } }[] };
            for (const c of was.clips ?? []) for (const o of c.clip.overrides ?? []) if (typeof o.text === 'string') own.set(`${(c.clip.src ?? '').split('/').pop()} ${o.at} ${o.n ?? ''}`, o.text);
          } catch { /* none known: every word set is the person's */ }
          const said = offered.words.filter((w) => w.text != null && own.get(`${(clipOf(w.clip)?.src ?? '').split('#')[0]!.split('/').pop()} ${w.at} ${w.n ?? ''}`) !== w.text);
          into.words.forEach((w, i) => {
            const was = said[i];
            if (was) edits.push({ clip: w.clip, prop: 'overrides', value: withText(innerOf(w.clip).overrides as never, w.at, w.n, was.text) });
          });
          const film2 = edits.length ? applyOps(made.film, [{ op: 'props', edits }] as never) as FilmValue : made.film;
          await rewriteFilm(film2, 'history.stepEdit', [{ prop: 'time', value: [0, made.length] }], made.name);
        })();
      },
      sounds: offered.sounds.map((s) => ({ key: s.clip, name: outer(s.src).split('/').pop() ?? s.src })),
      soundEntries: (key) => [
        ...fileEntries(key, 'sound'),
        { id: 'sep-off', separator: true as const },
        { id: 'remove', label: t('timeline.removeBlock'), danger: true, onSelect: () => { void rewrite([{ op: 'remove', clip: key }] as never, 'history.stepRemove'); } },
      ],
    };
  }, [listing, language, projectId, edit, toast, folder, t, pickReplacement, buildTemplateFilm]);
  /*
   * A template's clip made longer or shorter on the timeline (its `start` / `end`): its film retimed to that length
   * (lib/template-instance retimedTemplate: its places stretch, its opening and its end keep their time) and written
   * in a folder of its own, the clip shown from there from its start, in the same edit.
   */
  retimeRef.current = async (ops) => {
    const out: Op[] = [];
    for (const op of ops) {
      if (op.op !== 'props') { out.push(op); continue; }
      const edits = [...(op as { edits: { clip: string; prop: string; value: unknown }[] }).edits];
      for (const id of new Set(edits.filter((e) => e.prop === 'start' || e.prop === 'end').map((e) => e.clip))) {
        const clip = filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
        const dir = templateFolderOf(clip?.src);
        if (!clip || !dir) continue;
        const film = await loadTemplateFilm(dir).catch(() => null);
        if (!film) continue;
        const was = filmLength(film.tracks as never);
        const time = (clip as { time?: number[] }).time ?? [0, was];
        const startE = edits.find((e) => e.clip === id && e.prop === 'start');
        const endE = edits.find((e) => e.clip === id && e.prop === 'end');
        const from = startE ? Number(startE.value ?? 0) : time[0] ?? 0;
        const to = endE ? Number(endE.value ?? was) : time[1] ?? was;
        const len = Math.round((to - from) * 1000) / 1000;
        if (!(len > 0.2) || Math.abs(len - was) < 0.01) continue;
        let made: string;
        try { ({ folder: made } = await api.writePartFilm(projectId, dir.split('/').pop()!.replace(/-\d+$/, ''), retimedTemplate(film as never, len) as unknown as Film)); } catch { continue; }
        keepTemplateFilm(made, retimedTemplate(film as never, len));
        for (let i = edits.length - 1; i >= 0; i--) if (edits[i]!.clip === id && (edits[i]!.prop === 'start' || edits[i]!.prop === 'end')) edits.splice(i, 1);
        edits.push({ clip: id, prop: 'src', value: `${made}/film.html` }, { clip: id, prop: 'start', value: 0 }, { clip: id, prop: 'end', value: len });
      }
      out.push({ ...op, edits } as Op);
    }
    return out;
  };
  /* a file dropped on a template's clip on the timeline: in the place playing where it was dropped (else the nearest) */
  const dropOnTemplate = React.useCallback(async (block: TimelineBlock, file: ResourceDragItem, atMs: number) => {
    const dir = templateFolderOf(block.src);
    if (!dir) return;
    const film = await loadTemplateFilm(dir).catch(() => null);
    if (!film) return;
    const at = (atMs - block.startMs) / 1000 + (block.inMs ?? 0) / 1000;
    const places = filmTemplate(film.tracks as never).places.map((s) => film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === s.clip)!) as unknown as { id: string; at?: number; time?: readonly number[] }[];
    const span = (c: { at?: number; time?: readonly number[] }) => [c.at ?? 0, (c.at ?? 0) + ((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0))] as const;
    const here = places.find((c) => { const [a, b] = span(c); return at >= a && at < b; })
      ?? [...places].sort((p, q) => Math.abs(span(p)[0] - at) - Math.abs(span(q)[0] - at))[0];
    if (here) templateFilmHost(block, dir, film).put(here.id, file);
  }, [loadTemplateFilm, templateFilmHost]);
  /* a template of the library the picked clip belongs to: its places for pictures, its words, picked whole
     (TemplateSection, lib/template-instance) */
  const templateSection = React.useCallback((blocks: readonly TimelineBlock[]): React.ReactNode => {
    /* put in as one compound clip: its film's */
    const one = blocks.length === 1 ? blocks[0]! : null;
    const dir = one ? templateFolderOf(one.src) : null;
    if (one && dir) return <TemplateFilmSection key={dir} folder={dir} load={loadTemplateFilm} hostOf={(film) => templateFilmHost(one, dir, film)} />;
    const value = filmRef.current;
    const first = blocks[0]?.clipId;
    const instance = first && value ? templateOf(value.tracks, first) : null;
    /* one of its clips, or several all its own */
    if (!instance || !value || !blocks.every((b) => b.clipId && instance.clips.includes(b.clipId))) return null;
    const item = builtInItem(`${BUILT_IN}/${instance.id}`);
    const blockOf = (id: string) => blocksRef.current.find((b) => b.clipId === id);
    const clipOf = (id: string) => value.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    const pictures = (listing?.files ?? []).filter((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
    const host: TemplateHost = {
      instance,
      name: item ? nameOf(item.name, language) : instance.mark,
      slotOf: (id) => {
        const b = blockOf(id);
        const src = clipOf(id)?.src;
        const path = src && !isSlotSrc(src) ? src.split('#')[0]! : null;
        /* a picture as itself, a video its frame where the place starts it */
        const thumb = !path ? null : PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
          : `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(b?.inMs ?? 0)}&w=200`;
        return { durMs: b ? b.endMs - b.startMs : 0, thumb };
      },
      /* a place takes the person's own videos and pictures (or one from this computer), not pages */
      pickEntries: (id) => {
        const b = blockOf(id);
        const own = new Set(pictures.map((f) => `replace:${f.path}`));
        const entries = b ? tools.replaceEntries(b).filter((e) => !e.id.startsWith('replace:') || own.has(e.id)) : [];
        return entries[0] && 'separator' in entries[0] ? entries.slice(1) : entries;
      },
      put: (id, file) => { const b = blockOf(id); if (b) tools.timeline.onReplaceDrop(b, file); },
      fill: pictures.length ? () => {
        const empty = instance.slots.filter((s) => s.empty).map((s) => s.clip);
        const used = new Set(value.tracks.flatMap((tr) => tr.clips.map((c) => c.src.split('#')[0]!)));
        const picks = fillFor(empty.length, pictures, used);
        const edits = picks.flatMap((file, i) => {
          const clip = clipOf(empty[i]!);
          const b = blockOf(empty[i]!);
          const plan = clip && b ? replaceClip(clip, b.endMs - b.startMs, file) : null;
          return plan && !('error' in plan) ? plan.edits.map((e) => ({ clip: clip!.id, ...e })) : [];
        });
        if (edits.length) void edit([{ op: 'props', edits }], `history.stepReplaced|${empty[0]}`).then((err) => { if (err) toast.showError(err); });
      } : null,
      setWord: (w, text) => {
        const b = blockOf(w.clip);
        const clip = clipOf(w.clip);
        if (b?.loc && clip) void editBlocks([{ loc: b.loc, prop: 'overrides', value: withText(clip.overrides as never, w.at, w.n, text) as never }]);
      },
      pageUrl: (id) => { const src = clipOf(id)?.src; return src && folder ? `${folder}${src.split('#')[0]}` : null; },
      pickAll: blocks.length < instance.clips.length ? () => { setStageElement(null); setSelectedKeys(instance.clips); } : null,
    };
    return <TemplateSection host={host} />;
  }, [listing, language, projectId, tools, edit, editBlocks, toast, folder, loadTemplateFilm, templateFilmHost]);
  const keyframeCommitRef = React.useRef<(block: TimelineBlock, channel: KeyframeChannel) => Promise<string | null>>(async () => null);
  /* a clip's animation (ClipMotionSection, lib/clip-presets): one of the library's motions in its In, Out or Loop, drawn
     on the clip's own picture, written into its style with the motion's keyframes and played once put on */  const motionSection = React.useCallback((block: TimelineBlock): React.ReactNode => {
    const clip = block.clipId ? filmClipOf(block.clipId) : null;
    if (!clip || !block.src || !takesMotion(block)) return null;
    const path = block.src.split('#')[0]!;
    const api = `/api/projects/${encodeURIComponent(projectId)}/media`;
    /* a picture as itself; a video its frame a moment in; a page its poster */
    const picture = PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
      : block.kind === 'video' ? `${api}?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round((block.inMs ?? 0) + Math.min(1000, (block.endMs - block.startMs) / 2))}&w=240`
        : `${api}?what=poster&path=${encodeURIComponent(path)}`;
    const style = typeof clip.style === 'string' ? clip.style : undefined;
    const motion = readMotion(clip, filmRef.current?.keyframes);
    const host: ClipMotionHost = {
      picture,
      cover: block.kind === 'video',
      on: presetsOn(style),
      lengthSecs: (block.endMs - block.startMs) / 1000,
      put: (slot: PresetSlot, preset: Preset | null) => {
        const ops = [
          ...(preset ? [{ op: 'keyframes', set: { [preset.name]: preset.body } }] : []),
          { op: 'props', edits: [{ clip: clip.id, prop: 'style', value: withPreset(style, slot, preset) || null }] },
        ];
        void edit(ops as never, 'history.stepMotion').then((err) => {
          if (err) toast.showError(err);
          else if (preset) playClipMotion(clip.id, slot, preset.secs);
        });
      },
    };
    const projectFolder = loaded?.project?.path ?? '';
    const putTracking = (keys: TranslateKey[]) => {
      const now = filmClipOf(clip.id);
      const current = blocksRef.current.find((item) => item.clipId === clip.id && item.loc);
      if (!now || !current?.loc) return;
      const motion = withTranslate(readMotion(now, filmRef.current?.keyframes), keys);
      void editBlocks([{ loc: current.loc, prop: 'motion', value: motion as unknown as Record<string, unknown> }]).then((err) => {
        if (err) toast.showError(err);
      });
    };
    return <>
      <ClipMotionSection key={clip.id} host={host} />
      {block.kind === 'video' ? <TrackSection key={`track-${clip.id}`} host={{
        folder: projectFolder,
        clipId: clip.id,
        picture: `${api}?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(block.inMs ?? 0)}&w=480`,
        lengthSecs: (block.endMs - block.startMs) / 1000,
        timeSecs: Math.max(0, Math.min((block.endMs - block.startMs) / 1000, channelSecondsOf(clip, 'clip', timeMs / 1000))),
        keys: (motion.translate ?? []) as TranslateKey[],
        put: putTracking,
        analysis: JSON.stringify([clip.src, clip.time, clip.speedCurve, clip.box, clip.style, motion, filmRef.current?.stage, block.inMs, block.endMs - block.startMs]),
        geometry: async (times?: number[]) => (await preview.current?.stage?.<{ w: number; h: number; source: { w: number; h: number }; fit: string; matrix: [number, number, number, number]; placementAnimated: boolean; matrices?: Array<[number, number, number, number]> }>('tracking', { clip: clip.id, times })) ?? null,
      }} /> : null}
    </>;
  }, [filmClipOf, projectId, loaded?.project?.path, folder, edit, editBlocks, toast, playClipMotion, timeMs]);

  /* how many of the person's edits an outside write undid: edits inside pages it left out, and clip edits it changed */
  const undoneCount = (dropped ?? []).reduce((n, d) => n + d.dropped.length, 0) + undone.length;
  /* edits left out or undone by an outside write: put them back on the clips as they are now */
  const restoreDropped = React.useCallback(async () => {
    const found = dropped;
    const again = undone;
    setDropped(null);
    setUndone([]);
    for (const e of again) settledEdits.current.add(e);
    if (again.length) { const failed = await film.edit([{ op: 'props', edits: again as never }], 'history.stepRestoreEdits'); if (failed) toast.show(failed); }
    const current = filmRef.current;
    if (!found?.length || !current) return;
    const edits: ClipEdit[] = [];
    for (const d of found) {
      const at = parseFilmDocLoc(d.loc);
      const clip = at ? current.tracks[at.track]?.clips[at.clip] : undefined;
      if (!clip || clip.src !== d.src) continue;
      const have = new Set(((clip.overrides ?? []) as never[]).map(overrideTarget));
      const back = d.dropped.filter((o) => !have.has(overrideTarget(o)));
      if (back.length) edits.push({ loc: d.loc, prop: 'overrides', value: [...(clip.overrides ?? []), ...back] as unknown as Record<string, unknown> });
    }
    if (edits.length) { const failed = await editBlocks(edits); if (failed) toast.show(failed); }
  }, [dropped, undone, film, editBlocks, toast]);

  /* ── the picture: what is selected in it, and its edits (film.html `overrides` on the page clip, `box` on a clip) ── */
  const clipPreviewRef = React.useRef<((clipLoc: string, patch: Partial<MgTransform> | null) => void) | null>(null);
  const lookPreviewRef = React.useRef<((clipLoc: string, css: string | null, transient?: boolean) => void) | null>(null);
  /* where the thing in hand is, for the inspector only: it changes every frame of a drag */
  const geometryStore = React.useMemo(() => createGeometryStore(), []);
  /* the viewer's zoom: only the picture and its fit button re-render as it changes (components/ViewerZoom) */
  const viewerZoom = React.useMemo(() => createViewerZoom(), []);
  /* the layers selected together on the picture (its geometry's group), by name: the Layers panel shows each of them,
     and is drawn again when they change, not with every frame they are dragged */
  const groupKey = React.useSyncExternalStore(geometryStore.subscribe, () => groupLayersKey(geometryStore.get()));
  const [stageSelectRequest, setStageSelectRequest] = React.useState<FilmStageSelectRequest | null>(null);
  const [inlineTextFailure, setInlineTextFailure] = React.useState<{ loc: string; value: string; failure: StageEditFailure; seq: number } | null>(null);
  const setSelectedLocs = React.useCallback((locs: readonly string[], toggle = false) => {
    const want = new Set(locs);
    const keys = blocksRef.current.filter((b) => b.loc && want.has(b.loc)).map((b) => b.clipId ?? b.id);
    setSelectedKeys((current) => toggle ? [...current.filter((key) => !keys.includes(key)), ...keys.filter((key) => !current.includes(key))] : keys);
  }, []);
  /* the picture and the timeline share one selection of clips; a layer picked in the picture drops the timeline's */
  const selectStageElement = React.useCallback((element: StageElement | null, rowClipLocs?: readonly string[]) => {
    setStageElement(element);
    if (element) setInspectorContent('selection');
    if (element && element.kind !== 'clip') setInspectorOpen(true);
    if (rowClipLocs) {
      const cues = rowClipLocs.flatMap((loc) => { const cue = cueOf(loc); return cue ? [cue] : []; });
      const src = cues[0]?.src;
      const next = src && cues.every((c) => c.src === src) ? { src, ids: new Set(cues.map((c) => c.id)) } : null;
      const now = captionSelectionNow();
      if (next?.src !== now?.src || next?.ids.size !== now?.ids.size || [...(next?.ids ?? [])].some((id) => !now?.ids.has(id))) {
        fromTimeline.current = true;
        setCaptionSelection(next);
      }
      if (next && cues.length === rowClipLocs.length && !element) showCaptionLook();
      setSelectedLocs(rowClipLocs);
      return;
    }
    setSelectedLocs(element?.kind === 'clip' && element.clipLoc ? [element.clipLoc] : []);
  }, [setSelectedLocs, showCaptionLook]);

  /* ── the app Studio is embedded in (lib/host.ts): what the person points at, handed to it; what it asks to be shown ── */
  const hostPanel = useHostPanel();
  /* an app that hosts Studio can keep the media in a drawer of its own panel (window.openfilmHost panel.assets): no
     left pane then, the viewer first on the left */
  const hostAssets = hostPanel?.assets ?? null;
  const workspaceLayout: WorkspaceLayout = { ...workspacePrefs, chat: hostPanel?.open ?? workspacePrefs.chat,
    chatWidth: hostPanel?.preferredWidth ?? workspacePrefs.chatWidth };
  const restoringHost = React.useRef(false);
  const applyHostWorkspace = (next: WorkspaceLayout) => {
    const native = studioHost?.panel;
    hostPanel?.setPlacement({ side: next.chatSide, libraryDock: next.libraryDock });
    hostPanel?.setOpen(next.chat);
    if (native?.preferredWidth !== next.chatWidth) hostPanel?.setWidth(next.chatWidth, true);
    if (native?.assets?.open !== next.assets) hostAssets?.setOpen(next.assets);
  };
  const hostApplyRef = React.useRef(applyHostWorkspace); hostApplyRef.current = applyHostWorkspace;
  // Changing mode restores its own profile before accepting new changes from the native chat.
  React.useLayoutEffect(() => {
    const next = workspacePrefs;
    restoringHost.current = true;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      try { hostApplyRef.current(next); }
      finally { restoringHost.current = false; }
    });
    return () => { live = false; restoringHost.current = false; };
  }, [workspacePage, workspacePrefs.chat, workspacePrefs.assets, workspacePrefs.chatWidth, workspacePrefs.libraryDock, workspacePrefs.chatSide]);
  React.useEffect(() => {
    const native = studioHost?.panel;
    if (!hostPanel || !native || restoringHost.current) return;
    // A profile can already match the host and produce no change event. Read the current host, not an older render's
    // snapshot, so a later drag is never mistaken for an acknowledgement of that profile.
    updateWorkspace({ chat: native.open, chatWidth: native.preferredWidth ?? hostPanel.preferredWidth,
      ...(hostAssets && native.assets ? { assets: native.assets.open } : {}) });
  }, [hostPanel?.open, hostPanel?.preferredWidth, hostAssets?.open, workspacePage, updateWorkspace]);
  const applyWorkspace = (next: WorkspaceLayout) => {
    if (next.page !== workspacePage) return;
    if (next.libraryDock === 'chat' && !next.chat && hostAssets) next = { ...next, assets: false };
    updateWorkspace(next); applyHostWorkspace(next);
  };
  const resetWorkspace = () => applyWorkspace(defaultWorkspace(workspacePage));
  /* A preset belongs to its own page. The profile is written directly (update honours patch.page), then the UI
     follows; validation throws before anything is written, and the reason is shown instead of a silent fallback. */
  const applyPreset = React.useCallback((id: WorkspacePresetId) => {
    try {
      const preset = presetOf(id);
      const layout = layoutFromPreset(id);
      commitWorkspace({ ...layout, page: preset.basePage });
      if (preset.basePage === workspacePage) applyHostWorkspace(layout);
      else showPage(preset.basePage);
    } catch (err) {
      toast.showError(`${t('layout.presetRejected')} ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [commitWorkspace, workspacePage, showPage, toast, t]);
  /* a page that allows no dock panels (the AI page draws its own columns over the panes) has no dock layout to
     edit: the menu's button is off there, and this is the one place a tree would be made for it */
  const beginLayoutEdit = () => {
    if (!dockPanels(workspacePage).length) return;
    layoutDraft.begin({ ...workspaceLayout, tree: workspaceLayout.tree ?? defaultDockTree({ ...workspaceLayout, chatWidth:hostPanel?.width || workspaceLayout.chatWidth, inspectorWidth:inspectorShownWidth, layersWidth:layersShown ? layersShownWidth : layersWidth }, timelineShownHeight) });
  };
  const cancelLayoutEdit = () => { layoutDraft.close(); applyHostWorkspace(storedWorkspace); };
  const finishLayoutEdit = () => { const next = layoutDraft.draft; if (!next) return; layoutDraft.close(); commitWorkspace(next); applyHostWorkspace(next); };
  const chatBounds = freeGeometry?.panels.chat ?? null;
  const boundsKey = JSON.stringify(chatBounds);
  React.useLayoutEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) studioHost?.panel?.setBounds?.(chatBounds); });
    return () => { live = false; };
  }, [boundsKey]);
  React.useEffect(() => () => studioHost?.panel?.setBounds?.(null), []);
  const dockOf = (layout: WorkspaceLayout) => {
    const active = layout.page === workspacePage && !layout.tree ? hostPanel : null;
    return workspaceGeometry({ ...layout, chat: active?.open ?? layout.chat,
      libraryDock: !hostAssets && layout.libraryDock === 'chat' ? 'left' : layout.libraryDock },
      workspaceViewport, active?.width ?? (hostPanel && layout.chat ? workspaceChatWidth(workspaceViewport.width, layout.chatWidth) : 0));
  };
  const editDock = dockOf(editPrefs);
  const canvasDock = dockOf(canvasPrefs);
  const dockGeometry = canvasOpen ? canvasDock : editDock;
  const chatWidth = dockGeometry.inset[workspacePrefs.chatSide];
  const chatLibraryRect = chatBounds ?? { left: workspacePrefs.chatSide === 'right' ? workspaceViewport.width - chatWidth : 0,
    top: HOST_PANEL_TOP, width: chatWidth, height: workspaceViewport.height - HOST_PANEL_TOP };
  const independentLibrary = workspacePrefs.libraryDock !== 'chat' || !hostAssets;
  /* in its own window the pane is open because that window is the panel; the layout preference is not written from
     there — doing so would put a second copy back into the main window and keep its column */
  const libraryOpen = satellitePanel === 'library' ? true : independentLibrary ? assetsPaneOpen : Boolean(hostAssets?.open);
  const openLibrary = (open: boolean) => { updateWorkspace({ assets: open }); hostAssets?.setOpen(open); };
  /* 单一外部音频请求：抽屉打开后按 `n` 消费一次即清掉，抽屉重开不会重复应用旧请求 */
  React.useEffect(() => {
    if (audioRequest) openLibrary(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioRequest]);
  React.useEffect(() => {
    if (audioRequest && libraryOpen) setAudioRequest(null);
  }, [audioRequest, libraryOpen]);
  const insetStyle = ({ inset }: typeof dockGeometry): React.CSSProperties => ({ marginLeft: inset.left, marginRight: inset.right, marginBottom: inset.bottom });
  const layersRoom = rowWidth - (inspectorShown ? inspectorShownWidth : 0) - MIN_VIEWER - 16;
  const layersShownWidth = editFree?.panels.layers?.width ?? (rowWidth ? Math.min(layersWidth, layersRoom) : layersWidth);
  const layersFit = Boolean(editFree) || !rowWidth || layersShownWidth >= 180;
  const layersShown = layersPaneOpen && layersFit;
  /* the media pane shows the project's media, or Saved (lib/saved): the same pane, the button beside Upload switches */
  const [mediaScope, setMediaScope] = React.useState<MediaScope>(() => MEDIA_SCOPE.current);
  const switchMedia = React.useCallback((next: MediaScope) => { MEDIA_SCOPE.current = next; setMediaScope(next); }, []);
  const [revealMedia, setRevealMedia] = React.useState<{ path: string; seq: number; highlight: boolean; done?: boolean } | null>(null);
  const mediaRevealed = React.useCallback((seq: number) => {
    setRevealMedia((request) => request?.seq === seq && !request.done ? { ...request, done: true } : request);
  }, []);
  /* the drawer's media: only the project's own; what it took from the library (lib/library fromLibrary) is shown in
     the library's own category, tried there without being listed here */
  const libraryIndex = useLibraryIndex();
  /* the library's templates, for one to take another's place (TemplateSection) */
  const templateItemsRef = React.useRef<LibraryItem[]>([]);
  templateItemsRef.current = (libraryIndex?.items ?? []).filter((i) => i.cat === 'template' && i.kind === 'group');
  const scopedListing = React.useMemo(() => {
    if (!listing || mediaScope === 'saved') return listing;
    const keep = (f: { path: string }) => f.path === revealMedia?.path || !fromLibrary(f.path, libraryIndex?.items ?? null);
    return { ...listing, files: listing.files.filter(keep), pages: listing.pages.filter(keep) };
  }, [listing, mediaScope, libraryIndex, revealMedia?.path]);
  const savedListing = useSavedListing(mediaScope === 'saved');
  const savedImport = React.useCallback((files: File[], into: string, onProgress: ImportProgress) => {
    /* in the app a dropped file's path is known: copied on this computer, not sent through the page */
    const paths = files.map((file) => studioHost?.folders?.pathOf(file) ?? '');
    if (paths.length && paths.every(Boolean)) return savedActions.bring(paths, into);
    return savedActions.upload(files, into, onProgress, t('assets.uploadFailed'));
  }, [t]);
  /* `inDrawer`: in the assets drawer, whose side bar switches between the project's media and Saved */
  const requestCanvasFiles = async (path: string, saved = false) => {
    try {
      let paths = [path];
      if (saved) {
        const taken = await api.takeSaved(projectId, path);
        paths = 'path' in taken ? [taken.path] : 'clip' in taken ? [taken.clip.src] : taken.clips.map(item => item.clip.src);
      }
      setCanvasAddFiles({ paths: [...new Set(paths)], n: performance.now() });
    } catch (error) { toast.showError(error instanceof Error ? error.message : String(error)); }
  };
  const mediaPool = (inDrawer = false) => (mediaScope === 'saved' ? (
    <MediaPool
      key="saved"
      projectId={SAVED}
      listing={savedListing}
      sources={savedSources}
      selectedPath={pickedSaved ? pickedMedia?.path ?? null : null}
      onSelectFile={(file) => { pickMedia(file); setPickedSaved(Boolean(file)); }}
      onImport={savedImport}
      onMove={savedActions.move}
      onDelete={savedActions.remove}
      onNewFolder={savedActions.newFolder}
      onReveal={savedActions.reveal}
      onPick={onPick}
      onBring={(paths, into) => savedActions.bring(paths, into)}
      links={false}
      scope="saved"
      onScope={inDrawer ? undefined : switchMedia}
      onAdd={(file) => { if (canvasOpen) void requestCanvasFiles(file.path, true); else void placeSaved(file, { atPlayhead: true }); }}
    />
  ) : (
    <MediaPool
      key={mediaScope}
      projectId={projectId}
      listing={inDrawer ? scopedListing : listing}
      sources={mediaSources}
      usedSrcs={usedSrcs}
      selectedPath={pickedSaved ? null : pickedMedia?.path ?? null}
      onSelectFile={pickMedia}
      onImport={onImport}
      onMove={onMove}
      onMoveCheck={onMoveCheck}
      onDelete={onDelete}
      onExtractAudio={onExtractAudio}
      onCutout={onCutout}
      onSetCover={onSetCover}
      onNewFolder={onNewFolder}
      onDropClips={dropClipsForAssets}
      onReveal={reveal}
      onPick={onPick}
      onBring={onBring}
      computer={studioHost?.computerSearch ?? null}
      onRelink={onRelink}
      onCollect={onCollect}
      onSave={saveFiles}
      scope="project"
      onScope={inDrawer ? undefined : switchMedia}
      {...(studioHost?.refer ? { fileRef: refOfFile, onRefer: studioHost.refer } : {})}
      reveal={revealMedia}
      onRevealed={mediaRevealed}
      shown={libraryOpen}
      litPath={chatPoint?.file ?? null}
      onAdd={(file) => { if (canvasOpen) void requestCanvasFiles(file.path); else void addMedia(file, { atPlayhead: true }); }}
    />
  ));
  /* the range marked on the timeline (⇧-drag on the ruler, I and O): Studio's, told to the app with the selection */
  const [markedRange, setMarkedRange] = React.useState<FilmRange | null>(null);
  /* Clicking a range in chat briefly points it out, separately from the editing selection. */
  const [flashRange, setFlashRange] = React.useState<FilmRange | null>(null);
  React.useEffect(() => {
    if (!flashRange) return;
    const timer = setTimeout(() => setFlashRange(null), 1200);
    return () => clearTimeout(timer);
  }, [flashRange]);
  rangeNowRef.current = markedRange;
  /* the film's stage, for boxes in stage px (film.html's, set below with the picture) */
  const stageRef = React.useRef({ w: 1920, h: 1080 });

  /* ── S3: drops made while the agent writes film.html wait here, and are applied in order once the turn ends ── */
  const knownMedia = React.useCallback((path: string) => [...(rawListing?.files ?? []), ...(rawListing?.pages ?? [])].some((f) => f.path === path), [rawListing]);
  const stageReason = (problem: StageProblem) => agentText(
    problem === 'missing-media' ? 'queueMissingMedia'
      : problem === 'missing-track' ? 'queueMissingTrack'
        : problem === 'locked-track' ? 'queueLockedTrack'
          : problem === 'bad-time' ? 'queueBadTime'
            : problem === 'external' ? 'queueExternal' : 'queueNotClip');
  /** A drop while locked joins the queue instead of writing film.html; nothing of it is lost. */
  const queueDrop = React.useCallback((file: ResourceDragItem, target: AssetDropTarget, atMs: number, hit?: AssetLaneHit | null, askedEdit?: EditMode): Promise<string | null> => {
    if (!structureLocked) return dropAsset(file, target, atMs, hit, askedEdit);
    const kept = stageDrop(file, target, atMs, timelineTracks, knownMedia);
    if ('problem' in kept) { toast.show(stageReason(kept.problem)); return Promise.resolve(null); }
    setStaged((all) => [...all, kept.item]);
    setStagedProblems((all) => { const next = new Map(all); next.delete(kept.item.id); return next; });
    toast.show(agentText('queueQueued'));
    return Promise.resolve(null);
  }, [structureLocked, dropAsset, timelineTracks, knownMedia, toast, agentText]);
  /** The dry run first; only a batch with no problem is written, as one edit and one rev. */
  const applyStaged = React.useCallback(async (ids?: string[]) => {
    if (structureLocked) { lockNote(); return; }
    const chosen = ids ? staged.filter((one) => ids.includes(one.id)) : staged;
    if (!chosen.length) { toast.show(agentText('queueEmpty')); return; }
    const checks = checkStaged(chosen, { known: knownMedia, tracks: timelineTracks });
    const bad = new Map(checks.flatMap((c) => (c.problem ? [[c.item.id, c.problem] as const] : [])));
    if (bad.size) {
      setStagedProblems(bad);
      const first = checks.find((c) => c.problem);
      if (first?.problem) toast.showError(stageReason(first.problem));
      return;
    }
    const failed = await edit(stagedOps(chosen, stageRef.current), 'history.stepDrop');
    if (failed) { toast.showError(failed); return; }
    setStaged((all) => all.filter((one) => !chosen.some((c) => c.id === one.id)));
    setStagedProblems(new Map());
    toast.show(agentText('queueApplied'));
    if (!ids) setQueueOpen(false);
  }, [staged, knownMedia, timelineTracks, edit, toast, agentText, structureLocked, lockNote]);
  const discardStaged = React.useCallback((ids?: string[]) => {
    setStaged((all) => (ids ? all.filter((one) => !ids.includes(one.id)) : []));
    setStagedProblems(new Map());
    if (!ids) setQueueOpen(false);
  }, []);
  /* the turn ended: the person says what of the queue goes in (a confirmation, not an automatic write) */
  const wasWorking = React.useRef(agentWorking);
  React.useEffect(() => {
    if (wasWorking.current && !agentWorking && staged.length) setQueueOpen(true);
    wasWorking.current = agentWorking;
  }, [agentWorking, staged.length]);

  /* a clip's reference shows its own frame, asked by its file's version: set with the thumbnails below, read through a
     ref (the menus' callbacks outlive the render they were made in, and the versions come later) */
  const refSource = React.useRef<ClipFrameSource>({ projectId });
  const refOfBlock = (b: TimelineBlock) => clipRef(b, refSource.current);
  /* a layer where it is drawn now: the picture reports the thing in hand (geometryStore) once it has measured it */
  const refOfLayer = (el: StageElement): StudioRef => {
    const g = geometryStore.get();
    const box: StageBox | null = g?.kind === 'layer' && g.loc === el.loc ? { x: g.x, y: g.y, w: g.w, h: g.h } : null;
    return layerRef(el, { projectId: refSource.current.projectId, ms: timeRef.current, box, stage: stageRef.current });
  };
  const layerPicked = (el: StageElement | null): el is StageElement => Boolean(el && el.kind !== 'clip' && !el.isMgOuter);
  /* the caption cues picked (on their track's row, or on the picture): each a reference as a subtitle line is */
  const captionPick = useCaptionSelection();
  const pickedCaptionRefs = (): StudioRef[] => {
    const sel = captionSelectionNow();
    const vtt = sel ? captionTrackNow(projectId, sel.src) : null;
    if (!sel || !vtt) return [];
    return vtt.cues.flatMap((c, i) => (sel.ids.has(c.id)
      ? [subtitleRef(projectId, { startMs: Math.round(c.start * 1000), durMs: Math.round((c.end - c.start) * 1000), text: cuePlain(c.text).trim() }, { index: i + 1 })]
      : []));
  };
  /** A thing in hand on the picture as a reference: a whole clip as its block is, a layer where it is drawn. */
  const refOfStagePick = (pick: StagePick): StudioRef | null => {
    const el = pick.element;
    if (el.kind === 'clip' || el.isMgOuter) {
      const block = el.clipLoc ? blocksRef.current.find((b) => b.loc === el.clipLoc) : undefined;
      return block ? refOfBlock(block) : null;
    }
    return layerRef(el, { projectId: refSource.current.projectId, ms: timeRef.current, box: pick.box, stage: stageRef.current });
  };
  /**
   * What ⌘L references: the caption cues picked, else the layer picked in the picture (each of several), else each
   * clip selected and the range, else the moment.
   */
  const selectedRefs = (): StudioRef[] => {
    const lines = pickedCaptionRefs();
    if (lines.length) return lines;
    const el = stageElementRef.current;
    if (layerPicked(el)) return [refOfLayer(el)];
    const layers = stageControl.current?.picked() ?? [];
    if (layers.length > 1) return layers.flatMap((p) => refOfStagePick(p) ?? []);
    const refs = selectedClips.map(refOfBlock);
    if (markedRange) refs.push(rangeRef(projectId, markedRange, blocksRef.current));
    if (refs.length) return refs;
    return [momentRef(projectId, timeRef.current)];
  };
  const hostSelection = studioHost?.onSelection;
  React.useEffect(() => {
    if (!hostSelection) return undefined;
    const timer = setTimeout(() => {
      const refs: StudioRef[] = selectedClips.map(refOfBlock);
      if (layerPicked(stageElement)) refs.push(refOfLayer(stageElement));
      refs.push(...pickedCaptionRefs());
      hostSelection({ projectId, time: Math.round(timeMs) / 1000, refs, range: markedRange ? { start: Math.round(markedRange.startMs) / 1000, end: Math.round(markedRange.endMs) / 1000 } : null, stage: stageRef.current });
    }, 80);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostSelection, projectId, timeMs, selectedClips, stageElement, markedRange, captionPick]);
  /* a box the app shows on the picture (show-box), flashed there */
  const [flashBox, setFlashBox] = React.useState<{ box: StageBox; seq: number } | null>(null);
  /* what the app's chat points at (lib/chat-marks): the pill hovered there, the references of the message being written */
  const [chatRef, setChatRef] = React.useState<StudioRef | null>(null);
  const [draftMarks, setDraftMarks] = React.useState<DraftMarks>(NO_DRAFT);
  /** Find a file in Assets; the canvas points it out without replacing the editing selection. */
  const showFile = (path: string, highlight = false) => {
    const file = listing ? [...listing.pages, ...listing.files].find((f) => f.path === path) : undefined;
    if (!file) return;
    openLibrary(true);
    switchMedia('project');
    if (!highlight) {
      if (canvasOpen) {
        setPickedMedia(file);
        setPickedSaved(false);
      } else pickMedia(file);
    }
    setRevealMedia((cur) => ({ path: file.path, seq: (cur?.seq ?? 0) + 1, highlight }));
  };
  const hostCommands = React.useRef<(command: StudioCommand) => void>(() => {});
  hostCommands.current = (command) => {
    if (command.type === 'highlight') { setChatRef(command.ref ?? null); return; }
    if (command.type === 'draft-refs') { setDraftMarks(draftMarksOf(Array.isArray(command.refs) ? command.refs : [])); return; }
    if (command.type === 'settings') { setSettingsOpen(command.section === 'providers' ? 'models' : command.section ?? 'agents'); return; }
    if (command.type === 'show-examples') {
      /* a skill: the library's skills, on Discover or on its page; an example: the projects window's examples */
      const open = command.open;
      if (open?.kind === 'discover' || open?.kind === 'skill') {
        setSkillsShown({ ...(open.kind === 'skill' ? { name: open.name } : {}), n: Date.now() });
        openLibrary(true);
      } else setProjectsOpen({ example: open?.kind === 'example' ? open.id : undefined });
      return;
    }
    if (command.type === 'seek' && Number.isFinite(command.time)) { pause(); seek(command.time * 1000); return; }
    if ((command.type === 'show-range' || command.type === 'show-subtitle') && Number.isFinite(command.start) && Number.isFinite(command.end)) {
      /* a subtitle's span marked, the playhead at its start */
      const startMs = Math.max(0, Math.min(command.start, command.end) * 1000);
      const endMs = Math.max(command.start, command.end) * 1000;
      if (command.type === 'show-range') {
        if (endMs > startMs) setFlashRange({ startMs, endMs });
        pause();
        seek(startMs);
        return;
      }
      if (endMs > startMs) setMarkedRange({ startMs, endMs });
      pause();
      seek(startMs);
      return;
    }
    if (command.type === 'show-box' && Number.isFinite(command.time) && command.box) {
      pause();
      seek(command.time * 1000);
      setFlashBox((cur) => ({ box: command.box, seq: (cur?.seq ?? 0) + 1 }));
      return;
    }
    if (command.type === 'show-track') {
      /* the track's clips selected: the timeline frames them, the inspector shows them */
      const keys = blocksRef.current.filter((b) => b.loc && parseFilmDocLoc(b.loc)?.track === command.track).map((b) => b.clipId ?? b.id);
      if (!keys.length) return;
      setStageElement(null);
      setSelectedKeys(keys);
      return;
    }
    if (!CANVAS_HIDDEN && command.type === 'show-node' && typeof command.id === 'string') { setCanvasOpen(true); setCanvasFocus({ id: command.id, n: Date.now() }); return; }
    if (command.type === 'show-file') { showFile(command.path); return; }
    if (command.type !== 'select-clip') return;
    const block = blocksRef.current.find((b) => (command.id && b.clipId === command.id) || (command.loc && b.loc === command.loc));
    if (!block) return;
    setStageElement(null);
    setSelectedKeys([block.clipId ?? block.id]);
    if (command.seek) { pause(); seek(block.startMs); }
  };
  React.useEffect(() => { studioHost?.onCommand?.((command) => hostCommands.current(command)); }, []);
  const chatPoint = React.useMemo(() => chatPointOf(chatRef), [chatRef]);
  const timelineChat = React.useMemo(() => ({
    clip: chatPoint?.clip ?? null, track: chatPoint?.track ?? null, span: chatPoint?.span ?? null, draft: draftMarks,
  }), [chatPoint, draftMarks]);
  /* on the picture: the hovered clip's box while it shows at the playhead, a hovered layer's or region's box and the
     message's numbered ones when the picture is of their moment */
  const chatOnPicture = ((): PictureMarks => {
    const hovered = chatRef?.kind === 'clip' && chatPoint?.clip
      ? blocksRef.current.find((b) => sameClip(chatPoint.clip!, { clipId: b.clipId, loc: b.loc }))
      : undefined;
    const showing = hovered?.loc && (hovered.kind === 'mg' || hovered.kind === 'video') && timeMs >= hovered.startMs && timeMs < hovered.endMs;
    return { clipLoc: showing ? hovered.loc! : null, box: boxNow(chatPoint?.box, timeMs), numbered: draftBoxesAt(draftMarks, timeMs) };
  })();
  /* what the pointer is over, told to the app (its chat lights the pills that point at it) */
  const hostHover = studioHost?.onHover;
  const hoverBlock = React.useCallback((b: TimelineBlock | null) => hostHover?.(b ? refOfBlock(b) : null), [hostHover]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoverLayer = React.useCallback((hit: { element: StageElement; box: StageBox } | null) => {
    hostHover?.(hit ? layerRef(hit.element, { projectId: refSource.current.projectId, ms: timeRef.current, box: hit.box, stage: stageRef.current }) : null);
  }, [hostHover]);
  React.useEffect(() => () => hostHover?.(null), [hostHover]);

  const editStageOverride = React.useCallback(async (
    element: StageElement, rawPatch: OverrideGeometry | null, allCopies = false, pivot?: OverridePivot,
  ): Promise<string | null> => {
    const patch = rawPatch && pivot && stageControl.current ? await stageControl.current.previewOverride(element, rawPatch, pivot) : rawPatch;
    /* the blocks written inside a line keep their place and look: their overrides go with it, one edit */
    const riders = await stageControl.current?.riders(element, patch) ?? [];
    /* the film read after the last wait and written with nothing between: an edit made meanwhile is in it, and kept */
    const doc = filmRef.current as unknown as FilmDoc | null;
    const found = doc ? pageClipOf(doc, element) : null;
    const target = layerTarget(element, allCopies);
    if (!found || !target) return t('timeline.editFail');
    let next = nextOverrides(found.clip.overrides, target, patch);
    for (const r of riders) next = nextOverrides(next ?? undefined, { at: r.at, ...(r.n != null ? { n: r.n } : {}) }, r.patch);
    /* the panel shows the new numbers at once; refused, they go back */
    /* film-doc's public FilmOverride doesn't name src/anim/attrs yet; the writer (nextOverrides) does. */
    const now = next ? overrideOf(next, target) as (NonNullable<ReturnType<typeof overrideOf>> & { src?: string | null; anim?: OverrideAnim; attrs?: Record<string, string | null> }) | null : null;
    const before = element.override ?? null;
    setStageElement((el) => (el?.loc === element.loc ? { ...el, override: now ? {
      ...(now.t ? { t: now.t } : {}), ...(now.s != null ? { s: now.s } : {}), ...(now.r != null ? { r: now.r } : {}),
      ...(now.style ? { style: now.style } : {}), ...(now.lock ? { lock: true } : {}), ...(now.text != null ? { text: now.text } : {}),
      ...(now.src !== undefined && now.src !== null ? { src: now.src } : {}),
      ...(now.anim ? { anim: now.anim } : {}),
      ...(now.attrs ? { attrs: now.attrs } : {}),
    } as StageElement['override'] : null } : el));
    const failed = await editBlocks([{ loc: found.loc, prop: 'overrides', value: next as unknown as Record<string, unknown> | null }]);
    if (failed) {
      setStageElement((el) => (el?.loc === element.loc ? { ...el, override: before } : el));
      stageControl.current?.release(element);
    }
    /* a style taken away: the panel reads the page's own value again, once the picture has it */
    if (!failed && (patch === null || patch.style)) {
      window.setTimeout(() => {
        void stageControl.current?.describe(element).then((fresh) => {
          if (fresh) setStageElement((el) => (el?.loc === element.loc ? { ...el, style: fresh.style, ...(fresh.picture ? { picture: fresh.picture } : {}) } : el));
        });
      }, 120);
    }
    return failed;
  }, [editBlocks, t]);
  const editStageOverrideRef = React.useRef(editStageOverride);
  editStageOverrideRef.current = editStageOverride;
  /* several layers at once (moved, hidden, aligned together): one write, one undo step */
  const editStageOverrides = React.useCallback(async (list: ReadonlyArray<{ element: StageElement; patch: OverrideGeometry | null }>): Promise<string | null> => {
    const riders: Awaited<ReturnType<FilmStageControl['riders']>>[] = [];
    for (const { element, patch } of list) riders.push(await stageControl.current?.riders(element, patch) ?? []);
    /* read after the waits, as for one layer (editStageOverride) */
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc || !list.length) return t('timeline.editFail');
    const byClip = new Map<string, ReturnType<typeof nextOverrides>>();
    for (const [i, { element, patch }] of list.entries()) {
      const found = pageClipOf(doc, element);
      const target = layerTarget(element);
      if (!found || !target) continue;
      const prev = byClip.has(found.loc) ? byClip.get(found.loc) ?? undefined : found.clip.overrides;
      let next = nextOverrides(prev, target, patch);
      for (const r of riders[i]!) next = nextOverrides(next ?? undefined, { at: r.at, ...(r.n != null ? { n: r.n } : {}) }, r.patch);
      byClip.set(found.loc, next);
    }
    if (!byClip.size) return t('timeline.editFail');
    return editBlocks([...byClip].map(([loc, value]) => ({ loc, prop: 'overrides', value: value as unknown as Record<string, unknown> | null })));
  }, [editBlocks, t]);
  /* layers deleted (lib/layer-delete): in each clip a `display: none` entry for each, and every change or property
     that pointed only at them, or inside them, gone too (the stage tells which); one write, one undo step */
  const deleteLayers = React.useCallback(async (elements: readonly StageElement[]): Promise<string | null> => {
    type Clip = NonNullable<ReturnType<typeof pageClipOf>>['clip'];
    /* the layers by the clip they are in (its place in film.html) */
    const byClip = (doc: FilmDoc) => {
      const out = new Map<string, { clip: Clip; targets: OverrideTarget[] }>();
      for (const element of elements) {
        const found = pageClipOf(doc, element);
        const target = layerTarget(element);
        if (!found || !target) continue;
        const entry = out.get(found.loc) ?? { clip: found.clip, targets: [] };
        entry.targets.push(target);
        out.set(found.loc, entry);
      }
      return out;
    };
    const keyOf = (at: OverrideTarget) => JSON.stringify([at.at, at.n ?? null]);
    const asked = filmRef.current ? byClip(filmRef.current as unknown as FilmDoc) : null;
    if (!asked?.size) return t('timeline.editFail');
    /* per clip, where its changes and properties point that is only at the deleted layers or inside them */
    const gone = new Map<string, Set<string>>();
    for (const { clip, targets } of asked.values()) {
      const pointers = pointersOf(clip.overrides, propsOf(clip));
      const all = [...pointers.overrides, ...pointers.props].filter((at): at is OverrideTarget => at != null);
      const answer = await preview.current?.stage?.<boolean[]>('within', { clip: clip.id, of: targets, targets: all }) ?? [];
      gone.set(clip.id, new Set(all.filter((_, i) => answer[i] === true).map(keyOf)));
    }
    /* the film read again after asking: an edit kept meanwhile is not written over */
    const doc = filmRef.current as unknown as FilmDoc | null;
    const now = doc ? byClip(doc) : null;
    if (!now?.size) return t('timeline.editFail');
    const edits: ClipEdit[] = [];
    for (const [loc, { clip, targets }] of now) {
      const out = gone.get(clip.id) ?? new Set<string>();
      const isGone = (at: OverrideTarget | null) => Boolean(at && out.has(keyOf(at)));
      const props = propsOf(clip);
      const pointers = pointersOf(clip.overrides, props);
      const overrides = withDeleted(clip.overrides, targets, pointers.overrides.map(isGone));
      edits.push({ loc, prop: 'overrides', value: overrides as unknown as Record<string, unknown> | null });
      const kept = propsWithoutDeleted(props, pointers.props.map(isGone));
      if (kept.length !== props.length) edits.push({ loc, prop: 'props', value: propsAttr(kept) });
    }
    const failed = await editBlocks(edits);
    /* refused (a locked track), what is in hand stays in hand */
    if (!failed) {
      setStageElement((el) => (el && elements.some((x) => x.loc === el.loc && x.clipId === el.clipId) ? null : el));
      stageControl.current?.letGo(elements);
    }
    return failed;
  }, [editBlocks, t]);
  const editStageStyle = React.useCallback(async (loc: string, patch: StageElementStyle): Promise<string | null> => {
    const held = stageElementRef.current;
    if (!held?.clipLoc) return t('timeline.editFail');
    const clean: Record<string, string | number | null> = {};
    for (const [key, v] of Object.entries(patch)) clean[key] = v ?? null;
    /* kept with what holds the other layers where they are (a wider font would push the words beside it on) */
    const hold = await stageControl.current?.holdStyle(held, clean) ?? {};
    const message = await editStageOverrideRef.current(held, { style: { ...clean, ...hold } } as OverrideGeometry);
    if (!message) setStageElement((cur) => (cur && (cur.loc === loc || cur.loc?.split('#')[0] === loc) ? { ...cur, style: { ...cur.style, ...patch } } : cur));
    return message;
  }, [t]);
  /* "All like it": the style for every layer of its tag and classes, in each page clip that may have one
     (lib/similar-layers), read from the pages' own files */
  const similarClips = React.useCallback(async (element: StageElement): Promise<{ doc: FilmDoc; holds: Set<string> } | null> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc || !element.similar) return null;
    const srcs = [...new Set(pageClips(doc).map((c) => c.src))];
    const sources = await Promise.all(srcs.map((src) => fetch(`${folder}${src.split('/').map(encodeURIComponent).join('/')}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''), () => '')));
    return { doc, holds: new Set(srcs.filter((_, i) => pageMayHave(sources[i]!, element.similar!))) };
  }, [folder]);
  const countSimilar = React.useCallback(async (element: StageElement): Promise<number> => {
    const found = await similarClips(element);
    const own = found ? pageClipOf(found.doc, element)?.loc : undefined;
    return found ? pageClips(found.doc).filter((c) => c.loc === own || found.holds.has(c.src)).length : 0;
  }, [similarClips]);
  const editStageStyleSimilar = React.useCallback(async (element: StageElement, patch: StageElementStyle): Promise<string | null> => {
    const found = await similarClips(element);
    const own = found ? pageClipOf(found.doc, element) : null;
    if (!found || !own || !element.similar) return t('timeline.editFail');
    const clean: Record<string, string | number | null> = {};
    for (const [key, v] of Object.entries(patch)) clean[key] = v ?? null;
    const edits = similarEdits(found.doc, element.similar, clean, (src) => found.holds.has(src), own.loc);
    const message = await editBlocks(edits.map((e) => ({ loc: e.loc, prop: 'overrides', value: e.value as unknown as Record<string, unknown> | null })));
    if (!message) setStageElement((cur) => (cur && cur.loc === element.loc ? { ...cur, style: { ...cur.style, ...patch } } : cur));
    return message;
  }, [similarClips, editBlocks, t]);
  const previewStageStyle = React.useCallback((_loc: string, patch: StageElementStyle) => {
    const held = stageElementRef.current;
    if (held) stageControl.current?.previewStyle(held, patch);
  }, []);
  const previewStageText = React.useCallback((_loc: string, v: string) => {
    const held = stageElementRef.current;
    if (held) stageControl.current?.previewText(held, v);
  }, []);
  /* `on`: the element typed in, when it is known (typing in place); the inspector edits the one it shows. A double-click
     selects and types at once, so the element held may still be the one before: written to that, the edit failed */
  /* kept with what holds the other layers where they are (more words would push those beside them on): `hold`, worked
     out as the words were typed in place, else asked for now */
  const editStageText = React.useCallback(async (e: StageTextEdit, on?: StageElement, typedHold?: Record<string, string | null>): Promise<StageEditFailure | null> => {
    const held = on ?? stageElementRef.current;
    if (!held?.clipLoc) return { error: t('timeline.editFail') };
    const hold = typedHold ?? await stageControl.current?.holdStyle(held, {}, e.value) ?? {};
    stageControl.current?.previewText(held, e.value);
    const failed = await editStageOverrideRef.current(held, { text: e.value, ...(Object.keys(hold).length ? { style: hold } : {}) } as OverrideGeometry);
    if (failed) { stageControl.current?.previewText(held, e.expect); return { error: failed }; }
    setStageElement((el) => (el?.text?.loc === e.loc ? { ...el, text: { ...el.text, value: e.value }, label: e.value.slice(0, 40) } : el));
    return null;
  }, [t]);
  const previewStageOverride = React.useCallback((_loc: string, g: NodeOverride, pivot?: OverridePivot) => {
    const held = stageElementRef.current;
    if (held) void stageControl.current?.previewOverride(held, g as OverrideGeometry, pivot);
  }, []);
  const transformStageLayer = React.useCallback(
    (element: StageElement, g: LayerGeometry) => editStageOverride(element, { t: g.t, s: compactScale(g.s[0], g.s[1]), r: g.r }),
    [editStageOverride],
  );
  const transformStageLayers = React.useCallback((list: ReadonlyArray<{ element: StageElement; g: LayerGeometry }>) => {
    void editStageOverrides(list.map(({ element, g }) => ({ element, patch: { t: g.t, s: compactScale(g.s[0], g.s[1]), r: g.r } })))
      .then((failed) => { if (failed) toast.show(failed); });
  }, [editStageOverrides, toast]);
  const editStageTextInline = React.useCallback(async (element: StageElement, v: string, hold?: Record<string, string | null>) => {
    const text = element.text;
    if (!text) return t('timeline.editFail');
    const failed = await editStageText({ loc: text.loc, value: v, expect: text.value }, element, hold ?? {});
    if (failed) {
      setInlineTextFailure((cur) => ({ loc: text.loc, value: v, failure: failed, seq: (cur?.seq ?? 0) + 1 }));
      return failed.error;
    }
    setInlineTextFailure(null);
    setStageElement((el) => (el?.loc === element.loc && el.text ? { ...el, text: { ...el.text, value: v } } : el));
    return null;
  }, [editStageText, t]);
  const editClipsFromStage = React.useCallback(async (edits: StageClipEdit[]) => {
    const failed = await editBlocks(edits as unknown as ClipEdit[]);
    if (failed) toast.show(failed);
    return failed;
  }, [editBlocks, toast]);
  /* layers selected on the picture from here (several: together); `toggle`, each added or taken away, as a Shift-click */
  const selectStageLayers = React.useCallback((layers: FilmStageSelectRequest['layers'], toggle = false) => {
    setStageSelectRequest((cur) => ({ layers, ...(toggle ? { toggle } : {}), seq: (cur?.seq ?? 0) + 1 }));
  }, []);
  const selectStageParent = React.useCallback((loc: string, clipLoc?: string) => {
    selectStageLayers([{ loc, ...(clipLoc ? { clipLoc } : {}) }]);
  }, [selectStageLayers]);
  const selectStageClip = React.useCallback((clipLoc: string, toggle = false) => {
    /* a caption's row in Layers: its cue picked, as a click on it on the picture does */
    const cue = cueOf(clipLoc);
    if (cue) { setCaptionSelection({ src: cue.src, ids: new Set([cue.id]) }); showCaptionLook(); return; }
    setStageElement(null);
    setSelectedLocs([clipLoc], toggle);
  }, [setSelectedLocs, showCaptionLook]);
  /* a marquee on the picture around several clips: the timeline selects them */
  const selectStageClips = React.useCallback((locs: readonly string[]) => { setStageElement(null); setSelectedLocs([...locs]); }, [setSelectedLocs]);
  /* ── the Layers panel: its rows select on the picture, outline there, hide, lock and restack (overrides) ── */
  const [pointedLayer, setPointedLayer] = React.useState<{ clipId: string; loc: string } | null>(null);
  /* its rows selected: each layer of a group in hand, else the one layer */
  const layersSelected = React.useMemo((): { clipId?: string; loc: string | null }[] => {
    if (groupKey) return (JSON.parse(groupKey) as [string, string | null][]).map(([clipId, loc]) => ({ clipId, loc }));
    return stageElement && stageElement.kind !== 'clip' ? [{ ...(stageElement.clipId ? { clipId: stageElement.clipId } : {}), loc: stageElement.loc }] : [];
  }, [groupKey, stageElement]);
  /* the captions shown at the playhead, which the picture's stage does not list: each by its caption track's place */
  const layerCaptions = React.useMemo(() => timelineTracks.flatMap((tr) => (tr.captions && !tr.hidden && tr.docIndex != null
    ? tr.blocks.flatMap((b) => (b.cue && b.clipId && b.startMs <= timeMs && timeMs < b.endMs
      ? [{ clip: b.clipId, track: tr.docIndex!, selected: Boolean(cuePick?.src === b.cue.src && cuePick.ids.has(b.cue.id)) }] : []))
    : [])), [timelineTracks, timeMs, cuePick]);
  const askStage = React.useCallback(<T,>(op: string, args: object = {}): Promise<T | null> => (
    preview.current?.stage?.<T>(op, args) ?? Promise.resolve(null)
  ), []);
  const layerClipOf = React.useCallback((clipId: string) => {
    const b = blocksRef.current.find((x) => x.clipId === clipId);
    /* a thing of the library: one row, as it is one thing on the picture */
    /* a thing of the library by its name there (every emoji's page is emoji.html) */
    const item = b ? libraryItemOfClip(b.src) : null;
    return b ? {
      label: item ? nameOf(item.name, language) : b.title, kind: b.kind, ...(b.loc ? { loc: b.loc } : {}), ...(b.src ? { src: b.src } : {}),
      ...(isLibraryClip(b.src) ? { whole: true } : {}), ...(b.words != null ? { words: true } : {}),
    } : null;
  }, [language]);
  const selectLayerRows = React.useCallback((rows: readonly LayerSelection[]) => {
    const layers: FilmStageSelectRequest['layers'][number][] = [];
    const clipLocs: string[] = [];
    for (const { clipId, loc } of rows) {
      const clipLoc = blocksRef.current.find((b) => b.clipId === clipId)?.loc;
      if (!clipLoc) continue;
      if (loc == null) clipLocs.push(clipLoc);
      else layers.push({ loc, clipLoc });
    }
    setStageSelectRequest((cur) => ({ layers, clipLocs, seq: (cur?.seq ?? 0) + 1 }));
  }, []);
  const layerElement = (clipId: string, at: string, n: number | undefined, label: string): StageElement => (
    { kind: 'box', loc: n ? `${at}#${n}` : at, label, clipId, ...(n ? { instance: n } : {}) }
  );
  const toggleLayerRow = React.useCallback((clipId: string, row: LayerRow, what: 'hidden' | 'locked') => {
    const at = row.instance ? row.loc.slice(0, -`#${row.instance}`.length) : row.loc;
    const patch = what === 'hidden' ? { style: { visibility: row.hidden ? null : 'hidden' } } : { lock: !row.locked };
    void editStageOverrides([{ element: layerElement(clipId, at, row.instance, row.label), patch: patch as OverrideGeometry }]).then((f) => { if (f) toast.show(f); });
  }, [editStageOverrides, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const deleteLayerRow = React.useCallback((clipId: string, row: LayerRow) => {
    const at = row.instance ? row.loc.slice(0, -`#${row.instance}`.length) : row.loc;
    /* its outline on the picture goes with it */
    setPointedLayer(null);
    void deleteLayers([layerElement(clipId, at, row.instance, row.label)]).then((f) => { if (f) toast.show(f); });
  }, [deleteLayers, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a Layers row's right-click: the picture's own menu, its layer (or clip) taken in hand there first */
  const openLayerMenu = React.useCallback((target: { clipId: string; loc?: string }, at: { x: number; y: number }) => {
    /* a caption has no menu on the picture: the right-click picks it */
    if (isCueClip(target.clipId)) { selectStageClip(target.clipId); return; }
    const clipLoc = blocksRef.current.find((b) => b.clipId === target.clipId)?.loc;
    if (clipLoc) stageControl.current?.openMenu({ clipLoc, ...(target.loc != null ? { loc: target.loc } : {}) }, at);
  }, [selectStageClip]);
  const restackLayers = React.useCallback((clipId: string, edits: StageArrangeResult['edits']) => {
    void editStageOverrides(edits.map(({ target, style }) => ({ element: layerElement(clipId, target.at, target.n, target.at), patch: { style } as OverrideGeometry })))
      .then((f) => { if (f) toast.show(f); });
  }, [editStageOverrides, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const previewClip = React.useCallback((clipLoc: string, patch: Partial<MgTransform> | null) => clipPreviewRef.current?.(clipLoc, patch), []);
  const previewLook = React.useCallback((clipLoc: string, css: string | null) => lookPreviewRef.current?.(clipLoc, css), []);

  /* ── FX: state bridge preview is a UI bypass, painted through the existing onPreviewLook channel ── */
  React.useEffect(() => film.setFxPreview((loc, css, transient) => lookPreviewRef.current?.(loc, css, transient)), [film.setFxPreview]);
  const fxClipOf = React.useCallback((loc: string): Readonly<Record<string, unknown>> | null => {
    const at = parseFilmDocLoc(loc);
    if (!at) return null;
    const clip = filmRef.current?.tracks[at.track]?.clips[at.clip];
    return clip ? clip as unknown as Record<string, unknown> : null;
  }, []);
  /**
   * E-10: the effects on the film that the export cannot run, read from the document when the export dialog builds its
   * request. That dialog is modal, so the film does not change under it; reading at request time is what keeps the list
   * matching the film that is about to be exported. One entry per effect id.
   */
  const fxExportNotes = React.useCallback(() => {
    const doc = filmRef.current as unknown as { tracks?: { clips?: { fx?: EffectChain }[] }[] } | null;
    const chains = (doc?.tracks ?? []).flatMap((track) => (track.clips ?? []).map((clip) => chainOf({ fx: clip.fx })));
    return notesAcross(chains);
  }, []);
  /* E-10b: the same chains as CSS patches, read from the document when an export is asked for. composeFxCss is the one
     implementation the editor previews with, so the frames exported are the frames the person saw. */
  const fxExportCss = React.useCallback(() => {
    const doc = filmRef.current as unknown as Parameters<typeof fxCssForFilm>[0] | null;
    return doc ? fxCssForFilm(doc) : [];
  }, []);
  /* E-13: the keyframed effects as animations, read at request time like the patches above. A clip in this list carries
     no static patch, so the animation is the only thing that writes its properties. */
  const fxExportAnimations = React.useCallback(() => {
    const doc = filmRef.current as unknown as Parameters<typeof fxAnimationsForFilm>[0] | null;
    return doc ? fxAnimationsForFilm(doc) : [];
  }, []);
  /* An effect dropped on a clip was appended there, and the chain panel is asked to open that new card. It cannot reach
     that component's state, so the request travels in the actions object ProjectView already forwards — FilmInspector
     passes it through untouched — and the panel that honours it hands the ticket back. */
  const revealTicket = React.useRef(0);
  const [revealAsk, setRevealAsk] = React.useState<{ loc: string; nonce: number } | null>(null);
  const requestReveal = React.useCallback((loc: string) => {
    revealTicket.current += 1;
    const nonce = revealTicket.current;
    setRevealAsk({ loc, nonce });
    window.setTimeout(() => setRevealAsk((cur) => (cur && cur.nonce === nonce ? null : cur)), 1000);
  }, []);
  const keyframeClipOf = React.useCallback((block: TimelineBlock): ChannelClip | null => {
    const clip = block.clipId ? filmClipOf(block.clipId) : null;
    return clip ? { ...(clip as unknown as ChannelClip), id: clip.id } : null;
  }, [filmClipOf]);
  const commitKeyframeChannel = React.useCallback(async (block: TimelineBlock, channel: KeyframeChannel, historyKey = 'history.stepEdit'): Promise<string | null> => {
    const clip = keyframeClipOf(block);
    if (!clip?.id) return t('timeline.editFail');
    const written = withChannel(clip, filmRef.current?.keyframes, channel);
    if (!written) return t('timeline.editFail');
    const ops: Op[] = [];
    if (written.keyframes) ops.push({ op: 'keyframes', set: written.keyframes });
    const edits: PropEdit[] = Object.entries(written.clip)
      .filter(([key]) => key !== 'id')
      /* a cleared animation leaves no declarations: the attribute goes, an empty style is not a style */
      .map(([prop, value]) => ({ clip: clip.id!, prop, value: (prop === 'style' && value === '' ? null : value) as never }));
    if (edits.length) ops.push({ op: 'props', edits });
    return ops.length ? edit(ops, historyKey) : null;
  }, [keyframeClipOf, edit, t]);
  keyframeCommitRef.current = commitKeyframeChannel;
  /* the inspector's parameter diamonds: the clip behind a location, the film's keyframes, the playhead, one write */
  const paramKeyframes = React.useMemo<ParamKeyframeHost>(() => ({
    keyframes: film.film?.keyframes,
    clipOf: (loc) => {
      const block = blocksRef.current.find((item) => item.loc === loc);
      return block ? keyframeClipOf(block) : null;
    },
    filmSeconds: timeMs / 1000,
    commit: (loc, channel) => {
      const block = blocksRef.current.find((item) => item.loc === loc);
      if (!block) return;
      void keyframeCommitRef.current(block, channel).then((err) => { if (err) toast.showError(err); });
    },
    clear: (loc, channel) => {
      const block = blocksRef.current.find((item) => item.loc === loc);
      const clip = block ? keyframeClipOf(block) : null;
      if (!clip?.id) return;
      /* a volume curve is a field with no empty form: clearing it takes the attribute away, one undo */
      if (channel.kind === 'volume') {
        void edit([{ op: 'props', edits: [volumeCurveEdit(clip.id, null)] }], 'history.stepEdit')
          .then((err) => { if (err) toast.showError(err); });
        return;
      }
      void keyframeCommitRef.current(block!, { ...channel, points: [] }).then((err) => { if (err) toast.showError(err); });
    },
    seek: (sec) => seek(sec * 1000),
  }), [film.film, keyframeClipOf, timeMs, seek, toast, edit]);
  const fxActions: FxPanelActions = React.useMemo(() => ({
    getChain: film.fx.getChain,
    commitChain: film.fx.commitChain,
    addEffect: (loc, effectId) => { film.fx.addEffect(loc, effectId); recordRecentEffect(effectId); },
    addEffectAt: (loc, effectId, index, id) => { film.fx.addEffectAt(loc, effectId, index, id); recordRecentEffect(effectId); },
    removeEffect: film.fx.removeEffect,
    toggleEffect: film.fx.toggleEffect,
    resetEffect: film.fx.resetEffect,
    reorderEffects: film.fx.reorderEffects,
    previewFx: film.fx.previewFx,
    time: () => player.current.time(),
    seekTo: (sec: number) => seek(sec * 1000),
    setKeyframe: film.fx.setKeyframe,
    removeKeyframe: film.fx.removeKeyframe,
    setKeyframeEasing: film.fx.setKeyframeEasing,
    setParamAnimation: film.fx.setParamAnimation,
    clearKeyframes: film.fx.clearKeyframes,
    fixedEdit: film.commitFixed,
    keyframeClip: (loc) => {
      const block = blocksRef.current.find((item) => item.loc === loc);
      return block ? keyframeClipOf(block) : null;
    },
    commitKeyframe: (loc, channel) => {
      const block = blocksRef.current.find((item) => item.loc === loc);
      if (block) void commitKeyframeChannel(block, channel).then((err) => { if (err) toast.showError(err); });
    },
    getPresets: film.fx.getPresets,
    savePreset: film.fx.savePreset,
    applyPreset: film.fx.applyPreset,
    deletePreset: film.fx.deletePreset,
    renamePreset: film.fx.renamePreset,
    revealLast: revealAsk,
    revealLastDone: (nonce: number) => setRevealAsk((cur) => (cur && cur.nonce === nonce ? null : cur)),
  }), [film.fx, film.commitFixed, revealAsk, seek, keyframeClipOf, commitKeyframeChannel, toast]);
  /**
   * An effect dragged out of the catalogue and let go on a timeline clip (E-08, R5): appended to the end of that clip's
   * chain — one `addEffect`, one edit, one undo. The clip is picked and its chain opened, and the chain panel is asked to
   * open the new card. The medium is checked again here (the timeline's cursor check decided the highlight) so an effect
   * that does not suit the clip can never be written.
   */
  const dropEffectOnClip = React.useCallback((loc: string, effectId: string) => {
    const clip = fxClipOf(loc);
    if (!clip) return;
    const kind = filmClipKind(typeof clip.src === 'string' ? clip.src : '');
    if (!canAddEffectTo(effectId, kind)) return;
    const block = blocksRef.current.find((b) => b.loc === loc);
    if (block) setSelectedKeys([block.clipId ?? block.id]);
    setStageElement(null);
    setInspectorOpen(true);
    openSection('fx-chain');
    film.fx.addEffect(loc, effectId);
    recordRecentEffect(effectId);
    requestReveal(loc);
  }, [fxClipOf, setSelectedKeys, setStageElement, setInspectorOpen, film.fx, requestReveal]);
  /* Switching selection drops a draft preview: the picture must not keep a look the film does not have. */
  const fxShownLoc = selectedBlocks[0]?.loc ?? null;
  const fxLastLoc = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (fxLastLoc.current && fxLastLoc.current !== fxShownLoc) film.fx.previewFx(fxLastLoc.current, null);
    fxLastLoc.current = fxShownLoc;
  }, [fxShownLoc, film.fx.previewFx]);
  /* The selected chain is painted after every committed change. A paused keyframed chain reads the playhead; a static
     chain keeps its look while playing, while an animated one is repainted by the frame loop below.
     M3-8: the comparison's "before" side asks for no chain at all — the painter puts the clip's committed style back,
     which is a view and never an edit. */
  React.useEffect(() => {
    if (!fxShownLoc) return;
    const chain = film.fx.getChain(fxShownLoc);
    const animated = chainHasKeyframes(chain);
    if (playing && animated) return;
    film.fx.previewFx(fxShownLoc, compareView === 'before' ? null : chain, playing ? undefined : timeMs / 1000, playing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxShownLoc, playing ? undefined : timeMs, playing, film.rev, compareView]);
  /*
   * E-13, playing: the same read, one paint per displayed frame, so an animated parameter moves while the player runs
   * instead of freezing at the frame Play was pressed on. The look is painted transiently — not recorded as a live
   * edit — and the effect above repaints the exact frame the player stops on.
   */
  React.useEffect(() => {
    if (!fxShownLoc || !playing) return undefined;
    const chain = film.fx.getChain(fxShownLoc);
    if (!chainHasKeyframes(chain)) return undefined;
    let frame = 0;
    let last = 0;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      /* ~30 fps: enough for the eye, half the stage repaints a 60 Hz player would ask for */
      if (now - last < 33) return;
      last = now;
      film.fx.previewFx(fxShownLoc, compareView === 'before' ? null : chain, player.current.time(), true);
    };
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      /* stopping hands the picture back; the paused effect then paints the frame it stopped on */
      film.fx.previewFx(fxShownLoc, null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxShownLoc, playing, film.rev, compareView]);
  /* the inspector's Crop: crop mode on the picture, for the video or still in hand there */
  const startStageCrop = React.useCallback(() => { stageControl.current?.startCrop(); }, []);
  /* 时间轴工具条的「裁切」：先把这条画面片段在监看上选中（监看要过一轮才抓得到它），抓到就进裁切；
     3 秒还抓不到（片段锁了、或者不是画面）就给一句话，别让按钮看起来没反应。 */
  const cropStageClip = React.useCallback((clipLoc: string) => {
    setStageElement(null);
    setSelectedLocs([clipLoc]);
    const t0 = performance.now();
    const tick = () => {
      if (stageControl.current?.startCrop()) return;
      if (performance.now() - t0 > 3000) { toast.show(t('stageCrop.needPick')); return; }
      window.setTimeout(tick, 60);
    };
    window.setTimeout(tick, 30);
  }, [setSelectedLocs, toast, t]);
  const editStageMask = React.useCallback((session: MaskSession | null) => { stageControl.current?.editMask(session); }, []);
  const pageChangesOf = usePageChanges(preview, filmRef);
  /* the project's files as listed now, for the pictures a picture is replaced with (a host outlives a render) */
  const listingRef = React.useRef(listing);
  listingRef.current = listing;
  /* another file in the place of a picture inside a page (an <img>, a box painted with one image): the clip's override,
     the file named from the page's folder, as a picture property writes it */
  const putLayerPicture = React.useCallback((element: StageElement, path: string | null) => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const found = doc ? pageClipOf(doc, element) : null;
    const picture = element.picture;
    if (!found || !picture) { toast.show(t('timeline.editFail')); return; }
    const style = pictureStyle(picture.kind, path == null ? null : relativeTo(found.clip.src, path));
    /* a box holding one picture: the file goes on its <img> */
    const target: StageElement = picture.at
      ? { ...element, loc: picture.n ? `${picture.at}#${picture.n}` : picture.at, ...(picture.n ? { instance: picture.n } : { instance: undefined }), override: null }
      : element;
    void editStageOverrideRef.current(target, { style }).then((failed) => {
      if (failed) { toast.show(failed); return; }
      /* the layer in hand shows the picture now on it once the page has it */
      window.setTimeout(() => {
        void stageControl.current?.describe(element).then((fresh) => {
          if (fresh) setStageElement((el) => (el?.loc === element.loc ? { ...el, ...(fresh.picture ? { picture: fresh.picture } : {}) } : el));
        });
      }, 150);
    });
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  const pictureActions = React.useMemo<StagePictureActions>(() => ({
    pictures: () => (listingRef.current?.files ?? []).filter((f) => PICTURE_FILE.test(f.path)).map((f) => ({ path: f.path, name: f.path.split('/').pop() ?? f.path, url: mediaSourcesRef.current.file(f) })),
    pickFromComputer: () => pickReplacement('picture'),
    put: putLayerPicture,
  }), [pickReplacement, putLayerPicture]);
  /* a page clip's component properties (lib/component-props): its data-props, read and written by its id */
  const clipPropsOf = React.useCallback((clipId: string | undefined): ComponentProp[] => (
    clipId ? propsOf(filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === clipId)) : []
  ), []);
  const writeClipProps = React.useCallback((clipId: string | undefined, next: readonly ComponentProp[]) => {
    const loc = blocksRef.current.find((b) => b.clipId === clipId)?.loc;
    if (!loc) { toast.show(t('timeline.editFail')); return; }
    void editBlocks([{ loc, prop: 'props', value: propsAttr(next) }]).then((failed) => { if (failed) toast.show(failed); });
  }, [editBlocks, t]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a layer made a property of its clip (the inspector's ◇), or no longer one */
  const layerProps = React.useMemo<LayerPropsActions>(() => ({
    list: (element) => clipPropsOf(element.clipId),
    save: (element, next) => writeClipProps(element.clipId, next),
  }), [clipPropsOf, writeClipProps]);
  /* a page clip's Properties (components/PropertiesSection): what its page shows read on the picture, previewed there,
     filled in as its overrides by the inspector */
  const propsHostOf = React.useCallback((block: TimelineBlock): PropsHost | null => {
    const clip = block.clipId;
    if (!clip) return null;
    const overridesNow = () => {
      const at = parseFilmDocLoc(blocksRef.current.find((b) => b.clipId === clip)?.loc ?? '');
      return (at ? filmRef.current?.tracks[at.track]?.clips[at.clip]?.overrides : undefined) as readonly FilmOverride[] | undefined;
    };
    /* a line of words: a look previewed refits its box as it goes (FilmStageControl fitText), the last one asked shown */
    const text = isTextClip(block.src);
    let pending: readonly unknown[] | null | undefined;
    let fitting = false;
    const fitPreview = (next: readonly unknown[] | null | undefined) => {
      pending = next;
      if (fitting) return;
      fitting = true;
      void (async () => {
        while (pending !== undefined) {
          const now = pending;
          pending = undefined;
          const loc = blocksRef.current.find((b) => b.clipId === clip)?.loc;
          if (loc) await stageControl.current?.fitText(loc, now);
        }
        fitting = false;
      })();
    };
    return {
      read: () => askStage<TemplateControls>('controls', { clip }),
      props: () => clipPropsOf(clip),
      setProps: (next) => writeClipProps(clip, next),
      overrides: overridesNow,
      preview: (target, patch) => {
        if (text && target.at === ':root' && !target.n) {
          fitPreview(patch?.style ? withRootVars(overridesNow() as unknown[] | undefined, patch.style) : null);
          return;
        }
        void (patch ? askStage('tweak', { clip, at: target.at, ...(target.n ? { n: target.n } : {}), patch }) : askStage('release', { clip }));
      },
      ...(text ? {
        fits: true,
        settle: () => { pending = undefined; },
        playMotion: (slot: 'in' | 'loop' | 'out') => playTextMotion(clip, slot),
      } : {}),
      page: block.src ?? '',
      pictures: pictureActions.pictures,
      pickPicture: () => pickReplacement('picture'),
      point: (target) => setPointedLayer(target ? { clipId: clip, loc: target.n ? `${target.at}#${target.n}` : target.at } : null),
    };
  }, [askStage, pickReplacement, pictureActions, clipPropsOf, writeClipProps, playTextMotion]);
  /* a clip's own CSS as film.html has it, and the look the player measured (the Inspector's Look section) */
  const clipLookOf = React.useCallback((clipLoc: string) => {
    const at = parseFilmDocLoc(clipLoc);
    const clip = at ? filmRef.current?.tracks[at.track]?.clips[at.clip] : undefined;
    if (!clip) return null;
    return { css: typeof clip.style === 'string' ? clip.style : '', look: spans.find((s) => s.id === clip.id)?.look ?? null, cls: clip.class ?? '' };
  }, [spans]);
  const openClipExportRef = React.useRef<(clipId: string) => void>(() => {});
  /* the picture's menu is built before Duplicate is: it reaches it through a ref */
  const duplicateRef = React.useRef<(blocks: readonly TimelineBlock[]) => Promise<string | null>>(async () => null);
  /* the whole clip's actions in the picture's menu: the timeline's own */
  const blockAt = (clipLoc: string) => blocksRef.current.find((b) => b.loc === clipLoc) ?? null;
  /* a clip with the clips linked to it, as the timeline acts on them */
  const withLinkedBlocks = (b: TimelineBlock): TimelineBlock[] => {
    if (!b.clipId) return [b];
    const ids = new Set(linkedIds(editModel(), [b.clipId]));
    return blocksRef.current.filter((x) => x === b || (x.clipId != null && ids.has(x.clipId)));
  };
  const stageMenuFor = React.useCallback((el: StageElement, ctx: StageMenuContext) => stageMenu(el, ctx, {
    editOverride: (element, patch) => { void editStageOverrideRef.current(element, patch).then((f) => { if (f) toast.show(f); }); },
    editOverrides: (list) => { void editStageOverrides(list).then((f) => { if (f) toast.show(f); }); },
    deleteLayers: (list) => { void deleteLayers(list).then((f) => { if (f) toast.show(f); }); },
    copyLayers: (list) => { void copyLayers(list).then((f) => { if (f) toast.show(f); }); },
    selectParent: selectStageParent,
    selectClip: selectStageClip,
    notify: (message) => toast.show(message),
    picture: pictureActions,
    clip: {
      isLocked: (clipLoc) => Boolean(timelineTracks.find((tr) => tr.blocks.some((b) => b.loc === clipLoc))?.locked),
      canSplit: (clipLoc) => { const b = blockAt(clipLoc); const now = timeRef.current; return !!b && now > b.startMs + 100 && now < b.endMs - 100; },
      split: (clipLoc) => {
        const b = blockAt(clipLoc);
        const now = timeRef.current;
        const under = b ? withLinkedBlocks(b).filter((x) => now > x.startMs + 100 && now < x.endMs - 100) : [];
        if (under.length) void splitBlocks(under, now).then((f) => { if (f) toast.show(f); });
      },
      copy: (clipLoc) => { const b = blockAt(clipLoc); if (b) copyBlocks([b]); },
      canPaste: () => clipboard.length > 0 || layerBoardRef.current != null,
      paste: (clipLoc) => {
        if (layerBoardRef.current) { void pasteLayers(clipLoc).then((f) => { if (f) toast.show(f); }); return; }
        const lane = timelineTracks.find((tr) => tr.blocks.some((b) => b.loc === clipLoc))?.lane ?? null;
        void pasteAt(lane, timeRef.current).then((f) => { if (f) toast.show(f); });
      },
      /* as ⌘D: right after it on its own track, in the timeline's mode */
      duplicate: (clipLoc) => {
        const b = blockAt(clipLoc);
        if (b?.clipId) void duplicateRef.current(withLinkedBlocks(b));
      },
      bringToFront: (clipLoc) => { const e = stackClipEdit(filmRef.current?.tracks ?? [], clipLoc, 'front'); if (e) void editBlocks([e]); },
      sendToBack: (clipLoc) => { const e = stackClipEdit(filmRef.current?.tracks ?? [], clipLoc, 'back'); if (e) void editBlocks([e]); },
      resetTransform: (clipLoc) => { void editBlocks([{ loc: clipLoc, prop: 'box', value: null }]); },
      exportClip: (clipId) => openClipExportRef.current(clipId),
      remove: (clipLoc) => { const b = blockAt(clipLoc); if (b) { void removeBlocks(withLinkedBlocks(b)); setStageElement(null); } },
    },
  }, t), [editStageOverrides, selectStageParent, selectStageClip, splitBlocks, copyBlocks, copyLayers, pasteLayers, clipboard, timelineTracks, pasteAt, editBlocks, removeBlocks, t, toast, pictureActions]); // eslint-disable-line react-hooks/exhaustive-deps
  /*
   * "Reference in chat", first on the menus of a clip, a layer and a track, a line under it, when the app around Studio
   * has a chat. The references are made when it is chosen: a layer right-clicked is measured just after its menu
   * opens. ⌘L does the same for what is selected (the clips or the layer right-clicked are), so a clip's and a layer's
   * item says so.
   */
  const referEntry = (refs: () => StudioRef[], withKey = true): ContextMenuEntry[] => {
    const refer = studioHost?.refer;
    if (!refer) return [];
    return [{
      id: 'refer', label: t('host.refer'), icon: <MessageSquarePlus size={14} />,
      ...(withKey ? { shortcut: keyHint('refer') } : {}),
      onSelect: () => { for (const ref of refs()) refer(ref); },
    }];
  };
  /** Two groups of menu entries, a line between them when both have some. */
  const menuGroups = (a: readonly ContextMenuEntry[], b: readonly ContextMenuEntry[]): ContextMenuEntry[] => (a.length && b.length ? [...a, { id: `${a[a.length - 1]!.id}-sep`, separator: true }, ...b] : [...a, ...b]);
  /* the picture's menu, and so the Layers panel's (one menu: the row's layer is taken in hand on the picture first);
     several layers in hand are referenced each where it is drawn */
  const stageMenuWithRefer = React.useCallback((el: StageElement, ctx: StageMenuContext): readonly ContextMenuEntry[] => {
    const entries = stageMenuFor(el, ctx);
    const block = el.clipLoc ? blocksRef.current.find((b) => b.loc === el.clipLoc) : null;
    const whole = el.kind === 'clip' || el.isMgOuter;
    const refs = (): StudioRef[] => (ctx.multi
      ? (stageControl.current?.picked() ?? []).flatMap((p) => refOfStagePick(p) ?? [])
      : [whole ? refOfBlock(block!) : refOfLayer(el)]);
    const refer = whole && !block ? [] : referEntry(refs);
    return menuGroups(refer, menuGroups(whole && block ? saveEntry([block]) : [], entries));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageMenuFor, t, keyHint, saveBlocks]);
  /* copy and paste attributes, in the clip menu */
  const attrsEntries = (blocks: readonly TimelineBlock[]): ContextMenuEntry[] => [
    { id: 'copy-attrs', label: t('clipAttrs.copy'), icon: <ClipboardCopy size={14} />, shortcut: keyHint('copy-attrs'), disabled: blocks.length !== 1, onSelect: () => copyAttrs(blocks) },
    { id: 'paste-attrs', label: t('clipAttrs.pasteMenu'), icon: <ClipboardPaste size={14} />, shortcut: keyHint('paste-attrs'), disabled: !copiedAttrs, hint: t('clipAttrs.nothing'), onSelect: () => askPasteAttrs(blocks) },
  ];
  /* AI 音频分离（studio/server/separation.mjs）：右键一个音频 clip，问它要分哪几轨、用哪个模型 */
  const [separationAsk, setSeparationAsk] = React.useState<SeparationTarget | null>(null);
  /** A right-click asked for the music editor: `loc` keeps it for that clip, `n` tells two clicks apart. */
  const [musicEditAsk, setMusicEditAsk] = React.useState<{ loc: string; mode: 'open' | 'beats' | 'live'; n: number; targetMs?: number } | null>(null);
  /** The clips whose right edge is Live Trim (kept by location, so an undo or a reselect keeps the switch). */
  const [musicEditLive, setMusicEditLive] = React.useState<ReadonlySet<string>>(() => new Set());
  /**
   * 分好的几轨落到时间轴上：先刷新素材列表（新的 wav 才会出现在媒体里，drop 时也认得出它们），再在原 clip 下面
   * 各建一条声音轨，起始时间与长度对齐原 clip（截过的 clip 从同一个入点开始）；原 clip 不动，这一批一次撤销。
   */
  const placeSeparatedStems = React.useCallback(async (ask: SeparationTarget, made: SeparationStem[]): Promise<string | null> => {
    const stems = made.filter((s) => s.rel);
    if (!stems.length) return t('separation.noStems');
    await api.files(projectId).then(setRawListing, () => {});
    setFilesTick((n) => n + 1);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const at = Math.max(0, Math.round(ask.startMs)) / 1000;
    const inSec = Math.max(0, Math.round(ask.inMs ?? 0)) / 1000;
    const lenSec = Math.max(0.04, (ask.endMs - ask.startMs) / 1000);
    const ops: Op[] = stems.map((stem, i): Op => {
      const end = stem.duration > 0 ? Math.min(inSec + lenSec, stem.duration) : inSec + lenSec;
      const time: [number, number] = [Math.round(inSec * 1000) / 1000, Math.round(end * 1000) / 1000];
      return {
        op: 'insert',
        clip: { src: stem.rel, at, ...(time[1] > time[0] ? { time } : {}) },
        /* 一条接一条插在原轨道下面（插入给后面的轨道让位，所以下标一条比一条多 1） */
        track: { insert: ask.track + 1 + i },
      };
    });
    const why = await guardedEditOps(ops, 'history.stepDrop');
    if (!why) { pickNewClip(before); toast.show(t('separation.placed')); }
    return why;
  }, [projectId, guardedEditOps, pickNewClip, toast, t]);
  /** One clip's AI audio separation item: only a sound; its file has to be in the project for the service to read it. */
  const separationEntry = (block: TimelineBlock): ContextMenuEntry => {
    const track = block.loc ? parseFilmDocLoc(block.loc)?.track ?? null : null;
    const src = block.src ?? '';
    const why = !block.clipId || track == null ? t('separation.noTrack')
      : !src || !knownMedia(src) ? t('separation.noSource') : null;
    return {
      id: 'separate-audio', label: t('separation.menu'), icon: <Waves size={14} />,
      ...(why ? { disabled: true, hint: why } : {}),
      ...(why ? {} : {
        onSelect: () => setSeparationAsk({
          rel: src, title: block.title, track: track!, startMs: block.startMs, endMs: block.endMs,
          ...(block.inMs != null ? { inMs: block.inMs } : {}),
        }),
      }),
    };
  };
  /* AI 音乐编辑器（studio/server/music-edit.mjs）：右键一首音乐，面板在 Inspector → 声音里 */
  const openMusicEditor = React.useCallback((block: TimelineBlock, mode: 'open' | 'beats' | 'live') => {
    if (!block.loc) return;
    setSelectedKeys([block.clipId ?? block.id]);
    setStageElement(null);
    setInspectorContent('selection');
    setInspectorOpen(true);
    if (mode === 'live') setMusicEditLive((prev) => new Set(prev).add(block.loc!));
    setMusicEditAsk({ loc: block.loc, mode, n: Date.now() });
    /* A sound that came out of a video opens on its properties (its inspector kind is the film's); ask for the
       section itself so the panel's own tab is chosen as well as unfolded. */
    setTimeout(() => openSection('music-edit'), 0);
    setTimeout(() => {
      document.querySelector('[data-film-inspector] [data-section="music-edit"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 80);
  }, []);
  const musicEditorEntry = (block: TimelineBlock): ContextMenuEntry => {
    const why = !block.clipId || !block.src || !block.loc ? t('musicEdit.noSource') : null;
    if (why) return { id: 'ai-music-editor', label: t('musicEdit.menu'), icon: <Music2 size={14} />, disabled: true, hint: why };
    /* A video's sound belongs to the picture until it is detached; do that first (the same edit the ⇧⌃S menu makes),
       then open the editor on the sound clip it creates. */
    if (block.kind === 'video') {
      if (block.silent || block.ownAudio === false) {
        return { id: 'ai-music-editor', label: t('musicEdit.menu'), icon: <Music2 size={14} />, disabled: true, hint: t('musicEdit.noAudio') };
      }
      return {
        id: 'ai-music-editor', label: t('musicEdit.menu'), icon: <Music2 size={14} />,
        hint: t('musicEdit.extractFirst'),
        onSelect: () => {
          void detachAudio([block]).then((failed) => {
            if (failed) { toast.showError(failed); return; }
            const open = (tries: number): void => {
              const sound = blocksRef.current.find((b) => b.clipId !== block.clipId
                && b.src === block.src
                && Math.abs(b.startMs - block.startMs) < 2
                && b.kind !== 'video');
              if (sound) { openMusicEditor(sound, 'open'); return; }
              if (tries > 0) setTimeout(() => open(tries - 1), 60);
            };
            open(50);
          });
        },
      };
    }
    return {
      id: 'ai-music-editor', label: t('musicEdit.menu'), icon: <Music2 size={14} />,
      onSelect: () => openMusicEditor(block, 'open'),
    };
  };
  const musicBeatsEntry = (block: TimelineBlock): ContextMenuEntry => {
    const why = block.kind === 'video' ? t('musicEdit.extractFirst')
      : !block.src || !block.loc ? t('musicEdit.noSource') : null;
    return {
      id: 'ai-music-beats', label: t('musicEdit.detect'), icon: <ScanLine size={14} />,
      ...(why ? { disabled: true, hint: why } : { onSelect: () => openMusicEditor(block, 'beats') }),
    };
  };
  const musicLiveEntry = (block: TimelineBlock): ContextMenuEntry => {
    const why = block.kind === 'video' ? t('musicEdit.extractFirst')
      : !block.src || !block.loc ? t('musicEdit.noSource') : null;
    return {
      id: 'ai-music-live', label: t('musicEdit.liveTrim'), icon: <Sparkles size={14} />,
      ...(why ? { disabled: true, hint: why } : { onSelect: () => openMusicEditor(block, 'live') }),
    };
  };
  /**
   * 把一版 AI 音乐剪辑拆回成一段段独立素材（达芬奇的 Decompose）：每个 segment 一条 clip，去掉 `musicEdit`，
   * 一次撤销；接缝处仍按 plan 的 from/to 保留，30 ms 的重叠由时间线自己画成交叉。
   */
  const decomposeMusic = React.useCallback(async (block: TimelineBlock): Promise<string | null> => {
    const at = block.loc ? parseFilmDocLoc(block.loc) : null;
    const clip = block.loc ? fxClipOf(block.loc) : null;
    const music = block.musicEdit ?? (clip?.musicEdit as MusicEdit | undefined);
    const src = typeof clip?.src === 'string' ? clip.src : block.src;
    if (!at || !clip || !music || !src) return t('musicEdit.noSource');
    const version = music.versions[music.selected];
    if (!version?.segments.length) return t('musicEdit.noSource');
    const id = String(clip.id ?? '');
    if (!id) return t('musicEdit.noSource');
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const ops: Op[] = [{ op: 'remove', clip: id }];
    const originalFade = Array.isArray(clip.fade) ? clip.fade as readonly number[] : null;
    const tailFade = version.tail.kind === 'fade' ? Math.max(0, (version.tail.fadeOutMs ?? 0) / 1000) : 0;
    for (const [i, s] of version.segments.entries()) {
      const last = i === version.segments.length - 1;
      /* Each seam gets a short fade on both sides (the expanded clip listens to a real 30 ms overlap; separate clips
         cannot overlap on one track). The first keeps the clip's own fade in, the last the tail or its fade out. */
      const fadeIn = i === 0 ? Number(originalFade?.[0] ?? 0) : 0.015;
      const fadeOut = last ? Math.max(tailFade, Number(originalFade?.[1] ?? 0)) : 0.015;
      ops.push({
        op: 'insert',
        clip: {
          src,
          id: `${id}~m${i}`,
          at: Math.round(block.startMs + s.atMs) / 1000,
          time: [s.fromMs / 1000, s.toMs / 1000],
          ...(fadeIn > 0 || fadeOut > 0 ? { overrides: [{ fade: [Math.min(fadeIn, (s.toMs - s.fromMs) / 2000), Math.min(fadeOut, (s.toMs - s.fromMs) / 2000)] }] } : {}),
          ...(typeof clip.volume === 'number' ? { volume: clip.volume } : {}),
          ...(Array.isArray(clip.audioFx) ? { audioFx: clip.audioFx as NonNullable<TimelineBlock['audioFx']> } : {}),
          ...(clip.duck === true ? { duck: true } : {}),
        },
        track: at.track,
      });
    }
    const why = await guardedEditOps(ops, 'history.stepMusicDecompose');
    if (!why) {
      pickNewClip(before);
      toast.show(t('musicEdit.decomposed'));
    }
    return why;
  }, [fxClipOf, guardedEditOps, pickNewClip, toast, t]);
  const musicDecomposeEntry = (block: TimelineBlock): ContextMenuEntry | null => {
    const edited = block.musicEdit ?? (block.loc ? fxClipOf(block.loc)?.musicEdit : null);
    if (!edited) return null;
    return {
      id: 'ai-music-decompose', label: t('musicEdit.decompose'), icon: <Scissors size={14} />,
      disabled: !block.loc || !block.clipId,
      ...(!block.loc || !block.clipId ? { hint: t('musicEdit.noSource') } : { onSelect: () => { void decomposeMusic(block); } }),
    };
  };
  /* 声音转化（studio/server/voice-transform.mjs）：右键一个音频 clip，把它变成另一种声音 */
  const [voiceAsk, setVoiceAsk] = React.useState<VoiceTransformTarget[] | null>(null);
  /**
   * 声音转化的结果落到哪里：
   *   做出了文件 → 各自原 clip 下面的一条新轨（跟分离一样：原片段不动，这一批一次撤销）
   *   量出了增益 → 写回各自原 clip 自己的音量（统一响度不生成文件，它改的是那个数）
   */
  const placeVoiceResults = React.useCallback(async (asks: readonly VoiceTransformTarget[], results: readonly VoiceTransformResult[], placement: VoiceTransformPlacement): Promise<string | null> => {
    const pairs = asks
      .map((ask, i) => ({ ask, result: results[i] }))
      .filter((one): one is { ask: VoiceTransformTarget; result: VoiceTransformResult } => Boolean(one.result));
    if (!pairs.length) return t('voiceTransform.noResult');
    /* 统一响度不生成文件：改的是各自片段自己的音量 */
    const gains = pairs.filter((one) => one.result.kind === 'gain');
    const edits: { clip: string; prop: string; value: unknown }[] = [];
    let skipped = 0;
    let already = 0;
    let capped = 0;
    let shortfallDb: number | null = null;
    /** 实际改了多少 dB（第一条）：报的是真改了的那个数，不是量出来的增益 */
    let appliedDb: number | null = null;
    for (const one of gains) {
      const gain = one.result as Extract<VoiceTransformResult, { kind: 'gain' }>;
      const block = blocksRef.current.find((b) => b.clipId === one.ask.clipId);
      /* 目标响度是**绝对**的：量的是文件的电平，片段的音量要**设成**这个数，不是把它乘在现在的音量上
         （早先写成「现在的音量 × 增益」，于是第二遍又加了一遍）。lib/voice-loudness-plan.ts 算这件事。 */
      const plan = planGain({
        clipId: one.ask.clipId,
        rmsDb: gain.rmsDb,
        targetDb: gain.targetDb,
        current: block && hasVolume(block) ? volumeOf(block) : null,
      });
      if (plan.state === 'already') { already += 1; continue; }
      if (plan.state === 'no-volume' || plan.state === 'silent') { skipped += 1; continue; }
      if (plan.state === 'capped') {
        capped += 1;
        shortfallDb = plan.shortfallDb != null ? Math.max(shortfallDb ?? 0, plan.shortfallDb) : shortfallDb;
      }
      if (!block) { skipped += 1; continue; }
      const wanted = volumeEdit(block, plan.volume ?? 1);
      if (!wanted) continue;
      if (appliedDb == null) {
        const now = volumeToDb(volumeOf(block));
        const to = volumeToDb(plan.volume ?? 1);
        appliedDb = Math.round((to - now) * 10) / 10;
      }
      edits.push({ clip: one.ask.clipId, prop: wanted.prop, value: wanted.value });
    }
    /* 做出了文件：各自原 clip 下面的一条新轨（一条结果一条轨），或者原地替换 */
    const files = pairs.filter((one) => one.result.kind === 'file');
    if (files.length) await api.files(projectId).then(setRawListing, () => {});
    if (files.length) setFilesTick((n) => n + 1);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    /* 替换原片段（达芬奇那样）：不动轨道，只换它自己的源文件 */
    const replacing = placement.where === 'replace';
    /* 落位怎么算：lib/voice-transform-place.ts（纯算术，有单测钉着） */
    const filePairs = files.map((one) => {
      const file = one.result as Extract<VoiceTransformResult, { kind: 'file' }>;
      return {
        target: {
          clipId: one.ask.clipId,
          track: one.ask.track,
          startMs: one.ask.startMs,
          endMs: one.ask.endMs,
          ...(one.ask.inMs != null ? { inMs: one.ask.inMs } : {}),
          ...(one.ask.segment ? { segment: one.ask.segment } : {}),
        },
        file: { rel: file.rel, duration: file.duration },
      };
    });
    const tracks: Op[] = replacing ? [] : newTrackInserts(filePairs, placement.ability);
    /* 原地替换：换掉原片段自己的源文件（一步撤销，原文件留在工程里，退回去就有） */
    const replaceEdits: VoicePlaceEdit[] = replacing ? replaceVoiceEdits(filePairs, placement.ability) : [];
    const noVolume = (n: number): string => (n === 1
      ? t('voiceTransform.noVolume')
      : t('voiceTransform.noVolumeMany').replace('{n}', String(n)));
    /* 目标够不着：说清还差多少，别只说「改好了」 */
    const atMax = (): string => t('voiceTransform.gainAtMax')
      .replace('{n}', String(capped))
      .replace('{db}', Math.abs(shortfallDb ?? 0).toFixed(1));
    if (!edits.length && !tracks.length && !replaceEdits.length) {
      /* 已经就在目标上：不是错，是没什么可改 —— 提示一句就好，不要当成失败弹红字 */
      if (already) { toast.show(t('voiceTransform.gainAlready')); return null; }
      if (capped) { toast.show(atMax()); return null; }
      return noVolume(skipped || pairs.length);
    }
    /* 这一批一次撤销：写回音量的、插新轨的、替换原片段的，放在同一次编辑里 */
    const ops: Op[] = [
      ...(edits.length ? [{ op: 'props', edits }] as Op[] : []),
      ...(replacing
        ? (replaceEdits.length ? [{ op: 'props', edits: replaceEdits }] as Op[] : [])
        : tracks),
    ];
    const why = await guardedEditOps(ops, 'history.stepVoiceTransform');
    if (!why) {
      if (edits.length) {
        /* 报的是真改了的那个 dB（量出来的增益被上限截过时，两者不是一个数） */
        const one = gains.length === 1 ? appliedDb : null;
        toast.show(one == null
          ? t('voiceTransform.gainAppliedMany').replace('{n}', String(edits.length))
          : t('voiceTransform.gainApplied').replace('{n}', `${one > 0 ? '+' : '−'}${Math.abs(one).toFixed(1)} dB`));
      }
      if (tracks.length) {
        pickNewClip(before);
        toast.show(tracks.length === 1
          ? t('voiceTransform.placed')
          : t('voiceTransform.placedMany').replace('{n}', String(tracks.length)));
      }
      if (replaceEdits.length) {
        /* 数的是片段，不是字段（一个片段要改好几个字段） */
        toast.show(filePairs.length === 1
          ? t('voiceTransform.replaced')
          : t('voiceTransform.replacedMany').replace('{n}', String(filePairs.length)));
      }
    }
    if (capped) toast.show(atMax());
    if (already) toast.show(t('voiceTransform.gainAlready'));
    if (skipped) toast.show(noVolume(skipped));
    return why;
  }, [projectId, guardedEditOps, pickNewClip, toast, t]);
  /** 一个声音 clip 能不能做声音转化：写进 film.html 了，文件也在工程文件夹里 */
  const voiceOk = (block: TimelineBlock): boolean => {
    const track = block.loc ? parseFilmDocLoc(block.loc)?.track ?? null : null;
    const src = block.src ?? '';
    return Boolean(block.clipId) && track != null && Boolean(src) && knownMedia(src);
  };
  /** 不行的是哪一条、为什么（批量时整项灰掉，hint 点名） */
  const voiceWhy = (block: TimelineBlock): string => {
    const name = block.title || block.src || '';
    const track = block.loc ? parseFilmDocLoc(block.loc)?.track ?? null : null;
    if (!block.clipId || track == null) return t('voiceTransform.noTrackOf').replace('{name}', name);
    return t('voiceTransform.noSourceOf').replace('{name}', name);
  };
  /** 它要做的那一条：落轨与写回音量都要它的位置 */
  const voiceTarget = (block: TimelineBlock): VoiceTransformTarget => {
    /* 它在源文件里的那一段（秒）：换音色要正好念这一段（变速的片段，源文件里那一段更长：
       屏幕上 3 秒、速度 0.8，源文件里是 3.75 秒） */
    /* 那一段有多长：屏幕上有多长（秒）。做出来的声音正好这么长，落到时间轴上不用再对。 */
    const visible = Math.max(0, (block.endMs - block.startMs) / 1000);
    return {
      rel: block.src ?? '',
      title: block.title,
      clipId: block.clipId!,
      track: block.loc ? parseFilmDocLoc(block.loc)?.track ?? 0 : 0,
      startMs: block.startMs,
      endMs: block.endMs,
      ...(block.inMs != null ? { inMs: block.inMs } : {}),
      ...(block.words ? { words: block.words } : {}),
      segment: { in: Math.max(0, Math.round(block.inMs ?? 0) / 1000), len: visible },
    };
  };
  /** 声音转化的入口：一条或多条声音 clip（文件得在工程里，服务端才读得到） */
  const voiceTransformEntry = (sounds: readonly TimelineBlock[]): ContextMenuEntry => {
    const bad = sounds.find((one) => !voiceOk(one));
    const why = bad ? voiceWhy(bad) : null;
    return {
      id: 'voice-transform', label: t('voiceTransform.menu'), icon: <AudioLines size={14} />,
      ...(why ? { disabled: true, hint: why } : {}),
      ...(why ? {} : {
        onSelect: () => setVoiceAsk(sounds.map(voiceTarget)),
      }),
    };
  };
  /** `extra` sits under the first group: "Reference in chat" stays the first row of a clip's menu, as it was before FX. */
  const timelineMenuExtra = React.useCallback((blocks: readonly TimelineBlock[], clicked?: TimelineBlock, extra: readonly ContextMenuEntry[] = []) => {
    if (!blocks.length) return [];
    const lead = referEntry(() => blocks.map(refOfBlock));
    if (clicked && isPartFilm(clicked.src)) {
      lead.push({ id: 'enter-compound', label: t('timeline.menuEnterCompound'), icon: <FolderOpen size={14} />, onSelect: () => enterCompound(clicked) });
    }
    const sound = clicked && SOUND_KINDS.has(clicked.kind) ? clicked
      : blocks.length === 1 && SOUND_KINDS.has(blocks[0]!.kind) ? blocks[0]! : null;
    const video = clicked?.kind === 'video' ? clicked : null;
    /* 声音转化的批量：右键的那条，加上一起选中的其他声音 */
    const sounds = sound ? [...new Set([sound, ...blocks.filter((b) => SOUND_KINDS.has(b.kind))])] : [];
    const music = sound
      ? [musicEditorEntry(sound), musicBeatsEntry(sound), musicLiveEntry(sound), musicDecomposeEntry(sound)].filter((one): one is ContextMenuEntry => one != null)
      : video ? [musicEditorEntry(video)] : [];
    const separate = sound ? [separationEntry(sound), voiceTransformEntry(sounds)] : [];
    return menuGroups(lead, menuGroups(extra, menuGroups(menuGroups(menuGroups(saveEntry(blocks), tools.menuExtra(blocks)), attrsEntries(blocks)), menuGroups(music, separate))));
  }, [t, keyHint, tools.menuExtra, copiedAttrs, copyAttrs, askPasteAttrs, saveBlocks, enterCompound, knownMedia, openMusicEditor, musicEditorEntry, musicBeatsEntry, musicLiveEntry, musicDecomposeEntry]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The AI music panel: it needs the project path, the clip's file, and the editor's own playback. */
  const musicEditSection = React.useCallback((block: TimelineBlock, clip: Readonly<Record<string, unknown>>, commit: (edits: ClipEdit[]) => Promise<string | null>) => {
    const project = loaded?.project?.path;
    if (!project || !block.loc || !block.src) return null;
    const music = clip.musicEdit as MusicEdit | undefined;
    return (
      <MusicEditPanel
        project={project}
        rel={block.src}
        block={block}
        musicEdit={music ?? block.musicEdit ?? null}
        commit={commit}
        onSeek={seek}
        onAudition={(one, lengthMs) => playRange({ startMs: one.startMs, endMs: Math.max(one.startMs + 1, one.startMs + lengthMs) })}
        ask={musicEditAsk && musicEditAsk.loc === block.loc ? musicEditAsk : null}
        onAsked={() => setMusicEditAsk(null)}
        liveTrimOn={Boolean(block.loc && musicEditLive.has(block.loc))}
        onLiveTrimChange={(on) => {
          if (!block.loc) return;
          setMusicEditLive((prev) => {
            const next = new Set(prev);
            if (on) next.add(block.loc!); else next.delete(block.loc!);
            return next;
          });
        }}
      />
    );
  }, [loaded?.project?.path, seek, playRange, musicEditAsk, musicEditLive]);
  const liveTrimOf = React.useCallback((block: TimelineBlock): boolean => Boolean(block.loc && musicEditLive.has(block.loc)), [musicEditLive]);
  const liveTrimTo = React.useCallback((block: TimelineBlock, targetMs: number): void => {
    if (!block.loc) return;
    setMusicEditLive((prev) => new Set(prev).add(block.loc!));
    setSelectedKeys([block.clipId ?? block.id]);
    setStageElement(null);
    setInspectorContent('selection');
    setInspectorOpen(true);
    setMusicEditAsk({ loc: block.loc, mode: 'live', n: Date.now(), targetMs });
  }, []);

  const trackMenuExtra = React.useCallback((track: TimelineTrack) => {
    const docIndex = track.docIndex;
    const refer = docIndex == null || !studioHost?.refer ? [] : referEntry(() => { const ref = trackRef(tracksRef.current, docIndex); return ref ? [ref] : []; }, false);
    /* the track and all on it, one undo step: a caption track taken out of the film (its file kept for the undo), a track
       of clips by its clips (a track with none goes, ops.mjs) */
    const src = track.captions?.src;
    const clips = (docIndex == null ? [] : filmRef.current?.tracks[docIndex]?.clips ?? []).map((c) => c.id);
    const remove: ContextMenuEntry[] = docIndex == null || (!src && !clips.length) ? [] : [{
      id: 'delete-track', label: t('timeline.deleteTrack'), danger: true,
      disabled: Boolean(track.locked), ...(track.locked ? { hint: t('timeline.trackLocked') } : {}),
      onSelect: () => {
        const ops: Op[] = src ? [{ op: 'uncaptions', src }] : clips.map((clip) => ({ op: 'remove', clip }));
        void edit(ops, 'history.stepTrackDelete').then((why) => { if (why) toast.show(why); });
      },
    }];
    return menuGroups(menuGroups(refer, tools.headMenuExtra(track)), remove);
  }, [t, tools.headMenuExtra, edit, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /* clips dragged out of the timeline onto the app's chat */
  const referBlocks = React.useCallback((blocks: TimelineBlock[]) => { for (const b of blocks) studioHost?.refer?.(refOfBlock(b)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const markedRangeRef = React.useCallback((range: FilmRange) => rangeRef(projectId, range, blocksRef.current), [projectId]);
  /* the ruler points at time for the chat: a ⌘-click, that moment; a ⌘-drag, that span */
  const referRuler = React.useCallback((what: { atMs: number } | { range: FilmRange }) => {
    const refer = studioHost?.refer;
    if (!refer) return;
    refer('atMs' in what ? momentRef(projectId, what.atMs) : rangeRef(projectId, what.range, blocksRef.current));
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * The clip disc's Picture sector: the clip is already selected by the disc, so this only puts the inspector back on
   * that selection and unfolds its motion section (the same two steps the Mask menu takes for the same reason).
   */
  const openClipSettings = React.useCallback((_block: TimelineBlock) => {
    setInspectorContent('selection');
    setInspectorOpen(true);
    openSection('motion');
    window.setTimeout(() => {
      document.querySelector('[data-film-inspector] [data-section="motion"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
  }, []);
  /* the picture's Mask menu: the shape goes to the clip's Mask section (put on, its handles shown), opened */
  const [maskAsk, setMaskAsk] = React.useState<{ shape: MaskShape | 'none'; clipLoc: string; n: number } | null>(null);
  const maskAsked = React.useCallback(() => setMaskAsk(null), []);
  const openMaskSection = React.useCallback((shape: MaskShape | 'none', clipLoc: string) => {
    setMaskAsk({ shape, clipLoc, n: Date.now() });
    openSection('mask');
    setInspectorContent('selection');
    setInspectorOpen(true);
    window.setTimeout(() => {
      document.querySelector('[data-film-inspector] [data-section="mask"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Duplicate (⌘D, the clip menus'): copies right after the clips, each on its own track, going in
   * between (what follows on that track moves on; with linkage, what rides on the main track along), so nothing is
   * covered; never a new track.
   */
  const duplicateBlocks = React.useCallback(async (blocks: readonly TimelineBlock[]) => {
    const picked = blocks.filter((b) => b.clipId);
    if (!picked.length) return null;
    const tracks = tracksRef.current;
    const ops = pasteEdit(clipboardItemsOf(picked, tracks), tracks, editModel(), Math.max(...picked.map((b) => b.endMs)), null, { mode: 'insert', ...switchesOf(readTimelinePrefs()) });
    const failed = !ops ? t('timeline.trackLocked') : ops.length ? await edit(ops, picked.length <= 2 ? clipStep('history.stepDuplicated', picked.map((b) => b.clipId!)) : 'history.stepDuplicate') : null;
    if (failed) toast.show(failed);
    return failed;
  }, [editModel, edit, t, toast]);
  duplicateRef.current = duplicateBlocks;
  /* a box drawn on the picture with ⌘ held, at the playhead */
  const referRegion = React.useCallback((region: { box: StageBox; clipIds: string[]; texts: string[] }) => {
    studioHost?.refer?.(regionRef(projectId, timeRef.current, region.box, region, stageRef.current));
  }, [projectId]);
  const recoveryMenu = React.useCallback(() => stageRecoveryMenu(filmRef.current as unknown as FilmDoc, (layer, action) => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const e = doc && recoverLayer(doc, layer, action);
    if (e) void editBlocks([{ ...e, value: e.value as unknown as Record<string, unknown> | null }]).then((f) => { if (f) toast.show(f); });
  }, t), [editBlocks, t, toast]);
  const selectedLocs = React.useMemo(() => selectedClips.flatMap((b) => (b.loc ? [b.loc] : [])), [selectedClips]);
  /* the smart cut (方案一 C28): the panel over the timeline, and the video clips it can cut */
  const [smartCutOpen, setSmartCutOpen] = React.useState(false);
  const smartCutClips = React.useMemo<SmartCutClip[]>(() => {
    const out: SmartCutClip[] = [];
    for (const track of film.film?.tracks ?? []) {
      for (const clip of track.clips ?? []) {
        const src = String(clip.src ?? '');
        if (!/\.(mp4|mov|webm|mkv|m4v|avi|mpe?g)$/i.test(src)) continue;
        const time = Array.isArray(clip.time) && clip.time.length === 2
          ? [Number(clip.time[0]), Number(clip.time[1])] as [number, number]
          : undefined;
        out.push({ id: String(clip.id ?? src), src, ...(time ? { time } : {}) });
      }
    }
    return out;
  }, [film.film]);
  /* what the inspector shows is on a locked track: shown, not changed */
  const inspectorLocked = anyLocked(film.film, [stageElement?.clipLoc, ...selectedLocs]);

  /* ── undo, redo and the edit history ── */
  /** Undo or redo, after what the arrow keys moved on the picture is written (so it is the step undone, not lost). */
  const stepHistory = React.useCallback((kind: 'undo' | 'redo') => {
    stageControl.current?.flushPending();
    if (kind === 'undo') film.undo(); else film.redo();
  }, [film.undo, film.redo]); // eslint-disable-line react-hooks/exhaustive-deps
  const sessionTimeline = React.useMemo<SessionTimeline>(() => ({
    steps: [...film.steps.done, ...[...film.steps.undone].reverse()].map((s) => ({ label: s.label, at: s.at })),
    cursor: film.steps.done.length,
  }), [film.steps]);
  const timelineHistory = React.useMemo<TimelineHistory>(() => ({
    canUndo: !structureLocked && film.canUndo,
    canRedo: !structureLocked && film.canRedo,
    step: (kind) => { if (structureLocked) { toast.show(agentText('lockedHint')); return; } stepHistory(kind); },
    ops: sessionTimeline,
    rollbackTo: (cursor) => { if (structureLocked) { toast.show(agentText('lockedHint')); return; } film.rollbackTo(cursor); },
  }), [film.canUndo, film.canRedo, stepHistory, film.rollbackTo, sessionTimeline, structureLocked, toast, agentText]);

  /* ── thumbnails: video frames from ffmpeg, page frames drawn headless (server), stills as they are ── */
  const [thumbView, setThumbView] = React.useState<{ fromMs: number; toMs: number; pxPerMs: number } | null>(null);
  const mtimeOf = React.useMemo(() => new Map([...(rawListing?.files ?? []), ...(rawListing?.pages ?? [])].map((f) => [f.path, f.mtime])), [rawListing]);
  /* a sound made again in place is heard as it is now, not as it was decoded */
  React.useEffect(() => { player.current.setVersions((src) => mtimeOf.get(src)); }, [mtimeOf]);
  refSource.current = { projectId, version: (path) => mtimeOf.get(path) };
  /* a page clip's pictures are drawn with the changes made inside it (its overrides), by its id: changed, asked again */
  const tweakTokens = React.useMemo(() => {
    const out = new Map<string, string>();
    for (const track of film.film?.tracks ?? []) {
      for (const clip of track.clips) {
        const token = clip.id && filmSrcIsPage(clip.src) ? overridesToken(clip.overrides) : '';
        if (token) out.set(clip.id!, token);
      }
    }
    return out;
  }, [film.film]);
  const thumbs = React.useMemo(() => {
    const out = new Map<string, string>();
    if (!thumbView || !(thumbView.pxPerMs > 0)) return out;
    /* a page's frames change with the files it loads too (filesTick: asked again, an unchanged one answered 304), and
       with the clip's own changes (`clip`, and its token in the version) */
    const media = (path: string, ms: number, clip?: string) => {
      const token = clip ? tweakTokens.get(clip) : undefined;
      return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(ms)}&w=${THUMB_CELL_PX * 2}&v=${mtimeOf.get(path) ?? 0}${filmSrcIsPage(path) ? `.${filesTick}` : ''}${token ? `.${token}&clip=${encodeURIComponent(clip!)}` : ''}`;
    };
    const span = thumbView.toMs - thumbView.fromMs;
    const fromMs = Math.max(0, thumbView.fromMs - span);
    const toMs = thumbView.toMs + span;
    const pictures = blocksRef.current.filter((b) => (b.kind === 'mg' || b.kind === 'video') && b.src && b.endMs > fromMs && b.startMs < toMs);
    /* every clip's own shots are asked for before any shot past a clip's edges: the server shoots them in that order,
       and until a clip's own arrive its cells borrow the nearest it has (lib/thumb-pick) — a trimmed clip borrowed the
       frame from before its in-point, often its source's black first frame */
    const margins: Array<[string, string]> = [];
    for (const b of pictures) {
      const still = /\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.test(b.src!);
      const token = b.clipId ? tweakTokens.get(b.clipId) ?? '' : '';
      const key = (into: number) => `${mtimeOf.get(b.src!) ?? 0}${token ? `.${token}` : ''}:${clipThumbId(b)}@${into}#v`;
      if (still) { out.set(key(0), `${folder}${b.src!.split('/').map(encodeURIComponent).join('/')}`); continue; }
      const speed = b.speed && b.speed > 0 ? b.speed : 1;
      const trimMs = (b.anchor?.trimFrom ?? 0) * 1000;
      /* shot on the source's own grid (from its start, a step a cell in source ms), as BlockThumbs draws them: a trim
         keeps the shots and only crops the row. Past the clip's edges too, half a screen each way (and inside the
         file): an edge pulled out shows the source it reveals, not its edge frame again */
      const stepMs = ladderStepMs((THUMB_CELL_PX / thumbView.pxPerMs) * speed);
      const marginMs = (span / 2) * speed;
      const seenFrom = trimMs + (Math.max(b.startMs, fromMs) - b.startMs) * speed;
      const seenTo = trimMs + (Math.min(b.endMs, toMs) - b.startMs) * speed;
      const lo = Math.max(0, seenFrom - (b.startMs >= fromMs ? marginMs : 0));
      /* past the end only when the source's length is known (before it is probed, a shot there is a frame after the
         file's end, which the server refuses) */
      const hi = b.sourceDurMs != null ? Math.min(b.sourceDurMs, seenTo + (b.endMs <= toMs ? marginMs : 0)) : seenTo;
      /* a page's tile shows the frame from its middle, not its first: a scene starts on its fade-in, often blank */
      const lastMs = (b.sourceDurMs ?? Infinity) - 40;
      const grid: number[] = [];
      for (let into = Math.floor(lo / stepMs) * stepMs; into < hi; into += stepMs) grid.push(Math.round(into));
      const own = { startMs: trimMs, endMs: trimMs + (b.endMs - b.startMs) * speed };
      for (const at of [...grid, ...thumbAnchorTimes({ times: grid, spans: [own] })]) {
        const drawn = b.kind === 'mg' ? Math.round(Math.max(at, Math.min(at + stepMs / 2, lastMs))) : at;
        if (at >= own.startMs - stepMs && at <= own.endMs) out.set(key(at), media(b.src!, drawn, b.clipId));
        else margins.push([key(at), media(b.src!, drawn, b.clipId)]);
      }
    }
    for (const [k, u] of margins) if (!out.has(k)) out.set(k, u);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbView, timelineTracks, projectId, mtimeOf, folder, filesTick, tweakTokens]);
  /* drawn once loaded: a zoom keeps the pictures it has until the new shots arrive */
  const shownThumbs = useLoadedThumbs(thumbs);
  const posters = React.useMemo(() => {
    const out: Record<string, string> = {};
    for (const b of blocksRef.current) {
      if (!b.src || out[b.src]) continue;
      if (b.kind === 'mg' || (b.kind === 'video' && !/\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.test(b.src))) {
        out[b.src] = `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(b.src)}&v=${mtimeOf.get(b.src) ?? 0}`;
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineTracks, projectId, mtimeOf]);
  /* each drawn once it has had its turn among Studio's media requests (lib/media-queue) */
  const shownPosters = useMediaImages(posters);
  /* the film's picture at the playhead, for the library's filter and effect cards to show themselves on: the frame of
     the video or picture there (the main track's first), else of the film's first; none without one. Kept while it
     plays, read again a second at a time once it stands */
  const frameSecRef = React.useRef(0);
  if (!playing) frameSecRef.current = Math.floor(timeMs / 1000);
  const frameSec = frameSecRef.current;
  const libraryFrame = React.useMemo(() => {
    const film = blocksRef.current.filter((b) => b.kind === 'video' && b.src && !isLibraryClip(b.src));
    if (!film.length) {
      /* none of the person's own in the film: the first video or picture of theirs in the project, never the
         library's sample */
      const own = (listing?.files ?? []).find((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
      if (!own) return null;
      if (own.kind === 'image') return `${folder}${own.path.split('/').map(encodeURIComponent).join('/')}?v=${Math.round(own.mtimeMs)}`;
      return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(own.path)}&ms=${Math.round(Math.min(1000, (own.durationMs ?? 2000) / 2))}&w=360&v=${Math.round(own.mtimeMs)}`;
    }
    const at = frameSec * 1000;
    const here = film.filter((b) => b.startMs <= at && at < b.endMs);
    const main = timelineTracks.find((tr) => tr.main);
    const b = here.find((x) => main?.blocks.some((m) => m.id === x.id)) ?? here[0] ?? film[0]!;
    const into = here.includes(b) ? (at - b.startMs) * (b.speed && b.speed > 0 ? b.speed : 1) : 0;
    const ms = Math.round((b.inMs ?? 0) + into);
    /* a picture as itself: it has no frames to take */
    if (PICTURE_FILE.test(b.src!)) return `${folder}${b.src!.split('/').map(encodeURIComponent).join('/')}?v=${mtimeOf.get(b.src!) ?? 0}`;
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(b.src!)}&ms=${ms}&w=360&v=${mtimeOf.get(b.src!) ?? 0}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameSec, timelineTracks, projectId, mtimeOf, folder, listing]);
  const waveEpoch = React.useRef(Date.now());
  const waveUrl = React.useCallback((src: string) => {
    const mtime = mtimeOf.get(src) ?? 0;
    const version = compoundFolder(src) ? `${mtime}.${waveEpoch.current}.${filesTick}` : mtime;
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=wave&path=${encodeURIComponent(src)}&v=${version}`;
  }, [projectId, mtimeOf, filesTick]);
  React.useEffect(() => {
    const warn = () => toast.showError(t('mix.dynamicsUnavailable'));
    window.addEventListener('hhai-mix-dynamics-unavailable',warn);
    return () => window.removeEventListener('hhai-mix-dynamics-unavailable',warn);
  },[toast,t]);
  const mixRevision = React.useRef(0);
  const monitor = React.useCallback((chain: Parameters<Player['setMonitor']>[0]) => {
    mixRevision.current++;
    player.current.setMonitor(chain);
  },[]);
  React.useEffect(() => {
    if (stagePage || satellitePanel) return;
    const revision = ++mixRevision.current;
    player.current.setMonitor(null);
    void api.mix(projectId).then(({chain}) => {
      if (revision === mixRevision.current) monitor(chain as Parameters<Player['setMonitor']>[0]);
    }).catch(() => {});
    return () => { mixRevision.current++; };
  },[projectId,stagePage,satellitePanel,monitor]);
  React.useEffect(() => { player.current.updateMonitor(timeMs); },[timeMs]);
  useAudioLink({
    monitor,
    enabled: !stagePage && !satellitePanel, projectId, tracks: baseTracks, waveUrl, selected: selectedIds,
    totalMs, timeMs, playing, sources: mixSources, toggle, seek, select: onTimelineSelected,
    history: kind => { if (structureLocked) lockNote(); else stepHistory(kind); }, detached: audioDetached, setDetached: setAudioDetached,
    split: async (block, at) => {
      if (structureLocked) { lockNote(); return null; }
      return splitBlocks([block], at);
    },
  });
  /* clips whose files are gone, and where the same name may be now. A file a clip names that the listing does not have
     is gone only once a listing read after it was first named still lacks it: one just brought in as its clip was put
     on the timeline (from Saved, the library) is not in the listing read before, and is not shown missing meanwhile */
  const firstMissedIn = React.useRef(new Map<string, Listing>());
  const [mediaTrouble, awaitingFiles] = React.useMemo(() => {
    const out = new Map<string, 'decode' | 'unreachable' | 'missing'>();
    if (!rawListing) return [out, false] as const;
    const paths = new Set([...rawListing.files.map((f) => f.path), ...rawListing.pages.map((p) => p.path)]);
    let awaiting = false;
    for (const b of blocksRef.current) {
      /* a compound clip's film is the editor's own, in parts/ (isPartFilm): inside a compound another compound's film
         is named `../../parts/<name>/film.html`, which this part's listing leaves out yet holds (server.mjs filesFrom) */
      if (!b.src || isPartFilm(b.src) || !(b.src.startsWith('assets/') || /\.html?$/i.test(b.src))) continue;
      if (paths.has(b.src)) { firstMissedIn.current.delete(b.src); continue; }
      const since = firstMissedIn.current.get(b.src);
      if (!since) firstMissedIn.current.set(b.src, rawListing);
      if (!since || since === rawListing) { awaiting = true; continue; }
      out.set(b.src, 'missing');
    }
    return [out, awaiting] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawListing, timelineTracks]);
  /* the files read again for what is awaited */
  React.useEffect(() => { if (awaitingFiles) void api.files(projectId).then(setRawListing, () => {}); }, [awaitingFiles, rawListing, projectId]);
  /* while an agent changes the film, a file gone is on its way: its clips wait, and the viewer says nothing of it */
  const timelineTrouble = React.useMemo(() => (agentWorking && [...mediaTrouble.values()].includes('missing')
    ? new Map([...mediaTrouble].map(([src, why]) => [src, why === 'missing' ? 'waiting' as const : why])) : mediaTrouble), [agentWorking, mediaTrouble]);
  /* The crossfades the runtime applies now (lib/crossfade-view asks film-doc's own autoCrossfadeFades): bare same-track
     overlaps it fades. A clip on a hidden track, turned off or whose file is gone takes no part, exactly as there. */
  const timelineCrossfades = React.useMemo(() => trackCrossfades(
    shownTracks.map((track) => ({
      docIndex: track.docIndex,
      lane: track.lane,
      hidden: track.hidden,
      blocks: track.blocks.map((block) => ({
        clipId: block.clipId,
        startMs: block.startMs,
        endMs: block.endMs,
        disabled: block.disabled,
        style: block.style,
        ...(block.src && mediaTrouble.get(block.src) === 'missing' ? { missing: true } : {}),
      })),
    })),
    clipFades,
    clipCurves,
    undefined,
    clipManuals,
  ), [shownTracks, clipFades, clipCurves, clipManuals, mediaTrouble]);
  /** The file of a clip under the playhead that is gone (on a track that is seen), for the viewer to say. */
  const missingHere = React.useMemo(() => {
    if (!mediaTrouble.size) return null;
    const hit = timelineTracks.filter((tr) => !tr.hidden).flatMap((tr) => tr.blocks)
      .find((b) => b.src && mediaTrouble.get(b.src) === 'missing' && timeMs >= b.startMs && timeMs < b.endMs);
    return hit?.src ? hit.src.split('/').pop() ?? hit.src : null;
  }, [mediaTrouble, timelineTracks, timeMs]);
  /** The footage of a clip under the playhead (on a track that is seen) that this browser does not decode and whose
      proxy is not made yet (or could not be): the viewer says so over the picture, which is empty meanwhile. */
  const preparingHere = React.useMemo(() => {
    const pending = Object.entries(proxies).filter(([, p]) => p.needed && p.state !== 'ready');
    if (!pending.length) return null;
    for (const b of timelineTracks.filter((tr) => !tr.hidden).flatMap((tr) => tr.blocks)) {
      if (!b.src || timeMs < b.startMs || timeMs >= b.endMs) continue;
      const hit = pending.find(([path]) => srcHitsAsset(b.src!, path));
      if (hit) return { path: hit[0], ...hit[1] };
    }
    return null;
  }, [proxies, timelineTracks, timeMs]);
  /** A proxy being made (or asked for) for the film's footage: a film that fails to load one of those can't-play
      videos is waiting for it, and the viewer says so instead of showing the browser's own words. */
  const proxyPending = React.useMemo(() => Object.values(proxies).some((p) => p.state === 'waiting' || p.state === 'making'), [proxies]);
  const relinkCandidates = React.useCallback((src: string): string[] => {
    const name = src.split('/').pop()?.toLowerCase();
    return name ? (rawListing?.files ?? []).filter((f) => f.path.split('/').pop()?.toLowerCase() === name && f.path !== src).map((f) => f.path) : [];
  }, [rawListing]);
  const usedSrcs = React.useMemo(() => blocksRef.current.flatMap((b) => (b.src ? [b.src] : [])), [timelineTracks]);

  /* ── media pane actions ── */
  const projectApi = `/api/projects/${encodeURIComponent(projectId)}`;
  const mediaResult = async (res: Response): Promise<MediaResult> => (res.ok ? 'ok' : res.status === 409 ? recycleRefusalOf(await res.json().catch(() => null)) ?? 'taken' : 'failed');
  /* media kept on this computer (files.mjs bringIn): picked in the system's dialog (the app's own for a folder, when
     it has one; 'no-dialog' where there is none), copied in (cloned where the disk can) or linked where it is kept (a
     NAS). A link pointed elsewhere, or copied into the project in its place */
  const postJson = React.useCallback(async (path: string, body: unknown) => {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, answer };
  }, []);
  const onPick = React.useCallback(async (title: string, folder: boolean): Promise<string[] | 'no-dialog'> => {
    if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
    const { ok, status, answer } = await postJson(folder ? '/api/pick-folder' : '/api/pick-files', { title });
    if (status === 501) return 'no-dialog';
    if (!ok) return [];
    return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
  }, [postJson]);
  const onBring = React.useCallback(async (paths: string[], into: string, mode: 'copy' | 'link'): Promise<string[]> => {
    const { ok, answer } = await postJson(`${projectApi}/files/bring`, { paths, into, mode });
    if (!ok) throw new Error(String(answer.error ?? t('assets.uploadFailed')));
    return Array.isArray(answer.landed) ? answer.landed.map(String) : [];
  }, [projectApi, postJson, t]);
  /* 导入失败只说一次具体原因（toast.showError），再抛给调用方收尾（面板清 busy / 菜单 catch 住），不会变成未处理拒绝 */
  const paletteImportError = React.useCallback((error: unknown) => {
    const why = error instanceof Error ? error.message : String(error ?? '');
    toast.showError(why ? `${t('assets.uploadFailed')}：${why}` : t('assets.uploadFailed'));
  }, [t, toast]);
  /* 命令面板里的本机文件：按素材面板自己的导入搬进工程（复制一份进 assets），再让素材面板重读一遍；不另建导入路径 */
  const paletteImportFile = React.useCallback(async (path: string) => {
    try {
      await onBring([path], 'assets', 'copy');
    } catch (error) {
      paletteImportError(error);
      throw error;
    }
    await api.files(projectId).then(setRawListing, () => {});
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    toast.show(t('commandPalette.added').replace('{name}', name));
  }, [onBring, paletteImportError, projectId, setRawListing, t, toast]);
  /** 面板里的「选择文件夹」：问一个人要哪个文件夹；取消是 null。 */
  const paletteChooseFolder = React.useCallback(async (): Promise<string | null> => {
    const got = await onPick(t('commandPalette.folder'), true);
    if (got === 'no-dialog' || !got.length) return null;
    return got[0] ?? null;
  }, [onPick, t]);
  /** 整个文件夹导进来：server 的 files/bring 认得文件夹，按素材面板的复制模式搬。 */
  const paletteImportFolder = React.useCallback(async (path: string) => {
    let landed: string[];
    try {
      landed = await onBring([path], 'assets', 'copy');
    } catch (error) {
      paletteImportError(error);
      throw error;
    }
    await api.files(projectId).then(setRawListing, () => {});
    toast.show(t('commandPalette.folderAdded').replace('{n}', String(landed.length)));
  }, [onBring, paletteImportError, projectId, setRawListing, t, toast]);
  /* the screen the app recorded: into the project's media by the path an import takes (a copy, under a name no other
     file has), the media pane reads the folder again, and a toast says where it landed. Never the timeline: the person
     places it, as with any file brought in. */
  const saveScreenRecording = React.useCallback(async (rawPath: string, screencast?: unknown, overlayPath?: string | null): Promise<string> => {
    /* 覆盖页（聚光灯/点击波纹）跟着录屏一起进工程：它是一页 HTML，作为片段压在录屏上方 */
    const wanted = overlayPath ? [rawPath, overlayPath] : [rawPath];
    const landed = await onBring(wanted, 'assets', 'copy');
    const [file] = landed;
    if (!file) throw new Error(t('assets.uploadFailed'));
    /* 录制程序自己写的元数据按文件名记下：录制的素材进工程后改了路径，文件名不变（lib/screencast-store） */
    if (screencast) {
      rememberScreencast(rawPath, screencast);
      rememberScreencast(file, screencast);
    }
    /* 覆盖页按「录屏的文件名」记，时间轴在录屏片段上就能找回来 */
    const overlay = landed[1] ?? null;
    if (overlay) {
      rememberOverlay(rawPath, overlay);
      rememberOverlay(file, overlay);
    }
    await api.files(projectId).then(setRawListing, () => {});
    toast.show(t('screenRecord.saved').replace('{path}', file));
    return file;
  }, [onBring, projectId, t, toast]);
  /* 录完的下一步：这支录屏落条（一条新轨），镜头跟随与聚光灯覆盖页在同一批操作里写进去——撤销一步全退。
     Time 轴菜单里的「套用镜头跟随」「加聚光灯与点击波纹」是同一个实现（lib/recorded-place）。 */
  const placeScreenRecording = React.useCallback(async (landed: string, json: unknown, overlay: string | null): Promise<string | null> => {
    const taken = ((tracksRef.current ?? []) as { clips?: { id?: string }[] }[])
      .flatMap((tr) => (tr.clips ?? []).map((one) => String(one.id ?? '')))
      .filter(Boolean);
    const ops = recordedPlaceOps({
      src: landed,
      json,
      overlay,
      stage: stageRef.current,
      atS: Math.max(0, Math.round(timeRef.current ?? 0) / 1000),
      taken,
    });
    return edit(ops as never, 'history.stepDrop');
  }, [edit]);
  const onRelink = React.useCallback(async (path: string, folder: boolean): Promise<MediaResult> => {
    const to = (await onPick(t('media.pickRelink'), folder));
    if (to === 'no-dialog' || !to.length) return 'ok';
    return (await postJson(`${projectApi}/files/relink`, { path, to: to[0] })).ok ? 'ok' : 'failed';
  }, [projectApi, postJson, onPick, t]);
  const onCollect = React.useCallback(async (path: string): Promise<MediaResult> => (
    (await postJson(`${projectApi}/files/collect`, { path })).ok ? 'ok' : 'failed'
  ), [projectApi, postJson]);
  /*
   * resolves with where each file landed (a taken name gets a number); one that is no readable media is said at once.
   * Each file's progress is its bytes sent (XMLHttpRequest: fetch cannot tell how much of a body has gone), then 1 and
   * where it landed
   */
  const onImport = React.useCallback(async (files: File[], into: string, onProgress: ImportProgress): Promise<string[]> => {
    const landed: string[] = [];
    /* in the app a dropped file's path is known: copied on this computer (cloned where the disk can: at once, and no
       more room taken), not sent through the page */
    const paths = files.map((file) => studioHost?.folders?.pathOf(file) ?? '');
    if (paths.length && paths.every(Boolean)) {
      for (const [i, path] of paths.entries()) {
        onProgress(i, -1);
        // eslint-disable-next-line no-await-in-loop
        const [at] = await onBring([path], into, 'copy');
        if (at) landed.push(at);
        onProgress(i, 1, at);
      }
      return landed;
    }
    for (const [i, file] of files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const { ok, body } = await new Promise<{ ok: boolean; body: { path?: string; error?: string; unreadable?: string } }>((done) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', `${projectApi}/files?path=${encodeURIComponent(`${into}/${file.name}`)}`);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(i, Math.min(0.99, e.loaded / e.total)); };
        xhr.onload = () => {
          let body = {};
          try { body = JSON.parse(xhr.responseText); } catch { /* no answer to read */ }
          done({ ok: xhr.status >= 200 && xhr.status < 300, body });
        };
        xhr.onerror = () => done({ ok: false, body: {} });
        xhr.send(file);
      });
      if (!ok) throw new Error(String(body.error ?? t('assets.uploadFailed')));
      if (body.path) landed.push(body.path);
      if (body.unreadable) toast.show(t('assets.unreadable').replace('{name}', file.name).replace('{why}', body.unreadable));
      onProgress(i, 1, body.path);
    }
    return landed;
  }, [projectApi, t, toast, onBring]);
  /* the person's own from this computer, into the project, for a template's places: where they landed */
  const importOwn = React.useCallback(async (): Promise<string[]> => {
    const picked = await onPick(t('template.import'), false);
    if (picked !== 'no-dialog') return picked.length ? onBring(picked, 'assets', 'copy') : [];
    const files = await new Promise<File[]>((done) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = 'video/*,image/*';
      input.addEventListener('change', () => done([...(input.files ?? [])]));
      input.addEventListener('cancel', () => done([]));
      input.click();
    });
    return files.length ? onImport(files, 'assets', () => {}) : [];
  }, [onPick, onBring, onImport, t]);
  pickReplacementRef.current = async (family) => {
    /* the system's dialog where there is one (the app, or Studio on this computer), else the browser's */
    const picked = await onPick(t('editorTools.replacePick'), false);
    if (picked !== 'no-dialog') {
      if (!picked.length) return null;
      const [at] = await onBring([picked[0]!], 'assets', 'copy');
      return at ?? null;
    }
    const file = await new Promise<File | null>((done) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = family === 'sound' ? 'audio/*,video/*' : 'video/*,image/*,.html,.htm';
      input.addEventListener('change', () => done(input.files?.[0] ?? null));
      input.addEventListener('cancel', () => done(null));
      input.click();
    });
    if (!file) return null;
    const [at] = await onImport([file], 'assets', () => {});
    return at ?? null;
  };

  /* ── files dropped from the computer: imported into assets/ (the media pane's own import), then put on the film ── */
  /** A file just imported, as the media pane would hand it to a drop: its kind from its name, its length and size probed. */
  const resourceOf = React.useCallback(async (path: string): Promise<ResourceDragItem> => {
    const kind = resourceKindOf(path);
    /* 路径两边的分隔符都要认：Windows 路径只按 '/' 切会把整条路径当成名字（片段标签显示一长串） */
    const base: ResourceDragItem = { path, name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, kind, dir: '', size: 0, mtimeMs: 0 };
    if (kind !== 'video' && kind !== 'image' && kind !== 'audio') return base;
    const probe = await fetch(`${projectApi}/media?what=probe&path=${encodeURIComponent(path)}`).then((r) => (r.ok ? r.json() : null), () => null);
    return { ...base, ...factsOfProbe(probe) };
  }, [projectApi]);
  /**
   * 动效（BAE）渲出来的成片/序列进这个工程：先整份拷进 assets（onBring，和拖进来一样按副本落），
   * 再按它的真实长度当成素材落到时间轴上（addMedia，和画布「送进时间轴」同一个落点），返回落上的条数。
   */
  const placeMotionRender = React.useCallback(async (paths: string[]) => {
    if (!paths.length) return 0;
    const landed = await onBring(paths, 'assets', 'copy');
    let placed = 0;
    for (const one of landed) {
      // eslint-disable-next-line no-await-in-loop
      const resource = await resourceOf(one);
      // eslint-disable-next-line no-await-in-loop
      /* follow：落到尾巴上以后把播放头带过去，回剪辑页能直接看到这一条（不然它落在视口右侧外面） */
      if (await addMedia(resource as unknown as WorkspaceResource, { follow: true })) placed += 1;
    }
    return placed;
  }, [onBring, resourceOf, addMedia]);
  /**
   * 同步（B）：动效页重渲出来的那一份「固定文件名」的 mp4，接进工程。
   * 和导入不同，这里是**链接**（assets 里一条指向那个 mp4 的 link）：同一条素材下次重渲还是这个路径，
   * 已落过的那条时间轴素材就别再加一条，只把播放器里那份换掉 —— AAE 改完回 PR 就是「那条素材自己变新了」。
   * 返回新建的条数（0 = 只刷新了已经有的）。
   */
  const syncMotionRender = React.useCallback(async (paths: string[]) => {
    if (!paths.length) return 0;
    const landed = await onBring(paths, 'assets', 'link');
    let added = 0;
    for (const one of landed) {
      const used = blocksRef.current.some((block) => block.src && srcHitsAsset(block.src, one));
      if (used) continue;
      // eslint-disable-next-line no-await-in-loop
      const resource = await resourceOf(one);
      // eslint-disable-next-line no-await-in-loop
      if (await addMedia(resource as unknown as WorkspaceResource, { follow: true })) added += 1;
    }
    /* 内容换了，播放器里那份要重读（同一路径、新字节） */
    preview.current?.reload?.();
    return added;
  }, [onBring, resourceOf, addMedia]);
  /**
   * 动效页属于一条动效时，它的成片本来就被主进程写进工程自己的 `assets/motion/<id>.mp4`，
   * 这里只把这一条放进时间轴：已经落过的那条就只让播放器重读（路径没变、字节换新，和 PR/AE 的链接一样）。
   * 返回新落上的条数（0 = 只刷新了已有的）。
   */
  const placeMotionClip = React.useCallback(async (id: string) => {
    const src = `assets/motion/${id}.mp4`;
    if (blocksRef.current.some((block) => block.src && srcHitsAsset(block.src, src))) {
      preview.current?.reload?.();
      return 0;
    }
    const resource = await resourceOf(src);
    return (await addMedia(resource as unknown as WorkspaceResource, { follow: true })) ? 1 : 0;
  }, [resourceOf, addMedia]);
  /**
   * Import `files`, then insert them as `where` says (worked out from their real lengths), making room for them where
   * they land on a track with an edit mode: one step to undo.
   */
  const importAndPlace = React.useCallback(async (
    files: File[],
    where: (items: ResourceDragItem[], canvas: StageSize) => { inserts: AssetRunInsert[] } | { error: 'not-clip' | 'locked' },
    mode?: EditMode,
  ): Promise<string | null> => {
    let items: ResourceDragItem[];
    try {
      items = await Promise.all((await onImport(files, 'assets', () => {})).map(resourceOf));
    } catch (e) {
      return e instanceof Error && e.message ? e.message : t('assets.uploadFailed');
    }
    /* 空项目里放进第一个画面：画布随它的比例，片段按新画布摆好；已有素材或手动改过画布就不动 */
    const stage = stageRef.current;
    const follows = firstPictureCanvas(stage, noPictureOnFilm(),
      items.find((item) => (item.kind === 'video' || item.kind === 'image') && item.w && item.h) ?? null);
    const canvas = follows ?? stage;
    const plan = where(items, canvas);
    if ('error' in plan) return plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip');
    const fitStage: Op[] = follows ? [{ op: 'stage', w: follows.w, h: follows.h }] : [];
    const first = plan.inserts[0];
    const last = plan.inserts.at(-1);
    /* the run is one span on its track: from the first's start to the last's end */
    const room = first && last ? roomFor([{ track: first.track, atSec: first.at, durMs: Math.round((last.at - first.at) * 1000) + last.durMs }], mode) : [];
    return edit([
      ...fitStage,
      ...plan.inserts.map((i): Op => ({ op: 'insert', clip: i.element as never, at: i.at, ...(i.track != null ? { track: i.track } : {}) })),
      ...room,
    ], 'history.stepDrop');
  }, [onImport, resourceOf, edit, roomFor, t, noPictureOnFilm]);
  /* on the timeline: where they were dropped, as a drag from the media pane lands */
  const dropFiles = React.useCallback((all: File[], hit: AssetLaneHit | null, atMs: number, mode?: EditMode) => {
    const files = takeSubtitleFiles(all, atMs);
    return files.length ? importAndPlace(files, (items, canvas) => assetRunInsert(items, tracksRef.current, hit, atMs, mode, canvas), mode) : Promise.resolve(null);
  }, [importAndPlace, takeSubtitleFiles]);
  /* a sound recorded with the timeline's record button: where the playhead was as recording began, on a sound track
     with room there */
  /* words spoken in a voice of the library (VoicesPane's Generate), made by Studio's `get tts` as an agent's are (its
     words timed beside it: its captions come by themselves), put on a sound track at the playhead the same way */
  const speakVoice = React.useCallback(async (voice: LibraryVoice, access: VoiceAccess, text: string): Promise<string | null> => {
    const folder = loaded?.project.path;
    if (!folder) return t('timeline.editFail');
    const atMs = snapToFrame(timeRef.current);
    const res = await fetch('/api/get', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        folder, verb: 'tts', via: access.via, ...(access.models[0] ? { model: access.models[0] } : {}),
        args: { text, voice: voice.id, out: `vo-${Date.now().toString(36)}` },
      }),
    }).catch(() => null);
    const body = await res?.json().catch(() => null) as { ok?: boolean; text?: string } | null;
    if (!body?.ok) return body?.text ?? t('timeline.editFail');
    let made: { src?: string; dur?: number } | null = null;
    try { made = JSON.parse(body.text ?? '') as { src?: string; dur?: number }; } catch { made = null; }
    if (!made?.src) return t('timeline.editFail');
    const durMs = Math.round((made.dur ?? 0) * 1000) || undefined;
    const items = [{ path: made.src, name: made.src.replace(/^.*\//, ''), kind: 'audio', ...(durMs ? { durationMs: durMs } : {}) } as ResourceDragItem];
    const plan = assetRunInsert(items, tracksRef.current, soundLaneHit(tracksRef.current, atMs, assetRunMs(items)), atMs);
    if ('error' in plan) return plan.error === 'locked' ? t('timeline.trackLocked') : t('timeline.dropNotClip');
    const why = await edit(plan.inserts.map((i): Op => ({ op: 'insert', clip: i.element as never, at: i.at, ...(i.track != null ? { track: i.track } : {}) })), 'history.stepDrop');
    if (!why) toast.show(t('voiceSpeak.made'));
    return why;
  }, [loaded, edit, toast, t]);
  const recorder = React.useMemo(() => ({
    now: () => snapToFrame(timeRef.current),
    onSave: (file: File, atMs: number) => importAndPlace([file], (items) => (
      assetRunInsert(items, tracksRef.current, soundLaneHit(tracksRef.current, atMs, assetRunMs(items)), atMs))),
  }), [importAndPlace]);
  /* on the picture: at the playhead, pictures on a new track on top, sounds on a sound track */
  const dropFilesOnPicture = React.useCallback((all: File[]) => {
    const atMs = snapToFrame(timeRef.current);
    const files = takeSubtitleFiles(all, atMs);
    if (!files.length) return Promise.resolve(null);
    return importAndPlace(files, (items, canvas) => {
      const sounds = items.filter((f) => f.kind === 'audio');
      const pictures = items.filter((f) => f.kind !== 'audio');
      const tracks = tracksRef.current;
      const heard = sounds.length ? assetRunInsert(sounds, tracks, soundLaneHit(tracks, atMs, assetRunMs(sounds)), atMs) : { inserts: [] };
      const seen = pictures.length ? assetRunInsert(pictures, tracks, { lane: -1, band: 'body' }, atMs, undefined, canvas) : { inserts: [] };
      /* the sounds first: the pictures' new track goes in at the top and moves every track under it down one */
      const inserts = [...('inserts' in heard ? heard.inserts : []), ...('inserts' in seen ? seen.inserts : [])];
      if (inserts.length) return { inserts };
      return 'error' in seen ? seen : 'error' in heard ? heard : { error: 'not-clip' };
    });
  }, [importAndPlace, takeSubtitleFiles]);
  const [pictureDrop, setPictureDrop] = React.useState(false);
  const pictureDropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!isComputerFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setPictureDrop(true);
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPictureDrop(false); },
    onDrop: (e: React.DragEvent) => {
      setPictureDrop(false);
      if (!isComputerFileDrag(e.dataTransfer) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      void dropFilesOnPicture([...e.dataTransfer.files]).then((failed) => { if (failed) toast.show(failed); });
    },
  };
  /* anywhere else in the page a dropped file is imported into the media pane: left to the browser, it would open the
     file in place of Studio. While one is dragged, frames let it through (globals.css) */
  const importDroppedRef = React.useRef<(files: File[]) => void>(() => {});
  importDroppedRef.current = (files) => {
    void onImport(files, 'assets', () => {}).then(
      (landed) => { if (landed.length) toast.show(t('assets.imported').replace('{n}', String(landed.length))); },
      (e: Error) => toast.show(e.message || t('assets.uploadFailed')),
    );
  };
  React.useEffect(() => {
    const root = document.documentElement;
    const done = () => { delete root.dataset.fileDrag; setPictureDrop(false); };
    const over = (e: DragEvent) => {
      if (!e.dataTransfer || !isComputerFileDrag(e.dataTransfer)) return;
      root.dataset.fileDrag = '';
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) done(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer || !isComputerFileDrag(e.dataTransfer)) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer.files.length) importDroppedRef.current([...e.dataTransfer.files]);
    };
    window.addEventListener('dragenter', over);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    /* the drag is over wherever it lands, even where the drop goes no further (the timeline keeps it to itself) */
    window.addEventListener('drop', done, true);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', done);
    return () => {
      done();
      window.removeEventListener('dragenter', over);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', done, true);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', done);
    };
  }, []);
  const onMove = React.useCallback(async (from: string, to: string) => mediaResult(await fetch(`${projectApi}/files`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to }),
  })), [projectApi]);
  const onMoveCheck = React.useCallback(async (from: string, to: string) => {
    const res = await fetch(`${projectApi}/files`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to, check: true }) });
    const body = await res.json().catch(() => ({})) as { unseen?: { file: string; unseen: string[] }[] };
    return res.ok ? body.unseen ?? [] : [];
  }, [projectApi]);
  const onDelete = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' })), [projectApi]);
  const onExtractAudio = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/files/audio`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  })), [projectApi]);
  /* pictures cut out by the local model: made at feather 0, put on the timeline at the playhead — no paint panel */
  const onCutout = React.useCallback((paths: string[]) => {
    const folder = loaded?.project?.path;
    if (!folder || !paths.length) return;
    void (async () => {
      let atMs = timeRef.current;
      let placed = 0;
      for (const path of paths) {
        toast.show(t('editorTools.cutoutWorking'));
        try {
          const made = await api.cutoutFrame(folder, { src: path, feather: 0 });
          const element = assetClipElement({ path: made.src, kind: 'image', endless: true, w: made.width, h: made.height }, stageRef.current);
          if (!element) continue;
          const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
          const failed = await editOps([{ op: 'insert', clip: element as never, at: atMs / 1000, track: { insert: 0 } }], 'history.stepCutout');
          if (failed) { toast.showError(failed); continue; }
          pickNewClip(before);
          placed += 1;
          atMs += STILL_DROP_MS;
        } catch (e) {
          const action = e instanceof ApiError && typeof e.body.action === 'string' ? e.body.action : '';
          toast.showError([e instanceof Error ? e.message : String(e), action].filter(Boolean).join('\n'));
        }
      }
      if (placed) toast.show(t('editorTools.cutoutPlaced'));
      setFilesTick((n) => n + 1);
    })();
  }, [loaded?.project?.path, editOps, pickNewClip, toast, t]);
  /* a picture of the project: the project's card in the projects list */
  const coverSet = React.useCallback((cover: number | null) => {
    setLoaded((current) => current?.project.id === projectId
      ? { ...current, project: { ...current.project, cover: cover ?? undefined } } : current);
    toast.show(t('projects.coverSet'));
  }, [projectId, toast, t]);
  const onSetCover = React.useCallback((path: string) => {
    void api.setCover(projectId, { path }).then(coverSet, () => toast.showError(t('projects.coverFailed')));
  }, [projectId, coverSet, toast, t]);
  const onNewFolder = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/folders`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  })), [projectApi]);
  const reveal = React.useCallback((path: string, original?: boolean) => {
    void fetch(`${projectApi}/reveal`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, ...(original ? { original } : {}) }) });
  }, [projectApi]);

  /* ── picture: the delivery frame, fullscreen ── */
  const stage = film.film?.stage ?? { w: 1920, h: 1080 };
  stageRef.current = stage;
  const empty = !film.film?.tracks.some((tr) => tr.clips.length);
  /* the canvas (the stage in film.html), from the viewer's ratio button or the inspector: another shape
     keeps the canvas's short side (canvasFor; a typed size is that size), and every picture on it is scaled by one
     factor into the new canvas, centered, in the same edit (one undo). Laying the film out again for the new canvas
     is the agent's (the inspector gives the words) */
  /* "Fit (original)": the shape of the film's first picture (canvas-fit's firstPictureSize) */
  const originalSize = React.useMemo(() => firstPictureSize((film.film?.tracks ?? []).flatMap((track) => track.clips), spans), [spans, film.film]);
  /** The edit that makes the canvas `size`, the film fitted into it (see canvas-fit). */
  const canvasOps = React.useCallback((size: { w: number; h: number }): Op[] => {
    const own = new Map(spans.map((span) => [span.id, span.w && span.h ? { w: span.w, h: span.h } : null]));
    const reflows = new Set(spans.filter((span) => span.reflows).map((span) => span.id));
    const looks = new Map(spans.map((span) => [span.id, span.look]));
    const clips = (film.film?.tracks ?? []).flatMap((track) => track.clips.map((clip) => ({
      id: clip.id,
      kind: clip.sound ? 'sound' as const : filmSrcKind(clip.src),
      own: own.get(clip.id) ?? null,
      box: (clip.box as FilmBox | undefined) ?? null,
      reflows: reflows.has(clip.id),
      size: clip.size ?? null,
      fit: looks.get(clip.id)?.fit ?? null,
      position: positionOf(looks.get(clip.id)?.position),
    })));
    return [
      { op: 'stage', w: size.w, h: size.h },
      ...fitToCanvas(clips, stage, size).flatMap((fit) => [
        { op: 'set' as const, clip: fit.id, field: 'box', value: fit.box },
        ...(fit.size ? [{ op: 'set' as const, clip: fit.id, field: 'size', value: fit.size }] : []),
      ]),
    ];
  }, [stage, spans, film.film]);
  /* a canvas size shown on the picture while its width or height is dragged, not kept yet */
  const [canvasDraft, setCanvasDraft] = React.useState<{ w: number; h: number } | null>(null);
  const shownStage = canvasDraft ?? stage;
  /* the picture is the canvas, nothing around it: another shape is another canvas (a delivery frame is the export's) */
  const frameBox = React.useMemo(() => filmFrameBox(shownStage, 'native'), [shownStage]);
  const previewCanvas = React.useCallback((size: { w: number; h: number } | null) => {
    const value = film.film;
    if (!value) return;
    if (!size || (size.w === stage.w && size.h === stage.h)) {
      setCanvasDraft((cur) => { if (cur) preview.current?.update(value); return null; });
      return;
    }
    let shown: Film;
    try { shown = applyOps(structuredClone(value), canvasOps(size)) as Film; } catch { return; }
    setCanvasDraft(size);
    preview.current?.update(shown);
  }, [film.film, stage, canvasOps]);
  const changeCanvas = React.useCallback((next: FilmFrameId, given?: { w: number; h: number }) => {
    const size = given ?? canvasFor(stage, next);
    setCanvasDraft(null);
    if (size.w === stage.w && size.h === stage.h) { if (canvasDraft && film.film) preview.current?.update(film.film); return; }
    void edit(canvasOps(size), 'history.stepEdit');
  }, [edit, stage, canvasOps, canvasDraft, film.film]);
  const stageFullRef = React.useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = React.useState(false);
  React.useEffect(() => {
    if (fullscreen) dismissLibraryPreview.current();
  }, [fullscreen]);
  React.useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === stageFullRef.current && !!stageFullRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageFullRef.current?.requestFullscreen();
  }, []);
  const [volume, setVolumeState] = React.useState(1);
  const [muted, setMutedState] = React.useState(false);
  const [rate, setRateState] = React.useState(1);
  /** Play at this speed from now on (the viewer's playback settings, the full-screen player's). */
  const setSpeed = React.useCallback((speed: number) => {
    player.current.setRate(speed);
    speedRef.current = player.current.rate;
    setRateState(player.current.rate);
  }, []);
  /* full screen only: elsewhere K, M, C and F are the editor's keys */
  useFullscreenKeys({
    enabled: fullscreen,
    onToggle: toggle,
    onToggleMute: () => { player.current.setMuted(!player.current.muted); setMutedState(player.current.muted); },
    onExit: toggleFullscreen,
  });

  /*
   * ── keys (lib/keymap, the scheme chosen in Settings; by default): Space plays, J / K / L shuttle, I / O mark a range,
   * ← / → step a frame (⇧ ten), ↑ / ↓ go from cut to cut, ⌘Z / ⇧⌘Z undo; the timeline's own (⌘B, Q / W, ⌥← / →, N…)
   * through its commands. Not while typing, nor in a dialog. ──
   */
  const tabbed = useTabbedFocus();
  /* K (stop) held down: J and L (back, forward) step a frame (K+J, K+L) */
  const kHeld = React.useRef(false);
  React.useEffect(() => {
    const up = (e: KeyboardEvent) => {
      const key = parseCombo(comboOf({ key: e.key, code: e.code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, MAC) ?? '')?.key;
      if (key && currentKeymap()['shuttle-stop'].some((combo) => parseCombo(combo)?.key === key)) kHeld.current = false;
    };
    const lost = () => { kHeld.current = false; };
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', lost);
    return () => { window.removeEventListener('keyup', up, true); window.removeEventListener('blur', lost); };
  }, []);
  /**
   * With an app that has a chat (lib/host.ts `refer`): ⌘L (Ctrl+L) references what is selected (selectedRefs). True:
   * the key was taken.
   */
  const referKeysRef = React.useRef<(event: KeyboardEvent) => boolean>(() => false);
  referKeysRef.current = (event) => {
    const refer = studioHost?.refer;
    const el = event.target as HTMLElement | null;
    if (!refer || event.defaultPrevented || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return false;
    if (keyAction(event) === 'refer') {
      event.preventDefault();
      for (const ref of selectedRefs()) refer(ref);
      return true;
    }
    return false;
  };
  /* the keys, read fresh each time (they act on what is selected and marked now) */
  const keyNowRef = React.useRef<(event: KeyboardEvent) => void>(() => {});
  keyNowRef.current = (event) => {
    if (referKeysRef.current(event)) return;
    const el = event.target as HTMLElement | null;
    const cmd = keyAction(event);
    if (cmd === 'undo' || cmd === 'redo') {
      if (isTypingTarget(el) || el?.closest('[role="dialog"]')) return;
      event.preventDefault();
      /* the toolbar's buttons are disabled while the agent writes; the keys are the same door, so they are closed too
         (the step is not lost: the person can undo it when the write is done) */
      if (structureLocked) { lockNote(); return; }
      /* not checked against canUndo: a nudge on the picture not written yet is written first, and is the step undone */
      stepHistory(cmd);
      return;
    }
    if (cmd === 'play-pause') {
      /* the library's panes are Studio's own: Space plays there too (its "+" just pressed is not pressed again), but
         not in its search field */
      if (el?.closest?.('[data-studio-library]') ? isTextField(el) : isTypingTarget(el)) return;
      if (event.repeat) { event.preventDefault(); return; }
      if (el?.closest('[role="dialog"]')) return;
      /* a source preview or an audition holds the picture: Space plays the film, so the preview goes */
      if (previewTargetRef.current) {
        event.preventDefault();
        clearPreviewOverlay.current();
        toggle();
        return;
      }
      if (tabbed.current && el?.closest('button, a, [role="button"]')) return;
      event.preventDefault();
      const active = document.activeElement;
      if (!tabbed.current && active && active !== document.body && 'blur' in active) (active as HTMLElement).blur();
      toggle();
      return;
    }
    if (event.defaultPrevented || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return;
    /* Esc lets the range go as it lets the selection go (those listen on their own); a menu or a panel open takes it */
    if (event.key === 'Escape' && !document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) {
      if (dismissLibraryPreview.current()) { event.preventDefault(); return; }
      if (markedRange) setMarkedRange(null);
    }
    if (!cmd) return;
    /* a menu or a list open has the arrows; a slider (the ruler, a volume) steps itself with ← / → */
    if (el?.closest?.('[role="menu"], [role="listbox"]') && (/^(frame|second|prev|next|start|end|nudge)/.test(cmd) || cmd === 'overwrite-track-down')) return;
    if (el?.closest?.('[role="slider"], input[type="range"]') && /^(frame|second|start|end)/.test(cmd)) return;
    const commands = timelineCommands.current;
    const now = player.current.time() * 1000;
    const go = (ms: number) => { pause(); seek(Math.max(0, Math.min(totalMs, ms))); };
    const take = () => event.preventDefault();
    const once = !event.repeat;
    switch (cmd) {
      case 'shuttle-back': case 'shuttle-stop': case 'shuttle-forward': {
        /* the source viewer has its own playhead: J / K / L are the film's only while the film is shown */
        if (pickedMedia || !(totalMs > 0)) return;
        take();
        if (cmd === 'shuttle-stop') { kHeld.current = true; if (once) shuttle('k'); return; }
        if (kHeld.current) { go(stepFrames(now, cmd === 'shuttle-back' ? -1 : 1)); return; }
        if (once) shuttle(cmd === 'shuttle-back' ? 'j' : 'l');
        return;
      }
      case 'mark-in': case 'mark-out':
        if (!(totalMs > 0)) return;
        take();
        /* an end that would leave no range (I at the film's end) leaves the range as it was */
        setMarkedRange((cur) => markRange(cur, cmd === 'mark-in' ? 'in' : 'out', snapToFrame(now), totalMs) ?? cur);
        return;
      case 'clear-range':
        if (!markedRange) return;
        take();
        setMarkedRange(null);
        return;
      case 'go-in': case 'go-out':
        if (!markedRange) return;
        take();
        go(cmd === 'go-in' ? markedRange.startMs : markedRange.endMs);
        return;
      case 'loop':
        take();
        if (once) setLoop((on) => !on);
        return;
      case 'play-range':
        if (!(totalMs > 0)) return;
        take();
        if (!once) return;
        if (markedRange) playRange(markedRange); else toggle();
        return;
      case 'frame-back': case 'frame-forward': case 'jump-back': case 'jump-forward': case 'start': case 'end': {
        if (!(totalMs > 0)) return;
        take();
        /* a frame (or ten, ⇧) on from the frame the playhead is on, so stepping never drifts */
        const frames = (cmd.endsWith('back') ? -1 : 1) * (cmd.startsWith('jump') ? JUMP_FRAMES : 1);
        const next = cmd === 'start' ? 0 : cmd === 'end' ? totalMs : stepFrames(now, frames);
        pause();
        seek(Math.max(0, Math.min(totalMs, next)));
        return;
      }
      case 'prev-keyframe': case 'next-keyframe': {
        if (!selectedBlocks.length || !(totalMs > 0)) return;
        take();
        const points = selectedBlocks.flatMap((block) => {
          const clip = keyframeClipOf(block);
          return clip ? keyframeTimes(clip, block.startMs, block.endMs, filmRef.current?.keyframes) : [];
        });
        const to = nextCut(points.sort((a, b) => a - b), now, cmd === 'next-keyframe' ? 1 : -1);
        if (to != null) go(to);
        return;
      }
      case 'prev-cut': case 'next-cut': {
        if (!(totalMs > 0)) return;
        take();
        const to = nextCut(cutPoints(tracksRef.current), now, cmd === 'next-cut' ? 1 : -1);
        if (to != null) go(to);
        return;
      }
      case 'toggle-clip': {
        const edits = toggleClipEdits(selectedClips);
        if (!edits.length) return;
        take();
        if (once) void editBlocks(edits);
        return;
      }
      case 'duplicate':
        if (!selectedBlocks.length) return;
        take();
        if (once) void duplicateBlocks(selectedBlocks);
        return;
      case 'add-marker': case 'next-marker': case 'prev-marker':
        /* markers (use-editor-tools): the film's, while the film is shown */
        if (pickedMedia || !(totalMs > 0) || !once) return;
        take();
        tools.onKey(cmd);
        return;
      case 'insert-source': case 'overwrite-source':
        /* the source viewer's keys (it takes them first while it is up) */
        return;
      case 'range-clip': {
        /* ⇧X: the range is the selected clips' span */
        if (!selectedBlocks.length) return;
        take();
        setMarkedRange({ startMs: Math.min(...selectedBlocks.map((b) => b.startMs)), endMs: Math.max(...selectedBlocks.map((b) => b.endMs)) });
        return;
      }
      case 'copy-attrs': if (!selectedBlocks.length) return; take(); if (once) copyAttrs(selectedClips); return;
      case 'paste-attrs': if (!selectedBlocks.length) return; take(); if (once) askPasteAttrs(selectedClips); return;
      case 'speed': {
        /* ⌘R: the selected clip's speed, in the inspector */
        if (selectedBlocks.length !== 1 || !once) return;
        take();
        setInspectorContent('selection');
        setInspectorOpen(true);
        /* the number beside the slider: typed into at once */
        window.setTimeout(() => document.querySelector<HTMLInputElement>(`[data-speed-field] input[aria-label="${t('inspector.speed')}"]:not([type=range])`)?.focus(), 80);
        return;
      }
      case 'compound': {
        /* ⌥G: the selected clips made one compound clip */
        const picked = selectedBlocks.filter((b) => b.clipId);
        if (!picked.length || !once) return;
        take();
        void makeCompound(picked).then((err) => { if (err) toast.showError(err); });
        return;
      }
      case 'uncompound': {
        /* ⌥⇧G: the selected compound clip taken apart */
        const held = selectedBlocks.find((b) => compoundFolder(b.src));
        if (!held || !once) return;
        take();
        void breakCompound(held).then((err) => { if (err) toast.showError(err); });
        return;
      }
      case 'clip-gain-down-3db': {
        /* AI-00: the selected clips' material gain −3 dB, the same command as the menu and palette */
        if (!once) return;
        take();
        void runLowerGain(selectedClips, 'shortcut');
        return;
      }
      case 'command-palette': {
        if (!once) return;
        take();
        setPaletteOpen(true);
        return;
      }
      case 'detach-audio': {
        /* ⇧⌃S: the selected videos' sounds, each on a track of its own */
        const videos = selectedBlocks.filter(hasSoundToDetach);
        if (!videos.length || !once) return;
        take();
        void detachAudio(videos).then((err) => { if (err) toast.showError(err); });
        return;
      }
      default:
        break;
    }
    if (!commands || !timelineOpen) return;
    switch (cmd) {
      case 'split': take(); if (once) commands.split(); return;
      case 'split-all': take(); if (once) commands.splitAll(); return;
      case 'cut': if (!selectedBlocks.length) return; take(); if (once) commands.cut(); return;
      case 'trim-start-back': case 'trim-start-forward': case 'trim-end-back': case 'trim-end-forward':
        if (!selectedBlocks.length) return;
        take();
        if (once) commands.trimFrame(cmd.startsWith('trim-start') ? 'start' : 'end', cmd.endsWith('-back') ? -1 : 1);
        return;
      case 'nudge-fast-back': case 'nudge-fast-forward':
      case 'nudge-back': case 'nudge-forward':
        if (!selectedBlocks.length) return;
        take();
        commands.nudge((cmd.endsWith('-back') ? -1 : 1) * (cmd.startsWith('nudge-fast') ? 5 : 1));
        return;
      case 'overwrite-track-down':
        if (!selectedBlocks.length) return;
        take();
        if (once) commands.overwriteTrackDown();
        return;
      case 'zoom-fit': take(); commands.zoomFit(); return;
      case 'select-left': case 'select-right': take(); if (once) commands.selectSide(cmd === 'select-left' ? -1 : 1); return;
      case 'ripple-start': take(); if (once) commands.rippleTrimStart(); return;
      case 'ripple-end': take(); if (once) commands.rippleTrimEnd(); return;
      case 'toggle-snap': case 'toggle-magnet': case 'toggle-linkage': case 'toggle-crossfade-controls': {
        take();
        if (!once) return;
        /* ⇧F draws or hides the fade and crossfade controls; it plans no edit, so no command is needed */
        if (cmd === 'toggle-crossfade-controls') {
          const on = !readTimelinePrefs().crossfadeControls;
          writeTimelinePref('crossfadeControls', on);
          toast.show(`${t('timeline.crossfadeControls')} · ${t(`timeline.crossfadeControls${on ? 'On' : 'Off'}`)}`);
          return;
        }
        const pref = cmd === 'toggle-snap' ? 'snap' : cmd === 'toggle-magnet' ? 'magnet' : 'linkage';
        const on = !readTimelinePrefs()[pref];
        if (pref === 'snap') commands.toggleSnap();
        else if (pref === 'magnet') commands.toggleMagnet();
        else commands.toggleLinkage();
        toast.show(`${t(`timeline.${pref}`)} · ${t(`timeline.${pref}${on ? 'On' : 'Off'}`)}`);
        return;
      }
      default:
    }
  };
  /* the same keys pressed while the picture has focus come through the preview (key events stay in their document) */
  const onKeyRef = React.useRef<(event: KeyboardEvent) => void>(() => {});
  React.useEffect(() => {
    if (stagePage) return undefined;
    const onKey = (event: KeyboardEvent) => keyNowRef.current(event);
    onKeyRef.current = onKey;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /* ⌘V with the picture's keyboard pastes what was copied last, as the timeline's does (which does not hear it) */
  const pasteKeyRef = React.useRef<() => void>(() => {});
  pasteKeyRef.current = () => {
    if (!layerBoardRef.current && !clipboard.length) return;
    const lane = selectedBlocks[0] ? laneOfBlock(timelineTracks, selectedBlocks[0].id) : null;
    void pasteAt(lane, timeRef.current).then((f) => { if (f) toast.show(f); });
  };
  const previewKey = React.useCallback((event: KeyboardEvent) => {
    if (keyAction(event) === 'paste' && !event.defaultPrevented) { event.preventDefault(); pasteKeyRef.current(); return; }
    onKeyRef.current(event);
  }, []);

  /* ── top bar: title, menus, panels ── */
  const [renaming, setRenaming] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState('');
  const title = loaded?.project.name ?? '';
  /* the film as a whole, for the inspector when nothing is selected, and its tracks' badges */
  const filmSummary = React.useMemo(() => {
    const tracks = film.film?.tracks ?? [];
    return { title, durationMs: totalMs, tracks: tracks.length, clips: tracks.reduce((n, tr) => n + tr.clips.length, 0), empty, badges: filmTrackBadges(tracks) };
  }, [title, totalMs, film.film?.tracks, empty]);
  const startRename = () => { setTitleDraft(title); setRenaming(true); };
  /* the film at the playhead, drawn by Studio as the projects list will show it */
  const coverFromFrame = () => {
    if (previewError || totalMs <= 0) { toast.show(t('project.filmNotReady')); return; }
    void api.setCover(projectId, { ms: Math.max(0, Math.min(totalMs - 1, timeRef.current)) })
      .then(coverSet, () => toast.showError(t('projects.coverFailed')));
  };
  /* the app's "New Tab" (its menu): the projects, to pick what the new tab shows */
  React.useEffect(() => studioHost?.tabs?.onPick(() => setProjectsOpen(true)), []);
  React.useEffect(() => { if (title) studioHost?.tabs?.report({ title }); }, [title]);
  const renameError = (e: unknown, name: string) =>
    toast.showError(e instanceof ApiError && e.body.code === 'agent-running' ? t('projects.agentRunningRename')
      : e instanceof ApiError && e.body.code === 'export-running' ? t('projects.exportRunningRename')
      : e instanceof ApiError && e.body.code === 'folder-busy' ? t('projects.folderBusyRename')
      : e instanceof ApiError && e.status === 409 ? t('projects.renameTaken').replace('{name}', name) : t('project.renameFailed'));
  const commitTitle = async (draft = titleDraft) => {
    setRenaming(false);
    const next = draft.trim();
    if (!next || next === title || !loaded) return false;
    setLoaded({ ...loaded, project: { ...loaded.project, name: next } });
    try { const project = await api.rename(projectId, next); setLoaded((l) => (l ? { ...l, project } : l)); return true; }
    catch (e) {
      setLoaded((l) => (l ? { ...l, project: { ...l.project, name: title } } : l));
      renameError(e, next);
      return false;
    }
  };
  /* the projects window: closed, open on the projects (true), or on the examples (and one example's page) */
  const [projectsOpen, setProjectsOpen] = React.useState<boolean | { example?: string }>(false);
  /* the library's skills as the app's chat asked to show them (LibraryDrawer `showSkills`) */
  const [skillsShown, setSkillsShown] = React.useState<SkillsRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useSettings();
  /* captions of what is said (the library's captions): what went wrong, shown there; with no service to transcribe, it opens Services */
  const [subtitleProblem, setSubtitleProblem] = React.useState<{ text: string; connect: boolean } | null>(null);
  const [captionsMaking, setCaptionsMaking] = React.useState(false);
  /**
   * The library's New captions of what is said: by every clip with a transcript and those ticked; in the words said
   * (`original`, on the track of speech, else a new one), translated (on a track of its own), or both.
   */
  const makeCaptions = React.useCallback(async ({ original, translate }: CaptionsMake) => {
    setSubtitleProblem(null);
    setCaptionsMaking(true);
    try {
      const chosen = heardClips.filter((h) => h.transcribed || captionPicked.has(h.clipId));
      /* the chosen clips with no transcript yet are transcribed first; those with one are used as they are (a voice made
         with its words timed is never heard again), and made captions even when the rest cannot be transcribed (which
         the library then says, and why) */
      const need = [...new Set(chosen.filter((h) => !h.transcribed).map((h) => h.src))];
      if (need.length) {
        const r = await subs.transcribe(need);
        if (!r.ok) {
          setSubtitleProblem({ text: r.error ?? '', connect: !!r.needsTranscriber });
          if (!chosen.some((h) => h.transcribed)) return;
        }
      }
      /* what speaks is what has its words (a clip not ticked has none): the captions follow whatever speaks from now on */
      const src = original ? await captionsFromSpeech(null) : null;
      if (original && !src) return;
      if (translate && src) await translateTrack({ src }, translate);
      else if (translate) {
        /* the translation alone: of what is said, kept nowhere in the words said */
        const got = await fetch(`/api/projects/${encodeURIComponent(projectId)}/caption-tracks/speech`).then((r) => (r.ok ? r.json() : null), () => null) as { text?: string } | null;
        if (!got?.text?.includes('-->')) { toast.show(t('timeline.captionsNone')); return; }
        await translateTrack({ text: got.text, name: `${t('captionTrack.fileName')}.${translate}` }, translate);
      }
    } finally { setCaptionsMaking(false); }
  }, [subs, heardClips, captionPicked, captionsFromSpeech, translateTrack, projectId, toast, t]);
  /* the disc's Subtitle sector: one clip's own sound transcribed, cancellable by pressing the sector again */
  const [transcribingClipSrc, setTranscribingClipSrc] = React.useState<string | null>(null);
  /** How far this transcription has got, 0–100 (a local one: it is heard in windows and says so); null: unknown. */
  const [transcribingPct, setTranscribingPct] = React.useState<number | null>(null);
  const transcribeAbort = React.useRef<AbortController | null>(null);
  const transcribeClip = React.useCallback(async (block: TimelineBlock) => {
    if (!block.src || transcribeAbort.current) return;
    const ctrl = new AbortController();
    transcribeAbort.current = ctrl;
    const taskId = crypto.randomUUID();
    setTranscribingClipSrc(block.src);
    setTranscribingPct(null);
    const poll = window.setInterval(() => {
      if (ctrl.signal.aborted) return;
      void fetchTranscribeProgress(taskId).then((at) => {
        if (at && at.phase !== 'idle' && !ctrl.signal.aborted) setTranscribingPct(at.pct);
      });
    }, 500);
    try {
      const r = await subs.transcribe([block.src], ctrl.signal, taskId);
      if (!r.ok && !ctrl.signal.aborted) {
        setSubtitleProblem({ text: r.error ?? '', connect: !!r.needsTranscriber });
        if (r.error) toast.showError(r.error);
      }
      /* 转写完就把字幕填进时间轴（2026-12-18）：识别出的话直接成为字幕轨上的一句一句，不必再去库里点一次
         「新建字幕」。一次写入一个撤销步骤；填不进去（一句话也没有）就不填，也不报错。 */
      if (r.ok && !ctrl.signal.aborted) {
        const filled = await captionsFromSpeech(null);
        if (filled) toast.show(t('timeline.captionsFilled'));
      }
    } finally {
      window.clearInterval(poll);
      if (transcribeAbort.current === ctrl) { transcribeAbort.current = null; setTranscribingClipSrc(null); setTranscribingPct(null); }
    }
  }, [subs, toast, captionsFromSpeech, t]);
  const cancelTranscribeClip = React.useCallback(() => transcribeAbort.current?.abort(), []);
  React.useEffect(() => () => { transcribeAbort.current?.abort(); }, [projectId]);
  /** The library's New captions of a subtitle file: as it is, translated, or both. */
  const captionsFromFile = React.useCallback(async (file: File, { original, translate }: CaptionsMake) => {
    setCaptionsMaking(true);
    try {
      const src = original ? await newCaptionTrack(file) : null;
      if (original && !src) return;
      if (translate) await translateTrack(src ? { src } : { text: await file.text(), name: `${file.name.replace(/\.[^.]+$/, '')}.${translate}` }, translate);
    } finally { setCaptionsMaking(false); }
  }, [newCaptionTrack, translateTrack]);
  const [desktopOpen, setDesktopOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const history = useProjectHistory(projectId, { onError: toast.showError, beforeChange: film.settled });
  const forgetSteps = React.useRef(film.forget);
  forgetSteps.current = film.forget;
  const refreshHistory = React.useRef(history.refresh);
  refreshHistory.current = history.refresh;
  const historyOpenRef = React.useRef(historyOpen);
  historyOpenRef.current = historyOpen;
  React.useEffect(() => {
    /* a history action, at once; the folder changing (an edit, the agent's writes) while the panel shows its uncommitted
       changes, once the burst settles */
    let later: ReturnType<typeof setTimeout> | null = null;
    const stop = projectEvents(projectId, (e) => {
      /* a version restored, here or in another window: the folder's files changed under the editor. Its undo steps
         were of the film before, and the film, its settings, markers and captions are read again (each where it is
         kept: use-editor-tools, use-film-subtitles, caption-tracks) */
      if (historyMoved(e)) {
        forgetSteps.current();
        void api.film(projectId).then((f) => { setLoaded(f); }, () => {});
        void api.settings(projectId).then(setSettings, () => {});
      }
      if (e.type === 'history') { void refreshHistory.current(); return; }
      if ((e.type === 'film' || e.type === 'files') && historyOpenRef.current) {
        if (later) clearTimeout(later);
        later = setTimeout(() => { later = null; void refreshHistory.current(); }, 400);
      }
    });
    return () => { if (later) clearTimeout(later); stop(); };
  }, [projectId]);
  const openHistory = () => {
    pause();
    setHistoryOpen((v) => !v);
  };
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportClipId, setExportClipId] = React.useState<string | null>(null);
  /* the picture's menu is built before this: it reaches export through a ref */
  const exportTrayRef = React.useRef<ExportTrayHandle>(null);
  const openClipExport = React.useCallback((clipId: string) => {
    if (!(totalMs > 0)) { toast.show(t('project.filmNotReady')); return; }
    setExportClipId(clipId);
    setExportOpen(true);
  }, [totalMs, toast, t]);
  openClipExportRef.current = openClipExport;
  const mgBlocks = React.useMemo(() => timelineTracks
    .filter((tr) => !tr.hidden)
    .flatMap((tr) => tr.blocks)
    .filter((b) => b.kind === 'mg' && b.clipId && b.endMs > b.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((b) => ({ clipId: b.clipId!, label: b.title || b.clipId!, startMs: b.startMs, durMs: b.endMs - b.startMs })), [timelineTracks]);
  const exportFilm = React.useMemo(
    () => (film.film ? filmShape(film.film as unknown as FilmDoc, info?.spans ?? [], mediaFacts) : null),
    [film.film, info, mediaFacts],
  );

  /* ── 标题栏的菜单栏 (components/AppMenuBar)：软件本来就有的事，排成 文件 · 视图 · 工具 · 帮助 ──
     工程的文档格式是 .hgc（apps/desktop/src/hgc.mjs；用户口径 2026-12-23：保存/另存为都以它为主）。
     保存：让 app 现在就把磁盘上这一版记进工程目录的 Project.hgc（自动保存写的也是这一份），并说一声版本号。
     另存为：app 问一句存到哪儿，写一份把素材一起带上的便携 .hgc —— 整个文件可以拷到别的电脑再打开。
     app 不在时（浏览器里直接看 Studio）退回原来的做法：保存只把手上那一笔推完；另存为复制整个项目文件夹。 */
  const [saveAsOpen, setSaveAsOpen] = React.useState(false);
  const documentHost = studioHost?.document;
  const saveNow = React.useCallback(() => {
    stageControl.current?.flushPending();
    if (!documentHost) { toast.show(t('menuBar.saved')); return; }
    toast.show(t('menuBar.saving'));
    void documentHost.save().then((result) => {
      if (!result.ok) { toast.showError(t('menuBar.saveFailed').replace('{error}', result.error ?? '')); return; }
      toast.show(t('menuBar.savedHgc').replace('{revision}', String(result.revision ?? '')));
    }, (error: unknown) => toast.showError(t('menuBar.saveFailed').replace('{error}', error instanceof Error ? error.message : String(error))));
  }, [documentHost, t, toast]);
  /* 没有 app 桥时的退路：还是原来那个「复制整份项目文件夹」的对话框 */
  const saveAsCopy = React.useCallback(() => {
    stageControl.current?.flushPending?.();
    setSaveAsOpen(false);
    void api.duplicateProject(projectId, t('menuBar.saveAsName').replace('{name}', title)).then((copy) => {
      toast.show(t('menuBar.savedAs').replace('{name}', copy.name));
      onProject(copy.id);
    }, (error: unknown) => toast.showError(t('menuBar.saveAsFailed').replace('{error}', error instanceof Error ? error.message : String(error))));
  }, [onProject, projectId, t, title, toast]);
  const saveAsNow = React.useCallback(() => {
    stageControl.current?.flushPending?.();
    if (!documentHost) { setSaveAsOpen(true); return; }
    void documentHost.saveAs(title).then((result) => {
      if (result.cancelled) return;
      if (!result.ok) { toast.showError(t('menuBar.saveFailed').replace('{error}', result.error ?? '')); return; }
      toast.show(t('menuBar.savedAsHgc').replace('{name}', result.file ?? ''));
    }, (error: unknown) => toast.showError(t('menuBar.saveFailed').replace('{error}', error instanceof Error ? error.message : String(error))));
  }, [documentHost, t, title, toast]);
  const newProjectFromMenu = React.useCallback(() => {
    void api.newProject(t('project.untitled')).then((next) => onProject(next.id),
      (error: unknown) => toast.showError(error instanceof Error ? error.message : String(error)));
  }, [onProject, t, toast]);
  const showAbout = React.useCallback(() => {
    void api.version().then((known) => toast.show(t('menuBar.aboutBody').replace('{version}', known.version)), () => toast.show('HHAIStudio'));
  }, [t, toast]);
  const openExportCenter = React.useCallback(() => {
    if (!(totalMs > 0)) { toast.show(t('project.filmNotReady')); return; }
    setExportOpen(true);
  }, [totalMs, toast, t]);
  /* 样式 › 界面主题：和 Settings 里那个选择是同一个值（theme 的 store，一处改，所有页面跟着变） */
  const [themeMode, setThemeMode] = useThemeMode();
  /* 样式 › 时间轴：时间轴自己的开关（原子、磁吸、联动、自动交叉淡化、淡化控件），写的就是 Settings 里那几个 */
  const timelineSwitches = useTimelinePrefs();
  const flipSwitch = React.useCallback((pref: 'snap' | 'magnet' | 'linkage' | 'autoCrossfade' | 'crossfadeControls') => {
    writeTimelinePref(pref, !readTimelinePrefs()[pref]);
  }, []);
  /* 帮助 › 检查更新：桌面端自己的更新器（apps/desktop/src/updates.mjs，经 preload 的 openfilmNative），一句话说结果 */
  const checkForUpdates = React.useCallback(() => {
    const ask = studioHost?.update?.check;
    if (!ask) { toast.show(t('menuBar.updateOff')); return; }
    toast.show(t('menuBar.updateChecking'));
    void ask().then((state) => {
      if (!state || state.status === 'off') { toast.show(t('menuBar.updateOff')); return; }
      if (state.availableVersion || state.status === 'available' || state.status === 'downloading'
        || state.status === 'staging' || state.status === 'ready') {
        toast.show(t('menuBar.updateFound').replace('{version}', state.availableVersion ?? state.version));
        return;
      }
      if (state.error === 'offline') { toast.show(t('menuBar.updateOffline')); return; }
      if (state.error) { toast.show(t('menuBar.updateFailed').replace('{error}', state.error)); return; }
      toast.show(t('menuBar.updateCurrent'));
    }, (error: unknown) => toast.show(t('menuBar.updateFailed').replace('{error}', error instanceof Error ? error.message : String(error))));
  }, [t, toast]);
  /* 编辑 › …：走的是时间轴自己的那套（选中、剪切、复制、粘贴、删除、全选都由它管着），菜单只是入口 */
  const needClips = React.useCallback(() => { toast.show(t('menuBar.needClips')); }, [t, toast]);
  const cutClips = React.useCallback(() => {
    if (structureLocked) { lockNote(); return; }
    if (!selectedBlocks.length) { needClips(); return; }
    const commands = timelineCommands.current;
    if (!commands) { toast.show(t('menuBar.needTimeline')); return; }
    commands.cut();
  }, [lockNote, needClips, selectedBlocks.length, structureLocked, t, toast]);
  const copyClipsNow = React.useCallback(() => {
    if (!selectedClips.length) { needClips(); return; }
    copyBlocks(selectedClips);
  }, [copyBlocks, needClips, selectedClips]);
  const pasteClipsNow = React.useCallback(() => {
    if (!clipboard.length) { toast.show(t('timeline.menuPasteEmpty')); return; }
    if (structureLocked) { lockNote(); return; }
    void pasteAt(null, Math.round(timeMs), false).then((why) => { if (why) toast.show(why); });
  }, [clipboard.length, lockNote, pasteAt, structureLocked, t, timeMs, toast]);
  const removeSelectedNow = React.useCallback(() => {
    if (structureLocked) { lockNote(); return; }
    if (!selectedClips.length) { needClips(); return; }
    void removeBlocks(selectedClips).then((why) => { if (why) toast.show(why); });
  }, [lockNote, needClips, removeBlocks, selectedClips, structureLocked, toast]);
  const selectAllClips = React.useCallback(() => {
    const keys = timelineTracks.filter((tr) => !tr.locked).flatMap((tr) => tr.blocks).filter((b) => b.loc).map((b) => b.clipId ?? b.id);
    if (!keys.length) { needClips(); return; }
    setSelectedKeys(keys);
  }, [needClips, timelineTracks]);
  /* 添加 › …：素材面板自己的导入（一份复制进 assets），以及时间轴的标记 */
  const importMediaNow = React.useCallback(() => { void importOwn().catch(() => null); }, [importOwn]);
  const importFolderNow = React.useCallback(() => {
    void paletteChooseFolder().then((path) => (path ? paletteImportFolder(path) : null)).catch(() => null);
  }, [paletteChooseFolder, paletteImportFolder]);
  const addMarkerNow = React.useCallback(() => {
    if (!(totalMs > 0)) { toast.show(t('project.filmNotReady')); return; }
    tools.onKey('add-marker');
  }, [t, toast, tools, totalMs]);
  /* ⌘/Ctrl+S 与 ⇧⌘/Ctrl+S：和 文件 › 保存 / 另存为 同一条路，不再有第二套写入方式 */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (event.shiftKey) saveAsNow();
      else saveNow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveAsNow, saveNow]);
  const appMenuGroups = React.useMemo<MenuBarGroup[]>(() => {
    /* 视图菜单列全部工作页（素材/剪辑/合成/调色/音频/交付/画布），不止画布：这是画布页上唯一不先
       「返回主界面」也能换页的地方（QA B12） */
    const pages: WorkspacePage[] = [...WORKSPACE_PAGES];
    return [
      {
        id: 'file',
        label: t('menuBar.file'),
        items: [
          { id: 'new-project', label: t('menuBar.newProject'), run: newProjectFromMenu },
          { id: 'open-project', label: t('menuBar.openProject'), run: () => setProjectsOpen(true) },
          /* .hgc 是工程文档：另存为写出来的文件，也从这里打开（app 不在时不出现这一条） */
          ...(documentHost?.open ? [{ id: 'open-hgc', label: t('menuBar.openHgc'), run: () => void documentHost.open?.() }] : []),
          { separator: true, id: 'file-1' },
          { id: 'save', label: t('menuBar.save'), shortcut: 'Ctrl+S', run: saveNow },
          { id: 'save-as', label: t('menuBar.saveAs'), shortcut: 'Ctrl+Shift+S', run: saveAsNow },
          { separator: true, id: 'file-2' },
          { id: 'reveal', label: t('menuBar.reveal'), run: () => reveal('') },
          { id: 'close-project', label: t('menuBar.closeProject'), run: onLeave },
        ],
      },
      {
        id: 'edit',
        label: t('menuBar.edit'),
        items: [
          { id: 'undo', label: t('menuBar.undo'), shortcut: 'Ctrl+Z', disabled: !timelineHistory.canUndo,
            run: () => timelineHistory.step('undo') },
          { id: 'redo', label: t('menuBar.redo'), shortcut: 'Ctrl+Shift+Z', disabled: !timelineHistory.canRedo,
            run: () => timelineHistory.step('redo') },
          { separator: true, id: 'edit-1' },
          { id: 'cut', label: t('menuBar.cut'), shortcut: 'Ctrl+X', disabled: !selectedBlocks.length, run: cutClips },
          { id: 'copy', label: t('menuBar.copy'), shortcut: 'Ctrl+C', disabled: !selectedClips.length, run: copyClipsNow },
          { id: 'paste', label: t('menuBar.paste'), shortcut: 'Ctrl+V', disabled: !clipboard.length, run: pasteClipsNow },
          { id: 'remove', label: t('menuBar.remove'), shortcut: 'Delete', disabled: !selectedClips.length, run: removeSelectedNow },
          { separator: true, id: 'edit-2' },
          { id: 'select-all', label: t('menuBar.selectAll'), shortcut: 'Ctrl+A', run: selectAllClips },
          { id: 'copy-attrs', label: t('menuBar.copyAttrs'), shortcut: 'Ctrl+Shift+C', disabled: !selectedClips.length,
            run: () => copyAttrs(selectedClips) },
          { id: 'paste-attrs', label: t('menuBar.pasteAttrs'), shortcut: 'Ctrl+Shift+V', disabled: !selectedClips.length || !copiedAttrs,
            run: () => askPasteAttrs(selectedClips) },
        ],
      },
      {
        id: 'add',
        label: t('menuBar.add'),
        items: [
          { id: 'import-media', label: t('menuBar.importMedia'), shortcut: 'Ctrl+I', run: importMediaNow },
          { id: 'import-folder', label: t('menuBar.importFolder'), run: importFolderNow },
          { separator: true, id: 'add-1' },
          { id: 'add-blood', label: t('menuBar.addBlood'), run: addBloodFilmNow },
          { separator: true, id: 'add-2' },
          { id: 'add-marker', label: t('menuBar.addMarker'), disabled: !(totalMs > 0), run: addMarkerNow },
        ],
      },
      {
        id: 'style',
        label: t('menuBar.style'),
        items: [
          { id: 'theme-dark', label: t('menuBar.themeDark'), checked: themeMode === 'dark', run: () => setThemeMode('dark') },
          { id: 'theme-light', label: t('menuBar.themeLight'), checked: themeMode === 'light', run: () => setThemeMode('light') },
          { id: 'theme-system', label: t('menuBar.themeSystem'), checked: themeMode === 'system', run: () => setThemeMode('system') },
          { id: 'theme-adx', label: t('menuBar.themeAdx'), checked: themeMode === 'adx-like', run: () => setThemeMode('adx-like') },
          { separator: true, id: 'style-1' },
          { id: 'switch-snap', label: t('menuBar.snap'), checked: timelineSwitches.snap, run: () => flipSwitch('snap') },
          { id: 'switch-magnet', label: t('menuBar.magnet'), checked: timelineSwitches.magnet, run: () => flipSwitch('magnet') },
          { id: 'switch-linkage', label: t('menuBar.linkage'), checked: timelineSwitches.linkage, run: () => flipSwitch('linkage') },
          { id: 'switch-auto-crossfade', label: t('menuBar.autoCrossfade'), checked: timelineSwitches.autoCrossfade,
            run: () => flipSwitch('autoCrossfade') },
          { id: 'switch-fade-controls', label: t('menuBar.fadeControls'), checked: timelineSwitches.crossfadeControls,
            run: () => flipSwitch('crossfadeControls') },
        ],
      },
      {
        id: 'view',
        label: t('menuBar.view'),
        items: [
          ...pages.map((page) => ({
            id: `page-${page}`,
            label: t(`workspacePages.${page}`),
            run: () => showPage(page),
          })),
          { separator: true, id: 'view-1' },
          { id: 'panel-inspector', label: t('menuBar.panelInspector'), checked: Boolean(editPrefs.inspector),
            run: () => setInspectorOpen(!editPrefs.inspector) },
          { id: 'panel-timeline', label: t('menuBar.panelTimeline'), checked: Boolean(editPrefs.timeline),
            run: () => updateWorkspace({ timeline: !editPrefs.timeline }) },
          { id: 'panel-library', label: t('menuBar.panelLibrary'), checked: libraryOpen, run: () => openLibrary(!libraryOpen) },
          { id: 'panel-mixer', label: t('menuBar.panelMixer'), checked: Boolean(editPrefs.mixer),
            run: () => updateWorkspace({ mixer: !editPrefs.mixer }) },
          { id: 'panel-scopes', label: t('menuBar.panelScopes'), checked: Boolean(editPrefs.scopes),
            run: () => updateWorkspace({ scopes: !editPrefs.scopes }) },
          { separator: true, id: 'view-2' },
          { id: 'zoom-fit', label: t('menuBar.zoomFit'), shortcut: 'Shift+Z', disabled: !timelineOpen,
            run: () => timelineCommands.current?.zoomFit() },
          { id: 'fullscreen', label: t('menuBar.fullscreen'), checked: fullscreen, run: toggleFullscreen },
        ],
      },
      {
        id: 'options',
        label: t('menuBar.optionsGroup'),
        items: [
          { id: 'options', label: t('menuBar.options'), shortcut: 'Ctrl+,', run: () => setSettingsOpen('general') },
          { id: 'models', label: t('menuBar.models'), run: () => setSettingsOpen('models') },
          { id: 'performance', label: t('menuBar.performance'), run: () => setSettingsOpen('performance') },
          { id: 'shortcuts', label: t('menuBar.shortcuts'), run: () => setSettingsOpen('shortcuts') },
          { id: 'advanced', label: t('menuBar.advanced'), run: () => setSettingsOpen('advanced') },
        ],
      },
      {
        id: 'tools',
        label: t('menuBar.tools'),
        items: [
          { id: 'palette', label: t('menuBar.palette'), shortcut: 'Ctrl+Shift+P', run: () => setPaletteOpen(true) },
          { separator: true, id: 'tools-1' },
          { id: 'prompt', label: t('promptOptimizer.title'), run: () => setPromptOpen(true) },
          { id: 'export', label: t('menuBar.exportCenter'), run: openExportCenter },
          { id: 'history', label: t('menuBar.history'), run: openHistory },
        ],
      },
      {
        id: 'help',
        label: t('menuBar.help'),
        items: [
          { id: 'shortcuts-help', label: t('menuBar.shortcuts'), run: () => setSettingsOpen('shortcuts') },
          { id: 'check-updates', label: t('menuBar.checkUpdates'), run: checkForUpdates },
          { separator: true, id: 'help-1' },
          { id: 'about', label: t('menuBar.about'), run: showAbout },
        ],
      },
    ];
  }, [addBloodFilmNow, addMarkerNow, askPasteAttrs, checkForUpdates, clipboard.length, copiedAttrs, copyAttrs, copyClipsNow, cutClips,
    editPrefs.inspector, editPrefs.mixer, editPrefs.scopes, editPrefs.timeline, flipSwitch, fullscreen, importFolderNow,
    documentHost,
    importMediaNow, libraryOpen, newProjectFromMenu, onLeave, openExportCenter, openHistory, pasteClipsNow,
    removeSelectedNow, saveAsNow, saveNow, selectAllClips, selectedBlocks.length, selectedClips, setPaletteOpen, setProjectsOpen,
    setSettingsOpen, showAbout, showPage, t, themeMode, timelineHistory, timelineOpen, timelineSwitches, toggleFullscreen]);

  if (failure) {
    return (
      <div data-page-ready="error" className="workspace-shell flex flex-col items-center justify-center gap-3 bg-[var(--bg-app)] text-[13px] text-[var(--text-muted)]">
        <p>{failure}</p>
        <button type="button" onClick={onLeave} className="rounded-[8px] border border-[var(--border)] px-3 py-1.5 hover:bg-[var(--bg-hover)]">{t('nav.projects')}</button>
      </div>
    );
  }
  if (!loaded) return <BrandLoadingScreen labelKey="projects.opening" />;

  const value = film.film;
  /* the picture in a window of its own (W2): this page is the picture alone — no timeline, panels, library or stage
     select is mounted here, and the film is not edited from it */
  if (stagePage) {
    return <StageWindowView projectId={projectId} preview={preview} folder={folder} stage={shownStage} fps={exactRate(projectFps)} waiting={agentWorking} preparing={proxyPending}
      onInfo={onInfo} onError={setPreviewError} onPlayed={onPlayed} onUndecoded={onUndecoded}
      onSpans={(next) => setInfo((had) => (had ? { ...had, spans: next } : had))}
      onShown={() => setPageShown((n) => n + 1)} />;
  }
  const viewerReady = Boolean(info);
  const projectTitle = <ProjectTitle tab={Boolean(studioHost?.tabs)} name={title} editing={renaming} draft={titleDraft} onDraft={setTitleDraft}
    onRename={startRename} onCommit={() => void commitTitle()} onCancel={() => setRenaming(false)}
    facts={{ project: loaded.project, durationMs: totalMs, stage, fps: projectFps, clips: filmSummary.clips }}
    actions={{ onRename: startRename, onCoverFromFrame: coverFromFrame, onReveal: () => reveal('') }}
    onAll={() => setProjectsOpen(true)} />;
  return (
    <div className="workspace-shell relative flex flex-col bg-[var(--bg-app)]">
      {libraryDragOut ? <div data-library-drag-hint="" role="status" className="pointer-events-none absolute left-1/2 top-12 z-[200] -translate-x-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-1.5 text-[13px] text-[var(--text)] shadow-lg">
        {t('library.dragOutHint')}</div> : null}
      {libraryDetached && !libraryDragOut ? <div data-library-detached-hint="" role="status" className="pointer-events-none absolute left-1/2 top-12 z-[200] -translate-x-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-1.5 text-[13px] text-[var(--text-muted)] shadow-lg">
        {t('library.detachedHint')}</div> : null}
      {/* 文件 › 另存为（app 不在时的退路）：没有主进程可落盘，就退回复制整份项目文件夹，先说清代价 */}
      <ConfirmDialog open={saveAsOpen} title={t('menuBar.saveAs')} description={t('menuBar.saveAsNote')}
        confirmLabel={t('menuBar.saveAsConfirm')} cancelLabel={t('confirm.cancel')}
        onConfirm={saveAsCopy} onCancel={() => setSaveAsOpen(false)} />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="relative z-10 grid min-h-0 min-w-0 flex-1 bg-[var(--dock-line)]" style={{ gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'auto minmax(0, 1fr)', gridTemplateAreas: '"bar" "main"' }}>
          {/* The desktop's tabs share the left edge; a browser keeps the project title centered. */}
          <div data-titlebar className="relative flex h-8 min-w-0 items-center gap-1 bg-[var(--bg-titlebar)] px-[6px]" style={{ gridArea: 'bar', ...(studioHost?.tabs ? { gap: 0 } : {}) }} onContextMenu={event => event.preventDefault()}>
            {/* the window's controls over this, then the app menu */}
            <div aria-hidden className={studioHost?.tabs ? tabStyles.windowSpace : 'shrink-0 self-stretch'} style={{ width: 'var(--titlebar-logo-x)' }} />
            <div className={studioHost?.tabs ? tabStyles.system : 'pointer-events-auto relative flex min-w-0 shrink-0 items-center'}><AppMenu onSettings={setSettingsOpen} /></div>
            {/* 菜单栏和 ☰ 不是一个盒子：.system 只有 34px 且居中，菜单栏塞进去会被居中裁掉左边（1.1.18 实测） */}
            <AppMenuBar groups={appMenuGroups} />
            {studioHost?.tabs ? <ProjectTabs current={projectTitle} onProjects={() => setProjectsOpen(true)} onRenameCurrent={startRename} onCoverCurrent={coverFromFrame} /> : (
              /* Browser mode: the title and its project card get their own shrinking middle slot between the menu and
                 the workspace tabs, never an absolute overlay that could cover the tabs in a narrow window. */
              <div data-titlebar-center="" className="flex min-h-0 min-w-0 flex-1 items-center justify-center px-1">
                <div className="flex min-w-0 max-w-full items-center">{projectTitle}</div>
              </div>
            )}
            <div className="pointer-events-auto relative flex min-w-0 items-center gap-1">
              <UpdateButton />
              <WebUpdateButton />
              {!studioHost && <Tooltip label={t('desktop.title')} side="bottom">
                <button type="button" aria-haspopup="dialog" onClick={() => setDesktopOpen(true)}
                  className={`flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${desktopOpen ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
                  <MonitorDown size={14} />
                  {t('nav.desktop')}
                </button>
              </Tooltip>}
            </div>
            {studioHost?.tabs ? <div className="min-w-0 flex-1" /> : null}
            <div className="pointer-events-auto flex min-w-0 items-center justify-end gap-1">
              {/* AI-00: the command palette's own entry (searches and runs the same unified commands as the keys/menu) */}
              <Tooltip label={t('commandPalette.open')} side="bottom">
                <button type="button" data-command-palette-trigger aria-label={t('commandPalette.open')} aria-haspopup="dialog"
                  className={TOP_BTN} onClick={() => setPaletteOpen(true)}>
                  <Search size={16} />
                </button>
              </Tooltip>
              {/* the edit's own: its panes, its versions, its export (the canvas has its own bars) */}
              <ProjectLayoutMenu className={TOP_BTN}
                onlyCanvas={workspaceLayout.page === 'canvas'}
                value={workspaceLayout} onChange={applyWorkspace} onReset={resetWorkspace} onSelectPage={showPage} onApplyPreset={applyPreset}
                hasChat={Boolean(hostPanel)} viewport={workspaceViewport} timelineFitHeight={fitTimelineHeight.current} inspectorIdle={inspectorIdle} onEdit={beginLayoutEdit} layoutEditing={Boolean(layoutDraft.draft)} storageFailed={workspaceStorageFailed} />
              {canvasOpen ? null : (<>
              <ProjectHistoryButton open={historyOpen} onClick={openHistory} className={TOP_BTN} />
              <Tooltip label={t('projectMenu.export')} side="bottom">
                <button type="button" aria-label={t('projectMenu.export')} aria-haspopup="dialog" aria-expanded={exportOpen} className={TOP_BTN}
                  onClick={() => {
                    if (previewError) toast.showError(`${t('project.filmCannotExport')} ${previewError}`);
                    else if (totalMs > 0) setExportOpen(true);
                    else toast.show(t('project.filmNotReady'));
                  }}>
                  <Upload size={16} />
                </button>
              </Tooltip>
              </>)}
              <ExportTray ref={exportTrayRef} projectId={projectId} onError={toast.showError} />
              {/* Canvas and editor switch only through the single arrow buttons below: no duplicate Canvas pill
                  tab next to them. 三个入口一份逻辑：主界面给「← 画布」「← 动效」，画布页给「← 剪辑」「← 动效」「返回主界面」，
                  动效页给「← 画布」「返回主界面」—— 两页直接互跳，不用先回主界面（1.1.44 只能单向进出）。
                  画布页那枚「← 剪辑」（QA B20）是给"从画布回剪辑"一条看得见的路：以前只有「返回主界面」+「← 动效」点两次，
                  画布页的布局弹层也不列剪辑/音频/交付，于是看上去像回不去。 */}
              {!CANVAS_HIDDEN && !satellitePanel ? (
                <>
                  {workspacePage === 'canvas' || motionOpen ? (
                    <>
                      {motionOpen ? (
                        <button type="button" data-canvas-back
                          title={t('workspacePages.canvas')} aria-label={t('workspacePages.canvas')}
                          onClick={() => showPage('canvas')}
                          className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                          <ArrowLeft size={14} />{t('workspacePages.canvas')}
                        </button>
                      ) : (
                        <>
                          <button type="button" data-back-edit
                            title={t('workspacePages.edit')} aria-label={t('workspacePages.edit')}
                            onClick={() => showPage('edit')}
                            className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                            <ArrowLeft size={14} />{t('workspacePages.edit')}
                          </button>
                          <button type="button" data-motion-back
                            title={t('motion.entry')} aria-label={t('motion.entry')}
                            onClick={() => openMotion(true)}
                            className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                            <ArrowLeft size={14} />{t('motion.entry')}
                          </button>
                        </>
                      )}
                      <button type="button" data-back-home
                        title="返回主界面" aria-label="返回主界面"
                        onClick={() => { if (motionOpen) openMotion(false); else showPage(lastEditorPage.current !== 'canvas' ? lastEditorPage.current : 'edit'); }}
                        className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                        <ArrowLeft size={14} />返回主界面
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" data-canvas-back
                        title={t('workspacePages.canvas')} aria-label={t('workspacePages.canvas')}
                        onClick={() => showPage('canvas')}
                        className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                        <ArrowLeft size={14} />{t('workspacePages.canvas')}
                      </button>
                      {/* 动效：和「← 画布」并排的第二个入口（BAE 那一页，源生窗口挂在我们窗口里） */}
                      <button type="button" data-motion-back
                        title={t('motion.entry')} aria-label={t('motion.entry')}
                        onClick={() => openMotion(true)}
                        className="flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                        <ArrowLeft size={14} />{t('motion.entry')}
                      </button>
                    </>
                  )}
                </>
              ) : null}
              {/* the screen the app records (the bundled capture helper): into the project's media, on the timeline only if the
                  person drops it there. Beside the page tabs: a project's action, on every page. */}
              {canPopOut() && !satellitePanel && !canvasOpen ?
                <AudioDeskButton detached={audioDetached} onClick={() => {
                  if (audioDetached) void studioHost?.satelliteWindow?.close(projectId,'mixer');
                  else { setMixOpen(false); void openSatellite(projectId,'mixer'); }
                }} /> : null}
              <ScreenRecordButton bridge={studioHost?.screenRecording ?? null} onSave={saveScreenRecording} onPlace={placeScreenRecording} onProblem={toast.showError} />
              {/* The AI page is one of the workspace pages now (方案一 §〇 C01): its switch is in the tab list above,
                  the same kind of switch the Canvas is — so it has exactly one entry, not a button of its own too. */}
              {/* the audio page's own entry to the SeedAudio panel: it opens with no clip of its own (SPEC §1) */}
              {workspacePage === 'audio' ? (
                <button type="button" data-audio-node-generate=""
                  title={t('audioGen.entry')} aria-label={t('audioGen.entry')}
                  onClick={openAudioPageSeedAudio}
                  className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                  <Sparkles size={13} />
                  {t('audioGen.entry')}
                </button>
              ) : null}
              {pageHint ? (
                <div data-page-hint={pageHint} className="flex min-w-0 items-center gap-1.5 rounded-[6px] bg-[var(--bg-hover)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">{t(pageHint === 'audio' ? 'workspacePages.audioHint' : 'workspacePages.deliverHint')}</span>
                  <button type="button" onClick={dismissHint} className="shrink-0 rounded-[6px] px-1 text-[var(--text-faint)] outline-none transition hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                    {t('workspacePages.gotIt')}
                  </button>
                </div>
              ) : null}
            </div>
            <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-right-x)' }} />
          </div>

          {/* the panes, edge to edge on the board of lines (--dock-line): a line under the top bar, and one beside the
              app's own panel (lib/host.ts `panel`), which sits left of this, under the top bar: room left for it */}
          <section ref={dockColRef} inert={canvasOpen || motionOpen} aria-hidden={canvasOpen || motionOpen} className="relative flex min-h-0 min-w-0 flex-col bg-[var(--dock-line)]"
            style={{ gridArea: 'main', paddingTop: DOCK_GAP, ...(editFree ? null : insetStyle(editDock)), ...(canvasOpen || motionOpen ? { visibility: 'hidden', opacity: 0 } : null) }}>
            {viewerDetach ? (
              <div aria-hidden className="pointer-events-none fixed z-[100] rounded-[8px] border border-[var(--accent)] bg-black/80 shadow-2xl ring-2 ring-[var(--accent)]/35"
                style={{ left: viewerDetach.left, top: viewerDetach.top, width: viewerDetach.width, height: viewerDetach.height }}>
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[13px] text-white/85">
                  <MonitorUp size={24} />
                  <span>{stageWords('openInWindowHint')}</span>
                </div>
              </div>
            ) : null}
            <div ref={viewerRowRef} className="relative flex min-h-0 min-w-0 flex-1 flex-row" style={{ order: editPrefs.timelineEdge === 'top' ? 2 : 0 }}>
              {layersShown ? (
                <>
                  <div ref={layersPaneRef} className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-layers style={{ width: layersShownWidth, order: editPrefs.layersSide === 'left' ? 10 : 70, ...freeStyle('layers') }}>
                    <LayersPanel
                      ask={askStage}
                      timeMs={timeMs}
                      playing={playing}
                      filmKey={layersKey}
                      clipOf={layerClipOf}
                      selected={layersSelected}
                      selectedClipLocs={selectedLocs}
                      captions={layerCaptions}
                      onSelectRows={selectLayerRows}
                      onPoint={setPointedLayer}
                      onToggle={toggleLayerRow}
                      onDelete={deleteLayerRow}
                      onMenu={openLayerMenu}
                      onRestack={restackLayers}
                      onNotify={toast.show}
                      width={layersShownWidth}
                      onClose={() => { setPointedLayer(null); setLayersPaneOpen(false); }}
                    />
                  </div>
                  {/* the divider measures from the row's left edge: the assets left of this pane are taken off */}
                  {!editFree ? <PaneDivider width={layersShownWidth} containerRef={viewerRowRef} label={t('layers.resize')} min={180} minRest={MIN_VIEWER}
                    relative side={editPrefs.layersSide === 'left' ? 'start' : 'end'}
                    style={{ order: editPrefs.layersSide === 'left' ? 11 : 69 }} onResize={setLayersWidth} /> : null}
                </>
              ) : null}

              <div ref={viewerPaneRef} className={`${PANE} relative min-w-0 flex-1 bg-[var(--bg-viewer)]`} data-viewer-pane="" style={{ order: 50, ...freeStyle('viewer') }}>
                <div className={PANE_BAR}>
                  <Tooltip label={t(layersShown ? 'layers.hidePane' : 'layers.showPane')} side="bottom">
                    <button type="button"
                      onClick={() => {
                        if (layersShown) { setPointedLayer(null); setLayersPaneOpen(false); return; }
                        setLayersPaneOpen(true);
                        /* asked for in a window too narrow for it: the inspector makes room */
                        if (!layersFit) setInspectorOpen(false);
                      }}
                      aria-label={t(layersShown ? 'layers.hidePane' : 'layers.showPane')}
                      className={`${PANE_TOGGLE} ${layersShown ? PANE_BTN_ON : ''}`}>
                      <Layers size={PANE_TOGGLE_ICON} />
                    </button>
                  </Tooltip>
                  {stageNative ? (
                    <Tooltip label={stageWords('openInWindow')} side="bottom">
                      <button type="button" onClick={() => void stageNative.open(projectId)} aria-label={stageWords('openInWindow')} data-stage-open
                        className={PANE_TOGGLE}>
                        <MonitorUp size={PANE_TOGGLE_ICON} />
                      </button>
                    </Tooltip>
                  ) : null}
                  <span role="button" tabIndex={0} aria-label={stageWords('dragHandle')} title={stageWords('openInWindowHint')} data-stage-drag-handle=""
                    className="min-h-5 min-w-8 flex-1 cursor-grab touch-none rounded-[6px] outline-none active:cursor-grabbing hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
                    onPointerDown={beginViewerDetach} onPointerMove={moveViewerDetach} onPointerUp={endViewerDetach} onPointerCancel={endViewerDetach}
                    onLostPointerCapture={endViewerDetach} onKeyDown={(event) => {
                      if (!stageNative || (event.key !== 'Enter' && event.key !== ' ')) return;
                      event.preventDefault();
                      void stageNative.open(projectId);
                    }} />
                  <Tooltip label={t(inspectorOpen ? 'inspector.hide' : 'inspector.show')} side="bottom">
                    <button type="button" onClick={() => setInspectorOpen(!inspectorOpen)}
                      aria-label={t(inspectorOpen ? 'inspector.hide' : 'inspector.show')}
                      className={`${PANE_TOGGLE} ${inspectorOpen ? PANE_BTN_ON : ''}`}>
                      <Settings2 size={PANE_TOGGLE_ICON} />
                    </button>
                  </Tooltip>
                </div>
                {stageExternal && !previewTarget ? (
                  <div data-stage-dock-target="" aria-live="polite" className={`absolute inset-x-0 bottom-0 top-8 z-50 flex items-center justify-center bg-[var(--bg-viewer)] transition-shadow ${stageDock.active && stageDock.over ? 'shadow-[inset_0_0_0_3px_var(--accent)]' : ''}`}>
                    <div className="pointer-events-none flex max-w-[80%] flex-col items-center gap-2 rounded-[16px] border border-dashed px-6 py-5 text-center text-[13px] text-[var(--text-muted)]"
                      style={{ borderColor: stageDock.active && stageDock.over ? 'var(--accent)' : 'var(--border)' }}>
                      <MonitorUp size={24} className={stageDock.active && stageDock.over ? 'text-[var(--accent)]' : ''} />
                      <span>{stageWords(stageDock.active && stageDock.over ? 'releaseToDock' : 'shownOnSecondScreen')}</span>
                      <button type="button" onClick={() => void stageNative?.close()} className="pointer-events-auto rounded-[6px] bg-[var(--primary)] px-3 py-1.5 text-[12px] text-[var(--on-primary)] hover:bg-[var(--primary-hover)]">{stageWords('recall')}</button>
                    </div>
                  </div>
                ) : null}
                <input ref={relinkInputRef} type="file" accept="video/*,image/*,audio/*" className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    e.target.value = '';
                    const block = relinkTarget.current;
                    if (!picked || !block) return;
                    void onImport([picked], 'assets', () => {}).then(([landed]) => relinkBlock(block, landed ?? `assets/${picked.name}`), (err: Error) => toast.show(err.message));
                  }} />
                {previewTarget?.kind === 'audition' ? (
                  <div className="absolute inset-x-0 bottom-0 top-8 z-20">
                    <SourcePreview key={previewTarget.id} audition={audition} />
                  </div>
                ) : pickedMedia ? (
                  <div className="absolute inset-x-0 bottom-0 top-8 z-20">
                    {/* a bundle of Saved plays its page as its clip had it; any other bundle shows its picture */}
                    <SourcePreview file={pickedSaved && pickedMedia.bundle && !pickedMedia.bundle.page && !pickedMedia.bundle.file ? { ...pickedMedia, kind: 'image' } : pickedMedia} sources={pickedSaved ? savedSources : mediaSources} onClose={() => pickMedia(null)} onPlace={placeFromSource}
                      patch={sourcePatch} patchTracks={sourcePatchTracks} onPatchChange={onSourcePatch} />
                  </div>
                ) : null}
                {dropped?.length || undone.length ? (
                  <div role="status" className="@container mx-3 mt-1.5 shrink-0 rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-1 text-[13px] text-[var(--text)]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {/* edits inside pages left out and clip edits changed back are one thing to the person: their edits, undone */}
                      <span className="min-w-0 basis-full truncate @xs:basis-0 @xs:flex-1" title={t('project.editsUndone').replace('{n}', String(undoneCount))}>
                        <span className="hidden @xl:inline">{t('project.editsUndone').replace('{n}', String(undoneCount))}</span>
                        <span className="@xl:hidden">{t('project.editsUndoneShort').replace('{n}', String(undoneCount))}</span>
                      </span>
                      <button type="button" onClick={() => void restoreDropped()} className="shrink-0 rounded-[6px] bg-[var(--primary)] px-2.5 py-1 text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)]">{t('project.editsRestore')}</button>
                      <button type="button" onClick={() => { setDropped(null); for (const e of undone) settledEdits.current.add(e); setUndone([]); }} className="shrink-0 rounded-[6px] px-2 py-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('project.editsLeaveOut')}</button>
                    </div>
                  </div>
                ) : null}
                {/* select-none: a press here is the stage's (a click, a box drawn from the dark around the picture); the
                    browser's own text selection went with it over the film's video and frames and tinted them blue */}
                <div className="relative flex min-h-0 flex-1 select-none items-center justify-center px-3 py-2.5" style={{ containerType: 'size' }} {...pictureDropProps}
                  data-viewer-picture="" data-viewer-focus={viewerFocus ? '1' : '0'}>
                  {pictureDrop ? (
                    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[8px] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] ring-2 ring-inset ring-[var(--accent)]">
                      <span className="rounded-[6px] bg-[var(--bg-raised)] px-2.5 py-1 text-[13px] text-[var(--text)] shadow-sm">{t('project.dropOnPicture')}</span>
                    </div>
                  ) : null}
                  {(filmMissing || !loaded.doc || film.broken) && <TimelineRescue key={projectId} projectId={projectId}/>}
                  {filmMissing ? (
                    <div data-film-missing="" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
                      <p role="status" className="max-w-[min(30rem,90%)] rounded-[8px] bg-black/70 px-3.5 py-2 text-center text-[13px] leading-snug text-white/90">{t('project.filmMissing')}</p>
                    </div>
                  ) : null}
                  {value ? (
                    <div ref={stageFullRef} className={`relative flex h-full w-full items-center justify-center ${fullscreen ? 'bg-black' : ''}`}
                      style={{ containerType: 'size' }} onClick={fullscreen ? toggle : undefined}>
                      <ViewerZoom store={viewerZoom} frame={frameBox} off={fullscreen}
                        className={`relative bg-black ${frameBox.inner.left < -0.5 || frameBox.inner.top < -0.5 ? 'overflow-hidden' : 'overflow-visible'}`}
                        notices={<>
                          {/* a clip under the playhead whose file is gone plays as nothing (src/timeline.mjs, film-missing):
                              said here, over the picture, with what to do; in sight at any zoom */}
                          {statsOn && playing && played ? (
                            <div data-playback-stats="" className="pointer-events-none absolute right-2 top-2 z-10 rounded-[6px] bg-black/75 px-2 py-1 font-mono text-[11px] tabular-nums text-white">
                              {t('viewer.stats').replace('{fps}', String(Math.round((played.drawn * 1000) / Math.max(1, played.ms)))).replace('{late}', String(Math.round((played.late * 1000) / Math.max(1, played.ms))))}
                              {played.rendered ? ` · ${t('viewer.statsRendered')}` : ''}
                            </div>
                          ) : null}
                          {missingHere && !fullscreen && !agentWorking ? (
                            <div data-preview-missing="" className="pointer-events-none absolute left-2 top-2 z-10 max-w-[80%] truncate rounded-[6px] bg-black/75 px-2 py-1 text-[11px] text-white">
                              {t('project.previewMissing').replace('{file}', missingHere)}
                            </div>
                          ) : null}
  {preparingHere ? (
                            <div data-preview-preparing="" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                              <div role="status" className="flex max-w-[min(26rem,85%)] flex-col items-center gap-1.5 rounded-[8px] bg-black/70 px-4 py-3 text-center text-white">
                                <span className={`break-words text-[13px] ${preparingHere.state === 'failed' ? 'text-white/85' : 'text-sweep relative'}`}>
                                  {preparingHere.state === 'failed' ? t('project.previewPrepareFailed').replace('{reason}', preparingHere.reason ?? '')
                                    : preparingHere.state === 'making' ? t('project.previewPreparing').replace('{p}', String(Math.round((preparingHere.ratio ?? 0) * 100)))
                                      : t('project.previewPreparingWait')}
                                </span>
                                {preparingHere.state !== 'failed' ? (
                                  <span className="h-0.5 w-40 max-w-full overflow-hidden rounded-full bg-white/15">
                                    <span className="block h-full rounded-full bg-white/70 transition-[width] duration-500" style={{ width: `${Math.round((preparingHere.state === 'making' ? preparingHere.ratio ?? 0 : 0) * 100)}%` }} />
                                  </span>
                                ) : null}
                                <span className="text-[11px] leading-snug text-white/55">
                                  {preparingHere.state === 'failed' ? preparingHere.path.split('/').pop() : t('project.previewPreparingWhy').replace('{file}', preparingHere.path.split('/').pop() ?? preparingHere.path)}
                                </span>
                              </div>
                            </div>
                          ) : null}
                        </>}>
                        <div className="absolute" style={{
                          left: `${(frameBox.inner.left / frameBox.w) * 100}%`,
                          top: `${(frameBox.inner.top / frameBox.h) * 100}%`,
                          width: `${(frameBox.inner.w / frameBox.w) * 100}%`,
                          height: `${(frameBox.inner.h / frameBox.h) * 100}%`,
                        }}>
                          <Preview ref={preview} folder={folder} stage={shownStage} time={() => player.current.time()} fps={exactRate(projectFps)}
                            onInfo={onInfo} onKey={previewKey} onError={setPreviewError} onPlayed={onPlayed} onUndecoded={onUndecoded} waiting={agentWorking} preparing={proxyPending}
                            onSpans={(next) => setInfo((had) => (had ? { ...had, spans: next } : had))}
                            onShown={() => setPageShown((n) => n + 1)}>
                            {/* the guides over the picture: Studio's own page, never inside the film's frame, so an
                                export carries none of them (and `data-capture-hide` keeps them out of the app's
                                picture of the viewer) */}
                            <StageGuides {...guides} />
                            {!fullscreen ? (
                              <FilmStageSelect
                                previewRef={preview}
                                stage={shownStage}
                                doc={value as unknown as FilmDoc}
                                spans={spans}
                                timeMs={timeMs}
                                playing={playing}
                                onPause={pause}
                                onSelectElement={selectStageElement}
                                onEditClip={editClipsFromStage}
                                linkedLocs={selectedLocs}
                                onSelectClips={selectStageClips}
                                selectRequest={stageSelectRequest}
                                clipPreviewRef={clipPreviewRef}
                                lookPreviewRef={lookPreviewRef}
                                controlRef={stageControl}
                                onTransformLayer={transformStageLayer}
                                onTransformLayers={transformStageLayers}
                                onEditTextInline={editStageTextInline}
                                onGeometry={geometryStore.set}
                                menuFor={stageMenuWithRefer}
                                recoveryMenu={recoveryMenu}
                                {...(studioHost?.refer ? { onRegion: referRegion, regionHint: t('host.regionHint') } : {})}
                                flashBox={flashBox}
                                chat={chatOnPicture}
                                {...(hostHover ? { onHoverLayer: hoverLayer } : {})}
                                onStartMask={openMaskSection}
                                pointLayer={pointedLayer}
                                onDropPicture={putLayerPicture}
                                arrowsMove={viewerFocus}
                              />
                            ) : null}
                            {!fullscreen ? <CaptionStage previewRef={preview} projectId={projectId} stage={shownStage} timeMs={timeMs} onPick={showCaptionLook} onPause={pause} /> : null}
                          </Preview>
                          {/* a thing of the library tried from the assets drawer: over the picture, nothing written */}
                          <div ref={setTrialStage} className="contents" />
                        </div>
                        {!viewerReady && !empty && !previewError ? (
                          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black">
                            <span role="status" className="text-sweep relative text-[13px] text-white/60">{t('project.previewStageMount')}</span>
                          </div>
                        ) : null}
                        {fullscreen ? <div className="absolute inset-0 z-[5]" aria-hidden /> : null}
                      </ViewerZoom>
                      {fullscreen ? (
                        <FilmFullscreenBar
                          hostRef={stageFullRef}
                          timeMs={timeMs}
                          totalMs={totalMs}
                          playing={playing}
                          volume={volume}
                          muted={muted}
                          rate={rate}
                          onToggle={toggle}
                          onScrubPreview={(ms) => seek(ms)}
                          onScrubCommit={(ms) => seek(ms)}
                          onVolume={(v) => { player.current.setVolume(v); setVolumeState(player.current.volume); setMutedState(player.current.muted); }}
                          onToggleMute={() => { player.current.setMuted(!player.current.muted); setMutedState(player.current.muted); }}
                          onRate={setSpeed}
                          onExit={toggleFullscreen}
                        />
                      ) : null}
                    </div>
                  ) : (
                    <>{!filmMissing && <p className="max-w-[280px] text-center text-[13px] text-[var(--text-faint)]">{loaded.problems.join(' ') || t('project.filmEmptyHint')}</p>}</>
                  )}
                </div>
                {film.broken ? (
                  <div role="status" className="mx-2 mb-1 flex items-start gap-2 rounded-[6px] border border-[var(--warn)] px-2.5 py-1.5 text-[12px] leading-snug text-[var(--text)]">
                    <TriangleAlert size={14} className="mt-px shrink-0 text-[var(--warn)]" aria-hidden />
                    <span className="min-w-0 break-words"><span className="font-medium">{t('project.filmBroken')}</span>{' '}<span className="text-[var(--text-muted)]">{film.broken}</span></span>
                  </div>
                ) : null}
                {libraryTrial && trialStage && !fullscreen && !previewTarget ? (
                  <LibraryTrial key={libraryTrialRound} item={libraryTrial} frame={libraryFrame} target={trialStage}
                    onLetGo={() => dismissLibraryPreview.current()} onTemplateState={onTemplateState}
                    onDownloadFailed={onLibraryDownloadFailed} />
                ) : null}
                <div data-project-player="" hidden={Boolean(previewTarget || (libraryTrial && trialStage && !fullscreen))}>
                  <ViewerBar
                    timeMs={timeMs}
                    clock={clock}
                    totalMs={totalMs}
                    playing={playing}
                    onPlayPause={toggle}
                    playback={{
                      loop,
                      ranged: Boolean(markedRange),
                      onLoop: () => setLoop((on) => !on),
                      speed: rate,
                      onSpeed: setSpeed,
                    }}
                    resolution={{ value: previewResolution, onChange: (value) => { writePreviewResolution(value); } }}
                    guides={{ value: guides, onChange: setGuides }}
                    match={matchFrame}
                    onFullscreen={toggleFullscreen}
                    extra={<>
                      <Tooltip label={t('mix.open')} side="bottom">
                        <button type="button" aria-label={t('mix.open')} aria-pressed={mixOpen} aria-haspopup="dialog" disabled={!mixSources.length || audioDetached}
                          onClick={() => setMixOpen((on) => !on)}
                          className={`${HIT_24} grid h-[22px] w-[22px] place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40`}>
                          <AudioLines size={14} />
                        </button>
                      </Tooltip>
                      <Tooltip label={t('scopes.open')} side="bottom">
                        <button type="button" aria-label={t('scopes.open')} aria-pressed={scopesOpen} aria-haspopup="dialog" disabled={!scopeSource}
                          onClick={() => setScopesOpen((on) => !on)}
                          className={`${HIT_24} grid h-[22px] w-[22px] place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40`}>
                          <Activity size={14} />
                        </button>
                      </Tooltip>
                      {/* M3-8: before/after — the picture and the scopes show the clip in hand without its effects. A view: nothing is written. */}
                      <Tooltip label={t('scopes.compare.open')} side="bottom">
                        <button type="button" aria-label={t('scopes.compare.open')} aria-pressed={compareView === 'before'} disabled={!fxShownLoc}
                          data-compare-view={compareView}
                          onClick={() => setCompareView((view) => otherCompareView(view))}
                          className={`${HIT_24} grid h-[22px] w-[22px] place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40`}>
                          <Columns2 size={14} />
                        </button>
                      </Tooltip>
                      <Tooltip label={t('multicam.open')} side="bottom">
                        <button type="button" aria-label={t('multicam.open')} aria-haspopup="dialog" disabled={!multicamSources.length}
                          onClick={() => setMulticamOpen(true)}
                          className={`${HIT_24} grid h-[22px] w-[22px] place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40`}>
                          <LayoutGrid size={14} />
                        </button>
                      </Tooltip>
                      <ViewerZoomButton store={viewerZoom} />
                    </>}
                  />
                </div>
              </div>

              {/* Audio's scopes beside the picture: the page's own panel, not the floating dialog */}
              {scopesPanelOpen && !editFree ? <PaneDivider width={scopesShownWidth} onResize={commitScopesWidth} containerRef={viewerRowRef} label={t('scopes.resize')} min={260} minRest={MIN_VIEWER} relative side="end" style={{ order: 73 }} /> : null}
              {scopesPanelOpen ? (
                <div className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-scopes style={{ width: scopesShownWidth, order: 74, ...freeStyle('scopes') }}>
                  <React.Suspense fallback={null}>
                    <ScopesPanel open embedded projectId={projectId} source={scopeSource} playing={playing} view={compareView} {...(fxShownLoc ? { onView: setCompareView } : {})} onClose={() => updateWorkspace({ scopes: false })} onPopout={canPopOut() ? () => openSatellite(projectId, 'scopes') : undefined} />
                  </React.Suspense>
                </div>
              ) : null}
              {/* Deliver's export queue beside the picture */}
              {exportQueueOpen && !editFree ? <PaneDivider width={exportQueueShownWidth} onResize={commitExportQueueWidth} containerRef={viewerRowRef} label={t('exportQueue.resize')} min={280} minRest={MIN_VIEWER} relative side="end" style={{ order: 75 }} /> : null}
              {exportQueueOpen ? (
                <div className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-export-queue style={{ width: exportQueueShownWidth, order: 76, ...freeStyle('exportQueue') }}>
                  <React.Suspense fallback={null}>
                    <ExportQueuePanel key={projectId} projectId={projectId} onExport={() => setExportOpen(true)} />
                  </React.Suspense>
                </div>
              ) : null}
              {inspectorShown ? (
                <>
                  {!editFree ? <PaneDivider width={inspectorShownWidth} onResize={commitInspectorWidth} containerRef={viewerRowRef} label={t('inspector.resize')} min={MIN_INSPECTOR} minRest={MIN_VIEWER} relative side={editPrefs.inspectorSide === 'left' ? 'start' : 'end'} style={{ order: editPrefs.inspectorSide === 'left' ? 21 : 79 }} /> : null}
                  <div className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-inspector style={{ width: inspectorShownWidth, order: editPrefs.inspectorSide === 'left' ? 20 : 80, ...freeStyle('inspector') }}>
                  {typeof inspectorContent === 'object' ? (
                    <ResourceInspector file={inspectorContent} url={(pickedSaved && inspectorContent === pickedMedia ? savedSources : mediaSources).file(inspectorContent)} width={inspectorShownWidth} onClose={closeInspector} />
                  ) : inspectorContent === 'captions' ? (
                    <CaptionInspector projectId={projectId} width={inspectorShownWidth} onClose={closeInspector} timeMs={timeMs} onSeek={seek} onTranslated={addTranslation}
                      infoOf={captionInfoOf} onCut={cutRanges} onAdd={addCaption} />
                  ) : (
                    <FontScopeContext.Provider value={fontScope}>
                    <LiveGeometryInspector
                      store={geometryStore}
                      element={stageElement}
                      clips={selectedClips}
                      mainTrack={mainTrack}
                      transitions={filmTransitions}
                      speedFloorOf={speedFloorOf}
                      onEditClips={editClips}
                      width={inspectorShownWidth}
                      playheadMs={timeMs}
                      onEditStyle={editStageStyle}
                      onEditSimilar={editStageStyleSimilar}
                      countSimilar={countSimilar}
                      onPreviewStyle={previewStageStyle}
                      onPreviewText={previewStageText}
                      onEditText={editStageText}
                      inlineTextFailure={inlineTextFailure}
                      onEditOverride={editStageOverride}
                      onPreviewOverride={previewStageOverride}
                      onSelectParent={selectStageParent}
                      onSelectClip={selectStageClip}
                      onPreviewClip={previewClip}
                      pageChangesOf={pageChangesOf}
                      propsHostOf={propsHostOf}
                      layerProps={layerProps}
                      pictures={pictureActions}
                      replaceEntries={tools.replaceEntries}
                      templateSection={templateSection}
                      motionSection={motionSection}
                      musicEditSection={musicEditSection}
                      paramKeyframes={paramKeyframes}
                      generatorSection={<GeneratorSection projectId={projectId} picked={bloodPicked} onMade={addBloodMade} />}
                      clipLookOf={clipLookOf}
                      onPreviewLook={previewLook}
                      onPreviewRemap={previewRemap}
                      fxClipOf={fxClipOf}
                      fxActions={fxActions}
                      onStartCrop={startStageCrop}
                      onEditMask={editStageMask}
                      maskAsk={maskAsk}
                      onMaskAsked={maskAsked}
                      stage={stage}
                      film={filmSummary}
                      onCanvas={changeCanvas}
                      onCanvasPreview={previewCanvas}
                      canvasDraft={canvasDraft}
                      canvasOriginal={originalSize}
                      onEditLayers={editStageOverrides}
                      onPlaceLayers={(to) => stageControl.current?.placeLayers(to)}
                      locked={inspectorLocked}
                      rate={frameRate}
                      exportMotionBlur={settings && (settings.motionBlur?.enabled || film.film?.tracks.some((track) => !track.hidden && track.clips.some((clip) => filmSrcIsPage(clip.src))))
                        ? { value: settings.motionBlur, onChange: (motionBlur) => patchSettings({ motionBlur }) }
                        : null}
                      fades={clipFades}
                      manuals={clipManuals}
                      curves={clipCurves}
                      transition={pickedTr && !selectedBlocks.length ? {
                        kind: pickedTr.kind,
                        durationMs: pickedTr.endMs - pickedTr.startMs,
                        onDuration: (ms) => askTransition({ kind: 'resize', key: pickedTr.key, durationMs: ms }),
                        onRemove: () => { void askTransition({ kind: 'remove', key: pickedTr.key }).then((err) => { if (err) toast.show(err); }); setPickedTransition(null); },
                      } : null}
                    />
                    </FontScopeContext.Provider>
                  )}
                  </div>
                </>
              ) : null}
            </div>

            {timelineOpen && !editFree ? <DockPaneDivider height={timelineShownHeight} onResize={commitTimelineHeight} containerRef={dockColRef} label={t('timeline.resize')} edge={editPrefs.timelineEdge} style={{ order: 1 }} /> : null}
            {timelineOpen && value ? (
              <div className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-timeline style={{ height: timelineShownHeight, order: editPrefs.timelineEdge === 'top' ? 0 : 2, ...freeStyle('timeline') }}
                onPointerDownCapture={() => { dismissLibraryPreview.current(); if (pickedMedia) pickMedia(null); }}>
                <div className={`absolute inset-0 flex min-h-0 min-w-0 flex-col ${structureLocked ? 'cursor-not-allowed' : ''}`} data-timeline-scope="main" data-timeline-locked={structureLocked ? 'true' : undefined} style={{ right: METERS_W, opacity: film.preview.mode === 'none' ? 1 : 0.85 }}>
                  {/* S2: the lock is a thin strip, not a modal: the timeline still scrolls, plays and is framed by hand */}
                  {structureLocked ? (
                    <div data-timeline-lock className="flex h-7 shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 text-[11px] text-amber-700 dark:text-amber-300">
                      <span className="inline-block size-1.5 rounded-full bg-amber-500" />
                      <span className="font-medium">{agentText('lockTitle')}</span>
                      <span className="truncate opacity-75">{agentText('lockBody')}</span>
                      <details className="ml-auto" data-timeline-unlock>
                        <summary className="cursor-pointer list-none opacity-70 hover:opacity-100">{agentText('more')}</summary>
                        <button type="button" className="absolute right-2 z-50 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] shadow" onClick={() => setLockForced(true)}>
                          {agentText('forceUnlock')}
                        </button>
                      </details>
                    </div>
                  ) : null}
                  {/* S1: what the agent is writing, as far as it has got (the film on disk is untouched) */}
                  {film.preview.mode !== 'none' ? (
                    <div data-agent-shadow className="flex h-6 shrink-0 items-center gap-2 border-b border-l-2 border-dashed border-sky-500/50 bg-sky-500/10 px-3 text-[11px] text-sky-700 dark:text-sky-300">
                      <span className="inline-block size-1.5 rounded-full bg-sky-500" />
                      <span className="font-medium">{agentText('shadowTitle')}</span>
                      {film.preview.mode === 'shadow' && film.preview.stale ? <span className="truncate opacity-70">{agentText('shadowStale')}</span> : null}
                    </div>
                  ) : null}
                  {/* personified cursors: a view of the agent's edits, switched on in Settings › Advanced */}
                  <AgentCursors />
                  {/* the smart cut (方案一 C28): where a clip can be cut by what is seen or heard in it */}
                  {smartCutOpen ? (
                    <div className="absolute right-2 top-2 z-40 w-[300px] max-w-[calc(100%-1rem)]" data-smart-cut-host="">
                      <SmartCutPanel
                        projectId={projectId}
                        clips={smartCutClips}
                        onClose={() => setSmartCutOpen(false)}
                        onApplied={(applied) => {
                          setSmartCutOpen(false);
                          toast.show(`${t('ai.cuts.applied')} (${applied})`);
                        }}
                      />
                    </div>
                  ) : null}
                  <Timeline
                    blockMenuExtra={timelineMenuExtra}
                    liveTrimOf={liveTrimOf}
                    onLiveTrim={liveTrimTo}
                    /* 录屏的镜头跟随要按片段的绘制尺寸换算平移（stage 就是默认铺满的尺寸） */
                    stage={film.film?.stage ? { w: film.film.stage.w, h: film.film.stage.h } : null}
                    {...(structureLocked ? {} : { onDropEffect: dropEffectOnClip })}
                    chat={timelineChat}
                    /* the smart cut (方案一 C28): the panel over the timeline cuts what is seen or heard in a clip */
                    analysisSource={{ projectId, folder }}
                    smartCut={{ onOpen: () => setSmartCutOpen(true), disabled: structureLocked }}
                    /* 「AI 音效」：范围由时间轴算，面板在 ProjectView 那边做事（V3.6 D2） */
                    onVideoSfx={openVideoSfx}
                    /* 「AI 音效」与双击音频片段：都跳到素材库唯一工作台并预填参数，不再弹第二套生成面板 */
                    onSeedAudio={openTimelineSfx}
                    onSeedAudioClip={openAudioClipWorkbench}
                    /* 工具条上的「裁切」：选中一条画面片段就地裁画面（剪映那套裁切） */
                    onCropClip={cropStageClip}
                    {...(hostHover ? { onHoverBlock: hoverBlock } : {})}
                    /* the range (I / O, ⇧-drag on the ruler, Play range) is Studio's own; referring it is the app's */
                    range={markedRange}
                    flashRange={flashRange}
                    onRangeChange={setMarkedRange}
                    trackMenuExtra={trackMenuExtra}
                    onOrganizeTracks={() => { if (structureLocked) { lockNote(); return; } void organizeTimelineTracks(); }}
                    transcribed={transcribedSrcs}
                    captionPick={timelineCaptionPick}
                    {...(studioHost?.refer ? {
                      onReferBlocks: referBlocks, rangeRef: markedRangeRef, onReferRuler: referRuler,
                    } : {})}
                    commandsRef={timelineCommands}
                    onTargetChange={onTimelineTarget}
                    /* the source monitor's patches, marked on the tracks they name; the programme's level on the
                        sound tracks' heads (the whole film's mix, not one track's own) */
                    sourcePatch={sourcePatch}
                    levels={tools.levels}
                    /* an agent writing the film: ⌘/Ctrl-click selects, no disc (the same gate the clip menu sits behind) */
                    editsLocked={structureLocked}
                    onOpenClipSettings={openClipSettings}
                    onTranscribeClip={(block) => { if (structureLocked) { lockNote(); return; } void transcribeClip(block); }}
                    onCancelTranscribeClip={cancelTranscribeClip}
                    transcribingSrc={transcribingClipSrc}
                    transcribingPct={transcribingPct}
                    onDuplicate={(blocks) => (structureLocked ? Promise.resolve(lockNote()) : duplicateBlocks(blocks))}
                    onPlayRange={playRange}
                    thumbs={shownThumbs}
                    posters={shownPosters}
                    mediaTrouble={timelineTrouble}
                    relinkCandidates={relinkCandidates}
                    onRelink={(block, path) => void relinkBlock(block, path)}
                    onViewChange={handleTimelineView}
                    onSfxMarquee={SFX_MATCH_ENTRY ? onSfxMarquee : undefined}
                    tracks={shownTracks}
                    audioFocus={workspacePage === 'audio'}
                    totalMs={totalMs}
                    timeMs={timeMs}
                    clock={playing ? clock : null}
                    playing={playing}
                    onSeek={(ms) => seek(ms)}
                    onScrubPreview={scrubPreview}
                    onScrubCommit={scrubCommit}
                    onRemove={(block) => (structureLocked ? Promise.resolve(lockNote()) : removeBlock(block))}
                    onRemoveMany={(blocks) => (structureLocked ? Promise.resolve(lockNote()) : removeBlocks(blocks))}
                    onSplit={(blocks, at) => (structureLocked ? Promise.resolve(lockNote()) : splitBlocks(blocks, at))}
                    onAddCaption={(src, at) => (structureLocked ? Promise.resolve(lockNote()) : addCaption(src, at))}
                    onDetachAudio={(blocks) => (structureLocked ? Promise.resolve(lockNote()) : detachAudio(blocks))}
                    onCompound={(blocks) => { if (structureLocked) { lockNote(); return; } void makeCompound(blocks).then((err) => { if (err) toast.showError(err); }); }}
                    onUncompound={(block) => { if (structureLocked) { lockNote(); return; } void breakCompound(block).then((err) => { if (err) toast.showError(err); }); }}
                    onEnterCompound={(block) => { const id = motionOfSrc(block.src); if (id) enterMotion(id); else enterCompound(block); }}
                    onOpenSource={(block) => {
                      if (!block.src) return;
                      const path = srcOutOf(block.src.split('#')[0]!, folder);
                      const file = listing?.files.find((f) => f.path === path);
                      if (!file) return;
                      /* the part this clip uses, marked I / O in the preview it opens: drag it back and it is that part */
                      const inMs = block.inMs ?? 0;
                      const outMs = inMs + Math.round((block.endMs - block.startMs) * (block.speed ?? 1));
                      setMarksOf(path, { inMs, outMs });
                      pickMedia(file);
                    }}
                    onAddOverlay={addOverlay}
                    crumb={loaded?.outer ? { outer: loaded.outer.name, name: loaded.outer.folder, onBack: () => onProject(loaded.outer!.id) } : null}
                    onEditBlocks={editBlocks}
                    onLowerGain3={(blocks) => { void runLowerGain(blocks, 'menu'); }}
                    onEditOps={guardedEditOps}
                    links={clipLinks}
                    fades={clipFades}
                    fadeManuals={clipManuals}
                    fadeCurves={clipCurves}
                    transitions={filmTransitions}
                    onTransition={(cut) => (structureLocked ? Promise.resolve(lockNote()) : askTransition(cut))}
                    onAutomaticCrossfades={() => (structureLocked ? Promise.resolve(lockNote()) : applyAutomaticCrossfades())}
                    pickedTransition={pickedTr?.key ?? null}
                    onPickTransition={pickTransition}
                    onCopy={copyBlocks}
                    onPaste={(lane, at, pointed) => (structureLocked ? Promise.resolve(lockNote()) : pasteAt(lane, at, pointed))}
                    onDropAsset={queueDrop}
                    placementPreviewFor={placementPreviewFor}
                    onApplyDrop={(file, at) => (structureLocked ? Promise.resolve(lockNote()) : library.applyDrop(file, at))}
                    onDropFiles={(files, hit, at, mode) => (structureLocked ? Promise.resolve(lockNote()) : dropFiles(files, hit, at, mode))}
                    onBrushPlace={brushPlace}
                    keyframes={film.film?.keyframes}
                    keyframeClipOf={keyframeClipOf}
                    onKeyframeEdit={commitKeyframeChannel}
                    onExportBlock={openClipExport}
                    hasClipboard={clipboard.length > 0 || layerBoard != null}
                    selected={selectedIds}
                    onSelectedChange={onTimelineSelected}
                    waveUrl={waveUrl}
                    history={timelineHistory}
                    recorder={recorder}
                    onOpenMixer={workspacePage === 'audio' && mixSources.length ? () => setMixOpen(true) : undefined}
                    {...tools.timeline}
                    crossfades={timelineCrossfades}
                    /* a file dropped on a template's clip goes in its place there, without ⇧ */
                    dropInto={(b) => templateFolderOf(b.src) != null}
                    onReplaceDrop={(b, f, atMs) => { if (structureLocked) { lockNote(); return; } if (templateFolderOf(b.src) && atMs != null) void dropOnTemplate(b, f, atMs); else tools.timeline.onReplaceDrop(b, f as never); }}
                  />
                  {/* S3: drops made during the turn wait here, and go in in order (one edit) when the person says so */}
                  <StagingQueue items={staged} problems={stagedProblems} text={agentText} open={queueOpen}
                    onOpenChange={setQueueOpen} onApply={applyStaged} onDiscard={discardStaged} />
                </div>
                {/* the audio meters, beside the timeline */}
                <div className="absolute inset-y-0 right-0"><AudioMeters levels={tools.levels} playing={playing} /></div>
              </div>
            ) : null}
            {/* the audio page's mixer, under the timeline */}
            {mixerOpen && !editFree ? <DockPaneDivider height={mixerShownHeight} onResize={commitMixerHeight} containerRef={dockColRef} label={t('mixer.resize')} edge={editPrefs.timelineEdge === 'bottom' ? 'top' : 'bottom'} style={{ order: 3 }} /> : null}
            {mixerOpen ? (
              <div className={`${PANE} shrink-0 bg-[var(--bg-panel)]`} data-workspace-mixer style={{ height: mixerShownHeight, order: 3, ...freeStyle('mixer') }}>
                <React.Suspense fallback={null}>
                  <MixConsole onMonitor={monitor} open embedded projectId={projectId} sources={mixSources} currentMs={timeMs} onClose={() => updateWorkspace({ mixer: false })} onPopout={canPopOut() ? () => openSatellite(projectId, 'mixer') : undefined} />
                </React.Suspense>
              </div>
            ) : null}
            {/* a satellite window's whole page: its panel alone (P3) */}
            {satellitePanel === 'scopes' ? (
              <div className="fixed inset-0 z-[130] bg-[var(--bg-panel)]" data-satellite-panel={satellitePanel}>
                  <React.Suspense fallback={null}>
                    <ScopesPanel open embedded projectId={projectId} source={scopeSource} playing={playing} view={compareView} {...(fxShownLoc ? { onView: setCompareView } : {})} onClose={() => {}} />
                  </React.Suspense>
              </div>
            ) : null}
          </section>
          {/* the canvas in the panes' place: they stay laid out as they were, hidden under it; the gaps round it are the
              panes' lines (the one under the top bar, the one by the chat) */}
          {!CANVAS_HIDDEN && (canvasKept || canvasOpen) ? (
            /* hidden with opacity too: the canvas's library writes `visibility: visible` on each of its nodes */
            <div data-workspace-canvas className="relative z-[2] flex min-h-0 min-w-0 bg-[var(--dock-line)]" aria-hidden={!canvasOpen} inert={!canvasOpen}
              style={{ gridArea: 'main', paddingTop: DOCK_GAP, ...(canvasFree ? null : insetStyle(canvasDock)), ...freeStyle('canvas'), ...(canvasOpen ? null : { visibility: 'hidden', opacity: 0, zIndex: 0 }) }}>
              <div className="relative min-h-0 min-w-0 flex-1 bg-[var(--bg-panel)]">
                <LoadBoundary title={t('canvas.loadFailed')} action={t('canvas.reload')}>
                  <React.Suspense fallback={<CanvasLoading />}>
                    <CanvasView shown={canvasOpen} projectId={projectId} folder={loaded?.project.path ?? ''} files={canvasFiles} sources={mediaSources} onAddToFilm={(file) => { void addFromCanvas(file); }}
                      onImportFiles={(dropped, progress = () => {}) => onImport(dropped, 'assets', progress)} onOpenSettings={() => setSettingsOpen('models')}
                      focus={canvasFocus} insert={canvasInsert} addFiles={canvasAddFiles} spawn={canvasSpawn} onRefer={studioHost?.refer ? (refs) => { for (const ref of refs) studioHost?.refer?.(ref); } : undefined}
                      onSendToFilm={(list) => { void sendFromCanvas(list); }} onReveal={(path) => showFile(path, true)}
                      {...(hostPanel ? { chat: { open: hostPanel.open, toggle: () => hostPanel.setOpen(!hostPanel.open) } } : {})}
                      onError={toast.showError} onNotice={(message) => toast.show(message)} />
                  </React.Suspense>
                </LoadBoundary>
              </div>
            </div>
          ) : null}
          {/* 动效：BAE 的原生窗口由 bae-host 挂进我们主窗口（进程外真内嵌），这一页只画它周围的按钮。
              和画布一样「开过就留着」（motionKept）：组件不卸载 → BAE 只挂一次 → 回来只切显隐，是瞬时的。
              离开时用 visibility/opacity 一起藏：React 卸载会连 BAE 的原生窗口一起留在屏幕上（1.1.44 的 bug）。 */}
          {motionKept || motionOpen ? (
            <div data-workspace-motion className="relative z-[2] flex min-h-0 min-w-0 bg-[var(--dock-line)]" aria-hidden={!motionOpen} inert={!motionOpen}
              style={{ gridArea: 'main', paddingTop: DOCK_GAP, ...(editFree ? null : insetStyle(editDock)), ...(motionOpen ? null : { visibility: 'hidden', opacity: 0, zIndex: 0 }) }}>
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-panel)]">
                <MotionView shown={motionOpen} motionId={motionId} onMotionChange={setMotionId} onPlaceMotion={placeMotionClip} onPlaceOnTimeline={placeMotionRender} onSyncMotion={syncMotionRender} onNotice={(message) => toast.show(message)} onError={(message) => toast.showError(message)} />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {sfxMatch ? (
        <SfxMatchPopover
          range={sfxMatch.range}
          candidates={sfxMatch.candidates}
          loading={sfxMatch.loading}
          error={sfxMatch.error}
          degraded={sfxMatch.degraded}
          anchor={sfxMatch.range.anchor}
          selRect={sfxMatch.selRect}
          hearing={sfxHearing}
          query={sfxQuery}
          onQueryChange={changeSfxQuery}
          onPlay={playSfx}
          onRetry={() => { if (sfxRangeRef.current) fetchSfxMatch(sfxRangeRef.current, sfxMatch.selRect, sfxQuery); }}
          onInsert={insertPickedSfx}
          onClose={() => {
            if (sfxQueryTimerRef.current) { window.clearTimeout(sfxQueryTimerRef.current); sfxQueryTimerRef.current = null; }
            sfxFetchSeqRef.current += 1; sfxRangeRef.current = null;
            sfxAudioRef.current?.pause(); setSfxHearing(null); setSfxMatch(null);
          }}
        />
      ) : null}

      <ProjectHistoryControls projectId={projectId} projectName={loaded?.project.name ?? ''} history={history} open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onOpenProject={(id) => { setHistoryOpen(false); if (studioHost?.tabs) studioHost.tabs.open(id); else onProject(id); }} />
      <ProjectsPopover open={projectsOpen !== false} currentProjectId={projectId}
        {...(typeof projectsOpen === 'object' ? { examples: projectsOpen } : {})}
        onOpen={(id) => { if (!studioHost?.tabs) setProjectsOpen(false); onProject(id); }} onCurrentRemoved={onLeave} onClose={() => setProjectsOpen(false)}
        onUseCanvas={(example) => {
          if (CANVAS_HIDDEN) return;
          setProjectsOpen(false);
          void api.exampleCanvasInto(projectId, example.id).then((raw) => {
            setCanvasOpen(true);
            setCanvasInsert({ doc: readCanvasDoc(raw), n: Date.now() });
            toast.show(t('canvas.exampleCopied').replace('{folder}', `assets/examples/${example.id}/`));
          }, (e: unknown) => toast.showError(e instanceof Error ? e.message : String(e)));
        }} />
      <React.Suspense fallback={null}>
        {settingsOpen !== null && <SettingsModal open section={settingsOpen} projectId={projectId} onClose={() => setSettingsOpen(null)} />}
      </React.Suspense>
      {templateAsk ? (
        <TemplatePicker
          name={templateAsk.name}
          slots={templateAsk.slots}
          media={(listing?.files ?? []).filter((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path)).map((f) => ({
            path: f.path, name: f.name, kind: f.kind as 'video' | 'image', ...(f.durationMs ? { durationMs: f.durationMs } : {}),
            thumb: (f.kind === 'video' ? mediaSources.poster?.(f) : undefined) ?? mediaSources.file(f),
          }))}
          used={new Set(blocksRef.current.flatMap((b) => (b.src ? [b.src.split('#')[0]!] : [])))}
          onImport={importOwn}
          onUse={(paths) => { const ask = templateAsk; setTemplateAsk(null); ask.use(paths); }}
          onClose={() => setTemplateAsk(null)}
        />
      ) : null}
      {!freeGeometry && !independentLibrary && hostAssets?.open && hostPanel ? <PanelSeam panel={hostPanel} bottom={hostAssets.bottom} side={workspacePrefs.chatSide} /> : null}
      <WorkspaceLibraryPane open={libraryOpen && (satellitePanel === 'library' || !libraryDetached)} onDragHandle={{ onPointerDown: beginLibraryDrag, onPointerMove: moveLibraryDrag, onPointerUp: endLibraryDrag, onPointerCancel: endLibraryDrag }} dock={independentLibrary ? dockGeometry.dock : 'chat'}
        rect={independentLibrary ? freeGeometry?.panels.library ?? dockGeometry.library : chatLibraryRect}
        free={Boolean(freeGeometry)}
        onResize={updateWorkspace}>
          <LibraryDrawer audition={audition} onAudition={onAudition} media={mediaPool(true)} mediaScope={mediaScope} onMediaScope={switchMedia} mediaRequest={revealMedia?.seq} actions={canvasOpen ? { ...library.actions, add: item => { if (['page', 'sound', 'group'].includes(item.kind)) void requestCanvasFiles(`${BUILT_IN}/${item.id}`, true); else { setCanvasOpen(false); library.actions.add(item); } }, tryOut: () => {} } : library.actions}
            tried={libraryTrial?.id ?? null} templateStatus={templateStatus} canPreviewVisual={!canvasOpen && !fullscreen && Boolean(trialStage)} dismissRef={dismissLibraryPreview}
            onPreviewStart={canvasOpen ? pause : beginLibraryPreview} onDownloadFailed={onLibraryDownloadFailed} shown={libraryOpen} under={!independentLibrary ? hostAssets?.bottom ?? 0 : 0}
            stacked={independentLibrary && !freeGeometry && dockGeometry.dock === 'bottom'}
            captions={{
              heard: heardClips, making: captionsMaking || subs.transcribing, problem: subtitleProblem,
              picked: captionPicked, pick: pickCaptionClip, choosing: setCaptionChoosing,
              speechTrack: speechRow?.badge ?? null, captionTrack: captionRow?.badge ?? null,
              speechAuto: Boolean(speechSrc && cuesOf(speechSrc) && untouchedSpeech(cuesOf(speechSrc)!)),
              make: (o) => void makeCaptions(o), connect: () => { setSubtitleProblem(null); setSettingsOpen('models'); },
              fromFile: (file, o) => void captionsFromFile(file, o), addOne: () => void captionHere(),
            }}
            speak={speakVoice}
            onServices={(card) => { if (card) askSettingsCard(card); setSettingsOpen('models'); }} projectId={projectId} projectFolder={loaded?.project?.path ?? null} showSkills={skillsShown}
            audioRequest={audioRequest} onMusicMade={onMusicMade} onDubScriptPlace={placeDubScript} seedAudioSources={seedAudioSources} initialCategory={workspacePage === 'audio' ? 'sfx' : undefined} />
      </WorkspaceLibraryPane>
      {freeGeometry && workspacePrefs.tree ? <WorkspaceSeams tree={workspacePrefs.tree} frames={freeGeometry} editing={Boolean(layoutDraft.draft)} onChange={tree => updateWorkspace({ tree })} onCheckpoint={layoutDraft.draft ? layoutDraft.checkpoint : undefined} /> : null}
      {layoutDraft.draft && freeGeometry ? <WorkspaceEditor value={layoutDraft.draft} frames={freeGeometry} hasChat={Boolean(hostPanel)} onChange={layoutDraft.change}
        onDone={finishLayoutEdit} onCancel={cancelLayoutEdit} onUndo={layoutDraft.undo} onRedo={layoutDraft.redo} canUndo={layoutDraft.canUndo} canRedo={layoutDraft.canRedo}
        onReset={() => { const next=defaultWorkspace(workspacePage); layoutDraft.change({ ...next, tree:defaultDockTree(next,fitTimelineHeight.current) }); }} /> : null}
      <DesktopDialog open={desktopOpen} onClose={() => setDesktopOpen(false)} />
      <React.Suspense fallback={null}>
        <ExportCenter
        open={exportOpen}
        onClose={() => { setExportOpen(false); setExportClipId(null); }}
        projectId={projectId}
        title={title || 'video'}
        durationMs={totalMs}
        stage={stage}
        frame="native"
        film={exportFilm as never}
        playheadMs={timeMs}
        markersMs={tools.timeline.snapPointsMs}
        mgBlocks={mgBlocks}
        {...(exportClipId ? { focusClipId: exportClipId } : {})}
        onQueued={(jobs) => exportTrayRef.current?.push(jobs)}
        projectFps={projectFps}
        fxNotes={fxExportNotes}
        fxCss={fxExportCss}
        fxAnimations={fxExportAnimations}
        missingFiles={[...mediaTrouble].flatMap(([src, why]) => (why === 'missing' ? [src] : []))}
        />
      </React.Suspense>
      <PasteAttrsDialog attrs={pasteAttrsOpen ? copiedAttrs : null} onPaste={doPasteAttrs} onCancel={() => setPasteAttrsOpen(false)} />
      {/* 「AI 音效」面板（V3.6 D2）：画在时间轴工具条那个按钮旁边，任务走同一条音频队列 */}
      <VideoSfxPanelHost
        projectId={projectId}
        onInsert={placeVideoSfx}
        onOpenProviderSettings={() => setSettingsOpen('models')}
        onPreviewAt={previewVideoSfxAt}
        clock={auditionClock}
        stopPlayback={pause}
        revision={film.rev}
        fileUrlOf={(path) => folder + path.split('/').map(encodeURIComponent).join('/')}
      />
      {separationAsk && loaded?.project?.path ? (
        <SeparateDialog project={loaded.project.path} rel={separationAsk.rel} title={separationAsk.title}
          onClose={() => setSeparationAsk(null)}
          onDone={(made) => (separationAsk ? placeSeparatedStems(separationAsk, made) : Promise.resolve(null))} />
      ) : null}
      {voiceAsk && loaded?.project?.path ? (
        <VoiceTransformDialog project={loaded.project.path} folder={loaded.folder} targets={voiceAsk}
          onClose={() => setVoiceAsk(null)}
          onDone={(made, placement) => (voiceAsk ? placeVoiceResults(voiceAsk, made, placement) : Promise.resolve(null))} />
      ) : null}
      {mixOpen && !audioDetached ? (
        <React.Suspense fallback={null}>
          <MixConsole onMonitor={monitor} open projectId={projectId} sources={mixSources} currentMs={timeMs}
            onClose={() => setMixOpen(false)} />
        </React.Suspense>
      ) : null}
      {scopesOpen ? (
        <React.Suspense fallback={null}>
          <ScopesPanel open projectId={projectId} source={scopeSource} playing={playing} view={compareView} {...(fxShownLoc ? { onView: setCompareView } : {})}
            onClose={() => setScopesOpen(false)} />
        </React.Suspense>
      ) : null}
      {multicamOpen ? (
        <React.Suspense fallback={null}>
          <MulticamDialog open projectId={projectId} sources={multicamSources} onClose={() => setMulticamOpen(false)}
            onApply={(ops) => edit(ops, 'history.stepMulticam')} />
        </React.Suspense>
      ) : null}
      <SpendAsks projectId={projectId} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={paletteCommands}
        computer={studioHost?.computerSearch ?? null}
        onImportFile={paletteImportFile} onChooseFolder={paletteChooseFolder} onImportFolder={paletteImportFolder} />
      {/* 提示词优化弹窗：工具菜单与命令面板共用这一处；固定走服务端本机 Qwen2.5-1.5B 优化链路 */}
      <PromptOptimizer open={promptOpen} onClose={() => setPromptOpen(false)}
        projectId={projectId}
        optimizer={studioHost?.promptOptimizer ?? null} />
      <GainCurveDialog open={Boolean(curveChoice)} clipCount={curveChoice?.curvedCount ?? 0}
        onShift={() => { if (curveChoice) void runLowerGain(curveChoice.blocks, curveChoice.source, 'shift', curveChoice.baseRev); }}
        onBase={() => { if (curveChoice) void runLowerGain(curveChoice.blocks, curveChoice.source, 'base', curveChoice.baseRev); }}
        onCancel={() => setCurveChoice(null)} />
      <Toast toast={toast.current} />
    </div>
  );
}

interface GeometryStore {
  get: () => StageGeometry | null;
  set: (g: StageGeometry | null) => void;
  subscribe: (fn: () => void) => () => void;
}

/** The layers of a group in hand (`[clipId, loc]` each), as one string; '' for none. */
function groupLayersKey(g: StageGeometry | null): string {
  const elements = g?.kind === 'group' ? g.group?.elements ?? [] : [];
  return elements.length ? JSON.stringify(elements.map((e) => [e.clipId ?? '', e.loc])) : '';
}

/**
 * Where the thing in hand is: only the inspector reads all of it, so a drag re-renders the inspector, not the editor
 * (which reads only which layers a group has, groupLayersKey).
 */
function createGeometryStore(): GeometryStore {
  let value: StageGeometry | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (g) => { value = g; for (const fn of listeners) fn(); },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

function LiveGeometryInspector({ store, ...props }: Omit<React.ComponentProps<typeof FilmInspector>, 'geometry'> & { store: GeometryStore }) {
  const geometry = React.useSyncExternalStore(store.subscribe, store.get, store.get);
  return <FilmInspector {...props} geometry={geometry} />;
}

/**
 * The seam that sizes the app's panel while Studio's assets drawer covers it (the panel's own seam is under the
 * drawer then): the same 10 px strip over the column's right edge, dragged or moved with the arrow keys.
 */
function PanelSeam({ panel, bottom, side = 'left' }: { panel: HostPanel; bottom: number; side?: 'left' | 'right' }) {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  return (
    <div role="separator" aria-orientation="vertical" aria-label={panel.label} tabIndex={0}
      className="workspace-resize-handle fixed z-[38] w-[9px] cursor-col-resize touch-none outline-none"
      style={{ top: HOST_PANEL_TOP, bottom, left: side === 'right' ? `calc(100vw - ${HOST_PANEL_WIDTH} - 4px)` : `calc(${HOST_PANEL_WIDTH} - 5px)` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: panel.width };
        document.body.style.cursor = 'col-resize';
      }}
      onPointerMove={(e) => { if (drag.current) panel.setWidth(drag.current.width + (e.clientX - drag.current.x) * (side === 'right' ? -1 : 1)); }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        panel.setWidth(drag.current.width + (e.clientX - drag.current.x) * (side === 'right' ? -1 : 1), true);
        drag.current = null;
        document.body.style.cursor = '';
      }}
      onLostPointerCapture={() => { drag.current = null; document.body.style.cursor = ''; }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        panel.setWidth(panel.width + (e.key === 'ArrowRight' ? 24 : -24) * (side === 'right' ? -1 : 1), true);
      }} />
  );
}

function TimelineRescue({projectId}:{projectId:string}){
  const zh=useLanguage()==='zh-CN';
  const [snapshot,setSnapshot]=React.useState<{rev:string;saved:string;at:number}|null>(null);
  const [failed,setFailed]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    void api.timelineSnapshot(projectId).then(r=>{if(live)setSnapshot(r.snapshot);},()=>{});
    return ()=>{live=false;};
  },[projectId]);
  if(!snapshot)return null;
  return <button data-timeline-rescue="" disabled={busy} className="absolute top-14 z-30 rounded-[6px] bg-[var(--bg-raised)] px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-hover)]" onClick={async()=>{
    if(!window.confirm(zh?'将恢复上次保存的时间线，并保留损坏的文件副本。媒体文件不受影响。':'Restore the saved timeline and keep a copy of the damaged file? Media files are unchanged.'))return;
    setBusy(true);
    try{await api.restoreTimeline(projectId,snapshot);location.reload();}
    catch{setFailed(true);setBusy(false);}
  }}>{failed?(zh?'恢复失败，请刷新后重试':'Recovery failed. Reload to retry.'):(zh?'恢复时间线 · ':'Restore timeline · ')+new Date(snapshot.at).toLocaleString()}</button>;
}
